// 占有の索引の形と問い合わせ(詳細設計 §65.3)。three も Angular も知らない。
// 座標 I は原点 o = クロップの箱の中心(サイト座標)、軸はサイトの軸のまま(箱の yaw で回さない)。代表点は o からの相対の単精度で持つ。
// 中身はセルの番号順に並べた代表点 positions と、セルごとの始まり cellStart(セルの数 + 1)。セルの番号は x が最も速く回る。
import type { CropBox } from '../../shared/crop.ts';
import type { Box3, Vec3 } from '../../shared/node-box.ts';
import { PHYSICS_CELLS_MAX } from './physics-constants.ts';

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

/** 占有の索引(詳細設計 §65.3.1)。 */
export interface OccupancyIndex {
  /** 原点 o(サイト座標)= 箱の中心。 */
  readonly origin: Vec3;
  /** 索引を作った箱(広げない)。 */
  readonly box: CropBox;
  /** 箱の外へ広げた幅(m)。 */
  readonly margin: number;
  readonly grid: IndexGrid;
  /** セル c の点は cellStart[c] から cellStart[c+1] の手前まで。 */
  readonly cellStart: Uint32Array;
  /** 3 × 点の数(I)。 */
  readonly positions: Float32Array;
  /** 構築で読めなかったノードの数。 */
  readonly unreadable: number;
}

/** 代表点の数。 */
export const indexPointCount = (index: OccupancyIndex): number => index.positions.length / 3;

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

/**
 * 箱の中の点の走査(詳細設計 §65.3.2)。I の軸に沿った箱(境を含む)に入る代表点ごとに visit を呼ぶ。visit が偽を返したら止め、偽を返す(最後まで回れば真)。
 */
export function forEachPointInBox(index: OccupancyIndex, box: Box3, visit: (x: number, y: number, z: number) => boolean): boolean {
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
          if (!visit(x, y, z)) return false;
        }
      }
    }
  }
  return true;
}

/**
 * 柱の最も高い点(詳細設計 §65.3.2)。xy の矩形(境を含む)の柱の中で z < zTop の最も高い代表点の z。無ければ null。
 * z の上から順にセルの段を辿り、見つかった段で止める(上の段の点は下の段のどの点より高い)。
 */
export function columnTop(index: OccupancyIndex, minX: number, minY: number, maxX: number, maxY: number, zTop: number): number | null {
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
