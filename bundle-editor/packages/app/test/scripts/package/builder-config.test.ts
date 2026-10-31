// scripts/package/builder-config.ts builderConfig(詳細設計 §3.18。test-unit/app-package.yml の UT-689・UT-690)。
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { builderConfig, builderEnv } from '../../../scripts/package/builder-config.ts';
import { put } from './fixtures.ts';

describe('UT-689 builderConfig は win の portable・x64 だけを対象にし、asar・署名と exe の書き換え・依存の作り直しを切り、Electron は照合した zip のフォルダから取り、fuses と後処理の口を設定しない', () => {
  it('UT-689', () => {
    const work = '/w/.package/work';
    const c = builderConfig({ work, electronVersion: '44.7.2', electronDist: '/w/.package/cache/electron/v44.7.2' });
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
      const c = builderConfig({ work, electronVersion: '44.7.2', electronDist: '/x' });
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
