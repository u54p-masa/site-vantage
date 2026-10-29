// main/test-hooks.ts(詳細設計 §5.18。test-unit/app-main.yml の UT-526・UT-527)。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NetworkGuard } from '../../src/main/network-guard.ts';
import { ReaderHost } from '../../src/main/reader-host.ts';
import { TEST_HOOKS_GLOBAL, createTestHooks, installTestHooks, type TestHooks } from '../../src/main/test-hooks.ts';
import { bootMain } from './boot.ts';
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
    const g = host.start();
    await host.commit(g);
    const child = forks[0]!;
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
    expect(removed).toEqual([child.pid]);
  });
});
