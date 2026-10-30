// main/node-locator.ts NodeLocator(詳細設計 §4.29・§3.15・§3.14。test-unit/app-edit-process.yml の UT-582〜UT-584)。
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

function locator(options: { env: NodeJS.ProcessEnv; platform?: NodeJS.Platform; files: readonly string[]; reply?: Reply; appPath?: string }) {
  const spawned: { command: string; args: readonly string[] }[] = [];
  const children: VersionChild[] = [];
  const spawn: SpawnLike = (command, args) => {
    spawned.push({ command, args });
    const child = new VersionChild();
    children.push(child);
    const reply = options.reply ?? 'v22.18.0\n';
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
    isFile: (p) => files.has(p),
  });
  return { node, spawned, children, paths: () => spawned.map((s) => s.command) };
}

const CLI = '/a/cli/dist/main.js';

describe('UT-582 Node の見つけ方: BUNDLE_EDITOR_NODE があればそれだけを見て(無ければ unlaunchable で PATH へ回らない)、無ければ PATH を順に(win32 は PATHEXT を付けて)探し、無ければ notFound', () => {
  it('UT-582 a〜e', async () => {
    const a = locator({ env: { BUNDLE_EDITOR_NODE: '/x/node', PATH: '/p1' }, files: ['/x/node', '/p1/node', CLI] });
    const b = locator({ env: { BUNDLE_EDITOR_NODE: '/x/none', PATH: '/p1' }, files: ['/p1/node', CLI] });
    const c = locator({ env: { PATH: '/p0:/p1:/p2' }, files: ['/p1/node', '/p2/node', CLI] });
    const d = locator({ env: { PATH: 'C:\\p0;C:\\p1', PATHEXT: '.COM;.EXE' }, platform: 'win32', files: ['C:\\p1\\node.EXE', 'C:\\a\\cli\\dist\\main.js'], appPath: 'C:\\a\\app' });
    const e = locator({ env: { PATH: '/p0' }, files: [CLI] });
    expect(await a.node.locate()).toEqual({ status: { ok: true }, launch: { node: '/x/node', cliEntry: CLI } });
    expect(await b.node.status()).toEqual({ ok: false, reason: 'unlaunchable', path: '/x/none' });
    expect(await c.node.locate()).toEqual({ status: { ok: true }, launch: { node: '/p1/node', cliEntry: CLI } });
    expect(await d.node.locate()).toEqual({ status: { ok: true }, launch: { node: 'C:\\p1\\node.EXE', cliEntry: 'C:\\a\\cli\\dist\\main.js' } });
    expect(await e.node.status()).toEqual({ ok: false, reason: 'notFound' });
    expect([a, b, c, d, e].map((x) => x.paths())).toEqual([['/x/node'], [], ['/p1/node'], ['C:\\p1\\node.EXE'], []]);
    // which・where を起こさない(起こすのは見つけた Node の --version だけ)。
    for (const x of [a, b, c, d, e]) for (const s of x.spawned) expect(s.args).toEqual(['--version']);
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
