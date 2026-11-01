// renderer/view/equirect-thumb.ts の純関数(詳細設計 §4.70。test-unit/app-panel-layout.yml の UT-1786・UT-1787・UT-1788)。
import { describe, expect, it } from 'vitest';
import { fitTwoToOne, previewRegion, thumbLevel } from '../../../src/renderer/view/equirect-thumb.ts';

describe('equirect-thumb', () => {
  it('UT-1786 thumbLevel は全周の幅が足りる最も浅い段を返し、最上段は読まない', () => {
    // 最下段 64 px なら全周は 512・1024・2048・4096 px(5 段なら最上段は 4)。
    expect([1, 512, 513, 1024, 1025, 2048, 2049, 100000].map((w) => thumbLevel(w, 64, 5))).toEqual([0, 0, 1, 1, 2, 2, 3, 3]);
    expect(thumbLevel(4000, 0, 5)).toBe(0);
    expect(thumbLevel(4000, 64, 1)).toBe(0);
  });

  it('UT-1787 previewRegion は最上段の通し番号を区画へ直し、外は −1', () => {
    expect(['equirect', 'cubemap'].flatMap((f) => [previewRegion(f as 'equirect', 4 * (f === 'equirect' ? 32 : 48), 5), previewRegion(f as 'equirect', 4 * (f === 'equirect' ? 32 : 48) + 7, 5), previewRegion(f as 'equirect', 3, 5)])).toEqual([0, 7, -1, 0, 7, -1]);
    expect([previewRegion('equirect', 5 * 32, 5), previewRegion('cubemap', 5 * 48, 5)]).toEqual([-1, -1]);
  });

  it('UT-1788 fitTwoToOne は箱に 2:1 で収める', () => {
    expect([fitTwoToOne(260, 200), fitTwoToOne(400, 100), fitTwoToOne(261, 1000), fitTwoToOne(0, 100)]).toEqual([
      { width: 260, height: 130 },
      { width: 200, height: 100 },
      { width: 261, height: 130 },
      { width: 0, height: 0 },
    ]);
  });
});
