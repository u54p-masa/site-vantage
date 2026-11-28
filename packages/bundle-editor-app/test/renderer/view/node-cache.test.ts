// renderer/view/node-cache.ts(詳細設計 §5.14。test-unit/app-renderer.yml の UT-492)。
import { describe, expect, it } from 'vitest';
import { NodeCache } from '../../../src/renderer/view/node-cache.ts';

function filled(d: number): NodeCache<null> {
  const cache = new NodeCache<null>();
  cache.add('A', 50, null, 4);
  cache.add('B', 60, null, 1);
  cache.add('C', 60, null, 2);
  cache.add('D', d, null, 3);
  return cache;
}

describe('UT-492 読み込み済みで選ばれていないノードは、点の合計が上限の 2 倍を超えたら最後に選ばれた時刻の古い順に捨てる', () => {
  it('UT-492 a〜c', () => {
    const a = filled(40);
    expect(a.evict(100, new Set(['A'])).map((n) => n.key)).toEqual(['B']);
    expect(a.totalPoints).toBe(150);
    const b = filled(30);
    expect(b.evict(100, new Set(['A']))).toEqual([]);
    // c. a の状態で B と控えに無い X を選んだ時刻 9 に進めてから捨てる(B が新しくなり C を捨てる。X は無視する)
    const c = filled(40);
    c.touch(['B', 'X'], 9);
    expect(c.evict(100, new Set(['A'])).map((n) => n.key)).toEqual(['C']);
    expect([c.has('X'), c.totalPoints]).toEqual([false, 150]);
  });
});

describe('UT-964 点の合計が上限の 2 倍を超えたら、選ばれていないノードのうち時刻の最も古いものを子孫ごと捨て、2 倍以下になるまで繰り返す', () => {
  it('UT-964 a・b', () => {
    const cache = new NodeCache<null>();
    const rows: [string, number, number][] = [
      ['1/r', 30, 1],
      ['10/r', 20, 9],
      ['0/r', 10, 2],
      ['0/r0', 40, 6],
      ['0/r01', 30, 6],
      ['0/r1', 50, 3],
      ['2/r', 60, 8],
    ];
    for (const [k, points, time] of rows) cache.add(k, points, null, time);
    expect(cache.totalPoints).toBe(240);
    // a. 上限 60(2 倍 120)・2/r を選んでいる: 1/r(10/r は子孫でない)→ 0/r とその子孫
    expect(new Set(cache.evict(60, new Set(['2/r'])).map((n) => n.key))).toEqual(new Set(['1/r', '0/r', '0/r0', '0/r01', '0/r1']));
    expect(new Set([...cache.values()].map((n) => n.key))).toEqual(new Set(['10/r', '2/r']));
    expect(cache.totalPoints).toBe(80);
    // b. 2 倍ちょうど(上限 40)は捨てない
    expect(cache.evict(40, new Set())).toEqual([]);
  });
});
