// scripts/package/stage.ts(詳細設計 §1.6)。
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { PackageError } from '../../../scripts/package/fetch.ts';
import { copyTree, createBuildInfo, stageApp, stageResources, type RunLike } from '../../../scripts/package/stage.ts';
import { parseBuildInfo } from '../../../src/shared/build-info.ts';
import { V, put } from './fixtures.ts';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'sv-stage-'));
  dirs.push(d);
  return d;
};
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

describe('stageApp', () => {
  it('組み立て用の package.json と dist の 3 つだけを写し、map・d.ts・node_modules を写さない', () => {
    const app = tmp();
    const work = tmp();
    put(join(app, 'package.json'), JSON.stringify({ name: 'site-vantage', version: '0.4.0', dependencies: { three: '1' } }));
    for (const f of ['dist/main/main.mjs', 'dist/main/main.mjs.map', 'dist/preload/preload.cjs', 'dist/renderer/browser/index.html', 'dist/renderer/browser/a.d.ts', 'dist/renderer/browser/b.tsbuildinfo', 'dist/other/x.js', 'node_modules/z/index.js']) put(join(app, f), f);
    stageApp(app, work);
    expect(files(join(work, 'app'))).toEqual(new Set(['package.json', 'dist/main/main.mjs', 'dist/preload/preload.cjs', 'dist/renderer/browser/index.html']));
    expect(JSON.parse(readFileSync(join(work, 'app', 'package.json'), 'utf8'))).toStrictEqual({ name: 'site-vantage', productName: 'site-vantage', version: '0.4.0', type: 'module', main: 'dist/main/main.mjs' });
  });

  it('version が無ければ止まり、work/app を作らない', () => {
    const app = tmp();
    const work = tmp();
    put(join(app, 'package.json'), '{}');
    expect(() => stageApp(app, work)).toThrow(PackageError);
    expect(existsSync(join(work, 'app'))).toBe(false);
  });

  it('シンボリックリンクは止まる', () => {
    const from = tmp();
    put(join(from, 'a.js'), 'a');
    symlinkSync('a.js', join(from, 'b.js'));
    expect(() => copyTree(from, join(tmp(), 'd'))).toThrow('シンボリックリンク');
  });
});

describe('stageResources', () => {
  it('出自の記録だけを置き、読み直せる', () => {
    const work = tmp();
    stageResources(work, V);
    expect(files(join(work, 'resources'))).toEqual(new Set(['build-info.json']));
    expect(parseBuildInfo(JSON.parse(readFileSync(join(work, 'resources', 'build-info.json'), 'utf8')))).toEqual(V);
  });
});

describe('createBuildInfo', () => {
  const input = (run: RunLike) => ({ run, repoRoot: '/repo', now: () => new Date(V.builtAt), version: V.version, electron: V.electron });
  const ok = (status: string): RunLike => async (_c, args) => ({ status: 0, stdout: args[0] === 'rev-parse' ? `${V.commit}\n` : status });

  it('HEAD・汚れ・時計・版から作る', async () => {
    expect(await createBuildInfo(input(ok('')))).toStrictEqual({ ...V });
    expect(await createBuildInfo(input(ok(' M site-vantage/x.ts\n')))).toStrictEqual({ ...V, dirty: true });
  });

  it('汚れは packages/app/・packages/core/・packages/cli/ の下と直下の package-lock.json だけを見る(cli と lock は書き出しの道具。詳細設計 §73.10)', async () => {
    const calls: (readonly string[])[] = [];
    await createBuildInfo(input(async (_c, args) => (calls.push(args), { status: 0, stdout: args[0] === 'rev-parse' ? V.commit : '' })));
    expect(calls[1]).toEqual(['status', '--porcelain', '--', 'packages/app', 'packages/core', 'packages/cli', 'package-lock.json']);
  });

  it('git を起こせない・失敗・コミットの形の誤りで止まる', async () => {
    await expect(createBuildInfo(input(() => Promise.reject(new Error('ENOENT'))))).rejects.toThrow('git を起こせません');
    await expect(createBuildInfo(input(async () => ({ status: 128, stdout: '' })))).rejects.toThrow(PackageError);
    await expect(createBuildInfo(input(async () => ({ status: 0, stdout: 'abc' })))).rejects.toThrow('40 桁');
  });
});

describe('UT-334 stage が置くのは dist と build-info.json だけ', () => {
  it('node_modules・src・test・Node の実行ファイルが無い', () => {
    const root = tmp();
    const work = tmp();
    put(join(root, 'package.json'), JSON.stringify({ version: '0.1.0' }));
    for (const f of ['dist/main/main.mjs', 'dist/preload/preload.cjs', 'dist/renderer/browser/index.html', 'node_modules/a/index.js', 'src/a.ts', 'test/a.test.ts', 'node.exe']) put(join(root, f), 'x');
    stageApp(root, work);
    stageResources(work, V);
    expect(files(work)).toEqual(new Set(['app/package.json', 'app/dist/main/main.mjs', 'app/dist/preload/preload.cjs', 'app/dist/renderer/browser/index.html', 'resources/build-info.json']));
  });
});
