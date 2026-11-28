// パノラマの画質調整の計算(詳細設計 §68.4。単体試験仕様 test-unit/pano-adjust.yml の UT-7305〜UT-7313)。
// mmview2 の pano-adjust-math.spec.ts(UT-30〜UT-36・UT-W3・UT-W4)の写しで、期待値は移植元 rvc-app2 の PanoAdjustService の式を手で解いた値のまま(要件 REQ-1044)。
import { describe, expect, it } from 'vitest';

import {
  NO_WB_GAIN,
  adaptValues,
  blackFloorFor,
  buildCurve,
  castGain,
  clamp01,
  histogramPercentile,
  identityCurve,
  noiseFromDiffs,
  presetValues,
  scaledWbGain,
  statsFromHistogram,
  type PanoStats,
} from '../../../src/renderer/view/pano-adjust-math.ts';
import { NEUTRAL } from '../../../src/shared/pano-adjust.ts';

const DARK: PanoStats = { median: 0.2, p05: 0.05, p95: 0.6, bright: 0.02, noise: 0.01, wb: NO_WB_GAIN };

function histAt(bins: Record<number, number>): Float64Array {
  const h = new Float64Array(256);
  for (const [bin, count] of Object.entries(bins)) h[Number(bin)] = count;
  return h;
}

describe('UT-7305 統計が無いときは意図をそのまま値として使う', () => {
  it('同じ値', () => {
    const v = { ...NEUTRAL, gamma: 2 };
    expect(adaptValues(v, null)).toBe(v);
  });
});

describe('UT-7306 暗い写真では、つまみの右端が「中央を 0.45 へ」「上位 5% を 0.80 へ」の量になる', () => {
  it('中間調・露出・コントラストの両端と中央', () => {
    const right = adaptValues({ ...NEUTRAL, gamma: 2.5, exposure: 2.2, contrast: 1.9 }, DARK);
    expect(right.gamma).toBeCloseTo(Math.log(0.2) / Math.log(0.45), 6);
    expect(right.exposure).toBeCloseTo(Math.pow(0.8 / 0.6, 2.2), 6);
    expect(right.contrast).toBeCloseTo(1 + 0.9 * (1 - 0.55), 6);
    const left = adaptValues({ ...NEUTRAL, gamma: 0.4, exposure: 1 / 2.2, contrast: 1 / 1.9 }, DARK);
    expect(left.gamma).toBeCloseTo(1 / 1.8, 6);
    expect(left.exposure).toBeCloseTo(1 / 2.0, 6);
    expect(left.contrast).toBeCloseTo(1 / 1.6, 6);
    const center = adaptValues({ ...NEUTRAL }, DARK);
    expect([center.gamma, center.exposure, center.contrast]).toEqual([1, 1, 1]);
  });
});

describe('UT-7307 明暗の差・ノイズ除去・シャープネスは写真の暗さと粒の大きさで効きが変わる', () => {
  it('暗い写真の倍率', () => {
    const out = adaptValues({ ...NEUTRAL, compress: 1, denoise: 1, sharpen: 1, saturation: 1.4, wb: 1 }, DARK);
    expect(out.compress).toBeCloseTo(0.3 / 0.35, 6);
    expect(out.denoise).toBeCloseTo(0.75, 6);
    expect(out.sharpen).toBeCloseTo(0.95, 6);
    expect(out.saturation).toBe(1.4);
    expect(out.wb).toBe(1);
  });
});

describe('UT-7308 プリセットは移植元と同じ意図の値を返す', () => {
  it('明るさ優先・文字くっきり・色・ノイズ補正', () => {
    expect(presetValues('brightness', DARK)).toEqual({
      ...NEUTRAL,
      compress: 0.7,
      gamma: Math.pow(2.5, 0.45),
      denoise: 0.8,
      wb: 1,
    });
    expect(presetValues('text', DARK)).toEqual({
      ...NEUTRAL,
      denoise: 0.7,
      sharpen: 0.6,
      contrast: Math.pow(1.9, 0.35),
      gamma: Math.pow(2.5, 0.25),
      compress: 0.3,
      wb: 1,
    });
    expect(presetValues('clean', DARK)).toEqual({ ...NEUTRAL, wb: 1, denoise: 0.6 });
  });

  it('屋外・明るすぎは明るい画素の割合と中央の明るさで量が決まる(下限 0.1)', () => {
    const bright = presetValues('overexposed', { ...DARK, bright: 0.15, median: 0.5 });
    expect(bright.exposure).toBeCloseTo(Math.pow(2.2, -0.35), 10);
    expect(bright.gamma).toBeCloseTo(Math.pow(2.5, -0.1), 10);
    expect([bright.compress, bright.contrast]).toEqual([1, 1]);
    const mild = presetValues('overexposed', { ...DARK, bright: 0, median: 0.5 });
    expect(mild.exposure).toBeCloseTo(Math.pow(2.2, -0.035), 10);
  });
});

describe('UT-7309 ヒストグラムから分位点・明るい画素の割合を求める', () => {
  it('分位点と統計', () => {
    const hist = histAt({ 10: 50, 100: 400, 230: 50 });
    expect(histogramPercentile(hist, 0.05)).toBeCloseTo(10 / 255, 10);
    expect(histogramPercentile(hist, 0.5)).toBeCloseTo(100 / 255, 10);
    expect(histogramPercentile(hist, 0.95)).toBeCloseTo(230 / 255, 10);
    const st = statsFromHistogram(hist, 0.02, NO_WB_GAIN);
    expect(st).toEqual({
      median: 100 / 255,
      p05: 10 / 255,
      p95: 230 / 255,
      bright: 0.1,
      noise: 0.02,
      wb: NO_WB_GAIN,
    });
  });
});

describe('UT-7310 CLHE の曲線は単調で両端が 0 と 255、何もしない曲線は恒等', () => {
  it('単調・端の固定・恒等', () => {
    const curve = buildCurve(histAt({ 20: 1000, 40: 10, 200: 5 }));
    expect(curve).toHaveLength(1024);
    expect(curve[0]).toBe(0);
    expect(curve[255 * 4]).toBe(255);
    for (let i = 1; i < 256; i++) {
      expect(curve[i * 4]).toBeGreaterThanOrEqual(curve[(i - 1) * 4]!);
      expect(curve[i * 4 + 1]).toBe(curve[i * 4]);
      expect(curve[i * 4 + 3]).toBe(255);
    }
    const id = identityCurve();
    for (let i = 0; i < 256; i++) expect(id[i * 4]).toBe(i);
  });
});

describe('UT-7311 黒の締め直しは暗部を動かしたときだけ、色かぶりの倍率は強さのぶんだけ効く', () => {
  it('黒の締め直しと倍率', () => {
    expect(blackFloorFor({ ...NEUTRAL })).toBe(0);
    expect(blackFloorFor({ ...NEUTRAL, compress: 0.5 })).toBeCloseTo(0.025, 10);
    expect(blackFloorFor({ ...NEUTRAL, compress: 1, autoTone: 1 })).toBe(0.06);
    const half = scaledWbGain({ x: 1.2, y: 0.8, z: 1 }, 0.5);
    expect(half.x).toBeCloseTo(1.1, 10);
    expect(half.y).toBeCloseTo(0.9, 10);
    expect(half.z).toBe(1);
    expect(scaledWbGain({ x: 1.2, y: 0.8, z: 1 }, 0)).toEqual({ x: 1, y: 1, z: 1 });
    expect(scaledWbGain(null, 1)).toEqual({ x: 1, y: 1, z: 1 });
  });
});

describe('UT-7312 ノイズ量と色かぶりの倍率の分岐(件数の下限・上下限の丸め)', () => {
  it('ノイズ量', () => {
    expect(noiseFromDiffs(new Array(199).fill(0.01))).toBeNull();
    expect(noiseFromDiffs(new Array(201).fill(0.01))).toBe(0.01);
    expect(noiseFromDiffs(new Array(201).fill(0))).toBe(0.004);
    expect(noiseFromDiffs(new Array(201).fill(0.5))).toBe(0.08);
  });

  it('色かぶり', () => {
    expect(castGain(100, 100, 100, 199)).toBe(NO_WB_GAIN);
    expect(castGain(100 * 300, 100 * 300, 100 * 300, 300)).toEqual({ x: 1, y: 1, z: 1 });
    const red = castGain(250 * 300, 50 * 300, 50 * 300, 300);
    expect(red.x).toBe(0.75);
    expect(red.y).toBe(1.35);
  });
});

describe('UT-7313 adaptValues の丸め(中央の明るさの上下限・明るい写真で左側が強くなる)', () => {
  it('明るい写真', () => {
    const bright: PanoStats = { median: 0.9, p05: 0.5, p95: 1, bright: 0.4, noise: 0.004, wb: NO_WB_GAIN };
    const left = adaptValues({ ...NEUTRAL, gamma: 0.4, exposure: 1 / 2.2 }, bright);
    expect(left.gamma).toBeCloseTo(1 / Math.min(3.5, Math.max(1.8, Math.log(0.55) / Math.log(0.9))), 6);
    expect(left.exposure).toBeCloseTo(1 / Math.min(4, Math.max(2, Math.pow(0.9 / 0.5, 2.2))), 6);
    const right = adaptValues({ ...NEUTRAL, gamma: 2.5, exposure: 2.2, denoise: 1 }, bright);
    expect(right.gamma).toBe(1.15);
    expect(right.exposure).toBe(1.15);
    expect(right.denoise).toBe(0.4);
    expect(clamp01(-1)).toBe(0);
    expect(clamp01(0.05, 0.1)).toBe(0.1);
    expect(clamp01(2)).toBe(1);
  });
});
