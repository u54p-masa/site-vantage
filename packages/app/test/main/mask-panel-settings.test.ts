// 設定の panels.mask(詳細設計 §73.13.1。単体試験仕様 test-unit/mask-4.yml の UT-9534・UT-9535)。マスクのプレビューの 3 つの入切(パノラマのプレビュー・重ね表示・点群のプレビュー)。
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { SETTINGS_FILE, SettingsStore, normalizeSettings, readMaskPanel } from '../../src/main/settings-store.ts';
import { mergeSettings } from '../../src/renderer/services/settings.service.ts';
import { DEFAULT_SETTINGS, parseMaskPanelPatch, parseSettingsPatch } from '../../src/shared/bridge-api.ts';

const DEFAULT = { panoPreview: true, overlay: false, cloudPreview: false };

describe('UT-9534 panels.mask の既定と parseMaskPanelPatch・parseSettingsPatch の受け口', () => {
  it('a 既定はパノラマのプレビュー 入、重ね表示 切、点群のプレビュー 切', () => {
    expect(DEFAULT_SETTINGS.panels.mask).toEqual(DEFAULT);
  });
  it('b 鍵ごとに真偽を受ける', () => {
    expect(parseMaskPanelPatch({})).toEqual({});
    expect(parseMaskPanelPatch({ panoPreview: false })).toEqual({ panoPreview: false });
    expect(parseMaskPanelPatch({ overlay: true, cloudPreview: true })).toEqual({ overlay: true, cloudPreview: true });
    expect(parseMaskPanelPatch({ panoPreview: true, overlay: false, cloudPreview: false })).toEqual(DEFAULT);
  });
  it('c 知らない鍵・型違い・形の違いは null', () => {
    for (const bad of [{ preview: true }, { panoPreview: 1 }, { overlay: 'true' }, { cloudPreview: null }, { panoPreview: true, x: 1 }, true, null, [true], 'overlay'])
      expect(parseMaskPanelPatch(bad), JSON.stringify(bad)).toBeNull();
  });
  it('d parseSettingsPatch の panels が mask を受け、合わない値で全体を拒む', () => {
    expect(parseSettingsPatch({ panels: { mask: { overlay: true } } })).toEqual({ panels: { mask: { overlay: true } } });
    expect(parseSettingsPatch({ panels: { hideVolume: { x: 7 }, mask: { cloudPreview: true } } })).toEqual({ panels: { hideVolume: { x: 7 }, mask: { cloudPreview: true } } });
    expect(parseSettingsPatch({ panels: { mask: { overlay: 1 } } })).toBeNull();
    expect(parseSettingsPatch({ panels: { mask: { other: true } } })).toBeNull();
    expect(parseSettingsPatch({ panels: { masks: {} } })).toBeNull();
  });
});

describe('UT-9535 readMaskPanel の読み戻しと settings-store・settings.service の重ね', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });
  const dir = (): string => {
    const d = mkdtempSync(join(tmpdir(), 'sv-mask-panel-'));
    dirs.push(d);
    return d;
  };

  it('a 読み戻し: 真偽は採り、ほかは鍵ごとに既定へ落とす。panels.mask の無い古い設定は既定', () => {
    expect(readMaskPanel(undefined)).toEqual(DEFAULT);
    expect(readMaskPanel('on')).toEqual(DEFAULT);
    expect(readMaskPanel({ panoPreview: false, overlay: true, cloudPreview: true })).toEqual({ panoPreview: false, overlay: true, cloudPreview: true });
    expect(readMaskPanel({ panoPreview: 0, overlay: 'yes', cloudPreview: true })).toEqual({ ...DEFAULT, cloudPreview: true });
    expect(normalizeSettings({}).panels.mask).toEqual(DEFAULT);
    expect(normalizeSettings({ panels: { hideVolume: { dock: 'float' } } }).panels.mask).toEqual(DEFAULT);
    // 古い設定のファイル(panels.mask が無い)を読んでも既定。
    const d = dir();
    writeFileSync(join(d, SETTINGS_FILE), JSON.stringify({ panels: { right: { open: true } } }));
    expect(new SettingsStore(d).settings.panels.mask).toEqual(DEFAULT);
  });

  it('b SettingsStore の patch が他の panels を保ったまま重ねて書き、読み直しても残る', () => {
    const d = dir();
    const s = new SettingsStore(d);
    s.patch({ panels: { mask: { overlay: true } } });
    s.patch({ panels: { mask: { panoPreview: false } } });
    const want = { panoPreview: false, overlay: true, cloudPreview: false };
    expect(s.settings.panels.mask).toEqual(want);
    expect(s.settings.panels.hideVolume).toEqual(DEFAULT_SETTINGS.panels.hideVolume);
    const file = JSON.parse(readFileSync(join(d, SETTINGS_FILE), 'utf8')) as { panels: { mask: unknown } };
    expect(file.panels.mask).toEqual(want);
    expect(new SettingsStore(d).settings.panels.mask).toEqual(want);
  });

  it('c settings.service の楽観の重ね', () => {
    const next = mergeSettings(DEFAULT_SETTINGS, { panels: { mask: { cloudPreview: true } } });
    expect(next.panels.mask).toEqual({ ...DEFAULT, cloudPreview: true });
    expect(next.panels.hideVolume).toEqual(DEFAULT_SETTINGS.panels.hideVolume);
    expect(mergeSettings(DEFAULT_SETTINGS, { panels: { hideVolume: { x: 1 } } }).panels.mask).toEqual(DEFAULT);
  });
});
