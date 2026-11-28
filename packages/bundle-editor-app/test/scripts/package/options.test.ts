// scripts/package/options.ts parsePackageOptions(詳細設計 §3.17。test-unit/app-package.yml の UT-695)。
import { describe, expect, it } from 'vitest';
import { parsePackageOptions } from '../../../scripts/package/options.ts';

const ENV = 'BUNDLE_EDITOR_PACKAGE_MAX_MB';

describe('UT-695 入口の読み方: BUNDLE_EDITOR_PACKAGE_MAX_MB は既定 250 MiB で、正の整数でなければ止め、引数は --keep-work だけを受ける', () => {
  it('UT-695 a〜e', () => {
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
