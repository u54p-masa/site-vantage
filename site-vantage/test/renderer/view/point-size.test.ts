// 点の大きさ(詳細設計 §1.5・§7.3)。
import { describe, expect, it } from 'vitest';
import { ATTENUATED_MAX_PX, ATTENUATED_MIN_PX, ATTENUATED_SIZE_DIVISOR, attenuatedPointPx, attenuatedWorldSize, clampPointSize } from '../../../src/renderer/view/point-size.ts';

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

describe('UT-1072 減衰の px は (大きさ ÷ 23) × 0.5 × 高さ × P11 ÷ 奥行きで、2〜50 px × 画素比に挟む(IVION の attenuated と同じ)', () => {
  const at2 = (0.7 / 23) * 400 * Math.sqrt(3) / 2;
  it('a〜e', () => {
    expect(ATTENUATED_SIZE_DIVISOR).toBe(23);
    expect([ATTENUATED_MIN_PX, ATTENUATED_MAX_PX]).toEqual([2, 50]);
    expect(attenuatedPointPx(0.7, 800, 60, 2)).toBeCloseTo(at2, 6);
    expect(at2).toBeCloseTo(10.54, 2);
    expect(attenuatedPointPx(0.7, 800, 60, 4)).toBeCloseTo(at2 / 2, 6);
    expect(attenuatedPointPx(0.7, 800, 60, 0.01)).toBe(50);
    expect(attenuatedPointPx(0.7, 800, 60, 100)).toBe(2);
    expect(attenuatedPointPx(0.7, 800, 60, 2, 2)).toBeCloseTo(at2 * 2, 6);
    expect(attenuatedPointPx(0.7, 800, 60, 0.01, 2)).toBe(100);
    expect(attenuatedPointPx(0.7, 800, 60, 100, 2)).toBe(4);
    expect(attenuatedWorldSize(0.7)).toBeCloseTo(0.7 / 23, 12);
  });
  it('UT-W609 奥行き 0・負は上限', () => {
    expect(attenuatedPointPx(0.7, 800, 60, 0)).toBe(50);
    expect(attenuatedPointPx(0.7, 800, 60, -1)).toBe(50);
  });
});
