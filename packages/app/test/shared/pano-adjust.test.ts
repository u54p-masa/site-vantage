// パノラマの画質調整の値の形・つまみ・設定の検証と正規化(詳細設計 §68.2・§68.3。単体試験仕様 test-unit/pano-adjust.yml)。
// UT-7300〜UT-7302 は mmview2 の pano-adjust.model.spec.ts(UT-10〜UT-12)の期待値の写し。
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PANO_ADJUST,
  NEUTRAL,
  PANO_ADJUST_KEYS,
  PANO_ADJUST_LIMITS,
  PRESET_KINDS,
  SLIDERS,
  applyPanoAdjustPatch,
  isNeutralValues,
  isPanoAdjustValue,
  parsePanoAdjustPatch,
  readPanoAdjust,
  sliderMax,
  sliderMin,
  sliderPosition,
  sliderStep,
  sliderValue,
} from '../../src/shared/pano-adjust.ts';

describe('UT-7300 既定値は 13 項目すべて「変更なし」で、1 項目でも動かすと無調整でなくなる', () => {
  it('既定値', () => {
    expect(NEUTRAL).toEqual({ gamma: 1, exposure: 1, contrast: 1, sharpen: 0, saturation: 1, shadows: 0, highlights: 0, blackPoint: 0, whitePoint: 1, autoTone: 0, denoise: 0, compress: 0, wb: 0 });
    expect(PANO_ADJUST_KEYS).toHaveLength(13);
    expect(Object.isFrozen(NEUTRAL)).toBe(true);
    expect(isNeutralValues({ ...NEUTRAL })).toBe(true);
    for (const key of PANO_ADJUST_KEYS) expect(isNeutralValues({ ...NEUTRAL, [key]: NEUTRAL[key] + 0.01 }), key).toBe(false);
    expect(PRESET_KINDS).toEqual(['brightness', 'text', 'overexposed', 'clean']);
  });
});

describe('UT-7301 つまみは 8 本で、移植元と同じ並び・種類・範囲', () => {
  it('並びと範囲', () => {
    expect(SLIDERS.map((s) => s.key)).toEqual(['denoise', 'gamma', 'highlights', 'exposure', 'compress', 'contrast', 'sharpen', 'saturation']);
    expect(SLIDERS).toEqual([
      { key: 'denoise', kind: 'add', min: 0, max: 1, step: 0.01 },
      { key: 'gamma', kind: 'mul', base: 2.5 },
      { key: 'highlights', kind: 'add', min: 0, max: 0.3, step: 0.01 },
      { key: 'exposure', kind: 'mul', base: 2.2 },
      { key: 'compress', kind: 'add', min: 0, max: 1, step: 0.01 },
      { key: 'contrast', kind: 'mul', base: 1.9 },
      { key: 'sharpen', kind: 'add', min: 0, max: 2, step: 0.05 },
      { key: 'saturation', kind: 'add', min: 0, max: 2, step: 0.01 },
    ]);
  });
});

describe('UT-7302 対数目盛のつまみは位置 -1..1 で値 base^p、中央はちょうど 1、足し算のつまみは値そのもの', () => {
  it('写像', () => {
    const gamma = SLIDERS[1]!;
    const sharpen = SLIDERS[6]!;
    expect([sliderMin(gamma), sliderMax(gamma), sliderStep(gamma)]).toEqual([-1, 1, 0.005]);
    expect([sliderMin(sharpen), sliderMax(sharpen), sliderStep(sharpen)]).toEqual([0, 2, 0.05]);
    expect(sliderValue(gamma, 0)).toBe(1);
    expect(sliderValue(gamma, 1)).toBeCloseTo(2.5, 10);
    expect(sliderValue(gamma, -1)).toBeCloseTo(0.4, 10);
    expect(sliderPosition(gamma, 2.5)).toBeCloseTo(1, 10);
    expect(sliderPosition(gamma, Math.pow(2.5, 0.45))).toBeCloseTo(0.45, 10);
    expect(sliderValue(sharpen, 0.6)).toBe(0.6);
    expect(sliderPosition(sharpen, 0.6)).toBe(0.6);
    // 既定の刻み・範囲(定義に無いとき)
    expect([sliderMin({ key: 'denoise', kind: 'add' }), sliderMax({ key: 'denoise', kind: 'add' }), sliderStep({ key: 'denoise', kind: 'add' })]).toEqual([0, 1, 0.01]);
    expect(sliderValue({ key: 'gamma', kind: 'mul' }, 1)).toBeCloseTo(Math.E, 10);
    expect(sliderPosition({ key: 'gamma', kind: 'mul' }, Math.E)).toBeCloseTo(1, 10);
  });
});

describe('UT-7303 設定 panoAdjust の値の範囲・patch の検証(知らないキー・型違い・範囲の外は null)', () => {
  it('範囲', () => {
    expect(PANO_ADJUST_LIMITS.gamma.min).toBeCloseTo(0.4, 6);
    expect(PANO_ADJUST_LIMITS.gamma.max).toBeCloseTo(2.5, 6);
    expect(PANO_ADJUST_LIMITS.highlights).toEqual({ min: 0, max: 0.3 });
    expect(PANO_ADJUST_LIMITS.wb).toEqual({ min: 0, max: 1 });
    // つまみの両端(Math.pow の丸め)を受ける
    for (const s of SLIDERS) {
      expect(isPanoAdjustValue(s.key, sliderValue(s, sliderMin(s))), s.key).toBe(true);
      expect(isPanoAdjustValue(s.key, sliderValue(s, sliderMax(s))), s.key).toBe(true);
    }
    expect(isPanoAdjustValue('gamma', 2.6)).toBe(false);
    expect(isPanoAdjustValue('denoise', -0.01)).toBe(false);
    expect(isPanoAdjustValue('denoise', Number.NaN)).toBe(false);
    expect(isPanoAdjustValue('denoise', '0.5')).toBe(false);
  });
  it('patch', () => {
    expect(parsePanoAdjustPatch({ enabled: true, values: { gamma: 1.5, wb: 1 }, preset: 'text' })).toEqual({ enabled: true, values: { gamma: 1.5, wb: 1 }, preset: 'text' });
    expect(parsePanoAdjustPatch({ preset: null })).toEqual({ preset: null });
    expect(parsePanoAdjustPatch({})).toEqual({});
    for (const bad of [null, [], 'x', { enabled: 1 }, { preset: 'night' }, { values: [] }, { values: { foo: 1 } }, { values: { gamma: 3 } }, { values: { sharpen: '1' } }, { on: true }]) expect(parsePanoAdjustPatch(bad), JSON.stringify(bad)).toBeNull();
  });
});

describe('UT-7304 設定 panoAdjust の読み込みは型違い・範囲の外の項目を既定にし、部分の値は項目ごとに重ねる', () => {
  it('読み込み', () => {
    expect(readPanoAdjust(undefined)).toEqual(DEFAULT_PANO_ADJUST);
    expect(readPanoAdjust({ enabled: true, values: { gamma: 2, denoise: 5, contrast: 'x' }, preset: 'clean' })).toEqual({ enabled: true, values: { ...NEUTRAL, gamma: 2 }, preset: 'clean' });
    expect(readPanoAdjust({ enabled: 'yes', values: [], preset: 'night' })).toEqual(DEFAULT_PANO_ADJUST);
  });
  it('重ねる', () => {
    const base = { enabled: true, values: { ...NEUTRAL, gamma: 2 }, preset: 'text' as const };
    expect(applyPanoAdjustPatch(base, undefined)).toBe(base);
    expect(applyPanoAdjustPatch(base, { values: { denoise: 0.5 }, preset: null })).toEqual({ enabled: true, values: { ...NEUTRAL, gamma: 2, denoise: 0.5 }, preset: null });
    expect(applyPanoAdjustPatch(base, { enabled: false })).toEqual({ ...base, enabled: false });
  });
});
