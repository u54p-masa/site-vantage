// 点群の近くの点からの面の向き(詳細設計 §14.6.3、機能設計 §13.19.3 の選択面に合わせる)。
// CloudView.drawnNodes の点を計測の §13.5.3 と同じ式で画面へ写し、拾った画素から 12 px の中に写り、拾った点から 0.2 m 以内の点を最大 512 点集め、
// 共分散の最小の固有値の固有ベクトルを法線にする。three と DOM を持たない。値は実物レビューで決め直す。
import type { Vec3 } from '../../../shared/node-box.ts';
import { type DrawnNode, type PickQuery, multiply, nodeSphere, sphereInCone, transformPoint, translation } from '../pick.ts';

/** 画面の半径(CSS の px)。 */
export const PLANE_FIT_RADIUS_PX = 12;
/** 拾った点からの距離(m)。 */
export const PLANE_FIT_RADIUS_M = 0.2;
/** 使う点の上限。超えるときは拾った点に近い順に選ぶ。 */
export const PLANE_FIT_MAX_POINTS = 512;
/** これより少なければ平面に乗らない。 */
export const PLANE_FIT_MIN_POINTS = 8;
/** 最小と中間の固有値の平方根の比がこれを超えたら平面に乗らない(ちょうどは乗る)。 */
export const PLANE_FIT_MAX_RATIO = 0.2;

/** 境界ちょうどの値を Float32 と行列の丸めで落とさないための比の許し。 */
const BOUNDARY_TOLERANCE = 1e-5;
/** 円錐の判定で半径に掛ける余裕(計測と同じ)。 */
const CONE_MARGIN = 1.5;

export interface PlaneFit {
  /** 面の法線(サイト座標の単位ベクトル、カメラの側を向く)。平面に乗らなければ null。 */
  readonly normal: Vec3 | null;
  /** 当てはめに使った点の数。 */
  readonly used: number;
  /** 最小と中間の固有値の平方根の比(点が足りないときは null)。 */
  readonly ratio: number | null;
}

/** 対称な 3×3 の固有値と固有ベクトル(ヤコビ法)。値の小さい順。 */
export function symmetricEigen(m: readonly [number, number, number, number, number, number]): { values: [number, number, number]; vectors: [Vec3, Vec3, Vec3] } {
  // m は [xx, xy, xz, yy, yz, zz]。
  const a = [
    [m[0], m[1], m[2]],
    [m[1], m[3], m[4]],
    [m[2], m[4], m[5]],
  ];
  const v = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];
  for (let sweep = 0; sweep < 50; sweep++) {
    const off = Math.abs(a[0]![1]!) + Math.abs(a[0]![2]!) + Math.abs(a[1]![2]!);
    if (off === 0) break;
    for (const [p, q] of [[0, 1], [0, 2], [1, 2]] as const) {
      const apq = a[p]![q]!;
      if (apq === 0) continue;
      const theta = (a[q]![q]! - a[p]![p]!) / (2 * apq);
      const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
      const cos = 1 / Math.sqrt(t * t + 1);
      const sin = t * cos;
      for (let k = 0; k < 3; k++) {
        const akp = a[k]![p]!;
        const akq = a[k]![q]!;
        a[k]![p] = cos * akp - sin * akq;
        a[k]![q] = sin * akp + cos * akq;
      }
      for (let k = 0; k < 3; k++) {
        const apk = a[p]![k]!;
        const aqk = a[q]![k]!;
        a[p]![k] = cos * apk - sin * aqk;
        a[q]![k] = sin * apk + cos * aqk;
      }
      for (let k = 0; k < 3; k++) {
        const vkp = v[k]![p]!;
        const vkq = v[k]![q]!;
        v[k]![p] = cos * vkp - sin * vkq;
        v[k]![q] = sin * vkp + cos * vkq;
      }
    }
  }
  const order = [0, 1, 2].sort((i, j) => a[i]![i]! - a[j]![j]!);
  return {
    values: order.map((i) => Math.max(0, a[i]![i]!)) as [number, number, number],
    vectors: order.map((i) => [v[0]![i]!, v[1]![i]!, v[2]![i]!] as Vec3) as [Vec3, Vec3, Vec3],
  };
}

/** 拾った画素の 12 px の中に写り、拾った点から 0.2 m 以内の点(拾った点に近い順に最大 512 点)。 */
export function collectNearPoints(nodes: readonly DrawnNode[], query: PickQuery, center: Vec3): Vec3[] {
  const halfAngle = Math.atan((PLANE_FIT_RADIUS_PX * CONE_MARGIN) / Math.max(query.focalPx, 1e-9));
  const r2px = PLANE_FIT_RADIUS_PX * PLANE_FIT_RADIUS_PX * (1 + BOUNDARY_TOLERANCE);
  const r2m = PLANE_FIT_RADIUS_M * PLANE_FIT_RADIUS_M * (1 + BOUNDARY_TOLERANCE);
  const hw = query.width / 2;
  const hh = query.height / 2;
  const found: { p: Vec3; d2: number }[] = [];
  for (const node of nodes) {
    const sphere = nodeSphere(node);
    if (!sphereInCone(sphere.center, sphere.radius, query.ray.origin, query.ray.direction, halfAngle)) continue;
    const st = multiply(node.transform, translation(node.min));
    const m = multiply(query.viewProjection, st);
    const pos = node.positions;
    for (let i = 0, o = 0; i < node.count; i++, o += 3) {
      const lx = pos[o]!;
      const ly = pos[o + 1]!;
      const lz = pos[o + 2]!;
      const w = m[3]! * lx + m[7]! * ly + m[11]! * lz + m[15]!;
      if (w < query.near) continue;
      const sx = ((m[0]! * lx + m[4]! * ly + m[8]! * lz + m[12]!) / w + 1) * hw;
      const sy = (1 - (m[1]! * lx + m[5]! * ly + m[9]! * lz + m[13]!) / w) * hh;
      const dx = sx - query.x;
      const dy = sy - query.y;
      if (dx * dx + dy * dy > r2px) continue;
      const site = transformPoint(node.transform, [node.min[0] + lx, node.min[1] + ly, node.min[2] + lz]);
      const ex = site[0] - center[0];
      const ey = site[1] - center[1];
      const ez = site[2] - center[2];
      const d2 = ex * ex + ey * ey + ez * ez;
      if (d2 > r2m) continue;
      if (query.accept !== undefined && !query.accept(site)) continue;
      found.push({ p: site, d2 });
    }
  }
  if (found.length > PLANE_FIT_MAX_POINTS) found.sort((p, q) => p.d2 - q.d2);
  return found.slice(0, PLANE_FIT_MAX_POINTS).map((f) => f.p);
}

/** 点の列に最小二乗で平面を当てる。法線は toward の側へ向ける。 */
export function fitPlane(points: readonly Vec3[], center: Vec3, toward: Vec3): PlaneFit {
  const n = points.length;
  if (n < PLANE_FIT_MIN_POINTS) return { normal: null, used: n, ratio: null };
  // 拾った点を基準にした差で平均と共分散を取る(サイト座標が原点から遠くても桁を落とさない)。
  let mx = 0;
  let my = 0;
  let mz = 0;
  for (const p of points) {
    mx += p[0] - center[0];
    my += p[1] - center[1];
    mz += p[2] - center[2];
  }
  mx /= n;
  my /= n;
  mz /= n;
  let xx = 0;
  let xy = 0;
  let xz = 0;
  let yy = 0;
  let yz = 0;
  let zz = 0;
  for (const p of points) {
    const x = p[0] - center[0] - mx;
    const y = p[1] - center[1] - my;
    const z = p[2] - center[2] - mz;
    xx += x * x;
    xy += x * y;
    xz += x * z;
    yy += y * y;
    yz += y * z;
    zz += z * z;
  }
  const { values, vectors } = symmetricEigen([xx / n, xy / n, xz / n, yy / n, yz / n, zz / n]);
  // 中間が 0(一直線・1 点に重なる)なら平面が決まらない。
  if (!(values[1] > 0)) return { normal: null, used: n, ratio: null };
  const ratio = Math.sqrt(values[0]) / Math.sqrt(values[1]);
  if (ratio > PLANE_FIT_MAX_RATIO * (1 + BOUNDARY_TOLERANCE)) return { normal: null, used: n, ratio };
  const v = vectors[0];
  const len = Math.hypot(v[0], v[1], v[2]);
  let normal: Vec3 = [v[0] / len, v[1] / len, v[2] / len];
  const t: Vec3 = [toward[0] - center[0], toward[1] - center[1], toward[2] - center[2]];
  if (normal[0] * t[0] + normal[1] * t[1] + normal[2] * t[2] < 0) normal = [-normal[0], -normal[1], -normal[2]];
  return { normal, used: n, ratio };
}

/** 拾った点の面の向き(点を集めて当てはめる)。法線はカメラ(光線の始点)の側へ向ける。 */
export function fitPlaneAt(nodes: readonly DrawnNode[], query: PickQuery, center: Vec3): PlaneFit {
  return fitPlane(collectNearPoints(nodes, query, center), center, query.ray.origin);
}
