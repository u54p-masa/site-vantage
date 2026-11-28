// renderer/edit/export-form.ts(詳細設計 §4.26・§4.42・§5.25。test-unit/app-edit.yml の UT-615、app-edit-branches.yml の UT-W174、
// mask2d-process.yml の UT-1663)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { defaultOutputPath, entryLabel, occlusionOf, submitLabelKey } from '../../../src/renderer/edit/export-form.ts';
import { t } from './fixtures.ts';

describe('UT-615 書き出しのダイアログの値: 隠れの余裕は既定値で埋め、文言は未保存かで分かれ、出力の既定は <元の名前>_masked.bundle', () => {
  it('UT-615 1〜5', () => {
    expect(occlusionOf({})).toEqual({ marginPx: 2, toleranceM: 0.1 });
    expect(occlusionOf({ occlusion: { marginPx: 4 } })).toEqual({ marginPx: 4, toleranceM: 0.1 });
    expect([false, true].map((dirty) => t(submitLabelKey(dirty)))).toEqual(['書き出す', '保存して書き出す']);

    expect(defaultOutputPath('/d/site.bundle')).toBe('/d/site_masked.bundle');
    expect(defaultOutputPath('/d/SITE.BUNDLE')).toBe('/d/SITE_masked.bundle');
    const summary = { datasets: [{ position: 0, folder: 'd0', displayName: '1 階' }] } as never;
    expect(entryLabel('d0/pano/00012.nvr', summary)).toEqual({ kind: 'pano', dataset: '1 階', panorama: '00012' });
    expect(entryLabel('d0/cloud/octree.bin', summary)).toEqual({ kind: 'cloud', dataset: '1 階' });
  });

  it('UT-615 補 拡張子の外し方は path.parse の name と同じ', async () => {
    const { parse } = await import('node:path');
    for (const name of ['site.zip', 'site', '.bundle', 'a.b.bundle']) {
      expect(defaultOutputPath(`/d/${name}`)).toBe(`/d/${parse(name).name}_masked.bundle`);
    }
  });
});

describe('UT-W174 書き出しのダイアログの値の残りの枝: 要約に無いデータセットと点群でも地点でもないエントリ', () => {
  it('UT-W174 3. 要約に無いデータセットはフォルダ名で出し、地点でも点群でもないエントリは other', () => {
    const summary = { datasets: [{ position: 0, folder: 'd0', displayName: '1 階' }] } as never;
    expect(entryLabel('d9/pano/00001.nvr', summary)).toEqual({ kind: 'pano', dataset: 'd9', panorama: '00001' });
    expect(entryLabel('d0/info.json', summary)).toEqual({ kind: 'other', entry: 'd0/info.json' });
    expect(entryLabel('manifest.json', summary)).toEqual({ kind: 'other', entry: 'manifest.json' });
  });
});

describe('UT-1663 export-form は処理の値を持たず、隠れの余裕の表示・文言・出力先だけを扱う', () => {
  it('UT-1663 1. export する関数の名前の集合が完全一致する', () => {
    const src = readFileSync(join(process.cwd(), 'packages/bundle-editor-app/src/renderer/edit/export-form.ts'), 'utf8');
    expect([...src.matchAll(/^export function (\w+)/gm)].map((m) => m[1]).sort()).toEqual(['defaultOutputPath', 'entryLabel', 'occlusionOf', 'submitLabelKey']);
  });
});

describe('UT-2006 defaultOutputPath の拡張子は入力の種類で決まり、省略は bundle', () => {
  it('UT-2006 a〜f', () => {
    expect(defaultOutputPath('/d/a.nvd', 'nvd')).toBe('/d/a_masked.nvd');
    expect(defaultOutputPath('/d/a.NVD', 'nvd')).toBe('/d/a_masked.nvd');
    expect(defaultOutputPath('/d/a.zip', 'nvd')).toBe('/d/a_masked.nvd');
    expect(defaultOutputPath('/d/a.bundle')).toBe('/d/a_masked.bundle');
    expect(defaultOutputPath('/d/a.bundle', 'bundle')).toBe('/d/a_masked.bundle');
    expect(defaultOutputPath('/d/a.nvd', 'bundle')).toBe('/d/a_masked.bundle');
  });
});
