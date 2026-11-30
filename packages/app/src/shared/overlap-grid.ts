// 点群の重なりの整理の格子(詳細設計 §74.1.1)。読み取り側とレンダラの両方が同じ式で引く。
// bundle-editor の src/shared/overlap-grid.ts から移した(型は node-box.ts の Box3・Vec3 を読む)。
import type { Box3, Vec3 } from './node-box.ts';

/** 既定の間隔(m)。 */
export const OVERLAP_BASE_INTERVAL_M = 0.05;
/** 格子の数の上限(番号 + 1 を uint32 に入れる)。 */
export const OVERLAP_MAX_CELLS = 0xffff_fffe;
/** 勝者の値 1〜255 で表せるデータセットの数の上限。 */
export const OVERLAP_MAX_DATASETS = 254;
/** 点ごとの印(1 点 1 バイトの頂点属性)。 */
export const OVERLAP_MARK = { none: 0, winner: 1, drop: 2 } as const;

/** 四角柱の中の高さを見る区間の高さ(m)。1 組 32 区間のビットで持ち、8 m で折り返す(折り返した先に勝者の点があれば近いとみなす。今より残す点が減るだけで、穴は増えない側)。 */
export const OVERLAP_HEIGHT_SLOT_M = 0.25;
/** 負けた点を消す、勝者の点までの高さの区間の数(前後それぞれ)。2 なら約 0.5 m。 */
export const OVERLAP_HEIGHT_REACH = 2;
/** 全部の区間に点があるとみなす値。 */
export const OVERLAP_HEIGHTS_ALL = 0xffff_ffff;

const nearMasks = Array.from({ length: 32 }, (_, slot) => {
  let mask = 0;
  for (let k = -OVERLAP_HEIGHT_REACH; k <= OVERLAP_HEIGHT_REACH; k++) mask |= 1 << ((slot + k) & 31);
  return mask;
});

/** サイト座標の高さの区間の番号(0〜31)。 */
export const overlapHeightSlot = (grid: OverlapGrid, z: number): number => Math.floor((z - grid.origin[2]) / OVERLAP_HEIGHT_SLOT_M) & 31;
/** 区間の番号の、近いとみなす区間のビット。 */
export const overlapNearMask = (slot: number): number => nearMasks[slot]!;

/** 四角柱の高さの範囲になる階(サイト座標。polygon が空なら xy は問わない)。 */
export interface OverlapFloor {
  readonly zMin: number;
  readonly zMax: number;
  readonly polygon: readonly (readonly [number, number])[];
}

export interface OverlapGrid {
  /** 階ごとの四角柱で数えるときの階。dims[2] は階の数で、どの階にも入らない点は格子の外(勝者を決めず全部出す)。 */
  readonly floors?: readonly OverlapFloor[];
  readonly origin: Vec3;
  /** 実際の間隔(m)。 */
  readonly interval: number;
  readonly dims: readonly [number, number, number];
}

/**
 * 箱の外接箱を覆う格子。合計が上限を超える間は間隔を 2 倍ずつ広げる。箱が無ければ null。
 * floors を渡すと、xy だけを格子に分け、z は階ごとに下から上までの四角柱にする(階が無ければ全体で 1 段)。
 */
export function planOverlapGrid(boxes: readonly Box3[], base = OVERLAP_BASE_INTERVAL_M, floors?: readonly OverlapFloor[]): OverlapGrid | null {
  if (boxes.length === 0) return null;
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const b of boxes) {
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i]!, b.min[i]!);
      max[i] = Math.max(max[i]!, b.max[i]!);
    }
  }
  const columns = floors === undefined ? undefined : floors.length > 0 ? floors : [{ zMin: -Infinity, zMax: Infinity, polygon: [] }];
  let interval = base;
  for (;;) {
    const dims = [0, 1, 2].map((i) => Math.floor((max[i]! - min[i]!) / interval) + 1) as [number, number, number];
    if (columns !== undefined) dims[2] = columns.length;
    if (dims[0] * dims[1] * dims[2] <= OVERLAP_MAX_CELLS) return { origin: min, interval, dims, ...(columns === undefined ? {} : { floors: columns }) };
    interval *= 2;
  }
}

/** xy が多角形の中か(偶奇則)。空の多角形はどこでも中。 */
function insidePolygon(polygon: OverlapFloor['polygon'], x: number, y: number): boolean {
  if (polygon.length === 0) return true;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i]!;
    const b = polygon[j]!;
    if (a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

/** 点の入る階の位置(無ければ −1)。 */
function floorOfPoint(floors: readonly OverlapFloor[], x: number, y: number, z: number): number {
  for (let i = 0; i < floors.length; i++) {
    const f = floors[i]!;
    if (z >= f.zMin && z < f.zMax && insidePolygon(f.polygon, x, y)) return i;
  }
  return -1;
}

/** サイト座標の点の格子の番号(範囲の外は −1)。 */
export function overlapCell(grid: OverlapGrid, x: number, y: number, z: number): number {
  const cx = Math.floor((x - grid.origin[0]) / grid.interval);
  const cy = Math.floor((y - grid.origin[1]) / grid.interval);
  const cz = grid.floors === undefined ? Math.floor((z - grid.origin[2]) / grid.interval) : floorOfPoint(grid.floors, x, y, z);
  const [nx, ny, nz] = grid.dims;
  if (cx < 0 || cy < 0 || cz < 0 || cx >= nx || cy >= ny || cz >= nz) return -1;
  return cx + cy * nx + cz * nx * ny;
}

/** 2 つの格子が同じか。 */
export function sameOverlapGrid(a: OverlapGrid, b: OverlapGrid): boolean {
  return a.interval === b.interval && [0, 1, 2].every((i) => a.origin[i] === b.origin[i] && a.dims[i] === b.dims[i]);
}

/** 間隔を 2 倍にした格子(原点は同じ。読み取り側のメモリが足りないとき)。 */
export function widenOverlapGrid(grid: OverlapGrid): OverlapGrid {
  const [nx, ny, nz] = grid.dims;
  return { ...grid, interval: grid.interval * 2, dims: [Math.ceil(nx / 2), Math.ceil(ny / 2), grid.floors === undefined ? Math.ceil(nz / 2) : nz] };
}

/** grid の格子の番号 → widenOverlapGrid(grid) の格子の番号。 */
export function widenedCell(grid: OverlapGrid, cell: number): number {
  const [nx, ny] = grid.dims;
  const z = Math.floor(cell / (nx * ny));
  const rest = cell - z * nx * ny;
  const y = Math.floor(rest / nx);
  const x = rest - y * nx;
  const wx = Math.ceil(nx / 2);
  const wy = Math.ceil(ny / 2);
  return (x >> 1) + (y >> 1) * wx + (grid.floors === undefined ? Math.floor(z / 2) : z) * wx * wy;
}
