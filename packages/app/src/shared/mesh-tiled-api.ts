// タイル化メッシュの IPC の口(詳細設計 §19.3.1・§19.3.2・§19.2.2・§19.2.4、機能設計 §18.7)。チャネル名・DTO・理由のコード・
// タイル化の条件の範囲と検証 checkTiledConditions・口の引数の検証・目録の検証 parseTiledManifest・タイルの状態の値を持つ。
// main と renderer が同じ関数を使う。shared は Node も electron も import しない。どの値にも置き場のパス・鍵・推論の部品の中のパスを載せない(§19.3.1 の不変条件)。
import type { CloudVersion } from './ai-api.ts';
import { type CropBox, CROP_MAX_SIZE, CROP_MIN_SIZE, parseCropBox } from './crop.ts';
import {
  checkMeshConditions,
  isMeshHandle,
  isMeshReason,
  isMeshStats,
  isMeshUuid,
  isMeshResultId,
  MESH_FACE_COUNT,
  MESH_LIMITS,
  MESH_STAGES,
  normalizeMeshName,
  parseDeletedFaces,
  parsePointedFaces,
  type MeshConditions,
  type MeshInferenceInfo,
  type MeshMaskPlan,
  type MeshPanoramaRef,
  type MeshPanoUses,
  type MeshPlanItem,
  type MeshPointedFaces,
  type MeshProgressStage,
  type MeshRecordDataset,
  type MeshStats,
} from './mesh-api.ts';
import type { Vec3 } from './node-box.ts';
import type { ErrorKind, Result } from './result.ts';
import { parseTileName, tileCore, tileCount, tileName, type TileBox, type TileFrame } from './tile-grid.ts';

export const MESH_TILED_CHANNELS = {
  plan: 'mesh-tiled:plan',
  start: 'mesh-tiled:start',
  next: 'mesh-tiled:next',
  build: 'mesh-tiled:build',
  tileAbort: 'mesh-tiled:tile-abort',
  pointed: 'mesh-tiled:pointed',
  cancel: 'mesh-tiled:cancel',
  work: 'mesh-tiled:work',
  resume: 'mesh-tiled:resume',
  openWork: 'mesh-tiled:open-work',
  load: 'mesh-tiled:load',
  redo: 'mesh-tiled:redo',
  tileGlb: 'mesh-tiled:tile-glb',
  deleteFaces: 'mesh-tiled:delete-faces',
  save: 'mesh-tiled:save',
  libraryPrepare: 'mesh-tiled:library-prepare',
  exportPly: 'mesh-tiled:export-ply',
  discard: 'mesh-tiled:discard',
} as const;

/** M→R の知らせ。 */
export const MESH_TILED_EVENTS = { changed: 'mesh-tiled:changed' } as const;

// ---- 理由のコード(§19.3.2)。文言は辞書の meshTiled にだけ置く ----

/** 計画の拒否(disk・memory は要る量を添える。busy は使っている機能の名前)。 */
export const TILED_PLAN_REASONS = ['belowThreshold', 'floorUnusable', 'noFloors', 'tooManyTiles', 'noTilesToRun', 'noPanoramas', 'disk', 'memory', 'busy'] as const;
/** タイルを飛ばした。 */
export const TILED_SKIP_REASONS = ['noPanoramas', 'tooFewPoints'] as const;
/** タイルの失敗(cloudUnreadable は §2.10 の種別を添える。redoFailed はやり直しの失敗の理由を添える)。 */
export const TILED_TILE_FAIL_REASONS = [
  'cloudUnreadable', 'tooManyPoints', 'voxelMemory', 'noDepth', 'timeout', 'buildFailed', 'emptyMesh', 'inferenceResponse', 'tooLarge', 'redoFailed',
] as const;
/** 実行を止める。 */
export const TILED_STOP_REASONS = ['networkRepeated', 'memory', 'disk', 'inferenceDown', 'workWrite'] as const;
/** 再開できない。 */
export const TILED_RESUME_REASONS = ['datasetMissing', 'cloudVersion', 'inferenceUnavailable', 'noTilesToRun'] as const;

export type TiledPlanReason = (typeof TILED_PLAN_REASONS)[number];
export type TiledSkipReason = (typeof TILED_SKIP_REASONS)[number];
export type TiledTileFailReason = (typeof TILED_TILE_FAIL_REASONS)[number];
export type TiledStopReason = (typeof TILED_STOP_REASONS)[number];
export type TiledResumeReason = (typeof TILED_RESUME_REASONS)[number];
/** タイルの理由(飛ばした・失敗した)。 */
export type TiledTileReason = TiledSkipReason | TiledTileFailReason;
export type MeshTiledReason = TiledPlanReason | TiledSkipReason | TiledTileFailReason | TiledStopReason | TiledResumeReason;

export const TILED_TILE_REASONS: readonly TiledTileReason[] = [...new Set<TiledTileReason>([...TILED_SKIP_REASONS, ...TILED_TILE_FAIL_REASONS])];
/** 5 区分の和(重なるコードは 1 つに数える)。 */
export const MESH_TILED_REASONS: readonly MeshTiledReason[] = [
  ...new Set<MeshTiledReason>([...TILED_PLAN_REASONS, ...TILED_SKIP_REASONS, ...TILED_TILE_FAIL_REASONS, ...TILED_STOP_REASONS, ...TILED_RESUME_REASONS]),
];

export const isMeshTiledReason = (v: unknown): v is MeshTiledReason => (MESH_TILED_REASONS as readonly unknown[]).includes(v);
export const isTiledTileReason = (v: unknown): v is TiledTileReason => (TILED_TILE_REASONS as readonly unknown[]).includes(v);

// ---- 状態の値 ----

/** 目録のタイルの状態。 */
export const TILE_STATES = ['wait', 'done', 'failed', 'skipped'] as const;
export type TileState = (typeof TILE_STATES)[number];
/** 実行の状態(機能設計 §18.9.1)。 */
export type TiledRunState = 'idle' | 'planning' | 'running' | 'cancelling' | 'paused' | 'done';
/** 実行中のタイルの段取り(準備・面張りの待ち・面張り・仕上げ)。 */
export type TiledTileStep = 'prepare' | 'wait' | 'build' | 'finish';

export type TileCounts = Readonly<Record<TileState, number>>;

// ---- 条件(§19.2.2、機能設計 §18.2.4) ----

export type TiledConcurrency = 'auto' | number;

export interface MeshTiledConditions {
  /** m。10〜50 の 1 m 刻み。 */
  readonly threshold: number;
  /** m。5〜20 の 1 m 刻み。閾値以下。 */
  readonly tileSize: number;
  /** m。0.5〜3 の 0.5 m 刻み。 */
  readonly overlap: number;
  /** 'auto' か 1〜32 の整数。 */
  readonly concurrency: TiledConcurrency;
}

export const DEFAULT_TILED_CONDITIONS: MeshTiledConditions = { threshold: 15, tileSize: 10, overlap: 1, concurrency: 'auto' };

export const TILED_CONDITION_RANGES = {
  threshold: { min: 10, max: 50, step: 1 },
  tileSize: { min: 5, max: 20, step: 1 },
  overlap: { min: 0.5, max: 3, step: 0.5 },
  concurrency: { min: 1, max: 32 },
} as const;

/** タイル化の上限と値(§19.9)。 */
export const TILED_LIMITS = {
  /** 計画のタイルの数の上限。 */
  tilesMax: 400,
  /** 粗さの段の比(段 1・段 2)。 */
  lodRatios: [0.25, 0.0625] as const,
  /** 階の ID の字数の上限。 */
  floorIdMax: 200,
  /** 目録の指摘の上限。 */
  pointedMax: 100_000,
} as const;

const EPS = 1e-9;
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const onStep = (v: number, step: number): boolean => Math.abs(v - Math.round(v / step) * step) <= EPS;
const inStepRange = (v: unknown, min: number, max: number, step: number): v is number => finite(v) && v >= min - EPS && v <= max + EPS && onStep(v, step);
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const hasExactKeys = (o: Record<string, unknown>, keys: readonly string[]): boolean => {
  const own = Object.keys(o);
  return own.length === keys.length && keys.every((k) => Object.hasOwn(o, k));
};
const isSafeCount = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

const TR = TILED_CONDITION_RANGES;
const TILED_CHECKS: Readonly<Record<keyof MeshTiledConditions, (v: unknown) => boolean>> = {
  threshold: (v) => inStepRange(v, TR.threshold.min, TR.threshold.max, TR.threshold.step),
  tileSize: (v) => inStepRange(v, TR.tileSize.min, TR.tileSize.max, TR.tileSize.step),
  overlap: (v) => inStepRange(v, TR.overlap.min, TR.overlap.max, TR.overlap.step),
  concurrency: (v) => v === 'auto' || (typeof v === 'number' && Number.isSafeInteger(v) && v >= TR.concurrency.min && v <= TR.concurrency.max),
};
export const TILED_CONDITION_KEYS = Object.keys(TILED_CHECKS) as (keyof MeshTiledConditions)[];

/** 1 項目の範囲と刻み(組み合わせの規則は見ない)。 */
export const isTiledConditionValue = <K extends keyof MeshTiledConditions>(key: K, v: unknown): v is MeshTiledConditions[K] => TILED_CHECKS[key](v);

export type TiledConditionsCheck = { readonly ok: true; readonly conditions: MeshTiledConditions } | { readonly ok: false; readonly field: keyof MeshTiledConditions | null };

/**
 * 4 項目をそろえたタイル化の条件の形と範囲。タイルの大きさが閾値を超える組は tileSize の誤りにする。field は誤りの項目(形そのものが違えば null)。
 * 論理コアの数を引数に取らない(main と renderer で同じ結果を返す)。
 */
export function checkTiledConditions(v: unknown): TiledConditionsCheck {
  if (!isRecord(v) || !hasExactKeys(v, TILED_CONDITION_KEYS)) return { ok: false, field: null };
  for (const key of TILED_CONDITION_KEYS) if (!TILED_CHECKS[key](v[key])) return { ok: false, field: key };
  if ((v['tileSize'] as number) > (v['threshold'] as number) + EPS) return { ok: false, field: 'tileSize' };
  return { ok: true, conditions: { threshold: v['threshold'] as number, tileSize: v['tileSize'] as number, overlap: v['overlap'] as number, concurrency: v['concurrency'] as TiledConcurrency } };
}

/** settings.json の meshTiled を項目ごとに確かめる。無い・範囲の外はその項目だけ既定。タイルの大きさが閾値を超えればタイルの大きさを既定に戻す。 */
export function readTiledSettings(v: unknown): MeshTiledConditions {
  const o = isRecord(v) ? v : {};
  const pick = <K extends keyof MeshTiledConditions>(key: K): MeshTiledConditions[K] => (TILED_CHECKS[key](o[key]) ? (o[key] as MeshTiledConditions[K]) : DEFAULT_TILED_CONDITIONS[key]);
  const threshold = pick('threshold');
  let tileSize = pick('tileSize');
  if (tileSize > threshold + EPS) tileSize = DEFAULT_TILED_CONDITIONS.tileSize;
  return { threshold, tileSize, overlap: pick('overlap'), concurrency: pick('concurrency') };
}

/** settings:update の meshTiled。項目ごとに受け、知らないキー・範囲の外は null(invalidArgument)。組み合わせは今の値と合わせて checkTiledConditions で見る。 */
export function parseTiledPatch(v: unknown): Partial<MeshTiledConditions> | null {
  if (!isRecord(v)) return null;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(v)) {
    if (!Object.hasOwn(TILED_CHECKS, key) || !TILED_CHECKS[key as keyof MeshTiledConditions](value)) return null;
    out[key] = value;
  }
  return out as Partial<MeshTiledConditions>;
}

// ---- 値の形 ----

/** 範囲の指定(mesh-tiled:plan の引数)。 */
export type MeshTiledRangeRequest = { readonly kind: 'box'; readonly box: CropBox } | { readonly kind: 'floor'; readonly floorId: string };

/** 解決した範囲(目録の range)。center は R の原点のサイト座標(底面の中心)。 */
export interface TiledRange {
  readonly kind: 'box' | 'floor';
  readonly floorId?: string;
  readonly floorName?: string;
  readonly center: Vec3;
  readonly yaw: number;
  /** W・D・H(m)。 */
  readonly size: Vec3;
}

export interface TiledGridInfo {
  readonly tileSize: number;
  readonly overlap: number;
  readonly threshold: number;
  readonly cols: number;
  readonly rows: number;
}

/** タイルごとの点の数の見積もり(行優先)。 */
export interface TileEstimate {
  readonly range: number;
  readonly core: number;
}

export interface MeshTiledPlanRequest {
  readonly handle: number;
  readonly range: MeshTiledRangeRequest;
  readonly datasets: readonly number[];
  readonly conditions: MeshConditions;
  readonly tiled: MeshTiledConditions;
  /** 行優先の列 × 行の長さ(タイルの数が上限を超える計画では長さを見ない)。 */
  readonly estimates: readonly TileEstimate[];
}

export interface MeshTiledPlanTile {
  readonly name: string;
  readonly col: number;
  readonly row: number;
  readonly core: TileBox;
  readonly range: TileBox;
  readonly state: 'wait' | 'skipped';
  readonly reason?: TiledTileReason;
  /** 見込み(芯の点の見積もりが下限に満たない)。 */
  readonly fewPoints?: boolean;
  readonly estimate: TileEstimate;
  /** 範囲全体の使うパノラマの列の番号。 */
  readonly panoramas: readonly number[];
}

/** N と減らした理由(論理コアの数・PC のメモリ)。 */
export interface TiledConcurrencyInfo {
  readonly n: number;
  readonly reduced?: 'cores' | 'memory' | 'resource';
}

export interface TiledDiskEstimate {
  /** 途中の結果の置き場(work)・推論の部品の一時(temp)・同じドライブ(both)。 */
  readonly role: 'work' | 'temp' | 'both';
  readonly need: number;
  readonly free: number;
}

export interface TiledEstimate {
  readonly seconds: number;
  readonly disk: readonly TiledDiskEstimate[];
  /** 1 つの面張りの PC のメモリの最大(バイト)。 */
  readonly memoryMax: number;
}

export interface MeshTiledPlanned {
  readonly planId: string;
  readonly range: TiledRange;
  readonly grid: TiledGridInfo;
  /** 蛇行の順。 */
  readonly tiles: readonly MeshTiledPlanTile[];
  readonly panoramas: readonly MeshPanoramaRef[];
  readonly plan: readonly MeshPlanItem[];
  readonly mask: MeshMaskPlan;
  readonly concurrency: TiledConcurrencyInfo;
  readonly threads: number;
  readonly estimate: TiledEstimate;
}

export interface MeshTiledStartRequest {
  readonly planId: string;
  readonly discard: boolean;
}

export interface MeshTiledNextPanorama {
  readonly imageId: number;
  readonly position: Vec3;
  /** 格子が奥行きのタイルか点群の奥行きを既に持つ(2 つ目以降のタイルは点群の奥行きを作らない)。 */
  readonly depthReady: boolean;
}

/** mesh-tiled:next のタイル。frame・voxelSize・plan は再開とやり直しでも renderer が目録を持たずに準備できるように載せる。 */
export interface MeshTiledNextTile {
  readonly name: string;
  readonly frame: TileFrame;
  readonly core: TileBox;
  readonly range: TileBox;
  readonly tileRunId: string;
  readonly outputOrigin: Vec3;
  readonly voxelSize: number;
  readonly plan: readonly MeshPlanItem[];
  readonly panoramas: readonly MeshTiledNextPanorama[];
}

export type MeshTiledNext = { readonly tile: MeshTiledNextTile } | { readonly end: true };

export interface MeshTiledBuildRequest {
  readonly tileRunId: string;
  readonly representatives: number;
  readonly chunks: number;
  readonly rangePoints: number;
  readonly boxPoints: number;
}

export interface MeshTiledTileAbortRequest {
  readonly tileRunId: string;
  readonly state: 'skipped' | 'failed';
  readonly reason: TiledTileReason;
  /** cloudUnreadable の読み込みの失敗の種別(§2.10)。 */
  readonly cause?: ErrorKind;
}

export interface MeshTiledPointedRequest {
  readonly workId: string;
  readonly tile: string;
  readonly items: readonly MeshPointedFaces[];
}

/** 段ごとのファイル。 */
export interface TiledLevel {
  readonly file: string;
  readonly bytes: number;
  readonly faces: number;
  readonly vertices: number;
  readonly bbox: TileBox;
}

/** 目録のタイルの項目(§19.2.4)。 */
export interface TiledTile {
  readonly name: string;
  readonly col: number;
  readonly row: number;
  readonly core: TileBox;
  readonly state: TileState;
  readonly reason?: TiledTileReason;
  /** 世代(1 から)。 */
  readonly gen: number;
  readonly depth?: { readonly value: number; readonly auto: boolean };
  readonly stats?: MeshStats;
  /** l0・l1・l2。ファイルを持つタイルだけ。 */
  readonly levels?: readonly [TiledLevel, TiledLevel, TiledLevel];
  readonly marks?: { readonly file: string; readonly bytes: number };
  /** 途中の結果だけ。ファイルの在りか。 */
  readonly src?: 'work' | 'base';
  /** 途中の結果だけ。削った面の数。 */
  readonly deleted?: number;
}

/** 範囲全体の統計(§19.2.4)。 */
export interface TiledStats {
  readonly points: { readonly range: number; readonly box: number; readonly representatives: number; readonly filled: number };
  readonly faces: { readonly initial: number; readonly density: number; readonly membrane: number; readonly manual: number; readonly filled: number; readonly current: number };
  readonly marks: { readonly far: number; readonly filled: number; readonly suspect: number; readonly pointed: number };
  readonly counts: TileCounts;
  readonly reasons: { readonly skipped: Readonly<Partial<Record<TiledTileReason, number>>>; readonly failed: Readonly<Partial<Record<TiledTileReason, number>>> };
  /** タイルの所要時間の合計と実時間(ミリ秒)。 */
  readonly durationMs: number;
  readonly elapsedMs: number;
}

export interface TiledPanoramaRecord extends MeshPanoramaRef {
  /** タイルの名前 → 使い道。 */
  readonly uses: Readonly<Record<string, MeshPanoUses>>;
}

export interface TiledPointedRecord {
  readonly id: string;
  readonly tile: string;
  readonly imageId: number;
  readonly face: number;
  readonly box: readonly [number, number, number, number];
  readonly text: string;
}

export interface TiledManifestConditions extends MeshConditions {
  readonly plan: readonly MeshPlanItem[];
  readonly mask: MeshMaskPlan;
  /** 計画した N。 */
  readonly concurrency: number;
  readonly threads: number;
}

export interface TiledWork {
  readonly state: 'running' | 'paused' | 'done';
  readonly base?: { readonly resultId: string; readonly version: string };
  readonly dirty: boolean;
  /** 実行を止めた理由。 */
  readonly reason?: TiledStopReason;
}

export const MESH_TILED_FORMAT = 'sv-mesh-tiled';
export const MESH_TILED_FORMAT_VERSION = 1;
/** ライブラリの目録の拡張子。 */
export const SVTILES_EXTENSION = '.svtiles';

/** 目録 tiles.json(途中の結果・保存した記録・.svtiles で同じ形。§19.2.4)。 */
export interface TiledManifest {
  readonly format: typeof MESH_TILED_FORMAT;
  readonly version: 1;
  readonly range: TiledRange;
  readonly grid: TiledGridInfo;
  readonly conditions: TiledManifestConditions;
  readonly datasets: readonly MeshRecordDataset[];
  readonly panoramas: readonly TiledPanoramaRecord[];
  readonly inference: MeshInferenceInfo;
  readonly ranAt: string;
  readonly stats: TiledStats;
  readonly pointed?: readonly TiledPointedRecord[];
  /** 格子の行優先の順。 */
  readonly tiles: readonly TiledTile[];
  readonly work?: TiledWork;
  readonly name?: string;
  readonly savedAt?: string;
}

export interface MeshTiledTileChange {
  readonly name: string;
  readonly state: TileState;
  readonly reason?: TiledTileReason;
  readonly gen: number;
  readonly stats?: MeshStats;
  readonly levels?: readonly [TiledLevel, TiledLevel, TiledLevel];
}

export interface MeshTiledRunning {
  readonly name: string;
  readonly step: TiledTileStep;
  readonly stage: MeshProgressStage | null;
  readonly ratio: number;
}

/** mesh-tiled:changed。 */
export interface MeshTiledChanged {
  readonly workId: string;
  readonly state: TiledRunState;
  /** 実行を止めた理由。 */
  readonly reason?: TiledStopReason;
  readonly tiles: readonly MeshTiledTileChange[];
  readonly stats: TiledStats;
  readonly running: readonly MeshTiledRunning[];
  /** 残りの時間の見込み(秒)。分からなければ null。 */
  readonly remainingSec: number | null;
  readonly concurrency: TiledConcurrencyInfo;
}

/** mesh-tiled:work の要約。 */
export interface MeshTiledWorkSummary {
  readonly state: TiledWork['state'];
  readonly counts: TileCounts;
  readonly bytes: number;
  readonly base?: { readonly resultId: string; readonly version: string };
  readonly resumable: boolean;
  readonly reason?: MeshTiledReason;
}

export interface MeshTiledOpened {
  readonly workId: string;
  readonly manifest: TiledManifest;
}

export interface MeshTiledRedoRequest {
  readonly workId: string;
  readonly tiles: readonly string[];
  readonly conditions: MeshConditions;
  readonly discardEdits: boolean;
}

export interface MeshTiledTileGlbRequest {
  readonly workId: string;
  readonly tile: string;
  readonly level: 0 | 1 | 2;
}

export type MeshTiledTileGlb =
  | { readonly glb: Uint8Array }
  | { readonly glb: Uint8Array; readonly marks: Uint8Array; readonly distances: Float32Array; readonly deleted: readonly number[] };

export interface MeshTiledDeleteFacesRequest {
  readonly workId: string;
  readonly tile: string;
  readonly deleted: readonly number[];
}

export interface MeshTiledSaveRequest {
  readonly workId: string;
  readonly name: string;
  readonly overwrite: boolean;
}

export type MeshTiledSaved =
  | { readonly state: 'saved'; readonly resultId: string; readonly version: string; readonly manifest: TiledManifest }
  | { readonly state: 'nameTaken' }
  /** 1 ファイルの上限を超える(tile は超えたタイルの名前、目録なら null。§19.3.4)。 */
  | { readonly state: 'tooLarge'; readonly tile: string | null };

export interface MeshTiledLibraryPrepareRequest {
  readonly workId: string;
  readonly opId: string;
}

export interface MeshTiledLibraryPrepared {
  readonly fileName: string;
  readonly files: readonly string[];
  readonly bytes: number;
}

export interface MeshTiledExportPlyRequest {
  readonly workId: string;
  /** タイルの名前か null(全体)。 */
  readonly tile: string | null;
  readonly warned: boolean;
}

export type MeshTiledExported = { readonly written: boolean } | { readonly warn: { readonly faces: number } };

/** renderer の橋のタイル化メッシュの部分(SiteVantageBridge が持つ)。 */
export interface MeshTiledBridge {
  meshTiledPlan(request: MeshTiledPlanRequest): Promise<Result<MeshTiledPlanned>>;
  meshTiledStart(request: MeshTiledStartRequest): Promise<Result<{ runId: string }>>;
  meshTiledNext(runId: string): Promise<Result<MeshTiledNext>>;
  meshTiledBuild(request: MeshTiledBuildRequest): Promise<Result<{ accepted: true }>>;
  meshTiledTileAbort(request: MeshTiledTileAbortRequest): Promise<Result<void>>;
  meshTiledPointed(request: MeshTiledPointedRequest): Promise<Result<void>>;
  meshTiledCancel(runId: string): Promise<Result<void>>;
  meshTiledWork(handle: number): Promise<Result<MeshTiledWorkSummary | null>>;
  meshTiledResume(handle: number): Promise<Result<{ runId: string }>>;
  meshTiledOpenWork(handle: number): Promise<Result<MeshTiledOpened>>;
  meshTiledLoad(handle: number, resultId: string, discard: boolean): Promise<Result<MeshTiledOpened>>;
  meshTiledRedo(request: MeshTiledRedoRequest): Promise<Result<{ runId: string }>>;
  meshTiledTileGlb(request: MeshTiledTileGlbRequest): Promise<Result<MeshTiledTileGlb>>;
  meshTiledDeleteFaces(request: MeshTiledDeleteFacesRequest): Promise<Result<void>>;
  meshTiledSave(request: MeshTiledSaveRequest): Promise<Result<MeshTiledSaved>>;
  meshTiledLibraryPrepare(request: MeshTiledLibraryPrepareRequest): Promise<Result<MeshTiledLibraryPrepared>>;
  meshTiledExportPly(request: MeshTiledExportPlyRequest): Promise<Result<MeshTiledExported>>;
  meshTiledDiscard(workId: string): Promise<Result<void>>;
  onMeshTiledChanged(listener: (changed: MeshTiledChanged) => void): () => void;
}

// ---- 口の引数の検証(§19.3.1)。形が違う・上限を超える・余分なキーは null(受け口が invalidArgument にする) ----

/** タイルの名前(大文字の列と 1 以上の行)。 */
export const isTileNameValue = (v: unknown): v is string => parseTileName(v) !== null;

const isFloorId = (v: unknown): v is string => typeof v === 'string' && v.length >= 1 && v.length <= TILED_LIMITS.floorIdMax;

const parsePlanBox = (v: unknown): CropBox | null => {
  const box = parseCropBox(v);
  return box !== null && box.size.every((s) => s >= CROP_MIN_SIZE && s <= CROP_MAX_SIZE) ? box : null;
};

function parseRangeRequest(v: unknown): MeshTiledRangeRequest | null {
  if (!isRecord(v)) return null;
  if (v['kind'] === 'box' && hasExactKeys(v, ['kind', 'box'])) {
    const box = parsePlanBox(v['box']);
    return box === null ? null : { kind: 'box', box };
  }
  if (v['kind'] === 'floor' && hasExactKeys(v, ['kind', 'floorId']) && isFloorId(v['floorId'])) return { kind: 'floor', floorId: v['floorId'] };
  return null;
}

function parseEstimates(v: unknown): TileEstimate[] | null {
  if (!Array.isArray(v) || v.length > TILED_LIMITS.tilesMax) return null;
  const out: TileEstimate[] = [];
  for (const e of v) {
    if (!isRecord(e) || !hasExactKeys(e, ['range', 'core']) || !isSafeCount(e['range']) || !isSafeCount(e['core'])) return null;
    out.push({ range: e['range'], core: e['core'] });
  }
  return out;
}

export function parseTiledPlan(v: unknown): MeshTiledPlanRequest | null {
  if (!isRecord(v) || !hasExactKeys(v, ['handle', 'range', 'datasets', 'conditions', 'tiled', 'estimates'])) return null;
  const { handle, datasets } = v;
  const range = parseRangeRequest(v['range']);
  const conditions = checkMeshConditions(v['conditions']);
  const tiled = checkTiledConditions(v['tiled']);
  const estimates = parseEstimates(v['estimates']);
  if (!isMeshHandle(handle) || range === null || conditions === null || !tiled.ok || estimates === null) return null;
  if (!Array.isArray(datasets) || datasets.length < 1 || datasets.length > 64 || !datasets.every(isSafeCount) || new Set(datasets).size !== datasets.length) return null;
  return { handle, range, datasets: [...(datasets as number[])], conditions, tiled: tiled.conditions, estimates };
}

export function parseTiledStart(v: unknown): MeshTiledStartRequest | null {
  if (!isRecord(v) || !hasExactKeys(v, ['planId', 'discard'])) return null;
  return isMeshUuid(v['planId']) && typeof v['discard'] === 'boolean' ? { planId: v['planId'], discard: v['discard'] } : null;
}

export function parseTiledBuild(v: unknown): MeshTiledBuildRequest | null {
  if (!isRecord(v) || !hasExactKeys(v, ['tileRunId', 'representatives', 'chunks', 'rangePoints', 'boxPoints'])) return null;
  const { tileRunId, representatives, chunks, rangePoints, boxPoints } = v;
  return isMeshUuid(tileRunId) && isSafeCount(representatives) && isSafeCount(chunks) && isSafeCount(rangePoints) && isSafeCount(boxPoints)
    ? { tileRunId, representatives, chunks, rangePoints, boxPoints }
    : null;
}

export function parseTiledTileAbort(v: unknown): MeshTiledTileAbortRequest | null {
  if (!isRecord(v)) return null;
  const withCause = Object.hasOwn(v, 'cause');
  if (!hasExactKeys(v, withCause ? ['tileRunId', 'state', 'reason', 'cause'] : ['tileRunId', 'state', 'reason'])) return null;
  const { tileRunId, state, reason } = v;
  if (!isMeshUuid(tileRunId) || (state !== 'skipped' && state !== 'failed') || !isTiledTileReason(reason)) return null;
  if (withCause) {
    const cause = v['cause'];
    if (typeof cause !== 'string' || cause.length === 0 || cause.length > 64) return null;
    return { tileRunId, state, reason, cause: cause as ErrorKind };
  }
  return { tileRunId, state, reason };
}

export function parseTiledPointed(v: unknown): MeshTiledPointedRequest | null {
  if (!isRecord(v) || !hasExactKeys(v, ['workId', 'tile', 'items'])) return null;
  const items = parsePointedFaces(v['items']);
  return isMeshUuid(v['workId']) && isTileNameValue(v['tile']) && items !== null ? { workId: v['workId'], tile: v['tile'], items } : null;
}

export function parseTiledRedo(v: unknown): MeshTiledRedoRequest | null {
  if (!isRecord(v) || !hasExactKeys(v, ['workId', 'tiles', 'conditions', 'discardEdits'])) return null;
  const { workId, tiles, discardEdits } = v;
  const conditions = checkMeshConditions(v['conditions']);
  if (!isMeshUuid(workId) || conditions === null || typeof discardEdits !== 'boolean') return null;
  if (!Array.isArray(tiles) || tiles.length < 1 || tiles.length > TILED_LIMITS.tilesMax || !tiles.every(isTileNameValue) || new Set(tiles).size !== tiles.length) return null;
  return { workId, tiles: [...(tiles as string[])], conditions, discardEdits };
}

export function parseTiledTileGlb(v: unknown): MeshTiledTileGlbRequest | null {
  if (!isRecord(v) || !hasExactKeys(v, ['workId', 'tile', 'level'])) return null;
  const { workId, tile, level } = v;
  return isMeshUuid(workId) && isTileNameValue(tile) && (level === 0 || level === 1 || level === 2) ? { workId, tile, level } : null;
}

export function parseTiledDeleteFaces(v: unknown): MeshTiledDeleteFacesRequest | null {
  if (!isRecord(v) || !hasExactKeys(v, ['workId', 'tile', 'deleted'])) return null;
  const deleted = parseDeletedFaces(v['deleted']);
  return isMeshUuid(v['workId']) && isTileNameValue(v['tile']) && deleted !== null ? { workId: v['workId'], tile: v['tile'], deleted } : null;
}

export function parseTiledSave(v: unknown): MeshTiledSaveRequest | null {
  if (!isRecord(v) || !hasExactKeys(v, ['workId', 'name', 'overwrite'])) return null;
  const name = normalizeMeshName(v['name']);
  return isMeshUuid(v['workId']) && name !== null && typeof v['overwrite'] === 'boolean' ? { workId: v['workId'], name, overwrite: v['overwrite'] } : null;
}

export function parseTiledLibraryPrepare(v: unknown): MeshTiledLibraryPrepareRequest | null {
  if (!isRecord(v) || !hasExactKeys(v, ['workId', 'opId'])) return null;
  return isMeshUuid(v['workId']) && isMeshUuid(v['opId']) ? { workId: v['workId'], opId: v['opId'] } : null;
}

export function parseTiledExportPly(v: unknown): MeshTiledExportPlyRequest | null {
  if (!isRecord(v) || !hasExactKeys(v, ['workId', 'tile', 'warned'])) return null;
  const { workId, tile, warned } = v;
  return isMeshUuid(workId) && (tile === null || isTileNameValue(tile)) && typeof warned === 'boolean' ? { workId, tile, warned } : null;
}

// ---- 目録の検証(§19.2.4) ----

export type TiledManifestParse = { readonly ok: true; readonly manifest: TiledManifest } | { readonly ok: false; readonly reason: 'corrupt' | 'newerFormat' };

/** 芯の格子からの許容(m)。 */
const CORE_TOLERANCE = 1e-6;
const LEVEL_RE = /^([A-Z]{1,4}[1-9][0-9]{0,5})-g([1-9][0-9]{0,8})-l([012])\.glb$/;
const MARKS_RE = /^([A-Z]{1,4}[1-9][0-9]{0,5})-g([1-9][0-9]{0,8})-marks\.bin$/;

/** 目録のファイルの名前(<名前>-g<世代>-l<段>.glb・<名前>-g<世代>-marks.bin)。files/ の外を指せない形だけを受ける。 */
export function parseTileFileName(v: unknown): { readonly tile: string; readonly gen: number; readonly kind: 'l0' | 'l1' | 'l2' | 'marks' } | null {
  if (typeof v !== 'string') return null;
  const l = LEVEL_RE.exec(v);
  if (l !== null) return { tile: l[1]!, gen: Number(l[2]), kind: `l${l[3]}` as 'l0' | 'l1' | 'l2' };
  const m = MARKS_RE.exec(v);
  if (m !== null) return { tile: m[1]!, gen: Number(m[2]), kind: 'marks' };
  return null;
}

/** 世代と段のファイルの名前。 */
export const tileLevelFile = (tile: string, gen: number, level: 0 | 1 | 2): string => `${tile}-g${gen}-l${level}.glb`;
export const tileMarksFile = (tile: string, gen: number): string => `${tile}-g${gen}-marks.bin`;

const isVec3 = (v: unknown): v is Vec3 => Array.isArray(v) && v.length === 3 && v.every(finite);
const isTileBox = (v: unknown): v is TileBox =>
  isRecord(v) && hasExactKeys(v, ['min', 'max']) && isVec3(v['min']) && isVec3(v['max']) && [0, 1, 2].every((i) => (v['min'] as Vec3)[i]! <= (v['max'] as Vec3)[i]!);
const isHex64 = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);
const isShortText = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;
const isIsoDate = (v: unknown): v is string =>
  typeof v === 'string' && v.length <= 64 && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/.test(v) && !Number.isNaN(Date.parse(v));
const isCloudVersion = (v: unknown): v is CloudVersion =>
  isRecord(v) && hasExactKeys(v, ['metadataSha256', 'hierarchySha256', 'octreeLength']) && isHex64(v['metadataSha256']) && isHex64(v['hierarchySha256']) && isSafeCount(v['octreeLength']);
const isBox4 = (v: unknown): v is readonly [number, number, number, number] =>
  Array.isArray(v) && v.length === 4 && v.every((n) => Number.isInteger(n) && n >= 0 && n <= MESH_LIMITS.boxCoordMax) && v[0] < v[2] && v[1] < v[3];

/** 知っているキーだけを写す(未知のキーを捨てる)。必須のキーが無ければ null。 */
function pick(v: Record<string, unknown>, required: readonly string[], optional: readonly string[] = []): Record<string, unknown> | null {
  const out: Record<string, unknown> = {};
  for (const k of required) {
    if (!Object.hasOwn(v, k)) return null;
    out[k] = v[k];
  }
  for (const k of optional) if (Object.hasOwn(v, k) && v[k] !== undefined) out[k] = v[k];
  return out;
}

function readRange(v: unknown): TiledRange | null {
  if (!isRecord(v)) return null;
  const r = pick(v, ['kind', 'center', 'yaw', 'size'], ['floorId', 'floorName']);
  if (r === null || (r['kind'] !== 'box' && r['kind'] !== 'floor')) return null;
  if (!isVec3(r['center']) || !finite(r['yaw']) || !isVec3(r['size']) || !(r['size'] as Vec3).every((s) => s > 0 && s <= CROP_MAX_SIZE)) return null;
  if (r['floorId'] !== undefined && !isFloorId(r['floorId'])) return null;
  if (r['floorName'] !== undefined && !isShortText(r['floorName'], 512)) return null;
  return r as unknown as TiledRange;
}

function readGrid(v: unknown, size: Vec3): TiledGridInfo | null {
  if (!isRecord(v)) return null;
  const g = pick(v, ['tileSize', 'overlap', 'threshold', 'cols', 'rows']);
  if (g === null) return null;
  if (!isTiledConditionValue('tileSize', g['tileSize']) || !isTiledConditionValue('overlap', g['overlap']) || !isTiledConditionValue('threshold', g['threshold'])) return null;
  if (g['cols'] !== tileCount(size[0], g['tileSize'] as number) || g['rows'] !== tileCount(size[1], g['tileSize'] as number)) return null;
  return g as unknown as TiledGridInfo;
}

const isPlanItem = (v: unknown): boolean =>
  isRecord(v) && (MESH_STAGES as readonly unknown[]).includes(v['stage']) && (v['state'] === 'run' || v['state'] === 'skip') && (v['reason'] === undefined || isMeshReason(v['reason']));
const isMaskPlan = (v: unknown): boolean => isRecord(v) && (v['state'] === 'run' || v['state'] === 'skip') && (v['reason'] === undefined || isMeshReason(v['reason']));

function readConditions(v: unknown): TiledManifestConditions | null {
  if (!isRecord(v)) return null;
  const { plan, mask, concurrency, threads, ...rest } = v;
  const base = checkMeshConditions(pick(rest, ['voxelSize', 'depth', 'densityPercent', 'distanceThreshold', 'holeFill', 'opacity']));
  if (base === null || !Array.isArray(plan) || plan.length > MESH_STAGES.length || !plan.every(isPlanItem) || !isMaskPlan(mask)) return null;
  if (!isSafeCount(concurrency) || concurrency < 1 || !isSafeCount(threads) || threads < 1) return null;
  return { ...base, plan: plan as MeshPlanItem[], mask: mask as MeshMaskPlan, concurrency, threads };
}

const isPanoUse = (v: unknown): boolean => {
  if (!isRecord(v)) return false;
  if (v['state'] === 'used' || v['state'] === 'notPlanned') return true;
  return v['state'] === 'skipped' && isMeshReason(v['reason']);
};
const isPanoUses = (v: unknown): v is MeshPanoUses =>
  isRecord(v) && isPanoUse(v['membrane']) && isPanoUse(v['holes']) && isPanoUse(v['pointing']) && (v['depthSource'] === 'tile' || v['depthSource'] === 'cloud' || v['depthSource'] === null);

function readPanoramas(v: unknown): TiledPanoramaRecord[] | null {
  if (!Array.isArray(v) || v.length > 100_000) return null;
  const out: TiledPanoramaRecord[] = [];
  for (const p of v) {
    if (!isRecord(p)) return null;
    const q = pick(p, ['imageId', 'datasetId', 'position', 'uses']);
    if (q === null || !isSafeCount(q['imageId']) || !isSafeCount(q['datasetId']) || !isVec3(q['position']) || !isRecord(q['uses'])) return null;
    if (!Object.entries(q['uses']).every(([k, u]) => isTileNameValue(k) && isPanoUses(u))) return null;
    out.push(q as unknown as TiledPanoramaRecord);
  }
  return out;
}

const isCount = (v: unknown): v is number => isSafeCount(v);
const countsOf = (o: unknown, keys: readonly string[]): boolean => isRecord(o) && keys.every((k) => isCount(o[k]));
const isTileReasonCounts = (v: unknown): boolean => isRecord(v) && Object.entries(v).every(([k, n]) => isTiledTileReason(k) && isCount(n));

function readStats(v: unknown): TiledStats | null {
  if (!isRecord(v)) return null;
  const s = pick(v, ['points', 'faces', 'marks', 'counts', 'reasons', 'durationMs', 'elapsedMs']);
  if (s === null) return null;
  if (!countsOf(s['points'], ['range', 'box', 'representatives', 'filled'])) return null;
  if (!countsOf(s['faces'], ['initial', 'density', 'membrane', 'manual', 'filled', 'current'])) return null;
  if (!countsOf(s['marks'], ['far', 'filled', 'suspect', 'pointed'])) return null;
  if (!countsOf(s['counts'], TILE_STATES)) return null;
  const r = s['reasons'];
  if (!isRecord(r) || !isTileReasonCounts(r['skipped']) || !isTileReasonCounts(r['failed'])) return null;
  if (!isCount(s['durationMs']) || !isCount(s['elapsedMs'])) return null;
  const p = s['points'] as Record<string, number>;
  const f = s['faces'] as Record<string, number>;
  const m = s['marks'] as Record<string, number>;
  const c = s['counts'] as Record<string, number>;
  return {
    points: { range: p['range']!, box: p['box']!, representatives: p['representatives']!, filled: p['filled']! },
    faces: { initial: f['initial']!, density: f['density']!, membrane: f['membrane']!, manual: f['manual']!, filled: f['filled']!, current: f['current']! },
    marks: { far: m['far']!, filled: m['filled']!, suspect: m['suspect']!, pointed: m['pointed']! },
    counts: { wait: c['wait']!, done: c['done']!, failed: c['failed']!, skipped: c['skipped']! },
    reasons: { skipped: { ...(r['skipped'] as object) }, failed: { ...(r['failed'] as object) } },
    durationMs: s['durationMs'] as number,
    elapsedMs: s['elapsedMs'] as number,
  };
}

function readLevel(v: unknown, tile: string, level: number): TiledLevel | null {
  if (!isRecord(v)) return null;
  const l = pick(v, ['file', 'bytes', 'faces', 'vertices', 'bbox']);
  if (l === null) return null;
  const f = parseTileFileName(l['file']);
  if (f === null || f.tile !== tile || f.kind !== `l${level}`) return null;
  if (!isCount(l['bytes']) || !isCount(l['faces']) || !isCount(l['vertices']) || !isTileBox(l['bbox'])) return null;
  return l as unknown as TiledLevel;
}

const nearly = (a: number, b: number): boolean => Math.abs(a - b) <= CORE_TOLERANCE;

function readTile(v: unknown, index: number, range: TiledRange, grid: TiledGridInfo): TiledTile | null {
  if (!isRecord(v)) return null;
  const t = pick(v, ['name', 'col', 'row', 'core', 'state', 'gen'], ['reason', 'depth', 'stats', 'levels', 'marks', 'src', 'deleted']);
  if (t === null) return null;
  const col = index % grid.cols;
  const row = Math.floor(index / grid.cols);
  if (t['col'] !== col || t['row'] !== row || t['name'] !== tileName(col, row)) return null;
  if (!isTileBox(t['core'])) return null;
  const expected = tileCore(range.size, grid.tileSize, col, row);
  const core = t['core'] as TileBox;
  for (let i = 0; i < 3; i++) if (!nearly(core.min[i]!, expected.min[i]!) || !nearly(core.max[i]!, expected.max[i]!)) return null;
  const state = t['state'];
  if (!(TILE_STATES as readonly unknown[]).includes(state)) return null;
  if (t['reason'] !== undefined && !isTiledTileReason(t['reason'])) return null;
  if (!isSafeCount(t['gen']) || (t['gen'] as number) < 1) return null;
  const depth = t['depth'];
  if (depth !== undefined && !(isRecord(depth) && isCount(depth['value']) && typeof depth['auto'] === 'boolean')) return null;
  if (t['stats'] !== undefined && !isMeshStats(t['stats'])) return null;
  const name = t['name'] as string;
  if (t['levels'] !== undefined) {
    const lv = t['levels'];
    if (!Array.isArray(lv) || lv.length !== 3) return null;
    const levels = lv.map((x, i) => readLevel(x, name, i));
    if (levels.some((x) => x === null)) return null;
    t['levels'] = levels;
  }
  if (t['marks'] !== undefined) {
    const mk = t['marks'];
    if (!isRecord(mk)) return null;
    const f = parseTileFileName(mk['file']);
    if (f === null || f.tile !== name || f.kind !== 'marks' || !isCount(mk['bytes'])) return null;
    t['marks'] = { file: mk['file'], bytes: mk['bytes'] };
  }
  if (t['src'] !== undefined && t['src'] !== 'work' && t['src'] !== 'base') return null;
  if (t['deleted'] !== undefined && !isCount(t['deleted'])) return null;
  // 不変条件: levels を持つのは done か wait(やり直しの途中)。failed・skipped はファイルを持たない。
  if ((state === 'failed' || state === 'skipped') && (t['levels'] !== undefined || t['marks'] !== undefined)) return null;
  return t as unknown as TiledTile;
}

function readPointed(v: unknown): TiledPointedRecord[] | null {
  if (!Array.isArray(v) || v.length > TILED_LIMITS.pointedMax) return null;
  const out: TiledPointedRecord[] = [];
  for (const p of v) {
    if (!isRecord(p)) return null;
    const q = pick(p, ['id', 'tile', 'imageId', 'face', 'box', 'text']);
    if (q === null || !isMeshUuid(q['id']) || !isTileNameValue(q['tile']) || !isSafeCount(q['imageId'])) return null;
    if (!Number.isInteger(q['face']) || (q['face'] as number) < 0 || (q['face'] as number) >= MESH_FACE_COUNT || !isBox4(q['box'])) return null;
    if (typeof q['text'] !== 'string' || [...q['text']].length > MESH_LIMITS.pointedTextMax) return null;
    out.push(q as unknown as TiledPointedRecord);
  }
  return out;
}

function readWork(v: unknown): TiledWork | null {
  if (!isRecord(v)) return null;
  const w = pick(v, ['state', 'dirty'], ['base', 'reason']);
  if (w === null || (w['state'] !== 'running' && w['state'] !== 'paused' && w['state'] !== 'done') || typeof w['dirty'] !== 'boolean') return null;
  if (w['base'] !== undefined) {
    const b = w['base'];
    if (!isRecord(b) || !isMeshResultId(b['resultId']) || !isShortText(b['version'], 200)) return null;
    w['base'] = { resultId: b['resultId'], version: b['version'] };
  }
  if (w['reason'] !== undefined && !(TILED_STOP_REASONS as readonly unknown[]).includes(w['reason'])) return null;
  return w as unknown as TiledWork;
}

function readInference(v: unknown): MeshInferenceInfo | null {
  if (!isRecord(v)) return null;
  const inf = pick(v, ['variant', 'form', 'version', 'models', 'libs']);
  const libList = (l: unknown): boolean => Array.isArray(l) && l.length <= 32 && l.every((x) => isRecord(x) && isShortText(x['name'], 256) && isShortText(x['version'], 256));
  if (inf === null || !(inf['variant'] === 'gpu' || inf['variant'] === 'cpu') || !(inf['form'] === 'native' || inf['form'] === 'wsl' || inf['form'] === null)) return null;
  if (!(inf['version'] === null || isShortText(inf['version'], 256)) || !libList(inf['models']) || !libList(inf['libs'])) return null;
  const lib = (l: unknown): { name: string; version: string }[] => (l as Record<string, string>[]).map((x) => ({ name: x['name']!, version: x['version']! }));
  return { variant: inf['variant'], form: inf['form'], version: inf['version'] as string | null, models: lib(inf['models']), libs: lib(inf['libs']) };
}

function readDatasets(v: unknown): MeshRecordDataset[] | null {
  if (!Array.isArray(v) || v.length > 64) return null;
  const out: MeshRecordDataset[] = [];
  for (const d of v) {
    if (!isRecord(d) || !isSafeCount(d['id']) || !isShortText(d['name'], 512) || !(d['version'] === null || isCloudVersion(d['version']))) return null;
    out.push({ id: d['id'], name: d['name'], version: d['version'] as CloudVersion | null });
  }
  return out;
}

function readBody(v: Record<string, unknown>): TiledManifest | null {
  const range = readRange(v['range']);
  if (range === null) return null;
  const grid = readGrid(v['grid'], range.size);
  const conditions = readConditions(v['conditions']);
  const datasets = readDatasets(v['datasets']);
  const panoramas = readPanoramas(v['panoramas']);
  const inference = readInference(v['inference']);
  const stats = readStats(v['stats']);
  if (grid === null || conditions === null || datasets === null || panoramas === null || inference === null || stats === null || !isIsoDate(v['ranAt'])) return null;
  const rawTiles = v['tiles'];
  if (!Array.isArray(rawTiles) || rawTiles.length !== grid.cols * grid.rows) return null;
  // ファイルの名前はそのタイルの名前と段を持つ形だけを受ける(readLevel)ので、2 つのタイルが同じファイルを指すことは無い。
  const tiles: TiledTile[] = [];
  for (let i = 0; i < rawTiles.length; i++) {
    const t = readTile(rawTiles[i], i, range, grid);
    if (t === null) return null;
    tiles.push(t);
  }
  const out: Record<string, unknown> = { format: MESH_TILED_FORMAT, version: MESH_TILED_FORMAT_VERSION, range, grid, conditions, datasets, panoramas, inference, ranAt: v['ranAt'], stats, tiles };
  if (v['pointed'] !== undefined) {
    const pointed = readPointed(v['pointed']);
    if (pointed === null) return null;
    out['pointed'] = pointed;
  }
  if (v['work'] !== undefined) {
    const work = readWork(v['work']);
    if (work === null) return null;
    out['work'] = work;
  }
  if (v['name'] !== undefined) {
    const name = normalizeMeshName(v['name']);
    if (name === null) return null;
    out['name'] = name;
  }
  if (v['savedAt'] !== undefined) {
    if (!isIsoDate(v['savedAt'])) return null;
    out['savedAt'] = v['savedAt'];
  }
  return out as unknown as TiledManifest;
}

/**
 * 目録の検証。JSON の文字列か JSON の値を受ける。読めない・形が合わない・不変条件に反するは corrupt、format が合い version が 1 より大きいは newerFormat。
 * 未知のキーは捨てる(戻りに残さない)。
 */
export function parseTiledManifest(v: unknown): TiledManifestParse {
  let value = v;
  if (typeof v === 'string') {
    try {
      value = JSON.parse(v) as unknown;
    } catch {
      return { ok: false, reason: 'corrupt' };
    }
  }
  if (!isRecord(value) || value['format'] !== MESH_TILED_FORMAT) return { ok: false, reason: 'corrupt' };
  const version = value['version'];
  if (typeof version === 'number' && Number.isInteger(version) && version > MESH_TILED_FORMAT_VERSION) return { ok: false, reason: 'newerFormat' };
  if (version !== MESH_TILED_FORMAT_VERSION) return { ok: false, reason: 'corrupt' };
  const manifest = readBody(value);
  return manifest === null ? { ok: false, reason: 'corrupt' } : { ok: true, manifest };
}

/** 目録のタイルの状態ごとの数。 */
export function countTileStates(tiles: readonly Pick<TiledTile, 'state'>[]): TileCounts {
  const c = { wait: 0, done: 0, failed: 0, skipped: 0 };
  for (const t of tiles) c[t.state]++;
  return c;
}

// ---- 知らせの形の確かめ(preload が購読で使う) ----

export const isMeshTiledChanged = (v: unknown): v is MeshTiledChanged =>
  isRecord(v) && isMeshUuid(v['workId']) && typeof v['state'] === 'string' && Array.isArray(v['tiles']) && Array.isArray(v['running']) && isRecord(v['stats']) && isRecord(v['concurrency']);
