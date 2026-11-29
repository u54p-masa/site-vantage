// scripts/package/bundle-tools.ts(詳細設計 §73.10)。依存の集合は本物の直下の package-lock.json から求め、置き場の木は一時フォルダに合成する。
// npm ci は偽の run にし、Node はキャッシュに置いた合成の書庫から出す(ネットワークに出ない)。
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PackageError } from '../../../scripts/package/fetch.ts';
import { nodeArtifact } from '../../../scripts/package/fetch-node.ts';
import { BUNDLE_TOOLS_NPM_CI_ARGS, expectedToolPackages, stageBundleTools, verifyBundleTools } from '../../../scripts/package/bundle-tools.ts';
import type { RunLike } from '../../../scripts/package/stage.ts';
import { useTmp } from '../../main/helpers.ts';
import { REPO_LOCK, elf, nodeArchive, toolsWorld } from './bundle-tools-fixtures.ts';
import { pe, put } from './fixtures.ts';

const lock = (): unknown => JSON.parse(readFileSync(REPO_LOCK, 'utf8')) as unknown;

describe('UT-9482 expectedToolPackages は lockfile の CLI の本番の依存を対象の OS で辿った、bundle-tools/node_modules の中の置き場の集合', () => {
  it('a linux は sharp-linux-x64 と sharp-libvips-linux-x64 を含み、win32 の・musl の・wasm の sharp を含まない', () => {
    const got = expectedToolPackages(lock(), 'linux');
    for (const p of ['sharp', '@img/sharp-linux-x64', '@img/sharp-libvips-linux-x64', '@img/colour', 'commander', 'yauzl', 'zod', 'fast-png', '@bundle-editor/core']) expect(got).toContain(p);
    for (const p of ['@img/sharp-win32-x64', '@img/sharp-linuxmusl-x64', '@img/sharp-libvips-linuxmusl-x64', '@img/sharp-wasm32', '@bundle-editor/cli', 'tslib', 'vitest']) expect(got).not.toContain(p);
    expect([...got]).toEqual([...got].sort());
  });
  it('b win32 は逆(sharp-win32-x64 を含み、linux の sharp を含まない)', () => {
    const got = expectedToolPackages(lock(), 'win32');
    for (const p of ['sharp', '@img/sharp-win32-x64', '@img/colour', 'commander', 'yauzl', 'zod', 'fast-png', '@bundle-editor/core']) expect(got).toContain(p);
    for (const p of ['@img/sharp-linux-x64', '@img/sharp-libvips-linux-x64', '@img/sharp-win32-ia32', '@img/sharp-win32-arm64']) expect(got).not.toContain(p);
  });
  it('c 入れ子の置き場はそのまま、core の入れ子は @bundle-editor/core の下。dev は外し、cli の下の入れ子と無い必須の依存は止める', () => {
    const base = {
      'packages/cli': { dependencies: { '@bundle-editor/core': '0.1.0', a: '1' } },
      'node_modules/@bundle-editor/core': { link: true, resolved: 'packages/core' },
      'packages/core': { dependencies: { c: '1' }, optionalDependencies: { gone: '1' } },
      'packages/core/node_modules/c': { dependencies: { d: '1' } },
      'node_modules/a': { dependencies: { b: '1' } },
      'node_modules/a/node_modules/b': {},
      'node_modules/d': { dev: true },
    };
    expect(expectedToolPackages({ packages: base }, 'linux')).toEqual(['@bundle-editor/core', '@bundle-editor/core/node_modules/c', 'a', 'a/node_modules/b']);
    expect(() => expectedToolPackages({ packages: { ...base, 'packages/cli/node_modules/x': {}, 'packages/cli': { dependencies: { x: '1' } } } }, 'linux')).toThrow(PackageError);
    expect(() => expectedToolPackages({ packages: { 'packages/cli': { dependencies: { nothing: '1' } } } }, 'linux')).toThrow('nothing');
    expect(() => expectedToolPackages({ packages: {} }, 'linux')).toThrow('packages/cli');
  });
});

describe('UT-9484 verifyBundleTools は node_modules の集合を expectedToolPackages とちょうど同じかで見る', () => {
  const tmp = useTmp();
  for (const target of ['win32', 'linux'] as const) {
    const other = target === 'win32' ? '@img/sharp-linux-x64' : '@img/sharp-win32-x64';
    it(`a ${target}: そろっていれば違反 0 件`, async () => {
      expect(await verifyBundleTools(toolsWorld(tmp, target).input)).toEqual([]);
    });
    const cases: [string, (w: ReturnType<typeof toolsWorld>) => void, string][] = [
      ['余分なパッケージ', (w) => put(join(w.tools, 'node_modules/tslib/package.json'), '{}'), 'tslib'],
      ['足りないパッケージ', (w) => rmSync(join(w.tools, 'node_modules/zod'), { recursive: true }), 'zod'],
      ['別の OS の @img/sharp-*', (w) => put(join(w.tools, 'node_modules', other, 'package.json'), '{}'), other],
      ['.map', (w) => put(join(w.tools, 'node_modules/sharp/lib/index.js.map'), '{}'), 'index.js.map'],
      ['.d.ts', (w) => put(join(w.tools, 'cli/dist/main.d.ts'), ''), 'main.d.ts'],
    ];
    for (const [name, edit, word] of cases) {
      it(`b ${target}: ${name}で違反がちょうど 1 件`, async () => {
        const w = toolsWorld(tmp, target);
        edit(w);
        const problems = await verifyBundleTools(w.input);
        expect(problems).toHaveLength(1);
        expect(problems[0]).toContain(word);
      });
    }
  }
});

describe('UT-9485 verifyBundleTools は node・cli の置き場と node の sha256・実行の印を見る', () => {
  const tmp = useTmp();
  for (const target of ['win32', 'linux'] as const) {
    it(`a ${target}: node の sha256 が SHASUMS256 の値と違うと違反 1 件`, async () => {
      const w = toolsWorld(tmp, target);
      writeFileSync(w.nodePath, target === 'win32' ? pe(0x8664, randomBytes(64)) : elf());
      const problems = await verifyBundleTools(w.input);
      expect(problems).toHaveLength(1);
      expect(problems[0]).toContain('sha256');
    });
    const cases: [string, (w: ReturnType<typeof toolsWorld>) => void][] = [
      ['node/ に余分なファイル', (w) => put(join(w.tools, 'node/npm'), 'x')],
      ['LICENSE が無い', (w) => rmSync(join(w.tools, 'node/LICENSE'))],
      ['cli/dist/main.js が無い', (w) => rmSync(join(w.tools, 'cli/dist/main.js'))],
      ['cli/node_modules がある', (w) => mkdirSync(join(w.tools, 'cli/node_modules'))],
      ['bundle-tools の直下に余分なもの', (w) => put(join(w.tools, 'README.md'), 'x')],
      ['シンボリックリンク', (w) => symlinkSync('main.js', join(w.tools, 'cli/dist/link.js'))],
    ];
    for (const [name, edit] of cases) {
      it(`b ${target}: ${name}で違反がちょうど 1 件`, async () => {
        const w = toolsWorld(tmp, target);
        edit(w);
        expect(await verifyBundleTools(w.input)).toHaveLength(1);
      });
    }
  }
  it('c linux: node に実行の印が無いと違反 1 件', async () => {
    const w = toolsWorld(tmp, 'linux');
    chmodSync(w.nodePath, 0o644);
    const problems = await verifyBundleTools(w.input);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('実行');
  });
  it('d linux: キャッシュの書庫が SHASUMS256 と合わないと違反(照合の元を信じない)', async () => {
    const w = toolsWorld(tmp, 'linux');
    writeFileSync(join(w.nodeCacheDir, nodeArtifact('linux').file), nodeArchive('linux', elf()).file);
    expect((await verifyBundleTools(w.input)).join('\n')).toContain('SHASUMS256');
  });
  it('e win32 の node.exe が ELF・linux の node が PE なら違反', async () => {
    for (const target of ['win32', 'linux'] as const) {
      const w = toolsWorld(tmp, target);
      writeFileSync(w.nodePath, target === 'win32' ? elf() : pe(0x8664));
      expect((await verifyBundleTools(w.input)).join('\n')).toContain(target === 'win32' ? 'PE' : 'ELF');
    }
  });
  it('f bundle-tools が無ければ違反 1 件で、投げない', async () => {
    const w = toolsWorld(tmp, 'linux');
    rmSync(w.tools, { recursive: true });
    expect(await verifyBundleTools(w.input)).toHaveLength(1);
  });
});

describe('UT-9486 stageBundleTools は Node・CLI・lockfile の集合の依存だけを bundle-tools に置く', () => {
  const tmp = useTmp();
  /** リポジトリの根(本物の lockfile と、core・cli の package.json と dist)。 */
  function repo(): string {
    const root = tmp();
    writeFileSync(join(root, 'package-lock.json'), readFileSync(REPO_LOCK));
    put(join(root, 'package.json'), '{"name":"root","workspaces":["packages/core","packages/cli","packages/bundle-editor-app"]}');
    for (const p of ['core', 'cli']) {
      put(join(root, 'packages', p, 'package.json'), `{"name":"@bundle-editor/${p}"}`);
      put(join(root, 'packages', p, 'dist', p === 'cli' ? 'main.js' : 'index.js'), `// ${p}`);
      put(join(root, 'packages', p, 'dist', p === 'cli' ? 'main.js.map' : 'index.js.map'), '{}');
      put(join(root, 'packages', p, 'dist', p === 'cli' ? 'main.d.ts' : 'index.d.ts'), '');
      put(join(root, 'packages', p, 'tsconfig.tsbuildinfo'), '{}');
      put(join(root, 'packages', p, 'src', 'x.ts'), '');
    }
    return root;
  }
  /** npm ci の代わり: 本物の npm と同じく、集合のパッケージ・余分な tslib・.bin・ワークスペースのリンクを作る。 */
  function fakeNpm(target: 'win32' | 'linux', calls: { args: readonly string[]; cwd: string; files: string[] }[], extra: (cwd: string) => void = () => {}): RunLike {
    return async (command, args, { cwd }) => {
      calls.push({ args: [command, ...args], cwd, files: readdirSync(cwd, { recursive: true }).map(String).sort() });
      for (const p of expectedToolPackages(JSON.parse(readFileSync(join(cwd, 'package-lock.json'), 'utf8')) as unknown, target)) {
        if (p.startsWith('@bundle-editor/')) continue;
        put(join(cwd, 'node_modules', p, 'package.json'), `{"name":"${p}"}`);
        put(join(cwd, 'node_modules', p, 'index.js.map'), '{}');
      }
      put(join(cwd, 'node_modules/tslib/package.json'), '{}');
      put(join(cwd, 'node_modules/.package-lock.json'), '{}');
      mkdirSync(join(cwd, 'node_modules/.bin'), { recursive: true });
      symlinkSync('../sharp/index.js', join(cwd, 'node_modules/.bin/x'));
      mkdirSync(join(cwd, 'node_modules/@bundle-editor'), { recursive: true });
      symlinkSync('../../packages/core', join(cwd, 'node_modules/@bundle-editor/core'));
      symlinkSync('../../packages/cli', join(cwd, 'node_modules/@bundle-editor/cli'));
      extra(cwd);
      return { status: 0, stdout: '' };
    };
  }
  function nodeCache(target: 'win32' | 'linux'): string {
    const dir = tmp();
    const { file, shasums } = nodeArchive(target, target === 'win32' ? pe(0x8664, randomBytes(64)) : elf());
    put(join(dir, nodeArtifact(target).file), file);
    put(join(dir, 'SHASUMS256.txt'), shasums);
    return dir;
  }

  for (const target of ['win32', 'linux'] as const) {
    it(`a ${target}: 作業フォルダに lockfile と 3 つの package.json だけを置いて npm ci を流し、置いたものが verifyBundleTools に通る`, async () => {
      const repoRoot = repo();
      const resourcesDir = join(tmp(), 'resources');
      const workDir = join(tmp(), 'deps');
      const nodeCacheDir = nodeCache(target);
      const calls: { args: readonly string[]; cwd: string; files: string[] }[] = [];
      const logs: string[] = [];
      await stageBundleTools({ target, resourcesDir, repoRoot, workDir, run: fakeNpm(target, calls), nodeCacheDir, log: (l) => logs.push(l) });
      expect(calls).toHaveLength(1);
      expect(calls[0]?.args).toEqual(['npm', ...BUNDLE_TOOLS_NPM_CI_ARGS[target]]);
      expect(calls[0]?.cwd).toBe(workDir);
      expect(calls[0]?.files).toEqual(['package-lock.json', 'package.json', 'packages', 'packages/cli', 'packages/cli/package.json', 'packages/core', 'packages/core/package.json']);
      const tools = join(resourcesDir, 'bundle-tools');
      expect(readdirSync(tools).sort()).toEqual(['cli', 'node', 'node_modules']);
      expect(readdirSync(join(tools, 'cli'), { recursive: true }).map(String).sort()).toEqual(['dist', 'dist/main.js', 'package.json']);
      expect(readdirSync(join(tools, 'node_modules/@bundle-editor/core'), { recursive: true }).map(String).sort()).toEqual(['dist', 'dist/index.js', 'package.json']);
      expect(existsSync(join(tools, 'node_modules/tslib'))).toBe(false);
      expect(existsSync(join(tools, 'node_modules/.bin'))).toBe(false);
      expect(existsSync(join(tools, 'node_modules/sharp/index.js.map'))).toBe(false);
      if (target === 'linux') expect(statSync(join(tools, 'node/node')).mode & 0o111).not.toBe(0);
      expect(logs.join('\n')).toContain('tslib');
      expect(await verifyBundleTools({ target, resourcesDir, repoRoot, nodeCacheDir })).toEqual([]);
    });
  }
  it('b npm ci が 0 以外なら止める', async () => {
    const run: RunLike = async () => ({ status: 1, stdout: '' });
    await expect(stageBundleTools({ target: 'linux', resourcesDir: join(tmp(), 'r'), repoRoot: repo(), workDir: join(tmp(), 'd'), run, nodeCacheDir: nodeCache('linux') })).rejects.toThrow('npm ci');
  });
  it('c 写すパッケージの中にリンクがあれば止める', async () => {
    const run = fakeNpm('linux', [], (cwd) => symlinkSync('/etc/hostname', join(cwd, 'node_modules/sharp/link')));
    await expect(stageBundleTools({ target: 'linux', resourcesDir: join(tmp(), 'r'), repoRoot: repo(), workDir: join(tmp(), 'd'), run, nodeCacheDir: nodeCache('linux') })).rejects.toThrow('シンボリックリンク');
  });
  it('d 集合のパッケージを npm ci が入れなければ止める', async () => {
    const run = fakeNpm('linux', [], (cwd) => rmSync(join(cwd, 'node_modules/zod'), { recursive: true }));
    await expect(stageBundleTools({ target: 'linux', resourcesDir: join(tmp(), 'r'), repoRoot: repo(), workDir: join(tmp(), 'd'), run, nodeCacheDir: nodeCache('linux') })).rejects.toThrow('zod');
  });
});
