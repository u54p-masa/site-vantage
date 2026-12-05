// ipc.ts の受け口と Backend(詳細設計 §3.2・§4.2・§5.4)。
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { IpcMainInvokeEvent, WebContents } from 'electron';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { apiKey, cloudKey, panoKey } from '../../src/main/cache/cache-key.ts';
import type { CacheServiceDeps } from '../../src/main/cache/cache-service.ts';
import { LEDGER_FILE, newPin, type PinRecord, serializeLedger } from '../../src/main/cache/pin-ledger.ts';
import { VolumeStore } from '../../src/main/volume-store.ts';
import { MeasureStore } from '../../src/main/measure-store.ts';
import type { PinJobContext } from '../../src/main/cache/pin-job.ts';
import { SettingsStore } from '../../src/main/settings-store.ts';
import type { PinState } from '../../src/shared/cache-api.ts';
import { Backend, isTrustedSender, registerIpc, type IpcHandlers } from '../../src/main/ipc.ts';
import { registerMaskIpc } from '../../src/main/mask/mask-backend.ts';
import { registerMaskServiceIpc } from '../../src/main/mask/service-backend.ts';
import { registerOverlapIpc } from '../../src/main/bundle/overlap-backend.ts';
import { IvionError } from '../../src/main/ivion-client.ts';
import { StorageError } from '../../src/main/model3d/storage-provider.ts';
import { APP_BG } from '../../src/main/window.ts';
import { CHANNELS, IVION_CAPABILITIES } from '../../src/shared/bridge-api.ts';
import { POI_CHANNELS } from '../../src/shared/poi-api.ts';
import { MARK, NODE_COMPRESSED, NODE_PLAIN, leakedMarks, loggedIn as loggedInHarness, makeBackend, secretRoutes, settle } from './backend-harness.ts';
import { bootMain, fakeIpcMain, fakeSafeStorage } from './fake-electron.ts';
import { POI_MARK, POI_ROWS, backendFixture, poiRoutes } from './site-fixture.ts';
import type { PoiList } from '../../src/shared/bridge-api.ts';
import { useTmp } from './helpers.ts';
import { validVolumeSave, volumeRecordInput } from '../shared/volume-fixtures.ts';
import { json, type Route } from './ivion-fake.ts';

const tmp = useTmp();
beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => undefined));
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const mainFrame = { url: 'app://site-vantage/index.html' };
const appContents = { mainFrame } as unknown as WebContents;
const event = (over: Partial<{ sender: unknown; senderFrame: unknown }> = {}) => ({ sender: appContents, senderFrame: mainFrame, ...over }) as unknown as IpcMainInvokeEvent;

describe('isTrustedSender', () => {
  it('UT-W51 isTrustedSender の分岐', () => {
    expect(isTrustedSender(event(), null)).toBe(false);
    expect(isTrustedSender(event({ sender: {} }), appContents)).toBe(false);
    expect(isTrustedSender(event({ senderFrame: { url: mainFrame.url } }), appContents)).toBe(false);
    expect(isTrustedSender(event({ senderFrame: null }), appContents)).toBe(false);
    const evil = { url: 'app://site-vantage.evil/' };
    const evilContents = { mainFrame: evil } as unknown as WebContents;
    expect(isTrustedSender({ sender: evilContents, senderFrame: evil } as unknown as IpcMainInvokeEvent, evilContents)).toBe(false);
    const root = { url: 'app://site-vantage/' };
    const rootContents = { mainFrame: root } as unknown as WebContents;
    expect(isTrustedSender({ sender: rootContents, senderFrame: root } as unknown as IpcMainInvokeEvent, rootContents)).toBe(true);
    expect(isTrustedSender(event(), appContents)).toBe(true);
  });
});

const foreign = (frame: unknown) => ({ mainFrame: frame });
const EVENT_KEYS = ['authChanged', 'cacheChanged', 'connectivityChanged'];
const allHandlers = () => Object.fromEntries(Object.keys(CHANNELS).filter((k) => !EVENT_KEYS.includes(k)).map((k) => [k, vi.fn((): unknown => 'done')])) as Record<string, Mock<() => unknown>>;
const validRead = { handle: 1, datasetId: 1, layer: 'cloud', offset: 0, size: 22, requestId: 1 };
/** 簡易物理の索引のキャッシュの正しい鍵(詳細設計 §65.5.1)。 */
const physicsKey = (): Record<string, unknown> => ({
  format: 4,
  mode: 'points',
  box: { center: [0, 0, 1], size: [10, 10, 4], yaw: 0 },
  voxel: 0.05,
  occupancyMin: 1,
  margin: 0.2,
  cell: 0.25,
  datasets: [3],
  hide: [],
  clouds: [{ datasetId: 3, points: 10, boundingBox: { min: [0, 0, 0], max: [1, 1, 1] }, firstChunkSize: 22, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0], visibilityFirstChunkSize: null }],
  overlap: null,
});
/** どのチャネルも引数としては正しい呼び方にする(送り手の検査で止まることを見るため)。 */
const validArgs = (channel: string): unknown[] => {
  const args: Readonly<Record<string, unknown[]>> = {
    [CHANNELS.settingsUpdate]: [{ pointSize: 2 }],
    [CHANNELS.instancesAdd]: ['https://a.example'],
    [CHANNELS.instancesRemove]: ['i'],
    [CHANNELS.instancesSelect]: ['i'],
    [CHANNELS.siteOpen]: [1],
    [CHANNELS.datasetOpen]: [1, 1],
    [CHANNELS.siteModel]: [1],
    [CHANNELS.cloudReadHierarchy]: [validRead],
    [CHANNELS.cloudReadNode]: [{ ...validRead, expectedBytes: 26 }],
    [CHANNELS.cloudCancel]: [[1]],
    [CHANNELS.volumeList]: [1],
    [CHANNELS.volumeLoad]: [1, 'id'],
    [CHANNELS.volumeSave]: [1, validVolumeSave()],
    [CHANNELS.volumeDelete]: [1, 'id'],
    [CHANNELS.physicsIndexOpen]: [1, physicsKey()],
    [CHANNELS.physicsIndexRead]: [1, 0, 8],
    [CHANNELS.physicsIndexPutBegin]: [1, physicsKey(), 8],
    [CHANNELS.physicsIndexPutChunk]: [1, 0, new ArrayBuffer(8)],
    [CHANNELS.physicsIndexPutEnd]: [1],
    [CHANNELS.physicsIndexDelete]: [1],
    [CHANNELS.cacheClear]: ['cloud'],
    [CHANNELS.cachePin]: [1, false],
    [CHANNELS.cacheResume]: ['p'],
    [CHANNELS.cacheCheck]: ['p'],
    [CHANNELS.cacheCancelPin]: ['p'],
    [CHANNELS.cacheUnpin]: ['p'],
    [CHANNELS.cacheDeleteScope]: [{ instanceId: 'i', siteId: null, keepPins: true }],
    [CHANNELS.cacheDownload]: [{ instanceId: 'i', siteId: 1 }],
    [CHANNELS.cacheRefresh]: ['p'],
    [CHANNELS.cacheOpenLog]: ['p'],
    [CHANNELS.measureList]: [1],
    [CHANNELS.measurePut]: [1, { id: 'm', kind: 'point', name: 'n', visible: true, points: [[0, 0, 0]], createdAt: 0 }],
    [CHANNELS.measureRemove]: [1, 'm'],
    [CHANNELS.poisList]: [1],
    [POI_CHANNELS.create]: [1, [{ location: [0, 0, 0], orientation: [1, 0, 0, 0], typeId: null, titles: {}, descriptions: {}, attributes: {} }]],
    [POI_CHANNELS.update]: [1, [{ id: 1, location: [0, 0, 0] }]],
    [POI_CHANNELS.remove]: [1, [1]],
    [POI_CHANNELS.groups]: [1],
    [CHANNELS.poiIcon]: [1, 1],
  };
  return args[channel] ?? [];
};

describe('registerIpc', () => {
  const setup = () => {
    const { ipcMain, routes } = fakeIpcMain();
    const handlers = allHandlers();
    registerIpc(ipcMain, () => appContents, handlers as unknown as IpcHandlers);
    return { call: (ch: string, ...a: unknown[]) => routes.get(ch)!(event(), ...a), routes, handlers };
  };
  const read = { handle: 1, datasetId: 1, layer: 'cloud', offset: 0, size: 22, requestId: 1 };

  it('イベント以外の全チャネルを登録する(マスクの 9 本は registerMaskIpc、マスクのヘルパーの 7 本は registerMaskServiceIpc、重なりの整理の 3 本は registerOverlapIpc が登録する。詳細設計 §73.3・§73.8・§73.12.5・§73.14.1・§73.15.1・§73.16.1・§74.3.1)', () => {
    const { routes } = setup();
    const events: string[] = [CHANNELS.authChanged, CHANNELS.cacheChanged, CHANNELS.connectivityChanged];
    const mask: string[] = [CHANNELS.maskLoad, CHANNELS.maskSave, CHANNELS.maskReset, CHANNELS.maskTools, CHANNELS.maskExportPick, CHANNELS.maskExportStart, CHANNELS.maskExportAbort, CHANNELS.maskExportReveal, CHANNELS.maskExportOpen];
    const maskService: string[] = [CHANNELS.maskCount, CHANNELS.maskCountCancel, CHANNELS.maskServiceRetry, CHANNELS.maskPreview, CHANNELS.maskPreviewClear, CHANNELS.maskOverlay, CHANNELS.maskCloudPreview];
    const overlap: string[] = [CHANNELS.overlapStart, CHANNELS.overlapHidden, CHANNELS.overlapTable];
    const poiTools = [POI_CHANNELS.create, POI_CHANNELS.update, POI_CHANNELS.remove, POI_CHANNELS.groups];
    expect(new Set(routes.keys())).toEqual(new Set([...Object.values(CHANNELS).filter((c) => !events.includes(c) && !mask.includes(c) && !maskService.includes(c) && !overlap.includes(c)), ...poiTools]));
    const other = fakeIpcMain();
    registerMaskIpc(other.ipcMain, () => appContents, { load: vi.fn(), save: vi.fn(), reset: vi.fn(), tools: vi.fn(), exportPick: vi.fn(), exportStart: vi.fn(), exportAbort: vi.fn(), exportReveal: vi.fn(), exportOpen: vi.fn() });
    expect(new Set(other.routes.keys())).toEqual(new Set(mask));
    const service = fakeIpcMain();
    registerMaskServiceIpc(service.ipcMain, () => appContents, { count: vi.fn(), countCancel: vi.fn(), retry: vi.fn(), preview: vi.fn(), previewClear: vi.fn(), overlay: vi.fn(), cloudPreview: vi.fn() });
    expect(new Set(service.routes.keys())).toEqual(new Set(maskService));
    const overlapRoutes = fakeIpcMain();
    registerOverlapIpc(overlapRoutes.ipcMain, () => appContents, { start: vi.fn(), hidden: vi.fn(), table: vi.fn() });
    expect(new Set(overlapRoutes.routes.keys())).toEqual(new Set(overlap));
  });
  it.each([
    ['a. 別の webContents', () => event({ sender: {} }), () => appContents],
    ['b. app://site-vantage/ でない senderFrame の URL', () => {
      const frame = { url: 'https://evil.example/' };
      return event({ sender: foreign(frame), senderFrame: frame });
    }, null],
    ['c. senderFrame が無い', () => event({ senderFrame: null }), () => appContents],
    ['d. アプリのウィンドウがまだ無い', () => event(), () => null],
    ['e. app://site-vantage/ のサブフレーム', () => event({ senderFrame: { url: 'app://site-vantage/sub.html' } }), () => appContents],
  ] as [string, () => IpcMainInvokeEvent, (() => WebContents | null) | null][])('UT-177 信頼できない送り手はハンドラ本体を呼ばない(%s)', async (_name, make, getApp) => {
    const { ipcMain, routes } = fakeIpcMain();
    const e = make();
    const handlers = allHandlers();
    registerIpc(ipcMain, getApp ?? (() => e.sender), handlers as unknown as IpcHandlers);
    expect(routes.size).toBe(52);
    for (const [channel, route] of routes) await expect(route(e, ...validArgs(channel)), channel).rejects.toThrow();
    for (const fn of Object.values(handlers)) expect(fn).not.toHaveBeenCalled();
  });
  it('UT-179 ハンドラの例外は Result にして、メッセージを渡さない', async () => {
    const { call, handlers } = setup();
    expect(await call(CHANNELS.sitesList)).toEqual({ ok: true, value: 'done' });
    // a. 目印を含む Error
    handlers['sitesList']!.mockImplementationOnce(() => { throw new Error('https://x/?sig=MARK_THROWN'); });
    const a = await call(CHANNELS.sitesList);
    expect(a).toMatchObject({ ok: false, error: { kind: 'invalid' } });
    // b. IvionError(forbidden)
    handlers['sitesList']!.mockImplementationOnce(() => { throw new IvionError('forbidden'); });
    const b = await call(CHANNELS.sitesList);
    expect(b).toEqual({ ok: false, error: { kind: 'forbidden' } });
    handlers['sitesList']!.mockImplementationOnce(() => { throw new IvionError('server', { status: 503 }); });
    expect(await call(CHANNELS.sitesList)).toEqual({ ok: false, error: { kind: 'server', status: 503 } });
    // c. 目印を含む message の StorageError(conflict)
    handlers['sitesList']!.mockImplementationOnce(() => { throw Object.assign(new StorageError('conflict'), { message: 'C:\\MARK_THROWN\\x' }); });
    const c = await call(CHANNELS.sitesList);
    expect(c).toEqual({ ok: false, error: { kind: 'conflict' } });
    expect(JSON.stringify([a, b, c])).not.toContain('MARK_THROWN');
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain('MARK_THROWN');
  });
  it.each([
    [CHANNELS.settingsUpdate, [{ instances: [] }]],
    [CHANNELS.settingsUpdate, [null]],
    [CHANNELS.settingsUpdate, []],
    [CHANNELS.instancesAdd, [1]],
    [CHANNELS.instancesAdd, []],
    [CHANNELS.instancesAdd, ['https://a', 1]],
    [CHANNELS.instancesAdd, ['x'.repeat(2049)]],
    [CHANNELS.instancesAdd, ['https://a', 'x'.repeat(201)]],
    [CHANNELS.instancesRemove, ['']],
    [CHANNELS.instancesRemove, [null]],
    [CHANNELS.instancesRemove, []],
    [CHANNELS.instancesSelect, [1]],
    [CHANNELS.instancesSelect, []],
    [CHANNELS.siteOpen, ['1']],
    [CHANNELS.siteOpen, [null]],
    [CHANNELS.siteOpen, []],
    [CHANNELS.datasetOpen, [1, -1]],
    [CHANNELS.datasetOpen, ['1', 1]],
    [CHANNELS.datasetOpen, [1]],
    [CHANNELS.cloudReadHierarchy, [null]],
    [CHANNELS.cloudReadHierarchy, []],
    [CHANNELS.cloudReadHierarchy, [{ ...read, layer: 'x' }]],
    [CHANNELS.cloudReadHierarchy, [{ ...read, size: 0 }]],
    [CHANNELS.cloudReadHierarchy, [{ ...read, size: 64 * 1024 * 1024 + 1 }]],
    [CHANNELS.cloudReadHierarchy, [{ ...read, requestId: 0 }]],
    [CHANNELS.cloudReadHierarchy, [{ ...read, offset: Number.MAX_SAFE_INTEGER }]],
    [CHANNELS.cloudReadNode, [null]],
    [CHANNELS.cloudReadNode, [read]],
    [CHANNELS.cloudReadNode, [{ ...read, expectedBytes: 256 * 1024 * 1024 + 1 }]],
    [CHANNELS.cloudCancel, [[1.5]]],
    [CHANNELS.cloudCancel, [null]],
    [CHANNELS.cloudCancel, []],
    [CHANNELS.cloudCancel, [new Array(1025).fill(1)]],
  ])('UT-178 引数の型が違えば invalidArgument(%s)', async (channel, args) => {
    const { call, handlers } = setup();
    expect(await call(channel, ...args)).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    for (const fn of Object.values(handlers)) expect(fn).not.toHaveBeenCalled();
  });
  it('正しい引数を渡す。URL を指定する余地が無い', async () => {
    const { call, handlers } = setup();
    await call(CHANNELS.cloudReadNode, { ...read, expectedBytes: 18, url: 'https://evil/' });
    expect(handlers['cloudReadNode']).toHaveBeenCalledWith({ ...read, expectedBytes: 18 });
    await call(CHANNELS.instancesSelect, null);
    expect(handlers['instancesSelect']).toHaveBeenCalledWith(null);
    await call(CHANNELS.cloudCancel, [1, 2]);
    expect(handlers['cloudCancel']).toHaveBeenCalledWith([1, 2]);
  });
});

const backend = (routes: Readonly<Record<string, Route>> = {}, dir = tmp()) => makeBackend(dir, routes);
const loggedIn = loggedInHarness;

describe('Backend', () => {
  it('settings:get', async () => {
    const m = backend();
    expect(m.b.settingsGet()).toMatchObject({ osLanguage: 'ja', encryptionAvailable: true, loadFailed: false });
    expect(await m.b.settingsUpdate({ pointSize: 3 })).toMatchObject({ settings: { pointSize: 3 }, saved: true });
  });
  it('インスタンスの追加は通信先を許し、削除で消す。拒否は種別で返す', async () => {
    const m = backend();
    const v = m.b.instancesAdd('https://x.example', undefined);
    expect(v).toMatchObject({ url: 'https://x.example', name: 'x.example', auth: 'loggedOut' });
    expect(m.allowlist.isAllowed('https://x.example/a')).toBe(true);
    expect(() => m.b.instancesAdd('https://x.example', undefined)).toThrow('duplicate');
    expect(() => m.b.instancesAdd('http://y.example', undefined)).toThrow('notHttps');
    expect(() => m.b.instancesAdd('nope', undefined)).toThrow('invalidUrl');
    await m.b.instancesRemove(v.id);
    expect(m.allowlist.isAllowed('https://x.example/a')).toBe(false);
    await expect(m.b.instancesRemove(v.id)).rejects.toMatchObject({ kind: 'invalidArgument' });
  });
  it('起動時に保存の一覧を許し、選択で保存のトークンから復元する', async () => {
    const first = backend();
    const v = first.b.instancesAdd('https://x.example', undefined);
    first.tokens.save(v.id, 'stored');
    const m = backend({ refresh_access_token: () => json({ access_token: 'a' }), update_refresh_token: () => new Response('', { status: 400 }) }, first.dir);
    expect(m.allowlist.isAllowed('https://x.example/')).toBe(true);
    expect(await m.b.instancesList()).toEqual({ instances: [{ ...v }], selectedId: null });
    expect(m.b.instancesSelect(v.id)).toEqual({ state: 'restoring' });
    await vi.waitFor(() => expect(m.events.at(-1)).toMatchObject({ instanceId: v.id, state: 'loggedIn', refresh: 'fresh' }));
    expect((await m.b.instancesList()).selectedId).toBe(v.id);
  });
  it('選択が無い・状態が合わない操作は invalidArgument', async () => {
    const m = backend();
    expect(() => m.b.authReopen()).toThrow('invalidArgument');
    await expect(m.b.sitesList()).rejects.toMatchObject({ kind: 'invalidArgument' });
    expect(() => m.b.instancesSelect('none')).toThrow('invalidArgument');
    expect(m.b.instancesSelect(null)).toEqual({ state: 'loggedOut' });
    const v = m.b.instancesAdd('https://x.example', undefined);
    m.b.instancesSelect(v.id);
    expect(() => m.b.authLogout()).toThrow('invalidArgument');
    await expect(m.b.authRetry()).rejects.toMatchObject({ kind: 'invalidArgument' });
    // ログインが無ければ IVION へ問い合わせず、PIN したサイトの一覧(無ければ空)を返す(詳細設計 §8.10.4)。
    expect(await m.b.sitesList()).toEqual({ sites: [], offline: 'notLoggedIn' });
  });
  it('ログインの開始は選択中のインスタンスの承認画面を開く', async () => {
    const m = backend({ 'mandate/request': () => json({ authorization_token: 'a', exchange_token: 'e', expiration: Math.floor(Date.now() / 1000) + 60 }), 'mandate/validate': () => json({}) });
    const v = m.b.instancesAdd('https://x.example', undefined);
    m.b.instancesSelect(v.id);
    await m.b.authStart();
    expect(m.opened).toEqual(['https://x.example/?mandate=a&supplicant=SiteVantage']);
    await expect(m.b.authStart()).rejects.toMatchObject({ kind: 'invalidArgument' });
    m.b.authReopen();
    expect(m.opened).toHaveLength(2);
    m.b.authCancel();
    expect(m.events.at(-1)).toMatchObject({ state: 'loggedOut', reason: 'cancelled' });
  });
  it('一覧にないサイトは開けない', async () => {
    const m = backend();
    loggedIn(m);
    await expect(m.b.siteOpen(7)).rejects.toMatchObject({ kind: 'invalidArgument' });
    expect((await m.b.sitesList()).sites.map((s) => s.id)).toEqual([7, 8]);
    await expect(m.b.siteOpen(99)).rejects.toMatchObject({ kind: 'invalidArgument' });
  });
  it('サイトを開いて読む。開き直すと古い handle は aborted で、番号を使い回さない', async () => {
    const m = backend();
    loggedIn(m);
    await m.b.sitesList();
    const first = await m.b.siteOpen(7);
    expect(first.datasets).toEqual([{ id: 1, label: 'n', streamable: true }]);
    expect((await m.b.datasetOpen(first.handle, 1)).metadata.firstChunkSize).toBe(22);
    expect(await m.b.cloudReadHierarchy({ handle: first.handle, datasetId: 1, layer: 'cloud', offset: 0, size: 22, requestId: 1 })).toHaveLength(22);
    expect(m.allowlist.isAllowed('https://cdn.example/')).toBe(true);
    const second = await m.b.siteOpen(8);
    expect(second.handle).toBeGreaterThan(first.handle);
    expect(m.allowlist.isAllowed('https://cdn.example/')).toBe(false);
    expect(() => m.b.datasetOpen(first.handle, 1)).toThrow('aborted');
    expect(() => m.b.cloudReadHierarchy({ handle: first.handle, datasetId: 1, layer: 'cloud', offset: 0, size: 22, requestId: 2 })).toThrow('aborted');
    m.b.cloudCancel([1]);
    m.b.siteClose();
    expect(() => m.b.datasetOpen(second.handle, 1)).toThrow('aborted');
  });
  it('応答の直前に閉じられていれば捨てる', async () => {
    let release!: (r: Response) => void;
    const m = backend({ 'cloud/hierarchy.bin': () => new Promise<Response>((r) => (release = r)) });
    loggedIn(m);
    await m.b.sitesList();
    const { handle } = await m.b.siteOpen(7);
    await m.b.datasetOpen(handle, 1);
    const reading = m.b.cloudReadHierarchy({ handle, datasetId: 1, layer: 'cloud', offset: 100, size: 22, requestId: 1 });
    await vi.waitFor(() => expect(release).toBeDefined());
    m.b.siteClose();
    release(new Response(new Uint8Array(22), { status: 206, headers: { 'Content-Range': 'bytes 100-121/122' } }));
    await expect(reading).rejects.toMatchObject({ kind: 'aborted' });
  });
  it('版が 11.9.5 より古ければ全部 oldVersion で、読めた版は持ち続ける', async () => {
    let n = 0;
    const m = backend({ 'version.json': () => (n++, json({ version: '11.9.4' })) });
    loggedIn(m);
    await m.b.sitesList();
    expect((await m.b.siteOpen(7)).datasets).toEqual([{ id: 1, label: 'n', streamable: false, reason: 'oldVersion' }]);
    await m.b.siteOpen(8);
    expect(n).toBe(1);
  });
  it.each([
    ['404', () => new Response('', { status: 404 })],
    ['形の違い', () => json({ v: 1 })],
    ['JSON でない', () => new Response('<html>')],
    ['通信の失敗', () => { throw new Error('net::ERR_FAILED'); }],
  ] as [string, Route][])('版の %s は判定を飛ばし、次の site:open で読み直す', async (_n, route) => {
    let n = 0;
    const m = backend({ 'version.json': (c) => (n++, route(c)) });
    loggedIn(m);
    await m.b.sitesList();
    expect((await m.b.siteOpen(7)).datasets[0]).toEqual({ id: 1, label: 'n', streamable: true });
    await m.b.siteOpen(8);
    expect(n).toBe(2);
  });
  it('datasets の失敗はサイトを閉じて種別を返す', async () => {
    const m = backend({ 'site/7/datasets': () => new Response('', { status: 500 }) });
    loggedIn(m);
    await m.b.sitesList();
    await expect(m.b.siteOpen(7)).rejects.toMatchObject({ kind: 'server' });
  });
  it('ログアウトはサイトを閉じ、一覧に残す。選択中の削除は未選択へ戻す', async () => {
    const m = backend();
    const v = loggedIn(m);
    await m.b.sitesList();
    const { handle } = await m.b.siteOpen(7);
    m.b.authLogout();
    expect(() => m.b.datasetOpen(handle, 1)).toThrow('aborted');
    expect((await m.b.instancesList()).instances[0]).toMatchObject({ id: v.id, auth: 'loggedOut' });
    m.b.instancesRemove(v.id);
    expect(await m.b.instancesList()).toEqual({ instances: [], selectedId: null });
  });
  it('別のインスタンスの選択でサイトを閉じる。応答にトークンが載らない', async () => {
    const m = backend();
    loggedIn(m);
    await m.b.sitesList();
    const { handle } = await m.b.siteOpen(7);
    const other = m.b.instancesAdd('https://y.example', undefined);
    m.b.instancesSelect(other.id);
    expect(() => m.b.datasetOpen(handle, 1)).toThrow('aborted');
    expect(JSON.stringify([await m.b.instancesList(), m.events])).not.toContain('opaque');
  });
  it('試験の口は無ければ追加し、persist が真でなければ書かない', async () => {
    const m = backend();
    m.b.setTokensForTest('https://z.example', { accessToken: 'a', refreshToken: 'SECRET' });
    expect((await m.b.instancesList()).instances[0]).toMatchObject({ url: 'https://z.example', auth: 'loggedIn' });
    expect(m.tokens.has((await m.b.instancesList()).instances[0]!.id)).toBe(false);
    expect(() => m.b.setTokensForTest('nope', {})).toThrow('invalidArgument');
  });
});

describe('受け口と Backend を通す', () => {
  /** 実物の registerIpc の上で呼ぶ。 */
  const overIpc = (b: Backend) => {
    const { ipcMain, routes } = fakeIpcMain();
    registerIpc(ipcMain, () => appContents, b);
    return (ch: string, ...a: unknown[]) => routes.get(ch)!(event(), ...a) as Promise<{ ok: boolean; value?: unknown; error?: { kind: string } }>;
  };

  it('UT-173 ログインから表示と失敗までを通しても、ログと IPC に秘密が出ない', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const consoles = (['log', 'info', 'warn', 'error', 'debug', 'trace'] as const).map((k) => vi.spyOn(console, k).mockImplementation(() => undefined));
    const mode = { sites: 'ok', octree: 'ok' };
    const secret = secretRoutes();
    const m = makeBackend(tmp(), {
      ...secret,
      '/api/sites': () => {
        if (mode.sites === '401') {
          mode.sites = 'ok';
          return new Response('', { status: 401 });
        }
        return json([{ id: 7, name: 'S', description: '' }]);
      },
      'cloud/octree.bin': (call) => {
        if (mode.octree === '403') {
          mode.octree = 'ok';
          return new Response('', { status: 403 });
        }
        if (mode.octree === '500') return new Response('', { status: 500 });
        return secret['cloud/octree.bin']!(call);
      },
    });
    const call = overIpc(m.b);
    const results: unknown[] = [];
    const step = async (ch: string, ...a: unknown[]) => {
      const r = await settle(call(ch, ...a));
      // バイナリは見ない。
      results.push(r.value instanceof Uint8Array ? { ok: r.ok, bytes: r.value.length } : r);
      return r;
    };
    const added = await step(CHANNELS.instancesAdd, 'https://x.example', 'X');
    const id = (added.value as { id: string }).id;
    await step(CHANNELS.instancesSelect, id);
    await step(CHANNELS.authStart);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(m.events.at(-1)).toMatchObject({ state: 'loggedIn' });
    expect((await step(CHANNELS.sitesList)).ok).toBe(true);
    const opened = await step(CHANNELS.siteOpen, 7);
    const { handle } = opened.value as { handle: number };
    expect((await step(CHANNELS.datasetOpen, handle, 1)).ok).toBe(true);
    const read = { handle, datasetId: 1, layer: 'cloud', offset: 0 };
    expect(await step(CHANNELS.cloudReadHierarchy, { ...read, size: 22, requestId: 1 })).toMatchObject({ ok: true });
    const node = { ...read, size: NODE_COMPRESSED.length, expectedBytes: NODE_PLAIN.length };
    expect((await step(CHANNELS.cloudReadNode, { ...node, requestId: 2 })).ok).toBe(true);
    // 401 と更新
    mode.sites = '401';
    expect((await step(CHANNELS.sitesList)).ok).toBe(true);
    expect(m.f.calls.filter((c) => c.url.includes('refresh_access_token'))).toHaveLength(1);
    // 403 と再発行
    const signedBefore = m.f.calls.filter((c) => c.url.includes('signed/url')).length;
    mode.octree = '403';
    expect((await step(CHANNELS.cloudReadNode, { ...node, requestId: 3 })).ok).toBe(true);
    expect(m.f.calls.filter((c) => c.url.includes('signed/url')).length).toBe(signedBefore + 1);
    // 500
    mode.octree = '500';
    expect(await step(CHANNELS.cloudReadNode, { ...node, requestId: 4 })).toMatchObject({ ok: false, error: { kind: 'server' } });
    // ログアウト
    expect((await step(CHANNELS.authLogout)).ok).toBe(true);
    expect(m.events.at(-1)).toMatchObject({ state: 'loggedOut' });

    expect(m.events.length).toBeGreaterThan(2);
    // 発行された目印が実際に通っていたこと。
    expect(m.f.calls.some((c) => c.url.includes(MARK.signed))).toBe(true);
    expect(leakedMarks(JSON.stringify(results))).toEqual([]);
    expect(leakedMarks(JSON.stringify(m.events))).toEqual([]);
    expect(leakedMarks(JSON.stringify(consoles.map((c) => c.mock.calls)))).toEqual([]);
  });

  it('UT-180 instances:add の失敗の種別', async () => {
    const call = overIpc(backend().b);
    expect((await call(CHANNELS.instancesAdd, 'nope')).error?.kind).toBe('invalidUrl');
    expect((await call(CHANNELS.instancesAdd, 'http://y.example')).error?.kind).toBe('notHttps');
    expect((await call(CHANNELS.instancesAdd, 'https://x.example')).ok).toBe(true);
    expect((await call(CHANNELS.instancesAdd, 'https://x.example/')).error?.kind).toBe('duplicate');
  });
  it.each([
    ['a. ja-JP', ['ja-JP'], 'ja'],
    ['b. en-US', ['en-US'], 'en'],
    ['c. 空', [], 'en'],
  ] as [string, string[], string][])('UT-180 settings:get の値(%s)', async (_name, languages, osLanguage) => {
    const userData = tmp();
    writeFileSync(join(userData, 'settings.json'), '{broken');
    const fake = await bootMain({ buildFlag: false, userData, fetch: async () => new Response('', { status: 404 }), languages, storage: fakeSafeStorage({ isEncryptionAvailable: () => false }) });
    const info = (await fake.invoke(CHANNELS.settingsGet)) as { value: Record<string, unknown> };
    expect(Object.keys(info.value.settings as object)).not.toContain('instances');
    expect(info.value).toMatchObject({ encryptionAvailable: false, loadFailed: true, osLanguage });
  });

  it('UT-181 instances:list の戻りはインスタンスの情報だけ', async () => {
    const m = backend();
    const a = loggedIn(m);
    const other = m.b.instancesAdd('https://y.example', 'Y');
    const call = overIpc(m.b);
    const r = (await call(CHANNELS.instancesList)).value as { instances: Record<string, unknown>[]; selectedId: string };
    expect(r.selectedId).toBe(a.id);
    for (const row of r.instances) expect(Object.keys(row).sort()).toEqual(['auth', 'connectivity', 'id', 'kind', 'lastOnlineAt', 'name', 'reason', 'url']);
    expect(r.instances).toEqual([
      { id: a.id, kind: 'ivion', url: 'https://x.example/iv', name: 'X', auth: 'loggedIn', connectivity: 'online', reason: null, lastOnlineAt: null },
      { id: other.id, kind: 'ivion', url: 'https://y.example', name: 'Y', auth: 'loggedOut', connectivity: 'offline', reason: 'notLoggedIn', lastOnlineAt: null },
    ]);
  });

  /** 止まったままの階層の読み込みを走らせる(signal の中断で拒否される)。 */
  const pendingRead = async (m: ReturnType<typeof backend>) => {
    await m.b.sitesList();
    const { handle } = await m.b.siteOpen(7);
    await m.b.datasetOpen(handle, 1);
    const reading = m.b.cloudReadHierarchy({ handle, datasetId: 1, layer: 'cloud', offset: 100, size: 22, requestId: 1 });
    reading.catch(() => undefined);
    await vi.waitFor(() => expect(m.f.calls.some((c) => c.url.includes('cloud/hierarchy.bin'))).toBe(true));
    return { handle, reading };
  };
  const hang: Route = (call) => new Promise<Response>((_resolve, reject) => call.init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))));

  it('UT-198 instances:select は開いているサイトを閉じ、選択中のインスタンスをメインが持つ', async () => {
    const mandate = { 'mandate/request': () => json({ authorization_token: 'a', exchange_token: 'e', expiration: Math.floor(Date.now() / 1000) + 600 }), 'mandate/validate': () => json({}) };
    // a. 別のインスタンスを選択
    const a = backend({ 'cloud/hierarchy.bin': hang, ...mandate });
    loggedIn(a);
    const other = a.b.instancesAdd('https://y.example', 'Y');
    const ra = await pendingRead(a);
    expect(a.b.instancesSelect(other.id)).toEqual({ state: 'loggedOut' });
    await expect(ra.reading).rejects.toMatchObject({ kind: 'aborted' });
    expect(() => a.b.datasetOpen(ra.handle, 1)).toThrow('aborted');
    expect((await a.b.instancesList()).selectedId).toBe(other.id);
    // sites:list と auth:start は引数なしで選択中を対象にする。
    expect(await a.b.sitesList()).toEqual({ sites: [], offline: 'notLoggedIn' });
    await a.b.authStart();
    expect(a.opened[0]).toContain('https://y.example');
    a.b.authCancel();
    // b. null を選択
    const b = backend({ 'cloud/hierarchy.bin': hang });
    const selected = loggedIn(b);
    const rb = await pendingRead(b);
    expect(b.b.instancesSelect(null)).toEqual({ state: 'loggedOut' });
    await expect(rb.reading).rejects.toMatchObject({ kind: 'aborted' });
    expect((await b.b.instancesList()).selectedId).toBeNull();
    // 未選択では invalidArgument
    await expect(b.b.sitesList()).rejects.toMatchObject({ kind: 'invalidArgument' });
    await expect(b.b.authStart()).rejects.toMatchObject({ kind: 'invalidArgument' });
    // c. 一覧に無い ID は選択を変えない
    b.b.instancesSelect(selected.id);
    expect(() => b.b.instancesSelect('none')).toThrow('invalidArgument');
    expect((await b.b.instancesList()).selectedId).toBe(selected.id);
  });

  it('UT-199 選択中のインスタンスの削除は未選択へ戻し、許可とトークンを消す', async () => {
    const m = backend({ 'cloud/hierarchy.bin': hang });
    const v = m.b.instancesAdd('https://x.example', 'X');
    m.b.setTokensForTest('https://x.example', { accessToken: 'a', refreshToken: 'r', persist: true });
    m.b.instancesSelect(v.id);
    expect(m.tokens.has(v.id)).toBe(true);
    const { handle, reading } = await pendingRead(m);
    expect(m.allowlist.isAllowed('https://x.example/')).toBe(true);
    await m.b.instancesRemove(v.id);
    await expect(reading).rejects.toMatchObject({ kind: 'aborted' });
    expect(() => m.b.datasetOpen(handle, 1)).toThrow('aborted');
    expect((await m.b.instancesList()).selectedId).toBeNull();
    expect(m.allowlist.isAllowed('https://x.example/')).toBe(false);
    expect(m.allowlist.isAllowed('https://cdn.example/')).toBe(false);
    expect(m.tokens.has(v.id)).toBe(false);
  });
});

describe('UT-810 settings:update は登録されていないインスタンスの crop を拒み、ログアウトでは行を消さない', () => {
  const box = { center: [1, 2, 3], size: [1, 1, 1], yaw: 0 };
  function wire(m: ReturnType<typeof backend>) {
    const { ipcMain, routes } = fakeIpcMain();
    const frame = { url: 'app://site-vantage/index.html' };
    const contents = { mainFrame: frame } as unknown as WebContents;
    registerIpc(ipcMain, () => contents, m.b);
    return (ch: string, ...a: unknown[]) => routes.get(ch)!({ sender: contents, senderFrame: frame } as unknown as IpcMainInvokeEvent, ...a);
  }

  it('a. 未登録は invalidArgument でファイルが変わらない b. 登録済みは {settings, saved} c. ログアウトの後も残る', async () => {
    const m = backend();
    const a = loggedIn(m);
    const call = wire(m);
    const path = join(m.dir, 'settings.json');
    const before = readFileSync(path, 'utf8');
    expect(await call(CHANNELS.settingsUpdate, { crop: { instanceId: 'B', siteId: 1, box } })).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(readFileSync(path, 'utf8')).toBe(before);
    const r = (await call(CHANNELS.settingsUpdate, { crop: { instanceId: a.id, siteId: 1, box } })) as { ok: true; value: { settings: { crops: unknown[] }; saved: boolean } };
    expect(r).toMatchObject({ ok: true, value: { saved: true } });
    expect(r.value.settings.crops).toEqual([{ instanceId: a.id, siteId: 1, box }]);
    expect((await call(CHANNELS.authLogout)) as { ok: boolean }).toMatchObject({ ok: true });
    expect(m.settings.settings.crops).toEqual([{ instanceId: a.id, siteId: 1, box }]);
    expect(JSON.parse(readFileSync(path, 'utf8')).crops).toHaveLength(1);
  });
});

describe('UT-1052 site:model は開いているサイトの handle だけを受け、6 項目だけを返す', () => {
  it('a. 型の違う handle b. 閉じたサイトの handle c. 開いているサイトの handle', async () => {
    // 建物の id は読まない(階の id だけを読む)。多角形の頂点の列は区画の矩形にだけ使う。
    const model = [
      {
        id: 'MARK-id',
        name: 'B',
        attributes: { a: 'MARK-attr' },
        url: 'https://MARK-url.example/x',
        children: [{ id: 'f-1', name: 'F', scs_z_min: 0, scs_z_max: 3, attributes: 'MARK-attr2', scs_polygon: [[0, 0, 1234.5678], [4, 0, 1234.5678], [4, 3, 1234.5678]] }],
      },
    ];
    const m = await backendFixture({ site_model: () => json(model) });
    for (const h of ['1', undefined]) expect(await m.call(CHANNELS.siteModel, h)).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    const first = await m.openSite();
    await m.call(CHANNELS.siteClose);
    expect(await m.call(CHANNELS.siteModel, first)).toEqual({ ok: false, error: { kind: 'aborted' } });
    const handle = await m.openSite();
    const r = await m.call(CHANNELS.siteModel, handle);
    expect(r).toEqual({ ok: true, value: { floors: [{ name: 'F', building: 'B', floor: 0, top: 3, id: 'f-1', region: { xMin: 0, yMin: 0, xMax: 4, yMax: 3 } }] } });
    const text = JSON.stringify(r);
    for (const mark of ['MARK', 'https://', 'opaque', 'x.example', '1234.5678', 'scs_polygon']) expect(text).not.toContain(mark);
  });
});

describe('UT-1054 settings:update の dollhouse は形・範囲と登録済みのインスタンスを確かめる', () => {
  function wire(m: ReturnType<typeof backend>) {
    const { ipcMain, routes } = fakeIpcMain();
    const frame = { url: 'app://site-vantage/index.html' };
    const contents = { mainFrame: frame } as unknown as WebContents;
    registerIpc(ipcMain, () => contents, m.b);
    return (ch: string, ...a: unknown[]) => routes.get(ch)!({ sender: contents, senderFrame: frame } as unknown as IpcMainInvokeEvent, ...a);
  }
  it('a. 登録済みは {settings, saved: 真} b〜f. invalidArgument で設定を変えない', async () => {
    const m = backend();
    const a = loggedIn(m);
    const call = wire(m);
    const path = join(m.dir, 'settings.json');
    const before = readFileSync(path, 'utf8');
    const bad = [
      { instanceId: 'C', siteId: 1, state: { mode: 'dollhouse', ceiling: 5 } },
      { instanceId: a.id, siteId: 1, state: { mode: 'other' } },
      { instanceId: a.id, siteId: 1, state: { mode: 'dollhouse', ceiling: '5' } },
      { instanceId: a.id, siteId: 1, state: { mode: 'dollhouse', ceiling: Infinity } },
      { instanceId: a.id, siteId: 1.5, state: { mode: 'dollhouse' } },
      { instanceId: a.id, siteId: 1 },
    ];
    for (const dollhouse of bad) expect(await call(CHANNELS.settingsUpdate, { dollhouse }), JSON.stringify(dollhouse)).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(readFileSync(path, 'utf8')).toBe(before);
    expect(m.settings.settings.dollhouses).toEqual([]);
    // 前の版の ceiling は形だけ確かめて捨てる(階の切り取りは 2026-11-07 に廃止)。
    const r = (await call(CHANNELS.settingsUpdate, { dollhouse: { instanceId: a.id, siteId: 1, state: { mode: 'dollhouse', ceiling: 5 } } })) as { ok: true; value: { settings: { dollhouses: unknown[] }; saved: boolean } };
    expect(r).toMatchObject({ ok: true, value: { saved: true } });
    expect(r.value.settings.dollhouses.at(-1)).toEqual({ instanceId: a.id, siteId: 1, state: { mode: 'dollhouse' } });
  });
});

describe('テーマの地の色', () => {
  it('window.ts の定数は _tokens.scss の --app-bg と同じ', () => {
    const scss = readFileSync(join(process.cwd(), '../../ng-apps/projects/lib/styles/_tokens.scss'), 'utf8');
    expect([...scss.matchAll(/--app-bg:\s*([^;]+);/g)].map((m) => m[1])).toEqual([APP_BG.light, APP_BG.dark]);
  });
});

describe('キャッシュと PIN の口(詳細設計 §8.4、fork C)', () => {
  const URL_X = 'https://x.example/iv';
  const GB = 1_000_000_000;
  const callIpc = (b: Backend) => {
    const { ipcMain, routes } = fakeIpcMain();
    registerIpc(ipcMain, () => appContents, b);
    return (ch: string, ...a: unknown[]) => routes.get(ch)!(event(), ...a) as Promise<{ ok: boolean; value?: unknown; error?: { kind: string; detail?: number } }>;
  };
  const waitIo = async (): Promise<void> => {
    for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 5));
  };
  /** 止まる偽の仕事(取り消しで拒否)。write なら両側に記録を 1 つずつ書く。 */
  const heldJob = (write: boolean) => {
    const runs: PinJobContext[] = [];
    const runJob = async (ctx: PinJobContext): Promise<void> => {
      runs.push(ctx);
      if (write) {
        const bytes = new Uint8Array(10).fill(3);
        const sha = createHash('sha256').update(bytes).digest('hex');
        const keys = [
          [ctx.caches.cloud, cloudKey({ instanceId: ctx.pin.instanceId, siteId: ctx.pin.siteId, datasetId: 1, version: 'v', layer: 'cloud', file: 'octree', offset: 0, size: 10 })],
          [ctx.caches.pano, panoKey({ instanceId: ctx.pin.instanceId, siteId: ctx.pin.siteId, datasetId: 1, path: 'pano/1.nvr', etag: null, size: 10 })],
        ] as const;
        for (const [cache, key] of keys) {
          const w = await cache.beginWrite(key, ctx.pin.id);
          await w.write(bytes);
          await w.commit({ length: 10, sha256: sha });
        }
      }
      if (ctx.mode === 'fetch') ctx.pin.state = 'fetching';
      await new Promise<void>((_r, reject) => ctx.signal.addEventListener('abort', () => reject(new Error('aborted'))));
    };
    return { runs, runJob };
  };
  /** 台帳を置いてから作る(インスタンス X の ID は一度目の作成で決める)。 */
  const withPins = async (pinsFor: (instanceId: string) => PinRecord[], routes: Readonly<Record<string, Route>> = {}, cacheOver: Partial<CacheServiceDeps> = {}) => {
    const dir = tmp();
    const first = makeBackend(dir);
    const v = first.b.instancesAdd(URL_X, 'X');
    await first.cache.ready;
    mkdirSync(join(dir, 'cache'), { recursive: true });
    writeFileSync(join(dir, 'cache', LEDGER_FILE), serializeLedger(pinsFor(v.id)));
    const m = makeBackend(dir, routes, { cache: cacheOver });
    m.b.setTokensForTest(URL_X, { accessToken: 'opaque', refreshToken: 'r' });
    m.b.instancesSelect(v.id);
    await m.cache.ready;
    return { m, id: v.id, dir, call: callIpc(m.b) };
  };
  const row = (instanceId: string, id: string, siteId: number, state: PinState, over: Partial<PinRecord> = {}): PinRecord => ({ ...newPin(id, instanceId, siteId, `site${siteId}`, false), state, ...over });

  it('UT-521 settings:update の cacheLimits は選択肢の外を invalidArgument、その側の PIN の合計より小さければ cacheTooSmall', async () => {
    const { m, dir, call } = await withPins((i) => [row(i, 'p1', 7, 'done', { estimateBytes: { cloud: 5 * GB, pano: 0.6 * GB } })]);
    const file = () => readFileSync(join(dir, 'settings.json'), 'utf8');
    const before = file();
    expect(await call(CHANNELS.settingsUpdate, { cacheLimits: { cloud: 3 } })).toMatchObject({ ok: false, error: { kind: 'invalidArgument' } });
    expect(await call(CHANNELS.settingsUpdate, { cacheLimits: { cloud: 2 } })).toEqual({ ok: false, error: { kind: 'cacheTooSmall', detail: 5_000_000_000 } });
    expect(await call(CHANNELS.settingsUpdate, { cacheLimits: { pano: 0.5 } })).toEqual({ ok: false, error: { kind: 'cacheTooSmall', detail: 600_000_000 } });
    expect(file()).toBe(before);
    for (const [patch, limits] of [
      [{ cloud: 5 }, { cloud: 5, pano: 1 }],
      [{ cloud: 20 }, { cloud: 20, pano: 1 }],
      [{ pano: 1 }, { cloud: 20, pano: 1 }],
    ] as const) {
      expect(await call(CHANNELS.settingsUpdate, { cacheLimits: patch })).toMatchObject({ ok: true, value: { settings: { cacheLimits: limits }, saved: true } });
      expect(new SettingsStore(dir).settings.cacheLimits).toEqual(limits);
      expect(m.cache.view().cloud.limitGb).toBe(limits.cloud);
    }
    // g. PIN が無い状態でパノラマ写真を 0 にすると PIN していない記録が全部消える。
    const jobs = heldJob(true);
    const g = await withPins(() => [], {}, { runJob: jobs.runJob });
    const id = await g.m.cache.createPin(g.id, 7, 'S', false);
    await waitIo();
    await g.m.cache.unpin(id);
    expect(g.m.cache.view().pano.usedBytes).toBe(10);
    expect(await g.call(CHANNELS.settingsUpdate, { cacheLimits: { pano: 0 } })).toMatchObject({ ok: true, value: { settings: { cacheLimits: { cloud: 10, pano: 0 } }, saved: true } });
    expect(g.m.cache.view().pano.usedBytes).toBe(0);
    expect(g.m.cache.view().cloud.usedBytes).toBe(10);
  });

  it('UT-524 cache:pin はサイト単位で 1 つで、拒否の条件を満たせば行を作らない(a〜e)', async () => {
    const jobs = heldJob(false);
    const { m, call } = await withPins(() => [], {}, { runJob: jobs.runJob });
    await m.b.sitesList();
    const { handle } = await m.b.siteOpen(7);
    const a = await call(CHANNELS.cachePin, handle);
    expect(a.ok).toBe(true);
    expect(a.value).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(m.cache.pin(a.value as string)).toMatchObject({ includePois: false, site: { name: 'S' } });
    expect((await call(CHANNELS.cacheGet)).value).toMatchObject({ pins: [{ id: a.value, siteName: 'S', includePois: false }] });
    expect(m.cache.pins).toHaveLength(1);
    expect(await call(CHANNELS.cachePin, handle, true)).toMatchObject({ ok: false, error: { kind: 'invalidArgument' } });
    // c. 閉じた handle
    const other = await m.b.siteOpen(8);
    expect(await call(CHANNELS.cachePin, handle)).toMatchObject({ ok: false, error: { kind: 'invalidArgument' } });
    // d・e. どちらかの側の上限が 0
    for (const limits of [{ cloud: 0 }, { cloud: 10, pano: 0 }]) {
      await m.b.settingsUpdate({ cacheLimits: limits });
      expect(await call(CHANNELS.cachePin, other.handle), JSON.stringify(limits)).toMatchObject({ ok: false, error: { kind: 'invalidArgument' } });
    }
    expect(m.cache.pins).toHaveLength(1);
  });

  it('UT-524 cache:pin は未ログインなら forbidden、ログイン済みで接続できなければ offline(f・g)', async () => {
    const jobs = heldJob(false);
    // g. ログイン済みで、サイトを開いた後に接続できなくなる。
    let down = false;
    const g = await withPins(() => [], { 'site/8/datasets': () => (down ? Promise.reject(new Error('net::ERR_FAILED')) : json([])) }, { runJob: jobs.runJob });
    await g.m.b.sitesList();
    const opened = await g.m.b.siteOpen(7);
    down = true;
    await g.m.b.siteOpen(8).catch(() => undefined);
    expect((await g.m.b.instancesList()).instances[0]).toMatchObject({ connectivity: 'offline', reason: 'unreachable' });
    expect(await g.call(CHANNELS.cachePin, opened.handle)).toMatchObject({ ok: false, error: { kind: 'offline' } });
    expect(g.m.cache.pins).toHaveLength(0);
    // f. 未ログイン(ログアウト)。
    const f = await withPins(() => [], {}, { runJob: jobs.runJob });
    await f.m.b.sitesList();
    const fo = await f.m.b.siteOpen(7);
    f.m.b.authLogout();
    expect(await f.call(CHANNELS.cachePin, fo.handle)).toMatchObject({ ok: false, error: { kind: 'forbidden' } });
    expect(f.m.cache.pins).toHaveLength(0);
  });

  it('UT-525 cache:resume と cache:check は状態とログインと接続を確かめる', async () => {
    const STATES: PinState[] = ['queued', 'estimating', 'fetching', 'done', 'checking', 'diff', 'stopped', 'shortage'];
    const jobs = heldJob(false);
    const { m, call } = await withPins((i) => STATES.map((s, n) => row(i, `p-${s}`, 100 + n, 'done')), { '/api/sites': () => { throw new Error('net::ERR_FAILED'); } }, { runJob: jobs.runJob });
    const reset = () => STATES.forEach((s) => (m.cache.pin(`p-${s}`)!.state = s));
    reset();
    for (const s of STATES) {
      const r = await call(CHANNELS.cacheResume, `p-${s}`);
      if (['stopped', 'shortage', 'diff'].includes(s)) expect(r, s).toMatchObject({ ok: true });
      else expect(r, s).toMatchObject({ ok: false, error: { kind: 'invalidArgument' } });
    }
    // 受けた 3 件は待機中(1 件目は走り出している)。他は変わらない。
    expect(STATES.map((s) => m.cache.pin(`p-${s}`)!.state)).toEqual(['queued', 'estimating', 'fetching', 'done', 'checking', 'fetching', 'queued', 'queued']);
    // 列を空にしてから check を試す。
    for (const s of ['p-diff', 'p-stopped', 'p-shortage']) await m.cache.cancel(s).catch(() => undefined);
    reset();
    jobs.runs.length = 0;
    for (const s of STATES) {
      const r = await call(CHANNELS.cacheCheck, `p-${s}`);
      if (['done', 'diff'].includes(s)) expect(r, s).toMatchObject({ ok: true });
      else expect(r, s).toMatchObject({ ok: false, error: { kind: 'invalidArgument' } });
    }
    expect(jobs.runs.map((r) => [r.pin.id, r.mode])).toEqual([['p-done', 'check']]);
    expect(await call(CHANNELS.cacheResume, 'unknown')).toMatchObject({ ok: false, error: { kind: 'invalidArgument' } });
    expect(await call(CHANNELS.cacheCheck, 'unknown')).toMatchObject({ ok: false, error: { kind: 'invalidArgument' } });
    // b. ログイン済みで offline
    await m.cache.cancel('p-done');
    m.cache.pin('p-stopped')!.state = 'stopped';
    m.cache.pin('p-done')!.state = 'done';
    expect(await m.b.sitesList()).toMatchObject({ offline: 'unreachable' });
    expect(await call(CHANNELS.cacheResume, 'p-stopped')).toMatchObject({ ok: false, error: { kind: 'offline' } });
    expect(await call(CHANNELS.cacheCheck, 'p-done')).toMatchObject({ ok: false, error: { kind: 'offline' } });
    // a. 未ログイン
    m.b.setTokensForTest(URL_X, { accessToken: 'opaque', refreshToken: 'r' });
    m.b.authLogout();
    expect(await call(CHANNELS.cacheResume, 'p-stopped')).toMatchObject({ ok: false, error: { kind: 'forbidden' } });
    expect(await call(CHANNELS.cacheCheck, 'p-done')).toMatchObject({ ok: false, error: { kind: 'forbidden' } });
    expect([m.cache.pin('p-stopped')!.state, m.cache.pin('p-done')!.state]).toEqual(['stopped', 'done']);
  });

  it.each([
    ['a. ログアウト', 'logout'],
    ['b. 更新の拒否', 'rejected'],
  ] as const)('UT-527 インスタンスの削除はキャッシュも消し、ログアウトでは消さない(%s)', async (_n, how) => {
    const jobs = heldJob(true);
    const { m } = await withPins((i) => [row(i, 'done', 8, 'done')], { '/api/sites': () => new Response('', { status: 401 }), refresh_access_token: () => new Response('', { status: 401 }) }, { runJob: jobs.runJob });
    const fetching = await m.cache.createPin((await m.b.instancesList()).selectedId!, 7, 'S', false);
    await waitIo();
    expect(m.cache.pin(fetching)!.state).toBe('fetching');
    if (how === 'logout') m.b.authLogout();
    else await m.b.sitesList().catch(() => undefined);
    expect((await m.b.instancesList()).instances[0]!.auth).toBe('loggedOut');
    expect(jobs.runs[0]!.signal.aborted).toBe(true);
    expect(m.cache.pin(fetching)!.state).toBe('stopped');
    expect(m.cache.pin('done')!.state).toBe('done');
    const view = m.cache.view();
    expect([view.cloud.pinnedUsedBytes, view.pano.pinnedUsedBytes]).toEqual([10, 10]);
  });

  it('UT-527 インスタンスの削除はキャッシュも消し、ログアウトでは消さない(c. instances:remove)', async () => {
    const jobs = heldJob(true);
    const { m, id } = await withPins((i) => [row(i, 'done', 8, 'done')], {}, { runJob: jobs.runJob });
    await m.cache.createPin(id, 7, 'S', false);
    await waitIo();
    await m.cache.removeInstance('none');
    await m.b.instancesRemove(id);
    expect(jobs.runs[0]!.signal.aborted).toBe(true);
    expect(m.cache.pins).toEqual([]);
    const view = m.cache.view();
    expect([view.cloud.usedBytes, view.pano.usedBytes]).toEqual([0, 0]);
  });

  it.each([
    ['a. 上限 10', 10],
    ['b. 上限 0', 0],
  ] as const)('UT-528 サイトを開くと SiteSession へ点群の DiskCache を渡し、オンラインなら 5 秒後にそのサイトの PIN の確認を頼む(%s)', async (_n, limit) => {
    const jobs = heldJob(false);
    const { m } = await withPins((i) => [row(i, 's1', 7, 'done'), row(i, 's2', 8, 'done')], {}, { runJob: jobs.runJob });
    await m.b.settingsUpdate({ cacheLimits: { cloud: limit } });
    const given = vi.spyOn(m.cache, 'cloudCache');
    await m.b.sitesList();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await m.b.siteOpen(7);
    expect(given).toHaveBeenCalled();
    expect(given.mock.results.at(-1)!.value === null).toBe(limit === 0);
    await vi.advanceTimersByTimeAsync(4_999);
    expect(jobs.runs).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(jobs.runs.map((r) => [r.pin.id, r.mode])).toEqual([['s1', 'check']]);
    expect(m.cache.pin('s1')!.state).toBe('checking');
    expect(m.cache.pin('s2')!.state).toBe('done');
  });

  it('UT-528 サイトを開くと SiteSession へ点群の DiskCache を渡し、オンラインなら 5 秒後にそのサイトの PIN の確認を頼む(c. ログインが無い)', async () => {
    const jobs = heldJob(false);
    const { m } = await withPins((i) => [row(i, 's1', 7, 'done'), row(i, 's2', 8, 'done')], {}, { runJob: jobs.runJob });
    // キャッシュから開くための datasets の記録(空の一覧)を s1 の PIN の所属で置く。
    const body = new TextEncoder().encode('[]');
    const sha = createHash('sha256').update(body).digest('hex');
    const w = await m.cache.cloudCache()!.beginWrite(apiKey({ instanceId: (await m.b.instancesList()).selectedId!, siteId: 7, datasetId: null, kind: 'datasets', sha256: sha }), 's1');
    await w.write(body);
    await w.commit({ length: body.byteLength, sha256: sha });
    m.cache.pin('s1')!.site = { ...m.cache.pin('s1')!.site, datasetsSha: sha };
    m.b.authLogout();
    expect(await m.b.sitesList()).toMatchObject({ offline: 'notLoggedIn' });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    expect(await m.b.siteOpen(7)).toMatchObject({ offline: 'notLoggedIn' });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(jobs.runs).toHaveLength(0);
    expect(m.cache.pin('s1')!.state).toBe('done');
  });

  it('UT-530 キャッシュの口とイベントの戻りに秘密とパスが出ない', async () => {
    const consoles = (['log', 'info', 'warn', 'error', 'debug', 'trace'] as const).map((k) => vi.spyOn(console, k).mockImplementation(() => undefined));
    const views: unknown[] = [];
    const mode = { model: 'ok' };
    const secret = secretRoutes();
    const PREFIX = 'MARK_STORAGE_PREFIX';
    const { m, dir, call } = await withPins(() => [], {
      ...secret,
      'site/7/datasets': () => json([{ id: 1, name: 'n', point_cloud_type: 'POTREE2', reference_system_id: 9, storage_prefix: PREFIX }]),
      'site/7/site_model': () => (mode.model === 'ok' ? json({ buildings: [] }) : new Response('', { status: 500 })),
      'site/7/images': () => json([{ id: 1, dataset_id: 1, storage_file_path: `7/${PREFIX}/pano/1.nvr` }]),
      'pano/1.nvr': () => new Response(null, { status: 404 }),
    }, { send: (v) => void views.push(v) });
    m.b.setTokensForTest(URL_X, { accessToken: MARK.access, refreshToken: MARK.refresh });
    const results: unknown[] = [];
    await m.b.sitesList();
    const { handle } = await m.b.siteOpen(7);
    const pinned = await call(CHANNELS.cachePin, handle, false);
    results.push(pinned);
    await vi.waitFor(() => expect(m.cache.pin(pinned.value as string)!.state).toBe('done'), { timeout: 5_000 });
    mode.model = 'fail';
    results.push(await call(CHANNELS.cacheCheck, pinned.value));
    await vi.waitFor(() => expect(m.cache.pin(pinned.value as string)!.reason).toBe('server'), { timeout: 5_000 });
    results.push(await call(CHANNELS.cacheGet));
    const text = JSON.stringify([results, views, ...consoles.map((c) => c.mock.calls)]);
    expect(leakedMarks(text)).toEqual([]);
    expect(text).not.toContain(PREFIX);
    expect(text).not.toContain(dir);
    expect(text).not.toMatch(/(cloud|pano|api|map|icon)\|/);
    expect(views.length).toBeGreaterThan(0);
  });
});

// ---- オフライン(詳細設計 §8.10。fork D の受け持ち。他の describe と名前が重ならないよう ofl を冠す) ----
import { CacheService as OflCacheService } from '../../src/main/cache/cache-service.ts';
import { InstanceStore as OflInstanceStore } from '../../src/main/instance-store.ts';
import { OriginAllowlist as OflOriginAllowlist } from '../../src/main/network-guard.ts';
import { TokenStore as OflTokenStore } from '../../src/main/token-store.ts';
import type { ConnectivityChanged as OflConnectivityChanged } from '../../src/shared/bridge-api.ts';
import { brotliCompressSync as oflBrotli } from 'node:zlib';
import { fakeFetch as oflFakeFetch, fileRoute as oflFileRoute, jwt as oflJwt } from './ivion-fake.ts';
import { DATASETS as OFL_DATASETS, REAL_META as OFL_META, TRANSFORM as OFL_TRANSFORM, deferred as oflDeferred, memoryCache as oflMemoryCache, siteFixture as oflSiteFixture, tick as oflTick } from './site-fixture.ts';

const OFL_URL = 'https://x.example/iv';
const OFL_URL_B = 'https://y.example';
const OFL_RAW = new Uint8Array(72).fill(5);
const OFL_NODE = oflBrotli(OFL_RAW);
const oflSha = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');
const oflEnc = (v: unknown): Uint8Array => new TextEncoder().encode(JSON.stringify(v));
const oflNet = (): Promise<Response> => Promise.reject(new TypeError('fetch failed', { cause: new Error('net::ERR_CONNECTION_REFUSED') }));
const oflOctree = (): Route => {
  const body = new Uint8Array(1000);
  body.set(OFL_NODE, 100);
  body.set(OFL_NODE, 300);
  return (c) => {
    if (c.init.method === 'HEAD') return new Response(null, { status: 200, headers: { 'Content-Length': '1000', ETag: '"o1"' } });
    const r = /^bytes=(\d+)-(\d+)$/.exec(new Headers(c.init.headers).get('Range') ?? '');
    return r === null ? new Response(body as BodyInit, { status: 200 }) : new Response(body.slice(Number(r[1]), Number(r[2]) + 1) as BodyInit, { status: 206, headers: { 'Content-Range': `bytes ${r[1]}-${r[2]}/1000`, ETag: '"o1"' } });
  };
};
const OFL_DATA = (): Record<string, Route> => ({
  '/datasets': () => json(OFL_DATASETS),
  'signed/url': () => json({ url: 'https://cdn.example/base?sig=1', expires_at_millis: Date.now() + 3_600_000 }),
  affine_ref_sys: () => json(OFL_TRANSFORM),
  'cloud/metadata.json': () => json(OFL_META),
  'visibility/metadata.json': () => new Response(null, { status: 404 }),
  'cloud/hierarchy.bin': oflFileRoute(200, '"h1"'),
  'cloud/octree.bin': oflOctree(),
});
const oflNodeReq = (handle: number, offset = 100) => ({ handle, datasetId: 1, layer: 'cloud' as const, offset, size: OFL_NODE.length, requestId: offset + handle * 1000, expectedBytes: 72 });

/** 同じ応答から求まる今の版(UT-591 の「今の版」)。 */
async function oflVersion(): Promise<string> {
  const mc = oflMemoryCache();
  const s = oflSiteFixture({ 'cloud/hierarchy.bin': oflFileRoute(200, '"h1"'), 'cloud/octree.bin': oflOctree() }, { cacheRoutes: true, instanceId: 'v', cache: mc.cache });
  await s.session.listDatasets();
  await s.session.openDataset(1);
  await oflTick();
  return mc.writes.find((w) => w.key.includes('|hierarchy|0|'))!.key.split('|')[4]!;
}

interface OflPinDef {
  readonly siteId: number;
  readonly state: PinState;
  readonly instance?: 'A' | 'B';
  /** データセット ID と控えの版。 */
  readonly datasets?: readonly (readonly [number, string])[];
}

/** オフラインの試験の Backend。down の間はどの要求も届かない。PIN と記録は実物の CacheService に置く。 */
async function oflBackend(pins: readonly OflPinDef[], options: { routes?: Record<string, Route>; unpinnedSite?: number; runJob?: CacheServiceDeps['runJob']; openPathResult?: string } = {}) {
  const dir = tmp();
  const settings = new SettingsStore(dir);
  const instances = new OflInstanceStore(settings);
  const a = instances.add(OFL_URL, 'X');
  const b = instances.add(OFL_URL_B, 'Y');
  if (!a.ok || !b.ok) throw new Error('add');
  const ids = { A: a.instance.id, B: b.instance.id };
  const cacheDir = join(dir, 'cache');
  mkdirSync(cacheDir, { recursive: true });
  const datasetsBody = oflEnc([{ id: 1, label: 'T1', streamable: true, contentBox: null }, { id: 2, label: 'n2', streamable: true, contentBox: null }]);
  const transform = oflEnc(OFL_TRANSFORM);
  const metadata = oflEnc(OFL_META);
  const records: PinRecord[] = pins.map((p, i) => {
    const pin = newPin(`pin-${i}`, ids[p.instance ?? 'A'], p.siteId, `S${p.siteId}`, false);
    pin.state = p.state;
    pin.site = { name: `S${p.siteId}`, siteSha: null, datasetsSha: oflSha(datasetsBody), siteModelSha: null };
    pin.datasets = (p.datasets ?? [[1, 'v1']]).map(([datasetId, version]) => ({ datasetId, version, hierarchyDigest: 'x', transformSha: oflSha(transform), metadataSha: oflSha(metadata), visibilityMetadataSha: null, gridmap: null, bytes: 0, complete: true }));
    return pin;
  });
  writeFileSync(join(cacheDir, LEDGER_FILE), serializeLedger(records));
  const state = { down: false };
  const f = oflFakeFetch({
    'version.json': () => json({ version: '12.1.6' }),
    '/api/sites': () => json([1, 2, 3, 4, 5, 6, 7, 8, 9].map((id) => ({ id, name: `S${id}` }))),
    refresh_access_token: () => json({ access_token: 'opaque' }),
    update_refresh_token: () => new Response('', { status: 400 }),
    ...OFL_DATA(),
    ...options.routes,
  });
  const fetch = (url: string, init: RequestInit): Promise<Response> => {
    if (state.down) {
      f.calls.push({ url, init });
      return oflNet();
    }
    return f.fetch(url, init);
  };
  const events: OflConnectivityChanged[] = [];
  const jobs: { pinId: string; mode: string }[] = [];
  const cache = new OflCacheService({ dir: cacheDir, settings, send: () => undefined, runJob: options.runJob ?? (async (ctx: PinJobContext) => void jobs.push({ pinId: ctx.pin.id, mode: ctx.mode })) });
  const opened: { how: 'file' | 'folder'; path: string }[] = [];
  const backend = new Backend({ cache, openPath: async (path) => (opened.push({ how: 'file', path }), options.openPathResult ?? ''), showItemInFolder: (path) => void opened.push({ how: 'folder', path }), sendConnectivity: (e) => void events.push(e), volumes: new VolumeStore(dir), measures: new MeasureStore(dir), settings, instances, tokens: new OflTokenStore(dir, fakeSafeStorage()), allowlist: new OflOriginAllowlist(), fetch, resolveHost: async () => ['8.8.8.8'], openExternal: () => undefined, osLanguage: 'ja', send: () => undefined });
  await cache.ready;
  const disk = cache.cloudCache()!;
  const write = async (key: { text: string; hash: string }, bytes: Uint8Array, pinId: string | null): Promise<void> => {
    const w = await disk.beginWrite(key, pinId);
    await w.write(bytes);
    await w.commit({ length: bytes.length, sha256: oflSha(bytes) });
  };
  for (const pin of records) {
    const live = cache.pin(pin.id)!;
    const id = { instanceId: live.instanceId, siteId: live.siteId };
    await write(apiKey({ ...id, datasetId: null, kind: 'datasets', sha256: oflSha(datasetsBody) }), datasetsBody, pin.id);
    for (const d of live.datasets) {
      await write(apiKey({ ...id, datasetId: d.datasetId, kind: 'affine_ref_sys', sha256: oflSha(transform) }), transform, pin.id);
      await write(apiKey({ ...id, datasetId: d.datasetId, kind: 'metadata', sha256: oflSha(metadata) }), metadata, pin.id);
      await write(cloudKey({ ...id, datasetId: d.datasetId, version: d.version, layer: 'cloud', file: 'hierarchy', offset: 0, size: 22 }), new Uint8Array(22), pin.id);
      await write(cloudKey({ ...id, datasetId: d.datasetId, version: d.version, layer: 'cloud', file: 'octree', offset: 100, size: OFL_NODE.length }), OFL_NODE, pin.id);
    }
    // 起動時の突き合わせは記録を置く前に走るので、宣言した状態へ戻す。
    live.state = pins[records.indexOf(pin)]!.state;
    live.reason = null;
  }
  if (options.unpinnedSite !== undefined) {
    const id = { instanceId: ids.A, siteId: options.unpinnedSite };
    for (const v of ['v1', await oflVersion()]) await write(cloudKey({ ...id, datasetId: 1, version: v, layer: 'cloud', file: 'octree', offset: 100, size: OFL_NODE.length }), OFL_NODE, null);
  }
  const login = (which: 'A' | 'B' = 'A', tokens: { accessToken?: string; refreshToken?: string } = {}) => backend.setTokensForTest(which === 'A' ? OFL_URL : OFL_URL_B, { accessToken: 'opaque', refreshToken: 'r', ...tokens });
  const fetchCount = () => f.calls.length;
  const refreshes = () => f.calls.filter((c) => c.url.includes('refresh_access_token')).length;
  return { b: backend, cache, disk, ids, state, f, events, jobs, login, fetchCount, refreshes, opened, dir };
}

/** ログインして選び、サイトの一覧を読んでサイトとデータセットをオンラインで開く。 */
async function oflOpenOnline(m: Awaited<ReturnType<typeof oflBackend>>, siteId: number, datasets: readonly number[] = [1]) {
  m.login();
  m.b.instancesSelect(m.ids.A);
  await m.b.sitesList();
  const { handle } = await m.b.siteOpen(siteId);
  for (const d of datasets) await m.b.datasetOpen(handle, d);
  return handle;
}

describe('UT-591 真になると PIN していないサイトは閉じ、PIN のサイトは goOffline で続け、版の違うデータセットを reopenDatasets に載せる', () => {
  it('a. PIN していないサイトは要求が network で終わると閉じる', async () => {
    const m = await oflBackend([]);
    const handle = await oflOpenOnline(m, 5);
    m.state.down = true;
    expect(await m.b.sitesList()).toEqual({ sites: [], offline: 'unreachable' });
    expect(m.events.at(-1)).toMatchObject({ instanceId: m.ids.A, connectivity: 'offline', reason: 'unreachable', closedSiteId: 5 });
    expect(() => m.b.datasetOpen(handle, 1)).toThrow('aborted');
  });
  it('b. 完了の PIN のサイトは閉じずに goOffline し、版の違う B を reopenDatasets に載せる。真のままの次の失敗では送らない', async () => {
    const v = await oflVersion();
    const m = await oflBackend([{ siteId: 1, state: 'done', datasets: [[1, v], [2, 'old']] }]);
    const handle = await oflOpenOnline(m, 1, [1, 2]);
    m.state.down = true;
    await m.b.sitesList();
    const event = m.events.at(-1)!;
    expect(event).toMatchObject({ connectivity: 'offline', reason: 'unreachable', reopenDatasets: [2] });
    expect(event.closedSiteId).toBeUndefined();
    const before = m.fetchCount();
    expect(await m.b.cloudReadNode(oflNodeReq(handle))).toHaveLength(72);
    expect(m.fetchCount()).toBe(before);
    const count = m.events.length;
    await m.b.sitesList();
    expect(m.events).toHaveLength(count);
  });
  it('c. 同じ状態でログアウトすると reason が notLoggedIn', async () => {
    const v = await oflVersion();
    const m = await oflBackend([{ siteId: 1, state: 'done', datasets: [[1, v], [2, 'old']] }]);
    const handle = await oflOpenOnline(m, 1, [1, 2]);
    m.b.authLogout();
    expect(m.events.at(-1)).toMatchObject({ connectivity: 'offline', reason: 'notLoggedIn', reopenDatasets: [2] });
    expect(await m.b.cloudReadNode(oflNodeReq(handle))).toHaveLength(72);
  });
  it('d. 中断の PIN のサイトを開いたままログアウトすると閉じる', async () => {
    const m = await oflBackend([{ siteId: 4, state: 'stopped' }]);
    const handle = await oflOpenOnline(m, 4);
    m.b.authLogout();
    expect(m.events.at(-1)).toMatchObject({ reason: 'notLoggedIn', closedSiteId: 4 });
    expect(() => m.b.datasetOpen(handle, 1)).toThrow('aborted');
  });
});

describe('UT-592 偽に戻ると goOnline と開いているサイトの PIN の差分の確認を行い、戻りの試しは決まった契機で 1 回走る', () => {
  const offlineState = async () => {
    const v = await oflVersion();
    const m = await oflBackend([{ siteId: 1, state: 'done', datasets: [[1, v], [2, 'old']] }, { siteId: 2, state: 'done' }]);
    const handle = await oflOpenOnline(m, 1, [1, 2]);
    m.state.down = true;
    await m.b.sitesList();
    m.state.down = false;
    return { m, handle };
  };
  it('a. auth:retry で更新が成功すると goOnline・確認・online の知らせ', async () => {
    const { m, handle } = await offlineState();
    const r = m.refreshes();
    await m.b.authRetry();
    expect(m.refreshes()).toBe(r + 1);
    await vi.waitFor(() => expect(m.jobs).toEqual([{ pinId: 'pin-0', mode: 'check' }]));
    expect(m.events.at(-1)).toMatchObject({ connectivity: 'online', reason: null });
    expect(m.f.calls.filter((c) => c.url.endsWith('/api/site/1/datasets')).length).toBeGreaterThanOrEqual(2);
    // オンラインで開き直す。
    expect((await m.b.datasetOpen(handle, 2)).versionChanged).toBe(true);
  });
  it('b. instances:select で選び直すと更新を 1 回試す', async () => {
    const { m } = await offlineState();
    const r = m.refreshes();
    m.b.instancesSelect(m.ids.A);
    await vi.waitFor(() => expect(m.refreshes()).toBe(r + 1));
  });
  it('c. sites:list で更新を 1 回試し、キャッシュから返す', async () => {
    const { m } = await offlineState();
    const r = m.refreshes();
    expect((await m.b.sitesList()).offline).toBe('unreachable');
    await vi.waitFor(() => expect(m.refreshes()).toBe(r + 1));
  });
  it('d. ログインの無い状態で開いた PIN のサイトもログインの完了で goOnline と確認が起きる', async () => {
    const m = await oflBackend([{ siteId: 1, state: 'done' }, { siteId: 2, state: 'done' }]);
    m.b.instancesSelect(m.ids.A);
    expect((await m.b.sitesList()).offline).toBe('notLoggedIn');
    const opened = await m.b.siteOpen(1);
    expect(opened.offline).toBe('notLoggedIn');
    m.login();
    await vi.waitFor(() => expect(m.jobs).toEqual([{ pinId: 'pin-0', mode: 'check' }]));
    expect(m.events.at(-1)).toMatchObject({ connectivity: 'online', reason: null });
    expect(m.f.calls.some((c) => c.url.endsWith('/api/site/1/datasets'))).toBe(true);
  });
});

describe('UT-593 真の sites:list は IVION へ問い合わせず、PIN が完了か差分ありのサイトだけを返す', () => {
  const STATES: PinState[] = ['queued', 'estimating', 'shortage', 'fetching', 'done', 'stopped', 'checking', 'diff'];
  const all = () => [...STATES.map((state, i) => ({ siteId: i + 1, state })), { siteId: 9, state: 'done' as PinState, instance: 'B' as const }];
  it('a. ログアウトの状態は fetch を呼ばずに完了と差分ありを返す', async () => {
    const m = await oflBackend(all());
    m.b.instancesSelect(m.ids.A);
    const before = m.fetchCount();
    expect(await m.b.sitesList()).toEqual({ sites: [{ id: 5, name: 'S5', description: '' }, { id: 8, name: 'S8', description: '' }], offline: 'notLoggedIn' });
    expect(m.fetchCount()).toBe(before);
  });
  it('b. ログイン済みでこの要求が network で終わると unreachable', async () => {
    const m = await oflBackend(all());
    m.login();
    m.b.instancesSelect(m.ids.A);
    m.state.down = true;
    expect(await m.b.sitesList()).toEqual({ sites: [{ id: 5, name: 'S5', description: '' }, { id: 8, name: 'S8', description: '' }], offline: 'unreachable' });
  });
  it('c. PIN が無ければ空の一覧', async () => {
    const m = await oflBackend([]);
    m.b.instancesSelect(m.ids.A);
    expect(await m.b.sitesList()).toEqual({ sites: [], offline: 'notLoggedIn' });
  });
  it('d. オンラインなら IVION の一覧で offline が無い', async () => {
    const m = await oflBackend(all());
    m.login();
    m.b.instancesSelect(m.ids.A);
    const list = await m.b.sitesList();
    expect(list.offline).toBeUndefined();
    expect(list.sites).toHaveLength(9);
  });
});

describe('UT-594 真の site:open は版の確認を飛ばし、PIN の datasets の記録から開き、自動の確認をしない', () => {
  it('戻りの試しの応答を止めたまま開く', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const held = oflDeferred<Response>();
    let hold = false;
    const m = await oflBackend([{ siteId: 1, state: 'done', datasets: [[1, 'v1']] }], { routes: { refresh_access_token: () => (hold ? held.promise : json({ access_token: 'opaque' })) } });
    m.login();
    m.b.instancesSelect(m.ids.A);
    m.state.down = true;
    await m.b.sitesList();
    m.state.down = false;
    hold = true;
    const before = m.f.calls.length;
    expect((await m.b.sitesList()).sites.map((s) => s.id)).toEqual([1]);
    const opened = await m.b.siteOpen(1);
    // 控えに無いデータセット(2)はキャッシュから描けないので streamable が偽(詳細設計 §8.10.3)。
    expect(opened).toEqual({ handle: opened.handle, datasets: [{ id: 1, label: 'T1', streamable: true }, { id: 2, label: 'n2', streamable: false }], offline: 'unreachable', recordKey: m.ids.A, capabilities: IVION_CAPABILITIES });
    const since = m.f.calls.slice(before).map((c) => c.url);
    expect(since.filter((u) => u.includes('version.json') || u.includes('/datasets'))).toEqual([]);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(m.jobs).toEqual([]);
    held.resolve(new Response('', { status: 503 }));
  });
});

describe('UT-500 接続できないとき、PIN が完了か差分ありのサイトは開けて描け、PIN していないサイトと中断の PIN のサイトは開けない', () => {
  it('s1・s2 は開けて描け、s3・s4 は開けない', async () => {
    const m = await oflBackend([{ siteId: 1, state: 'done' }, { siteId: 2, state: 'diff' }, { siteId: 4, state: 'stopped' }], { unpinnedSite: 3 });
    m.login();
    m.b.instancesSelect(m.ids.A);
    m.state.down = true;
    expect((await m.b.sitesList()).sites.map((s) => s.id)).toEqual([1, 2]);
    const before = m.fetchCount();
    for (const siteId of [1, 2]) {
      const { handle } = await m.b.siteOpen(siteId);
      await m.b.datasetOpen(handle, 1);
      expect(Buffer.from(await m.b.cloudReadNode(oflNodeReq(handle))).equals(Buffer.from(OFL_RAW))).toBe(true);
    }
    expect(m.fetchCount()).toBe(before);
    const hits = m.disk.stats.hits;
    for (const siteId of [3, 4]) await expect(m.b.siteOpen(siteId)).rejects.toMatchObject({ kind: 'invalidArgument' });
    expect(m.disk.stats.hits).toBe(hits);
  });
});

describe('UT-598 真の間、PIN の解除と消去は受け、開いているサイトの PIN を解除するとサイトを閉じる。仕事は届かないと中断', () => {
  it('a. オフラインで開いているサイトの PIN の解除は行を消してサイトを閉じ、closedSiteId で知らせる', async () => {
    const m = await oflBackend([{ siteId: 1, state: 'done' }]);
    m.b.instancesSelect(m.ids.A);
    await m.b.sitesList();
    const { handle } = await m.b.siteOpen(1);
    await m.b.cacheUnpin('pin-0');
    expect(m.cache.pin('pin-0')).toBeUndefined();
    expect(() => m.b.datasetOpen(handle, 1)).toThrow('aborted');
    expect(m.events.at(-1)).toMatchObject({ closedSiteId: 1, reason: 'notLoggedIn' });
  });
  it('b. オフラインで cache:clear は PIN していない記録を消す', async () => {
    const m = await oflBackend([{ siteId: 1, state: 'done' }], { unpinnedSite: 3 });
    m.b.instancesSelect(m.ids.A);
    const unpinned = cloudKey({ instanceId: m.ids.A, siteId: 3, datasetId: 1, version: 'v1', layer: 'cloud', file: 'octree', offset: 100, size: OFL_NODE.length });
    expect(m.disk.has(unpinned.text)).toBe(true);
    await m.b.cacheClear('cloud');
    expect(m.disk.has(unpinned.text)).toBe(false);
    expect(m.disk.usage().pinnedUsedBytes).toBeGreaterThan(0);
  });
  it('c. オンラインで開いているサイトの PIN の解除は行を消し、サイトは開いたまま', async () => {
    const m = await oflBackend([{ siteId: 1, state: 'done' }]);
    const handle = await oflOpenOnline(m, 1);
    await m.b.cacheUnpin('pin-0');
    expect(m.cache.pin('pin-0')).toBeUndefined();
    await expect(m.b.datasetOpen(handle, 1)).resolves.toMatchObject({ visibility: null });
  });
  it('d. 取得中の仕事の要求が network で終わると中断', async () => {
    const gate = oflDeferred<void>();
    const holder = { m: null as Awaited<ReturnType<typeof oflBackend>> | null };
    const m = await oflBackend([], {
      runJob: async (ctx) => void (await (await import('../../src/main/cache/pin-job.ts')).runPinJob(ctx)),
      routes: {
        '/datasets': async () => {
          if (holder.m?.state.down !== true) return json(OFL_DATASETS);
          await gate.promise;
          return oflNet();
        },
      },
    });
    holder.m = m;
    const handle = await oflOpenOnline(m, 6);
    m.state.down = false;
    const pinned = (async () => {
      const id = await m.b.cachePin(handle, false);
      return id;
    })();
    const id = await pinned;
    m.state.down = true;
    gate.resolve();
    await vi.waitFor(() => expect(m.cache.pin(id)!.state).toBe('stopped'));
  });
});

describe('UT-W214 Backend の接続の切り替わりの分岐', () => {
  it('a. サイトを開いていないまま真になると closedSiteId・reopenDatasets を載せない', async () => {
    const m = await oflBackend([]);
    m.login();
    m.b.instancesSelect(m.ids.A);
    m.state.down = true;
    await m.b.sitesList();
    const e = m.events.at(-1)!;
    expect(e).toMatchObject({ connectivity: 'offline', reason: 'unreachable' });
    expect([e.closedSiteId, e.reopenDatasets]).toEqual([undefined, undefined]);
  });
  it('b. offline の間に更新が拒否されると reason が notLoggedIn に変わって知らせる', async () => {
    let reject = false;
    const m = await oflBackend([], { routes: { refresh_access_token: () => (reject ? new Response('', { status: 401 }) : json({ access_token: 'opaque' })) } });
    m.login();
    m.b.instancesSelect(m.ids.A);
    m.state.down = true;
    await m.b.sitesList();
    m.state.down = false;
    reject = true;
    await m.b.authRetry().catch(() => undefined);
    expect(m.events.slice(-2).map((e) => e.reason)).toEqual(['unreachable', 'notLoggedIn']);
  });
  it('c. 選択していないインスタンスが真になっても開いているサイトに触れない', async () => {
    const m = await oflBackend([], { routes: { refresh_access_token: (c) => (String(c.init.body).includes('rb') ? new Response('', { status: 401 }) : json({ access_token: 'opaque' })) } });
    const handle = await oflOpenOnline(m, 5);
    // B のアクセストークンは期限切れで、更新は拒否される(未ログインへ戻る)。
    m.login('B', { accessToken: oflJwt({ exp: Math.floor(Date.now() / 1000) - 10 }), refreshToken: 'rb' });
    await vi.waitFor(() => expect(m.events.some((e) => e.instanceId === m.ids.B && e.reason === 'notLoggedIn')).toBe(true));
    for (const e of m.events.filter((x) => x.instanceId === m.ids.B)) expect(e.closedSiteId).toBeUndefined();
    await expect(m.b.datasetOpen(handle, 1)).resolves.toMatchObject({ visibility: null });
  });
  it('d. 真の間にもう一度契機が来ても goOffline を重ねない', async () => {
    const v = await oflVersion();
    const m = await oflBackend([{ siteId: 1, state: 'done', datasets: [[1, v], [2, 'old']] }]);
    const handle = await oflOpenOnline(m, 1, [1, 2]);
    m.state.down = true;
    await m.b.sitesList();
    expect(m.events.at(-1)!.reopenDatasets).toEqual([2]);
    m.b.authLogout();
    const e = m.events.at(-1)!;
    expect(e.reason).toBe('notLoggedIn');
    expect([e.reopenDatasets, e.closedSiteId]).toEqual([undefined, undefined]);
    expect(await m.b.cloudReadNode(oflNodeReq(handle))).toHaveLength(72);
  });
});

describe('体積の記録の口(詳細設計 §11.10)', () => {
  const overIpc = (b: Backend) => {
    const { ipcMain, routes } = fakeIpcMain();
    registerIpc(ipcMain, () => appContents, b);
    return (ch: string, ...a: unknown[]) => routes.get(ch)!(event(), ...a) as Promise<{ ok: boolean; value?: unknown; error?: { kind: string; status?: number } }>;
  };
  const open = async (b: Backend, site = 7): Promise<number> => {
    await b.sitesList();
    return (await b.siteOpen(site)).handle;
  };

  it('UT-958 volume:* は開いているサイトの handle だけを受け、記録はそのサイトに閉じる', async () => {
    const dir = tmp();
    const m = backend({}, dir);
    loggedIn(m);
    const call = overIpc(m.b);
    const a = await open(m.b, 7);
    expect(await call(CHANNELS.volumeSave, a, validVolumeSave())).toMatchObject({ ok: true, value: { saved: expect.any(String) } });
    const listed = await call(CHANNELS.volumeList, a);
    expect((listed.value as { items: unknown[] }).items).toHaveLength(1);
    const b = await open(m.b, 8);
    expect((await call(CHANNELS.volumeList, b)).value).toEqual({ items: [], reset: false });
    for (const [ch, args] of [
      [CHANNELS.volumeList, [a]],
      [CHANNELS.volumeLoad, [a, 'x']],
      [CHANNELS.volumeSave, [a, validVolumeSave()]],
      [CHANNELS.volumeDelete, [a, 'x']],
    ] as const)
      expect(await call(ch, ...args), ch).toEqual({ ok: false, error: { kind: 'aborted' } });
    expect(await call(CHANNELS.volumeLoad, b, 'none')).toEqual({ ok: false, error: { kind: 'notFound' } });
    expect(await call(CHANNELS.volumeDelete, b, 'none')).toEqual({ ok: false, error: { kind: 'notFound' } });
    // 作り直した Backend(再起動)でも A の記録が残る。
    const again = backend({}, dir);
    again.b.instancesSelect((await again.b.instancesList()).instances[0]!.id);
    again.b.setTokensForTest('https://x.example/iv', { accessToken: 'opaque', refreshToken: 'r' });
    const a2 = await open(again.b, 7);
    expect((again.b.volumeList(a2).items)).toHaveLength(1);
  });

  it('UT-959 インスタンスの削除で記録を消し、ログアウトでは消さない', async () => {
    const dir = tmp();
    const m = backend({}, dir);
    const A = m.b.instancesAdd('https://a.example', 'A');
    const B = m.b.instancesAdd('https://b.example', 'B');
    for (const v of [A, B]) {
      m.b.setTokensForTest(v.url, { accessToken: 'opaque', refreshToken: 'r' });
      m.b.instancesSelect(v.id);
      m.b.volumeSave(await open(m.b), validVolumeSave());
    }
    m.b.instancesSelect(A.id);
    m.b.authLogout();
    m.b.setTokensForTest(A.url, { accessToken: 'opaque', refreshToken: 'r' });
    m.b.instancesSelect(A.id);
    expect(m.b.volumeList(await open(m.b)).items).toHaveLength(1);
    m.b.instancesRemove(A.id);
    expect(existsSync(join(dir, 'volumes', A.id))).toBe(false);
    m.b.instancesSelect(B.id);
    expect(m.b.volumeList(await open(m.b)).items).toHaveLength(1);
  });

  it('UT-960 volume:* の戻りに秘密とパスを載せず、書けないときは storage', async () => {
    const consoles = (['log', 'info', 'warn', 'error', 'debug', 'trace'] as const).map((k) => vi.spyOn(console, k).mockImplementation(() => undefined));
    const dir = tmp();
    const m = backend(secretRoutes(), dir);
    const v = m.b.instancesAdd('https://x.example', 'X');
    m.b.setTokensForTest('https://x.example', { accessToken: MARK.access, refreshToken: MARK.refresh });
    m.b.instancesSelect(v.id);
    const call = overIpc(m.b);
    const h = await open(m.b);
    const saved = await call(CHANNELS.volumeSave, h, validVolumeSave());
    const id = (saved.value as { saved: string }).saved;
    const results = [saved, await call(CHANNELS.volumeList, h), await call(CHANNELS.volumeLoad, h, id), await call(CHANNELS.volumeDelete, h, id)];
    expect(results.every((r) => r.ok)).toBe(true);
    const text = JSON.stringify(results, (_k, x: unknown) => (ArrayBuffer.isView(x) ? [...(x as Uint8Array)] : x)) + JSON.stringify(consoles.map((c) => c.mock.calls));
    expect(leakedMarks(text)).toEqual([]);
    expect(text).not.toContain(dir);
    // 保存したファイルに目印が無い。
    await call(CHANNELS.volumeSave, h, validVolumeSave({ record: volumeRecordInput({ name: 'keep' }) }));
    const files: string[] = [];
    const walk = (d: string): void => {
      for (const f of readdirSync(d)) statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : files.push(join(d, f));
    };
    walk(join(dir, 'volumes'));
    for (const f of files) expect(leakedMarks(readFileSync(f, 'latin1')), f).toEqual([]);
    // 置き場を書けなくする(フォルダをファイルに置き換える)。
    rmSync(join(dir, 'volumes'), { recursive: true, force: true });
    writeFileSync(join(dir, 'volumes'), 'x');
    expect(await call(CHANNELS.volumeSave, h, validVolumeSave())).toEqual({ ok: false, error: { kind: 'storage' } });
  });
});

describe('計測の口(詳細設計 §13.4)', () => {
  const pm = (id: string, over: Record<string, unknown> = {}) => ({ id, kind: 'polyline', name: `n-${id}`, visible: true, points: [[0, 0, 0], [3, 4, 0]], createdAt: 5, ...over });
  /** ログイン済みでサイト 7 を開き、受け口を通して呼ぶ。 */
  const opened = async (dir = tmp()) => {
    const m = backend({}, dir);
    const v = loggedIn(m);
    await m.b.sitesList();
    const { handle } = await m.b.siteOpen(7);
    const { ipcMain, routes } = fakeIpcMain();
    registerIpc(ipcMain, () => appContents, m.b);
    const call = (ch: string, ...a: unknown[]) => routes.get(ch)!(event(), ...a) as Promise<{ ok: boolean; value?: unknown; error?: unknown }>;
    return { m, v, handle, call, dir, file: join(dir, 'measurements', v.id, '7.json') };
  };
  const listFiles = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? [`${e.name}/`, ...listFiles(join(dir, e.name)).map((f) => `${e.name}/${f}`)] : [e.name]));

  it('UT-1162 measure の 3 つの口は handle を選択中のインスタンスとサイトに引いて読み書きする', async () => {
    const { handle, call, file, dir, v } = await opened();
    expect(await call(CHANNELS.measurePut, handle, pm('a'))).toEqual({ ok: true, value: { measurement: pm('a'), saved: true } });
    expect(await call(CHANNELS.measurePut, handle, pm('b'))).toMatchObject({ ok: true, value: { saved: true } });
    expect(await call(CHANNELS.measureRemove, handle, 'a')).toEqual({ ok: true, value: { saved: true } });
    expect(await call(CHANNELS.measureList, handle)).toEqual({ ok: true, value: { measurements: [pm('b')], loadFailed: false } });
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ version: 1, measurements: [pm('b')] });
    // 保存の失敗: 置き場のフォルダをファイルに替えて書けなくする。
    rmSync(join(dir, 'measurements', v.id), { recursive: true });
    writeFileSync(join(dir, 'measurements', v.id), 'x');
    expect(await call(CHANNELS.measurePut, handle, pm('c'))).toEqual({ ok: true, value: { measurement: pm('c'), saved: false } });
  });

  it('UT-1163 measure の口は閉じたサイトを aborted、形と上限の外と無い id を invalidArgument で拒む', async () => {
    const { m, handle, call, file } = await opened();
    const aborted = { ok: false, error: { kind: 'aborted' } };
    const bad = { ok: false, error: { kind: 'invalidArgument' } };
    // 999 件のファイルを先に置き(読むのは最初の口の時点)、1 件足して 1,000 件にする。
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify({ version: 1, measurements: Array.from({ length: 999 }, (_, i) => pm(`m${i}`)) }));
    expect(await call(CHANNELS.measurePut, handle, pm('a'))).toMatchObject({ ok: true });
    const full = readFileSync(file, 'utf8');
    expect(await call(CHANNELS.measurePut, handle, pm('x', { points: [[0, 0, 0]] }))).toEqual(bad);
    expect(await call(CHANNELS.measureRemove, handle, 'none')).toEqual(bad);
    expect(readFileSync(file, 'utf8')).toBe(full);
    expect(await call(CHANNELS.measurePut, handle, pm('over'))).toEqual(bad);
    expect(readFileSync(file, 'utf8')).toBe(full);
    expect((m.b.measureList(handle).measurements as unknown[]).length).toBe(1000);
    m.b.siteClose();
    expect(await call(CHANNELS.measureList, handle)).toEqual(aborted);
    expect(await call(CHANNELS.measurePut, handle, pm('a'))).toEqual(aborted);
    expect(await call(CHANNELS.measureRemove, handle, 'a')).toEqual(aborted);
  });

  it('UT-1164 instances:remove は計測を消し、ログアウトとサイトの切り替えでは消さない', async () => {
    const { m, v, handle, call, dir, file } = await opened();
    await call(CHANNELS.measurePut, handle, pm('a'));
    // a. 別のサイトを開き直して 7 へ戻る。
    await m.b.siteOpen(8);
    const back = await m.b.siteOpen(7);
    expect(m.b.measureList(back.handle).measurements).toEqual([pm('a')]);
    // b. ログアウトしてログインし直す。
    m.b.authLogout();
    m.b.setTokensForTest('https://x.example/iv', { accessToken: 'opaque', refreshToken: 'r' });
    await m.b.sitesList();
    const again = await m.b.siteOpen(7);
    expect(m.b.measureList(again.handle).measurements).toEqual([pm('a')]);
    expect(existsSync(file)).toBe(true);
    // c. インスタンスの削除。
    m.b.instancesRemove(v.id);
    expect(existsSync(join(dir, 'measurements', v.id))).toBe(false);
  });

  it('UT-1165 ファイルのパスにレンダラの文字列を入れない', async () => {
    const { handle, call, dir, file, v } = await opened();
    const before = new Set(listFiles(dir));
    expect(await call(CHANNELS.measurePut, handle, pm('../../x', { name: '..\\a/b' }))).toMatchObject({ ok: true });
    const added = listFiles(dir).filter((f) => !before.has(f));
    expect(added.sort()).toEqual([`measurements/`, `measurements/${v.id}/`, `measurements/${v.id}/7.json`].sort());
    expect(readFileSync(file, 'utf8')).toContain('../../x');
  });
});

// ---- POI(詳細設計 §9.3)----

describe('UT-617 pois:list と poi:icon の引数は handle と iconId の整数だけを受ける', () => {
  const setup = () => {
    const { ipcMain, routes } = fakeIpcMain();
    const handlers = allHandlers();
    registerIpc(ipcMain, () => appContents, handlers as unknown as IpcHandlers);
    return { call: (ch: string, ...a: unknown[]) => routes.get(ch)!(event(), ...a), handlers };
  };

  it('型の違いは invalidArgument でハンドラ本体を呼ばない。正しい引数だけが渡る', async () => {
    const { call, handlers } = setup();
    for (const args of [[], ['1'], [-1], [1.5], [null]]) expect(await call(CHANNELS.poisList, ...args), JSON.stringify(args)).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    for (const args of [[1], [1, '1'], [1, -1], [1, 'https://ivion.example/img/a.png'], ['1', 0]]) expect(await call(CHANNELS.poiIcon, ...args), JSON.stringify(args)).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(handlers['poisList']).not.toHaveBeenCalled();
    expect(handlers['poiIcon']).not.toHaveBeenCalled();
    expect(await call(CHANNELS.poisList, 1)).toEqual({ ok: true, value: 'done' });
    expect(await call(CHANNELS.poiIcon, 1, 0)).toEqual({ ok: true, value: 'done' });
    expect(handlers['poisList']).toHaveBeenCalledWith(1);
    expect(handlers['poiIcon']).toHaveBeenCalledWith(1, 0);
  });
});

describe('UT-618 POI とアイコンの取得を通しても、戻りとログに URL とトークンが出ず、通信先がインスタンスだけ', () => {
  it('ログイン → site:open → pois:list → 全 iconId の poi:icon', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((k) => vi.spyOn(console, k).mockImplementation(() => undefined));
    const instance = 'https://ivion.example';
    const rows = [...POI_ROWS, { id: 9, scs_location: [0, 0, 1], titles: {}, descriptions: {}, poi_type_id: null, icon: `data:image/png;base64,AA==`, importance: 0, updated_date: 0, attributes: {} }];
    const m = await backendFixture(poiRoutes({ '/api/site/7/pois': () => json(rows) }), [instance]);
    const handle = await m.openSite(7);
    const results: unknown[] = [];
    const list = await m.call(CHANNELS.poisList, handle);
    results.push(list);
    expect(list.ok).toBe(true);
    const value = (list as { value: PoiList }).value;
    const ids = new Set([...value.pois, ...value.types].map((p) => p.iconId).filter((id): id is number => id !== null));
    // icon が null の種別は既定の POI のアイコン(img/poi_navvis/generic_poi.png)を指すので 3 つ(UT-5100)。
    expect(ids.size).toBe(3);
    for (const id of ids) {
      const icon = await m.call(CHANNELS.poiIcon, handle, id);
      expect(icon.ok).toBe(true);
      results.push(icon);
    }
    const text = JSON.stringify(results) + spies.flatMap((s) => s.mock.calls.map((c) => JSON.stringify(c))).join('\n');
    for (const word of [POI_MARK, 'opaque', 'img/', '.png', 'cdn.example', 'data:', 'https:']) expect(text, word).not.toContain(word);
    expect(m.f.calls.every((c) => c.url.startsWith(`${instance}/`))).toBe(true);
    expect(m.f.calls.some((c) => /x_authorization/i.test(c.url))).toBe(false);
    expect(m.f.calls.every((c) => (c.init.method ?? 'GET') === 'GET')).toBe(true);
  });
});

describe('UT-4530 cache:delete-scope の口と Backend: 形の検査、PIN を残す・消す、オフラインで開いているサイトの PIN を消すと閉じる', () => {
  it('a. 形の違う引数はハンドラを呼ばずに invalidArgument', async () => {
    const { ipcMain, routes } = fakeIpcMain();
    const handlers = allHandlers();
    registerIpc(ipcMain, () => appContents, handlers as unknown as IpcHandlers);
    for (const bad of [undefined, null, 'i', { instanceId: '', siteId: null, keepPins: true }, { instanceId: 'a|b', siteId: null, keepPins: true }, { instanceId: 'i', siteId: -1, keepPins: true }, { instanceId: 'i', siteId: 1.5, keepPins: true }, { instanceId: 'i', siteId: null, keepPins: 'yes' }]) {
      expect(await routes.get(CHANNELS.cacheDeleteScope)!(event(), bad)).toMatchObject({ ok: false, error: { kind: 'invalidArgument' } });
    }
    expect(handlers['cacheDeleteScope']).not.toHaveBeenCalled();
    expect(await routes.get(CHANNELS.cacheDeleteScope)!(event(), { instanceId: 'i', siteId: 3, keepPins: false })).toEqual({ ok: true, value: 'done' });
    expect(handlers['cacheDeleteScope']).toHaveBeenCalledWith({ instanceId: 'i', siteId: 3, keepPins: false });
  });
  it('b. インスタンス単位で PIN を残すと PIN していない記録だけ消え、cache:usage は PIN のサイトだけを返す', async () => {
    const m = await oflBackend([{ siteId: 1, state: 'done' }], { unpinnedSite: 3 });
    const unpinned = cloudKey({ instanceId: m.ids.A, siteId: 3, datasetId: 1, version: 'v1', layer: 'cloud', file: 'octree', offset: 100, size: OFL_NODE.length });
    expect((await m.b.cacheUsage()).map((r) => r.siteId).sort()).toEqual([1, 3]);
    const r = await m.b.cacheDeleteScope({ instanceId: m.ids.A, siteId: null, keepPins: true });
    expect(r).toMatchObject({ removedPins: 0 });
    expect(r.deletedCount).toBeGreaterThan(0);
    expect(m.disk.has(unpinned.text)).toBe(false);
    expect(m.cache.pin('pin-0')).toBeDefined();
    const rows = await m.b.cacheUsage();
    expect(rows.map((x) => x.siteId)).toEqual([1]);
    expect(rows[0]!.usedBytes).toBe(rows[0]!.pinnedBytes);
  });
  it('c. オフラインで開いているサイトの PIN を消すと行を消してサイトを閉じ、closedSiteId で知らせる。残すなら閉じない', async () => {
    const m = await oflBackend([{ siteId: 1, state: 'done' }]);
    m.b.instancesSelect(m.ids.A);
    await m.b.sitesList();
    const { handle } = await m.b.siteOpen(1);
    const events = m.events.length;
    await m.b.cacheDeleteScope({ instanceId: m.ids.A, siteId: 1, keepPins: true });
    expect(m.cache.pin('pin-0')).toBeDefined();
    expect(m.events.length).toBe(events);
    const r = await m.b.cacheDeleteScope({ instanceId: m.ids.A, siteId: 1, keepPins: false });
    expect(r.removedPins).toBe(1);
    expect(r.deletedCount).toBeGreaterThan(0);
    expect(m.cache.pin('pin-0')).toBeUndefined();
    expect(m.disk.usage().usedBytes).toBe(0);
    expect(() => m.b.datasetOpen(handle, 1)).toThrow('aborted');
    expect(m.events.at(-1)).toMatchObject({ closedSiteId: 1 });
  });
});

describe('サイトごとのダウンロードの口(詳細設計 §49.2・§49.3)', () => {
  it('UT-6120 cache:download は開いていないサイトでも PIN を作り、POI を含める', async () => {
    const m = await oflBackend([]);
    m.login();
    m.b.instancesSelect(m.ids.A);
    await m.b.sitesList();
    const id = await m.b.cacheDownload({ instanceId: m.ids.A, siteId: 6 });
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    const row = (await m.b.cacheGet()).pins.find((p) => p.id === id)!;
    expect(row).toMatchObject({ siteId: 6, siteName: 'S6', includePois: true });
    expect(['queued', 'estimating', 'fetching', 'done']).toContain(row.state);
  });

  it('UT-6121 cache:download は形の違う引数・一覧に無いサイト・ログインが無い・接続できない・重ねての PIN を拒む', async () => {
    const { ipcMain, routes } = fakeIpcMain();
    const handlers = allHandlers();
    registerIpc(ipcMain, () => appContents, handlers as unknown as IpcHandlers);
    expect(await routes.get(CHANNELS.cacheDownload)!(event(), { instanceId: 'i', siteId: '1' })).toMatchObject({ ok: false, error: { kind: 'invalidArgument' } });
    expect(handlers['cacheDownload']).not.toHaveBeenCalled();

    const m = await oflBackend([]);
    await expect(m.b.cacheDownload({ instanceId: m.ids.A, siteId: 6 })).rejects.toMatchObject({ kind: 'forbidden' });
    m.login();
    m.b.instancesSelect(m.ids.A);
    await m.b.sitesList();
    await expect(m.b.cacheDownload({ instanceId: m.ids.A, siteId: 99 })).rejects.toMatchObject({ kind: 'invalidArgument' });
    await m.b.cacheDownload({ instanceId: m.ids.A, siteId: 6 });
    await expect(m.b.cacheDownload({ instanceId: m.ids.A, siteId: 6 })).rejects.toMatchObject({ kind: 'invalidArgument' });
    m.state.down = true;
    await m.b.sitesList().catch(() => undefined);
    await expect(m.b.cacheDownload({ instanceId: m.ids.A, siteId: 7 })).rejects.toMatchObject({ kind: 'offline' });
    expect((await m.b.cacheGet()).pins).toHaveLength(1);
  });

  it('UT-6122 cache:refresh は PIN の ID だけを受けて CacheService.refresh へ渡す', async () => {
    const { ipcMain, routes } = fakeIpcMain();
    const handlers = allHandlers();
    registerIpc(ipcMain, () => appContents, handlers as unknown as IpcHandlers);
    for (const bad of ['', 1, null, 'x'.repeat(65)]) expect(await routes.get(CHANNELS.cacheRefresh)!(event(), bad)).toMatchObject({ ok: false, error: { kind: 'invalidArgument' } });
    expect(handlers['cacheRefresh']).not.toHaveBeenCalled();

    const m = await oflBackend([{ siteId: 1, state: 'done' }]);
    m.login();
    m.b.instancesSelect(m.ids.A);
    await m.b.sitesList();
    await m.b.cacheRefresh('pin-0');
    await vi.waitFor(() => expect(m.jobs).toContainEqual({ pinId: 'pin-0', mode: 'check' }));
  });

  it('UT-6152 cache:open-log は PIN の ID だけを受け、台帳のログのパスを既定のアプリで開き、開けなければフォルダで見せ、ログが無ければ notFound', async () => {
    const { ipcMain, routes } = fakeIpcMain();
    const handlers = allHandlers();
    registerIpc(ipcMain, () => appContents, handlers as unknown as IpcHandlers);
    for (const bad of ['', 1, null, 'x'.repeat(65), { path: '/etc/passwd' }]) expect(await routes.get(CHANNELS.cacheOpenLog)!(event(), bad)).toMatchObject({ ok: false, error: { kind: 'invalidArgument' } });
    expect(handlers['cacheOpenLog']).not.toHaveBeenCalled();

    for (const result of ['', 'no app']) {
      const m = await oflBackend([{ siteId: 1, state: 'done' }, { siteId: 2, state: 'done' }], { openPathResult: result });
      await expect(m.b.cacheOpenLog('pin-0')).rejects.toMatchObject({ kind: 'notFound' });
      await expect(m.b.cacheOpenLog('nope')).rejects.toMatchObject({ kind: 'notFound' });
      const path = join(m.dir, 'log.json');
      m.cache.pin('pin-0')!.skipLog = path;
      await expect(m.b.cacheOpenLog('pin-0')).rejects.toMatchObject({ kind: 'notFound' });
      writeFileSync(path, '{}');
      await m.b.cacheOpenLog('pin-0');
      expect(m.opened).toEqual(result === '' ? [{ how: 'file', path }] : [{ how: 'file', path }, { how: 'folder', path }]);
      expect((await m.b.cacheGet()).pins.map((p) => p.hasSkipLog)).toEqual([true, false]);
    }
  });
});

/** 簡易物理の索引のキャッシュの偽の置き場(実物の口の型から作る。控えと書きかけを持つ)。 */
function fakePhysicsStore(openBytes: number | null = 4) {
  let opened: { instanceId: string; siteId: number; bytes: number } | null = null;
  let put: { instanceId: string; siteId: number; bytes: number; written: number } | null = null;
  const store = {
    open: vi.fn((instanceId: string, siteId: number): number | null => {
      opened = openBytes === null ? null : { instanceId, siteId, bytes: openBytes };
      return openBytes;
    }),
    openedBytes: vi.fn((instanceId: string, siteId: number): number | null => (opened !== null && opened.instanceId === instanceId && opened.siteId === siteId ? opened.bytes : null)),
    read: vi.fn((_i: string, _s: number, _o: number, length: number): ArrayBuffer | null | 'invalid' => new ArrayBuffer(length)),
    beginPut: vi.fn((instanceId: string, siteId: number, _k: unknown, _v: unknown, bytes: number): boolean => {
      put = { instanceId, siteId, bytes, written: 0 };
      return true;
    }),
    putProgress: vi.fn((instanceId: string, siteId: number) => (put !== null && put.instanceId === instanceId && put.siteId === siteId ? { bytes: put.bytes, written: put.written } : null)),
    putChunk: vi.fn((_i: string, _s: number, _o: number, chunk: ArrayBuffer): boolean | 'invalid' => {
      put!.written += chunk.byteLength;
      return true;
    }),
    endPut: vi.fn((): boolean | 'invalid' => {
      put = null;
      return true;
    }),
    abortPut: vi.fn(() => {
      put = null;
    }),
    removeSite: vi.fn(),
    removeInstance: vi.fn(),
  } satisfies NonNullable<Parameters<typeof makeBackend>[2]>['physicsIndex'];
  return store;
}
const physicsHarness = (store: ReturnType<typeof fakePhysicsStore> | null) => {
  const m = makeBackend(tmp(), {}, store === null ? {} : { physicsIndex: store });
  const v = loggedInHarness(m);
  const { ipcMain, routes } = fakeIpcMain();
  registerIpc(ipcMain, () => appContents, m.b);
  const call = (ch: string, ...a: unknown[]) => routes.get(ch)!(event(), ...a) as Promise<{ ok: boolean; value?: unknown; error?: { kind: string } }>;
  const open = async (): Promise<number> => {
    await m.b.sitesList();
    return (await m.b.siteOpen(7)).handle;
  };
  return { m, v, call, routes, open };
};

describe('UT-7014 IPC の physics:index-* の 6 つの口を置き場の口へつなぎ、鍵の形の違いを invalidArgument にし、書きかけをサイトを閉じる・終了で片付け、インスタンスの削除で removeInstance を呼ぶ', () => {
  it('a. open・read・beginPut・putChunk・endPut・removeSite がその handle のインスタンス ID とサイト ID で呼ばれ、塊は ArrayBuffer のまま渡る', async () => {
    const store = fakePhysicsStore();
    const { v, call, open } = physicsHarness(store);
    const h = await open();
    expect(await call(CHANNELS.physicsIndexOpen, h, physicsKey())).toEqual({ ok: true, value: 4 });
    const r = await call(CHANNELS.physicsIndexRead, h, 0, 4);
    expect(r.ok && (r.value as ArrayBuffer).byteLength).toBe(4);
    expect(await call(CHANNELS.physicsIndexPutBegin, h, physicsKey(), 4)).toEqual({ ok: true, value: true });
    const chunk = new ArrayBuffer(4);
    expect(await call(CHANNELS.physicsIndexPutChunk, h, 0, chunk)).toEqual({ ok: true, value: true });
    expect(await call(CHANNELS.physicsIndexPutEnd, h)).toEqual({ ok: true, value: true });
    expect((await call(CHANNELS.physicsIndexDelete, h)).ok).toBe(true);
    for (const f of [store.open, store.read, store.beginPut, store.putChunk, store.endPut]) expect((f.mock.calls[0] as unknown[]).slice(0, 2)).toEqual([v.id, 7]);
    expect(store.putChunk.mock.calls[0]![3]).toBe(chunk);
    expect(store.removeSite).toHaveBeenCalledWith(v.id, 7);
  });
  it('b. 項目の欠けた鍵の -open・-put-begin は invalidArgument で置き場を呼ばない', async () => {
    const store = fakePhysicsStore();
    const { call, open } = physicsHarness(store);
    const h = await open();
    const { voxel: _voxel, ...broken } = physicsKey();
    expect((await call(CHANNELS.physicsIndexOpen, h, broken)).error?.kind).toBe('invalidArgument');
    expect((await call(CHANNELS.physicsIndexPutBegin, h, broken, 4)).error?.kind).toBe('invalidArgument');
    expect(store.open).not.toHaveBeenCalled();
    expect(store.beginPut).not.toHaveBeenCalled();
  });
  it('c. サイトを閉じると書きかけを abortPut で捨てる', async () => {
    const store = fakePhysicsStore();
    const { m, call, open } = physicsHarness(store);
    const h = await open();
    await call(CHANNELS.physicsIndexPutBegin, h, physicsKey(), 4);
    store.abortPut.mockClear();
    m.b.siteClose();
    expect(store.abortPut).toHaveBeenCalledTimes(1);
  });
  it('d. main.ts の before-quit が置き場の abortPut を呼ぶ', () => {
    const src = readFileSync(join(process.cwd(), 'src/main/main.ts'), 'utf8');
    const quit = src.slice(src.indexOf("app.on('before-quit'"), src.indexOf("app.on('second-instance'"));
    expect(quit).toContain('physicsIndex.abortPut()');
  });
  it('e. インスタンスの削除で removeInstance', () => {
    const store = fakePhysicsStore();
    const { m, v } = physicsHarness(store);
    m.b.instancesRemove(v.id);
    expect(store.removeInstance).toHaveBeenCalledWith(v.id);
  });
  it('f. 6 つの口があり、physics:index-get・physics:index-put が無い', () => {
    const { routes } = physicsHarness(fakePhysicsStore());
    const names = [...routes.keys()].filter((k) => k.startsWith('physics:'));
    expect(names.sort()).toEqual(['physics:index-delete', 'physics:index-open', 'physics:index-put-begin', 'physics:index-put-chunk', 'physics:index-put-end', 'physics:index-read']);
  });
  it('補. 置き場の無い構成では -open が null・-put-begin が偽、-read・-put-chunk・-put-end は invalidArgument', async () => {
    const { call, open } = physicsHarness(null);
    const h = await open();
    expect(await call(CHANNELS.physicsIndexOpen, h, physicsKey())).toEqual({ ok: true, value: null });
    expect(await call(CHANNELS.physicsIndexPutBegin, h, physicsKey(), 4)).toEqual({ ok: true, value: false });
    expect((await call(CHANNELS.physicsIndexRead, h, 0, 4)).error?.kind).toBe('invalidArgument');
    expect((await call(CHANNELS.physicsIndexPutChunk, h, 0, new ArrayBuffer(4))).error?.kind).toBe('invalidArgument');
    expect((await call(CHANNELS.physicsIndexPutEnd, h)).error?.kind).toBe('invalidArgument');
  });
  it('補. 置き場が INVALID を返したら invalidArgument', async () => {
    const store = fakePhysicsStore();
    const { call, open } = physicsHarness(store);
    const h = await open();
    await call(CHANNELS.physicsIndexOpen, h, physicsKey());
    store.read.mockReturnValueOnce('invalid');
    expect((await call(CHANNELS.physicsIndexRead, h, 0, 4)).error?.kind).toBe('invalidArgument');
    await call(CHANNELS.physicsIndexPutBegin, h, physicsKey(), 4);
    store.putChunk.mockReturnValueOnce('invalid');
    expect((await call(CHANNELS.physicsIndexPutChunk, h, 0, new ArrayBuffer(4))).error?.kind).toBe('invalidArgument');
    store.endPut.mockReturnValueOnce('invalid');
    expect((await call(CHANNELS.physicsIndexPutEnd, h)).error?.kind).toBe('invalidArgument');
  });
});

describe('UT-7090 IPC の塊の口は控え・書きかけの無い呼び出し、整数でない offset・length、1〜32 MiB の外の長さ、1〜1 GiB の外の全体の長さ、ArrayBuffer でない塊、offset の順の外れ、範囲の超えを invalidArgument にし、上限ちょうどは受ける', () => {
  const MiB = 1024 * 1024;
  const N = 32 * MiB + 8;
  it('a. -open の前の -read は invalidArgument', async () => {
    const store = fakePhysicsStore(N);
    const { call, open } = physicsHarness(store);
    const h = await open();
    expect((await call(CHANNELS.physicsIndexRead, h, 0, 8)).error?.kind).toBe('invalidArgument');
    expect(store.read).not.toHaveBeenCalled();
  });
  it('b. 本体 32 MiB + 8 の -read は形の違い・範囲の超えを invalidArgument にして置き場を読まず、(0, 32 MiB)・(32 MiB, 8) は読む', async () => {
    const store = fakePhysicsStore(N);
    const { call, open } = physicsHarness(store);
    const h = await open();
    await call(CHANNELS.physicsIndexOpen, h, physicsKey());
    for (const [o, l] of [[1.5, 8], [0, '8'], [0, 0], [0, 32 * MiB + 1], [16, N - 15], [-1, 8]] as [unknown, unknown][]) expect((await call(CHANNELS.physicsIndexRead, h, o, l)).error?.kind).toBe('invalidArgument');
    expect(store.read).not.toHaveBeenCalled();
    expect((await call(CHANNELS.physicsIndexRead, h, 0, 32 * MiB)).ok).toBe(true);
    expect((await call(CHANNELS.physicsIndexRead, h, 32 * MiB, 8)).ok).toBe(true);
    expect(store.read.mock.calls.map((c) => c.slice(2))).toEqual([[0, 32 * MiB], [32 * MiB, 8]]);
  });
  it('c. -put-begin の bytes 0・1 GiB + 1・1.5 は invalidArgument で書き始めず、1 GiB は beginPut を呼ぶ', async () => {
    const store = fakePhysicsStore(N);
    const { call, open } = physicsHarness(store);
    const h = await open();
    for (const b of [0, 1024 * MiB + 1, 1.5]) expect((await call(CHANNELS.physicsIndexPutBegin, h, physicsKey(), b)).error?.kind).toBe('invalidArgument');
    expect(store.beginPut).not.toHaveBeenCalled();
    expect(await call(CHANNELS.physicsIndexPutBegin, h, physicsKey(), 1024 * MiB)).toEqual({ ok: true, value: true });
    expect(store.beginPut).toHaveBeenCalledTimes(1);
  });
  it('d. -put-begin の前の -put-chunk・-put-end は invalidArgument', async () => {
    const store = fakePhysicsStore(N);
    const { call, open } = physicsHarness(store);
    const h = await open();
    store.endPut.mockReturnValueOnce('invalid');
    expect((await call(CHANNELS.physicsIndexPutChunk, h, 0, new ArrayBuffer(4))).error?.kind).toBe('invalidArgument');
    expect((await call(CHANNELS.physicsIndexPutEnd, h)).error?.kind).toBe('invalidArgument');
    expect(store.putChunk).not.toHaveBeenCalled();
  });
  it('e. bytes 20 の -put-chunk は ArrayBuffer でない・0 バイト・位置の外れ・長さの超えを invalidArgument にし、(0, 10)→(10, 10) は順に呼ぶ', async () => {
    const store = fakePhysicsStore(N);
    const { call, open } = physicsHarness(store);
    const h = await open();
    await call(CHANNELS.physicsIndexPutBegin, h, physicsKey(), 20);
    for (const [o, c] of [[0, new Uint8Array(10)], [0, new ArrayBuffer(0)], [5, new ArrayBuffer(10)], [0, new ArrayBuffer(21)], [-1, new ArrayBuffer(1)], [0.5, new ArrayBuffer(1)]] as [number, unknown][]) {
      expect((await call(CHANNELS.physicsIndexPutChunk, h, o, c)).error?.kind).toBe('invalidArgument');
    }
    expect(store.putChunk).not.toHaveBeenCalled();
    expect(await call(CHANNELS.physicsIndexPutChunk, h, 0, new ArrayBuffer(10))).toEqual({ ok: true, value: true });
    expect(await call(CHANNELS.physicsIndexPutChunk, h, 10, new ArrayBuffer(10))).toEqual({ ok: true, value: true });
    expect(store.putChunk.mock.calls.map((c) => c[2])).toEqual([0, 10]);
  });
});
