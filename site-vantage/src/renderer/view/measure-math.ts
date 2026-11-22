// 種類ごとの値か理由(詳細設計 §13.6、式の正は機能設計 §12.5)。すべて倍精度で、最初の点を引いた相対の座標で計算する。
// 計測は不変のオブジェクトなので、結果は参照ごとに WeakMap で覚える。
import { type MeasureKind, type MeasurePoint, type Measurement, shapeOf } from '../../shared/measure.ts';
import { discAxes, rectCorners } from './measure-plane.ts';

export type MeasureReason = 'overlap' | 'selfIntersecting' | 'collinear' | 'notHorizontal';

/** 角度の点が重なるとみなす長さ・方位角の水平距離の下限(m)。 */
export const MIN_ARM_M = 0.001;
/** 断面の線の水平の長さの下限(m)。 */
export const MIN_SECTION_M = 0.01;
/** 円の 3 点がほぼ一直線とみなす角(度)。 */
export const COLLINEAR_DEG = 0.1;
/** 辺の交差の判定の 0 の許し(辺の長さの積に掛ける)。 */
const ORIENT_EPS = 1e-12;

export interface SegmentValues {
  readonly length: number;
  readonly horizontal: number;
  readonly dz: number;
}

/** 値の形(kind は種類でなく形の組。距離の 3 種とポリラインは distance、多角形の 3 種は area、円の 2 種と 3 点の円は circle)。 */
export type MeasureValues =
  | { readonly kind: 'point'; readonly x: number; readonly y: number; readonly z: number }
  | { readonly kind: 'distance'; readonly total: number; readonly horizontal: number; readonly dz: number; readonly segments: readonly SegmentValues[] }
  | { readonly kind: 'orthogonal'; readonly slope: number; readonly horizontal: number; readonly dz: number }
  | { readonly kind: 'angle'; readonly angle: number | null; readonly reason?: MeasureReason }
  | { readonly kind: 'area'; readonly area: number | null; readonly horizontalArea: number | null; readonly perimeter: number; readonly reason?: MeasureReason }
  | { readonly kind: 'rectangle'; readonly area: number; readonly width: number; readonly depth: number; readonly perimeter: number; readonly corners: readonly MeasurePoint[] }
  | { readonly kind: 'circle'; readonly radius: number | null; readonly center: MeasurePoint | null; readonly area: number | null; readonly circumference: number | null; readonly reason?: MeasureReason }
  | { readonly kind: 'azimuth'; readonly azimuth: number | null; readonly horizontal: number; readonly reason?: MeasureReason }
  | { readonly kind: 'section'; readonly horizontal: number; readonly width: number; readonly reason?: MeasureReason };

type V = readonly [number, number, number];

const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V, b: V): V => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: V, k: number): V => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: V, b: V): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: V): number => Math.hypot(a[0], a[1], a[2]);
const hlen = (a: V): number => Math.hypot(a[0], a[1]);

/** 区間の値。 */
export function segment(a: MeasurePoint, b: MeasurePoint): SegmentValues {
  const d = sub(b, a);
  return { length: len(d), horizontal: hlen(d), dz: d[2] };
}

/** 角度(0〜180°)。 */
export function angleAt(p1: MeasurePoint, p2: MeasurePoint, p3: MeasurePoint): { readonly angle: number | null; readonly reason?: MeasureReason } {
  const u = sub(p1, p2);
  const v = sub(p3, p2);
  if (len(u) < MIN_ARM_M || len(v) < MIN_ARM_M) return { angle: null, reason: 'overlap' };
  return { angle: (Math.atan2(len(cross(u, v)), dot(u, v)) * 180) / Math.PI };
}

/** 閉じた多角形の Newell のベクトル(最初の点を引いた相対の座標で)。 */
export function newell(points: readonly MeasurePoint[]): V {
  const o = points[0]!;
  const q = points.map((p) => sub(p, o));
  let n: V = [0, 0, 0];
  for (let i = 0; i < q.length; i++) n = add(n, cross(q[i]!, q[(i + 1) % q.length]!));
  return n;
}

type P2 = readonly [number, number];

function orient(a: P2, b: P2, c: P2, eps: number): number {
  const o = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  return Math.abs(o) <= eps ? 0 : Math.sign(o);
}

/** 一直線上とみなした c が a–b の範囲にあるか(a–b の向きへの射影で見る。許しの中でずれた点も外さない)。 */
function within(a: P2, b: P2, c: P2): boolean {
  const t = (c[0] - a[0]) * (b[0] - a[0]) + (c[1] - a[1]) * (b[1] - a[1]);
  return t >= 0 && t <= (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2;
}

const dist2 = (a: P2, b: P2): number => Math.hypot(b[0] - a[0], b[1] - a[1]);

/** 隣り合わない 2 辺が交わるか(端の接触と一直線上の重なりを含む)。 */
function segmentsTouch(a: P2, b: P2, c: P2, d: P2): boolean {
  const eps = dist2(a, b) * dist2(c, d) * ORIENT_EPS;
  const o1 = orient(a, b, c, eps);
  const o2 = orient(a, b, d, eps);
  const o3 = orient(c, d, a, eps);
  const o4 = orient(c, d, b, eps);
  if (o1 * o2 < 0 && o3 * o4 < 0) return true;
  if (o1 === 0 && within(a, b, c)) return true;
  if (o2 === 0 && within(a, b, d)) return true;
  if (o3 === 0 && within(c, d, a)) return true;
  if (o4 === 0 && within(c, d, b)) return true;
  return false;
}

/** 頂点 v を共有する隣り合う 2 辺 v–a と v–b が、v の他で重なる(折り返す)か。 */
function adjacentFold(v: P2, a: P2, b: P2): boolean {
  const eps = dist2(v, a) * dist2(v, b) * ORIENT_EPS;
  if (orient(v, a, b, eps) !== 0) return false;
  return (a[0] - v[0]) * (b[0] - v[0]) + (a[1] - v[1]) * (b[1] - v[1]) > 0;
}

/** N に垂直な平面へ投影した 2D の座標(N が 0 なら x・y)。 */
export function projectToPlane(points: readonly MeasurePoint[], n: V): P2[] {
  const o = points[0]!;
  const q = points.map((p) => sub(p, o));
  const ln = len(n);
  if (ln === 0) return q.map((p) => [p[0], p[1]]);
  const nn = scale(n, 1 / ln);
  // N と最も並ばない軸から面の 1 軸を作る。
  const ax = Math.abs(nn[0]) <= Math.abs(nn[1]) && Math.abs(nn[0]) <= Math.abs(nn[2]) ? ([1, 0, 0] as V) : Math.abs(nn[1]) <= Math.abs(nn[2]) ? ([0, 1, 0] as V) : ([0, 0, 1] as V);
  const u0 = cross(nn, ax);
  const u = scale(u0, 1 / len(u0));
  const v = cross(nn, u);
  return q.map((p) => [dot(p, u), dot(p, v)]);
}

/** 閉じた多角形の辺が交わるか(詳細設計 §13.6)。 */
export function selfIntersects(points: readonly MeasurePoint[]): boolean {
  const n = points.length;
  const p = projectToPlane(points, newell(points));
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const a = p[i]!;
      const b = p[(i + 1) % n]!;
      const c = p[j]!;
      const d = p[(j + 1) % n]!;
      if (j === i + 1) {
        // 辺 i の終わり = 辺 j の始め。
        if (adjacentFold(b, a, d)) return true;
      } else if (i === 0 && j === n - 1) {
        // 辺 j の終わり = 辺 i の始め。
        if (adjacentFold(a, b, c)) return true;
      } else if (segmentsTouch(a, b, c, d)) {
        return true;
      }
    }
  }
  return false;
}

function areaValues(points: readonly MeasurePoint[]): Extract<MeasureValues, { kind: 'area' }> {
  let perimeter = 0;
  for (let i = 0; i < points.length; i++) perimeter += len(sub(points[(i + 1) % points.length]!, points[i]!));
  if (selfIntersects(points)) return { kind: 'area', area: null, horizontalArea: null, perimeter, reason: 'selfIntersecting' };
  const o = points[0]!;
  const q = points.map((p) => sub(p, o));
  let h = 0;
  for (let i = 0; i < q.length; i++) {
    const a = q[i]!;
    const b = q[(i + 1) % q.length]!;
    h += a[0] * b[1] - b[0] * a[1];
  }
  return { kind: 'area', area: len(newell(points)) / 2, horizontalArea: Math.abs(h) / 2, perimeter };
}

/** 3 点を通る円(詳細設計 §13.6)。 */
export function circleThrough(p1: MeasurePoint, p2: MeasurePoint, p3: MeasurePoint): { readonly radius: number; readonly center: MeasurePoint } | null {
  const a = sub(p1, p3);
  const b = sub(p2, p3);
  const axb = cross(a, b);
  const la = len(a);
  const lb = len(b);
  const lc = len(axb);
  if (lc <= la * lb * Math.sin((COLLINEAR_DEG * Math.PI) / 180)) return null;
  const k = sub(scale(b, la * la), scale(a, lb * lb));
  const c = add(p3, scale(cross(k, axb), 1 / (2 * lc * lc)));
  return { radius: (la * lb * len(sub(a, b))) / (2 * lc), center: c };
}

/** 方位角(北 = +Y から東回り、0 以上 360 未満)。 */
export function azimuthOf(p1: MeasurePoint, p2: MeasurePoint): number {
  const deg = (Math.atan2(p2[0] - p1[0], p2[1] - p1[1]) * 180) / Math.PI;
  const w = ((deg % 360) + 360) % 360;
  return w >= 360 ? 0 : w;
}

/** 円の値(半径・中心から面積と周長)。 */
function circleValues(c: { readonly radius: number; readonly center: MeasurePoint } | null): Extract<MeasureValues, { kind: 'circle' }> {
  if (c === null) return { kind: 'circle', radius: null, center: null, area: null, circumference: null, reason: 'collinear' };
  return { kind: 'circle', radius: c.radius, center: c.center, area: Math.PI * c.radius * c.radius, circumference: 2 * Math.PI * c.radius };
}

/** 種類と点の列から値か理由を求める(覚えない)。 */
export function computeValues(kind: MeasureKind, points: readonly MeasurePoint[], width = 0): MeasureValues {
  const p = points;
  switch (shapeOf(kind)) {
    case 'point':
      return { kind: 'point', x: p[0]![0], y: p[0]![1], z: p[0]![2] };
    case 'distance':
    case 'polyline': {
      const segments: SegmentValues[] = [];
      for (let i = 0; i + 1 < p.length; i++) segments.push(segment(p[i]!, p[i + 1]!));
      return { kind: 'distance', total: segments.reduce((s, x) => s + x.length, 0), horizontal: segments.reduce((s, x) => s + x.horizontal, 0), dz: p[p.length - 1]![2] - p[0]![2], segments };
    }
    case 'orthogonal': {
      const s = segment(p[0]!, p[1]!);
      return { kind: 'orthogonal', slope: s.length, horizontal: s.horizontal, dz: s.dz };
    }
    case 'angle':
      return { kind: 'angle', ...angleAt(p[0]!, p[1]!, p[2]!) };
    case 'area':
      return areaValues(p);
    case 'rectangle': {
      const corners = rectCorners(p[0]!, p[1]!, p[2]!);
      const w = len(sub(corners[1], corners[0]));
      const d = len(sub(corners[2], corners[1]));
      return { kind: 'rectangle', area: w * d, width: w, depth: d, perimeter: 2 * (w + d), corners };
    }
    case 'circle':
      return circleValues(circleThrough(p[0]!, p[1]!, p[2]!));
    case 'disc': {
      // 中心と円周の 1 点。半径が 0 か鉛直の円の面が決まらない(置く操作では起きず、点を外から直したときだけ)ときは、点が重なっている理由にする。
      const axes = discAxes(kind, p[0]!, p[1]!);
      if (axes === null) return { kind: 'circle', radius: null, center: null, area: null, circumference: null, reason: 'overlap' };
      return circleValues({ radius: axes.radius, center: p[0]! });
    }
    case 'azimuth': {
      const h = segment(p[0]!, p[1]!).horizontal;
      return h < MIN_ARM_M ? { kind: 'azimuth', azimuth: null, horizontal: h, reason: 'notHorizontal' } : { kind: 'azimuth', azimuth: azimuthOf(p[0]!, p[1]!), horizontal: h };
    }
    case 'section': {
      const h = segment(p[0]!, p[1]!).horizontal;
      return h < MIN_SECTION_M ? { kind: 'section', horizontal: h, width, reason: 'notHorizontal' } : { kind: 'section', horizontal: h, width };
    }
  }
}

const memo = new WeakMap<Measurement, MeasureValues>();

/** 計測の値(参照ごとに覚える)。 */
export function measureValues(m: Measurement): MeasureValues {
  let v = memo.get(m);
  if (v === undefined) {
    v = computeValues(m.kind, m.points, m.width);
    memo.set(m, v);
  }
  return v;
}
