// メインプロセスの入口(詳細設計 §1.2)。ready の前に app:// の特権を決め、ready の後に部品を配線してウィンドウを作る。
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BrowserWindow, Menu, app, ipcMain, nativeTheme, powerMonitor, protocol, safeStorage, session, shell } from 'electron';
import { CHANNELS } from '../shared/bridge-api.ts';
import { APP_CLOSE_CHANNELS } from '../shared/model3d-api.ts';
import { AppCloseState } from './app-close.ts';
import { APP_BASE_URL, APP_SCHEME, APP_SCHEME_PRIVILEGES, createAppHandler } from './app-protocol.ts';
import { CacheService } from './cache/cache-service.ts';
import { InstanceStore } from './instance-store.ts';
import { Backend, registerIpc, registerModel3dIpc } from './ipc.ts';
import { IvionError } from './ivion-client.ts';
import { MeasureStore } from './measure-store.ts';
import { Model3dBackend } from './model3d/model3d-backend.ts';
import { createStorage } from './model3d/storage-registry.ts';
import type { StorageProvider } from './model3d/storage-provider.ts';
import { NetworkGuard, OriginAllowlist } from './network-guard.ts';
import { safeLog } from './safe-log.ts';
import { SettingsStore } from './settings-store.ts';
import { RENDERER_BUDGET_EXPRESSION, RENDERER_VOLUME_EXPRESSION } from '../shared/test-probe.ts';
import { IpcLog, SecretLedger, TestClock, createTestHooks, createTestStorage, installTestHooks, readTestOptions, testHooksEnabled, type TestOptions } from './test-hooks.ts';
import { TokenStore } from './token-store.ts';
import { VolumeStore } from './volume-store.ts';
import { APP_BG, hardenSession, hardenWebContents, windowOptions } from './window.ts';

/** scripts/build.ts の define(詳細設計 §3.4)。 */
declare const __SV_TEST_HOOKS__: boolean;

/** dist/main/main.mjs の 2 つ上。 */
const APP_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const RENDERER_ROOT = join(APP_ROOT, 'dist', 'renderer', 'browser');

const testOptions: TestOptions | null = __SV_TEST_HOOKS__ && testHooksEnabled(true, app.isPackaged, process.env) ? readTestOptions(process.env) : null;

app.setName('site-vantage');
if (testOptions?.userData != null) app.setPath('userData', testOptions.userData);
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  protocol.registerSchemesAsPrivileged(APP_SCHEME_PRIVILEGES.map((s) => ({ scheme: s.scheme, privileges: { ...s.privileges } })));
  app.commandLine.appendSwitch('disable-background-networking');
  Menu.setApplicationMenu(null);
  void app.whenReady().then(start).catch(() => {
    safeLog('startupFailed');
    app.exit(1);
  });
}

async function start(): Promise<void> {
  const devTools = !app.isPackaged && process.env['SITE_VANTAGE_DEVTOOLS'] === '1';
  const guard = new NetworkGuard({ allowDevtools: devTools });
  const rendererSession = session.defaultSession;
  rendererSession.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (details, callback) => guard.handle(details, callback));
  hardenSession(rendererSession);
  rendererSession.protocol.handle(APP_SCHEME, createAppHandler(RENDERER_ROOT));
  app.on('web-contents-created', (_event, contents) => hardenWebContents(contents));

  // 通信専用セッション(保存しないメモリ上のセッション。機能設計 §1.4)。
  const allowlist = new OriginAllowlist();
  const ivionSession = session.fromPartition('ivion');
  ivionSession.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (details, callback) => allowlist.handle(details, callback));
  ivionSession.webRequest.onBeforeSendHeaders({ urls: ['<all_urls>'] }, (details, callback) => allowlist.handleHeaders(details, callback));

  const userData = app.getPath('userData');
  const allowLoopbackHttp = testOptions?.allowLoopbackHttp === true;
  const settings = new SettingsStore(userData, { allowLoopbackHttp });
  const instances = new InstanceStore(settings, { allowLoopbackHttp });
  const tokens = new TokenStore(userData, safeStorage, { forceNoEncryption: testOptions?.noEncryption === true });

  const dark = settings.settings.theme === null ? nativeTheme.shouldUseDarkColors : settings.settings.theme === 'dark';
  const win = new BrowserWindow(windowOptions(join(APP_ROOT, 'dist', 'preload', 'preload.cjs'), devTools, dark ? APP_BG.dark : APP_BG.light));
  const appContents = (): Electron.WebContents | null => (win.isDestroyed() ? null : win.webContents);

  const opened: string[] = [];
  // 試験の口の控え(秘密の照合と IPC の記録)。無効なら作らない(詳細設計 §3.4)。偽のビルドで分岐ごと落ちるよう if で書く。
  let tools: { readonly ledger: SecretLedger; readonly log: IpcLog } | null = null;
  if (__SV_TEST_HOOKS__ && testOptions !== null) {
    const ledger = new SecretLedger();
    tools = { ledger, log: new IpcLog(ledger) };
  }
  const probe = tools;
  const cache = new CacheService({
    dir: join(userData, 'cache'),
    settings,
    ...(testOptions?.cacheGbBytes == null ? {} : { gbBytes: testOptions.cacheGbBytes }),
    send: (view) => {
      probe?.log.event(CHANNELS.cacheChanged, view);
      appContents()?.send(CHANNELS.cacheChanged, view);
    },
  });
  const backend = new Backend({
    cache,
    sendConnectivity: (event) => {
      probe?.log.event(CHANNELS.connectivityChanged, event);
      appContents()?.send(CHANNELS.connectivityChanged, event);
    },
    settings,
    instances,
    measures: new MeasureStore(userData),
    tokens,
    allowlist,
    fetch: (url, init) => ivionSession.fetch(url, init),
    resolveHost: async (host) => (await ivionSession.resolveHost(host)).endpoints.map((e) => e.address),
    openExternal: testOptions !== null ? (url) => void opened.push(url) : (url) => shell.openExternal(url),
    osLanguage: (app.getPreferredSystemLanguages()[0] ?? '').toLowerCase().startsWith('ja') ? 'ja' : 'en',
    send: (event) => {
      probe?.log.event(CHANNELS.authChanged, event);
      appContents()?.send(CHANNELS.authChanged, event);
    },
    volumes: new VolumeStore(userData),
    ...(probe === null ? {} : { onSecret: (kind, value) => probe.ledger.add(kind, value) }),
  });
  const record = probe === null ? undefined : (entry: Parameters<IpcLog['invoke']>[0]) => probe.log.invoke(entry);
  registerIpc(ipcMain, appContents, backend, record);

  // 3D モデルの保存先(詳細設計 §14.1.1・§14.10)。試験の口が有効なら偽の保存先を選べ、どの保存先も失敗の包みで包む。
  const storageDeps = { root: join(userData, 'model3d'), local: { powerMonitor } };
  const send = (channel: string, payload?: unknown): void => {
    probe?.log.event(channel, payload);
    appContents()?.send(channel, payload);
  };
  let storage: StorageProvider;
  let testStorage: { readonly faulty: Awaited<ReturnType<typeof createTestStorage>>; readonly clock: TestClock } | null = null;
  if (__SV_TEST_HOOKS__ && testOptions !== null) {
    const clock = new TestClock();
    const faulty = await createTestStorage(testOptions, settings.storage, (setting, now) => createStorage(setting, { ...storageDeps, now }), clock);
    testStorage = { faulty, clock };
    storage = faulty;
  } else {
    storage = await createStorage(settings.storage, storageDeps);
  }
  const model3d = new Model3dBackend({ storage, sites: backend, send });

  // アプリの終了の確認(詳細設計 §14.8.4)。
  const closing = new AppCloseState();
  const appClose = (): void => {
    if (!closing.confirm()) throw new IvionError('invalidArgument');
    void model3d.dispose().finally(() => {
      if (!win.isDestroyed()) win.close();
    });
  };
  registerModel3dIpc(ipcMain, appContents, model3d, appClose, record);
  win.webContents.on('did-finish-load', () => closing.markLoaded());
  win.webContents.on('render-process-gone', () => {
    closing.markUnhealthy();
    void model3d.dispose();
  });
  win.on('unresponsive', () => closing.markUnhealthy());
  win.on('close', (event) => {
    if (closing.onClose() === 'request') {
      event.preventDefault();
      send(APP_CLOSE_CHANNELS.closeRequested);
      return;
    }
    void model3d.dispose();
  });

  if (__SV_TEST_HOOKS__ && probe !== null && testStorage !== null) {
    const readRenderer = async (): Promise<unknown> => (await appContents()?.executeJavaScript(RENDERER_BUDGET_EXPRESSION)) ?? null;
    const readVolume = async (): Promise<unknown> => (await appContents()?.executeJavaScript(RENDERER_VOLUME_EXPRESSION)) ?? null;
    const storageHooks = { faulty: testStorage.faulty, model3d, clock: testStorage.clock, graceMs: testOptions?.storageGraceMs ?? null };
    installTestHooks(globalThis, createTestHooks({ backend, guard, allowlist, opened, ...probe, readRenderer, readVolume, storage: storageHooks }));
  }

  app.on('window-all-closed', () => app.quit());
  // 終了の前に仕事を止めて索引と台帳を書き切る(詳細設計 §8.1)。
  let quitting = false;
  app.on('before-quit', (event) => {
    if (quitting) return;
    quitting = true;
    event.preventDefault();
    void cache
      .close()
      .catch(() => safeLog('cacheIndexWriteFailed'))
      .finally(() => app.quit());
  });
  app.on('second-instance', () => {
    if (win.isMinimized()) win.restore();
    win.focus();
  });
  win.once('ready-to-show', () => {
    if (!win.isDestroyed()) win.show();
  });
  await win.loadURL(`${APP_BASE_URL}index.html`).catch(() => safeLog('windowLoadFailed'));
}
