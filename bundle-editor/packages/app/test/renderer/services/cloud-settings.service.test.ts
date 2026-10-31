// renderer/services/cloud-settings.service.ts(機能設計 §2.10・詳細設計 §4.22・§4.48。test-unit/app-renderer.yml の UT-498、app-cloud-color-mode.yml の UT-1030、app-volume-occlusion.yml の UT-1047)。
import { describe, expect, it } from 'vitest';
import { CloudSettings, budgetLabel, lowerBudget } from '../../../src/renderer/services/cloud-settings.service.ts';

describe('UT-498 点の大きさは既定でアダプティブ・固定の px 2(固定の px は 1〜5)で固定 / アダプティブを選べ、表示点数の上限は既定 800 万で 8 つから選び、起動ごとに既定へ戻す', () => {
  it('UT-498 a〜d', () => {
    const a = new CloudSettings();
    expect(a.sizeMode()).toBe('adaptive');
    expect(new Set(a.pointSizeModes)).toEqual(new Set(['fixed', 'adaptive']));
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
    expect([b.sizeMode(), b.pointSize(), b.budget()]).toEqual(['adaptive', 2, 8_000_000]);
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
