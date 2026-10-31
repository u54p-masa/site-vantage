// preload/preload.ts(詳細設計 §3.9・§3.14。test-unit/app-main.yml の UT-529)。
import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { APP_ORIGIN, CHANNELS, READER_PORT_MESSAGE, type BundleEditorBridge } from '../../src/shared/bridge-api.ts';

afterEach(() => {
  vi.doUnmock('electron');
  vi.unstubAllGlobals();
});

describe('UT-529 preload は BundleEditorBridge の口だけを出し、引数を検査してから ipc に渡し、port を window.postMessage で本体の世界へ移す', () => {
  it('UT-529 a〜d', async () => {
    vi.resetModules();
    const exposed: Record<string, unknown> = {};
    const ipcRenderer = Object.assign(new EventEmitter(), {
      invoke: vi.fn(async (ch: string) => ch),
      send: vi.fn(),
    });
    vi.doMock('electron', () => ({ contextBridge: { exposeInMainWorld: (name: string, api: unknown) => (exposed[name] = api) }, ipcRenderer }));
    const posted: unknown[][] = [];
    vi.stubGlobal('window', { postMessage: (...args: unknown[]) => posted.push(args) });
    await import('../../src/preload/preload.ts');
    const api = exposed['bundleEditor'] as BundleEditorBridge;
    expect(new Set(Object.keys(api))).toEqual(
      new Set([
        'openBundleDialog',
        'openProjectDialog',
        'saveProjectDialog',
        'confirmUnsaved',
        'startReader',
        'commitReader',
        'discardReader',
        'onReaderExited',
        'setDirty',
        'onSaveBeforeClose',
        'nodeStatus',
        'exportOutputDialog',
        'exportConfirmOverwrite',
        'exportStart',
        'exportAbort',
        'onExportEvent',
        'appInfo',
      ]),
    );
    expect(Object.values(api)).not.toContain(ipcRenderer);
    const bad = [
      () => api.confirmUnsaved('quit' as never),
      () => api.commitReader(1.5),
      () => api.commitReader('1' as never),
      () => api.setDirty('yes' as never),
    ];
    for (const f of bad) {
      let failed = false;
      try {
        await f();
      } catch {
        failed = true;
      }
      expect(failed).toBe(true);
    }
    expect(ipcRenderer.invoke).not.toHaveBeenCalled();
    expect(ipcRenderer.send).not.toHaveBeenCalled();
    await api.confirmUnsaved('openBundle');
    await api.commitReader(2);
    api.setDirty(true);
    await api.appInfo();
    const channels = [...ipcRenderer.invoke.mock.calls.map((c) => c[0]), ...ipcRenderer.send.mock.calls.map((c) => c[0])];
    expect(channels).toHaveLength(4);
    // appInfo は be:app:info を引数なしで invoke する。
    expect(ipcRenderer.invoke.mock.calls).toContainEqual([CHANNELS.appInfo]);
    expect(CHANNELS.appInfo).toBe('be:app:info');
    expect(channels.every((c) => String(c).startsWith('be:'))).toBe(true);
    const port = { p: 1 };
    ipcRenderer.emit(CHANNELS.readerPort, { ports: [port] }, { generation: 2 });
    expect(posted).toEqual([[{ type: READER_PORT_MESSAGE, generation: 2 }, APP_ORIGIN, [port]]]);
    const listener = vi.fn();
    const off = api.onReaderExited(listener);
    off();
    ipcRenderer.emit(CHANNELS.readerExited, {}, 1);
    expect(listener).not.toHaveBeenCalled();
    // exportStart の戻りはメインの値(started・busy・unavailable のどれか)をそのまま返す。
    ipcRenderer.invoke.mockResolvedValueOnce('busy' as never);
    expect(await api.exportStart({ input: '/a', project: '/p', output: '/o', force: false })).toBe('busy');
  });
});

describe('UT-W142 preload の残りの口も引数を検査し、レンダラへ渡す値と port の移し替えは形の合うものだけにする', () => {
  it('UT-W142 a〜e', async () => {
    vi.resetModules();
    const exposed: Record<string, unknown> = {};
    const ipcRenderer = Object.assign(new EventEmitter(), {
      invoke: vi.fn(async (ch: string) => ch),
      send: vi.fn(),
    });
    vi.doMock('electron', () => ({ contextBridge: { exposeInMainWorld: (name: string, api: unknown) => (exposed[name] = api) }, ipcRenderer }));
    const posted: unknown[][] = [];
    vi.stubGlobal('window', { postMessage: (...args: unknown[]) => posted.push(args) });
    await import('../../src/preload/preload.ts');
    const api = exposed['bundleEditor'] as BundleEditorBridge;
    const settle = (p: Promise<unknown>) => p.then(() => 'ok', () => 'rejected');
    // a: 引数の検査。
    expect([
      await settle(api.saveProjectDialog(1 as never)),
      await settle(api.saveProjectDialog('/d/a.mask.json')),
      await settle(api.discardReader(1.5)),
      await settle(api.discardReader(0)),
      await settle(api.openBundleDialog()),
      await settle(api.openProjectDialog()),
      await settle(api.startReader()),
    ]).toEqual(['rejected', 'ok', 'rejected', 'ok', 'ok', 'ok', 'ok']);
    expect(ipcRenderer.invoke.mock.calls).toEqual([
      [CHANNELS.saveProjectDialog, '/d/a.mask.json'],
      [CHANNELS.discardReader, 0],
      [CHANNELS.openBundleDialog],
      [CHANNELS.openProjectDialog],
      [CHANNELS.startReader],
    ]);
    // b: 終了の知らせは整数の世代だけ渡す。
    const exitedSeen: number[] = [];
    api.onReaderExited((g) => exitedSeen.push(g));
    for (const g of [1.5, '2', null, 0, 4]) ipcRenderer.emit(CHANNELS.readerExited, {}, g);
    expect(exitedSeen).toEqual([0, 4]);
    // c: 閉じる前の保存は整数の要求番号だけ受け、handler の結果を true / false にして返す。
    const outcomes: (() => Promise<boolean>)[] = [async () => true, async () => 'yes' as never, async () => Promise.reject(new Error('x'))];
    let next = 0;
    const handler = vi.fn(() => outcomes[next++]!());
    const off = api.onSaveBeforeClose(handler);
    ipcRenderer.emit(CHANNELS.saveBeforeClose, {}, 'a');
    ipcRenderer.emit(CHANNELS.saveBeforeClose, {}, 1.5);
    for (const id of [10, 11, 12]) ipcRenderer.emit(CHANNELS.saveBeforeClose, {}, id);
    for (let i = 0; i < 5; i++) await Promise.resolve();
    expect(handler).toHaveBeenCalledTimes(3);
    expect(ipcRenderer.send.mock.calls).toEqual([
      [CHANNELS.saveBeforeCloseResult, 10, true],
      [CHANNELS.saveBeforeCloseResult, 11, false],
      [CHANNELS.saveBeforeCloseResult, 12, false],
    ]);
    // d: 解除の後は呼ばない。
    off();
    ipcRenderer.emit(CHANNELS.saveBeforeClose, {}, 13);
    expect(handler).toHaveBeenCalledTimes(3);
    // e: port の移し替えは、世代が整数で port があるときだけ。
    const port = { p: 1 };
    ipcRenderer.emit(CHANNELS.readerPort, { ports: [port] }, null);
    ipcRenderer.emit(CHANNELS.readerPort, { ports: [port] }, 'x');
    ipcRenderer.emit(CHANNELS.readerPort, { ports: [port] }, { generation: 1.5 });
    ipcRenderer.emit(CHANNELS.readerPort, { ports: [] }, { generation: 1 });
    expect(posted).toEqual([]);
    ipcRenderer.emit(CHANNELS.readerPort, { ports: [port] }, { generation: 0 });
    expect(posted).toEqual([[{ type: READER_PORT_MESSAGE, generation: 0 }, APP_ORIGIN, [port]]]);
  });
});
