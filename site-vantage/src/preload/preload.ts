// preload(sandbox。CommonJS に束ねる)。型付きの口を contextBridge で出し、ipcRenderer そのものは出さない(詳細設計 §1.3・§3.2)。
// 引数の検証はメインが行い、ここは決まったチャネルへ渡すだけ。
import { contextBridge, ipcRenderer } from 'electron';
import { CHANNELS, type SiteVantageBridge, isAuthChanged, isConnectivityChanged } from '../shared/bridge-api.ts';
import { isCacheView } from '../shared/cache-api.ts';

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
  onAuthChanged: (listener) => {
    const fn = (_e: unknown, event: unknown): void => {
      if (isAuthChanged(event)) listener(event);
    };
    ipcRenderer.on(CHANNELS.authChanged, fn);
    return () => ipcRenderer.removeListener(CHANNELS.authChanged, fn);
  },
  cacheGet: () => ipcRenderer.invoke(CHANNELS.cacheGet),
  cacheClear: (kind) => ipcRenderer.invoke(CHANNELS.cacheClear, kind),
  cachePin: (handle, includePois) => ipcRenderer.invoke(CHANNELS.cachePin, handle, includePois === true),
  cacheResume: (pinId) => ipcRenderer.invoke(CHANNELS.cacheResume, pinId),
  cacheCheck: (pinId) => ipcRenderer.invoke(CHANNELS.cacheCheck, pinId),
  cacheCancelPin: (pinId) => ipcRenderer.invoke(CHANNELS.cacheCancelPin, pinId),
  cacheUnpin: (pinId) => ipcRenderer.invoke(CHANNELS.cacheUnpin, pinId),
  onCacheChanged: (listener) => {
    const fn = (_e: unknown, view: unknown): void => {
      if (isCacheView(view)) listener(view);
    };
    ipcRenderer.on(CHANNELS.cacheChanged, fn);
    return () => ipcRenderer.removeListener(CHANNELS.cacheChanged, fn);
  },
  onConnectivityChanged: (listener) => {
    const fn = (_e: unknown, event: unknown): void => {
      if (isConnectivityChanged(event)) listener(event);
    };
    ipcRenderer.on(CHANNELS.connectivityChanged, fn);
    return () => ipcRenderer.removeListener(CHANNELS.connectivityChanged, fn);
  },
};

contextBridge.exposeInMainWorld('siteVantage', bridge);
