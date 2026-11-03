// preload(sandbox。CommonJS に束ねる)。型付きの口を contextBridge で出し、ipcRenderer そのものは出さない(詳細設計 §1.3・§3.2)。
// 引数の検証はメインが行い、ここは決まったチャネルへ渡すだけ。3D モデルの口と知らせは詳細設計 §14.1.2・§14.4.1。
import { contextBridge, ipcRenderer } from 'electron';
import { CHANNELS, type SiteVantageBridge, isAuthChanged, isConnectivityChanged } from '../shared/bridge-api.ts';
import { AI_CHANNELS as A, AI_EVENTS, isAiInstallProgress, isAiStatus } from '../shared/ai-api.ts';
import { isCacheView } from '../shared/cache-api.ts';
import { MESH_CHANNELS as MC, MESH_EVENTS, isMeshProgress } from '../shared/mesh-api.ts';
import { MESH_TILED_CHANNELS as MT, MESH_TILED_EVENTS, isMeshTiledChanged } from '../shared/mesh-tiled-api.ts';
import { APP_CLOSE_CHANNELS, MODEL3D_CHANNELS as M, MODEL3D_EVENTS, isModel3dChanged, isModel3dProgress } from '../shared/model3d-api.ts';

/** 形を確かめて渡し、event(sender を含む)を渡さない購読。戻りの関数で解除する。 */
function subscribe<T>(channel: string, accept: (v: unknown) => v is T, listener: (event: T) => void): () => void {
  const fn = (_e: unknown, event: unknown): void => {
    if (accept(event)) listener(event);
  };
  ipcRenderer.on(channel, fn);
  return () => ipcRenderer.removeListener(channel, fn);
}

const always = (_v: unknown): _v is undefined => true;

const bridge: SiteVantageBridge = {
  settingsGet: () => ipcRenderer.invoke(CHANNELS.settingsGet),
  settingsUpdate: (patch) => ipcRenderer.invoke(CHANNELS.settingsUpdate, patch),
  instancesList: () => ipcRenderer.invoke(CHANNELS.instancesList),
  instancesAdd: (url, name) => ipcRenderer.invoke(CHANNELS.instancesAdd, url, name),
  instancesRemove: (instanceId) => ipcRenderer.invoke(CHANNELS.instancesRemove, instanceId),
  instancesSelect: (instanceId) => ipcRenderer.invoke(CHANNELS.instancesSelect, instanceId),
  authStart: () => ipcRenderer.invoke(CHANNELS.authStart),
  authReopen: () => ipcRenderer.invoke(CHANNELS.authReopen),
  authCancel: () => ipcRenderer.invoke(CHANNELS.authCancel),
  authRetry: () => ipcRenderer.invoke(CHANNELS.authRetry),
  authLogout: () => ipcRenderer.invoke(CHANNELS.authLogout),
  sitesList: () => ipcRenderer.invoke(CHANNELS.sitesList),
  siteOpen: (siteId) => ipcRenderer.invoke(CHANNELS.siteOpen, siteId),
  siteClose: () => ipcRenderer.invoke(CHANNELS.siteClose),
  datasetOpen: (handle, datasetId) => ipcRenderer.invoke(CHANNELS.datasetOpen, handle, datasetId),
  siteModel: (handle) => ipcRenderer.invoke(CHANNELS.siteModel, handle),
  cloudReadHierarchy: (request) => ipcRenderer.invoke(CHANNELS.cloudReadHierarchy, request),
  cloudReadNode: (request) => ipcRenderer.invoke(CHANNELS.cloudReadNode, request),
  cloudCancel: (requestIds) => ipcRenderer.invoke(CHANNELS.cloudCancel, requestIds),
  volumeList: (handle) => ipcRenderer.invoke(CHANNELS.volumeList, handle),
  volumeLoad: (handle, id) => ipcRenderer.invoke(CHANNELS.volumeLoad, handle, id),
  volumeSave: (handle, request) => ipcRenderer.invoke(CHANNELS.volumeSave, handle, request),
  volumeDelete: (handle, id) => ipcRenderer.invoke(CHANNELS.volumeDelete, handle, id),
  measureList: (handle) => ipcRenderer.invoke(CHANNELS.measureList, handle),
  measurePut: (handle, measurement) => ipcRenderer.invoke(CHANNELS.measurePut, handle, measurement),
  measureRemove: (handle, id) => ipcRenderer.invoke(CHANNELS.measureRemove, handle, id),
  poisList: (handle) => ipcRenderer.invoke(CHANNELS.poisList, handle),
  poiIcon: (handle, iconId) => ipcRenderer.invoke(CHANNELS.poiIcon, handle, iconId),
  onAuthChanged: (listener) => subscribe(CHANNELS.authChanged, isAuthChanged, listener),
  cacheGet: () => ipcRenderer.invoke(CHANNELS.cacheGet),
  cacheClear: (kind) => ipcRenderer.invoke(CHANNELS.cacheClear, kind),
  cachePin: (handle, includePois) => ipcRenderer.invoke(CHANNELS.cachePin, handle, includePois === true),
  cacheResume: (pinId) => ipcRenderer.invoke(CHANNELS.cacheResume, pinId),
  cacheCheck: (pinId) => ipcRenderer.invoke(CHANNELS.cacheCheck, pinId),
  cacheCancelPin: (pinId) => ipcRenderer.invoke(CHANNELS.cacheCancelPin, pinId),
  cacheUnpin: (pinId) => ipcRenderer.invoke(CHANNELS.cacheUnpin, pinId),
  onCacheChanged: (listener) => subscribe(CHANNELS.cacheChanged, isCacheView, listener),
  onConnectivityChanged: (listener) => subscribe(CHANNELS.connectivityChanged, isConnectivityChanged, listener),

  model3dStatus: () => ipcRenderer.invoke(M.status),
  model3dAuthStart: () => ipcRenderer.invoke(M.authStart),
  placementsList: (handle) => ipcRenderer.invoke(M.placementsList, handle),
  placementGet: (handle, id) => ipcRenderer.invoke(M.placementGet, handle, id),
  placementPut: (handle, id, input, version, opId) => ipcRenderer.invoke(M.placementPut, handle, id, input, version, opId),
  placementRemove: (handle, id, version) => ipcRenderer.invoke(M.placementRemove, handle, id, version),
  libraryList: () => ipcRenderer.invoke(M.libraryList),
  libraryPut: (id, input, version, createCategory, opId) => ipcRenderer.invoke(M.libraryPut, id, input, version, createCategory, opId),
  libraryRemove: (itemId, version) => ipcRenderer.invoke(M.libraryRemove, itemId, version),
  categoryAdd: (name) => ipcRenderer.invoke(M.categoryAdd, name),
  categoryRename: (from, to) => ipcRenderer.invoke(M.categoryRename, from, to),
  categoryRemove: (name) => ipcRenderer.invoke(M.categoryRemove, name),
  fileStat: (ref) => ipcRenderer.invoke(M.fileStat, ref),
  fileRead: (ref, offset, size, version) => ipcRenderer.invoke(M.fileRead, ref, offset, size, version),
  prepareBegin: (opId, area, role, name, totalBytes) => ipcRenderer.invoke(M.prepareBegin, opId, area, role, name, totalBytes),
  convertedBegin: (ref, totalBytes, condition) => ipcRenderer.invoke(M.convertedBegin, ref, totalBytes, condition),
  writeChunk: (writeId, offset, chunk) => ipcRenderer.invoke(M.writeChunk, writeId, offset, chunk),
  writeFinish: (writeId) => ipcRenderer.invoke(M.writeFinish, writeId),
  writeAbort: (writeId) => ipcRenderer.invoke(M.writeAbort, writeId),
  prepareCopy: (opId, from, role, name) => ipcRenderer.invoke(M.prepareCopy, opId, from, role, name),
  opQuery: (opId) => ipcRenderer.invoke(M.opQuery, opId),
  opAbort: (opId) => ipcRenderer.invoke(M.opAbort, opId),
  model3dCancel: (opId) => ipcRenderer.invoke(M.cancel, opId),
  appClose: () => ipcRenderer.invoke(APP_CLOSE_CHANNELS.close),
  onModel3dChanged: (listener) => subscribe(MODEL3D_EVENTS.changed, isModel3dChanged, listener),
  onModel3dProgress: (listener) => subscribe(MODEL3D_EVENTS.progress, isModel3dProgress, listener),
  onAppCloseRequested: (listener) => subscribe(APP_CLOSE_CHANNELS.closeRequested, always, () => listener()),

  aiStatus: () => ipcRenderer.invoke(A.status),
  aiInstall: (op) => ipcRenderer.invoke(A.install, op),
  aiInstallConsent: (modelIds, agreed) => ipcRenderer.invoke(A.installConsent, modelIds, agreed),
  aiInstallCancel: () => ipcRenderer.invoke(A.installCancel),
  aiTokenSet: (token) => ipcRenderer.invoke(A.tokenSet, token),
  aiTokenClear: () => ipcRenderer.invoke(A.tokenClear),
  aiPanoramas: (handle) => ipcRenderer.invoke(A.panoramas, handle),
  aiPrepare: (request) => ipcRenderer.invoke(A.prepare, request),
  aiSegmentPano: (request) => ipcRenderer.invoke(A.segmentPano, request),
  aiCancel: (requestId) => ipcRenderer.invoke(A.cancel, requestId),
  aiCloudVersion: (handle, datasetIds) => ipcRenderer.invoke(A.cloudVersion, handle, datasetIds),
  labelsList: (handle) => ipcRenderer.invoke(A.labelsList, handle),
  labelsLoad: (handle, id) => ipcRenderer.invoke(A.labelsLoad, handle, id),
  labelsSave: (request) => ipcRenderer.invoke(A.labelsSave, request),
  labelsRename: (handle, id, name) => ipcRenderer.invoke(A.labelsRename, handle, id, name),
  labelsDelete: (handle, id) => ipcRenderer.invoke(A.labelsDelete, handle, id),
  onAiChanged: (listener) => subscribe(AI_EVENTS.changed, isAiStatus, listener),
  onAiInstallProgress: (listener) => subscribe(AI_EVENTS.installProgress, isAiInstallProgress, listener),

  meshPrepare: (request) => ipcRenderer.invoke(MC.prepare, request),
  meshPano: (request) => ipcRenderer.invoke(MC.pano, request),
  meshPanoDepth: (request) => ipcRenderer.invoke(MC.panoDepth, request),
  meshPoints: (request) => ipcRenderer.invoke(MC.points, request),
  meshBuild: (request) => ipcRenderer.invoke(MC.build, request),
  meshComparePano: (request) => ipcRenderer.invoke(MC.comparePano, request),
  meshCancel: (runId) => ipcRenderer.invoke(MC.cancel, runId),
  meshPanoImage: (workId, imageId, tile) => (tile === undefined ? ipcRenderer.invoke(MC.panoImage, workId, imageId) : ipcRenderer.invoke(MC.panoImage, workId, imageId, tile)),
  meshList: (handle) => ipcRenderer.invoke(MC.list, handle),
  meshLoad: (handle, resultId) => ipcRenderer.invoke(MC.load, handle, resultId),
  meshSave: (request) => ipcRenderer.invoke(MC.save, request),
  meshDelete: (handle, resultId) => ipcRenderer.invoke(MC.delete, handle, resultId),
  meshGlb: (workId, deleted) => ipcRenderer.invoke(MC.glb, workId, deleted),
  meshExportPly: (workId, deleted, suggestedName) => ipcRenderer.invoke(MC.exportPly, workId, deleted, suggestedName),
  meshDiscard: (workId) => ipcRenderer.invoke(MC.discard, workId),
  onMeshProgress: (listener) => subscribe(MESH_EVENTS.progress, isMeshProgress, listener),

  meshTiledPlan: (request) => ipcRenderer.invoke(MT.plan, request),
  meshTiledStart: (request) => ipcRenderer.invoke(MT.start, request),
  meshTiledNext: (runId) => ipcRenderer.invoke(MT.next, runId),
  meshTiledBuild: (request) => ipcRenderer.invoke(MT.build, request),
  meshTiledTileAbort: (request) => ipcRenderer.invoke(MT.tileAbort, request),
  meshTiledPointed: (request) => ipcRenderer.invoke(MT.pointed, request),
  meshTiledCancel: (runId) => ipcRenderer.invoke(MT.cancel, runId),
  meshTiledWork: (handle) => ipcRenderer.invoke(MT.work, handle),
  meshTiledResume: (handle) => ipcRenderer.invoke(MT.resume, handle),
  meshTiledOpenWork: (handle) => ipcRenderer.invoke(MT.openWork, handle),
  meshTiledLoad: (handle, resultId, discard) => ipcRenderer.invoke(MT.load, handle, resultId, discard),
  meshTiledRedo: (request) => ipcRenderer.invoke(MT.redo, request),
  meshTiledTileGlb: (request) => ipcRenderer.invoke(MT.tileGlb, request),
  meshTiledDeleteFaces: (request) => ipcRenderer.invoke(MT.deleteFaces, request),
  meshTiledSave: (request) => ipcRenderer.invoke(MT.save, request),
  meshTiledLibraryPrepare: (request) => ipcRenderer.invoke(MT.libraryPrepare, request),
  meshTiledExportPly: (request) => ipcRenderer.invoke(MT.exportPly, request),
  meshTiledDiscard: (workId) => ipcRenderer.invoke(MT.discard, workId),
  onMeshTiledChanged: (listener) => subscribe(MESH_TILED_EVENTS.changed, isMeshTiledChanged, listener),
};

contextBridge.exposeInMainWorld('siteVantage', bridge);
