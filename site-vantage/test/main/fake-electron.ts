// electron の偽物(単体試験の framework)。Electron は起こさない。各口は実物の型の部分集合に限り、実物に無いメソッドを持たせない。
import { EventEmitter } from 'node:events';
import type { App, BrowserWindowConstructorOptions, IpcMain, IpcMainInvokeEvent, IpcRenderer, Shell, WebContents } from 'electron';
import { vi } from 'vitest';
import type { FetchFn } from '../../src/main/ivion-client.ts';
import type { SafeStorageLike } from '../../src/main/token-store.ts';

const ENC_HEADER = 'ENC:';

/** 実物と同じく、暗号文でない入力の復号は投げる。平文が暗号文に残らないよう逆順にする。 */
export function fakeSafeStorage(over: Partial<SafeStorageLike> = {}): SafeStorageLike {
  return {
    isEncryptionAvailable: () => true,
    encryptString: (t: string) => Buffer.from(ENC_HEADER + [...t].reverse().join('')),
    decryptString: (b: Buffer) => {
      const text = b.toString();
      if (!text.startsWith(ENC_HEADER)) throw new Error('Error while decrypting the ciphertext');
      return [...text.slice(ENC_HEADER.length)].reverse().join('');
    },
    ...over,
  };
}

type InvokeHandler = (event: IpcMainInvokeEvent, ...args: unknown[]) => Promise<unknown>;

export function fakeIpcMain(): { readonly ipcMain: Pick<IpcMain, 'handle'>; readonly routes: Map<string, InvokeHandler> } {
  const routes = new Map<string, InvokeHandler>();
  const ipcMain: Pick<IpcMain, 'handle'> = { handle: (channel, listener) => void routes.set(channel, listener as InvokeHandler) };
  return { ipcMain, routes };
}

export type FakeIpcRenderer = Pick<IpcRenderer, 'invoke' | 'on' | 'removeListener'>;

/** 購読は実物と同じ EventEmitter の振る舞いにする。emit は試験が送る側。 */
export function fakeIpcRenderer(): { readonly ipcRenderer: FakeIpcRenderer; readonly invoke: ReturnType<typeof vi.fn>; readonly emitter: EventEmitter } {
  const emitter = new EventEmitter();
  const invoke = vi.fn(async (..._args: unknown[]): Promise<unknown> => 'result');
  const ipcRenderer: FakeIpcRenderer = {
    invoke,
    on(channel, listener) {
      emitter.on(channel, listener);
      return this as IpcRenderer;
    },
    removeListener(channel, listener) {
      emitter.removeListener(channel, listener);
      return this as IpcRenderer;
    },
  };
  return { ipcRenderer, invoke, emitter };
}

export interface FakeMainOptions {
  readonly userData: string;
  readonly fetch: FetchFn;
  readonly isPackaged?: boolean;
  readonly languages?: readonly string[];
  readonly storage?: SafeStorageLike;
}

type WebRequestListener = (details: { readonly url: string }, callback: (response: { cancel: boolean }) => void) => void;

function fakeSession(fetch: FetchFn) {
  const listeners: WebRequestListener[] = [];
  return {
    listeners,
    session: {
      webRequest: {
        onBeforeRequest: (_filter: unknown, listener: WebRequestListener) => void listeners.push(listener),
        onBeforeSendHeaders: vi.fn(),
      },
      protocol: { handle: vi.fn() },
      setPermissionRequestHandler: vi.fn(),
      setPermissionCheckHandler: vi.fn(),
      setSpellCheckerDictionaryDownloadURL: vi.fn(),
      fetch,
      resolveHost: async () => ({ endpoints: [{ address: '8.8.8.8' }] }),
    },
  };
}

/** main.ts が electron から読むものだけを持つ偽物。足りないものを呼べば落ちるので、配線の変化に気づける。 */
export function fakeMainElectron(options: FakeMainOptions) {
  const paths = new Map([['userData', options.userData]]);
  const appEvents = new EventEmitter();
  const { ipcMain, routes } = fakeIpcMain();
  const defaultSession = fakeSession(options.fetch);
  const ivionSession = fakeSession(options.fetch);
  const windowOptions: BrowserWindowConstructorOptions[] = [];
  let contents: WebContents | null = null;
  let appWin: BrowserWindow | null = null;
  const powerEvents = new EventEmitter();
  const powerMonitor = {
    on: (name: string, listener: (...args: unknown[]) => void) => powerEvents.on(name, listener),
    removeListener: (name: string, listener: (...args: unknown[]) => void) => powerEvents.removeListener(name, listener),
  };
  let started!: () => void;
  const startedPromise = new Promise<void>((resolve) => (started = resolve));

  const app = {
    isPackaged: options.isPackaged === true,
    setName: vi.fn(),
    setPath: vi.fn((name: string, path: string) => void paths.set(name, path)),
    getPath: (name: string) => paths.get(name) as string,
    requestSingleInstanceLock: vi.fn(() => true),
    quit: vi.fn(),
    exit: vi.fn(),
    whenReady: () => Promise.resolve(),
    on: (name: string, listener: (...args: unknown[]) => void) => appEvents.on(name, listener),
    getPreferredSystemLanguages: () => [...(options.languages ?? ['ja-JP'])],
    commandLine: { appendSwitch: vi.fn() },
  } satisfies Partial<Record<keyof App, unknown>>;
  const shell = { openExternal: vi.fn(async () => undefined) } satisfies Partial<Record<keyof Shell, unknown>>;

  class BrowserWindow {
    /** webContents の事象(did-finish-load・render-process-gone)。試験が emit する。 */
    readonly contentsEvents = new EventEmitter();
    /** ウィンドウの事象(close・unresponsive)。 */
    readonly events = new EventEmitter();
    readonly webContents = {
      mainFrame: { url: 'app://site-vantage/index.html' },
      send: vi.fn(),
      executeJavaScript: vi.fn(async (_code: string): Promise<unknown> => null),
      on: (name: string, listener: (...args: unknown[]) => void) => this.contentsEvents.on(name, listener),
    } satisfies Partial<Record<keyof WebContents, unknown>>;
    constructor(o: BrowserWindowConstructorOptions) {
      windowOptions.push(o);
      contents = this.webContents as unknown as WebContents;
      appWin = this;
    }
    on = (name: string, listener: (...args: unknown[]) => void) => this.events.on(name, listener);
    /** 実物と同じく close の事象を出し、preventDefault されなければ閉じたことにする。 */
    close = vi.fn(() => {
      const event = { preventDefault: vi.fn() };
      this.events.emit('close', event);
      if (event.preventDefault.mock.calls.length === 0) this.closed = true;
      return event;
    });
    closed = false;
    isDestroyed = (): boolean => false;
    isMinimized = (): boolean => false;
    restore = vi.fn();
    focus = vi.fn();
    show = vi.fn();
    once = vi.fn();
    loadURL = async (): Promise<void> => started();
  }

  const module = {
    app,
    BrowserWindow,
    // 推論の部品の配布物の選択(詳細設計 §15.5.3)。試験では開かない。
    dialog: { showOpenDialog: vi.fn(async () => ({ canceled: true, filePaths: [] })) },
    Menu: { setApplicationMenu: vi.fn() },
    ipcMain,
    nativeTheme: { shouldUseDarkColors: false },
    powerMonitor,
    protocol: { registerSchemesAsPrivileged: vi.fn() },
    safeStorage: options.storage ?? fakeSafeStorage(),
    session: { defaultSession: defaultSession.session, fromPartition: vi.fn((_name: string) => ivionSession.session) },
    shell,
  };
  /** 信頼できる送り手として IPC を呼ぶ。 */
  const invoke = (channel: string, ...args: unknown[]): Promise<unknown> => {
    const c = contents as unknown as { mainFrame: unknown };
    const route = routes.get(channel);
    if (route === undefined) throw new Error(`未登録のチャネル ${channel}`);
    return route({ sender: c, senderFrame: c.mainFrame } as unknown as IpcMainInvokeEvent, ...args);
  };
  /** アプリのウィンドウの webContents(作る前は null)。 */
  const webContents = () => contents as unknown as BrowserWindow['webContents'] | null;
  /** アプリのウィンドウ(作る前は null)。 */
  const appWindow = () => appWin;
  return { module, app, shell, invoke, webContents, appWindow, windowOptions, defaultListeners: defaultSession.listeners, ivionListeners: ivionSession.listeners, started: startedPromise };
}

/** main.ts を実物のまま読み込み、ウィンドウの読み込みまで進める。ビルドの define は同名の global で与える。 */
export async function bootMain(options: FakeMainOptions & { readonly buildFlag: boolean }) {
  const fake = fakeMainElectron(options);
  vi.resetModules();
  vi.stubGlobal('__SV_TEST_HOOKS__', options.buildFlag);
  vi.doMock('electron', () => fake.module);
  await import('../../src/main/main.ts');
  await fake.started;
  vi.doUnmock('electron');
  return fake;
}
