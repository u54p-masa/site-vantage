// scripts/package/builder-config.ts builderConfig(詳細設計 §3.18。test-unit/app-package.yml の UT-689・UT-690・UT-704・UT-W216)。
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { builderConfig, builderEnv, copyArchive } from '../../../scripts/package/builder-config.ts';
import { PackageError } from '../../../scripts/package/fetch.ts';
import { put } from './fixtures.ts';

describe('UT-1620 portable の展開中の画像に渡した BMP を使い、置いてある BMP は 24 ビットで窓の大きさ', () => {
  it('UT-1620', () => {
    const c = builderConfig({ work: '/w', electronVersion: '44.7.2', electronDist: '/e', splashImage: '/w/s.bmp' });
    expect(c.portable).toEqual({ artifactName: 'bundle-editor-${version}-win-x64.${ext}', splashImage: '/w/s.bmp' });
    const bmp = readFileSync(join(process.cwd(), 'packages/app/scripts/package/splash.bmp'));
    expect(bmp.subarray(0, 2).toString('latin1')).toBe('BM');
    expect([bmp.readInt32LE(18), bmp.readInt32LE(22), bmp.readUInt16LE(28), bmp.readUInt32LE(30)]).toEqual([420, 200, 24, 0]);
  });
});

describe('UT-689 builderConfig は win の portable・x64 だけを対象にし、asar・署名と exe の書き換え・依存の作り直しを切り、Electron は照合した zip のフォルダから取り、fuses と後処理の口を設定しない', () => {
  it('UT-689', () => {
    const work = '/w/.package/work';
    const c = builderConfig({ work, electronVersion: '44.7.2', electronDist: '/w/.package/cache/electron/v44.7.2', splashImage: '/w/splash.bmp' });
    // 1. 対象と置き場。
    expect(c.win?.target).toEqual([{ target: 'portable', arch: ['x64'] }]);
    expect('mac' in c || 'linux' in c).toBe(false);
    expect(c.projectDir).toBe(join(work, 'app'));
    expect(c.directories).toEqual({ app: join(work, 'app'), output: join(work, 'out') });
    // 2. 切るもの・取り元・名前。
    expect([c.asar, c.win?.signAndEditExecutable, c.forceCodeSigning, c.npmRebuild, c.nodeGypRebuild, c.buildDependenciesFromSource]).toEqual([false, false, false, false, false, false]);
    expect(c.publish).toBeNull();
    expect(c.electronVersion).toBe('44.7.2');
    expect(c.electronDist).toBe('/w/.package/cache/electron/v44.7.2');
    expect([c.executableName, c.productName]).toEqual(['bundle-editor', 'bundle-editor']);
    expect(c.portable?.artifactName).toBe('bundle-editor-${version}-win-x64.${ext}');
    // 3. extraResources の対応。
    const extra = c.extraResources as { from: string; to: string; filter: string[] }[];
    expect(new Set(extra.map((e) => `${e.from}→${e.to}`))).toEqual(
      new Set([
        `${join(work, 'resources/cli')}→cli`,
        `${join(work, 'resources/node_modules')}→node_modules`,
        `${join(work, 'resources/node')}→node`,
        `${join(work, 'resources/build-info.json')}→build-info.json`,
      ]),
    );
    for (const e of extra) expect(e.filter).toEqual(['**/*']);
    // 4. 設定しないキー。
    for (const k of ['electronFuses', 'afterPack', 'afterSign', 'electronLanguages']) expect(k in c, k).toBe(false);
  });
});

describe('UT-690 artifactBuildCompleted は出力のフォルダの *-x64.nsis.7z を check/ へ写す', () => {
  it('UT-690', async () => {
    const work = mkdtempSync(join(tmpdir(), 'be-ut690-'));
    try {
      const c = builderConfig({ work, electronVersion: '44.7.2', electronDist: '/x', splashImage: '/w/splash.bmp' });
      const archive = randomBytes(1000);
      put(join(work, 'out', 'bundle-editor-0.4.0-x64.nsis.7z'), archive);
      put(join(work, 'out', 'bundle-editor-0.4.0-win-x64.exe'), 'exe');
      const hook = c.artifactBuildCompleted as (event: { file: string }) => unknown;
      await hook({ file: join(work, 'out', 'bundle-editor-0.4.0-win-x64.exe') });
      expect(new Set(readdirSync(join(work, 'check')))).toEqual(new Set(['bundle-editor-0.4.0-x64.nsis.7z']));
      expect(readFileSync(join(work, 'check', 'bundle-editor-0.4.0-x64.nsis.7z')).equals(archive)).toBe(true);
      expect(new Set(readdirSync(join(work, 'out')))).toEqual(new Set(['bundle-editor-0.4.0-x64.nsis.7z', 'bundle-editor-0.4.0-win-x64.exe']));
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });
});

describe('UT-704 builderEnv は electron-builder と Electron のキャッシュを .package/cache の下へ向け、署名の自動探索を切り、署名の環境変数 4 つを外し、受けた環境変数を書き換えない', () => {
  it('UT-704', () => {
    const before = { PATH: '/bin', CSC_LINK: 'a', WIN_CSC_LINK: 'b', CSC_KEY_PASSWORD: 'c', WIN_CSC_KEY_PASSWORD: 'd' };
    const copy = structuredClone(before);
    // 1. 返す環境変数(toStrictEqual でキーの集合も見る)。
    expect(builderEnv(before, '/w/.package/cache')).toStrictEqual({
      PATH: '/bin',
      ELECTRON_BUILDER_CACHE: '/w/.package/cache/electron-builder',
      ELECTRON_CACHE: '/w/.package/cache/electron',
      CSC_IDENTITY_AUTO_DISCOVERY: 'false',
    });
    // 2. 受けた環境変数は書き換えない。
    expect(before).toStrictEqual(copy);
  });
});

describe('UT-W216 copyArchive は出力のフォルダの *-x64.nsis.7z がちょうど 1 つでなければ止め、名前の合わないものは数えない', () => {
  it('UT-W216 a〜c', () => {
    const run = (names: readonly string[]) => {
      const root = mkdtempSync(join(tmpdir(), 'be-w216-'));
      const out = join(root, 'out');
      const check = join(root, 'check');
      for (const n of names) put(join(out, n), n);
      let error: unknown = null;
      try {
        copyArchive(out, check);
      } catch (e) {
        error = e;
      }
      const result = { out, error, checkExists: existsSync(check), checked: existsSync(check) ? new Set(readdirSync(check)) : null };
      rmSync(root, { recursive: true, force: true });
      return result;
    };
    // 1. a は 0 個、b は 2 個で止まり、check/ を作らない。
    for (const [names, count] of [
      [['bundle-editor-0.4.0-win-x64.exe'], 0],
      [['bundle-editor-0.4.0-x64.nsis.7z', 'bundle-editor-0.3.0-x64.nsis.7z'], 2],
    ] as const) {
      const r = run(names);
      expect(r.error).toBeInstanceOf(PackageError);
      expect((r.error as Error).message).toBe(`${r.out} に *-x64.nsis.7z がちょうど 1 つありません(${count} 個)`);
      expect(r.checkExists).toBe(false);
    }
    // 2. c は ia32 と .blockmap を数えない。
    const c = run(['bundle-editor-0.4.0-x64.nsis.7z', 'bundle-editor-0.4.0-ia32.nsis.7z', 'bundle-editor-0.4.0-x64.nsis.7z.blockmap']);
    expect(c.error).toBeNull();
    expect(c.checked).toEqual(new Set(['bundle-editor-0.4.0-x64.nsis.7z']));
  });
});
