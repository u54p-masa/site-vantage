// 右パネルの区画の ID と、設定の読み・検証(詳細設計 §22.2)。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsStore, normalizeSettings } from '../../src/main/settings-store.ts';
import { DEFAULT_SETTINGS, parseSettingsPatch } from '../../src/shared/bridge-api.ts';
import { DEFAULT_RIGHT_SECTION, RIGHT_SECTIONS, isRightSection } from '../../src/shared/right-sections.ts';
import { useTmp } from '../main/helpers.ts';

const tmp = useTmp();
beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => undefined));
afterEach(() => void vi.restoreAllMocks());

describe('右パネルの区画', () => {
  it('UT-3000 isRightSection は 12 の区画の ID だけを受け、既定の区画は poi', () => {
    expect(RIGHT_SECTIONS).toEqual(['poi', 'measure', 'volume', 'models', 'library', 'hideVolume', 'mask', 'viewPreset', 'aiLabel', 'plate', 'mesh', 'bim']);
    for (const id of RIGHT_SECTIONS) expect(isRightSection(id)).toBe(true);
    for (const v of ['view', 'tabs', '', 'Settings', 'site', 'display', 'clip', 1, null, undefined, {}]) expect(isRightSection(v)).toBe(false);
    expect(DEFAULT_RIGHT_SECTION).toBe('poi');
  });

  it('UT-3001 設定の右パネルは区画を持ち、無い・知らない値は既定の区画で読み、開閉と幅はこれまでの値のまま', () => {
    const read = (right: unknown) => normalizeSettings({ panels: { right } }).panels.right;
    expect(read({ open: false, width: 400 })).toEqual({ open: false, width: 400, section: 'poi' });
    expect(read({ open: false, width: 400, section: 'volume' })).toEqual({ open: false, width: 400, section: 'volume' });
    expect(read({ open: false, width: 400, section: 'view' })).toEqual({ open: false, width: 400, section: 'poi' });
    expect(read({ open: false, width: 400, section: 3 })).toEqual({ open: false, width: 400, section: 'poi' });
    expect(normalizeSettings({}).panels.right).toEqual(DEFAULT_SETTINGS.panels.right);
    expect(DEFAULT_SETTINGS.panels.right).toEqual({ open: true, width: 360, section: 'poi' });
    // 設定の区画は「POI を表示」を POIツールへ移して除いた(機能設計 §21.11)ので、覚えた settings は既定の区画で読む(§21.6)。
    expect(read({ open: true, width: 360, section: 'settings' })).toEqual({ open: true, width: 360, section: 'poi' });
    // サイトの情報の区画は左パネルのサイトの節のサブパネルへ移して除いた(機能設計 §57.4)ので、覚えた site も既定の区画で読む。
    expect(read({ open: true, width: 360, section: 'site' })).toEqual({ open: true, width: 360, section: 'poi' });
    // 表示の区画はペインの帯の表示設定へ移して除いた(2026-11-07。機能設計 §21.11)ので、覚えた display も既定の区画で読む。
    expect(read({ open: true, width: 360, section: 'display' })).toEqual({ open: true, width: 360, section: 'poi' });
    // 断面の区画は帯のクロップの設定へ移して除いた(2026-11-07。機能設計 §21.11・§9.14)ので、覚えた clip も既定の区画で読む。
    expect(read({ open: true, width: 360, section: 'clip' })).toEqual({ open: true, width: 360, section: 'poi' });
  });

  it('UT-3002 parseSettingsPatch は右パネルにだけ区画を受け、知らない区画・左パネルの区画は形の違い', () => {
    expect(parseSettingsPatch({ panels: { right: { section: 'mesh' } } })).toEqual({ panels: { right: { section: 'mesh' } } });
    expect(parseSettingsPatch({ panels: { right: { open: false, section: 'bim' } } })).toEqual({ panels: { right: { open: false, section: 'bim' } } });
    for (const section of ['view', 1, null]) expect(parseSettingsPatch({ panels: { right: { section } } })).toBeNull();
    // 左パネルの節(詳細設計 §24.2)は別の ID の列で、右の区画の ID は受けない。
    expect(parseSettingsPatch({ panels: { left: { section: 'mesh' } } })).toBeNull();
  });

  it('UT-3003 SettingsStore.patch で区画だけを書くと開閉と幅を保ち、ファイルに残って次の起動で読める', () => {
    const d = tmp();
    const store = new SettingsStore(d);
    expect(store.patch({ panels: { right: { section: 'library' } } }).settings.panels.right).toEqual({ open: true, width: 360, section: 'library' });
    expect(store.patch({ panels: { right: { open: false } } }).settings.panels.right).toEqual({ open: false, width: 360, section: 'library' });
    expect(new SettingsStore(d).settings.panels.right).toEqual({ open: false, width: 360, section: 'library' });
  });
});
