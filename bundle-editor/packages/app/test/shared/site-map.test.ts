// shared/site-map.ts(詳細設計 §2.9。test-unit/app-sitemap.yml の UT-730・UT-731)。
import { describe, expect, it } from 'vitest';
import { parseQuadtree } from '../../src/shared/site-map.ts';

describe('UT-730 四分木は幅優先に 1 ノード 1 桁で読み、ビット s の子を列 s mod 2・行 ⌊s/2⌋ に置き、s の小さい順に並べる(子の無い浅いノードも 1 桁)', () => {
  it('UT-730 a〜e', () => {
    const t = parseQuadtree('610', 2)!;
    expect(t.map((n) => [n.level, n.col, n.row])).toEqual([[0, 0, 0], [1, 1, 0], [1, 0, 1], [2, 2, 0]]);
    expect(t.map((n) => n.children)).toEqual([[1, 2], [3], [], []]);
    expect(t).toHaveLength(4);
    const f = parseQuadtree('F', 1)!;
    expect(f.slice(1).map((n) => [n.col, n.row])).toEqual([[0, 0], [1, 0], [0, 1], [1, 1]]);
    expect(f).toHaveLength(5);
    const nine = parseQuadtree('9', 1)!;
    expect(nine.slice(1).map((n) => [n.col, n.row])).toEqual([[0, 0], [1, 1]]);
    expect(nine).toHaveLength(3);
    expect([parseQuadtree('0', 1)!.length, parseQuadtree('', 0)!.length]).toEqual([1, 1]);
    // 小文字の 16 進も読む(大小を問わない)。
    expect(parseQuadtree('f', 1)).toEqual(f);
  });
});

describe('UT-731 四分木の桁が足りない・余る・16 進でない文字を含むときは読めない', () => {
  it('UT-731 a〜g', () => {
    const cases: [string, number][] = [['61', 2], ['6', 2], ['6100', 2], ['6G0', 2], ['', 1], ['0', 0], ['610', 2]];
    const unreadable = cases.map(([q, d], i) => (parseQuadtree(q, d) === null ? 'abcdefg'[i] : null)).filter((x) => x !== null);
    expect(unreadable).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
  });
});
