// settings-store.ts(詳細設計 §2.1、機能設計 §3.3)。
import { DEFAULT_MODEL_PHYSICS, findPhysicsMode, findPhysicsVoxel } from '../../src/shared/model-physics.ts';
import { DEFAULT_PANO_ADJUST, NEUTRAL } from '../../src/shared/pano-adjust.ts';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { IpcMainInvokeEvent, WebContents } from 'electron';
import { registerIpc } from '../../src/main/ipc.ts';
import { SETTINGS_BROKEN_FILE, SETTINGS_FILE, SETTINGS_VERSION, SettingsStore, normalizeSettings } from '../../src/main/settings-store.ts';
import { DEFAULT_CENTER_LAYOUT, LEGACY_CENTER_LAYOUT } from '../../src/shared/center-layout.ts';
import { CHANNELS, DEFAULT_MODEL3D_SETTINGS, DEFAULT_SETTINGS, type CenterLayout, type SettingsPatch, parseSettingsPatch } from '../../src/shared/bridge-api.ts';
import type { CropBox } from '../../src/shared/crop.ts';
import { readPlateSettings, withExistingGroups } from '../../src/shared/plate-api.ts';
import { BIM_OBJECTS_DEFAULTS } from '../../src/shared/bim-object-api.ts';
import { bundleRecordKey } from '../../src/main/bundle/bundle-store.ts';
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
    expect(s.settings).toEqual({ language: null, theme: null, panels: { left: { open: true, width: 280, section: 'site' }, right: { open: true, width: 360, section: 'poi' }, map: { open: true, height: 320, rotation: 0 }, model3d: { dock: 'embed', x: 16, y: 16, width: 280 }, hideVolume: { dock: 'embed', x: 12, y: 12, width: 280, embedHeight: null, fill: 'bottom', pointsInsideOnly: false, pointsHighlight: false }, viewOps: { open: false, x: null, y: null }, viewPreset: { dock: 'embed', x: 12, y: 12, width: 280, embedHeight: null }, mask: { panoPreview: true, overlay: false, cloudPreview: false } }, pointBudget: 8_000_000, pointSize: 2, pointSizeMode: 'attenuated', attenuatedPointSize: 0.7, background: '#000000', pointColorMode: 'rgb', edl: false, projection: 'perspective', pointTransparency: 0, cloudQuality: { preset: 'balanced', range: 150, maxDepth: 8, minNodePixels: 50 }, markerOcclusion: false, cropGizmo: false, cloudOverlap: true, cropMode: 'box', cropFloor: { floor: null, height: null }, cropDepth: { near: 0, far: 20 }, crops: [], paneCrops: [], hideVolumes: [], dollhouses: [], cacheLimits: { cloud: 10, pano: 1 }, measureDigits: { length: 3, area: 2, angle: 1 }, measureUnits: 'metric', measureCoords: 'site', measureDisplay: { names: false, segments: true, cursor: false, magnifier: true, plane: false }, poiFilters: [], model3d: DEFAULT_MODEL3D_SETTINGS, aiLabel: { method: 'word', radius: 15, ratio: 0.5, threshold: 0.5, tier: 'auto', provider: 'local' }, plates: { radius: 8, fine: false, readCount: 2, mergeDistanceCm: 30, lastGroups: ['equipment-nameplate', 'room-sign', 'floor-sign', 'ceiling-sign', 'pipe-marker'] }, mesh: { voxelSize: 0.02, depth: 'auto', densityPercent: 1, distanceThreshold: 0.05, holeFill: true, opacity: 0.5 }, meshTiled: { threshold: 15, tileSize: 10, overlap: 1, concurrency: 'auto' }, bim: { wallThickness: 0.15, slabThickness: 0.2, objects: BIM_OBJECTS_DEFAULTS }, center: DEFAULT_CENTER_LAYOUT, modelPhysics: DEFAULT_MODEL_PHYSICS, physicsVoxels: [], panoAdjust: DEFAULT_PANO_ADJUST });
    expect(s.settings).toEqual(DEFAULT_SETTINGS);
    expect(s.instances).toEqual([]);
    expect(s.loadFailed).toBe(false);
    expect(SETTINGS_VERSION).toBe(1);
    s.patch({ pointSize: 2 });
    expect(fileOf(d)['version']).toBe(1);
  });

  it('UT-6316 projection は保存して次回に引き継ぎ、無い・不正な値は透視で読む(詳細設計 §53.10)', () => {
    const d = tmp();
    const m = makeBackend(d);
    expect(m.settings.settings.projection).toBe('perspective');
    expect(m.settings.patch({ projection: 'ortho' }).settings.projection).toBe('ortho');
    expect(fileOf(d)['projection']).toBe('ortho');
    expect(new SettingsStore(d).settings.projection).toBe('ortho');
    expect(new SettingsStore(withFile({ version: SETTINGS_VERSION, projection: 'iso' })).settings.projection).toBe('perspective');
  });

  it('UT-131 保存するものだけが次回に引き継がれる', () => {
    const d = tmp();
    const m = makeBackend(d);
    const after = m.settings.patch({ language: 'en', theme: 'dark', pointBudget: 2_000_000, pointSize: 4, panels: { left: { open: false, width: 300 }, right: { width: 400 } }, measureDigits: { length: 4, area: 1, angle: 0 } }).settings;
    expect(after.measureDigits).toEqual({ length: 4, area: 1, angle: 0 });
    expect('showPois' in after).toBe(false);
    expect(after.panels.left).toEqual({ open: false, width: 300, section: 'site' });
    expect(after.panels.right).toEqual({ open: true, width: 400, section: 'poi' });
    expect(new SettingsStore(d).settings).toEqual(after);
    const a = m.b.instancesAdd('https://a.example', 'A');
    const b = m.b.instancesAdd('https://b.example', 'B');
    m.b.instancesSelect(a.id);
    m.b.instancesSelect(b.id);
    const file = fileOf(d);
    expect(Object.keys(file).sort()).toEqual(['aiLabel', 'attenuatedPointSize', 'background', 'bim', 'cacheLimits', 'center', 'cloudOverlap', 'cloudQuality', 'cropDepth', 'cropFloor', 'cropGizmo', 'cropMode', 'crops', 'dollhouses', 'edl', 'hideVolumes', 'instances', 'language', 'markerOcclusion', 'measureCoords', 'measureDigits', 'measureDisplay', 'measureUnits', 'mesh', 'meshTiled', 'model3d', 'modelPhysics', 'paneCrops', 'panels', 'panoAdjust', 'physicsVoxels', 'plates', 'poiFilters', 'pointBudget', 'pointColorMode', 'pointSize', 'pointSizeMode', 'pointTransparency', 'projection', 'theme', 'version']);
    expect(new SettingsStore(d).settings).toEqual(after);
  });

  it('一部の項目の変更は他を残す', () => {
    const d = tmp();
    const after = new SettingsStore(d).patch({ language: 'en', theme: 'dark', pointBudget: 2_000_000, pointSize: 4, panels: { left: { open: false } } }).settings;
    expect(after.panels.left).toEqual({ open: false, width: 280, section: 'site' });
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
    // showPois は 2026-11-05 に除き、前の版のファイルの値は読み捨てる(詳細設計 §33.2)。
    ['showPois', false, undefined],
    ['showPois', true, undefined],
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
    expect(s.settings.panels[side]).toEqual(side === 'right' ? { open: false, width: expected, section: 'poi' } : { open: false, width: expected, section: 'site' });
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
    for (const patch of [{ pointBudget: 3_000_000 }, { pointSize: 6 }, { panels: { left: { width: 481 } } }, { measureDigits: { length: 5, area: 2, angle: 1 } }, { measureDigits: { length: 4 } }, { showPois: false }, { showPois: true }, { showPois: 'false' }]) {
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
    expect(fileOf(d)['showPois']).toBeUndefined();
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

describe('UT-1055 dollhouses を読み書きし、前の版の階の切り取りの項目(cut・ceiling)は読んで捨てる', () => {
  it('a. 書いて読み直す', () => {
    const d = withFile({ version: 1, instances: [INST_A] });
    const s = new SettingsStore(d);
    s.patch({ dollhouse: { instanceId: 'A', siteId: 1, state: { mode: 'dollhouse' } } });
    s.patch({ dollhouse: { instanceId: 'A', siteId: 2, state: { mode: 'dollhouse', camera: 'orbit' } } });
    const again = new SettingsStore(d).settings.dollhouses;
    expect(again).toEqual([
      { instanceId: 'A', siteId: 1, state: { mode: 'dollhouse' } },
      { instanceId: 'A', siteId: 2, state: { mode: 'dollhouse', camera: 'orbit' } },
    ]);
    expect(again[0]!.state).not.toHaveProperty('ceiling');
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
    expect(s.settings.dollhouses).toEqual([{ instanceId: 'A', siteId: 1, state: { mode: 'normal' } }]);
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

describe('3D モデルの設定と保存先の項目', () => {
  const D = DEFAULT_MODEL3D_SETTINGS;

  it('UT-1275 a. model3d なしは既定(自動プレビュー ON・枠を表示・同時変形 OFF・大きいアイコン・移動のギズモに水平の回転 ON)', () => {
    const s = new SettingsStore(withFile({ version: 1 }));
    expect(s.settings.model3d).toEqual({ autoPreview: true, selectionBox: { visible: true, color: '#1a73e8', opacity: 0.5 }, simultaneous: false, libraryView: 'icon-l', gizmoMoveWithRotate: true });
    expect(s.loadFailed).toBe(false);
    expect(SETTINGS_VERSION).toBe(1);
  });

  it.each([
    ['autoPreview が文字列', { autoPreview: 'yes' }, 'autoPreview'],
    ['simultaneous が数値', { simultaneous: 1 }, 'simultaneous'],
    ['libraryView が知らない表示形式', { libraryView: 'huge' }, 'libraryView'],
    ['gizmoMoveWithRotate が文字列', { gizmoMoveWithRotate: 'on' }, 'gizmoMoveWithRotate'],
    ['selectionBox.visible が文字列', { selectionBox: { visible: 'no' } }, 'selectionBox.visible'],
    ['selectionBox.color が名前', { selectionBox: { color: 'blue' } }, 'selectionBox.color'],
    ['透明度 −0.1', { selectionBox: { opacity: -0.1 } }, 'selectionBox.opacity'],
    ['透明度 1.1', { selectionBox: { opacity: 1.1 } }, 'selectionBox.opacity'],
  ] as const)('UT-1275 b. %s はその項目だけ既定で loadFailed 偽', (_label, bad, key) => {
    const good = { autoPreview: false, selectionBox: { visible: false, color: '#FF0000', opacity: 0.25 }, simultaneous: true, libraryView: 'list', gizmoMoveWithRotate: false };
    const value = { ...good, ...bad, selectionBox: { ...good.selectionBox, ...('selectionBox' in bad ? bad.selectionBox : {}) } };
    const s = new SettingsStore(withFile({ version: 1, model3d: value }));
    expect(s.loadFailed).toBe(false);
    const expected = { autoPreview: false, selectionBox: { visible: false, color: '#ff0000', opacity: 0.25 }, simultaneous: true, libraryView: 'list', gizmoMoveWithRotate: false } as Record<string, unknown> & { selectionBox: Record<string, unknown> };
    if (key.startsWith('selectionBox.')) {
      const k = key.slice('selectionBox.'.length) as keyof typeof D.selectionBox;
      expected.selectionBox[k] = D.selectionBox[k];
    } else expected[key] = D[key as 'autoPreview' | 'simultaneous' | 'libraryView' | 'gizmoMoveWithRotate'];
    expect(s.settings.model3d).toEqual(expected);
    // 他の設定の項目は既定のまま。
    expect(s.settings.pointSize).toBe(DEFAULT_SETTINGS.pointSize);
  });

  it('UT-1275 b. model3d が配列・selectionBox が文字列は既定', () => {
    expect(new SettingsStore(withFile({ version: 1, model3d: [1] })).settings.model3d).toEqual(D);
    expect(new SettingsStore(withFile({ version: 1, model3d: { selectionBox: 'x' } })).settings.model3d).toEqual(D);
  });

  it('UT-1275 c. settings:update の範囲の外は invalidArgument でファイルが変わらない。範囲の中は反映する', async () => {
    const d = tmp();
    const m = makeBackend(d);
    m.settings.patch({ pointSize: 3 });
    const before = readFileSync(join(d, SETTINGS_FILE), 'utf8');
    const { call } = ipcOver(m);
    for (const model3d of [
      { selectionBox: { opacity: -0.1 } },
      { selectionBox: { opacity: 1.1 } },
      { selectionBox: { color: 'blue' } },
      { selectionBox: { visible: 'x' } },
      { selectionBox: { extra: 1 } },
      { selectionBox: [] },
      { libraryView: 'huge' },
      { autoPreview: 1 },
      { simultaneous: 'x' },
      { gizmoMoveWithRotate: 1 },
      { unknown: true },
      null,
    ]) {
      expect(await call(CHANNELS.settingsUpdate, { model3d }), JSON.stringify(model3d)).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
      expect(readFileSync(join(d, SETTINGS_FILE), 'utf8')).toBe(before);
    }
    const r = (await call(CHANNELS.settingsUpdate, { model3d: { selectionBox: { opacity: 1, color: '#ABCDEF' }, libraryView: 'icon-s' } })) as { ok: true; value: { settings: { model3d: unknown } } };
    expect(r.value.settings.model3d).toEqual({ ...D, selectionBox: { visible: true, color: '#abcdef', opacity: 1 }, libraryView: 'icon-s' });
    expect(fileOf(d)['model3d']).toEqual(r.value.settings.model3d);
    expect(fileOf(d)['version']).toBe(1);
    const again = (await call(CHANNELS.settingsUpdate, { model3d: { autoPreview: false, simultaneous: true, gizmoMoveWithRotate: false, selectionBox: { visible: false, opacity: 0 } } })) as { ok: true; value: { settings: { model3d: unknown } } };
    expect(again.value.settings.model3d).toEqual({ autoPreview: false, selectionBox: { visible: false, color: '#abcdef', opacity: 0 }, simultaneous: true, libraryView: 'icon-s', gizmoMoveWithRotate: false });
  });

  it('UT-1276 settings.json の storage は形を見ずに持って書き戻し、レンダラへ出さず更新で受けない', async () => {
    const storage = { type: 'future', options: { x: 1, y: [2] } };
    const d = withFile({ version: 1, storage });
    const m = makeBackend(d);
    expect(m.settings.storage).toEqual(storage);
    const { call } = ipcOver(m);
    const got = (await call(CHANNELS.settingsGet)) as { value: { settings: Record<string, unknown> } };
    expect(Object.keys(got.value.settings)).not.toContain('storage');
    expect(Object.keys(got.value)).not.toContain('storage');
    expect(await call(CHANNELS.settingsUpdate, { storage: { type: 'local' } })).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(await call(CHANNELS.settingsUpdate, { theme: 'dark' })).toMatchObject({ ok: true });
    expect(fileOf(d)['storage']).toEqual(storage);
    expect(fileOf(d)['theme']).toBe('dark');
    // 型を外して store へ直接渡しても storage は変わらない。
    m.settings.patch({ storage: { type: 'local' }, theme: 'light' } as unknown as SettingsPatch);
    expect(fileOf(d)['storage']).toEqual(storage);
    expect(Object.keys(m.settings.settings)).not.toContain('storage');
    // 項目が無ければ書かない。
    const plain = tmp();
    new SettingsStore(plain).patch({ theme: 'dark' });
    expect(Object.keys(fileOf(plain))).not.toContain('storage');
  });
});

describe('UT-1777 設定の aiLabel の既定と範囲', () => {
  const DEF = { method: 'word', radius: 15, ratio: 0.5, threshold: 0.5, tier: 'auto', provider: 'local' };

  it('a aiLabel の無い settings.json は既定', () => {
    expect(new SettingsStore(withFile({ version: 1 })).settings.aiLabel).toEqual(DEF);
  });

  it('b 範囲の外・表に無い種類はその項目だけ既定', () => {
    const cases: Record<string, unknown>[] = [{ radius: 4 }, { radius: 31 }, { radius: 15.5 }, { ratio: 0.05 }, { ratio: 1.1 }, { ratio: 0.25 }, { threshold: 0.12 }, { tier: 0 }, { tier: 'two' }, { provider: 'remote' }];
    for (const bad of cases) {
      const got = new SettingsStore(withFile({ version: 1, aiLabel: { method: 'sentence', radius: 20, ratio: 0.3, threshold: 0.65, tier: 3, provider: 'local', ...bad } })).settings.aiLabel;
      const key = Object.keys(bad)[0]!;
      expect(got, JSON.stringify(bad)).toEqual({ method: 'sentence', radius: 20, ratio: 0.3, threshold: 0.65, tier: 3, provider: 'local', [key]: DEF[key as keyof typeof DEF] });
    }
  });

  it('c settings:update の範囲の外は invalidArgument でファイルが変わらない。d radius だけを渡すと radius だけが変わる', async () => {
    const d = tmp();
    const m = makeBackend(d);
    m.settings.patch({ pointSize: 3 });
    const before = readFileSync(join(d, SETTINGS_FILE), 'utf8');
    const { call } = ipcOver(m);
    for (const aiLabel of [{ radius: 4 }, { radius: 31 }, { radius: 15.5 }, { ratio: 0.05 }, { ratio: 1.1 }, { ratio: 0.25 }, { threshold: 0.12 }, { tier: 0 }, { tier: 'two' }, { provider: 'remote' }, { method: 'other' }, { extra: 1 }, null]) {
      expect(await call(CHANNELS.settingsUpdate, { aiLabel }), JSON.stringify(aiLabel)).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
      expect(readFileSync(join(d, SETTINGS_FILE), 'utf8')).toBe(before);
    }
    const r = (await call(CHANNELS.settingsUpdate, { aiLabel: { radius: 20 } })) as { ok: true; value: { settings: { aiLabel: unknown } } };
    expect(r.value.settings.aiLabel).toEqual({ ...DEF, radius: 20 });
    expect(fileOf(d)['aiLabel']).toEqual({ ...DEF, radius: 20 });
    expect(new SettingsStore(d).settings.aiLabel).toEqual({ ...DEF, radius: 20 });
  });
});

describe('UT-1814 設定の plates は既定と範囲を持ち、無いグループの ID を外す', () => {
  const BUILTIN = ['equipment-nameplate', 'room-sign', 'floor-sign', 'ceiling-sign', 'pipe-marker'];
  const DEF = { radius: 8, fine: false, readCount: 2, mergeDistanceCm: 30, lastGroups: BUILTIN };
  const GOOD = { radius: 12, fine: true, readCount: 3, mergeDistanceCm: 45, lastGroups: ['room-sign'] };

  it('a plates の無い settings.json は既定(8・切・2・30・初めの 5 つ)', () => {
    expect(new SettingsStore(withFile({ version: 1 })).settings.plates).toEqual(DEF);
    expect(new SettingsStore(withFile({ version: 1, plates: 'x' })).settings.plates).toEqual(DEF);
  });

  it('b 範囲の外の項目だけが既定になり、lastGroups は在る ID の 8 個まで', () => {
    for (const radius of [3, 15]) expect(new SettingsStore(withFile({ version: 1, plates: { ...GOOD, radius } })).settings.plates.radius).toBe(radius);
    for (const readCount of [1, 4]) expect(new SettingsStore(withFile({ version: 1, plates: { ...GOOD, readCount } })).settings.plates.readCount).toBe(readCount);
    for (const mergeDistanceCm of [10, 100]) expect(new SettingsStore(withFile({ version: 1, plates: { ...GOOD, mergeDistanceCm } })).settings.plates.mergeDistanceCm).toBe(mergeDistanceCm);
    const cases: Record<string, unknown>[] = [{ radius: 2 }, { radius: 16 }, { radius: 4.5 }, { readCount: 0 }, { readCount: 5 }, { mergeDistanceCm: 5 }, { mergeDistanceCm: 105 }, { mergeDistanceCm: 12 }, { fine: 'on' }];
    for (const bad of cases) {
      const got = new SettingsStore(withFile({ version: 1, plates: { ...GOOD, ...bad } })).settings.plates;
      const key = Object.keys(bad)[0]!;
      expect(got, JSON.stringify(bad)).toEqual({ ...GOOD, [key]: DEF[key as keyof typeof DEF] });
    }
    // 9 個の列は 8 個まで。形の違う ID と重なりは外す。
    const nine = Array.from({ length: 9 }, (_, i) => `g${i}`);
    expect(new SettingsStore(withFile({ version: 1, plates: { ...GOOD, lastGroups: nine } })).settings.plates.lastGroups).toEqual(nine.slice(0, 8));
    expect(new SettingsStore(withFile({ version: 1, plates: { ...GOOD, lastGroups: ['room-sign', 'Bad', 1, 'room-sign', 'gone'] } })).settings.plates.lastGroups).toEqual(['room-sign', 'gone']);
    expect(new SettingsStore(withFile({ version: 1, plates: { ...GOOD, lastGroups: 'room-sign' } })).settings.plates.lastGroups).toEqual(BUILTIN);
    // 無いグループの ID は読むとき(グループの一覧を受ける関数)に外し、在る ID の 8 個までにする。
    const exist = new Set([...nine.slice(1), 'room-sign']);
    expect(readPlateSettings({ ...GOOD, lastGroups: ['gone', ...nine] }, exist).lastGroups).toEqual(nine.slice(1, 9));
    expect(readPlateSettings({}, new Set(['room-sign'])).lastGroups).toEqual(['room-sign']);
    const s = new SettingsStore(withFile({ version: 1, plates: { ...GOOD, lastGroups: ['room-sign', 'gone'] } })).settings.plates;
    expect(withExistingGroups(s, new Set(['room-sign'])).lastGroups).toEqual(['room-sign']);
    expect(withExistingGroups(s, new Set(['room-sign', 'gone']))).toBe(s);
  });

  it('c settings:update は内側だけを受け、外は invalidArgument で他の部分を変えない', async () => {
    const d = tmp();
    const m = makeBackend(d);
    m.settings.patch({ pointSize: 3 });
    const before = readFileSync(join(d, SETTINGS_FILE), 'utf8');
    const { call } = ipcOver(m);
    const bad = [
      { radius: 2 }, { radius: 16 }, { radius: 4.5 }, { readCount: 0 }, { readCount: 5 }, { mergeDistanceCm: 5 }, { mergeDistanceCm: 105 }, { mergeDistanceCm: 12 }, { fine: 1 },
      { lastGroups: Array.from({ length: 9 }, (_, i) => `g${i}`) }, { lastGroups: ['a', 'a'] }, { lastGroups: ['Bad'] }, { lastGroups: 'a' }, { extra: 1 }, null,
    ];
    for (const plates of bad) {
      expect(await call(CHANNELS.settingsUpdate, { plates, pointSize: 4 }), JSON.stringify(plates)).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
      expect(readFileSync(join(d, SETTINGS_FILE), 'utf8')).toBe(before);
    }
    for (const [key, value] of [['radius', 3], ['radius', 15], ['readCount', 1], ['readCount', 4], ['mergeDistanceCm', 10], ['mergeDistanceCm', 100], ['fine', true], ['lastGroups', ['room-sign']]] as const) {
      const r = (await call(CHANNELS.settingsUpdate, { plates: { [key]: value } })) as { ok: true; value: { settings: { plates: Record<string, unknown> } } };
      expect(r.value.settings.plates[key], key).toEqual(value);
    }
    const final = { radius: 15, fine: true, readCount: 4, mergeDistanceCm: 100, lastGroups: ['room-sign'] };
    expect(fileOf(d)['plates']).toEqual(final);
    expect(new SettingsStore(d).settings.plates).toEqual(final);
    expect(new SettingsStore(d).settings.pointSize).toBe(3);
  });
});

describe('UT-2002 設定の mesh は読んだ値が範囲の外なら項目ごとに既定へ戻し、settings:update の範囲の外は invalidArgument', () => {
  const DEF = { voxelSize: 0.02, depth: 'auto', densityPercent: 1, distanceThreshold: 0.05, holeFill: true, opacity: 0.5 };

  it('a voxelSize 0.5 だけが既定へ戻り、他は読んだ値', () => {
    const got = new SettingsStore(withFile({ version: 1, mesh: { voxelSize: 0.5, depth: 11, densityPercent: 2, distanceThreshold: 0.05, holeFill: false, opacity: 0.7 } })).settings.mesh;
    expect(got).toEqual({ voxelSize: 0.02, depth: 11, densityPercent: 2, distanceThreshold: 0.05, holeFill: false, opacity: 0.7 });
  });

  it('b mesh が無ければ既定', () => {
    expect(new SettingsStore(withFile({ version: 1 })).settings.mesh).toEqual(DEF);
  });

  it('c settings:update の depth 13 は invalidArgument でファイルを変えない。d voxelSize 0.03 を書いて読み直すと残る', async () => {
    const d = tmp();
    const m = makeBackend(d);
    m.settings.patch({ pointSize: 3 });
    const before = readFileSync(join(d, SETTINGS_FILE), 'utf8');
    const { call } = ipcOver(m);
    expect(await call(CHANNELS.settingsUpdate, { mesh: { depth: 13 } })).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(readFileSync(join(d, SETTINGS_FILE), 'utf8')).toBe(before);
    const r = (await call(CHANNELS.settingsUpdate, { mesh: { voxelSize: 0.03 } })) as { ok: true; value: { settings: { mesh: unknown } } };
    expect(r.value.settings.mesh).toEqual({ ...DEF, voxelSize: 0.03 });
    expect(new SettingsStore(d).settings.mesh).toEqual({ ...DEF, voxelSize: 0.03 });
  });
});

describe('UT-2410 設定の meshTiled は範囲の外の項目だけを既定へ戻し、論理コアの数を超える concurrency は保存したまま読む', () => {
  const DEF = { threshold: 15, tileSize: 10, overlap: 1, concurrency: 'auto' };

  it('a tileSize だけ既定へ戻る(閾値を超える)。concurrency 16 は論理コアの数に依らずそのまま', () => {
    expect(new SettingsStore(withFile({ version: 1, meshTiled: { threshold: 12, tileSize: 15, overlap: 2, concurrency: 16 } })).settings.meshTiled).toEqual({ threshold: 12, tileSize: 10, overlap: 2, concurrency: 16 });
  });

  it('b overlap 0.75 だけ既定 c meshTiled が無ければ既定', () => {
    expect(new SettingsStore(withFile({ version: 1, meshTiled: { threshold: 20, tileSize: 12, overlap: 0.75, concurrency: 2 } })).settings.meshTiled).toEqual({ threshold: 20, tileSize: 12, overlap: 1, concurrency: 2 });
    expect(new SettingsStore(withFile({ version: 1 })).settings.meshTiled).toEqual(DEF);
  });

  it('d threshold 51 と今の値に合わせて閾値を超える tileSize は invalidArgument でファイルを変えない。e overlap 2.5 を書いて読み直すと残る', async () => {
    const d = tmp();
    const m = makeBackend(d);
    m.settings.patch({ pointSize: 3 });
    const before = readFileSync(join(d, SETTINGS_FILE), 'utf8');
    const { call } = ipcOver(m);
    expect(await call(CHANNELS.settingsUpdate, { meshTiled: { threshold: 51 } })).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(await call(CHANNELS.settingsUpdate, { meshTiled: { threshold: 10, tileSize: 11 } })).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(await call(CHANNELS.settingsUpdate, { meshTiled: { tileSize: 16 } })).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(await call(CHANNELS.settingsUpdate, { meshTiled: { unknown: 1 } })).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(readFileSync(join(d, SETTINGS_FILE), 'utf8')).toBe(before);
    const r = (await call(CHANNELS.settingsUpdate, { meshTiled: { overlap: 2.5 } })) as { ok: true; value: { settings: { meshTiled: unknown } } };
    expect(r.value.settings.meshTiled).toEqual({ ...DEF, overlap: 2.5 });
    expect(new SettingsStore(d).settings.meshTiled).toEqual({ ...DEF, overlap: 2.5 });
  });
});

describe('UT-2247 設定の bim は既定 0.15・0.2、範囲 0.01〜1.0 の 0.01 刻みで、範囲の外の更新は invalidArgument', () => {
  const DEF = { wallThickness: 0.15, slabThickness: 0.2, objects: BIM_OBJECTS_DEFAULTS };

  it('UT-2247 a bim キーが無ければ既定', () => {
    expect(new SettingsStore(withFile({ version: 1 })).settings.bim).toEqual(DEF);
  });

  it('UT-2247 b 範囲の外の値(1.5)はその項目だけ既定で、他のキーは保つ', () => {
    const s = new SettingsStore(withFile({ version: 1, pointSize: 3, bim: { wallThickness: 1.5, slabThickness: 0.3 } })).settings;
    expect(s.bim).toEqual({ wallThickness: 0.15, slabThickness: 0.3, objects: BIM_OBJECTS_DEFAULTS });
    expect(s.pointSize).toBe(3);
  });

  it('UT-2247 c settings:update の 0.01・1.0 は保存し、0.009・1.01・0.015 は invalidArgument で保存しない', async () => {
    const d = tmp();
    const m = makeBackend(d);
    m.settings.patch({ pointSize: 3 });
    const { call } = ipcOver(m);
    for (const bad of [0.009, 1.01, 0.015]) {
      const before = readFileSync(join(d, SETTINGS_FILE), 'utf8');
      expect(await call(CHANNELS.settingsUpdate, { bim: { wallThickness: bad } }), String(bad)).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
      expect(readFileSync(join(d, SETTINGS_FILE), 'utf8')).toBe(before);
    }
    const r = (await call(CHANNELS.settingsUpdate, { bim: { wallThickness: 0.01, slabThickness: 1.0 } })) as { ok: true; value: { settings: { bim: unknown } } };
    expect(r.value.settings.bim).toEqual({ wallThickness: 0.01, slabThickness: 1.0, objects: BIM_OBJECTS_DEFAULTS });
    expect(new SettingsStore(d).settings.bim).toEqual({ wallThickness: 0.01, slabThickness: 1.0, objects: BIM_OBJECTS_DEFAULTS });
    expect(await call(CHANNELS.settingsUpdate, { bim: { other: 0.1 } })).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
  });
});

describe('UT-2651 設定の bim.objects は既定を補い、外れた項目は項目ごとに既定へ、組の規則が外れれば全部を既定へ戻す', () => {
  it('UT-2651 a objects の無い settings.json は全部既定', () => {
    expect(new SettingsStore(withFile({ version: 1, bim: { wallThickness: 0.2 } })).settings.bim.objects).toEqual(BIM_OBJECTS_DEFAULTS);
  });
  it('UT-2651 b ボクセルだけ 0.5(範囲の外)はボクセルだけ既定', () => {
    const s = new SettingsStore(withFile({ version: 1, bim: { objects: { ...BIM_OBJECTS_DEFAULTS, voxel: 0.5, contactPoints: 70 } } })).settings;
    expect(s.bim.objects).toEqual({ ...BIM_OBJECTS_DEFAULTS, contactPoints: 70 });
  });
  it('UT-2651 c 接触の距離 0.02・壁の閾値 0.03(組の外れ)は objects の全部が既定で、wallThickness は保つ', () => {
    const s = new SettingsStore(withFile({ version: 1, bim: { wallThickness: 0.3, objects: { ...BIM_OBJECTS_DEFAULTS, contactDistance: 0.02, explainWall: 0.03, contactPoints: 70 } } })).settings;
    expect(s.bim.objects).toEqual(BIM_OBJECTS_DEFAULTS);
    expect(s.bim.wallThickness).toBe(0.3);
  });
  it('UT-2651 d 接触の距離だけ 0.03 の更新は今の値に当てた組で invalidArgument で保存しない。e ボクセル 0.08 は保存する', async () => {
    const d = tmp();
    const m = makeBackend(d);
    m.settings.patch({ pointSize: 3 });
    const { call } = ipcOver(m);
    const before = readFileSync(join(d, SETTINGS_FILE), 'utf8');
    expect(await call(CHANNELS.settingsUpdate, { bim: { objects: { contactDistance: 0.03 } } })).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(readFileSync(join(d, SETTINGS_FILE), 'utf8')).toBe(before);
    const r = (await call(CHANNELS.settingsUpdate, { bim: { objects: { voxel: 0.08 } } })) as { ok: true; value: { settings: { bim: { objects: unknown } } } };
    expect(r.value.settings.bim.objects).toEqual({ ...BIM_OBJECTS_DEFAULTS, voxel: 0.08 });
    expect(new SettingsStore(d).settings.bim.objects).toEqual({ ...BIM_OBJECTS_DEFAULTS, voxel: 0.08 });
    expect(new SettingsStore(d).settings.bim.wallThickness).toBe(0.15);
  });
});

describe('UT-1074 設定の pointSizeMode・attenuatedPointSize・background を検証し、無い値は減衰・0.7・黒で読む', () => {
  const write = (d: string, v: Record<string, unknown>): void => writeFileSync(join(d, SETTINGS_FILE), JSON.stringify({ version: 1, ...v }));
  const pick = (s: SettingsStore) => ({ m: s.settings.pointSizeMode, a: s.settings.attenuatedPointSize, b: s.settings.background });
  it('a. 無い b. 値を持つ c. 範囲の外', () => {
    const d = tmp();
    write(d, {});
    expect(pick(new SettingsStore(d))).toEqual({ m: 'attenuated', a: 0.7, b: '#000000' });
    write(d, { pointSizeMode: 'fixed', attenuatedPointSize: 0.35, background: '#20a0ff' });
    const s = new SettingsStore(d);
    expect(pick(s)).toEqual({ m: 'fixed', a: 0.35, b: '#20a0ff' });
    s.patch({ pointSize: 3 });
    expect(pick(new SettingsStore(d))).toEqual({ m: 'fixed', a: 0.35, b: '#20a0ff' });
    for (const bad of [{ pointSizeMode: 'x' }, { attenuatedPointSize: 0 }, { attenuatedPointSize: 1.5 }, { attenuatedPointSize: 0.333 }, { background: 'red' }, { background: '#FFF' }]) {
      write(d, bad);
      expect(pick(new SettingsStore(d)), JSON.stringify(bad)).toEqual({ m: 'attenuated', a: 0.7, b: '#000000' });
    }
  });
  it('d. settings:update の patch', async () => {
    const { parseSettingsPatch } = await import('../../src/shared/bridge-api.ts');
    expect(parseSettingsPatch({ pointSizeMode: 'fixed', attenuatedPointSize: 0.35, background: '#20a0ff' })).toEqual({ pointSizeMode: 'fixed', attenuatedPointSize: 0.35, background: '#20a0ff' });
    expect(parseSettingsPatch({ attenuatedPointSize: 0.01 })).toEqual({ attenuatedPointSize: 0.01 });
    expect(parseSettingsPatch({ attenuatedPointSize: 1 })).toEqual({ attenuatedPointSize: 1 });
    for (const bad of [{ pointSizeMode: 'x' }, { attenuatedPointSize: 0 }, { attenuatedPointSize: 1.5 }, { attenuatedPointSize: 0.333 }, { background: 'red' }, { background: '#FFF' }]) expect(parseSettingsPatch(bad), JSON.stringify(bad)).toBeNull();
    const d = tmp();
    const s = new SettingsStore(d);
    expect(s.patch({ pointSizeMode: 'fixed', background: '#ffffff' }).settings).toMatchObject({ pointSizeMode: 'fixed', background: '#ffffff', attenuatedPointSize: 0.7 });
  });
});

describe('UT-4337 設定の markerOcclusion は真のときだけ真で読み、settings:update は真偽値だけを受けて残す', () => {
  const write = (d: string, v: Record<string, unknown>): void => writeFileSync(join(d, SETTINGS_FILE), JSON.stringify({ version: 1, ...v }));
  it('a 無い・真・真偽値でない b patch と保存', async () => {
    const d = tmp();
    write(d, {});
    expect(new SettingsStore(d).settings.markerOcclusion).toBe(false);
    write(d, { markerOcclusion: true });
    expect(new SettingsStore(d).settings.markerOcclusion).toBe(true);
    write(d, { markerOcclusion: 'yes' });
    expect(new SettingsStore(d).settings.markerOcclusion).toBe(false);
    const { parseSettingsPatch } = await import('../../src/shared/bridge-api.ts');
    expect(parseSettingsPatch({ markerOcclusion: true })).toEqual({ markerOcclusion: true });
    expect(parseSettingsPatch({ markerOcclusion: 1 })).toBeNull();
    write(d, {});
    const s = new SettingsStore(d);
    expect(s.patch({ markerOcclusion: true }).settings.markerOcclusion).toBe(true);
    expect(new SettingsStore(d).settings.markerOcclusion).toBe(true);
    expect(s.patch({ pointSize: 3 }).settings.markerOcclusion).toBe(true);
  });
});

describe('UT-6506 normalizeSettings は center を読み、centerDefault を差し替えられ、parseSettingsPatch は center を丸ごと確かめて置き換える', () => {
  const write = (d: string, v: Record<string, unknown>): void => writeFileSync(join(d, SETTINGS_FILE), JSON.stringify({ version: 1, ...v }));
  it('UT-6506 a center の無い設定は既定、centerDefault を渡すとその値', () => {
    expect(normalizeSettings({}).center).toEqual(DEFAULT_CENTER_LAYOUT);
    expect(normalizeSettings({}, new Set(), LEGACY_CENTER_LAYOUT).center).toEqual(LEGACY_CENTER_LAYOUT);
    expect(DEFAULT_SETTINGS.center).toBe(DEFAULT_CENTER_LAYOUT);
  });
  it('UT-6506 b 壊れた center は壊れた項目だけが既定', () => {
    const broken = { ...DEFAULT_CENTER_LAYOUT, ratio: 'x', top: { ...DEFAULT_CENTER_LAYOUT.top, split: true }, bottom: { ...DEFAULT_CENTER_LAYOUT.bottom, right: { kind: 'bogus', facing: 'west' } } };
    const c = normalizeSettings({ center: broken }).center;
    expect(c.ratio).toBe(DEFAULT_CENTER_LAYOUT.ratio);
    expect(c.top.split).toBe(true);
    expect(c.bottom.right).toEqual({ ...DEFAULT_CENTER_LAYOUT.bottom.right, facing: 'west' });
    expect(c.bottom.left).toEqual(DEFAULT_CENTER_LAYOUT.bottom.left);
  });
  it('UT-6506 c 正しい変更は受けて保存の後に読み直しても同じ、map が 2 つの変更は null', () => {
    const next: CenterLayout = { ...DEFAULT_CENTER_LAYOUT, ratio: 0.4, bottom: { ...DEFAULT_CENTER_LAYOUT.bottom, split: false } };
    expect(parseSettingsPatch({ center: next })).toEqual({ center: next });
    const twoMaps = { ...DEFAULT_CENTER_LAYOUT, top: { ...DEFAULT_CENTER_LAYOUT.top, right: { kind: 'map', facing: 'north', crop: 'linked' } } };
    expect(parseSettingsPatch({ center: twoMaps })).toBeNull();
    expect(parseSettingsPatch({ center: next, pointSize: 99 })).toBeNull();
    const d = tmp();
    write(d, {});
    const s = new SettingsStore(d);
    expect(s.patch({ center: next }).settings.center).toEqual(next);
    expect(new SettingsStore(d).settings.center).toEqual(next);
    expect(s.patch({ pointSize: 3 }).settings.center).toEqual(next);
  });
  it('UT-6506 d ファイルの無い起動・読めないファイルの center は centerDefault', () => {
    expect(new SettingsStore(tmp(), { centerDefault: LEGACY_CENTER_LAYOUT }).settings.center).toEqual(LEGACY_CENTER_LAYOUT);
    expect(new SettingsStore(tmp()).settings.center).toEqual(DEFAULT_CENTER_LAYOUT);
    const broken = withFile('{not json');
    const s = new SettingsStore(broken, { centerDefault: LEGACY_CENTER_LAYOUT });
    expect(s.loadFailed).toBe(true);
    expect(s.settings.center).toEqual(LEGACY_CENTER_LAYOUT);
    const d = tmp();
    write(d, { theme: 'dark' });
    expect(new SettingsStore(d, { centerDefault: LEGACY_CENTER_LAYOUT }).settings.center).toEqual(LEGACY_CENTER_LAYOUT);
  });
});

describe('UT-6522 settings:update の paneCrop を paneCrops に保存し、読み直しても同じで、インスタンスの削除で消える(§58.15)', () => {
  it('UT-6522 a bottom-right の箱を保存して開き直すと同じ箱、消すと無い', () => {
    const d = withFile({ version: 1, instances: [INST_A] });
    const r = new SettingsStore(d).patch({ paneCrop: { instanceId: 'A', siteId: 1, pane: 'bottom-right', box: BOX } });
    expect(r.saved).toBe(true);
    expect(r.settings.paneCrops).toEqual([{ instanceId: 'A', siteId: 1, pane: 'bottom-right', box: BOX }]);
    const again = new SettingsStore(d);
    expect(again.settings.paneCrops).toEqual([{ instanceId: 'A', siteId: 1, pane: 'bottom-right', box: BOX }]);
    expect(again.settings.crops).toEqual([]);
    again.patch({ paneCrop: { instanceId: 'A', siteId: 1, pane: 'bottom-right', box: null } });
    expect(new SettingsStore(d).settings.paneCrops).toEqual([]);
    // 壊れた行と知らないインスタンスの行は読みで捨てる
    const loaded = new SettingsStore(withFile({ version: 1, instances: [INST_A], paneCrops: [{ instanceId: 'B', siteId: 1, pane: 'top-right', box: BOX }, { instanceId: 'A', siteId: 1, pane: 'x', box: BOX }, 'x'] }));
    expect(loaded.settings.paneCrops).toEqual([]);
    expect(normalizeSettings({}).paneCrops).toEqual([]);
  });
  it('UT-6522 b 検証は位置の無い paneCrop を拒み、未登録のインスタンスは invalidArgument、インスタンスの削除でその行を消す', async () => {
    expect(parseSettingsPatch({ paneCrop: { instanceId: 'A', siteId: 1, box: BOX } })).toBeNull();
    expect(parseSettingsPatch({ paneCrop: { instanceId: 'A', siteId: 1, pane: 'top-right', box: BOX } })).toEqual({ paneCrop: { instanceId: 'A', siteId: 1, pane: 'top-right', box: BOX } });
    const m = makeBackend(tmp());
    const a = m.b.instancesAdd('https://a.example', 'A');
    const b = m.b.instancesAdd('https://b.example', 'B');
    const { call } = ipcOver(m);
    expect(await call(CHANNELS.settingsUpdate, { paneCrop: { instanceId: 'nope', siteId: 1, pane: 'top-right', box: BOX } })).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    for (const instanceId of [a.id, b.id]) expect(await call(CHANNELS.settingsUpdate, { paneCrop: { instanceId, siteId: 1, pane: 'bottom-right', box: BOX } })).toMatchObject({ ok: true });
    m.b.instancesRemove(a.id);
    const left = [{ instanceId: b.id, siteId: 1, pane: 'bottom-right', box: BOX }];
    expect(m.settings.settings.paneCrops).toEqual(left);
    expect(new SettingsStore(m.dir).settings.paneCrops).toEqual(left);
  });
});

describe('UT-7041 簡易物理の設定は modelPhysics を部分で合わせ、physicsVoxel で 1 組の行を差し替え、範囲の外は invalidArgument(詳細設計 §65.12.4)', () => {
  it('a・b. clearance だけが替わり、physicsVoxels に 1 行', () => {
    const d = withFile({ version: 1, instances: [INST_A] });
    const s = new SettingsStore(d);
    s.patch({ modelPhysics: { clearance: 0.03 } });
    expect(fileOf(d)['modelPhysics']).toEqual({ ...DEFAULT_MODEL_PHYSICS, clearance: 0.03 });
    s.patch({ physicsVoxel: { instanceId: 'A', siteId: 1, voxel: 0.02 } });
    expect(fileOf(d)['physicsVoxels']).toEqual([{ instanceId: 'A', siteId: 1, voxel: 0.02 }]);
  });
  it('c. 範囲の外は invalidArgument でファイルが変わらない', async () => {
    const m = makeBackend(tmp());
    const a = m.b.instancesAdd('https://a.example', 'A');
    const { call } = ipcOver(m);
    const before = readFileSync(join(m.dir, SETTINGS_FILE), 'utf8');
    expect(await call(CHANNELS.settingsUpdate, { modelPhysics: { stepHeight: 0.6 } })).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(await call(CHANNELS.settingsUpdate, { physicsVoxel: { instanceId: a.id, siteId: 1, voxel: 0.25 } })).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(await call(CHANNELS.settingsUpdate, { physicsVoxel: { instanceId: 'nope', siteId: 1, voxel: 0.02 } })).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(readFileSync(join(m.dir, SETTINGS_FILE), 'utf8')).toBe(before);
  });
  it('d. 範囲の外を書いたファイルはその項目を既定で読む', () => {
    const s = new SettingsStore(withFile({ version: 1, instances: [INST_A], modelPhysics: { clearance: 5, slide: false }, physicsVoxels: [{ instanceId: 'A', siteId: 1, voxel: 9 }] }));
    expect(s.settings.modelPhysics).toEqual({ ...DEFAULT_MODEL_PHYSICS, slide: false });
    expect(s.settings.physicsVoxels).toEqual([]);
  });
  it('e. インスタンスを消すと physicsVoxels から行が消える', () => {
    const d = withFile({ version: 1, instances: [INST_A], physicsVoxels: [{ instanceId: 'A', siteId: 1, voxel: 0.02 }] });
    const s = new SettingsStore(d);
    expect(s.settings.physicsVoxels).toHaveLength(1);
    s.setInstances([]);
    expect(s.settings.physicsVoxels).toEqual([]);
    expect(fileOf(d)['physicsVoxels']).toEqual([]);
  });
});

describe('UT-7430 設定の cropGizmo は既定が偽で真のときだけ真で読み、settings:update で書いて残し、レンダラの写しも同じに当てる', () => {
  const write = (d: string, v: Record<string, unknown>): void => writeFileSync(join(d, SETTINGS_FILE), JSON.stringify({ version: 1, ...v }));
  it('a 無い・真・真偽値でない b patch と保存 c mergeSettings', async () => {
    const d = tmp();
    write(d, {});
    expect(new SettingsStore(d).settings.cropGizmo).toBe(false);
    write(d, { cropGizmo: true });
    expect(new SettingsStore(d).settings.cropGizmo).toBe(true);
    write(d, { cropGizmo: 'yes' });
    expect(new SettingsStore(d).settings.cropGizmo).toBe(false);
    write(d, {});
    const s = new SettingsStore(d);
    expect(s.patch({ cropGizmo: true }).settings.cropGizmo).toBe(true);
    expect(new SettingsStore(d).settings.cropGizmo).toBe(true);
    expect(s.patch({ pointSize: 3 }).settings.cropGizmo).toBe(true);
    expect(s.patch({ cropGizmo: false }).settings.cropGizmo).toBe(false);
    const { mergeSettings } = await import('../../src/renderer/services/settings.service.ts');
    const { DEFAULT_SETTINGS } = await import('../../src/shared/bridge-api.ts');
    expect(DEFAULT_SETTINGS.cropGizmo).toBe(false);
    expect(mergeSettings(DEFAULT_SETTINGS, { cropGizmo: true }).cropGizmo).toBe(true);
    expect(mergeSettings({ ...DEFAULT_SETTINGS, cropGizmo: true }, { pointSize: 3 }).cropGizmo).toBe(true);
  });
});

describe('UT-7331 パノラマの画質調整の設定は panoAdjust を部分で合わせて保存し、範囲の外は invalidArgument、壊れた値は項目ごとに既定で読む(詳細設計 §68.3)', () => {
  it('a. 部分の値は項目ごとに重ねて保存する', () => {
    const d = withFile({ version: 1, instances: [INST_A] });
    const s = new SettingsStore(d);
    s.patch({ panoAdjust: { enabled: true } });
    s.patch({ panoAdjust: { values: { gamma: 1.5, wb: 1 }, preset: 'text' } });
    expect(fileOf(d)['panoAdjust']).toEqual({ enabled: true, values: { ...NEUTRAL, gamma: 1.5, wb: 1 }, preset: 'text' });
    s.patch({ panoAdjust: { values: { denoise: 0.3 }, preset: null } });
    expect(new SettingsStore(d).settings.panoAdjust).toEqual({ enabled: true, values: { ...NEUTRAL, gamma: 1.5, wb: 1, denoise: 0.3 }, preset: null });
  });
  it('b. 範囲の外・知らない項目は invalidArgument でファイルが変わらない', async () => {
    const m = makeBackend(tmp());
    m.b.instancesAdd('https://a.example', 'A');
    const { call } = ipcOver(m);
    const before = readFileSync(join(m.dir, SETTINGS_FILE), 'utf8');
    expect(await call(CHANNELS.settingsUpdate, { panoAdjust: { values: { gamma: 3 } } })).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(await call(CHANNELS.settingsUpdate, { panoAdjust: { on: true } })).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(await call(CHANNELS.settingsUpdate, { panoAdjust: { preset: 'night' } })).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(readFileSync(join(m.dir, SETTINGS_FILE), 'utf8')).toBe(before);
    expect(parseSettingsPatch({ panoAdjust: { enabled: false, values: { sharpen: 2 } } })).toEqual({ panoAdjust: { enabled: false, values: { sharpen: 2 } } });
  });
  it('c. 前の版のファイルは既定、範囲の外の項目は既定で読む', () => {
    expect(new SettingsStore(withFile({ version: 1, instances: [INST_A] })).settings.panoAdjust).toEqual(DEFAULT_PANO_ADJUST);
    const s = new SettingsStore(withFile({ version: 1, instances: [INST_A], panoAdjust: { enabled: true, values: { gamma: 9, sharpen: 1 }, preset: 'clean' } }));
    expect(s.settings.panoAdjust).toEqual({ enabled: true, values: { ...NEUTRAL, sharpen: 1 }, preset: 'clean' });
    expect(normalizeSettings({ panoAdjust: 'x' }).panoAdjust).toEqual(DEFAULT_PANO_ADJUST);
  });
});

describe('UT-7073 SettingsStore.patch の physicsVoxel は方式を行に書き、不正な方式は invalidArgument で書かず、ファイルの行の不正な方式は points として読む(詳細設計 §65.2.1・§65.12.4)', () => {
  it('a. mode bitmap の patch で行の mode が bitmap', async () => {
    const m = makeBackend(tmp());
    const a = m.b.instancesAdd('https://a.example', 'A');
    const { call } = ipcOver(m);
    const r = (await call(CHANNELS.settingsUpdate, { physicsVoxel: { instanceId: a.id, siteId: 1, voxel: 0.02, mode: 'bitmap' } })) as { ok: boolean };
    expect(r.ok).toBe(true);
    expect(fileOf(m.dir)['physicsVoxels']).toEqual([{ instanceId: a.id, siteId: 1, voxel: 0.02, mode: 'bitmap' }]);
  });
  it('b. mode x の patch は invalidArgument でファイルが変わらない', async () => {
    const m = makeBackend(tmp());
    const a = m.b.instancesAdd('https://a.example', 'A');
    const { call } = ipcOver(m);
    const before = readFileSync(join(m.dir, SETTINGS_FILE), 'utf8');
    expect(await call(CHANNELS.settingsUpdate, { physicsVoxel: { instanceId: a.id, siteId: 1, voxel: 0.02, mode: 'x' } })).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(readFileSync(join(m.dir, SETTINGS_FILE), 'utf8')).toBe(before);
  });
  it('c. 行の mode が x のファイルは方式 points・v は書いた値で読む', () => {
    const s = new SettingsStore(withFile({ version: 1, instances: [INST_A], physicsVoxels: [{ instanceId: 'A', siteId: 1, voxel: 0.03, mode: 'x' }] }));
    expect(s.settings.physicsVoxels).toEqual([{ instanceId: 'A', siteId: 1, voxel: 0.03 }]);
    expect(findPhysicsMode(s.settings.physicsVoxels, 'A', 1)).toBe('points');
    expect(findPhysicsVoxel(s.settings.physicsVoxels, 'A', 1)).toBe(0.03);
  });
});

describe('UT-8637 SettingsStore は版の無い立体を読み替えた値で持って読んだだけでは書かず、設定を書いた時に全部の組の立体を version 2 で書く(詳細設計 §62.25.3)', () => {
  const legacyRect = { id: 'r', name: '矩形', shape: 'rect', vertices: [[9, 19], [11, 19], [11, 21], [9, 21]], bottom: 3, top: 5, enabled: true };
  const legacyPoly = { id: 'p', name: '多角形', shape: 'polygon', vertices: [[100, 200], [104, 200], [104, 201], [101, 201], [101, 203], [100, 203]], bottom: 1, top: 3, enabled: false };
  const v2 = { id: 'v', name: '版2', version: 2, origin: [1, 2, 3], orientationDeg: [0, 0, 30], shape: 'rect', vertices: [[-1, -1], [1, -1], [1, 1], [-1, 1]], bottom: 0, top: 1, enabled: true };
  const instances = [
    { id: 'A', url: 'https://a.example', name: 'A' },
    { id: 'B', url: 'https://b.example', name: 'B' },
  ];
  const seed = () =>
    withFile({
      version: SETTINGS_VERSION,
      instances,
      hideVolumes: [
        { instanceId: 'A', siteId: 1, volumes: [legacyRect, legacyPoly] },
        { instanceId: 'B', siteId: 2, volumes: [v2] },
      ],
    });
  const expected = [
    { instanceId: 'A', siteId: 1, volumes: [{ ...legacyRect, version: 2, origin: [10, 20, 3], orientationDeg: [0, 0, 0], vertices: [[-1, -1], [1, -1], [1, 1], [-1, 1]], bottom: 0, top: 2 }, { ...legacyPoly, version: 2, origin: [101.5, 201, 1], orientationDeg: [0, 0, 0], vertices: legacyPoly.vertices.map(([x, y]) => [x! - 101.5, y! - 201]), bottom: 0, top: 2 }] },
    { instanceId: 'B', siteId: 2, volumes: [v2] },
  ];
  it('a・b. 読んだ値は版 2 で、ファイルは書かない', () => {
    const d = seed();
    const before = readFileSync(join(d, SETTINGS_FILE));
    const s = new SettingsStore(d);
    expect(s.settings.hideVolumes).toEqual(expected);
    for (const row of s.settings.hideVolumes) for (const v of row.volumes) expect(v.version).toBe(2);
    expect(readFileSync(join(d, SETTINGS_FILE)).equals(before)).toBe(true);
  });
  it('c. 立体と関係ない設定を書くと全部の組の立体が version 2 になり、ファイルの版は SETTINGS_VERSION', () => {
    const d = seed();
    new SettingsStore(d).patch({ pointSize: 3 });
    const f = fileOf(d);
    expect(f['hideVolumes']).toEqual(expected);
    expect(f['version']).toBe(SETTINGS_VERSION);
  });
  it('d. 片方の組へ当てても両方の組が version 2', () => {
    const d = seed();
    new SettingsStore(d).patch({ hideVolume: { instanceId: 'B', siteId: 2, volumes: [{ ...v2, name: '改' } as never] } });
    const rows = fileOf(d)['hideVolumes'] as { volumes: { version: number }[] }[];
    expect(rows.flatMap((r) => r.volumes.map((v) => v.version))).toEqual([2, 2, 2]);
  });
  it('e. 版の無い立体を含む hideVolume を parseSettingsPatch は拒む', () => {
    expect(parseSettingsPatch({ hideVolume: { instanceId: 'A', siteId: 1, volumes: [legacyRect] } })).toBeNull();
  });
});

describe('UT-9102 計測の単位系を読み書きし、知らない値・無い値はメートル法で読む', () => {
  it.each([
    [undefined, 'metric'],
    ['imperial', 'imperial'],
    ['metric', 'metric'],
    ['feet', 'metric'],
    [1, 'metric'],
  ] as const)('読んだ measureUnits %s は %s', (value, expected) => {
    const s = new SettingsStore(withFile({ version: 1, ...(value === undefined ? {} : { measureUnits: value }) }));
    expect(s.settings.measureUnits).toBe(expected);
    expect(s.loadFailed).toBe(false);
  });

  it('settings:update で書いてファイルに残し、知らない値は拒んで書かない', async () => {
    const d = tmp();
    const m = makeBackend(d);
    const { call } = ipcOver(m);
    const r = (await call(CHANNELS.settingsUpdate, { measureUnits: 'imperial' })) as { ok: true; value: { settings: { measureUnits: string; measureDigits: unknown } } };
    expect(r.value.settings.measureUnits).toBe('imperial');
    expect(r.value.settings.measureDigits).toEqual({ length: 3, area: 2, angle: 1 });
    expect(fileOf(d)['measureUnits']).toBe('imperial');
    const before = readFileSync(join(d, SETTINGS_FILE), 'utf8');
    expect(await call(CHANNELS.settingsUpdate, { measureUnits: 'ft' })).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(readFileSync(join(d, SETTINGS_FILE), 'utf8')).toBe(before);
    expect(new SettingsStore(d).settings.measureUnits).toBe('imperial');
  });
});

describe('UT-9224 計測の座標系を読み書きし、知らない値・無い値はサイト座標で読む', () => {
  it.each([
    [undefined, 'site'],
    ['geo', 'geo'],
    ['site', 'site'],
    ['wgs84', 'site'],
    [1, 'site'],
  ] as const)('読んだ measureCoords %s は %s', (value, expected) => {
    const s = new SettingsStore(withFile({ version: 1, ...(value === undefined ? {} : { measureCoords: value }) }));
    expect(s.settings.measureCoords).toBe(expected);
    expect(s.loadFailed).toBe(false);
  });

  it('settings:update で書いてファイルに残し、知らない値は拒んで書かない', async () => {
    const d = tmp();
    const m = makeBackend(d);
    const { call } = ipcOver(m);
    const r = (await call(CHANNELS.settingsUpdate, { measureCoords: 'geo' })) as { ok: true; value: { settings: { measureCoords: string; measureUnits: string } } };
    expect(r.value.settings.measureCoords).toBe('geo');
    expect(r.value.settings.measureUnits).toBe('metric');
    expect(fileOf(d)['measureCoords']).toBe('geo');
    const before = readFileSync(join(d, SETTINGS_FILE), 'utf8');
    expect(await call(CHANNELS.settingsUpdate, { measureCoords: 'latlon' })).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(readFileSync(join(d, SETTINGS_FILE), 'utf8')).toBe(before);
    expect(new SettingsStore(d).settings.measureCoords).toBe('geo');
  });
});

describe('UT-9300 bundles は保存して読み直せ、形の違う行・相対パスの行は読み飛ばす(詳細設計 §72.6.2)', () => {
  it('読み書き', () => {
    const d = tmp();
    const s = new SettingsStore(d);
    expect(s.bundles).toEqual([]);
    const rows = [{ id: 'b1', path: join(d, 'a.bundle'), name: 'a' }, { id: 'b2', path: join(d, 'b.zip'), name: 'b' }];
    s.setBundles(rows);
    expect(s.bundles).toEqual(rows);
    expect(fileOf(d)['bundles']).toEqual(rows);
    expect(new SettingsStore(d).bundles).toEqual(rows);
    // 最後の行を消せば項目ごと書かない。
    s.setBundles([]);
    expect(fileOf(d)['bundles']).toBeUndefined();
    expect(new SettingsStore(d).bundles).toEqual([]);
  });

  it('読み飛ばす行', () => {
    const d = tmp();
    const good = { id: 'b1', path: join(d, 'a.bundle'), name: 'a' };
    const s = new SettingsStore(withFile({
      version: 1,
      bundles: [good, { id: '', path: join(d, 'x.bundle'), name: 'x' }, { id: 'b3', path: 'rel/x.bundle', name: 'x' }, { id: 'b4', path: join(d, 'y.bundle') }, { id: 5, path: join(d, 'y.bundle'), name: 'y' }, null, 'b6', { ...good, path: join(d, 'dup.bundle') }],
    }));
    expect(s.bundles).toEqual([good]);
    expect(s.loadFailed).toBe(false);
    expect(new SettingsStore(withFile({ version: 1, bundles: { a: 1 } })).bundles).toEqual([]);
  });
});

describe('UT-9301 setInstances は一覧に無い IVION のインスタンスのクロップを落とし、bundle の鍵のクロップを残す(詳細設計 §72.6.2)', () => {
  it('落とす行と残す行。読み直しても bundle の鍵の行は残る', () => {
    const key = bundleRecordKey('serial-1');
    const d = withFile({ version: 1, instances: [INST_A, { id: 'B', url: 'https://b.example', name: 'B' }], crops: [{ instanceId: 'A', siteId: 1, box: BOX }, { instanceId: 'B', siteId: 1, box: BOX }, { instanceId: key, siteId: 1, box: BOX }] });
    const s = new SettingsStore(d);
    expect(s.settings.crops.map((r) => r.instanceId)).toEqual(['A', 'B', key]);
    s.setInstances([INST_A]);
    expect(s.settings.crops.map((r) => r.instanceId)).toEqual(['A', key]);
    expect(new SettingsStore(d).settings.crops.map((r) => r.instanceId)).toEqual(['A', key]);
    // bundle の鍵の形でない知らない ID は読むときに落ちる。
    const other = new SettingsStore(withFile({ version: 1, instances: [], crops: [{ instanceId: 'bundle-x', siteId: 1, box: BOX }] }));
    expect(other.settings.crops).toEqual([]);
  });
});

describe('UT-9767 設定の cloudOverlap は既定が真で、真偽値でなければ既定で読み(書き戻さない)、settings:update の真偽値でない値は拒む(詳細設計 §74.3.3)', () => {
  const write = (d: string, v: Record<string, unknown>): void => writeFileSync(join(d, SETTINGS_FILE), JSON.stringify({ version: 1, ...v }));
  it('a 無い・偽・"yes" b patch と保存 c parseSettingsPatch と mergeSettings', async () => {
    const d = tmp();
    write(d, {});
    expect(new SettingsStore(d).settings.cloudOverlap).toBe(true);
    write(d, { cloudOverlap: false });
    expect(new SettingsStore(d).settings.cloudOverlap).toBe(false);
    write(d, { cloudOverlap: 'yes' });
    expect(new SettingsStore(d).settings.cloudOverlap).toBe(true);
    // 読むだけでは書き戻さない。
    expect(fileOf(d)['cloudOverlap']).toBe('yes');
    write(d, {});
    const s = new SettingsStore(d);
    expect(s.patch({ cloudOverlap: false }).settings.cloudOverlap).toBe(false);
    expect(new SettingsStore(d).settings.cloudOverlap).toBe(false);
    expect(s.patch({ pointSize: 3 }).settings.cloudOverlap).toBe(false);
    expect(s.patch({ cloudOverlap: true }).settings.cloudOverlap).toBe(true);
    expect(parseSettingsPatch({ cloudOverlap: false })).toEqual({ cloudOverlap: false });
    expect(parseSettingsPatch({ cloudOverlap: 1 })).toBeNull();
    expect(parseSettingsPatch({ cloudOverlap: null })).toBeNull();
    const { mergeSettings } = await import('../../src/renderer/services/settings.service.ts');
    const { CLOUD_OVERLAP_DEFAULT } = await import('../../src/shared/bridge-api.ts');
    expect(CLOUD_OVERLAP_DEFAULT).toBe(true);
    expect(DEFAULT_SETTINGS.cloudOverlap).toBe(true);
    expect(mergeSettings(DEFAULT_SETTINGS, { cloudOverlap: false }).cloudOverlap).toBe(false);
    expect(mergeSettings({ ...DEFAULT_SETTINGS, cloudOverlap: false }, { pointSize: 3 }).cloudOverlap).toBe(false);
  });

  it('d settings:update の IPC は cloudOverlap: 1 を invalidArgument で拒んで書かない', async () => {
    const d = tmp();
    write(d, {});
    const m = makeBackend(d);
    const { ipcMain, routes } = fakeIpcMain();
    const mainFrame = { url: 'app://site-vantage/index.html' };
    const contents = { mainFrame } as unknown as WebContents;
    registerIpc(ipcMain, () => contents, m.b);
    const call = (...a: unknown[]) => routes.get(CHANNELS.settingsUpdate)!({ sender: contents, senderFrame: mainFrame } as unknown as IpcMainInvokeEvent, ...a);
    expect(await call({ cloudOverlap: 1 })).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(fileOf(d)['cloudOverlap']).toBeUndefined();
    expect(await call({ cloudOverlap: false })).toMatchObject({ ok: true });
    expect(fileOf(d)['cloudOverlap']).toBe(false);
  });
});
