// CAD 変換の部品の IPC の口(詳細設計 §67.1.2・§67.2.4・§67.3、機能設計 §67.9)。チャネル・値の形・理由のコード・引数の検証関数を持つ。
// どの値にも導入先のパス・子の出力の原文・利用者のファイル名を載せない(§67.3 の不変条件)。
import type { OcctFormat, OcctReadResult } from './occt-result.ts';
import type { Result } from './result.ts';

export const CAD_CHANNELS = {
  status: 'cad:status',
  install: 'cad:install',
  installCancel: 'cad:install-cancel',
  convert: 'cad:convert',
  convertCancel: 'cad:convert-cancel',
} as const;

/** M→R の知らせ。 */
export const CAD_EVENTS = {
  changed: 'cad:changed',
  installProgress: 'cad:install-progress',
} as const;

// ---- 理由のコード(§67.4.3)。文言は辞書の cadConvert にだけ置く ----

export const CAD_CHECK_REASONS = ['unsupportedOs', 'noDisk', 'noUv'] as const;
export const CAD_INSTALL_REASONS = ['envFailed', 'verifyFailed', 'recordBroken', 'cancelled'] as const;
export const CAD_CONVERT_REASONS = ['notInstalled', 'envBroken', 'readFailed', 'empty', 'meshFailed', 'writeFailed', 'convertFailed', 'glbInvalid', 'spawnFailed', 'cancelled'] as const;
export type CadCheckReason = (typeof CAD_CHECK_REASONS)[number];
export type CadInstallReason = (typeof CAD_INSTALL_REASONS)[number];
export type CadConvertReason = (typeof CAD_CONVERT_REASONS)[number];
export type CadReason = CadCheckReason | CadInstallReason | CadConvertReason;
export const CAD_REASONS: readonly CadReason[] = [...new Set<CadReason>([...CAD_CHECK_REASONS, ...CAD_INSTALL_REASONS, ...CAD_CONVERT_REASONS])];
export const isCadReason = (v: unknown): v is CadReason => (CAD_REASONS as readonly unknown[]).includes(v);

// ---- 操作・段・状態 ----

export type CadInstallOp = 'install' | 'update' | 'remove';
export const CAD_INSTALL_OPS: readonly CadInstallOp[] = ['install', 'update', 'remove'];

/** 導入のジョブの段(§67.4.1)。 */
export type CadInstallStage = 'check' | 'env' | 'verify' | 'record' | 'cleanup';
export const CAD_INSTALL_STAGES: readonly CadInstallStage[] = ['check', 'env', 'verify', 'record', 'cleanup'];

/** 点検の項目(§67.1.1 の cad-check.ts)。 */
export type CadCheckItem = 'os' | 'disk' | 'uv';
export const CAD_CHECK_ITEMS: readonly CadCheckItem[] = ['os', 'disk', 'uv'];

/** 変換を動かす側(§67.8.1)。 */
export type CadEngine = 'native' | 'wasm';

/** 変換の方式(§67.6)。reused は変換結果を読んで変換を省いた(ModelLoadService だけが付ける)。 */
export type CadConvertMethod = 'native' | 'wasm' | 'reused' | 'wasmFallback';
export const CAD_CONVERT_METHODS: readonly CadConvertMethod[] = ['native', 'wasm', 'reused', 'wasmFallback'];

/** 変換 1 本の記録(§67.6)。fallback はネイティブから落ちたときの理由か種別、他は null。 */
export interface CadConvertRecord {
  readonly method: CadConvertMethod;
  readonly ms: number;
  readonly fallback: string | null;
}

/** 進行中のジョブ。 */
export interface CadJob {
  readonly op: CadInstallOp;
  readonly stage: CadInstallStage;
}

/** 状態(§67.2.4)。 */
export interface CadStatus {
  readonly installed: boolean;
  readonly version: string | null;
  readonly pythonVersion: string | null;
  readonly ocpVersion: string | null;
  readonly bundledVersion: string | null;
  readonly updateOffered: boolean;
  readonly diskBytes: number | null;
  readonly broken: 'recordBroken' | 'envBroken' | null;
  readonly job: CadJob | null;
  readonly converting: boolean;
}

/** 点検の 1 行。ok が偽なら reason。 */
export interface CadCheckRow {
  readonly item: CadCheckItem;
  readonly ok: boolean;
  readonly reason?: CadCheckReason;
}

/** cad:install-progress(§67.3)。子の出力の原文・パスを載せない。 */
export interface CadInstallProgress {
  readonly stage: CadInstallStage;
  readonly done: number;
  readonly total: number;
  readonly checks?: readonly CadCheckRow[];
  readonly failure?: CadReason;
}

export const CAD_LIMITS = {
  /** cad:convert のバイト列と、読む GLB の上限(4 GiB)。 */
  maxBytes: 4 * 1024 * 1024 * 1024,
  /** 導入の前の点検で求める空き(Python の本体・環境・キャッシュと一時ファイルの目安。機能設計 §67.4.1)。 */
  diskBytes: 1024 * 1024 * 1024,
} as const;

/** ネイティブで変換してよいか(§67.2.4)。renderer と main が同じ関数で確かめる。版が合わないときは wasm。 */
export const cadUsable = (status: Pick<CadStatus, 'installed' | 'updateOffered' | 'broken' | 'job'> | null): boolean =>
  status !== null && status.installed && !status.updateOffered && status.broken === null && status.job === null;

// ---- 引数の検証(§67.3) ----

export const isCadInstallOp = (v: unknown): v is CadInstallOp => (CAD_INSTALL_OPS as readonly unknown[]).includes(v);
export const isCadRequestId = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(v);
export const isCadFormat = (v: unknown): v is OcctFormat => v === 'step' || v === 'iges' || v === 'brep';

/** バイト列は ArrayBuffer か Uint8Array で、1 バイト以上 CAD_LIMITS.maxBytes 以下。 */
export function acceptsCadBytes(v: unknown): v is ArrayBuffer | Uint8Array {
  if (!(v instanceof ArrayBuffer) && !(v instanceof Uint8Array)) return false;
  const n = v.byteLength;
  return Number.isSafeInteger(n) && n >= 1 && n <= CAD_LIMITS.maxBytes;
}

// ---- 知らせの形の確かめ(preload が購読で使う。形が違う値は渡さない) ----

const isPlain = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStringOrNull = (v: unknown): boolean => v === null || typeof v === 'string';
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

function isCadJob(v: unknown): v is CadJob {
  return isPlain(v) && isCadInstallOp(v['op']) && (CAD_INSTALL_STAGES as readonly unknown[]).includes(v['stage']);
}

export function isCadStatus(v: unknown): v is CadStatus {
  if (!isPlain(v)) return false;
  return (
    typeof v['installed'] === 'boolean' &&
    isStringOrNull(v['version']) &&
    isStringOrNull(v['pythonVersion']) &&
    isStringOrNull(v['ocpVersion']) &&
    isStringOrNull(v['bundledVersion']) &&
    typeof v['updateOffered'] === 'boolean' &&
    (v['diskBytes'] === null || isCount(v['diskBytes'])) &&
    (v['broken'] === null || v['broken'] === 'recordBroken' || v['broken'] === 'envBroken') &&
    (v['job'] === null || isCadJob(v['job'])) &&
    typeof v['converting'] === 'boolean'
  );
}

function isCadCheckRow(v: unknown): v is CadCheckRow {
  if (!isPlain(v) || !(CAD_CHECK_ITEMS as readonly unknown[]).includes(v['item']) || typeof v['ok'] !== 'boolean') return false;
  return v['reason'] === undefined || (CAD_CHECK_REASONS as readonly unknown[]).includes(v['reason']);
}

export function isCadInstallProgress(v: unknown): v is CadInstallProgress {
  if (!isPlain(v) || !(CAD_INSTALL_STAGES as readonly unknown[]).includes(v['stage']) || !isCount(v['done']) || !isCount(v['total'])) return false;
  if (v['checks'] !== undefined && !(Array.isArray(v['checks']) && v['checks'].every(isCadCheckRow))) return false;
  return v['failure'] === undefined || isCadReason(v['failure']);
}

/** renderer の橋の CAD 変換の部品の部分(SiteVantageBridge が持つ)。 */
export interface CadBridge {
  cadStatus(): Promise<Result<CadStatus>>;
  cadInstall(op: CadInstallOp): Promise<Result<void>>;
  cadInstallCancel(): Promise<Result<void>>;
  /** ファイル名は運ばない(§67.3)。 */
  cadConvert(requestId: string, format: OcctFormat, bytes: ArrayBuffer | Uint8Array): Promise<Result<OcctReadResult>>;
  cadConvertCancel(requestId: string): Promise<Result<void>>;
  onCadChanged(listener: (status: CadStatus) => void): () => void;
  onCadInstallProgress(listener: (progress: CadInstallProgress) => void): () => void;
}
