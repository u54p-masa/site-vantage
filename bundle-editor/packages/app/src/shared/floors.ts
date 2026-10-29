// 階の判定とマーカーの候補(詳細設計 §2.9・§4.21、機能設計 §2.11・§2.13)。
import type { Vec3 } from './pano-geometry.ts';

/** 階の高さの範囲(下端を含み上端を含まない)。scs_z_min の昇順に並べたものを渡す。 */
export interface FloorRange {
  readonly zMin: number;
  readonly zMax: number;
}

/** 高さ z の階の位置。どれにも入らなければ範囲までの距離が最小の階(同じなら下)。階が空なら null。 */
export function floorIndexOf(floors: readonly FloorRange[], z: number): number | null {
  let best: number | null = null;
  let bestDistance = Infinity;
  for (const [i, f] of floors.entries()) {
    if (z >= f.zMin && z < f.zMax) return i;
    const distance = z < f.zMin ? f.zMin - z : z - f.zMax;
    if (distance < bestDistance) {
      best = i;
      bestDistance = distance;
    }
  }
  return best;
}

/** データセットの地図の階: 地点の階の最頻値(同数なら下、地点が無ければ最も下の階)。階が空なら null。 */
export function datasetMapFloor(floorCount: number, panoramaFloors: readonly (number | null)[]): number | null {
  if (floorCount === 0) return null;
  const counts = new Map<number, number>();
  for (const f of panoramaFloors) if (f !== null) counts.set(f, (counts.get(f) ?? 0) + 1);
  let best = 0;
  let bestCount = 0;
  for (const [f, n] of [...counts.entries()].sort((a, b) => a[0] - b[0])) {
    if (n > bestCount) {
      best = f;
      bestCount = n;
    }
  }
  return best;
}

/** マーカーの候補の判定に使う地点。 */
export interface MarkerPoint {
  readonly key: string;
  readonly footprint: Vec3;
  readonly hidden: boolean;
  readonly hasNvr: boolean;
}

/** マーカー(ロケーションマーカーと 2D 地図)に出す地点か: hidden でなく nvr のある地点(機能設計 §2.11・§2.13)。 */
export function isMarkerPoint(p: { readonly hidden: boolean; readonly hasNvr: boolean }): boolean {
  return !p.hidden && p.hasNvr;
}

/** 水平の距離の閾値(m)。機能設計 §2.11。 */
export const MARKER_DISTANCE_M = 10;
/** 階の情報が無い bundle で同じ階とみなす高さの差(m)。 */
export const SAME_FLOOR_DZ_M = 1.5;

/** 水平の距離。 */
export function horizontalDistance(a: Vec3, b: Vec3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

/**
 * マーカーの候補: 今の地点から水平 10 m 以内・同じ階の地点(今の地点・hidden・nvr の無い地点を除く)。
 * 階の判定は footprint の高さ。階の情報が無ければ高さの差 1.5 m 以内を同じ階とする。
 */
export function markerCandidates<T extends MarkerPoint>(current: MarkerPoint, points: readonly T[], floors: readonly FloorRange[]): T[] {
  const currentFloor = floorIndexOf(floors, current.footprint[2]);
  return points.filter((p) => {
    if (p.key === current.key || !isMarkerPoint(p)) return false;
    if (horizontalDistance(p.footprint, current.footprint) > MARKER_DISTANCE_M) return false;
    if (floors.length === 0) return Math.abs(p.footprint[2] - current.footprint[2]) <= SAME_FLOOR_DZ_M;
    return floorIndexOf(floors, p.footprint[2]) === currentFloor;
  });
}

/** 先読みする地点の数(機能設計 §4.10)。 */
export const PREFETCH_COUNT = 4;

/** 先読み: マーカーの地点を今の地点から水平の距離の近い順に 4 つ(同じ距離なら渡した順)。 */
export function prefetchTargets<T extends { readonly key: string; readonly footprint: Vec3 }>(current: Vec3, markers: readonly T[]): string[] {
  return markers
    .map((m, i) => ({ key: m.key, d: horizontalDistance(current, m.footprint), i }))
    .sort((a, b) => a.d - b.d || a.i - b.i)
    .slice(0, PREFETCH_COUNT)
    .map((m) => m.key);
}

/**
 * 点群の準備の順: データセットの地点の footprint と今の地点との水平の距離の最小の昇順(同じなら位置の順)。地点の無いデータセットは最後。
 */
export function cloudPrepareOrder(
  current: Vec3 | null,
  datasets: readonly { readonly position: number; readonly footprints: readonly Vec3[] }[],
): number[] {
  return datasets
    .map((d) => ({
      position: d.position,
      d: current === null || d.footprints.length === 0 ? Infinity : Math.min(...d.footprints.map((f) => horizontalDistance(current, f))),
    }))
    .sort((a, b) => a.d - b.d || a.position - b.position)
    .map((d) => d.position);
}
