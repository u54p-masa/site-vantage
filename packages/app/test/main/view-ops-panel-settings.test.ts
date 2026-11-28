// 設定の panels.viewOps(詳細設計 §58.17.4。単体試験仕様 test-unit/view-lock.yml の UT-8624)。プライマリの「視点の操作」のフローティングの ON / OFF と位置。
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { SettingsStore, normalizeSettings, readViewOpsPanel } from '../../src/main/settings-store.ts';
import { mergeSettings } from '../../src/renderer/services/settings.service.ts';
import { DEFAULT_SETTINGS, parseSettingsPatch, parseViewOpsPanelPatch } from '../../src/shared/bridge-api.ts';

const DEFAULT = { open: false, x: null, y: null };

describe('UT-8624 設定の panels.viewOps は既定が OFF・位置なしで、変更の検証は x・y の片方だけ・数と null の混在・範囲の外・知らないキーを拒み、読み直しは壊れた値を既定へ落とし、重ねは他の値を残す', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  it('a. 既定', () => {
    expect(DEFAULT_SETTINGS.panels.viewOps).toEqual(DEFAULT);
  });

  it('b. 受ける変更', () => {
    for (const ok of [{ open: true }, { x: 100, y: 40 }, { x: null, y: null }, { open: false, x: 0, y: 20000 }]) {
      expect(parseSettingsPatch({ panels: { viewOps: ok } }), JSON.stringify(ok)).toEqual({ panels: { viewOps: ok } });
      expect(parseViewOpsPanelPatch(ok), JSON.stringify(ok)).toEqual(ok);
    }
  });

  it('c. 拒む変更', () => {
    for (const bad of [{ x: 100 }, { y: null }, { x: 100, y: null }, { x: null, y: 3 }, { open: 'true' }, { x: -1, y: 0 }, { x: 20001, y: 0 }, { x: Number.NaN, y: 0 }, { width: 280 }])
      expect(parseSettingsPatch({ panels: { viewOps: bad } }), JSON.stringify(bad)).toBeNull();
  });

  it('d. 読み直し', () => {
    expect(readViewOpsPanel({ open: true, x: 10, y: 20 })).toEqual({ open: true, x: 10, y: 20 });
    expect(readViewOpsPanel({ open: 'yes', x: 10, y: 20 })).toEqual({ open: false, x: 10, y: 20 });
    expect(readViewOpsPanel({ x: 10 })).toEqual(DEFAULT);
    expect(readViewOpsPanel({ x: 10, y: -5 })).toEqual(DEFAULT);
    expect(readViewOpsPanel({ x: 10, y: null })).toEqual(DEFAULT);
    expect(readViewOpsPanel(undefined)).toEqual(DEFAULT);
    expect(normalizeSettings({}).panels.viewOps).toEqual(DEFAULT);
  });

  it('e. 重ね(renderer の写しと main の反映・読み直し)', () => {
    const base = { ...DEFAULT_SETTINGS, panels: { ...DEFAULT_SETTINGS.panels, viewOps: { open: false, x: 10, y: 20 } } };
    const merged = mergeSettings(base, { panels: { viewOps: { open: true } } });
    expect(merged.panels.viewOps).toEqual({ open: true, x: 10, y: 20 });
    expect({ ...merged.panels, viewOps: null }).toEqual({ ...base.panels, viewOps: null });

    const d = mkdtempSync(join(tmpdir(), 'sv-view-ops-panel-'));
    dirs.push(d);
    const s = new SettingsStore(d);
    s.patch({ panels: { viewOps: { x: 10, y: 20 } } });
    s.patch({ panels: { viewOps: { open: true } } });
    expect(s.settings.panels.viewOps).toEqual({ open: true, x: 10, y: 20 });
    const again = new SettingsStore(d).settings;
    expect(again.panels.viewOps).toEqual({ open: true, x: 10, y: 20 });
    expect({ ...again.panels, viewOps: null }).toEqual({ ...DEFAULT_SETTINGS.panels, viewOps: null });
  });
});
