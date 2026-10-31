// 入口の書き出し設定とレポートの置き場(詳細設計 §1.9・§1.16・§4.12・§4.18。単体試験仕様 test-unit/app-edit-core.yml の UT-553、
// test-unit/mask-fill-voxel.yml の UT-885、test-unit/per-volume-settings.yml の UT-1100・UT-1101)。
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  defaultStrengthDeg,
  EXPORT_DEFAULTS,
  fillColorRgb,
  newVolumeProcesses,
  reportPathFor,
  resolveExportSettings,
  resolveVolumePanorama,
  resolveVolumePointCloud,
  STRENGTH_CM_MAX,
  STRENGTH_CM_MIN,
  STRENGTH_DEG_MAX,
} from '@bundle-editor/core/geometry';
import { BundleEditorError } from '../src/errors.ts';
import { compareCloudProcess, comparePanoramaProcess, mask2dPanorama, overlapRanks } from '../src/mask/settings.ts';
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

describe('UT-1100 ボリュームの処理は省いた値を方式ごとの既定で埋め、新しいボリュームの既定は書き出し設定から写す', () => {
  it('UT-1100 1. defaultStrengthDeg は gaussian・fill・none が 1.0、mosaic が 1.0', () => {
    expect((['gaussian', 'mosaic', 'fill', 'none'] as const).map(defaultStrengthDeg)).toEqual([1.0, 1.0, 1.0, 1.0]);
  });

  it('UT-1100 2. resolveVolumePanorama・resolveVolumePointCloud の表', () => {
    expect([
      resolveVolumePanorama({ method: 'gaussian' }),
      resolveVolumePanorama({ method: 'mosaic', strengthDeg: 2.5 }),
      resolveVolumePanorama({ method: 'fill', fillColor: '#ABCDEF' }),
      resolveVolumePanorama({ method: 'none', strengthDeg: 0.1, fillColor: 'average' }),
    ]).toEqual([
      { method: 'gaussian', strengthDeg: 1.0, fillColor: '#808080' },
      { method: 'mosaic', strengthDeg: 2.5, fillColor: '#808080' },
      { method: 'fill', strengthDeg: 1.0, fillColor: '#abcdef' },
      { method: 'none', strengthDeg: 0.1, fillColor: 'average' },
    ]);
    expect([
      resolveVolumePointCloud({ method: 'cut' }),
      resolveVolumePointCloud({ method: 'blur', strengthCm: 30 }),
      resolveVolumePointCloud({ method: 'fill', fillColor: '#00FF00' }),
      resolveVolumePointCloud({ method: 'mosaic', strengthCm: 1, fillColor: 'average' }),
    ]).toEqual([
      { method: 'cut', strengthCm: 5, fillColor: '#808080' },
      { method: 'blur', strengthCm: 30, fillColor: '#808080' },
      { method: 'fill', strengthCm: 5, fillColor: '#00ff00' },
      { method: 'mosaic', strengthCm: 1, fillColor: 'average' },
    ]);
  });

  it('UT-1100 3. newVolumeProcesses と mask2dPanorama の表(fill の強さは方式ごとの既定で埋める)', () => {
    expect(newVolumeProcesses({})).toEqual({
      panorama: { method: 'gaussian', strengthDeg: 1.0, fillColor: '#808080' },
      pointCloud: { method: 'cut', strengthCm: 5, fillColor: '#808080' },
    });
    expect(newVolumeProcesses({ panorama: { method: 'fill', strengthDeg: 3, fillColor: 'average' }, pointCloud: { strengthCm: 12, fillColor: '#ABCDEF' } })).toEqual({
      panorama: { method: 'fill', strengthDeg: 1.0, fillColor: 'average' },
      pointCloud: { method: 'cut', strengthCm: 12, fillColor: '#abcdef' },
    });
    expect(newVolumeProcesses({ panorama: { method: 'mosaic', strengthDeg: 2.5 } }).panorama).toEqual({ method: 'mosaic', strengthDeg: 2.5, fillColor: '#808080' });
    expect(mask2dPanorama(resolveExportSettings({ panorama: { method: 'fill' } }))).toEqual({ method: 'fill', strengthDeg: 1.0, fillColor: '#808080' });
  });
});

describe('UT-1101 重なりの規則の比較と順位は、方式の強さ → 強さの大きさ → 並びの後ろの順に決まる', () => {
  const pano = (method: 'gaussian' | 'mosaic' | 'fill', strengthDeg: number) => ({ method, strengthDeg });
  const cloud = (method: 'cut' | 'blur' | 'mosaic' | 'fill', strengthCm: number) => ({ method, strengthCm });

  it('UT-1101 1. パノラマの比較の符号の表(fill > mosaic > gaussian、同じ方式は強さ、fill どうしは強さを見ない)', () => {
    const sign = (a: ReturnType<typeof pano>, b: ReturnType<typeof pano>): number => Math.sign(comparePanoramaProcess(a, b));
    expect([
      sign(pano('fill', 0.1), pano('mosaic', 5)),
      sign(pano('mosaic', 0.1), pano('gaussian', 5)),
      sign(pano('gaussian', 5), pano('fill', 0.1)),
      sign(pano('gaussian', 2), pano('gaussian', 1)),
      sign(pano('mosaic', 1), pano('mosaic', 2)),
      sign(pano('fill', 1), pano('fill', 5)),
      sign(pano('gaussian', 1), pano('gaussian', 1)),
    ]).toEqual([1, 1, -1, 1, -1, 0, 0]);
  });

  it('UT-1101 2. 点群の比較の符号の表(cut > fill > mosaic > blur、同じ方式は強さ、cut・fill どうしは強さを見ない)', () => {
    const sign = (a: ReturnType<typeof cloud>, b: ReturnType<typeof cloud>): number => Math.sign(compareCloudProcess(a, b));
    expect([
      sign(cloud('cut', 1), cloud('fill', 30)),
      sign(cloud('fill', 1), cloud('mosaic', 30)),
      sign(cloud('mosaic', 1), cloud('blur', 30)),
      sign(cloud('blur', 30), cloud('cut', 1)),
      sign(cloud('blur', 10), cloud('blur', 5)),
      sign(cloud('mosaic', 5), cloud('mosaic', 10)),
      sign(cloud('fill', 1), cloud('fill', 30)),
      sign(cloud('cut', 1), cloud('cut', 30)),
    ]).toEqual([1, 1, 1, -1, 1, -1, 0, 0]);
  });

  it('UT-1101 3. overlapRanks は並びの順位の列を返し、決まらない組は後ろを上にする', () => {
    const items = [pano('fill', 1), pano('gaussian', 1), pano('mosaic', 2), pano('fill', 5), pano('gaussian', 3), pano('mosaic', 2)];
    expect(overlapRanks(items, comparePanoramaProcess)).toEqual([5, 1, 3, 6, 2, 4]);
    expect(overlapRanks([], comparePanoramaProcess)).toEqual([]);
  });
});
