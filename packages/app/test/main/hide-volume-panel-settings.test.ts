// 設定の panels.hideVolume(詳細設計 §62.21.1・§62.24.7・§62.26.1。単体試験仕様 test-unit/hide-volume-3.yml の UT-7244、hide-volume-4.yml の UT-7268〜UT-7270、hide-volume-8.yml の UT-8690)。スペースクリアの操作パネルの姿・窓の位置と幅・埋め込みの高さ・塗る範囲・作成・編集中の点群の見せ方。
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { SETTINGS_FILE, SettingsStore, normalizeSettings, readHideVolumePanel } from '../../src/main/settings-store.ts';
import { mergeSettings } from '../../src/renderer/services/settings.service.ts';
import { DEFAULT_SETTINGS, HIDE_FILL_MODES, SETTINGS_LIMITS, isHideFillMode, isHideVolumeEmbedHeight, parseHideVolumePanelPatch, parseSettingsPatch } from '../../src/shared/bridge-api.ts';

const DEFAULT = { dock: 'embed', x: 12, y: 12, width: 280, embedHeight: null, fill: 'bottom', pointsInsideOnly: false, pointsHighlight: false };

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
    expect(readHideVolumePanel({ dock: 'float', x: 120, y: 40, width: 420, embedHeight: 333 })).toEqual({ ...DEFAULT, dock: 'float', x: 120, y: 40, width: 420, embedHeight: 333 });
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

describe('UT-7268 isHideFillMode は bottom と all だけを真にし、HIDE_FILL_MODES はその 2 つ、既定の fill は bottom', () => {
  it('UT-7268 a〜c', () => {
    expect(isHideFillMode('bottom')).toBe(true);
    expect(isHideFillMode('all')).toBe(true);
    for (const bad of ['Bottom', 'ALL', '', null, undefined, 1, ['all']]) expect(isHideFillMode(bad), JSON.stringify(bad)).toBe(false);
    expect(HIDE_FILL_MODES).toEqual(['bottom', 'all']);
    expect(DEFAULT_SETTINGS.panels.hideVolume.fill).toBe('bottom');
  });
});

describe('UT-7269 panels.hideVolume の変更は fill が bottom か all なら受け、ほかの値なら変更の全体を拒む', () => {
  it('UT-7269 a. 受ける', () => {
    for (const v of [{ fill: 'all' }, { fill: 'bottom' }, { fill: 'all', dock: 'float' }]) {
      expect(parseHideVolumePanelPatch(v)).toEqual(v);
      expect(parseSettingsPatch({ panels: { hideVolume: v } })).toEqual({ panels: { hideVolume: v } });
    }
  });
  it('UT-7269 b・c. ほかの値と、範囲の外の鍵を伴う変更は全体を拒む', () => {
    for (const v of [{ fill: 'side' }, { fill: null }, { fill: 1 }, { fill: 'All' }, { fill: 'all', width: 279 }]) expect(parseSettingsPatch({ panels: { hideVolume: v } }), JSON.stringify(v)).toBeNull();
  });
});

describe('UT-7270 読み直しは fill が all か bottom ならその値、ほかは bottom に落として書き戻さず、当てた fill は残り、書けなくても当てた値を返す', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });
  const tmp = (): string => {
    const d = mkdtempSync(join(tmpdir(), 'sv-hide-fill-'));
    dirs.push(d);
    return d;
  };
  it('UT-7270 a. readHideVolumePanel', () => {
    expect(readHideVolumePanel({ fill: 'all' })).toEqual({ ...DEFAULT, fill: 'all' });
    expect(readHideVolumePanel({ fill: 'bottom' })).toEqual(DEFAULT);
    for (const v of [{}, { fill: 'ALL' }, { fill: 1 }, { fill: null }]) expect(readHideVolumePanel(v), JSON.stringify(v)).toEqual(DEFAULT);
    expect(readHideVolumePanel({ dock: 'float', fill: 'side' })).toEqual({ ...DEFAULT, dock: 'float' });
  });
  it('UT-7270 b. ファイルの side は bottom で読み、読んだだけでは書き戻さない', () => {
    const d = tmp();
    const body = JSON.stringify({ version: 1, panels: { hideVolume: { fill: 'side' } } });
    writeFileSync(join(d, SETTINGS_FILE), body);
    expect(new SettingsStore(d).settings.panels.hideVolume.fill).toBe('bottom');
    expect(readFileSync(join(d, SETTINGS_FILE), 'utf8')).toBe(body);
  });
  it('UT-7270 c. 当てた fill は保存と読み直しで残る', () => {
    const d = tmp();
    const r = new SettingsStore(d).patch({ panels: { hideVolume: { fill: 'all' } } });
    expect(r.saved).toBe(true);
    expect(new SettingsStore(d).settings.panels.hideVolume).toEqual({ ...DEFAULT, fill: 'all' });
  });
  it('UT-7270 d. 書けなくても当てた値を返す', () => {
    const d = tmp();
    const s = new SettingsStore(d);
    // settings.json の所を中身のあるフォルダにして書き込みを失敗させる(UT-808 と同じ)。
    mkdirSync(join(d, SETTINGS_FILE, 'x'), { recursive: true });
    const r = s.patch({ panels: { hideVolume: { fill: 'all' } } });
    expect(r.saved).toBe(false);
    expect(r.settings.panels.hideVolume.fill).toBe('all');
  });
});

describe('UT-8690 panels.hideVolume の pointsInsideOnly・pointsHighlight は既定 偽、変更は真偽だけを受け、読み直しは真偽でなければ偽に落として書き戻さず、当てた値は残る(詳細設計 §62.26.1)', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });
  it('UT-8690 a. 既定は 2 つとも偽', () => {
    expect(DEFAULT_SETTINGS.panels.hideVolume.pointsInsideOnly).toBe(false);
    expect(DEFAULT_SETTINGS.panels.hideVolume.pointsHighlight).toBe(false);
  });
  it('UT-8690 b. 変更は真偽を鍵ごとに受け、真偽でない値は変更の全体を拒む', () => {
    for (const v of [{ pointsInsideOnly: true }, { pointsHighlight: false }, { pointsInsideOnly: false, pointsHighlight: true, fill: 'all' }]) {
      expect(parseHideVolumePanelPatch(v)).toEqual(v);
      expect(parseSettingsPatch({ panels: { hideVolume: v } })).toEqual({ panels: { hideVolume: v } });
    }
    for (const v of [{ pointsInsideOnly: 'on' }, { pointsHighlight: 1 }, { pointsHighlight: null }, { pointsInsideOnly: true, width: 279 }]) expect(parseSettingsPatch({ panels: { hideVolume: v } }), JSON.stringify(v)).toBeNull();
  });
  it('UT-8690 c. 読み直しは真偽ならその値、ほかは偽(ほかの鍵は保つ)', () => {
    expect(readHideVolumePanel({ pointsInsideOnly: true, pointsHighlight: true })).toEqual({ ...DEFAULT, pointsInsideOnly: true, pointsHighlight: true });
    for (const v of [{}, { pointsInsideOnly: 'on' }, { pointsHighlight: 1 }, { pointsInsideOnly: null }]) expect(readHideVolumePanel(v), JSON.stringify(v)).toEqual(DEFAULT);
    expect(readHideVolumePanel({ fill: 'all', pointsHighlight: 'on' })).toEqual({ ...DEFAULT, fill: 'all' });
  });
  it('UT-8690 d. 当てた値は保存と読み直しで残り、片方だけの変更はもう片方を変えない。真偽でない値は読んだだけでは書き戻さない', () => {
    const d = mkdtempSync(join(tmpdir(), 'sv-hide-points-'));
    dirs.push(d);
    const s = new SettingsStore(d);
    s.patch({ panels: { hideVolume: { pointsHighlight: true } } });
    s.patch({ panels: { hideVolume: { pointsInsideOnly: true } } });
    s.patch({ panels: { hideVolume: { pointsHighlight: false } } });
    expect(new SettingsStore(d).settings.panels.hideVolume).toEqual({ ...DEFAULT, pointsInsideOnly: true });
    const d2 = mkdtempSync(join(tmpdir(), 'sv-hide-points-'));
    dirs.push(d2);
    const body = JSON.stringify({ version: 1, panels: { hideVolume: { pointsInsideOnly: 'on' } } });
    writeFileSync(join(d2, SETTINGS_FILE), body);
    expect(new SettingsStore(d2).settings.panels.hideVolume.pointsInsideOnly).toBe(false);
    expect(readFileSync(join(d2, SETTINGS_FILE), 'utf8')).toBe(body);
  });
  it('UT-8690 e. settings.service の楽観の重ね', () => {
    expect(mergeSettings(DEFAULT_SETTINGS, { panels: { hideVolume: { pointsHighlight: true } } }).panels.hideVolume).toEqual({ ...DEFAULT, pointsHighlight: true });
  });
});
