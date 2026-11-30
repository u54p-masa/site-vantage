// preload.ts(詳細設計 §1.3・§3.2)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BUNDLE_PROGRESS_EVENT, CHANNELS, type SiteVantageBridge } from '../../src/shared/bridge-api.ts';
import { MASK_EXPORT_EVENT } from '../../src/shared/mask-api.ts';
import { MASK_SERVICE_EVENT } from '../../src/shared/mask-service-api.ts';
import { OVERLAP_EVENT } from '../../src/shared/overlap-api.ts';
import { APP_CLOSE_CHANNELS, MODEL3D_CHANNELS as M, MODEL3D_EVENTS } from '../../src/shared/model3d-api.ts';
import { AI_CHANNELS as A, AI_EVENTS } from '../../src/shared/ai-api.ts';
import { PLATE_CHANNELS as P, PLATE_EVENTS } from '../../src/shared/plate-api.ts';
import { MESH_CHANNELS as MC, MESH_EVENTS } from '../../src/shared/mesh-api.ts';
import { MESH_TILED_CHANNELS as MT } from '../../src/shared/mesh-tiled-api.ts';
import { BIM_CHANNELS as B } from '../../src/shared/bim-api.ts';
import { CAD_CHANNELS as CD, CAD_EVENTS } from '../../src/shared/cad-api.ts';

/** メッシュ化の口と、それが invoke するチャネルと引数の数(詳細設計 §17.3.1)。 */
const MESH_METHODS: readonly (readonly [keyof SiteVantageBridge, string, number])[] = [
  ['meshPrepare', MC.prepare, 1],
  ['meshPano', MC.pano, 1],
  ['meshPanoDepth', MC.panoDepth, 1],
  ['meshPoints', MC.points, 1],
  ['meshBuild', MC.build, 1],
  ['meshComparePano', MC.comparePano, 1],
  ['meshCancel', MC.cancel, 1],
  ['meshPanoImage', MC.panoImage, 3],
  ['meshList', MC.list, 1],
  ['meshLoad', MC.load, 2],
  ['meshSave', MC.save, 1],
  ['meshDelete', MC.delete, 2],
  ['meshGlb', MC.glb, 2],
  ['meshExportPly', MC.exportPly, 3],
  ['meshDiscard', MC.discard, 1],
];

/** タイル化メッシュの口と、それが invoke するチャネルと引数の数(詳細設計 §19.3.1)。 */
const MESH_TILED_METHODS: readonly (readonly [keyof SiteVantageBridge, string, number])[] = [
  ['meshTiledPlan', MT.plan, 1],
  ['meshTiledStart', MT.start, 1],
  ['meshTiledNext', MT.next, 1],
  ['meshTiledBuild', MT.build, 1],
  ['meshTiledTileAbort', MT.tileAbort, 1],
  ['meshTiledPointed', MT.pointed, 1],
  ['meshTiledCancel', MT.cancel, 1],
  ['meshTiledWork', MT.work, 1],
  ['meshTiledResume', MT.resume, 1],
  ['meshTiledOpenWork', MT.openWork, 1],
  ['meshTiledLoad', MT.load, 3],
  ['meshTiledRedo', MT.redo, 1],
  ['meshTiledTileGlb', MT.tileGlb, 1],
  ['meshTiledDeleteFaces', MT.deleteFaces, 1],
  ['meshTiledSave', MT.save, 1],
  ['meshTiledLibraryPrepare', MT.libraryPrepare, 1],
  ['meshTiledExportPly', MT.exportPly, 1],
  ['meshTiledDiscard', MT.discard, 1],
];

/** 部材の当てはめの口と、それが invoke するチャネルと引数の数(詳細設計 §18.3.1)。 */
const BIM_METHODS: readonly (readonly [keyof SiteVantageBridge, string, number])[] = [
  ['bimLoad', B.load, 1],
  ['bimPrepare', B.prepare, 1],
  ['bimPoints', B.points, 1],
  ['bimFit', B.fit, 1],
  ['bimObjectify', B.objectify, 1],
  ['bimCommit', B.commit, 1],
  ['bimCancel', B.cancel, 1],
  ['bimDiscard', B.discard, 1],
  ['bimUpdate', B.update, 1],
  ['bimDelete', B.delete, 1],
  ['bimExport', B.export, 1],
];

/** プレートの口と、それが invoke するチャネルと引数の数(詳細設計 §16.9.1)。 */
const PLATE_METHODS: readonly (readonly [keyof SiteVantageBridge, string, number])[] = [
  ['platesGroups', P.groups, 0],
  ['platesGroupsSave', P.groupsSave, 1],
  ['platesGroupsDelete', P.groupsDelete, 1],
  ['platesGroupsReset', P.groupsReset, 1],
  ['platesGroupsExport', P.groupsExport, 1],
  ['platesGroupsImport', P.groupsImport, 1],
  ['platesPrepare', P.prepare, 1],
  ['platesDetectPano', P.detectPano, 1],
  ['platesCrop', P.crop, 1],
  ['platesRead', P.read, 1],
  ['platesCancel', P.cancel, 1],
  ['platesDiscard', P.discard, 1],
  ['platesCommit', P.commit, 1],
  ['platesQuery', P.query, 1],
  ['platesGet', P.get, 1],
  ['platesImage', P.image, 1],
  ['platesUpdate', P.update, 1],
  ['platesDelete', P.delete, 1],
  ['platesExportCsv', P.exportCsv, 1],
];

/** AI の口と、それが invoke するチャネルと引数の数(詳細設計 §15.9.1)。 */
const AI_METHODS: readonly (readonly [keyof SiteVantageBridge, string, number])[] = [
  ['aiStatus', A.status, 0],
  ['aiInstall', A.install, 2],
  ['aiInstallConsent', A.installConsent, 2],
  ['aiInstallCancel', A.installCancel, 0],
  ['aiTokenSet', A.tokenSet, 1],
  ['aiTokenClear', A.tokenClear, 0],
  ['aiOpenGuide', A.openGuide, 0],
  ['aiOpenInstallLog', A.openInstallLog, 0],
  ['aiPanoramas', A.panoramas, 1],
  ['aiPrepare', A.prepare, 1],
  ['aiSegmentPano', A.segmentPano, 1],
  ['aiCancel', A.cancel, 1],
  ['aiCloudVersion', A.cloudVersion, 2],
  ['labelsList', A.labelsList, 1],
  ['labelsLoad', A.labelsLoad, 2],
  ['labelsSave', A.labelsSave, 1],
  ['labelsRename', A.labelsRename, 3],
  ['labelsDelete', A.labelsDelete, 2],
];
/** CAD 変換の部品の口と、それが invoke するチャネルと引数の数(詳細設計 §67.1.2)。 */
const CAD_METHODS: readonly (readonly [keyof SiteVantageBridge, string, number])[] = [
  ['cadStatus', CD.status, 0],
  ['cadInstall', CD.install, 1],
  ['cadInstallCancel', CD.installCancel, 0],
  ['cadConvert', CD.convert, 3],
  ['cadConvertCancel', CD.convertCancel, 1],
];
const AI_STATUS = { provider: 'local', installed: false, judgement: 'notInstalled', reasons: ['notInstalled'], process: { state: 'stopped' } };

/** 3D モデルの口と、それが invoke するチャネル(詳細設計 §14.4.1)。 */
const MODEL3D_METHODS: readonly (readonly [keyof SiteVantageBridge, string])[] = [
  ['model3dStatus', M.status],
  ['model3dAuthStart', M.authStart],
  ['placementsList', M.placementsList],
  ['placementGet', M.placementGet],
  ['placementPut', M.placementPut],
  ['placementRemove', M.placementRemove],
  ['libraryList', M.libraryList],
  ['libraryPut', M.libraryPut],
  ['libraryRemove', M.libraryRemove],
  ['categoryAdd', M.categoryAdd],
  ['categoryRename', M.categoryRename],
  ['categoryRemove', M.categoryRemove],
  ['fileStat', M.fileStat],
  ['fileRead', M.fileRead],
  ['prepareBegin', M.prepareBegin],
  ['convertedBegin', M.convertedBegin],
  ['writeChunk', M.writeChunk],
  ['writeFinish', M.writeFinish],
  ['writeAbort', M.writeAbort],
  ['prepareCopy', M.prepareCopy],
  ['opQuery', M.opQuery],
  ['opAbort', M.opAbort],
  ['model3dCancel', M.cancel],
  ['appClose', APP_CLOSE_CHANNELS.close],
];
const CHANGED = { area: 'placements', handle: 1, ids: ['a'] };
const PROGRESS = { opId: 'o', done: 1, total: 2 };
const EVENTS: readonly (readonly [keyof SiteVantageBridge, string, unknown])[] = [
  ['onModel3dChanged', MODEL3D_EVENTS.changed, CHANGED],
  ['onModel3dProgress', MODEL3D_EVENTS.progress, PROGRESS],
  ['onAppCloseRequested', APP_CLOSE_CHANNELS.closeRequested, undefined],
  ['onAiChanged', AI_EVENTS.changed, AI_STATUS],
  ['onAiInstallProgress', AI_EVENTS.installProgress, { stage: 'fetch', done: 1, total: 2 }],
  ['onPlatesChanged', PLATE_EVENTS.changed, { handle: 1, ids: ['a'], all: false }],
];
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
  it('UT-6944 projectGet・projectPut・projectPeek は project:get・project:put・project:peek へ渡す(詳細設計 §63.1)', async () => {
    const { bridge, invoke } = await load();
    const doc = { nodes: [], items: [], selectedProjectId: null, intakeId: null, expanded: [] };
    await bridge.projectGet(3);
    await bridge.projectPut(3, doc);
    await bridge.projectPeek(8);
    expect(invoke.mock.calls).toEqual([['project:get', 3], ['project:put', 3, doc], ['project:peek', 8]]);
  });

  it('UT-8721 measureExportFile・measureExportPdf は measure:export-file・measure:export-pdf へ要求だけを渡す(詳細設計 §13.14.4)', async () => {
    const { bridge, invoke } = await load();
    const file = { name: 'a.csv', extension: 'csv', bytes: new Uint8Array([1]) } as const;
    const pdf = { name: 'a.pdf', lang: 'ja', title: 't', subtitle: 's', columns: ['a', 'b', 'c', 'd', 'e', 'f'], rows: [], swatches: [], capture: null };
    await bridge.measureExportFile(file);
    await bridge.measureExportPdf(pdf);
    expect(invoke.mock.calls).toEqual([['measure:export-file', file], ['measure:export-pdf', pdf]]);
  });

  it('UT-182 window.siteVantage だけを公開する(3D モデルの口と知らせを含む)', async () => {
    const { bridge, exposed, invoke, emitter, ipcRenderer } = await load();
    expect(exposed.map(([n]) => n)).toEqual(['siteVantage']);
    const keys = Object.keys(bridge);
    const events = ['authChanged', 'cacheChanged', 'connectivityChanged'];
    const expectedKeys = Object.keys(CHANNELS).filter((k) => !events.includes(k)).concat('onAuthChanged', 'onCacheChanged', 'onConnectivityChanged', MODEL3D_METHODS.map(([k]) => k), ['onModel3dChanged', 'onModel3dProgress', 'onAppCloseRequested'], AI_METHODS.map(([k]) => k), ['onAiChanged', 'onAiInstallProgress'], PLATE_METHODS.map(([k]) => k), ['onPlatesChanged'], MESH_METHODS.map(([k]) => k), ['onMeshProgress'], MESH_TILED_METHODS.map(([k]) => k), ['onMeshTiledChanged'], BIM_METHODS.map(([k]) => k), ['onBimProgress', 'onBimChanged'], ['viewerPanoramas', 'viewerPanoImage', 'viewerPanoDepth', 'viewerFloorMaps', 'viewerTiledMaps', 'viewerTiledMap'], ['poisCreate', 'poisUpdate', 'poisDelete', 'poisGroups', 'poiFileOpen', 'poiFileSave'], ['measureExportFile', 'measureExportPdf'], ['projectGet', 'projectPut', 'projectPeek'], ['viewPresetList', 'viewPresetPut', 'viewPresetRemove'], CAD_METHODS.map(([k]) => k), ['onCadChanged', 'onCadInstallProgress'], ['onBundleProgress', 'onMaskExport', 'onMaskService', 'onOverlap']);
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
    await bridge.siteGeoRef(3);
    await bridge.datasetOpen(1, 2);
    await bridge.cloudReadHierarchy(read);
    await bridge.cloudReadNode({ ...read, expectedBytes: 2 });
    await bridge.cloudCancel([1]);
    const save = { record: {} as never, top: new Float32Array(0), filled: new Uint8Array(0), overwrite: false };
    await bridge.volumeList(1);
    await bridge.volumeLoad(1, 'r');
    await bridge.volumeSave(1, save);
    await bridge.volumeDelete(1, 'r');
    await bridge.physicsIndexOpen(1, {} as never);
    await bridge.physicsIndexRead(1, 0, 16);
    await bridge.physicsIndexPutBegin(1, {} as never, 16);
    await bridge.physicsIndexPutChunk(1, 0, new ArrayBuffer(16));
    await bridge.physicsIndexPutEnd(1);
    await bridge.physicsIndexDelete(1);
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
    await bridge.cacheUsage();
    await bridge.cacheDeleteScope({ instanceId: 'i', siteId: 1, keepPins: true });
    await bridge.cacheDownload({ instanceId: 'i', siteId: 7, extra: 'x' } as unknown as { instanceId: string; siteId: number });
    await bridge.cacheRefresh('p');
    await bridge.cacheOpenLog('p');
    await bridge.bundlesAdd();
    await bridge.maskLoad(4);
    await bridge.maskSave(4, [], []);
    await bridge.maskReset(4);
    await bridge.maskTools();
    await bridge.maskExportPick(4);
    await bridge.maskExportStart(4, true);
    await bridge.maskExportAbort();
    await bridge.maskExportReveal();
    await bridge.maskExportOpen();
    await bridge.maskCount(4, 9, []);
    await bridge.maskCountCancel();
    await bridge.maskServiceRetry(4);
    await bridge.maskPreview(4, 1000001, [], []);
    await bridge.maskPreviewClear(4);
    await bridge.maskOverlay(4, 1000001, [], true);
    await bridge.maskCloudPreview(4, []);
    await bridge.overlapStart(4);
    await bridge.overlapHidden(4, [1, 3]);
    await bridge.overlapTable(4);
    const eventChannels: string[] = [CHANNELS.authChanged, CHANNELS.cacheChanged, CHANNELS.connectivityChanged];
    expect(invoke.mock.calls.map((c) => c[0])).toEqual(Object.values(CHANNELS).filter((c) => !eventChannels.includes(c)));
    expect(invoke).toHaveBeenCalledWith(CHANNELS.cachePin, 3, true);
    expect(invoke).toHaveBeenCalledWith(CHANNELS.cacheDeleteScope, { instanceId: 'i', siteId: 1, keepPins: true });
    expect(invoke).toHaveBeenCalledWith(CHANNELS.cacheDownload, { instanceId: 'i', siteId: 7 });
    expect(invoke).toHaveBeenCalledWith(CHANNELS.cacheRefresh, 'p');
    expect(invoke).toHaveBeenCalledWith(CHANNELS.cacheOpenLog, 'p');
    expect(invoke).toHaveBeenCalledWith(CHANNELS.maskSave, 4, [], []);
    expect(invoke).toHaveBeenCalledWith(CHANNELS.maskReset, 4);
    expect(invoke).toHaveBeenCalledWith(CHANNELS.maskExportPick, 4);
    expect(invoke).toHaveBeenCalledWith(CHANNELS.maskExportStart, 4, true);
    expect(invoke).toHaveBeenCalledWith(CHANNELS.maskCount, 4, 9, []);
    expect(invoke).toHaveBeenCalledWith(CHANNELS.maskServiceRetry, 4);
    expect(invoke).toHaveBeenCalledWith(CHANNELS.overlapStart, 4);
    expect(invoke).toHaveBeenCalledWith(CHANNELS.overlapHidden, 4, [1, 3]);
    expect(invoke).toHaveBeenCalledWith(CHANNELS.overlapTable, 4);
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
    for (const [name] of MODEL3D_METHODS) await (bridge[name] as unknown as (...a: unknown[]) => Promise<unknown>)(1, 2, 3, 4, 5, 6);
    expect(invoke.mock.calls.map((c) => c[0])).toEqual(MODEL3D_METHODS.map(([, ch]) => ch));
    invoke.mockClear();
    // AI の口は決まった数の引数だけを渡す(余分な引数を素通ししない)。
    for (const [name] of AI_METHODS) await (bridge[name] as unknown as (...a: unknown[]) => Promise<unknown>)(1, 2, 3, 4, 5, 6);
    expect(invoke.mock.calls).toEqual(AI_METHODS.map(([, ch, n]) => [ch, ...[1, 2, 3, 4, 5, 6].slice(0, n)]));
    invoke.mockClear();
    // 導入の源は省けば file(詳細設計 §15.9.1)。
    await bridge.aiInstall('install');
    expect(invoke.mock.calls).toEqual([[A.install, 'install', 'file']]);
    invoke.mockClear();
    // プレートの口も決まった数の引数だけを渡す。読み込みの 1 回目(引数なし)は null を渡す。
    for (const [name] of PLATE_METHODS) await (bridge[name] as unknown as (...a: unknown[]) => Promise<unknown>)(1, 2, 3, 4, 5, 6);
    expect(invoke.mock.calls).toEqual(PLATE_METHODS.map(([, ch, n]) => [ch, ...[1, 2, 3, 4, 5, 6].slice(0, n)]));
    invoke.mockClear();
    await bridge.platesGroupsImport();
    expect(invoke.mock.calls).toEqual([[P.groupsImport, null]]);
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
    // 3D モデルの購読も解除でき、event の sender を渡さない。
    for (const [subscribe, channel, payload] of EVENTS) {
      const seen: unknown[][] = [];
      const offEvent = (bridge[subscribe] as (l: (...a: unknown[]) => void) => () => void)((...args) => void seen.push(args));
      emitter.emit(channel, { sender: { secret: true } }, payload);
      expect(seen, channel).toEqual([payload === undefined ? [] : [payload]]);
      offEvent();
      expect(emitter.listenerCount(channel)).toBe(0);
    }

    // MessagePort を受け渡す口が無い。
    const source = readFileSync(join(process.cwd(), 'src/preload/preload.ts'), 'utf8');
    expect(source).not.toMatch(/MessagePort|MessageChannel|postMessage|\.ports/);
  });
  it('UT-9314 bundlesAdd と onBundleProgress が橋に出ていて、引数にパスを取らない(詳細設計 §72.6.5)', async () => {
    const { bridge, invoke, emitter } = await load();
    await (bridge.bundlesAdd as unknown as (...a: unknown[]) => Promise<unknown>)('/etc/passwd');
    expect(invoke.mock.calls).toEqual([[CHANNELS.bundlesAdd]]);
    const seen: unknown[][] = [];
    const off = bridge.onBundleProgress((...a: unknown[]) => void seen.push(a));
    const event = { handle: 1, datasetId: 1, done: 2, total: 4, state: 'running' };
    emitter.emit(BUNDLE_PROGRESS_EVENT, { sender: { secret: true } }, event);
    emitter.emit(BUNDLE_PROGRESS_EVENT, {}, { ...event, state: 'bad' });
    emitter.emit(BUNDLE_PROGRESS_EVENT, {}, { ...event, done: -1 });
    expect(seen).toEqual([[event]]);
    off();
    expect(emitter.listenerCount(BUNDLE_PROGRESS_EVENT)).toBe(0);
  });
  it('UT-9463 マスクの書き出しの口は handle と force だけを渡し、onMaskExport は形の違う出来事を落として sender を渡さない(詳細設計 §73.8)', async () => {
    const { bridge, invoke, emitter } = await load();
    await (bridge.maskExportPick as unknown as (...a: unknown[]) => Promise<unknown>)(4, '/etc/passwd');
    await (bridge.maskExportStart as unknown as (...a: unknown[]) => Promise<unknown>)(4, false, '/etc/passwd');
    await (bridge.maskExportOpen as unknown as (...a: unknown[]) => Promise<unknown>)('/etc/passwd');
    expect(invoke.mock.calls).toEqual([[CHANNELS.maskExportPick, 4], [CHANNELS.maskExportStart, 4, false], [CHANNELS.maskExportOpen]]);
    const seen: unknown[][] = [];
    const off = bridge.onMaskExport((...a: unknown[]) => void seen.push(a));
    const good = [
      { kind: 'progress', phase: 'write', done: 1, total: 2 },
      { kind: 'warning', code: 'VOLUME_NOT_VISIBLE' },
      { kind: 'done', outputName: 'out.bundle', elapsedMs: 3 },
      { kind: 'aborted' },
      { kind: 'failed', code: 'EXPORT_PROCESS_EXITED' },
    ];
    for (const e of good) emitter.emit(MASK_EXPORT_EVENT, { sender: { secret: true } }, e);
    for (const bad of [null, { kind: 'x' }, { kind: 'progress', phase: 'nope', done: 1, total: 2 }, { kind: 'progress', phase: 'write', done: -1, total: 2 }, { kind: 'warning' }, { kind: 'done', outputName: 1, elapsedMs: 3 }]) emitter.emit(MASK_EXPORT_EVENT, {}, bad);
    expect(seen).toEqual(good.map((e) => [e]));
    off();
    expect(emitter.listenerCount(MASK_EXPORT_EVENT)).toBe(0);
  });
  it('UT-9531 マスクのヘルパーの口は handle・番号・区画だけを渡し、onMaskService は形の違う知らせを落として sender を渡さない(詳細設計 §73.12.5)', async () => {
    const { bridge, invoke, emitter } = await load();
    await (bridge.maskCount as unknown as (...a: unknown[]) => Promise<unknown>)(4, 2, [], '/etc/passwd');
    await (bridge.maskCountCancel as unknown as (...a: unknown[]) => Promise<unknown>)('/etc/passwd');
    await (bridge.maskServiceRetry as unknown as (...a: unknown[]) => Promise<unknown>)(4, '/etc/passwd');
    expect(invoke.mock.calls).toEqual([[CHANNELS.maskCount, 4, 2, []], [CHANNELS.maskCountCancel], [CHANNELS.maskServiceRetry, 4]]);
    const seen: unknown[][] = [];
    const off = bridge.onMaskService((...a: unknown[]) => void seen.push(a));
    const good = [
      { kind: 'state', state: 'ready' },
      { kind: 'count', request: 2, full: true, rows: [{ id: 'v1', done: 1, total: 3, found: [1_000_000], unreadable: 0 }] },
    ];
    for (const e of good) emitter.emit(MASK_SERVICE_EVENT, { sender: { secret: true } }, e);
    for (const bad of [null, { kind: 'state', state: 'x' }, { kind: 'count', request: 2, full: true, rows: [{ id: 'v1', done: 1, total: 3, found: ['ds/0'], unreadable: 0 }] }]) emitter.emit(MASK_SERVICE_EVENT, {}, bad);
    expect(seen).toEqual(good.map((e) => [e]));
    off();
    expect(emitter.listenerCount(MASK_SERVICE_EVENT)).toBe(0);
  });
  it('UT-9569 パノラマのプレビューの口は handle・地点・区画・2D のマスクだけを渡す(詳細設計 §73.14.1)', async () => {
    const { bridge, invoke } = await load();
    await (bridge.maskPreview as unknown as (...a: unknown[]) => Promise<unknown>)(4, 1000001, [], [], '/etc/passwd');
    await (bridge.maskPreviewClear as unknown as (...a: unknown[]) => Promise<unknown>)(4, '/etc/passwd');
    expect(invoke.mock.calls).toEqual([
      [CHANNELS.maskPreview, 4, 1000001, [], []],
      [CHANNELS.maskPreviewClear, 4],
    ]);
  });
  it('UT-9582 重ね表示の口は handle・地点・区画・coarse だけを渡す(詳細設計 §73.15.1)', async () => {
    const { bridge, invoke } = await load();
    await (bridge.maskOverlay as unknown as (...a: unknown[]) => Promise<unknown>)(4, 1000001, [], false, '/etc/passwd');
    expect(invoke.mock.calls).toEqual([[CHANNELS.maskOverlay, 4, 1000001, [], false]]);
  });
  it('UT-9608 点群のプレビューの口は handle と区画の列だけを渡す(詳細設計 §73.16.1)', async () => {
    const { bridge, invoke } = await load();
    await (bridge.maskCloudPreview as unknown as (...a: unknown[]) => Promise<unknown>)(4, [], '/etc/passwd');
    expect(invoke.mock.calls).toEqual([[CHANNELS.maskCloudPreview, 4, []]]);
  });
  it('UT-9769 重なりの整理の口は handle と id の列だけを渡し、onOverlap は形の違う知らせを落として sender を渡さない(詳細設計 §74.3.1)', async () => {
    const { bridge, invoke, emitter } = await load();
    await (bridge.overlapStart as unknown as (...a: unknown[]) => Promise<unknown>)(4, '/etc/passwd');
    await (bridge.overlapHidden as unknown as (...a: unknown[]) => Promise<unknown>)(4, [2], '/etc/passwd');
    await (bridge.overlapTable as unknown as (...a: unknown[]) => Promise<unknown>)(4, '/etc/passwd');
    expect(invoke.mock.calls).toEqual([[CHANNELS.overlapStart, 4], [CHANNELS.overlapHidden, 4, [2]], [CHANNELS.overlapTable, 4]]);
    const seen: unknown[][] = [];
    const off = bridge.onOverlap((...a: unknown[]) => void seen.push(a));
    const good = { handle: 4, generation: 1, state: 'counting', percent: 37, levelsDone: 2, levelsTotal: 5 };
    emitter.emit(OVERLAP_EVENT, { sender: { secret: true } }, good);
    for (const bad of [null, { ...good, state: 'x' }, { ...good, percent: -1 }]) emitter.emit(OVERLAP_EVENT, {}, bad);
    expect(seen).toEqual([[good]]);
    off();
    expect(emitter.listenerCount(OVERLAP_EVENT)).toBe(0);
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

describe('UT-1318 preload は 3D モデルの口と 3 つの知らせの聞き手を足し、ipcRenderer を出さない', () => {
  it('1. 各口が対応するチャネル名で決まった引数だけを invoke する', async () => {
    const { bridge, invoke, ipcRenderer } = await load();
    expect(Object.values(bridge)).not.toContain(ipcRenderer.invoke);
    const ref = { area: 'library', itemId: 'i', name: 'a.glb' } as const;
    const input = { title: 't', description: '', position: { x: 0, y: 0, z: 0 }, quaternion: { x: 0, y: 0, z: 0, w: 1 }, attributes: [], held: {} };
    await bridge.placementPut(1, null, input, null, 'op');
    await bridge.fileRead(ref, 0, 1, 'v');
    await bridge.prepareBegin('op', { kind: 'library' }, 'model', 'a.glb', 3);
    await bridge.convertedBegin(ref, 3, { kind: 'absent' });
    await bridge.prepareCopy('op', ref, 'model', 'a.glb');
    await bridge.model3dCancel('op');
    await bridge.appClose();
    expect(invoke.mock.calls).toEqual([
      [M.placementPut, 1, null, input, null, 'op'],
      [M.fileRead, ref, 0, 1, 'v'],
      [M.prepareBegin, 'op', { kind: 'library' }, 'model', 'a.glb', 3],
      [M.convertedBegin, ref, 3, { kind: 'absent' }],
      [M.prepareCopy, 'op', ref, 'model', 'a.glb'],
      [M.cancel, 'op'],
      [APP_CLOSE_CHANNELS.close],
    ]);
    invoke.mockClear();
    // 余分な引数・チャネル名を素通ししない。
    await (bridge.appClose as unknown as (...a: unknown[]) => Promise<unknown>)('model3d:status', 1);
    expect(invoke.mock.calls).toEqual([[APP_CLOSE_CHANNELS.close]]);
  });

  it('2. 聞き手は event の sender を受けず、形の違う値を落とし、解除の後は呼ばれない', async () => {
    const { bridge, emitter } = await load();
    const changed: unknown[][] = [];
    const progress: unknown[][] = [];
    const close: unknown[][] = [];
    const offs = [
      bridge.onModel3dChanged((...a: unknown[]) => void changed.push(a)),
      bridge.onModel3dProgress((...a: unknown[]) => void progress.push(a)),
      bridge.onAppCloseRequested((...a: unknown[]) => void close.push(a)),
    ];
    const sender = { sender: { secret: true } };
    emitter.emit(MODEL3D_EVENTS.changed, sender, CHANGED);
    emitter.emit(MODEL3D_EVENTS.changed, sender, { area: 'library', ids: null });
    emitter.emit(MODEL3D_EVENTS.changed, sender, { area: 'placements', ids: ['a'] });
    emitter.emit(MODEL3D_EVENTS.progress, sender, PROGRESS);
    emitter.emit(MODEL3D_EVENTS.progress, sender, { opId: 'o', done: -1, total: 2 });
    emitter.emit(APP_CLOSE_CHANNELS.closeRequested, sender);
    expect(changed).toEqual([[CHANGED], [{ area: 'library', ids: null }]]);
    expect(progress).toEqual([[PROGRESS]]);
    expect(close).toEqual([[]]);
    for (const off of offs) off();
    emitter.emit(MODEL3D_EVENTS.changed, sender, CHANGED);
    emitter.emit(MODEL3D_EVENTS.progress, sender, PROGRESS);
    emitter.emit(APP_CLOSE_CHANNELS.closeRequested, sender);
    expect([changed.length, progress.length, close.length]).toEqual([2, 1, 1]);
    for (const ch of [MODEL3D_EVENTS.changed, MODEL3D_EVENTS.progress, APP_CLOSE_CHANNELS.closeRequested]) expect(emitter.listenerCount(ch)).toBe(0);
  });

  it('3. write-chunk の Uint8Array がそのまま渡る', async () => {
    const { bridge, invoke } = await load();
    const chunk = new Uint8Array([1, 2, 3]);
    await bridge.writeChunk('w', 0, chunk);
    expect(invoke).toHaveBeenCalledWith(M.writeChunk, 'w', 0, chunk);
    expect(invoke.mock.calls[0]![3]).toBe(chunk);
  });

  it('4. invoke の素通しが無い(原文)', () => {
    const source = readFileSync(join(process.cwd(), 'src/preload/preload.ts'), 'utf8');
    expect(source).not.toMatch(/invoke\(\s*channel|\.\.\.args|invoke:\s*ipcRenderer|exposeInMainWorld\([^)]*ipcRenderer/);
    expect([...source.matchAll(/exposeInMainWorld\(/g)]).toHaveLength(1);
  });
});

describe('UT-2058 preload は mesh の口と mesh:progress の聞き手を出し、聞き手を外せる', () => {
  it('a 出した口は §17.3.1 のチャネルの口だけで、決まったチャネルへ決まった数の引数を渡す', async () => {
    const { bridge, invoke } = await load();
    const meshKeys = Object.keys(bridge).filter((k) => (k.startsWith('mesh') && !k.startsWith('meshTiled')) || k === 'onMeshProgress');
    expect(meshKeys.sort()).toEqual([...MESH_METHODS.map(([k]) => k as string), 'onMeshProgress'].sort());
    for (const [name, channel, n] of MESH_METHODS) {
      invoke.mockClear();
      const args = Array.from({ length: n }, (_, i) => `arg${i}`);
      await (bridge[name] as (...a: unknown[]) => Promise<unknown>)(...args, 'extra');
      expect(invoke).toHaveBeenCalledWith(channel, ...args);
    }
    // mesh:pano-image のタイルの名前は省けば渡さない(§16 の作業)。
    invoke.mockClear();
    await bridge.meshPanoImage('w', 3);
    expect(invoke).toHaveBeenCalledWith(MC.panoImage, 'w', 3);
    for (const [name, channel, n] of MESH_TILED_METHODS) {
      invoke.mockClear();
      const args = Array.from({ length: n }, (_, i) => `arg${i}`);
      await (bridge[name] as (...a: unknown[]) => Promise<unknown>)(...args, 'extra');
      expect(invoke).toHaveBeenCalledWith(channel, ...args);
    }
    for (const [name, channel, n] of BIM_METHODS) {
      invoke.mockClear();
      const args = Array.from({ length: n }, (_, i) => `arg${i}`);
      await (bridge[name] as (...a: unknown[]) => Promise<unknown>)(...args, 'extra');
      expect(invoke).toHaveBeenCalledWith(channel, ...args);
    }
  });
  it('b mesh:progress の聞き手は 2 回呼ばれ、外した後は呼ばれない。形の違う値は渡さない', async () => {
    const { bridge, emitter } = await load();
    const seen: unknown[] = [];
    const off = bridge.onMeshProgress((p) => seen.push(p));
    const p = { runId: '00000000-0000-4000-8000-000000000001', stage: 'membrane', ratio: 0.5 };
    emitter.emit(MESH_EVENTS.progress, { sender: {} }, p);
    emitter.emit(MESH_EVENTS.progress, { sender: {} }, { ...p, ratio: 0.6, detail: 2 });
    emitter.emit(MESH_EVENTS.progress, { sender: {} }, { ...p, ratio: 2 });
    off();
    emitter.emit(MESH_EVENTS.progress, { sender: {} }, p);
    expect(seen).toEqual([p, { ...p, ratio: 0.6, detail: 2 }]);
  });
});

const CAD_STATUS = { installed: true, version: '0.1.0', pythonVersion: '3.12.8', ocpVersion: '8.0.1.1.0', bundledVersion: '0.1.0', updateOffered: false, diskBytes: 1024, broken: null, job: null, converting: false };

describe('UT-7155 preload の cad の口とイベントの形の検査', () => {
  it('a 各口が cad:* のチャネルへ同じ引数を invoke する', async () => {
    const { bridge, invoke } = await load();
    for (const [name, channel, n] of CAD_METHODS) {
      invoke.mockClear();
      const args = Array.from({ length: n }, (_, i) => `arg${i}`);
      await (bridge[name] as (...a: unknown[]) => Promise<unknown>)(...args, 'extra');
      expect(invoke).toHaveBeenCalledWith(channel, ...args);
    }
    invoke.mockClear();
    const bytes = new Uint8Array([1, 2, 3]);
    await bridge.cadConvert('req-1', 'step', bytes);
    expect(invoke).toHaveBeenCalledWith('cad:convert', 'req-1', 'step', bytes);
  });

  it('b cad:changed と cad:install-progress は正しい形だけが受け手に届く', async () => {
    const { bridge, emitter } = await load();
    const statuses: unknown[] = [];
    const progresses: unknown[] = [];
    const offStatus = bridge.onCadChanged((s) => statuses.push(s));
    const offProgress = bridge.onCadInstallProgress((p) => progresses.push(p));
    const sender = { sender: {} };
    emitter.emit(CAD_EVENTS.changed, sender, CAD_STATUS);
    emitter.emit(CAD_EVENTS.changed, sender, { ...CAD_STATUS, installed: 'yes' });
    emitter.emit(CAD_EVENTS.changed, sender, { installed: true });
    const progress = { stage: 'env', done: 1, total: 3 };
    emitter.emit(CAD_EVENTS.installProgress, sender, progress);
    emitter.emit(CAD_EVENTS.installProgress, sender, { stage: 'fetch', done: 1, total: 3 });
    emitter.emit(CAD_EVENTS.installProgress, sender, { ...progress, done: -1 });
    offStatus();
    offProgress();
    emitter.emit(CAD_EVENTS.changed, sender, CAD_STATUS);
    emitter.emit(CAD_EVENTS.installProgress, sender, progress);
    expect(statuses).toEqual([CAD_STATUS]);
    expect(progresses).toEqual([progress]);
  });
});

describe('UT-7089 preload は physicsIndexOpen・Read・PutBegin・PutChunk・PutEnd・Delete を physics:index-* へ引数のまま渡し、physicsIndexGet・physicsIndexPut を持たない', () => {
  it('6 つの口と、無い口', async () => {
    const { bridge, invoke } = await load();
    const key = { format: 2 } as never;
    const chunk = new ArrayBuffer(16);
    await bridge.physicsIndexOpen(1, key);
    await bridge.physicsIndexRead(1, 0, 16);
    await bridge.physicsIndexPutBegin(1, key, 16);
    await bridge.physicsIndexPutChunk(1, 0, chunk);
    await bridge.physicsIndexPutEnd(1);
    await bridge.physicsIndexDelete(1);
    expect(invoke.mock.calls).toEqual([
      ['physics:index-open', 1, key],
      ['physics:index-read', 1, 0, 16],
      ['physics:index-put-begin', 1, key, 16],
      ['physics:index-put-chunk', 1, 0, chunk],
      ['physics:index-put-end', 1],
      ['physics:index-delete', 1],
    ]);
    expect(invoke.mock.calls[3]![3]).toBe(chunk);
    expect(Object.keys(bridge)).not.toContain('physicsIndexGet');
    expect(Object.keys(bridge)).not.toContain('physicsIndexPut');
    expect(Object.values(CHANNELS)).not.toContain('physics:index-get');
    expect(Object.values(CHANNELS)).not.toContain('physics:index-put');
  });
});
