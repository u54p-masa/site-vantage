// メインプロセスの入口(詳細設計 §4.20・§4.29)。ready の前に app:// の特権と Chromium のスイッチを決め、ready の後にウィンドウを作る。
// 起動時に 1 度だけ Node を確かめ(NodeLocator)、書き出しの CLI(ExportHost)と読み取りプロセスのマスクのヘルパーの起こし方を決める。
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BrowserWindow, Menu, MessageChannelMain, app, ipcMain, protocol, session, utilityProcess } from 'electron';
import { CHANNELS } from '../shared/bridge-api.ts';
import { createAppInfo, readBuildInfo } from './build-info-reader.ts';
import { APP_BASE_URL, APP_SCHEME, APP_SCHEME_PRIVILEGES, createAppHandler } from './app-protocol.ts';
import {
  confirmAbortExport,
  confirmUnsaved,
  exportConfirmOverwrite,
  exportOutputDialog,
  openBundleDialog,
  openProjectDialog,
  saveProjectDialog,
} from './dialogs.ts';
import { cleanupExport } from './export-cleanup.ts';
import { ExportHost } from './export-host.ts';
import { registerIpc } from './ipc.ts';
import { NetworkGuard } from './network-guard.ts';
import { NodeLocator, spawnChild } from './node-locator.ts';
import { ReaderHost, type ReaderProcess } from './reader-host.ts';
import { cleanStaleWorkDirs, removeWorkDirsOf } from './stale-work-dirs.ts';
import { loadStrings } from './strings.ts';
import { DEVTOOLS_ENV, TEST_HOOKS_ENV, createTestHooks, installTestHooks, isEnabledByEnv, workRootOf } from './test-hooks.ts';
import { CloseGuard, QuitGuard, SaveRequests, hardenSession, hardenWebContents, windowOptions } from './window.ts';
import { SPLASH_CALM_CSS, SPLASH_CALM_MS, SPLASH_MIN_MS, SPLASH_URL, splashOptions } from './splash.ts';

/** packages/bundle-editor-app(dist/main/main.mjs の 2 つ上)。 */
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
  // 書き出しの CLI の作業領域(OS の一時フォルダの bundle-editor-<pid>-*)も同じ規則で消す(§4.29)。
  void cleanStaleWorkDirs(workRoot, { cliRoot: tmpdir() });
  // Node の確かめは起動時に 1 度だけ始め、nodeStatus・読み取りプロセスの起動・書き出しはその終わりを待つ。
  // 配布物から起こしたときは同梱の Node を PATH より先に見る(詳細設計 §4.31)。
  const nodeLocator = new NodeLocator({
    env: process.env,
    platform: process.platform,
    appPath: app.getAppPath(),
    spawn: spawnChild,
    isPackaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
  });
  void nodeLocator.locate();
  // 開く前のビューに出す版と出自の記録は起動時に 1 度だけ作る(§3.19)。
  const appInfo = createAppInfo(app.getVersion(), readBuildInfo({ isPackaged: app.isPackaged, resourcesPath: process.resourcesPath }));

  const guard = new NetworkGuard({ allowDevtools: devTools });
  const ses = session.defaultSession;
  ses.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (details, callback) => guard.handle(details, callback));
  hardenSession(ses);
  ses.protocol.handle(APP_SCHEME, createAppHandler(RENDERER_ROOT));
  app.on('web-contents-created', (_event, contents) => hardenWebContents(contents));

  const win = new BrowserWindow(windowOptions(join(APP_ROOT, 'dist', 'preload', 'preload.cjs'), devTools));
  // 配布物だけ、本体の窓が描けるまで起動中の窓を出す(§4.20)。本体を先に作り、一覧の先頭を本体のままにする。
  const splash = app.isPackaged ? new BrowserWindow(splashOptions()) : null;
  void splash?.loadURL(SPLASH_URL);
  const splashAt = Date.now();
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
    maskService: () => nodeLocator.launch(),
  });
  const exporter = new ExportHost({
    locate: () => nodeLocator.locate(),
    spawn: spawnChild,
    send: (event) => appContents()?.send(CHANNELS.exportEvent, event),
    cleanup: cleanupExport,
    tmpDir: tmpdir(),
  });
  if (testHooks) installTestHooks(globalThis, createTestHooks(guard, host, exporter));

  const saves = new SaveRequests();
  const closeGuard = new CloseGuard({
    confirm: () => confirmUnsaved(win, strings, 'closeBundle'),
    requestSave: () => saves.request((id) => appContents()?.send(CHANNELS.saveBeforeClose, id)),
    close: () => win.close(),
    exporter,
    confirmAbortExport: () => confirmAbortExport(win, strings),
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
    nodeStatus: () => nodeLocator.status(),
    exportOutputDialog: (p, kind) => exportOutputDialog(win, strings, p, kind),
    exportConfirmOverwrite: (targets) => exportConfirmOverwrite(win, strings, targets),
    exportStart: (args) => exporter.start(args),
    exportAbort: () => exporter.abort(),
    appInfo: () => Promise.resolve(appInfo),
  });

  // アプリの終了は書き出しを中止して後片付けを終え、全世代を止め終えてから進める。
  const quitGuard = new QuitGuard({ exporter, stopReaders: () => host.stopAll(), quit: () => app.quit() });
  app.on('before-quit', (event) => quitGuard.onBeforeQuit(event));
  app.on('window-all-closed', () => app.quit());
  app.on('second-instance', () => {
    if (win.isMinimized()) win.restore();
    win.focus();
  });

  win.once('ready-to-show', () => {
    const reveal = (): void => {
      if (!win.isDestroyed()) win.show();
      splash?.destroy();
    };
    if (splash === null) {
      reveal();
      return;
    }
    // 本体がすぐ描けても起動中の窓の動きが見えるよう、最短の時間は出しておき、最後は乱れを止めて綺麗に見せる。
    const calm = (): void => {
      if (!splash.isDestroyed()) void splash.webContents.insertCSS(SPLASH_CALM_CSS).catch(() => undefined);
      setTimeout(reveal, SPLASH_CALM_MS);
    };
    const wait = splashAt + SPLASH_MIN_MS - Date.now();
    if (wait > 0) setTimeout(calm, wait);
    else calm();
  });
  await win.loadURL(`${APP_BASE_URL}index.html`);
}
