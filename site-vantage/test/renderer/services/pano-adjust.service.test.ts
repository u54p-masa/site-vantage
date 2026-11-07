// パノラマの画質調整の状態(詳細設計 §68.8。単体試験仕様 test-unit/pano-adjust.yml の UT-7322〜UT-7325)。
// 設定は偽物(signal と patch の記録。mergeSettings で写しへ当てる)。mmview2 の pano-adjust.service.spec.ts の UT-53・UT-55・UT-60 の観点を写す。
import { signal } from '@angular/core';
import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, type AppSettings, type SettingsPatch } from '../../../src/shared/bridge-api.ts';
import { NEUTRAL } from '../../../src/shared/pano-adjust.ts';
import { NO_WB_GAIN, presetValues, type PanoStats } from '../../../src/renderer/view/pano-adjust-math.ts';
import { PanoAdjustService } from '../../../src/renderer/services/pano-adjust.service.ts';
import { mergeSettings } from '../../../src/renderer/services/settings.service.ts';

const DARK: PanoStats = { median: 0.2, p05: 0.05, p95: 0.6, bright: 0.02, noise: 0.01, wb: NO_WB_GAIN };

function make(initial: AppSettings = DEFAULT_SETTINGS): { svc: PanoAdjustService; patches: SettingsPatch[]; settings: ReturnType<typeof signal<AppSettings>> } {
  const settings = signal<AppSettings>(initial);
  const patches: SettingsPatch[] = [];
  const svc = new PanoAdjustService({
    settings: {
      settings,
      patch: async (p: SettingsPatch) => {
        patches.push(p);
        settings.update((s) => mergeSettings(s, p));
        return true;
      },
    },
  });
  return { svc, patches, settings };
}

describe('UT-7322 モードと値とプリセットは設定 panoAdjust から読み、操作は設定へ部分の値で覚える', () => {
  it('読みと操作', () => {
    const { svc, patches } = make();
    expect([svc.modeOn(), svc.isNeutral(), svc.activePreset()]).toEqual([false, true, null]);
    svc.setMode(true);
    expect(patches.at(-1)).toEqual({ panoAdjust: { enabled: true } });
    expect(svc.modeOn()).toBe(true);
    svc.setValue('gamma', 1.5);
    expect(patches.at(-1)).toEqual({ panoAdjust: { values: { gamma: 1.5 }, preset: null } });
    expect(svc.values().gamma).toBe(1.5);
    expect(svc.isNeutral()).toBe(false);
  });
  it('前の版の写し(panoAdjust の無い設定)は既定', () => {
    const { panoAdjust: _omit, ...old } = DEFAULT_SETTINGS;
    const { svc } = make(old as AppSettings);
    expect(svc.saved()).toEqual({ enabled: false, values: NEUTRAL, preset: null });
  });
});

describe('UT-7323 写真の球へ渡す状態は、モードが入で値が無調整でないときだけ on。「詳細設定」の開閉は保存しない signal', () => {
  it('state', () => {
    const { svc } = make();
    expect(svc.state().on).toBe(false);
    svc.setMode(true);
    expect(svc.state().on).toBe(false); // 無調整
    svc.setValue('denoise', 0.5);
    expect(svc.state()).toEqual({ on: true, values: { ...NEUTRAL, denoise: 0.5 } });
    svc.setMode(false);
    expect(svc.state().on).toBe(false);
    // 「調整前を見る」は持たない(2026-11-07 ユーザー指示)
    expect('previewNeutral' in svc).toBe(false);
    expect('setPreviewNeutral' in svc).toBe(false);
  });
  it('詳細設定の開閉', () => {
    const { svc, patches } = make();
    expect(svc.advancedOpen()).toBe(false);
    const n = patches.length;
    svc.advancedOpen.set(true);
    expect(svc.advancedOpen()).toBe(true);
    expect(patches.length).toBe(n);
  });
});

describe('UT-7324 プリセットはプライマリの今の写真を解析して値を入れ、解析できなければ値を変えずに「解析できませんでした」を出す', () => {
  it('解析できる・できない', () => {
    const { svc, patches } = make();
    svc.setMode(true);
    // 解析の口が無い(Viewport が無い)
    expect(svc.applyPreset('brightness')).toBe(false);
    expect(svc.message()).toBe('analysisFailed');
    const n = patches.length;
    // パノラマの表示でない(null)・投げる
    const off1 = svc.setAnalyzer(() => null);
    expect(svc.applyPreset('brightness')).toBe(false);
    off1();
    svc.setAnalyzer(() => {
      throw new Error('x');
    })();
    expect(svc.applyPreset('text')).toBe(false);
    expect(patches.length).toBe(n);
    // 解析できる
    const off = svc.setAnalyzer(() => DARK);
    expect(svc.applyPreset('brightness')).toBe(true);
    expect(svc.message()).toBeNull();
    expect(patches.at(-1)).toEqual({ panoAdjust: { values: presetValues('brightness', DARK), preset: 'brightness' } });
    expect(svc.activePreset()).toBe('brightness');
    // つまみを手で動かすとプリセットの表示が消える
    svc.setValue('sharpen', 1);
    expect(svc.activePreset()).toBeNull();
    // モードを替えると知らせを消す
    off();
    svc.applyPreset('clean');
    expect(svc.message()).toBe('analysisFailed');
    svc.setMode(true);
    expect(svc.message()).toBeNull();
    // 別の解析の口を置いた後で古い口を外しても、新しい口は残る
    const a = svc.setAnalyzer(() => DARK);
    svc.setAnalyzer(() => DARK);
    a();
    expect(svc.applyPreset('clean')).toBe(true);
  });
});

describe('UT-7325 リセットはすべての値を既定値に戻し、プリセットの表示を消し、モードはそのまま', () => {
  it('reset', () => {
    const { svc, patches } = make();
    svc.setMode(true);
    svc.setAnalyzer(() => DARK);
    svc.applyPreset('text');
    svc.reset();
    expect(patches.at(-1)).toEqual({ panoAdjust: { values: { ...NEUTRAL }, preset: null } });
    expect([svc.modeOn(), svc.isNeutral(), svc.activePreset()]).toEqual([true, true, null]);
  });
});
