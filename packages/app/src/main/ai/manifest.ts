// 推論の部品の配布物の manifest.json の検証(詳細設計 §15.5.2)。形が 1 か所でも違えば受けない(理由 manifest)。
// 段の閾値は配布物が持ち、アプリに持たせない(§15.5.2)。プレートの読み取りの OCR の節 ocr とモデルの行の kind 'ocr' は §16.4.6。
import { readFileSync } from 'node:fs';
import { isInferenceVersion } from './inference-paths.ts';

export const MANIFEST_FILE = 'manifest.json';
export const MANIFEST_FORMAT = 1;
/** アプリが話せる推論の部品の口の版(§15.3.2 の準備の行の api と同じ)。 */
export const INFERENCE_API_VERSION = 1;

/** 互換の表(機能設計 §14.2.2)。table は表の版、minDriverCuda はドライバの CUDA の版の下限(例 "12.6")。 */
export interface CompatTable {
  readonly table: string;
  readonly minDriverCuda: string;
  /** OCR の環境の版(例 "paddleocr 3.7.0 / paddlepaddle 3.2.2"。§16.4.6)。配布物に無ければ省く。 */
  readonly ocr?: string;
}

export interface ManifestModel {
  readonly id: string;
  readonly repo: string;
  readonly revision: string;
  readonly licenseName: string;
  readonly licenseUrl: string;
  readonly gated: boolean;
  readonly quant: string | null;
  /** 取るファイルの名前。null は全部を取る。 */
  readonly include: readonly string[] | null;
  readonly sizeBytes: number;
  /** 'ocr' はプレートの読み取りの OCR のモデル(§16.4.6。repo は PaddlePaddle/<モデル名>)。他のモデルは省く。 */
  readonly kind?: 'ocr';
}

/** プレートの読み取りの OCR の節(§16.4.6)。requirements は版の環境の中の lock の相対パスで、files に在る。 */
export interface ManifestOcr {
  readonly requirements: { readonly native: string; readonly wsl: string };
  /** models の行(kind 'ocr')の ID。行の検出・認識・行の向きの 3 つ。 */
  readonly models: readonly string[];
}

/** OCR のモデルの repo の組織(PaddlePaddle の公式の取得先。機能設計 §15.6.1)。 */
export const OCR_REPO_PREFIX = 'PaddlePaddle/';
export const OCR_MODELS_MAX = 8;

export interface LlamaAsset {
  readonly tag: string;
  readonly url: string;
  readonly sha256: string;
  /** 同じリリースの CUDA の実行時の部品(cudart・cuBLAS。本体と同じ llama/ へ平らに展開する。詳細設計 §15.5.9)。配布物に無ければ省く。 */
  readonly cudart?: LlamaRuntime;
}

/** llama.cpp の CUDA の実行時の部品の配布物(本体と同じ取得先の規則)。 */
export interface LlamaRuntime {
  readonly url: string;
  readonly sha256: string;
}

export interface ManifestTier {
  readonly tier: number;
  /** モデルの ID(models の行)。 */
  readonly qwen: string;
  readonly residency: 'swap' | 'together';
  /** 実際の空き VRAM の閾値。 */
  readonly gpuMiB: number;
  /** PC のメモリの閾値。 */
  readonly ramMiB: number;
}

/** 配布物の形(詳細設計 §17.7.12)。cpu の配布物は models・tiers が空で llama が null。 */
export type ManifestVariant = 'gpu' | 'cpu';

export interface Manifest {
  readonly format: 1;
  /** 無ければ gpu。 */
  readonly variant: ManifestVariant;
  readonly version: string;
  readonly apiVersion: number;
  /** 相対パス('/' 区切り)→ SHA-256(小文字の 16 進)。manifest.json 自身を含まない。 */
  readonly files: Readonly<Record<string, string>>;
  readonly compat: { readonly native: CompatTable; readonly wsl: CompatTable };
  readonly models: readonly ManifestModel[];
  /** cpu の配布物は null(llama.cpp を含まない)。 */
  readonly llama: { readonly native: LlamaAsset; readonly wsl: LlamaAsset | null } | null;
  readonly tiers: readonly ManifestTier[];
  /** 見積もりのバイト数。env は版の環境、temp は一時ファイル。 */
  readonly disk: { readonly env: number; readonly temp: number };
  readonly wslImage: { readonly url: string; readonly sha256: string };
  /** SAM の速さの段の閾値(実際の空き VRAM、MiB。詳細設計 §15.5.2)。配布物に無ければ既定 SAM_FAST_MIB_DEFAULT。 */
  readonly samFastMiB: number;
  /** 互換の表の Open3D の版(配布物が固定した版。無ければ null で、メッシュ化を使えない。§17.7.12)。 */
  readonly open3d: string | null;
  /** プレートの読み取りの OCR(§16.4.6)。配布物に無ければ null で、OCR を選べない。 */
  readonly ocr: ManifestOcr | null;
}

/** SAM の速さの段の閾値の既定(7.5 GB。機能設計 §14.2.3 の実測)。 */
export const SAM_FAST_MIB_DEFAULT = 7_680;

export type ManifestRead = { readonly ok: true; readonly manifest: Manifest } | { readonly ok: false; readonly reason: 'manifest' };

const LICENSE_PREFIXES = ['https://huggingface.co/', 'https://github.com/'] as const;
const LLAMA_PREFIX = 'https://github.com/ggml-org/llama.cpp/releases/download/';
const SHA256_RE = /^[0-9a-f]{64}$/;
const MODEL_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const REPO_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}\/[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/;
const REVISION_RE = /^[0-9a-f]{40}$/;
const TAG_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const TOP_KEYS = ['format', 'version', 'apiVersion', 'files', 'compat', 'models', 'llama', 'tiers', 'disk', 'wslImage'] as const;

class Bad extends Error {}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const need = (cond: boolean): void => {
  if (!cond) throw new Bad();
};
const str = (v: unknown, re?: RegExp): string => {
  need(typeof v === 'string' && v !== '' && v.length <= 2048 && (re === undefined || re.test(v)));
  return v as string;
};
const posInt = (v: unknown): number => {
  need(typeof v === 'number' && Number.isSafeInteger(v) && v > 0);
  return v as number;
};
const nonNegInt = (v: unknown): number => {
  need(typeof v === 'number' && Number.isSafeInteger(v) && v >= 0);
  return v as number;
};
const obj = (v: unknown, keys: readonly string[], optional: readonly string[] = []): Record<string, unknown> => {
  need(isRecord(v));
  const o = v as Record<string, unknown>;
  for (const k of Object.keys(o)) need(keys.includes(k) || optional.includes(k));
  for (const k of keys) need(Object.hasOwn(o, k));
  return o;
};
const httpsUrl = (v: unknown, prefixes: readonly string[]): string => {
  const s = str(v);
  need(prefixes.some((p) => s.startsWith(p)) && !/[\s\\]/.test(s));
  return s;
};

/** files のキー: 相対で、'..'・空の区切り・絶対パス・ドライブ文字・バックスラッシュを含まない(タスク §4.2 の 10)。 */
export function isPackagePath(key: string): boolean {
  if (key === '' || key.length > 512 || key.includes('\\') || key.startsWith('/') || /^[A-Za-z]:/.test(key) || key.includes(':')) return false;
  if (/[\0-\x1f]/.test(key)) return false;
  return key.split('/').every((seg) => seg !== '' && seg !== '.' && seg !== '..');
}

/** include の名前: '/'・'\'・'..' を含まない。 */
const isIncludeName = (v: unknown): v is string => typeof v === 'string' && v !== '' && v.length <= 255 && !v.includes('/') && !v.includes('\\') && !v.includes('..');

function files(v: unknown): Record<string, string> {
  need(isRecord(v));
  const entries = Object.entries(v as Record<string, unknown>);
  need(entries.length > 0);
  const out: Record<string, string> = {};
  for (const [k, h] of entries) {
    need(isPackagePath(k) && k !== MANIFEST_FILE);
    out[k] = str(h, SHA256_RE);
  }
  return out;
}

function compat(v: unknown): CompatTable {
  const o = obj(v, ['table', 'minDriverCuda'], ['ocr']);
  const table = { table: str(o['table']), minDriverCuda: str(o['minDriverCuda'], /^\d{1,3}(\.\d{1,3}){0,2}$/) };
  return o['ocr'] === undefined ? table : { ...table, ocr: str(o['ocr']) };
}

function model(v: unknown): ManifestModel {
  const o = obj(v, ['id', 'repo', 'revision', 'licenseName', 'licenseUrl', 'gated', 'quant', 'sizeBytes'], ['include', 'kind']);
  need(o['kind'] === undefined || o['kind'] === 'ocr');
  if (o['kind'] === 'ocr') need(typeof o['repo'] === 'string' && o['repo'].startsWith(OCR_REPO_PREFIX));
  need(typeof o['gated'] === 'boolean');
  need(o['quant'] === null || typeof o['quant'] === 'string');
  let include: string[] | null = null;
  if (o['include'] !== undefined && o['include'] !== null) {
    need(Array.isArray(o['include']) && (o['include'] as unknown[]).length > 0 && (o['include'] as unknown[]).length <= 32);
    need((o['include'] as unknown[]).every(isIncludeName));
    include = [...(o['include'] as string[])];
  }
  return {
    id: str(o['id'], MODEL_ID_RE),
    repo: str(o['repo'], REPO_RE),
    revision: str(o['revision'], REVISION_RE),
    licenseName: str(o['licenseName']),
    licenseUrl: httpsUrl(o['licenseUrl'], LICENSE_PREFIXES),
    gated: o['gated'] as boolean,
    quant: o['quant'] === null ? null : str(o['quant']),
    include,
    sizeBytes: nonNegInt(o['sizeBytes']),
    ...(o['kind'] === 'ocr' ? { kind: 'ocr' as const } : {}),
  };
}

/** ocr の節: lock は files に在り、models は kind 'ocr' の行をちょうど全部指す。 */
function ocr(v: unknown, models: readonly ManifestModel[], fileMap: Readonly<Record<string, string>>): ManifestOcr | null {
  const ocrRows = models.filter((m) => m.kind === 'ocr').map((m) => m.id);
  if (v === undefined || v === null) {
    need(ocrRows.length === 0);
    return null;
  }
  const o = obj(v, ['requirements', 'models']);
  const r = obj(o['requirements'], ['native', 'wsl']);
  const native = str(r['native']);
  const wsl = str(r['wsl']);
  for (const p of [native, wsl]) need(isPackagePath(p) && Object.hasOwn(fileMap, p));
  need(Array.isArray(o['models']) && (o['models'] as unknown[]).length > 0 && (o['models'] as unknown[]).length <= OCR_MODELS_MAX);
  const ids = (o['models'] as unknown[]).map((id) => str(id, MODEL_ID_RE));
  need(new Set(ids).size === ids.length && ids.length === ocrRows.length && ids.every((id) => ocrRows.includes(id)));
  return { requirements: { native, wsl }, models: ids };
}

function llama(v: unknown): LlamaAsset {
  const o = obj(v, ['tag', 'url', 'sha256'], ['cudart']);
  const asset = { tag: str(o['tag'], TAG_RE), url: httpsUrl(o['url'], [LLAMA_PREFIX]), sha256: str(o['sha256'], SHA256_RE) };
  if (o['cudart'] === undefined) return asset;
  const c = obj(o['cudart'], ['url', 'sha256']);
  return { ...asset, cudart: { url: httpsUrl(c['url'], [LLAMA_PREFIX]), sha256: str(c['sha256'], SHA256_RE) } };
}

function tier(v: unknown, modelIds: ReadonlySet<string>): ManifestTier {
  const o = obj(v, ['tier', 'qwen', 'residency', 'gpuMiB', 'ramMiB']);
  const n = posInt(o['tier']);
  need(n >= 1 && n <= 4);
  const qwen = str(o['qwen'], MODEL_ID_RE);
  need(modelIds.has(qwen));
  need(o['residency'] === 'swap' || o['residency'] === 'together');
  return { tier: n, qwen, residency: o['residency'] as 'swap' | 'together', gpuMiB: posInt(o['gpuMiB']), ramMiB: posInt(o['ramMiB']) };
}

/** 値(JSON を読んだもの)を確かめる。 */
export function parseManifest(value: unknown): ManifestRead {
  try {
    const o = obj(value, TOP_KEYS, ['samFastMiB', 'variant', 'open3d', 'ocr']);
    need(o['format'] === MANIFEST_FORMAT);
    need(isInferenceVersion(o['version']));
    const rawVariant = o['variant'] ?? 'gpu';
    need(rawVariant === 'gpu' || rawVariant === 'cpu');
    const variant = rawVariant as ManifestVariant;
    const cpu = variant === 'cpu';
    const apiVersion = posInt(o['apiVersion']);
    const c = obj(o['compat'], ['native', 'wsl']);
    // cpu の配布物はモデルと段と llama.cpp を持たない。
    need(Array.isArray(o['models']) && (cpu ? (o['models'] as unknown[]).length === 0 : (o['models'] as unknown[]).length > 0) && (o['models'] as unknown[]).length <= 64);
    const models = (o['models'] as unknown[]).map(model);
    const ids = new Set(models.map((m) => m.id));
    need(ids.size === models.length);
    need(cpu ? o['llama'] === null : true);
    const l = cpu ? null : obj(o['llama'], ['native', 'wsl']);
    need(Array.isArray(o['tiers']) && (o['tiers'] as unknown[]).length <= (cpu ? 0 : 4));
    const tierIds = new Set(models.filter((m) => m.kind !== 'ocr').map((m) => m.id));
    const tiers = (o['tiers'] as unknown[]).map((t) => tier(t, tierIds));
    need(new Set(tiers.map((t) => t.tier)).size === tiers.length);
    const d = obj(o['disk'], ['env', 'temp']);
    const w = obj(o['wslImage'], ['url', 'sha256']);
    const open3d = o['open3d'] === undefined || o['open3d'] === null ? null : str(o['open3d'], /^\d{1,3}(\.\d{1,3}){1,3}$/);
    const fileMap = files(o['files']);
    const manifest: Manifest = {
      format: MANIFEST_FORMAT,
      variant,
      version: o['version'] as string,
      apiVersion,
      files: fileMap,
      compat: { native: compat(c['native']), wsl: compat(c['wsl']) },
      models,
      llama: l === null ? null : { native: llama(l['native']), wsl: l['wsl'] === null ? null : llama(l['wsl']) },
      tiers: [...tiers].sort((a, b) => a.tier - b.tier),
      disk: { env: nonNegInt(d['env']), temp: nonNegInt(d['temp']) },
      wslImage: { url: httpsUrl(w['url'], ['https://']), sha256: str(w['sha256'], SHA256_RE) },
      samFastMiB: o['samFastMiB'] === undefined ? SAM_FAST_MIB_DEFAULT : posInt(o['samFastMiB']),
      open3d,
      ocr: ocr(o['ocr'], models, fileMap),
    };
    return { ok: true, manifest };
  } catch {
    return { ok: false, reason: 'manifest' };
  }
}

/** JSON の文字列を読んで確かめる。 */
export function parseManifestText(text: string): ManifestRead {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { ok: false, reason: 'manifest' };
  }
  return parseManifest(value);
}

/** ファイルを読んで確かめる。読めなければ理由 manifest。 */
export function readManifest(path: string): ManifestRead {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    return { ok: false, reason: 'manifest' };
  }
  return parseManifestText(text);
}

/** SAM の重み: どの段の qwen にも使われていない、OCR でないモデル(判定の「SAM 3.1」の行と、語の指示に要るもの)。 */
export function samModelIds(manifest: Pick<Manifest, 'models' | 'tiers'>): string[] {
  const qwen = new Set(manifest.tiers.map((t) => t.qwen));
  return manifest.models.filter((m) => !qwen.has(m.id) && m.kind !== 'ocr').map((m) => m.id);
}

/** OCR のモデル(kind 'ocr' の行。§16.4.6)。ocr の節が無ければ空。 */
export function ocrModels(manifest: Pick<Manifest, 'models' | 'ocr'>): ManifestModel[] {
  return manifest.ocr === null ? [] : manifest.models.filter((m) => m.kind === 'ocr');
}
