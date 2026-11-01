// マスクの適用のモジュールの境目の型(詳細設計 §4.12〜§4.19・§3.6)。
// 計画(plan.ts)が作り、worker の仕事(workers/tasks.ts)で pano-mask.ts・cloud-mask.ts へ渡す値は、
// 数・配列・文字列とその入れ子だけにする(構造化複製で worker へ渡せる形。詳細設計 §1.1・§4.12)。
// レポート(report.ts)の形もここに置く(core の公開 API の型として exportBundle の結果が持つ)。
import type { Mat3, Quat, Vec3 } from '../bundle/transform.ts';
import type { BundleWarning } from '../errors.ts';
import type { NvrFormat } from '../nvr/layout.ts';
import type { PotreeAttribute } from '../potree/node-codec.ts';
import type { CloudColorMode, CloudProcess, PanoramaMethod, VolumeOrientation, VolumePanoramaMethod } from '../project/schema.ts';
import type { VolumeFrame } from './frame.ts';
import type { VoxelColorTable, VoxelGrid } from './voxel.ts';

export type { CloudColorMode, CloudProcess, PanoramaMethod, VolumePanoramaMethod };

/** xy(ボリュームの底面)か [lat, lon](2D マスク)の 2 次元の点。 */
export type Point2 = readonly [number, number];

/** 8 ビットの色 [r, g, b]。 */
export type Rgb8 = readonly [number, number, number];

/** 軸に沿った箱(境界を含む)。 */
export interface Box3 {
  readonly min: Vec3;
  readonly max: Vec3;
}

export interface Sphere {
  readonly center: Vec3;
  readonly radius: number;
}

/**
 * 柱。polygon・zBottom・zTop は局所座標(水平はサイト座標と同じ。詳細設計 §4.55)で、polygon は反時計回りで自己交差しない。
 * box はサイト座標の外接箱(枝刈り・円錐・ボクセルの格子)、bounds は局所座標の外接箱(判定の 2 段目)、frame は局所座標の写像。
 * frame・bounds は省ける(手で組む柱は水平で、bounds は box と同じとみなす)。normalizeVolume はいつも両方を入れる。
 */
export interface Prism {
  readonly polygon: readonly Point2[];
  readonly zBottom: number;
  readonly zTop: number;
  readonly box: Box3;
  readonly bounds?: Box3;
  readonly frame?: VolumeFrame | null;
}

// ---- 書き出し設定(詳細設計 §2.6・§4.12) ----

/** 既定値で埋めた書き出し設定。書き出しで使うのは occlusion だけ(panorama・pointCloud は読み替えの元。詳細設計 §2.6)。 */
export interface ExportSettings {
  readonly panorama: {
    readonly method: PanoramaMethod;
    /** 視角の度。fill は null。 */
    readonly strengthDeg: number | null;
    /** べた塗りの色(小文字の `#rrggbb` か `average`)。 */
    readonly fillColor: string;
  };
  readonly pointCloud: {
    /** 点群のぼかしの強さ(ボクセルの一辺の cm)。 */
    readonly strengthCm: number;
    /** べた塗りの色(小文字の `#rrggbb` か `average`)。 */
    readonly fillColor: string;
  };
  readonly occlusion: {
    /** 隠れの余裕(深度の画素の数)。 */
    readonly marginPx: number;
    /** 隠れの距離の許容(m)。 */
    readonly toleranceM: number;
  };
}

// ---- 既定値で埋めたボリュームの処理(詳細設計 §2.6・§4.12) ----

/** 既定値で埋めたパノラマへの処理(ボリュームと 2D マスクの panorama)。レポートの volumes[].panorama・masks2d[].panorama と同じ形。 */
export interface PanoramaProcess {
  readonly method: VolumePanoramaMethod;
  /** 視角の度(方式が使わないときも持つ)。 */
  readonly strengthDeg: number;
  /** べた塗りの色(小文字の `#rrggbb` か `average`)。 */
  readonly fillColor: string;
}

/** 既定値で埋めた点群への処理。レポートの volumes[].pointCloud と同じ形。 */
export interface CloudProcessValues {
  readonly method: CloudProcess;
  /** ボクセルの一辺の cm(方式が使わないときも持つ)。 */
  readonly strengthCm: number;
  /** べた塗りの色(小文字の `#rrggbb` か `average`)。 */
  readonly fillColor: string;
}

// ---- 計画が正規化したマスク(詳細設計 §4.12) ----

/** 正規化したボリューム。プロジェクトの並びを保つ。 */
export interface PlannedVolume extends Prism {
  readonly id: string;
  readonly name: string;
  /** 向き(normalizeVolume はいつも入れる。手で組む柱は省いてよく、水平とみなす)。 */
  readonly orientation?: VolumeOrientation;
  /** 既定値で埋めた点群への処理。 */
  readonly pointCloud: CloudProcessValues;
  /** 既定値で埋めたパノラマへの処理。 */
  readonly panorama: PanoramaProcess;
  /** 外接箱の 8 隅を含む外接球(パノラマの円錐の枝刈り。§4.14)。 */
  readonly sphere: Sphere;
}

/** 正規化した 2D マスク(処理も既定値で埋める)。 */
export type PlannedMask2d = PlannedMask2dShape & {
  /** 名前(持つマスクだけ。レポートへ載せる)。 */
  readonly name?: string;
  /** 既定値で埋めたパノラマへの処理。 */
  readonly panorama: PanoramaProcess;
};

/** 正規化した 2D マスクの形(cam_head の局所座標の方向。度)。 */
export type PlannedMask2dShape =
  | {
      readonly id: string;
      readonly type: 'rect';
      readonly latMin: number;
      readonly latMax: number;
      /** lonMin > lonMax は ±180° をまたぐ。 */
      readonly lonMin: number;
      readonly lonMax: number;
    }
  | {
      readonly id: string;
      readonly type: 'polygon';
      /** [lat, lon] の頂点で、経度を連続にほどいたもの(geometry.ts の unwrapLongitudes)。 */
      readonly points: readonly Point2[];
    };

// ---- パノラマ 1 枚の仕事(nvrMask。詳細設計 §4.15・§4.16・§4.19・§5.9) ----

/** nvrMask に渡す、nvr のバイト列以外の値。 */
export interface PanoMaskJob {
  /** nvr のエントリ名(エラーの params の entry)。 */
  readonly entry: string;
  readonly format: NvrFormat;
  /** cam_head のサイト座標の位置と四元数([w, x, y, z]。R(q) が局所 → サイト)。 */
  readonly sitePosition: Vec3;
  readonly siteQuaternion: Quat;
  /** パノラマへの処理が none 以外のボリュームだけ(プロジェクトの並び。それぞれの panorama で当てる)。 */
  readonly volumes: readonly PlannedVolume[];
  /** このパノラマを対象にする 2D マスク(プロジェクトの並び)。 */
  readonly masks2d: readonly PlannedMask2d[];
  /** 隠れは settings.occlusion(ボリューム・2D マスクの処理はそれぞれの panorama)。 */
  readonly settings: ExportSettings;
}

/** べた塗りを当てたマスクと塗った色(レポートの panoramas[].fills[])。 */
export interface PanoFill {
  /** ボリュームは 1 つ、2D マスクは同じ色の設定の 2D マスクを並べる(組ごとに 1 色)。 */
  readonly ids: readonly string[];
  /** 塗った 8 ビットの色(平均色なら求めた色)。 */
  readonly rgb: Rgb8;
}

/** パノラマごとの当たり(1 px 広げる前の対象の画素を 1 つ以上持った id。プロジェクトの並び)。 */
export interface PanoHits {
  readonly volumes: readonly string[];
  readonly masks2d: readonly string[];
}

/** 変えたタイル(レポートの panoramas[].tiles[] と同じ形)。 */
export interface ChangedTile {
  /** nvr の中の番号 k。 */
  readonly index: number;
  readonly level: number;
  /** キューブの面(0〜5)。正距円筒は null。 */
  readonly face: number | null;
  readonly row: number;
  readonly col: number;
}

/** nvrMask の結果(pano-mask.ts の maskPanorama が返す)。 */
export type PanoMaskOutcome =
  | { readonly changed: false; readonly hits: PanoHits }
  | {
      readonly changed: true;
      readonly hits: PanoHits;
      /** 梱包した nvr(変えたタイルだけを差し替えたもの)。 */
      readonly bytes: Uint8Array;
      /** index の昇順。 */
      readonly tiles: readonly ChangedTile[];
      /** べた塗りを当てたマスクと塗った色(ボリュームのプロジェクトの並び、続けて 2D マスク)。当てていなければ空。 */
      readonly fills: readonly PanoFill[];
    };

// ---- 点群の仕事(octreeNodeMask・octreeNodeCollect・plyMask。詳細設計 §4.17・§4.19・§5.10) ----

/** データセット座標 → サイト座標(site_transform の行列と並進)。 */
export interface SiteTransformValues {
  readonly rotation: Mat3;
  readonly translation: Vec3;
}

/** データセット 1 つ分の判定の値(PLY はこれだけを使う。PLY の位置は float のデータセット座標)。 */
export interface MaskVolumesContext {
  readonly siteTransform: SiteTransformValues;
  /** 判定するボリューム(プロジェクトの並び)。octreeNodeMask・plyMask は全部、octreeNodeCollect・plyCollect は集計の対象のものだけ。 */
  readonly volumes: readonly PlannedVolume[];
}

/** データセット 1 つ分の八分木の判定の値(計画が作る)。点のサイト座標は 整数座標 × scale + offset を siteTransform で写したもの。 */
export interface CloudMaskContext extends MaskVolumesContext {
  readonly scale: Vec3;
  readonly offset: Vec3;
  /** 色の倍率(rgb の max の最大が 255 以下なら 1、そうでなければ 256。§4.12)。 */
  readonly colorScale: 1 | 256;
}

/** 八分木のノード 1 つの仕事の共通の値(octreeNodeMask・octreeNodeCollect)。 */
export interface OctreeNodeInput {
  /** octree.bin のエントリ名(エラーの params の entry)。 */
  readonly entry: string;
  readonly node: string;
  readonly pointCount: number;
  readonly attributes: readonly PotreeAttribute[];
  readonly context: CloudMaskContext;
}

/**
 * ボリュームごとに塗る 8 ビットの色(volumes と同じ並び)。fill のボリュームだけが色を持ち、ほかは null(レポートの volumes[].color)。
 */
export type VolumeColors = readonly (Rgb8 | null)[];

/**
 * ボリューム 1 つの塗り方(§4.17・§4.19)。cut は null、fill は 1 色、blur・mosaic はボクセルの色の表(SharedArrayBuffer の上。写さずに渡る)。
 * 色の集計(§5.10)の後に決まるので、CloudMaskContext とは別に渡す。
 */
export type VolumePaint =
  | null
  | { readonly kind: 'color'; readonly rgb: Rgb8 }
  | { readonly kind: 'voxel'; readonly grid: VoxelGrid; readonly table: VoxelColorTable };

/** ボリュームごとの塗り方(volumes と同じ並び)。 */
export type VolumePaints = readonly VolumePaint[];

/** ボリュームごとの数(volumes と同じ並び。§3.6 の帰属)。 */
export interface VolumeCount {
  /** 中の点の数(優先によらず数える。警告と平均色に使う)。 */
  readonly inside: number;
  /** 切り取った点(その点を含む最初の cut のボリュームに数える。keptOne で残した 1 点は数えない)。 */
  readonly removed: number;
  /** 塗った点(その点を塗った色のボリュームに数える)。 */
  readonly painted: number;
}

/** octreeNodeMask の結果(cloud-mask.ts の maskOctreeNode が返す)。 */
export interface OctreeNodeMaskOutcome {
  /** 変えたときだけ Brotli の圧縮済みのバイト列。変えなければ null(元を写す)。 */
  readonly compressed: Uint8Array | null;
  readonly pointCount: number;
  readonly counts: readonly VolumeCount[];
  /** 全部落ちるので元の並びの先頭の 1 点を元のまま残した。 */
  readonly keptOne: boolean;
}

/** 8 ビットに直す前の色の和と点の数(整数。色の倍率で割るのは主スレッド)。 */
export interface ColorSum {
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly points: number;
}

/** 集計の対象のボリューム 1 つ(context.volumes と同じ並び)。grid が null なら平均色、あればボクセルの和を集める。 */
export interface CollectTarget {
  readonly grid: VoxelGrid | null;
}

/** ボクセルの和の、ノード(か PLY)1 つの中でまとめた分(§4.17.1)。和は 16 ビットの単位。 */
export interface VoxelPartial {
  readonly keys: Float64Array;
  /** 鍵ごとに r・g・b の 3 つ。 */
  readonly sums: Float64Array;
  readonly counts: Uint32Array;
}

/** octreeNodeCollect の結果(collect と同じ並び)。平均色のボリュームは sums、ボクセルのボリュームは voxels を持つ(使わない側は null)。 */
export interface OctreeNodeCollectOutcome {
  readonly sums: readonly (ColorSum | null)[];
  readonly voxels: readonly (VoxelPartial | null)[];
}

/** plyCollect の結果(collect と同じ並び。PLY は平均色に含めないので、ボクセルの和だけ)。 */
export interface PlyCollectOutcome {
  readonly voxels: readonly (VoxelPartial | null)[];
}

/** plyMask の結果(cloud-mask.ts の maskPly が返す)。 */
export interface PlyMaskOutcome {
  /** 変えたときだけ書き直したバイト列。変えなければ null。 */
  readonly bytes: Uint8Array | null;
  readonly verticesBefore: number;
  readonly verticesAfter: number;
  readonly counts: readonly VolumeCount[];
}

// ---- 書き出しのレポート(詳細設計 §3.6・§4.18) ----

export interface ReportPanorama {
  /** データセットのフォルダ名。 */
  readonly dataset: string;
  /** パノラマの番号。 */
  readonly index: number;
  readonly entry: string;
  readonly volumes: readonly string[];
  readonly masks2d: readonly string[];
  readonly tiles: readonly ChangedTile[];
  /** べた塗りを当てたマスクと塗った色。当てていなければ空。 */
  readonly fills: readonly PanoFill[];
}

export interface ReportNode {
  readonly name: string;
  readonly pointsBefore: number;
  readonly pointsAfter: number;
  readonly paintedPoints: number;
  readonly keptOne: boolean;
}

export interface ReportPly {
  readonly verticesBefore: number;
  readonly verticesAfter: number;
  readonly paintedVertices: number;
}

export interface ReportPointCloud {
  readonly dataset: string;
  /** 元の offset の順。 */
  readonly nodes: readonly ReportNode[];
  /** PLY が無い・変えなければ null。 */
  readonly ply: ReportPly | null;
}

export interface ReportVolume {
  readonly id: string;
  readonly name: string;
  /** 向き(向きを省いたボリュームは horizontal。§3.20)。 */
  readonly orientation: VolumeOrientation;
  /** 既定値で埋めたパノラマへの処理。 */
  readonly panorama: PanoramaProcess;
  /** 既定値で埋めた点群への処理。 */
  readonly pointCloud: CloudProcessValues;
  /** 当たったパノラマの数。 */
  readonly panoramas: number;
  readonly removedPoints: number;
  readonly paintedPoints: number;
  readonly removedPlyVertices: number;
  readonly paintedPlyVertices: number;
  /** fill で決めた色(点が無い平均色は灰色)。cut・blur・mosaic は null。 */
  readonly color: Rgb8 | null;
}

export interface ReportMask2d {
  readonly id: string;
  /** 名前(持つマスクだけ。REQ-46)。 */
  readonly name?: string;
  /** 既定値で埋めたパノラマへの処理。 */
  readonly panorama: PanoramaProcess;
  /** 当たったパノラマの数(対象は 1 枚なので 0 か 1)。 */
  readonly panoramas: number;
}

/** 書き出しのレポート(<名前>.report.json と export --json の中身)。キーの並びは §3.6 のとおり。 */
export interface ExportReport {
  readonly version: 3;
  readonly source: { readonly fileName: string; readonly size: number; readonly serial: string };
  readonly project: { readonly fileName: string; readonly sha256: string };
  readonly output: { readonly fileName: string; readonly size: number };
  /** マスク共通の設定(処理の値は volumes[]・masks2d[] に載る)。 */
  readonly settings: Pick<ExportSettings, 'occlusion'>;
  /** 開始の時刻(ミリ秒までの UTC の ISO 8601)。 */
  readonly startedAt: string;
  readonly elapsedMs: number;
  readonly panoramas: readonly ReportPanorama[];
  readonly pointClouds: readonly ReportPointCloud[];
  readonly volumes: readonly ReportVolume[];
  readonly masks2d: readonly ReportMask2d[];
  readonly warnings: readonly BundleWarning[];
}
