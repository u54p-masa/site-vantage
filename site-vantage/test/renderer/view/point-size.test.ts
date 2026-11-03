// 点の大きさ(詳細設計 §1.5・§7.3)。
import { describe, expect, it } from 'vitest';
import { clampPointSize } from '../../../src/renderer/view/point-size.ts';

describe('point-size', () => {
  it('UT-263 点の大きさは 1〜5 px の固定に収まる', () => {
    expect([0, 1, 5, 6].map(clampPointSize)).toEqual([1, 1, 5, 5]);
    // 距離を引数に取らない。
    expect(clampPointSize.length).toBe(1);
  });

  it('1〜5 に挟む', () => {
    expect(clampPointSize(9)).toBe(5);
    expect(clampPointSize(0)).toBe(1);
    expect(clampPointSize(Number.NaN)).toBe(1);
  });
});
