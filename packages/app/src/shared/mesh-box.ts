// 箱の局所の座標 L とサイト座標の行き来(倍精度)、広げた範囲、ノードの箱との交わりと体積の割合 boxFraction、球との交わり、深さの自動 autoDepth
// (詳細設計 §17.1.3・§17.2.1)。L はサイト座標から鉛直の軸の周りに −yaw 回して原点 o を引いたもの(Z が鉛直、単位 m)。
import type { CropBox } from './crop.ts';
import type { Box3, Vec3 } from './node-box.ts';

/** 1 回の面張りのフレーム L(o はサイト座標、yaw はラジアン)。 */
export interface MeshFrame {
  readonly origin: Vec3;
  readonly yaw: number;
}

/** L の軸にそろった直方体(中心と半分の辺)。 */
export interface MeshBoxL {
  readonly center: Vec3;
  readonly half: Vec3;
}

/** 広げる幅(各辺 1 m。§17.9)。 */
export const MESH_RANGE_MARGIN = 1;

/** 深さの自動の範囲(機能設計 §16.5.4)。 */
export const AUTO_DEPTH_MIN = 9;
export const AUTO_DEPTH_MAX = 12;

/** サイト座標 → L(o を引いてから −yaw 回す)。 */
export function siteToLocal(frame: MeshFrame, p: Vec3): Vec3 {
  const dx = p[0] - frame.origin[0];
  const dy = p[1] - frame.origin[1];
  const c = Math.cos(frame.yaw);
  const s = Math.sin(frame.yaw);
  return [c * dx + s * dy, -s * dx + c * dy, p[2] - frame.origin[2]];
}

/** L → サイト座標(yaw 回してから o を足す)。 */
export function localToSite(frame: MeshFrame, l: Vec3): Vec3 {
  const c = Math.cos(frame.yaw);
  const s = Math.sin(frame.yaw);
  return [frame.origin[0] + c * l[0] - s * l[1], frame.origin[1] + s * l[0] + c * l[1], frame.origin[2] + l[2]];
}

/** §16 の箱のフレーム(o は箱の中心、yaw は箱の角)。 */
export const frameOfBox = (box: CropBox): MeshFrame => ({ origin: box.center, yaw: box.yaw });

/** 箱を L で表したもの(中心 0、半分の辺)。 */
export const boxInLocal = (box: CropBox): MeshBoxL => ({ center: [0, 0, 0], half: [box.size[0] / 2, box.size[1] / 2, box.size[2] / 2] });

/** 各辺を margin ずつ広げた範囲(中心は同じ)。 */
export const expandBox = (b: MeshBoxL, margin = MESH_RANGE_MARGIN): MeshBoxL => ({ center: b.center, half: [b.half[0] + margin, b.half[1] + margin, b.half[2] + margin] });

/** L の点が直方体の中か(境を含む)。 */
export function containsLocal(b: MeshBoxL, p: Vec3): boolean {
  return Math.abs(p[0] - b.center[0]) <= b.half[0] && Math.abs(p[1] - b.center[1]) <= b.half[1] && Math.abs(p[2] - b.center[2]) <= b.half[2];
}

type Vec2 = readonly [number, number];

/** 凸の多角形を軸に沿った矩形で切った面積(Sutherland–Hodgman)。 */
function clippedArea(poly: readonly Vec2[], x0: number, y0: number, x1: number, y1: number): number {
  let pts: Vec2[] = [...poly];
  const planes: readonly [number, number, number][] = [
    [0, 1, x0],
    [0, -1, x1],
    [1, 1, y0],
    [1, -1, y1],
  ];
  for (const [axis, dir, value] of planes) {
    if (pts.length === 0) break;
    const out: Vec2[] = [];
    const inside = (p: Vec2): boolean => (p[axis]! - value) * dir >= 0;
    for (let i = 0; i < pts.length; i++) {
      const cur = pts[i]!;
      const prev = pts[(i + pts.length - 1) % pts.length]!;
      if (inside(cur) !== inside(prev)) {
        const t = (value - prev[axis]!) / (cur[axis]! - prev[axis]!);
        out.push(axis === 0 ? [value, prev[1] + t * (cur[1] - prev[1])] : [prev[0] + t * (cur[0] - prev[0]), value]);
      }
      if (inside(cur)) out.push(cur);
    }
    pts = out;
  }
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!;
    const q = pts[(i + 1) % pts.length]!;
    a += p[0] * q[1] - q[0] * p[1];
  }
  return Math.abs(a / 2);
}

/**
 * ノードの箱(サイト座標の軸にそろった箱)のうち、範囲 range(フレーム L の直方体)の中にある体積の割合(0〜1)。
 * 面で接するだけなら 0。平面は回した矩形との共通部分の面積、高さは区間の重なりで求める(大きな座標の引き算は倍精度で原点の近くへ寄せる)。
 */
export function boxFraction(frame: MeshFrame, range: MeshBoxL, node: Box3): number {
  const sx = node.max[0] - node.min[0];
  const sy = node.max[1] - node.min[1];
  const sz = node.max[2] - node.min[2];
  const z0 = frame.origin[2] + range.center[2] - range.half[2];
  const z1 = frame.origin[2] + range.center[2] + range.half[2];
  const dz = Math.min(node.max[2], z1) - Math.max(node.min[2], z0);
  if (!(dz > 0) && !(sz === 0 && node.min[2] >= z0 && node.min[2] <= z1)) return 0;
  const zf = sz > 0 ? dz / sz : 1;
  // 範囲の 4 隅をサイトの平面へ(原点はノードの最小の角)。
  const c = Math.cos(frame.yaw);
  const s = Math.sin(frame.yaw);
  const corners: Vec2[] = (
    [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ] as const
  ).map(([ax, ay]) => {
    const lx = range.center[0] + ax * range.half[0];
    const ly = range.center[1] + ay * range.half[1];
    return [frame.origin[0] - node.min[0] + c * lx - s * ly, frame.origin[1] - node.min[1] + s * lx + c * ly] as const;
  });
  const area = sx * sy;
  if (!(area > 0)) return 0;
  const xy = clippedArea(corners, 0, 0, sx, sy) / area;
  return Math.min(1, Math.max(0, xy * zf));
}

/** 球(サイト座標の中心と半径)とノードの箱が交わるか(箱の最も近い点との距離で見る)。 */
export function sphereIntersects(center: Vec3, radius: number, box: Box3): boolean {
  let d2 = 0;
  for (let a = 0; a < 3; a++) {
    const v = center[a]!;
    const gap = Math.max(box.min[a]! - v, 0, v - box.max[a]!);
    d2 += gap * gap;
  }
  return d2 <= radius * radius;
}

/** 深さの自動: ⌈log₂(1.1 × 最も長い辺 ÷ v)⌉ を 9〜12 に収める(機能設計 §16.5.4)。longest は広げた範囲の最も長い辺(m)。 */
export function autoDepth(longest: number, voxelSize: number): number {
  const d = Math.ceil(Math.log2((1.1 * longest) / voxelSize));
  return Math.min(AUTO_DEPTH_MAX, Math.max(AUTO_DEPTH_MIN, d));
}

/** 範囲の最も長い辺(m)。 */
export const longestSide = (b: MeshBoxL): number => 2 * Math.max(b.half[0], b.half[1], b.half[2]);
