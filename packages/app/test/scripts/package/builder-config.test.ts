// scripts/package/builder-config.ts builderConfig(詳細設計 §1.6。)。
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { stageCad } from '../../../scripts/package/stage.ts';
import { TEST_HOOK_STRINGS, verifyCadBundle } from '../../../scripts/package/verify.ts';
import { builderConfig, builderEnv } from '../../../scripts/package/builder-config.ts';
import { linuxBuilderConfig } from '../../../scripts/package/linux-config.ts';

describe('は win の dir・x64 だけを対象にし、asar・署名と exe の書き換え・依存の作り直しを切り、Electron は照合した zip のフォルダから取り、fuses と後処理の口を設定しない', () => {
  it('UT-2820 electron-builder の設定に推論の部品の置き場を足す(と全体)', () => {
    const work = '/w/.package/work';
    const c = builderConfig({ work, electronVersion: '44.7.2', electronDist: '/w/.package/cache/electron/v44.7.2' });
    // 1. 対象と置き場。
    expect(c.win?.target).toEqual([{ target: 'dir', arch: ['x64'] }]);
    expect('mac' in c || 'linux' in c).toBe(false);
    expect(c.projectDir).toBe(join(work, 'app'));
    expect(c.directories).toEqual({ app: join(work, 'app'), output: join(work, 'out') });
    // 2. 切るもの・取り元・名前。
    expect([c.asar, c.win?.signAndEditExecutable, c.forceCodeSigning, c.npmRebuild, c.nodeGypRebuild, c.buildDependenciesFromSource]).toEqual([false, false, false, false, false, false]);
    expect(c.publish).toBeNull();
    expect(c.electronVersion).toBe('44.7.2');
    expect(c.electronDist).toBe('/w/.package/cache/electron/v44.7.2');
    expect([c.executableName, c.productName]).toEqual(['site-vantage', 'site-vantage']);
    // 3. extraResources の対応。
    const extra = c.extraResources as { from: string; to: string; filter: string[] }[];
    expect(new Set(extra.map((e) => `${e.from}→${e.to}`))).toEqual(
      // UT-2820 推論の部品の配布物とガイドの置き場(詳細設計 §15.5.6)。
      // UT-7111 同梱の uv の置き場(詳細設計 §66.5)。UT-7172 CAD 変換の部品の置き場(詳細設計 §67.1.5)。UT-9487 書き出しの道具の置き場(詳細設計 §73.10)。
      new Set([
        `${join(work, 'resources/build-info.json')}→build-info.json`,
        `${join(work, 'resources/inference')}→inference`,
        `${join(work, 'resources/uv')}→uv`,
        `${join(work, 'resources/cad')}→cad`,
        `${join(work, 'resources/bundle-tools')}→bundle-tools`,
        `${join(work, 'resources/bundle-tools/node_modules')}→bundle-tools/node_modules`,
      ]),
    );
    for (const e of extra) expect(e.filter).toEqual(['**/*']);
    // 4. 設定しないキー。
    for (const k of ['electronFuses', 'afterPack', 'afterSign', 'electronLanguages', 'portable', 'artifactBuildCompleted']) expect(k in c, k).toBe(false);
  });
});

describe('は electron-builder と Electron のキャッシュを .package/cache の下へ向け、署名の自動探索を切り、署名の環境変数 4 つを外し、受けた環境変数を書き換えない', () => {
  it('全体', () => {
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

describe('UT-7111 electron-builder の設定の extraResources に uv の置き場が在り、Linux の設定も引き継ぐ', () => {
  it('builderConfig と linuxBuilderConfig の両方に {from: <work>/resources/uv, to: uv} が在る', () => {
    const input = { work: '/w', electronVersion: '44.7.2', electronDist: '/c' };
    for (const c of [builderConfig(input), linuxBuilderConfig(input)]) {
      const extra = c.extraResources as { from: string; to: string }[];
      expect(extra.map((e) => e.to)).toEqual(['build-info.json', 'inference', 'uv', 'cad', 'bundle-tools', 'bundle-tools/node_modules']);
      expect(extra.find((e) => e.to === 'uv')).toMatchObject({ from: join('/w', 'resources', 'uv'), to: 'uv' });
    }
  });
});

describe('UT-9487 electron-builder の設定の extraResources に書き出しの道具の置き場と、その node_modules を写し元にした項目が在り、Linux の設定も引き継ぐ(詳細設計 §73.10)', () => {
  it('builderConfig と linuxBuilderConfig の両方に bundle-tools と bundle-tools/node_modules(electron-builder は写し元の直下の node_modules を落とす)', () => {
    const input = { work: '/w', electronVersion: '44.7.2', electronDist: '/c' };
    for (const c of [builderConfig(input), linuxBuilderConfig(input)]) {
      const extra = c.extraResources as { from: string; to: string; filter: string[] }[];
      expect(extra.find((e) => e.to === 'bundle-tools')).toEqual({ from: join('/w', 'resources', 'bundle-tools'), to: 'bundle-tools', filter: ['**/*'] });
      expect(extra.find((e) => e.to === 'bundle-tools/node_modules')).toEqual({ from: join('/w', 'resources', 'bundle-tools', 'node_modules'), to: 'bundle-tools/node_modules', filter: ['**/*'] });
    }
  });
});

describe('UT-7172 組み立ては resources/cad に pyproject.toml・2 つの lock・sv_cad だけを置く', () => {
  const tmpDirs: string[] = [];
  afterEach(() => {
    for (const d of tmpDirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });
  const tmp = (): string => {
    const d = mkdtempSync(join(tmpdir(), 'sv-cad-pack-'));
    tmpDirs.push(d);
    return d;
  };

  it('a extraResources に resource(cad, cad)', () => {
    const input = { work: '/w', electronVersion: '44.7.2', electronDist: '/c' };
    for (const c of [builderConfig(input), linuxBuilderConfig(input)]) {
      const extra = c.extraResources as { from: string; to: string; filter: string[] }[];
      expect(extra.find((e) => e.to === 'cad')).toEqual({ from: join('/w', 'resources', 'cad'), to: 'cad', filter: ['**/*'] });
    }
  });

  it('b〜e stageCad で置いた 4 つだけなら通り、混ぜ物・版の欠け・試験の口の文字列で落ちる', () => {
    const work = tmp();
    // 実物の packages/app/cad から写す(tests/ と __pycache__ は写さない)。
    stageCad(process.cwd(), work);
    const dir = join(work, 'resources', 'cad');
    expect(readdirSync(dir).sort()).toEqual(['pyproject.toml', 'requirements-linux.lock', 'requirements-win.lock', 'src']);
    expect(readdirSync(join(dir, 'src', 'sv_cad')).every((n) => n.endsWith('.py'))).toBe(true);
    expect(readdirSync(join(dir, 'src', 'sv_cad'))).toContain('__main__.py');
    expect(verifyCadBundle(dir)).toEqual([]);
    // c. tests/ か __pycache__ を足す。
    mkdirSync(join(dir, 'tests'));
    writeFileSync(join(dir, 'tests', 'test_convert.py'), '');
    expect(verifyCadBundle(dir).map((p) => p.item)).toEqual(['CAD 変換の部品', 'CAD 変換の部品']);
    rmSync(join(dir, 'tests'), { recursive: true });
    mkdirSync(join(dir, 'src', 'sv_cad', '__pycache__'));
    expect(verifyCadBundle(dir).map((p) => p.item)).toEqual(['CAD 変換の部品']);
    rmSync(join(dir, 'src', 'sv_cad', '__pycache__'), { recursive: true });
    // d. pyproject.toml の version を外す。
    const pyproject = join(dir, 'pyproject.toml');
    const text = readFileSync(pyproject, 'utf8');
    writeFileSync(pyproject, text.replace(/^version = .*$/m, ''));
    expect(verifyCadBundle(dir)).toEqual([{ item: 'CAD 変換の部品', detail: 'cad/pyproject.toml の version を読めません' }]);
    writeFileSync(pyproject, text);
    // 置き場が無い・lock の欠け。
    expect(verifyCadBundle(join(work, 'none')).map((p) => p.item)).toEqual(['CAD 変換の部品']);
    rmSync(join(dir, 'requirements-win.lock'));
    expect(verifyCadBundle(dir).map((p) => p.detail)).toEqual(['cad/requirements-win.lock がありません']);
    // e. 束に SITE_VANTAGE_TEST_CAD_ROOT が残れば試験の口の項目で落ちる(verifyUnpacked が見る文字列)。
    expect(TEST_HOOK_STRINGS).toContain('SITE_VANTAGE_TEST_CAD_ROOT');
  });
});
