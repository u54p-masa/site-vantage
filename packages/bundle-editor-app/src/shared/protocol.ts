// 読み取りプロセスの口(MessagePort。詳細設計 §3.10・§3.13)。型の正はこのファイル。
import type { Mask2d, ProjectExport, Volume, VolumePaint } from '@bundle-editor/core/geometry';
import type { Box3 } from './node-box.ts';
import type { Vec3 } from './pano-geometry.ts';
import type { BundleSummary, ProtocolError } from './summary.ts';

/** 優先度の列(高い順。機能設計 §4.10)。 */
export const PRIORITIES = ['move', 'current', 'markers', 'cloudNode', 'map', 'prefetch'] as const;
export type Priority = (typeof PRIORITIES)[number];

export const OPS = [
  'open',
  'panoLevel',
  'markers',
  'panoDepth',
  'overlapStart',
  'overlapHidden',
  'overlapSave',
  'overlapMarks',
  'thumbsRead',
  'thumbsSave',
  'prefetch',
  'cloudPrepare',
  'cloudNode',
  'mapAssets',
  'topViewMap',
  'siteMapTiles',
  'projectProbe',
  'projectOpen',
  'projectSave',
  // 編集のマスクの op(Scheduler の列に入れず MaskServiceHost へ回す。§3.13)。
  'maskOverlay',
  'maskPreview',
  'maskCount',
  'maskCheckOutput',
  'maskCloudPreview',
] as const;
export type Op = (typeof OPS)[number];

/**
 * 読み取りプロセスが応答に使うアプリのエラーコード(params は空)。MASK_SERVICE_UNAVAILABLE は Node が使えない・ヘルパーを止めた後の要求、
 * MASK_SERVICE_EXITED は maskCheckOutput の途中でヘルパーが止まった(送り直さない。§4.28)。
 */
export const APP_ERROR_CODES = {
  WORK_DIR_UNAVAILABLE: 'WORK_DIR_UNAVAILABLE',
  NOT_OPEN: 'NOT_OPEN',
  MASK_SERVICE_UNAVAILABLE: 'MASK_SERVICE_UNAVAILABLE',
  MASK_SERVICE_EXITED: 'MASK_SERVICE_EXITED',
  /** サイト地図の nvr のエントリ数が四分木のノードの数と違う(§3.10)。 */
  SITE_MAP_MISMATCH: 'SITE_MAP_MISMATCH',
} as const;
export type AppErrorCode = keyof typeof APP_ERROR_CODES;
/** メインの書き出し(ExportHost)が failed に使うアプリのエラーコード(params は空。§4.29)。 */
export const EXPORT_ERROR_CODES = { EXPORT_PROCESS_EXITED: 'EXPORT_PROCESS_EXITED' } as const;
/**
 * 辞書の appError の名前空間が持つコードの集合(読み取りプロセスのコードと書き出しのコード。§3.16)。
 * EXPORT_PROCESS_EXITED はここに含め、読み取りプロセスの応答のコード APP_ERROR_CODES には含めない(読み取りプロセスは使わないため)。
 */
export const APP_ERROR_KEYS = [...Object.keys(APP_ERROR_CODES), ...Object.keys(EXPORT_ERROR_CODES)] as readonly string[];
/** アプリの警告コード。 */
export const APP_WARNING_CODES = {
  SITE_MODEL_UNREADABLE: 'SITE_MODEL_UNREADABLE',
  MAP_UNREADABLE: 'MAP_UNREADABLE',
  CLOUD_UNREADABLE: 'CLOUD_UNREADABLE',
  /** 数え上げで読めなかった地点(pano と原因の code。1 地点 1 回。§3.13)。 */
  MASK_PANO_UNREADABLE: 'MASK_PANO_UNREADABLE',
  /** 使えない info.xml(entry。§2.9)。 */
  SITE_MAP_INFO_UNREADABLE: 'SITE_MAP_INFO_UNREADABLE',
  /** サイト地図を諦めた階(floor の表示名と原因の code。レンダラが 1 階 1 回だけ一覧に足す。§5.16)。 */
  SITE_MAP_UNREADABLE: 'SITE_MAP_UNREADABLE',
  /** 版 1 のプロジェクトファイルを読み替えた(volumes。開いたときに ProjectStore が状態の欄の警告へ出す。§5.37)。 */
  PROJECT_MIGRATED: 'PROJECT_MIGRATED',
  /** データセットが多すぎて重なりの整理を無効にした(datasets・limit。§4.73)。 */
  OVERLAP_TOO_MANY_DATASETS: 'OVERLAP_TOO_MANY_DATASETS',
  /** 上面図を作れなかった(dataset はフォルダ名。§3.21.2)。 */
  TOP_VIEW_UNAVAILABLE: 'TOP_VIEW_UNAVAILABLE',
} as const;
export type AppWarningCode = keyof typeof APP_WARNING_CODES;

/** 版 1 のプロジェクトの読み替えの結果(core の ProjectMigration と同じ形)。 */
export interface ProjectMigrationState {
  readonly volumes: number;
  readonly masks2d: number;
}

/** プロジェクトの状態(どれも隣のパスを添える)。 */
export type ProjectState =
  | { readonly kind: 'none'; readonly defaultPath: string }
  | {
      readonly kind: 'opened';
      readonly defaultPath: string;
      readonly path: string;
      /** 版 1 を読み替えた後の値(§5.37)。 */
      readonly value: unknown;
      /** 読み替えの結果(読み替えたボリュームの数とパノラマの塗りつぶしの色が変わったか。無ければ null)。 */
      readonly migration: ProjectMigrationState | null;
    }
  | { readonly kind: 'mismatch'; readonly defaultPath: string; readonly path: string; readonly fields: readonly ('fileName' | 'size' | 'serial')[] }
  | { readonly kind: 'invalid'; readonly defaultPath: string; readonly path: string; readonly error: ProtocolError };

export interface PanoTile {
  /** 区画の番号。 */
  readonly region: number;
  readonly mime: 'image/jpeg' | 'image/webp';
  readonly bytes: Uint8Array;
}

export interface CloudPrepared {
  /** 根の箱(データセット座標)。 */
  readonly box: Box3;
  readonly nodes: readonly { readonly name: string; readonly points: number }[];
  /** 色の倍率(1 か 256)。 */
  readonly colorDivisor: number;
  /** 根の段の点の間隔(m。§3.10)。 */
  readonly spacing: number;
}

export interface CloudNodeData {
  readonly points: number;
  /** ノードの箱の最小の角を原点にしたデータセット座標。 */
  readonly positions: Float32Array;
  /** uint8 の RGB。 */
  readonly colors: Uint8Array;
  /** 重なりの整理の点ごとの印を求めた勝者の表の世代。 */
  readonly overlapGeneration: number;
  /** 点ごとの印(OVERLAP_MARK の値)。全部 none なら null。 */
  readonly overlapMarks: Uint8Array | null;
}

/** 読み込み済みのノードの重なりの整理の印。 */
export interface CloudOverlapMarks {
  readonly generation: number;
  readonly marks: Uint8Array | null;
}

/** サイト地図のタイル(ノードの番号と png のバイト列)。 */
export interface SiteMapTile {
  readonly node: number;
  readonly png: Uint8Array;
}

export interface MapAssets {
  readonly png: Uint8Array;
  readonly resolution: number;
  /** [x, y, 回転(ラジアン)]。 */
  readonly origin: Vec3;
}

/** 上面図の素材: png は白黒、colorPng は実物の色(色の属性が無い点群は null)。 */
export interface TopViewAssets extends MapAssets {
  readonly colorPng: Uint8Array | null;
}

/** 区分の矩形(段の上の画素。classes は width × height の行優先で 0 当たらない・1 当たって見えている・2 当たって隠れる)。 */
export interface MaskOverlayRect {
  /** キューブの面(正距円筒は 0)。 */
  readonly face: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly classes: Uint8Array;
}

export interface MaskOverlayValue {
  readonly format: PanoFormatName;
  /** 区分を出した段の大きさ(キューブは面の一辺)。 */
  readonly width: number;
  readonly height: number;
  /** 正規化できたボリューム(渡した順)。 */
  readonly volumes: readonly { readonly id: string; readonly rects: readonly MaskOverlayRect[] }[];
  /** 正規化できなかったボリュームの id。 */
  readonly invalid: readonly string[];
}

/** 点群のプレビューの塗り方 1 つ(id は要求のボリュームの id。ヘルパーの base64 を読み取りプロセスが配列に戻したもの。詳細設計 §3.13・§4.51)。 */
export interface MaskCloudPaint {
  readonly id: string;
  readonly paint: VolumePaint;
}

export interface MaskCloudPreviewValue {
  readonly paints: readonly MaskCloudPaint[];
  /** 正規化できなかったボリュームの id。 */
  readonly invalid: readonly string[];
}

export interface MaskCheckOutputValue {
  readonly output: string;
  readonly report: string;
  /** 既にあるもの。 */
  readonly existing: readonly ('bundle' | 'report')[];
}

type PanoFormatName = 'equirect' | 'cubemap';

/** 地点の深度の 1 枚の画像(詳細設計 §4.72)。values は m(0 は深度なし)で行は上から。キューブは 6 面を横に並べる。 */
export interface PanoDepthImage {
  readonly format: PanoFormatName;
  readonly width: number;
  readonly height: number;
  readonly values: Float32Array;
}

/** マスクのサムネイルの 1 件(詳細設計 §2.33)。key は形の鍵、bytes は JPEG。 */
export interface ThumbEntry {
  readonly id: string;
  readonly key: string;
  readonly bytes: Uint8Array;
}

/** op ごとの引数と値。 */
export interface OpTypes {
  open: { args: { readonly path: string }; value: BundleSummary };
  panoLevel: { args: { readonly pano: string; readonly level: number; readonly regions: readonly number[] | null }; value: readonly PanoTile[] };
  markers: { args: { readonly pano: string }; value: readonly string[] };
  /** 地点 → 深度の画像(読めなければ null)。 */
  panoDepth: { args: { readonly pano: string }; value: PanoDepthImage | null };
  /** 重なりの数えを始める(結果は overlap の通知。§4.73)。 */
  overlapStart: { args: Record<string, never>; value: undefined };
  /** 点群を消しているデータセットの位置 → 勝者を選び直して通知する。 */
  overlapHidden: { args: { readonly datasets: readonly number[] }; value: undefined };
  /** プロジェクトファイルのパス → 隣の .overlap.bin へ書く。 */
  overlapSave: { args: { readonly projectPath: string }; value: undefined };
  /** 読み込み済みのノードの印を今の勝者の表で求め直す。 */
  overlapMarks: { args: { readonly dataset: number; readonly node: string }; value: CloudOverlapMarks };
  /** プロジェクトファイルのパス → 隣の .thumbs.bin の中身(無い・壊れた・合わないなら空。§2.33)。 */
  thumbsRead: { args: { readonly projectPath: string }; value: readonly ThumbEntry[] };
  /** プロジェクトファイルのパスと画像 → 隣の .thumbs.bin へ書く。 */
  thumbsSave: { args: { readonly projectPath: string; readonly entries: readonly ThumbEntry[] }; value: undefined };
  prefetch: { args: { readonly panos: readonly string[] }; value: undefined };
  cloudPrepare: { args: { readonly dataset: number }; value: CloudPrepared };
  cloudNode: { args: { readonly dataset: number; readonly node: string }; value: CloudNodeData };
  mapAssets: { args: { readonly dataset: number }; value: MapAssets | null };
  /** データセットの位置 → 点群から作った上面図(作れなければ null。§3.21.2)。 */
  topViewMap: { args: { readonly dataset: number }; value: TopViewAssets | null };
  /** 階(floors の位置)・ノードの番号の配列 → 求めた順のタイル。 */
  siteMapTiles: { args: { readonly floor: number; readonly nodes: readonly number[] }; value: readonly SiteMapTile[] };
  projectProbe: { args: Record<string, never>; value: ProjectState };
  projectOpen: { args: { readonly path: string }; value: ProjectState };
  projectSave: {
    args: { readonly path: string; readonly bundlePath: string; readonly value: unknown; readonly mode: 'create' | 'overwrite' };
    value: 'saved' | 'exists';
  };
  /** 地点(鍵)・ボリューム(プロジェクトの形)・隠れの設定(export.occlusion。解決しない)・段・粗いか。 */
  maskOverlay: {
    args: { readonly pano: string; readonly volumes: readonly Volume[]; readonly occlusion: ProjectExport['occlusion']; readonly level: number; readonly coarse: boolean };
    value: MaskOverlayValue;
  };
  /** 地点・「ぼかす」のボリューム・その地点の 2D マスク・書き出し設定 → 最上段の区画の番号・MIME・バイト列。 */
  maskPreview: {
    args: { readonly pano: string; readonly volumes: readonly Volume[]; readonly masks2d: readonly Mask2d[]; readonly export: ProjectExport };
    value: readonly PanoTile[];
  };
  /** 全ボリューム・隠れの設定 → 値なし(数え終えたら応答。進み具合は countProgress)。 */
  maskCount: { args: { readonly volumes: readonly Volume[]; readonly occlusion: ProjectExport['occlusion'] }; value: undefined };
  /** bundle・保存したプロジェクトファイル・出力のパス → checkExportOutput の結果。 */
  maskCheckOutput: { args: { readonly bundle: string; readonly project: string; readonly output: string }; value: MaskCheckOutputValue };
  /** 集計の要るボリューム(id は呼び手の鍵)→ その塗り方(書き出しと同じ求め方。§4.52)。 */
  maskCloudPreview: { args: { readonly volumes: readonly Volume[] }; value: MaskCloudPreviewValue };
}

export interface RequestMessage<O extends Op = Op> {
  readonly t: 'req';
  readonly id: number;
  readonly op: O;
  readonly args: OpTypes[O]['args'];
  readonly priority: Priority;
}
export interface CancelMessage {
  readonly t: 'cancel';
  readonly id: number;
}
export type ToReader = RequestMessage | CancelMessage;

export type ResponseMessage =
  | { readonly t: 'res'; readonly id: number; readonly ok: true; readonly value: unknown }
  | { readonly t: 'res'; readonly id: number; readonly ok: false; readonly error: ProtocolError };
export interface ProgressMessage {
  readonly t: 'progress';
  readonly id: number;
  readonly phase: string;
  readonly done: number;
  readonly total: number;
}
export interface WarningMessage {
  readonly t: 'warning';
  readonly code: string;
  readonly params: Readonly<Record<string, unknown>>;
}
/**
 * 数え上げの進み具合(§3.13)。key は volumeShapeKey、done・total は数えた地点の数と全数、found は新たに写ると分かった地点の鍵。
 * 要求の最初の 1 通は HitLedger にある分を含む今の状態の全部、以後は地点を 1 つ数えるごとの差分(その地点で数えた鍵だけ)。
 */
export interface CountProgressMessage {
  readonly t: 'countProgress';
  readonly id: number;
  readonly volumes: readonly { readonly key: string; readonly done: number; readonly total: number; readonly found: readonly string[] }[];
}
/** マスクのヘルパーの状態(§3.13)。 */
export const MASK_SERVICE_STATES = ['unavailable', 'starting', 'ready', 'stopped'] as const;
export type MaskServiceState = (typeof MASK_SERVICE_STATES)[number];
export interface MaskServiceMessage {
  readonly t: 'maskService';
  readonly state: MaskServiceState;
}
/** 重なりの整理の結果と進み具合(詳細設計 §2.32)。勝者の表は読み取り側に残し、世代だけを知らせる。 */
export interface OverlapMessage {
  readonly t: 'overlap';
  readonly generation: number;
  readonly levelsDone: number;
  readonly levelsTotal: number;
  /** 数え終えた点の割合(0〜100 の整数)。 */
  readonly percent: number;
  readonly counting: boolean;
}
export type FromReader = ResponseMessage | ProgressMessage | WarningMessage | CountProgressMessage | MaskServiceMessage | OverlapMessage;

/** マスクのヘルパーを起こす Node と CLI の入口(メインが起動時に決める。§3.15)。 */
export interface MaskServiceLaunch {
  readonly node: string;
  readonly cliEntry: string;
}

/**
 * メインと読み取りプロセスの間(parentPort)。init の workRoot は一時作業領域を作る親フォルダ(詳細設計 §2.10)、
 * maskService は Node と CLI の入口(null は Node が使えない。§3.15)。maskServicePid・killMaskService は試験用の口(§5.27)。
 */
export type HostToReader =
  | { readonly t: 'init'; readonly workRoot?: string; readonly maskService?: MaskServiceLaunch | null }
  | { readonly t: 'shutdown' }
  | { readonly t: 'maskServicePid'; readonly requestId: number }
  | { readonly t: 'killMaskService' };
export type ReaderToHost =
  | { readonly t: 'workDir'; readonly path: string }
  | { readonly t: 'stopped' }
  | { readonly t: 'maskServicePid'; readonly requestId: number; readonly pid: number | null };

/**
 * 読み取りプロセスの一時作業領域の名前の頭(詳細設計 §2.10)。core の WORK_DIR_PREFIX に app- を続けたもの。
 * メインは core を import しないので値で持ち、読み取りプロセス側(reader/work-dir.ts)と一致することを試験で見る。
 */
export const APP_WORK_DIR_PREFIX = 'bundle-editor-app-';
