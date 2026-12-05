// bridge-api.ts(詳細設計 §3.2)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { IpcMainInvokeEvent, WebContents } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import { registerIpc, type IpcHandlers } from '../../src/main/ipc.ts';
import { BUNDLE_CAPABILITIES, CHANNELS, DEFAULT_SETTINGS, IVION_CAPABILITIES, OVERLAP_EVENT, isAuthChanged, isIntId, parseCloudRead, parseCloudReadNode, parseSettingsPatch, parseVolumeSave, DEFAULT_PANE_DISPLAY } from '../../src/shared/bridge-api.ts';
import { volumeRecordInput } from './volume-fixtures.ts';
import { fakeIpcMain } from '../main/fake-electron.ts';
import { APP_CLOSE_CHANNELS, MODEL3D_CHANNELS, MODEL3D_EVENTS } from '../../src/shared/model3d-api.ts';
import { AI_CHANNELS, AI_EVENTS } from '../../src/shared/ai-api.ts';
import { PLATE_CHANNELS, PLATE_EVENTS } from '../../src/shared/plate-api.ts';

const MIB = 1024 * 1024;
const read = { handle: 1, datasetId: 1, layer: 'cloud', offset: 0, size: 22, requestId: 1 };

describe('チャネル', () => {
  it('UT-175 チャネルの集合が決めたものと完全一致する', () => {
    expect(Object.values(CHANNELS).sort()).toEqual(
      ['settings:get', 'settings:update', 'instances:list', 'instances:add', 'instances:remove', 'instances:select', 'auth:start', 'auth:reopen', 'auth:cancel', 'auth:retry', 'auth:logout', 'sites:list', 'site:open', 'site:close', 'site:model', 'site:geo-ref', 'dataset:open', 'cloud:read-hierarchy', 'cloud:read-node', 'cloud:cancel', 'volume:list', 'volume:load', 'volume:save', 'volume:delete', 'physics:index-open', 'physics:index-read', 'physics:index-put-begin', 'physics:index-put-chunk', 'physics:index-put-end', 'physics:index-delete', 'measure:list', 'measure:put', 'measure:remove', 'pois:list', 'poi:icon', 'cache:get', 'cache:clear', 'cache:pin', 'cache:resume', 'cache:check', 'cache:cancel-pin', 'cache:unpin', 'cache:usage', 'cache:delete-scope', 'cache:download', 'cache:refresh', 'cache:open-log', 'auth:changed', 'cache:changed', 'connectivity:changed', 'bundles:add', 'mask:load', 'mask:save', 'mask:reset', 'mask:tools', 'mask:export-pick', 'mask:export-start', 'mask:export-abort', 'mask:export-reveal', 'mask:export-open', 'mask:count', 'mask:count-cancel', 'mask:service-retry', 'mask:preview', 'mask:preview-clear', 'mask:overlay', 'mask:cloud-preview', 'overlap:start', 'overlap:hidden', 'overlap:table'].sort(),
    );
    // 2. invoke は本体の 43 本(site:geo-ref・cache:open-log・簡易物理の physics:index-* 6 本を含む。詳細設計 §49.10・§65.5.2)と、詳細設計 §14.4.1 の model3d の 23 本と app:close と、UT-1770 の ai と labels の 18 本(ai:open-install-log を含む。詳細設計 §15.5.8)と、UT-1920 の plates の 19 本と、bundle の bundles:add(詳細設計 §72.6.5)と、マスクの mask:load・mask:save・mask:reset(詳細設計 §73.3)と書き出しの mask:tools・mask:export-*(5 本。§73.8)と、マスクのヘルパーの mask:count・mask:count-cancel・mask:service-retry(§73.12.5)と、パノラマのプレビューの mask:preview・mask:preview-clear(§73.14.1)と、重ね表示の mask:overlay(§73.15.1)と、点群のプレビューの mask:cloud-preview(§73.16.1)と、重なりの整理の overlap:start・overlap:hidden・overlap:table(§74.3.1)の計 128 本。
    const model3d = [
      'model3d:status', 'model3d:auth-start', 'model3d:placements-list', 'model3d:placement-get', 'model3d:placement-put', 'model3d:placement-remove',
      'model3d:library-list', 'model3d:library-put', 'model3d:library-remove', 'model3d:category-add', 'model3d:category-rename', 'model3d:category-remove',
      'model3d:file-stat', 'model3d:file-read', 'model3d:prepare-begin', 'model3d:converted-begin', 'model3d:write-chunk', 'model3d:write-finish',
      'model3d:write-abort', 'model3d:prepare-copy', 'model3d:op-query', 'model3d:op-abort', 'model3d:cancel',
    ];
    const events: string[] = [CHANNELS.authChanged, CHANNELS.cacheChanged, CHANNELS.connectivityChanged];
    const invokes = [...Object.values(CHANNELS).filter((c) => !events.includes(c)), ...Object.values(MODEL3D_CHANNELS), APP_CLOSE_CHANNELS.close, ...Object.values(AI_CHANNELS), ...Object.values(PLATE_CHANNELS)];
    expect(invokes).toHaveLength(128);
    expect(Object.values(MODEL3D_CHANNELS).sort()).toEqual(model3d.sort());
    expect(Object.values(AI_CHANNELS)).toHaveLength(18);
    expect(Object.values(PLATE_CHANNELS)).toHaveLength(19);
    expect(new Set(invokes).size).toBe(128);
    // 3. メインからの知らせは 9 本。
    expect([...events, ...Object.values(MODEL3D_EVENTS), APP_CLOSE_CHANNELS.closeRequested, ...Object.values(AI_EVENTS), ...Object.values(PLATE_EVENTS)].sort()).toEqual(
      ['ai:changed', 'ai:install-progress', 'app:close-requested', 'auth:changed', 'cache:changed', 'connectivity:changed', 'model3d:changed', 'model3d:progress', 'plates:changed'],
    );
    expect(Object.values(APP_CLOSE_CHANNELS).sort()).toEqual(['app:close', 'app:close-requested']);
    // 4. 3D モデルの口と AI の口とプレートの口と部材の当てはめの口に URL を引数に持つものは無い。
    const api = readFileSync(join(process.cwd(), 'src/shared/model3d-api.ts'), 'utf8');
    const model3dBridge = /export interface Model3dBridge \{([\s\S]*?)\n\}/.exec(api)?.[1] ?? '';
    expect(model3dBridge.length).toBeGreaterThan(0);
    expect(model3dBridge.split('\n').filter((l) => /\burl\b/i.test(l))).toEqual([]);
    const aiSource = readFileSync(join(process.cwd(), 'src/shared/ai-api.ts'), 'utf8');
    const aiBridge = /export interface AiBridge \{([\s\S]*?)\n\}/.exec(aiSource)?.[1] ?? '';
    expect(aiBridge.length).toBeGreaterThan(0);
    expect(aiBridge.split('\n').filter((l) => /\burl\b/i.test(l))).toEqual([]);
    const plateSource = readFileSync(join(process.cwd(), 'src/shared/plate-api.ts'), 'utf8');
    const plateBridge = /export interface PlateBridge \{([\s\S]*?)\n\}/.exec(plateSource)?.[1] ?? '';
    expect(plateBridge.length).toBeGreaterThan(0);
    expect(plateBridge.split('\n').filter((l) => /\burl\b/i.test(l))).toEqual([]);
    const bimSource = readFileSync(join(process.cwd(), 'src/shared/bim-api.ts'), 'utf8');
    const bimBridge = /export interface BimBridge \{([\s\S]*?)\n\}/.exec(bimSource)?.[1] ?? '';
    expect(bimBridge.length).toBeGreaterThan(0);
    expect(bimBridge.split('\n').filter((l) => /\burl\b/i.test(l))).toEqual([]);
    const source = readFileSync(join(process.cwd(), 'src/shared/bridge-api.ts'), 'utf8');
    const bridge = /export interface SiteVantageBridge extends Model3dBridge, AiBridge, PlateBridge, MeshBridge, MeshTiledBridge, BimBridge, ViewerBridge, PoiBridge, ProjectBridge, ViewPresetBridge, CadBridge, MeasureExportBridge \{([\s\S]*?)\n\}/.exec(source)?.[1] ?? '';
    // パノラマの表示と 2D フロアマップの口(詳細設計 §21.2)にも URL を引数に持つものは無い。
    const viewerSource = readFileSync(join(process.cwd(), 'src/shared/viewer-api.ts'), 'utf8');
    const viewerBridge = /export interface ViewerBridge \{([\s\S]*?)\n\}/.exec(viewerSource)?.[1] ?? '';
    expect(viewerBridge.length).toBeGreaterThan(0);
    expect(viewerBridge.split('\n').filter((l) => /\burl\b/i.test(l))).toEqual([]);
    // POIツールの口(詳細設計 §26.2)にも URL を引数に持つものは無い。
    const poiSource = readFileSync(join(process.cwd(), 'src/shared/poi-api.ts'), 'utf8');
    const poiBridge = /export interface PoiBridge \{([\s\S]*?)\n\}/.exec(poiSource)?.[1] ?? '';
    expect(poiBridge.length).toBeGreaterThan(0);
    expect(poiBridge.split('\n').filter((l) => /\burl\b/i.test(l))).toEqual([]);
    // プロジェクトエクスプローラーの口(詳細設計 §63.2)にも URL を引数に持つものは無い。
    const projectSource = readFileSync(join(process.cwd(), 'src/shared/project-api.ts'), 'utf8');
    const projectBridge = /export interface ProjectBridge \{([\s\S]*?)\n\}/.exec(projectSource)?.[1] ?? '';
    expect(projectBridge.length).toBeGreaterThan(0);
    expect(projectBridge.split('\n').filter((l) => /\burl\b/i.test(l))).toEqual([]);
    // CAD 変換の部品の口(詳細設計 §67.3)にも URL とファイル名を引数に持つものは無い。
    const cadSource = readFileSync(join(process.cwd(), 'src/shared/cad-api.ts'), 'utf8');
    const cadBridge = /export interface CadBridge \{([\s\S]*?)\n\}/.exec(cadSource)?.[1] ?? '';
    expect(cadBridge.length).toBeGreaterThan(0);
    expect(cadBridge.split('\n').filter((l) => /\b(url|fileName|name)\b/i.test(l) && !l.trim().startsWith('/**'))).toEqual([]);
    // 計測の書き出しの口(詳細設計 §13.14.4)にも URL とパスを引数に持つものは無い。
    const exportSource = readFileSync(join(process.cwd(), 'src/shared/measure-export-api.ts'), 'utf8');
    const exportBridge = /export interface MeasureExportBridge \{([\s\S]*?)\n\}/.exec(exportSource)?.[1] ?? '';
    expect(exportBridge.length).toBeGreaterThan(0);
    expect(exportBridge.split('\n').filter((l) => /\b(url|path)\b/i.test(l) && !l.trim().startsWith('/**'))).toEqual([]);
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
    // measureDigits は 3 項目を全部そろえて渡す。
    expect(parseSettingsPatch({ measureDigits: { length: 1, area: 3, angle: 2 } })).toEqual({ measureDigits: { length: 1, area: 3, angle: 2 } });
    for (const measureDigits of [{ length: 5, area: 2, angle: 1 }, { length: 3, area: 0, angle: 1 }, { length: 3, area: 2, angle: 3 }, { length: 3 }, { length: 3, area: 2, angle: 1, extra: 1 }, { length: 3, area: 2, angle: 1.5 }, 'x', null]) {
      expect(parseSettingsPatch({ measureDigits }), JSON.stringify(measureDigits)).toBeNull();
    }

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
    // measure の口: handle は非負の整数、id は空でない文字列(中身の検証は UT-1150〜UT-1154)。
    for (const handle of [-1, 1.5, '1', null]) {
      expect(await call(CHANNELS.measureList, handle), String(handle)).toEqual(bad);
      expect(await call(CHANNELS.measurePut, handle, {}), String(handle)).toEqual(bad);
      expect(await call(CHANNELS.measureRemove, handle, 'x'), String(handle)).toEqual(bad);
    }
    for (const id of ['', 1, null, 'x'.repeat(65)]) expect(await call(CHANNELS.measureRemove, 1, id), String(id)).toEqual(bad);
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
    // プライマリ以外の 3D 表示の既定(§58.16)
    const paneView = { source: 'cloud', projection: 'ortho', nav: 'orbit', dollhouse: false, viewLock: 'side', markers: true, display: DEFAULT_PANE_DISPLAY };
    expect(DEFAULT_SETTINGS).toEqual({
      language: null,
      theme: null,
      panels: { left: { open: true, width: 280, section: 'site' }, right: { open: true, width: 360, section: 'poi' }, map: { open: true, height: 320, rotation: 0 }, model3d: { dock: 'embed', x: 16, y: 16, width: 280 }, hideVolume: { dock: 'embed', x: 12, y: 12, width: 280, embedHeight: null, fill: 'bottom', pointsInsideOnly: false, pointsHighlight: false }, viewOps: { open: false, x: null, y: null }, viewPreset: { dock: 'embed', x: 12, y: 12, width: 280, embedHeight: null }, mask: { panoPreview: true, overlay: false, cloudPreview: false } },
      pointBudget: 8_000_000,
      pointSize: 2,
      pointSizeMode: 'attenuated',
      attenuatedPointSize: 0.7,
      background: '#000000',
      pointColorMode: 'rgb',
      edl: false,
      projection: 'perspective',
      pointTransparency: 0,
      cloudQuality: { preset: 'balanced', range: 150, maxDepth: 8, minNodePixels: 50 },
      markerOcclusion: false,
      cropGizmo: false,
      cropMode: 'box',
      cropFloor: { floor: null, height: null },
      cropDepth: { near: 0, far: 20 },
      crops: [],
      paneCrops: [],
      hideVolumes: [],
      dollhouses: [],
      cacheLimits: { cloud: 10, pano: 1 },
      measureDigits: { length: 3, area: 2, angle: 1 },
      measureUnits: 'metric',
      measureCoords: 'site',
      measureDisplay: { names: false, segments: true, cursor: false, magnifier: true, plane: false },
      poiFilters: [],
      model3d: { autoPreview: true, selectionBox: { visible: true, color: '#1a73e8', opacity: 0.5 }, simultaneous: false, libraryView: 'icon-l', gizmoMoveWithRotate: true },
      aiLabel: { method: 'word', radius: 15, ratio: 0.5, threshold: 0.5, tier: 'auto', provider: 'local' },
      plates: { radius: 8, fine: false, readCount: 2, mergeDistanceCm: 30, lastGroups: ['equipment-nameplate', 'room-sign', 'floor-sign', 'ceiling-sign', 'pipe-marker'] },
      mesh: { voxelSize: 0.02, depth: 'auto', densityPercent: 1, distanceThreshold: 0.05, holeFill: true, opacity: 0.5 },
      meshTiled: { threshold: 15, tileSize: 10, overlap: 1, concurrency: 'auto' },
      bim: {
        wallThickness: 0.15,
        slabThickness: 0.2,
        objects: { explainWall: 0.03, explainColumn: 0.03, explainPipeRatio: 0.1, explainPipeMin: 0.01, voxel: 0.05, minClusterPoints: 500, contactDistance: 0.05, contactPoints: 50, fillGrid: 0.02, nameRatio: 0.5 },
      },
      // 中央パネルの分割レイアウト(詳細設計 §58.3・§58.16)。どのペインも view は既定の 3D 表示。
      center: {
        split: true,
        bottomVisible: true,
        ratio: 0.6,
        top: { split: false, ratio: 0.5, left: { kind: 'view3d', facing: 'north', crop: 'linked', view: paneView }, right: { kind: 'view3d', facing: 'east', crop: 'linked', view: paneView } },
        bottom: { split: true, ratio: 0.5, left: { kind: 'map', facing: 'north', crop: 'linked', view: paneView }, right: { kind: 'view3d', facing: 'north', crop: 'linked', view: paneView } },
      },
      // 簡易物理(詳細設計 §65.2.1)。
      modelPhysics: { enabled: false, occupancyMin: 1, clearance: 0.02, stepHeight: 0.03, bottomSpacing: 0.01, supportRatio: 0.01, fallback: 'boxBottom', slide: true, stack: true, targets: { cloud: true, models: true }, direction: 'down', outside: 'stop' },
      physicsVoxels: [],
      // パノラマの画質調整(詳細設計 §68.3)。切り・無調整・プリセットなし。
      panoAdjust: { enabled: false, values: { gamma: 1, exposure: 1, contrast: 1, sharpen: 0, saturation: 1, shadows: 0, highlights: 0, blackPoint: 0, whitePoint: 1, autoTone: 0, denoise: 0, compress: 0, wb: 0 }, preset: null },
      cloudOverlap: true,
    });
  });
});

describe('UT-804 settings:update の crop は 1 組の書きか消しだけを通す', () => {
  const box = { center: [1, 2, 3], size: [1, 1, 1], yaw: 0.5 };
  it('a・b・h は通し、c〜g は null', () => {
    expect(parseSettingsPatch({ crop: { instanceId: 'A', siteId: 1, box } })).toEqual({ crop: { instanceId: 'A', siteId: 1, box } });
    expect(parseSettingsPatch({ crop: { instanceId: 'A', siteId: 1, box: null } })).toEqual({ crop: { instanceId: 'A', siteId: 1, box: null } });
    expect(parseSettingsPatch({ crop: { instanceId: 'A', siteId: 1, box }, theme: 'dark' })).toEqual({ crop: { instanceId: 'A', siteId: 1, box }, theme: 'dark' });
    for (const bad of [
      { crop: { instanceId: 1, siteId: 1, box } },
      { crop: { instanceId: 'A', siteId: 1.5, box } },
      { crop: { instanceId: 'A', siteId: '1', box } },
      { crop: { instanceId: 'A', siteId: 1, box: { ...box, size: [0, 1, 1] } } },
      { crop: { instanceId: 'A', siteId: 1 } },
      { crops: [] },
    ]) {
      expect(parseSettingsPatch(bad), JSON.stringify(bad)).toBeNull();
    }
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

describe('体積の記録の検証(詳細設計 §11.10)', () => {
  const base = (): Record<string, unknown> => JSON.parse(JSON.stringify(volumeRecordInput())) as Record<string, unknown>;
  const req = (record: unknown, over: Record<string, unknown> = {}) => ({ record, top: new Float32Array(6), filled: new Uint8Array(6), overwrite: false, ...over });
  const at = (r: Record<string, unknown>, path: string[], value: unknown): Record<string, unknown> => {
    let o = r;
    for (const k of path.slice(0, -1)) o = o[k] as Record<string, unknown>;
    o[path.at(-1)!] = value;
    return r;
  };
  const passes = (path: string[], value: unknown, extra: Record<string, unknown> = {}): boolean => parseVolumeSave(req(at(base(), path, value), extra)) !== null;
  const call = async (v: unknown) => {
    const { ipcMain, routes } = fakeIpcMain();
    const mainFrame = { url: 'app://site-vantage/index.html' };
    const contents = { mainFrame } as unknown as WebContents;
    const volumeSave = vi.fn(() => ({ saved: 'x' }));
    registerIpc(ipcMain, () => contents, { volumeSave } as unknown as IpcHandlers);
    return { result: await routes.get(CHANNELS.volumeSave)!({ sender: contents, senderFrame: mainFrame } as unknown as IpcMainInvokeEvent, 1, v), volumeSave };
  };

  it('UT-961 parseVolumeSave は記録の形と範囲、上面と印の長さ、格子数 1,000 万までを確かめる', async () => {
    expect(parseVolumeSave(req(base()))).not.toBeNull();
    // name
    for (const [n, ok] of [[0, false], [1, true], [100, true], [101, false]] as const) expect(passes(['name'], 'x'.repeat(n)), `name ${n}`).toBe(ok);
    // vertices
    const vs = (n: number) => Array.from({ length: n }, (_, i) => ({ x: Math.cos(i), y: Math.sin(i), z: 1 }));
    for (const [n, ok] of [[2, false], [3, true], [200, true], [201, false]] as const) expect(passes(['vertices'], vs(n)), `vertices ${n}`).toBe(ok);
    expect(passes(['vertices'], [{ x: 0, y: 0, z: null }, { x: 1, y: 0, z: null }, { x: 0, y: 1, z: 1 }])).toBe(true);
    // cellSize(条件と格子の両方)
    for (const cs of [0.05, 0.1, 0.2, 0.5]) expect(parseVolumeSave(req(at(at(base(), ['conditions', 'cellSize'], cs), ['grid', 'cellSize'], cs))), String(cs)).not.toBeNull();
    expect(parseVolumeSave(req(at(at(base(), ['conditions', 'cellSize'], 0.3), ['grid', 'cellSize'], 0.3)))).toBeNull();
    // base と height
    expect(passes(['conditions', 'base'], 'horizontal')).toBe(true);
    expect(passes(['conditions', 'base'], 'other')).toBe(false);
    expect(parseVolumeSave(req(at(at(base(), ['conditions', 'base'], 'horizontal'), ['conditions', 'height'], 12.5)))).not.toBeNull();
    // ceiling
    for (const [c, ok] of [
      [null, true],
      [{ ref: 'base', height: 0.1 }, true],
      [{ ref: 'base', height: 0 }, false],
      [{ ref: 'base', height: -1 }, false],
      [{ ref: 'site', z: 12.5 }, true],
      [{ ref: 'other', z: 1 }, false],
    ] as const)
      expect(passes(['conditions', 'ceiling'], c), JSON.stringify(c)).toBe(ok);
    // filledRatio
    for (const [r, ok] of [[-0.0001, false], [0, true], [1, true], [1.0001, false]] as const) expect(passes(['result', 'filledRatio'], r), `ratio ${r}`).toBe(ok);
    // NaN・Infinity は JSON を通らないので直接入れる。
    for (const v of [Number.NaN, Number.POSITIVE_INFINITY]) {
      const r = base();
      (r['result'] as Record<string, unknown>)['fill'] = v;
      expect(parseVolumeSave(req(r))).toBeNull();
    }
    // 長さ
    for (const d of [-1, 1]) {
      expect(parseVolumeSave(req(base(), { top: new Float32Array(6 + d) }))).toBeNull();
      expect(parseVolumeSave(req(base(), { filled: new Uint8Array(6 + d) }))).toBeNull();
    }
    // 格子数 10,000,000 と 10,000,001(長さは確かめる前に格子数で弾く)。
    const big = (cols: number, rows: number) => req(at(at(base(), ['grid', 'cols'], cols), ['grid', 'rows'], rows), { top: new Float32Array(cols * rows), filled: new Uint8Array(cols * rows) });
    expect(parseVolumeSave(big(10_000, 1_000))).not.toBeNull();
    expect(parseVolumeSave(big(10_000_001, 1))).toBeNull();
    // 受け口は invalidArgument。
    const bad = await call(req(at(base(), ['name'], '')));
    expect(bad.result).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(bad.volumeSave).not.toHaveBeenCalled();
  });

  it('UT-W521 parseVolumeSave の型の分岐', async () => {
    for (const record of [null, [], 'x']) expect(parseVolumeSave(req(record))).toBeNull();
    expect(parseVolumeSave(req(base(), { top: new Float64Array(6) }))).toBeNull();
    expect(parseVolumeSave(req(base(), { top: [0, 0, 0, 0, 0, 0] }))).toBeNull();
    expect(parseVolumeSave(req(base(), { filled: new Uint16Array(6) }))).toBeNull();
    expect(parseVolumeSave(req(base(), { overwrite: 'yes' }))).toBeNull();
    expect(parseVolumeSave(req(at(base(), ['vertices'], [[0, 0], [1, 0], [0, 1]])))).toBeNull();
    expect((await call(req(base(), { overwrite: 'yes' }))).result).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
  });
});

describe('UT-7431 settings:update の cropGizmo は真偽値だけを通す', () => {
  it('真・偽・真偽値でない', () => {
    expect(parseSettingsPatch({ cropGizmo: true })).toEqual({ cropGizmo: true });
    expect(parseSettingsPatch({ cropGizmo: false })).toEqual({ cropGizmo: false });
    expect(parseSettingsPatch({ cropGizmo: 1 })).toBeNull();
    expect(parseSettingsPatch({ cropGizmo: 'true' })).toBeNull();
    expect(parseSettingsPatch({ cropGizmo: null })).toBeNull();
  });
});

describe('UT-9768 重なりの整理の機能の口と知らせの名前(詳細設計 §74.3.3)', () => {
  it('BUNDLE_CAPABILITIES.overlap は真、IVION_CAPABILITIES.overlap は偽。知らせは overlap:event で、overlap-api の名前と同じ', async () => {
    expect(BUNDLE_CAPABILITIES.overlap).toBe(true);
    expect(IVION_CAPABILITIES.overlap).toBe(false);
    expect(OVERLAP_EVENT).toBe('overlap:event');
    const api = await import('../../src/shared/overlap-api.ts');
    expect(api.OVERLAP_EVENT).toBe(OVERLAP_EVENT);
    expect(Object.values(CHANNELS)).not.toContain(OVERLAP_EVENT);
  });
});

describe('UT-9860 BUNDLE_CAPABILITIES は AI のラベル付け・メッシュ・BIM・プレート・3D モデル・マスク・重なりの整理が真で、POI・地理座標・キャッシュが偽(詳細設計 §72.10)', () => {
  it('値', () => {
    expect(BUNDLE_CAPABILITIES).toEqual({ poi: false, geoRef: false, cache: false, aiLabel: true, mesh: true, bim: true, plate: true, model3d: true, mask: true, overlap: true });
    expect(IVION_CAPABILITIES).toEqual({ poi: true, geoRef: true, cache: true, aiLabel: true, mesh: true, bim: true, plate: true, model3d: true, mask: false, overlap: false });
  });
});
