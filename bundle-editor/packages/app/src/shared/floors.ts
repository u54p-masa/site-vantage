// 階の判定・マーカーの候補・フロアセレクタの判定(詳細設計 §2.9・§4.21・§4.60、機能設計 §2.7.1・§2.11・§2.13)。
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

// ---- フロアセレクタ(詳細設計 §4.60) ----

/** 階の判定に使う地点。 */
export interface FloorPoint {
  readonly key: string;
  readonly footprint: Vec3;
  readonly hidden: boolean;
  readonly hasNvr: boolean;
  readonly floor: number | null;
}

/** 名前を持つ階。並びは scs_z_min の昇順(詳細設計 §2.23)。 */
export interface NamedFloor {
  readonly name: string;
}

/** 階名を重複なく、最初に現れた順に返す(階の並びにより、その名の階の scs_z_min の最小の昇順になる)。 */
export function floorNames(floors: readonly NamedFloor[]): string[] {
  return [...new Set(floors.map((f) => f.name))];
}

/** その名の階の位置の配列(昇順)。 */
export function floorsNamed(floors: readonly NamedFloor[], name: string): number[] {
  return floors.flatMap((f, i) => (f.name === name ? [i] : []));
}

/** 位置の階の zMin の最小と zMax の最大の 1 つの範囲。positions が null か空なら null。 */
export function floorRangeOf(floors: readonly FloorRange[], positions: readonly number[] | null): FloorRange | null {
  if (positions === null || positions.length === 0) return null;
  const picked = positions.map((i) => floors[i]!);
  return { zMin: Math.min(...picked.map((f) => f.zMin)), zMax: Math.max(...picked.map((f) => f.zMax)) };
}

/** 警告の表示名: building があれば「建物名 / 階名」、無ければ階名。 */
export function floorLabel(floor: NamedFloor & { readonly building: string | null }): string {
  return floor.building === null ? floor.name : `${floor.building} / ${floor.name}`;
}

/** 既定の選択: 階が 2 つ以上なら最初に表示する地点の階の名前、その地点が無ければ(または 1 つ以下なら)null(全階)。 */
export function initialFloor(floors: readonly NamedFloor[], panoramas: readonly FloorPoint[]): string | null {
  if (floors.length < 2) return null;
  const floor = firstPanorama(panoramas)?.floor ?? null;
  return floor === null ? null : (floors[floor]?.name ?? null);
}

/** フロアセレクタの選択肢(name が null は全階)。 */
export interface FloorOption {
  readonly name: string | null;
  readonly disabled: boolean;
}

/**
 * 選択肢: 階が 2 つ以上のときだけ、先頭に全階、続いて floorNames の逆順(階は低い順に並ぶので、一番低い床の高い階名が先)。パノラマ表示の間は、移れる地点(isMarkerPoint)を
 * 持つ階の名前のどれでもない名前を選べなくする。
 */
export function floorOptions(floors: readonly NamedFloor[], panoramas: readonly FloorPoint[], pano: boolean): FloorOption[] {
  if (floors.length < 2) return [];
  const movable = new Set(panoramas.filter(isMarkerPoint).flatMap((p) => (p.floor === null ? [] : [floors[p.floor]?.name])));
  return [{ name: null, disabled: false }, ...floorNames(floors).reverse().map((name) => ({ name, disabled: pano && !movable.has(name) }))];
}

/** positions の階の移れる地点のうち、from から水平の距離が最小のもの(同じなら一覧の順で先)。無ければ null。 */
export function nearestOnFloor<T extends FloorPoint>(from: Vec3, panoramas: readonly T[], positions: readonly number[]): T | null {
  let best: T | null = null;
  let bestDistance = Infinity;
  for (const p of panoramas) {
    if (p.floor === null || !positions.includes(p.floor) || !isMarkerPoint(p)) continue;
    const d = horizontalDistance(from, p.footprint);
    if (d < bestDistance) {
      best = p;
      bestDistance = d;
    }
  }
  return best;
}

/** パノラマ表示・点群表示のマーカーに共通: 移れる地点のうち、positions が null なら全部、そうでなければその階のもの(一覧の順)。 */
export function floorMarkerPoints<T extends FloorPoint>(panoramas: readonly T[], positions: readonly number[] | null): T[] {
  return panoramas.filter((p) => isMarkerPoint(p) && (positions === null || (p.floor !== null && positions.includes(p.floor))));
}

/** 地点の移動のフェードの始めの追従: 選択が null(全階)なら変えず、そうでなければ移動先の地点の階の名前(null なら変えない)。 */
export function followFloor(selected: string | null, destinationName: string | null): string | null {
  if (selected === null || destinationName === null) return selected;
  return destinationName;
}

/**
 * 表示中の階名: 選択が null でなければ選択。null なら今の地点(点群表示では最後のパノラマの地点)の階の名前、
 * それも無ければ先頭の階の名前、階が無ければ null。
 */
export function displayFloor(selected: string | null, pointFloor: number | null, floors: readonly NamedFloor[]): string | null {
  if (selected !== null) return selected;
  return (pointFloor === null ? undefined : floors[pointFloor]?.name) ?? floors[0]?.name ?? null;
}
