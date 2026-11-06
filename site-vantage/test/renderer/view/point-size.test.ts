// 点の大きさ(詳細設計 §1.5・§7.3)。
import { describe, expect, it } from 'vitest';
import { ATTENUATED_MAX_PX, ATTENUATED_MIN_PX, ATTENUATED_SIZE_DIVISOR, attenuatedPointPx, orthoAttenuatedPointPx, attenuatedWorldSize, clampPointSize } from '../../../src/renderer/view/point-size.ts';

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
  it('UT-6318 平行投影の減衰は 幅 × 高さ ÷ 見える高さ を 2〜50 px × 画素比に挟む', () => {
    // 幅 0.7 ÷ 23 m、高さ 800 px、見える高さ 20 m → 1 px = 0.025 m → 1.217 px → 下限 2。見える高さ 4 m → 6.09 px。0.1 m → 243 → 50。
    expect(orthoAttenuatedPointPx(0.7, 800, 20)).toBe(2);
    expect(orthoAttenuatedPointPx(0.7, 800, 4)).toBeCloseTo((0.7 / 23) * 200, 6);
    expect(orthoAttenuatedPointPx(0.7, 800, 0.1)).toBe(50);
    expect(orthoAttenuatedPointPx(0.7, 800, 4, 2)).toBeCloseTo((0.7 / 23) * 400, 6);
    expect(orthoAttenuatedPointPx(0.7, 800, 0)).toBe(50);
    // 透視の式で奥行きを 1・P11 を 2 ÷ 見える高さ にしたものと一致する。
    const fov = (Math.atan(4 / 2) * 2 * 180) / Math.PI; // tan(fov/2) = 2 → P11 = 0.5 = 2 ÷ 4
    expect(attenuatedPointPx(0.7, 800, fov, 1)).toBeCloseTo(orthoAttenuatedPointPx(0.7, 800, 4), 6);
  });
  it('UT-W609 奥行き 0・負は上限', () => {
    expect(attenuatedPointPx(0.7, 800, 60, 0)).toBe(50);
    expect(attenuatedPointPx(0.7, 800, 60, -1)).toBe(50);
  });
});
