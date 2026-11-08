// 設定の panels.hideVolume(詳細設計 §62.21.1。単体試験仕様 test-unit/hide-volume-3.yml の UT-7244)。スペースクリアの操作パネルの姿・窓の位置と幅・埋め込みの高さ。
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { SETTINGS_FILE, SettingsStore, normalizeSettings, readHideVolumePanel } from '../../src/main/settings-store.ts';
import { mergeSettings } from '../../src/renderer/services/settings.service.ts';
import { DEFAULT_SETTINGS, SETTINGS_LIMITS, isHideVolumeEmbedHeight, parseHideVolumePanelPatch, parseSettingsPatch } from '../../src/shared/bridge-api.ts';

const DEFAULT = { dock: 'embed', x: 16, y: 16, width: 280, embedHeight: null };

describe('UT-7244 parseHideVolumePanelPatch と parseSettingsPatch の panels.hideVolume', () => {
  it('a 既定の値と埋め込みの高さの範囲', () => {
    expect(DEFAULT_SETTINGS.panels.hideVolume).toEqual(DEFAULT);
    expect(SETTINGS_LIMITS.hideVolumeEmbed).toEqual({ min: 100, max: 20000 });
    for (const ok of [null, 100, 20000, 250.5]) expect(isHideVolumeEmbedHeight(ok), String(ok)).toBe(true);
    for (const bad of [99, 20001, Number.NaN, Number.POSITIVE_INFINITY, '200', undefined]) expect(isHideVolumeEmbedHeight(bad), String(bad)).toBe(false);
  });
  it('b 鍵ごとに受ける値', () => {
    expect(parseHideVolumePanelPatch({})).toEqual({});
    expect(parseHideVolumePanelPatch({ dock: 'float' })).toEqual({ dock: 'float' });
    expect(parseHideVolumePanelPatch({ dock: 'embed' })).toEqual({ dock: 'embed' });
    expect(parseHideVolumePanelPatch({ x: 0, y: 20000 })).toEqual({ x: 0, y: 20000 });
    expect(parseHideVolumePanelPatch({ width: 280 })).toEqual({ width: 280 });
    expect(parseHideVolumePanelPatch({ embedHeight: null })).toEqual({ embedHeight: null });
    expect(parseHideVolumePanelPatch({ embedHeight: 300 })).toEqual({ embedHeight: 300 });
    expect(parseHideVolumePanelPatch({ dock: 'float', x: 1, y: 2, width: 300, embedHeight: 120 })).toEqual({ dock: 'float', x: 1, y: 2, width: 300, embedHeight: 120 });
  });
  it('c 知らない鍵・範囲の外・形の違いは null', () => {
    for (const bad of [{ dock: 'side' }, { x: -1 }, { y: Number.NaN }, { x: 20001 }, { width: 279 }, { width: 20001 }, { width: '300' }, { embedHeight: 99 }, { embedHeight: 20001 }, { embedHeight: '200' }, { w: 1 }, 'float', null, [1]])
      expect(parseHideVolumePanelPatch(bad), JSON.stringify(bad)).toBeNull();
  });
  it('d parseSettingsPatch の panels が hideVolume を受け、合わない値で全体を拒む', () => {
    expect(parseSettingsPatch({ panels: { hideVolume: { dock: 'float', embedHeight: null } } })).toEqual({ panels: { hideVolume: { dock: 'float', embedHeight: null } } });
    expect(parseSettingsPatch({ panels: { model3d: { x: 5 }, hideVolume: { x: 7 } } })).toEqual({ panels: { model3d: { x: 5 }, hideVolume: { x: 7 } } });
    expect(parseSettingsPatch({ panels: { hideVolume: { embedHeight: 50 } } })).toBeNull();
    expect(parseSettingsPatch({ panels: { hideVolume: 'float' } })).toBeNull();
    expect(parseSettingsPatch({ panels: { hideVolumes: {} } })).toBeNull();
  });
});

describe('UT-7244 readHideVolumePanel の読み直しと settings-store・settings.service の重ね', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  it('a 読み直し: 合う値は採り、合わない値は鍵ごとに既定へ戻す', () => {
    expect(readHideVolumePanel(undefined)).toEqual(DEFAULT);
    expect(readHideVolumePanel('float')).toEqual(DEFAULT);
    expect(readHideVolumePanel({ dock: 'float', x: 120, y: 40, width: 420, embedHeight: 333 })).toEqual({ dock: 'float', x: 120, y: 40, width: 420, embedHeight: 333 });
    expect(readHideVolumePanel({ dock: 'embed', embedHeight: null })).toEqual(DEFAULT);
    expect(readHideVolumePanel({ dock: 'Float', x: -1, y: 'a', width: 100, embedHeight: 99 })).toEqual(DEFAULT);
    expect(readHideVolumePanel({ x: 20001, embedHeight: 20001 })).toEqual(DEFAULT);
    expect(readHideVolumePanel({ y: 30 }).y).toBe(30);
    expect(normalizeSettings({}).panels.hideVolume).toEqual(DEFAULT);
    expect(normalizeSettings({ panels: { hideVolume: { dock: 'float', embedHeight: 200 } } }).panels.hideVolume).toEqual({ ...DEFAULT, dock: 'float', embedHeight: 200 });
  });

  it('b SettingsStore の patch が他の panels を保ったまま重ねて書く', () => {
    const d = mkdtempSync(join(tmpdir(), 'sv-hide-panel-'));
    dirs.push(d);
    const s = new SettingsStore(d);
    s.patch({ panels: { hideVolume: { dock: 'float', x: 40 } } });
    s.patch({ panels: { hideVolume: { embedHeight: 240 } } });
    expect(s.settings.panels.hideVolume).toEqual({ ...DEFAULT, dock: 'float', x: 40, embedHeight: 240 });
    expect(s.settings.panels.model3d).toEqual(DEFAULT_SETTINGS.panels.model3d);
    const file = JSON.parse(readFileSync(join(d, SETTINGS_FILE), 'utf8')) as { panels: { hideVolume: unknown } };
    expect(file.panels.hideVolume).toEqual({ ...DEFAULT, dock: 'float', x: 40, embedHeight: 240 });
    expect(new SettingsStore(d).settings.panels.hideVolume).toEqual({ ...DEFAULT, dock: 'float', x: 40, embedHeight: 240 });
    s.patch({ panels: { hideVolume: { embedHeight: null } } });
    expect(s.settings.panels.hideVolume.embedHeight).toBeNull();
  });

  it('c settings.service の楽観の重ね', () => {
    const next = mergeSettings(DEFAULT_SETTINGS, { panels: { hideVolume: { width: 360, embedHeight: 150 } } });
    expect(next.panels.hideVolume).toEqual({ ...DEFAULT, width: 360, embedHeight: 150 });
    expect(next.panels.model3d).toEqual(DEFAULT_SETTINGS.panels.model3d);
    expect(mergeSettings(DEFAULT_SETTINGS, { panels: { model3d: { x: 1 } } }).panels.hideVolume).toEqual(DEFAULT);
  });
});
