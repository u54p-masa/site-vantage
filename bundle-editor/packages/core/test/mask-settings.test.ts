// 入口の書き出し設定とレポートの置き場(詳細設計 §1.9・§4.12・§4.18。単体試験仕様 test-unit/app-edit-core.yml の UT-553)。
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EXPORT_DEFAULTS, reportPathFor, resolveExportSettings, STRENGTH_DEG_MAX } from '@bundle-editor/core/geometry';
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
    ['a', {}, ['gaussian', 1.0, 'average', 2, 0.1]],
    ['b', { panorama: { method: 'mosaic' } }, ['mosaic', 1.0, 'average', 2, 0.1]],
    ['c', { panorama: { method: 'fill', strengthDeg: 3 } }, ['fill', null, 'average', 2, 0.1]],
    [
      'd',
      { panorama: { method: 'gaussian', strengthDeg: 5 }, pointCloud: { color: 'gray' }, occlusion: { marginPx: 0, toleranceM: 0 } },
      ['gaussian', 5, 'gray', 0, 0],
    ],
  ] as const)('UT-553 1. %s の解決が UT-232 の期待と一致する', (_, value, want) => {
    const s = resolveExportSettings(value);
    expect([s.panorama.method, s.panorama.strengthDeg, s.pointCloud.color, s.occlusion.marginPx, s.occlusion.toleranceM]).toEqual(want);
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

describe('exportBundle の onCommitted は bundle とレポートを改名した直後に 1 度ずつ知らせる(詳細設計 §3.12)', () => {
  it('改名の順に bundle → report で、知らせた時点でそのファイルが在る', async () => {
    const made = await makeMaskBundle();
    const input = await dir.write('in.bundle', made.bytes);
    const project = await dir.write('in.mask.json', maskProjectText(makeMaskProject({ source: { fileName: 'in.bundle', size: made.bytes.length, serial: '777' } })));
    const output = `${dir.path}/out.bundle`;
    const events: { kind: string; path: string; exists: boolean }[] = [];
    const { existsSync } = await import('node:fs');
    const result = await exportBundle({ input, project, output, pool: 'inline', onCommitted: (e) => events.push({ ...e, exists: existsSync(e.path) }) });
    expect(events).toEqual([
      { kind: 'bundle', path: output, exists: true },
      { kind: 'report', path: result.reportPath, exists: true },
    ]);
  });
});
