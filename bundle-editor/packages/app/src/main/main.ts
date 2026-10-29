// メインプロセスの入口(詳細設計 §4.20)。ready の前に app:// の特権と Chromium のスイッチを決め、ready の後にウィンドウを作る。
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BrowserWindow, Menu, MessageChannelMain, app, ipcMain, protocol, session, utilityProcess } from 'electron';
import { CHANNELS } from '../shared/bridge-api.ts';
import { APP_BASE_URL, APP_SCHEME, APP_SCHEME_PRIVILEGES, createAppHandler } from './app-protocol.ts';
import { confirmUnsaved, openBundleDialog, openProjectDialog, saveProjectDialog } from './dialogs.ts';
import { registerIpc } from './ipc.ts';
import { NetworkGuard } from './network-guard.ts';
import { ReaderHost, type ReaderProcess } from './reader-host.ts';
import { cleanStaleWorkDirs, removeWorkDirsOf } from './stale-work-dirs.ts';
import { loadStrings } from './strings.ts';
import { DEVTOOLS_ENV, TEST_HOOKS_ENV, createTestHooks, installTestHooks, isEnabledByEnv, workRootOf } from './test-hooks.ts';
import { CloseGuard, SaveRequests, hardenSession, hardenWebContents, windowOptions } from './window.ts';

/** packages/app(dist/main/main.mjs の 2 つ上)。 */
const APP_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const RENDERER_ROOT = join(APP_ROOT, 'dist', 'renderer', 'browser');

app.setName('bundle-editor');
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  protocol.registerSchemesAsPrivileged(APP_SCHEME_PRIVILEGES.map((s) => ({ scheme: s.scheme, privileges: { ...s.privileges } })));
  app.commandLine.appendSwitch('disable-background-networking');
  Menu.setApplicationMenu(null);
  void app.whenReady().then(start, (error: unknown) => {
    console.error(error);
    app.exit(1);
  });
}

async function start(): Promise<void> {
  const devTools = isEnabledByEnv(app.isPackaged, process.env, DEVTOOLS_ENV);
  const testHooks = isEnabledByEnv(app.isPackaged, process.env, TEST_HOOKS_ENV);
  let strings;
  try {
    strings = loadStrings(join(RENDERER_ROOT, 'i18n', 'ja.json'));
  } catch (error) {
    console.error(error);
    app.exit(1);
    return;
  }

  // 一時作業領域の親フォルダ。読み取りプロセスの作る先・異常終了の後始末・前回の残りの掃除が同じものを見る(詳細設計 §2.10)。
  const workRoot = workRootOf(testHooks, process.env, tmpdir());
  void cleanStaleWorkDirs(workRoot);

  const guard = new NetworkGuard({ allowDevtools: devTools });
  const ses = session.defaultSession;
  ses.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (details, callback) => guard.handle(details, callback));
  hardenSession(ses);
  ses.protocol.handle(APP_SCHEME, createAppHandler(RENDERER_ROOT));
  app.on('web-contents-created', (_event, contents) => hardenWebContents(contents));

  const win = new BrowserWindow(windowOptions(join(APP_ROOT, 'dist', 'preload', 'preload.cjs'), devTools));
  const appContents = (): Electron.WebContents | null => (win.isDestroyed() ? null : win.webContents);

  const host = new ReaderHost({
    fork: () =>
      utilityProcess.fork(join(APP_ROOT, 'dist', 'reader', 'reader.mjs'), [], {
        serviceName: 'bundle-editor-reader',
        stdio: 'inherit',
      }) as unknown as ReaderProcess,
    createChannel: () => new MessageChannelMain(),
    sendPortToRenderer: (generation, port) => {
      appContents()?.postMessage(CHANNELS.readerPort, { generation }, [port as Electron.MessagePortMain]);
    },
    onUnexpectedExit: (generation) => appContents()?.send(CHANNELS.readerExited, generation),
    removeWorkDirs: (pid) => removeWorkDirsOf(workRoot, pid),
    workRoot,
  });
  if (testHooks) installTestHooks(globalThis, createTestHooks(guard, host));

  const saves = new SaveRequests();
  const closeGuard = new CloseGuard({
    confirm: () => confirmUnsaved(win, strings, 'closeBundle'),
    requestSave: () => saves.request((id) => appContents()?.send(CHANNELS.saveBeforeClose, id)),
    close: () => win.close(),
  });
  win.on('close', (event) => closeGuard.onClose(event));

  registerIpc(ipcMain, appContents, {
    openBundleDialog: () => openBundleDialog(win, strings),
    openProjectDialog: () => openProjectDialog(win, strings),
    saveProjectDialog: (p) => saveProjectDialog(win, strings, p),
    confirmUnsaved: (kind) => confirmUnsaved(win, strings, kind),
    startReader: () => host.start(),
    commitReader: (g) => host.commit(g),
    discardReader: (g) => host.discard(g),
    setDirty: (dirty) => {
      closeGuard.dirty = dirty;
    },
    saveBeforeCloseResult: (id, ok) => saves.settle(id, ok),
  });

  // アプリの終了は全世代を止め終えてから進める。
  let quitting = false;
  app.on('before-quit', (event) => {
    if (quitting) return;
    event.preventDefault();
    quitting = true;
    void host.stopAll().finally(() => app.quit());
  });
  app.on('window-all-closed', () => app.quit());
  app.on('second-instance', () => {
    if (win.isMinimized()) win.restore();
    win.focus();
  });

  win.once('ready-to-show', () => win.show());
  await win.loadURL(`${APP_BASE_URL}index.html`);
}
