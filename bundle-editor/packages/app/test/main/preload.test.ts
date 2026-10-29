// preload/preload.ts(詳細設計 §3.9。test-unit/app-main.yml の UT-529)。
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
      new Set(['openBundleDialog', 'openProjectDialog', 'saveProjectDialog', 'confirmUnsaved', 'startReader', 'commitReader', 'discardReader', 'onReaderExited', 'setDirty', 'onSaveBeforeClose']),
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
    const channels = [...ipcRenderer.invoke.mock.calls.map((c) => c[0]), ...ipcRenderer.send.mock.calls.map((c) => c[0])];
    expect(channels).toHaveLength(3);
    expect(channels.every((c) => String(c).startsWith('be:'))).toBe(true);
    const port = { p: 1 };
    ipcRenderer.emit(CHANNELS.readerPort, { ports: [port] }, { generation: 2 });
    expect(posted).toEqual([[{ type: READER_PORT_MESSAGE, generation: 2 }, APP_ORIGIN, [port]]]);
    const listener = vi.fn();
    const off = api.onReaderExited(listener);
    off();
    ipcRenderer.emit(CHANNELS.readerExited, {}, 1);
    expect(listener).not.toHaveBeenCalled();
  });
});
