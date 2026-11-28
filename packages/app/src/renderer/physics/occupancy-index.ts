// 占有の索引の形と問い合わせ(詳細設計 §65.3)。three も Angular も知らない。
// 座標 I は原点 o = クロップの箱の中心(サイト座標)、軸はサイトの軸のまま(箱の yaw で回さない)。代表点は o からの相対の単精度で持つ。
// 方式 kind で中身が分かれる。points はセルの番号順に並べた代表点 positions とセルごとの始まり cellStart(セルの数 + 1)、
// bitmap は占有のあるセルだけが持つ (cell / v)³ ビットのブロック bits と、セルからブロックを引く cellBlock(無いセルは −1)。セルの番号はどちらも x が最も速く回る。
// 読む側(contact・sweep・drop)は forEachPointInBox・columnTop・rangeOutwardNormal だけを使い、方式を知らない(§65.3.2)。
import type { CropBox } from '../../shared/crop.ts';
import type { PhysicsIndexMode } from '../../shared/model-physics.ts';
import type { Box3, Vec3 } from '../../shared/node-box.ts';
import { PHYSICS_CELLS_MAX, PHYSICS_CELL_M } from './physics-constants.ts';

/** 粗いセルの格子(I)。 */
export interface IndexGrid {
  /** 格子の原点(I。範囲の外接箱の最小の角)。 */
  readonly min: Vec3;
  /** セルの一辺(m)。 */
  readonly cell: number;
  readonly nx: number;
  readonly ny: number;
  readonly nz: number;
}

/** 両方式に共通の項目(詳細設計 §65.3.1)。 */
interface OccupancyIndexBase {
  /** 原点 o(サイト座標)= 箱の中心。 */
  readonly origin: Vec3;
  /** 索引を作った箱(広げない)。 */
  readonly box: CropBox;
  /** 箱の外へ広げた幅(m)。 */
  readonly margin: number;
  readonly grid: IndexGrid;
  /** ボクセルの数(points は代表点の数、bitmap は立っているビットの数)。 */
  readonly count: number;
  /** 構築で読めなかったノードの数。 */
  readonly unreadable: number;
}

/** 代表点の索引。 */
export interface PointsIndex extends OccupancyIndexBase {
  readonly kind: 'points';
  /** セル c の点は cellStart[c] から cellStart[c+1] の手前まで。 */
  readonly cellStart: Uint32Array;
  /** 3 × 点の数(I)。 */
  readonly positions: Float32Array;
}

/** ビットマップの索引。セルの一辺は v の整数倍(m = cell / v)。 */
export interface BitmapIndex extends OccupancyIndexBase {
  readonly kind: 'bitmap';
  /** ボクセルの大きさ v(m)。 */
  readonly voxel: number;
  /** セル c のブロックの番号(占有の無いセルは −1)。 */
  readonly cellBlock: Int32Array;
  /** ブロックの数 × w 語。ブロック b は語 b × w から。セルの中のボクセル q = a + m × (b' + m × c') のビットは語 q >>> 5 の位 q & 31。 */
  readonly bits: Uint32Array;
}

/** 占有の索引(詳細設計 §65.3.1)。 */
export type OccupancyIndex = PointsIndex | BitmapIndex;

/** ボクセルの数(区画・統計が読む唯一の方式の口)。 */
export const indexCount = (index: OccupancyIndex): number => index.count;

/** 浮動小数の割り算が整数を越える分を落とす幅(0.25 / 0.01 = 25.000000000000004)。 */
const DIVIDE_EPS = 1e-9;

/** 方式ごとのセルの一辺(§65.3.1)。points は PHYSICS_CELL_M、bitmap は PHYSICS_CELL_M 以上の最小の v の整数倍。 */
export function indexCellSize(mode: PhysicsIndexMode, voxel: number, base: number = PHYSICS_CELL_M): number {
  return mode === 'points' ? base : voxel * Math.ceil(base / voxel - DIVIDE_EPS);
}

/** セルの一辺の中のボクセルの数 m(cell / v が整数でなければ null)。 */
export function voxelsPerCell(cell: number, voxel: number): number | null {
  const r = cell / voxel;
  const m = Math.round(r);
  return m >= 1 && Math.abs(r - m) <= DIVIDE_EPS ? m : null;
}

/** 範囲の外接箱を格子の原点から覆う各軸のボクセルの数(幅 / v の割り算は 1e-9 を引いてから切り上げる。1 未満は 1。§65.4.1)。 */
export function rangeVoxels(range: Box3, voxel: number): Vec3 {
  const n = (a: number): number => Math.max(1, Math.ceil((range.max[a]! - range.min[a]!) / voxel - DIVIDE_EPS));
  return [n(0), n(1), n(2)];
}

/** 1 ブロックの語数 w = ceil(m³ / 32)。 */
export const blockWords = (m: number): number => Math.ceil((m * m * m) / 32);

/** 箱を margin だけ広げた有向の箱の、I での外接箱(詳細設計 §65.3.1 の範囲)。 */
export function indexRange(box: CropBox, margin: number): Box3 {
  const hx = box.size[0] / 2 + margin;
  const hy = box.size[1] / 2 + margin;
  const hz = box.size[2] / 2 + margin;
  const c = Math.abs(Math.cos(box.yaw));
  const s = Math.abs(Math.sin(box.yaw));
  const ex = c * hx + s * hy;
  const ey = s * hx + c * hy;
  return { min: [-ex, -ey, -hz], max: [ex, ey, hz] };
}

/** I の点が、箱を margin だけ広げた有向の箱の中(境を含む)か。 */
export function insideOrientedBox(box: CropBox, margin: number, x: number, y: number, z: number): boolean {
  const c = Math.cos(box.yaw);
  const s = Math.sin(box.yaw);
  // 箱の局所 = R(−yaw) · I
  const lx = c * x + s * y;
  const ly = -s * x + c * y;
  return Math.abs(lx) <= box.size[0] / 2 + margin && Math.abs(ly) <= box.size[1] / 2 + margin && Math.abs(z) <= box.size[2] / 2 + margin;
}

/**
 * 外接箱が範囲から出ている面の外向きの法線(詳細設計 §65.9 の箱の縁の法線)。I の外接箱 b の 8 隅を箱の局所へ移し、margin だけ広げた有向の箱のどの面の外へ出ているかを見て、出ている面の外向きの法線を平均し、水平にして正規化する。
 * どの面からも出ていない・出ているのが上下の面だけで水平の長さが取れないときは null。
 */
export function rangeOutwardNormal(index: OccupancyIndex, b: Box3): Vec3 | null {
  const { box, margin } = index;
  const c = Math.cos(box.yaw);
  const s = Math.sin(box.yaw);
  const hx = box.size[0] / 2 + margin;
  const hy = box.size[1] / 2 + margin;
  // 出ている面の印(局所の x・y の ±)。上下の面は水平の成分を持たないので見ない。
  let px = false;
  let nx = false;
  let py = false;
  let ny = false;
  for (let k = 0; k < 4; k++) {
    const x = k & 2 ? b.max[0] : b.min[0];
    const y = k & 1 ? b.max[1] : b.min[1];
    // 箱の局所 = R(−yaw) · I(insideOrientedBox と同じ)
    const lx = c * x + s * y;
    const ly = -s * x + c * y;
    px ||= lx > hx;
    nx ||= lx < -hx;
    py ||= ly > hy;
    ny ||= ly < -hy;
  }
  // 局所の +x の外向きは I で (cos, sin)、+y は (−sin, cos)。
  const ax = (px ? 1 : 0) - (nx ? 1 : 0);
  const ay = (py ? 1 : 0) - (ny ? 1 : 0);
  const vx = c * ax - s * ay;
  const vy = s * ax + c * ay;
  const len = Math.hypot(vx, vy);
  return len > 0 ? [vx / len, vy / len, 0] : null;
}

/** 範囲を一辺 cell の格子で切る。セルの数が上限を超えるときはセルの一辺を倍にしていく。 */
export function indexGrid(range: Box3, cell: number, cellsMax: number = PHYSICS_CELLS_MAX): IndexGrid {
  let c = cell;
  for (;;) {
    const n = [0, 1, 2].map((a) => Math.max(1, Math.ceil((range.max[a]! - range.min[a]!) / c)));
    if (n[0]! * n[1]! * n[2]! <= cellsMax) return { min: range.min, cell: c, nx: n[0]!, ny: n[1]!, nz: n[2]! };
    c *= 2;
  }
}

const clampCell = (v: number, n: number): number => (v < 0 ? 0 : v >= n ? n - 1 : v);

/** I の値の、その軸のセルの番号(格子の外は端へ寄せる)。 */
function cellOf(grid: IndexGrid, axis: number, v: number): number {
  const n = axis === 0 ? grid.nx : axis === 1 ? grid.ny : grid.nz;
  return clampCell(Math.floor((v - grid.min[axis]!) / grid.cell), n);
}

/** I の点のセルの番号(x が最も速く回る)。 */
export function cellIndex(grid: IndexGrid, x: number, y: number, z: number): number {
  return cellOf(grid, 0, x) + grid.nx * (cellOf(grid, 1, y) + grid.ny * cellOf(grid, 2, z));
}

/** 格子と I の箱の重なり(セルの番号の範囲)。重ならなければ null。 */
function cellRange(grid: IndexGrid, box: Box3): { readonly lo: Vec3; readonly hi: Vec3 } | null {
  const n = [grid.nx, grid.ny, grid.nz];
  for (let a = 0; a < 3; a++) {
    if (box.max[a]! < grid.min[a]! || box.min[a]! > grid.min[a]! + n[a]! * grid.cell) return null;
  }
  return { lo: [cellOf(grid, 0, box.min[0]), cellOf(grid, 1, box.min[1]), cellOf(grid, 2, box.min[2])], hi: [cellOf(grid, 0, box.max[0]), cellOf(grid, 1, box.max[1]), cellOf(grid, 2, box.max[2])] };
}

/** 走査の受け手。h はボクセルの半幅(points は 0、bitmap は v/2)。偽を返したら止める。 */
export type IndexVisit = (x: number, y: number, z: number, h: number) => boolean;

/**
 * 箱の中の点の走査(詳細設計 §65.3.2)。I の軸に沿った箱(境を含む)について、points は箱に入る代表点ごとに、bitmap は包む球の外接箱(中心 ± h√3)が重なるボクセルの中心ごとに visit を呼ぶ。
 * visit が偽を返したら止め、偽を返す(最後まで回れば真)。
 */
export function forEachPointInBox(index: OccupancyIndex, box: Box3, visit: IndexVisit): boolean {
  return index.kind === 'points' ? pointsInBox(index, box, visit) : bitmapInBox(index, box, visit);
}

function pointsInBox(index: PointsIndex, box: Box3, visit: IndexVisit): boolean {
  const r = cellRange(index.grid, box);
  if (r === null) return true;
  const { nx, ny } = index.grid;
  const p = index.positions;
  const cs = index.cellStart;
  // 代表点は単精度なので、境は単精度へ丸めて比べる(境ちょうどの点を含める)。
  const [x0, y0, z0] = box.min.map(Math.fround) as [number, number, number];
  const [x1, y1, z1] = box.max.map(Math.fround) as [number, number, number];
  for (let k = r.lo[2]; k <= r.hi[2]; k++) {
    for (let j = r.lo[1]; j <= r.hi[1]; j++) {
      for (let i = r.lo[0]; i <= r.hi[0]; i++) {
        const c = i + nx * (j + ny * k);
        for (let q = cs[c]!; q < cs[c + 1]!; q++) {
          const x = p[q * 3]!;
          const y = p[q * 3 + 1]!;
          const z = p[q * 3 + 2]!;
          if (x < x0 || x > x1 || y < y0 || y > y1 || z < z0 || z > z1) continue;
          if (!visit(x, y, z, 0)) return false;
        }
      }
    }
  }
  return true;
}

/**
 * 柱の最も高い点(詳細設計 §65.3.2)。xy の矩形(境を含む)の柱の中で zTop より下の最も高い支持の z。無ければ null。
 * points は z < zTop の最も高い代表点の z、bitmap は xy の箱が矩形と重なり球の頂(中心 + h√3)< zTop のボクセルの最も高い球の頂。
 * z の上から順にセルの段を辿り、見つかった段で止める(上の段の点は下の段のどの点より高い)。
 */
export function columnTop(index: OccupancyIndex, minX: number, minY: number, maxX: number, maxY: number, zTop: number): number | null {
  return index.kind === 'points' ? pointsColumnTop(index, minX, minY, maxX, maxY, zTop) : bitmapColumnTop(index, minX, minY, maxX, maxY, zTop);
}

function pointsColumnTop(index: PointsIndex, minX: number, minY: number, maxX: number, maxY: number, zTop: number): number | null {
  const g = index.grid;
  if (zTop <= g.min[2]) return null;
  const r = cellRange(g, { min: [minX, minY, g.min[2]], max: [maxX, maxY, zTop] });
  if (r === null) return null;
  const p = index.positions;
  const cs = index.cellStart;
  // 単精度の代表点と比べるので、上限と矩形も単精度へ丸める。
  const top = Math.fround(zTop);
  const [rx0, ry0, rx1, ry1] = [minX, minY, maxX, maxY].map(Math.fround) as [number, number, number, number];
  for (let k = r.hi[2]; k >= r.lo[2]; k--) {
    let best = -Infinity;
    for (let j = r.lo[1]; j <= r.hi[1]; j++) {
      for (let i = r.lo[0]; i <= r.hi[0]; i++) {
        const c = i + g.nx * (j + g.ny * k);
        for (let q = cs[c]!; q < cs[c + 1]!; q++) {
          const z = p[q * 3 + 2]!;
          if (z >= top || z <= best) continue;
          const x = p[q * 3]!;
          const y = p[q * 3 + 1]!;
          if (x < rx0 || x > rx1 || y < ry0 || y > ry1) continue;
          best = z;
        }
      }
    }
    if (best > -Infinity) return best;
  }
  return null;
}

/** bitmap の重なりの境の許し(m)。中心は倍精度の積和なので、境ちょうどに接するボクセルが丸めで外れないよう、重なる側へだけ広げる(拾いすぎは手前に止まる側)。 */
const BITMAP_BOUND_EPS = 1e-9;

/** ビットマップのセルの中を辿る値(m・w・半幅)。 */
interface BitmapShape {
  readonly m: number;
  readonly w: number;
  readonly h: number;
}

function bitmapShape(index: BitmapIndex): BitmapShape {
  // 構築と復号が cell / v の整数を確かめているので、ここでは丸めるだけ。
  const m = Math.round(index.grid.cell / index.voxel);
  return { m, w: blockWords(m), h: index.voxel / 2 };
}

/**
 * セル (i, j, k) の立っているビットのボクセルの中心ごとに each を呼ぶ(語は 0 でないものだけ読む)。each が偽を返したら止め、偽を返す。
 * 中心は格子の原点・セルの番号・ボクセルの番号から倍精度で出す。
 */
function forEachVoxelInCell(index: BitmapIndex, sh: BitmapShape, i: number, j: number, k: number, each: (x: number, y: number, z: number) => boolean): boolean {
  const g = index.grid;
  const block = index.cellBlock[i + g.nx * (j + g.ny * k)]!;
  if (block < 0) return true;
  const { m, w } = sh;
  const v = index.voxel;
  const bits = index.bits;
  const base = block * w;
  for (let t = 0; t < w; t++) {
    let word = bits[base + t]!;
    while (word !== 0) {
      const bit = 31 - Math.clz32(word & -word);
      word = (word & (word - 1)) >>> 0;
      const q = t * 32 + bit;
      const a = q % m;
      const rest = (q - a) / m;
      const b = rest % m;
      const c = (rest - b) / m;
      const x = g.min[0] + (i * m + a + 0.5) * v;
      const y = g.min[1] + (j * m + b + 0.5) * v;
      const z = g.min[2] + (k * m + c + 0.5) * v;
      if (!each(x, y, z)) return false;
    }
  }
  return true;
}

function bitmapInBox(index: BitmapIndex, box: Box3, visit: IndexVisit): boolean {
  const sh = bitmapShape(index);
  const h = sh.h;
  // 当たりの距離(contact.ts)はボクセルを包む球(半径 h√3)で見るので、球の外接箱(中心 ± h√3)が問いの箱と重なるものを拾う。
  // 箱(中心 ± h)で絞ると、球はクリアランスの中なのに箱は重ならないボクセルを落とし、接地の位置から h(√3 − 1) 沈めるまで当たりにならない。セルの範囲も h√3 だけ広げて求める。
  const reach = h * Math.sqrt(3);
  const r = cellRange(index.grid, { min: [box.min[0] - reach, box.min[1] - reach, box.min[2] - reach], max: [box.max[0] + reach, box.max[1] + reach, box.max[2] + reach] });
  if (r === null) return true;
  const e = reach + BITMAP_BOUND_EPS;
  const [x0, y0, z0] = box.min;
  const [x1, y1, z1] = box.max;
  const each = (x: number, y: number, z: number): boolean => {
    if (x + e < x0 || x - e > x1 || y + e < y0 || y - e > y1 || z + e < z0 || z - e > z1) return true;
    return visit(x, y, z, h);
  };
  for (let k = r.lo[2]; k <= r.hi[2]; k++) {
    for (let j = r.lo[1]; j <= r.hi[1]; j++) {
      for (let i = r.lo[0]; i <= r.hi[0]; i++) {
        if (!forEachVoxelInCell(index, sh, i, j, k, each)) return false;
      }
    }
  }
  return true;
}

function bitmapColumnTop(index: BitmapIndex, minX: number, minY: number, maxX: number, maxY: number, zTop: number): number | null {
  const g = index.grid;
  if (zTop <= g.min[2]) return null;
  const sh = bitmapShape(index);
  const h = sh.h;
  // 当たりの距離(contact.ts)がボクセルを包む球(半径 h√3)で見るので、支持も球の頂に置く。頂に底を置けば接地した位置の距離がちょうどクリアランスになり当たりにならない(§65.3.2)。
  const lift = h * Math.sqrt(3);
  const e = h + BITMAP_BOUND_EPS;
  const r = cellRange(g, { min: [minX - h, minY - h, g.min[2]], max: [maxX + h, maxY + h, zTop] });
  if (r === null) return null;
  for (let k = r.hi[2]; k >= r.lo[2]; k--) {
    let best = -Infinity;
    const each = (x: number, y: number, z: number): boolean => {
      const top = z + lift;
      // 床はボクセルの中のどこかにあるので、球の頂に置けば沈まない。
      if (top >= zTop || top <= best || x + e < minX || x - e > maxX || y + e < minY || y - e > maxY) return true;
      best = top;
      return true;
    };
    for (let j = r.lo[1]; j <= r.hi[1]; j++) {
      for (let i = r.lo[0]; i <= r.hi[0]; i++) forEachVoxelInCell(index, sh, i, j, k, each);
    }
    if (best > -Infinity) return best;
  }
  return null;
}

/** 代表点(I の 3 × n)をセルの番号で数え上げの並べ替えをして索引の配列にする(詳細設計 §65.4.2)。格子の外の点は端のセルへ寄せる。 */
export function sortIntoCells(grid: IndexGrid, points: Float32Array): { readonly cellStart: Uint32Array; readonly positions: Float32Array } {
  const cells = grid.nx * grid.ny * grid.nz;
  const n = points.length / 3;
  const cellOfPoint = new Uint32Array(n);
  const cellStart = new Uint32Array(cells + 1);
  for (let i = 0; i < n; i++) {
    const c = cellIndex(grid, points[i * 3]!, points[i * 3 + 1]!, points[i * 3 + 2]!);
    cellOfPoint[i] = c;
    cellStart[c + 1]!++;
  }
  for (let c = 0; c < cells; c++) cellStart[c + 1] = cellStart[c + 1]! + cellStart[c]!;
  const cursor = cellStart.slice(0, cells);
  const positions = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const at = cursor[cellOfPoint[i]!]!++;
    positions[at * 3] = points[i * 3]!;
    positions[at * 3 + 1] = points[i * 3 + 1]!;
    positions[at * 3 + 2] = points[i * 3 + 2]!;
  }
  return { cellStart, positions };
}
