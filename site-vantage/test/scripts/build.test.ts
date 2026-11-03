// scripts/build.ts(詳細設計 §1.6)。esbuild・ng・dist の削除を偽物にして引数と設定だけを見る(dist を触らない)。UT-332 は実物の esbuild を write: false で流す。
import { join } from 'node:path';
import type { BuildOptions } from 'esbuild';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fakes = vi.hoisted(() => ({ build: vi.fn(async () => ({})), spawnSync: vi.fn(() => ({ status: 0 })), rmSync: vi.fn() }));

vi.mock('esbuild', async (importOriginal) => ({ ...(await importOriginal<typeof import('esbuild')>()), build: fakes.build }));
vi.mock('node:child_process', async (importOriginal) => ({ ...(await importOriginal<typeof import('node:child_process')>()), spawnSync: fakes.spawnSync }));
vi.mock('node:fs', async (importOriginal) => ({ ...(await importOriginal<typeof import('node:fs')>()), rmSync: fakes.rmSync }));

const argv = process.argv;
beforeEach(() => {
  vi.resetModules();
  fakes.build.mockClear();
  fakes.spawnSync.mockClear();
  fakes.rmSync.mockClear();
});
afterEach(() => {
  process.argv = argv;
});

async function runBuild(args: readonly string[]): Promise<BuildOptions[]> {
  process.argv = ['node', 'scripts/build.ts', ...args];
  await import('../../scripts/build.ts');
  return (fakes.build.mock.calls as unknown as [BuildOptions][]).map((c) => c[0]);
}

describe('UT-330 --test-hooks を付けたビルドだけ __SV_TEST_HOOKS__ が真', () => {
  it.each([
    ['a なし', [], 'false'],
    ['b --production', ['--production'], 'false'],
    ['c --production --test-hooks', ['--production', '--test-hooks'], 'true'],
  ] as const)('%s', async (_label, args, expected) => {
    const options = await runBuild(args);
    expect(options.length).toBe(2);
    for (const o of options) expect(o.define?.['__SV_TEST_HOOKS__']).toBe(expected);
  });
});

describe('UT-331 esbuild は main と preload の 2 つで、external は electron だけ', () => {
  it('入口と external', async () => {
    const options = await runBuild([]);
    const entries = options.flatMap((o) => o.entryPoints as string[]).map((p) => p.replaceAll('\\', '/').replace(/^.*\/src\//, 'src/'));
    expect(entries).toEqual(['src/main/main.ts', 'src/preload/preload.ts']);
    for (const o of options) expect(o.external).toEqual(['electron']);
  });
});

describe('UT-332 --test-hooks なしの束に差し込み口の文字列が残らない', () => {
  const bundle = async (hooks: 'true' | 'false'): Promise<string> => {
    const { build: realBuild } = await vi.importActual<typeof import('esbuild')>('esbuild');
    const r = await realBuild({ entryPoints: [join(process.cwd(), 'src/main/main.ts')], bundle: true, write: false, external: ['electron'], define: { __SV_TEST_HOOKS__: hooks }, platform: 'node', target: 'node24', format: 'esm', logLevel: 'silent' });
    return r.outputFiles[0]!.text;
  };

  it('偽の束に無く、真の束にある', async () => {
    const off = await bundle('false');
    const on = await bundle('true');
    for (const word of ['__siteVantageTest', 'SITE_VANTAGE_TEST_']) {
      expect(off, word).not.toContain(word);
      expect(on, word).toContain(word);
    }
  });
});
