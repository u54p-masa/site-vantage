// パノラマの表示と 2D フロアマップの IPC の口(詳細設計 §21.2、機能設計 §20.8)。チャネル名・DTO・段の横幅・引数の検証を持つ。
// main と renderer が同じ関数を使う。shared は Node も electron も import しない。値にトークン・署名付き URL・ファイルのパスを載せない(§4.2)。
import type { QuatTuple, Vec3Tuple } from './ai-api.ts';
import type { Result } from './result.ts';

export const VIEWER_CHANNELS = {
  panoramas: 'viewer:panoramas',
  panoImage: 'viewer:pano-image',
  panoDepth: 'viewer:pano-depth',
  floorMaps: 'viewer:floor-maps',
  tiledMaps: 'viewer:tiled-maps',
  tiledMap: 'viewer:tiled-map',
} as const;

/** 写真の段(粗い・中くらい・細かい。中くらいは詳細設計 §43.3)。 */
export const VIEW_PANO_STAGES = ['coarse', 'medium', 'fine'] as const;
export type ViewPanoStage = (typeof VIEW_PANO_STAGES)[number];

/** 段ごとの正距円筒の横の下限(縦はその半分。機能設計 §20.3.2・§43.3)。 */
export const VIEW_PANO_WIDTH: Readonly<Record<ViewPanoStage, number>> = { coarse: 1024, medium: 2048, fine: 4096 };

/** 表示に使えるパノラマ 1 枚。position はサイト座標(m)、quaternion は局所 → サイトの回転 [w, x, y, z]。 */
export interface ViewPano {
  readonly imageId: number;
  readonly datasetId: number;
  readonly position: Vec3Tuple;
  readonly quaternion: QuatTuple;
  readonly hidden: boolean;
  /** 床の z(images の scs_floor_location。無ければ null。機能設計 §20.5.8)。 */
  readonly floorZ: number | null;
}

/** 一覧を出せない理由(notPinned は画像の一覧を残していない古い PIN をキャッシュから開いた)。 */
export type ViewListReason = 'notPinned';

export interface ViewPanoList {
  readonly panos: readonly ViewPano[];
  readonly reason: ViewListReason | null;
}

export interface ViewPanoImageRequest {
  readonly handle: number;
  readonly imageId: number;
  readonly stage: ViewPanoStage;
}

/**
 * 段の絵(パノラマの局所の向きの正距円筒。経度 = 180° − x / W × 360°、緯度 = 90° − y / H × 180°。詳細設計 §43.3)。
 * tiles は正距円筒の型の .nvr の段のタイルの本文(行ごとに左上から columns × rows 枚、一辺 tileWidth × tileHeight)、
 * jpeg はキューブの型を組み直した JPEG。level は .nvr の段(jpeg は null)。
 */
export type ViewPanoImage =
  | {
      readonly kind: 'tiles';
      readonly level: number;
      readonly columns: number;
      readonly rows: number;
      readonly tileWidth: number;
      readonly tileHeight: number;
      readonly tiles: readonly Uint8Array[];
      /** マスクのパノラマのプレビュー(詳細設計 §73.14.2)。bundle で覚えているプレビューの地点のときだけ付く(IVION のサイト・無いときは鍵ごと無い)。 */
      readonly patches?: readonly ViewPanoPatch[];
    }
  | { readonly kind: 'jpeg'; readonly level: null; readonly jpeg: Uint8Array; readonly width: number; readonly height: number };

/**
 * マスクのプレビューのタイル 1 枚(詳細設計 §73.14.1)。region は columns × rows の行優先の番号(キューブの型は段の中の 0〜47。§73.14.5)、bytes は .nvr の一番細かい段の大きさのタイル(JPEG か WebP)。
 * レンダラは土台の段のタイルの大きさに縮めて、土台の上に描く。
 */
export interface ViewPanoPatch {
  readonly region: number;
  readonly bytes: Uint8Array;
}

/** パノラマ 1 枚の奥行きの画像の要求(詳細設計 §21.4.16)。 */
export interface ViewPanoDepthRequest {
  readonly handle: number;
  readonly imageId: number;
}

/**
 * パノラマの奥行きの画像(.nvr の奥行きの段。正距円筒・パノラマの局所の向きで写真と同じ並び。機能設計 §20.5.12)。
 * mm は撮影位置からの距離(mm。0 は値なし)を行の順に並べたもの。.nvr に奥行きの段が無い(キューブの型など)ときは null。
 */
export interface ViewPanoDepth {
  readonly width: number;
  readonly height: number;
  readonly mm: Uint16Array;
}

/** 地図から外したデータセットの理由(機能設計 §20.5.1)。 */
export type FloorMapSkipReason = 'noGridmap' | 'noPlacement' | 'notPinned' | 'unreadable';

/** データセット 1 つのグリッドマップ。origin は画像の左下の画素のデータセット座標の x・y と回転 θ(ラジアン)。 */
export interface FloorMapImage {
  readonly datasetId: number;
  readonly png: Uint8Array;
  readonly resolution: number;
  readonly origin: readonly [number, number, number];
}

/** カラーの地図の階ごとの諸元(機能設計 §20.5.5。tiled_maps の行から。パスは載せない)。 */
export interface TiledMapInfo {
  readonly id: number;
  /** サイトのモデルの FLOOR の id(文字列。FloorView.id と比べる)。 */
  readonly floorId: string;
  /** 根のタイルの中心(サイト座標 x, y)と地図の高さ z。 */
  readonly center: readonly [number, number, number];
  /** 根のタイルの向き(ラジアン。+x から +y へ回る向きを正)。 */
  readonly yaw: number;
  /** 根のタイルの一辺(m)。 */
  readonly sizeM: number;
  readonly tilePx: number;
  readonly depth: number;
  readonly quadtree: string;
}

export interface FloorMapList {
  readonly maps: readonly FloorMapImage[];
  readonly skipped: readonly { readonly datasetId: number; readonly reason: FloorMapSkipReason }[];
}

/** 1 回の viewer:tiled-map で求めるノードの数の上限(詳細設計 §37.2)。 */
export const TILED_NODES_MAX = 64;

/** 階のタイルの要求。nodes は四分木の幅優先の順のノードの番号(詳細設計 §37.2)。 */
export interface TiledMapRequest {
  readonly handle: number;
  readonly mapId: number;
  readonly nodes: readonly number[];
}

/** 読めたノードのタイルの PNG(求めた順。読めなかったノードは載せない)。 */
export interface TiledMapTiles {
  readonly tiles: readonly { readonly node: number; readonly png: Uint8Array }[];
}

/** renderer の橋のパノラマの表示と地図の部分(SiteVantageBridge が持つ)。 */
export interface ViewerBridge {
  viewerPanoramas(handle: number): Promise<Result<ViewPanoList>>;
  viewerPanoImage(request: ViewPanoImageRequest): Promise<Result<ViewPanoImage>>;
  /** 奥行きの画像。奥行きの段の無い .nvr は null。 */
  viewerPanoDepth(request: ViewPanoDepthRequest): Promise<Result<ViewPanoDepth | null>>;
  viewerFloorMaps(handle: number): Promise<Result<FloorMapList>>;
  viewerTiledMaps(handle: number): Promise<Result<readonly TiledMapInfo[]>>;
  viewerTiledMap(request: TiledMapRequest): Promise<Result<TiledMapTiles>>;
}

const isSafeCount = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

/** サイトの取り回し番号(正の安全な整数)。今のものかは ViewerService が確かめる。 */
export const isViewHandle = (v: unknown): v is number => isSafeCount(v) && v > 0;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** viewer:pano-image の引数。余分な項目・形の違いは null。 */
export function parseViewPanoImageRequest(v: unknown): ViewPanoImageRequest | null {
  if (!isRecord(v)) return null;
  if (Object.keys(v).some((k) => k !== 'handle' && k !== 'imageId' && k !== 'stage')) return null;
  const { handle, imageId, stage } = v;
  if (!isViewHandle(handle) || !isSafeCount(imageId) || !VIEW_PANO_STAGES.includes(stage as ViewPanoStage)) return null;
  return { handle, imageId, stage: stage as ViewPanoStage };
}

/** viewer:pano-depth の引数。handle・imageId の 2 つだけ。他は null。 */
export function parseViewPanoDepthRequest(v: unknown): ViewPanoDepthRequest | null {
  if (!isRecord(v)) return null;
  if (Object.keys(v).some((k) => k !== 'handle' && k !== 'imageId')) return null;
  const { handle, imageId } = v;
  if (!isViewHandle(handle) || !isSafeCount(imageId)) return null;
  return { handle, imageId };
}

/** viewer:tiled-map の引数。handle・mapId・nodes の 3 つだけで、nodes は 1〜TILED_NODES_MAX 個の重なりの無い 0 以上の安全な整数。他は null。 */
export function parseTiledMapRequest(v: unknown): TiledMapRequest | null {
  if (!isRecord(v)) return null;
  if (Object.keys(v).some((k) => k !== 'handle' && k !== 'mapId' && k !== 'nodes')) return null;
  const { handle, mapId, nodes } = v;
  if (!isViewHandle(handle) || !isSafeCount(mapId)) return null;
  if (!Array.isArray(nodes) || nodes.length === 0 || nodes.length > TILED_NODES_MAX || !nodes.every(isSafeCount) || new Set(nodes).size !== nodes.length) return null;
  return { handle, mapId, nodes: [...(nodes as number[])] };
}
