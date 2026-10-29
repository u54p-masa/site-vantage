// shared/node-box.ts(詳細設計 §2.4。test-unit/app-shared.yml の UT-426)。
import { describe, expect, it } from 'vitest';
import { nodeBox } from '../../src/shared/node-box.ts';

describe('UT-426 ノードの箱は boundingBox を根にし、子の番号のビット 2・1・0 で x・y・z の上半分を採る', () => {
  it('UT-426 8 の立方体と偏った箱', () => {
    const root = { min: [0, 0, 0], max: [8, 8, 8] } as const;
    const boxes = ['r', 'r0', 'r4', 'r2', 'r1', 'r7', 'r73'].map((n) => {
      const b = nodeBox(root, n);
      return [...b.min, ...b.max];
    });
    expect(boxes).toEqual([
      [0, 0, 0, 8, 8, 8],
      [0, 0, 0, 4, 4, 4],
      [4, 0, 0, 8, 4, 4],
      [0, 4, 0, 4, 8, 4],
      [0, 0, 4, 4, 4, 8],
      [4, 4, 4, 8, 8, 8],
      [4, 6, 6, 6, 8, 8],
    ]);
    const b = nodeBox({ min: [-2, 10, 0], max: [2, 14, 1] }, 'r5');
    expect([...b.min, ...b.max]).toEqual([0, 10, 0.5, 2, 12, 1]);
  });
});
