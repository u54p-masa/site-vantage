// settings-store.ts(詳細設計 §2.1、機能設計 §3.3)。
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { IpcMainInvokeEvent, WebContents } from 'electron';
import { registerIpc } from '../../src/main/ipc.ts';
import { SETTINGS_BROKEN_FILE, SETTINGS_FILE, SETTINGS_VERSION, SettingsStore } from '../../src/main/settings-store.ts';
import { CHANNELS, DEFAULT_SETTINGS, type SettingsPatch } from '../../src/shared/bridge-api.ts';
import type { CropBox } from '../../src/shared/crop.ts';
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
    expect(s.settings).toEqual({ language: null, theme: null, panels: { left: { open: true, width: 280 }, right: { open: true, width: 360 } }, pointBudget: 8_000_000, pointSize: 2, crops: [], dollhouses: [], cacheLimits: { cloud: 10, pano: 1 }, measureDigits: { length: 3, area: 2, angle: 1 }, showPois: true });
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
    const after = m.settings.patch({ language: 'en', theme: 'dark', pointBudget: 2_000_000, pointSize: 4, showPois: false, panels: { left: { open: false, width: 300 }, right: { width: 400 } }, measureDigits: { length: 4, area: 1, angle: 0 } }).settings;
    expect(after.measureDigits).toEqual({ length: 4, area: 1, angle: 0 });
    expect(after.showPois).toBe(false);
    expect(after.panels.left).toEqual({ open: false, width: 300 });
    expect(after.panels.right).toEqual({ open: true, width: 400 });
    expect(new SettingsStore(d).settings).toEqual(after);
    const a = m.b.instancesAdd('https://a.example', 'A');
    const b = m.b.instancesAdd('https://b.example', 'B');
    m.b.instancesSelect(a.id);
    m.b.instancesSelect(b.id);
    const file = fileOf(d);
    expect(Object.keys(file).sort()).toEqual(['cacheLimits', 'crops', 'dollhouses', 'instances', 'language', 'measureDigits', 'panels', 'pointBudget', 'pointSize', 'showPois', 'theme', 'version']);
    expect(new SettingsStore(d).settings).toEqual(after);
  });

  it('一部の項目の変更は他を残す', () => {
    const d = tmp();
    const after = new SettingsStore(d).patch({ language: 'en', theme: 'dark', pointBudget: 2_000_000, pointSize: 4, panels: { left: { open: false } } }).settings;
    expect(after.panels.left).toEqual({ open: false, width: 280 });
    expect(after.panels.right.width).toBe(360);
    expect(new SettingsStore(d).settings).toEqual(after);
  });

  it('null の変更で OS の値へ戻せる', () => {
    const s = new SettingsStore(tmp());
    s.patch({ language: 'ja' });
    expect(s.patch({ language: null }).settings.language).toBeNull();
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
    ['showPois', false, false],
    ['showPois', 'false', true],
    ['showPois', 0, true],
    ['showPois', null, true],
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
    for (const patch of [{ pointBudget: 3_000_000 }, { pointSize: 6 }, { panels: { left: { width: 481 } } }, { measureDigits: { length: 5, area: 2, angle: 1 } }, { measureDigits: { length: 4 } }, { showPois: 'false' }, { showPois: 0 }, { showPois: null }]) {
      expect(await call(CHANNELS.settingsUpdate, patch), JSON.stringify(patch)).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
      expect(readFileSync(join(d, SETTINGS_FILE), 'utf8')).toBe(before);
    }
    const r = (await call(CHANNELS.settingsUpdate, { pointBudget: 16_000_000 })) as { ok: true; value: { settings: { pointBudget: number }; saved: boolean } };
    expect(r.ok).toBe(true);
    expect(r.value.settings.pointBudget).toBe(16_000_000);
    expect(r.value.saved).toBe(true);
    expect(fileOf(d)['pointBudget']).toBe(16_000_000);
    const f = (await call(CHANNELS.settingsUpdate, { measureDigits: { length: 4, area: 1, angle: 0 } })) as { ok: true; value: { settings: { measureDigits: unknown } } };
    expect(f.value.settings.measureDigits).toEqual({ length: 4, area: 1, angle: 0 });
    expect(fileOf(d)['measureDigits']).toEqual({ length: 4, area: 1, angle: 0 });
    const g = (await call(CHANNELS.settingsUpdate, { showPois: false })) as { ok: true; value: { settings: { showPois: boolean } } };
    expect(g).toMatchObject({ ok: true, value: { settings: { showPois: false } } });
    expect(fileOf(d)['showPois']).toBe(false);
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

const BOX: CropBox = { center: [1, 2, 3], size: [4, 5, 6], yaw: 0.5 };
const INST_A = { id: 'A', url: 'https://a.example', name: 'A' };

describe('UT-805 読み込みは不正な行と一覧に無いインスタンスの行を捨て、知らせない', () => {
  it('正しい行だけが残り、loadFailed は偽で他の項目も読める', () => {
    const d = withFile({
      version: 1,
      pointSize: 4,
      instances: [INST_A],
      crops: [
        { instanceId: 'A', siteId: 1, box: BOX },
        { instanceId: 'A', siteId: 2, box: { ...BOX, size: [0.05, 1, 1] } },
        { instanceId: 'A', siteId: 3, box: { ...BOX, yaw: 4 } },
        { instanceId: 'A', siteId: '4', box: BOX },
        { instanceId: 'B', siteId: 5, box: BOX },
        null,
      ],
    });
    const s = new SettingsStore(d);
    expect(s.settings.crops).toEqual([{ instanceId: 'A', siteId: 1, box: BOX }]);
    expect(s.loadFailed).toBe(false);
    expect(s.settings.pointSize).toBe(4);
  });
});

describe('UT-806 読み込みの重なりは後ろを残し、500 行を超えたら後ろの 500 行', () => {
  const load = (crops: unknown, withCrops = true) => new SettingsStore(withFile({ version: 1, instances: [INST_A], ...(withCrops ? { crops } : {}) }));
  it('a. 同じ組が 2 行', () => {
    const later = { ...BOX, yaw: 1 };
    expect(load([{ instanceId: 'A', siteId: 1, box: BOX }, { instanceId: 'A', siteId: 1, box: later }]).settings.crops).toEqual([{ instanceId: 'A', siteId: 1, box: later }]);
  });
  it('b. 501 行', () => {
    const rows = Array.from({ length: 501 }, (_, i) => ({ instanceId: 'A', siteId: i, box: BOX }));
    expect(load(rows).settings.crops).toEqual(rows.slice(1));
  });
  it('c. オブジェクト d. 無い', () => {
    for (const s of [load({ a: 1 }), load(undefined, false)]) {
      expect(s.settings.crops).toEqual([]);
      expect(s.loadFailed).toBe(false);
    }
  });
});

describe('UT-807 patch の crop を列へ当て、{settings, saved} を返して保存する', () => {
  it('書いて読み直し、消して読み直す', () => {
    const d = withFile({ version: 1, instances: [INST_A] });
    const r = new SettingsStore(d).patch({ crop: { instanceId: 'A', siteId: 1, box: BOX } });
    expect(r.settings.crops).toEqual([{ instanceId: 'A', siteId: 1, box: BOX }]);
    expect(r.saved).toBe(true);
    const again = new SettingsStore(d);
    expect(again.settings.crops).toEqual([{ instanceId: 'A', siteId: 1, box: BOX }]);
    again.patch({ crop: { instanceId: 'A', siteId: 1, box: null } });
    expect(new SettingsStore(d).settings.crops).toEqual([]);
  });
});

describe('UT-808 書けなくてもメモリの値は新しくし、saved を偽で返し、次の書き込みで列の全体を書く', () => {
  it('書き込みの失敗の後の書き込みで両方の行が残る', () => {
    const d = withFile({ version: 1, instances: [INST_A] });
    const s = new SettingsStore(d);
    // settings.json の所を中身のあるフォルダにして rename を失敗させる。
    rmSync(join(d, SETTINGS_FILE));
    mkdirSync(join(d, SETTINGS_FILE, 'x'), { recursive: true });
    const first = s.patch({ crop: { instanceId: 'A', siteId: 1, box: BOX } });
    expect(first.saved).toBe(false);
    expect(first.settings.crops).toEqual([{ instanceId: 'A', siteId: 1, box: BOX }]);
    expect(s.settings.crops).toEqual(first.settings.crops);
    rmSync(join(d, SETTINGS_FILE), { recursive: true });
    const second = s.patch({ crop: { instanceId: 'A', siteId: 2, box: BOX } });
    expect(second.saved).toBe(true);
    expect(new SettingsStore(d).settings.crops.map((r) => r.siteId)).toEqual([1, 2]);
  });
});

function ipcOver(m: ReturnType<typeof makeBackend>) {
  const { ipcMain, routes } = fakeIpcMain();
  const mainFrame = { url: 'app://site-vantage/index.html' };
  const contents = { mainFrame } as unknown as WebContents;
  registerIpc(ipcMain, () => contents, m.b);
  return { call: (ch: string, ...a: unknown[]) => routes.get(ch)!({ sender: contents, senderFrame: mainFrame } as unknown as IpcMainInvokeEvent, ...a) };
}

describe('UT-1055 dollhouses を読み書きし、未決と切らないをファイルで保つ', () => {
  it('a. 書いて読み直す', () => {
    const d = withFile({ version: 1, instances: [INST_A] });
    const s = new SettingsStore(d);
    s.patch({ dollhouse: { instanceId: 'A', siteId: 1, state: { mode: 'dollhouse' } } });
    s.patch({ dollhouse: { instanceId: 'A', siteId: 2, state: { mode: 'dollhouse', ceiling: null } } });
    const again = new SettingsStore(d).settings.dollhouses;
    expect(again).toEqual([
      { instanceId: 'A', siteId: 1, state: { mode: 'dollhouse' } },
      { instanceId: 'A', siteId: 2, state: { mode: 'dollhouse', ceiling: null } },
    ]);
    expect(again[0]!.state).not.toHaveProperty('ceiling');
    expect(again[1]!.state).toHaveProperty('ceiling', null);
  });
  it('b. 配列でない・不正な行・未登録・重なり・501 行は UT-1042 の規則で整え、他の項目と loadFailed は変わらない', () => {
    const load = (dollhouses: unknown) => new SettingsStore(withFile({ version: 1, pointSize: 4, instances: [INST_A], dollhouses }));
    for (const v of [{ a: 1 }, 'x']) expect(load(v).settings.dollhouses).toEqual([]);
    const s = load([
      { instanceId: 'A', siteId: 1, state: { mode: 'dollhouse', ceiling: 3 } },
      { instanceId: 'A', siteId: 2, state: { mode: 'other' } },
      { instanceId: 'B', siteId: 3, state: { mode: 'normal' } },
      null,
      { instanceId: 'A', siteId: 1, state: { mode: 'normal', ceiling: 3 } },
    ]);
    expect(s.settings.dollhouses).toEqual([{ instanceId: 'A', siteId: 1, state: { mode: 'normal', ceiling: 3 } }]);
    expect(s.settings.pointSize).toBe(4);
    expect(s.loadFailed).toBe(false);
    const rows = Array.from({ length: 501 }, (_, i) => ({ instanceId: 'A', siteId: i, state: { mode: 'normal' } }));
    expect(load(rows).settings.dollhouses).toEqual(rows.slice(1));
  });
});

describe('UT-1056 インスタンスの削除でその行を消し、ログアウトでは消さない', () => {
  it('a. instances:remove b. auth:logout', async () => {
    const m = makeBackend(tmp());
    const a = m.b.instancesAdd('https://a.example', 'A');
    const b = m.b.instancesAdd('https://b.example', 'B');
    for (const [instanceId, siteId] of [[a.id, 1], [b.id, 1], [b.id, 2]] as const) m.settings.patch({ dollhouse: { instanceId, siteId, state: { mode: 'dollhouse' } } });
    m.b.instancesSelect(b.id);
    m.b.setTokensForTest('https://b.example', { accessToken: 'opaque', refreshToken: 'r' });
    const write = vi.spyOn(m.settings, 'setInstances');
    m.b.instancesRemove(a.id);
    expect(write).toHaveBeenCalledOnce();
    const left = [
      { instanceId: b.id, siteId: 1, state: { mode: 'dollhouse' } },
      { instanceId: b.id, siteId: 2, state: { mode: 'dollhouse' } },
    ];
    expect(m.settings.settings.dollhouses).toEqual(left);
    expect(new SettingsStore(m.dir).settings.dollhouses).toEqual(left);
    m.b.authLogout();
    expect(m.settings.settings.dollhouses).toEqual(left);
    expect(new SettingsStore(m.dir).settings.dollhouses).toEqual(left);
  });
});

describe('UT-1057 書けなければ saved 偽で、メモリは新しい値にし、次の書き込みで列の全体を書く', () => {
  it('書き込みの失敗の後の書き込みで両方の行が残る', () => {
    const d = withFile({ version: 1, instances: [INST_A] });
    const s = new SettingsStore(d);
    rmSync(join(d, SETTINGS_FILE));
    mkdirSync(join(d, SETTINGS_FILE, 'x'), { recursive: true });
    const first = s.patch({ dollhouse: { instanceId: 'A', siteId: 1, state: { mode: 'dollhouse' } } });
    expect(first.saved).toBe(false);
    expect(s.settings.dollhouses).toEqual([{ instanceId: 'A', siteId: 1, state: { mode: 'dollhouse' } }]);
    rmSync(join(d, SETTINGS_FILE), { recursive: true });
    const second = s.patch({ dollhouse: { instanceId: 'A', siteId: 2, state: { mode: 'normal' } } });
    expect(second.saved).toBe(true);
    expect(new SettingsStore(d).settings.dollhouses.map((r) => r.siteId)).toEqual([1, 2]);
  });
});

describe('キャッシュの上限(詳細設計 §8.3)', () => {
  describe('UT-520 cacheLimits は選択肢の値だけを読む', () => {
  it.each<[string, unknown, { cloud: number; pano: number }]>([
    ['a. 無し', undefined, { cloud: 10, pano: 1 }],
    ['b. {cloud: 0, pano: 50}', { cloud: 0, pano: 50 }, { cloud: 0, pano: 50 }],
    ['c. {cloud: 500, pano: 0.5}', { cloud: 500, pano: 0.5 }, { cloud: 500, pano: 0.5 }],
    ['d. {cloud: 3, pano: 0.25}', { cloud: 3, pano: 0.25 }, { cloud: 10, pano: 1 }],
    ['e. {cloud: "10", pano: -1}', { cloud: '10', pano: -1 }, { cloud: 10, pano: 1 }],
    ['f. {cloud: 20}', { cloud: 20 }, { cloud: 20, pano: 1 }],
    ['g. 配列', [20, 2], { cloud: 10, pano: 1 }],
  ])('UT-520 cacheLimits は選択肢の値だけを読み、無ければ既定にして知らせない(%s)', (_n, cacheLimits, expected) => {
    const s = new SettingsStore(withFile({ version: 1, ...(cacheLimits === undefined ? {} : { cacheLimits }) }));
    expect(s.settings.cacheLimits).toEqual(expected);
    expect(s.loadFailed).toBe(false);
  });
  });
  it('UT-522 上限は保存して作り直しても引き継がれる', () => {
    const d = tmp();
    new SettingsStore(d).patch({ cacheLimits: { cloud: 50, pano: 0.5 } });
    expect(new SettingsStore(d).settings.cacheLimits).toEqual({ cloud: 50, pano: 0.5 });
  });
});
