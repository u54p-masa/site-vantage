// bridge-api.ts(詳細設計 §3.2)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { IpcMainInvokeEvent, WebContents } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import { registerIpc, type IpcHandlers } from '../../src/main/ipc.ts';
import { CHANNELS, DEFAULT_SETTINGS, isAuthChanged, isIntId, parseCloudRead, parseCloudReadNode, parseSettingsPatch } from '../../src/shared/bridge-api.ts';
import { fakeIpcMain } from '../main/fake-electron.ts';
import { APP_CLOSE_CHANNELS, MODEL3D_CHANNELS, MODEL3D_EVENTS } from '../../src/shared/model3d-api.ts';

const MIB = 1024 * 1024;
const read = { handle: 1, datasetId: 1, layer: 'cloud', offset: 0, size: 22, requestId: 1 };

describe('チャネル', () => {
  it('UT-175 チャネルの集合が決めたものと完全一致する', () => {
    expect(Object.values(CHANNELS).sort()).toEqual(
      ['settings:get', 'settings:update', 'instances:list', 'instances:add', 'instances:remove', 'instances:select', 'auth:start', 'auth:reopen', 'auth:cancel', 'auth:retry', 'auth:logout', 'sites:list', 'site:open', 'site:close', 'dataset:open', 'cloud:read-hierarchy', 'cloud:read-node', 'cloud:cancel', 'auth:changed'].sort(),
    );
    // 1. invoke は本体の 18 本と、詳細設計 §14.4.1 の model3d の 23 本と app:close の計 42 本。
    const model3d = [
      'model3d:status', 'model3d:auth-start', 'model3d:placements-list', 'model3d:placement-get', 'model3d:placement-put', 'model3d:placement-remove',
      'model3d:library-list', 'model3d:library-put', 'model3d:library-remove', 'model3d:category-add', 'model3d:category-rename', 'model3d:category-remove',
      'model3d:file-stat', 'model3d:file-read', 'model3d:prepare-begin', 'model3d:converted-begin', 'model3d:write-chunk', 'model3d:write-finish',
      'model3d:write-abort', 'model3d:prepare-copy', 'model3d:op-query', 'model3d:op-abort', 'model3d:cancel',
    ];
    const invokes = [...Object.values(CHANNELS).filter((c) => c !== CHANNELS.authChanged), ...Object.values(MODEL3D_CHANNELS), APP_CLOSE_CHANNELS.close];
    expect(invokes).toHaveLength(42);
    expect(Object.values(MODEL3D_CHANNELS).sort()).toEqual(model3d.sort());
    expect(new Set(invokes).size).toBe(42);
    // 2. メインからの知らせは 4 本。
    expect([CHANNELS.authChanged, ...Object.values(MODEL3D_EVENTS), APP_CLOSE_CHANNELS.closeRequested].sort()).toEqual(['app:close-requested', 'auth:changed', 'model3d:changed', 'model3d:progress']);
    expect(Object.values(APP_CLOSE_CHANNELS).sort()).toEqual(['app:close', 'app:close-requested']);
    // 3. 3D モデルの口に URL を引数に持つものは無い。
    const api = readFileSync(join(process.cwd(), 'src/shared/model3d-api.ts'), 'utf8');
    const model3dBridge = /export interface Model3dBridge \{([\s\S]*?)\n\}/.exec(api)?.[1] ?? '';
    expect(model3dBridge.length).toBeGreaterThan(0);
    expect(model3dBridge.split('\n').filter((l) => /\burl\b/i.test(l))).toEqual([]);
    const source = readFileSync(join(process.cwd(), 'src/shared/bridge-api.ts'), 'utf8');
    const bridge = /export interface SiteVantageBridge extends Model3dBridge \{([\s\S]*?)\n\}/.exec(source)?.[1] ?? '';
    const withUrl = bridge.split('\n').filter((l) => /\burl\b/i.test(l) && !l.trim().startsWith('/**'));
    expect(withUrl).toHaveLength(1);
    expect(withUrl[0]).toContain('instancesAdd(url: string');
  });
});

describe('引数の検証', () => {
  const setup = () => {
    const { ipcMain, routes } = fakeIpcMain();
    const mainFrame = { url: 'app://site-vantage/index.html' };
    const contents = { mainFrame } as unknown as WebContents;
    const instancesAdd = vi.fn(() => 'done');
    const cloudCancel = vi.fn();
    registerIpc(ipcMain, () => contents, { instancesAdd, cloudCancel } as unknown as IpcHandlers);
    return { call: (ch: string, ...a: unknown[]) => routes.get(ch)!({ sender: contents, senderFrame: mainFrame } as unknown as IpcMainInvokeEvent, ...a), instancesAdd, cloudCancel };
  };

  it('UT-176 引数の検証関数は型の違いを拒む', async () => {
    // size
    expect(parseCloudRead({ ...read, size: 64 * MIB })).toEqual({ ...read, size: 64 * MIB });
    for (const size of [64 * MIB + 1, 0, -1, 1.5, '1', null, undefined]) expect(parseCloudRead({ ...read, size }), String(size)).toBeNull();
    // expectedBytes
    expect(parseCloudReadNode({ ...read, expectedBytes: 256 * MIB })).toEqual({ ...read, expectedBytes: 256 * MIB });
    for (const expectedBytes of [256 * MIB + 1, 0, -1, 1.5, '1', null, undefined]) expect(parseCloudReadNode({ ...read, expectedBytes }), String(expectedBytes)).toBeNull();
    // offset
    expect(parseCloudRead({ ...read, offset: 0 })).toEqual(read);
    for (const offset of [-1, 1.5, 2 ** 53, '0', null, undefined]) expect(parseCloudRead({ ...read, offset }), String(offset)).toBeNull();
    // requestId
    expect(parseCloudRead({ ...read, requestId: 1 })).toEqual(read);
    for (const requestId of [0, -1, 1.5, null, undefined]) expect(parseCloudRead({ ...read, requestId }), String(requestId)).toBeNull();
    // layer
    expect(parseCloudRead({ ...read, layer: 'cloud' })).toEqual(read);
    expect(parseCloudRead({ ...read, layer: 'visibility' })).toEqual({ ...read, layer: 'visibility' });
    for (const layer of ['other', 1, null, undefined]) expect(parseCloudRead({ ...read, layer }), String(layer)).toBeNull();
    // handle と datasetId
    for (const key of ['handle', 'datasetId']) for (const v of [-1, 1.5, '1', null, undefined]) expect(parseCloudRead({ ...read, [key]: v }), `${key} ${String(v)}`).toBeNull();
    // 全体の型
    for (const v of [null, undefined, 1, 'x', []]) {
      expect(parseCloudRead(v)).toBeNull();
      expect(parseCloudReadNode(v)).toBeNull();
      expect(parseSettingsPatch(v)).toBeNull();
    }
    // settings:update
    expect(parseSettingsPatch({ instances: [] })).toBeNull();
    expect(parseSettingsPatch({ pointSize: 6 })).toBeNull();
    expect(parseSettingsPatch({ pointBudget: 3_000_000 })).toBeNull();
    expect(parseSettingsPatch({ pointSize: 5 })).toEqual({ pointSize: 5 });

    // cloud:cancel の件数と、URL・表示名の字数は受け口で見る。
    const { call, instancesAdd, cloudCancel } = setup();
    const bad = { ok: false, error: { kind: 'invalidArgument' } };
    expect(await call(CHANNELS.cloudCancel, new Array(1024).fill(1))).toMatchObject({ ok: true });
    expect(cloudCancel).toHaveBeenCalledOnce();
    expect(await call(CHANNELS.cloudCancel, new Array(1025).fill(1))).toEqual(bad);
    expect(cloudCancel).toHaveBeenCalledOnce();
    expect(await call(CHANNELS.instancesAdd, 'x'.repeat(2048))).toMatchObject({ ok: true });
    expect(await call(CHANNELS.instancesAdd, 'x'.repeat(2049))).toEqual(bad);
    expect(await call(CHANNELS.instancesAdd, 'https://a', 'n'.repeat(200))).toMatchObject({ ok: true });
    expect(await call(CHANNELS.instancesAdd, 'https://a', 'n'.repeat(201))).toEqual(bad);
    expect(await call(CHANNELS.instancesAdd)).toEqual(bad);
    expect(await call(CHANNELS.instancesAdd, null)).toEqual(bad);
    expect(instancesAdd).toHaveBeenCalledTimes(2);
  });
});

describe('parseSettingsPatch', () => {
  it('正しい部分を通す', () => {
    const p = { language: null, theme: 'dark', pointBudget: 2_000_000, pointSize: 5, panels: { left: { open: false, width: 220 }, right: { width: 560 } } };
    expect(parseSettingsPatch(p)).toEqual(p);
    expect(parseSettingsPatch({})).toEqual({});
  });
  it('知らないキー(instances)・型と範囲の違いを拒む', () => {
    for (const v of [null, [], { instances: [] }, { version: 2 }, { language: 'fr' }, { theme: 1 }, { pointBudget: 3 }, { pointSize: 0 }, { pointSize: 6 }, { pointSize: 1.5 }, { panels: 1 }, { panels: { mid: {} } }, { panels: { left: { width: 219 } } }, { panels: { right: { width: 561 } } }, { panels: { left: { open: 1 } } }, { panels: { left: { x: 1 } } }]) {
      expect(parseSettingsPatch(v), JSON.stringify(v)).toBeNull();
    }
  });
  it('既定値は機能設計の値', () => {
    expect(DEFAULT_SETTINGS).toEqual({
      language: null,
      theme: null,
      panels: { left: { open: true, width: 280 }, right: { open: true, width: 360 } },
      pointBudget: 8_000_000,
      pointSize: 2,
      model3d: { autoPreview: true, selectionBox: { visible: true, color: '#1a73e8', opacity: 0.5 }, simultaneous: false, libraryView: 'icon-l' },
    });
  });
});

describe('小さな検査', () => {
  it('parseCloudRead・parseCloudReadNode', () => {
    const r = { handle: 1, datasetId: 2, layer: 'visibility', offset: 0, size: 1, requestId: 3 };
    expect(parseCloudRead({ ...r, extra: 'x' })).toEqual(r);
    expect(parseCloudRead(null)).toBeNull();
    expect(parseCloudReadNode({ ...r, expectedBytes: 5 })).toEqual({ ...r, expectedBytes: 5 });
    expect(parseCloudReadNode(null)).toBeNull();
    expect(parseCloudReadNode({ ...r, expectedBytes: 0 })).toBeNull();
  });
  it('isIntId', () => {
    expect([1, 0].every(isIntId)).toBe(true);
    expect([-1, 1.5, '1', Number.NaN].some(isIntId)).toBe(false);
  });
  it('isAuthChanged', () => {
    expect(isAuthChanged({ instanceId: 'a', state: 'loggedIn', username: 'u' })).toBe(true);
    expect(isAuthChanged({ instanceId: 'a', state: 'loggedOut', reason: 'denied' })).toBe(true);
    for (const v of [null, {}, { instanceId: 'a', state: 'x' }, { instanceId: 'a', state: 'loggedOut', reason: 'x' }, { instanceId: 'a', state: 'loggedIn', username: 1 }]) expect(isAuthChanged(v)).toBe(false);
  });
});
