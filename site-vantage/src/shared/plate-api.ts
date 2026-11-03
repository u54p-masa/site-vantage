// プレートの読み取りの IPC の口(詳細設計 §16.2・§16.9、機能設計 §15.10)。チャネル・値の形・理由のコード・上限・引数の検証関数を持つ。
// どの戻りにも、パス・鍵・ポート・署名付き URL・パノラマの画像(切り出しと周りの見えの JPEG を除く)を載せない(§16.9.1 の不変条件)。
// 座標は全部サイト座標(m)。DTO の数値は有限でなければ拒む。
import type { Vec3Tuple, QuatTuple } from './ai-api.ts';
import type { DirectionKind, GroupDef, GroupName } from './plate-group.ts';
import type { Result } from './result.ts';

export const PLATE_CHANNELS = {
  groups: 'plates:groups',
  groupsSave: 'plates:groups-save',
  groupsDelete: 'plates:groups-delete',
  groupsReset: 'plates:groups-reset',
  groupsExport: 'plates:groups-export',
  groupsImport: 'plates:groups-import',
  prepare: 'plates:prepare',
  detectPano: 'plates:detect-pano',
  crop: 'plates:crop',
  read: 'plates:read',
  cancel: 'plates:cancel',
  discard: 'plates:discard',
  commit: 'plates:commit',
  query: 'plates:query',
  get: 'plates:get',
  image: 'plates:image',
  update: 'plates:update',
  delete: 'plates:delete',
  exportCsv: 'plates:export-csv',
} as const;

/** M→R の知らせ。 */
export const PLATE_EVENTS = {
  changed: 'plates:changed',
} as const;

// ---- 理由のコード(§16.9.2)。文言は辞書の plates にだけ置く。§15.9.2 のコードはそのまま使う ----

/** 判定(AiStatus.plates.reasons)。§15.9.2 の判定のコードに足すもの。 */
export const PLATE_JUDGE_REASONS = ['noSentence', 'ocrNotInstalled', 'ocrBroken'] as const;
/** 読みの失敗(数える)。readFailed は読める写りが尽きたまとめ。 */
export const PLATE_READ_REASONS = ['readFormat', 'readTimeout', 'readModel', 'readFailed'] as const;
export const PLATE_PLACE_REASONS = ['placeMismatch'] as const;
/** 実行を止める(§15.9.2 の止めるのコードに足すもの)。 */
export const PLATE_STOP_REASONS = ['ocrStartFailed'] as const;
/** storage の理由。 */
export const PLATE_STORAGE_REASONS = ['dbNewer', 'dbCorrupt', 'dbWrite', 'dbFull', 'workFile'] as const;
/** グループの保存・書き出し・読み込みの理由。 */
export const PLATE_GROUP_REASONS = [
  'groupsBroken', 'importTooLarge', 'importFormat', 'importVersion', 'importTooMany', 'importInvalid', 'importDuplicateId', 'importExpired', 'tooMany',
] as const;

export type PlateJudgeReason = (typeof PLATE_JUDGE_REASONS)[number];
export type PlateReadReason = (typeof PLATE_READ_REASONS)[number];
export type PlateStopReason = (typeof PLATE_STOP_REASONS)[number];
export type PlateStorageReason = (typeof PLATE_STORAGE_REASONS)[number];
export type PlateGroupReason = (typeof PLATE_GROUP_REASONS)[number];
export type PlateReason = PlateJudgeReason | PlateReadReason | 'placeMismatch' | PlateStopReason | PlateStorageReason | PlateGroupReason;

export const PLATE_REASONS: readonly PlateReason[] = [
  ...PLATE_JUDGE_REASONS, ...PLATE_READ_REASONS, ...PLATE_PLACE_REASONS, ...PLATE_STOP_REASONS, ...PLATE_STORAGE_REASONS, ...PLATE_GROUP_REASONS,
];

export const isPlateReason = (v: unknown): v is PlateReason => (PLATE_REASONS as readonly unknown[]).includes(v);

// ---- 値の区分(§16.2) ----

export type Confidence = 'high' | 'mid' | 'review' | 'unreadable';
export type ReviewState = 'unconfirmed' | 'confirmed' | 'edited';
export type RecordState = 'normal' | 'excluded';
export type Place = 'wall' | 'equipment' | 'floor' | 'ceiling' | 'pipe' | 'unknown';
export type DirectionClass = 'one' | 'both' | 'unknown' | 'absent';
export type ReaderStatus = 'ok' | 'badFormat' | 'timeout' | 'modelFailed';
export type Unreadable = 'far' | 'oblique';
export type Reader = 'vlm' | 'ocr';
export type ArrowKind = 'none' | 'one' | 'both' | 'unknown';

export const CONFIDENCES: readonly Confidence[] = ['high', 'mid', 'review', 'unreadable'];
export const REVIEW_STATES: readonly ReviewState[] = ['unconfirmed', 'confirmed', 'edited'];
export const RECORD_STATES: readonly RecordState[] = ['normal', 'excluded'];
export const PLACES: readonly Place[] = ['wall', 'equipment', 'floor', 'ceiling', 'pipe', 'unknown'];
export const DIRECTION_CLASSES: readonly DirectionClass[] = ['one', 'both', 'unknown', 'absent'];
export const READER_STATUSES: readonly ReaderStatus[] = ['ok', 'badFormat', 'timeout', 'modelFailed'];

export type { Vec3Tuple, QuatTuple, DirectionKind };

// ---- 型(§16.2) ----

/** 記録と実行が指すグループの写し(定義のファイルの今の値ではない)。 */
export interface GroupSnapshot {
  readonly groupId: string;
  readonly rev: number;
  readonly def: GroupDef;
}

/** 正距円筒(4,096 × 2,048 の基準)の上の範囲。rows[i] は行 y0 + i の区間 [x0, x1) を平らに並べた列(x は 0〜4,096、昇順で重ならない)。 */
export interface ExtentRle {
  readonly y0: number;
  readonly rows: readonly (readonly number[])[];
}

/** 外接の範囲(4,096 × 2,048 の基準の画素)。x は継ぎ目をまたぐとき x1 が 4,096 以上になる(x0 ≦ x1 < x0 + 4,096)。 */
export interface AngularBox {
  readonly x0: number;
  readonly x1: number;
  readonly y0: number;
  readonly y1: number;
}

export interface GroupCandidate {
  readonly groupId: string;
  /** 推論の確からしさ 0〜1。 */
  readonly score: number;
}

/** 写り。sightingId は実行の中の通し番号。 */
export interface Sighting {
  readonly sightingId: number;
  readonly imageId: number;
  readonly datasetId: number;
  readonly panoPosition: Vec3Tuple;
  readonly extentRle: ExtentRle;
  readonly angularBox: AngularBox;
  readonly candidates: readonly GroupCandidate[];
  readonly edgeCut: boolean;
}

/** 平らな面。n はパノラマ側を向く単位ベクトル、e1 は画像の右、e2 は画像の上(e1 = e2 × n)。w・h は m。 */
export interface PlaneShape {
  readonly kind: 'plane';
  readonly center: Vec3Tuple;
  readonly n: Vec3Tuple;
  readonly e1: Vec3Tuple;
  readonly e2: Vec3Tuple;
  readonly w: number;
  readonly h: number;
  /** 偽なら面を求められなかった(§16.5.2)。 */
  readonly fitted: boolean;
}

/** 円筒。axis は §16.5.3 の規則で向きを 1 つに定めた単位ベクトル、n は中心での外向き。tRange は軸の上の位置(axisPoint からの m)、phiRange は中心の向きからの角(rad)。 */
export interface CylinderShape {
  readonly kind: 'cylinder';
  readonly center: Vec3Tuple;
  readonly n: Vec3Tuple;
  readonly axis: Vec3Tuple;
  readonly axisPoint: Vec3Tuple;
  readonly radius: number;
  readonly tRange: readonly [number, number];
  readonly phiRange: readonly [number, number];
  readonly fitted: boolean;
}

export type PlateShape = PlaneShape | CylinderShape;

/** 判定の名前(PlaceResult.unknown と記録の unknown に入る)。plane は面を求められなかった印。 */
export type UnknownName = 'facing' | 'floorHeight' | 'ceilingDistance' | 'cylinder' | 'wall' | 'size' | 'plane';

/** 場所の判定の結果。求められない項目は null で、unknown にその名前を入れる。 */
export interface PlaceResult {
  /** 法線とサイトの上(+z)の角(度)。 */
  readonly facing: number | null;
  /** 中心の床からの高さ(m)。 */
  readonly floorHeight: number | null;
  /** 中心の天井からの距離(m)。 */
  readonly ceilingDistance: number | null;
  readonly onCylinder: boolean | null;
  /** 当てはめた円筒の半径(m)。円筒の上でなければ null。 */
  readonly cylinderRadius: number | null;
  readonly onWall: boolean | null;
  /** 大きさ(m。§16.5.2 の max(w, h))。 */
  readonly size: number | null;
  readonly place: Place;
  readonly unknown: readonly UnknownName[];
}

export interface CropInfo {
  readonly cropId: string;
  readonly sightingId: number;
  readonly shape: PlateShape;
  readonly apparentPx: number;
  readonly viewAngleDeg: number;
  /** パノラマの位置からプレートの中心までの距離(m)。 */
  readonly distance: number;
  /** §16.7.2 の良さ。unreadable の写りは 0。 */
  readonly quality: number;
  readonly unreadable: Unreadable | null;
}

export interface VlmReading {
  readonly status: ReaderStatus;
  readonly readable: boolean;
  readonly lines: readonly string[];
  readonly items: Readonly<Record<string, string>>;
  readonly arrow: { readonly kind: ArrowKind; readonly angleDeg?: number };
}

export interface OcrLine {
  readonly text: string;
  readonly score: number;
  /** 4 点(切り出しの画素)。 */
  readonly poly: readonly (readonly [number, number])[];
  readonly vertical: boolean;
}

export interface OcrReading {
  readonly status: ReaderStatus;
  /** score 0.5 未満を捨て、並べた行。 */
  readonly lines: readonly OcrLine[];
  readonly meanScore: number;
}

/** 照合した読み(§16.6.2)。 */
export interface Reading {
  readonly cropId: string;
  readonly vlm: VlmReading;
  readonly ocr: OcrReading;
  readonly confidence: Confidence;
  /** 採った文字列(行を \n でつないだもの)。 */
  readonly adopted: string;
  readonly normalized: string;
  /** 照合の鍵(出さない。照合とまとめにだけ使う)。 */
  readonly key: string;
  readonly directionClass: DirectionClass;
  readonly direction3d: Vec3Tuple | null;
}

export interface NearPano {
  readonly imageId: number;
  readonly distance: number;
}

export interface ClusterDirection {
  readonly kind: DirectionKind;
  readonly class: DirectionClass;
  readonly vector: Vec3Tuple | null;
  /** 向きの確度。向きの無い記録は null。 */
  readonly confidence: 'high' | 'review' | null;
}

/** 決めたまとめ(§16.7)。readings は代表を含めて 4 つまで(良さの高い順、代表が先頭とは限らない)。 */
export interface ClusterResult {
  readonly groupSnapshot: { readonly groupId: string; readonly rev: number };
  readonly sightingIds: readonly number[];
  readonly readings: readonly Reading[];
  /** 代表の読みの cropId。読めない記録で読みが無ければ null。 */
  readonly representative: string | null;
  readonly confidence: Confidence;
  readonly shape: PlateShape;
  readonly place: PlaceResult;
  readonly direction: ClusterDirection;
  readonly nearPanos: readonly NearPano[] | null;
  readonly unknown: readonly UnknownName[];
}

// ---- 実行の口の値(§16.9.1) ----

export interface PlateConditions {
  /** 読む距離 r(m)。 */
  readonly radius: number;
  readonly fine: boolean;
  readonly readCount: number;
  readonly mergeDistanceCm: number;
}

export interface PlatePrepareRequest {
  readonly handle: number;
  readonly groupIds: readonly string[];
  readonly count: number;
  readonly conditions: PlateConditions;
}

export interface PlatePrepared {
  readonly runId: string;
  readonly snapshots: readonly GroupSnapshot[];
  /** 対象のパノラマの一覧(AiPanorama と同じ形)。 */
  readonly panoramas: readonly { readonly imageId: number; readonly datasetId: number; readonly position: Vec3Tuple; readonly hidden: boolean }[];
}

export interface PlateDetectRequest {
  readonly runId: string;
  readonly imageId: number;
  readonly requestId: number;
}

export interface PlateDetected {
  readonly sightings: readonly Sighting[];
  readonly pose: { readonly position: Vec3Tuple; readonly quaternion: QuatTuple };
}

export interface PlateCropRequest {
  readonly runId: string;
  readonly imageId: number;
  readonly plates: readonly { readonly sightingId: number; readonly shape: PlateShape }[];
}

export interface PlateReadRequest {
  readonly runId: string;
  readonly cropId: string;
  readonly requestId: number;
}

export type RunEnding = 'done' | 'early';

export interface PlateCommitRequest {
  readonly runId: string;
  readonly ending: RunEnding;
  readonly clusters: readonly ClusterResult[];
  /** 実行の数(実行の表に書く)。 */
  readonly counts: {
    readonly searched: number;
    readonly skipped: Readonly<Record<string, number>>;
    readonly placeMismatch: number;
    readonly readFailed: number;
  };
}

export interface PlateCommitted {
  readonly newRecords: number;
  readonly mergedRecords: number;
  readonly excludedHits: number;
  readonly sizeWarning: boolean;
}

// ---- 一覧・詳細・直し(§16.8.5・§16.9.1) ----

export type PlateSort = 'updated' | 'text' | 'confidence';

export interface PlateFilter {
  /** null は全部のグループ。 */
  readonly groupId: string | null;
  /** 除外したものを出す。 */
  readonly includeExcluded: boolean;
  readonly confidence: readonly Confidence[];
  readonly review: readonly ReviewState[];
  readonly place: readonly Place[];
  readonly conflictOnly: boolean;
  readonly word: string;
}

export interface PlateQueryRequest {
  readonly handle: number;
  readonly filter: PlateFilter;
  readonly sort: PlateSort;
  readonly offset: number;
  readonly limit: number;
}

export interface PlateGroupInfo {
  readonly groupId: string;
  readonly name: GroupName;
  readonly color: number;
}

export interface RecordSummary {
  readonly id: string;
  readonly groupId: string;
  readonly snapshotRev: number;
  readonly color: number;
  readonly text: string;
  /** 主な項目(型番か場所名)。 */
  readonly mainItem: string | null;
  readonly confidence: Confidence;
  readonly review: ReviewState;
  readonly state: RecordState;
  readonly conflict: boolean;
  readonly place: Place;
  readonly center: Vec3Tuple;
  readonly n: Vec3Tuple;
  readonly width: number;
  readonly height: number;
  readonly direction: { readonly kind: DirectionKind; readonly class: DirectionClass; readonly vector: Vec3Tuple | null };
  readonly updatedAt: string;
}

export interface PlateQueried {
  readonly rows: readonly RecordSummary[];
  readonly total: number;
  /** offset が 0 のときだけ。データベースにある全部のグループの写しの最新の版。 */
  readonly groups?: readonly PlateGroupInfo[];
}

export interface ReadingDetail {
  readonly id: string;
  readonly runId: string;
  readonly imageId: number;
  readonly datasetId: number;
  readonly panoPosition: Vec3Tuple;
  readonly box: AngularBox;
  readonly distance: number;
  readonly viewAngleDeg: number;
  readonly apparentPx: number;
  readonly quality: number;
  readonly vlm: VlmReading;
  readonly ocr: OcrReading;
  readonly confidence: Confidence;
  readonly adopted: string;
  readonly shape: PlateShape;
  /** 周りの見えの輪郭の多角形(画素の整数)。 */
  readonly outline: readonly (readonly [number, number])[] | null;
  readonly createdAt: string;
}

export interface EditLogEntry {
  readonly at: string;
  readonly field: string;
  readonly before: string | null;
  readonly after: string | null;
}

export interface RecordDetail extends RecordSummary {
  readonly snapshot: GroupSnapshot;
  readonly machineText: string;
  readonly normalized: string;
  readonly items: Readonly<Record<string, string>>;
  readonly columns: Readonly<Record<'model' | 'product' | 'maker' | 'location' | 'symbol' | 'guidance', string | null>>;
  readonly shape: PlateShape;
  readonly floorHeight: number | null;
  readonly ceilingDistance: number | null;
  readonly unknown: readonly UnknownName[];
  readonly nearPanos: readonly NearPano[] | null;
  readonly representativeId: string | null;
  readonly directionConfidence: 'high' | 'review' | null;
  readonly labelRef: string | null;
  readonly labelMissing: boolean;
  readonly equipmentKey: string | null;
  readonly poiId: string | null;
  readonly createdAt: string;
  readonly lastRunId: string | null;
  readonly readings: readonly ReadingDetail[];
  /** 新しい 50 件。 */
  readonly edits: readonly EditLogEntry[];
}

export type PlateImageKind = 'crop' | 'context';

export type PlateImageRequest =
  | { readonly handle: number; readonly readingId: string; readonly kind: PlateImageKind }
  | { readonly runId: string; readonly cropId: string; readonly kind: PlateImageKind };

export type PlateUpdateOp =
  | { readonly op: 'edit'; readonly text?: string; readonly items?: Readonly<Record<string, string>>; readonly groupId?: string; readonly direction?: DirectionClass }
  | { readonly op: 'confirm' }
  | { readonly op: 'exclude' }
  | { readonly op: 'unexclude' }
  | { readonly op: 'representative'; readonly readingId: string };

export interface PlateUpdateRequest {
  readonly handle: number;
  readonly id: string;
  readonly expectedUpdatedAt: string;
  readonly change: PlateUpdateOp;
}

export type PlateDeleteTarget = { readonly groupId: string } | 'all';

export interface PlateChanged {
  readonly handle: number;
  readonly ids: readonly string[];
  readonly all: boolean;
}

/** AiStatus に足すもの(§16.9.1)。 */
export interface PlateAvailability {
  readonly usable: boolean;
  readonly reasons: readonly string[];
  readonly ocr: { readonly installed: boolean; readonly version: string | null };
}

/** 実行の錠の持ち主の型は ai-api.ts の RUN_OWNERS が正(メッシュ化・部材の当てはめと共有する。§16.1.4)。 */
export type { RunOwner } from './ai-api.ts';

// ---- 上限(§16.14) ----

export const PLATE_LIMITS = {
  selectMax: 8,
  countMax: 100_000,
  cropsPerCall: 64,
  cancelMax: 64,
  clustersMax: 20_000,
  readingsPerCluster: 4,
  lineMax: 500,
  textMax: 2_000,
  itemValueMax: 500,
  rowsMax: 500,
  wordMax: 100,
  markersMax: 20_000,
  imageBytesMax: 4 * 1024 * 1024,
  exportIdsMax: 64,
  /** 作業の置き場に要る空き。 */
  workFreeMin: 2 * 1024 * 1024 * 1024,
  /** plates:crop の形の検証の誤差。 */
  unitTolerance: 1e-3,
  sizeMin: 0.005,
  sizeMax: 5,
  radiusMin: 0.005,
  radiusMax: 2,
  /** データベースの大きさの知らせ。 */
  dbWarnBytes: 1024 * 1024 * 1024,
} as const;

// ---- 設定(§16.9.3、機能設計 §15.14) ----

export interface PlateSettings {
  /** 読む距離 r(m)。3〜15 の整数。 */
  readonly radius: number;
  readonly fine: boolean;
  /** 1〜4。 */
  readonly readCount: number;
  /** 10〜100 の 5 刻み。 */
  readonly mergeDistanceCm: number;
  /** 最後に選んだグループ(8 個まで)。 */
  readonly lastGroups: readonly string[];
}

export const DEFAULT_PLATE_SETTINGS: PlateSettings = {
  radius: 8,
  fine: false,
  readCount: 2,
  mergeDistanceCm: 30,
  lastGroups: ['equipment-nameplate', 'room-sign', 'floor-sign', 'ceiling-sign', 'pipe-marker'],
};

// ---- 検証関数(§16.9.1) ----
// 形が違う・上限を超える・余分なキー・欠けたキーは null(受け口が invalidArgument にする)。例外を投げない。
// 実行の ID・切り出しの ID が今の実行のものか、グループが在るか・有効か、記録の項目のキーがグループに在るかは PlateService が見る。

const isPlainRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
/** 余分なキーと欠けたキーを拒む(optional は無くてもよい)。 */
const hasKeys = (o: Record<string, unknown>, required: readonly string[], optional: readonly string[] = []): boolean =>
  required.every((k) => Object.hasOwn(o, k)) && Object.keys(o).every((k) => required.includes(k) || optional.includes(k));
const isFin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isPositiveSafeInt = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0;
const isSafeCount = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const isBool = (v: unknown): v is boolean => typeof v === 'boolean';
const isVec3 = (v: unknown): v is Vec3Tuple => Array.isArray(v) && v.length === 3 && v.every(isFin);
const isRange = (v: unknown): v is readonly [number, number] => Array.isArray(v) && v.length === 2 && v.every(isFin) && (v[0] as number) <= (v[1] as number);
// 文字数は符号位置で数える(サロゲートの組を 1 字)。
const charCount = (s: string): number => [...s].length;
// 制御文字(C0・DEL・C1)。改行とタブも含む。
const CONTROL_RE = /[\u0000-\u001f\u007f-\u009f]/;
// 改行だけを許す制御文字。
const CONTROL_BUT_LF_RE = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** グループの ID の形(shared/plate-group.ts の GROUP_ID_RE と同じ。循環を避けて写す)。 */
const PLATE_GROUP_ID_RE = /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/;
const PLATE_ITEM_KEY_RE = /^[a-z][a-z0-9_]{0,31}$/;
const CROP_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const oneOf = <T>(list: readonly T[]) => (v: unknown): v is T => (list as readonly unknown[]).includes(v);
/** 重ならない部分集合。 */
const isSubset = <T>(v: unknown, list: readonly T[]): v is readonly T[] => Array.isArray(v) && v.length <= list.length && v.every(oneOf(list)) && new Set(v).size === v.length;

/** 取り回し番号(正の安全な整数)。 */
export const isPlateHandle = (v: unknown): v is number => isPositiveSafeInt(v);
/** plates:detect-pano・plates:read・plates:cancel の要求 ID(正の安全な整数)。 */
export const isPlateRequestId = (v: unknown): v is number => isPositiveSafeInt(v);
/** 実行の ID・記録の ID・読みの ID・読み込みの token(小文字の UUID)。 */
export const isPlateUuid = (v: unknown): v is string => typeof v === 'string' && UUID_RE.test(v);
/** 切出しの ID(PlateService が振る。英数字と _・- の 64 字まで)。 */
export const isPlateCropId = (v: unknown): v is string => typeof v === 'string' && CROP_ID_RE.test(v);
/** グループの ID の形(在るかは見ない)。 */
export const isPlateGroupId = (v: unknown): v is string => typeof v === 'string' && PLATE_GROUP_ID_RE.test(v);

/** グループの ID の列(min〜max 個、形が正しく重ならない)。 */
function groupIdList(v: unknown, min: number, max: number): string[] | null {
  if (!Array.isArray(v) || v.length < min || v.length > max || !v.every(isPlateGroupId) || new Set(v).size !== v.length) return null;
  return [...(v as string[])];
}

// ---- 設定(§16.9.3) ----

const onStep = (v: number, step: number): boolean => Math.abs(v / step - Math.round(v / step)) < 1e-9;
/** 読む距離 r: 3〜15 の整数(m)。 */
export const isPlateRadius = (v: unknown): v is number => isFin(v) && Number.isInteger(v) && v >= 3 && v <= 15;
/** 読む写りの数: 1〜4 の整数。 */
export const isPlateReadCount = (v: unknown): v is number => isFin(v) && Number.isInteger(v) && v >= 1 && v <= 4;
/** まとめる距離: 10〜100 の 5 刻み(cm)。 */
export const isPlateMergeDistance = (v: unknown): v is number => isFin(v) && v >= 10 && v <= 100 && onStep(v, 5);

const PLATE_SETTING_CHECKS: Readonly<Record<Exclude<keyof PlateSettings, 'lastGroups'>, (v: unknown) => boolean>> = {
  radius: isPlateRadius,
  fine: isBool,
  readCount: isPlateReadCount,
  mergeDistanceCm: isPlateMergeDistance,
};

/**
 * settings.json の plates を項目ごとに確かめる。無い・範囲の外はその項目だけ既定。lastGroups は形の正しい重ならない ID を順に残し、
 * groupIds を渡せばそこに無い ID を外してから 8 個までにする(配列でなければ既定)。
 */
export function readPlateSettings(v: unknown, groupIds?: ReadonlySet<string>): PlateSettings {
  const o = isPlainRecord(v) ? v : {};
  const pick = <K extends keyof typeof PLATE_SETTING_CHECKS>(key: K): PlateSettings[K] => (PLATE_SETTING_CHECKS[key](o[key]) ? (o[key] as PlateSettings[K]) : DEFAULT_PLATE_SETTINGS[key]);
  const raw = o['lastGroups'];
  let lastGroups: readonly string[] = DEFAULT_PLATE_SETTINGS.lastGroups;
  if (Array.isArray(raw)) {
    const seen = new Set<string>();
    for (const id of raw) if (isPlateGroupId(id) && (groupIds === undefined || groupIds.has(id))) seen.add(id);
    lastGroups = [...seen].slice(0, PLATE_LIMITS.selectMax);
  } else if (groupIds !== undefined) lastGroups = lastGroups.filter((id) => groupIds.has(id));
  return { radius: pick('radius'), fine: pick('fine'), readCount: pick('readCount'), mergeDistanceCm: pick('mergeDistanceCm'), lastGroups };
}

/** 読むときに無いグループの ID を外す(§16.9.3。グループの一覧を受ける)。 */
export function withExistingGroups(settings: PlateSettings, groupIds: ReadonlySet<string>): PlateSettings {
  const lastGroups = settings.lastGroups.filter((id) => groupIds.has(id));
  return lastGroups.length === settings.lastGroups.length ? settings : { ...settings, lastGroups };
}

/** settings:update の plates。部分ごとに受け、知らないキー・範囲の外は null(invalidArgument)。lastGroups は 0〜8 個の重ならない ID。 */
export function parsePlateSettingsPatch(v: unknown): Partial<PlateSettings> | null {
  if (!isPlainRecord(v)) return null;
  const out: { -readonly [K in keyof PlateSettings]?: PlateSettings[K] } = {};
  for (const [key, value] of Object.entries(v)) {
    if (key === 'lastGroups') {
      const ids = groupIdList(value, 0, PLATE_LIMITS.selectMax);
      if (ids === null) return null;
      out.lastGroups = ids;
      continue;
    }
    if (!Object.hasOwn(PLATE_SETTING_CHECKS, key)) return null;
    if (!PLATE_SETTING_CHECKS[key as keyof typeof PLATE_SETTING_CHECKS](value)) return null;
    (out as Record<string, unknown>)[key] = value;
  }
  return out;
}

/** 設定の plates へ部分の変更を重ねる(main の SettingsStore と renderer の写しが同じものを使う)。 */
export const applyPlateSettingsPatch = (base: PlateSettings, patch: Partial<PlateSettings> | undefined): PlateSettings => (patch === undefined ? base : { ...base, ...patch });

// ---- 実行の口 ----

export function isPlateConditions(v: unknown): v is PlateConditions {
  return isPlainRecord(v) && hasKeys(v, ['radius', 'fine', 'readCount', 'mergeDistanceCm']) && isPlateRadius(v['radius']) && isBool(v['fine']) && isPlateReadCount(v['readCount']) && isPlateMergeDistance(v['mergeDistanceCm']);
}

/** plates:prepare。グループの ID は 1〜8 個で重ならない(在るか・有効かは PlateService)、対象は 1〜100,000 枚。 */
export function parsePlatePrepare(v: unknown): PlatePrepareRequest | null {
  if (!isPlainRecord(v) || !hasKeys(v, ['handle', 'groupIds', 'count', 'conditions'])) return null;
  const { handle, count, conditions } = v;
  const groupIds = groupIdList(v['groupIds'], 1, PLATE_LIMITS.selectMax);
  if (!isPlateHandle(handle) || groupIds === null || !isPositiveSafeInt(count) || count > PLATE_LIMITS.countMax || !isPlateConditions(conditions)) return null;
  return { handle, groupIds, count, conditions: { radius: conditions.radius, fine: conditions.fine, readCount: conditions.readCount, mergeDistanceCm: conditions.mergeDistanceCm } };
}

/** plates:detect-pano。 */
export function parsePlateDetect(v: unknown): PlateDetectRequest | null {
  if (!isPlainRecord(v) || !hasKeys(v, ['runId', 'imageId', 'requestId'])) return null;
  const { runId, imageId, requestId } = v;
  return isPlateUuid(runId) && isSafeCount(imageId) && isPlateRequestId(requestId) ? { runId, imageId, requestId } : null;
}

const norm = (a: Vec3Tuple): number => Math.hypot(a[0], a[1], a[2]);
const dot = (a: Vec3Tuple, b: Vec3Tuple): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const isUnit = (a: Vec3Tuple, tol: number): boolean => Math.abs(norm(a) - 1) <= tol;
const orthogonal = (a: Vec3Tuple, b: Vec3Tuple, tol: number): boolean => Math.abs(dot(a, b)) <= tol;

/** 形の大きさの範囲(plates:crop は 0.005〜5 m・半径 0.005〜2 m、plates:commit は 0 から)。 */
interface ShapeBounds {
  readonly sizeMin: number;
  readonly radiusMin: number;
}

const CROP_BOUNDS: ShapeBounds = { sizeMin: PLATE_LIMITS.sizeMin, radiusMin: PLATE_LIMITS.radiusMin };
const COMMIT_BOUNDS: ShapeBounds = { sizeMin: 0, radiusMin: 0 };
const inSize = (v: number, b: ShapeBounds): boolean => v >= b.sizeMin && v <= PLATE_LIMITS.sizeMax;

/**
 * 面か円筒の形(§16.2・§16.9.1)。数値が有限、n・e1・e2・axis が単位(誤差 1e-3)で互いに直交(1e-3)。
 * 面は w・h、円筒は軸の上の長さと開いた弧の長さが大きさの範囲、半径が半径の範囲、tRange と phiRange は小さい順で phiRange は 2π まで。
 */
function parseShape(v: unknown, bounds: ShapeBounds): PlateShape | null {
  if (!isPlainRecord(v)) return null;
  const tol = PLATE_LIMITS.unitTolerance;
  if (v['kind'] === 'plane') {
    if (!hasKeys(v, ['kind', 'center', 'n', 'e1', 'e2', 'w', 'h', 'fitted'])) return null;
    const { center, n, e1, e2, w, h, fitted } = v;
    if (!isVec3(center) || !isVec3(n) || !isVec3(e1) || !isVec3(e2) || !isFin(w) || !isFin(h) || !isBool(fitted)) return null;
    if (!isUnit(n, tol) || !isUnit(e1, tol) || !isUnit(e2, tol) || !orthogonal(n, e1, tol) || !orthogonal(n, e2, tol) || !orthogonal(e1, e2, tol)) return null;
    if (!inSize(w, bounds) || !inSize(h, bounds)) return null;
    return { kind: 'plane', center: [...center], n: [...n], e1: [...e1], e2: [...e2], w, h, fitted };
  }
  if (v['kind'] === 'cylinder') {
    if (!hasKeys(v, ['kind', 'center', 'n', 'axis', 'axisPoint', 'radius', 'tRange', 'phiRange', 'fitted'])) return null;
    const { center, n, axis, axisPoint, radius, tRange, phiRange, fitted } = v;
    if (!isVec3(center) || !isVec3(n) || !isVec3(axis) || !isVec3(axisPoint) || !isFin(radius) || !isRange(tRange) || !isRange(phiRange) || !isBool(fitted)) return null;
    if (!isUnit(n, tol) || !isUnit(axis, tol) || !orthogonal(n, axis, tol)) return null;
    if (radius < bounds.radiusMin || radius > PLATE_LIMITS.radiusMax || phiRange[1] - phiRange[0] > 2 * Math.PI) return null;
    if (!inSize(tRange[1] - tRange[0], bounds) || !inSize(radius * (phiRange[1] - phiRange[0]), bounds)) return null;
    return { kind: 'cylinder', center: [...center], n: [...n], axis: [...axis], axisPoint: [...axisPoint], radius, tRange: [tRange[0], tRange[1]], phiRange: [phiRange[0], phiRange[1]], fitted };
  }
  return null;
}

/** plates:crop。64 個までの {sightingId, shape}(sightingId は重ならない。探し終えた写りかは PlateService)。 */
export function parsePlateCrop(v: unknown): PlateCropRequest | null {
  if (!isPlainRecord(v) || !hasKeys(v, ['runId', 'imageId', 'plates'])) return null;
  const { runId, imageId, plates } = v;
  if (!isPlateUuid(runId) || !isSafeCount(imageId) || !Array.isArray(plates) || plates.length > PLATE_LIMITS.cropsPerCall) return null;
  const out: { sightingId: number; shape: PlateShape }[] = [];
  for (const p of plates as unknown[]) {
    if (!isPlainRecord(p) || !hasKeys(p, ['sightingId', 'shape']) || !isSafeCount(p['sightingId'])) return null;
    const shape = parseShape(p['shape'], CROP_BOUNDS);
    if (shape === null) return null;
    out.push({ sightingId: p['sightingId'], shape });
  }
  return new Set(out.map((p) => p.sightingId)).size === out.length ? { runId, imageId, plates: out } : null;
}

/** plates:read。 */
export function parsePlateRead(v: unknown): PlateReadRequest | null {
  if (!isPlainRecord(v) || !hasKeys(v, ['runId', 'cropId', 'requestId'])) return null;
  const { runId, cropId, requestId } = v;
  return isPlateUuid(runId) && isPlateCropId(cropId) && isPlateRequestId(requestId) ? { runId, cropId, requestId } : null;
}

/** plates:cancel の要求 ID の列(64 個まで)。 */
export function parsePlateCancel(v: unknown): number[] | null {
  if (!Array.isArray(v) || v.length > PLATE_LIMITS.cancelMax || !v.every(isPlateRequestId)) return null;
  return [...(v as number[])];
}

/** plates:discard の実行の ID。 */
export const parsePlateDiscard = (v: unknown): string | null => (isPlateUuid(v) ? v : null);

// ---- plates:commit(§16.9.1) ----

const CONFIDENCE_OK = oneOf(CONFIDENCES);
const READER_STATUS_OK = oneOf(READER_STATUSES);
const DIRECTION_CLASS_OK = oneOf(DIRECTION_CLASSES);
const PLACE_OK = oneOf(PLACES);
const ARROW_KINDS: readonly ArrowKind[] = ['none', 'one', 'both', 'unknown'];
const DIRECTION_KINDS: readonly DirectionKind[] = ['none', 'flow', 'arrow'];
const UNKNOWN_NAMES: readonly UnknownName[] = ['facing', 'floorHeight', 'ceilingDistance', 'cylinder', 'wall', 'size', 'plane'];
/** 1 つの読みの行の数の上限(推論の部品の上限と同じ。§16.4.4)。 */
const READING_LINES_MAX = 64;
const OCR_LINES_MAX = 256;
/** 照合の鍵の長さ(§16.14)。 */
const KEY_MAX = 1_000;
/** まとめの写りの数・グループの項目・飛ばした理由の数の上限。 */
const SIGHTINGS_PER_CLUSTER_MAX = 10_000;
const ITEMS_MAX = 16;
const SKIP_KEYS_MAX = 64;
const NEAR_PANOS_MAX = 3;

/** 1 行 500 字までの行(制御文字を含まない)。 */
const isLineText = (v: unknown): v is string => typeof v === 'string' && !CONTROL_RE.test(v) && charCount(v) <= PLATE_LIMITS.lineMax;
/** 行を \n でつないだ文字列: 各行 500 字・全体 2,000 字まで。 */
const isJoinedText = (v: unknown): v is string =>
  typeof v === 'string' && !CONTROL_BUT_LF_RE.test(v) && charCount(v) <= PLATE_LIMITS.textMax && v.split('\n').every((l) => charCount(l) <= PLATE_LIMITS.lineMax);

/** 項目の値(キーは項目のキーの形で 16 個まで、値は 500 字まで)。 */
function isItems(v: unknown): v is Readonly<Record<string, string>> {
  if (!isPlainRecord(v)) return false;
  const entries = Object.entries(v);
  return entries.length <= ITEMS_MAX && entries.every(([k, s]) => PLATE_ITEM_KEY_RE.test(k) && typeof s === 'string' && !CONTROL_RE.test(s) && charCount(s) <= PLATE_LIMITS.itemValueMax);
}

function isVlmReading(v: unknown): v is VlmReading {
  if (!isPlainRecord(v) || !hasKeys(v, ['status', 'readable', 'lines', 'items', 'arrow'])) return false;
  const { status, readable, lines, items, arrow } = v;
  if (!READER_STATUS_OK(status) || !isBool(readable) || !Array.isArray(lines) || lines.length > READING_LINES_MAX || !lines.every(isLineText) || !isItems(items)) return false;
  if (!isPlainRecord(arrow) || !hasKeys(arrow, ['kind'], ['angleDeg']) || !oneOf(ARROW_KINDS)(arrow['kind'])) return false;
  const angle = arrow['angleDeg'];
  return angle === undefined || (isFin(angle) && angle >= 0 && angle < 360);
}

const isPoint = (v: unknown): boolean => Array.isArray(v) && v.length === 2 && v.every(isFin);

function isOcrReading(v: unknown): v is OcrReading {
  if (!isPlainRecord(v) || !hasKeys(v, ['status', 'lines', 'meanScore'])) return false;
  const { status, lines, meanScore } = v;
  if (!READER_STATUS_OK(status) || !isFin(meanScore) || !Array.isArray(lines) || lines.length > OCR_LINES_MAX) return false;
  return lines.every(
    (l) =>
      isPlainRecord(l) && hasKeys(l, ['text', 'score', 'poly', 'vertical']) && isLineText(l['text']) && isFin(l['score']) && isBool(l['vertical']) && Array.isArray(l['poly']) && l['poly'].length === 4 && l['poly'].every(isPoint),
  );
}

function isReading(v: unknown): v is Reading {
  if (!isPlainRecord(v) || !hasKeys(v, ['cropId', 'vlm', 'ocr', 'confidence', 'adopted', 'normalized', 'key', 'directionClass', 'direction3d'])) return false;
  const { cropId, vlm, ocr, confidence, adopted, normalized, key, directionClass, direction3d } = v;
  if (!isPlateCropId(cropId) || !isVlmReading(vlm) || !isOcrReading(ocr) || !CONFIDENCE_OK(confidence) || !isJoinedText(adopted)) return false;
  if (typeof normalized !== 'string' || charCount(normalized) > PLATE_LIMITS.textMax || typeof key !== 'string' || charCount(key) > KEY_MAX) return false;
  return DIRECTION_CLASS_OK(directionClass) && (direction3d === null || isVec3(direction3d));
}

const isNullableFin = (v: unknown): boolean => v === null || isFin(v);
const isNullableBool = (v: unknown): boolean => v === null || isBool(v);
const isUnknownNames = (v: unknown): v is readonly UnknownName[] => isSubset(v, UNKNOWN_NAMES);

function isPlaceResult(v: unknown): v is PlaceResult {
  if (!isPlainRecord(v) || !hasKeys(v, ['facing', 'floorHeight', 'ceilingDistance', 'onCylinder', 'cylinderRadius', 'onWall', 'size', 'place', 'unknown'])) return false;
  return (
    isNullableFin(v['facing']) && isNullableFin(v['floorHeight']) && isNullableFin(v['ceilingDistance']) && isNullableBool(v['onCylinder']) && isNullableFin(v['cylinderRadius']) && isNullableBool(v['onWall']) &&
    isNullableFin(v['size']) && PLACE_OK(v['place']) && isUnknownNames(v['unknown'])
  );
}

function isClusterDirection(v: unknown): v is ClusterDirection {
  if (!isPlainRecord(v) || !hasKeys(v, ['kind', 'class', 'vector', 'confidence'])) return false;
  const c = v['confidence'];
  return oneOf(DIRECTION_KINDS)(v['kind']) && DIRECTION_CLASS_OK(v['class']) && (v['vector'] === null || isVec3(v['vector'])) && (c === null || c === 'high' || c === 'review');
}

/** まとめ 1 つ。読みは 4 つまでで切り出しの ID が重ならず、代表はその中のもの。 */
function parseCluster(v: unknown): ClusterResult | null {
  if (!isPlainRecord(v) || !hasKeys(v, ['groupSnapshot', 'sightingIds', 'readings', 'representative', 'confidence', 'shape', 'place', 'direction', 'nearPanos', 'unknown'])) return null;
  const { groupSnapshot: g, sightingIds, readings, representative, confidence, place, direction, nearPanos, unknown } = v;
  if (!isPlainRecord(g) || !hasKeys(g, ['groupId', 'rev']) || !isPlateGroupId(g['groupId']) || !isPositiveSafeInt(g['rev'])) return null;
  if (!Array.isArray(sightingIds) || sightingIds.length > SIGHTINGS_PER_CLUSTER_MAX || !sightingIds.every(isSafeCount)) return null;
  if (!Array.isArray(readings) || readings.length > PLATE_LIMITS.readingsPerCluster || !readings.every(isReading)) return null;
  const cropIds = (readings as Reading[]).map((r) => r.cropId);
  if (new Set(cropIds).size !== cropIds.length || !(representative === null || (typeof representative === 'string' && cropIds.includes(representative)))) return null;
  if (!CONFIDENCE_OK(confidence) || !isPlaceResult(place) || !isClusterDirection(direction) || !isUnknownNames(unknown)) return null;
  if (nearPanos !== null && !(Array.isArray(nearPanos) && nearPanos.length <= NEAR_PANOS_MAX && nearPanos.every((p) => isPlainRecord(p) && hasKeys(p, ['imageId', 'distance']) && isSafeCount(p['imageId']) && isFin(p['distance'])))) return null;
  const shape = parseShape(v['shape'], COMMIT_BOUNDS);
  if (shape === null) return null;
  return {
    groupSnapshot: { groupId: g['groupId'], rev: g['rev'] },
    sightingIds: [...(sightingIds as number[])],
    readings: readings as Reading[],
    representative: representative as string | null,
    confidence,
    shape,
    place,
    direction,
    nearPanos: nearPanos as NearPano[] | null,
    unknown,
  };
}

function isCommitCounts(v: unknown): v is PlateCommitRequest['counts'] {
  if (!isPlainRecord(v) || !hasKeys(v, ['searched', 'skipped', 'placeMismatch', 'readFailed'])) return false;
  const skipped = v['skipped'];
  if (!isSafeCount(v['searched']) || !isSafeCount(v['placeMismatch']) || !isSafeCount(v['readFailed']) || !isPlainRecord(skipped)) return false;
  const entries = Object.entries(skipped);
  return entries.length <= SKIP_KEYS_MAX && entries.every(([k, n]) => k.length > 0 && k.length <= 64 && isSafeCount(n));
}

/**
 * plates:commit。まとめは 20,000 個まで、読みは 4 つまで、文字列は 1 行 500 字・全体 2,000 字まで。
 * 切り出しの ID が今の実行のものか・グループの写しが実行の写しかは PlateService が見る。
 */
export function parsePlateCommit(v: unknown): PlateCommitRequest | null {
  if (!isPlainRecord(v) || !hasKeys(v, ['runId', 'ending', 'clusters', 'counts'])) return null;
  const { runId, ending, clusters, counts } = v;
  if (!isPlateUuid(runId) || (ending !== 'done' && ending !== 'early') || !Array.isArray(clusters) || clusters.length > PLATE_LIMITS.clustersMax || !isCommitCounts(counts)) return null;
  const out: ClusterResult[] = [];
  for (const c of clusters as unknown[]) {
    const parsed = parseCluster(c);
    if (parsed === null) return null;
    out.push(parsed);
  }
  return { runId, ending, clusters: out, counts: { searched: counts.searched, skipped: { ...counts.skipped }, placeMismatch: counts.placeMismatch, readFailed: counts.readFailed } };
}

// ---- 一覧・詳細・画像・直し・消す・CSV(§16.8.5・§16.9.1) ----

const SORTS: readonly PlateSort[] = ['updated', 'text', 'confidence'];

/** 一覧の条件。語は前後の空白を除いて 100 字まで、制御文字を含まない(除いた語を返す)。 */
export function parsePlateFilter(v: unknown): PlateFilter | null {
  if (!isPlainRecord(v) || !hasKeys(v, ['groupId', 'includeExcluded', 'confidence', 'review', 'place', 'conflictOnly', 'word'])) return null;
  const { groupId, includeExcluded, confidence, review, place, conflictOnly, word } = v;
  if (!(groupId === null || isPlateGroupId(groupId)) || !isBool(includeExcluded) || !isBool(conflictOnly)) return null;
  if (!isSubset(confidence, CONFIDENCES) || !isSubset(review, REVIEW_STATES) || !isSubset(place, PLACES)) return null;
  if (typeof word !== 'string' || CONTROL_RE.test(word)) return null;
  const w = word.trim();
  if (charCount(w) > PLATE_LIMITS.wordMax) return null;
  return { groupId, includeExcluded, confidence: [...confidence], review: [...review], place: [...place], conflictOnly, word: w };
}

/** plates:query。offset は 0 以上、limit は 1〜500。 */
export function parsePlateQuery(v: unknown): PlateQueryRequest | null {
  if (!isPlainRecord(v) || !hasKeys(v, ['handle', 'filter', 'sort', 'offset', 'limit'])) return null;
  const { handle, sort, offset, limit } = v;
  const filter = parsePlateFilter(v['filter']);
  if (!isPlateHandle(handle) || filter === null || !oneOf(SORTS)(sort) || !isSafeCount(offset) || !isPositiveSafeInt(limit) || limit > PLATE_LIMITS.rowsMax) return null;
  return { handle, filter, sort, offset, limit };
}

export interface PlateGetRequest {
  readonly handle: number;
  readonly id: string;
}

/** plates:get。記録 ID は UUID。 */
export function parsePlateGet(v: unknown): PlateGetRequest | null {
  if (!isPlainRecord(v) || !hasKeys(v, ['handle', 'id'])) return null;
  const { handle, id } = v;
  return isPlateHandle(handle) && isPlateUuid(id) ? { handle, id } : null;
}

const IMAGE_KINDS: readonly PlateImageKind[] = ['crop', 'context'];

/** plates:image。保存した読み {handle, readingId, kind} か実行の切り出し {runId, cropId, kind} のどちらか(混ぜない)。 */
export function parsePlateImage(v: unknown): PlateImageRequest | null {
  if (!isPlainRecord(v) || !oneOf(IMAGE_KINDS)(v['kind'])) return null;
  const kind = v['kind'];
  if (hasKeys(v, ['handle', 'readingId', 'kind'])) return isPlateHandle(v['handle']) && isPlateUuid(v['readingId']) ? { handle: v['handle'], readingId: v['readingId'], kind } : null;
  if (hasKeys(v, ['runId', 'cropId', 'kind'])) return isPlateUuid(v['runId']) && isPlateCropId(v['cropId']) ? { runId: v['runId'], cropId: v['cropId'], kind } : null;
  return null;
}

/** 直しの文字列: 前後の空白を除いて 1〜2,000 字、改行だけを許す。 */
const isEditText = (v: unknown): v is string => typeof v === 'string' && !CONTROL_BUT_LF_RE.test(v) && v.trim().length > 0 && charCount(v.trim()) <= PLATE_LIMITS.textMax;

/** 直しの操作(1 つだけ)。edit は text・items・groupId・direction の 1 つ以上。 */
function parseUpdateOp(v: unknown): PlateUpdateOp | null {
  if (!isPlainRecord(v)) return null;
  switch (v['op']) {
    case 'confirm':
    case 'exclude':
    case 'unexclude':
      return hasKeys(v, ['op']) ? { op: v['op'] } : null;
    case 'representative':
      return hasKeys(v, ['op', 'readingId']) && isPlateUuid(v['readingId']) ? { op: 'representative', readingId: v['readingId'] } : null;
    case 'edit': {
      if (!hasKeys(v, ['op'], ['text', 'items', 'groupId', 'direction']) || Object.keys(v).length < 2) return null;
      const { text, items, groupId, direction } = v;
      if (text !== undefined && !isEditText(text)) return null;
      if (items !== undefined && !isItems(items)) return null;
      if (groupId !== undefined && !isPlateGroupId(groupId)) return null;
      if (direction !== undefined && !DIRECTION_CLASS_OK(direction)) return null;
      return {
        op: 'edit',
        ...(text === undefined ? {} : { text: text.trim() }),
        ...(items === undefined ? {} : { items: { ...items } }),
        ...(groupId === undefined ? {} : { groupId }),
        ...(direction === undefined ? {} : { direction }),
      };
    }
    default:
      return null;
  }
}

/** plates:update。expectedUpdatedAt は ISO 8601 の時刻(64 字まで)。 */
export function parsePlateUpdate(v: unknown): PlateUpdateRequest | null {
  if (!isPlainRecord(v) || !hasKeys(v, ['handle', 'id', 'expectedUpdatedAt', 'change'])) return null;
  const { handle, id, expectedUpdatedAt } = v;
  if (!isPlateHandle(handle) || !isPlateUuid(id) || typeof expectedUpdatedAt !== 'string' || expectedUpdatedAt.length > 64 || Number.isNaN(Date.parse(expectedUpdatedAt))) return null;
  const change = parseUpdateOp(v['change']);
  return change === null ? null : { handle, id, expectedUpdatedAt, change };
}

/** 直しの items のキーが記録のグループの項目に在るか(PlateService が記録のグループの写しで呼ぶ)。 */
export const editItemsAllowed = (change: PlateUpdateOp, itemKeys: readonly string[]): boolean => change.op !== 'edit' || change.items === undefined || Object.keys(change.items).every((k) => itemKeys.includes(k));

export interface PlateDeleteRequest {
  readonly handle: number;
  readonly target: PlateDeleteTarget;
}

/** plates:delete。{groupId} か 'all'。 */
export function parsePlateDelete(v: unknown): PlateDeleteRequest | null {
  if (!isPlainRecord(v) || !hasKeys(v, ['handle', 'target']) || !isPlateHandle(v['handle'])) return null;
  const t = v['target'];
  if (t === 'all') return { handle: v['handle'], target: 'all' };
  return isPlainRecord(t) && hasKeys(t, ['groupId']) && isPlateGroupId(t['groupId']) ? { handle: v['handle'], target: { groupId: t['groupId'] } } : null;
}

/** CSV の範囲: 'all' か今の条件と並び(§16.10。除外したものは条件によらず含めない)。 */
export type PlateExportTarget = 'all' | { readonly filter: PlateFilter; readonly sort: PlateSort };

export interface PlateExportCsvRequest {
  readonly handle: number;
  readonly target: PlateExportTarget;
}

/** plates:export-csv。 */
export function parsePlateExportCsv(v: unknown): PlateExportCsvRequest | null {
  if (!isPlainRecord(v) || !hasKeys(v, ['handle', 'target']) || !isPlateHandle(v['handle'])) return null;
  const t = v['target'];
  if (t === 'all') return { handle: v['handle'], target: 'all' };
  if (!isPlainRecord(t) || !hasKeys(t, ['filter', 'sort']) || !oneOf(SORTS)(t['sort'])) return null;
  const filter = parsePlateFilter(t['filter']);
  return filter === null ? null : { handle: v['handle'], target: { filter, sort: t['sort'] } };
}

// ---- グループの口(§16.3) ----

/** plates:groups-delete・plates:groups-reset の ID(初めのグループかどうかは PlateService)。 */
export const parseGroupId = (v: unknown): string | null => (isPlateGroupId(v) ? v : null);

/** plates:groups-export。ID の列(1〜64 個で重ならない。在るかは plate-groups.ts)か null(全部)。 */
export function parseGroupsExport(v: unknown): { readonly ids: readonly string[] | null } | null {
  if (v === null) return { ids: null };
  const ids = groupIdList(v, 1, PLATE_LIMITS.exportIdsMax);
  return ids === null ? null : { ids };
}

export type GroupImportChoice = 'replace' | 'add';

/** plates:groups-import の 2 回目。choices は重なった ID ごとの選び。 */
export interface GroupsImportAnswer {
  readonly token: string;
  readonly choices: Readonly<Record<string, GroupImportChoice>>;
}

/** 1 回目の値。 */
export interface GroupsImportPreview {
  readonly token: string;
  readonly groups: readonly { readonly id: string; readonly name: GroupName }[];
  readonly duplicates: readonly string[];
}

export interface GroupsImported {
  readonly added: number;
  readonly replaced: number;
}

/** plates:groups-import。引数なし(undefined・null)は 1 回目、{token, choices} は 2 回目。 */
export function parseGroupsImport(v: unknown): { readonly kind: 'pick' } | { readonly kind: 'answer'; readonly answer: GroupsImportAnswer } | null {
  if (v === undefined || v === null) return { kind: 'pick' };
  if (!isPlainRecord(v) || !hasKeys(v, ['token', 'choices']) || !isPlateUuid(v['token']) || !isPlainRecord(v['choices'])) return null;
  const entries = Object.entries(v['choices']);
  if (entries.length > PLATE_LIMITS.exportIdsMax || !entries.every(([id, c]) => isPlateGroupId(id) && (c === 'replace' || c === 'add'))) return null;
  return { kind: 'answer', answer: { token: v['token'], choices: Object.fromEntries(entries) as Record<string, GroupImportChoice> } };
}

// ---- 知らせの形の確かめ(preload が購読で使う) ----

export const isPlateChanged = (v: unknown): v is PlateChanged =>
  isPlainRecord(v) && isPlateHandle(v['handle']) && Array.isArray(v['ids']) && v['ids'].every((id) => typeof id === 'string') && isBool(v['all']);

// ---- renderer の橋(SiteVantageBridge が持つ) ----

export interface PlateBridge {
  platesGroups(): Promise<Result<{ groups: GroupDef[]; loadFailed: boolean }>>;
  /** 引数は parseGroup(shared/plate-group.ts)が確かめる。rev と builtin は使わない。 */
  platesGroupsSave(group: GroupDef): Promise<Result<{ rev: number }>>;
  platesGroupsDelete(id: string): Promise<Result<void>>;
  platesGroupsReset(id: string): Promise<Result<void>>;
  /** null は全部。ダイアログを取りやめたら aborted。 */
  platesGroupsExport(ids: readonly string[] | null): Promise<Result<{ written: number }>>;
  platesGroupsImport(): Promise<Result<GroupsImportPreview>>;
  platesGroupsImport(answer: GroupsImportAnswer): Promise<Result<GroupsImported>>;
  platesPrepare(request: PlatePrepareRequest): Promise<Result<PlatePrepared>>;
  platesDetectPano(request: PlateDetectRequest): Promise<Result<PlateDetected>>;
  platesCrop(request: PlateCropRequest): Promise<Result<CropInfo[]>>;
  platesRead(request: PlateReadRequest): Promise<Result<Reading>>;
  platesCancel(requestIds: readonly number[]): Promise<Result<void>>;
  platesDiscard(runId: string): Promise<Result<void>>;
  platesCommit(request: PlateCommitRequest): Promise<Result<PlateCommitted>>;
  platesQuery(request: PlateQueryRequest): Promise<Result<PlateQueried>>;
  platesGet(request: PlateGetRequest): Promise<Result<RecordDetail>>;
  /** JPEG(4 MiB まで)。 */
  platesImage(request: PlateImageRequest): Promise<Result<Uint8Array>>;
  platesUpdate(request: PlateUpdateRequest): Promise<Result<RecordDetail>>;
  platesDelete(request: PlateDeleteRequest): Promise<Result<{ deleted: number }>>;
  /** ダイアログを取りやめたら aborted。 */
  platesExportCsv(request: PlateExportCsvRequest): Promise<Result<{ written: number }>>;
  onPlatesChanged(listener: (event: PlateChanged) => void): () => void;
}
