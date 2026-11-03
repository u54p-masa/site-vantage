// settings-store.ts(詳細設計 §2.1、機能設計 §3.3)。
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { IpcMainInvokeEvent, WebContents } from 'electron';
import { registerIpc } from '../../src/main/ipc.ts';
import { SETTINGS_BROKEN_FILE, SETTINGS_FILE, SETTINGS_VERSION, SettingsStore } from '../../src/main/settings-store.ts';
import { CHANNELS, DEFAULT_SETTINGS, type SettingsPatch } from '../../src/shared/bridge-api.ts';
import { makeBackend } from './backend-harness.ts';
import { fakeIpcMain } from './fake-electron.ts';
import { useTmp } from './helpers.ts';

const tmp = useTmp();
beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => undefined));
afterEach(() => void vi.restoreAllMocks());

const withFile = (value: unknown): string => {
  const d = tmp();
  writeFileSync(join(d, SETTINGS_FILE), typeof value === 'string' ? value : JSON.stringify(value));
  return d;
};
const fileOf = (d: string) => JSON.parse(readFileSync(join(d, SETTINGS_FILE), 'utf8')) as Record<string, unknown>;

describe('SettingsStore', () => {
  it('UT-130 ファイルが無ければ既定で始める', () => {
    const d = tmp();
    const s = new SettingsStore(d);
    expect(s.settings).toEqual({ language: null, theme: null, panels: { left: { open: true, width: 280 }, right: { open: true, width: 360 } }, pointBudget: 8_000_000, pointSize: 2, measureDigits: { length: 3, area: 2, angle: 1 } });
    expect(s.settings).toEqual(DEFAULT_SETTINGS);
    expect(s.instances).toEqual([]);
    expect(s.loadFailed).toBe(false);
    expect(SETTINGS_VERSION).toBe(1);
    s.patch({ pointSize: 2 });
    expect(fileOf(d)['version']).toBe(1);
  });

  it('UT-131 保存するものだけが次回に引き継がれる', () => {
    const d = tmp();
    const m = makeBackend(d);
    const after = m.settings.patch({ language: 'en', theme: 'dark', pointBudget: 2_000_000, pointSize: 4, panels: { left: { open: false, width: 300 }, right: { width: 400 } }, measureDigits: { length: 4, area: 1, angle: 0 } });
    expect(after.measureDigits).toEqual({ length: 4, area: 1, angle: 0 });
    expect(after.panels.left).toEqual({ open: false, width: 300 });
    expect(after.panels.right).toEqual({ open: true, width: 400 });
    expect(new SettingsStore(d).settings).toEqual(after);
    const a = m.b.instancesAdd('https://a.example', 'A');
    const b = m.b.instancesAdd('https://b.example', 'B');
    m.b.instancesSelect(a.id);
    m.b.instancesSelect(b.id);
    const file = fileOf(d);
    expect(Object.keys(file).sort()).toEqual(['instances', 'language', 'measureDigits', 'panels', 'pointBudget', 'pointSize', 'theme', 'version']);
    expect(new SettingsStore(d).settings).toEqual(after);
  });

  it('一部の項目の変更は他を残す', () => {
    const d = tmp();
    const after = new SettingsStore(d).patch({ language: 'en', theme: 'dark', pointBudget: 2_000_000, pointSize: 4, panels: { left: { open: false } } });
    expect(after.panels.left).toEqual({ open: false, width: 280 });
    expect(after.panels.right.width).toBe(360);
    expect(new SettingsStore(d).settings).toEqual(after);
  });

  it('null の変更で OS の値へ戻せる', () => {
    const s = new SettingsStore(tmp());
    s.patch({ language: 'ja' });
    expect(s.patch({ language: null }).language).toBeNull();
  });

  it('UT-127 instances の不正な行を読み飛ばす', () => {
    const good = { id: 'a', url: 'https://a.example', name: 'A' };
    const s = new SettingsStore(withFile({ version: 1, instances: [good, { url: 'https://b.example', name: 'B' }, { id: 'c', url: 1, name: 'C' }, { id: 'd', url: 'http://d.example', name: 'D' }, null] }));
    expect(s.instances).toEqual([good]);
    expect(s.loadFailed).toBe(false);
  });

  it('同じ ID と形の違う行も読み飛ばす', () => {
    const s = new SettingsStore(withFile({ version: 1, instances: [{ id: 'a', url: 'https://a', name: 'A' }, { id: 'a', url: 'x', name: 'dup' }, { id: 1 }, 'x'] }));
    expect(s.instances).toEqual([{ id: 'a', url: 'https://a', name: 'A' }]);
  });

  it.each([
    ['pointBudget', 2_000_000, 2_000_000],
    ['pointBudget', 100_000_000, 100_000_000],
    ['pointBudget', 3_000_000, 8_000_000],
    ['pointBudget', 'x', 8_000_000],
    ['pointSize', 1, 1],
    ['pointSize', 5, 5],
    ['pointSize', 0, 2],
    ['pointSize', 6, 2],
    ['pointSize', 1.5, 2],
  ])('UT-132 読んだ %s の値 %s はその項目だけ %s になり知らせない', (key, value, expected) => {
    const s = new SettingsStore(withFile({ version: 1, theme: 'dark', [key]: value }));
    expect((s.settings as unknown as Record<string, unknown>)[key]).toBe(expected);
    expect(s.settings.theme).toBe('dark');
    expect(s.loadFailed).toBe(false);
  });

  it.each([
    ['length', 1, 1],
    ['length', 4, 4],
    ['length', 0, 3],
    ['length', 5, 3],
    ['area', 1, 1],
    ['area', 3, 3],
    ['area', 0, 2],
    ['area', 4, 2],
    ['angle', 0, 0],
    ['angle', 2, 2],
    ['angle', -1, 1],
    ['angle', 3, 1],
    ['angle', 1.5, 1],
  ] as const)('UT-132 読んだ measureDigits の %s %s は %s で読み、他の 2 項目は残す', (key, value, expected) => {
    const digits = { length: 4, area: 3, angle: 2, [key]: value };
    const s = new SettingsStore(withFile({ version: 1, measureDigits: digits }));
    expect(s.settings.measureDigits).toEqual({ length: 4, area: 3, angle: 2, [key]: expected });
    expect(s.loadFailed).toBe(false);
  });

  it('UT-132 measureDigits そのものが文字列なら 3 項目とも既定', () => {
    const s = new SettingsStore(withFile({ version: 1, measureDigits: 'x' }));
    expect(s.settings.measureDigits).toEqual({ length: 3, area: 2, angle: 1 });
    expect(s.loadFailed).toBe(false);
  });

  it.each([
    ['left', 220, 220],
    ['left', 480, 480],
    ['left', 219, 280],
    ['left', 481, 280],
    ['right', 280, 280],
    ['right', 560, 560],
    ['right', 279, 360],
    ['right', 561, 360],
  ] as const)('UT-132 %s パネルの幅 %s は %s で読む', (side, width, expected) => {
    const s = new SettingsStore(withFile({ version: 1, panels: { [side]: { width, open: false } } }));
    expect(s.settings.panels[side]).toEqual({ open: false, width: expected });
    expect(s.loadFailed).toBe(false);
  });

  it('UT-133 JSON として読めない設定は退避して既定で起動し、知らせる', () => {
    const d = withFile('{broken-1');
    const first = new SettingsStore(d);
    expect(first.loadFailed).toBe(true);
    expect(first.settings).toEqual(DEFAULT_SETTINGS);
    expect(readFileSync(join(d, SETTINGS_BROKEN_FILE), 'utf8')).toBe('{broken-1');
    expect(existsSync(join(d, SETTINGS_FILE))).toBe(false);
    writeFileSync(join(d, SETTINGS_FILE), '{broken-2');
    expect(new SettingsStore(d).loadFailed).toBe(true);
    expect(readFileSync(join(d, SETTINGS_BROKEN_FILE), 'utf8')).toBe('{broken-2');
    expect(readdirSync(d).filter((f) => f.includes('broken'))).toEqual([SETTINGS_BROKEN_FILE]);
    writeFileSync(join(d, SETTINGS_FILE), JSON.stringify({ version: 1, pointSize: 3 }));
    const fixed = new SettingsStore(d);
    expect(fixed.loadFailed).toBe(false);
    expect(fixed.settings.pointSize).toBe(3);
  });

  it('配列など形の違う本体も退避する', () => {
    const d = withFile('[]');
    expect(new SettingsStore(d).loadFailed).toBe(true);
    expect(readFileSync(join(d, SETTINGS_BROKEN_FILE), 'utf8')).toBe('[]');
  });

  it('UT-134 新しい version の設定は読めないものとして扱う', () => {
    const a = new SettingsStore(withFile({ version: 1, pointSize: 4 }));
    expect(a.settings.pointSize).toBe(4);
    expect(a.loadFailed).toBe(false);
    const text = JSON.stringify({ version: 2, pointSize: 4 });
    const d = withFile(text);
    const b = new SettingsStore(d);
    expect(b.settings).toEqual(DEFAULT_SETTINGS);
    expect(b.loadFailed).toBe(true);
    expect(readFileSync(join(d, SETTINGS_BROKEN_FILE), 'utf8')).toBe(text);
  });

  it('UT-135 settings:update は instances を変えられず、settings:get は instances を返さない', async () => {
    const d = tmp();
    const m = makeBackend(d);
    m.b.instancesAdd('https://a.example', 'A');
    const before = fileOf(d)['instances'];
    // 型を外して store へ直接渡しても instances は変わらない。
    m.settings.patch({ instances: [], theme: 'dark' } as unknown as SettingsPatch);
    expect(fileOf(d)['instances']).toEqual(before);
    expect(fileOf(d)['theme']).toBe('dark');
    const info = m.b.settingsGet();
    expect(Object.keys(info.settings)).not.toContain('instances');
    expect(Object.keys(info)).not.toContain('instances');
    // 受け口では知らないキーとして拒む。
    const { call } = ipcOver(m);
    expect(await call(CHANNELS.settingsUpdate, { instances: [], theme: 'light' })).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(fileOf(d)['instances']).toEqual(before);
    expect(fileOf(d)['theme']).toBe('dark');
  });

  it('UT-136 settings:update の範囲外の値は拒み、正しい値は反映後の設定を返す', async () => {
    const d = tmp();
    const m = makeBackend(d);
    m.settings.patch({ pointSize: 3 });
    const before = readFileSync(join(d, SETTINGS_FILE), 'utf8');
    const { call } = ipcOver(m);
    for (const patch of [{ pointBudget: 3_000_000 }, { pointSize: 6 }, { panels: { left: { width: 481 } } }, { measureDigits: { length: 5, area: 2, angle: 1 } }, { measureDigits: { length: 4 } }]) {
      expect(await call(CHANNELS.settingsUpdate, patch), JSON.stringify(patch)).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
      expect(readFileSync(join(d, SETTINGS_FILE), 'utf8')).toBe(before);
    }
    const r = (await call(CHANNELS.settingsUpdate, { pointBudget: 16_000_000 })) as { ok: true; value: { pointBudget: number } };
    expect(r.ok).toBe(true);
    expect(r.value.pointBudget).toBe(16_000_000);
    expect(fileOf(d)['pointBudget']).toBe(16_000_000);
    const f = (await call(CHANNELS.settingsUpdate, { measureDigits: { length: 4, area: 1, angle: 0 } })) as { ok: true; value: { measureDigits: unknown } };
    expect(f.value.measureDigits).toEqual({ length: 4, area: 1, angle: 0 });
    expect(fileOf(d)['measureDigits']).toEqual({ length: 4, area: 1, angle: 0 });
  });

  it.each([
    ['language が fr', { language: 'fr' }],
    ['language が数値', { language: 1 }],
    ['theme が blue', { theme: 'blue' }],
    ['panels が配列', { panels: [1] }],
    ['panels.left.open が文字列', { panels: { left: { open: 'x' } } }],
  ])('UT-W40 設定の型の違う値(%s)はその項目を既定にする', (_name, value) => {
    const s = new SettingsStore(withFile({ version: 1, ...value }));
    expect(s.settings).toEqual(DEFAULT_SETTINGS);
    expect(s.loadFailed).toBe(false);
  });

  it('UT-W41 退避の失敗で起動を止めない', () => {
    const d = withFile('{broken');
    // 退避先が空でないフォルダなら消せず rename もできない。
    mkdirSync(join(d, SETTINGS_BROKEN_FILE, 'x'), { recursive: true });
    const s = new SettingsStore(d);
    expect(s.settings).toEqual(DEFAULT_SETTINGS);
    expect(s.loadFailed).toBe(true);
    expect(existsSync(join(d, SETTINGS_BROKEN_FILE, 'x'))).toBe(true);
  });
});

function ipcOver(m: ReturnType<typeof makeBackend>) {
  const { ipcMain, routes } = fakeIpcMain();
  const mainFrame = { url: 'app://site-vantage/index.html' };
  const contents = { mainFrame } as unknown as WebContents;
  registerIpc(ipcMain, () => contents, m.b);
  return { call: (ch: string, ...a: unknown[]) => routes.get(ch)!({ sender: contents, senderFrame: mainFrame } as unknown as IpcMainInvokeEvent, ...a) };
}
