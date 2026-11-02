// preload が window に出す口とチャネル名(詳細設計 §3.9・§3.14)。型の正はこのファイル。
import type { BundleKind } from './summary.ts';

export const CHANNELS = {
  openBundleDialog: 'be:dialog:openBundle',
  openProjectDialog: 'be:dialog:openProject',
  saveProjectDialog: 'be:dialog:saveProject',
  confirmUnsaved: 'be:confirmUnsaved',
  startReader: 'be:reader:start',
  commitReader: 'be:reader:commit',
  discardReader: 'be:reader:discard',
  readerPort: 'be:reader:port',
  readerExited: 'be:reader:exited',
  setDirty: 'be:setDirty',
  saveBeforeClose: 'be:saveBeforeClose',
  saveBeforeCloseResult: 'be:saveBeforeClose:result',
  // 書き出しと Node(§3.14)。
  exportOutputDialog: 'be:export:outputDialog',
  exportConfirmOverwrite: 'be:export:confirmOverwrite',
  exportStart: 'be:export:start',
  exportAbort: 'be:export:abort',
  exportEvent: 'be:export:event',
  nodeStatus: 'be:node:status',
  // 版の表示(詳細設計 §3.19)。
  appInfo: 'be:app:info',
} as const;

export const CONFIRM_KINDS = ['openBundle', 'openProject', 'newProject', 'closeBundle'] as const;
export type ConfirmKind = (typeof CONFIRM_KINDS)[number];
export type ConfirmResult = 'save' | 'discard' | 'cancel';

/** preload が port を本体の世界へ移すときのデータの型の印。 */
export const READER_PORT_MESSAGE = 'bundle-editor:reader-port';
/** アプリのオリジン。 */
export const APP_ORIGIN = 'app://bundle-editor';

/** Node の確かめの結果(§3.14・§4.29)。packaged は配布物から起こしたときの失敗にだけ付く(§3.19)。 */
export type NodeStatus =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason: 'notFound' | 'tooOld' | 'unlaunchable';
      readonly version?: string;
      readonly path?: string;
      readonly packaged?: true;
    };

/** アプリの版と、配布物から起こして出自の記録を読めたときだけその要点(§3.19)。 */
export interface AppInfo {
  readonly version: string;
  readonly build: { readonly commit: string; readonly builtAt: string } | null;
}

/** exportStart の引数(3 つとも絶対パス。force は上書きを確認したときだけ真)。 */
export interface ExportStartArgs {
  readonly input: string;
  readonly project: string;
  readonly output: string;
  readonly force: boolean;
}
export type ExportStartResult = 'started' | 'busy' | 'unavailable';

/** 上書きの確認に渡す、既にあるファイルのパス。 */
export interface OverwriteTargets {
  readonly bundle?: string;
  readonly report?: string;
}

/** 書き出しの事象(メイン → レンダラ。§3.14)。 */
export type ExportEvent =
  | { readonly kind: 'progress'; readonly phase: string; readonly done: number; readonly total: number; readonly entry?: string }
  | { readonly kind: 'warning'; readonly code: string; readonly params: Readonly<Record<string, unknown>> }
  | { readonly kind: 'done'; readonly output: string; readonly report: string; readonly elapsedMs: number }
  | { readonly kind: 'aborted' }
  | { readonly kind: 'failed'; readonly code: string; readonly params: Readonly<Record<string, unknown>> };
export const EXPORT_EVENT_KINDS = ['progress', 'warning', 'done', 'aborted', 'failed'] as const;

export interface BundleEditorBridge {
  openBundleDialog(): Promise<string | null>;
  openProjectDialog(): Promise<string | null>;
  saveProjectDialog(defaultPath: string): Promise<string | null>;
  confirmUnsaved(kind: ConfirmKind): Promise<ConfirmResult>;
  startReader(): Promise<number>;
  commitReader(generation: number): Promise<void>;
  discardReader(generation: number): Promise<void>;
  onReaderExited(listener: (generation: number) => void): () => void;
  setDirty(dirty: boolean): void;
  onSaveBeforeClose(handler: () => Promise<boolean>): () => void;
  /** 起動時の Node の確かめ(済むまで待って返す)。 */
  nodeStatus(): Promise<NodeStatus>;
  /** 書き出しの出力先の保存のファイルダイアログ。パスか null。 */
  exportOutputDialog(defaultPath: string, kind: BundleKind): Promise<string | null>;
  /** 上書きの確認(メインが辞書の文言で出す)。上書きを選んだときだけ true。 */
  exportConfirmOverwrite(targets: OverwriteTargets): Promise<boolean>;
  exportStart(args: ExportStartArgs): Promise<ExportStartResult>;
  /** 中止を始める(書き出し中でなければ何もしない)。 */
  exportAbort(): Promise<void>;
  onExportEvent(listener: (event: ExportEvent) => void): () => void;
  /** アプリの版と出自の記録(メインが起動時に 1 度だけ作る)。 */
  appInfo(): Promise<AppInfo>;
}

/**
 * 絶対パスか(posix の / で始まる・win32 のドライブ文字 + 区切り・UNC の \\\\)。shared は Node を import しないので node:path の isAbsolute の形を写す。
 * メインと preload の両方が使う(preload は Node の口を持たない)。
 */
export function isAbsolutePath(v: unknown): v is string {
  return typeof v === 'string' && (v.startsWith('/') || /^[A-Za-z]:[\\/]/.test(v) || v.startsWith('\\\\'));
}

/** 上書きの確認の引数(bundle・report の文字列だけ。どちらも無いのは不正)。 */
export function parseOverwriteTargets(v: unknown): OverwriteTargets | null {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  if (Object.keys(o).some((k) => k !== 'bundle' && k !== 'report')) return null;
  if (o['bundle'] === undefined && o['report'] === undefined) return null;
  for (const k of ['bundle', 'report']) if (o[k] !== undefined && typeof o[k] !== 'string') return null;
  return { ...(o['bundle'] === undefined ? {} : { bundle: o['bundle'] as string }), ...(o['report'] === undefined ? {} : { report: o['report'] as string }) };
}

/** exportStart の引数(3 つのパスは絶対パス、force は真偽。中身の検査は CLI が始めに行う。§3.14)。 */
export function parseExportStartArgs(v: unknown): ExportStartArgs | null {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  if (!isAbsolutePath(o['input']) || !isAbsolutePath(o['project']) || !isAbsolutePath(o['output']) || typeof o['force'] !== 'boolean') return null;
  return { input: o['input'], project: o['project'], output: o['output'], force: o['force'] };
}

/** メインから届いた書き出しの事象の形を確かめる(preload が渡す前に見る)。 */
export function isExportEvent(v: unknown): v is ExportEvent {
  return typeof v === 'object' && v !== null && (EXPORT_EVENT_KINDS as readonly unknown[]).includes((v as { kind?: unknown }).kind);
}
