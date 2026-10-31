// mask-service の行の型(詳細設計 §3.5.2。型だけを置き、値は持たない)。CLI の mask-service とアプリの読み取りプロセスが同じ型を使う。
// 幾何の入口(geometry.ts)から export type で出す。バイト列(区分・タイル)は base64 の文字列で載せる。
import type { ErrorCode, ErrorParams } from '../errors.ts';
import type { Mask2d, ProjectExport, Volume } from '../project/schema.ts';
import type { VoxelGrid } from './voxel.ts';

/** パノラマの地点(データセットのフォルダ名とパノラマの番号)。 */
export interface ServicePano {
  readonly dataset: string;
  readonly index: number;
}

/** 隠れの設定(プロジェクトの export.occlusion。既定値の解決は worker が行う)。 */
export type ServiceOcclusion = ProjectExport['occlusion'];

/** 重ね表示・数え上げで渡すボリューム(プロジェクトの形)。key は読み取りプロセスが付けた volumeShapeKey。 */
export interface ServiceVolume {
  readonly id: string;
  readonly key: string;
  readonly volume: Volume;
}

export interface OverlayArgs {
  readonly pano: ServicePano;
  readonly volumes: readonly ServiceVolume[];
  readonly occlusion: ServiceOcclusion;
  readonly level: number;
  readonly coarse: boolean;
}

/** 区分の矩形。classes は width × height の行優先(0 当たらない・1 当たって見えている・2 当たって隠れる)を base64 にしたもの。 */
export interface ServiceOverlayRect {
  readonly face: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly classes: string;
}

export interface OverlayValue {
  readonly format: 'equirect' | 'cubemap';
  /** 区分を出した段の大きさ(キューブは面の一辺)。 */
  readonly width: number;
  readonly height: number;
  readonly volumes: readonly { readonly id: string; readonly rects: readonly ServiceOverlayRect[] }[];
  /** 正規化できなかったボリュームの id。 */
  readonly invalid: readonly string[];
}

export interface PreviewArgs {
  readonly pano: ServicePano;
  readonly volumes: readonly ServiceVolume[];
  readonly masks2d: readonly Mask2d[];
  readonly export: ProjectExport;
}

export interface PreviewValue {
  readonly tiles: readonly { readonly index: number; readonly mime: string; readonly data: string }[];
}

/** 点群のプレビューの塗り方を求めるボリューム(集計の要るものだけ。id は呼び手が付けた鍵。詳細設計 §3.5.2・§4.51)。 */
export interface CloudPreviewArgs {
  readonly volumes: readonly { readonly id: string; readonly volume: Volume }[];
}

/**
 * ボリューム 1 つの塗り方。べた塗りは 8 ビットの色、ぼかす・モザイクはボクセルの格子と色の表(VoxelColorTable の keys(Float64Array)・
 * colors(Uint32Array)のバイト列をそのまま base64 にしたもの。capacity は表の大きさ)。
 */
export type CloudPreviewPaintLine =
  | { readonly id: string; readonly kind: 'color'; readonly rgb: readonly [number, number, number] }
  | { readonly id: string; readonly kind: 'voxel'; readonly grid: VoxelGrid; readonly capacity: number; readonly keys: string; readonly colors: string };

export interface CloudPreviewValue {
  readonly paints: readonly CloudPreviewPaintLine[];
  /** 正規化できなかったボリュームの id。 */
  readonly invalid: readonly string[];
}

export interface CheckOutputArgs {
  readonly input: string;
  readonly project: string;
  readonly output: string;
}

export interface CheckOutputValue {
  readonly output: string;
  readonly report: string;
  readonly existing: readonly ('bundle' | 'report')[];
}

export interface CountArgs {
  readonly volumes: readonly { readonly key: string; readonly volume: Volume }[];
  readonly occlusion: ServiceOcclusion;
  readonly items: readonly { readonly pano: ServicePano; readonly keys: readonly string[] }[];
}

export type ServiceRequest =
  | { readonly t: 'req'; readonly id: number; readonly op: 'overlay'; readonly args: OverlayArgs }
  | { readonly t: 'req'; readonly id: number; readonly op: 'preview'; readonly args: PreviewArgs }
  | { readonly t: 'req'; readonly id: number; readonly op: 'checkOutput'; readonly args: CheckOutputArgs }
  | { readonly t: 'req'; readonly id: number; readonly op: 'count'; readonly args: CountArgs }
  | { readonly t: 'req'; readonly id: number; readonly op: 'cloudPreview'; readonly args: CloudPreviewArgs }
  | { readonly t: 'cancel'; readonly id: number };

export interface ServiceError {
  readonly code: ErrorCode;
  readonly params: ErrorParams;
}

export type ServiceResponse =
  | { readonly t: 'ready' }
  | { readonly t: 'res'; readonly id: number; readonly ok: true; readonly value: OverlayValue | PreviewValue | CloudPreviewValue | CheckOutputValue | null }
  | { readonly t: 'res'; readonly id: number; readonly ok: false; readonly error: ServiceError }
  | { readonly t: 'counted'; readonly id: number; readonly pano: ServicePano; readonly hits: readonly string[]; readonly examinedTiles: number }
  | { readonly t: 'counted'; readonly id: number; readonly pano: ServicePano; readonly error: ServiceError }
  | { readonly t: 'fatal'; readonly code: ErrorCode; readonly params: ErrorParams };
