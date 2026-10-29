// 公開 API の入口(詳細設計 §3.1)と、試験コードがサンプル bundle を参照しないこと(詳細設計 §5.7)。
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as core from '@bundle-editor/core';

describe('UT-159 公開 API の入口は詳細設計 §3.1 の名前だけを export する', () => {
  it('UT-159 値の名前の集合が §3.1 の表の名前と完全一致する(型は数えない)', () => {
    expect(Object.keys(core).sort()).toEqual(
      [
        'ZipReader',
        'ZipWriter',
        'Bundle',
        'siteTransformOf',
        'toSitePose',
        'NvrArchive',
        'PotreeCloud',
        'decodeNode',
        'encodeNode',
        'PlyCloud',
        'MaskProject',
        'validateProject',
        'inspectBundle',
        'roundtrip',
        'exportBundle',
        'initProject',
        'BundleEditorError',
        'ERROR_CODES',
        'WARNING_CODES',
        'WORK_DIR_PREFIX',
      ].sort(),
    );
  });
});

/** dir の下の *.ts を再帰で集める。 */
function tsFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const path = join(dir, d.name);
    if (d.isDirectory()) return tsFiles(path);
    return d.isFile() && d.name.endsWith('.ts') ? [path] : [];
  });
}

describe('UT-160 試験コードはサンプル bundle を参照しない', () => {
  it('UT-160 各パッケージの test/ 以下の *.ts(この検査を除く)に temp/ を含むパス・サンプルの名前が無い', () => {
    const packages = join(process.cwd(), 'packages');
    const self = join(packages, 'core', 'test', 'index.test.ts');
    const files = readdirSync(packages, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .flatMap((d) => {
        const test = join(packages, d.name, 'test');
        try {
          return tsFiles(test);
        } catch {
          return [];
        }
      })
      .filter((path) => path !== self);
    expect(files.length).toBeGreaterThan(0);
    const offenders = files.filter((path) => /temp\/|kke-ns-test|level-scan/.test(readFileSync(path, 'utf8')));
    expect(offenders).toEqual([]);
  });
});
