// main/node-locator.ts NodeLocator(詳細設計 §4.29・§4.31・§3.15・§3.14。test-unit/app-edit-process.yml の UT-582〜UT-584、app-package.yml の UT-698・UT-699・UT-W213)。
// 環境変数・在るファイルの集合・platform を差し替え、--version の起こし方は呼ばれたパスを記録して偽の出力を返す偽物にする。
import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NodeLocator, VERSION_TIMEOUT_MS, type ChildLike, type SpawnLike } from '../../src/main/node-locator.ts';
import { ReaderHost } from '../../src/main/reader-host.ts';
import { FakeUtility } from './fake-electron.ts';

afterEach(() => vi.useRealTimers());

class FakeStream extends EventEmitter {
  setEncoding(): this {
    return this;
  }
}

class VersionChild extends EventEmitter implements ChildLike {
  readonly pid = 900;
  readonly stdin = null;
  readonly stdout = new FakeStream();
  readonly stderr = null;
  readonly kill = vi.fn((_signal?: NodeJS.Signals) => true);
  /** 出力して閉じる。 */
  answer(text: string): void {
    this.stdout.emit('data', text);
    this.emit('close', 0, null);
  }
}

type Reply = string | 'error' | 'hang';

function locator(options: {
  env: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  files: readonly string[];
  reply?: Reply | ((path: string) => Reply);
  appPath?: string;
  isPackaged?: boolean;
  resourcesPath?: string;
}) {
  const asked: string[] = [];
  const spawned: { command: string; args: readonly string[] }[] = [];
  const children: VersionChild[] = [];
  const spawn: SpawnLike = (command, args) => {
    spawned.push({ command, args });
    const child = new VersionChild();
    children.push(child);
    const reply = typeof options.reply === 'function' ? options.reply(command) : (options.reply ?? 'v22.18.0\n');
    queueMicrotask(() => {
      if (reply === 'error') child.emit('error', new Error('EACCES'));
      else if (reply !== 'hang') child.answer(reply);
    });
    return child;
  };
  const files = new Set(options.files);
  const node = new NodeLocator({
    env: options.env,
    platform: options.platform ?? 'linux',
    appPath: options.appPath ?? '/a/app',
    spawn,
    isFile: (p) => (asked.push(p), files.has(p)),
    isPackaged: options.isPackaged ?? false,
    resourcesPath: options.resourcesPath ?? '/r',
  });
  return { node, spawned, children, asked, paths: () => spawned.map((s) => s.command) };
}

const CLI = '/a/cli/dist/main.js';

describe('UT-582 Node の見つけ方: BUNDLE_EDITOR_NODE があればそれだけを見て(無ければ unlaunchable で PATH へ回らない)、無ければ PATH を順に(win32 は PATHEXT を付けて)探し、無ければ notFound', () => {
  it('UT-582 a〜e', async () => {
    // isPackaged は偽で、同梱の /r/node/node・/r/node/node.exe は在るファイルにする(見ないことを確かめる)。
    const BUNDLED = ['/r/node/node', '/r/node/node.exe'];
    const a = locator({ env: { BUNDLE_EDITOR_NODE: '/x/node', PATH: '/p1' }, files: [...BUNDLED, '/x/node', '/p1/node', CLI] });
    const b = locator({ env: { BUNDLE_EDITOR_NODE: '/x/none', PATH: '/p1' }, files: [...BUNDLED, '/p1/node', CLI] });
    const c = locator({ env: { PATH: '/p0:/p1:/p2' }, files: [...BUNDLED, '/p1/node', '/p2/node', CLI] });
    const d = locator({ env: { PATH: 'C:\\p0;C:\\p1', PATHEXT: '.COM;.EXE' }, platform: 'win32', files: [...BUNDLED, 'C:\\p1\\node.EXE', 'C:\\a\\cli\\dist\\main.js'], appPath: 'C:\\a\\app' });
    const e = locator({ env: { PATH: '/p0' }, files: [...BUNDLED, CLI] });
    expect(await a.node.locate()).toEqual({ status: { ok: true }, launch: { node: '/x/node', cliEntry: CLI } });
    expect(await b.node.status()).toEqual({ ok: false, reason: 'unlaunchable', path: '/x/none' });
    expect(await c.node.locate()).toEqual({ status: { ok: true }, launch: { node: '/p1/node', cliEntry: CLI } });
    expect(await d.node.locate()).toEqual({ status: { ok: true }, launch: { node: 'C:\\p1\\node.EXE', cliEntry: 'C:\\a\\cli\\dist\\main.js' } });
    expect(await e.node.status()).toEqual({ ok: false, reason: 'notFound' });
    expect([a, b, c, d, e].map((x) => x.paths())).toEqual([['/x/node'], [], ['/p1/node'], ['C:\\p1\\node.EXE'], []]);
    // which・where を起こさない(起こすのは見つけた Node の --version だけ)。
    for (const x of [a, b, c, d, e]) for (const s of x.spawned) expect(s.args).toEqual(['--version']);
    // 3. b・e の失敗の値は packaged のキーを持たない。
    expect('packaged' in (await b.node.status())).toBe(false);
    expect('packaged' in (await e.node.status())).toBe(false);
  });
});

describe('UT-583 Node の版は --version で確かめ、22.18 以上を使い、22.18 未満は tooOld、起こせない・読めない・5 秒の時間切れは unlaunchable', () => {
  const statusOf = async (reply: Reply) => locator({ env: { PATH: '/n' }, files: ['/n/node', CLI], reply }).node.status();

  it('UT-583 a〜e', async () => {
    expect(await statusOf('v22.18.0\n')).toEqual({ ok: true });
    for (const v of ['v22.19.0', 'v23.0.0', 'v100.1.2']) expect(await statusOf(`${v}\n`)).toEqual({ ok: true });
    for (const v of ['v22.17.99', 'v22.9.0', 'v21.99.0']) expect(await statusOf(`${v}\n`)).toMatchObject({ ok: false, reason: 'tooOld', version: v });
    for (const reply of ['hello', '', 'error'] as const) expect(await statusOf(reply)).toMatchObject({ ok: false, reason: 'unlaunchable' });
  });

  it('UT-583 f 応えなければ 5,000 ms で unlaunchable を返して子を kill する', async () => {
    vi.useFakeTimers();
    const l = locator({ env: { PATH: '/n' }, files: ['/n/node', CLI], reply: 'hang' });
    let result: unknown = null;
    void l.node.status().then((r) => (result = r));
    await vi.advanceTimersByTimeAsync(VERSION_TIMEOUT_MS - 1);
    expect(result).toBeNull();
    expect(l.children[0]!.kill).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(result).toMatchObject({ ok: false, reason: 'unlaunchable' });
    expect(l.children[0]!.kill).toHaveBeenCalledTimes(1);
  });
});

describe('UT-584 CLI の入口は app.getAppPath() の ../cli/dist/main.js で、無ければ unlaunchable。nodeStatus と ReaderHost.start は確かめの終わりを待ち、確かめは 1 度だけ', () => {
  /** 読み取りプロセスのホスト(偽の utilityProcess)で init の maskService を見る。 */
  const hostWith = (l: ReturnType<typeof locator>) => {
    const forks: FakeUtility[] = [];
    const host = new ReaderHost({
      fork: () => {
        const u = new FakeUtility('reader.mjs');
        forks.push(u);
        return u as never;
      },
      createChannel: () => ({ port1: {}, port2: {} }),
      sendPortToRenderer: () => undefined,
      onUnexpectedExit: () => undefined,
      removeWorkDirs: async () => undefined,
      maskService: () => l.node.launch(),
    });
    const initOf = () => forks[0]?.messages[0]?.message as { maskService?: unknown } | undefined;
    return { host, forks, initOf };
  };

  it('UT-584 a〜c 入口と init の maskService', async () => {
    const a = locator({ env: { PATH: '/n' }, files: ['/n/node', CLI] });
    const b = locator({ env: { PATH: '/n' }, files: ['/n/node'] });
    const c = locator({ env: { PATH: '/n' }, files: [CLI] });
    expect(await a.node.status()).toEqual({ ok: true });
    expect(await b.node.status()).toEqual({ ok: false, reason: 'unlaunchable', path: CLI });
    const results = [];
    for (const l of [a, b, c]) {
      const h = hostWith(l);
      await h.host.start();
      results.push(h.initOf()?.maskService);
    }
    expect(results).toEqual([{ node: '/n/node', cliEntry: CLI }, null, null]);
  });

  it('UT-584 d・e 応答の前は nodeStatus が解決せず読み取りプロセスを起こさない、--version は 1 回', async () => {
    const l = locator({ env: { PATH: '/n' }, files: ['/n/node', CLI], reply: 'hang' });
    const h = hostWith(l);
    let status: unknown = null;
    void l.node.status().then((s) => (status = s));
    const started = h.host.start();
    for (let i = 0; i < 10; i++) await Promise.resolve();
    expect(status).toBeNull();
    expect(h.forks).toHaveLength(0);
    l.children[0]!.answer('v22.18.0\n');
    expect(await started).toBe(1);
    expect(status).toEqual({ ok: true });
    expect(h.forks).toHaveLength(1);
    // e: 3 回呼んでも --version を起こすのは 1 回。
    await Promise.all([l.node.status(), l.node.status(), l.node.status()]);
    expect(l.spawned).toHaveLength(1);
  });
});

// ---- 配布物(同梱の Node の段。詳細設計 §4.31)----

const B = 'C:\\r\\node\\node.exe';
const P = 'C:\\p1\\node.EXE';
const WIN_CLI = 'C:\\a\\cli\\dist\\main.js';
const X = 'C:\\x\\node.exe';

/** UT-698 の配置(win32・resourcesPath C:\r・PATH C:\p1・PATHEXT .EXE・CLI の入口は在る)。versions はパスごとの --version の答え。 */
function winLocator(options: { isPackaged: boolean; files: readonly string[]; versions: Readonly<Record<string, Reply>>; env?: NodeJS.ProcessEnv; cli?: boolean }) {
  return locator({
    env: { PATH: 'C:\\p1', PATHEXT: '.EXE', ...options.env },
    platform: 'win32',
    files: [...options.files, ...(options.cli === false ? [] : [WIN_CLI])],
    appPath: 'C:\\a\\app',
    isPackaged: options.isPackaged,
    resourcesPath: 'C:\\r',
    reply: (path) => options.versions[path] ?? 'error',
  });
}

describe('UT-698 Node の見つけ方の 3 段: BUNDLE_EDITOR_NODE → パッケージのときだけ同梱の Node → PATH。同梱が在るのに使えなければ PATH へ回らず、無ければ PATH へ回る', () => {
  it('UT-698 a〜h', async () => {
    const pOk = { [P]: 'v22.18.0\n' };
    const a = winLocator({ isPackaged: true, files: [B, P], versions: { ...pOk, [B]: 'v22.23.4\n' } });
    const b = winLocator({ isPackaged: true, files: [B, P], versions: { ...pOk, [B]: 'v22.17.0\n' } });
    const c = winLocator({ isPackaged: true, files: [B, P], versions: { ...pOk, [B]: 'error' } });
    const d = winLocator({ isPackaged: true, files: [P], versions: pOk });
    const e = winLocator({ isPackaged: true, files: [B, P, X], versions: { ...pOk, [B]: 'v22.23.4\n', [X]: 'v22.18.0\n' }, env: { BUNDLE_EDITOR_NODE: X } });
    const f = winLocator({ isPackaged: false, files: [B, P], versions: { ...pOk, [B]: 'v22.23.4\n' } });
    const g = winLocator({ isPackaged: true, files: [], versions: {} });
    const h = locator({ env: { PATH: '/p1' }, platform: 'linux', files: ['/r/node/node', CLI], isPackaged: true, resourcesPath: '/r', appPath: '/a/app' });
    // 1. 結果。
    expect(await a.node.locate()).toEqual({ status: { ok: true }, launch: { node: B, cliEntry: WIN_CLI } });
    expect(await b.node.status()).toMatchObject({ ok: false, reason: 'tooOld', path: B });
    expect(await c.node.status()).toMatchObject({ ok: false, reason: 'unlaunchable', path: B });
    expect(await d.node.locate()).toEqual({ status: { ok: true }, launch: { node: P, cliEntry: WIN_CLI } });
    expect(await e.node.locate()).toEqual({ status: { ok: true }, launch: { node: X, cliEntry: WIN_CLI } });
    expect(await f.node.locate()).toEqual({ status: { ok: true }, launch: { node: P, cliEntry: WIN_CLI } });
    expect(await g.node.status()).toMatchObject({ ok: false, reason: 'notFound' });
    expect(await h.node.locate()).toEqual({ status: { ok: true }, launch: { node: '/r/node/node', cliEntry: CLI } });
    // 2. --version を起こしたパスの列。
    expect([a, b, c, d, e, f, g, h].map((x) => x.paths())).toEqual([[B], [B], [B], [P], [X], [P], [], ['/r/node/node']]);
    // 3. f は B の有無を問わない。
    expect(f.asked).not.toContain(B);
  });
});

describe('UT-699 失敗の NodeStatus には isPackaged が真のときだけ packaged: true を付け、偽ならそのキーを持たない', () => {
  it('UT-699 a〜d', async () => {
    const cases = (isPackaged: boolean) => [
      winLocator({ isPackaged, files: [], versions: {} }),
      winLocator({ isPackaged, files: [P], versions: { [P]: 'v22.17.0\n' } }),
      winLocator({ isPackaged, files: [P], versions: { [P]: 'v22.18.0\n' }, cli: false }),
      winLocator({ isPackaged, files: [P], versions: { [P]: 'v22.18.0\n' } }),
    ];
    const packed = await Promise.all(cases(true).map((x) => x.node.status()));
    const source = await Promise.all(cases(false).map((x) => x.node.status()));
    expect(source.slice(0, 3)).toEqual([
      { ok: false, reason: 'notFound' },
      { ok: false, reason: 'tooOld', version: 'v22.17.0', path: P },
      { ok: false, reason: 'unlaunchable', path: WIN_CLI },
    ]);
    for (const s of source.slice(0, 3)) expect('packaged' in s).toBe(false);
    expect(packed.slice(0, 3)).toEqual(source.slice(0, 3).map((s) => ({ ...s, packaged: true })));
    expect(packed[3]).toEqual({ ok: true });
    expect(source[3]).toEqual({ ok: true });
  });
});

describe('UT-W213 同梱の段の残りの枝: 同梱のパスがフォルダなら無いものとして PATH へ回り、空の BUNDLE_EDITOR_NODE は無いものとして同梱を見る', () => {
  it('UT-W213 a・b', async () => {
    // a. B はフォルダ(在るファイルの集合に入れない)。
    const a = winLocator({ isPackaged: true, files: [P], versions: { [P]: 'v22.18.0\n' } });
    const b = winLocator({ isPackaged: true, files: [B, P], versions: { [B]: 'v22.23.4\n', [P]: 'v22.18.0\n' }, env: { BUNDLE_EDITOR_NODE: '' } });
    expect(await a.node.locate()).toEqual({ status: { ok: true }, launch: { node: P, cliEntry: WIN_CLI } });
    expect(await b.node.locate()).toEqual({ status: { ok: true }, launch: { node: B, cliEntry: WIN_CLI } });
    expect(a.paths()).toEqual([P]);
    expect(b.paths()).toEqual([B]);
    expect(a.asked).toContain(B);
  });
});
