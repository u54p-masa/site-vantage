// shared/tiled-map.ts の parseQuadtree(詳細設計 §21.4.9、機能設計 §20.5.5。単体試験仕様 test-unit/pano-map.yml)。
import { describe, expect, it } from 'vitest';
import { parseQuadtree } from '../../src/shared/tiled-map.ts';

describe('UT-2980 parseQuadtree は根から幅優先に 1 桁ずつ子のビットを読み、桁の過不足・16 進でない文字・負の段で null', () => {
  it('a 深さ 0', () => {
    expect(parseQuadtree('', 0)).toEqual([{ level: 0, col: 0, row: 0, parent: null, children: [] }]);
  });
  it('b 深さ 1 の f は子 4 つ', () => {
    const n = parseQuadtree('f', 1)!;
    expect(n.slice(1).map((x) => [x.col, x.row])).toEqual([[0, 0], [1, 0], [0, 1], [1, 1]]);
    expect(n[0]!.children).toEqual([1, 2, 3, 4]);
  });
  it('c 深さ 2 の 9・1・8', () => {
    const n = parseQuadtree('918', 2)!;
    expect(n).toHaveLength(5);
    expect(n.map((x) => [x.level, x.col, x.row, x.parent])).toEqual([[0, 0, 0, null], [1, 0, 0, 0], [1, 1, 1, 0], [2, 0, 0, 1], [2, 3, 3, 2]]);
  });
  it('d kke の 9FL の四分木は 18 ノード', () => {
    expect(parseQuadtree('582c2841ad3', 5)).toHaveLength(18);
  });
  it('e 形の違い', () => {
    for (const [q, d] of [['f', 2], ['ff', 1], ['g', 1], ['', -1], ['', 1.5]] as const) expect(parseQuadtree(q, d)).toBeNull();
  });
});
