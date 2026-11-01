// 点群の重なりの整理の格子(機能設計 §2.32.1・詳細設計 §4.73)。読み取り側とレンダラの両方が同じ式で引く。
import type { Box3 } from './node-box.ts';
import type { Vec3 } from './pano-geometry.ts';

/** 既定の間隔(m)。 */
export const OVERLAP_BASE_INTERVAL_M = 0.2;
/** 3D テクスチャの 1 軸の上限。 */
export const OVERLAP_MAX_AXIS = 1024;
/** 3D テクスチャの大きさの上限(1 格子 1 バイト)。 */
export const OVERLAP_MAX_CELLS = 64_000_000;
/** テクスチャの値 1〜255 で表せるデータセットの数の上限。 */
export const OVERLAP_MAX_DATASETS = 254;

export interface OverlapGrid {
  readonly origin: Vec3;
  /** 実際の間隔(m)。 */
  readonly interval: number;
  readonly dims: readonly [number, number, number];
}

/** 箱の外接箱を覆う格子。1 軸か合計が上限を超える間は間隔を 2 倍ずつ広げる。箱が無ければ null。 */
export function planOverlapGrid(boxes: readonly Box3[], base = OVERLAP_BASE_INTERVAL_M): OverlapGrid | null {
  if (boxes.length === 0) return null;
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const b of boxes) {
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i]!, b.min[i]!);
      max[i] = Math.max(max[i]!, b.max[i]!);
    }
  }
  let interval = base;
  for (;;) {
    const dims = [0, 1, 2].map((i) => Math.floor((max[i]! - min[i]!) / interval) + 1) as [number, number, number];
    if (Math.max(...dims) <= OVERLAP_MAX_AXIS && dims[0] * dims[1] * dims[2] <= OVERLAP_MAX_CELLS) return { origin: min, interval, dims };
    interval *= 2;
  }
}

/** サイト座標の点の格子の番号(範囲の外は −1)。 */
export function overlapCell(grid: OverlapGrid, x: number, y: number, z: number): number {
  const cx = Math.floor((x - grid.origin[0]) / grid.interval);
  const cy = Math.floor((y - grid.origin[1]) / grid.interval);
  const cz = Math.floor((z - grid.origin[2]) / grid.interval);
  const [nx, ny, nz] = grid.dims;
  if (cx < 0 || cy < 0 || cz < 0 || cx >= nx || cy >= ny || cz >= nz) return -1;
  return cx + cy * nx + cz * nx * ny;
}

/** 2 つの格子が同じか。 */
export function sameOverlapGrid(a: OverlapGrid, b: OverlapGrid): boolean {
  return a.interval === b.interval && [0, 1, 2].every((i) => a.origin[i] === b.origin[i] && a.dims[i] === b.dims[i]);
}
