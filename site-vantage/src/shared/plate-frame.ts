// プレートの面の軸・円筒の軸の向き・開いた格子と 3D の行き来・矢印と流れの 3D の向き(詳細設計 §16.5.3、機能設計 §15.5・§15.6.5)。
// renderer のプレートの worker・main のパノラマの worker thread・plate-collate.ts が同じものを使う。長さは m、角は度か rad(名前で示す)。
import type { ArrowKind, CylinderShape, DirectionClass, PlaneShape, PlateShape, Vec3Tuple } from './plate-api.ts';

/** |n_z| がこれ未満の面を縦とみなす(cos 45°)。 */
export const VERTICAL_NZ = Math.SQRT1_2;
/** 円筒の軸の向きを z で決める境(|a_z| ≥ 0.7)。 */
export const AXIS_Z_MIN = 0.7;
/** 流れの向きを符号で読む幅(0° と 180° の ±30°)。 */
export const FLOW_TOLERANCE_DEG = 30;

const EPS = 1e-9;

export const dot = (a: Vec3Tuple, b: Vec3Tuple): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3Tuple, b: Vec3Tuple): Vec3Tuple => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const sub = (a: Vec3Tuple, b: Vec3Tuple): Vec3Tuple => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const add = (a: Vec3Tuple, b: Vec3Tuple): Vec3Tuple => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const scale = (a: Vec3Tuple, s: number): Vec3Tuple => [a[0] * s, a[1] * s, a[2] * s];
export const length = (a: Vec3Tuple): number => Math.hypot(a[0], a[1], a[2]);

/** 長さ 0 に近ければ null。 */
export function normalize(a: Vec3Tuple): Vec3Tuple | null {
  const l = length(a);
  return l < EPS ? null : [a[0] / l, a[1] / l, a[2] / l];
}

/** a から n の成分を除いて正規化する(n は単位ベクトル)。平行なら null。 */
function rejectNormalized(a: Vec3Tuple, n: Vec3Tuple): Vec3Tuple | null {
  return normalize(sub(a, scale(n, dot(a, n))));
}

/**
 * 平らな面の軸(§16.5.3)。縦の面(|n_z| < cos 45°)は e2 をサイトの上の写し、上向きの面(床)は e2 をパノラマから遠ざかる向きの写し、
 * 下向きの面(天井)は e2 をパノラマへの向きの写しとする。e1 = e2 × n(画像の右。パノラマ側から見て鏡にならない)。
 * パノラマへの向きが n と平行なら、その向きの代わりに +x を使う。
 */
export function planeAxes(n: Vec3Tuple, center: Vec3Tuple, panoPosition: Vec3Tuple): { readonly e1: Vec3Tuple; readonly e2: Vec3Tuple } {
  let e2: Vec3Tuple | null;
  if (Math.abs(n[2]) < VERTICAL_NZ) {
    e2 = rejectNormalized([0, 0, 1], n);
  } else {
    const toPano = normalize(sub(panoPosition, center));
    e2 = toPano === null ? null : rejectNormalized(toPano, n);
    if (e2 === null) e2 = rejectNormalized([1, 0, 0], n) ?? rejectNormalized([0, 1, 0], n);
    // 床(上向き)は字の上をパノラマから遠ざかる向きにとる(パノラマの位置から読める向き。タスク §4.2 の 1)。
    if (e2 !== null && n[2] > 0) e2 = scale(e2, -1);
  }
  // n が単位なら e2 は必ず求まる(縦の面で ẑ と平行にならず、他は x か y のどちらかが平行でない)。
  const up = e2 ?? [0, 0, 1];
  return { e1: cross(up, n), e2: up };
}

/** 円筒の軸の向きを 1 つに定める: |a_z| ≥ 0.7 なら a_z > 0、それ以外は a_x > 0、a_x が 0(|a_x| < 1e-9)なら a_y > 0。 */
export function orientAxis(a: Vec3Tuple): Vec3Tuple {
  const flip = Math.abs(a[2]) >= AXIS_Z_MIN ? a[2] < 0 : Math.abs(a[0]) >= EPS ? a[0] < 0 : a[1] < 0;
  return flip ? scale(a, -1) : a;
}

/** 円筒の開いた格子の上(n × a)。右は +a。 */
export const cylinderUp = (n: Vec3Tuple, axis: Vec3Tuple): Vec3Tuple => cross(n, axis);

/** 平らな面の格子の点 c + u·e1 + v·e2。 */
export function planeGridPoint(shape: PlaneShape, u: number, v: number): Vec3Tuple {
  return add(shape.center, add(scale(shape.e1, u), scale(shape.e2, v)));
}

/** 平らな面の上の座標(u, v)。 */
export function planeCoords(shape: PlaneShape, x: Vec3Tuple): readonly [number, number] {
  const d = sub(x, shape.center);
  return [dot(d, shape.e1), dot(d, shape.e2)];
}

/** 中心の向き r₀(軸から中心への単位ベクトル)。 */
function radialAt(shape: CylinderShape): Vec3Tuple {
  return rejectNormalized(sub(shape.center, shape.axisPoint), shape.axis) ?? shape.n;
}

/**
 * 円筒を開いた格子の点。u を軸の上の位置 t、v を周の長さ ρφ に当てる。
 * 周の向きは画像の上が n × a になるよう r₀ × a を使う(φ が増えると上へ進む。e1 = a・e2 = n × a で鏡にならない)。
 */
export function cylinderGridPoint(shape: CylinderShape, u: number, v: number): Vec3Tuple {
  const r0 = radialAt(shape);
  const side = cross(r0, shape.axis);
  const phi = v / shape.radius;
  const radial = add(scale(r0, Math.cos(phi)), scale(side, Math.sin(phi)));
  return add(shape.axisPoint, add(scale(shape.axis, u), scale(radial, shape.radius)));
}

/** 円筒の上の座標(t、φ rad)。cylinderGridPoint の逆(v = ρφ)。 */
export function cylinderCoords(shape: CylinderShape, x: Vec3Tuple): readonly [number, number] {
  const r0 = radialAt(shape);
  const side = cross(r0, shape.axis);
  const d = sub(x, shape.axisPoint);
  const t = dot(d, shape.axis);
  const perp = sub(d, scale(shape.axis, t));
  return [t, Math.atan2(dot(perp, side), dot(perp, r0))];
}

/** 面の上の右と上(平らな面は e1・e2、円筒は中心での a・n × a)。 */
export function shapeAxes(shape: PlateShape): { readonly right: Vec3Tuple; readonly up: Vec3Tuple } {
  return shape.kind === 'plane' ? { right: shape.e1, up: shape.e2 } : { right: shape.axis, up: cylinderUp(shape.n, shape.axis) };
}

/** 矢印の 3D の向き: cos θ · 右 + sin θ · 上(θ は右が 0°・反時計回り)。kind が one でなければ null。 */
export function arrowDirection(shape: PlateShape, kind: ArrowKind, angleDeg: number | undefined): Vec3Tuple | null {
  if (kind !== 'one' || angleDeg === undefined || !Number.isFinite(angleDeg)) return null;
  const { right, up } = shapeAxes(shape);
  const t = (angleDeg * Math.PI) / 180;
  return normalize(add(scale(right, Math.cos(t)), scale(up, Math.sin(t))));
}

/** 角 a と b(度)の差の絶対値(0〜180)。 */
export function angleGapDeg(a: number, b: number): number {
  const d = (((a - b) % 360) + 360) % 360;
  return d > 180 ? 360 - d : d;
}

/** 配管の流れの向き(§16.5.3): one は 0° ±30° なら +a、180° ±30° なら −a、他は unknown。both は both、none は absent、unknown は unknown。 */
export function flowDirection(axis: Vec3Tuple, kind: ArrowKind, angleDeg: number | undefined): { readonly class: DirectionClass; readonly vector: Vec3Tuple | null } {
  if (kind === 'none') return { class: 'absent', vector: null };
  if (kind === 'both') return { class: 'both', vector: null };
  if (kind === 'unknown' || angleDeg === undefined || !Number.isFinite(angleDeg)) return { class: 'unknown', vector: null };
  if (angleGapDeg(angleDeg, 0) <= FLOW_TOLERANCE_DEG) return { class: 'one', vector: axis };
  if (angleGapDeg(angleDeg, 180) <= FLOW_TOLERANCE_DEG) return { class: 'one', vector: scale(axis, -1) };
  return { class: 'unknown', vector: null };
}

/** 点(x, y, z を平らに並べた列)を e1・e2 へ写した外接矩形(§16.5.3 の w・h)。u・v は中心からの範囲。点が無ければ幅 0 で範囲は [0, 0]。 */
export function planeExtent(
  center: Vec3Tuple,
  e1: Vec3Tuple,
  e2: Vec3Tuple,
  points: ArrayLike<number>,
): { readonly w: number; readonly h: number; readonly u: readonly [number, number]; readonly v: readonly [number, number] } {
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  for (let i = 0; i + 2 < points.length; i += 3) {
    const d: Vec3Tuple = [points[i]! - center[0], points[i + 1]! - center[1], points[i + 2]! - center[2]];
    const u = dot(d, e1);
    const v = dot(d, e2);
    if (u < u0) u0 = u;
    if (u > u1) u1 = u;
    if (v < v0) v0 = v;
    if (v > v1) v1 = v;
  }
  if (u0 > u1) return { w: 0, h: 0, u: [0, 0], v: [0, 0] };
  return { w: u1 - u0, h: v1 - v0, u: [u0, u1], v: [v0, v1] };
}

/** 点を円筒の上の座標へ写した範囲(§16.5.3 の tRange・phiRange)。shape の tRange・phiRange は使わない。点が無ければ [0, 0]。 */
export function cylinderExtent(shape: CylinderShape, points: ArrayLike<number>): { readonly tRange: readonly [number, number]; readonly phiRange: readonly [number, number] } {
  let t0 = Infinity, t1 = -Infinity, p0 = Infinity, p1 = -Infinity;
  for (let i = 0; i + 2 < points.length; i += 3) {
    const [t, phi] = cylinderCoords(shape, [points[i]!, points[i + 1]!, points[i + 2]!]);
    if (t < t0) t0 = t;
    if (t > t1) t1 = t;
    if (phi < p0) p0 = phi;
    if (phi > p1) p1 = phi;
  }
  if (t0 > t1) return { tRange: [0, 0], phiRange: [0, 0] };
  return { tRange: [t0, t1], phiRange: [p0, p1] };
}
