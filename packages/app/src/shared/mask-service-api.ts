// マスクのヘルパーの IPC の型・知らせの名前・値の確かめ(詳細設計 §73.12.5)。main・preload・レンダラが読む。純粋。
// 地点はレンダラの番号(imageId)だけでやり取りし、bundle の中の名前(データセットのフォルダ名)は渡さない。
import type { VoxelGrid } from './be-core.ts';

/** ヘルパーの状態(main の MaskServiceHost の状態と同じ。bundle を開いていない・まだ起こしていないときは idle)。 */
export type MaskServiceState = 'idle' | 'starting' | 'ready' | 'stopped' | 'unavailable';

export const MASK_SERVICE_STATES: readonly MaskServiceState[] = ['idle', 'starting', 'ready', 'stopped', 'unavailable'];

/** 区画 1 つの数え上げの行。found は写る地点の imageId。unreadable はヘルパーが読めなかった地点の数(done に含む)。 */
export interface MaskCountRow {
  readonly id: string;
  readonly done: number;
  readonly total: number;
  readonly found: readonly number[];
  readonly unreadable: number;
}

export type MaskServiceEvent =
  | { readonly kind: 'state'; readonly state: MaskServiceState }
  /**
   * full が真なら、この頼みの区画の今の全部(found・unreadable はそれまでの全部)。
   * 偽なら、1 地点ぶんの足し(done・total はその後の値、found は当たったときだけその地点、unreadable はその地点が読めなかったとき 1、ほかは 0)。
   */
  | { readonly kind: 'count'; readonly request: number; readonly full: boolean; readonly rows: readonly MaskCountRow[] };

/** パノラマのプレビューの応え(mask:preview。§73.14.1)。changed は変わるタイルの数(タイルは main が覚え、viewer:pano-image の応えに添える)。 */
export interface MaskPreviewResult {
  readonly changed: number;
}

/** 重ね表示の区分の矩形(mask:overlay。§73.15.1)。classes は width × height の行優先で 0 当たらない・1 当たって見えている・2 当たって隠れている。 */
export interface MaskOverlayRect {
  /** キューブの面(core の FACE。正距円筒は 0)。 */
  readonly face: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly classes: Uint8Array;
}

/**
 * 重ね表示の応え(mask:overlay。§73.15.1)。width・height は区分を出した段の大きさ(キューブは面の一辺)で、矩形はその段の画素で表す。
 * volumes は渡した順(当たる画素の無い区画は rects が空)。invalid は正規化できなかった区画の id(描かない)。
 */
export interface MaskOverlayValue {
  readonly imageId: number;
  readonly format: 'equirect' | 'cubemap';
  readonly width: number;
  readonly height: number;
  readonly volumes: readonly { readonly id: string; readonly rects: readonly MaskOverlayRect[] }[];
  readonly invalid: readonly string[];
}

/**
 * 点群のプレビューの塗り方 1 つ(mask:cloud-preview。§73.16.1)。key はレンダラが付けた塗りの鍵(maskPaintKey)。平均色のべた塗りは集めた 1 色、
 * ぼかす・モザイクはボクセルの格子と色の表(keys・colors の長さは capacity。main が base64 から直す)。
 */
export type MaskCloudPaint =
  | { readonly key: string; readonly kind: 'color'; readonly rgb: readonly [number, number, number] }
  | { readonly key: string; readonly kind: 'voxel'; readonly grid: VoxelGrid; readonly capacity: number; readonly keys: Float64Array; readonly colors: Uint32Array };

/** 点群のプレビューの応え(§73.16.1)。invalid は正規化できなかった区画の鍵。 */
export interface MaskCloudPreviewValue {
  readonly paints: readonly MaskCloudPaint[];
  readonly invalid: readonly string[];
}

/** ヘルパーの知らせのチャネル(§73.12.5)。 */
export const MASK_SERVICE_EVENT = 'mask:service-event';

const count = (x: unknown): x is number => Number.isSafeInteger(x) && (x as number) >= 0;

function isCountRow(v: unknown): v is MaskCountRow {
  if (typeof v !== 'object' || v === null) return false;
  const o = v as Record<string, unknown>;
  return typeof o['id'] === 'string' && count(o['done']) && count(o['total']) && Array.isArray(o['found']) && o['found'].every(count) && count(o['unreadable']);
}

/** main から届いたヘルパーの知らせの形を確かめる(preload が渡す前に見る。§73.12.5)。 */
export function isMaskServiceEvent(v: unknown): v is MaskServiceEvent {
  if (typeof v !== 'object' || v === null) return false;
  const o = v as Record<string, unknown>;
  switch (o['kind']) {
    case 'state':
      return MASK_SERVICE_STATES.includes(o['state'] as MaskServiceState);
    case 'count':
      return count(o['request']) && typeof o['full'] === 'boolean' && Array.isArray(o['rows']) && o['rows'].every(isCountRow);
    default:
      return false;
  }
}
