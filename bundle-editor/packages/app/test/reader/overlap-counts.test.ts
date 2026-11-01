// reader/overlap-counts.ts(詳細設計 §4.73。test-unit/app-cloud-overlap-winner.yml の UT-1863〜UT-1867)。
import { describe, expect, it } from 'vitest';
import { LevelCoverage, OVERLAP_MIN_POINTS, SparseCounts, decideWinners, type OverlapSource } from '../../src/reader/overlap-counts.ts';
import type { OverlapGrid } from '../../src/shared/overlap-grid.ts';

const grid = (nx: number, ny = 1, nz = 1): OverlapGrid => ({ origin: [0, 0, 0], interval: 1, dims: [nx, ny, nz] });

function source(position: number, counts: Readonly<Record<number, number>>): OverlapSource {
  const table = new SparseCounts();
  for (const [cell, count] of Object.entries(counts)) table.add(Number(cell), count);
  return { position, forEach: (cb) => table.forEach(cb), get: (cell) => table.get(cell) };
}

/** 大きな格子の中の離れた格子で、多数決が当たらないようにして試す。 */
const far = (i: number): number => i * 3;

describe('UT-1863 SparseCounts は足し上げ・無い格子の 0・広げた後の値を保つ', () => {
  it('UT-1863 足す・引く・列挙', () => {
    const t = new SparseCounts(4);
    expect(t.get(5)).toBe(0);
    t.add(5, 2);
    t.add(5, 3);
    expect([t.get(5), t.size]).toEqual([5, 1]);
    const expected = new Map<number, number>([[5, 5]]);
    for (let i = 0; i < 5000; i++) {
      const cell = i * 7 + 1000;
      t.add(cell, i + 1);
      expected.set(cell, i + 1);
    }
    expect(t.size).toBe(5001);
    const seen = new Map<number, number>();
    t.forEach((cell, count) => seen.set(cell, count));
    expect(seen).toEqual(expected);
    for (const [cell, count] of expected) expect(t.get(cell)).toBe(count);
    // 番号 0 も置ける(キーは番号 + 1 で持つ)。
    t.add(0, 9);
    expect(t.get(0)).toBe(9);
  });
});

describe('UT-1864 decideWinners は最多を勝者にし、同点・3 未満・数えていない格子は勝者なし', () => {
  it('UT-1864 集合', () => {
    expect(OVERLAP_MIN_POINTS).toBe(3);
    const g = grid(30);
    const winners = decideWinners(g, [
      source(0, { [far(0)]: 10, [far(1)]: 5, [far(2)]: 5, [far(3)]: 2, [far(4)]: 3 }),
      source(4, { [far(0)]: 9, [far(1)]: 6, [far(2)]: 5, [far(3)]: 1 }),
    ]);
    const marks = new Map<number, number>();
    winners.forEach((w, i) => {
      if (w !== 0) marks.set(i, w);
    });
    // far(0): 位置 0 が 10 > 9。far(1): 位置 4 が 6 > 5。far(2): 同点。far(3): 最多 2 は 3 未満。far(4): 3 ちょうどは勝者。
    expect(marks).toEqual(new Map([[far(0), 1], [far(1), 5], [far(4), 1]]));
  });
  it('UT-1864 3 つ巴で先の同点を後の最多が破る', () => {
    const winners = decideWinners(grid(1), [source(0, { 0: 5 }), source(1, { 0: 5 }), source(2, { 0: 6 })]);
    expect([...winners]).toEqual([3]);
  });
});

describe('UT-1865 候補から外したデータセットは数えず残りから選び直す', () => {
  it('UT-1865 外すと次点が勝つ', () => {
    const a = source(0, { 0: 10 });
    const b = source(1, { 0: 7 });
    expect([...decideWinners(grid(1), [a, b])]).toEqual([1]);
    expect([...decideWinners(grid(1), [b])]).toEqual([2]);
    expect([...decideWinners(grid(1), [])]).toEqual([0]);
  });
});

describe('UT-1866 LevelCoverage は今の段のノードが残る区画の格子を eligible にしない', () => {
  it('UT-1866 足す・引く・区画の境', () => {
    const g = grid(40, 20, 20);
    const c = new LevelCoverage(g);
    const cell = (x: number, y: number, z: number) => x + y * 40 + z * 800;
    expect(c.eligible(cell(0, 0, 0))).toBe(true);
    const box = { min: [0, 0, 0], max: [15.9, 15.9, 15.9] } as const;
    c.stamp(box, 1);
    c.stamp(box, 1);
    expect(c.eligible(cell(15, 15, 15))).toBe(false);
    expect(c.eligible(cell(16, 0, 0))).toBe(true);
    expect(c.eligible(cell(0, 16, 0))).toBe(true);
    expect(c.eligible(cell(0, 0, 16))).toBe(true);
    c.stamp(box, -1);
    expect(c.eligible(cell(0, 0, 0))).toBe(false);
    c.stamp(box, -1);
    expect(c.eligible(cell(0, 0, 0))).toBe(true);
    // 箱の外の座標は端の区画へ丸める。
    c.stamp({ min: [-5, -5, -5], max: [100, 100, 100] }, 1);
    expect(c.eligible(cell(39, 19, 19))).toBe(false);
  });
  it('UT-1866 Morton の鍵は区画の順で、同じ区画は同じ', () => {
    const c = new LevelCoverage(grid(64, 64, 64));
    expect(c.mortonKey(1, 1, 1)).toBe(c.mortonKey(15, 15, 15));
    expect(c.mortonKey(1, 1, 1)).toBeLessThan(c.mortonKey(17, 1, 1));
    expect(c.mortonKey(1, 1, 17)).toBe(1);
    expect(c.mortonKey(1, 17, 1)).toBe(2);
    expect(c.mortonKey(17, 1, 1)).toBe(4);
  });
});

describe('UT-1867 多数決は 1 回だけ替える前の格子で数え、勝者なしを埋めず、点のあるデータセットにだけ替える', () => {
  // 3 × 3 × 1 の真ん中(番号 4)を見る。周りは位置 0 の勝者。
  const around = (c: number): Record<number, number> => Object.fromEntries([0, 1, 2, 3, 5, 6, 7, 8].map((i) => [i, c]));
  it('UT-1867 斑点を周りへ替える', () => {
    const winners = decideWinners(grid(3, 3), [source(0, { ...around(10), 4: 3 }), source(1, { 4: 9 })]);
    expect([...winners]).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 1]);
  });
  it('UT-1867 点の無いデータセットには替えない', () => {
    const winners = decideWinners(grid(3, 3), [source(0, around(10)), source(1, { 4: 9 })]);
    expect(winners[4]).toBe(2);
  });
  it('UT-1867 勝者なしの格子は埋めない', () => {
    const winners = decideWinners(grid(3, 3), [source(0, around(10))]);
    expect(winners[4]).toBe(0);
    const tie = decideWinners(grid(3, 3), [source(0, { ...around(10), 4: 5 }), source(1, { 4: 5 })]);
    expect(tie[4]).toBe(0);
  });
  it('UT-1867 票が同数なら替えない(自分の 1 票を数える)', () => {
    // 1 × 3: 真ん中 B、左 A、右 C は票が 1:1:1 で同数。
    const winners = decideWinners(grid(3), [source(0, { 0: 5, 1: 1 }), source(1, { 1: 5 }), source(2, { 1: 1, 2: 5 })]);
    expect([...winners]).toEqual([1, 2, 3]);
    // 左右とも A なら A が 2 票で B の 1 票より多く替わる。自分の 1 票を数えないと右の例と区別が付かない。
    const two = decideWinners(grid(3), [source(0, { 0: 5, 1: 1, 2: 5 }), source(1, { 1: 5 })]);
    expect([...two]).toEqual([1, 1, 1]);
    // 1 票だけの近傍は自分の 1 票と同数で替わらない。
    const one = decideWinners(grid(2), [source(0, { 0: 5, 1: 1 }), source(1, { 1: 5 })]);
    expect([...one]).toEqual([1, 2]);
  });
  it('UT-1867 最多の票が 2 つのデータセットで割れたら替えない', () => {
    // 3 × 3 の真ん中 B。上の段は A、下の段は C で 3 票ずつ。左右は勝者なし(点 1 つ)。
    const winners = decideWinners(grid(3, 3), [source(0, { 0: 5, 1: 5, 2: 5, 4: 1 }), source(1, { 4: 5 }), source(2, { 6: 5, 7: 5, 8: 5, 4: 1 })]);
    expect(winners[4]).toBe(2);
  });
  it('UT-1867 替えた値で次の格子を数えない', () => {
    // A B A B(両方の点がどの格子にもある)。番号 1 は A へ、番号 2 は B へ替わる。替えた値で数えると番号 2 は A のまま。
    const winners = decideWinners(grid(4), [source(0, { 0: 9, 1: 1, 2: 9, 3: 1 }), source(1, { 0: 1, 1: 9, 2: 1, 3: 9 })]);
    expect([...winners]).toEqual([1, 1, 2, 2]);
  });
  it('UT-1867 票は替える前の値で数える(1 回だけ)', () => {
    // 1 × 5: A A B B B … 左端の B(番号 2)は A 2 票・B 2 票(自分と右)で替わらない。番号 1 の A は A 2・B 1 で残る。順に更新すると結果が変わる並び。
    const winners = decideWinners(grid(4), [source(0, { 0: 5, 1: 5, 2: 1 }), source(1, { 1: 1, 2: 5, 3: 5 })]);
    expect([...winners]).toEqual([1, 1, 2, 2]);
    // 1 × 3: B A B の真ん中は替わるが、替わった値で両端が揺れない。
    const once = decideWinners(grid(3), [source(0, { 0: 1, 1: 5, 2: 1 }), source(1, { 0: 5, 1: 1, 2: 5 })]);
    expect([...once]).toEqual([2, 2, 2]);
  });
});
