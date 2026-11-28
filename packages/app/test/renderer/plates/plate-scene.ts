// プレートの幾何の試験の補助(test-unit/plate-geometry.yml の共通の注記)。合成の形(平面・円筒・床と天井の層・壁)に、
// 決まった種の雑音(σ 2 mm)と外れ点を足した点を、x, y, z を平らに並べた倍精度の列で作る。乱数は本体の生成器と別に持つ(mulberry32)。
import type { Vec3Tuple } from '../../../src/shared/plate-api.ts';

export type TestRng = () => number;

export function mulberry32(seed: number): TestRng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 標準正規(Box-Muller)。 */
export function gauss(rng: TestRng): number {
  const u = Math.max(1e-12, rng());
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng());
}

export const SIGMA = 0.002;

const unit = (v: Vec3Tuple): Vec3Tuple => {
  const l = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / l, v[1] / l, v[2] / l];
};
const crossV = (a: Vec3Tuple, b: Vec3Tuple): Vec3Tuple => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** n に垂直な 2 つの単位ベクトル。 */
export function basisOf(n: Vec3Tuple): readonly [Vec3Tuple, Vec3Tuple] {
  const u = unit(crossV(n, Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]));
  return [u, crossV(n, u)];
}

/** 中心 c・法線 n の w × h の矩形に一様な count 点(法線の向きに σ の雑音)。 */
export function planePoints(c: Vec3Tuple, n: Vec3Tuple, w: number, h: number, count: number, rng: TestRng, sigma = SIGMA): number[] {
  const nn = unit(n);
  const [u, v] = basisOf(nn);
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    const a = (rng() - 0.5) * w;
    const b = (rng() - 0.5) * h;
    const e = gauss(rng) * sigma;
    for (let k = 0; k < 3; k++) out.push(c[k]! + u[k]! * a + v[k]! * b + nn[k]! * e);
  }
  return out;
}

/** 中心 c の半径 r の球の中で、面(c・n)から minOffset 以上離れた一様な外れ点。 */
export function outliers(c: Vec3Tuple, n: Vec3Tuple, r: number, count: number, rng: TestRng, minOffset = 0.05): number[] {
  const nn = unit(n);
  const out: number[] = [];
  while (out.length < count * 3) {
    const p: Vec3Tuple = [(rng() * 2 - 1) * r, (rng() * 2 - 1) * r, (rng() * 2 - 1) * r];
    if (Math.hypot(p[0], p[1], p[2]) > r) continue;
    if (Math.abs(p[0] * nn[0] + p[1] * nn[1] + p[2] * nn[2]) < minOffset) continue;
    out.push(c[0] + p[0], c[1] + p[1], c[2] + p[2]);
  }
  return out;
}

/** 軸 a・軸の上の点 P・半径 rho の円筒の、パノラマ pano の側の半周(中心の向きから ±90°)、軸の向きに ±halfLen の一様な count 点。 */
export function cylinderPoints(P: Vec3Tuple, a: Vec3Tuple, rho: number, pano: Vec3Tuple, halfLen: number, count: number, rng: TestRng, sigma = SIGMA): number[] {
  const aa = unit(a);
  const d: Vec3Tuple = [pano[0] - P[0], pano[1] - P[1], pano[2] - P[2]];
  const along = d[0] * aa[0] + d[1] * aa[1] + d[2] * aa[2];
  const r0 = unit([d[0] - aa[0] * along, d[1] - aa[1] * along, d[2] - aa[2] * along]);
  const side = crossV(aa, r0);
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    const t = (rng() * 2 - 1) * halfLen;
    const phi = (rng() - 0.5) * Math.PI;
    const rr = rho + gauss(rng) * sigma;
    for (let k = 0; k < 3; k++) out.push(P[k]! + aa[k]! * t + (r0[k]! * Math.cos(phi) + side[k]! * Math.sin(phi)) * rr);
  }
  return out;
}

/** 円筒の手前の面の中心(パノラマの側)。 */
export function cylinderFront(P: Vec3Tuple, a: Vec3Tuple, rho: number, pano: Vec3Tuple, offset = 0): Vec3Tuple {
  const aa = unit(a);
  const d: Vec3Tuple = [pano[0] - P[0], pano[1] - P[1], pano[2] - P[2]];
  const along = d[0] * aa[0] + d[1] * aa[1] + d[2] * aa[2];
  const r0 = unit([d[0] - aa[0] * along, d[1] - aa[1] * along, d[2] - aa[2] * along]);
  return [P[0] + r0[0] * (rho + offset), P[1] + r0[1] * (rho + offset), P[2] + r0[2] * (rho + offset)];
}

/** 2 つの向きの角(度。符号を問わない)。 */
export function axisAngleDeg(a: Vec3Tuple, b: Vec3Tuple): number {
  const ua = unit(a);
  const ub = unit(b);
  const c = Math.abs(ua[0] * ub[0] + ua[1] * ub[1] + ua[2] * ub[2]);
  return (Math.acos(Math.min(1, c)) * 180) / Math.PI;
}

/** 2 つの向きの角(度。符号を見る)。 */
export function angleDeg(a: Vec3Tuple, b: Vec3Tuple): number {
  const ua = unit(a);
  const ub = unit(b);
  const c = ua[0] * ub[0] + ua[1] * ub[1] + ua[2] * ub[2];
  return (Math.acos(Math.max(-1, Math.min(1, c))) * 180) / Math.PI;
}

export const f64 = (...parts: readonly (readonly number[])[]): Float64Array => Float64Array.from(parts.flat());
