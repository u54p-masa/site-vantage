// viewer-ipc.ts の registerViewerIpc と preload の口(詳細設計 §21.1・§21.2。単体試験仕様 test-unit/pano-map.yml)。
import type { IpcMainInvokeEvent, WebContents } from 'electron';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type ViewerHandlers, registerViewerIpc } from '../../../src/main/viewer/viewer-ipc.ts';
import type { SiteVantageBridge } from '../../../src/shared/bridge-api.ts';
import { err, ok } from '../../../src/shared/result.ts';
import { VIEWER_CHANNELS as C } from '../../../src/shared/viewer-api.ts';
import { fakeIpcMain, fakeIpcRenderer } from '../fake-electron.ts';

function routesFor(handlers: ViewerHandlers) {
  const { ipcMain, routes } = fakeIpcMain();
  const mainFrame = { url: 'app://site-vantage/index.html' };
  const contents = { mainFrame } as unknown as WebContents;
  registerViewerIpc(ipcMain, () => contents, handlers);
  const call = (channel: string, ...args: unknown[]): Promise<unknown> => routes.get(channel)!({ sender: contents, senderFrame: mainFrame } as unknown as IpcMainInvokeEvent, ...args);
  return { call, routes };
}

describe('UT-2903 viewer:* は形を確かめて ViewerService へ渡し、Result の失敗をそのまま返す', () => {
  it('a 3 本を登録し、正しい引数を渡す', async () => {
    const handlers: ViewerHandlers = {
      panoramas: vi.fn(async () => ok({ panos: [], reason: null })),
      panoImage: vi.fn(async () => ok({ kind: 'jpeg' as const, level: null, jpeg: new Uint8Array(1), width: 2, height: 1 })),
      panoDepth: vi.fn(async () => ok(null)),
      floorMaps: vi.fn(async () => err('aborted')),
      tiledMaps: vi.fn(async () => ok([])),
      tiledMap: vi.fn(async () => ok({ tiles: [] })),
    };
    const { call, routes } = routesFor(handlers);
    expect([...routes.keys()].sort()).toEqual(Object.values(C).sort());
    expect(await call(C.panoramas, 3)).toEqual({ ok: true, value: { panos: [], reason: null } });
    expect(await call(C.panoImage, { handle: 3, imageId: 9, stage: 'fine' })).toMatchObject({ ok: true, value: { width: 2 } });
    expect(handlers.panoImage).toHaveBeenCalledWith({ handle: 3, imageId: 9, stage: 'fine' });
    expect(await call(C.floorMaps, 3)).toEqual({ ok: false, error: { kind: 'aborted' } });
  });
  it('b 形の違いは渡さずに invalidArgument', async () => {
    const handlers: ViewerHandlers = { panoramas: vi.fn(), panoImage: vi.fn(), panoDepth: vi.fn(), floorMaps: vi.fn(), tiledMaps: vi.fn(), tiledMap: vi.fn() };
    const { call } = routesFor(handlers);
    expect(await call(C.panoramas, 0)).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(await call(C.panoImage, { handle: 3, imageId: 9, stage: 'huge' })).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(await call(C.floorMaps, '3')).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(handlers.panoramas).not.toHaveBeenCalled();
    expect(handlers.panoImage).not.toHaveBeenCalled();
    expect(handlers.floorMaps).not.toHaveBeenCalled();
  });
});

describe('UT-2904 preload は viewer の 3 つの口を決まったチャネルへ渡す', () => {
  afterEach(() => void vi.doUnmock('electron'));
  it('引数をそのまま渡す', async () => {
    const fake = fakeIpcRenderer();
    const exposed: [string, unknown][] = [];
    vi.resetModules();
    vi.doMock('electron', () => ({ contextBridge: { exposeInMainWorld: (n: string, v: unknown) => void exposed.push([n, v]) }, ipcRenderer: fake.ipcRenderer }));
    await import('../../../src/preload/preload.ts');
    const bridge = exposed[0]![1] as SiteVantageBridge;
    await bridge.viewerPanoramas(4);
    await bridge.viewerPanoImage({ handle: 4, imageId: 1, stage: 'coarse' });
    await bridge.viewerFloorMaps(4);
    expect(fake.invoke.mock.calls).toEqual([
      [C.panoramas, 4],
      [C.panoImage, { handle: 4, imageId: 1, stage: 'coarse' }],
      [C.floorMaps, 4],
    ]);
  });
});

describe('UT-4706 viewer:tiled-maps と viewer:tiled-map は形を確かめて ViewerService へ渡し、preload は決まったチャネルへ引数のまま渡す', () => {
  afterEach(() => void vi.doUnmock('electron'));
  it('a 正しい引数・b 形の違い', async () => {
    const tiles = { tiles: [{ node: 0, png: Uint8Array.from([1]) }] };
    const handlers: ViewerHandlers = { panoramas: vi.fn(), panoImage: vi.fn(), panoDepth: vi.fn(), floorMaps: vi.fn(), tiledMaps: vi.fn(async () => ok([])), tiledMap: vi.fn(async () => ok(tiles)) };
    const { call } = routesFor(handlers);
    expect(await call(C.tiledMap, { handle: 3, mapId: 9, nodes: [0] })).toEqual({ ok: true, value: tiles });
    expect(handlers.tiledMap).toHaveBeenCalledWith({ handle: 3, mapId: 9, nodes: [0] });
    expect(await call(C.tiledMap, { handle: 3, mapId: 9 })).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(handlers.tiledMap).toHaveBeenCalledTimes(1);
    expect(await call(C.tiledMaps, 3)).toEqual({ ok: true, value: [] });
    expect(handlers.tiledMaps).toHaveBeenCalledWith(3);
    expect(await call(C.tiledMaps, 0)).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(handlers.tiledMaps).toHaveBeenCalledTimes(1);
  });
  it('preload', async () => {
    const fake = fakeIpcRenderer();
    const exposed: [string, unknown][] = [];
    vi.resetModules();
    vi.doMock('electron', () => ({ contextBridge: { exposeInMainWorld: (n: string, v: unknown) => void exposed.push([n, v]) }, ipcRenderer: fake.ipcRenderer }));
    await import('../../../src/preload/preload.ts');
    const bridge = exposed[0]![1] as SiteVantageBridge;
    await bridge.viewerTiledMaps(4);
    await bridge.viewerTiledMap({ handle: 4, mapId: 2, nodes: [0, 3] });
    expect(fake.invoke.mock.calls).toEqual([
      [C.tiledMaps, 4],
      [C.tiledMap, { handle: 4, mapId: 2, nodes: [0, 3] }],
    ]);
  });
});

describe('UT-4330 viewer:pano-depth は handle と imageId だけを受けて ViewerService へ渡し、preload は決まったチャネルへ引数のまま渡す', () => {
  afterEach(() => void vi.doUnmock('electron'));
  it('a 正しい引数・b 形の違い・c preload', async () => {
    const depth = { width: 2, height: 1, mm: Uint16Array.from([1000, 0]) };
    const handlers: ViewerHandlers = { panoramas: vi.fn(), panoImage: vi.fn(), panoDepth: vi.fn(async () => ok(depth)), floorMaps: vi.fn(), tiledMaps: vi.fn(), tiledMap: vi.fn() };
    const { call } = routesFor(handlers);
    expect(await call(C.panoDepth, { handle: 3, imageId: 9 })).toEqual({ ok: true, value: depth });
    expect(handlers.panoDepth).toHaveBeenCalledWith({ handle: 3, imageId: 9 });
    for (const bad of [{ handle: 3, imageId: 9, stage: 'fine' }, { handle: 0, imageId: 9 }, { handle: 3, imageId: -1 }, null, [3, 9]]) expect(await call(C.panoDepth, bad)).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(handlers.panoDepth).toHaveBeenCalledTimes(1);
    const fake = fakeIpcRenderer();
    const exposed: [string, unknown][] = [];
    vi.resetModules();
    vi.doMock('electron', () => ({ contextBridge: { exposeInMainWorld: (n: string, v: unknown) => void exposed.push([n, v]) }, ipcRenderer: fake.ipcRenderer }));
    await import('../../../src/preload/preload.ts');
    const bridge = exposed[0]![1] as SiteVantageBridge;
    await bridge.viewerPanoDepth({ handle: 4, imageId: 1 });
    expect(fake.invoke.mock.calls).toEqual([[C.panoDepth, { handle: 4, imageId: 1 }]]);
  });
});
