// 設定の panels.model3d(詳細設計 §62.2。単体試験仕様 test-unit/model3d-floating.yml)。
import { describe, expect, it } from 'vitest';
import { normalizeSettings } from '../../src/main/settings-store.ts';
import { mergeSettings } from '../../src/renderer/services/settings.service.ts';
import { DEFAULT_SETTINGS, parseSettingsPatch } from '../../src/shared/bridge-api.ts';

describe('UT-6852 設定の panels.model3d は姿と窓の位置を読み・確かめ・重ね、不正な値は既定へ戻す', () => {
  it('a 既定と読み直し', () => {
    expect(DEFAULT_SETTINGS.panels.model3d).toEqual({ dock: 'embed', x: 16, y: 16 });
    expect(normalizeSettings({}).panels.model3d).toEqual({ dock: 'embed', x: 16, y: 16 });
    expect(normalizeSettings({ panels: { model3d: { dock: 'float', x: 120, y: 40 } } }).panels.model3d).toEqual({ dock: 'float', x: 120, y: 40 });
    expect(normalizeSettings({ panels: { model3d: { dock: 'Float', x: -1, y: 'a' } } }).panels.model3d).toEqual({ dock: 'embed', x: 16, y: 16 });
    expect(normalizeSettings({ panels: { model3d: { x: 20001 } } }).panels.model3d.x).toBe(16);
  });
  it('b 変更の検証', () => {
    expect(parseSettingsPatch({ panels: { model3d: { dock: 'float' } } })).toEqual({ panels: { model3d: { dock: 'float' } } });
    expect(parseSettingsPatch({ panels: { model3d: { x: 0, y: 20000 } } })).toEqual({ panels: { model3d: { x: 0, y: 20000 } } });
    for (const bad of [{ dock: 'side' }, { x: -1 }, { y: Number.NaN }, { x: 20001 }, { w: 1 }, 'float'])
      expect(parseSettingsPatch({ panels: { model3d: bad } }), JSON.stringify(bad)).toBeNull();
  });
  it('c 楽観の重ね', () => {
    const next = mergeSettings(DEFAULT_SETTINGS, { panels: { model3d: { x: 50 } } });
    expect(next.panels.model3d).toEqual({ dock: 'embed', x: 50, y: 16 });
    expect(next.panels.map).toEqual(DEFAULT_SETTINGS.panels.map);
  });
});
