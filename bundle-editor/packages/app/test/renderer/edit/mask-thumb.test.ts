// renderer/edit/mask-thumb.ts(詳細設計 §4.74.1。test-unit/app-mask-thumbnails.yml の UT-1900〜UT-1905)。
import { describe, expect, it } from 'vitest';
import type { Mask2d, Volume } from '@bundle-editor/core/geometry';
import { THUMB_MARGIN, THUMB_MIN_SPAN_DEG, composeCrop, cropPixelLatLon, cropRegions, currentThumbKeys, mask2dBounds, mask2dThumbKey, thumbCropRange, tileSampleAt, usableThumbs, volumeThumbKey, type LatLonRange } from '../../../src/renderer/edit/mask-thumb.ts';
import { regionDirection, equirectPosition } from '../../../src/shared/pano-geometry.ts';
import { A, M } from './fixtures.ts';

const rect = (latMin: number, latMax: number, lonMin: number, lonMax: number): Pick<Mask2d, 'shape'> => ({ shape: { type: 'rect', latMin, latMax, lonMin, lonMax } });

describe('UT-1900 mask2dBounds は矩形と多角形の外接の範囲を経度を続けた値で返す', () => {
  it('UT-1900 矩形・継ぎ目をまたぐ矩形・継ぎ目をまたぐ多角形', () => {
    expect(mask2dBounds(rect(10, 20, 30, 40))).toEqual({ latMin: 10, latMax: 20, lonMin: 30, lonMax: 40 });
    expect(mask2dBounds(rect(10, 20, 170, -170))).toEqual({ latMin: 10, latMax: 20, lonMin: 170, lonMax: 190 });
    expect(
      mask2dBounds({
        shape: { type: 'polygon', points: [[0, 175], [5, -175], [10, 178]] },
      }),
    ).toEqual({ latMin: 0, latMax: 10, lonMin: 175, lonMax: 185 });
  });
});

describe('UT-1901 thumbCropRange は余白を足した正方形を −90°〜90° に収めて返す', () => {
  it('UT-1901 余白・最小・極の寄せ・幅の上限', () => {
    const k = 1 + 2 * THUMB_MARGIN;
    const a = thumbCropRange({ latMin: 0, latMax: 20, lonMin: 100, lonMax: 140 });
    expect(a.lonMax - a.lonMin).toBeCloseTo(40 * k, 9);
    expect(a.latMax - a.latMin).toBeCloseTo(40 * k, 9);
    expect((a.lonMin + a.lonMax) / 2).toBeCloseTo(120, 9);
    expect((a.latMin + a.latMax) / 2).toBeCloseTo(10, 9);
    const tiny = thumbCropRange({ latMin: 1, latMax: 2, lonMin: 1, lonMax: 2 });
    expect(tiny.latMax - tiny.latMin).toBeCloseTo(THUMB_MIN_SPAN_DEG, 9);
    const pole = thumbCropRange({ latMin: 80, latMax: 85, lonMin: 0, lonMax: 40 });
    expect(pole.latMax).toBeCloseTo(90, 9);
    expect(pole.latMax - pole.latMin).toBeCloseTo(40 * k, 9);
    const wide = thumbCropRange({ latMin: -10, latMax: 10, lonMin: -170, lonMax: 170 });
    expect([wide.latMin, wide.latMax, wide.lonMin, wide.lonMax]).toEqual([-90, 90, -180, 180]);
    const seam = thumbCropRange(mask2dBounds(rect(10, 20, 170, -170)));
    expect((seam.lonMin + seam.lonMax) / 2).toBeCloseTo(180, 9);
  });
});

describe('UT-1902 cropPixelLatLon は左上が緯度の最大・経度の最大で、右下へ減る', () => {
  it('UT-1902 四隅', () => {
    const r: LatLonRange = { latMin: 10, latMax: 30, lonMin: 170, lonMax: 190 };
    expect(cropPixelLatLon(r, 100, 0, 0)).toEqual([30, 190]);
    expect(cropPixelLatLon(r, 100, 100, 100)).toEqual([10, 170]);
    expect(cropPixelLatLon(r, 100, 50, 25)).toEqual([25, 180]);
  });
});

describe('UT-1903 tileSampleAt は方向を区画と区画の中の画素へ写す', () => {
  it('UT-1903 正距円筒: 正距円筒の位置と一致し、経度の巻き戻しも同じ', () => {
    const w = 256;
    for (const [lat, lon] of [[30, 20], [-60, -100], [10, 179], [85, 0], [-85, -179]] as const) {
      const s = tileSampleAt('equirect', lat, lon, w);
      const px = ((180 - lon) / 360) * 8 * w;
      const py = ((90 - lat) / 180) * 4 * w;
      expect(s.region).toBe(Math.floor(py / w) * 8 + Math.floor(px / w));
      expect(Math.abs(s.x + (s.region % 8) * w - px)).toBeLessThanOrEqual(1);
      expect(Math.abs(s.y + Math.floor(s.region / 8) * w - py)).toBeLessThanOrEqual(1);
    }
    expect(tileSampleAt('equirect', 10, 190, w)).toEqual(tileSampleAt('equirect', 10, -170, w));
    expect(equirectPosition(360, 180, [1, 0, 0])).toEqual([180, 90]);
  });

  it('UT-1903 キューブ: 全区画の中点の方向が同じ区画と中点の画素へ戻る', () => {
    const w = 256;
    for (let m = 0; m < 48; m++) {
      const d = regionDirection('cubemap', m, 0.5, 0.5);
      const lat = (Math.asin(d[2] / Math.hypot(d[0], d[1], d[2])) * 180) / Math.PI;
      const lon = (Math.atan2(d[1], d[0]) * 180) / Math.PI;
      const s = tileSampleAt('cubemap', lat, lon, w);
      expect(s.region).toBe(m);
      expect(Math.abs(s.x - w / 2)).toBeLessThanOrEqual(1);
      expect(Math.abs(s.y - w / 4)).toBeLessThanOrEqual(1);
    }
  });
});

describe('UT-1904 cropRegions は切り出しに要る区画を過不足なく返す', () => {
  it('UT-1904 正距円筒の継ぎ目をまたぐ範囲は両端の列の区画', () => {
    // 緯度 10〜30 は行 1、経度 170〜190 は列 0(135〜180)と列 7(−180〜−135)。
    expect(cropRegions('equirect', { latMin: 10, latMax: 30, lonMin: 170, lonMax: 190 }, 32)).toEqual([8, 15]);
    // 区画の中に収まる範囲は 1 つ。
    expect(cropRegions('equirect', { latMin: 10, latMax: 30, lonMin: 50, lonMax: 80 }, 32)).toEqual([10]);
    expect(cropRegions('equirect', { latMin: -90, latMax: 90, lonMin: -180, lonMax: 180 }, 64)).toEqual(Array.from({ length: 32 }, (_, i) => i));
  });

  it('UT-1904 キューブは前の面(0 面)の中央付近だけの範囲で 4 区画', () => {
    expect(cropRegions('cubemap', { latMin: -5, latMax: 5, lonMin: -5, lonMax: 5 }, 16)).toEqual([2, 3, 4, 5]);
  });
});

describe('UT-1905 composeCrop は範囲の左右を正距円筒の向きで写し、継ぎ目も続けて写す', () => {
  it('UT-1905 継ぎ目をまたぐ範囲の左半分は列 7、右半分は列 0 の色', () => {
    const range: LatLonRange = { latMin: 10, latMax: 30, lonMin: 170, lonMax: 190 };
    const out = composeCrop('equirect', range, 4, 16, (region) => [region === 15 ? 200 : 0, region === 8 ? 100 : 0, 7]);
    const at = (x: number, y: number): number[] => [...out.subarray((y * 4 + x) * 4, (y * 4 + x) * 4 + 4)];
    // 経度 190(= −170)は列 7 で左へ、経度 170 は列 0 で右へ出る。
    expect(at(0, 0)).toEqual([200, 0, 7, 255]);
    expect(at(1, 3)).toEqual([200, 0, 7, 255]);
    expect(at(2, 0)).toEqual([0, 100, 7, 255]);
    expect(at(3, 3)).toEqual([0, 100, 7, 255]);
  });

  it('UT-1905 区画の中の画素の位置を read へ渡す。読めない区画は黒', () => {
    const seen = new Set<string>();
    const range = { latMin: 1, latMax: 44, lonMin: 1, lonMax: 44 };
    const out = composeCrop('equirect', range, 2, 8, (region, x, y) => {
      seen.add(`${region}:${x},${y}`);
      return null;
    });
    expect([...out.subarray(0, 4)]).toEqual([0, 0, 0, 255]);
    const want = new Set<string>();
    for (const py of [0.25, 0.75, 1.25, 1.75]) {
      for (const px of [0.25, 0.75, 1.25, 1.75]) {
        // 区画 11 は列 3(経度 0〜45)・行 1(緯度 0〜45)で、幅 8 px。
        const lon = 44 - (px / 2) * 43;
        const lat = 44 - (py / 2) * 43;
        want.add(`11:${Math.floor(((45 - lon) / 45) * 8)},${Math.floor(((45 - lat) / 45) * 8)}`);
      }
    }
    expect(seen).toEqual(want);
  });
});

describe('UT-1906 形の鍵は形と対象だけで変わり、usableThumbs は id と鍵が合うものだけ返す', () => {
  it('UT-1906 鍵と照合', () => {
    const base = mask2dThumbKey(M);
    expect(mask2dThumbKey({ ...M, name: 'x', panorama: { method: 'fill' } } as Mask2d)).toBe(base);
    expect(mask2dThumbKey({ ...M, target: { dataset: 'other', index: 0 } })).not.toBe(base);
    expect(mask2dThumbKey({ ...M, target: { ...M.target, index: 9 } })).not.toBe(base);
    expect(mask2dThumbKey({ ...M, ...rect(1, 2, 3, 4) })).not.toBe(base);
    const key = volumeThumbKey(A);
    expect(volumeThumbKey({ ...A, name: 'other', panorama: { method: 'none' } } as Volume)).toBe(key);
    expect(volumeThumbKey({ ...A, zTop: A.zTop + 1 })).not.toBe(key);
    const keys = currentThumbKeys({ volumes: [A], masks2d: [M] });
    expect([...keys.keys()]).toEqual(['A', 'M']);
    const bytes = new Uint8Array([1]);
    const ok = { id: 'A', key, bytes };
    expect(usableThumbs([ok, { id: 'A', key: 'x', bytes }, { id: 'gone', key, bytes }, { id: 'M', key, bytes }], keys)).toEqual([ok]);
  });
});
