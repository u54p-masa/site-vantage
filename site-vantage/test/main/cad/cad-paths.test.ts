// cad-paths.ts(詳細設計 §67.1.1・§67.2.1)。導入先の置き場・木のパス・同梱の置き場と版。
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { platformInferenceRoot } from '../../../src/main/ai/inference-paths.ts';
import { TEST_CAD_ROOT_ENV, bundledCadDir, cadPaths, cadRoot, cadVersionPaths, isCadVersionDirName, platformCadRoot, readBundledCadVersion } from '../../../src/main/cad/cad-paths.ts';
import { pythonEnvDirs } from '../../../src/main/python-env/pyenv-paths.ts';
import { useTmp } from '../helpers.ts';

const tmp = useTmp();
afterEach(() => vi.unstubAllEnvs());

describe('UT-7124 導入先の置き場は推論の部品と別で、試験の差し込み口は有効なときだけ効く', () => {
  it('a〜f', () => {
    const home = '/home/u';
    const cases: [NodeJS.Platform, NodeJS.ProcessEnv, string][] = [
      ['win32', { LOCALAPPDATA: 'C:/L' }, join('C:/L', 'SiteVantage', 'cad')],
      ['win32', {}, join(home, 'AppData', 'Local', 'SiteVantage', 'cad')],
      ['linux', { XDG_DATA_HOME: '/x/data' }, join('/x/data', 'SiteVantage', 'cad')],
      ['linux', { XDG_DATA_HOME: 'rel/data' }, join(home, '.local', 'share', 'SiteVantage', 'cad')],
      ['linux', {}, join(home, '.local', 'share', 'SiteVantage', 'cad')],
    ];
    for (const [platform, env, expected] of cases) {
      const got = platformCadRoot({ platform, env, home });
      expect(got).toBe(expected);
      expect(got).not.toBe(platformInferenceRoot({ platform, env, home }));
    }
    const env = { [TEST_CAD_ROOT_ENV]: '/t/cad', XDG_DATA_HOME: '/x' };
    // e. 差し込み口が無効なら見ない。
    expect(cadRoot({ hooksEnabled: false, env, platform: 'linux', home })).toBe(join('/x', 'SiteVantage', 'cad'));
    // f. 有効なら指定の場所。
    expect(cadRoot({ hooksEnabled: true, env, platform: 'linux', home })).toBe('/t/cad');
    expect(cadRoot({ hooksEnabled: true, env: { [TEST_CAD_ROOT_ENV]: '' }, platform: 'linux', home })).toBe(join(home, '.local', 'share', 'SiteVantage', 'cad'));
    // UT-W3026 platform・home を省いたとき(OS の値)。
    expect(cadRoot({ hooksEnabled: false, env: { LOCALAPPDATA: '/L' } })).toBe(join('/L', 'SiteVantage', 'cad'));
  });
});

describe('UT-7125 導入先の木のパスと、版の形の検査', () => {
  it('a・b・c', () => {
    const R = '/r';
    const p = cadPaths(R);
    expect(p).toEqual({ root: R, install: join(R, 'install.json'), job: join(R, 'job.json'), versions: join(R, 'versions'), python: join(R, 'python'), uvCache: join(R, 'uv-cache'), work: join(R, 'work') });
    expect({ python: p.python, uvCache: p.uvCache }).toEqual(pythonEnvDirs(R));
    const v = cadVersionPaths(R, '1.2.3', 'linux')!;
    expect(v).toEqual({
      dir: join(R, 'versions', '1.2.3'),
      venv: join(R, 'versions', '1.2.3', '.venv'),
      app: join(R, 'versions', '1.2.3', 'app'),
      mark: join(R, 'versions', '1.2.3', '.incomplete'),
      python: join(R, 'versions', '1.2.3', '.venv', 'bin', 'python'),
    });
    expect(cadVersionPaths(R, '1.2.3', 'win32')!.python).toBe(join(R, 'versions', '1.2.3', '.venv', 'Scripts', 'python.exe'));
    expect(cadVersionPaths(R, '1.2.3.new', 'linux')!.dir).toBe(join(R, 'versions', '1.2.3.new'));
    for (const bad of ['1.2', '../x', '', 1, null, '1.2.3.old', '12345.1.1']) {
      expect(cadVersionPaths(R, bad), String(bad)).toBeNull();
      expect(isCadVersionDirName(bad)).toBe(false);
    }
  });
});

describe('UT-7126 同梱の置き場と版の読み', () => {
  it('a・b・c・d', () => {
    expect(bundledCadDir({ packaged: true, resourcesPath: '/R', appRoot: '/A' })).toBe(join('/R', 'cad'));
    expect(bundledCadDir({ packaged: false, resourcesPath: '/R', appRoot: '/A' })).toBe(join('/A', 'cad'));
    const dir = tmp();
    const write = (text: string): void => writeFileSync(join(dir, 'pyproject.toml'), text);
    write('[project]\nname = "sv-cad"\nversion = "0.1.0"\n');
    expect(readBundledCadVersion(dir)).toBe('0.1.0');
    write('[project]\nversion = "0.1"\n');
    expect(readBundledCadVersion(dir)).toBeNull();
    write('[project]\nname = "sv-cad"\n');
    expect(readBundledCadVersion(dir)).toBeNull();
    const empty = tmp();
    mkdirSync(join(empty, 'x'));
    expect(readBundledCadVersion(empty)).toBeNull();
    // 開発の置き場の実物(site-vantage/cad/pyproject.toml)が読める。
    expect(readBundledCadVersion(join(process.cwd(), 'cad'))).toMatch(/^\d+\.\d+\.\d+$/);
  });
});
