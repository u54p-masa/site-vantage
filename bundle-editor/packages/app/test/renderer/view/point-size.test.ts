// renderer/view/point-size.ts(詳細設計 §4.23・§5.14。test-unit/app-floors.yml の UT-759・UT-760)。
import { describe, expect, it } from 'vitest';
import { ADAPTIVE_MAX_PX, ADAPTIVE_MIN_PX, ATTENUATED_POINT_M, adaptivePointPx, attenuatedPointPx, nodeSpacings, projectionScale } from '../../../src/renderer/view/point-size.ts';

describe('UT-759 ノードの点の間隔は根の間隔 ÷ 2^L で、L はそのノードと描いている子孫(名前が前方一致)のうち最も深い段', () => {
  it('UT-759 a〜c', () => {
    expect(nodeSpacings(['r', 'r0', 'r00', 'r1', 'r2', 'r213'], 1)).toEqual(new Map([['r', 0.125], ['r0', 0.25], ['r00', 0.25], ['r1', 0.5], ['r2', 0.125], ['r213', 0.125]]));
    expect(nodeSpacings(['r'], 0.7)).toEqual(new Map([['r', 0.7]]));
    expect(nodeSpacings([], 1)).toEqual(new Map());
  });
});

describe('UT-760 アダプティブの点の大きさは s × 投影の倍率 ÷ 奥行きを下限 1 px・上限 8 px で挟む', () => {
  it('UT-760 1・2', () => {
    expect([ADAPTIVE_MIN_PX, ADAPTIVE_MAX_PX]).toEqual([1, 8]);
    const scale = projectionScale(200, 90);
    expect(Math.abs(scale - 100)).toBeLessThanOrEqual(1e-9);
    const px = [10, 10.001, 20, 4, 2, 1.25, 1.2499, 1, 0.01].map((d) => adaptivePointPx(0.1, scale, d));
    [1, 1, 1, 2.5, 5, 8, 8, 8, 8].forEach((v, i) => expect(Math.abs(px[i]! - v)).toBeLessThanOrEqual(1e-9));
    expect(adaptivePointPx(0, scale, 1)).toBe(1);
  });
});

describe('UT-1956 減衰の点の大きさは実寸の距離の反比例で、1〜48 px に挟む', () => {
  it('UT-1956 反比例と下限・上限', () => {
    expect(ATTENUATED_POINT_M).toBe(0.015);
    expect(attenuatedPointPx(1000, 3)).toBeCloseTo(5);
    expect(attenuatedPointPx(1000, 6)).toBeCloseTo(2.5);
    expect(attenuatedPointPx(1000, 1000)).toBe(1);
    expect(attenuatedPointPx(1000, 0.01)).toBe(48);
  });
});
