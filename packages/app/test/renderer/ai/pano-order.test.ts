// pano-order.ts(詳細設計 §15.10.2)。
import { describe, expect, it } from 'vitest';
import { orderPanoramas } from '../../../src/renderer/ai/pano-order.ts';

const at = (x: number, y = 0, z = 0) => ({ position: [x, y, z] as const });

describe('UT-1779 対象の並びは先頭から始め、済んでいない最も近いものを次にする', () => {
  it('A(0)・B(10)・C(1)・D(5) は A・C・D・B', () => {
    expect(orderPanoramas([at(0), at(10), at(1), at(5)])).toEqual([0, 2, 3, 1]);
  });

  it('距離は 3 次元で測る', () => {
    expect(orderPanoramas([at(0), at(0, 0, 3), at(2, 2, 0)])).toEqual([0, 2, 1]);
  });
});

describe('UT-W967 pano-order の分岐', () => {
  it('対象 0 枚は空、1 枚はそのもの', () => {
    expect(orderPanoramas([])).toEqual([]);
    expect(orderPanoramas([at(3)])).toEqual([0]);
  });

  it('距離の等しいものは列の先のほうを採る', () => {
    expect(orderPanoramas([at(0), at(-2), at(2)])).toEqual([0, 1, 2]);
  });
});
