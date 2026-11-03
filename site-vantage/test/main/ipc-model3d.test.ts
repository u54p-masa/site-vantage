// ipc.ts の 3D モデルと app:close の受け口(詳細設計 §14.4・§14.8.4)。ipc.test.ts が 50KB を超えるので分けた。
import type { IpcMainInvokeEvent, WebContents } from 'electron';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { apiKey } from '../../src/main/cache/cache-key.ts';
import { LEDGER_FILE, newPin, serializeLedger } from '../../src/main/cache/pin-ledger.ts';
import { createRegistrar, registerModel3dIpc, type IpcRecord } from '../../src/main/ipc.ts';
import { IvionError } from '../../src/main/ivion-client.ts';
import { InvalidArgumentError, StorageError } from '../../src/main/model3d/storage-provider.ts';
import { APP_CLOSE_CHANNELS, MODEL3D_CHANNELS } from '../../src/shared/model3d-api.ts';
import { makeBackend } from './backend-harness.ts';
import { bootMain, fakeIpcMain } from './fake-electron.ts';
import { useTmp } from './helpers.ts';
import { model3dHarness } from './model3d/backend-harness.ts';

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
const foreign = (frame: unknown) => ({ mainFrame: frame });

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

describe('UT-1530 キャッシュ(PIN)から開いたサイトでも 3D モデルの配置の範囲を渡し、閉じたら外す', () => {
  it('ログインが無い状態で PIN のサイトを開くと onSiteChanged に handle と範囲が届き、placementScope が引ける', async () => {
    const URL_X = 'https://x.example/iv';
    const dir = tmp();
    const first = makeBackend(dir);
    const v = first.b.instancesAdd(URL_X, 'X');
    await first.cache.ready;
    mkdirSync(join(dir, 'cache'), { recursive: true });
    writeFileSync(join(dir, 'cache', LEDGER_FILE), serializeLedger([{ ...newPin('s1', v.id, 7, 'site7', false), state: 'done' }]));
    const m = makeBackend(dir);
    m.b.setTokensForTest(URL_X, { accessToken: 'opaque', refreshToken: 'r' });
    m.b.instancesSelect(v.id);
    await m.cache.ready;
    // キャッシュから開くための datasets の記録(空の一覧)を PIN の所属で置く。
    const body = new TextEncoder().encode('[]');
    const sha = createHash('sha256').update(body).digest('hex');
    const w = await m.cache.cloudCache()!.beginWrite(apiKey({ instanceId: v.id, siteId: 7, datasetId: null, kind: 'datasets', sha256: sha }), 's1');
    await w.write(body);
    await w.commit({ length: body.byteLength, sha256: sha });
    m.cache.pin('s1')!.site = { ...m.cache.pin('s1')!.site, datasetsSha: sha };
    m.b.authLogout();
    expect(await m.b.sitesList()).toMatchObject({ offline: 'notLoggedIn' });
    const seen: unknown[] = [];
    m.b.onSiteChanged((site) => void seen.push(site));
    const opened = await m.b.siteOpen(7);
    expect(opened).toMatchObject({ offline: 'notLoggedIn' });
    expect(seen.at(-1)).toEqual({ handle: opened.handle, scope: { instanceUrl: URL_X, siteId: 7 } });
    expect(m.b.placementScope(opened.handle)).toEqual({ instanceUrl: URL_X, siteId: 7 });
    m.b.siteClose();
    expect(seen.at(-1)).toBeNull();
    expect(() => m.b.placementScope(opened.handle)).toThrow(IvionError);
  });
});
