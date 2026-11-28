// floor-map-raster.ts の墨と縮めた段(詳細設計 §21.4.6。単体試験仕様 test-unit/pano-map.yml の UT-2973・UT-2974)。
import { describe, expect, it } from 'vitest';
import { MAP_INK_MIN_SIDE, gridmapInk, inkLevels, inkRgba, levelForScale, poolMax } from '../../../src/renderer/view/floor-map-raster.ts';

describe('UT-2973 gridmapInk は白の上の暗さに 2.5 倍を掛けた不透明度にし、poolMax・inkLevels は暗いほうを残して半分ずつ縮める', () => {
  it('墨: 透明・白の不透明・黒の不透明・kke の点の画素・ROS の未知の灰', () => {
    const rgba = Uint8Array.from([0, 0, 0, 0, 255, 255, 255, 255, 0, 0, 0, 255, 128, 128, 128, 128, 205, 205, 205, 255]);
    expect([...gridmapInk(rgba, 5, 1)]).toEqual([0, 0, 255, 159, 125]);
  });

  it('poolMax は 2 × 2 の最大(端の列・行はあるものだけ)', () => {
    const ink = Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    const half = poolMax(ink, 3, 3);
    expect([half.width, half.height]).toEqual([2, 2]);
    expect([...half.ink]).toEqual([5, 6, 8, 9]);
  });

  it('inkLevels は長い辺が 64 以下になるまで段を作り、inkRgba は黒で不透明度が墨', () => {
    const levels = inkLevels(new Uint8Array(300 * 100), 300, 100);
    expect(levels.map((l) => l.width)).toEqual([300, 150, 75, 38]);
    expect(levels.at(-1)!.width).toBeLessThanOrEqual(MAP_INK_MIN_SIDE);
    expect(inkLevels(new Uint8Array(4), 2, 2)).toHaveLength(1);
    expect([...inkRgba(Uint8Array.from([7, 200]))]).toEqual([0, 0, 0, 7, 0, 0, 0, 200]);
  });
});

describe('UT-2974 levelForScale は画面の 1 px あたりの画素の数の log2 の切り捨てを段の範囲へ丸める', () => {
  it('段 4 つ・段 1 つ・数でない', () => {
    expect([0.5, 1, 1.9, 2, 7.9, 25].map((p) => levelForScale(p, 4))).toEqual([0, 0, 0, 1, 2, 3]);
    expect(levelForScale(25, 1)).toBe(0);
    expect(levelForScale(Number.NaN, 4)).toBe(0);
  });
});
