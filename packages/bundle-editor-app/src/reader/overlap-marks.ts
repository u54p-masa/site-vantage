// 重なりの整理の点ごとの判定(機能設計 §2.32.4・詳細設計 §4.73)。勝者の表とデータセットごとの残す格子を引いて 1 点 1 バイトの印を作る。数えと同じ式(倍精度のサイト座標)で格子を求める。
import { OVERLAP_MARK, overlapCell, overlapHeightSlot, overlapNearMask, type OverlapGrid } from '../shared/overlap-grid.ts';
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
    const siteZ = r[6]! * x + r[7]! * y + r[8]! * z + t[2]!;
    const cell = overlapCell(grid, r[0]! * x + r[1]! * y + r[2]! * z + t[0]!, r[3]! * x + r[4]! * y + r[5]! * z + t[1]!, siteZ);
    if (cell < 0) continue;
    const winner = table.get(cell);
    if (winner === 0) continue;
    if (winner === self) marks[i] = OVERLAP_MARK.winner;
    else if (table.keeps(position, cell)) continue;
    // 勝者の点が近い高さに無ければ、別の面なので消さない。
    else if ((table.heightsAt(cell) & overlapNearMask(overlapHeightSlot(grid, siteZ))) === 0) continue;
    else marks[i] = OVERLAP_MARK.drop;
    any = true;
  }
  return any ? marks : null;
}
