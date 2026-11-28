// reader/overlap-marks.ts の高さの判定(詳細設計 §4.73。test-unit/app-cloud-overlap-winner.yml の UT-2063)。
import { describe, expect, it } from 'vitest';
import { WinnerTable } from '../../src/reader/overlap-counts.ts';
import { overlapNodeMarks } from '../../src/reader/overlap-marks.ts';
import { OVERLAP_HEIGHT_REACH, OVERLAP_HEIGHT_SLOT_M, OVERLAP_MARK, overlapHeightSlot, overlapNearMask, type OverlapGrid } from '../../src/shared/overlap-grid.ts';

const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const grid: OverlapGrid = { origin: [0, 0, 0], interval: 100, dims: [1, 1, 1] };
/** z の点を 1 つずつ並べて、position 1 の点の印を求める(整数座標は cm)。 */
const marksAt = (table: WinnerTable, position: number, zs: readonly number[]) => {
  const ints = zs.flatMap((z) => [10, 10, Math.round(z * 100)]);
  return overlapNodeMarks(table, grid, position, IDENTITY, [0, 0, 0], ints, [0.01, 0.01, 0.01], [0, 0, 0]);
};

describe('UT-2063 負けた点は、勝者の点が近い高さに無ければ消さない', () => {
  const table = WinnerTable.build([[0, 1, 1 << overlapHeightSlot(grid, 2)]]);
  it('UT-2063 既定の 0.5 m は区間 2 つ分', () => {
    expect([OVERLAP_HEIGHT_SLOT_M, OVERLAP_HEIGHT_REACH]).toEqual([0.25, 2]);
    expect(overlapNearMask(0) >>> 0).toBe((0b111 | (1 << 30) | (1 << 31)) >>> 0);
  });
  it('UT-2063 勝者の高さから 0.5 m の内は消し、離れた高さは残す。勝者の点は高さによらず勝者', () => {
    const { drop, none, winner } = OVERLAP_MARK;
    expect([...marksAt(table, 1, [2.1, 1.5, 2.6, 1.2, 3, 0.1])!]).toEqual([drop, drop, drop, none, none, none]);
    expect([...marksAt(table, 0, [2.1, 5])!]).toEqual([winner, winner]);
  });
  it('UT-2063 全部残るなら印を持たない', () => {
    expect(marksAt(table, 1, [5, 6])).toBeNull();
  });
  it('UT-2063 8 m 離れた高さは同じ区間へ折り返して消す(折り返しの範囲は今と同じ扱い)', () => {
    expect([...marksAt(table, 1, [10.1])!]).toEqual([OVERLAP_MARK.drop]);
  });
});
