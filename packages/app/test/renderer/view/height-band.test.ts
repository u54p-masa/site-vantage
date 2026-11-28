// height-band.ts(詳細設計 §21.4.12、機能設計 §20.5.8。単体試験仕様 test-unit/pano-map.yml)。しきい値と色は mmview2 の高さ別表示の既定。
import { describe, expect, it } from 'vitest';
import { HEIGHT_COLORS, discScale, floorZOf, heightBand, metersPerPxAt, pickDisc } from '../../../src/renderer/view/height-band.ts';

describe('UT-2995 heightBand は撮影の高さを 1.5 m と 1.9 m で分け、floorZOf は scs_floor_location の z を先に使う', () => {
  it('a 帯と色・b 床の z', () => {
    expect([1.49, 1.5, 1.89, 1.9, Number.NaN].map(heightBand)).toEqual(['low', 'medium', 'medium', 'high', 'medium']);
    // 浮動小数の誤差(5.1 − 3.6 = 1.4999…)は mm に丸めて中。1.4994 は低。
    expect([5.1 - 3.6, 1.4994, 1.8999999999].map(heightBand)).toEqual(['medium', 'low', 'high']);
    expect(HEIGHT_COLORS).toEqual({ low: '#AABEDC', medium: '#C8DCC8', high: '#DCBEAA' });
    const floors = [{ name: '1F', building: null, floor: -0.5, top: 3, id: null, region: null }];
    expect(floorZOf({ position: [0, 0, 0.93], floorZ: -0.92 }, floors)).toBe(-0.92);
    expect(floorZOf({ position: [0, 0, 1.5], floorZ: null }, floors)).toBe(-0.5);
    expect(floorZOf({ position: [0, 0, 1.5], floorZ: null }, [])).toBeCloseTo(-0.1, 9);
  });
});

describe('UT-2996 円盤は画面の半径が 4 px を下回らないよう拡大し、当たりはカーソルが入っている円盤のうち最も手前', () => {
  it('a・b・c', () => {
    expect(metersPerPxAt(10, 90, 1000)).toBeCloseTo(0.02, 9);
    expect(discScale(0.01)).toBe(1);
    expect(discScale(0.2)).toBeCloseTo(2, 9);
    const discs = [
      { imageId: 1, x: 100, y: 100, r: 10, depth: 5 },
      { imageId: 2, x: 105, y: 100, r: 10, depth: 3 },
    ];
    expect(pickDisc(discs, 100, 100)).toBe(2);
    expect(pickDisc(discs, 112, 100)).toBe(2);
    expect(pickDisc(discs, 116, 100)).toBeNull();
  });
});
