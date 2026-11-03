// ipc.ts の受け口と Backend(詳細設計 §3.2・§4.2・§5.4)。
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { IpcMainInvokeEvent, WebContents } from 'electron';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { Backend, createRegistrar, isTrustedSender, registerIpc, registerModel3dIpc, type IpcHandlers, type IpcRecord } from '../../src/main/ipc.ts';
import { APP_CLOSE_CHANNELS, MODEL3D_CHANNELS } from '../../src/shared/model3d-api.ts';
import { model3dHarness } from './model3d/backend-harness.ts';
import { IvionError } from '../../src/main/ivion-client.ts';
import { InvalidArgumentError, StorageError } from '../../src/main/model3d/storage-provider.ts';
import { APP_BG } from '../../src/main/window.ts';
import { CHANNELS } from '../../src/shared/bridge-api.ts';
import { MARK, NODE_COMPRESSED, NODE_PLAIN, leakedMarks, loggedIn as loggedInHarness, makeBackend, secretRoutes, settle } from './backend-harness.ts';
import { bootMain, fakeIpcMain, fakeSafeStorage } from './fake-electron.ts';
import { useTmp } from './helpers.ts';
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
const allHandlers = () => Object.fromEntries(Object.keys(CHANNELS).filter((k) => k !== 'authChanged').map((k) => [k, vi.fn((): unknown => 'done')])) as Record<string, Mock<() => unknown>>;
const validRead = { handle: 1, datasetId: 1, layer: 'cloud', offset: 0, size: 22, requestId: 1 };
/** どのチャネルも引数としては正しい呼び方にする(送り手の検査で止まることを見るため)。 */
const validArgs = (channel: string): unknown[] => {
  const args: Readonly<Record<string, unknown[]>> = {
    [CHANNELS.settingsUpdate]: [{ pointSize: 2 }],
    [CHANNELS.instancesAdd]: ['https://a.example'],
    [CHANNELS.instancesRemove]: ['i'],
    [CHANNELS.instancesSelect]: ['i'],
    [CHANNELS.siteOpen]: [1],
    [CHANNELS.datasetOpen]: [1, 1],
    [CHANNELS.cloudReadHierarchy]: [validRead],
    [CHANNELS.cloudReadNode]: [{ ...validRead, expectedBytes: 26 }],
    [CHANNELS.cloudCancel]: [[1]],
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

  it('イベント以外の全チャネルを登録する', () => {
    const { routes } = setup();
    expect(new Set(routes.keys())).toEqual(new Set(Object.values(CHANNELS).filter((c) => c !== CHANNELS.authChanged)));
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
    expect(routes.size).toBe(18);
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
  it('settings:get', () => {
    const m = backend();
    expect(m.b.settingsGet()).toMatchObject({ osLanguage: 'ja', encryptionAvailable: true, loadFailed: false });
    expect(m.b.settingsUpdate({ pointSize: 3 }).pointSize).toBe(3);
  });
  it('インスタンスの追加は通信先を許し、削除で消す。拒否は種別で返す', () => {
    const m = backend();
    const v = m.b.instancesAdd('https://x.example', undefined);
    expect(v).toMatchObject({ url: 'https://x.example', name: 'x.example', auth: 'loggedOut' });
    expect(m.allowlist.isAllowed('https://x.example/a')).toBe(true);
    expect(() => m.b.instancesAdd('https://x.example', undefined)).toThrow('duplicate');
    expect(() => m.b.instancesAdd('http://y.example', undefined)).toThrow('notHttps');
    expect(() => m.b.instancesAdd('nope', undefined)).toThrow('invalidUrl');
    m.b.instancesRemove(v.id);
    expect(m.allowlist.isAllowed('https://x.example/a')).toBe(false);
    expect(() => m.b.instancesRemove(v.id)).toThrow('invalidArgument');
  });
  it('起動時に保存の一覧を許し、選択で保存のトークンから復元する', async () => {
    const first = backend();
    const v = first.b.instancesAdd('https://x.example', undefined);
    first.tokens.save(v.id, 'stored');
    const m = backend({ refresh_access_token: () => json({ access_token: 'a' }), update_refresh_token: () => new Response('', { status: 400 }) }, first.dir);
    expect(m.allowlist.isAllowed('https://x.example/')).toBe(true);
    expect(m.b.instancesList()).toEqual({ instances: [{ ...v }], selectedId: null });
    expect(m.b.instancesSelect(v.id)).toEqual({ state: 'restoring' });
    await vi.waitFor(() => expect(m.events.at(-1)).toMatchObject({ instanceId: v.id, state: 'loggedIn', refresh: 'fresh' }));
    expect(m.b.instancesList().selectedId).toBe(v.id);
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
    await expect(m.b.sitesList()).rejects.toMatchObject({ kind: 'forbidden' });
  });
  it('ログインの開始は選択中のインスタンスの承認画面を開く', async () => {
    const m = backend({ 'mandate/request': () => json({ authorization_token: 'a', exchange_token: 'e', expiration: Math.floor(Date.now() / 1000) + 60 }), 'mandate/validate': () => json({}) });
    const v = m.b.instancesAdd('https://x.example', undefined);
    m.b.instancesSelect(v.id);
    await m.b.authStart();
    expect(m.opened).toEqual(['https://x.example?mandate=a&supplicant=SiteVantage']);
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
    expect((await m.b.sitesList()).map((s) => s.id)).toEqual([7, 8]);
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
    const reading = m.b.cloudReadHierarchy({ handle, datasetId: 1, layer: 'cloud', offset: 0, size: 22, requestId: 1 });
    await vi.waitFor(() => expect(release).toBeDefined());
    m.b.siteClose();
    release(new Response(new Uint8Array(22), { status: 206, headers: { 'Content-Range': 'bytes 0-21/22' } }));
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
    expect(m.b.instancesList().instances[0]).toMatchObject({ id: v.id, auth: 'loggedOut' });
    m.b.instancesRemove(v.id);
    expect(m.b.instancesList()).toEqual({ instances: [], selectedId: null });
  });
  it('別のインスタンスの選択でサイトを閉じる。応答にトークンが載らない', async () => {
    const m = backend();
    loggedIn(m);
    await m.b.sitesList();
    const { handle } = await m.b.siteOpen(7);
    const other = m.b.instancesAdd('https://y.example', undefined);
    m.b.instancesSelect(other.id);
    expect(() => m.b.datasetOpen(handle, 1)).toThrow('aborted');
    expect(JSON.stringify([m.b.instancesList(), m.events])).not.toContain('opaque');
  });
  it('試験の口は無ければ追加し、persist が真でなければ書かない', () => {
    const m = backend();
    m.b.setTokensForTest('https://z.example', { accessToken: 'a', refreshToken: 'SECRET' });
    expect(m.b.instancesList().instances[0]).toMatchObject({ url: 'https://z.example', auth: 'loggedIn' });
    expect(m.tokens.has(m.b.instancesList().instances[0]!.id)).toBe(false);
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
    for (const row of r.instances) expect(Object.keys(row).sort()).toEqual(['auth', 'id', 'name', 'url']);
    expect(r.instances).toEqual([
      { id: a.id, url: 'https://x.example/iv', name: 'X', auth: 'loggedIn' },
      { id: other.id, url: 'https://y.example', name: 'Y', auth: 'loggedOut' },
    ]);
  });

  /** 止まったままの階層の読み込みを走らせる(signal の中断で拒否される)。 */
  const pendingRead = async (m: ReturnType<typeof backend>) => {
    await m.b.sitesList();
    const { handle } = await m.b.siteOpen(7);
    await m.b.datasetOpen(handle, 1);
    const reading = m.b.cloudReadHierarchy({ handle, datasetId: 1, layer: 'cloud', offset: 0, size: 22, requestId: 1 });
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
    expect(a.b.instancesList().selectedId).toBe(other.id);
    // sites:list と auth:start は引数なしで選択中を対象にする。
    await expect(a.b.sitesList()).rejects.toMatchObject({ kind: 'forbidden' });
    await a.b.authStart();
    expect(a.opened[0]).toContain('https://y.example');
    a.b.authCancel();
    // b. null を選択
    const b = backend({ 'cloud/hierarchy.bin': hang });
    const selected = loggedIn(b);
    const rb = await pendingRead(b);
    expect(b.b.instancesSelect(null)).toEqual({ state: 'loggedOut' });
    await expect(rb.reading).rejects.toMatchObject({ kind: 'aborted' });
    expect(b.b.instancesList().selectedId).toBeNull();
    // 未選択では invalidArgument
    await expect(b.b.sitesList()).rejects.toMatchObject({ kind: 'invalidArgument' });
    await expect(b.b.authStart()).rejects.toMatchObject({ kind: 'invalidArgument' });
    // c. 一覧に無い ID は選択を変えない
    b.b.instancesSelect(selected.id);
    expect(() => b.b.instancesSelect('none')).toThrow('invalidArgument');
    expect(b.b.instancesList().selectedId).toBe(selected.id);
  });

  it('UT-199 選択中のインスタンスの削除は未選択へ戻し、許可とトークンを消す', async () => {
    const m = backend({ 'cloud/hierarchy.bin': hang });
    const v = m.b.instancesAdd('https://x.example', 'X');
    m.b.setTokensForTest('https://x.example', { accessToken: 'a', refreshToken: 'r', persist: true });
    m.b.instancesSelect(v.id);
    expect(m.tokens.has(v.id)).toBe(true);
    const { handle, reading } = await pendingRead(m);
    expect(m.allowlist.isAllowed('https://x.example/')).toBe(true);
    m.b.instancesRemove(v.id);
    await expect(reading).rejects.toMatchObject({ kind: 'aborted' });
    expect(() => m.b.datasetOpen(handle, 1)).toThrow('aborted');
    expect(m.b.instancesList().selectedId).toBeNull();
    expect(m.allowlist.isAllowed('https://x.example/')).toBe(false);
    expect(m.allowlist.isAllowed('https://cdn.example/')).toBe(false);
    expect(m.tokens.has(v.id)).toBe(false);
  });
});

describe('テーマの地の色', () => {
  it('window.ts の定数は _tokens.scss の --app-bg と同じ', () => {
    const scss = readFileSync(join(process.cwd(), '../ng-apps/projects/lib/styles/_tokens.scss'), 'utf8');
    expect([...scss.matchAll(/--app-bg:\s*([^;]+);/g)].map((m) => m[1])).toEqual([APP_BG.light, APP_BG.dark]);
  });
});

describe('3D モデルと app:close の受け口', () => {
  const HANDLERS = Object.keys(MODEL3D_CHANNELS) as (keyof typeof MODEL3D_CHANNELS)[];

  it.each([
    ['a. 別の webContents', () => event({ sender: {} }), () => appContents],
    ['b. app://site-vantage/ でない senderFrame の URL', () => {
      const frame = { url: 'https://evil.example/' };
      return event({ sender: foreign(frame), senderFrame: frame });
    }, null],
    ['c. senderFrame が無い', () => event({ senderFrame: null }), () => appContents],
    ['d. アプリのウィンドウがまだ無い', () => event(), () => null],
    ['e. app://site-vantage/ のサブフレーム', () => event({ senderFrame: { url: 'app://site-vantage/sub.html' } }), () => appContents],
  ] as [string, () => IpcMainInvokeEvent, (() => WebContents | null) | null][])('UT-1316 信頼できない送り手ではハンドラ本体も保存先も呼ばれない(%s)', async (_name, make, getApp) => {
    const h = await model3dHarness(tmp());
    const handlers = HANDLERS.map((k) => vi.spyOn(h.model3d, k));
    const e = make();
    const { ipcMain, routes } = fakeIpcMain();
    const appClose = vi.fn();
    registerModel3dIpc(ipcMain, getApp ?? (() => e.sender), h.model3d, appClose);
    expect(new Set(routes.keys())).toEqual(new Set([...Object.values(MODEL3D_CHANNELS), APP_CLOSE_CHANNELS.close]));
    expect(routes.size).toBe(24);
    const before = Object.fromEntries(Object.entries(h.spies).map(([k, spy]) => [k, spy.mock.calls.length]));
    for (const [channel, route] of routes) await expect(route(e), channel).rejects.toThrow();
    for (const fn of handlers) expect(fn).not.toHaveBeenCalled();
    expect(appClose).not.toHaveBeenCalled();
    expect(Object.fromEntries(Object.entries(h.spies).map(([k, spy]) => [k, spy.mock.calls.length]))).toEqual(before);
  });

  it('UT-1316 信頼できる送り手から型の違う引数で呼ぶと拒否でなく ok: false の invalidArgument', async () => {
    const h = await model3dHarness(tmp());
    const handlers = HANDLERS.map((k) => vi.spyOn(h.model3d, k));
    const withArgs = Object.values(MODEL3D_CHANNELS).filter((c) => ![MODEL3D_CHANNELS.status, MODEL3D_CHANNELS.authStart, MODEL3D_CHANNELS.libraryList].includes(c as never));
    expect(withArgs).toHaveLength(20);
    for (const channel of withArgs) expect(await h.call(channel, null, null, null, null, null), channel).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    for (const fn of handlers) expect(fn).not.toHaveBeenCalled();
  });

  it('UT-W832 createRegistrar の例外の写しの分岐', async () => {
    const throwers: [string, () => never][] = [
      ['IvionError', () => { throw new IvionError('forbidden'); }],
      ['StorageError', () => { throw new StorageError('rateLimited', 7); }],
      ['InvalidArgumentError', () => { throw new InvalidArgumentError(); }],
      ['Error', () => { throw new Error('MARK_THROWN'); }],
      ['文字列', () => { throw 'MARK_THROWN'; }], // eslint-disable-line @typescript-eslint/only-throw-error
      ['toResultError を持つ素のオブジェクト', () => { throw { toResultError: () => ({ kind: 'forbidden', leak: 'MARK_THROWN' }) }; }], // eslint-disable-line @typescript-eslint/only-throw-error
    ];
    const expected = [
      { ok: false, error: { kind: 'forbidden' } },
      { ok: false, error: { kind: 'rateLimited', retryAfterMs: 7 } },
      { ok: false, error: { kind: 'invalidArgument' } },
      { ok: false, error: { kind: 'invalid', reason: 'response' } },
      { ok: false, error: { kind: 'invalid', reason: 'response' } },
      { ok: false, error: { kind: 'invalid', reason: 'response' } },
    ];
    for (const recording of [false, true]) {
      const { ipcMain, routes } = fakeIpcMain();
      const records: IpcRecord[] = [];
      const handle = createRegistrar(ipcMain, () => appContents, recording ? (r) => void records.push(r) : undefined);
      throwers.forEach(([name, fn]) => handle(name, fn));
      const results = [];
      for (const [name] of throwers) results.push(await routes.get(name)!(event()));
      expect(results).toEqual(expected);
      expect(JSON.stringify(results)).not.toContain('MARK_THROWN');
      expect(records.map((r) => r.channel)).toEqual(recording ? throwers.map(([n]) => n) : []);
    }
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain('MARK_THROWN');
  });
});

describe('UT-1317 app:close は閉じる要求を送った後だけ受け、落ちた・応答しないレンダラは確認を待たずに閉じる', () => {
  const boot = async () => {
    const fake = await bootMain({ buildFlag: false, userData: tmp(), fetch: async () => new Response('', { status: 404 }) });
    const { Model3dBackend } = await import('../../src/main/model3d/model3d-backend.ts');
    const dispose = vi.spyOn(Model3dBackend.prototype, 'dispose');
    const win = fake.appWindow()!;
    const sentClose = () => vi.mocked(fake.webContents()!.send).mock.calls.filter((c) => c[0] === APP_CLOSE_CHANNELS.closeRequested);
    return { fake, win, dispose, sentClose };
  };

  it('a. 要求の前の app:close は invalidArgument で閉じない', async () => {
    const { fake, win, dispose } = await boot();
    win.contentsEvents.emit('did-finish-load');
    expect(await fake.invoke(APP_CLOSE_CHANNELS.close)).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(win.close).not.toHaveBeenCalled();
    expect(dispose).not.toHaveBeenCalled();
  });

  it('b. 1 回目の close は止めて要求を送り、app:close の後に dispose してから閉じる', async () => {
    const { fake, win, dispose, sentClose } = await boot();
    win.contentsEvents.emit('did-finish-load');
    const first = win.close();
    expect(first.preventDefault).toHaveBeenCalledOnce();
    expect(win.closed).toBe(false);
    expect(sentClose()).toHaveLength(1);
    // 確認を取り消した後に閉じ直すと、もう一度要求を送る。
    expect(win.close().preventDefault).toHaveBeenCalledOnce();
    expect(sentClose()).toHaveLength(2);
    expect(dispose).not.toHaveBeenCalled();
    expect(await fake.invoke(APP_CLOSE_CHANNELS.close)).toEqual({ ok: true, value: undefined });
    await vi.waitFor(() => expect(win.closed).toBe(true));
    expect(dispose).toHaveBeenCalled();
    expect(dispose.mock.invocationCallOrder[0]!).toBeLessThan(win.close.mock.invocationCallOrder.at(-1)!);
    expect(win.close).toHaveBeenCalledTimes(3);
  });

  it.each([
    ['c. did-finish-load の前', (_w: { contentsEvents: { emit(n: string): boolean }; events: { emit(n: string): boolean } }) => undefined],
    ['d. render-process-gone の後', (w: { contentsEvents: { emit(n: string): boolean }; events: { emit(n: string): boolean } }) => {
      w.contentsEvents.emit('did-finish-load');
      w.contentsEvents.emit('render-process-gone');
    }],
    ['e. unresponsive の後', (w: { contentsEvents: { emit(n: string): boolean }; events: { emit(n: string): boolean } }) => {
      w.contentsEvents.emit('did-finish-load');
      w.events.emit('unresponsive');
    }],
  ])('%s の close は止めずに app:close-requested を送らない', async (_label, before) => {
    const { win, dispose, sentClose } = await boot();
    before(win);
    const e = win.close();
    expect(e.preventDefault).not.toHaveBeenCalled();
    expect(win.closed).toBe(true);
    expect(sentClose()).toHaveLength(0);
    expect(dispose).toHaveBeenCalled();
  });
});
