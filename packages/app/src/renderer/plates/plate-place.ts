// 置かれた場所の判定(詳細設計 §16.5.2、機能設計 §15.3.3)。面の向き・床と天井・壁・大きさと、置かれた場所の区分を求める純粋な計算。
// 点は x, y, z を平らに並べた倍精度の列(計算の原点 O からの相対。長さは m)。グループの規則への当ては shared/plate-group.ts の matchPlace。
import type { Place, PlaceResult, PlateShape, UnknownName, Vec3Tuple } from '../../shared/plate-api.ts';
import { VERTICAL_NZ, dot, sub } from '../../shared/plate-frame.ts';

/** 床と天井を探す柱の水平の半径(m)・層の幅(m)・密な層の割合・柱の点の下限。 */
export const COLUMN_RADIUS_M = 0.5;
export const LAYER_M = 0.02;
export const DENSE_RATIO = 0.05;
export const COLUMN_MIN_POINTS = 50;
/** 壁: 面からの距離(m)・中心からの距離(m)・区間の幅(m)・区間の点の下限・片側の長さの下限(m)。 */
export const WALL_PLANE_M = 0.02;
export const WALL_REACH_M = 0.75;
export const WALL_BIN_M = 0.05;
export const WALL_BIN_MIN_POINTS = 3;
export const WALL_SIDE_MIN_M = 0.3;
/** 区分: 床からの高さの上限(m)と天井からの距離の上限(m)。 */
export const FLOOR_PLACE_MAX_M = 0.05;
export const CEILING_PLACE_MAX_M = 1.0;

/** 法線とサイトの上(+z)の角(度)。 */
export const facingDeg = (n: Vec3Tuple): number => (Math.acos(Math.max(-1, Math.min(1, n[2]))) * 180) / Math.PI;

/** 縦の面(|n_z| < cos 45°)。 */
export const isVertical = (n: Vec3Tuple): boolean => Math.abs(n[2]) < VERTICAL_NZ;

function median(values: number[]): number {
  values.sort((a, b) => a - b);
  const n = values.length;
  return n % 2 === 1 ? values[(n - 1) / 2]! : (values[n / 2 - 1]! + values[n / 2]!) / 2;
}

/**
 * 床と天井(§16.5.2)。中心から水平に 0.5 m の柱の点を 2 cm の層に分け、柱の点の 5% 以上の層を密とする。
 * 床は中心より下の最も低い密な層、天井は中心より上の最も高い密な層で、層の高さは層の中の点の高さの中央値。柱の点が 50 未満か密な層が無ければ null。
 */
export function floorCeiling(points: Float64Array, center: Vec3Tuple): { readonly floorHeight: number | null; readonly ceilingDistance: number | null } {
  const layers = new Map<number, number[]>();
  let total = 0;
  for (let i = 0; i + 2 < points.length; i += 3) {
    if (Math.hypot(points[i]! - center[0], points[i + 1]! - center[1]) > COLUMN_RADIUS_M) continue;
    const z = points[i + 2]!;
    const k = Math.floor((z - center[2]) / LAYER_M);
    const layer = layers.get(k);
    if (layer === undefined) layers.set(k, [z]);
    else layer.push(z);
    total++;
  }
  if (total < COLUMN_MIN_POINTS) return { floorHeight: null, ceilingDistance: null };
  let floor: number | null = null;
  let ceiling: number | null = null;
  for (const k of [...layers.keys()].sort((a, b) => a - b)) {
    const zs = layers.get(k)!;
    if (zs.length < DENSE_RATIO * total) continue;
    const h = median(zs);
    if (h < center[2] && floor === null) floor = h;
    if (h > center[2]) ceiling = h;
  }
  return { floorHeight: floor === null ? null : center[2] - floor, ceilingDistance: ceiling === null ? null : ceiling - center[2] };
}

/**
 * 壁の上(§16.5.2)。面から 2 cm 以内で中心から 0.75 m 以内の点を e1 の軸へ写し、プレートの範囲 [uMin, uMax] の外の左と右のそれぞれで、
 * 5 cm の区間のうち 3 点以上の区間を足した長さが 0.3 m 以上なら壁の上。縦の面かどうかは呼び手が見る。
 */
export function onWall(points: Float64Array, center: Vec3Tuple, n: Vec3Tuple, e1: Vec3Tuple, uRange: readonly [number, number]): boolean {
  const left = new Map<number, number>();
  const right = new Map<number, number>();
  for (let i = 0; i + 2 < points.length; i += 3) {
    const d = sub([points[i]!, points[i + 1]!, points[i + 2]!], center);
    if (Math.abs(dot(d, n)) > WALL_PLANE_M || Math.hypot(d[0], d[1], d[2]) > WALL_REACH_M) continue;
    const u = dot(d, e1);
    if (u < uRange[0]) {
      const k = Math.floor((uRange[0] - u) / WALL_BIN_M);
      left.set(k, (left.get(k) ?? 0) + 1);
    } else if (u > uRange[1]) {
      const k = Math.floor((u - uRange[1]) / WALL_BIN_M);
      right.set(k, (right.get(k) ?? 0) + 1);
    }
  }
  const span = (bins: Map<number, number>): number => [...bins.values()].filter((c) => c >= WALL_BIN_MIN_POINTS).length * WALL_BIN_M;
  // 区間の数 × 5 cm の丸めで 0.3 m ちょうど(6 区間)を落とさないよう、わずかに余裕を持たせる。
  return span(left) >= WALL_SIDE_MIN_M - 1e-9 && span(right) >= WALL_SIDE_MIN_M - 1e-9;
}

/** 大きさ: 平らな面は max(w, h)、円筒は max(tRange の長さ, ρ × phiRange の幅)。 */
export function shapeSize(shape: PlateShape): number {
  if (shape.kind === 'plane') return Math.max(shape.w, shape.h);
  return Math.max(shape.tRange[1] - shape.tRange[0], shape.radius * (shape.phiRange[1] - shape.phiRange[0]));
}

/** 区分を決める値。 */
export interface PlaceFacts {
  readonly onCylinder: boolean | null;
  /** 面の法線。面を求められず円筒でもなければ null。 */
  readonly normal: Vec3Tuple | null;
  readonly floorHeight: number | null;
  readonly ceilingDistance: number | null;
  readonly onWall: boolean | null;
}

/**
 * 置かれた場所の区分(§16.5.2): 円筒の上なら pipe、上向きで床からの高さが 0.05 m 以下なら floor、下向きか天井からの距離が 1.0 m 以下なら ceiling、
 * 壁の上なら wall、他は equipment。面を求められず向きも決まらなければ unknown。上向き・下向きは縦でない面の n_z の符号。
 */
export function placeKind(f: PlaceFacts): Place {
  if (f.onCylinder === true) return 'pipe';
  if (f.normal === null) return 'unknown';
  const vertical = isVertical(f.normal);
  const up = !vertical && f.normal[2] > 0;
  const down = !vertical && f.normal[2] < 0;
  if (up && f.floorHeight !== null && f.floorHeight <= FLOOR_PLACE_MAX_M) return 'floor';
  if (down || (f.ceilingDistance !== null && f.ceilingDistance <= CEILING_PLACE_MAX_M)) return 'ceiling';
  if (f.onWall === true) return 'wall';
  return 'equipment';
}

/** 判定の入力。点は周りの点(中心から水平に 0.75 m の柱の点で足りる)。shape は O からの相対。 */
export interface PlaceInput {
  readonly shape: PlateShape;
  /** 面を求められたか(平らな面の fitted。円筒は常に真)。 */
  readonly fitted: boolean;
  /** 円筒の当てはめ: 円筒の上か。判定できなければ null。 */
  readonly onCylinder: boolean | null;
  readonly cylinderRadius: number | null;
  readonly points: Float64Array;
  /** プレートの点の e1 の上の範囲(平らな面)。 */
  readonly uRange: readonly [number, number];
}

/** 場所の判定の全部(§16.5.2)。値を求められない項目は null で、unknown にその名前を入れる。 */
export function judgePlace(input: PlaceInput): PlaceResult {
  const unknown: UnknownName[] = [];
  const { shape } = input;
  const cylinder = input.onCylinder === true;
  const known = input.fitted || cylinder;
  const normal = known ? shape.n : null;
  const facing = normal === null ? null : facingDeg(normal);
  const { floorHeight, ceilingDistance } = floorCeiling(input.points, shape.center);
  let wall: boolean | null = null;
  if (normal !== null) {
    wall = shape.kind === 'plane' && isVertical(normal) ? onWall(input.points, shape.center, normal, shape.e1, input.uRange) : false;
  }
  const size = known ? shapeSize(shape) : null;
  if (!input.fitted && !cylinder) unknown.push('plane');
  if (facing === null) unknown.push('facing');
  if (floorHeight === null) unknown.push('floorHeight');
  if (ceilingDistance === null) unknown.push('ceilingDistance');
  if (input.onCylinder === null) unknown.push('cylinder');
  if (wall === null) unknown.push('wall');
  if (size === null) unknown.push('size');
  return {
    facing,
    floorHeight,
    ceilingDistance,
    onCylinder: input.onCylinder,
    cylinderRadius: cylinder ? input.cylinderRadius : null,
    onWall: wall,
    size,
    place: placeKind({ onCylinder: input.onCylinder, normal, floorHeight, ceilingDistance, onWall: wall }),
    unknown,
  };
}
