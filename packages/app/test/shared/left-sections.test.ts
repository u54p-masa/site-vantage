// 左パネルの節の ID と、設定の読み・検証(詳細設計 §24.2)。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsStore, normalizeSettings } from '../../src/main/settings-store.ts';
import { DEFAULT_SETTINGS, parseSettingsPatch } from '../../src/shared/bridge-api.ts';
import { DEFAULT_LEFT_SECTION, LEFT_SECTIONS, isLeftSection } from '../../src/shared/left-sections.ts';
import { useTmp } from '../main/helpers.ts';

const tmp = useTmp();
beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => undefined));
afterEach(() => void vi.restoreAllMocks());

describe('左パネルの節', () => {
  it('UT-3200 isLeftSection は 4 つの節の ID だけを受け、既定の節は site', () => {
    expect(LEFT_SECTIONS).toEqual(['site', 'dataset', 'poi', 'project', 'cache']);
    for (const id of LEFT_SECTIONS) expect(isLeftSection(id)).toBe(true);
    for (const v of ['instance', 'pois', 'mesh', '', 'Site', 1, null, undefined, {}]) expect(isLeftSection(v)).toBe(false);
    expect(DEFAULT_LEFT_SECTION).toBe('site');
  });

  it('UT-3201 設定の左パネルは節を持ち、無い・知らない値は既定の節で読み、開閉と幅はこれまでの値のまま', () => {
    const read = (left: unknown) => normalizeSettings({ panels: { left } }).panels.left;
    expect(read({ open: false, width: 300 })).toEqual({ open: false, width: 300, section: 'site' });
    expect(read({ open: false, width: 300, section: 'dataset' })).toEqual({ open: false, width: 300, section: 'dataset' });
    expect(read({ open: false, width: 300, section: 'pois' })).toEqual({ open: false, width: 300, section: 'site' });
    expect(read({ open: false, width: 300, section: 3 })).toEqual({ open: false, width: 300, section: 'site' });
    expect(normalizeSettings({}).panels.left).toEqual(DEFAULT_SETTINGS.panels.left);
    expect(DEFAULT_SETTINGS.panels.left).toEqual({ open: true, width: 280, section: 'site' });
  });

  it('UT-3202 parseSettingsPatch は左パネルに節を受け、知らない節・右パネルの区画の ID は形の違い', () => {
    expect(parseSettingsPatch({ panels: { left: { section: 'dataset' } } })).toEqual({ panels: { left: { section: 'dataset' } } });
    expect(parseSettingsPatch({ panels: { left: { open: false, width: 300, section: 'site' } } })).toEqual({ panels: { left: { open: false, width: 300, section: 'site' } } });
    for (const section of ['pois', 'mesh', 1, null]) expect(parseSettingsPatch({ panels: { left: { section } } })).toBeNull();
    expect(parseSettingsPatch({ panels: { left: { x: 1 } } })).toBeNull();
  });

  it('UT-3203 SettingsStore.patch で節だけを書くと開閉と幅を保ち、ファイルに残って次の起動で読める', () => {
    const d = tmp();
    const store = new SettingsStore(d);
    expect(store.patch({ panels: { left: { section: 'dataset' } } }).settings.panels.left).toEqual({ open: true, width: 280, section: 'dataset' });
    expect(store.patch({ panels: { left: { open: false } } }).settings.panels.left).toEqual({ open: false, width: 280, section: 'dataset' });
    const again = new SettingsStore(d).settings;
    expect(again.panels.left).toEqual({ open: false, width: 280, section: 'dataset' });
    expect(again.panels.right).toEqual(DEFAULT_SETTINGS.panels.right);
  });
});
