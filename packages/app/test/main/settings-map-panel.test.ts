// 設定の panels.map(詳細設計 §21.4.11。単体試験仕様 test-unit/pano-map.yml)。
import { describe, expect, it } from 'vitest';
import { normalizeSettings } from '../../src/main/settings-store.ts';
import { DEFAULT_SETTINGS, parseSettingsPatch } from '../../src/shared/bridge-api.ts';

describe('UT-2993 設定の panels.map は開閉と高さを読み・確かめ・保存し、不正な値は既定へ戻す', () => {
  it('a 既定・b そのまま・c 既定へ戻す・d 差分', () => {
    expect(DEFAULT_SETTINGS.panels.map).toEqual({ open: true, height: 320, rotation: 0 });
    expect(normalizeSettings({}).panels.map).toEqual({ open: true, height: 320, rotation: 0 });
    expect(normalizeSettings({ panels: { map: { open: false, height: 500 } } }).panels.map).toEqual({ open: false, height: 500, rotation: 0 });
    expect(normalizeSettings({ panels: { map: { open: 'yes', height: 50 } } }).panels.map).toEqual({ open: true, height: 320, rotation: 0 });
    expect(normalizeSettings({ panels: { map: { height: 'x' } } }).panels.map.height).toBe(320);
    expect(parseSettingsPatch({ panels: { map: { height: 400 } } })).toEqual({ panels: { map: { height: 400 } } });
    expect(parseSettingsPatch({ panels: { map: { open: false } } })).toEqual({ panels: { map: { open: false } } });
    expect(parseSettingsPatch({ panels: { map: { width: 1 } } })).toBeNull();
    expect(parseSettingsPatch({ panels: { map: { height: 119 } } })).toBeNull();
    expect(parseSettingsPatch({ panels: { top: {} } })).toBeNull();
  });
});

describe('UT-7811 設定の panels.map.rotation は既定 0、読むときは 0.1° に丸めて (−180, 180] へ収め、変更は丸めた範囲の数だけを受ける', () => {
  it('a 既定・b 読み・c 変更', () => {
    expect(DEFAULT_SETTINGS.panels.map.rotation).toBe(0);
    expect(normalizeSettings({ panels: { map: { rotation: 33.3 } } }).panels.map.rotation).toBe(33.3);
    expect(normalizeSettings({ panels: { map: { rotation: 33.34 } } }).panels.map.rotation).toBe(33.3);
    expect(normalizeSettings({ panels: { map: { rotation: 270 } } }).panels.map.rotation).toBe(-90);
    expect(normalizeSettings({ panels: { map: { rotation: 'x' } } }).panels.map.rotation).toBe(0);
    expect(normalizeSettings({ panels: { map: { rotation: null } } }).panels.map.rotation).toBe(0);
    expect(normalizeSettings({ panels: { map: { open: false, height: 500, rotation: -12.5 } } }).panels.map).toEqual({ open: false, height: 500, rotation: -12.5 });
    expect(parseSettingsPatch({ panels: { map: { rotation: -45.5 } } })).toEqual({ panels: { map: { rotation: -45.5 } } });
    expect(parseSettingsPatch({ panels: { map: { rotation: 180 } } })).toEqual({ panels: { map: { rotation: 180 } } });
    for (const bad of [-180, 181, 12.34, Number.NaN, '0']) expect(parseSettingsPatch({ panels: { map: { rotation: bad } } }), String(bad)).toBeNull();
  });
});
