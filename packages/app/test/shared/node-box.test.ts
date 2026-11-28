// node-box.ts(詳細設計 §5.6)。
import { describe, expect, it } from 'vitest';
import { childBox, nodeBox } from '../../src/shared/node-box.ts';

describe('node-box', () => {
  const root = { min: [0, 0, 0], max: [8, 8, 8] } as const;
  it('UT-228 ノードの箱の子の分け方', () => {
    for (let child = 0; child < 8; child++) {
      const hi = [(child >> 2) & 1, (child >> 1) & 1, child & 1];
      expect(childBox(root, child), String(child)).toEqual({ min: hi.map((b) => b * 4), max: hi.map((b) => b * 4 + 4) });
    }
    expect(childBox(root, 4)).toEqual({ min: [4, 0, 0], max: [8, 4, 4] });
    expect(childBox(root, 2)).toEqual({ min: [0, 4, 0], max: [4, 8, 4] });
    expect(childBox(root, 1)).toEqual({ min: [0, 0, 4], max: [4, 4, 8] });
    expect(nodeBox(root, 'r')).toEqual(root);
    expect(nodeBox(root, 'r53')).toEqual({ min: [4, 2, 6], max: [6, 4, 8] });
    expect(nodeBox(root, 'r53')).toEqual(childBox(childBox(root, 5), 3));
    expect(nodeBox(root, 'r77')).toEqual({ min: [6, 6, 6], max: [8, 8, 8] });
  });
});
