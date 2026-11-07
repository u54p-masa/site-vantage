// 点群の表示の設定の保存と読み直し(詳細設計 §47.3)。settings-store.ts・parseSettingsPatch・mergeSettings・stepDownBudget。
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SETTINGS_FILE, SettingsStore, normalizeSettings } from '../../src/main/settings-store.ts';
import { DEFAULT_SETTINGS, parseSettingsPatch, type SettingsPatch, type SiteVantageBridge } from '../../src/shared/bridge-api.ts';
import { DEFAULT_CLOUD_QUALITY } from '../../src/shared/cloud-display.ts';
import { lowerPaneBudgets } from '../../src/shared/center-layout.ts';
import { ok } from '../../src/shared/result.ts';
import { SettingsService, mergeSettings } from '../../src/renderer/services/settings.service.ts';
import { useTmp } from './helpers.ts';

const tmp = useTmp();
beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => undefined));
afterEach(() => void vi.restoreAllMocks());

describe('settings の点群の表示の設定', () => {
  it('UT-5907 normalizeSettings は 4 項目を持たない前の版の設定を既定で読み、不正な項目だけを既定へ戻す', () => {
    const d = tmp();
    // 前の版(4 項目なし)。他の項目はそのまま読む。
    writeFileSync(join(d, SETTINGS_FILE), JSON.stringify({ version: 1, pointBudget: 16_000_000, pointSize: 4, pointSizeMode: 'fixed', background: '#ffffff', instances: [] }));
    const s = new SettingsStore(d);
    expect(s.loadFailed).toBe(false);
    expect(s.settings).toMatchObject({ pointColorMode: 'rgb', edl: false, pointTransparency: 0, cloudQuality: DEFAULT_CLOUD_QUALITY, pointBudget: 16_000_000, pointSize: 4, pointSizeMode: 'fixed', background: '#ffffff' });
    const bad = normalizeSettings({ pointColorMode: 'x', edl: 1, pointTransparency: 7.5, cloudQuality: { preset: 'outdoor', range: 1000, maxDepth: 99, minNodePixels: 0 } });
    expect(bad).toMatchObject({ pointColorMode: 'rgb', edl: false, pointTransparency: 0, cloudQuality: { preset: 'outdoor', range: 1000, maxDepth: 8, minNodePixels: 0 } });
  });

  it('UT-5908 parseSettingsPatch は 4 項目を型と範囲で確かめ、合わなければ変更の全体を拒む', () => {
    const good: SettingsPatch = { pointColorMode: 'dataset', edl: true, pointTransparency: 50, cloudQuality: { preset: 'custom', range: 300 } };
    expect(parseSettingsPatch(good)).toEqual(good);
    for (const v of [{ edl: 'yes' }, { pointTransparency: 100 }, { pointColorMode: 'gray' }, { cloudQuality: { range: 10 } }, { cloudQuality: { bad: 1 } }, { cloudQuality: 'balanced' }]) expect(parseSettingsPatch(v)).toBeNull();
  });

  it('UT-5909 SettingsStore.patch と mergeSettings は cloudQuality を項目ごとに重ね、保存して読み直すと同じ値、stepDownBudget は preset custom を送る', () => {
    const d = tmp();
    const s = new SettingsStore(d);
    s.patch({ cloudQuality: { range: 300 } });
    expect(s.settings.cloudQuality).toEqual({ preset: 'balanced', range: 300, maxDepth: 8, minNodePixels: 50 });
    s.patch({ pointColorMode: 'dataset', edl: true, pointTransparency: 30 });
    const file = JSON.parse(readFileSync(join(d, SETTINGS_FILE), 'utf8')) as Record<string, unknown>;
    expect(file).toMatchObject({ pointColorMode: 'dataset', edl: true, pointTransparency: 30, cloudQuality: { range: 300 } });
    const again = new SettingsStore(d);
    expect(again.settings).toEqual(s.settings);
    const merged = mergeSettings(DEFAULT_SETTINGS, { cloudQuality: { preset: 'custom', maxDepth: 2 }, edl: true });
    expect(merged.cloudQuality).toEqual({ preset: 'custom', range: 150, maxDepth: 2, minNodePixels: 50 });
    expect(merged.edl).toBe(true);
    expect(merged.pointColorMode).toBe('rgb');

    const settingsUpdate = vi.fn<SiteVantageBridge['settingsUpdate']>(async (p) => ok({ settings: mergeSettings(DEFAULT_SETTINGS, p), saved: true }));
    const svc = new SettingsService({ settingsGet: vi.fn(), settingsUpdate });
    expect(svc.stepDownBudget()).toBe(true);
    // 既定のレイアウトの副ペイン(top-right・bottom-right の 3D 表示)の上限も 800 万 → 400 万(カスタム)。
    expect(settingsUpdate).toHaveBeenCalledWith({ pointBudget: 4_000_000, cloudQuality: { preset: 'custom' }, center: lowerPaneBudgets(DEFAULT_SETTINGS.center) });
    expect(svc.settings().cloudQuality.preset).toBe('custom');
  });
});
