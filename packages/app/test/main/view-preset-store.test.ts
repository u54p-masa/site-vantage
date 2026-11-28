// ビュープリセットの保存と viewPreset:* の受け口(詳細設計 §70.3)。
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { IpcMainInvokeEvent, WebContents } from 'electron';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ViewPresetBackend, type ViewPresetHandlers, registerViewPresetIpc } from '../../src/main/view-preset-ipc.ts';
import { readViewPresetPanel } from '../../src/main/settings-store.ts';
import { ViewPresetStore } from '../../src/main/view-preset-store.ts';
import { DEFAULT_SETTINGS, parseSettingsPatch } from '../../src/shared/bridge-api.ts';
import { VIEW_PRESET_CHANNELS, VIEW_PRESET_LIMITS, type ViewPreset } from '../../src/shared/view-preset-api.ts';
import { fakeIpcMain } from './fake-electron.ts';
import { useTmp } from './helpers.ts';

const tmp = useTmp();
beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => undefined));
afterEach(() => void vi.restoreAllMocks());

const view = { position: [1, 2, 3], yaw: 30, pitch: -10, fov: 60, projection: 'perspective', nav: 'orbit' } as const;
const preset = (id: string, name = `ビュー ${id}`): ViewPreset => ({ id, name, memo: '', createdAt: 1, updatedAt: 2, state: { display: 'cloud', view, crop: null }, thumb: null });

const mainFrame = { url: 'app://site-vantage/index.html' };
const appContents = { mainFrame } as unknown as WebContents;
const event = () => ({ sender: appContents, senderFrame: mainFrame }) as unknown as IpcMainInvokeEvent;

describe('ViewPresetStore', () => {
  it('UT-8765 view-presets/<インスタンス>/<サイト>.json へ版 1 で書いて読み、put は同じ ID を置き換え、remove は消した ID だけ書き、removeInstance はフォルダを消す', () => {
    const dir = tmp();
    const s = new ViewPresetStore(dir);
    expect(s.list('inst-1', 7)).toEqual({ presets: [], loadFailed: false });
    expect(s.put('inst-1', 7, preset('a'))).toEqual({ saved: true });
    expect(s.put('inst-1', 7, preset('b'))).toEqual({ saved: true });
    expect(s.put('inst-1', 7, preset('a', '替え'))).toEqual({ saved: true });
    const file = join(dir, 'view-presets', 'inst-1', '7.json');
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ version: 1, presets: [preset('a', '替え'), preset('b')] });
    expect(new ViewPresetStore(dir).list('inst-1', 7).presets.map((p) => p.name)).toEqual(['替え', 'ビュー b']);
    expect(s.remove('inst-1', 7, ['none'])).toEqual({ saved: true });
    expect(s.remove('inst-1', 7, ['a'])).toEqual({ saved: true });
    expect(s.list('inst-1', 7).presets.map((p) => p.id)).toEqual(['b']);
    s.removeInstance('inst-1');
    expect(existsSync(join(dir, 'view-presets', 'inst-1'))).toBe(false);
    expect(s.list('inst-1', 7).presets).toEqual([]);
    expect(() => s.list('../x', 1)).toThrow();
    expect(() => s.list('a', -1)).toThrow();
  });

  it('UT-8766 読めないファイルは .broken へ退避して最初の 1 回だけ loadFailed、新しい ID で上限なら null、書けなければ saved 偽でメモリは新しい', () => {
    for (const body of ['{x', JSON.stringify({ version: 2, presets: [] }), JSON.stringify({ version: 1 })]) {
      const dir = tmp();
      const file = join(dir, 'view-presets', 'i', '7.json');
      mkdirSync(join(dir, 'view-presets', 'i'), { recursive: true });
      writeFileSync(file, body);
      const s = new ViewPresetStore(dir);
      expect(s.list('i', 7)).toEqual({ presets: [], loadFailed: true });
      expect(s.list('i', 7).loadFailed).toBe(false);
      expect(existsSync(`${file}.broken`)).toBe(true);
    }
    // 上限: 500 件のファイルを読んだ写しへ新しい ID は null(1 件ずつ書くと遅いのでファイルで作る)。
    const dir = tmp();
    mkdirSync(join(dir, 'view-presets', 'i'), { recursive: true });
    writeFileSync(join(dir, 'view-presets', 'i', '1.json'), JSON.stringify({ version: 1, presets: Array.from({ length: VIEW_PRESET_LIMITS.presets }, (_, i) => preset(`p${i}`)) }));
    const s = new ViewPresetStore(dir);
    expect(s.put('i', 1, preset('over'))).toBeNull();
    const d2 = tmp();
    mkdirSync(join(d2, 'view-presets'), { recursive: true });
    writeFileSync(join(d2, 'view-presets', 'i'), 'x');
    const s2 = new ViewPresetStore(d2);
    expect(s2.put('i', 7, preset('a'))).toEqual({ saved: false });
    expect(s2.list('i', 7).presets).toEqual([preset('a')]);
  });

  it('UT-8767 3 つの口を登録して引数を確かめてから渡し、違反と上限超えは invalidArgument。Backend は localSite のサイトへ読み書きする', async () => {
    const { ipcMain, routes } = fakeIpcMain();
    const handlers = { list: vi.fn(() => ({ presets: [], loadFailed: false })), put: vi.fn(() => ({ saved: true })), remove: vi.fn(() => ({ saved: true })) };
    registerViewPresetIpc(ipcMain, () => appContents, handlers as unknown as ViewPresetHandlers);
    expect([...routes.keys()].sort()).toEqual(Object.values(VIEW_PRESET_CHANNELS).sort());
    const call = (ch: string, ...a: unknown[]) => routes.get(ch)!(event(), ...a);
    expect(await call(VIEW_PRESET_CHANNELS.list, 3)).toEqual({ ok: true, value: { presets: [], loadFailed: false } });
    expect(await call(VIEW_PRESET_CHANNELS.put, 3, preset('a'))).toEqual({ ok: true, value: { saved: true } });
    expect(handlers.put).toHaveBeenCalledWith(3, preset('a'));
    expect(await call(VIEW_PRESET_CHANNELS.remove, 3, ['a', 'a'])).toEqual({ ok: true, value: { saved: true } });
    expect(handlers.remove).toHaveBeenCalledWith(3, ['a']);
    const bad = { ok: false, error: { kind: 'invalidArgument' } };
    expect(await call(VIEW_PRESET_CHANNELS.list, -1)).toEqual(bad);
    expect(await call(VIEW_PRESET_CHANNELS.put, 3, { ...preset('a'), name: '' })).toEqual(bad);
    expect(await call(VIEW_PRESET_CHANNELS.remove, 3, ['a/b'])).toEqual(bad);
    const store = new ViewPresetStore(tmp());
    const b = new ViewPresetBackend({ store, site: { localSite: () => ({ instanceId: 'i', siteId: 7 }) } });
    expect(b.put(1, preset('a'))).toEqual({ saved: true });
    expect(store.list('i', 7).presets).toEqual([preset('a')]);
    expect(b.list(1).presets).toEqual([preset('a')]);
    expect(b.remove(1, ['a'])).toEqual({ saved: true });
    // 上限超え(store の put が null)は投げる。
    const full = new ViewPresetBackend({ store: { list: () => ({ presets: [], loadFailed: false }), put: () => null, remove: () => ({ saved: true }) }, site: { localSite: () => ({ instanceId: 'i', siteId: 7 }) } });
    expect(() => full.put(1, preset('over'))).toThrow();
  });

  it('UT-8784 panels.viewPreset の変更は dock・x・y・width・embedHeight だけを範囲で受け、読みは範囲の外を鍵ごとに既定へ戻す(既定は埋め込み)', () => {
    expect(DEFAULT_SETTINGS.panels.viewPreset).toEqual({ dock: 'embed', x: 12, y: 12, width: 280, embedHeight: null });
    expect(parseSettingsPatch({ panels: { viewPreset: { dock: 'float', x: 5, y: 6, width: 300, embedHeight: 200 } } })).toEqual({ panels: { viewPreset: { dock: 'float', x: 5, y: 6, width: 300, embedHeight: 200 } } });
    expect(parseSettingsPatch({ panels: { viewPreset: { embedHeight: null } } })).toEqual({ panels: { viewPreset: { embedHeight: null } } });
    for (const bad of [{ dock: 'side' }, { x: Number.NaN }, { width: 1 }, { embedHeight: 10 }, { fill: 'all' }]) expect(parseSettingsPatch({ panels: { viewPreset: bad } })).toBeNull();
    expect(readViewPresetPanel(undefined)).toEqual(DEFAULT_SETTINGS.panels.viewPreset);
    expect(readViewPresetPanel({ dock: 'float', x: 3, y: 'a', width: 1, embedHeight: 300 })).toEqual({ dock: 'float', x: 3, y: 12, width: 280, embedHeight: 300 });
  });
});
