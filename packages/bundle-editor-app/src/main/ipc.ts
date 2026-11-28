// ipc の受け口(詳細設計 §3.9・§3.14)。送り手がアプリのウィンドウで、フレームの URL が app://bundle-editor/ で始まるものにだけ応じる。
import type { IpcMain, IpcMainEvent, IpcMainInvokeEvent, WebContents } from 'electron';
import {
  type AppInfo,
  CHANNELS,
  CONFIRM_KINDS,
  type ConfirmKind,
  type ConfirmResult,
  type ExportStartArgs,
  type ExportStartResult,
  type NodeStatus,
  type OverwriteTargets,
  parseExportStartArgs,
  parseOverwriteTargets,
} from '../shared/bridge-api.ts';
import type { BundleKind } from '../shared/summary.ts';
import { APP_BASE_URL } from './app-protocol.ts';

export interface IpcHandlers {
  openBundleDialog(): Promise<string | null>;
  openProjectDialog(): Promise<string | null>;
  saveProjectDialog(defaultPath: string): Promise<string | null>;
  confirmUnsaved(kind: ConfirmKind): Promise<ConfirmResult>;
  startReader(): Promise<number>;
  commitReader(generation: number): Promise<void>;
  discardReader(generation: number): Promise<void>;
  setDirty(dirty: boolean): void;
  saveBeforeCloseResult(requestId: number, ok: boolean): void;
  nodeStatus(): Promise<NodeStatus>;
  exportOutputDialog(defaultPath: string, kind: BundleKind): Promise<string | null>;
  exportConfirmOverwrite(targets: OverwriteTargets): Promise<boolean>;
  exportStart(args: ExportStartArgs): Promise<ExportStartResult>;
  exportAbort(): void;
  appInfo(): Promise<AppInfo>;
}


/** 送り手の検査。 */
export function isTrustedSender(event: IpcMainEvent | IpcMainInvokeEvent, app: WebContents | null): boolean {
  if (app === null || event.sender !== app) return false;
  const url = event.senderFrame?.url ?? '';
  return url.startsWith(APP_BASE_URL);
}

const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);

export function registerIpc(ipcMain: IpcMain, getApp: () => WebContents | null, handlers: IpcHandlers): void {
  const handle = (channel: string, fn: (...args: unknown[]) => unknown): void => {
    ipcMain.handle(channel, (event, ...args: unknown[]) => {
      if (!isTrustedSender(event, getApp())) throw new Error('信頼できない送り手');
      return fn(...args);
    });
  };
  handle(CHANNELS.openBundleDialog, () => handlers.openBundleDialog());
  handle(CHANNELS.openProjectDialog, () => handlers.openProjectDialog());
  handle(CHANNELS.saveProjectDialog, (p) => {
    if (typeof p !== 'string') throw new Error('引数が不正');
    return handlers.saveProjectDialog(p);
  });
  handle(CHANNELS.confirmUnsaved, (kind) => {
    if (!(CONFIRM_KINDS as readonly unknown[]).includes(kind)) throw new Error('引数が不正');
    return handlers.confirmUnsaved(kind as ConfirmKind);
  });
  handle(CHANNELS.startReader, () => handlers.startReader());
  handle(CHANNELS.commitReader, (g) => {
    if (!isInt(g)) throw new Error('引数が不正');
    return handlers.commitReader(g);
  });
  handle(CHANNELS.discardReader, (g) => {
    if (!isInt(g)) throw new Error('引数が不正');
    return handlers.discardReader(g);
  });
  handle(CHANNELS.nodeStatus, () => handlers.nodeStatus());
  handle(CHANNELS.exportOutputDialog, (p, kind) => {
    if (typeof p !== 'string' || (kind !== 'bundle' && kind !== 'nvd')) throw new Error('引数が不正');
    return handlers.exportOutputDialog(p, kind);
  });
  handle(CHANNELS.exportConfirmOverwrite, (v) => {
    const targets = parseOverwriteTargets(v);
    if (targets === null) throw new Error('引数が不正');
    return handlers.exportConfirmOverwrite(targets);
  });
  handle(CHANNELS.exportStart, (v) => {
    const args = parseExportStartArgs(v);
    if (args === null) throw new Error('引数が不正');
    return handlers.exportStart(args);
  });
  handle(CHANNELS.exportAbort, () => handlers.exportAbort());
  handle(CHANNELS.appInfo, () => handlers.appInfo());
  ipcMain.on(CHANNELS.setDirty, (event, dirty: unknown) => {
    if (!isTrustedSender(event, getApp()) || typeof dirty !== 'boolean') return;
    handlers.setDirty(dirty);
  });
  ipcMain.on(CHANNELS.saveBeforeCloseResult, (event, requestId: unknown, ok: unknown) => {
    if (!isTrustedSender(event, getApp()) || !isInt(requestId) || typeof ok !== 'boolean') return;
    handlers.saveBeforeCloseResult(requestId, ok);
  });
}
