// reader/overlap-marks.ts の境目の混ぜ方(詳細設計 §4.73。test-unit/app-cloud-overlap-winner.yml の UT-1962)。
import { describe, expect, it } from 'vitest';
import { overlapBlendWeight, overlapPointNoise } from '../../src/reader/overlap-marks.ts';
import type { OverlapGrid } from '../../src/shared/overlap-grid.ts';

const grid: OverlapGrid = { origin: [0, 0, 0], interval: 0.2, dims: [10, 10, 1], floors: [{ zMin: 0, zMax: 3, polygon: [] }] };

describe('UT-1962 境目の帯で隣の勝者と点を混ぜる割合を求める', () => {
  // 四角柱 (1, 1) は勝者 1、(2, 1) は勝者 2、ほかは表に無い。
  const table = { get: (cell: number) => (cell === 11 ? 1 : cell === 12 ? 2 : 0) };
  const weight = (self: number, x: number) => overlapBlendWeight(table, grid, self, x, 0.3, 11);
  it('UT-1962 帯の外・途中・境目', () => {
    expect([weight(1, 0.3), weight(2, 0.3)]).toEqual([1, 0]);
    expect(weight(1, 0.375)).toBeCloseTo(0.75);
    expect(weight(2, 0.375)).toBeCloseTo(0.25);
    expect(weight(1, 0.3999999)).toBeCloseTo(0.5, 4);
  });
  it('UT-1962 表に無い隣とは混ぜない', () => {
    expect(weight(1, 0.21)).toBe(1);
    expect(overlapBlendWeight(table, grid, 1, 0.3, 0.39, 11)).toBe(1);
  });
  it('UT-1962 座標から決まる値', () => {
    const v = overlapPointNoise(12, -5, 900);
    expect(overlapPointNoise(12, -5, 900)).toBe(v);
    expect(v).toBeGreaterThanOrEqual(0);
    expect(v).toBeLessThan(1);
    const n = 20000;
    let low = 0;
    for (let i = 0; i < n; i++) if (overlapPointNoise(i, i * 3, 7) < 0.25) low++;
    expect(Math.abs(low / n - 0.25)).toBeLessThan(0.02);
  });
});
