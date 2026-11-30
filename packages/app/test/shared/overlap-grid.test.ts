// shared/overlap-grid.ts(詳細設計 §74.1.1。test-unit/overlap.yml の UT-9706〜UT-9710)。bundle-editor の test/shared/overlap-grid.test.ts から移した。
import { describe, expect, it } from 'vitest';
import { OVERLAP_BASE_INTERVAL_M, OVERLAP_MARK, OVERLAP_MAX_CELLS, overlapCell, planOverlapGrid, sameOverlapGrid, widenOverlapGrid, widenedCell } from '../../src/shared/overlap-grid.ts';

describe('UT-9706 planOverlapGrid は全部の箱の外接箱を既定 0.05 m で覆い、箱が無ければ null', () => {
  it('UT-9706 外接箱・大きさ・無い', () => {
    expect(planOverlapGrid([])).toBeNull();
    const g = planOverlapGrid([{ min: [1, 2, 3], max: [2, 3, 4] }, { min: [0, 2.5, 3.5], max: [1.5, 4, 3.9] }])!;
    expect(g.origin).toEqual([0, 2, 3]);
    expect(OVERLAP_BASE_INTERVAL_M).toBe(0.05);
    expect(g.interval).toBe(0.05);
    expect(g.dims).toEqual([41, 41, 21]);
    expect(planOverlapGrid([{ min: [5, 5, 5], max: [5, 5, 5] }])!.dims).toEqual([1, 1, 1]);
  });
});

describe('UT-9707 合計が番号の上限を超えると間隔を 2 倍ずつ広げ、実際の間隔を返す。1 軸の上限は無い', () => {
  it('UT-9707 境界', () => {
    expect(OVERLAP_MAX_CELLS).toBe(2 ** 32 - 2);
    const axis = (extent: number) => planOverlapGrid([{ min: [0, 0, 0], max: [extent, 0, 0] }], 1)!;
    // 1 軸だけが長くても上限の内なら広げない。
    expect([axis(1024).interval, axis(1024).dims[0]]).toEqual([1, 1025]);
    expect([axis(OVERLAP_MAX_CELLS - 1).interval, axis(OVERLAP_MAX_CELLS - 1).dims[0]]).toEqual([1, OVERLAP_MAX_CELLS]);
    expect([axis(OVERLAP_MAX_CELLS).interval, axis(OVERLAP_MAX_CELLS).dims[0]]).toEqual([2, OVERLAP_MAX_CELLS / 2 + 1]);
    // 合計: 65536 × 65535 × 1 = 2^32 − 65536 は広げない。65536 × 65536 × 1 = 2^32 は広げる。
    const plane = (x: number, y: number) => planOverlapGrid([{ min: [0, 0, 0], max: [x, y, 0] }], 1)!;
    expect(plane(65535, 65534).interval).toBe(1);
    expect(plane(65535, 65535).interval).toBe(2);
  });
});

describe('UT-9708 overlapCell は floor で番号を求め、範囲の外は −1。sameOverlapGrid は全項目を比べる', () => {
  it('UT-9708 番号と範囲', () => {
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

describe('UT-9709 widenOverlapGrid・widenedCell は同じ原点で 2 倍の間隔の番号へ写す', () => {
  it('UT-9709 点の番号が直接求めた値と一致する(奇数の大きさ・番号 0・端)', () => {
    const g = { origin: [1, -2, 0.5] as const, interval: 0.25, dims: [5, 4, 3] as const };
    const w = widenOverlapGrid(g);
    expect(w).toEqual({ origin: [1, -2, 0.5], interval: 0.5, dims: [3, 2, 2] });
    const seen = new Set<number>();
    for (let z = 0; z < 3; z++) for (let y = 0; y < 4; y++) for (let x = 0; x < 5; x++) {
      const px = 1 + (x + 0.5) * 0.25;
      const py = -2 + (y + 0.5) * 0.25;
      const pz = 0.5 + (z + 0.5) * 0.25;
      const cell = overlapCell(g, px, py, pz);
      expect(widenedCell(g, cell)).toBe(overlapCell(w, px, py, pz));
      seen.add(widenedCell(g, cell));
    }
    expect(seen).toEqual(new Set(Array.from({ length: 3 * 2 * 2 }, (_, i) => i)));
  });
  it('UT-9709 2^31 を超える番号でも桁を落とさない', () => {
    const g = { origin: [0, 0, 0] as const, interval: 1, dims: [65536, 65535, 1] as const };
    const cell = 65535 + 65534 * 65536;
    expect(cell).toBeGreaterThan(2 ** 31);
    expect(widenedCell(g, cell)).toBe(32767 + 32767 * 32768);
  });
  it('UT-9709 印の値の集合', () => {
    expect(OVERLAP_MARK).toEqual({ none: 0, winner: 1, drop: 2 });
  });
});

describe('UT-9710 階を渡すと xy の格子と階の四角柱になり、階の外は格子の外になる', () => {
  const box = { min: [0, 0, 0], max: [9.99, 9.99, 9] } as Parameters<typeof planOverlapGrid>[0][number];
  const square = [[0, 0], [5, 0], [5, 5], [0, 5]] as const;
  const floors = [{ zMin: 0, zMax: 3, polygon: square }, { zMin: 3, zMax: 6, polygon: [] }];
  it('UT-9710 番号と外', () => {
    const g = planOverlapGrid([box], 1, floors)!;
    expect(g.dims).toEqual([10, 10, 2]);
    expect(overlapCell(g, 1.5, 2.5, 0.1)).toBe(overlapCell(g, 1.5, 2.5, 2.9));
    expect(overlapCell(g, 1.5, 2.5, 0.1)).toBe(1 + 2 * 10);
    expect(overlapCell(g, 1.5, 2.5, 3)).toBe(1 + 2 * 10 + 100);
    expect(overlapCell(g, 7, 7, 1)).toBe(-1);
    expect(overlapCell(g, 7, 7, 4)).toBe(7 + 70 + 100);
    expect(overlapCell(g, 1, 1, 7)).toBe(-1);
  });
  it('UT-9710 広げても階は保ち、階が無ければ全体で 1 段', () => {
    const g = planOverlapGrid([box], 1, floors)!;
    const w = widenOverlapGrid(g);
    expect(w.dims).toEqual([5, 5, 2]);
    expect(widenedCell(g, overlapCell(g, 3.5, 3.5, 4))).toBe(overlapCell(w, 3.5, 3.5, 4));
    const none = planOverlapGrid([box], 1, [])!;
    expect(none.dims).toEqual([10, 10, 1]);
    expect(overlapCell(none, 1, 1, 8)).toBe(overlapCell(none, 1, 1, -100));
  });
});
