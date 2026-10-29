// preload が window に出す口とチャネル名(詳細設計 §3.9)。型の正はこのファイル。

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
} as const;

export const CONFIRM_KINDS = ['openBundle', 'openProject', 'newProject', 'closeBundle'] as const;
export type ConfirmKind = (typeof CONFIRM_KINDS)[number];
export type ConfirmResult = 'save' | 'discard' | 'cancel';

/** preload が port を本体の世界へ移すときのデータの型の印。 */
export const READER_PORT_MESSAGE = 'bundle-editor:reader-port';
/** アプリのオリジン。 */
export const APP_ORIGIN = 'app://bundle-editor';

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
}
