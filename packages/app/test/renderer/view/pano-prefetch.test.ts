// pano-prefetch.ts(詳細設計 §43.5.1。単体試験仕様 test-unit/pano-fast.yml)。先読みの相手の選び・タイルの置き場・先読みの絵の棚。
import { describe, expect, it, vi } from 'vitest';
import { PANO_PREFETCH_COUNT, PANO_PREFETCH_KEEP, PANO_PREFETCH_LANES, PANO_PREFETCH_RADIUS_M, PanoShelf, prefetchTargets, tilePlace } from '../../../src/renderer/view/pano-prefetch.ts';

const at = (imageId: number, x: number, y = 0, z = 0) => ({ imageId, position: [x, y, z] as [number, number, number] });

describe('UT-5540 定数は 6 件・30 m・同時 2 本・8 枚', () => {
  it('値', () => {
    expect([PANO_PREFETCH_COUNT, PANO_PREFETCH_RADIUS_M, PANO_PREFETCH_LANES, PANO_PREFETCH_KEEP]).toEqual([6, 30, 2, 8]);
  });
});

describe('UT-5541 prefetchTargets は今と skip を除き、半径の中を近い順(並べば画像 ID の小さい順)に件数まで選ぶ', () => {
  it('近い順・同じ距離・半径の外・skip・件数 0 と既定の件数', () => {
    const panos = [at(1, 0), at(2, 5), at(3, -5), at(4, 2, 0, 1), at(5, 31), at(6, 0, 30), at(7, 1), ...Array.from({ length: 8 }, (_, i) => at(10 + i, 10 + i))];
    const current = at(1, 0);
    expect(prefetchTargets(panos, current, new Set(), 4)).toEqual([7, 4, 2, 3]);
    expect(prefetchTargets(panos, current, new Set([7]), 2)).toEqual([4, 2]);
    expect(prefetchTargets(panos, current, new Set(), 100)).not.toContain(5);
    expect(prefetchTargets(panos, current, new Set(), 100)).toContain(6);
    expect(prefetchTargets(panos, current, new Set(), 0)).toEqual([]);
    expect(prefetchTargets(panos, current, new Set())).toHaveLength(6);
    expect(prefetchTargets(panos, current, new Set(), 10, 1.5)).toEqual([7]);
  });
});

describe('UT-5542 tilePlace は行ごとに左上から並べる', () => {
  it('8 × 4 の 0・7・8・31', () => {
    expect([0, 7, 8, 31].map((m) => tilePlace(m, 8, 128, 128))).toEqual([{ x: 0, y: 0 }, { x: 896, y: 0 }, { x: 0, y: 128 }, { x: 896, y: 384 }]);
  });
});

describe('UT-5543 PanoShelf は件数まで持ち、古いものから close し、取り出しは close しない', () => {
  it('置く・置き換え・溢れ・取り出し・空にする', () => {
    const item = () => ({ close: vi.fn() });
    const shelf = new PanoShelf<ReturnType<typeof item>>(2);
    const [a, b, c, a2] = [item(), item(), item(), item()];
    shelf.put(1, a);
    shelf.put(2, b);
    shelf.put(1, a2);
    expect(a.close).toHaveBeenCalledTimes(1);
    expect(shelf.ids()).toEqual([2, 1]);
    shelf.put(3, c);
    expect(b.close).toHaveBeenCalledTimes(1);
    expect(shelf.ids()).toEqual([1, 3]);
    expect(shelf.has(1)).toBe(true);
    expect(shelf.take(1)).toBe(a2);
    expect(a2.close).not.toHaveBeenCalled();
    expect(shelf.take(1)).toBeNull();
    shelf.clear();
    expect(c.close).toHaveBeenCalledTimes(1);
    expect(shelf.ids()).toEqual([]);
    expect(new PanoShelf().ids()).toEqual([]);
  });
});
