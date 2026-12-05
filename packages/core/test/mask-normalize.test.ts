// ボリュームと 2D マスクの正規化(詳細設計 §1.9・§4.12。単体試験仕様 test-unit/core-edit-entry.yml の UT-552、test-unit/core-vertical-volume.yml の UT-1167)。
// 入口の normalizeVolume・normalizeMask2d と、書き出しの計画(mask/plan.ts の planMask)の両方に同じ値を通して比べる。
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { normalizeMask2d, normalizeVolume } from '@bundle-editor/core/geometry';
import { Bundle } from '../src/bundle/bundle.ts';
import { BundleEditorError } from '../src/errors.ts';
import { planMask, type MaskPlan } from '../src/mask/plan.ts';
import { validateProject, type MaskProjectData } from '../src/project/schema.ts';
import { makeMaskBundle, makeMaskProject, makeTempDir, polygonMask2d, polygonVolume, rectMask2d, type MaskBundle, type TempDir } from './synth/index.ts';
import { H1, V1, V1_CROSSED } from './synth/vertical.ts';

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

// ---- 垂直のボリューム(詳細設計 §4.55。単体試験仕様 test-unit/core-vertical-volume.yml の UT-1167) ----

describe('UT-1167 normalizeVolume は垂直で局所座標の多角形・bounds とサイト座標の box・sphere・frame・向きを作り、水平は frame null で bounds が box と同じ', () => {
  it('UT-1167 1. V1', () => {
    const v = normalizeVolume(V1);
    expect(v.polygon).toEqual([
      [-1, 1],
      [1, 1],
      [1, 2],
      [-1, 2],
    ]);
    expect([v.zBottom, v.zTop]).toEqual([-0.25, 0.125]);
    expect(v.bounds).toEqual({ min: [-1, 1, -0.25], max: [1, 2, 0.125] });
    expect(v.box).toEqual({ min: [1.75, 0, 1], max: [2.125, 2, 2] });
    expect(v.sphere.center).toEqual([1.9375, 1, 1.5]);
    expect(Math.abs(v.sphere.radius - Math.hypot(0.1875, 1, 0.5))).toBeLessThanOrEqual(1e-12);
    expect(v.frame).toEqual({ origin: [2, 1], cos: 0, sin: 1 });
    expect(v.orientation).toBe('vertical');
  });

  it('UT-1167 2. H1 は frame null・horizontal で、bounds は box と等しく、box は V1 の box と等しい', () => {
    const h = normalizeVolume(H1);
    expect(h.frame).toBeNull();
    expect(h.orientation).toBe('horizontal');
    expect(h.bounds).toEqual(h.box);
    expect(h.box).toEqual(normalizeVolume(V1).box);
  });

  it('UT-1167 3. 自己交差する形は VOLUME_SELF_INTERSECT', () => {
    expect(() => normalizeVolume(V1_CROSSED)).toThrow(BundleEditorError);
    try {
      normalizeVolume(V1_CROSSED);
    } catch (e) {
      expect((e as BundleEditorError).code).toBe('VOLUME_SELF_INTERSECT');
    }
  });
});
