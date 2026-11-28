// main/ipc.ts(詳細設計 §3.9・§3.14・§3.19。test-unit/app-main.yml の UT-528、test-unit/app-edit-process.yml の UT-578、app-package.yml の UT-700)。
import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { IpcMain, WebContents } from 'electron';
import { registerIpc, type IpcHandlers } from '../../src/main/ipc.ts';
import { CHANNELS, type BundleEditorBridge, type ExportEvent } from '../../src/shared/bridge-api.ts';

/** 書き出しと Node の口(UT-528・UT-W141 では呼ばない)。 */
const exportNoop = {
  nodeStatus: async () => ({ ok: true }) as const,
  exportOutputDialog: async () => null,
  exportConfirmOverwrite: async () => false,
  exportStart: async () => 'started' as const,
  exportAbort: () => undefined,
  appInfo: async () => ({ version: '0.1.0', build: null }),
};

afterEach(() => {
  vi.doUnmock('electron');
  vi.unstubAllGlobals();
});

describe('UT-528 メインはアプリのウィンドウから来て、フレームの URL が app://bundle-editor/ で始まる ipc にだけ応じる', () => {
  it('UT-528 a〜d', async () => {
    const handlers = new Map<string, (...a: unknown[]) => unknown>();
    const ipcMain = { handle: (ch: string, h: (...a: unknown[]) => unknown) => handlers.set(ch, h), on: vi.fn() } as unknown as IpcMain;
    const app = {} as WebContents;
    const start = vi.fn(async () => 1);
    const noop = async () => null;
    const impl: IpcHandlers = {
      openBundleDialog: noop,
      openProjectDialog: noop,
      saveProjectDialog: noop,
      confirmUnsaved: async () => 'cancel',
      startReader: start,
      commitReader: async () => undefined,
      discardReader: async () => undefined,
      setDirty: () => undefined,
      saveBeforeCloseResult: () => undefined,
      ...exportNoop,
    };
    registerIpc(ipcMain, () => app, impl);
    const call = (sender: unknown, url: string) => handlers.get(CHANNELS.startReader)!({ sender, senderFrame: { url } });
    const results: string[] = [];
    for (const [label, sender, url] of [
      ['a', app, 'app://bundle-editor/index.html'],
      ['b', {}, 'app://bundle-editor/index.html'],
      ['c', app, 'app://bundle-editor.evil/'],
      ['d', app, 'https://example.com/'],
    ] as const) {
      try {
        call(sender, url);
        results.push(label);
      } catch {
        // 拒否。
      }
    }
    expect(results).toEqual(['a']);
    expect(start).toHaveBeenCalledTimes(1);
  });
});

describe('UT-W141 ipc の各口は送り手に加えて引数の型を検査し、不正なら処理を呼ばない(アプリのウィンドウが無い・フレームが無い送り手も断る)', () => {
  it('UT-W141 a〜f', async () => {
    const invokeHandlers = new Map<string, (...a: unknown[]) => unknown>();
    const onHandlers = new Map<string, (...a: unknown[]) => unknown>();
    const ipcMain = {
      handle: (ch: string, h: (...a: unknown[]) => unknown) => invokeHandlers.set(ch, h),
      on: (ch: string, h: (...a: unknown[]) => unknown) => onHandlers.set(ch, h),
    } as unknown as Pick<IpcMain, 'handle' | 'on'> as IpcMain;
    const app = {} as WebContents;
    let current: WebContents | null = app;
    const called: string[] = [];
    const impl: IpcHandlers = {
      openBundleDialog: async () => (called.push('openBundleDialog'), null),
      openProjectDialog: async () => (called.push('openProjectDialog'), null),
      saveProjectDialog: async (p) => (called.push(`saveProjectDialog:${p}`), null),
      confirmUnsaved: async (k) => (called.push(`confirmUnsaved:${k}`), 'cancel'),
      startReader: async () => (called.push('startReader'), 1),
      commitReader: async (g) => void called.push(`commitReader:${g}`),
      discardReader: async (g) => void called.push(`discardReader:${g}`),
      setDirty: (d) => void called.push(`setDirty:${d}`),
      saveBeforeCloseResult: (id, ok) => void called.push(`saveBeforeCloseResult:${id}:${ok}`),
      ...exportNoop,
    };
    registerIpc(ipcMain, () => current, impl);
    const trusted = { sender: app, senderFrame: { url: 'app://bundle-editor/index.html' } };
    const invoke = (ch: string, ev: unknown, ...args: unknown[]): string => {
      try {
        invokeHandlers.get(ch)!(ev, ...args);
        return 'ok';
      } catch {
        return 'rejected';
      }
    };
    // a〜c: invoke の口の引数。
    const results = [
      invoke(CHANNELS.saveProjectDialog, trusted, 1),
      invoke(CHANNELS.saveProjectDialog, trusted, '/d/a.json'),
      invoke(CHANNELS.confirmUnsaved, trusted, 'quit'),
      invoke(CHANNELS.confirmUnsaved, trusted, 'closeBundle'),
      invoke(CHANNELS.commitReader, trusted, 1.5),
      invoke(CHANNELS.commitReader, trusted, '1'),
      invoke(CHANNELS.commitReader, trusted, 0),
      invoke(CHANNELS.discardReader, trusted, 2.5),
      invoke(CHANNELS.discardReader, trusted, 3),
      invoke(CHANNELS.openBundleDialog, trusted),
      invoke(CHANNELS.openProjectDialog, trusted),
    ];
    expect(results).toEqual(['rejected', 'ok', 'rejected', 'ok', 'rejected', 'rejected', 'ok', 'rejected', 'ok', 'ok', 'ok']);
    // d・e: on の口は不正なら黙って捨てる。
    const send = (ch: string, ev: unknown, ...args: unknown[]) => onHandlers.get(ch)!(ev, ...args);
    send(CHANNELS.setDirty, trusted, 'yes');
    send(CHANNELS.setDirty, { sender: {}, senderFrame: trusted.senderFrame }, true);
    send(CHANNELS.setDirty, trusted, false);
    send(CHANNELS.saveBeforeCloseResult, { sender: {}, senderFrame: trusted.senderFrame }, 1, true);
    send(CHANNELS.saveBeforeCloseResult, trusted, 1.5, true);
    send(CHANNELS.saveBeforeCloseResult, trusted, 1, 'yes');
    send(CHANNELS.saveBeforeCloseResult, trusted, 7, true);
    // f: フレームの無い送り手と、アプリのウィンドウが無いとき。
    const noFrame = invoke(CHANNELS.startReader, { sender: app });
    current = null;
    const noApp = invoke(CHANNELS.startReader, trusted);
    send(CHANNELS.setDirty, trusted, true);
    expect([noFrame, noApp]).toEqual(['rejected', 'rejected']);
    expect(called).toEqual([
      'saveProjectDialog:/d/a.json',
      'confirmUnsaved:closeBundle',
      'commitReader:0',
      'discardReader:3',
      'openBundleDialog',
      'openProjectDialog',
      'setDirty:false',
      'saveBeforeCloseResult:7:true',
    ]);
  });
});

describe('UT-578 書き出しと Node の ipc・preload の口は引数を検査し(パスは絶対パスだけ)、事象の受け口は解除できる', () => {
  it('UT-578 a〜d ipc の口', async () => {
    const invokeHandlers = new Map<string, (...a: unknown[]) => unknown>();
    const ipcMain = { handle: (ch: string, h: (...a: unknown[]) => unknown) => invokeHandlers.set(ch, h), on: vi.fn() } as unknown as IpcMain;
    const app = {} as WebContents;
    const called: unknown[][] = [];
    const impl: IpcHandlers = {
      openBundleDialog: async () => null,
      openProjectDialog: async () => null,
      saveProjectDialog: async () => null,
      confirmUnsaved: async () => 'cancel',
      startReader: async () => 1,
      commitReader: async () => undefined,
      discardReader: async () => undefined,
      setDirty: () => undefined,
      saveBeforeCloseResult: () => undefined,
      nodeStatus: async () => (called.push(['nodeStatus']), { ok: true }),
      exportOutputDialog: async (p, kind) => (called.push(['exportOutputDialog', p, kind]), null),
      exportConfirmOverwrite: async (t) => (called.push(['exportConfirmOverwrite', t]), false),
      exportStart: async (a) => (called.push(['exportStart', a]), 'started'),
      exportAbort: () => void called.push(['exportAbort']),
      appInfo: async () => ({ version: '0.1.0', build: null }),
    };
    registerIpc(ipcMain, () => app, impl);
    const trusted = { sender: app, senderFrame: { url: 'app://bundle-editor/index.html' } };
    const invoke = (ch: string, ...args: unknown[]): string => {
      try {
        invokeHandlers.get(ch)!(trusted, ...args);
        return 'ok';
      } catch {
        return 'rejected';
      }
    };
    const results = [
      invoke(CHANNELS.exportOutputDialog, 1, 'bundle'),
      invoke(CHANNELS.exportOutputDialog, '/d/x.bundle'),
      invoke(CHANNELS.exportOutputDialog, '/d/x.bundle', 'zip'),
      invoke(CHANNELS.exportOutputDialog, '/d/x.bundle', 'bundle'),
      invoke(CHANNELS.exportOutputDialog, '/d/x.nvd', 'nvd'),
      invoke(CHANNELS.exportConfirmOverwrite, { bundle: 3 }),
      invoke(CHANNELS.exportConfirmOverwrite, { bundle: '/o/out.bundle' }),
      invoke(CHANNELS.exportStart, { input: '/a', project: '/p', output: 3, force: false }),
      invoke(CHANNELS.exportStart, { input: '/a', project: '/p', output: 'rel/out.bundle', force: false }),
      invoke(CHANNELS.exportStart, { input: '/a', project: '/p', output: '/o/out.bundle', force: 'yes' }),
      invoke(CHANNELS.exportStart, { input: '/a', project: '/p', output: '/o/out.bundle', force: true }),
      invoke(CHANNELS.exportAbort),
      invoke(CHANNELS.nodeStatus),
    ];
    expect(results).toEqual(['rejected', 'rejected', 'rejected', 'ok', 'ok', 'rejected', 'ok', 'rejected', 'rejected', 'rejected', 'ok', 'ok', 'ok']);
    expect(called).toEqual([
      ['exportOutputDialog', '/d/x.bundle', 'bundle'],
      ['exportOutputDialog', '/d/x.nvd', 'nvd'],
      ['exportConfirmOverwrite', { bundle: '/o/out.bundle' }],
      ['exportStart', { input: '/a', project: '/p', output: '/o/out.bundle', force: true }],
      ['exportAbort'],
      ['nodeStatus'],
    ]);
    for (const key of ['exportOutputDialog', 'exportConfirmOverwrite', 'exportStart', 'exportAbort', 'exportEvent'] as const) expect(CHANNELS[key].startsWith('be:export:')).toBe(true);
    expect(CHANNELS.nodeStatus.startsWith('be:node:')).toBe(true);
  });

  it('UT-578 e・f preload の口', async () => {
    vi.resetModules();
    const exposed: Record<string, unknown> = {};
    const ipcRenderer = Object.assign(new EventEmitter(), { invoke: vi.fn(async (ch: string) => ch), send: vi.fn() });
    vi.doMock('electron', () => ({ contextBridge: { exposeInMainWorld: (name: string, api: unknown) => (exposed[name] = api) }, ipcRenderer }));
    vi.stubGlobal('window', { postMessage: () => undefined });
    await import('../../src/preload/preload.ts');
    const api = exposed['bundleEditor'] as BundleEditorBridge;
    // e: 登録して 1 通、解除してからもう 1 通。
    const listener = vi.fn<(event: ExportEvent) => void>();
    const off = api.onExportEvent(listener);
    const progress: ExportEvent = { kind: 'progress', phase: 'write', done: 1, total: 2, entry: 'a' };
    ipcRenderer.emit(CHANNELS.exportEvent, {}, progress);
    off();
    ipcRenderer.emit(CHANNELS.exportEvent, {}, progress);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledWith(progress);
    // f: 不正な値は ipc を呼ばずに失敗する。
    const settle = (p: Promise<unknown>) => p.then(() => 'ok', () => 'rejected');
    expect([
      await settle(api.exportConfirmOverwrite({ bundle: 3 } as never)),
      await settle(api.exportStart({ input: '/a', project: '/p', output: 3, force: false } as never)),
      await settle(api.exportStart({ input: '/a', project: '/p', output: 'rel/out.bundle', force: false })),
      await settle(api.exportStart({ input: '/a', project: '/p', output: '/o/out.bundle', force: 'yes' } as never)),
    ]).toEqual(['rejected', 'rejected', 'rejected', 'rejected']);
    expect(ipcRenderer.invoke).not.toHaveBeenCalled();
  });
});

describe('UT-700 メインは appInfo を be:app:info で信頼できる送り手にだけ返し、起動時に作った値をそのまま返す', () => {
  it('UT-700 a・b', async () => {
    const I1 = { version: '0.4.0', build: { commit: '0123456789abcdef0123456789abcdef01234567', builtAt: '2026-10-31T03:04:05.000Z' } };
    const I2 = { version: '0.4.0', build: null };
    for (const info of [I1, I2]) {
      const invokeHandlers = new Map<string, (...a: unknown[]) => unknown>();
      const ipcMain = { handle: (ch: string, h: (...a: unknown[]) => unknown) => invokeHandlers.set(ch, h), on: vi.fn() } as unknown as IpcMain;
      const app = {} as WebContents;
      const noop = async () => null;
      registerIpc(ipcMain, () => app, {
        openBundleDialog: noop,
        openProjectDialog: noop,
        saveProjectDialog: noop,
        confirmUnsaved: async () => 'cancel',
        startReader: async () => 1,
        commitReader: async () => undefined,
        discardReader: async () => undefined,
        setDirty: () => undefined,
        saveBeforeCloseResult: () => undefined,
        ...exportNoop,
        appInfo: () => Promise.resolve(info),
      });
      const handler = invokeHandlers.get(CHANNELS.appInfo)!;
      // a. 信頼できる送り手から 2 回。
      for (let i = 0; i < 2; i++) expect(await handler({ sender: app, senderFrame: { url: 'app://bundle-editor/index.html' } })).toEqual(info);
      // b. フレームの URL が https://example.com/ の送り手は拒否する。
      expect(() => handler({ sender: app, senderFrame: { url: 'https://example.com/' } })).toThrow();
    }
  });
});

describe('UT-2005 preload の exportOutputDialog はパスと種類の両方を ipc へ渡す', () => {
  it('UT-2005 引数', async () => {
    vi.resetModules();
    const exposed: Record<string, unknown> = {};
    const ipcRenderer = Object.assign(new EventEmitter(), { invoke: vi.fn(async (ch: string) => ch), send: vi.fn() });
    vi.doMock('electron', () => ({ contextBridge: { exposeInMainWorld: (name: string, api: unknown) => (exposed[name] = api) }, ipcRenderer }));
    vi.stubGlobal('window', { postMessage: () => undefined });
    await import('../../src/preload/preload.ts');
    const api = exposed['bundleEditor'] as BundleEditorBridge;
    await api.exportOutputDialog('/d/x.nvd', 'nvd');
    expect(ipcRenderer.invoke).toHaveBeenCalledWith(CHANNELS.exportOutputDialog, '/d/x.nvd', 'nvd');
    await expect(api.exportOutputDialog('/d/x.nvd', 'zip' as never)).rejects.toBeInstanceOf(TypeError);
  });
});
