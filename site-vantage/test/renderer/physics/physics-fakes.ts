// 簡易物理の単体試験の共通の偽物(詳細設計 §65.19)。解析式の偽の ShapePort(箱・箱の組み合わせ)と、手で並べた代表点の索引。
// 共通の場面(単体試験仕様 test-unit/model-physics.yml の冒頭): クロップの箱は中心 (0, 0, 1)・3 辺 [10, 10, 4]・yaw 0、v 0.05・クリアランス 0.02・stepHeight 0.10・bottomSpacing 0.05・supportRatio 0.30。
// 索引の座標 I はサイト − (0, 0, 1)。試験の入力と期待はサイト座標で書き、site()・toI() で移す。
import type { CropBox } from '../../../src/shared/crop.ts';
import type { Box3, Vec3 } from '../../../src/shared/node-box.ts';
import type { ContactModel, Quat, ShapePort, ShapePose } from '../../../src/renderer/physics/contact.ts';
import type { SweepSettings } from '../../../src/renderer/physics/sweep.ts';
import { type BitmapIndex, type OccupancyIndex, indexGrid, indexRange, sortIntoCells } from '../../../src/renderer/physics/occupancy-index.ts';
import { PHYSICS_CELL_M, PHYSICS_INDEX_MARGIN_M } from '../../../src/renderer/physics/physics-constants.ts';

export const BOX: CropBox = { center: [0, 0, 1], size: [10, 10, 4], yaw: 0 };
export const O: Vec3 = BOX.center;
export const ID: Quat = [0, 0, 0, 1];
export const Z90: Quat = [0, 0, Math.SQRT1_2, Math.SQRT1_2];

/** サイト → I。 */
export const toI = (p: Vec3): Vec3 => [p[0] - O[0], p[1] - O[1], p[2] - O[2]];
/** I → サイト。 */
export const site = (p: Vec3): Vec3 => [p[0] + O[0], p[1] + O[1], p[2] + O[2]];

export const SETTINGS: SweepSettings = {
  voxel: 0.05,
  clearance: 0.02,
  stepHeight: 0.1,
  supportRatio: 0.3,
  fallback: 'boxBottom',
  stack: true,
  slide: true,
  direction: 'down',
  outside: 'stop',
  targets: { cloud: true, models: true },
};

/** サイト座標の点の列から索引を作る(共通の箱。box を渡せば別の箱)。 */
export function makeIndex(points: readonly Vec3[], box: CropBox = BOX): OccupancyIndex {
  const grid = indexGrid(indexRange(box, PHYSICS_INDEX_MARGIN_M), PHYSICS_CELL_M);
  const flat = new Float32Array(points.length * 3);
  points.forEach((p, i) => flat.set([p[0] - box.center[0], p[1] - box.center[1], p[2] - box.center[2]], i * 3));
  const sorted = sortIntoCells(grid, flat);
  return { kind: 'points', origin: box.center, box, margin: PHYSICS_INDEX_MARGIN_M, grid, count: points.length, cellStart: sorted.cellStart, positions: sorted.positions, unreadable: 0 };
}

/** 矩形 [x0, x1] × [y0, y1] の高さ z に間隔 step で並べた点(サイト座標)。 */
export function plane(x0: number, x1: number, y0: number, y1: number, z: number, step = 0.05): Vec3[] {
  const out: Vec3[] = [];
  for (let x = x0; x <= x1 + 1e-9; x += step) for (let y = y0; y <= y1 + 1e-9; y += step) out.push([Math.round(x * 1e6) / 1e6, Math.round(y * 1e6) / 1e6, z]);
  return out;
}

/** x = x0 の縦の壁の点(y・z の範囲)。 */
export function wallX(x0: number, y0: number, y1: number, z0: number, z1: number, step = 0.05): Vec3[] {
  const out: Vec3[] = [];
  for (let y = y0; y <= y1 + 1e-9; y += step) for (let z = z0; z <= z1 + 1e-9; z += step) out.push([x0, Math.round(y * 1e6) / 1e6, Math.round(z * 1e6) / 1e6]);
  return out;
}

/** y = y0 の縦の壁の点。 */
export function wallY(y0: number, x0: number, x1: number, z0: number, z1: number, step = 0.05): Vec3[] {
  return wallX(0, x0, x1, z0, z1, step).map((p) => [p[1], y0, p[2]] as Vec3);
}

/** 床(z = 0 の面。共通の場面より狭く x・y [−3, 3])。 */
export const FLOOR: readonly Vec3[] = plane(-3, 3, -3, 3, 0);

function rotate(q: Quat, p: Vec3): Vec3 {
  const [x, y, z, w] = q;
  const [px, py, pz] = p;
  const ix = w * px + y * pz - z * py;
  const iy = w * py + z * px - x * pz;
  const iz = w * pz + x * py - y * px;
  const iw = -x * px - y * py - z * pz;
  return [ix * w + iw * -x + iy * -z - iz * -y, iy * w + iw * -y + iz * -x - ix * -z, iz * w + iw * -z + ix * -y - iy * -x];
}
const inverse = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]];
const toLocal = (pose: ShapePose, p: Vec3): Vec3 => rotate(inverse(pose.quaternion), [p[0] - pose.position[0], p[1] - pose.position[1], p[2] - pose.position[2]]);
const toWorld = (pose: ShapePose, p: Vec3): Vec3 => {
  const r = rotate(pose.quaternion, p);
  return [r[0] + pose.position[0], r[1] + pose.position[1], r[2] + pose.position[2]];
};

/** 箱 1 つの表面への最短の点(形の座標)。 */
function closestOnBox(b: Box3, p: Vec3): Vec3 {
  const inside = [0, 1, 2].every((a) => p[a]! >= b.min[a]! && p[a]! <= b.max[a]!);
  if (!inside) return [0, 1, 2].map((a) => Math.min(Math.max(p[a]!, b.min[a]!), b.max[a]!)) as unknown as Vec3;
  let best: Vec3 = p;
  let d = Infinity;
  for (let a = 0; a < 3; a++) {
    for (const v of [b.min[a]!, b.max[a]!]) {
      if (Math.abs(p[a]! - v) < d) {
        d = Math.abs(p[a]! - v);
        const q = [p[0], p[1], p[2]];
        q[a] = v;
        best = q as unknown as Vec3;
      }
    }
  }
  return best;
}

/** 呼ばれた問い合わせを数える偽の形(箱の組み合わせ。回転は z 軸の周りだけを正しく扱う)。 */
export class FakeShape implements ShapePort {
  readonly parts: readonly Box3[];
  calls = { closest: 0, down: 0, up: 0, intersects: 0 };
  /** 交差の答えを固定する(null なら外接箱の重なり)。 */
  intersectAnswer: boolean | null = null;

  constructor(parts: readonly Box3[]) {
    this.parts = parts;
  }

  closestPoint(pose: ShapePose, p: Vec3, maxDistance: number): { readonly point: Vec3; readonly distance: number } | null {
    this.calls.closest++;
    const l = toLocal(pose, p);
    let best: { point: Vec3; distance: number } | null = null;
    for (const b of this.parts) {
      const c = closestOnBox(b, l);
      const d = Math.hypot(c[0] - l[0], c[1] - l[1], c[2] - l[2]);
      if (best === null || d < best.distance) best = { point: c, distance: d };
    }
    if (best === null || best.distance > maxDistance) return null;
    return { point: toWorld(pose, best.point), distance: best.distance };
  }

  raycastDown(pose: ShapePose, from: Vec3): number | null {
    this.calls.down++;
    const l = toLocal(pose, from);
    let best: number | null = null;
    for (const b of this.parts) {
      if (l[0] < b.min[0] || l[0] > b.max[0] || l[1] < b.min[1] || l[1] > b.max[1]) continue;
      const z = l[2] >= b.max[2] ? b.max[2] : l[2] > b.min[2] ? b.min[2] : null;
      if (z !== null && (best === null || z > best)) best = z;
    }
    return best === null ? null : best + pose.position[2];
  }

  raycastUp(pose: ShapePose, from: Vec3): number | null {
    this.calls.up++;
    const l = toLocal(pose, from);
    let best: number | null = null;
    for (const b of this.parts) {
      if (l[0] < b.min[0] || l[0] > b.max[0] || l[1] < b.min[1] || l[1] > b.max[1]) continue;
      const z = l[2] <= b.min[2] ? b.min[2] : l[2] < b.max[2] ? b.max[2] : null;
      if (z !== null && (best === null || z < best)) best = z;
    }
    return best === null ? null : best + pose.position[2];
  }

  intersects(pose: ShapePose, other: ShapePort, otherPose: ShapePose): boolean {
    this.calls.intersects++;
    if (this.intersectAnswer !== null) return this.intersectAnswer;
    const a = this.bounds(pose);
    const b = other.bounds(otherPose);
    return [0, 1, 2].every((i) => a.min[i]! < b.max[i]! && b.min[i]! < a.max[i]!);
  }

  support(pose: ShapePose, dir: Vec3): number {
    let best = -Infinity;
    for (const b of this.parts) {
      for (let c = 0; c < 8; c++) {
        const p = rotate(pose.quaternion, [c & 4 ? b.max[0] : b.min[0], c & 2 ? b.max[1] : b.min[1], c & 1 ? b.max[2] : b.min[2]]);
        best = Math.max(best, p[0] * dir[0] + p[1] * dir[1] + p[2] * dir[2]);
      }
    }
    return best;
  }

  bounds(pose: ShapePose): Box3 {
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (const b of this.parts) {
      for (let c = 0; c < 8; c++) {
        const p = toWorld(pose, [c & 4 ? b.max[0] : b.min[0], c & 2 ? b.max[1] : b.min[1], c & 1 ? b.max[2] : b.min[2]]);
        for (let a = 0; a < 3; a++) {
          min[a] = Math.min(min[a]!, p[a]!);
          max[a] = Math.max(max[a]!, p[a]!);
        }
      }
    }
    return { min: min as unknown as Vec3, max: max as unknown as Vec3 };
  }
}

/** モデル M: x・y [−0.25, 0.25]・z [0, 0.5] の箱(原点は底面の中心)。 */
export const modelM = (): FakeShape => new FakeShape([{ min: [-0.25, -0.25, 0], max: [0.25, 0.25, 0.5] }]);

/**
 * 任意の回転を正しく扱う 1 つの箱の形(真上・真下のレイを箱の局所座標の板で切る)。FakeShape のレイは z 軸の周りの回転しか扱わないので、傾けた姿勢の試験はこれを使う。
 */
export class TiltedBox extends FakeShape {
  constructor(box: Box3) {
    super([box]);
  }

  #ray(pose: ShapePose, from: Vec3, dz: 1 | -1): number | null {
    const b = this.parts[0]!;
    const o = toLocal(pose, from);
    const d = rotate(inverse(pose.quaternion), [0, 0, dz]);
    let t0 = 0;
    let t1 = Infinity;
    for (let a = 0; a < 3; a++) {
      if (Math.abs(d[a]!) < 1e-15) {
        if (o[a]! < b.min[a]! || o[a]! > b.max[a]!) return null;
        continue;
      }
      const ta = (b.min[a]! - o[a]!) / d[a]!;
      const tb = (b.max[a]! - o[a]!) / d[a]!;
      t0 = Math.max(t0, Math.min(ta, tb));
      t1 = Math.min(t1, Math.max(ta, tb));
    }
    if (t0 > t1) return null;
    return from[2] + dz * t0;
  }

  override raycastUp(pose: ShapePose, from: Vec3): number | null {
    this.calls.up++;
    return this.#ray(pose, from, 1);
  }

  override raycastDown(pose: ShapePose, from: Vec3): number | null {
    this.calls.down++;
    return this.#ray(pose, from, -1);
  }
}

/** X まわりに deg 度回す四元数。 */
export const aboutX = (deg: number): Quat => [Math.sin((deg * Math.PI) / 360), 0, 0, Math.cos((deg * Math.PI) / 360)];

/** 机: 天板 [−0.5, 0.5]² の z 0.7〜0.75、4 隅に 0.1 × 0.1 の脚(底 legBottoms[i])。 */
export function table(legBottoms: readonly number[] = [0, 0, 0, 0], hole = false): FakeShape {
  const top: Box3[] = hole
    ? [
        { min: [-0.5, -0.5, 0.7], max: [-0.1, 0.5, 0.75] },
        { min: [0.1, -0.5, 0.7], max: [0.5, 0.5, 0.75] },
        { min: [-0.1, -0.5, 0.7], max: [0.1, -0.1, 0.75] },
        { min: [-0.1, 0.1, 0.7], max: [0.1, 0.5, 0.75] },
      ]
    : [{ min: [-0.5, -0.5, 0.7], max: [0.5, 0.5, 0.75] }];
  const corners: [number, number][] = [[-0.5, -0.5], [0.4, -0.5], [-0.5, 0.4], [0.4, 0.4]];
  const legs = corners.map(([x, y], i): Box3 => ({ min: [x, y, legBottoms[i]!], max: [x + 0.1, y + 0.1, 0.7] }));
  return new FakeShape([...top, ...legs]);
}

/** 相手のモデル(I の位置)。 */
export function other(id: string, shape: ShapePort | null, positionSite: Vec3, extra: Partial<ContactModel> = {}): ContactModel {
  return { id, shape, pose: { position: toI(positionSite), quaternion: ID }, visible: true, ...extra };
}

/** 共通の場面の箱で、I の点を含むボクセルを 1 つずつ立てた bitmap の索引(本体の構築を通さず手で組む)。返すのはボクセルの中心(I)も。 */
export function bitmapOf(pointsI: readonly Vec3[], voxel = 0.05): { readonly index: BitmapIndex; readonly centers: Vec3[] } {
  const base = makeIndex([]);
  const cell = 0.25;
  const grid = { ...base.grid, cell };
  const m = 5;
  const cells = grid.nx * grid.ny * grid.nz;
  const cellBlock = new Int32Array(cells).fill(-1);
  const blocks = new Map<number, number[]>();
  const centers: Vec3[] = [];
  for (const p of pointsI) {
    const g = [0, 1, 2].map((a) => Math.floor((p[a]! - grid.min[a]!) / voxel));
    const c = Math.floor(g[0]! / m) + grid.nx * (Math.floor(g[1]! / m) + grid.ny * Math.floor(g[2]! / m));
    const q = (g[0]! % m) + m * ((g[1]! % m) + m * (g[2]! % m));
    blocks.set(c, [...(blocks.get(c) ?? []), q]);
    centers.push([0, 1, 2].map((a) => grid.min[a]! + (g[a]! + 0.5) * voxel) as unknown as Vec3);
  }
  const order = [...blocks.keys()].sort((a, b) => a - b);
  const bits = new Uint32Array(order.length * 4);
  order.forEach((c, b) => {
    cellBlock[c] = b;
    for (const q of blocks.get(c)!) bits[b * 4 + (q >>> 5)]! |= 1 << (q & 31);
  });
  const index: BitmapIndex = { kind: 'bitmap', origin: base.origin, box: base.box, margin: base.margin, grid, count: pointsI.length, unreadable: 0, voxel, cellBlock, bits };
  return { index, centers };
}
