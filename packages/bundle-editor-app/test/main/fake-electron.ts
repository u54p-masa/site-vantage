// 偽の electron(試験用)。main/・preload が使う口だけを持ち、登録されたハンドラを取り出せるようにする。
import { EventEmitter } from 'node:events';
import { vi } from 'vitest';

export class FakeWebContents extends EventEmitter {
  windowOpenHandler: ((d: { url: string }) => { action: string }) | null = null;
  readonly sent: { channel: string; args: unknown[] }[] = [];
  readonly posted: { channel: string; message: unknown; transfer: unknown[] }[] = [];
  insertCSS = vi.fn(async (_css: string) => "key");
  setWindowOpenHandler(h: (d: { url: string }) => { action: string }): void {
    this.windowOpenHandler = h;
  }
  send(channel: string, ...args: unknown[]): void {
    this.sent.push({ channel, args });
  }
  postMessage(channel: string, message: unknown, transfer: unknown[] = []): void {
    this.posted.push({ channel, message, transfer });
  }
}

export class FakeBrowserWindow extends EventEmitter {
  static readonly created: FakeBrowserWindow[] = [];
  /** 作った時点を偽の electron の calls に 'BrowserWindow' として残す(createFakeElectron が差し込む)。 */
  static calls: string[] | null = null;
  readonly options: { webPreferences: Record<string, unknown> };
  readonly webContents = new FakeWebContents();
  destroyed = false;
  closeCalls = 0;
  constructor(options: { webPreferences: Record<string, unknown> }) {
    super();
    this.options = options;
    FakeBrowserWindow.created.push(this);
    FakeBrowserWindow.calls?.push('BrowserWindow');
  }
  isDestroyed(): boolean {
    return this.destroyed;
  }
  loadURL = vi.fn(async () => undefined);
  show = vi.fn();
  focus = vi.fn();
  restore = vi.fn();
  isMinimized = (): boolean => false;
  destroy(): void {
    this.destroyed = true;
  }
  close(): void {
    this.closeCalls++;
    const event = { defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
    this.emit('close', event);
    if (!event.defaultPrevented) this.destroyed = true;
  }
}

export interface FakeElectron {
  readonly calls: string[];
  readonly app: EventEmitter & { readonly isPackaged: boolean };
  readonly ready: { resolve: () => void };
  readonly module: Record<string, unknown>;
  readonly beforeRequest: { handler: ((d: { url: string }, cb: (r: { cancel: boolean }) => void) => void) | null };
  readonly permission: { request: ((c: unknown, p: string, cb: (ok: boolean) => void) => void) | null; check: ((...a: unknown[]) => boolean) | null };
  readonly ipcHandlers: Map<string, (...a: unknown[]) => unknown>;
  readonly forks: FakeUtility[];
}

/** utilityProcess の偽物。実物と同じく fork の直後は pid が無く、spawn() で pid が付いて 'spawn' を出し、exit の後は pid が消える。 */
export class FakeUtility extends EventEmitter {
  static nextPid = 40000;
  pid: number | undefined = undefined;
  /** spawn した後に付く pid(試験が先に知るため)。 */
  readonly spawnPid = FakeUtility.nextPid++;
  readonly messages: { message: unknown; transfer: unknown[] }[] = [];
  readonly killed = vi.fn(() => true);
  readonly modulePath: string;
  constructor(modulePath: string) {
    super();
    this.modulePath = modulePath;
  }
  postMessage(message: unknown, transfer: unknown[] = []): void {
    this.messages.push({ message, transfer });
  }
  kill(): boolean {
    return this.killed();
  }
  /** spawn させる(pid を付けて 'spawn' を出す)。 */
  spawn(): this {
    this.pid = this.spawnPid;
    this.emit('spawn');
    return this;
  }
  override emit(event: string | symbol, ...args: unknown[]): boolean {
    const r = super.emit(event, ...args);
    if (event === 'exit') this.pid = undefined;
    return r;
  }
}

/** 偽の electron を作る。options.lock は requestSingleInstanceLock の値。 */
export function createFakeElectron(options: { lock?: boolean; isPackaged?: boolean } = {}): FakeElectron {
  const calls: string[] = [];
  let resolveReady!: () => void;
  const readyPromise = new Promise<void>((r) => (resolveReady = r));
  const app = Object.assign(new EventEmitter(), {
    isPackaged: options.isPackaged ?? false,
    getAppPath: vi.fn(() => '/fake/app'),
    getVersion: vi.fn(() => '0.1.0'),
    setName: vi.fn((n: string) => calls.push(`setName:${n}`)),
    requestSingleInstanceLock: vi.fn(() => options.lock ?? true),
    quit: vi.fn(() => calls.push('quit')),
    exit: vi.fn((code: number) => calls.push(`exit:${code}`)),
    whenReady: vi.fn(() => {
      calls.push('whenReady');
      return readyPromise;
    }),
    commandLine: {
      appendSwitch: vi.fn((s: string, v?: string) => calls.push(v === undefined ? `appendSwitch:${s}` : `appendSwitch:${s}=${v}`)),
      appendArgument: vi.fn((a: string) => calls.push(`appendArgument:${a}`)),
    },
    configureHostResolver: vi.fn((o: unknown) => calls.push(`configureHostResolver:${JSON.stringify(o)}`)),
  });
  FakeBrowserWindow.calls = calls;
  const beforeRequest: FakeElectron['beforeRequest'] = { handler: null };
  const permission: FakeElectron['permission'] = { request: null, check: null };
  const ipcHandlers = new Map<string, (...a: unknown[]) => unknown>();
  const forks: FakeUtility[] = [];
  const module: Record<string, unknown> = {
    app,
    BrowserWindow: FakeBrowserWindow,
    Menu: { setApplicationMenu: vi.fn((m: unknown) => calls.push(`setApplicationMenu:${String(m)}`)) },
    protocol: { registerSchemesAsPrivileged: vi.fn((s: unknown) => calls.push(`registerSchemesAsPrivileged:${JSON.stringify(s)}`)) },
    session: {
      defaultSession: {
        webRequest: { onBeforeRequest: vi.fn((_f: unknown, h: FakeElectron['beforeRequest']['handler']) => (beforeRequest.handler = h)) },
        setPermissionRequestHandler: vi.fn((h: FakeElectron['permission']['request']) => (permission.request = h)),
        setPermissionCheckHandler: vi.fn((h: FakeElectron['permission']['check']) => (permission.check = h)),
        protocol: { handle: vi.fn() },
        setSpellCheckerDictionaryDownloadURL: vi.fn((u: string) => calls.push(`session:setSpellCheckerDictionaryDownloadURL:${u}`)),
        setSpellCheckerEnabled: vi.fn((b: boolean) => calls.push(`session:setSpellCheckerEnabled:${b}`)),
        setSpellCheckerLanguages: vi.fn((l: string[]) => calls.push(`session:setSpellCheckerLanguages:${JSON.stringify(l)}`)),
      },
    },
    ipcMain: {
      handle: vi.fn((ch: string, h: (...a: unknown[]) => unknown) => ipcHandlers.set(ch, h)),
      on: vi.fn((ch: string, h: (...a: unknown[]) => unknown) => ipcHandlers.set(`on:${ch}`, h)),
    },
    utilityProcess: {
      fork: vi.fn((path: string) => {
        const u = new FakeUtility(path);
        forks.push(u);
        // 実物と同じく spawn は fork から戻った後に起きる。
        queueMicrotask(() => u.spawn());
        return u;
      }),
    },
    MessageChannelMain: class {
      readonly port1 = { side: 1 };
      readonly port2 = { side: 2 };
    },
    dialog: {
      showOpenDialog: vi.fn(async () => ({ canceled: true, filePaths: [] })),
      showSaveDialog: vi.fn(async () => ({ canceled: true })),
      showMessageBox: vi.fn(async () => ({ response: 2 })),
    },
  };
  return { calls, app, ready: { resolve: resolveReady }, module, beforeRequest, permission, ipcHandlers, forks };
}
