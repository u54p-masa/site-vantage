// ボリュームと 2D マスクの正規化(詳細設計 §1.9・§4.12。単体試験仕様 test-unit/app-edit-core.yml の UT-552)。
// 入口の normalizeVolume・normalizeMask2d と、書き出しの計画(mask/plan.ts の planMask)の両方に同じ値を通して比べる。
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { normalizeMask2d, normalizeVolume } from '@bundle-editor/core/geometry';
import { Bundle } from '../src/bundle/bundle.ts';
import { BundleEditorError } from '../src/errors.ts';
import { planMask, type MaskPlan } from '../src/mask/plan.ts';
import { validateProject, type MaskProjectData } from '../src/project/schema.ts';
import { makeMaskBundle, makeMaskProject, makeTempDir, polygonMask2d, polygonVolume, rectMask2d, type MaskBundle, type TempDir } from './synth/index.ts';

let dir: TempDir;
let made: MaskBundle;
beforeEach(async () => {
  dir = await makeTempDir('be-mask-normalize-');
  made ??= await makeMaskBundle();
});
afterEach(async () => {
  await dir.dispose();
});

function projectOf(content: { volumes?: readonly Record<string, unknown>[]; masks2d?: readonly Record<string, unknown>[] }): MaskProjectData {
  return validateProject(makeMaskProject({ source: { fileName: 'in.bundle', size: made.bytes.length, serial: '777' }, ...content }));
}

async function planOf(project: MaskProjectData): Promise<MaskPlan> {
  const path = await dir.write(`in-${Math.random().toString(36).slice(2)}.bundle`, made.bytes);
  const bundle = await Bundle.open(path);
  try {
    return await planMask(bundle, project, () => undefined);
  } finally {
    await bundle.close();
  }
}

const rectVolume = (id: string, rotationDeg: number): Record<string, unknown> => ({
  id,
  name: id,
  shape: { type: 'rect', center: [1, 2], width: 2, depth: 4, rotationDeg },
  zBottom: 0,
  zTop: 2,
  pointCloud: 'cut',
  panorama: 'none',
});
const CW = [
  [0, 0],
  [0, 2],
  [2, 2],
  [2, 0],
] as const;
const CCW = [
  [0, 0],
  [2, 0],
  [2, 2],
  [0, 2],
] as const;

describe('UT-552 normalizeVolume・normalizeMask2d は移す前の planVolume・planMask2d と同じ値を返し、拒む形は同じコードで投げる', () => {
  it('UT-552 1. a・b は入口の結果と計画の値が深く等しい', async () => {
    const project = projectOf({
      volumes: [rectVolume('a', 0), rectVolume('b', 90), polygonVolume('c', CW, [0, 1], { panorama: 'none' }), polygonVolume('d', CCW, [0, 1], { panorama: 'none' })],
      masks2d: [rectMask2d('M1', { dataset: 'd0', index: 0 }, [-10, 10], [-10, 10]), rectMask2d('M2', { dataset: 'd0', index: 0 }, [0, 10], [170, -170])],
    });
    const plan = await planOf(project);
    expect(project.volumes.map(normalizeVolume)).toEqual(plan.volumes);
    expect(project.masks2d.map(normalizeMask2d)).toEqual(plan.masks2d);
  });

  it('UT-552 2. c は VOLUME_SELF_INTERSECT、d は MASK2D_ENCLOSES_POLE をどちらの経路でも同じ引数で投げる', async () => {
    const bowtie = projectOf({
      volumes: [
        polygonVolume(
          'X',
          [
            [0, 0],
            [2, 2],
            [2, 0],
            [0, 2],
          ],
          [0, 1],
        ),
      ],
    });
    const pole = projectOf({
      masks2d: [
        polygonMask2d('P', { dataset: 'd0', index: 0 }, [
          [80, 0],
          [80, 120],
          [80, -120],
        ]),
      ],
    });
    const errorOf = async (run: () => unknown): Promise<BundleEditorError> => {
      const error = await Promise.resolve().then(run).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(BundleEditorError);
      return error as BundleEditorError;
    };
    const c1 = await errorOf(() => normalizeVolume(bowtie.volumes[0]!));
    const c2 = await errorOf(() => planOf(bowtie));
    expect(c1.code).toBe('VOLUME_SELF_INTERSECT');
    expect([c2.code, c2.params]).toEqual([c1.code, c1.params]);
    const d1 = await errorOf(() => normalizeMask2d(pole.masks2d[0]!));
    const d2 = await errorOf(() => planOf(pole));
    expect(d1.code).toBe('MASK2D_ENCLOSES_POLE');
    expect([d2.code, d2.params]).toEqual([d1.code, d1.params]);
  });
});
