// preload(sandbox。CommonJS に束ねる)。型付きの口を contextBridge で出し、ipcRenderer そのものは出さない(詳細設計 §1.3・§3.2)。
// 引数の検証はメインが行い、ここは決まったチャネルへ渡すだけ。
import { contextBridge, ipcRenderer } from 'electron';
import { CHANNELS, type SiteVantageBridge, isAuthChanged } from '../shared/bridge-api.ts';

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
  cloudReadHierarchy: (request) => ipcRenderer.invoke(CHANNELS.cloudReadHierarchy, request),
  cloudReadNode: (request) => ipcRenderer.invoke(CHANNELS.cloudReadNode, request),
  cloudCancel: (requestIds) => ipcRenderer.invoke(CHANNELS.cloudCancel, requestIds),
  volumeList: (handle) => ipcRenderer.invoke(CHANNELS.volumeList, handle),
  volumeLoad: (handle, id) => ipcRenderer.invoke(CHANNELS.volumeLoad, handle, id),
  volumeSave: (handle, request) => ipcRenderer.invoke(CHANNELS.volumeSave, handle, request),
  volumeDelete: (handle, id) => ipcRenderer.invoke(CHANNELS.volumeDelete, handle, id),
  onAuthChanged: (listener) => {
    const fn = (_e: unknown, event: unknown): void => {
      if (isAuthChanged(event)) listener(event);
    };
    ipcRenderer.on(CHANNELS.authChanged, fn);
    return () => ipcRenderer.removeListener(CHANNELS.authChanged, fn);
  },
};

contextBridge.exposeInMainWorld('siteVantage', bridge);
