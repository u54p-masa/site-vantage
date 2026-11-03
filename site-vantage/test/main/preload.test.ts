// preload.ts(詳細設計 §1.3・§3.2)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CHANNELS, type SiteVantageBridge } from '../../src/shared/bridge-api.ts';
import { fakeIpcRenderer } from './fake-electron.ts';

async function load() {
  const fake = fakeIpcRenderer();
  const exposed: [string, unknown][] = [];
  vi.resetModules();
  vi.doMock('electron', () => ({ contextBridge: { exposeInMainWorld: (n: string, v: unknown) => void exposed.push([n, v]) }, ipcRenderer: fake.ipcRenderer }));
  await import('../../src/preload/preload.ts');
  return { ...fake, exposed, bridge: exposed[0]![1] as SiteVantageBridge };
}
afterEach(() => void vi.doUnmock('electron'));

const AUTH = { instanceId: 'a', state: 'loggedIn', refresh: 'fresh' };

describe('preload', () => {
  it('UT-182 window.siteVantage だけを公開する', async () => {
    const { bridge, exposed, invoke, emitter, ipcRenderer } = await load();
    expect(exposed.map(([n]) => n)).toEqual(['siteVantage']);
    const keys = Object.keys(bridge);
    const events = ['authChanged', 'cacheChanged', 'connectivityChanged'];
    const expectedKeys = Object.keys(CHANNELS).filter((k) => !events.includes(k)).concat('onAuthChanged', 'onCacheChanged', 'onConnectivityChanged');
    expect(keys.sort()).toEqual(expectedKeys.sort());
    for (const v of Object.values(bridge)) expect(typeof v).toBe('function');
    expect(Object.values(bridge)).not.toContain(ipcRenderer);
    expect(Object.values(bridge)).not.toContain(ipcRenderer.invoke);

    // 決まったチャネルへ決まった引数だけを渡す。素通しではない。
    const read = { handle: 1, datasetId: 1, layer: 'cloud', offset: 0, size: 1, requestId: 1 } as const;
    await bridge.settingsGet();
    await bridge.settingsUpdate({ pointSize: 1 });
    await bridge.instancesList();
    await bridge.instancesAdd('u', 'n');
    await bridge.instancesRemove('i');
    await bridge.instancesSelect(null);
    await bridge.authStart();
    await bridge.authReopen();
    await bridge.authCancel();
    await bridge.authRetry();
    await bridge.authLogout();
    await bridge.sitesList();
    await bridge.siteOpen(7);
    await bridge.siteClose();
    await bridge.siteModel(3);
    await bridge.datasetOpen(1, 2);
    await bridge.cloudReadHierarchy(read);
    await bridge.cloudReadNode({ ...read, expectedBytes: 2 });
    await bridge.cloudCancel([1]);
    const save = { record: {} as never, top: new Float32Array(0), filled: new Uint8Array(0), overwrite: false };
    await bridge.volumeList(1);
    await bridge.volumeLoad(1, 'r');
    await bridge.volumeSave(1, save);
    await bridge.volumeDelete(1, 'r');
    const m = { id: 'm', kind: 'point', name: 'n', visible: true, points: [[0, 0, 0]], createdAt: 0 } as const;
    await bridge.measureList(3);
    await bridge.measurePut(3, m);
    await bridge.measureRemove(3, 'm');
    await bridge.poisList(3);
    await bridge.poiIcon(3, 4);
    await bridge.cacheGet();
    await bridge.cacheClear('cloud');
    await bridge.cachePin(3, true);
    await bridge.cacheResume('p');
    await bridge.cacheCheck('p');
    await bridge.cacheCancelPin('p');
    await bridge.cacheUnpin('p');
    const eventChannels: string[] = [CHANNELS.authChanged, CHANNELS.cacheChanged, CHANNELS.connectivityChanged];
    expect(invoke.mock.calls.map((c) => c[0])).toEqual(Object.values(CHANNELS).filter((c) => !eventChannels.includes(c)));
    expect(invoke).toHaveBeenCalledWith(CHANNELS.cachePin, 3, true);
    expect(invoke).toHaveBeenCalledWith(CHANNELS.volumeSave, 1, save);
    expect(invoke).toHaveBeenCalledWith(CHANNELS.volumeLoad, 1, 'r');
    expect(invoke).toHaveBeenCalledWith(CHANNELS.datasetOpen, 1, 2);
    expect(invoke).toHaveBeenCalledWith(CHANNELS.measureList, 3);
    expect(invoke).toHaveBeenCalledWith(CHANNELS.measurePut, 3, m);
    expect(invoke).toHaveBeenCalledWith(CHANNELS.measureRemove, 3, 'm');
    expect(invoke).toHaveBeenCalledWith(CHANNELS.datasetOpen, 1, 2);
    expect(invoke).toHaveBeenCalledWith(CHANNELS.poisList, 3);
    expect(invoke).toHaveBeenCalledWith(CHANNELS.poiIcon, 3, 4);
    invoke.mockClear();
    await (bridge.settingsGet as unknown as (...a: unknown[]) => Promise<unknown>)('auth:logout', 'extra');
    expect(invoke.mock.calls).toEqual([[CHANNELS.settingsGet]]);

    // 購読は event の sender を渡さず、形の違う値を落とし、解除できる。
    const got: unknown[][] = [];
    const off = bridge.onAuthChanged((...args: unknown[]) => void got.push(args));
    emitter.emit(CHANNELS.authChanged, { sender: { secret: true } }, AUTH);
    emitter.emit(CHANNELS.authChanged, { sender: {} }, { instanceId: 'a', state: 'bad' });
    expect(got).toEqual([[AUTH]]);
    off();
    expect(emitter.listenerCount(CHANNELS.authChanged)).toBe(0);
    emitter.emit(CHANNELS.authChanged, {}, AUTH);
    expect(got).toHaveLength(1);

    // MessagePort を受け渡す口が無い。
    const source = readFileSync(join(process.cwd(), 'src/preload/preload.ts'), 'utf8');
    expect(source).not.toMatch(/MessagePort|MessageChannel|postMessage|\.ports/);
  });
  it('UT-1053 preload は site:model を handle だけで呼ぶ口として公開する', async () => {
    const { bridge, invoke } = await load();
    const value = { ok: true, value: { floors: [] } };
    invoke.mockResolvedValueOnce(value);
    await expect((bridge.siteModel as unknown as (...a: unknown[]) => Promise<unknown>)(3, 'extra')).resolves.toBe(value);
    expect(invoke.mock.calls).toEqual([[CHANNELS.siteModel, 3]]);
  });
  it('UT-W52 購読の解除は重ねて呼んでも他の購読に影響しない', async () => {
    const { bridge, emitter } = await load();
    const a: unknown[] = [];
    const b: unknown[] = [];
    const offA = bridge.onAuthChanged((e) => void a.push(e));
    bridge.onAuthChanged((e) => void b.push(e));
    offA();
    offA();
    emitter.emit(CHANNELS.authChanged, {}, AUTH);
    expect(a).toEqual([]);
    expect(b).toEqual([AUTH]);
    expect(emitter.listenerCount(CHANNELS.authChanged)).toBe(1);
  });

  it('UT-619 preload の poisList と poiIcon は決めたチャネルへ引数をそのまま渡す', async () => {
    const { bridge, invoke } = await load();
    await bridge.poisList(3);
    await bridge.poiIcon(3, 5);
    expect(invoke.mock.calls).toEqual([
      [CHANNELS.poisList, 3],
      [CHANNELS.poiIcon, 3, 5],
    ]);
  });
});
