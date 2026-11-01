// 重なりの整理の点ごとの判定(機能設計 §2.32.4・詳細設計 §4.73)。勝者の表とデータセットごとの残す格子を引いて 1 点 1 バイトの印を作る。数えと同じ式(倍精度のサイト座標)で格子を求める。
import { OVERLAP_BLEND_M, OVERLAP_MARK, overlapCell, type OverlapGrid } from '../shared/overlap-grid.ts';
import type { WinnerTable } from './overlap-counts.ts';

/** ノードの点を判定する窓口。 */
export interface OverlapJudge {
  /** 今の勝者の表の世代。 */
  readonly generation: number;
  /** 消す相手がいる格子が無いか(点を読まずに答えられる)。 */
  readonly empty: boolean;
  marks(position: number, ints: ArrayLike<number>, scale: readonly number[], offset: readonly number[]): Uint8Array | null;
}

/** まだ勝者が無いときの窓口。 */
export const NO_OVERLAP_JUDGE: OverlapJudge = { generation: 0, empty: true, marks: () => null };

/**
 * 境目の帯の中の点を残す割合(0〜1)。帯の中では、隣の四角柱の重みが境目へ向かって 0 から 0.5 まで直線で増える。
 * x・y の重みを掛けた最大 4 本のうち、self が勝者の重みの割合を返す。勝者の表に無い隣は数えない。cell は表に載っている前提。
 */
export function overlapBlendWeight(table: Pick<WinnerTable, 'get'>, grid: OverlapGrid, self: number, x: number, y: number, cell: number): number {
  const [nx, ny] = grid.dims;
  const band = Math.min(0.5, OVERLAP_BLEND_M / grid.interval);
  const fx = (x - grid.origin[0]) / grid.interval;
  const fy = (y - grid.origin[1]) / grid.interval;
  const ix = Math.floor(fx);
  const iy = Math.floor(fy);
  const u = fx - ix;
  const v = fy - iy;
  const stepX = u < band ? -1 : u > 1 - band ? 1 : 0;
  const stepY = v < band ? -1 : v > 1 - band ? 1 : 0;
  const ax = stepX === 0 ? 0 : (band - (stepX < 0 ? u : 1 - u)) / (2 * band);
  const ay = stepY === 0 ? 0 : (band - (stepY < 0 ? v : 1 - v)) / (2 * band);
  let total = 0;
  let mine = 0;
  const add = (dx: number, dy: number, weight: number): void => {
    if (weight <= 0 || ix + dx < 0 || ix + dx >= nx || iy + dy < 0 || iy + dy >= ny) return;
    const winner = table.get(cell + dx + dy * nx);
    if (winner === 0) return;
    total += weight;
    if (winner === self) mine += weight;
  };
  add(0, 0, (1 - ax) * (1 - ay));
  add(stepX, 0, ax * (1 - ay));
  add(0, stepY, (1 - ax) * ay);
  add(stepX, stepY, ax * ay);
  return mine / total;
}

/** 点の座標から決まる 0 以上 1 未満の値(同じ点はノードの読み直しでも同じ判定になる)。 */
export function overlapPointNoise(ix: number, iy: number, iz: number): number {
  let h = Math.imul(ix, 0x9e3779b1) ^ Math.imul(iy, 0x85ebca6b) ^ Math.imul(iz, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 13), 0x297a2d39);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** 点(position のデータセットの整数の座標)ごとの印。全部 none なら null。 */
export function overlapNodeMarks(table: WinnerTable, grid: OverlapGrid, position: number, r: readonly number[], t: readonly number[], ints: ArrayLike<number>, scale: readonly number[], offset: readonly number[]): Uint8Array | null {
  if (table.size === 0) return null;
  const [sx, sy, sz] = scale as [number, number, number];
  const [ox, oy, oz] = offset as [number, number, number];
  const self = position + 1;
  const count = Math.floor(ints.length / 3);
  const marks = new Uint8Array(count);
  let any = false;
  for (let i = 0; i < count; i++) {
    const x = (ints[i * 3] as number) * sx + ox;
    const y = (ints[i * 3 + 1] as number) * sy + oy;
    const z = (ints[i * 3 + 2] as number) * sz + oz;
    const siteX = r[0]! * x + r[1]! * y + r[2]! * z + t[0]!;
    const siteY = r[3]! * x + r[4]! * y + r[5]! * z + t[1]!;
    const cell = overlapCell(grid, siteX, siteY, r[6]! * x + r[7]! * y + r[8]! * z + t[2]!);
    if (cell < 0) continue;
    const winner = table.get(cell);
    if (winner === 0) continue;
    if (grid.floors !== undefined) {
      // 四角柱の格子では、境目の帯の点を割合に応じて残し、隣のデータセットと混ぜる。
      const weight = overlapBlendWeight(table, grid, self, siteX, siteY, cell);
      if (weight > 0 && (weight >= 1 || overlapPointNoise(ints[i * 3] as number, ints[i * 3 + 1] as number, ints[i * 3 + 2] as number) < weight)) marks[i] = OVERLAP_MARK.winner;
      else if (table.keeps(position, cell)) continue;
      else marks[i] = OVERLAP_MARK.drop;
    } else if (winner === self) marks[i] = OVERLAP_MARK.winner;
    else if (table.keeps(position, cell)) continue;
    else marks[i] = OVERLAP_MARK.drop;
    any = true;
  }
  return any ? marks : null;
}
