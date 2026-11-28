// 導入の記録(install.json)・ジョブの控え(job.json)・起動の控え(runtime.json)の検証と読み書き(詳細設計 §15.5.1・§15.3.3)。
// 記録が読めない・形が違う・版が新しいときは壊れとして返し、ファイルに触れない(消すのは取り除きの操作だけ)。
import { existsSync, readFileSync, rmSync } from 'node:fs';
import type { AiInstallOp } from '../../shared/ai-api.ts';
import { writeJsonAtomic } from '../json-file.ts';
import { type InferenceForm, WSL_DISTRO, inferencePaths, isInferenceVersion } from './inference-paths.ts';

export const INSTALL_RECORD_VERSION = 1;

/** GPU を使う形か CPU のみの形か(詳細設計 §17.7.12)。置き方の form とは別の軸。 */
export type InferenceVariant = 'gpu' | 'cpu';

export interface InstalledVersion {
  readonly version: string;
  readonly form: InferenceForm;
  readonly apiVersion: number;
  /** 無い記録(今までの記録)は gpu と読む。 */
  readonly variant: InferenceVariant;
}

export interface InstalledModel {
  readonly revision: string;
  readonly licenseName: string;
  readonly licenseUrl: string;
  /** ISO 8601。 */
  readonly consentAt: string;
}

export interface TierVerification {
  readonly precision: string;
  readonly secondsPerFace: number;
  readonly peakGpuMiB: number;
  readonly peakRamMiB: number;
}

/** 面張りの見本の確かめ(CPU のみの形の verify mesh-sample。§17.7.12)。 */
export interface MeshSampleVerification {
  readonly seconds: number;
  readonly peakRamMiB: number;
}

export interface VersionVerification {
  readonly at: string;
  /** 段の番号(10 進の文字列)→ 結果。 */
  readonly tiers: Readonly<Record<string, TierVerification>>;
  /** 面張りの見本の結果(流したときだけ)。 */
  readonly meshSample?: MeshSampleVerification;
}

/** OCR の環境(§16.4.6)。version は OCR の環境を作った推論の部品の版(版の環境の中の ocr/.venv)、models は取ったモデルの ID。 */
export interface InstalledOcr {
  readonly version: string;
  readonly models: readonly string[];
}

export interface InstallRecord {
  readonly version: 1;
  readonly current: InstalledVersion;
  readonly previous: InstalledVersion | null;
  readonly distro: typeof WSL_DISTRO | null;
  /** モデルの ID → 取り終えたモデル。 */
  readonly models: Readonly<Record<string, InstalledModel>>;
  /** 版 → 確かめの結果。 */
  readonly verification: Readonly<Record<string, VersionVerification>>;
  /** OCR の環境(§16.4.6)。作り終えてモデルを取り終えたときだけ書く。無い記録(OCR の前の版)は null と同じ。 */
  readonly ocr?: InstalledOcr | null;
}

export type RecordRead = { readonly state: 'missing' } | { readonly state: 'broken' } | { readonly state: 'ok'; readonly record: InstallRecord };

/** ジョブが作ったもの。model の repo は取りかけの片付け(§15.5.4)で Hugging Face のキャッシュの置き場を求めるのに使う。 */
export type CreatedItem =
  | { readonly kind: 'version'; readonly version: string }
  | { readonly kind: 'distro' }
  | { readonly kind: 'model'; readonly id: string; readonly repo: string };

export interface JobRecord {
  readonly op: AiInstallOp;
  readonly version: string | null;
  readonly form: InferenceForm | null;
  readonly startedAt: string;
  readonly created: readonly CreatedItem[];
}

export interface RuntimeRecord {
  readonly pid: number;
  readonly form: InferenceForm;
  readonly version: string;
  readonly startedAt: string;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isForm = (v: unknown): v is InferenceForm => v === 'native' || v === 'wsl';
const isText = (v: unknown): v is string => typeof v === 'string' && v !== '' && v.length <= 2048;
const isIso = (v: unknown): v is string => isText(v) && !Number.isNaN(Date.parse(v));
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const MODEL_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const REPO_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}\/[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/;
const OPS: readonly AiInstallOp[] = ['install', 'update', 'rollback', 'remove', 'continueWsl', 'continueCpu', 'continueOlder'];

function installedVersion(v: unknown): InstalledVersion | null {
  if (!isRecord(v)) return null;
  const { version, form, apiVersion } = v;
  if (!isInferenceVersion(version) || !isForm(form) || typeof apiVersion !== 'number' || !Number.isSafeInteger(apiVersion) || apiVersion <= 0) return null;
  const variant = v['variant'] ?? 'gpu';
  if (variant !== 'gpu' && variant !== 'cpu') return null;
  return { version, form, apiVersion, variant };
}

function installedModels(v: unknown): Record<string, InstalledModel> | null {
  if (!isRecord(v)) return null;
  const out: Record<string, InstalledModel> = {};
  for (const [id, m] of Object.entries(v)) {
    if (!MODEL_ID_RE.test(id) || !isRecord(m)) return null;
    const { revision, licenseName, licenseUrl, consentAt } = m;
    if (!isText(revision) || !isText(licenseName) || !isText(licenseUrl) || !isIso(consentAt)) return null;
    out[id] = { revision, licenseName, licenseUrl, consentAt };
  }
  return out;
}

function verifications(v: unknown): Record<string, VersionVerification> | null {
  if (!isRecord(v)) return null;
  const out: Record<string, VersionVerification> = {};
  for (const [version, entry] of Object.entries(v)) {
    if (!isInferenceVersion(version) || !isRecord(entry) || !isIso(entry['at']) || !isRecord(entry['tiers'])) return null;
    const tiers: Record<string, TierVerification> = {};
    for (const [tier, t] of Object.entries(entry['tiers'])) {
      if (!/^[1-4]$/.test(tier) || !isRecord(t)) return null;
      const { precision, secondsPerFace, peakGpuMiB, peakRamMiB } = t;
      if (!isText(precision) || !isCount(secondsPerFace) || !isCount(peakGpuMiB) || !isCount(peakRamMiB)) return null;
      tiers[tier] = { precision, secondsPerFace, peakGpuMiB, peakRamMiB };
    }
    const sample = entry['meshSample'];
    if (sample !== undefined && !(isRecord(sample) && isCount(sample['seconds']) && isCount(sample['peakRamMiB']))) return null;
    out[version] = { at: entry['at'], tiers, ...(sample === undefined ? {} : { meshSample: { seconds: sample['seconds'] as number, peakRamMiB: sample['peakRamMiB'] as number } }) };
  }
  return out;
}

function installedOcr(v: unknown): InstalledOcr | null | undefined {
  if (v === undefined || v === null) return null;
  if (!isRecord(v) || !isInferenceVersion(v['version']) || !Array.isArray(v['models'])) return undefined;
  const models = v['models'] as unknown[];
  if (models.length === 0 || models.length > 8 || !models.every((id) => typeof id === 'string' && MODEL_ID_RE.test(id)) || new Set(models).size !== models.length) return undefined;
  return { version: v['version'], models: [...(models as string[])] };
}

/** プレートの読み取りの OCR の導入の状態(AiStatus.plates.ocr の元。§16.4.1・§16.9.1)。
 * installed は今の版の環境に OCR の環境があり、そのモデルがすべて記録に在るとき真。version は OCR の環境を作った推論の部品の版。 */
export function ocrInstallState(read: RecordRead): { readonly installed: boolean; readonly version: string | null } {
  if (read.state !== 'ok') return { installed: false, version: null };
  const ocr = read.record.ocr ?? null;
  if (ocr === null) return { installed: false, version: null };
  const installed = ocr.version === read.record.current.version && ocr.models.every((id) => read.record.models[id] !== undefined);
  return { installed, version: installed ? ocr.version : null };
}

/** install.json の値を確かめる。形が違えば null。 */
export function parseInstallRecord(v: unknown): InstallRecord | null {
  if (!isRecord(v) || v['version'] !== INSTALL_RECORD_VERSION) return null;
  const current = installedVersion(v['current']);
  if (current === null) return null;
  const previous = v['previous'] === null ? null : installedVersion(v['previous']);
  if (previous === null && v['previous'] !== null) return null;
  const distro = v['distro'];
  if (distro !== null && distro !== WSL_DISTRO) return null;
  const models = installedModels(v['models']);
  const verification = verifications(v['verification']);
  const ocr = installedOcr(v['ocr']);
  if (models === null || verification === null || ocr === undefined) return null;
  // ocr の無い記録(OCR の前の版)はそのまま読み、書き戻しで項目を足さない。
  return { version: INSTALL_RECORD_VERSION, current, previous, distro, models, verification, ...(v['ocr'] === undefined ? {} : { ocr }) };
}

function readJson(path: string): { readonly found: false } | { readonly found: true; readonly value: unknown; readonly parsed: boolean } {
  if (!existsSync(path)) return { found: false };
  try {
    return { found: true, value: JSON.parse(readFileSync(path, 'utf8')) as unknown, parsed: true };
  } catch {
    return { found: true, value: undefined, parsed: false };
  }
}

/** install.json を読む。読めない・形が違う・版が違うときは broken(ファイルに触れない)。 */
export function readInstallRecord(root: string): RecordRead {
  const r = readJson(inferencePaths(root).install);
  if (!r.found) return { state: 'missing' };
  const record = r.parsed ? parseInstallRecord(r.value) : null;
  return record === null ? { state: 'broken' } : { state: 'ok', record };
}

export type JsonWriter = (path: string, value: unknown) => void;

/** 版の切り替えはこの書き込み 1 回(一時ファイルと rename)で行う。 */
export function writeInstallRecord(root: string, record: InstallRecord, write: JsonWriter = writeJsonAtomic): void {
  write(inferencePaths(root).install, record);
}

export function removeInstallRecord(root: string): void {
  rmSync(inferencePaths(root).install, { force: true });
}

function createdItem(v: unknown): CreatedItem | null {
  if (!isRecord(v)) return null;
  if (v['kind'] === 'version') return isInferenceVersion(v['version']) ? { kind: 'version', version: v['version'] } : null;
  if (v['kind'] === 'distro') return { kind: 'distro' };
  if (v['kind'] === 'model') {
    const { id, repo } = v;
    return typeof id === 'string' && MODEL_ID_RE.test(id) && typeof repo === 'string' && REPO_RE.test(repo) ? { kind: 'model', id, repo } : null;
  }
  return null;
}

export function parseJobRecord(v: unknown): JobRecord | null {
  if (!isRecord(v)) return null;
  const { op, version, form, startedAt, created } = v;
  if (!(OPS as readonly unknown[]).includes(op)) return null;
  if (version !== null && !isInferenceVersion(version)) return null;
  if (form !== null && !isForm(form)) return null;
  if (!isIso(startedAt) || !Array.isArray(created)) return null;
  const items = created.map(createdItem);
  if (items.some((i) => i === null)) return null;
  return { op: op as AiInstallOp, version, form, startedAt, created: items as CreatedItem[] };
}

export type JobRead = { readonly state: 'missing' } | { readonly state: 'broken' } | { readonly state: 'ok'; readonly job: JobRecord };

export function readJobRecord(root: string): JobRead {
  const r = readJson(inferencePaths(root).job);
  if (!r.found) return { state: 'missing' };
  const job = r.parsed ? parseJobRecord(r.value) : null;
  return job === null ? { state: 'broken' } : { state: 'ok', job };
}

export function writeJobRecord(root: string, job: JobRecord, write: JsonWriter = writeJsonAtomic): void {
  write(inferencePaths(root).job, job);
}

export function removeJobRecord(root: string): void {
  rmSync(inferencePaths(root).job, { force: true });
}

export function parseRuntimeRecord(v: unknown): RuntimeRecord | null {
  if (!isRecord(v)) return null;
  const { pid, form, version, startedAt } = v;
  if (typeof pid !== 'number' || !Number.isSafeInteger(pid) || pid <= 0 || !isForm(form) || !isInferenceVersion(version) || !isIso(startedAt)) return null;
  return { pid, form, version, startedAt };
}

/** runtime.json。無い・形が違えば null。 */
export function readRuntimeRecord(root: string): RuntimeRecord | null {
  const r = readJson(inferencePaths(root).runtime);
  return r.found && r.parsed ? parseRuntimeRecord(r.value) : null;
}

export function writeRuntimeRecord(root: string, runtime: RuntimeRecord, write: JsonWriter = writeJsonAtomic): void {
  write(inferencePaths(root).runtime, runtime);
}

export function removeRuntimeRecord(root: string): void {
  rmSync(inferencePaths(root).runtime, { force: true });
}
