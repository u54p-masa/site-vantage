// 読み込んだノードの控え(詳細設計 §1.5・§4.1)。
import { describe, expect, it } from 'vitest';
import { RETAINED_BUDGET_BYTES, retainedTreeBytes } from '../../../src/renderer/view/load-budget.ts';
import { NodeCache } from '../../../src/renderer/view/node-cache.ts';

const keys = (nodes: readonly { key: string }[]): string[] => nodes.map((n) => n.key);

describe('node-cache', () => {
  it('UT-238 保持は上限の 2 倍ちょうどまで捨てず、超えたら古い順に捨てる', () => {
    const a = new NodeCache<string>();
    a.add('0/r', 100, 'a', 1);
    a.add('1/r', 100, 'b', 2);
    expect(a.evict(100, new Set())).toEqual([]);
    expect(a.totalPoints).toBe(200);
    const b = new NodeCache<string>();
    b.add('0/r', 70, 'a', 2);
    b.add('1/r', 70, 'b', 1);
    b.add('2/r', 70, 'c', 3);
    expect(keys(b.evict(100, new Set()))).toEqual(['1/r']);
    expect(b.totalPoints).toBe(140);
  });

  it('UT-239 今選んでいるノードは捨てず、捨てるときは子孫ごと', () => {
    const c = new NodeCache<string>();
    c.add('0/r0', 10, 'a', 1);
    c.add('0/r00', 10, 'b', 5);
    c.add('0/r1', 10, 'c', 2);
    c.add('1/r0', 10, 'd', 9);
    expect(keys(c.evict(10, new Set(['0/r1'])))).toEqual(['0/r0', '0/r00']);
    expect(c.has('0/r1')).toBe(true);
    expect(c.has('1/r0')).toBe(true);
    expect(c.totalPoints).toBe(20);
  });

  it('UT-240 touch・上書き・clear・removeWhere で合計の点数が合う', () => {
    const c = new NodeCache<string>();
    c.add('0/a', 5, 'a', 1);
    c.add('0/a', 7, 'b', 1);
    expect(c.totalPoints).toBe(7);
    c.add('1/a', 7, 'c', 2);
    c.add('2/a', 7, 'd', 3);
    // touch すると捨てる順が変わる(最も古かった 0/a が残る)。
    c.touch(['0/a'], 10);
    expect(keys(c.evict(7, new Set()))).toEqual(['1/a']);
    expect(c.totalPoints).toBe(14);
    // removeWhere は実装の名前で delete(世代違いの破棄)。
    c.delete('2/a');
    expect(c.totalPoints).toBe(7);
    c.add('3/a', 1, 'e', 11);
    expect(keys(c.clear())).toEqual(['0/a', '3/a']);
    expect(c.totalPoints).toBe(0);
  });

  it('UT-358 保持が 4 GiB を超えたら選択していないノードを古い順に子孫ごと捨て、木のバイトも数える', () => {
    // 15P + 64N = 2^31 + 1 を満たす P と N。1 点 30 バイトと 1 ノード 128 バイトの和は偶数なので、超える最小の値は 4 GiB + 2。
    const nodes = 6;
    const points = 143165551;
    const budget = 100_000_000;
    expect(points * 30 + retainedTreeBytes(nodes)).toBe(RETAINED_BUDGET_BYTES + 2);
    expect(points).toBeLessThan(budget * 2);
    const build = (): NodeCache<string> => {
      const c = new NodeCache<string>();
      c.add('0/r', 1, 'old', 1);
      c.add('0/r0', 1, 'child', 5);
      c.add('1/r', 2, 'next', 2);
      c.add('2/r', points - 4, 'selected', 3);
      return c;
    };
    const selected = new Set(['2/r']);
    // 木のバイトを数えなければ超えない。
    expect(build().evict(budget, selected, RETAINED_BUDGET_BYTES)).toEqual([]);
    const c = build();
    expect(keys(c.evict(budget, selected, RETAINED_BUDGET_BYTES - retainedTreeBytes(nodes)))).toEqual(['0/r', '0/r0']);
    expect(c.totalBytes + retainedTreeBytes(nodes)).toBeLessThanOrEqual(RETAINED_BUDGET_BYTES);
    expect(c.has('1/r')).toBe(true);
    expect(c.has('2/r')).toBe(true);
  });

  it('UT-W63 キャッシュの捨てる走査の分岐', () => {
    // a. 親の後に同じ走査で子が既に消えている(候補に残った子を二重に数えない)。
    const a = new NodeCache<string>();
    a.add('0/r', 10, 'p', 1);
    a.add('0/r0', 10, 'c', 2);
    a.add('1/r', 10, 'x', 3);
    expect(keys(a.evict(1, new Set()))).toEqual(['0/r', '0/r0', '1/r']);
    expect(a.totalPoints).toBe(0);
    // b. 親が無い孫は単独で捨てる。
    const b = new NodeCache<string>();
    b.add('0/r', 10, 'p', 1);
    b.add('0/r00', 10, 'g', 2);
    expect(keys(b.evict(5, new Set()))).toEqual(['0/r']);
    expect(b.has('0/r00')).toBe(true);
    expect(keys(b.evict(1, new Set()))).toEqual(['0/r00']);
    // c. すべて選択中で超過なら何も捨てない。
    const c = new NodeCache<string>();
    c.add('0/r', 10, 'p', 1);
    expect(c.evict(1, new Set(['0/r']))).toEqual([]);
    expect(c.totalPoints).toBe(10);
    // d. 同じ時刻の複数は入れた順。
    const d = new NodeCache<string>();
    d.add('2/r', 10, 'a', 1);
    d.add('0/r', 10, 'b', 1);
    d.add('1/r', 10, 'c', 1);
    expect(keys(d.evict(10, new Set()))).toEqual(['2/r']);
  });

  it('点の合計が上限の 2 倍を超えたら古い順に子孫ごと捨て、選択中は捨てない', () => {
    const c = new NodeCache<string>();
    c.add('0/r', 4, 'a', 1);
    c.add('0/r0', 4, 'b', 3);
    c.add('0/r1', 4, 'c', 2);
    c.add('1/r', 4, 'd', 4);
    const removed = c.evict(6, new Set(['1/r']));
    expect(removed.map((n) => n.key)).toEqual(['0/r', '0/r0', '0/r1'].slice(0, 3));
    expect(c.has('1/r')).toBe(true);
    expect(c.totalPoints).toBe(4);
  });

  it('選択中の子孫は親と一緒に捨てない', () => {
    const c = new NodeCache<string>();
    c.add('0/r', 10, 'a', 1);
    c.add('0/r0', 10, 'b', 2);
    expect(c.evict(1, new Set(['0/r0'])).map((n) => n.key)).toEqual(['0/r']);
  });

  it('バイトの予算を超えても解放する(点の上限の内でも)', () => {
    const c = new NodeCache<string>();
    c.add('0/r', 10, 'a', 1);
    c.add('1/r', 10, 'b', 2);
    expect(c.totalBytes).toBe(600);
    expect(c.evict(1000, new Set(), 400).map((n) => n.key)).toEqual(['0/r']);
    expect(c.evict(1000, new Set(), 400)).toEqual([]);
  });

  it('同じ鍵の入れ直し・touch・delete・clear', () => {
    const c = new NodeCache<string>();
    c.add('k', 5, 'a', 1);
    c.add('k', 7, 'b', 1);
    expect(c.totalPoints).toBe(7);
    c.touch(['k', 'none'], 9);
    expect(c.get('k')!.lastSelected).toBe(9);
    c.delete('none');
    c.delete('k');
    expect(c.totalPoints).toBe(0);
    c.add('x', 1, 'c', 1);
    expect(c.clear().length).toBe(1);
    expect(c.totalPoints).toBe(0);
  });
});
