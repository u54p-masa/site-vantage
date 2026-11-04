// 設定の panels.map(詳細設計 §21.4.11。単体試験仕様 test-unit/pano-map.yml)。
import { describe, expect, it } from 'vitest';
import { normalizeSettings } from '../../src/main/settings-store.ts';
import { DEFAULT_SETTINGS, parseSettingsPatch } from '../../src/shared/bridge-api.ts';

describe('UT-2993 設定の panels.map は開閉と高さを読み・確かめ・保存し、不正な値は既定へ戻す', () => {
  it('a 既定・b そのまま・c 既定へ戻す・d 差分', () => {
    expect(DEFAULT_SETTINGS.panels.map).toEqual({ open: true, height: 320 });
    expect(normalizeSettings({}).panels.map).toEqual({ open: true, height: 320 });
    expect(normalizeSettings({ panels: { map: { open: false, height: 500 } } }).panels.map).toEqual({ open: false, height: 500 });
    expect(normalizeSettings({ panels: { map: { open: 'yes', height: 50 } } }).panels.map).toEqual({ open: true, height: 320 });
    expect(normalizeSettings({ panels: { map: { height: 'x' } } }).panels.map.height).toBe(320);
    expect(parseSettingsPatch({ panels: { map: { height: 400 } } })).toEqual({ panels: { map: { height: 400 } } });
    expect(parseSettingsPatch({ panels: { map: { open: false } } })).toEqual({ panels: { map: { open: false } } });
    expect(parseSettingsPatch({ panels: { map: { width: 1 } } })).toBeNull();
    expect(parseSettingsPatch({ panels: { map: { height: 119 } } })).toBeNull();
    expect(parseSettingsPatch({ panels: { top: {} } })).toBeNull();
  });
});
