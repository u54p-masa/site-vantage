// 分位点(詳細設計 §11.3.2)。期待値は並べ替えた配列の順位。
import { describe, expect, it } from 'vitest';
import { quantile, quantileRank, selectKth } from '../../../src/renderer/volume/quantile.ts';
import { TOP_PERCENT, VERTEX_PERCENT } from '../../../src/renderer/volume/volume-constants.ts';

/** 決まった種の並べ替え。 */
function shuffled(values: number[], seed: number): number[] {
  const a = [...values];
  let s = seed;
  for (let i = a.length - 1; i > 0; i--) {
    s = (s * 1103515245 + 12345) % 2147483648;
    const j = s % (i + 1);
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

describe('UT-906 分位点は順位で取り、下位 10% は ceil(0.10 n) − 1 番目、上位 5% は ceil(0.95 n) − 1 番目', () => {
  it.each([
    [1, 7, 7],
    [10, 1, 10],
    [20, 2, 19],
    [21, 3, 20],
  ])('n = %i', (n, low, high) => {
    const values = n === 1 ? [7] : Array.from({ length: n }, (_, i) => i + 1);
    for (const seed of [1, 2, 3]) {
      expect(quantile(Float32Array.from(shuffled(values, seed)), VERTEX_PERCENT)).toBe(low);
      expect(quantile(Float32Array.from(shuffled(values, seed)), TOP_PERCENT)).toBe(high);
    }
  });
  it('同じ値を重ねた配列でも並べ方によらない', () => {
    const values = [5, 5, 5, 1, 1, 9, 9, 9, 9, 3, 3, 7, 7, 7, 7, 7, 2, 2, 8, 8];
    const sorted = [...values].sort((a, b) => a - b);
    for (const seed of [4, 5, 6]) {
      expect(quantile(shuffled(values, seed), VERTEX_PERCENT)).toBe(sorted[quantileRank(20, 10)]);
      expect(quantile(shuffled(values, seed), TOP_PERCENT)).toBe(sorted[quantileRank(20, 95)]);
    }
    expect(quantileRank(0, 10)).toBe(-1);
    expect(quantile([], 10)).toBeNull();
  });
});

describe('UT-W502 その場の選択の分岐', () => {
  const check = (values: number[]): void => {
    const sorted = [...values].sort((a, b) => a - b);
    for (let k = 0; k < values.length; k++) expect(selectKth([...values], k)).toBe(sorted[k]);
  };
  it('同じ値・2 要素・昇順・降順・枢軸と同じ値が多い', () => {
    check([4, 4, 4, 4, 4]);
    check([2, 1]);
    check(Array.from({ length: 30 }, (_, i) => i));
    check(Array.from({ length: 30 }, (_, i) => 30 - i));
    check([5, 1, 5, 5, 9, 5, 5, 2, 5, 5, 5, 0, 5]);
  });
  it('Float32Array の部分範囲は範囲の外を読まず書き換えない', () => {
    const a = Float32Array.from([100, -100, 3, 1, 2, 5, 4, 100, -100]);
    const before = [...a];
    expect(selectKth(a, 2, 2, 7)).toBe(3);
    expect(quantile(a, 95, 2, 7)).toBe(5);
    expect([a[0], a[1], a[7], a[8]]).toEqual([before[0], before[1], before[7], before[8]]);
  });
});
