// 3D 表示のパノラマの床の円盤の式(詳細設計 §21.4.12、機能設計 §20.5.8)。mmview2 の高さ別表示(height-visualization)の印の見せ方を写す:
// 撮影の高さ(撮影位置の z − 床の z)で低・中・高の帯に分けて色を付け、床の高さに半径 0.4 m の円盤を置き、画面の半径が 4 px を下回らないよう拡大する。
// 当たりはカーソルが入っている円盤のうち最も手前(mmview2 の重なる円盤の当たりの絞り込み)。three のオブジェクトは pano-discs.ts。
import type { FloorView } from '../../shared/bridge-api.ts';
import type { ViewPano } from '../../shared/viewer-api.ts';
import { footprint } from './pano-look.ts';

export type HeightBand = 'low' | 'medium' | 'high';
/** 低 / 中の境と中 / 高の境(m。mmview2 の既定のしきい値)。 */
export const HEIGHT_LOW_M = 1.5;
export const HEIGHT_HIGH_M = 1.9;
/** 帯の色(mmview2 の既定の色)。 */
export const HEIGHT_COLORS: Readonly<Record<HeightBand, string>> = { low: '#AABEDC', medium: '#C8DCC8', high: '#DCBEAA' };
/** 円盤の半径(m)・画面の最小の半径(px)・床からの持ち上げ(m)。 */
export const DISC_RADIUS_M = 0.4;
export const DISC_MIN_PX = 4;
export const DISC_LIFT_M = 0.01;

/** 撮影の高さ h の帯(h を mm に丸めて < 1.5 は低、< 1.9 は中、他は高。数でなければ中)。丸めは 5.1 − 3.6 = 1.4999… のような浮動小数の誤差で帯がずれないため。 */
export function heightBand(h: number): HeightBand {
  if (!Number.isFinite(h)) return 'medium';
  const v = Math.round(h * 1000) / 1000;
  return v < HEIGHT_LOW_M ? 'low' : v < HEIGHT_HIGH_M ? 'medium' : 'high';
}

/** 床の z: floorZ(images の scs_floor_location)があればそれ、無ければ footprint(撮影位置の階の床、階も無ければ撮影位置の 1.6 m 下)。 */
export function floorZOf(p: Pick<ViewPano, 'position' | 'floorZ'>, floors: readonly FloorView[]): number {
  return p.floorZ ?? footprint(p, floors)[2];
}

/** そのパノラマの帯(撮影位置の z − 床の z)。 */
export function bandOf(p: Pick<ViewPano, 'position' | 'floorZ'>, floors: readonly FloorView[]): HeightBand {
  return heightBand(p.position[2] - floorZOf(p, floors));
}

/** 透視の画面の 1 px の長さ(m): 2 × depth × tan(fov / 2) ÷ heightPx。 */
export function metersPerPxAt(depth: number, fovDeg: number, heightPx: number): number {
  return (2 * depth * Math.tan((fovDeg * Math.PI) / 360)) / Math.max(1, heightPx);
}

/** 円盤の拡大率: max(1, DISC_MIN_PX × metersPerPx ÷ DISC_RADIUS_M)。 */
export function discScale(metersPerPx: number): number {
  return Math.max(1, (DISC_MIN_PX * metersPerPx) / DISC_RADIUS_M);
}

/** 画面に写した円盤(中心・半径 px・奥行き)。 */
export interface ScreenDisc {
  readonly imageId: number;
  readonly x: number;
  readonly y: number;
  readonly r: number;
  readonly depth: number;
}

/** カーソル (x, y) が入っている円盤(中心からの距離 ≤ 半径)のうち最も手前。並べば列の先。無ければ null。 */
export function pickDisc(discs: readonly ScreenDisc[], x: number, y: number): number | null {
  let best: ScreenDisc | null = null;
  for (const d of discs) {
    if (Math.hypot(d.x - x, d.y - y) > d.r) continue;
    if (best === null || d.depth < best.depth) best = d;
  }
  return best === null ? null : best.imageId;
}
