// main/test-hooks.ts(詳細設計 §5.18・§5.27。test-unit/app-main.yml の UT-526・UT-527・UT-541、test-unit/app-edit-process.yml の UT-586)。
import { EventEmitter } from 'node:events';
import { promises as fsp } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ExportHost } from '../../src/main/export-host.ts';
import { NetworkGuard } from '../../src/main/network-guard.ts';
import type { ChildLike } from '../../src/main/node-locator.ts';
import { ReaderHost } from '../../src/main/reader-host.ts';
import { TEST_HOOKS_GLOBAL, createTestHooks, installTestHooks, workRootOf, type TestHooks } from '../../src/main/test-hooks.ts';
import { bootMain, tick } from './boot.ts';
import { FakeUtility } from './fake-electron.ts';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.doUnmock('electron');
  delete (globalThis as Record<string, unknown>)[TEST_HOOKS_GLOBAL];
});

const CASES: [string, boolean, string | undefined][] = [
  ['a', false, '1'],
  ['b', false, undefined],
  ['c', false, '0'],
  ['d', false, 'true'],
  ['e', true, '1'],
];

describe('UT-526 試験用の口と開発者ツールは app.isPackaged が偽で、かつ環境変数がちょうど 1 のときだけ有効にする', () => {
  it('UT-526 BUNDLE_EDITOR_TEST_HOOKS', async () => {
    const enabled: string[] = [];
    for (const [label, isPackaged, value] of CASES) {
      delete (globalThis as Record<string, unknown>)[TEST_HOOKS_GLOBAL];
      await bootMain({ isPackaged, env: { BUNDLE_EDITOR_TEST_HOOKS: value, BUNDLE_EDITOR_DEVTOOLS: undefined } });
      if (TEST_HOOKS_GLOBAL in globalThis) enabled.push(label);
      vi.unstubAllEnvs();
    }
    expect(enabled).toEqual(['a']);
  });

  it('UT-526 BUNDLE_EDITOR_DEVTOOLS', async () => {
    const enabled: string[] = [];
    for (const [label, isPackaged, value] of CASES) {
      const { fake, window } = await bootMain({ isPackaged, env: { BUNDLE_EDITOR_DEVTOOLS: value, BUNDLE_EDITOR_TEST_HOOKS: undefined } });
      let passed = false;
      fake.beforeRequest.handler!({ url: 'devtools://devtools/bundled/x' }, (r) => (passed = !r.cancel));
      if (window!.options.webPreferences['devTools'] === true && passed) enabled.push(label);
      vi.unstubAllEnvs();
    }
    expect(enabled).toEqual(['a']);
  });
});

describe('UT-527 試験用の口は取り消した要求(数と最後の 20 件)と読み取りプロセス(世代・pid・作業領域)を読め、今の読み取りプロセスを kill できる', () => {
  it('UT-527 口で読み、kill する', async () => {
    const guard = new NetworkGuard();
    for (const u of ['https://a/', 'https://b/', 'https://c/']) guard.handle({ url: u }, () => undefined);
    const forks: FakeUtility[] = [];
    const exited: number[] = [];
    const removed: number[] = [];
    const host = new ReaderHost({
      fork: () => {
        const u = new FakeUtility('reader.mjs');
        forks.push(u);
        return u as never;
      },
      createChannel: () => ({ port1: {}, port2: {} }),
      sendPortToRenderer: () => undefined,
      onUnexpectedExit: (g) => exited.push(g),
      removeWorkDirs: async (pid) => {
        removed.push(pid);
      },
    });
    const g = await host.start();
    await host.commit(g);
    const child = forks[0]!.spawn();
    child.emit('message', { t: 'workDir', path: `/tmp/bundle-editor-app-${child.pid}-abc` });
    const target: Record<string, unknown> = {};
    installTestHooks(target, createTestHooks(guard, host));
    const hooks = target[TEST_HOOKS_GLOBAL] as TestHooks;
    expect(hooks.blocked()).toEqual({ count: 3, recent: ['https://a/', 'https://b/', 'https://c/'] });
    expect(hooks.readers()).toEqual([{ generation: 1, pid: child.pid, workDir: `/tmp/bundle-editor-app-${child.pid}-abc` }]);
    hooks.killReader();
    expect(child.killed).toHaveBeenCalled();
    child.emit('exit', 1);
    expect(exited).toEqual([1]);
    expect(removed).toEqual([child.spawnPid]);
  });
});

describe('UT-541 一時作業領域の親フォルダは、試験用の口が有効なときだけ BUNDLE_EDITOR_TEST_WORK_ROOT を読み、作る先・異常終了の後始末・前回の残りの掃除が同じものを見る', () => {
  it('UT-541 a workRootOf', () => {
    const env = (v: string | undefined): NodeJS.ProcessEnv => (v === undefined ? {} : { BUNDLE_EDITOR_TEST_WORK_ROOT: v });
    expect([
      workRootOf(true, env('/w'), '/tmp'),
      workRootOf(true, env(undefined), '/tmp'),
      workRootOf(true, env(''), '/tmp'),
      workRootOf(false, env('/w'), '/tmp'),
    ]).toEqual(['/w', '/tmp', '/tmp', '/tmp']);
  });

  it('UT-541 b〜d main.ts の配線', async () => {
    const root = await fsp.mkdtemp(join(tmpdir(), 'be-app-workroot-'));
    try {
      const cases: [string, boolean, string | undefined][] = [
        ['b', false, '1'],
        ['c', false, undefined],
        ['d', true, '1'],
      ];
      const seen: Record<string, { clean: unknown; init: unknown }> = {};
      for (const [label, isPackaged, hooks] of cases) {
        delete (globalThis as Record<string, unknown>)[TEST_HOOKS_GLOBAL];
        const { fake, window } = await bootMain({ isPackaged, env: { BUNDLE_EDITOR_TEST_HOOKS: hooks, BUNDLE_EDITOR_TEST_WORK_ROOT: root } });
        const stale = (await import('../../src/main/stale-work-dirs.ts')) as unknown as { cleanStaleWorkDirs: { mock: { calls: unknown[][] } } };
        const start = fake.ipcHandlers.get('be:reader:start')!;
        await start({ sender: window!.webContents, senderFrame: { url: 'app://bundle-editor/index.html' } });
        seen[label] = { clean: stale.cleanStaleWorkDirs.mock.calls.map((c) => c[0]), init: fake.forks[0]!.messages[0]!.message };
        if (label === 'b') {
          // b: 異常終了の後始末もその親フォルダの下を消す。
          await tick();
          const child = fake.forks[0]!;
          const commit = fake.ipcHandlers.get('be:reader:commit')!;
          await commit({ sender: window!.webContents, senderFrame: { url: 'app://bundle-editor/index.html' } }, 1);
          const dir = join(root, `bundle-editor-app-${child.spawnPid}-x`);
          await fsp.mkdir(dir);
          const hooksApi = (globalThis as Record<string, unknown>)[TEST_HOOKS_GLOBAL] as TestHooks;
          expect(hooksApi.readers()).toEqual([{ generation: 1, pid: child.spawnPid, workDir: null }]);
          expect(hooksApi.killReader()).toBe(true);
          child.emit('exit', 1);
          for (let i = 0; i < 20 && (await fsp.stat(dir).then(() => true, () => false)); i++) await tick();
          expect(await fsp.stat(dir).then(() => true, () => false)).toBe(false);
        }
        vi.unstubAllEnvs();
      }
      // init は Node の確かめの結果(maskService)も載せる(boot は BUNDLE_EDITOR_NODE に無いパスを指すので null。詳細設計 §3.15)。
      expect(seen).toEqual({
        b: { clean: [root], init: { t: 'init', workRoot: root, maskService: null } },
        c: { clean: [tmpdir()], init: { t: 'init', workRoot: tmpdir(), maskService: null } },
        d: { clean: [tmpdir()], init: { t: 'init', workRoot: tmpdir(), maskService: null } },
      });
    } finally {
      await fsp.rm(root, { recursive: true, force: true });
    }
  });
});

class FakeStream extends EventEmitter {
  setEncoding(): this {
    return this;
  }
}

/** 書き出しの CLI の偽物(pid 700)。 */
class FakeExportChild extends EventEmitter implements ChildLike {
  readonly pid = 700;
  readonly kill = vi.fn((_signal?: NodeJS.Signals) => true);
  readonly stdin = { write: () => true, end: () => undefined, on: () => this.stdin };
  readonly stdout = new FakeStream();
  readonly stderr = new FakeStream();
}

describe('UT-586 試験用の口は書き出しの CLI の pid と kill、マスクのヘルパーの pid と kill、最後の result の行の最大 RSS を読める', () => {
  it('UT-586 a〜d', async () => {
    const children: FakeExportChild[] = [];
    const events: { kind: string }[] = [];
    const cleanups: number[] = [];
    const exporter = new ExportHost({
      locate: async () => ({ status: { ok: true }, launch: { node: '/n/node', cliEntry: '/c/main.js' } }),
      spawn: () => {
        const c = new FakeExportChild();
        children.push(c);
        return c;
      },
      send: (e) => events.push(e),
      cleanup: (t) => void cleanups.push(t.pid),
      tmpDir: tmpdir(),
    });
    // 偽の読み取りプロセスはヘルパーの pid 800 を返す。
    const forks: FakeUtility[] = [];
    const host = new ReaderHost({
      fork: () => {
        const u = new FakeUtility('reader.mjs');
        u.postMessage = (message: unknown) => {
          u.messages.push({ message, transfer: [] });
          const m = message as { t: string; requestId?: number };
          if (m.t === 'maskServicePid') queueMicrotask(() => u.emit('message', { t: 'maskServicePid', requestId: m.requestId, pid: 800 }));
        };
        forks.push(u);
        return u as never;
      },
      createChannel: () => ({ port1: {}, port2: {} }),
      sendPortToRenderer: () => undefined,
      onUnexpectedExit: () => undefined,
      removeWorkDirs: async () => undefined,
    });
    await host.commit(await host.start());
    const target: Record<string, unknown> = {};
    installTestHooks(target, createTestHooks(new NetworkGuard(), host, exporter));
    const hooks = target[TEST_HOOKS_GLOBAL] as TestHooks;

    // d: 書き出しの無いとき。
    expect(hooks.exportPid()).toBeNull();
    expect(() => hooks.killExport()).not.toThrow();
    expect(hooks.lastExportMaxRss()).toBeNull();

    // a: 書き出しを起こした後。
    await exporter.start({ input: '/d/in.bundle', project: '/d/in.mask.json', output: '/o/out.bundle', force: false });
    expect(hooks.exportPid()).toBe(700);
    hooks.killExport();
    expect(children[0]!.kill).toHaveBeenCalledTimes(1);
    children[0]!.emit('close', null, 'SIGKILL');
    for (let i = 0; i < 10; i++) await Promise.resolve();
    expect(cleanups).toEqual([700]);
    expect(events.at(-1)).toEqual({ kind: 'failed', code: 'EXPORT_PROCESS_EXITED', params: {} });

    // b: ヘルパーの pid と kill は読み取りプロセスに頼む。
    expect(await hooks.maskServicePid()).toBe(800);
    expect(hooks.killMaskService()).toBe(true);
    expect(forks[0]!.messages.map((m) => (m.message as { t: string }).t)).toEqual(['init', 'maskServicePid', 'killMaskService']);

    // c: result の行の最大 RSS。
    await exporter.start({ input: '/d/in.bundle', project: '/d/in.mask.json', output: '/o/out.bundle', force: false });
    children[1]!.stderr.emit('data', `${JSON.stringify({ t: 'result', maxRssBytes: 123456789, elapsedMs: 1 })}\n`);
    children[1]!.emit('close', 0, null);
    expect(hooks.lastExportMaxRss()).toBe(123456789);
  });
});
