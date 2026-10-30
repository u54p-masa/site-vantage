// renderer/edit/export-form.ts(詳細設計 §4.26・§5.25。test-unit/app-edit.yml の UT-615、app-edit-branches.yml の UT-W174)。
// 既定値は幾何の入口の EXPORT_DEFAULTS を差し替えて試す(gaussian 1.0・mosaic 2.0)。
import { describe, expect, it, vi } from 'vitest';
import {
  defaultOutputPath,
  entryLabel,
  initialExportForm,
  occlusionOf,
  strengthEnabled,
  submitLabelKey,
  switchMethod,
  writeExportForm,
} from '../../../src/renderer/edit/export-form.ts';
import { t, v0 } from './fixtures.ts';

vi.mock('@bundle-editor/core/geometry', async (original) => {
  const actual = await original<typeof import('@bundle-editor/core/geometry')>();
  return {
    ...actual,
    EXPORT_DEFAULTS: { ...actual.EXPORT_DEFAULTS, panorama: { method: 'gaussian', strengthDeg: { gaussian: 1.0, mosaic: 2.0 } } },
  };
});

describe('UT-615 書き出しのダイアログの値: 初期値は既定値で埋め、強さは前の方式の既定値のままなら替え、書き込むのは 3 つの設定だけで、出力の既定は <元の名前>_masked.bundle', () => {
  it('UT-615 1〜5', () => {
    expect(initialExportForm({})).toEqual({ method: 'gaussian', strengthDeg: 1.0, color: 'average' });
    expect(occlusionOf({})).toEqual({ marginPx: 2, toleranceM: 0.1 });

    expect(switchMethod({ method: 'gaussian', strengthDeg: 1.0, color: 'average' }, 'mosaic').strengthDeg).toBe(2.0);
    expect(switchMethod({ method: 'gaussian', strengthDeg: 1.5, color: 'average' }, 'mosaic').strengthDeg).toBe(1.5);
    expect(strengthEnabled(switchMethod({ method: 'mosaic', strengthDeg: 2.0, color: 'average' }, 'fill'))).toBe(false);

    const value = v0();
    const written = writeExportForm(value.export, { method: 'mosaic', strengthDeg: 2.5, color: 'gray' });
    expect(written['panorama']).toEqual({ method: 'mosaic', strengthDeg: 2.5 });
    expect(written['pointCloud']).toEqual({ color: 'gray' });
    expect(written.occlusion).toBe(value.export.occlusion);
    expect(written['x']).toBe(value.export['x']);

    const labels = [
      [false, false],
      [true, false],
      [false, true],
      [true, true],
    ].map(([dirty, changed]) => t(submitLabelKey(dirty!, changed!)));
    expect(labels).toEqual(['書き出す', '保存して書き出す', '保存して書き出す', '保存して書き出す']);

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

describe('UT-W174 書き出しのダイアログの値の残りの枝: 塗りつぶしの強さの初期値、塗りつぶしの書き込み、要約に無いデータセットと点群でも地点でもないエントリ', () => {
  it('UT-W174 1. 塗りつぶしの強さはプロジェクトの値、無ければ既定の方式の既定値', () => {
    expect(initialExportForm({ panorama: { method: 'fill', strengthDeg: 7 } })).toEqual({ method: 'fill', strengthDeg: 7, color: 'average' });
    expect(initialExportForm({ panorama: { method: 'fill' } })).toEqual({ method: 'fill', strengthDeg: 1.0, color: 'average' });
  });

  it('UT-W174 2. 塗りつぶしの書き込みは強さを書かず、持っていた強さを残す', () => {
    const value = { panorama: { method: 'gaussian' as const, strengthDeg: 3 } };
    expect(writeExportForm(value, { method: 'fill', strengthDeg: 9, color: 'gray' })['panorama']).toEqual({ method: 'fill', strengthDeg: 3 });
    expect(writeExportForm({}, { method: 'fill', strengthDeg: 9, color: 'gray' })['panorama']).toEqual({ method: 'fill' });
    expect(writeExportForm(value, { method: 'mosaic', strengthDeg: 9, color: 'gray' })['panorama']).toEqual({ method: 'mosaic', strengthDeg: 9 });
  });

  it('UT-W174 3. 要約に無いデータセットはフォルダ名で出し、地点でも点群でもないエントリは other', () => {
    const summary = { datasets: [{ position: 0, folder: 'd0', displayName: '1 階' }] } as never;
    expect(entryLabel('d9/pano/00001.nvr', summary)).toEqual({ kind: 'pano', dataset: 'd9', panorama: '00001' });
    expect(entryLabel('d0/info.json', summary)).toEqual({ kind: 'other', entry: 'd0/info.json' });
    expect(entryLabel('manifest.json', summary)).toEqual({ kind: 'other', entry: 'manifest.json' });
  });
});
