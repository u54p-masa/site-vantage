// preload(sandbox。CommonJS に束ねる)。型付きの口を contextBridge で出し、ipcRenderer そのものは出さない(詳細設計 §1.3・§3.2)。
// 引数の検証はメインが行い、ここは決まったチャネルへ渡すだけ。3D モデルの口と知らせは詳細設計 §14.1.2・§14.4.1。
import { contextBridge, ipcRenderer } from 'electron';
import { CHANNELS, type SiteVantageBridge, isAuthChanged, isConnectivityChanged } from '../shared/bridge-api.ts';
import { AI_CHANNELS as A, AI_EVENTS, isAiInstallProgress, isAiStatus } from '../shared/ai-api.ts';
import { isCacheView } from '../shared/cache-api.ts';
import { APP_CLOSE_CHANNELS, MODEL3D_CHANNELS as M, MODEL3D_EVENTS, isModel3dChanged, isModel3dProgress } from '../shared/model3d-api.ts';
import { PLATE_CHANNELS as P, PLATE_EVENTS, type PlateBridge, isPlateChanged } from '../shared/plate-api.ts';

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
  aiInstall: (op, source) => ipcRenderer.invoke(A.install, op, source ?? 'file'),
  aiInstallConsent: (modelIds, agreed) => ipcRenderer.invoke(A.installConsent, modelIds, agreed),
  aiInstallCancel: () => ipcRenderer.invoke(A.installCancel),
  aiOpenGuide: () => ipcRenderer.invoke(A.openGuide),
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

  platesGroups: () => ipcRenderer.invoke(P.groups),
  platesGroupsSave: (group) => ipcRenderer.invoke(P.groupsSave, group),
  platesGroupsDelete: (id) => ipcRenderer.invoke(P.groupsDelete, id),
  platesGroupsReset: (id) => ipcRenderer.invoke(P.groupsReset, id),
  platesGroupsExport: (ids) => ipcRenderer.invoke(P.groupsExport, ids),
  // 引数なしは 1 回目(ファイルを選ぶ)、答えは 2 回目。
  platesGroupsImport: ((answer?: unknown) => ipcRenderer.invoke(P.groupsImport, answer ?? null)) as PlateBridge['platesGroupsImport'],
  platesPrepare: (request) => ipcRenderer.invoke(P.prepare, request),
  platesDetectPano: (request) => ipcRenderer.invoke(P.detectPano, request),
  platesCrop: (request) => ipcRenderer.invoke(P.crop, request),
  platesRead: (request) => ipcRenderer.invoke(P.read, request),
  platesCancel: (requestIds) => ipcRenderer.invoke(P.cancel, requestIds),
  platesDiscard: (runId) => ipcRenderer.invoke(P.discard, runId),
  platesCommit: (request) => ipcRenderer.invoke(P.commit, request),
  platesQuery: (request) => ipcRenderer.invoke(P.query, request),
  platesGet: (request) => ipcRenderer.invoke(P.get, request),
  platesImage: (request) => ipcRenderer.invoke(P.image, request),
  platesUpdate: (request) => ipcRenderer.invoke(P.update, request),
  platesDelete: (request) => ipcRenderer.invoke(P.delete, request),
  platesExportCsv: (request) => ipcRenderer.invoke(P.exportCsv, request),
  onPlatesChanged: (listener) => subscribe(PLATE_EVENTS.changed, isPlateChanged, listener),
};

contextBridge.exposeInMainWorld('siteVantage', bridge);
