// 2D 地図に重ねるボリュームの図形(詳細設計 §4.58・機能設計 §2.29.3)。表示中の階の高さと重なるボリュームだけを、水平は形の輪郭、
// 垂直は面の水平の線に沿って厚みの幅を持つ帯にする。描くのは map-renderer.ts。
import { frameOf, fromLocal, rectPolygon, volumeCorners, volumeOrientation, type Point2, type Volume } from '@bundle-editor/core/geometry';

/** 帯を塗らずに線で描く画面の太さの境(px)。これ未満は太さ 2 px の中線。 */
export const BAND_MIN_PX = 2;

/** 地図に描くボリュームの図形(サイト座標の xy)。 */
export type MapVolumeFigure =
  | { readonly id: string; readonly kind: 'outline'; readonly points: readonly Point2[]; readonly selected: boolean }
  | {
      readonly id: string;
      readonly kind: 'band';
      /** 帯の 4 隅(局所座標の u の範囲 × w の範囲)。 */
      readonly corners: readonly Point2[];
      /** 帯の中線(w が厚みの中央の、u の両端)。 */
      readonly midline: readonly [Point2, Point2];
      /** 厚み(m)。 */
      readonly thickness: number;
      readonly selected: boolean;
    };

/** 表示中の階の高さの範囲 [zMin, zMax)(「全階」は null)。 */
export interface MapFloorRange {
  readonly zMin: number;
  readonly zMax: number;
}

/** 形の局所座標の多角形(rect は 4 隅)。 */
function localOutline(volume: Volume): Point2[] {
  const s = volume.shape;
  return s.type === 'rect' ? rectPolygon([s.center[0], s.center[1]], s.width, s.depth, s.rotationDeg) : s.points.map((p): Point2 => [p[0], p[1]]);
}

/**
 * 地図に描くボリュームの図形(詳細設計 §4.58)。柱の頂点の z の範囲 [zLo, zHi] が階の [zMin, zMax) と zHi ≥ zMin かつ zLo < zMax で重なる
 * ものだけを、値の並びで返し、選択中を最後に並べる(上に描く)。
 */
export function mapVolumeFigures(volumes: readonly Volume[], floor: MapFloorRange | null, selectedId: string | null): MapVolumeFigure[] {
  const out: MapVolumeFigure[] = [];
  let selected: MapVolumeFigure | null = null;
  for (const v of volumes) {
    if (floor !== null) {
      const zs = volumeCorners(v).map((p) => p[2]);
      if (!(Math.max(...zs) >= floor.zMin && Math.min(...zs) < floor.zMax)) continue;
    }
    const figure = figureOf(v, v.id === selectedId);
    if (figure.selected) selected = figure;
    else out.push(figure);
  }
  if (selected !== null) out.push(selected);
  return out;
}

/** 点の凸包(反時計回り。単調連鎖。詳細設計 §4.71)。 */
export function convexHull(points: readonly Point2[]): Point2[] {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const turn = (o: Point2, a: Point2, b: Point2): number => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (list: readonly Point2[]): Point2[] => {
    const out: Point2[] = [];
    for (const p of list) {
      while (out.length >= 2 && turn(out[out.length - 2] as Point2, out[out.length - 1] as Point2, p) <= 0) out.pop();
      out.push(p);
    }
    out.pop();
    return out;
  };
  return [...half(sorted), ...half([...sorted].reverse())];
}

function figureOf(volume: Volume, selected: boolean): MapVolumeFigure {
  const outline = localOutline(volume);
  if (volumeOrientation(volume) === 'horizontal') return { id: volume.id, kind: 'outline', points: outline, selected };
  if (volumeOrientation(volume) === 'free') return { id: volume.id, kind: 'outline', points: convexHull(volumeCorners(volume).map((p): Point2 => [p[0], p[1]])), selected };
  const frame = frameOf(volume);
  const us = outline.map((p) => p[0]);
  const u0 = Math.min(...us);
  const u1 = Math.max(...us);
  const xy = (u: number, w: number): Point2 => {
    const p = fromLocal(frame, [u, 0, w]);
    return [p[0], p[1]];
  };
  const wMid = (volume.zBottom + volume.zTop) / 2;
  return {
    id: volume.id,
    kind: 'band',
    corners: [xy(u0, volume.zBottom), xy(u1, volume.zBottom), xy(u1, volume.zTop), xy(u0, volume.zTop)],
    midline: [xy(u0, wMid), xy(u1, wMid)],
    thickness: volume.zTop - volume.zBottom,
    selected,
  };
}

/** 帯の描き方(詳細設計 §4.58): 画面の太さ(厚み × 1 m の px)が 2 px 未満なら線、2 px 以上なら塗る。 */
export function bandStroke(thicknessM: number, pxPerM: number): 'line' | 'band' {
  return thicknessM * pxPerM < BAND_MIN_PX ? 'line' : 'band';
}
