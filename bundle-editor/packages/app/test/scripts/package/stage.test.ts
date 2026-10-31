// scripts/package/stage.ts(詳細設計 §4.30・§2.13・§2.14。test-unit/app-package.yml の UT-691〜UT-694・UT-705)。
// 入力の木は試験ごとの一時フォルダに合成し、子プロセス(npm・git)は引数を記録する偽物にする。
import { lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createBuildInfo, installWinDeps, stageApp, stageResources, type RunLike } from '../../../scripts/package/stage.ts';
import { parseBuildInfo } from '../../../src/shared/build-info.ts';
import { V, put } from './fixtures.ts';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'be-stage-'));
  dirs.push(d);
  return d;
};

/** フォルダの下のファイル(とリンク)を / 区切りの相対パスで返す。 */
function files(root: string): Set<string> {
  const out = new Set<string>();
  const go = (dir: string): void => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const abs = join(dir, e.name);
      if (e.isDirectory()) go(abs);
      else out.add(relative(root, abs).split(sep).join('/'));
    }
  };
  go(root);
  return out;
}

describe('UT-691 stageApp は組み立て用の package.json と dist の 4 つだけを写し、ソースマップ・型定義・tsbuildinfo と node_modules を写さない', () => {
  it('UT-691', () => {
    const app = tmp();
    const work = tmp();
    put(join(app, 'package.json'), JSON.stringify({ name: '@bundle-editor/app', version: '0.4.0', dependencies: { three: '1' }, scripts: { build: 'x' } }));
    for (const f of [
      'dist/main/main.mjs',
      'dist/main/main.mjs.map',
      'dist/preload/preload.cjs',
      'dist/reader/reader.mjs',
      'dist/reader/reader.d.ts',
      'dist/renderer/browser/index.html',
      'dist/renderer/browser/app.tsbuildinfo',
      'dist/other/x.js',
      'node_modules/z/index.js',
    ])
      put(join(app, f), f);
    stageApp(app, work);
    expect(files(join(work, 'app'))).toEqual(new Set(['package.json', 'dist/main/main.mjs', 'dist/preload/preload.cjs', 'dist/reader/reader.mjs', 'dist/renderer/browser/index.html']));
    expect(JSON.parse(readFileSync(join(work, 'app', 'package.json'), 'utf8'))).toStrictEqual({
      name: 'bundle-editor',
      productName: 'bundle-editor',
      version: '0.4.0',
      type: 'module',
      main: 'dist/main/main.mjs',
    });
  });
});

describe('UT-692 installWinDeps はルートのロックと 3 つのパッケージの package.json だけを同じ相対位置で写し、npm ci を CLI の本番の依存・win32・x64 に絞って流す', () => {
  it('UT-692 a・b', async () => {
    const R = tmp();
    for (const f of ['package.json', 'package-lock.json', 'packages/core/package.json', 'packages/cli/package.json', 'packages/app/package.json', 'packages/core/src/x.ts', 'node_modules/q/index.js']) put(join(R, f), '{}');
    for (const status of [0, 1]) {
      const work = tmp();
      const calls: { command: string; args: readonly string[]; cwd: string }[] = [];
      const run: RunLike = async (command, args, options) => (calls.push({ command, args, cwd: options.cwd }), { status, stdout: '' });
      const done = installWinDeps(R, work, run);
      if (status === 0) await done;
      else await expect(done).rejects.toThrow();
      expect(files(join(work, 'deps'))).toEqual(new Set(['package.json', 'package-lock.json', 'packages/core/package.json', 'packages/cli/package.json', 'packages/app/package.json']));
      expect(calls).toEqual([
        {
          command: 'npm',
          args: ['ci', '--workspace=@bundle-editor/cli', '--omit=dev', '--os=win32', '--cpu=x64', '--ignore-scripts', '--no-audit', '--no-fund'],
          cwd: join(work, 'deps'),
        },
      ]);
    }
  });
});

describe('UT-693 stageResources は依存を置き場へ写し、@bundle-editor のリンクは写さずに core の実物を置き、CLI の dist・Node の 2 ファイル・出自の記録を置き、依存の中でもソースマップ・型定義・tsbuildinfo を写さない', () => {
  it('UT-693', () => {
    const root = tmp();
    const work = tmp();
    const deps = join(work, 'deps');
    put(join(deps, 'node_modules/a/index.js'), 'a');
    for (const f of ['node_modules/a/index.js.map', 'node_modules/a/index.d.ts', 'node_modules/a/a.tsbuildinfo', 'packages/cli/node_modules/d/index.d.ts']) put(join(deps, f), f);
    put(join(deps, 'node_modules/.bin/a'), 'bin');
    put(join(deps, 'node_modules/.package-lock.json'), '{}');
    put(join(deps, 'packages/cli/node_modules/d/index.js'), 'd');
    put(join(deps, 'packages/core/node_modules/e/index.js'), 'e');
    mkdirSync(join(deps, 'node_modules/@bundle-editor'), { recursive: true });
    symlinkSync('../../packages/core', join(deps, 'node_modules/@bundle-editor/core'));
    symlinkSync('../../packages/cli', join(deps, 'node_modules/@bundle-editor/cli'));
    for (const f of ['packages/core/package.json', 'packages/core/dist/index.js', 'packages/core/dist/index.d.ts', 'packages/core/dist/index.js.map', 'packages/cli/package.json', 'packages/cli/dist/main.js', 'packages/cli/dist/main.js.map'])
      put(join(root, f), f);
    const nodeExe = join(root, 'x', 'node.exe');
    const nodeBytes = Buffer.from([0x4d, 0x5a, 1, 2, 3]);
    put(nodeExe, nodeBytes);
    put(join(root, 'x', 'LICENSE'), 'MIT');
    const expected = new Set(['node_modules/a', 'node_modules/@bundle-editor/core', 'node_modules/@bundle-editor/core/node_modules/e', 'cli/node_modules/d']);
    const skipped = stageResources({ root, work, nodeExe, nodeLicense: join(root, 'x', 'LICENSE'), buildInfo: V, expectedPackages: expected });
    expect(skipped).toEqual([]);
    const resources = join(work, 'resources');
    expect(files(resources)).toEqual(
      new Set([
        'node_modules/a/index.js',
        'node_modules/@bundle-editor/core/package.json',
        'node_modules/@bundle-editor/core/dist/index.js',
        'node_modules/@bundle-editor/core/node_modules/e/index.js',
        'cli/package.json',
        'cli/dist/main.js',
        'cli/node_modules/d/index.js',
        'node/node.exe',
        'node/LICENSE',
        'build-info.json',
      ]),
    );
    // 2. リンクが無く、@bundle-editor の下は core だけ。
    const links: string[] = [];
    const go = (dir: string): void => {
      for (const n of readdirSync(dir)) {
        const abs = join(dir, n);
        const st = lstatSync(abs);
        if (st.isSymbolicLink()) links.push(abs);
        else if (st.isDirectory()) go(abs);
      }
    };
    go(resources);
    expect(links).toEqual([]);
    expect(readdirSync(join(resources, 'node_modules/@bundle-editor'))).toEqual(['core']);
    expect(readFileSync(join(resources, 'node/node.exe')).equals(nodeBytes)).toBe(true);
    expect(parseBuildInfo(JSON.parse(readFileSync(join(resources, 'build-info.json'), 'utf8')))).toEqual(V);
    // 3. 依存の中のソースマップ・型定義・tsbuildinfo も写さない(1 の完全一致に加えて名指しで見る)。
    expect([...files(resources)].filter((f) => /\.(map|d\.ts|tsbuildinfo)$/.test(f))).toEqual([]);
  });
});

describe('UT-705 stageResources は expectedPackages の集合のパッケージだけを resources/node_modules へ写し、集合に無いパッケージは写さずにその名前を知らせる', () => {
  /** フォルダの下の node_modules 直下のパッケージのフォルダ(@scope/name は 2 段)。 */
  const packagesIn = (dir: string): Set<string> => {
    const out = new Set<string>();
    for (const n of readdirSync(dir)) {
      if (n.startsWith('@')) for (const m of readdirSync(join(dir, n))) out.add(`${n}/${m}`);
      else out.add(n);
    }
    return out;
  };

  it('UT-705', () => {
    const root = tmp();
    const work = tmp();
    const deps = join(work, 'deps');
    for (const f of ['node_modules/a/index.js', 'node_modules/.bin/a', 'node_modules/.package-lock.json', 'packages/cli/node_modules/d/index.js', 'packages/core/node_modules/e/index.js', 'node_modules/tslib/index.js', 'node_modules/@x/y/index.js'])
      put(join(deps, f), f);
    mkdirSync(join(deps, 'node_modules/@bundle-editor'), { recursive: true });
    symlinkSync('../../packages/core', join(deps, 'node_modules/@bundle-editor/core'));
    symlinkSync('../../packages/cli', join(deps, 'node_modules/@bundle-editor/cli'));
    for (const f of ['packages/core/package.json', 'packages/core/dist/index.js', 'packages/cli/package.json', 'packages/cli/dist/main.js']) put(join(root, f), f);
    put(join(root, 'x', 'node.exe'), 'MZ');
    put(join(root, 'x', 'LICENSE'), 'MIT');
    const expected = new Set(['node_modules/@bundle-editor/core', 'node_modules/a', 'node_modules/@bundle-editor/core/node_modules/e', 'cli/node_modules/d']);
    // 知らせの口は戻り値(写さなかったパッケージの名前)。入口(package-win.ts)が標準出力へ出す。
    const skipped = stageResources({ root, work, nodeExe: join(root, 'x', 'node.exe'), nodeLicense: join(root, 'x', 'LICENSE'), buildInfo: V, expectedPackages: expected });
    const resources = join(work, 'resources');
    // 1. 写したパッケージのフォルダの集合。
    const nm = join(resources, 'node_modules');
    const top = new Set([...packagesIn(nm)].map((n) => `node_modules/${n}`));
    expect(new Set([...top, ...[...packagesIn(join(nm, '@bundle-editor/core/node_modules'))].map((n) => `node_modules/@bundle-editor/core/node_modules/${n}`)])).toEqual(
      new Set(['node_modules/a', 'node_modules/@bundle-editor/core', 'node_modules/@bundle-editor/core/node_modules/e']),
    );
    expect(packagesIn(join(resources, 'cli/node_modules'))).toEqual(new Set(['d']));
    // 2. 知らせた名前の集合。例外は出さない(ここまで来ている)。
    expect(new Set(skipped)).toEqual(new Set(['tslib', '@x/y']));
    expect(skipped).toHaveLength(2);
  });

  it('UT-705 補い: 入れ子・scope・core と CLI の下の依存も同じ規則で絞り、集合の外は入れ子ごと写さない', () => {
    const root = tmp();
    const work = tmp();
    const deps = join(work, 'deps');
    for (const f of [
      'node_modules/a/index.js',
      'node_modules/a/node_modules/b/index.js',
      'node_modules/a/node_modules/c/index.js',
      'node_modules/tslib/tslib.js',
      'node_modules/tslib/node_modules/t2/index.js',
      'node_modules/@s/x/index.js',
      'node_modules/@s/y/index.js',
      'packages/cli/node_modules/d/index.js',
      'packages/cli/node_modules/f/index.js',
      'packages/core/node_modules/e/index.js',
      'packages/core/node_modules/g/index.js',
    ])
      put(join(deps, f), f);
    mkdirSync(join(deps, 'node_modules/@bundle-editor'), { recursive: true });
    symlinkSync('../../packages/core', join(deps, 'node_modules/@bundle-editor/core'));
    for (const f of ['packages/core/package.json', 'packages/core/dist/index.js', 'packages/cli/package.json', 'packages/cli/dist/main.js']) put(join(root, f), f);
    put(join(root, 'x', 'node.exe'), 'MZ');
    put(join(root, 'x', 'LICENSE'), 'MIT');
    const expected = new Set(['node_modules/a', 'node_modules/a/node_modules/b', 'node_modules/@s/x', 'node_modules/@bundle-editor/core', 'node_modules/@bundle-editor/core/node_modules/e', 'cli/node_modules/d']);
    const skipped = stageResources({ root, work, nodeExe: join(root, 'x', 'node.exe'), nodeLicense: join(root, 'x', 'LICENSE'), buildInfo: V, expectedPackages: expected });
    // 1. 集合の外は入れ子ごと写さず、名前を並べて返す(入れ子の t2 は親の tslib ごと落ちるので並べない)。
    expect([...skipped].sort()).toEqual(['@s/y', 'c', 'f', 'g', 'tslib']);
    // 2. 写したパッケージ(と core の実物)だけが在る。
    const resources = join(work, 'resources');
    expect(files(resources)).toEqual(
      new Set([
        'node_modules/a/index.js',
        'node_modules/a/node_modules/b/index.js',
        'node_modules/@s/x/index.js',
        'node_modules/@bundle-editor/core/package.json',
        'node_modules/@bundle-editor/core/dist/index.js',
        'node_modules/@bundle-editor/core/node_modules/e/index.js',
        'cli/package.json',
        'cli/dist/main.js',
        'cli/node_modules/d/index.js',
        'node/node.exe',
        'node/LICENSE',
        'build-info.json',
      ]),
    );
  });
});

describe('UT-694 出自の記録は git の HEAD・bundle-editor/ の下だけの汚れ・時計・版から作り、git が使えなければ止める', () => {
  it('UT-694 a〜d', async () => {
    const C = V.commit;
    const make = (status: string | 'error' | 'revparse128') => {
      const calls: (readonly string[])[] = [];
      const run: RunLike = async (_command, args) => {
        calls.push(args);
        if (status === 'error') throw new Error('ENOENT');
        if (args[0] === 'rev-parse') return status === 'revparse128' ? { status: 128, stdout: '' } : { status: 0, stdout: `${C}\n` };
        return { status: 0, stdout: status };
      };
      const info = createBuildInfo({ run, repoRoot: '/repo', now: () => new Date('2026-10-31T03:04:05Z'), version: '0.4.0', electron: '44.7.2', node: '22.23.4' });
      return { info, calls };
    };
    const a = make('');
    expect(await a.info).toStrictEqual({ ...V });
    const b = make(' M bundle-editor/packages/app/x.ts\n');
    expect(await b.info).toStrictEqual({ ...V, dirty: true });
    // 2. status の引数。
    const statusArgs = b.calls.find((c) => c[0] === 'status');
    expect(statusArgs).toEqual(['status', '--porcelain', '--', 'bundle-editor']);
    // 3. git を起こせない・rev-parse が 128。
    await expect(make('error').info).rejects.toThrow();
    await expect(make('revparse128').info).rejects.toThrow();
  });
});
