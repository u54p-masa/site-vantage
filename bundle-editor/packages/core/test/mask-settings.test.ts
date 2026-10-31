// 入口の書き出し設定とレポートの置き場(詳細設計 §1.9・§1.16・§4.12・§4.18。単体試験仕様 test-unit/app-edit-core.yml の UT-553、
// test-unit/mask-fill-voxel.yml の UT-885)。
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  EXPORT_DEFAULTS,
  fillColorRgb,
  reportPathFor,
  resolveExportSettings,
  STRENGTH_CM_MAX,
  STRENGTH_CM_MIN,
  STRENGTH_DEG_MAX,
} from '@bundle-editor/core/geometry';
import { BundleEditorError } from '../src/errors.ts';
import { exportBundle } from '../src/pipeline/pipeline.ts';
import { validateProject } from '../src/project/schema.ts';
import { makeMaskBundle, makeMaskProject, makeTempDir, maskProjectText, type TempDir } from './synth/index.ts';

let dir: TempDir;
beforeEach(async () => {
  dir = await makeTempDir('be-mask-settings-');
});
afterEach(async () => {
  await dir.dispose();
});

describe('UT-553 入口の書き出し設定の既定値・解決・強さの上限・レポートの置き場は書き出しの値と同じ', () => {
  it.each([
    ['a', {}, ['gaussian', 1.0, '#808080', 5, 2, 0.1]],
    ['b', { panorama: { method: 'mosaic' } }, ['mosaic', 1.0, '#808080', 5, 2, 0.1]],
    ['c', { panorama: { method: 'fill', strengthDeg: 3, fillColor: 'average' } }, ['fill', null, 'average', 5, 2, 0.1]],
    [
      'd',
      { panorama: { method: 'gaussian', strengthDeg: 5, fillColor: '#FFAA00' }, pointCloud: { strengthCm: 12 }, occlusion: { marginPx: 0, toleranceM: 0 } },
      ['gaussian', 5, '#ffaa00', 12, 0, 0],
    ],
  ] as const)('UT-553 1. %s の解決が UT-232 の期待と一致する', (_, value, want) => {
    const s = resolveExportSettings(value);
    expect([s.panorama.method, s.panorama.strengthDeg, s.panorama.fillColor, s.pointCloud.strengthCm, s.occlusion.marginPx, s.occlusion.toleranceM]).toEqual(want);
    expect(EXPORT_DEFAULTS.occlusion).toEqual({ marginPx: 2, toleranceM: 0.1 });
  });

  it('UT-553 2. STRENGTH_DEG_MAX は 5 で、validateProject が 5 を通し 5.0001 を拒む', () => {
    expect(STRENGTH_DEG_MAX).toBe(5);
    const project = (strengthDeg: number) => makeMaskProject({ source: { fileName: 'a.bundle', size: 1, serial: '1' }, export: { panorama: { strengthDeg } } });
    expect(() => validateProject(project(5))).not.toThrow();
    expect(() => validateProject(project(5.0001))).toThrow();
  });

  it('UT-553 3. マスクの無いプロジェクトの書き出しのレポートのパスは reportPathFor(出力) と等しい', async () => {
    const made = await makeMaskBundle();
    const input = await dir.write('in.bundle', made.bytes);
    const project = await dir.write('in.mask.json', maskProjectText(makeMaskProject({ source: { fileName: 'in.bundle', size: made.bytes.length, serial: '777' } })));
    const output = `${dir.path}/out.bundle`;
    const result = await exportBundle({ input, project, output, pool: 'inline' });
    expect(result.reportPath).toBe(reportPathFor(output));
  });
});

describe('UT-885 既定値は fillColor #808080・strengthCm 5、強さ(cm)の範囲は 1〜30、fillColor は小文字にそろえ、#rrggbb を 8 ビットの色へ直す', () => {
  it('UT-885 1. 既定値と強さ(cm)の範囲の定数', () => {
    expect([EXPORT_DEFAULTS.panorama.fillColor, EXPORT_DEFAULTS.pointCloud.strengthCm, STRENGTH_CM_MIN, STRENGTH_CM_MAX]).toEqual(['#808080', 5, 1, 30]);
  });

  it('UT-885 2. fillColor は #abcdef・average・#808080、strengthCm は 1・30・5', () => {
    const fill = ['#AbCdEf', 'average', undefined].map((fillColor) => resolveExportSettings(fillColor === undefined ? {} : { panorama: { fillColor } }).panorama.fillColor);
    expect(fill).toEqual(['#abcdef', 'average', '#808080']);
    const cm = [1, 30, undefined].map((strengthCm) => resolveExportSettings(strengthCm === undefined ? {} : { pointCloud: { strengthCm } }).pointCloud.strengthCm);
    expect(cm).toEqual([1, 30, 5]);
  });

  it('UT-885 3. #rrggbb を 8 ビットの色へ直す', () => {
    expect(['#808080', '#000000', '#ffffff', '#AbCdEf', '#1f2a44'].map(fillColorRgb)).toEqual([
      [128, 128, 128],
      [0, 0, 0],
      [255, 255, 255],
      [171, 205, 239],
      [31, 42, 68],
    ]);
  });

  it('UT-885 4. validateProject は strengthCm の上限を通し、上限 + 1 を PROJECT_INVALID にする', () => {
    const project = (strengthCm: number) => makeMaskProject({ source: { fileName: 'a.bundle', size: 1, serial: '1' }, export: { pointCloud: { strengthCm } } });
    expect(() => validateProject(project(STRENGTH_CM_MAX))).not.toThrow();
    const error = (() => {
      try {
        validateProject(project(STRENGTH_CM_MAX + 1));
      } catch (e) {
        return e;
      }
      return null;
    })();
    expect(error).toBeInstanceOf(BundleEditorError);
    expect((error as BundleEditorError).code).toBe('PROJECT_INVALID');
  });
});

describe('UT-W330 fillColor を 8 ビットの色へ直す関数は、average でも #rrggbb でもない書き方を RangeError にする', () => {
  it('UT-W330 1. 書き方の違う 5 つはどれも RangeError を投げる', () => {
    for (const fillColor of ['#ff00', 'red', '#80808g', '#8080800', '']) {
      expect(() => fillColorRgb(fillColor), fillColor).toThrow(RangeError);
    }
  });

  it('UT-W330 2. 対照の average は null を返す', () => {
    expect(fillColorRgb('average')).toBeNull();
  });
});
