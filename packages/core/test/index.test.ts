// 公開 API の入口(詳細設計 §3.1)と、試験コードがサンプル bundle を参照しないこと(詳細設計 §5.7)。
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as core from '@bundle-editor/core';
import { defaultProjectPath, initProject } from '@bundle-editor/core';
import { makeBundle } from './synth/bundle.ts';
import { makeTempDir } from './synth/util.ts';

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
        'defaultProjectPath',
        'PanoramaMaskSession',
        'checkExportOutput',
        'collectCloudPreview',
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

describe('UT-404 公開の defaultProjectPath は隣の <bundle 名>.mask.json を返し、initProject の既定の書き先と同じ', () => {
  it('UT-404 拡張子 .bundle を大文字小文字を問わず除き、initProject の既定と一致する', async () => {
    expect(defaultProjectPath('/d/site.bundle')).toBe('/d/site.mask.json');
    expect(defaultProjectPath('/d/SITE.BUNDLE')).toBe('/d/SITE.mask.json');
    expect(defaultProjectPath('/d/site.zip')).toBe('/d/site.zip.mask.json');
    const tmp = await makeTempDir('be-index-');
    try {
      const path = await tmp.write('site.bundle', makeBundle().bytes);
      const result = await initProject(path);
      expect(result.path).toBe(defaultProjectPath(path));
    } finally {
      await tmp.dispose();
    }
  });
});
