// scripts/build.ts(詳細設計 §1.6)。esbuild・ng・dist の削除を偽物にして引数と設定だけを見る(dist を触らない)。UT-332 は実物の esbuild を write: false で流す。
import { join } from 'node:path';
import type { BuildOptions } from 'esbuild';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { readFileSync } from 'node:fs';
import { TEST_HOOK_STRINGS } from '../../scripts/package/verify.ts';

const fakes = vi.hoisted(() => ({ build: vi.fn(async () => ({})), spawnSync: vi.fn(() => ({ status: 0 })), rmSync: vi.fn(), copyFileSync: vi.fn(), mkdirSync: vi.fn() }));

vi.mock('esbuild', async (importOriginal) => ({ ...(await importOriginal<typeof import('esbuild')>()), build: fakes.build }));
vi.mock('node:child_process', async (importOriginal) => ({ ...(await importOriginal<typeof import('node:child_process')>()), spawnSync: fakes.spawnSync }));
vi.mock('node:fs', async (importOriginal) => ({ ...(await importOriginal<typeof import('node:fs')>()), rmSync: fakes.rmSync, copyFileSync: fakes.copyFileSync, mkdirSync: fakes.mkdirSync }));

const argv = process.argv;
beforeEach(() => {
  vi.resetModules();
  fakes.build.mockClear();
  fakes.spawnSync.mockClear();
  fakes.rmSync.mockClear();
  fakes.copyFileSync.mockClear();
  fakes.mkdirSync.mockClear();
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
    expect(options.length).toBe(7);
    for (const o of options) expect(o.define?.['__SV_TEST_HOOKS__']).toBe(expected);
  });
});

describe('UT-331 esbuild は main・preload・パノラマの worker(とプレートのデータベースの worker)で、external は electron だけ', () => {
  it('入口と external', async () => {
    const options = await runBuild([]);
    const rel = (p: string): string => p.replaceAll('\\', '/').replace(/^.*\/(src|dist)\//, '$1/');
    const entries = options.flatMap((o) => o.entryPoints as string[]).map(rel);
    expect(entries.slice(0, 3)).toEqual(['src/main/main.ts', 'src/preload/preload.ts', 'src/main/ai/pano-worker.ts']);
    expect(options.slice(0, 3).map((o) => rel(o.outfile as string))).toEqual(['dist/main/main.mjs', 'dist/preload/preload.cjs', 'dist/main/pano-worker.mjs']);
    expect(options[2]).toMatchObject({ platform: 'node', format: 'esm' });
    // プレートのデータベースの worker だけは node:sqlite も外す(UT-1951)。
    for (const o of options.slice(0, 3)) expect(o.external).toEqual(['electron']);
  });
});

describe('UT-1951 ビルドは plate-db-worker の入口を作り、node:sqlite を束ねない', () => {
  it('入口と external', async () => {
    const options = await runBuild([]);
    const rel = (p: string): string => p.replaceAll('\\', '/').replace(/^.*\/(src|dist)\//, '$1/');
    const worker = options.find((o) => rel(o.outfile as string) === 'dist/main/plate-db-worker.mjs');
    expect(worker).toBeDefined();
    expect((worker!.entryPoints as string[]).map(rel)).toEqual(['src/main/plates/plate-db-worker.ts']);
    expect(worker).toMatchObject({ platform: 'node', format: 'esm', bundle: true });
    expect(worker!.external).toEqual(['electron', 'node:sqlite']);
  });

  it('束に sqlite の実装が入らず、node:sqlite の import が残る', async () => {
    const { build: realBuild } = await vi.importActual<typeof import('esbuild')>('esbuild');
    const r = await realBuild({ entryPoints: [join(process.cwd(), 'src/main/plates/plate-db-worker.ts')], bundle: true, write: false, external: ['electron', 'node:sqlite'], platform: 'node', target: 'node24', format: 'esm', logLevel: 'silent' });
    const text = r.outputFiles[0]!.text;
    expect(text).toMatch(/from "node:sqlite"/);
    expect(text).toContain('handleDbMessage');
    // SQLite の本体(C の実装や wasm)は束に入らない。
    expect(text).not.toMatch(/sqlite3_|\.wasm/);
    expect(text.length).toBeLessThan(200_000);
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

describe('UT-374 --test-hooks のときだけ ng build に testHooks の構成を足し、レンダラの define を真にする', () => {
  const ngConfiguration = (): string => {
    // 1 つめの spawnSync は CLI のビルド(UT-9464)。ng build はその後。
    const args = (fakes.spawnSync.mock.calls as unknown as [string, string[]][]).find(([, a]) => a[0] === 'ng')![1];
    return args[args.indexOf('--configuration') + 1]!;
  };

  it.each([
    ['a なし', [], 'development'],
    ['b --production', ['--production'], 'production'],
    ['c --production --test-hooks', ['--production', '--test-hooks'], 'production,testHooks'],
    ['d --test-hooks', ['--test-hooks'], 'development,testHooks'],
  ] as const)('%s', async (_label, args, expected) => {
    await runBuild(args);
    expect(ngConfiguration()).toBe(expected);
  });

  it('angular.json の既定は偽で、testHooks の構成だけが真', () => {
    const build = (JSON.parse(readFileSync(join(process.cwd(), 'angular.json'), 'utf8')) as { projects: { renderer: { architect: { build: { options: { define: Record<string, string> }; configurations: Record<string, { define?: Record<string, string> }> } } } } }).projects.renderer.architect.build;
    expect(build.options.define).toEqual({ __SV_TEST_HOOKS__: 'false' });
    expect(build.configurations['testHooks']?.define).toEqual({ __SV_TEST_HOOKS__: 'true' });
    for (const [name, c] of Object.entries(build.configurations)) if (name !== 'testHooks') expect(c.define, name).toBeUndefined();
  });

  it('偽の main の束に verify が名指しする文字列が 1 つも無い', async () => {
    const { build: realBuild } = await vi.importActual<typeof import('esbuild')>('esbuild');
    const r = await realBuild({ entryPoints: [join(process.cwd(), 'src/main/main.ts')], bundle: true, write: false, external: ['electron'], define: { __SV_TEST_HOOKS__: 'false' }, platform: 'node', target: 'node24', format: 'esm', logLevel: 'silent' });
    const text = r.outputFiles[0]!.text;
    for (const word of TEST_HOOK_STRINGS) expect(text, word).not.toContain(word);
  });
});

describe('UT-1325 --test-hooks なしの束に偽の保存先と失敗の包みが入らない', () => {
  const bundle = async (hooks: 'true' | 'false'): Promise<string> => {
    const { build: realBuild } = await vi.importActual<typeof import('esbuild')>('esbuild');
    const r = await realBuild({ entryPoints: [join(process.cwd(), 'src/main/main.ts')], bundle: true, write: false, external: ['electron'], define: { __SV_TEST_HOOKS__: hooks }, platform: 'node', target: 'node24', format: 'esm', logLevel: 'silent' });
    return r.outputFiles[0]!.text;
  };

  it('偽の束に無く、真の束にある', async () => {
    const off = await bundle('false');
    const on = await bundle('true');
    for (const word of ['MemoryStorageProvider', 'FaultyStorage', 'storageFault', 'SITE_VANTAGE_TEST_STORAGE', 'memory-storage', 'faulty-storage']) {
      expect(off, word).not.toContain(word);
      expect(on, word).toContain(word);
    }
    // 本番の保存先は両方の束にある。
    for (const word of ['LocalStorageProvider', 'Model3dBackend']) expect(off, word).toContain(word);
  });
});

describe('UT-9337 ビルドは読み取りプロセスと重なりの整理・上面図の worker の束の先頭にだけ require を置く(詳細設計 §72.6.6・§74.2.4・§76.1.3)', () => {
  it('bundle-reader.mjs・overlap-worker.mjs・top-view-worker.mjs の build に ESM_REQUIRE_BANNER があり、ほかの入口には banner が無い', async () => {
    const { ESM_REQUIRE_BANNER } = await import('../../scripts/esm-require.ts');
    const options = await runBuild([]);
    const rel = (p: string): string => p.replaceAll('\\', '/').replace(/^.*\/(src|dist)\//, '$1/');
    const readers = options.filter((o) => ['dist/main/bundle-reader.mjs', 'dist/main/overlap-worker.mjs', 'dist/main/top-view-worker.mjs'].includes(rel(o.outfile as string)));
    expect(readers).toHaveLength(3);
    for (const reader of readers) expect(reader.banner).toEqual({ js: ESM_REQUIRE_BANNER });
    expect(ESM_REQUIRE_BANNER).toContain('createRequire');
    const others = options.filter((o) => !readers.includes(o));
    expect(others.map((o) => o.banner)).toEqual(others.map(() => undefined));
  });
});

describe('UT-9987 ビルドは重なりの整理の worker の入口を束ね、読み取りプロセスの束の隣に overlap-worker.mjs として出す(詳細設計 §74.2.4。UT-9757 の原文の正規表現の代わり)', () => {
  it('入口・出力の名前と置き場・設定', async () => {
    const options = await runBuild([]);
    const rel = (p: string): string => p.replaceAll('\\', '/').replace(/^.*\/(src|dist)\//, '$1/');
    const worker = options.find((o) => rel(o.outfile as string) === 'dist/main/overlap-worker.mjs');
    const reader = options.find((o) => rel(o.outfile as string) === 'dist/main/bundle-reader.mjs');
    expect(worker).toBeDefined();
    expect((worker!.entryPoints as string[]).map(rel)).toEqual(['src/main/bundle/reader/overlap-worker.ts']);
    expect(worker).toMatchObject({ platform: 'node', format: 'esm', bundle: true, target: reader!.target });
    // spawnOverlapWorker は bundle-reader.mjs の隣の './overlap-worker.mjs' を起こす。
    const dir = (p: string): string => p.replaceAll('\\', '/').replace(/\/[^/]*$/, '');
    expect(dir(worker!.outfile as string)).toBe(dir(reader!.outfile as string));
  });
});

describe('UT-9464 ビルドは esbuild の前に tsc -b ../cli で CLI(と参照で core)を作り、失敗したらビルドを止める(詳細設計 §73.7)', () => {
  it('a. 先頭で packages/app から npx tsc -b ../cli をシェルを通さずに流す', async () => {
    const options = await runBuild([]);
    const calls = fakes.spawnSync.mock.calls as unknown as [string, string[], { cwd?: string; shell?: unknown }][];
    expect(calls[0]![0]).toBe('npx');
    expect(calls[0]![1]).toEqual(['tsc', '-b', '../cli']);
    expect(calls[0]![2].cwd?.replaceAll('\\', '/').replace(/\/$/, '')).toMatch(/packages\/app$/);
    expect(calls[0]![2].shell).toBeUndefined();
    expect(options.length).toBe(7);
  });

  it('b. tsc が失敗したら esbuild も ng build も流さずに終える', async () => {
    fakes.spawnSync.mockReturnValueOnce({ status: 2 });
    const exit = vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
      throw new Error(`exit ${code}`);
    }) as never);
    try {
      await expect(runBuild([])).rejects.toThrow('exit 2');
      expect(fakes.build).not.toHaveBeenCalled();
      expect(fakes.spawnSync).toHaveBeenCalledTimes(1);
    } finally {
      exit.mockRestore();
    }
  });
});
