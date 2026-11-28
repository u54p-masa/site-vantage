// 点群の表示の設定の値・preset・変更の純関数(詳細設計 §47.2)。
import { describe, expect, it } from 'vitest';
import {
  CLOUD_DEPTH,
  CLOUD_MIN_NODE_PIXELS,
  CLOUD_RANGE,
  DEFAULT_CLOUD_QUALITY,
  MONO_POINT_COLORS,
  POINT_COLOR_MODES,
  POINT_TRANSPARENCY,
  budgetPatch,
  datasetColorMap,
  datasetColorOf,
  datasetColorRgb,
  isCloudQualityState,
  isPointColorMode,
  isPointTransparency,
  isQualityValue,
  monoPointColor,
  normalizeQualityValue,
  parseCloudQualityPatch,
  parseQualityValue,
  pointOpacity,
  presetPatch,
  qualityValuePatch,
  readCloudQuality,
} from '../../src/shared/cloud-display.ts';

describe('cloud-display', () => {
  it('UT-5900 normalizeQualityValue と parseQualityValue は範囲の端へ挟み近い刻みへ丸め、数でない・空の入力は null', () => {
    expect(normalizeQualityValue(5, CLOUD_RANGE)).toBe(20);
    expect(normalizeQualityValue(1500, CLOUD_RANGE)).toBe(1000);
    expect(normalizeQualityValue(150.4, CLOUD_RANGE)).toBe(150);
    expect(normalizeQualityValue(44, CLOUD_MIN_NODE_PIXELS)).toBe(40);
    expect(normalizeQualityValue(45, CLOUD_MIN_NODE_PIXELS)).toBe(50);
    expect(normalizeQualityValue(Number.NaN, CLOUD_RANGE)).toBeNull();
    expect(parseQualityValue('', CLOUD_RANGE)).toBeNull();
    expect(parseQualityValue(' 300 ', CLOUD_RANGE)).toBe(300);
    expect(parseQualityValue('abc', CLOUD_RANGE)).toBeNull();
  });

  it('UT-5901 isQualityValue・isPointTransparency・isPointColorMode・isCloudQualityState は範囲・刻み・型の外を偽にする', () => {
    expect([0, 99, 100, 7, 7.5, '5'].map(isPointTransparency)).toEqual([true, true, false, true, false, false]);
    expect([12, 13, 1.5].map((v) => isQualityValue(v, CLOUD_DEPTH))).toEqual([true, false, false]);
    expect(['rgb', 'dataset', 'x'].map(isPointColorMode)).toEqual([true, true, false]);
    expect(['balanced', 'custom', 'foo'].map(isCloudQualityState)).toEqual([true, true, false]);
    expect(POINT_TRANSPARENCY).toEqual({ min: 0, max: 99, step: 1, default: 0 });
  });

  it('UT-5902 presetPatch は 4 つの preset の範囲・詳細度・上限と preset の ID を返し、最小ノードサイズは含めず、知らない ID と custom は null', () => {
    expect(presetPatch('highPerformance')).toEqual({ cloudQuality: { preset: 'highPerformance', range: 75, maxDepth: 6 }, pointBudget: 4_000_000 });
    expect(presetPatch('balanced')).toEqual({ cloudQuality: { preset: 'balanced', range: 150, maxDepth: 8 }, pointBudget: 8_000_000 });
    expect(presetPatch('highQuality')).toEqual({ cloudQuality: { preset: 'highQuality', range: 300, maxDepth: 12 }, pointBudget: 40_000_000 });
    expect(presetPatch('outdoor')).toEqual({ cloudQuality: { preset: 'outdoor', range: 1000, maxDepth: 6 }, pointBudget: 8_000_000 });
    expect(presetPatch('custom')).toBeNull();
    expect(presetPatch('x')).toBeNull();
  });

  it('UT-5903 qualityValuePatch は丸めた値が今と違うときだけその値と preset custom を返し、同じ値・数でない値は null', () => {
    expect(DEFAULT_CLOUD_QUALITY).toEqual({ preset: 'balanced', range: 150, maxDepth: 8, minNodePixels: 50 });
    expect(qualityValuePatch(DEFAULT_CLOUD_QUALITY, 'range', 200)).toEqual({ cloudQuality: { range: 200, preset: 'custom' } });
    expect(qualityValuePatch(DEFAULT_CLOUD_QUALITY, 'range', 150.2)).toBeNull();
    expect(qualityValuePatch(DEFAULT_CLOUD_QUALITY, 'maxDepth', Number.NaN)).toBeNull();
    expect(qualityValuePatch(DEFAULT_CLOUD_QUALITY, 'minNodePixels', 54)).toBeNull();
  });

  it('UT-5904 budgetPatch は今と違う上限なら preset を custom にし、同じ上限なら上限だけを返す', () => {
    expect(budgetPatch(8_000_000, 16_000_000)).toEqual({ pointBudget: 16_000_000, cloudQuality: { preset: 'custom' } });
    expect(budgetPatch(8_000_000, 8_000_000)).toEqual({ pointBudget: 8_000_000 });
  });

  it('UT-5905 readCloudQuality は項目ごとに不正・無い値を既定にし、parseCloudQualityPatch は知らないキー・不正な値で null', () => {
    expect(readCloudQuality(undefined)).toEqual(DEFAULT_CLOUD_QUALITY);
    expect(readCloudQuality({ preset: 'x', range: 5000, maxDepth: 6, minNodePixels: 55 })).toEqual({ preset: 'balanced', range: 150, maxDepth: 6, minNodePixels: 50 });
    expect(parseCloudQualityPatch({ range: 300 })).toEqual({ range: 300 });
    expect(parseCloudQualityPatch({ preset: 'custom', minNodePixels: 0 })).toEqual({ preset: 'custom', minNodePixels: 0 });
    expect(parseCloudQualityPatch({ foo: 1 })).toBeNull();
    expect(parseCloudQualityPatch({ maxDepth: 1.5 })).toBeNull();
    expect(parseCloudQualityPatch({ preset: 'x' })).toBeNull();
    expect(parseCloudQualityPatch([])).toBeNull();
  });

  it('UT-5906 pointOpacity・datasetColorOf・datasetColorMap・datasetColorRgb', () => {
    expect([0, 50, 99].map(pointOpacity).map((v) => Number(v.toFixed(6)))).toEqual([1, 0.5, 0.01]);
    expect([0, 9, 10, -1].map(datasetColorOf)).toEqual(['#56b4e9', '#dddddd', '#56b4e9', '#dddddd']);
    expect([...datasetColorMap([7, 3, 9])]).toEqual([
      [7, '#56b4e9'],
      [3, '#d55e00'],
      [9, '#009e73'],
    ]);
    expect(datasetColorRgb('#ff8000')).toEqual([1, 128 / 255, 0]);
  });
});

describe('UT-5917 点の色の選び方に単色(mono)があり、monoPointColor は背景の相対輝度が 0.5 を超えれば黒、そうでなければ白', () => {
  it('mono と背景ごとの色', () => {
    expect(POINT_COLOR_MODES).toEqual(['rgb', 'dataset', 'mono']);
    expect(isPointColorMode('mono')).toBe(true);
    expect(MONO_POINT_COLORS).toEqual({ onDark: '#ffffff', onLight: '#000000' });
    // 黒・濃い灰・灰(#808080 = 0.502)は白、白・明るい灰は黒。
    for (const bg of ['#000000', '#1e1e1e', '#404040', '#7f7f7f']) expect(monoPointColor(bg), bg).toBe('#ffffff');
    for (const bg of ['#ffffff', '#e0e0e0', '#808080', '#ffff00']) expect(monoPointColor(bg), bg).toBe('#000000');
    // 彩度の高い色は輝度で決まる(青は暗く、黄は明るい)。
    expect(monoPointColor('#0000ff')).toBe('#ffffff');
  });
});
