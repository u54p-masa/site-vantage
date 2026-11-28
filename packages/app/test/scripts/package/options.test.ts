// scripts/package/options.ts parsePackageOptions(詳細設計 §1.6。)。
import { describe, expect, it } from 'vitest';
import { builderConfig } from '../../../scripts/package/builder-config.ts';
import { PackageError } from '../../../scripts/package/fetch.ts';
import { exeName } from '../../../scripts/package/launcher.ts';
import { parsePackageOptions } from '../../../scripts/package/options.ts';

const ENV = 'SITE_VANTAGE_PACKAGE_MAX_MB';

describe('SITE_VANTAGE_PACKAGE_MAX_MB は既定 250 MiB で、正の整数でなければ止め、引数は --keep-work だけを受ける', () => {
  it('全体', () => {
    // a. 既定。
    expect(parsePackageOptions([], {})).toEqual({ maxBytes: 262_144_000, keepWork: false });
    // b. 正の整数。
    expect(['1', '250', '4096'].map((v) => parsePackageOptions([], { [ENV]: v }))).toEqual([
      { maxBytes: 1_048_576, keepWork: false },
      { maxBytes: 262_144_000, keepWork: false },
      { maxBytes: 4_294_967_296, keepWork: false },
    ]);
    // c. 正の整数でない。
    for (const v of ['0', '-1', '1.5', 'abc', '10MB']) expect(() => parsePackageOptions([], { [ENV]: v }), v).toThrow();
    // d. --keep-work。
    expect(parsePackageOptions(['--keep-work'], {}).keepWork).toBe(true);
    // e. 受けない引数(文言に含む)。
    expect(() => parsePackageOptions(['--keep'], {})).toThrow(/--keep\b/);
    expect(() => parsePackageOptions(['--keep-work', 'x'], {})).toThrow(/x/);
  });
});

describe('UT-335 パッケージの名前は site-vantage で、上限の環境変数は SITE_VANTAGE_PACKAGE_MAX_MB', () => {
  it('100 は 100 MiB、なしは既定、0・abc は失敗', () => {
    expect(parsePackageOptions([], { [ENV]: '100' }).maxBytes).toBe(100 * 1_048_576);
    expect(parsePackageOptions([], {}).maxBytes).toBe(250 * 1_048_576);
    for (const v of ['0', 'abc']) expect(() => parsePackageOptions([], { [ENV]: v }), v).toThrow(PackageError);
  });

  it('設定の製品名と出力の名前が site-vantage を使い、bundle-editor の語が無い', () => {
    const c = builderConfig({ work: '/w', electronVersion: '44.7.2', electronDist: '/d' });
    expect([c.productName, c.executableName]).toEqual(['site-vantage', 'site-vantage']);
    expect(exeName('1.0.0')).toBe('site-vantage-1.0.0-win-x64.exe');
    expect(JSON.stringify(c)).not.toContain('bundle-editor');
  });
});
