// 分ける平面(詳細設計 §20.5.5、機能設計 §19.8.6)。外接箱の局所の座標で向き・法線の向きのずれ offset・縦の平面の鉛直の軸の周りの回し angle を持ち、
// 既定・向きの選び・切り詰め・外接箱で切った矩形・両側の頂点の数・送る時のサイト座標の {point, normal} を求める純関数。
import type { BimSplitPlane, Vec3Tuple } from '../../shared/bim-api.ts';
import type { BimObjectBox } from '../../shared/bim-object-api.ts';

export type SplitOrientation = 'long' | 'short' | 'horizontal';

export interface SplitPlaneState {
  readonly orientation: SplitOrientation;
  /** 外接箱の中心を通る平面から法線の向きへのずれ(m)。 */
  readonly offset: number;
  /** 縦の平面の鉛直の軸の周りの回し(ラジアン、±π/2)。horizontal では使わない。 */
  readonly angle: number;
}

export const DEFAULT_SPLIT_PLANE: SplitPlaneState = { orientation: 'long', offset: 0, angle: 0 };
const HALF_PI = Math.PI / 2;

/** 向きを変える(offset と angle を 0 に戻す)。 */
export const withOrientation = (orientation: SplitOrientation): SplitPlaneState => ({ orientation, offset: 0, angle: 0 });

/** 外接箱の局所の座標の法線(長さ 1)。long は長い水平の辺の向き(同じ長さなら局所の x)、short は短い辺、horizontal は z。 */
export function localNormal(box: Pick<BimObjectBox, 'size'>, plane: Pick<SplitPlaneState, 'orientation' | 'angle'>): Vec3Tuple {
  if (plane.orientation === 'horizontal') return [0, 0, 1];
  const xLonger = box.size[0] >= box.size[1];
  const alongX = plane.orientation === 'long' ? xLonger : !xLonger;
  const base = alongX ? 0 : HALF_PI;
  const a = base + plane.angle;
  return [Math.cos(a), Math.sin(a), 0];
}

/** 法線の向きの外接箱の頂点の最も遠いもの(中心からの法線の向きの距離)。 */
export function offsetLimit(box: Pick<BimObjectBox, 'size'>, n: Vec3Tuple): number {
  return (box.size[0] / 2) * Math.abs(n[0]) + (box.size[1] / 2) * Math.abs(n[1]) + (box.size[2] / 2) * Math.abs(n[2]);
}

/** 切り詰め: angle を ±90° に、offset を外接箱の頂点の最も遠いものまでに収める。 */
export function clampSplitPlane(box: Pick<BimObjectBox, 'size'>, plane: SplitPlaneState): SplitPlaneState {
  const angle = plane.orientation === 'horizontal' ? 0 : Math.min(HALF_PI, Math.max(-HALF_PI, Number.isFinite(plane.angle) ? plane.angle : 0));
  const limit = offsetLimit(box, localNormal(box, { orientation: plane.orientation, angle }));
  const offset = Math.min(limit, Math.max(-limit, Number.isFinite(plane.offset) ? plane.offset : 0));
  return { orientation: plane.orientation, offset, angle };
}

/** 局所の座標(外接箱の中心からの相対、回す前)をサイトの向きへ回す。 */
const rotate = (v: Vec3Tuple, yaw: number): Vec3Tuple => {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return [v[0] * c - v[1] * s, v[0] * s + v[1] * c, v[2]];
};

/** 送る時のサイト座標の平面 {point, normal}(normal は長さ 1)。 */
export function sitePlane(box: BimObjectBox, plane: SplitPlaneState): BimSplitPlane {
  const n = localNormal(box, plane);
  const p = rotate([n[0] * plane.offset, n[1] * plane.offset, n[2] * plane.offset], box.yaw);
  return { point: [box.center[0] + p[0], box.center[1] + p[1], box.center[2] + p[2]], normal: rotate(n, box.yaw) };
}

/** 外接箱の 12 本の稜線(局所の座標の頂点の番号の組)。頂点の番号のビット 0・1・2 が x・y・z の正負。 */
const EDGES: readonly (readonly [number, number])[] = [
  [0, 1], [2, 3], [4, 5], [6, 7],
  [0, 2], [1, 3], [4, 6], [5, 7],
  [0, 4], [1, 5], [2, 6], [3, 7],
];

/**
 * 平面と外接箱の 12 本の稜線の交点を平面の上の角で並べた凸多角形(サイト座標)。重なる交点は 1 つにする(角で接するときは点か線分に潰れる)。
 * local は外接箱の中心からの相対(サイトの向き)の頂点で、遠い座標の丸めを避けて描くときに使う。
 */
export function splitRectangle(box: BimObjectBox, plane: SplitPlaneState): { readonly vertices: Vec3Tuple[]; readonly local: Vec3Tuple[] } {
  const n = localNormal(box, plane);
  const h = [box.size[0] / 2, box.size[1] / 2, box.size[2] / 2] as const;
  const corner = (i: number): Vec3Tuple => [i & 1 ? h[0] : -h[0], i & 2 ? h[1] : -h[1], i & 4 ? h[2] : -h[2]];
  const dist = (p: Vec3Tuple): number => p[0] * n[0] + p[1] * n[1] + p[2] * n[2] - plane.offset;
  const eps = 1e-12 * Math.max(1, h[0], h[1], h[2]);
  const pts: Vec3Tuple[] = [];
  const push = (p: Vec3Tuple): void => {
    if (!pts.some((q) => Math.abs(q[0] - p[0]) <= 1e-9 && Math.abs(q[1] - p[1]) <= 1e-9 && Math.abs(q[2] - p[2]) <= 1e-9)) pts.push(p);
  };
  for (const [a, b] of EDGES) {
    const pa = corner(a);
    const pb = corner(b);
    const da = dist(pa);
    const db = dist(pb);
    if (Math.abs(da) <= eps) push(pa);
    if (Math.abs(db) <= eps) push(pb);
    if ((da < -eps && db > eps) || (da > eps && db < -eps)) {
      const t = da / (da - db);
      push([pa[0] + (pb[0] - pa[0]) * t, pa[1] + (pb[1] - pa[1]) * t, pa[2] + (pb[2] - pa[2]) * t]);
    }
  }
  // 平面の上の 2 軸で角を求めて並べる。
  const u: Vec3Tuple = Math.abs(n[2]) > 0.9 ? [1, 0, 0] : [-n[1], n[0], 0];
  const ul = Math.hypot(u[0], u[1], u[2]);
  const uu: Vec3Tuple = [u[0] / ul, u[1] / ul, u[2] / ul];
  const vv: Vec3Tuple = [n[1] * uu[2] - n[2] * uu[1], n[2] * uu[0] - n[0] * uu[2], n[0] * uu[1] - n[1] * uu[0]];
  const c = pts.reduce<[number, number, number]>((s, p) => [s[0] + p[0] / pts.length, s[1] + p[1] / pts.length, s[2] + p[2] / pts.length], [0, 0, 0]);
  const ang = (p: Vec3Tuple): number => {
    const d = [p[0] - c[0], p[1] - c[1], p[2] - c[2]];
    return Math.atan2(d[0]! * vv[0] + d[1]! * vv[1] + d[2]! * vv[2], d[0]! * uu[0] + d[1]! * uu[1] + d[2]! * uu[2]);
  };
  pts.sort((a, b) => ang(a) - ang(b));
  const local = pts.map((p) => rotate(p, box.yaw));
  return { local, vertices: local.map((p) => [box.center[0] + p[0], box.center[1] + p[1], box.center[2] + p[2]] as Vec3Tuple) };
}

export interface SplitSides {
  /** 法線の向きの側(内積 0 を含む)の頂点の数。 */
  readonly front: number;
  readonly back: number;
  /** 両側に頂点があれば分けられる。 */
  readonly splittable: boolean;
}

/** 頂点(base からの相対の float32 の x・y・z)を平面の法線との内積の符号で数える(0 は表。1e-9 の幅を表に含める)。 */
export function countSides(positions: ArrayLike<number>, base: Vec3Tuple, plane: BimSplitPlane): SplitSides {
  const [nx, ny, nz] = plane.normal;
  // base − point を倍精度で先に求める(遠い座標の丸めを避ける)。
  const dx = base[0] - plane.point[0];
  const dy = base[1] - plane.point[1];
  const dz = base[2] - plane.point[2];
  let front = 0;
  let back = 0;
  for (let i = 0; i + 2 < positions.length; i += 3) {
    const d = (dx + positions[i]!) * nx + (dy + positions[i + 1]!) * ny + (dz + positions[i + 2]!) * nz;
    // 0 は表(float32 の頂点の丸めの幅 1e-9 を表に数える)。
    if (d >= -1e-9) front++;
    else back++;
  }
  return { front, back, splittable: front > 0 && back > 0 };
}
