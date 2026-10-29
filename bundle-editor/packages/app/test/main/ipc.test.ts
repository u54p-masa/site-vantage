// main/ipc.ts(詳細設計 §3.9。test-unit/app-main.yml の UT-528)。
import { describe, expect, it, vi } from 'vitest';
import type { IpcMain, WebContents } from 'electron';
import { registerIpc, type IpcHandlers } from '../../src/main/ipc.ts';
import { CHANNELS } from '../../src/shared/bridge-api.ts';

describe('UT-528 メインはアプリのウィンドウから来て、フレームの URL が app://bundle-editor/ で始まる ipc にだけ応じる', () => {
  it('UT-528 a〜d', async () => {
    const handlers = new Map<string, (...a: unknown[]) => unknown>();
    const ipcMain = { handle: (ch: string, h: (...a: unknown[]) => unknown) => handlers.set(ch, h), on: vi.fn() } as unknown as IpcMain;
    const app = {} as WebContents;
    const start = vi.fn(() => 1);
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
      startReader: () => (called.push('startReader'), 1),
      commitReader: async (g) => void called.push(`commitReader:${g}`),
      discardReader: async (g) => void called.push(`discardReader:${g}`),
      setDirty: (d) => void called.push(`setDirty:${d}`),
      saveBeforeCloseResult: (id, ok) => void called.push(`saveBeforeCloseResult:${id}:${ok}`),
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
