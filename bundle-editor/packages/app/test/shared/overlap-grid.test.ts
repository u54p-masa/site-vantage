// shared/overlap-grid.ts(詳細設計 §4.73。test-unit/app-cloud-overlap-winner.yml の UT-1860〜UT-1862)。
import { describe, expect, it } from 'vitest';
import { OVERLAP_MAX_AXIS, OVERLAP_MAX_CELLS, overlapCell, planOverlapGrid, sameOverlapGrid } from '../../src/shared/overlap-grid.ts';

describe('UT-1860 planOverlapGrid は全部の箱の外接箱を既定 0.2 m で覆い、箱が無ければ null', () => {
  it('UT-1860 外接箱・大きさ・無い', () => {
    expect(planOverlapGrid([])).toBeNull();
    const g = planOverlapGrid([{ min: [1, 2, 3], max: [2, 3, 4] }, { min: [0, 2.5, 3.5], max: [1.5, 4, 3.9] }])!;
    expect(g.origin).toEqual([0, 2, 3]);
    expect(g.interval).toBe(0.2);
    expect(g.dims).toEqual([11, 11, 6]);
    expect(planOverlapGrid([{ min: [5, 5, 5], max: [5, 5, 5] }])!.dims).toEqual([1, 1, 1]);
  });
});

describe('UT-1861 1 軸が 1024 を超える、または合計が 64 MB を超えると間隔を 2 倍ずつ広げ、実際の間隔を返す', () => {
  it('UT-1861 境界', () => {
    expect([OVERLAP_MAX_AXIS, OVERLAP_MAX_CELLS]).toEqual([1024, 64_000_000]);
    const axis = (extent: number, interval = 1) => planOverlapGrid([{ min: [0, 0, 0], max: [extent, 0, 0] }], interval)!;
    expect([axis(1023).interval, axis(1023).dims[0]]).toEqual([1, 1024]);
    expect([axis(1024).interval, axis(1024).dims[0]]).toEqual([2, 513]);
    expect([axis(4096).interval, axis(4096).dims[0]]).toEqual([8, 513]);
    // 合計: 400 × 400 × 400 = 64,000,000 ちょうどは広げない。401 × 400 × 400 は広げる。
    const cube = (x: number) => planOverlapGrid([{ min: [0, 0, 0], max: [x, 399, 399] }], 1)!;
    expect([cube(399).interval, cube(399).dims]).toEqual([1, [400, 400, 400]]);
    expect([cube(400).interval, cube(400).dims]).toEqual([2, [201, 200, 200]]);
  });
});

describe('UT-1862 overlapCell は floor で番号を求め、範囲の外は −1。sameOverlapGrid は全項目を比べる', () => {
  it('UT-1862 番号と範囲', () => {
    const g = { origin: [1, 2, 3] as const, interval: 0.5, dims: [4, 3, 2] as const };
    expect(overlapCell(g, 1, 2, 3)).toBe(0);
    expect(overlapCell(g, 1.49, 2.49, 3.49)).toBe(0);
    expect(overlapCell(g, 1.5, 2, 3)).toBe(1);
    expect(overlapCell(g, 1, 2.5, 3)).toBe(4);
    expect(overlapCell(g, 1, 2, 3.5)).toBe(12);
    expect(overlapCell(g, 2.99, 3.49, 3.99)).toBe(23);
    for (const p of [[0.99, 2, 3], [1, 1.99, 3], [1, 2, 2.99], [3, 2, 3], [1, 3.5, 3], [1, 2, 4]] as const) expect(overlapCell(g, p[0], p[1], p[2])).toBe(-1);
    expect(sameOverlapGrid(g, { ...g })).toBe(true);
    expect(sameOverlapGrid(g, { ...g, interval: 1 })).toBe(false);
    expect(sameOverlapGrid(g, { ...g, origin: [1, 2, 4] })).toBe(false);
    expect(sameOverlapGrid(g, { ...g, dims: [4, 3, 3] })).toBe(false);
  });
});
