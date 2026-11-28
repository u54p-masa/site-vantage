// メッシュ化の IPC の口(詳細設計 §17.3.1・§17.3.2、機能設計 §16.7)。チャネル名・DTO・理由のコード・引数の検証・条件の範囲と検証
// checkMeshConditions・印のビット・記録の検証 parseMeshRecord を持つ。main と renderer が同じ関数を使う。shared は Node も electron も import しない。
// どの値にもファイルのパス・鍵・ポート・推論の部品の中のパスを載せない(§17.3.1 の不変条件)。
import type { CloudVersion, QuatTuple, Vec3Tuple } from './ai-api.ts';
import { type CropBox, CROP_MAX_SIZE, CROP_MIN_SIZE, parseCropBox } from './crop.ts';
import type { Result } from './result.ts';

export type { QuatTuple, Vec3Tuple };

export const MESH_CHANNELS = {
  prepare: 'mesh:prepare',
  pano: 'mesh:pano',
  panoDepth: 'mesh:pano-depth',
  points: 'mesh:points',
  build: 'mesh:build',
  comparePano: 'mesh:compare-pano',
  cancel: 'mesh:cancel',
  panoImage: 'mesh:pano-image',
  list: 'mesh:list',
  load: 'mesh:load',
  save: 'mesh:save',
  delete: 'mesh:delete',
  glb: 'mesh:glb',
  exportPly: 'mesh:export-ply',
  discard: 'mesh:discard',
} as const;

/** M→R の知らせ。 */
export const MESH_EVENTS = { progress: 'mesh:progress' } as const;

// ---- 理由のコード(§17.3.2)。文言は辞書の mesh にだけ置く ----

/** 可否(mesh-judge.ts)。 */
export const MESH_JUDGE_REASONS = ['notInstalled', 'probing', 'meshUnsupported'] as const;
/** 段階を飛ばす。 */
export const MESH_STAGE_SKIP_REASONS = ['noGpu', 'noDepthModel', 'gpuMemory', 'conditionOff', 'noSam', 'noSentenceTier', 'noDepthEstimate'] as const;
/** 準備の拒否(busy は使っている機能の名前、disk・memory は要る量を添える)。 */
export const MESH_PREPARE_REASONS = ['busy', 'rangeMismatch', 'datasetNotReady', 'noPanoramas', 'tooManyPoints', 'disk', 'memory'] as const;
/** パノラマを飛ばす。 */
export const MESH_PANO_SKIP_REASONS = [
  'panoNetwork', 'panoNotFound', 'panoCorrupt', 'faceFormat', 'faceTimeout', 'faceModel', 'responseShape', 'gpuMemory', 'scaleMismatch', 'noDepthPixels',
] as const;
/** 実行の失敗(cloudUnreadable は §2.10 の種別、memory・disk は要る量を添える)。 */
export const MESH_STOP_REASONS = [
  'badRange', 'inputIncomplete', 'tooFewPoints', 'tooManyPoints', 'voxelMemory', 'noDepth', 'cloudUnreadable', 'inferenceDown', 'inferenceResponse', 'memory', 'disk', 'timeout', 'buildFailed', 'emptyMesh',
] as const;
/** 保存・書き出しの失敗(保存先の種別は Result の種別そのもので返す)。 */
export const MESH_SAVE_REASONS = ['tooLarge', 'writeFailed', 'noSpace'] as const;

export type MeshJudgeReason = (typeof MESH_JUDGE_REASONS)[number];
export type MeshStageSkipReason = (typeof MESH_STAGE_SKIP_REASONS)[number];
export type MeshPrepareReason = (typeof MESH_PREPARE_REASONS)[number];
export type MeshPanoSkipReason = (typeof MESH_PANO_SKIP_REASONS)[number];
export type MeshStopReason = (typeof MESH_STOP_REASONS)[number];
export type MeshSaveReason = (typeof MESH_SAVE_REASONS)[number];
export type MeshReason = MeshJudgeReason | MeshStageSkipReason | MeshPrepareReason | MeshPanoSkipReason | MeshStopReason | MeshSaveReason;

/** 6 区分の和(重なるコードは 1 つに数える)。 */
export const MESH_REASONS: readonly MeshReason[] = [
  ...new Set<MeshReason>([...MESH_JUDGE_REASONS, ...MESH_STAGE_SKIP_REASONS, ...MESH_PREPARE_REASONS, ...MESH_PANO_SKIP_REASONS, ...MESH_STOP_REASONS, ...MESH_SAVE_REASONS]),
];

export const isMeshReason = (v: unknown): v is MeshReason => (MESH_REASONS as readonly unknown[]).includes(v);

// ---- 印(§17.2.3) ----

/** 面ごとの 1 バイトの印のビット。 */
export const MESH_MARK = { far: 1, filled: 2, suspect: 4, pointed: 8 } as const;
export type MeshMarkKind = keyof typeof MESH_MARK;
/** 描く順(上に出す順の逆)。値の小さい順で、指摘が最も上。 */
export const MESH_MARK_KINDS: readonly MeshMarkKind[] = ['far', 'filled', 'suspect', 'pointed'];
/** 全部のビットの和(15)。これを超える印は不正。 */
export const MESH_MARK_ALL = 15;

// ---- 段階(機能設計 §16.4.1) ----

export const MESH_STAGES = ['read', 'thin', 'poisson', 'membrane', 'holes', 'clip', 'color', 'pointing'] as const;
export type MeshStage = (typeof MESH_STAGES)[number];
/** 推論の部品の段の名前(§17.7.4)。normals は段階 2 の後半に当たる。 */
export const MESH_BUILD_STAGES = ['normals', 'poisson', 'membrane', 'holes', 'clip', 'color'] as const;
export type MeshBuildStage = (typeof MESH_BUILD_STAGES)[number];
export type MeshProgressStage = MeshStage | MeshBuildStage;

export interface MeshPlanItem {
  readonly stage: MeshStage;
  readonly state: 'run' | 'skip';
  readonly reason?: MeshReason;
}

export interface MeshMaskPlan {
  readonly state: 'run' | 'skip';
  readonly reason?: MeshReason;
}

// ---- 条件(§17.2.2、機能設計 §16.6) ----

export type MeshDepthSetting = 'auto' | number;

export interface MeshConditions {
  /** m。0.01〜0.10 の 0.01 刻み。 */
  readonly voxelSize: number;
  /** 'auto' か 9〜12 の整数。 */
  readonly depth: MeshDepthSetting;
  /** %。0〜10 の 0.5 刻み。 */
  readonly densityPercent: number;
  /** m。0.01〜0.20 の 0.01 刻み。 */
  readonly distanceThreshold: number;
  readonly holeFill: boolean;
  /** 0.2〜1.0 の 0.1 刻み。 */
  readonly opacity: number;
}

export const DEFAULT_MESH_CONDITIONS: MeshConditions = { voxelSize: 0.02, depth: 'auto', densityPercent: 1, distanceThreshold: 0.05, holeFill: true, opacity: 0.5 };

/** 刻みと範囲の幅(1e-9)。 */
const EPS = 1e-9;
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const onStep = (v: number, step: number): boolean => Math.abs(v - Math.round(v / step) * step) <= EPS;
const inStepRange = (v: unknown, min: number, max: number, step: number): v is number => finite(v) && v >= min - EPS && v <= max + EPS && onStep(v, step);

export const MESH_CONDITION_RANGES = {
  voxelSize: { min: 0.01, max: 0.1, step: 0.01 },
  depth: { min: 9, max: 12 },
  densityPercent: { min: 0, max: 10, step: 0.5 },
  distanceThreshold: { min: 0.01, max: 0.2, step: 0.01 },
  opacity: { min: 0.2, max: 1, step: 0.1 },
} as const;

const R = MESH_CONDITION_RANGES;
const CONDITION_CHECKS: Readonly<Record<keyof MeshConditions, (v: unknown) => boolean>> = {
  voxelSize: (v) => inStepRange(v, R.voxelSize.min, R.voxelSize.max, R.voxelSize.step),
  depth: (v) => v === 'auto' || (finite(v) && Number.isInteger(v) && v >= R.depth.min && v <= R.depth.max),
  densityPercent: (v) => inStepRange(v, R.densityPercent.min, R.densityPercent.max, R.densityPercent.step),
  distanceThreshold: (v) => inStepRange(v, R.distanceThreshold.min, R.distanceThreshold.max, R.distanceThreshold.step),
  holeFill: (v) => typeof v === 'boolean',
  opacity: (v) => inStepRange(v, R.opacity.min, R.opacity.max, R.opacity.step),
};
const CONDITION_KEYS = Object.keys(CONDITION_CHECKS) as (keyof MeshConditions)[];

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const hasExactKeys = (o: Record<string, unknown>, keys: readonly string[]): boolean => {
  const own = Object.keys(o);
  return own.length === keys.length && keys.every((k) => Object.hasOwn(o, k));
};

/** 6 項目をそろえた条件の形と範囲。合わなければ null(例外を投げない)。値はそのまま返す。 */
export function checkMeshConditions(v: unknown): MeshConditions | null {
  if (!isRecord(v) || !hasExactKeys(v, CONDITION_KEYS)) return null;
  for (const key of CONDITION_KEYS) if (!CONDITION_CHECKS[key](v[key])) return null;
  return { voxelSize: v['voxelSize'] as number, depth: v['depth'] as MeshDepthSetting, densityPercent: v['densityPercent'] as number, distanceThreshold: v['distanceThreshold'] as number, holeFill: v['holeFill'] as boolean, opacity: v['opacity'] as number };
}

/** settings.json の mesh を項目ごとに確かめる。無い・範囲の外はその項目だけ既定。 */
export function readMeshSettings(v: unknown): MeshConditions {
  const o = isRecord(v) ? v : {};
  const pick = <K extends keyof MeshConditions>(key: K): MeshConditions[K] => (CONDITION_CHECKS[key](o[key]) ? (o[key] as MeshConditions[K]) : DEFAULT_MESH_CONDITIONS[key]);
  return { voxelSize: pick('voxelSize'), depth: pick('depth'), densityPercent: pick('densityPercent'), distanceThreshold: pick('distanceThreshold'), holeFill: pick('holeFill'), opacity: pick('opacity') };
}

/** settings:update の mesh。項目ごとに受け、知らないキー・範囲の外は null(invalidArgument)。 */
export function parseMeshPatch(v: unknown): Partial<MeshConditions> | null {
  if (!isRecord(v)) return null;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(v)) {
    if (!Object.hasOwn(CONDITION_CHECKS, key) || !CONDITION_CHECKS[key as keyof MeshConditions](value)) return null;
    out[key] = value;
  }
  return out as Partial<MeshConditions>;
}

// ---- 上限(§17.9・機能設計 §16.5) ----

export const MESH_LIMITS = {
  /** 代表の点の塊(mesh:points は 16 MiB まで)。 */
  chunkPoints: 1_000_000,
  /** 広げた範囲の点の数の見積もりの上限(要件 §4.16.3)。 */
  estimateMax: 50_000_000,
  /** 箱の中の点の数の下限。 */
  boxPointsMin: 1_000,
  /** 使うパノラマの上限。 */
  panoramasMax: 200,
  nameMax: 100,
  pointedTextMax: 200,
  /** 面あたりの指摘の上限。 */
  pointedPerFace: 16,
  /** 指摘の箱の座標の上限(面の 0〜1000)。 */
  boxCoordMax: 1000,
  /** 1 通の面の数の上限(GLB の添字が u32)。 */
  facesMax: 0xffff_ffff - 1,
} as const;

/** パノラマの格子(機能設計 §16.4.3)。 */
export const MESH_GRID = { width: 2048, height: 1024 } as const;
/** 見比べの面(視野 110°)。 */
export const MESH_FACE_SIZE = 1008;
export const MESH_FACE_COUNT = 6;

// ---- 判定(AiStatus.mesh。§17.3.2) ----

export type MeshVariant = 'gpu' | 'cpu';

export interface MeshAbility {
  readonly usable: boolean;
  readonly reason?: MeshReason;
}

/** AiStatus.mesh。variant は導入の記録の形(記録に無ければ gpu)、notices は能力の知らせの写し(samSlow)。 */
export interface AiMeshStatus {
  readonly variant: MeshVariant;
  readonly meshing: MeshAbility;
  readonly holes: MeshAbility;
  readonly mask: MeshAbility;
  readonly pointing: MeshAbility;
  /** メッシュ化を使えない理由(使えれば空)。 */
  readonly reasons: readonly MeshReason[];
  readonly notices: readonly string[];
}

// ---- 値の形 ----

export interface MeshPanoramaRef {
  readonly imageId: number;
  readonly datasetId: number;
  /** サイト座標(倍精度)。 */
  readonly position: Vec3Tuple;
}

/** 箱の出どころ(無ければクロップの箱)。floor は閾値以下の階の全体(機能設計 §18.2.1)、result は出している結果のやり直し(機能設計 §16.8.2)。 */
export type MeshPrepareRange = { readonly kind: 'floor'; readonly floorId: string } | { readonly kind: 'result'; readonly workId: string };

export interface MeshPrepareRequest {
  readonly handle: number;
  readonly box: CropBox;
  readonly datasets: readonly number[];
  readonly conditions: MeshConditions;
  /** 広げた範囲の点の数の見積もり。 */
  readonly estimate: number;
  /** 箱の出どころ。無ければクロップの箱(§17.4.1 の箱の検証)。 */
  readonly range?: MeshPrepareRange;
}

export interface MeshPrepared {
  /** 実行 ID(作業 ID を兼ねる)。 */
  readonly runId: string;
  readonly panoramas: readonly MeshPanoramaRef[];
  readonly plan: readonly MeshPlanItem[];
  readonly mask: MeshMaskPlan;
}

export interface MeshUseState {
  readonly state: 'ok' | 'skipped' | 'notPlanned';
  readonly reason?: MeshReason;
}

export interface MeshPanoRequest {
  readonly runId: string;
  readonly imageId: number;
  readonly requestId: string;
}

export type MeshPanoPrepared =
  | { readonly index: number; readonly depthSource: 'tile' | null; readonly mask: MeshUseState; readonly depthEstimate: MeshUseState }
  | { readonly index: number; readonly skipped: MeshReason };

export interface MeshPanoDepthRequest {
  readonly runId: string;
  readonly index: number;
  /** float32 × 2,048 × 1,024(m、0 は無い画素)。 */
  readonly depth: Float32Array;
  /** u8 × 2,048 × 1,024。 */
  readonly count: Uint8Array;
}

export interface MeshPointsRequest {
  readonly runId: string;
  readonly seq: number;
  readonly count: number;
  /** float32 × 3 × count のバイト列(L)。 */
  readonly positions: Uint8Array;
  /** u8 × 3 × count。 */
  readonly colors: Uint8Array;
}

export interface MeshBuildRequest {
  readonly runId: string;
  readonly representatives: number;
  readonly chunks: number;
  readonly rangePoints: number;
  readonly boxPoints: number;
}

/** 使い道ごとの使い方(§17.2.3)。 */
export interface MeshPanoUse {
  readonly state: 'used' | 'skipped' | 'notPlanned';
  readonly reason?: MeshReason;
}

export interface MeshPanoUses {
  readonly membrane: MeshPanoUse;
  readonly holes: MeshPanoUse;
  readonly pointing: MeshPanoUse;
  readonly depthSource: 'tile' | 'cloud' | null;
}

export interface MeshPanoramaRecord extends MeshPanoramaRef {
  readonly uses: MeshPanoUses;
}

/** 理由ごとの枚数。 */
export type MeshReasonCounts = Readonly<Partial<Record<MeshReason, number>>>;

/** 統計(§17.2.3)。 */
export interface MeshStats {
  readonly points: { readonly range: number; readonly box: number; readonly representatives: number; readonly filled: number };
  readonly faces: { readonly initial: number; readonly density: number; readonly membrane: number; readonly manual: number; readonly filled: number; readonly current: number };
  readonly marks: { readonly far: number; readonly filled: number; readonly suspect: number; readonly pointed: number };
  readonly membrane: { readonly rounds: number; readonly visibleRatio: number; readonly undecidedRatio: number };
  readonly skippedStages: readonly { readonly stage: MeshStage; readonly reason: MeshReason }[];
  /** 写り込みを外したか。外さなかったときの理由。 */
  readonly mask: { readonly applied: boolean; readonly reason?: MeshReason };
  readonly skippedPanoramas: { readonly membrane: MeshReasonCounts; readonly holes: MeshReasonCounts; readonly pointing: MeshReasonCounts };
  readonly depth: { readonly value: number; readonly auto: boolean };
  readonly durationMs: number;
}

export interface MeshBuilt {
  readonly glb: Uint8Array;
  /** 面ごとの印のビット(GLB の面の順)。 */
  readonly marks: Uint8Array;
  /** 面ごとの点群からの距離(m)。 */
  readonly distances: Float32Array;
  readonly stats: MeshStats;
  readonly panoramas: readonly MeshPanoramaRecord[];
  readonly depth: { readonly value: number; readonly auto: boolean };
}

export interface MeshProgress {
  readonly runId: string;
  readonly stage: MeshProgressStage;
  readonly ratio: number;
  readonly detail?: number;
}

export interface MeshCompareRequest {
  /** 実行 ID。タイル化メッシュでは作業 ID(tile と組で指す。詳細設計 §19.1.5)。 */
  readonly runId: string;
  readonly imageId: number;
  /** 6 枚の描画の面(各 1,008 × 1,008 × 3 の RGB)。 */
  readonly faces: readonly Uint8Array[];
  readonly requestId: string;
  /** タイル化メッシュのタイルの名前(あれば runId は作業 ID)。 */
  readonly tile?: string;
}

/** 指摘の 1 項目。box は面の 0〜1000 の 4 つの整数 [x0, y0, x1, y1]。 */
export interface MeshPointedItem {
  readonly id: string;
  readonly box: readonly [number, number, number, number];
  readonly text: string;
}

export interface MeshCompared {
  readonly faces: readonly { readonly face: number; readonly status: 'ok' | 'badFormat' | 'timeout' | 'modelFailed'; readonly items: readonly MeshPointedItem[] }[];
}

/** 指摘 ID → 面の番号の列。 */
export interface MeshPointedFaces {
  readonly id: string;
  readonly faces: readonly number[];
}

/** 記録の指摘(§17.2.4)。 */
export interface MeshPointedRecord {
  readonly id: string;
  readonly imageId: number;
  readonly face: number;
  readonly box: readonly [number, number, number, number];
  readonly text: string;
}

export interface MeshRecordDataset {
  readonly id: number;
  readonly name: string;
  readonly version: CloudVersion | null;
}

export interface MeshRecordConditions extends MeshConditions {
  /** 使った深さと自動か。 */
  readonly depthUsed: number;
  readonly depthAuto: boolean;
}

export interface MeshInferenceInfo {
  readonly variant: MeshVariant;
  readonly form: 'native' | 'wsl' | null;
  readonly version: string | null;
  readonly models: readonly { readonly name: string; readonly version: string }[];
  readonly libs: readonly { readonly name: string; readonly version: string }[];
}

export const MESH_FORMAT = 'sv-mesh';
export const MESH_FORMAT_VERSION = 1;

/** 結果の記録(§17.2.4)。 */
export interface MeshRecord {
  readonly format: typeof MESH_FORMAT;
  readonly version: 1;
  readonly name: string;
  readonly box: CropBox;
  readonly conditions: MeshRecordConditions;
  readonly datasets: readonly MeshRecordDataset[];
  readonly panoramas: readonly MeshPanoramaRecord[];
  readonly stats: MeshStats;
  readonly pointed: readonly MeshPointedRecord[];
  readonly ranAt: string;
  readonly savedAt: string;
  readonly inference: MeshInferenceInfo;
  readonly files: { readonly mesh: 'mesh.glb'; readonly marks: 'marks.bin'; readonly faces: number; readonly vertices: number };
}

export interface MeshListItem {
  readonly id: string;
  readonly name: string;
  readonly faces: number;
  readonly savedAt: string;
  readonly readable: boolean;
  /** 記録の種類(format が sv-mesh は mesh、sv-mesh-tiled は meshTiled。詳細設計 §19.1.5)。format が分からない記録は持たない。 */
  readonly kind?: 'mesh' | 'meshTiled';
  /** タイル化の記録のタイルの数。 */
  readonly tiles?: number;
}

export interface MeshLoaded {
  readonly workId: string;
  readonly record: MeshRecord;
  readonly glb: Uint8Array;
  readonly marks: Uint8Array;
  readonly distances: Float32Array;
  readonly pointed: readonly MeshPointedFaces[];
}

export interface MeshSaveRequest {
  readonly handle: number;
  readonly workId: string;
  readonly name: string;
  /** その作業の今の面の順の、削った面の番号の昇順の列。 */
  readonly deleted: readonly number[];
  readonly pointed: readonly MeshPointedFaces[];
  readonly overwrite: boolean;
}

export type MeshSaved =
  | {
      readonly state: 'saved';
      readonly resultId: string;
      readonly version: string;
      readonly record: MeshRecord;
      readonly glb: Uint8Array;
      readonly marks: Uint8Array;
      readonly distances: Float32Array;
      readonly pointed: readonly MeshPointedFaces[];
    }
  | { readonly state: 'nameTaken' };

/** renderer の橋のメッシュ化の部分(SiteVantageBridge が持つ)。 */
export interface MeshBridge {
  meshPrepare(request: MeshPrepareRequest): Promise<Result<MeshPrepared>>;
  meshPano(request: MeshPanoRequest): Promise<Result<MeshPanoPrepared>>;
  meshPanoDepth(request: MeshPanoDepthRequest): Promise<Result<void>>;
  meshPoints(request: MeshPointsRequest): Promise<Result<void>>;
  meshBuild(request: MeshBuildRequest): Promise<Result<MeshBuilt>>;
  meshComparePano(request: MeshCompareRequest): Promise<Result<MeshCompared>>;
  meshCancel(runId: string): Promise<Result<void>>;
  /** tile はタイル化メッシュの作業のタイルの名前(詳細設計 §19.1.5)。 */
  meshPanoImage(workId: string, imageId: number, tile?: string): Promise<Result<Uint8Array>>;
  meshList(handle: number): Promise<Result<{ items: MeshListItem[] }>>;
  meshLoad(handle: number, resultId: string): Promise<Result<MeshLoaded>>;
  meshSave(request: MeshSaveRequest): Promise<Result<MeshSaved>>;
  meshDelete(handle: number, resultId: string): Promise<Result<{ filesLeft: boolean }>>;
  meshGlb(workId: string, deleted: readonly number[]): Promise<Result<Uint8Array>>;
  meshExportPly(workId: string, deleted: readonly number[], suggestedName: string): Promise<Result<{ written: boolean }>>;
  meshDiscard(workId: string): Promise<Result<void>>;
  onMeshProgress(listener: (progress: MeshProgress) => void): () => void;
}

// ---- 口の引数の検証(§17.3.1)。形が違う・上限を超える・余分なキーは null か偽(受け口が invalidArgument にする) ----

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const isSafeCount = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const isPositiveSafeInt = (v: unknown): v is number => isSafeCount(v) && v > 0;
// 文字数は符号位置で数える(サロゲートの組を 1 字)。
const charCount = (s: string): number => [...s].length;
// 制御文字(C0・DEL・C1)。
// eslint-disable-next-line no-control-regex
const CONTROL_RE = /[\u0000-\u001f\u007f-\u009f]/;

export const isMeshHandle = (v: unknown): v is number => isPositiveSafeInt(v);
/** 実行 ID・作業 ID・要求 ID・結果 ID は小文字の UUID の形。今のものかは MeshService が確かめる。 */
export const isMeshUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);
export const isMeshImageId = (v: unknown): v is number => isSafeCount(v);
/** 結果 ID(保存先が振る 1〜200 字の文字列。形の細部は保存先が確かめる)。 */
export const isMeshResultId = (v: unknown): v is string => typeof v === 'string' && v.length >= 1 && v.length <= 200 && !CONTROL_RE.test(v);

/** 名前: 前後の空白を除いた NFC で 1〜100 字、制御文字を含まない。そろえた名前を返す。 */
export function normalizeMeshName(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const name = v.normalize('NFC').trim();
  const n = charCount(name);
  return n >= 1 && n <= MESH_LIMITS.nameMax && !CONTROL_RE.test(name) ? name : null;
}

/** 削った面の番号の列(昇順で重ならない 0 以上の安全な整数)。 */
export function parseDeletedFaces(v: unknown): number[] | null {
  if (!Array.isArray(v)) return null;
  let prev = -1;
  for (const n of v) {
    if (!isSafeCount(n) || n <= prev) return null;
    prev = n;
  }
  return [...(v as number[])];
}

/** 指摘 ID → 面の番号の列。面の番号は 0 以上の安全な整数(面の数の内かは main が確かめる)。 */
export function parsePointedFaces(v: unknown): MeshPointedFaces[] | null {
  if (!Array.isArray(v)) return null;
  const ids = new Set<string>();
  const out: MeshPointedFaces[] = [];
  for (const p of v) {
    if (!isRecord(p) || !hasExactKeys(p, ['id', 'faces']) || !isMeshUuid(p['id']) || ids.has(p['id'])) return null;
    const faces = p['faces'];
    if (!Array.isArray(faces) || !faces.every(isSafeCount)) return null;
    ids.add(p['id']);
    out.push({ id: p['id'], faces: [...(faces as number[])] });
  }
  return out;
}

/** mesh:prepare の箱(クロップの箱の形と辺の範囲)。 */
const parseMeshBox = (v: unknown): CropBox | null => {
  const box = parseCropBox(v);
  return box !== null && box.size.every((s) => s >= CROP_MIN_SIZE && s <= CROP_MAX_SIZE) ? box : null;
};

/** 階の ID の上限(タイル化の floorIdMax と同じ)。 */
const FLOOR_ID_MAX = 200;

/** mesh:prepare の箱の出どころ。合わなければ null。 */
function parseMeshPrepareRange(v: unknown): MeshPrepareRange | null {
  if (!isRecord(v)) return null;
  if (v['kind'] === 'floor' && hasExactKeys(v, ['kind', 'floorId'])) {
    const id = v['floorId'];
    return typeof id === 'string' && id.length >= 1 && id.length <= FLOOR_ID_MAX ? { kind: 'floor', floorId: id } : null;
  }
  if (v['kind'] === 'result' && hasExactKeys(v, ['kind', 'workId']) && isMeshUuid(v['workId'])) return { kind: 'result', workId: v['workId'] };
  return null;
}

export function parseMeshPrepare(v: unknown): MeshPrepareRequest | null {
  const keys = ['handle', 'box', 'datasets', 'conditions', 'estimate'];
  if (!isRecord(v) || !hasExactKeys(v, Object.hasOwn(v, 'range') ? [...keys, 'range'] : keys)) return null;
  const range = Object.hasOwn(v, 'range') ? parseMeshPrepareRange(v['range']) : undefined;
  if (range === null) return null;
  const { handle, datasets, estimate } = v;
  const box = parseMeshBox(v['box']);
  const conditions = checkMeshConditions(v['conditions']);
  if (!isMeshHandle(handle) || box === null || conditions === null) return null;
  if (!Array.isArray(datasets) || datasets.length < 1 || datasets.length > 64 || !datasets.every(isSafeCount) || new Set(datasets).size !== datasets.length) return null;
  // 2^53 は安全な整数でないので拒む。
  if (!isSafeCount(estimate)) return null;
  return { handle, box, datasets: [...(datasets as number[])], conditions, estimate, ...(range === undefined ? {} : { range }) };
}

export function parseMeshPano(v: unknown): MeshPanoRequest | null {
  if (!isRecord(v) || !hasExactKeys(v, ['runId', 'imageId', 'requestId'])) return null;
  const { runId, imageId, requestId } = v;
  return isMeshUuid(runId) && isMeshImageId(imageId) && isMeshUuid(requestId) ? { runId, imageId, requestId } : null;
}

const GRID_PIXELS = MESH_GRID.width * MESH_GRID.height;

export function parseMeshPanoDepth(v: unknown): MeshPanoDepthRequest | null {
  if (!isRecord(v) || !hasExactKeys(v, ['runId', 'index', 'depth', 'count'])) return null;
  const { runId, index, depth, count } = v;
  if (!isMeshUuid(runId) || !isSafeCount(index)) return null;
  if (!(depth instanceof Float32Array) || depth.length !== GRID_PIXELS || !(count instanceof Uint8Array) || count.length !== GRID_PIXELS) return null;
  for (let i = 0; i < depth.length; i++) {
    const d = depth[i]!;
    // NaN・負・Infinity を拒む(!(d >= 0) は NaN も拒む)。
    if (!(d >= 0) || d === Infinity) return null;
  }
  return { runId, index, depth, count };
}

export function parseMeshPoints(v: unknown): MeshPointsRequest | null {
  if (!isRecord(v) || !hasExactKeys(v, ['runId', 'seq', 'count', 'positions', 'colors'])) return null;
  const { runId, seq, count, positions, colors } = v;
  if (!isMeshUuid(runId) || !isSafeCount(seq) || !isPositiveSafeInt(count) || count > MESH_LIMITS.chunkPoints) return null;
  if (!(positions instanceof Uint8Array) || positions.byteLength !== count * 12 || !(colors instanceof Uint8Array) || colors.byteLength !== count * 3) return null;
  return { runId, seq, count, positions, colors };
}

export function parseMeshBuild(v: unknown): MeshBuildRequest | null {
  if (!isRecord(v) || !hasExactKeys(v, ['runId', 'representatives', 'chunks', 'rangePoints', 'boxPoints'])) return null;
  const { runId, representatives, chunks, rangePoints, boxPoints } = v;
  return isMeshUuid(runId) && isSafeCount(representatives) && isSafeCount(chunks) && isSafeCount(rangePoints) && isSafeCount(boxPoints) ? { runId, representatives, chunks, rangePoints, boxPoints } : null;
}

const FACE_BYTES = MESH_FACE_SIZE * MESH_FACE_SIZE * 3;

/** タイルの名前の形(大文字の列と 1 以上の行。shared/tile-grid.ts の parseTileName と同じ)。 */
const TILE_NAME_RE = /^[A-Z]{1,4}[1-9][0-9]{0,5}$/;

export function parseMeshCompare(v: unknown): MeshCompareRequest | null {
  if (!isRecord(v)) return null;
  const withTile = Object.hasOwn(v, 'tile');
  if (!hasExactKeys(v, withTile ? ['runId', 'imageId', 'faces', 'requestId', 'tile'] : ['runId', 'imageId', 'faces', 'requestId'])) return null;
  const { runId, imageId, faces, requestId } = v;
  if (!isMeshUuid(runId) || !isMeshImageId(imageId) || !isMeshUuid(requestId)) return null;
  if (!Array.isArray(faces) || faces.length !== MESH_FACE_COUNT || !faces.every((f) => f instanceof Uint8Array && f.byteLength === FACE_BYTES)) return null;
  if (withTile && (typeof v['tile'] !== 'string' || !TILE_NAME_RE.test(v['tile']))) return null;
  return { runId, imageId, faces: [...(faces as Uint8Array[])], requestId, ...(withTile ? { tile: v['tile'] as string } : {}) };
}

/** mesh:pano-image のタイルの名前(省けば §16 の作業)。 */
export const isMeshTileName = (v: unknown): v is string => typeof v === 'string' && TILE_NAME_RE.test(v);

export function parseMeshSave(v: unknown): MeshSaveRequest | null {
  if (!isRecord(v) || !hasExactKeys(v, ['handle', 'workId', 'name', 'deleted', 'pointed', 'overwrite'])) return null;
  const { handle, workId, overwrite } = v;
  const name = normalizeMeshName(v['name']);
  const deleted = parseDeletedFaces(v['deleted']);
  const pointed = parsePointedFaces(v['pointed']);
  if (!isMeshHandle(handle) || !isMeshUuid(workId) || name === null || deleted === null || pointed === null || typeof overwrite !== 'boolean') return null;
  return { handle, workId, name, deleted, pointed, overwrite };
}

/** PLY の既定のファイル名(拡張子を含む 1〜200 字)。ダイアログの既定に使うだけ。 */
export const isSuggestedName = (v: unknown): v is string => typeof v === 'string' && v.length >= 1 && v.length <= 200 && !CONTROL_RE.test(v);

// ---- 記録の検証(§17.2.4) ----

export type MeshRecordParse = { readonly ok: true; readonly record: MeshRecord } | { readonly ok: false; readonly reason: 'corrupt' | 'newerFormat' };

const isHex64 = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);
const isShortText = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;
const isVec3 = (v: unknown): v is Vec3Tuple => Array.isArray(v) && v.length === 3 && v.every(finite);
const isIsoDate = (v: unknown): v is string =>
  typeof v === 'string' && v.length <= 64 && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/.test(v) && !Number.isNaN(Date.parse(v));
const isCloudVersion = (v: unknown): v is CloudVersion =>
  isRecord(v) && hasExactKeys(v, ['metadataSha256', 'hierarchySha256', 'octreeLength']) && isHex64(v['metadataSha256']) && isHex64(v['hierarchySha256']) && isSafeCount(v['octreeLength']);
const isCount = (v: unknown): v is number => isSafeCount(v);
const isRatio = (v: unknown): v is number => finite(v) && v >= 0 && v <= 1;

function isPanoUse(v: unknown): v is MeshPanoUse {
  if (!isRecord(v)) return false;
  if (v['state'] === 'used' || v['state'] === 'notPlanned') return hasExactKeys(v, ['state']);
  return v['state'] === 'skipped' && hasExactKeys(v, ['state', 'reason']) && isMeshReason(v['reason']);
}

function isPanoUses(v: unknown): v is MeshPanoUses {
  if (!isRecord(v) || !hasExactKeys(v, ['membrane', 'holes', 'pointing', 'depthSource'])) return false;
  const src = v['depthSource'];
  return isPanoUse(v['membrane']) && isPanoUse(v['holes']) && isPanoUse(v['pointing']) && (src === 'tile' || src === 'cloud' || src === null);
}

const isReasonCounts = (v: unknown): v is MeshReasonCounts => isRecord(v) && Object.entries(v).every(([k, n]) => isMeshReason(k) && isCount(n));

/** 統計の形(§17.2.3)。 */
export function isMeshStats(v: unknown): v is MeshStats {
  if (!isRecord(v) || !hasExactKeys(v, ['points', 'faces', 'marks', 'membrane', 'skippedStages', 'mask', 'skippedPanoramas', 'depth', 'durationMs'])) return false;
  const counts = (o: unknown, keys: readonly string[]): boolean => isRecord(o) && hasExactKeys(o, keys) && keys.every((k) => isCount(o[k]));
  if (!counts(v['points'], ['range', 'box', 'representatives', 'filled'])) return false;
  if (!counts(v['faces'], ['initial', 'density', 'membrane', 'manual', 'filled', 'current'])) return false;
  if (!counts(v['marks'], ['far', 'filled', 'suspect', 'pointed'])) return false;
  const m = v['membrane'];
  if (!isRecord(m) || !hasExactKeys(m, ['rounds', 'visibleRatio', 'undecidedRatio']) || !isCount(m['rounds']) || !isRatio(m['visibleRatio']) || !isRatio(m['undecidedRatio'])) return false;
  const ss = v['skippedStages'];
  if (!Array.isArray(ss) || ss.length > MESH_STAGES.length || !ss.every((s) => isRecord(s) && hasExactKeys(s, ['stage', 'reason']) && (MESH_STAGES as readonly unknown[]).includes(s['stage']) && isMeshReason(s['reason']))) return false;
  const mask = v['mask'];
  if (!isRecord(mask) || typeof mask['applied'] !== 'boolean') return false;
  if (!(hasExactKeys(mask, ['applied']) || (hasExactKeys(mask, ['applied', 'reason']) && isMeshReason(mask['reason'])))) return false;
  const sp = v['skippedPanoramas'];
  if (!isRecord(sp) || !hasExactKeys(sp, ['membrane', 'holes', 'pointing']) || !isReasonCounts(sp['membrane']) || !isReasonCounts(sp['holes']) || !isReasonCounts(sp['pointing'])) return false;
  const d = v['depth'];
  if (!isRecord(d) || !hasExactKeys(d, ['value', 'auto']) || !isCount(d['value']) || typeof d['auto'] !== 'boolean') return false;
  return isCount(v['durationMs']);
}

const isBox4 = (v: unknown): v is readonly [number, number, number, number] =>
  Array.isArray(v) && v.length === 4 && v.every((n) => Number.isInteger(n) && n >= 0 && n <= MESH_LIMITS.boxCoordMax) && v[0] < v[2] && v[1] < v[3];

const RECORD_KEYS = ['format', 'version', 'name', 'box', 'conditions', 'datasets', 'panoramas', 'stats', 'pointed', 'ranAt', 'savedAt', 'inference', 'files'] as const;

function parseRecordBody(v: Record<string, unknown>): MeshRecord | null {
  if (!hasExactKeys(v, RECORD_KEYS)) return null;
  const name = normalizeMeshName(v['name']);
  const box = parseMeshBox(v['box']);
  if (name === null || box === null) return null;
  const c = v['conditions'];
  if (!isRecord(c) || !hasExactKeys(c, [...CONDITION_KEYS, 'depthUsed', 'depthAuto'])) return null;
  const { depthUsed, depthAuto, ...rest } = c;
  const conditions = checkMeshConditions(rest);
  if (conditions === null || !isCount(depthUsed) || typeof depthAuto !== 'boolean') return null;
  const datasets = v['datasets'];
  if (!Array.isArray(datasets) || datasets.length > 64) return null;
  if (!datasets.every((d) => isRecord(d) && hasExactKeys(d, ['id', 'name', 'version']) && isSafeCount(d['id']) && isShortText(d['name'], 512) && (d['version'] === null || isCloudVersion(d['version'])))) return null;
  const panoramas = v['panoramas'];
  if (!Array.isArray(panoramas) || panoramas.length > MESH_LIMITS.panoramasMax) return null;
  if (!panoramas.every((p) => isRecord(p) && hasExactKeys(p, ['imageId', 'datasetId', 'position', 'uses']) && isSafeCount(p['imageId']) && isSafeCount(p['datasetId']) && isVec3(p['position']) && isPanoUses(p['uses']))) return null;
  if (!isMeshStats(v['stats'])) return null;
  const pointed = v['pointed'];
  if (!Array.isArray(pointed)) return null;
  const okPointed = pointed.every(
    (p) =>
      isRecord(p) &&
      hasExactKeys(p, ['id', 'imageId', 'face', 'box', 'text']) &&
      isMeshUuid(p['id']) &&
      isSafeCount(p['imageId']) &&
      Number.isInteger(p['face']) &&
      (p['face'] as number) >= 0 &&
      (p['face'] as number) < MESH_FACE_COUNT &&
      isBox4(p['box']) &&
      typeof p['text'] === 'string' &&
      charCount(p['text']) <= MESH_LIMITS.pointedTextMax,
  );
  if (!okPointed) return null;
  if (!isIsoDate(v['ranAt']) || !isIsoDate(v['savedAt'])) return null;
  const inf = v['inference'];
  const libList = (l: unknown): boolean => Array.isArray(l) && l.length <= 32 && l.every((x) => isRecord(x) && hasExactKeys(x, ['name', 'version']) && isShortText(x['name'], 256) && isShortText(x['version'], 256));
  if (!isRecord(inf) || !hasExactKeys(inf, ['variant', 'form', 'version', 'models', 'libs'])) return null;
  if (!(inf['variant'] === 'gpu' || inf['variant'] === 'cpu') || !(inf['form'] === 'native' || inf['form'] === 'wsl' || inf['form'] === null)) return null;
  if (!(inf['version'] === null || isShortText(inf['version'], 256)) || !libList(inf['models']) || !libList(inf['libs'])) return null;
  const files = v['files'];
  if (!isRecord(files) || !hasExactKeys(files, ['mesh', 'marks', 'faces', 'vertices']) || files['mesh'] !== 'mesh.glb' || files['marks'] !== 'marks.bin' || !isCount(files['faces']) || !isCount(files['vertices'])) return null;
  return { ...(v as unknown as MeshRecord), name, box, conditions: { ...conditions, depthUsed, depthAuto } };
}

/**
 * 記録の検証。JSON の文字列か JSON の値を受ける。読めない・形が合わないは corrupt、format が合い version が 1 より大きいは newerFormat。
 * 名前は前後の空白を除いた NFC にそろえて返す。
 */
export function parseMeshRecord(v: unknown): MeshRecordParse {
  let value = v;
  if (typeof v === 'string') {
    try {
      value = JSON.parse(v) as unknown;
    } catch {
      return { ok: false, reason: 'corrupt' };
    }
  }
  if (!isRecord(value) || value['format'] !== MESH_FORMAT) return { ok: false, reason: 'corrupt' };
  const version = value['version'];
  if (typeof version === 'number' && Number.isInteger(version) && version > MESH_FORMAT_VERSION) return { ok: false, reason: 'newerFormat' };
  if (version !== MESH_FORMAT_VERSION) return { ok: false, reason: 'corrupt' };
  const record = parseRecordBody(value);
  return record === null ? { ok: false, reason: 'corrupt' } : { ok: true, record };
}

// ---- 知らせの形の確かめ(preload が購読で使う) ----

export const isMeshProgress = (v: unknown): v is MeshProgress =>
  isRecord(v) &&
  isMeshUuid(v['runId']) &&
  ([...MESH_STAGES, ...MESH_BUILD_STAGES] as readonly unknown[]).includes(v['stage']) &&
  isRatio(v['ratio']) &&
  (v['detail'] === undefined || isSafeCount(v['detail']));
