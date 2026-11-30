// main/bundle/reader/overlap-counts.ts と shared/overlap-table.ts の WinnerTable(詳細設計 §74.1.2・§74.1.3。test-unit/overlap.yml の UT-9711〜UT-9721)。bundle-editor の test/reader/overlap-counts.test.ts から移した。
import { describe, expect, it } from 'vitest';
import { LevelCoverage, OVERLAP_KEEP_POINTS, OVERLAP_MIN_POINTS, SparseCounts, countsCapacity, decideWinners, type OverlapSource } from '../../../src/main/bundle/reader/overlap-counts.ts';
import { WinnerTable } from '../../../src/shared/overlap-table.ts';
import type { OverlapGrid } from '../../../src/shared/overlap-grid.ts';

const grid = (nx: number, ny = 1, nz = 1): OverlapGrid => ({ origin: [0, 0, 0], interval: 1, dims: [nx, ny, nz] });

function source(position: number, counts: Readonly<Record<number, number>>): OverlapSource {
  const table = new SparseCounts();
  for (const [cell, count] of Object.entries(counts)) table.add(Number(cell), count);
  return { position, size: table.size, forEach: (cb) => table.forEach(cb), get: (cell) => table.get(cell), heights: (cell) => table.heightsOf(cell) };
}

/** 表の全部の組。 */
function entriesOf(table: WinnerTable): Map<number, number> {
  const out = new Map<number, number>();
  table.forEach((cell, winner) => out.set(cell, winner));
  return out;
}

/** 番号 0〜n−1 の勝者の並び。 */
const dense = (table: WinnerTable, n: number): number[] => Array.from({ length: n }, (_, i) => table.get(i));

/** 大きな格子の中の離れた格子で、多数決が当たらないようにして試す。 */
const far = (i: number): number => i * 3;

describe('UT-9711 SparseCounts は足し上げ・無い格子の 0・広げた後の値を保つ', () => {
  it('UT-9711 足す・引く・列挙', () => {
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

describe('UT-9712 decideWinners は最多を勝者にし、同点・3 未満・数えていない格子は勝者なし', () => {
  it('UT-9712 集合', () => {
    expect(OVERLAP_MIN_POINTS).toBe(3);
    const g = grid(30);
    const winners = decideWinners(g, [
      source(0, { [far(0)]: 10, [far(1)]: 5, [far(2)]: 5, [far(3)]: 2, [far(4)]: 3, [far(5)]: 100 }),
      source(4, { [far(0)]: 9, [far(1)]: 6, [far(2)]: 5, [far(3)]: 1, [far(4)]: 2 }),
    ]);
    // far(0): 位置 0 が 10 > 9。far(1): 位置 4 が 6 > 5。far(2): 同点。far(3): 最多 2 は 3 未満。far(4): 3 ちょうどは勝者。far(5): 候補が 1 つなので載せない。
    expect(entriesOf(winners)).toEqual(new Map([[far(0), 1], [far(1), 5], [far(4), 1]]));
  });
  it('UT-9712 3 つ巴で先の同点を後の最多が破る', () => {
    const winners = decideWinners(grid(1), [source(0, { 0: 5 }), source(1, { 0: 5 }), source(2, { 0: 6 })]);
    expect(dense(winners, 1)).toEqual([3]);
  });
});

describe('UT-9713 候補から外したデータセットは数えず残りから選び直す', () => {
  it('UT-9713 外すと次点が勝つ', () => {
    const a = source(0, { 0: 10 });
    const b = source(1, { 0: 7 });
    const c = source(2, { 0: 4 });
    expect(dense(decideWinners(grid(1), [a, b, c]), 1)).toEqual([1]);
    expect(dense(decideWinners(grid(1), [b, c]), 1)).toEqual([2]);
    expect(decideWinners(grid(1), [c]).size).toBe(0);
    expect(decideWinners(grid(1), []).size).toBe(0);
  });
});

describe('UT-9714 LevelCoverage は今の段のノードが残る区画の格子を eligible にしない', () => {
  it('UT-9714 足す・引く・区画の境', () => {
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
  it('UT-9714 Morton の鍵は区画の順で、同じ区画は同じ', () => {
    const c = new LevelCoverage(grid(64, 64, 64));
    expect(c.mortonKey(1, 1, 1)).toBe(c.mortonKey(15, 15, 15));
    expect(c.mortonKey(1, 1, 1)).toBeLessThan(c.mortonKey(17, 1, 1));
    expect(c.mortonKey(1, 1, 17)).toBe(1);
    expect(c.mortonKey(1, 17, 1)).toBe(2);
    expect(c.mortonKey(17, 1, 1)).toBe(4);
  });
});

describe('UT-9715 多数決は 1 回だけ替える前の格子で数え、勝者なしを埋めず、点のあるデータセットにだけ替える', () => {
  // 3 × 3 × 1 の真ん中(番号 4)を見る。周りは位置 0 の勝者。
  const around = (c: number): Record<number, number> => Object.fromEntries([0, 1, 2, 3, 5, 6, 7, 8].map((i) => [i, c]));
  it('UT-9715 斑点を周りへ替える(候補が 1 つの周りは票にだけ数え、表に載せない)', () => {
    const winners = decideWinners(grid(3, 3), [source(0, { ...around(10), 4: 3 }), source(1, { 4: 9 })]);
    expect(entriesOf(winners)).toEqual(new Map([[4, 1]]));
  });
  it('UT-9715 点の無いデータセットには替えない', () => {
    const winners = decideWinners(grid(3, 3), [source(0, around(10)), source(1, { 4: 9 }), source(2, { 4: 3 })]);
    expect(winners.get(4)).toBe(2);
  });
  it('UT-9715 勝者なしの格子は埋めない', () => {
    const winners = decideWinners(grid(3, 3), [source(0, around(10))]);
    expect(winners.get(4)).toBe(0);
    const tie = decideWinners(grid(3, 3), [source(0, { ...around(10), 4: 5 }), source(1, { 4: 5 })]);
    expect(tie.get(4)).toBe(0);
  });
  it('UT-9715 票が同数なら替えない(自分の 1 票を数える)', () => {
    // 1 × 3: 真ん中 B、左 A、右 C は票が 1:1:1 で同数。
    const winners = decideWinners(grid(3), [source(0, { 0: 5, 1: 1 }), source(1, { 1: 5 }), source(2, { 1: 1, 2: 5 })]);
    expect(dense(winners, 3)).toEqual([0, 2, 0]);
    // 左右とも A なら A が 2 票で B の 1 票より多く替わる。自分の 1 票を数えないと右の例と区別が付かない。
    const two = decideWinners(grid(3), [source(0, { 0: 5, 1: 1, 2: 5 }), source(1, { 1: 5 })]);
    expect(dense(two, 3)).toEqual([0, 1, 0]);
    // 1 票だけの近傍は自分の 1 票と同数で替わらない。
    const one = decideWinners(grid(2), [source(0, { 0: 5, 1: 1 }), source(1, { 1: 5 })]);
    expect(dense(one, 2)).toEqual([0, 2]);
  });
  it('UT-9715 最多の票が 2 つのデータセットで割れたら替えない', () => {
    // 3 × 3 の真ん中 B。上の段は A、下の段は C で 3 票ずつ。左右は勝者なし(点 1 つ)。
    const winners = decideWinners(grid(3, 3), [source(0, { 0: 5, 1: 5, 2: 5, 4: 1 }), source(1, { 4: 5 }), source(2, { 6: 5, 7: 5, 8: 5, 4: 1 })]);
    expect(winners.get(4)).toBe(2);
  });
  it('UT-9715 替えた値で次の格子を数えない', () => {
    // A B A B(両方の点がどの格子にもある)。番号 1 は A へ、番号 2 は B へ替わる。替えた値で数えると番号 2 は A のまま。
    const winners = decideWinners(grid(4), [source(0, { 0: 9, 1: 1, 2: 9, 3: 1 }), source(1, { 0: 1, 1: 9, 2: 1, 3: 9 })]);
    expect(dense(winners, 4)).toEqual([1, 1, 2, 2]);
  });
  it('UT-9715 票は替える前の値で数える(1 回だけ)', () => {
    // 1 × 5: A A B B B … 左端の B(番号 2)は A 2 票・B 2 票(自分と右)で替わらない。番号 1 の A は A 2・B 1 で残る。順に更新すると結果が変わる並び。
    const winners = decideWinners(grid(4), [source(0, { 0: 5, 1: 5, 2: 1 }), source(1, { 1: 1, 2: 5, 3: 5 })]);
    expect(dense(winners, 4)).toEqual([0, 1, 2, 0]);
    // 1 × 3: B A B の真ん中は替わるが、替わった値で両端が揺れない。
    const once = decideWinners(grid(3), [source(0, { 0: 1, 1: 5, 2: 1 }), source(1, { 0: 5, 1: 1, 2: 5 })]);
    expect(dense(once, 3)).toEqual([2, 2, 2]);
  });
});

describe('UT-9716 WinnerTable は載せた組だけを返し、中身を SharedArrayBuffer のまま渡せる', () => {
  const pairs = Array.from({ length: 3000 }, (_, i) => [i * 65536 + 7, (i % 254) + 1] as const);
  it('UT-9716 集合が完全に一致し、載っていない番号は 0。番号 0 と上限の番号も置ける', () => {
    const table = WinnerTable.build([...pairs, [0, 9], [0xffff_fffd, 200]]);
    expect(table.size).toBe(3002);
    expect(entriesOf(table)).toEqual(new Map([...pairs, [0, 9], [0xffff_fffd, 200]]));
    for (const [cell, winner] of pairs) expect(table.get(cell)).toBe(winner);
    for (const cell of [1, 8, 65536, 0xffff_fffc]) expect(table.get(cell)).toBe(0);
  });
  it('UT-9716 中身から作り直せて、別のスレッドへ複製せずに渡せる', () => {
    const table = WinnerTable.build(pairs);
    expect(table.wire.keys.buffer).toBeInstanceOf(SharedArrayBuffer);
    expect(table.wire.values.buffer).toBeInstanceOf(SharedArrayBuffer);
    const again = new WinnerTable(structuredClone(table.wire));
    expect(again.equals(table)).toBe(true);
    expect(entriesOf(again)).toEqual(entriesOf(table));
  });
  it('UT-9716 equals は件数・番号・勝者の違いを見分ける', () => {
    const base = WinnerTable.build([[1, 1], [2, 2]]);
    expect(base.equals(WinnerTable.build([[2, 2], [1, 1]]))).toBe(true);
    expect(base.equals(WinnerTable.build([[1, 1]]))).toBe(false);
    expect(base.equals(WinnerTable.build([[1, 1], [3, 2]]))).toBe(false);
    expect(base.equals(WinnerTable.build([[1, 1], [2, 3]]))).toBe(false);
  });
  it('UT-9716 SparseCounts・作業の表が広がっても 2^31 を超える番号の点数と勝者を保つ', () => {
    const big = 2 ** 31 + 5;
    const g: OverlapGrid = { origin: [0, 0, 0], interval: 1, dims: [65536, 65535, 1] };
    const counts: Record<number, number> = {};
    const others: Record<number, number> = {};
    for (let i = 0; i < 3000; i++) {
      counts[big + i * 3] = 10;
      others[big + i * 3] = 4;
    }
    const winners = decideWinners(g, [source(0, counts), source(1, others)]);
    expect(winners.size).toBe(3000);
    expect(winners.get(big + 2999 * 3)).toBe(1);
    expect(new SparseCounts(4).bytes).toBe(48);
  });
});

describe('UT-9717 勝者でなくても格子の点数がしきい値以上のデータセットは残し、未満だけ消す', () => {
  const survivorsOf = (t: WinnerTable, positions: readonly number[], cell: number) => positions.filter((p) => t.keeps(p, cell));
  it('UT-9717 既定は勝者だけを出す(どれだけ点が多くても勝者でなければ消す)', () => {
    expect(OVERLAP_KEEP_POINTS).toBe(Number.POSITIVE_INFINITY);
    const t = decideWinners(grid(1), [source(0, { 0: 2_000_000 }), source(1, { 0: 1_000_000 })]);
    expect(entriesOf(t)).toEqual(new Map([[0, 1]]));
    expect(t.keeps(1, 0)).toBe(false);
  });
  it('UT-9717 ちょうど N は残し、N − 1 は消す。データセットと格子の組で決まる', () => {
    // 格子 0: 30・20・19。格子 3: 30・5・25(位置 1 と 2 の可否が格子 0 と逆)。
    const t = decideWinners(grid(10), [source(0, { 0: 30, 3: 30 }), source(1, { 0: 20, 3: 5 }), source(2, { 0: 19, 3: 25 })], 20);
    expect(entriesOf(t)).toEqual(new Map([[0, 1], [3, 1]]));
    expect(survivorsOf(t, [0, 1, 2], 0)).toEqual([1]);
    expect(survivorsOf(t, [0, 1, 2], 3)).toEqual([2]);
  });
  it('UT-9717 全部の候補が残る格子は消す点が無いので載せず、勝者の点を大きくしない', () => {
    const t = decideWinners(grid(1), [source(0, { 0: 30 }), source(1, { 0: 20 })], 20);
    expect(t.size).toBe(0);
    expect(t.keeps(1, 0)).toBe(false);
  });
  it('UT-9717 勝者なしの格子には組を置かない', () => {
    const t = decideWinners(grid(1), [source(0, { 0: 30 }), source(1, { 0: 30 }), source(2, { 0: 2 })], 20);
    expect([t.size, survivorsOf(t, [0, 1, 2], 0)]).toEqual([0, []]);
  });
  it('UT-9717 多数決で替わった後の勝者で決める', () => {
    // 真ん中(番号 4)は位置 1 が 50 で最多だが周りが位置 0 なので位置 0 に替わる。位置 1 は N 以上なので残り、位置 2 は消える。
    const around = Object.fromEntries([0, 1, 2, 3, 5, 6, 7, 8].map((i) => [i, 10]));
    const t = decideWinners(grid(3, 3), [source(0, { ...around, 4: 21 }), source(1, { 4: 50 }), source(2, { 4: 3 })], 20);
    expect(t.get(4)).toBe(1);
    expect(survivorsOf(t, [0, 1, 2], 4)).toEqual([1]);
  });
  it('UT-9717 残す格子も中身として渡せて、equals が見分ける', () => {
    const t = WinnerTable.build([[1, 1]], [[1, [1]], [2, [1]]]);
    expect(t.wire.survivors.map((s) => s.position)).toEqual([1, 2]);
    expect(t.wire.survivors[0]!.keys.buffer).toBeInstanceOf(SharedArrayBuffer);
    const again = new WinnerTable(structuredClone(t.wire));
    expect(again.equals(t)).toBe(true);
    expect(survivorsOf(again, [0, 1, 2, 3], 1)).toEqual([1, 2]);
    expect(t.equals(WinnerTable.build([[1, 1]], [[1, [1]]]))).toBe(false);
    expect(t.equals(WinnerTable.build([[1, 1]], [[1, [1]], [3, [1]]]))).toBe(false);
    expect(WinnerTable.build([[1, 1], [2, 1]], [[1, [1]]]).equals(WinnerTable.build([[1, 1], [2, 1]], [[1, [2]]]))).toBe(false);
  });
});

describe('UT-9718 四角柱の格子では 1 m² 未満の勝者の塊を周りの勝者へ併合する', () => {
  // 間隔 0.2 m(併合の上限は 25 本)。12 × 12 を位置 0 が勝ち、中に位置 1 が勝つ塊を置く。
  const columns: OverlapGrid = { origin: [0, 0, 0], interval: 0.2, dims: [12, 12, 1], floors: [{ zMin: 0, zMax: 3, polygon: [] }] };
  const decide = (island: readonly number[], under = true) => {
    const base: Record<number, number> = {};
    const other: Record<number, number> = {};
    for (let c = 0; c < 144; c++) {
      if (!island.includes(c)) base[c] = 10;
      else if (under) base[c] = 2 + 1;
      if (island.includes(c)) other[c] = 20;
    }
    return decideWinners(columns, [source(0, base), source(1, other)]);
  };
  const square = (x0: number, y0: number, w: number, h: number): number[] => {
    const out: number[] = [];
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) out.push(x + y * 12);
    return out;
  };
  it('UT-9718 小さな塊は周りへ替わる', () => {
    const island = square(3, 3, 3, 3);
    const t = decide(island);
    expect(island.map((c) => t.get(c))).toEqual(island.map(() => 1));
  });
  it('UT-9718 周りの点が無い四角柱は替えない(穴を作らない)', () => {
    const island = square(3, 3, 3, 3);
    const t = decide(island, false);
    expect(t.size).toBe(0);
  });
  it('UT-9718 25 本以上の塊は残す', () => {
    // 角は多数決で先に周りへ替わる(49 − 4 = 45 本が残る)。
    const island = square(2, 2, 7, 7);
    const t = decide(island);
    expect(island.filter((c) => t.get(c) === 2).length).toBe(45);
  });
});

describe('UT-9719 四角柱の格子では競る四角柱の勝者を周りの密度で決める', () => {
  const columns: OverlapGrid = { origin: [0, 0, 0], interval: 0.05, dims: [40, 40, 1], floors: [{ zMin: 0, zMax: 3, polygon: [] }] };
  it('UT-9719 市松に勝ちが入れ替わっても、周りの合計が多いデータセットにそろう', () => {
    const a: Record<number, number> = {};
    const b: Record<number, number> = {};
    for (let c = 0; c < 1600; c++) {
      const odd = ((c % 40) + Math.floor(c / 40)) % 2 === 1;
      a[c] = odd ? 12 : 9;
      b[c] = odd ? 9 : 10;
    }
    const t = decideWinners(columns, [source(0, a), source(1, b)]);
    const winners = new Set<number>();
    for (let c = 0; c < 1600; c++) winners.add(t.get(c));
    expect(winners).toEqual(new Set([1]));
  });
  it('UT-9719 点数が同点の四角柱も密度で決める', () => {
    const a: Record<number, number> = {};
    const b: Record<number, number> = {};
    for (let c = 0; c < 1600; c++) a[c] = 10;
    for (let c = 0; c < 1600; c += 2) b[c] = 10;
    expect(decideWinners(columns, [source(0, a), source(1, b)]).get(0)).toBe(1);
  });
  it('UT-9719 その四角柱に点が無いデータセットは勝者にしない', () => {
    const a: Record<number, number> = {};
    const b: Record<number, number> = { 0: 3 };
    const c: Record<number, number> = { 0: 4 };
    for (let i = 1; i < 1600; i++) a[i] = 50;
    const t = decideWinners(columns, [source(0, a), source(1, b), source(2, c)]);
    expect(t.get(0)).toBe(3);
  });
});

describe('UT-9720 候補が同じ散らし方の順で番号を渡しても、探索は点数に比例して済む', () => {
  // 番号を疎に散らす(実物の格子と同じく表の全体へ広がる)。
  const filled = (n: number): SparseCounts => {
    const t = new SparseCounts();
    for (let i = 0; i < n; i++) t.add(i * 7, 3);
    return t;
  };
  const N = 200_000;
  it('UT-9720 decideWinners の票は容量を先に確保するので番号が先頭に固まらない', () => {
    const table = filled(N);
    const stats = { voteProbes: -1 };
    const from = (position: number): OverlapSource => ({ position, size: table.size, forEach: (cb) => table.forEach(cb), get: (c) => table.get(c), heights: (c) => table.heightsOf(c) });
    decideWinners({ origin: [0, 0, 0], interval: 1, dims: [100_000, 100, 1] }, [from(0), from(1)], OVERLAP_KEEP_POINTS, stats);
    expect(stats.voteProbes).toBeGreaterThanOrEqual(0);
    expect(stats.voteProbes).toBeLessThan(2 * N);
  });
  it('UT-9720 SparseCounts.addAll も同じ順の表を足すときに固まらず、点数を足し合わせる', () => {
    const big = filled(N);
    const done = new SparseCounts();
    done.add(0, 1);
    const before = done.probes;
    done.addAll(big);
    expect(done.probes - before).toBeLessThan(2 * N);
    expect([done.size, done.get(0), done.get(7)]).toEqual([N, 4, 3]);
  });
  it('UT-9720 容量は詰まりが 0.7 を超えない最小の 2 のべき乗(下限 1024)', () => {
    expect([countsCapacity(0), countsCapacity(716), countsCapacity(717), countsCapacity(N)]).toEqual([1024, 1024, 2048, 524288]);
  });
});

describe('UT-9721 点のある高さの区間のビットを持ち、勝者の分を勝者の表へ渡す', () => {
  it('UT-9721 SparseCounts は足すと OR でまとまり、広げても足しても保つ', () => {
    const t = new SparseCounts(4);
    t.add(1, 1, 1);
    t.add(1, 1, 4);
    for (let i = 2; i < 200; i++) t.add(i, 1, 2);
    const u = new SparseCounts();
    u.add(1, 1, 8);
    u.addAll(t);
    expect([t.heightsOf(1), u.heightsOf(1), u.get(1), u.heightsOf(199), u.heightsOf(999)]).toEqual([5, 13, 3, 2, 0]);
  });
  const withBits = (position: number, cells: readonly (readonly [number, number, number])[]): OverlapSource => {
    const table = new SparseCounts();
    for (const [c, n, h] of cells) table.add(c, n, h);
    return { position, size: table.size, forEach: (cb) => table.forEach(cb), get: (c) => table.get(c), heights: (c) => table.heightsOf(c) };
  };
  it('UT-9721 decideWinners の表は勝者のデータセットのビットを持つ', () => {
    const t = decideWinners({ origin: [0, 0, 0], interval: 1, dims: [100, 100, 1] }, [withBits(0, [[5, 9, 1]]), withBits(1, [[5, 4, 2]])]);
    expect([t.get(5), t.heightsAt(5), t.heightsAt(6)]).toEqual([1, 1, 0]);
  });
  it('UT-9721 勝者が同じでもビットが違えば別の表', () => {
    const a = WinnerTable.build([[5, 1, 1]]);
    expect(a.equals(WinnerTable.build([[5, 1, 1]]))).toBe(true);
    expect(a.equals(WinnerTable.build([[5, 1, 3]]))).toBe(false);
  });
});
