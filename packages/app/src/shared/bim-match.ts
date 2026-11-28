// 部材の突き合わせ(詳細設計 §18.4.2、機能設計 §17.10.3)。部材の箱 memberBox、範囲の中の判定 inRange(代表点 rangePoint)、同じ部材の判定 sameMember、
// 輪郭の重なりの面積 polygonOverlapArea。main の mergeRun、renderer の確認の件数、試験の数え方が使う純関数。
// 同じ判定を推論の部品の tests/bim_score.py の same_member が持ち、試験ベクトル bim-match.json で突き合わせる。
import type { BimShape, ColumnParams, PipeParams, SlabParams, Vec2Tuple, Vec3Tuple, WallParams } from './bim-api.ts';
import { signedArea } from './bim-api.ts';
import type { CropBox } from './crop.ts';
import type { Box3 } from './node-box.ts';

const EPS = 1e-9;
const DEG = Math.PI / 180;

/** 同じ部材の条件(機能設計 §17.10.3)。 */
export const SAME_MEMBER = {
  angleDeg: 5,
  wallDistanceMin: 0.1,
  overlapRatio: 0.5,
  slabHeight: 0.05,
  columnDistance: 0.1,
  pipeDistanceMin: 0.02,
} as const;

/** 重なりの面積の格子(一辺 max(0.02 m, √(面積 ÷ 250,000)))。 */
export const OVERLAP_GRID = { minCell: 0.02, maxCells: 250_000 } as const;

const boxOf = (pts: readonly (readonly number[])[], z0: number, z1: number, pad = 0): Box3 => {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of pts) {
    x0 = Math.min(x0, p[0]!);
    y0 = Math.min(y0, p[1]!);
    x1 = Math.max(x1, p[0]!);
    y1 = Math.max(y1, p[1]!);
  }
  return { min: [x0 - pad, y0 - pad, z0], max: [x1 + pad, y1 + pad, z1] };
};

/** 壁の基準線を厚みで広げた矩形の 4 隅。 */
export function wallCorners(p: WallParams): Vec2Tuple[] {
  const dx = p.end[0] - p.start[0];
  const dy = p.end[1] - p.start[1];
  const len = Math.hypot(dx, dy) || 1;
  const nx = (-dy / len) * (p.thickness / 2);
  const ny = (dx / len) * (p.thickness / 2);
  return [
    [p.start[0] + nx, p.start[1] + ny],
    [p.end[0] + nx, p.end[1] + ny],
    [p.end[0] - nx, p.end[1] - ny],
    [p.start[0] - nx, p.start[1] - ny],
  ];
}

/** 柱の断面の水平の頂点(矩形は 4 隅、円は外接の正方形の 4 隅)。 */
export function columnCorners(p: ColumnParams): Vec2Tuple[] {
  const [cx, cy] = p.position;
  if (p.section.shape === 'circle') {
    const r = p.section.diameter / 2;
    return [[cx - r, cy - r], [cx + r, cy - r], [cx + r, cy + r], [cx - r, cy + r]];
  }
  const { width, depth, angle } = p.section;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([a, b]) => {
    const x = (a * width) / 2;
    const y = (b * depth) / 2;
    return [cx + x * c - y * s, cy + x * s + y * c] as const;
  });
}

/** 部材の軸にそろえた箱(サイト座標)。 */
export function memberBox(shape: BimShape): Box3 {
  switch (shape.kind) {
    case 'wall':
      return boxOf(wallCorners(shape.params), shape.params.bottom, shape.params.top);
    case 'floor':
      return boxOf(shape.params.outline, shape.params.height - shape.params.thickness, shape.params.height);
    case 'ceiling':
      return boxOf(shape.params.outline, shape.params.height, shape.params.height + shape.params.thickness);
    case 'column':
      return boxOf(columnCorners(shape.params), shape.params.bottom, shape.params.top);
    case 'pipe': {
      const r = Math.max(...shape.params.diameters) / 2;
      const zs = shape.params.axis.map((a) => a[2]);
      return boxOf(shape.params.axis, Math.min(...zs) - r, Math.max(...zs) + r, r);
    }
  }
}

export const boxCenter = (b: Box3): Vec3Tuple => [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2];

/** 点が鉛直の軸の周りに回した直方体の中にあるか(境を含む)。 */
export function inRotatedBox(p: Vec3Tuple, box: CropBox): boolean {
  const dx = p[0] - box.center[0];
  const dy = p[1] - box.center[1];
  const dz = p[2] - box.center[2];
  const c = Math.cos(-box.yaw);
  const s = Math.sin(-box.yaw);
  const lx = dx * c - dy * s;
  const ly = dx * s + dy * c;
  return Math.abs(lx) <= box.size[0] / 2 + EPS && Math.abs(ly) <= box.size[1] / 2 + EPS && Math.abs(dz) <= box.size[2] / 2 + EPS;
}

/**
 * 範囲の中の判定に使う部材の代表点。床と天井は点を当てた面(床は上面、天井は下面)の高さに輪郭の外接矩形の中心を置いた点、
 * 他は memberBox の中心。床と天井の厚みは範囲の外へ伸びうるため、厚みの箱の中心では範囲の端の床・天井を落とす。
 */
export function rangePoint(shape: BimShape): Vec3Tuple {
  const c = boxCenter(memberBox(shape));
  return shape.kind === 'floor' || shape.kind === 'ceiling' ? [c[0], c[1], shape.params.height] : c;
}

/** rangePoint が範囲の箱の中(境を含む)にあるか。 */
export const inRange = (shape: BimShape, range: CropBox): boolean => inRotatedBox(rangePoint(shape), range);

// ---- 同じ部材 ----

type V3 = readonly [number, number, number];

const sub = (a: V3, b: V3): [number, number, number] => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a: V3): number => Math.hypot(a[0], a[1], a[2]);

/** 2 本の線分の比べ(角・線の距離・重なり)。線の距離と重なりは引数の順に依らない。 */
function compareSegments(a0: V3, a1: V3, b0: V3, b1: V3): { readonly angle: number; readonly distance: number; readonly overlap: number; readonly shorter: number } {
  const da = sub(a1, a0);
  const db = sub(b1, b0);
  const la = norm(da);
  const lb = norm(db);
  const cos = Math.min(1, Math.abs(dot(da, db)) / (la * lb));
  const angle = Math.acos(cos);
  // 中点から相手の直線への距離の平均。
  const lineDistance = (p: V3, o: V3, d: V3, l: number): number => {
    const v = sub(p, o);
    const t = dot(v, d) / (l * l);
    return norm([v[0] - d[0] * t, v[1] - d[1] * t, v[2] - d[2] * t]);
  };
  const mid = (p: V3, q: V3): V3 => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2];
  const distance = (lineDistance(mid(b0, b1), a0, da, la) + lineDistance(mid(a0, a1), b0, db, lb)) / 2;
  // 一方の線分を他方の直線へ写した区間の重なりの長さ。2 つの向きの小さいほう。
  const projected = (o: V3, d: V3, l: number, p: V3, q: V3): number => {
    const t0 = dot(sub(p, o), d) / l;
    const t1 = dot(sub(q, o), d) / l;
    return Math.max(0, Math.min(l, Math.max(t0, t1)) - Math.max(0, Math.min(t0, t1)));
  };
  const overlap = Math.min(projected(a0, da, la, b0, b1), projected(b0, db, lb, a0, a1));
  return { angle, distance, overlap, shorter: Math.min(la, lb) };
}

const lift = (p: Vec2Tuple): V3 => [p[0], p[1], 0];

function sameWall(a: WallParams, b: WallParams): boolean {
  const c = compareSegments(lift(a.start), lift(a.end), lift(b.start), lift(b.end));
  const limit = Math.max(Math.max(a.thickness, b.thickness) / 2, SAME_MEMBER.wallDistanceMin);
  return c.angle <= SAME_MEMBER.angleDeg * DEG + EPS && c.distance <= limit + EPS && c.overlap >= SAME_MEMBER.overlapRatio * c.shorter - EPS;
}

function sameSlab(a: SlabParams, b: SlabParams): boolean {
  if (Math.abs(a.height - b.height) > SAME_MEMBER.slabHeight + EPS) return false;
  const smaller = Math.min(Math.abs(signedArea(a.outline)), Math.abs(signedArea(b.outline)));
  return polygonOverlapArea(a.outline, b.outline) >= SAME_MEMBER.overlapRatio * smaller - 1e-6;
}

function sameColumn(a: ColumnParams, b: ColumnParams): boolean {
  if (a.section.shape !== b.section.shape) return false;
  return Math.hypot(a.position[0] - b.position[0], a.position[1] - b.position[1]) <= SAME_MEMBER.columnDistance + EPS;
}

function samePipe(a: PipeParams, b: PipeParams): boolean {
  for (let i = 0; i + 1 < a.axis.length; i++) {
    for (let j = 0; j + 1 < b.axis.length; j++) {
      const c = compareSegments(a.axis[i]!, a.axis[i + 1]!, b.axis[j]!, b.axis[j + 1]!);
      const limit = Math.max(a.diameters[i]!, b.diameters[j]!, SAME_MEMBER.pipeDistanceMin);
      if (c.angle <= SAME_MEMBER.angleDeg * DEG + EPS && c.distance <= limit + EPS && c.overlap >= SAME_MEMBER.overlapRatio * c.shorter - EPS) return true;
    }
  }
  return false;
}

/** 同じ部材か(種類が同じで機能設計 §17.10.3 の表を満たす)。オブジェクトなど種類の違うものは偽。引数の順に依らない。 */
export function sameMember(a: BimShape | { readonly kind: string }, b: BimShape | { readonly kind: string }): boolean {
  if (a.kind !== b.kind || !('params' in a) || !('params' in b)) return false;
  const x = a as BimShape;
  const y = b as BimShape;
  switch (x.kind) {
    case 'wall':
      return sameWall(x.params, (y as typeof x).params);
    case 'floor':
    case 'ceiling':
      return sameSlab(x.params, (y as typeof x).params);
    case 'column':
      return sameColumn(x.params, (y as typeof x).params);
    case 'pipe':
      return samePipe(x.params, (y as typeof x).params);
  }
}

// ---- 輪郭の重なりの面積 ----

/** 水平の線 y と輪郭の辺の交わりの x の昇順の列(偶奇の判定の区間の境)。 */
function crossings(poly: readonly Vec2Tuple[], ox: number, oy: number, y: number): number[] {
  const xs: number[] = [];
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % n]!;
    const ay = a[1] - oy;
    const by = b[1] - oy;
    if (ay > y !== by > y) xs.push(a[0] - ox + ((y - ay) / (by - ay)) * (b[0] - a[0]));
  }
  return xs.sort((p, q) => p - q);
}

/** 格子の中心 x0 + (i + 0.5)·dx(i = 0..nx−1)のうち [lo, hi) に入る数。 */
function centersIn(lo: number, hi: number, dx: number, nx: number): number {
  const first = Math.max(0, Math.ceil(lo / dx - 0.5));
  const last = Math.min(nx - 1, Math.ceil(hi / dx - 0.5) - 1);
  return Math.max(0, last - first + 1);
}

/**
 * 2 つの輪郭の重なりの面積。外接矩形の共通部分に格子を張り、格子の中心が両方の内(偶奇の判定)にある格子の面積を足す。
 * 誤差は格子の一辺 × 周の長さ程度。行ごとに辺との交わりの区間を重ねて数える。
 */
export function polygonOverlapArea(a: readonly Vec2Tuple[], b: readonly Vec2Tuple[]): number {
  const ba = boxOf(a, 0, 0);
  const bb = boxOf(b, 0, 0);
  const x0 = Math.max(ba.min[0], bb.min[0]);
  const y0 = Math.max(ba.min[1], bb.min[1]);
  const x1 = Math.min(ba.max[0], bb.max[0]);
  const y1 = Math.min(ba.max[1], bb.max[1]);
  const w = x1 - x0;
  const h = y1 - y0;
  if (!(w > EPS) || !(h > EPS)) return 0;
  const cell = Math.max(OVERLAP_GRID.minCell, Math.sqrt((w * h) / OVERLAP_GRID.maxCells));
  const nx = Math.max(1, Math.round(w / cell));
  const ny = Math.max(1, Math.round(h / cell));
  const dx = w / nx;
  const dy = h / ny;
  let cells = 0;
  for (let j = 0; j < ny; j++) {
    const y = (j + 0.5) * dy;
    const xa = crossings(a, x0, y0, y);
    const xb = crossings(b, x0, y0, y);
    // 2 つの区間の列の共通部分。
    let i = 0;
    let k = 0;
    while (i + 1 < xa.length && k + 1 < xb.length) {
      const lo = Math.max(xa[i]!, xb[k]!);
      const hi = Math.min(xa[i + 1]!, xb[k + 1]!);
      if (hi > lo) cells += centersIn(lo, hi, dx, nx);
      if (xa[i + 1]! < xb[k + 1]!) i += 2;
      else k += 2;
    }
  }
  return cells * dx * dy;
}
