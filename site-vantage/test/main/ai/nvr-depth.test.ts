// .nvr の奥行きのタイル(詳細設計 §17.1.2・§17.13。単体試験仕様 test-unit/mesh-pano.yml の UT-2050)。
import { describe, expect, it } from 'vitest';
import { readNvrDepth } from '../../../src/main/ai/nvr-depth.ts';
import { makeNvr } from './pano-fixtures.ts';

describe('UT-2050 nvr-depth はどの .nvr にも「無い」を返す', () => {
  it('UT-2050 読める .nvr 2 つと壊れた .nvr 1 つのどれも null で、例外を投げない', () => {
    const a = makeNvr(Array.from({ length: 160 }, () => new Uint8Array([1, 2, 3])));
    const b = makeNvr(Array.from({ length: 240 }, () => new Uint8Array([4])));
    const broken = new Uint8Array([1, 2, 3, 4]);
    for (const nvr of [a, b, broken]) expect(readNvrDepth(nvr)).toBeNull();
  });
});
