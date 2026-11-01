// renderer/services/cloud-settings.service.ts(機能設計 §2.10・詳細設計 §4.22・§4.48。test-unit/app-renderer.yml の UT-498、app-cloud-color-mode.yml の UT-1030、app-volume-occlusion.yml の UT-1047)。
import { describe, expect, it } from 'vitest';
import { CLOUD_DEPTH, CLOUD_MIN_NODE_PIXELS, CLOUD_QUALITY_PRESETS, CLOUD_RANGE, CloudSettings, budgetLabel, lowerBudget, normalizeQualityValue, parseQualityValue } from '../../../src/renderer/services/cloud-settings.service.ts';

describe('UT-498 点の大きさは既定でアダプティブ・固定の px 2(固定の px は 1〜5)で固定 / アダプティブを選べ、表示点数の上限は既定 800 万で 8 つから選び、起動ごとに既定へ戻す', () => {
  it('UT-498 a〜d', () => {
    const a = new CloudSettings();
    expect(a.sizeMode()).toBe('attenuated');
    expect(new Set(a.pointSizeModes)).toEqual(new Set(['fixed', 'attenuated', 'adaptive']));
    expect(a.pointSize()).toBe(2);
    expect(new Set(a.pointSizeOptions)).toEqual(new Set([1, 2, 3, 4, 5]));
    expect(a.budget()).toBe(8_000_000);
    expect(new Set(a.budgetOptions)).toEqual(new Set([2_000_000, 4_000_000, 8_000_000, 16_000_000, 24_000_000, 40_000_000, 60_000_000, 100_000_000]));
    // b
    a.setSizeMode('fixed');
    a.setPointSize(5);
    a.setBudget(100_000_000);
    expect([a.sizeMode(), a.pointSize(), a.budget()]).toEqual(['fixed', 5, 100_000_000]);
    const b = new CloudSettings();
    expect([b.sizeMode(), b.pointSize(), b.budget()]).toEqual(['attenuated', 2, 8_000_000]);
    // c. 選び口に無い値(範囲の外・間の値)は無視して今の値を保つ
    a.setSizeMode('auto');
    for (const size of [0, 6, 2.5]) a.setPointSize(size);
    for (const budget of [1_000_000, 5_000_000, 200_000_000]) a.setBudget(budget);
    expect([a.sizeMode(), a.pointSize(), a.budget()]).toEqual(['fixed', 5, 100_000_000]);
    // d. 別をアダプティブへ戻しても px を保つ
    a.setSizeMode('adaptive');
    expect([a.sizeMode(), a.pointSize()]).toEqual(['adaptive', 5]);
  });
});

describe('UT-965 GPU のメモリが足りないときは上限を今より小さい選び口のうち最も大きいものへ 1 段下げて知らせを出し、最小なら何もしない', () => {
  it('UT-965 a〜d', () => {
    // a. 下げる先
    expect([100_000_000, 8_000_000, 5_000_000, 2_000_000, 1_000_000].map(lowerBudget)).toEqual([60_000_000, 4_000_000, 4_000_000, null, null]);
    // b. 8,000,000 から 2 回
    const s = new CloudSettings();
    expect(s.gpuLowered()).toBeNull();
    expect([s.lowerForGpu(), s.budget(), s.gpuLowered()]).toEqual([true, 4_000_000, 4_000_000]);
    expect([s.lowerForGpu(), s.budget(), s.gpuLowered()]).toEqual([true, 2_000_000, 2_000_000]);
    // c. 最小からは下げない(知らせは前のまま)
    expect([s.lowerForGpu(), s.budget(), s.gpuLowered()]).toEqual([false, 2_000_000, 2_000_000]);
    // d. 利用者が上限を選んだら知らせを消す
    s.setBudget(16_000_000);
    expect([s.budget(), s.gpuLowered()]).toEqual([16_000_000, null]);
  });
});

describe('UT-970 上限の選び口の表示は 1 億の倍数を億の単位、ほかを万の単位(桁区切り)で出す', () => {
  it('UT-970', () => {
    const labels = new CloudSettings().budgetOptions.map((b) => { const l = budgetLabel(b); return `${l.key}:${l.count}`; });
    expect(labels).toEqual([
      'cloud.budgetOption:200',
      'cloud.budgetOption:400',
      'cloud.budgetOption:800',
      'cloud.budgetOption:1,600',
      'cloud.budgetOption:2,400',
      'cloud.budgetOption:4,000',
      'cloud.budgetOption:6,000',
      'cloud.budgetOptionOku:1',
    ]);
  });
});

describe('UT-1030 点の色の選び方はカラー / データセットの色の 2 つで既定はカラー、選択肢に無い値は無視し、起動ごとに既定へ戻す', () => {
  it('UT-1030', () => {
    const a = new CloudSettings();
    expect([a.colorMode(), [...a.pointColorModes]]).toEqual(['rgb', ['rgb', 'dataset']]);
    a.setColorMode('dataset');
    expect(a.colorMode()).toBe('dataset');
    for (const mode of ['', 'mono', 'RGB']) a.setColorMode(mode);
    expect(a.colorMode()).toBe('dataset');
    a.setColorMode('rgb');
    expect(a.colorMode()).toBe('rgb');
    a.setColorMode('dataset');
    expect(new CloudSettings().colorMode()).toBe('rgb');
  });
});

describe('UT-1047 エッジの強調は既定で OFF、setEdl で ON / OFF を切り替え、起動ごとに既定へ戻す', () => {
  it('UT-1047', () => {
    const a = new CloudSettings();
    expect(a.edl()).toBe(false);
    a.setEdl(true);
    expect(a.edl()).toBe(true);
    a.setEdl(false);
    expect(a.edl()).toBe(false);
    a.setEdl(true);
    expect(new CloudSettings().edl()).toBe(false);
  });
});

describe('点群の品質(§2.24・§4.63。test-unit/app-cloud-quality.yml)', () => {
  const values = (s: CloudSettings) => [s.qualityPreset(), s.range(), s.maxDepth(), s.budget(), s.minNodePixels()];

  it('UT-1526 既定はバランスで、preset は範囲・詳細度・上限を動かし、最小ノードサイズは変えない。起動ごとに既定へ戻す', () => {
    const s = new CloudSettings();
    expect(values(s)).toEqual(['balanced', 150, 8, 8_000_000, 50]);
    expect(new Set(s.qualityPresetIds)).toEqual(new Set(['highPerformance', 'balanced', 'highQuality', 'outdoor']));
    s.setMinNodePixels(120);
    s.setPreset('highPerformance');
    expect(values(s)).toEqual(['highPerformance', 75, 6, 4_000_000, 120]);
    s.setPreset('highQuality');
    expect(values(s)).toEqual(['highQuality', 300, 12, 40_000_000, 120]);
    s.setPreset('outdoor');
    expect(values(s)).toEqual(['outdoor', 1000, 6, 8_000_000, 120]);
    s.setPreset('balanced');
    expect(values(s)).toEqual(['balanced', 150, 8, 8_000_000, 120]);
    expect(values(new CloudSettings())).toEqual(['balanced', 150, 8, 8_000_000, 50]);
    // preset の上限はすべて選び口にある
    for (const id of s.qualityPresetIds) expect(s.budgetOptions).toContain(CLOUD_QUALITY_PRESETS[id].budget);
  });

  it('UT-1527 値を変えると「カスタム」になり、同じ値の確定では外れず、値を戻しても「カスタム」のまま、custom と未知の preset は無視する', () => {
    const change: [string, (s: CloudSettings) => void][] = [
      ['range', (s) => s.setRange(151)],
      ['depth', (s) => s.setMaxDepth(9)],
      ['min', (s) => s.setMinNodePixels(60)],
      ['budget', (s) => s.setBudget(16_000_000)],
    ];
    for (const [name, apply] of change) {
      const s = new CloudSettings();
      apply(s);
      expect(s.qualityPreset(), name).toBe('custom');
    }
    const s = new CloudSettings();
    s.setRange(150);
    s.setMaxDepth(8);
    s.setMinNodePixels(50);
    s.setBudget(8_000_000);
    expect(s.qualityPreset()).toBe('balanced');
    s.setRange(200);
    s.setRange(150);
    expect(s.qualityPreset()).toBe('custom');
    for (const id of ['custom', 'unknown']) {
      s.setPreset(id);
      expect(values(s)).toEqual(['custom', 150, 8, 8_000_000, 50]);
    }
    s.setPreset('balanced');
    expect(s.qualityPreset()).toBe('balanced');
  });

  it('UT-1528 範囲の外は端へ、刻みに合わない値は近い刻みへ丸め、空と数でない入力は null で今の値を保つ', () => {
    expect([10, 20, 20.4, 75, 1000, 5000].map((v) => normalizeQualityValue(v, CLOUD_RANGE))).toEqual([20, 20, 20, 75, 1000, 1000]);
    expect([-1, 0, 7.6, 12, 13].map((v) => normalizeQualityValue(v, CLOUD_DEPTH))).toEqual([0, 0, 8, 12, 12]);
    expect([-5, 0, 4, 5, 54, 999, 1001].map((v) => normalizeQualityValue(v, CLOUD_MIN_NODE_PIXELS))).toEqual([0, 0, 0, 10, 50, 1000, 1000]);
    expect([NaN, Infinity, -Infinity].map((v) => normalizeQualityValue(v, CLOUD_RANGE))).toEqual([null, null, null]);
    expect(['', '  ', 'abc', '12x'].map((t) => parseQualityValue(t, CLOUD_DEPTH))).toEqual([null, null, null, null]);
    expect([' 8 ', '99', '-3', '0'].map((t) => parseQualityValue(t, CLOUD_DEPTH))).toEqual([8, 12, 0, 0]);
    const s = new CloudSettings();
    s.setRange(5);
    s.setMaxDepth(99);
    s.setMinNodePixels(1234);
    expect([s.range(), s.maxDepth(), s.minNodePixels()]).toEqual([20, 12, 1000]);
    const t = new CloudSettings();
    t.setRange(NaN);
    t.setMaxDepth(NaN);
    t.setMinNodePixels(NaN);
    expect(values(t)).toEqual(['balanced', 150, 8, 8_000_000, 50]);
  });

  it('UT-1529 GPU のメモリ不足で上限を下げると「カスタム」になり、下げられないときは変えず、preset を選び直すと上限を戻して知らせを消す', () => {
    const s = new CloudSettings();
    expect(s.lowerForGpu()).toBe(true);
    expect([s.qualityPreset(), s.budget(), s.gpuLowered(), s.range(), s.maxDepth()]).toEqual(['custom', 4_000_000, 4_000_000, 150, 8]);
    s.setPreset('balanced');
    expect([s.qualityPreset(), s.budget(), s.gpuLowered()]).toEqual(['balanced', 8_000_000, null]);
    const floor = new CloudSettings();
    floor.setPreset('highPerformance');
    expect(floor.lowerForGpu()).toBe(true);
    floor.setPreset('highPerformance');
    floor.budget.set(2_000_000);
    expect(floor.lowerForGpu()).toBe(false);
    expect(floor.qualityPreset()).toBe('highPerformance');
  });
});

describe('UT-1958 点の透明度は既定 0 % で 0〜95 % に挟む', () => {
  it('UT-1958 挟みと不正な値', () => {
    const s = new CloudSettings();
    expect(s.pointTransparency()).toBe(0);
    s.setPointTransparency(50);
    expect(s.pointTransparency()).toBe(50);
    s.setPointTransparency(100);
    expect(s.pointTransparency()).toBe(95);
    s.setPointTransparency(-5);
    expect(s.pointTransparency()).toBe(0);
    s.setPointTransparency(Number.NaN);
    expect(s.pointTransparency()).toBe(0);
  });
});
