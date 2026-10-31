// 階の判定・マーカーの候補・フロアセレクタの判定(詳細設計 §2.9・§4.21・§4.22、機能設計 §2.7.1・§2.11・§2.13)。
import type { Vec3 } from './pano-geometry.ts';
import { firstPanorama } from './summary.ts';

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

/** 水平の距離。 */
export function horizontalDistance(a: Vec3, b: Vec3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

/**
 * マーカーの候補: 今の地点から水平 10 m 以内の地点(今の地点・hidden・nvr の無い地点を除く)。
 * 階では絞らない(他の階の地点でも深度で隠れなければ出す。機能設計 §2.11・詳細設計 §3.10)。
 */
export function markerCandidates<T extends MarkerPoint>(current: MarkerPoint, points: readonly T[]): T[] {
  return points.filter((p) => p.key !== current.key && isMarkerPoint(p) && horizontalDistance(p.footprint, current.footprint) <= MARKER_DISTANCE_M);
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

// ---- フロアセレクタ(詳細設計 §4.22) ----

/** 階の判定に使う地点。 */
export interface FloorPoint {
  readonly key: string;
  readonly footprint: Vec3;
  readonly hidden: boolean;
  readonly hasNvr: boolean;
  readonly floor: number | null;
}

/** 既定の選択: 階が 2 つ以上なら最初に表示する地点の階、その地点が無ければ(または 1 つ以下なら)null(全階)。 */
export function initialFloor(floorCount: number, panoramas: readonly FloorPoint[]): number | null {
  if (floorCount < 2) return null;
  return firstPanorama(panoramas)?.floor ?? null;
}

/** フロアセレクタの選択肢(floor が null は全階)。 */
export interface FloorOption {
  readonly floor: number | null;
  readonly disabled: boolean;
}

/**
 * 選択肢: 階が 2 つ以上のときだけ、先頭に全階、続いて floors の順。パノラマ表示の間は、移れる地点(isMarkerPoint)を
 * 1 つも持たない階を選べなくする。
 */
export function floorOptions(floorCount: number, panoramas: readonly FloorPoint[], pano: boolean): FloorOption[] {
  if (floorCount < 2) return [];
  const movable = new Set(panoramas.filter(isMarkerPoint).map((p) => p.floor));
  return [{ floor: null, disabled: false }, ...Array.from({ length: floorCount }, (_, floor) => ({ floor, disabled: pano && !movable.has(floor) }))];
}

/** その階の移れる地点のうち、from から水平の距離が最小のもの(同じなら一覧の順で先)。無ければ null。 */
export function nearestOnFloor<T extends FloorPoint>(from: Vec3, panoramas: readonly T[], floor: number): T | null {
  let best: T | null = null;
  let bestDistance = Infinity;
  for (const p of panoramas) {
    if (p.floor !== floor || !isMarkerPoint(p)) continue;
    const d = horizontalDistance(from, p.footprint);
    if (d < bestDistance) {
      best = p;
      bestDistance = d;
    }
  }
  return best;
}

/** 点群表示のロケーションマーカーの地点: 移れる地点のうち、選択が null(全階)なら全部、そうでなければその階のもの(§4.23)。 */
export function cloudMarkerPoints<T extends FloorPoint>(panoramas: readonly T[], selected: number | null): T[] {
  return panoramas.filter((p) => isMarkerPoint(p) && (selected === null || p.floor === selected));
}

/** 地点の移動のフェードの始めの追従: 選択が null(全階)なら変えず、そうでなければ移動先の地点の階(null なら変えない)。 */
export function followFloor(selected: number | null, destinationFloor: number | null): number | null {
  if (selected === null || destinationFloor === null) return selected;
  return destinationFloor;
}

/**
 * 2D 地図の表示中の階: 選択が null でなければ選択。null なら今の地点(点群表示では最後のパノラマの地点)の階、
 * それも無ければ floors があるとき 0、無いとき null。
 */
export function displayFloor(selected: number | null, pointFloor: number | null, floorCount: number): number | null {
  if (selected !== null) return selected;
  if (pointFloor !== null) return pointFloor;
  return floorCount > 0 ? 0 : null;
}
