// preload(sandbox。CommonJS に束ねる)。型付きの口を contextBridge で出し、ipcRenderer そのものは出さない(詳細設計 §3.9・§3.14)。
// MessagePort は contextBridge で渡せないので、be:reader:port で受けた port を window.postMessage で本体の世界へ移す。
import { contextBridge, ipcRenderer } from 'electron';
import {
  APP_ORIGIN,
  CHANNELS,
  CONFIRM_KINDS,
  READER_PORT_MESSAGE,
  isExportEvent,
  parseExportStartArgs,
  parseOverwriteTargets,
  type BundleEditorBridge,
  type ConfirmKind,
} from '../shared/bridge-api.ts';

const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);

const bridge: BundleEditorBridge = {
  openBundleDialog: () => ipcRenderer.invoke(CHANNELS.openBundleDialog),
  openProjectDialog: () => ipcRenderer.invoke(CHANNELS.openProjectDialog),
  saveProjectDialog: (defaultPath: string) => {
    if (typeof defaultPath !== 'string') return Promise.reject(new TypeError('defaultPath'));
    return ipcRenderer.invoke(CHANNELS.saveProjectDialog, defaultPath);
  },
  confirmUnsaved: (kind: ConfirmKind) => {
    if (!(CONFIRM_KINDS as readonly unknown[]).includes(kind)) return Promise.reject(new TypeError('kind'));
    return ipcRenderer.invoke(CHANNELS.confirmUnsaved, kind);
  },
  startReader: () => ipcRenderer.invoke(CHANNELS.startReader),
  commitReader: (generation: number) => {
    if (!isInt(generation)) return Promise.reject(new TypeError('generation'));
    return ipcRenderer.invoke(CHANNELS.commitReader, generation);
  },
  discardReader: (generation: number) => {
    if (!isInt(generation)) return Promise.reject(new TypeError('generation'));
    return ipcRenderer.invoke(CHANNELS.discardReader, generation);
  },
  onReaderExited: (listener) => {
    const fn = (_e: unknown, generation: unknown): void => {
      if (isInt(generation)) listener(generation);
    };
    ipcRenderer.on(CHANNELS.readerExited, fn);
    return () => ipcRenderer.removeListener(CHANNELS.readerExited, fn);
  },
  setDirty: (dirty: boolean) => {
    if (typeof dirty !== 'boolean') throw new TypeError('dirty');
    ipcRenderer.send(CHANNELS.setDirty, dirty);
  },
  onSaveBeforeClose: (handler) => {
    const fn = (_e: unknown, requestId: unknown): void => {
      if (!isInt(requestId)) return;
      void handler().then(
        (ok) => ipcRenderer.send(CHANNELS.saveBeforeCloseResult, requestId, ok === true),
        () => ipcRenderer.send(CHANNELS.saveBeforeCloseResult, requestId, false),
      );
    };
    ipcRenderer.on(CHANNELS.saveBeforeClose, fn);
    return () => ipcRenderer.removeListener(CHANNELS.saveBeforeClose, fn);
  },
  nodeStatus: () => ipcRenderer.invoke(CHANNELS.nodeStatus),
  exportOutputDialog: (defaultPath: string, kind) => {
    if (typeof defaultPath !== 'string') return Promise.reject(new TypeError('defaultPath'));
    if (kind !== 'bundle' && kind !== 'nvd') return Promise.reject(new TypeError('kind'));
    return ipcRenderer.invoke(CHANNELS.exportOutputDialog, defaultPath, kind);
  },
  exportConfirmOverwrite: (targets) => {
    const checked = parseOverwriteTargets(targets);
    if (checked === null) return Promise.reject(new TypeError('targets'));
    return ipcRenderer.invoke(CHANNELS.exportConfirmOverwrite, checked);
  },
  exportStart: (args) => {
    const checked = parseExportStartArgs(args);
    if (checked === null) return Promise.reject(new TypeError('args'));
    return ipcRenderer.invoke(CHANNELS.exportStart, checked);
  },
  exportAbort: () => ipcRenderer.invoke(CHANNELS.exportAbort),
  onExportEvent: (listener) => {
    const fn = (_e: unknown, event: unknown): void => {
      if (isExportEvent(event)) listener(event);
    };
    ipcRenderer.on(CHANNELS.exportEvent, fn);
    return () => ipcRenderer.removeListener(CHANNELS.exportEvent, fn);
  },
  appInfo: () => ipcRenderer.invoke(CHANNELS.appInfo),
};

contextBridge.exposeInMainWorld('bundleEditor', bridge);

ipcRenderer.on(CHANNELS.readerPort, (event, data: unknown) => {
  const generation = typeof data === 'object' && data !== null ? (data as { generation?: unknown }).generation : undefined;
  const port = event.ports[0];
  if (!isInt(generation) || port === undefined) return;
  window.postMessage({ type: READER_PORT_MESSAGE, generation }, APP_ORIGIN, [port]);
});
