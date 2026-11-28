// AI のラベル付けの IPC の口(詳細設計 §15.9、機能設計 §14.4)。チャネル・値の形・理由のコード・引数の検証関数を持つ。
// どの値にも鍵・ポート・pid・導入先のパス・token・パノラマの画像・署名付き URL を載せない(§15.9.1 の不変条件)。
import type { AiMeshStatus } from './mesh-api.ts';
import type { AiBimStatus } from './bim-api.ts';
import type { PlateAvailability } from './plate-api.ts';
import type { Result } from './result.ts';

export const AI_CHANNELS = {
  status: 'ai:status',
  install: 'ai:install',
  installConsent: 'ai:install-consent',
  installCancel: 'ai:install-cancel',
  tokenSet: 'ai:token-set',
  tokenClear: 'ai:token-clear',
  openGuide: 'ai:open-guide',
  openInstallLog: 'ai:open-install-log',
  panoramas: 'ai:panoramas',
  prepare: 'ai:prepare',
  segmentPano: 'ai:segment-pano',
  cancel: 'ai:cancel',
  cloudVersion: 'ai:cloud-version',
  labelsList: 'labels:list',
  labelsLoad: 'labels:load',
  labelsSave: 'labels:save',
  labelsRename: 'labels:rename',
  labelsDelete: 'labels:delete',
} as const;

/** M→R の知らせ。 */
export const AI_EVENTS = {
  changed: 'ai:changed',
  installProgress: 'ai:install-progress',
} as const;

// ---- 理由のコード(§15.9.2)。文言は辞書の aiLabel にだけ置く ----

export const AI_JUDGE_REASONS = [
  'notInstalled', 'noGpu', 'oldDriver', 'noSamWeights', 'lowMemory', 'recordBroken', 'apiMismatch', 'probeTimeout', 'probeFailed', 'noTier', 'providerLimits',
  // CPU のみの形の推論の部品では AI のラベル付けを使えない(詳細設計 §17.7.12)。
  'cpuOnly',
] as const;
/** 段を自動へ戻した理由(hostMemory は PC のメモリ不足。タスク §4.2 の 6)。 */
export const AI_FALLBACK_REASONS = ['modelMissing', 'gpuMemory', 'hostMemory'] as const;
/** そのパノラマを飛ばす(Result の skipped)。 */
export const AI_SKIP_REASONS = ['panoNetwork', 'panoNotFound', 'panoCorrupt', 'faceFormat', 'faceTimeout', 'faceModel', 'responseShape'] as const;
/** 実行を止める(Result の inference)。 */
export const AI_STOP_REASONS = [
  'inferenceDown', 'inferenceResponse', 'startFailed', 'wslNetwork', 'portConflict', 'gpuMemory', 'cloudUnreadable', 'memory', 'disk', 'tooBroad', 'workFile', 'translateFailed',
  'providerAuth', 'providerRateLimit', 'providerQuota', 'providerUnavailable',
] as const;
/** 知らせ(使えるが注意の要るもの。判定は変えない。§15.5.5)。 */
export const AI_NOTICE_REASONS = ['samSlow'] as const;
export const AI_INSTALL_REASONS = [
  'unsupportedOs', 'noGpu', 'oldDriver', 'lowMemory', 'noDisk', 'noWsl', 'wslNoGpu', 'packageHash', 'manifest', 'envFailed', 'verifyFailed', 'gated', 'fetchFailed', 'cancelled', 'noUv',
  // 形の確かめ(verify env)の通らなかった理由(詳細設計 §15.5.9)。
  'verifyTorch', 'verifyCuda', 'verifySam', 'verifyLlamaMissing', 'verifyLlamaTag', 'verifyLlamaCuda', 'verifyOpen3d',
] as const;

export type AiJudgeReason = (typeof AI_JUDGE_REASONS)[number];
export type AiFallbackReason = (typeof AI_FALLBACK_REASONS)[number];
export type AiSkipReason = (typeof AI_SKIP_REASONS)[number];
export type AiStopReason = (typeof AI_STOP_REASONS)[number];
export type AiInstallReason = (typeof AI_INSTALL_REASONS)[number];
export type AiNoticeReason = (typeof AI_NOTICE_REASONS)[number];
export type AiReason = AiJudgeReason | AiFallbackReason | AiSkipReason | AiStopReason | AiNoticeReason | AiInstallReason;

/** 6 区分の和(重なるコードは 1 つに数える)。 */
export const AI_REASONS: readonly AiReason[] = [...new Set<AiReason>([...AI_JUDGE_REASONS, ...AI_FALLBACK_REASONS, ...AI_SKIP_REASONS, ...AI_STOP_REASONS, ...AI_NOTICE_REASONS, ...AI_INSTALL_REASONS])];

export const isAiReason = (v: unknown): v is AiReason => (AI_REASONS as readonly unknown[]).includes(v);

// ---- 値の形 ----

export type AiMethod = 'word' | 'sentence';
export const AI_METHODS: readonly AiMethod[] = ['word', 'sentence'];
/** 'auto' か段の番号(1〜4)。 */
export type TierSetting = 'auto' | number;

export type AiJudgement = 'usable' | 'unusable' | 'probing' | 'notInstalled';
export type AiProcessState = 'unavailable' | 'stopped' | 'preparing' | 'idle' | 'busy' | 'stopping' | 'failed';
/** continueCpu は CPU のみの形の申し出を受けて続ける(詳細設計 §17.7.12)。continueOlder は同じか古い版の配布物の確かめを受けて続ける(§15.5.6)。 */
export type AiInstallOp = 'install' | 'update' | 'rollback' | 'remove' | 'continueWsl' | 'continueCpu' | 'continueOlder';
export const AI_INSTALL_OPS: readonly AiInstallOp[] = ['install', 'update', 'rollback', 'remove', 'continueWsl', 'continueCpu', 'continueOlder'];
/** 導入・更新の配布物の源(§15.5.6)。bundled は exe に同梱の配布物、file は OS のファイルの選択。 */
export type AiInstallSource = 'bundled' | 'file';
export const AI_INSTALL_SOURCES: readonly AiInstallSource[] = ['bundled', 'file'];

/** 実行の錠の持ち主(run-lock.ts。詳細設計 §16.1.4・§17.1.6)。AI のラベル付け・メッシュ化・タイル化メッシュ・プレートの読み取り・部材の当てはめ。 */
export const RUN_OWNERS = ['label', 'mesh', 'meshTiled', 'plate', 'bim'] as const;
export type RunOwner = (typeof RUN_OWNERS)[number];
export const isRunOwner = (v: unknown): v is RunOwner => (RUN_OWNERS as readonly unknown[]).includes(v);

/** 進行中の導入の操作と段。 */
export interface AiJob {
  readonly op: AiInstallOp;
  readonly stage: AiInstallStage;
}

export type AiInstallStage =
  | 'select' | 'askOlder' | 'extract' | 'hash' | 'check' | 'env' | 'verifyEnv' | 'askWsl' | 'askCpu' | 'wslImage' | 'wslImport' | 'wslSetup' | 'selectModels' | 'consent' | 'fetch' | 'verifySample' | 'record' | 'cleanup';

export interface AiStatus {
  readonly provider: string;
  readonly installed: boolean;
  readonly version: string | null;
  readonly judgement: AiJudgement;
  readonly reasons: readonly AiReason[];
  readonly modes: readonly AiMethod[];
  readonly tiers: readonly number[];
  readonly autoTier: number | null;
  readonly tier: number | null;
  readonly tierFallback: readonly AiReason[];
  readonly process: { readonly state: AiProcessState; readonly stage?: 'starting' | 'verifying' | 'loading' | 'connecting' };
  readonly form: 'native' | 'wsl' | null;
  readonly precision: string | null;
  readonly gpu: { readonly name: string; readonly totalMiB: number; readonly freeMiB: number } | null;
  readonly models: readonly { readonly id: string; readonly licenseName: string }[];
  readonly tokenSaved: boolean;
  readonly job: AiJob | null;
  /** 知らせ(今は samSlow だけ)。 */
  readonly notices: readonly AiNoticeReason[];
  /** 実行の錠の持ち主(実行が無ければ null。AI のラベル付け・プレートの読み取り・メッシュ化などは 1 つずつ。詳細設計 §16.9.1・§17.1.6)。 */
  readonly running: RunOwner | null;
  /** プレートの読み取りを使えるかと理由・OCR の部品(詳細設計 §16.9.1)。 */
  readonly plates: PlateAvailability;
  /** メッシュ化の判定(詳細設計 §17.3.2)。 */
  readonly mesh: AiMeshStatus;
  /** 部材の当てはめの可否と理由(詳細設計 §18.3.2)。 */
  readonly bim: AiBimStatus;
  /** exe に同梱の推論の部品の版(無ければ null。§15.5.6)。 */
  readonly bundledVersion: string | null;
}

/** 点検の 1 行(機能設計 §14.2.2)。ok が偽なら reason。 */
export interface AiCheckRow {
  readonly item: string;
  readonly ok: boolean;
  readonly reason?: AiInstallReason;
}

/** 同意を求めるモデルの表の 1 行(機能設計 §14.2.3)。 */
export interface AiConsentModel {
  readonly id: string;
  readonly licenseName: string;
  readonly licenseUrl: string;
  readonly gated: boolean;
  readonly sizeBytes: number;
}

export interface AiInstallProgress {
  readonly stage: AiInstallStage;
  readonly done: number;
  readonly total: number;
  readonly checks?: readonly AiCheckRow[];
  readonly models?: readonly AiConsentModel[];
  /** 古さの問い(askOlder)の版。picked は選んだ配布物、bundled は同梱の版(§15.5.3)。 */
  readonly versions?: { readonly picked: string; readonly bundled: string };
  readonly failure?: AiInstallReason;
  /** 段の中の細かい進み(詳細設計 §15.5.8)。子の出力の原文は載せず、種別と引数だけを運ぶ。 */
  readonly detail?: AiInstallDetail;
}

/** 段の中の細かい進みの種別(詳細設計 §15.5.8)。文言は辞書の aiLabel.install.detail.<種別> に置く。 */
export const AI_INSTALL_DETAIL_KINDS = ['python', 'venv', 'resolve', 'prepare', 'download', 'install', 'installDone', 'fetchFile', 'extract', 'script'] as const;
export type AiInstallDetailKind = (typeof AI_INSTALL_DETAIL_KINDS)[number];

/** 段の中の細かい進み。name はパッケージ・Python の本体・スクリプトの名前(1〜80 字の英数字・.・_・-・+)、sizeMiB は大きさ、done / total は数、percent は 0〜100。 */
export interface AiInstallDetail {
  readonly kind: AiInstallDetailKind;
  readonly name?: string;
  readonly sizeMiB?: number;
  readonly done?: number;
  readonly total?: number;
  readonly percent?: number;
}

export type Vec3Tuple = readonly [number, number, number];
/** [w, x, y, z](BE の core の rotateByQuat と同じ並び)。 */
export type QuatTuple = readonly [number, number, number, number];

export interface AiPanorama {
  readonly imageId: number;
  readonly datasetId: number;
  /** サイト座標。 */
  readonly position: Vec3Tuple;
  readonly hidden: boolean;
}

export interface AiPrepareRequest {
  readonly handle: number;
  readonly method: AiMethod;
  readonly text: string;
  readonly count: number;
}

export interface AiPrepared {
  readonly samPrompt: string;
}

export interface AiSegmentRequest {
  readonly handle: number;
  readonly imageId: number;
  readonly method: AiMethod;
  readonly text: string;
  readonly threshold: number;
  readonly requestId: number;
}

/** union・edge は 4,096 × 2,048 の 1 ビットの格子(各 1 MiB)。 */
export interface AiSegmented {
  readonly union: Uint8Array;
  readonly edge: Uint8Array;
  readonly objects: number;
  readonly pose: { readonly position: Vec3Tuple; readonly quaternion: QuatTuple };
}

/** 点群の版(§15.8.3)。 */
export interface CloudVersion {
  readonly metadataSha256: string;
  readonly hierarchySha256: string;
  readonly octreeLength: number;
}

export interface LabelBounds {
  readonly min: Vec3Tuple;
  readonly max: Vec3Tuple;
}

/** ラベルの記録(§15.8.1)。superseded は main だけが書く。 */
export interface LabelRecord {
  readonly schemaVersion: 1;
  readonly name: string;
  readonly color: number;
  readonly createdAt: string;
  readonly method: AiMethod;
  readonly prompt: string;
  readonly samPrompt: string;
  readonly models: readonly { readonly id: string; readonly revision: string }[];
  readonly tier: number;
  readonly precision: string;
  readonly form: string;
  readonly conditions: { readonly radius: number; readonly ratio: number; readonly threshold: number };
  readonly panoramas: readonly { readonly imageId: number; readonly radius: number }[];
  readonly skipped: Readonly<Record<string, number>>;
  /** データセットの ID(10 進の文字列)→ 版。確かめられなければ null。 */
  readonly datasets: Readonly<Record<string, CloudVersion | null>>;
  readonly pointCount: number;
  readonly bounds: LabelBounds;
  readonly pointsFile: { readonly name: 'points.svl'; readonly size: number; readonly sha256: string };
  readonly superseded?: true;
}

export interface LabelRow {
  readonly id: string;
  readonly name: string;
  readonly color: number;
  readonly createdAt: string;
  readonly pointCount: number;
  readonly bounds: LabelBounds | null;
  readonly datasets: Readonly<Record<string, CloudVersion | null>>;
  readonly readable: boolean;
  /** 読めないときの理由。 */
  readonly reason: 'schema' | 'shape' | 'pointsMissing' | null;
}

export interface LabelSaveRequest {
  readonly handle: number;
  /** pointsFile は main が求めて書く。 */
  readonly record: Omit<LabelRecord, 'pointsFile' | 'superseded'>;
  readonly points: Uint8Array;
  readonly replaceId: string | null;
}

export const AI_LIMITS = {
  wordMax: 64,
  sentenceMax: 500,
  countMax: 100_000,
  consentMax: 64,
  tokenMin: 8,
  tokenMax: 256,
  cloudVersionMax: 64,
  labelIdMax: 128,
  labelNameMax: 64,
  /** 1 面の物の上限(§15.2.1)。 */
  objectsPerFace: 64,
  labelPointsMax: 20_000_000,
  labelFileBytesMax: 128 * 1024 * 1024,
} as const;

/**
 * 一時ファイルの予算(機能設計 §14.9.2)。ai:prepare は 枚数 × fileBytes が totalBytes を超える、または空きが その量 + marginBytes に満たなければ
 * inference の disk で始めない(detail は要る空きのバイト数。最大の枚数は floor(totalBytes / fileBytes) と空きから求まる)。
 */
export const AI_WORK_BUDGET = {
  /** 1 枚あたり約 7 MiB(切り出し 1 MiB・縁 1 MiB・奥行き 4 MiB・不明の印 0.25 MiB と見出し)。 */
  fileBytes: 7 * 1024 * 1024,
  totalBytes: 10 * 1024 * 1024 * 1024,
  marginBytes: 2 * 1024 * 1024 * 1024,
} as const;

/** renderer の橋の AI の部分(SiteVantageBridge が持つ)。 */
export interface AiBridge {
  aiStatus(): Promise<Result<AiStatus>>;
  aiInstall(op: AiInstallOp, source?: AiInstallSource): Promise<Result<void>>;
  aiInstallConsent(modelIds: readonly string[], agreed: boolean): Promise<Result<void>>;
  aiInstallCancel(): Promise<Result<void>>;
  aiTokenSet(token: string): Promise<Result<void>>;
  aiTokenClear(): Promise<Result<void>>;
  /** 導入のガイドを OS で開く(§15.5.6)。 */
  aiOpenGuide(): Promise<Result<AiGuideOpened>>;
  /** 導入のログを OS のファイルの管理で選んで開く(§15.5.8)。ログが無ければ notFound。 */
  aiOpenInstallLog(): Promise<Result<void>>;
  aiPanoramas(handle: number): Promise<Result<AiPanorama[]>>;
  aiPrepare(request: AiPrepareRequest): Promise<Result<AiPrepared>>;
  aiSegmentPano(request: AiSegmentRequest): Promise<Result<AiSegmented>>;
  aiCancel(requestId: number): Promise<Result<void>>;
  aiCloudVersion(handle: number, datasetIds: readonly number[]): Promise<Result<Record<string, CloudVersion | null>>>;
  labelsList(handle: number): Promise<Result<LabelRow[]>>;
  labelsLoad(handle: number, id: string): Promise<Result<Uint8Array>>;
  labelsSave(request: LabelSaveRequest): Promise<Result<{ id: string }>>;
  labelsRename(handle: number, id: string, name: string): Promise<Result<void>>;
  labelsDelete(handle: number, id: string): Promise<Result<void>>;
  onAiChanged(listener: (status: AiStatus) => void): () => void;
  onAiInstallProgress(listener: (progress: AiInstallProgress) => void): () => void;
}

// ---- 設定(§15.9.3、機能設計 §14.12) ----

/** 推論の口の種類として設定が受ける値(provider-registry.ts の PROVIDERS と同じ種類。§15.17.5)。 */
export const AI_PROVIDER_KINDS = ['local'] as const;

export interface AiLabelSettings {
  readonly method: AiMethod;
  /** m。5〜30 の整数。 */
  readonly radius: number;
  /** 0.1〜1 の 0.1 刻み(タスク §4.2 の 7)。 */
  readonly ratio: number;
  /** 0.1〜0.9 の 0.05 刻み。 */
  readonly threshold: number;
  readonly tier: TierSetting;
  readonly provider: string;
}

export const DEFAULT_AI_LABEL_SETTINGS: AiLabelSettings = { method: 'word', radius: 15, ratio: 0.5, threshold: 0.5, tier: 'auto', provider: 'local' };

const onStep = (v: number, step: number): boolean => Math.abs(v / step - Math.round(v / step)) < 1e-9;
const finiteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export const isAiMethod = (v: unknown): v is AiMethod => v === 'word' || v === 'sentence';
export const isAiRadius = (v: unknown): v is number => finiteNumber(v) && Number.isInteger(v) && v >= 5 && v <= 30;
export const isAiRatio = (v: unknown): v is number => finiteNumber(v) && v >= 0.1 - 1e-9 && v <= 1 + 1e-9 && onStep(v, 0.1);
export const isAiThreshold = (v: unknown): v is number => finiteNumber(v) && v >= 0.1 - 1e-9 && v <= 0.9 + 1e-9 && onStep(v, 0.05);
export const isTierSetting = (v: unknown): v is TierSetting => v === 'auto' || (finiteNumber(v) && Number.isInteger(v) && v >= 1 && v <= 4);
export const isAiProviderKind = (v: unknown): v is string => (AI_PROVIDER_KINDS as readonly unknown[]).includes(v);

const AI_LABEL_KEYS = ['method', 'radius', 'ratio', 'threshold', 'tier', 'provider'] as const;
const AI_LABEL_CHECKS: Readonly<Record<(typeof AI_LABEL_KEYS)[number], (v: unknown) => boolean>> = {
  method: isAiMethod,
  radius: isAiRadius,
  ratio: isAiRatio,
  threshold: isAiThreshold,
  tier: isTierSetting,
  provider: isAiProviderKind,
};

const isPlainRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** settings.json の aiLabel を項目ごとに確かめる。無い・範囲の外・表に無い種類はその項目だけ既定。 */
export function readAiLabelSettings(v: unknown): AiLabelSettings {
  const o = isPlainRecord(v) ? v : {};
  const pick = <K extends (typeof AI_LABEL_KEYS)[number]>(key: K): AiLabelSettings[K] => (AI_LABEL_CHECKS[key](o[key]) ? (o[key] as AiLabelSettings[K]) : DEFAULT_AI_LABEL_SETTINGS[key]);
  return { method: pick('method'), radius: pick('radius'), ratio: pick('ratio'), threshold: pick('threshold'), tier: pick('tier'), provider: pick('provider') };
}

/** settings:update の aiLabel。6 つの部分ごとに受け、知らないキー・範囲の外は null(invalidArgument)。 */
export function parseAiLabelPatch(v: unknown): Partial<AiLabelSettings> | null {
  if (!isPlainRecord(v)) return null;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(v)) {
    const check = (AI_LABEL_CHECKS as Readonly<Record<string, (v: unknown) => boolean>>)[key];
    if (check === undefined || !Object.hasOwn(AI_LABEL_CHECKS, key) || !check(value)) return null;
    out[key] = value;
  }
  return out as Partial<AiLabelSettings>;
}

// ---- 口の引数の検証(§15.9.1)。形が違う・上限を超える・余分なキーは null か偽(受け口が invalidArgument にする) ----

const isPositiveSafeInt = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0;
const isSafeCount = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
/** 余分なキーと欠けたキーを拒む。 */
const hasExactKeys = (o: Record<string, unknown>, keys: readonly string[]): boolean => {
  const own = Object.keys(o);
  return own.length === keys.length && keys.every((k) => Object.hasOwn(o, k));
};
// 文字数は符号位置で数える(サロゲートの組を 1 字)。
const charCount = (s: string): number => [...s].length;
// 制御文字(C0・DEL・C1)。改行とタブも含む。
const CONTROL_RE = /[\u0000-\u001f\u007f-\u009f]/;

/** 開いたサイトの取り回し番号(正の整数)。 */
export const isAiHandle = (v: unknown): v is number => isPositiveSafeInt(v);
/** ai:segment-pano・ai:cancel の要求 ID(正の安全な整数)。 */
export const isAiRequestId = (v: unknown): v is number => isPositiveSafeInt(v);
export const isAiInstallOp = (v: unknown): v is AiInstallOp => (AI_INSTALL_OPS as readonly unknown[]).includes(v);
export const isAiInstallSource = (v: unknown): v is AiInstallSource => (AI_INSTALL_SOURCES as readonly unknown[]).includes(v);

/** ai:open-guide の成功の値。file はガイドを開いた、folder は在るフォルダを開いた(§15.5.6)。 */
export interface AiGuideOpened {
  readonly opened: 'file' | 'folder';
}

const versionParts = (v: string): number[] => v.split('.').map((n) => Number(n));

/** 推論の部品の版(<数>.<数>.<数>)を数として左から比べる。a が古ければ負、同じなら 0、新しければ正(§15.5.3)。 */
export function compareInferenceVersions(a: string, b: string): number {
  const x = versionParts(a);
  const y = versionParts(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d !== 0) return d < 0 ? -1 : 1;
  }
  return 0;
}

/** 同梱の版で勧める操作(§15.5.6)。未導入なら install、導入済みで同梱の版が今の版より新しければ update、他は null。 */
export function bundledOffer(installed: boolean, current: string | null, bundled: string | null): 'install' | 'update' | null {
  if (bundled === null) return null;
  if (!installed) return 'install';
  if (current === null) return null;
  return compareInferenceVersions(bundled, current) > 0 ? 'update' : null;
}

/** ai:token-set の token(8〜256 字の [A-Za-z0-9_-])。 */
export const isAiToken = (v: unknown): v is string => typeof v === 'string' && v.length >= AI_LIMITS.tokenMin && v.length <= AI_LIMITS.tokenMax && /^[A-Za-z0-9_-]+$/.test(v);

/** ai:install-consent のモデルの ID の列(重ならない空でない文字列、64 件まで)。manifest.json にあるかは導入のジョブが確かめる。 */
export function parseConsentIds(v: unknown): string[] | null {
  if (!Array.isArray(v) || v.length > AI_LIMITS.consentMax) return null;
  if (!v.every((id) => typeof id === 'string' && id.length > 0 && id.length <= 256)) return null;
  return new Set(v).size === v.length ? [...(v as string[])] : null;
}

/** 指示: 語は 1〜64 字、文は 1〜500 字。制御文字を含まない。 */
export function isAiPromptText(method: AiMethod, v: unknown): v is string {
  if (typeof v !== 'string' || CONTROL_RE.test(v)) return false;
  const n = charCount(v);
  return n >= 1 && n <= (method === 'word' ? AI_LIMITS.wordMax : AI_LIMITS.sentenceMax);
}

export function parseAiPrepare(v: unknown): AiPrepareRequest | null {
  if (!isPlainRecord(v) || !hasExactKeys(v, ['handle', 'method', 'text', 'count'])) return null;
  const { handle, method, text, count } = v;
  if (!isAiHandle(handle) || !isAiMethod(method) || !isAiPromptText(method, text)) return null;
  if (!isPositiveSafeInt(count) || count > AI_LIMITS.countMax) return null;
  return { handle, method, text, count };
}

export function parseAiSegment(v: unknown): AiSegmentRequest | null {
  if (!isPlainRecord(v) || !hasExactKeys(v, ['handle', 'imageId', 'method', 'text', 'threshold', 'requestId'])) return null;
  const { handle, imageId, method, text, threshold, requestId } = v;
  if (!isAiHandle(handle) || !isSafeCount(imageId) || !isAiMethod(method) || !isAiPromptText(method, text)) return null;
  if (!isAiThreshold(threshold) || !isAiRequestId(requestId)) return null;
  return { handle, imageId, method, text, threshold, requestId };
}

/** ai:cloud-version のデータセットの ID の列(64 件まで)。開いたサイトのものかは AiService が確かめる。 */
export function parseCloudVersionIds(v: unknown): number[] | null {
  if (!Array.isArray(v) || v.length > AI_LIMITS.cloudVersionMax || !v.every(isSafeCount)) return null;
  return [...(v as number[])];
}

/** ラベル ID(空でない 128 字までの文字列)。形の細部は保存先が確かめる。 */
export const isLabelId = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= AI_LIMITS.labelIdMax;

/** ラベルの名前: 前後の空白を除いて 1〜64 字。除いた名前を返す。 */
export function normalizeAiLabelName(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const name = v.trim();
  return name.length > 0 && charCount(name) <= AI_LIMITS.labelNameMax ? name : null;
}

const isFiniteNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isVec3 = (v: unknown): v is Vec3Tuple => Array.isArray(v) && v.length === 3 && v.every(isFiniteNum);
const isHex64 = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);
const isShort = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;
const isCloudVersionValue = (v: unknown): v is CloudVersion =>
  isPlainRecord(v) && hasExactKeys(v, ['metadataSha256', 'hierarchySha256', 'octreeLength']) && isHex64(v['metadataSha256']) && isHex64(v['hierarchySha256']) && isSafeCount(v['octreeLength']);

const LABEL_RECORD_KEYS = ['schemaVersion', 'name', 'color', 'createdAt', 'method', 'prompt', 'samPrompt', 'models', 'tier', 'precision', 'form', 'conditions', 'panoramas', 'skipped', 'datasets', 'pointCount', 'bounds'] as const;

/** labels:save の記録の中身(§15.8.1 のキーと型・上限。pointsFile と superseded は main が書くので受けない)。 */
export function isLabelRecordInput(v: unknown): v is LabelSaveRequest['record'] {
  if (!isPlainRecord(v) || !hasExactKeys(v, LABEL_RECORD_KEYS) || v['schemaVersion'] !== 1) return false;
  if (normalizeAiLabelName(v['name']) === null || !(Number.isInteger(v['color']) && (v['color'] as number) >= 0 && (v['color'] as number) <= 11)) return false;
  if (!isShort(v['createdAt'], 64) || Number.isNaN(Date.parse(v['createdAt']))) return false;
  if (!isAiMethod(v['method']) || !isShort(v['prompt'], AI_LIMITS.sentenceMax) || !isShort(v['samPrompt'], AI_LIMITS.sentenceMax)) return false;
  const models = v['models'];
  if (!Array.isArray(models) || models.length > 16 || !models.every((m) => isPlainRecord(m) && hasExactKeys(m, ['id', 'revision']) && isShort(m['id'], 256) && isShort(m['revision'], 256))) return false;
  if (!isSafeCount(v['tier']) || !isShort(v['precision'], 64) || !isShort(v['form'], 64)) return false;
  const c = v['conditions'];
  if (!isPlainRecord(c) || !hasExactKeys(c, ['radius', 'ratio', 'threshold']) || !isFiniteNum(c['radius']) || !isFiniteNum(c['ratio']) || !isFiniteNum(c['threshold'])) return false;
  const panoramas = v['panoramas'];
  if (!Array.isArray(panoramas) || panoramas.length > AI_LIMITS.countMax || !panoramas.every((p) => isPlainRecord(p) && hasExactKeys(p, ['imageId', 'radius']) && isSafeCount(p['imageId']) && isFiniteNum(p['radius']))) return false;
  const skipped = v['skipped'];
  if (!isPlainRecord(skipped) || !Object.entries(skipped).every(([k, n]) => k.length <= 64 && isSafeCount(n))) return false;
  const datasets = v['datasets'];
  if (!isPlainRecord(datasets) || !Object.entries(datasets).every(([k, d]) => /^\d{1,10}$/.test(k) && (d === null || isCloudVersionValue(d)))) return false;
  if (!isSafeCount(v['pointCount']) || v['pointCount'] > AI_LIMITS.labelPointsMax) return false;
  const b = v['bounds'];
  return isPlainRecord(b) && hasExactKeys(b, ['min', 'max']) && isVec3(b['min']) && isVec3(b['max']) && b['min'].every((x, i) => x <= (b['max'] as Vec3Tuple)[i]!);
}

/** labels:save。点の指しは 128 MiB までのバイト列で、中身の検証(§15.8.2)は main の LabelRepository が書く前に通す。 */
export function parseLabelSave(v: unknown): LabelSaveRequest | null {
  if (!isPlainRecord(v) || !hasExactKeys(v, ['handle', 'record', 'points', 'replaceId'])) return null;
  const { handle, record, points, replaceId } = v;
  if (!isAiHandle(handle) || !isLabelRecordInput(record)) return null;
  if (!(points instanceof Uint8Array) || points.byteLength > AI_LIMITS.labelFileBytesMax) return null;
  if (replaceId !== null && !isLabelId(replaceId)) return null;
  return { handle, record, points, replaceId };
}

// ---- 知らせの形の確かめ(preload が購読で使う。形が違う値は渡さない) ----

export const isAiStatus = (v: unknown): v is AiStatus =>
  isPlainRecord(v) && typeof v['provider'] === 'string' && typeof v['installed'] === 'boolean' && typeof v['judgement'] === 'string' && Array.isArray(v['reasons']) && isPlainRecord(v['process']);

export const isAiInstallProgress = (v: unknown): v is AiInstallProgress =>
  isPlainRecord(v) && typeof v['stage'] === 'string' && typeof v['done'] === 'number' && typeof v['total'] === 'number' && (v['detail'] === undefined || isAiInstallDetail(v['detail']));

/** detail の name の形(§15.5.8)。 */
export const AI_INSTALL_DETAIL_NAME_RE = /^[A-Za-z0-9._+-]{1,80}$/;
const DETAIL_KEYS = ['kind', 'name', 'sizeMiB', 'done', 'total', 'percent'];

/** 段の中の細かい進みの形(知らない鍵・形の違う値・done > total を拒む)。 */
export function isAiInstallDetail(v: unknown): v is AiInstallDetail {
  if (!isPlainRecord(v) || !Object.keys(v).every((k) => DETAIL_KEYS.includes(k))) return false;
  if (!(AI_INSTALL_DETAIL_KINDS as readonly unknown[]).includes(v['kind'])) return false;
  const name = v['name'];
  if (name !== undefined && (typeof name !== 'string' || !AI_INSTALL_DETAIL_NAME_RE.test(name))) return false;
  const size = v['sizeMiB'];
  if (size !== undefined && (typeof size !== 'number' || !Number.isFinite(size) || size < 0 || size > 1_000_000)) return false;
  const percent = v['percent'];
  if (percent !== undefined && (typeof percent !== 'number' || !Number.isFinite(percent) || percent < 0 || percent > 100)) return false;
  const count = (x: unknown): boolean => x === undefined || (typeof x === 'number' && Number.isSafeInteger(x) && x >= 0);
  if (!count(v['done']) || !count(v['total'])) return false;
  return v['done'] === undefined || v['total'] === undefined || (v['done'] as number) <= (v['total'] as number);
}
