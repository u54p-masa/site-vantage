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
