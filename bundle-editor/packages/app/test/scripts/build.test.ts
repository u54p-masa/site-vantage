// scripts/build.ts(詳細設計 §1.6。test-unit/app-main.yml の UT-539)。esbuild・ng build・辞書の合成・ファイルの削除は偽物にして、呼ぶ順と値だけを見る。
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as esbuild from 'esbuild';
import type * as childProcess from 'node:child_process';
import type * as fs from 'node:fs';
import type * as mergeI18nModule from '../../scripts/merge-i18n.ts';

const appRoot = join(process.cwd(), 'packages/app');

afterEach(() => {
  vi.doUnmock('esbuild');
  vi.doUnmock('node:child_process');
  vi.doUnmock('node:fs');
  vi.doUnmock('../../scripts/merge-i18n.ts');
  vi.restoreAllMocks();
});

type EsbuildOptions = Parameters<typeof esbuild.build>[0];

/** build.ts を偽物の下で 1 回走らせ、呼ばれた順と値を返す。 */
async function runBuild(argv: readonly string[], ngStatus: number | null) {
  vi.resetModules();
  const calls: string[] = [];
  const builds: EsbuildOptions[] = [];
  const spawns: { command: string; args: readonly string[]; cwd: string | undefined }[] = [];
  const removed: string[] = [];
  vi.doMock('../../scripts/merge-i18n.ts', () => ({
    mergeI18n: vi.fn<typeof mergeI18nModule.mergeI18n>((root) => (calls.push(`mergeI18n:${root}`), join(root, '.generated/i18n/ja.json'))),
  }));
  vi.doMock('node:fs', () => ({
    rmSync: vi.fn<typeof fs.rmSync>((path) => void (calls.push('rmSync'), removed.push(String(path)))),
  }));
  vi.doMock('esbuild', () => ({
    build: vi.fn(async (options: EsbuildOptions) => (calls.push('esbuild'), builds.push(options), {}) as Awaited<ReturnType<typeof esbuild.build>>),
  }));
  vi.doMock('node:child_process', () => ({
    spawnSync: vi.fn((command: string, args: readonly string[], options: childProcess.SpawnSyncOptions) => {
      calls.push('ng');
      spawns.push({ command, args, cwd: options.cwd === undefined ? undefined : String(options.cwd) });
      return { status: ngStatus } as ReturnType<typeof childProcess.spawnSync>;
    }),
  }));
  vi.spyOn(process, 'argv', 'get').mockReturnValue(['node', 'scripts/build.ts', ...argv]);
  const exits: (number | undefined)[] = [];
  vi.spyOn(process, 'exit').mockImplementation(((code?: number) => void exits.push(code)) as typeof process.exit);
  await import('../../scripts/build.ts');
  return { calls, builds, spawns, removed, exits };
}

describe('UT-539 アプリのビルドは辞書の合成 → main・reader・preload の esbuild → ng build の順で、--production で構成と sourcemap を変え、ng build が失敗すればその終了コード(無ければ 1)で止める', () => {
  it('UT-539 a〜d', async () => {
    // a: 開発のビルド(引数なし)で ng が成功。
    const a = await runBuild([], 0);
    const root = a.calls[0]!.slice('mergeI18n:'.length);
    expect(resolve(root)).toBe(resolve(appRoot));
    expect(a.calls).toEqual([`mergeI18n:${root}`, 'rmSync', 'rmSync', 'rmSync', 'esbuild', 'esbuild', 'esbuild', 'ng']);
    expect(new Set(a.removed.map((p) => p.slice(join(root, 'dist').length + 1)))).toEqual(new Set(['main', 'preload', 'reader']));
    expect(a.builds.map((b) => [String(b.outfile).slice(join(root, 'dist').length + 1), b.platform, b.format, b.sourcemap])).toEqual([
      [join('main', 'main.mjs'), 'node', 'esm', true],
      [join('reader', 'reader.mjs'), 'node', 'esm', true],
      [join('preload', 'preload.cjs'), 'browser', 'cjs', true],
    ]);
    expect(new Set(a.builds.flatMap((b) => b.external ?? []))).toEqual(new Set(['electron', 'yauzl', 'zod', 'fast-png', 'sharp']));
    expect(a.spawns.map((s) => [s.command, s.args])).toEqual([['npx', ['ng', 'build', '--configuration', 'development']]]);
    expect(a.exits).toEqual([]);
    // b: --production で ng が成功。
    const b = await runBuild(['--production'], 0);
    expect(b.builds.map((x) => x.sourcemap)).toEqual([false, false, false]);
    expect(b.spawns.map((s) => s.args)).toEqual([['ng', 'build', '--configuration', 'production']]);
    expect(b.exits).toEqual([]);
    // c: ng が 2 で失敗、d: 終了コードが無い(シグナルで止まった)。
    expect((await runBuild(['--production'], 2)).exits).toEqual([2]);
    expect((await runBuild([], null)).exits).toEqual([1]);
  });
});
