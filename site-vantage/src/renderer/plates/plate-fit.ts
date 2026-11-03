// プレートの面と配管の円筒の当てはめ(詳細設計 §16.5.2、機能設計 §15.3.3・§15.5)。プレートの worker の中で使う純粋な計算で、Angular と worker の口を知らない。
// 点は x, y, z を平らに並べた倍精度の列(計算の原点 O からの相対。長さは m)。乱数は種を受ける決まった生成器(xorshift)で、同じ入力で同じ結果になる。
import type { CylinderShape, PlaneShape, Vec3Tuple } from '../../shared/plate-api.ts';
import { cross, cylinderExtent, dot, length, normalize, orientAxis, planeAxes, planeExtent, scale, sub } from '../../shared/plate-frame.ts';

/** 面を求めるのに要る点の数。 */
export const PLANE_MIN_POINTS = 20;
/** 当てはまる点の割合の下限(面)。 */
export const PLANE_MIN_INLIER_RATIO = 0.5;
/** RANSAC の回数(面・円の断面)。 */
export const RANSAC_ITERATIONS = 200;
/** 許す距離の下限(m)と、距離に掛ける割合。 */
export const TOLERANCE_MIN_M = 0.01;
export const TOLERANCE_RATIO = 0.002;
/** 円筒の当てはめに使う、中心からの距離(m)。 */
export const CYLINDER_NEIGHBOR_M = 0.3;
/** 点ごとの法線の格子(m)・近い点の数・その下限。 */
export const NORMAL_CELL_M = 0.02;
export const NORMAL_NEIGHBORS = 12;
export const NORMAL_MIN_NEIGHBORS = 6;
/** 円筒の上: 当てはまる点の割合と、中心と円筒の面の距離(m)。 */
export const CYLINDER_MIN_INLIER_RATIO = 0.6;
export const CYLINDER_SURFACE_MAX_M = 0.03;
/** 規則に半径の範囲が無いときの範囲(m。初めのグループの値)。 */
export const DEFAULT_RADIUS_RANGE: readonly [number, number] = [0.01, 0.4];
/** 法線の和の行列で、2 番目の固有値が最大のこの割合未満なら法線が平ら(円筒でない)。 */
const AXIS_SPREAD_MIN = 0.01;
const DEGENERATE = 1e-12;

export type Rng = () => number;

/** 画像 ID と写りの番号から作る 32 ビットの種(0 にならない)。 */
export function plateSeed(imageId: number, sightingId: number): number {
  let h = (Math.imul(imageId | 0, 0x9e3779b1) ^ Math.imul(sightingId | 0, 0x85ebca77)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b) >>> 0;
  h = (h ^ (h >>> 16)) >>> 0;
  return h === 0 ? 0x6d2b79f5 : h;
}

/** xorshift32 の生成器。[0, 1) を返す。 */
export function xorshift(seed: number): Rng {
  let s = seed >>> 0 || 0x6d2b79f5;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 0x1_0000_0000;
  };
}

/** 許す距離 τ = max(1 cm, 距離の 0.2%)。 */
export const planeTolerance = (distance: number): number => Math.max(TOLERANCE_MIN_M, TOLERANCE_RATIO * distance);

const pointAt = (points: Float64Array, i: number): Vec3Tuple => [points[i * 3]!, points[i * 3 + 1]!, points[i * 3 + 2]!];

/** 3 つの異なる番号(n ≧ 3)。 */
function pick3(rng: Rng, n: number): readonly [number, number, number] {
  const a = Math.floor(rng() * n);
  let b = Math.floor(rng() * (n - 1));
  if (b >= a) b++;
  let c = Math.floor(rng() * (n - 2));
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  if (c >= lo) c++;
  if (c >= hi) c++;
  return [a, b, c];
}

/** 3 × 3 の対称行列(行優先 9 項)の固有値(昇順)と固有ベクトル(Jacobi 法)。 */
export function symmetricEigen3(m: readonly number[]): { readonly values: readonly [number, number, number]; readonly vectors: readonly [Vec3Tuple, Vec3Tuple, Vec3Tuple] } {
  const a = [m[0]!, m[1]!, m[2]!, m[3]!, m[4]!, m[5]!, m[6]!, m[7]!, m[8]!];
  const v = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  for (let sweep = 0; sweep < 50; sweep++) {
    const off = Math.abs(a[1]!) + Math.abs(a[2]!) + Math.abs(a[5]!);
    if (off < 1e-15 * (Math.abs(a[0]!) + Math.abs(a[4]!) + Math.abs(a[8]!) + 1e-300)) break;
    for (const [p, q] of [[0, 1], [0, 2], [1, 2]] as const) {
      const apq = a[p * 3 + q]!;
      if (apq === 0) continue;
      const app = a[p * 3 + p]!;
      const aqq = a[q * 3 + q]!;
      const theta = (aqq - app) / (2 * apq);
      const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
      const c = 1 / Math.sqrt(t * t + 1);
      const s = t * c;
      for (let k = 0; k < 3; k++) {
        const akp = a[k * 3 + p]!;
        const akq = a[k * 3 + q]!;
        a[k * 3 + p] = c * akp - s * akq;
        a[k * 3 + q] = s * akp + c * akq;
      }
      for (let k = 0; k < 3; k++) {
        const apk = a[p * 3 + k]!;
        const aqk = a[q * 3 + k]!;
        a[p * 3 + k] = c * apk - s * aqk;
        a[q * 3 + k] = s * apk + c * aqk;
      }
      for (let k = 0; k < 3; k++) {
        const vkp = v[k * 3 + p]!;
        const vkq = v[k * 3 + q]!;
        v[k * 3 + p] = c * vkp - s * vkq;
        v[k * 3 + q] = s * vkp + c * vkq;
      }
    }
  }
  const order = [0, 1, 2].sort((i, j) => a[i * 3 + i]! - a[j * 3 + j]!);
  const col = (i: number): Vec3Tuple => [v[i]!, v[3 + i]!, v[6 + i]!];
  return {
    values: [a[order[0]! * 4]!, a[order[1]! * 4]!, a[order[2]! * 4]!],
    vectors: [col(order[0]!), col(order[1]!), col(order[2]!)],
  };
}

/** 番号の列の点の重心と共分散(行優先 9 項)。 */
function covariance(points: Float64Array, ids: ArrayLike<number>): { readonly mean: Vec3Tuple; readonly cov: number[] } {
  let mx = 0;
  let my = 0;
  let mz = 0;
  const n = ids.length;
  for (let k = 0; k < n; k++) {
    const i = ids[k]! * 3;
    mx += points[i]!;
    my += points[i + 1]!;
    mz += points[i + 2]!;
  }
  mx /= n;
  my /= n;
  mz /= n;
  let xx = 0, xy = 0, xz = 0, yy = 0, yz = 0, zz = 0;
  for (let k = 0; k < n; k++) {
    const i = ids[k]! * 3;
    const dx = points[i]! - mx;
    const dy = points[i + 1]! - my;
    const dz = points[i + 2]! - mz;
    xx += dx * dx;
    xy += dx * dy;
    xz += dx * dz;
    yy += dy * dy;
    yz += dy * dz;
    zz += dz * dz;
  }
  const c = [xx, xy, xz, xy, yy, yz, xz, yz, zz];
  return { mean: [mx, my, mz], cov: c };
}

export type PlaneFit =
  | {
      readonly fitted: true;
      /** パノラマ側を向く単位の法線。 */
      readonly normal: Vec3Tuple;
      /** 当てはまる点の重心(面の上の点)。 */
      readonly point: Vec3Tuple;
      /** 点ごとの当てはまり(1 が当てはまる)。 */
      readonly inliers: Uint8Array;
      readonly inlierCount: number;
    }
  | { readonly fitted: false; readonly reason: 'tooFew' | 'tooFewInliers' };

/**
 * 面の RANSAC(§16.5.2)。3 点で面を作り τ 以内の点を数えるのを 200 回行い、最も多い面の当てはまる点で最小二乗(共分散の最小の固有ベクトル)をとり直す。
 * 点が 20 未満か当てはまる点が 50% 未満なら求められない。法線はパノラマ側へ向ける(n · (p − c) > 0)。
 */
export function fitPlane(points: Float64Array, panoPosition: Vec3Tuple, tau: number, rng: Rng): PlaneFit {
  const n = Math.floor(points.length / 3);
  if (n < PLANE_MIN_POINTS) return { fitted: false, reason: 'tooFew' };
  let best = 0;
  let bestN: Vec3Tuple | null = null;
  let bestD = 0;
  for (let it = 0; it < RANSAC_ITERATIONS; it++) {
    const [i, j, k] = pick3(rng, n);
    const a = pointAt(points, i);
    const nn = normalize(cross(sub(pointAt(points, j), a), sub(pointAt(points, k), a)));
    // 一直線か重なった 3 点は面を作らない。
    if (nn === null) continue;
    const d = dot(nn, a);
    let count = 0;
    for (let q = 0; q < n; q++) {
      const r = nn[0] * points[q * 3]! + nn[1] * points[q * 3 + 1]! + nn[2] * points[q * 3 + 2]! - d;
      if (Math.abs(r) <= tau) count++;
    }
    if (count > best) {
      best = count;
      bestN = nn;
      bestD = d;
    }
  }
  if (bestN === null || best < PLANE_MIN_INLIER_RATIO * n) return { fitted: false, reason: 'tooFewInliers' };
  const ids: number[] = [];
  for (let q = 0; q < n; q++) {
    const r = bestN[0] * points[q * 3]! + bestN[1] * points[q * 3 + 1]! + bestN[2] * points[q * 3 + 2]! - bestD;
    if (Math.abs(r) <= tau) ids.push(q);
  }
  const { mean, cov } = covariance(points, ids);
  let normal = symmetricEigen3(cov).vectors[0];
  if (dot(normal, sub(panoPosition, mean)) < 0) normal = scale(normal, -1);
  // とり直した面で当てはまりを数え直す(外接矩形はこの点で求める)。
  const inliers = new Uint8Array(n);
  let inlierCount = 0;
  for (let q = 0; q < n; q++) {
    const r = dot(normal, sub(pointAt(points, q), mean));
    if (Math.abs(r) <= tau) {
      inliers[q] = 1;
      inlierCount++;
    }
  }
  return { fitted: true, normal, point: mean, inliers, inlierCount };
}

/** 点の列の奥行き(パノラマの位置からの距離)の中央値。点が無ければ null。 */
export function medianDepth(points: Float64Array, panoPosition: Vec3Tuple): number | null {
  const n = Math.floor(points.length / 3);
  if (n === 0) return null;
  const d = new Float64Array(n);
  for (let i = 0; i < n; i++) d[i] = length(sub(pointAt(points, i), panoPosition));
  d.sort();
  return n % 2 === 1 ? d[(n - 1) / 2]! : (d[n / 2 - 1]! + d[n / 2]!) / 2;
}

/**
 * 点ごとの法線(§16.5.2)。2 cm の格子に入れ、隣り合う 27 の格子の中で近い 12 点(自分を除く)と自分の共分散の最小の固有ベクトルとする。
 * 近い点が 6 未満の点は null。
 */
export function pointNormals(points: Float64Array): (Vec3Tuple | null)[] {
  const n = Math.floor(points.length / 3);
  const cell = (v: number): number => Math.floor(v / NORMAL_CELL_M);
  const keyOf = (x: number, y: number, z: number): string => `${x},${y},${z}`;
  const grid = new Map<string, number[]>();
  for (let i = 0; i < n; i++) {
    const key = keyOf(cell(points[i * 3]!), cell(points[i * 3 + 1]!), cell(points[i * 3 + 2]!));
    const list = grid.get(key);
    if (list === undefined) grid.set(key, [i]);
    else list.push(i);
  }
  const out: (Vec3Tuple | null)[] = [];
  for (let i = 0; i < n; i++) {
    const cx = cell(points[i * 3]!);
    const cy = cell(points[i * 3 + 1]!);
    const cz = cell(points[i * 3 + 2]!);
    const near: { readonly id: number; readonly d2: number }[] = [];
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dz = -1; dz <= 1; dz++) {
          for (const j of grid.get(keyOf(cx + dx, cy + dy, cz + dz)) ?? []) {
            if (j === i) continue;
            const ex = points[j * 3]! - points[i * 3]!;
            const ey = points[j * 3 + 1]! - points[i * 3 + 1]!;
            const ez = points[j * 3 + 2]! - points[i * 3 + 2]!;
            near.push({ id: j, d2: ex * ex + ey * ey + ez * ez });
          }
        }
      }
    }
    if (near.length < NORMAL_MIN_NEIGHBORS) {
      out.push(null);
      continue;
    }
    near.sort((a, b) => a.d2 - b.d2 || a.id - b.id);
    const ids = [i, ...near.slice(0, NORMAL_NEIGHBORS).map((e) => e.id)];
    out.push(symmetricEigen3(covariance(points, ids).cov).vectors[0]);
  }
  return out;
}

/** 平面上の 3 点の円(中心と半径)。一直線なら null。 */
export function circleFrom3(a: readonly [number, number], b: readonly [number, number], c: readonly [number, number]): { readonly cx: number; readonly cy: number; readonly r: number } | null {
  const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
  const scaleRef = Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]), Math.abs(c[0] - a[0]), Math.abs(c[1] - a[1]));
  if (!(Math.abs(d) > DEGENERATE + 1e-9 * scaleRef * scaleRef)) return null;
  const a2 = a[0] * a[0] + a[1] * a[1];
  const b2 = b[0] * b[0] + b[1] * b[1];
  const c2 = c[0] * c[0] + c[1] * c[1];
  const cx = (a2 * (b[1] - c[1]) + b2 * (c[1] - a[1]) + c2 * (a[1] - b[1])) / d;
  const cy = (a2 * (c[0] - b[0]) + b2 * (a[0] - c[0]) + c2 * (b[0] - a[0])) / d;
  return { cx, cy, r: Math.hypot(a[0] - cx, a[1] - cy) };
}

/** 代数の円の当てはめ(Kåsa)。x² + y² + Dx + Ey + F = 0 の最小二乗。解けなければ null。 */
export function kasaCircle(xs: readonly number[], ys: readonly number[]): { readonly cx: number; readonly cy: number; readonly r: number } | null {
  // 正規方程式 [Σx² Σxy Σx; Σxy Σy² Σy; Σx Σy n] [D E F]ᵀ = −[Σx z; Σy z; Σz](z = x² + y²)。
  let sxx = 0, sxy = 0, sx = 0, syy = 0, sy = 0, sxz = 0, syz = 0, sz = 0;
  const n = xs.length;
  for (let i = 0; i < n; i++) {
    const x = xs[i]!;
    const y = ys[i]!;
    const z = x * x + y * y;
    sxx += x * x;
    sxy += x * y;
    sx += x;
    syy += y * y;
    sy += y;
    sxz += x * z;
    syz += y * z;
    sz += z;
  }
  const m = [sxx, sxy, sx, sxy, syy, sy, sx, sy, n];
  const det = (q: readonly number[]): number =>
    q[0]! * (q[4]! * q[8]! - q[5]! * q[7]!) - q[1]! * (q[3]! * q[8]! - q[5]! * q[6]!) + q[2]! * (q[3]! * q[7]! - q[4]! * q[6]!);
  const dm = det(m);
  if (!(Math.abs(dm) > DEGENERATE)) return null;
  const rhs = [-sxz, -syz, -sz];
  const solve = (col: number): number => det(m.map((v, i) => (i % 3 === col ? rhs[Math.floor(i / 3)]! : v))) / dm;
  const D = solve(0);
  const E = solve(1);
  const F = solve(2);
  const r2 = (D * D + E * E) / 4 - F;
  if (!(r2 > 0)) return null;
  return { cx: -D / 2, cy: -E / 2, r: Math.sqrt(r2) };
}

export interface CylinderFit {
  /** §16.5.3 の規則で向きを定めた単位の軸。 */
  readonly axis: Vec3Tuple;
  /** 軸の上の点。 */
  readonly axisPoint: Vec3Tuple;
  readonly radius: number;
  /** 断面の当てはまる点の割合(0〜1)。 */
  readonly inlierRatio: number;
}

/** 円筒の当てはめの結果。法線を求められる点が足りなければ insufficient(判定できない)、円筒の形に合わなければ none。 */
export type CylinderOutcome = { readonly kind: 'insufficient' } | { readonly kind: 'none' } | { readonly kind: 'fit'; readonly fit: CylinderFit };

/**
 * 円筒の当てはめ(§16.5.2)。points は中心から 0.3 m 以内の点。
 * 軸は法線の外積の和の行列 Σ nᵢnᵢᵀ の最小の固有ベクトル。断面は軸に垂直な面へ写した点に 3 点の円の RANSAC(半径が range の中の円だけ)を行い、
 * 当てはまる点で Kåsa の当てはめをとり直す。
 */
export function fitCylinder(points: Float64Array, tau: number, rng: Rng, range: readonly [number, number]): CylinderOutcome {
  const n = Math.floor(points.length / 3);
  const normals = pointNormals(points);
  const m = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  let used = 0;
  for (const nn of normals) {
    if (nn === null) continue;
    used++;
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) m[r * 3 + c] = m[r * 3 + c]! + nn[r]! * nn[c]!;
  }
  if (used < PLANE_MIN_POINTS) return { kind: 'insufficient' };
  const eig = symmetricEigen3(m);
  // 法線が 1 つの向きにそろう(平らな面)と軸が決まらない。
  if (eig.values[1] < AXIS_SPREAD_MIN * eig.values[2] || eig.values[1] - eig.values[0] < AXIS_SPREAD_MIN * eig.values[2]) return { kind: 'none' };
  const axis = orientAxis(eig.vectors[0]);
  // 軸に垂直な面の基底と、写した 2D の座標(条件のよいよう点の重心を原点にする)。
  const helper: Vec3Tuple = Math.abs(axis[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const u = normalize(cross(axis, helper))!;
  const v = cross(axis, u);
  let ox = 0, oy = 0, oz = 0;
  for (let i = 0; i < n; i++) {
    ox += points[i * 3]!;
    oy += points[i * 3 + 1]!;
    oz += points[i * 3 + 2]!;
  }
  const origin: Vec3Tuple = [ox / n, oy / n, oz / n];
  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = 0; i < n; i++) {
    const d = sub(pointAt(points, i), origin);
    xs.push(dot(d, u));
    ys.push(dot(d, v));
  }
  const inRange = (r: number): boolean => r >= range[0] && r <= range[1];
  let best = 0;
  let circle: { cx: number; cy: number; r: number } | null = null;
  for (let it = 0; it < RANSAC_ITERATIONS; it++) {
    const [i, j, k] = pick3(rng, n);
    const c = circleFrom3([xs[i]!, ys[i]!], [xs[j]!, ys[j]!], [xs[k]!, ys[k]!]);
    if (c === null || !inRange(c.r)) continue;
    let count = 0;
    for (let q = 0; q < n; q++) if (Math.abs(Math.hypot(xs[q]! - c.cx, ys[q]! - c.cy) - c.r) <= tau) count++;
    if (count > best) {
      best = count;
      circle = { ...c };
    }
  }
  if (circle === null) return { kind: 'none' };
  const ix: number[] = [];
  const iy: number[] = [];
  for (let q = 0; q < n; q++) {
    if (Math.abs(Math.hypot(xs[q]! - circle.cx, ys[q]! - circle.cy) - circle.r) <= tau) {
      ix.push(xs[q]!);
      iy.push(ys[q]!);
    }
  }
  const refit = kasaCircle(ix, iy) ?? circle;
  let inliers = 0;
  for (let q = 0; q < n; q++) if (Math.abs(Math.hypot(xs[q]! - refit.cx, ys[q]! - refit.cy) - refit.r) <= tau) inliers++;
  const axisPoint: Vec3Tuple = [
    origin[0] + refit.cx * u[0] + refit.cy * v[0],
    origin[1] + refit.cx * u[1] + refit.cy * v[1],
    origin[2] + refit.cx * u[2] + refit.cy * v[2],
  ];
  return { kind: 'fit', fit: { axis, axisPoint, radius: refit.r, inlierRatio: inliers / n } };
}

/** 点と円筒の面の距離(m)。 */
export function cylinderSurfaceDistance(fit: Pick<CylinderFit, 'axis' | 'axisPoint' | 'radius'>, x: Vec3Tuple): number {
  const d = sub(x, fit.axisPoint);
  return Math.abs(length(sub(d, scale(fit.axis, dot(d, fit.axis)))) - fit.radius);
}

/** 円筒の上(§16.5.2): 当てはまる点が 60% 以上で、プレートの中心と円筒の面の距離が 3 cm 以内で、半径が範囲の中。 */
export function isOnCylinder(fit: CylinderFit, center: Vec3Tuple, range: readonly [number, number]): boolean {
  return (
    fit.inlierRatio >= CYLINDER_MIN_INLIER_RATIO &&
    cylinderSurfaceDistance(fit, center) <= CYLINDER_SURFACE_MAX_M &&
    fit.radius >= range[0] &&
    fit.radius <= range[1]
  );
}

/** 半直線 origin + t·dir(t > 0)と面(点 point・法線 n)の交点。平行か後ろなら null。 */
export function rayPlane(origin: Vec3Tuple, dir: Vec3Tuple, point: Vec3Tuple, n: Vec3Tuple): Vec3Tuple | null {
  const denom = dot(dir, n);
  if (Math.abs(denom) < 1e-9) return null;
  const t = dot(sub(point, origin), n) / denom;
  if (!(t > 0)) return null;
  return [origin[0] + dir[0] * t, origin[1] + dir[1] * t, origin[2] + dir[2] * t];
}

/** 半直線(dir は単位)と円筒の手前の面の交点。当たらなければ null。 */
export function rayCylinder(origin: Vec3Tuple, dir: Vec3Tuple, fit: Pick<CylinderFit, 'axis' | 'axisPoint' | 'radius'>): Vec3Tuple | null {
  // 軸に垂直な成分で |w + t·e|² = ρ² を解く。
  const a = fit.axis;
  const w0 = sub(origin, fit.axisPoint);
  const w = sub(w0, scale(a, dot(w0, a)));
  const e = sub(dir, scale(a, dot(dir, a)));
  const A = dot(e, e);
  if (A < 1e-12) return null;
  const B = 2 * dot(w, e);
  const C = dot(w, w) - fit.radius * fit.radius;
  const disc = B * B - 4 * A * C;
  if (disc < 0) return null;
  const sq = Math.sqrt(disc);
  const t1 = (-B - sq) / (2 * A);
  const t2 = (-B + sq) / (2 * A);
  const t = t1 > 0 ? t1 : t2 > 0 ? t2 : null;
  if (t === null) return null;
  return [origin[0] + dir[0] * t, origin[1] + dir[1] * t, origin[2] + dir[2] * t];
}

/** 範囲の中に点が 1 つも無いときの奥行き(m。設計に無いので決めた値)。 */
export const FALLBACK_DEPTH_M = 1;

/** 中心から距離 r 以内の点だけを写した列。 */
export function withinRadius(points: Float64Array, center: Vec3Tuple, r: number): Float64Array {
  const out: number[] = [];
  const r2 = r * r;
  for (let i = 0; i + 2 < points.length; i += 3) {
    const dx = points[i]! - center[0];
    const dy = points[i + 1]! - center[1];
    const dz = points[i + 2]! - center[2];
    if (dx * dx + dy * dy + dz * dz <= r2) out.push(points[i]!, points[i + 1]!, points[i + 2]!);
  }
  return Float64Array.from(out);
}

/** 当てはまりの印の立った点だけの列。 */
function selected(points: Float64Array, mask: Uint8Array): Float64Array {
  const out: number[] = [];
  for (let i = 0; i < mask.length; i++) if (mask[i] === 1) out.push(points[i * 3]!, points[i * 3 + 1]!, points[i * 3 + 2]!);
  return Float64Array.from(out);
}

/**
 * 平らな面の形(§16.5.2・§16.5.3)。求められたら中心は範囲の重心の視線 ray(単位)と面の交点、w・h は当てはまる点の外接矩形。
 * 求められなければ fitted 偽で、中心は範囲の中の点 extentPoints の奥行きの中央値の位置、法線は中心からパノラマへの向き、w・h はプレートの点の外接矩形。
 * uRange はプレートの点の e1 の上の範囲(壁の判定に使う)。
 */
export function buildPlaneShape(
  platePoints: Float64Array,
  extentPoints: Float64Array,
  pano: Vec3Tuple,
  ray: Vec3Tuple,
  fit: PlaneFit,
): { readonly shape: PlaneShape; readonly uRange: readonly [number, number] } {
  let center: Vec3Tuple;
  let n: Vec3Tuple;
  let used: Float64Array;
  if (fit.fitted) {
    n = fit.normal;
    // 視線が面とほぼ平行なら、当てはまる点の重心を中心にする。
    center = rayPlane(pano, ray, fit.point, n) ?? fit.point;
    used = selected(platePoints, fit.inliers);
  } else {
    const depth = medianDepth(extentPoints, pano) ?? medianDepth(platePoints, pano) ?? FALLBACK_DEPTH_M;
    center = [pano[0] + ray[0] * depth, pano[1] + ray[1] * depth, pano[2] + ray[2] * depth];
    n = scale(ray, -1);
    used = platePoints;
  }
  const { e1, e2 } = planeAxes(n, center, pano);
  const ext = planeExtent(center, e1, e2, used);
  return { shape: { kind: 'plane', center, n, e1, e2, w: ext.w, h: ext.h, fitted: fit.fitted }, uRange: ext.u };
}

/** 軸の上の足(点から軸へ下ろした垂線の足)。 */
function axisFoot(fit: Pick<CylinderFit, 'axis' | 'axisPoint'>, x: Vec3Tuple): Vec3Tuple {
  const t = dot(sub(x, fit.axisPoint), fit.axis);
  return [fit.axisPoint[0] + fit.axis[0] * t, fit.axisPoint[1] + fit.axis[1] * t, fit.axisPoint[2] + fit.axis[2] * t];
}

/**
 * 円筒の形(§16.5.3)。中心は範囲の重心の視線と円筒の手前の面の交点(当たらなければ near に最も近い面の上の点)、n はその点の外向き、
 * axisPoint は中心から軸へ下ろした足、tRange・phiRange はプレートの点の範囲。
 */
export function buildCylinderShape(platePoints: Float64Array, pano: Vec3Tuple, ray: Vec3Tuple, fit: CylinderFit, near: Vec3Tuple): CylinderShape {
  let center = rayCylinder(pano, ray, fit);
  if (center === null) {
    const foot = axisFoot(fit, near);
    const radial = normalize(sub(near, foot)) ?? normalize(sub(sub(pano, foot), scale(fit.axis, dot(sub(pano, foot), fit.axis)))) ?? orthogonal(fit.axis);
    center = [foot[0] + radial[0] * fit.radius, foot[1] + radial[1] * fit.radius, foot[2] + radial[2] * fit.radius];
  }
  const axisPoint = axisFoot(fit, center);
  const n = normalize(sub(center, axisPoint)) ?? orthogonal(fit.axis);
  const base: CylinderShape = { kind: 'cylinder', center, n, axis: fit.axis, axisPoint, radius: fit.radius, tRange: [0, 0], phiRange: [0, 0], fitted: true };
  const ext = cylinderExtent(base, platePoints);
  return { ...base, tRange: ext.tRange, phiRange: ext.phiRange };
}

/** 単位ベクトル a に垂直な単位ベクトルの 1 つ。 */
function orthogonal(a: Vec3Tuple): Vec3Tuple {
  return normalize(cross(a, Math.abs(a[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]))!;
}
