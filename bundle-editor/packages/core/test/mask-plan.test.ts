// マスクの計画(詳細設計 §4.12。単体試験仕様 test-unit/mask-plan.yml の UT-232〜UT-241・UT-W70・UT-W71、test-unit/mask-fill-voxel.yml の UT-886・UT-887、test-unit/core-vertical-volume.yml の UT-1173)。
// 計画は makeMaskBundle で作った bundle を Bundle.open で開き、makeMaskProject の値を validateProject に通して mask/plan.ts に渡して作る。
import { mkdir, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Bundle } from '../src/bundle/bundle.ts';
import { BundleEditorError, ERROR_CODES, type BundleWarning } from '../src/errors.ts';
import { signedArea } from '../src/mask/geometry.ts';
import { aggregatePlys, EXPORT_DEFAULTS, planMask, type MaskPlan } from '../src/mask/plan.ts';
import type { Point2 } from '../src/mask/types.ts';
import { exportBundle } from '../src/pipeline/pipeline.ts';
import { validateProject } from '../src/project/schema.ts';
import { V1 } from './synth/vertical.ts';
import {
  BOWTIE_POINTS,
  makeMaskBundle,
  makeMaskProject,
  makeTempDir,
  maskProjectText,
  POLE_POINTS,
  polygonMask2d,
  polygonVolume,
  prismVolume,
  rectMask2d,
  rotationZTransform,
  toV2Volume,
  type MakeMaskBundleOptions,
  type MakeMaskPotreeOptions,
  type MaskBundle,
  type MaskDatasetSpec,
  type TempDir,
} from './synth/index.ts';

let dir: TempDir;
beforeEach(async () => {
  dir = await makeTempDir('be-mask-plan-');
});
afterEach(async () => {
  await dir.dispose();
});

/** 作った bundle を名前ごとに使い回す(nvr の符号化に sharp を使うため)。 */
const bundles = new Map<string, Promise<MaskBundle>>();
function bundleOf(key: string, options: MakeMaskBundleOptions = {}): Promise<MaskBundle> {
  let made = bundles.get(key);
  if (made === undefined) {
    made = makeMaskBundle(options);
    bundles.set(key, made);
  }
  return made;
}

/** 合成 bundle K。 */
const bundleK = (): Promise<MaskBundle> => bundleOf('K');

/** site_transform が単位のデータセット 1 つ(パノラマは nvr の無いもの 1 つ)。 */
function singleDataset(potree: MakeMaskPotreeOptions, siteTransform = rotationZTransform(0)): MakeMaskBundleOptions {
  const spec: MaskDatasetSpec = { folder: 'd0', format: 'equirect', siteTransform, panoramas: [{ name: '00000', nvr: false }], potree, ply: null };
  return { datasets: () => [spec] };
}

/** UT-236・UT-237 の点群(boundingBox [0,0,0]〜[8,8,8]、実ノード r・r0・r4・r7・r00・r07)。 */
const TREE_POTREE: MakeMaskPotreeOptions = {
  boundingBox: { min: [0, 0, 0], max: [8, 8, 8] },
  offset: [0, 0, 0],
  nodes: {
    r00: [{ position: [0.5, 0.5, 0.5] }],
    r07: [{ position: [3, 3, 3] }],
    r4: [{ position: [5, 1, 1] }],
    r7: [{ position: [6, 6, 6] }],
  },
};

interface Planned {
  readonly plan: MaskPlan;
  readonly warnings: BundleWarning[];
}

/** bundle を一時フォルダに書いて開き、プロジェクトの値で計画を作る。 */
async function plan(
  made: MaskBundle,
  content: {
    readonly volumes?: readonly Record<string, unknown>[];
    readonly masks2d?: readonly Record<string, unknown>[];
    readonly export?: Record<string, unknown>;
  },
): Promise<Planned> {
  const path = await dir.write(`in-${Math.random().toString(36).slice(2)}.bundle`, made.bytes);
  const project = validateProject(makeMaskProject({ source: { fileName: 'in.bundle', size: made.bytes.length, serial: '777' }, ...content }));
  const bundle = await Bundle.open(path);
  try {
    const warnings: BundleWarning[] = [];
    return { plan: await planMask(bundle, project, (w) => warnings.push(w)), warnings };
  } finally {
    await bundle.close();
  }
}

const planError = async (made: MaskBundle, content: Parameters<typeof plan>[1]): Promise<BundleEditorError> => {
  const error = await plan(made, content).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(BundleEditorError);
  return error as BundleEditorError;
};

const panoKeys = (p: MaskPlan): string[] => p.panoramas.map((x) => `${x.folder}/${x.panorama}`);
const candidateNames = (p: MaskPlan, folder = 'd0'): string[] =>
  [...(p.clouds.find((c) => c.folder === folder)?.candidates.map((c) => c.name) ?? [])].sort();

const MASK_D0_0 = rectMask2d('M1', { dataset: 'd0', index: 0 }, [-10, 10], [-10, 10]);

describe('UT-232 計画は書き出し設定を既定値で埋め、強さは方式ごとの既定、fill では null にする', () => {
  const cases: [string, Record<string, unknown>, readonly [string, number | null, string, number, number, number]][] = [
    ['a', {}, ['gaussian', 1.0, '#808080', 5, 2, 0.1]],
    ['b', { panorama: { method: 'mosaic' } }, ['mosaic', 1.0, '#808080', 5, 2, 0.1]],
    ['c', { panorama: { method: 'fill', strengthDeg: 3, fillColor: '#AbCdEf' } }, ['fill', null, '#abcdef', 5, 2, 0.1]],
    [
      'd',
      { panorama: { method: 'gaussian', strengthDeg: 5, fillColor: 'average' }, pointCloud: { strengthCm: 30 }, occlusion: { marginPx: 0, toleranceM: 0 } },
      ['gaussian', 5, 'average', 30, 0, 0],
    ],
  ];
  it.each(cases)('UT-232 1. %s の設定が (method, strengthDeg, fillColor, strengthCm, marginPx, toleranceM) の期待と一致する', async (_, exportValue, want) => {
    const { plan: p } = await plan(await bundleK(), { masks2d: [MASK_D0_0], export: exportValue });
    const s = p.settings;
    expect([s.panorama.method, s.panorama.strengthDeg, s.panorama.fillColor, s.pointCloud.strengthCm, s.occlusion.marginPx, s.occlusion.toleranceM]).toEqual(want);
    // パノラマへ渡す設定も同じ値。
    expect(p.panoramas[0]?.job.settings).toEqual(s);
  });

  it('UT-232 2. EXPORT_DEFAULTS が a の値(strengthDeg は gaussian 1.0・mosaic 1.0、fillColor #808080、strengthCm 5、点群の fillColor #808080)と一致する', () => {
    expect(EXPORT_DEFAULTS).toEqual({
      panorama: { method: 'gaussian', strengthDeg: { gaussian: 1.0, mosaic: 1.0 }, fillColor: '#808080' },
      pointCloud: { strengthCm: 5, fillColor: '#808080' },
      occlusion: { marginPx: 2, toleranceM: 0.1 },
    });
  });
});

describe('UT-233 ボリュームの rect は反時計回りの 4 頂点に、polygon は反時計回りにそろえ、外接箱を持たせる', () => {
  const rectVolume = (id: string, rotationDeg: number): Record<string, unknown> => ({
    id,
    name: id,
    shape: { type: 'rect', center: [1, 2], width: 2, depth: 4, rotationDeg },
    zBottom: 0,
    zTop: 2,
    pointCloud: 'cut',
    panorama: 'none',
  });
  const CW: Point2[] = [
    [0, 0],
    [0, 2],
    [2, 2],
    [2, 0],
  ];
  const CCW: Point2[] = [
    [0, 0],
    [2, 0],
    [2, 2],
    [0, 2],
  ];

  it('UT-233 1〜3. rect の頂点の集合・反時計回り・巡回の並び・外接箱と外接球', async () => {
    const { plan: p } = await plan(await bundleK(), {
      volumes: [
        rectVolume('a', 0),
        rectVolume('b', 90),
        polygonVolume('c', CW, [0, 1], { panorama: 'none' }),
        polygonVolume('d', CCW, [0, 1], { panorama: 'none' }),
      ],
    });
    const [a, b, c, d] = p.volumes;
    const near = (got: readonly Point2[] | undefined, want: readonly Point2[]): void => {
      expect(got).toHaveLength(want.length);
      for (const w of want) expect(got?.some((g) => Math.abs(g[0] - w[0]) <= 1e-9 && Math.abs(g[1] - w[1]) <= 1e-9)).toBe(true);
    };
    // 1. 頂点の集合。
    near(a?.polygon, [
      [0, 0],
      [2, 0],
      [2, 4],
      [0, 4],
    ]);
    near(b?.polygon, [
      [-1, 1],
      [3, 1],
      [3, 3],
      [-1, 3],
    ]);
    // 2. どれも反時計回り。c は d と同じ巡回の並び(先頭を保って逆にする)。
    for (const v of [a, b, c, d]) expect(signedArea(v?.polygon ?? [])).toBeGreaterThan(0);
    expect(c?.polygon).toEqual(CCW);
    expect(d?.polygon).toEqual(CCW);
    // 3. 外接箱と外接球。
    expect(a?.box.min.map((n) => Math.round(n * 1e9) / 1e9)).toEqual([0, 0, 0]);
    expect(a?.box.max.map((n) => Math.round(n * 1e9) / 1e9)).toEqual([2, 4, 2]);
    for (const v of [a, b, c, d]) {
      if (v === undefined) throw new Error('ボリュームが足りない');
      for (let corner = 0; corner < 8; corner++) {
        const q = [corner & 4 ? v.box.max[0] : v.box.min[0], corner & 2 ? v.box.max[1] : v.box.min[1], corner & 1 ? v.box.max[2] : v.box.min[2]];
        const dist = Math.hypot(q[0]! - v.sphere.center[0], q[1]! - v.sphere.center[1], q[2]! - v.sphere.center[2]);
        expect(dist).toBeLessThanOrEqual(v.sphere.radius + 1e-9);
      }
    }
  });
});

describe('UT-234 2D マスクの対象はフォルダ名とパノラマの番号で引き、無ければ MASK2D_TARGET_NOT_FOUND、nvr が無ければ警告して外す', () => {
  const variant = (): Promise<MaskBundle> =>
    bundleOf('UT-234', {
      datasets: (d) => [
        { ...d[0]!, panoramas: [...d[0]!.panoramas, { name: '00007', info: false, nvr: false }] },
        { ...d[1]!, panoramas: [d[1]!.panoramas[0]!, { ...d[1]!.panoramas[1]!, nvr: false }] },
      ],
    });
  const m1 = (dataset: string, index: number): Record<string, unknown> => rectMask2d('M1', { dataset, index }, [-10, 10], [-10, 10]);

  it('UT-234 1. a は d0 のパノラマ 1 に M1 を持つ計画になる', async () => {
    const { plan: p, warnings } = await plan(await variant(), { masks2d: [m1('d0', 1)] });
    expect(panoKeys(p)).toEqual(['d0/1']);
    expect(p.panoramas[0]?.job.masks2d.map((m) => m.id)).toEqual(['M1']);
    expect(warnings).toEqual([]);
  });

  it.each([
    ['b', 'nothing', 0],
    ['c', 'd0', 99999],
    ['e', 'd0', 7],
  ] as const)('UT-234 2. %s は MASK2D_TARGET_NOT_FOUND { id: M1, dataset: %s, index: %s }', async (_, dataset, index) => {
    const error = await planError(await variant(), { masks2d: [m1(dataset, index)] });
    expect(error.code).toBe(ERROR_CODES.MASK2D_TARGET_NOT_FOUND);
    expect(error.params).toEqual({ id: 'M1', dataset, index });
  });

  it('UT-234 3. d は警告 MASK2D_NVR_MISSING を 1 件出し、計画のどのパノラマにも M1 が無い', async () => {
    const { plan: p, warnings } = await plan(await variant(), { masks2d: [m1('d1', 1)] });
    expect(warnings).toEqual([
      { code: 'MASK2D_NVR_MISSING', params: { id: 'M1', dataset: 'd1', panorama: '00001', entry: 'd1/pano/00001.nvr' } },
    ]);
    expect(p.panoramas.flatMap((x) => x.job.masks2d.map((m) => m.id))).toEqual([]);
    expect(p.masks2d.map((m) => m.id)).toEqual(['M1']);
  });
});

describe('UT-235 開くパノラマは「ぼかす」のボリュームがあれば nvr の有る全部(hidden を含む)、無ければ 2D マスクの対象だけ', () => {
  const variant = (): Promise<MaskBundle> =>
    bundleOf('UT-235', { datasets: (d) => [d[0]!, { ...d[1]!, panoramas: [d[1]!.panoramas[0]!, { ...d[1]!.panoramas[1]!, nvr: false }] }] });
  const far = (id: string, panorama: 'blur' | 'none'): Record<string, unknown> => prismVolume(id, [100, 101], [100, 101], [0, 1], { panorama });

  it('UT-235 1. 開くパノラマの集合が a・b・c・d の期待と完全一致する', async () => {
    const made = await variant();
    const a = await plan(made, { volumes: [far('V1', 'blur')] });
    expect(panoKeys(a.plan)).toEqual(['d0/0', 'd0/1', 'd0/2', 'd1/0']);
    const b = await plan(made, { volumes: [far('V1', 'none')], masks2d: [rectMask2d('M1', { dataset: 'd0', index: 2 }, [0, 1], [0, 1])] });
    expect(panoKeys(b.plan)).toEqual(['d0/2']);
    const c = await plan(made, { volumes: [far('V1', 'none')] });
    expect(panoKeys(c.plan)).toEqual([]);
    const d = await plan(made, {
      masks2d: [rectMask2d('M1', { dataset: 'd0', index: 0 }, [0, 1], [0, 1]), rectMask2d('M2', { dataset: 'd0', index: 0 }, [2, 3], [2, 3])],
    });
    expect(panoKeys(d.plan)).toEqual(['d0/0']);
    expect(d.plan.panoramas[0]?.job.masks2d.map((m) => m.id)).toEqual(['M1', 'M2']);
  });

  it('UT-235 2. a の各パノラマに渡す姿勢が PanoramaInfo のサイト座標の値と等しく、ボリュームは「ぼかす」のものだけ', async () => {
    const made = await variant();
    const { plan: p } = await plan(made, { volumes: [far('V1', 'blur'), far('V2', 'none')] });
    const path = await dir.write('pose.bundle', made.bytes);
    const bundle = await Bundle.open(path);
    try {
      for (const x of p.panoramas) {
        const info = bundle.datasets[x.dataset]?.panoramas.find((q) => q.index === x.panorama);
        expect(x.job.sitePosition).toEqual(info?.sitePosition);
        expect(x.job.siteQuaternion).toEqual(info?.siteQuaternion);
        expect(x.job.entry).toBe(info?.nvrEntry?.name);
        expect(x.entryIndex).toBe(info?.nvrEntry?.index);
        expect(x.job.volumes.map((v) => v.id)).toEqual(['V1']);
      }
      // zip の中の nvr の順。
      const order = p.panoramas.map((x) => x.entryIndex);
      expect(order).toEqual([...order].sort((m, n) => m - n));
    } finally {
      await bundle.close();
    }
  });
});

describe('UT-236 点群の候補はサイト座標の箱でデータセット・ノードの順に絞り、接する箱も候補にし、候補の無いデータセットは写す', () => {
  const tree = (): Promise<MaskBundle> => bundleOf('tree', singleDataset(TREE_POTREE));

  it.each([
    ['a', [0.5, 1.5], [0.5, 1.5], [0.5, 1.5], ['r', 'r0', 'r00']],
    ['b', [4, 5], [0, 1], [0, 1], ['r', 'r0', 'r4']],
    ['d', [7, 7.5], [7, 7.5], [7, 7.5], ['r', 'r7']],
    ['e', [1, 2], [1, 2], [1, 2], ['r', 'r0', 'r00', 'r07']],
  ] as const)('UT-236 1. %s の候補ノードの集合が期待と完全一致する', async (_, x, y, z, want) => {
    const { plan: p } = await plan(await tree(), { volumes: [prismVolume('V', x, y, z)] });
    expect(candidateNames(p)).toEqual([...want]);
    // 候補は hierarchy.bin の記録の順(根から幅優先)。
    expect(p.clouds[0]?.candidates[0]?.name).toBe('r');
  });

  it('UT-236 2. c は候補が無く、そのデータセットの cloud/ を写す計画になる', async () => {
    const { plan: p } = await plan(await tree(), { volumes: [prismVolume('V', [9, 10], [9, 10], [9, 10])] });
    expect(p.clouds).toEqual([]);
  });
});

describe('UT-237 色の集計の候補は、候補ノードのうち点群への処理が blur・mosaic のボリュームか、fillColor が average の fill のボリュームと交わるものだけ', () => {
  const V1 = prismVolume('V1', [0.5, 1.5], [0.5, 1.5], [0.5, 1.5], { pointCloud: 'cut' });
  const V2 = (pointCloud: 'fill' | 'blur' | 'mosaic' | 'cut') => prismVolume('V2', [7, 7.5], [7, 7.5], [7, 7.5], { pointCloud });
  const cases = [
    ['a', 'fill', 'average', ['r', 'r7'], [], ['V2']],
    ['b', 'fill', null, [], [], []],
    ['c', 'blur', null, ['r', 'r7'], ['V2'], []],
    ['d', 'mosaic', null, ['r', 'r7'], ['V2'], []],
    ['e', 'cut', 'average', [], [], []],
  ] as const;
  it.each(cases)('UT-237 1〜3. %s の候補・集計の候補・ボクセルと平均色の集計の対象', async (_, pointCloud, fillColor, aggregate, voxel, average) => {
    const made = await bundleOf('tree', singleDataset(TREE_POTREE));
    const { plan: p } = await plan(made, { volumes: [V1, toV2Volume(V2(pointCloud), fillColor === null ? {} : { panorama: { fillColor } })] });
    expect(candidateNames(p)).toEqual(['r', 'r0', 'r00', 'r7']);
    expect(p.clouds[0]?.aggregate.map((c) => c.name).sort()).toEqual([...aggregate]);
    expect(p.volumes.filter((_v, i) => p.grids[i] !== null).map((v) => v.id)).toEqual([...voxel]);
    expect(p.volumes.filter((v) => v.pointCloud.method === 'fill' && v.pointCloud.fillColor === 'average').map((v) => v.id)).toEqual([...average]);
  });
});

describe('UT-238 PLY はボリュームが 1 つでもあれば全データセットのものを処理し、2D マスクだけなら処理しない', () => {
  it('UT-238 1・2. a は d0・d1 の PLY を処理し候補ノードは無い、b は PLY を処理しない', async () => {
    const made = await bundleOf('UT-238', { datasets: (d) => [d[0]!, { ...d[1]!, ply: {} }] });
    const a = await plan(made, { volumes: [prismVolume('V', [100, 101], [100, 101], [0, 1], { panorama: 'none' })] });
    expect(a.plan.plys.map((x) => x.folder)).toEqual(['d0', 'd1']);
    expect(a.plan.clouds).toEqual([]);
    expect(a.plan.plys[0]?.context.volumes.map((v) => v.id)).toEqual(['V']);
    const b = await plan(made, { masks2d: [MASK_D0_0] });
    expect(b.plan.plys).toEqual([]);
  });
});

describe('UT-239 色の倍率は rgb の max の最大が 255 以下なら 1、超えるか max が無ければ 256', () => {
  it.each([
    ['a', [255, 255, 255], 1],
    ['b', [255, 256, 0], 256],
    ['c', [0, 0, 0], 1],
    ['d', null, 256],
    ['e', [65535, 65535, 65535], 256],
  ] as const)('UT-239 1. %s の色の倍率', async (key, rgbMax, want) => {
    const made = await bundleOf(`UT-239-${key}`, singleDataset({ rgbMax }));
    const { plan: p } = await plan(made, { volumes: [prismVolume('V', [0, 1], [0, 1], [0, 1])] });
    expect(p.clouds[0]?.context.colorScale).toBe(want);
  });
});

describe('UT-240 計画の誤りはボリューム → 2D マスクの順で最初の 1 件だけを投げ、ファイルを 1 つも作らない', () => {
  const V1 = prismVolume('V1', [0, 1], [0, 1], [0, 1], { name: '柱1' });
  const V2 = polygonVolume('V2', BOWTIE_POINTS, [0, 1], { name: '柱2' });
  const poleM1 = polygonMask2d('M1', { dataset: 'd0', index: 0 }, POLE_POINTS);
  const cases = [
    ['a', { volumes: [V1, V2], masks2d: [poleM1] }, ERROR_CODES.VOLUME_SELF_INTERSECT, { id: 'V2', name: '柱2' }],
    [
      'b',
      { masks2d: [rectMask2d('M1', { dataset: 'nothing', index: 0 }, [0, 1], [0, 1]), polygonMask2d('M2', { dataset: 'd0', index: 0 }, BOWTIE_POINTS)] },
      ERROR_CODES.MASK2D_TARGET_NOT_FOUND,
      { id: 'M1', dataset: 'nothing', index: 0 },
    ],
    ['c', { volumes: [V1], masks2d: [poleM1] }, ERROR_CODES.MASK2D_ENCLOSES_POLE, { id: 'M1' }],
    [
      'd',
      { masks2d: [MASK_D0_0, polygonMask2d('M2', { dataset: 'd0', index: 0 }, BOWTIE_POINTS)] },
      ERROR_CODES.MASK2D_SELF_INTERSECT,
      { id: 'M2' },
    ],
  ] as const;

  it.each(cases)('UT-240 1. %s の計画の誤り', async (_, content, code, params) => {
    const error = await planError(await bundleK(), content as Parameters<typeof plan>[1]);
    expect(error.code).toBe(code);
    expect(error.params).toEqual(params);
  });

  it.each(cases)('UT-240 2. %s は exportBundle も同じ誤りで止まり、出力のフォルダと workDir が呼ぶ前と同じ', async (_, content, code, params) => {
    const made = await bundleK();
    const input = await dir.write('in.bundle', made.bytes);
    const projectPath = await dir.write(
      'p.mask.json',
      maskProjectText(makeMaskProject({ source: { fileName: 'in.bundle', size: made.bytes.length, serial: '777' }, ...(content as object) })),
    );
    const outDir = join(dir.path, 'out');
    const workDir = join(dir.path, 'work');
    await Promise.all([mkdir(outDir), mkdir(workDir)]);
    const before = [await readdir(dir.path), await readdir(outDir), await readdir(workDir)];
    const error = await exportBundle({ input, project: projectPath, output: join(outDir, 'out.bundle'), workDir, pool: 'inline' }).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(BundleEditorError);
    expect((error as BundleEditorError).code).toBe(code);
    expect((error as BundleEditorError).params).toEqual(params);
    expect([await readdir(dir.path), await readdir(outDir), await readdir(workDir)]).toEqual(before);
  });
});

describe('UT-241 点群の boundingBox が無いと、ボリュームがあるときだけ POTREE_FORMAT(reason boundingBox)', () => {
  const variant = (key: string, boundingBox: null | 'short'): Promise<MaskBundle> =>
    bundleOf(`UT-241-${key}`, { datasets: (d) => [{ ...d[0]!, potree: { ...d[0]!.potree, boundingBox } }, d[1]!] });
  const volume = prismVolume('V', [0, 1], [0, 1], [0, 1]);

  it.each([
    ['a', null],
    ['c', 'short'],
  ] as const)('UT-241 1. %s は POTREE_FORMAT で reason が boundingBox、entry が d0/cloud/metadata.json', async (key, boundingBox) => {
    const error = await planError(await variant(key, boundingBox), { volumes: [volume] });
    expect(error.code).toBe(ERROR_CODES.POTREE_FORMAT);
    expect(error.params).toEqual({ entry: 'd0/cloud/metadata.json', reason: 'boundingBox' });
  });

  it('UT-241 2. b(2D マスクだけ)は誤りにならない', async () => {
    const { plan: p } = await plan(await variant('a', null), { masks2d: [MASK_D0_0] });
    expect(panoKeys(p)).toEqual(['d0/0']);
  });
});

describe('UT-W70 回転した site_transform は 8 隅を写した外接箱で比べ、実の箱と交わらない候補も残す', () => {
  const made = (): Promise<MaskBundle> =>
    bundleOf(
      'UT-W70',
      singleDataset(
        { boundingBox: { min: [0, 0, 0], max: [1, 1, 1] }, offset: [0, 0, 0], depth: 0, points: [{ position: [0.5, 0.5, 0.5] }] },
        rotationZTransform(45),
      ),
    );

  it('UT-W70 1. a は r が候補になる(写した外接箱は x −0.7071〜0.7071・y 0〜1.4142)', async () => {
    const { plan: p } = await plan(await made(), { volumes: [prismVolume('V', [0.6, 0.7], [1.3, 1.4], [0, 1])] });
    expect(candidateNames(p)).toEqual(['r']);
  });

  it('UT-W70 1. a を書き出すと r は変えたノードにならない', async () => {
    const bundle = await made();
    const input = await dir.write('in.bundle', bundle.bytes);
    const project = await dir.write(
      'p.mask.json',
      maskProjectText(
        makeMaskProject({
          source: { fileName: 'in.bundle', size: bundle.bytes.length, serial: '777' },
          volumes: [prismVolume('V', [0.6, 0.7], [1.3, 1.4], [0, 1], { panorama: 'none' })],
        }),
      ),
    );
    const { report } = await exportBundle({ input, project, output: join(dir.path, 'out.bundle'), workDir: dir.path, pool: 'inline' });
    expect(report.pointClouds).toEqual([]);
  });

  it('UT-W70 2. b は候補が無い', async () => {
    const { plan: p } = await plan(await made(), { volumes: [prismVolume('V', [-0.8, -0.75], [0, 0.1], [0, 1])] });
    expect(p.clouds).toEqual([]);
  });
});

describe('UT-W71 計画は worker へ渡せる値(数・配列・文字列とその入れ子)だけで作る', () => {
  /** 数・文字列・null・配列・素のオブジェクトだけか(undefined・関数・クラスのインスタンスを持たない)。 */
  const plainOnly = (value: unknown, path = '$'): string[] => {
    if (value === null || typeof value === 'number' || typeof value === 'string') return [];
    if (Array.isArray(value)) return value.flatMap((v, i) => plainOnly(v, `${path}[${i}]`));
    if (typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
      return Object.entries(value as Record<string, unknown>).flatMap(([k, v]) => plainOnly(v, `${path}.${k}`));
    }
    return [`${path}: ${typeof value}`];
  };

  it('UT-W71 1. パノラマごと・データセットごとに worker へ渡す値(ボクセルの格子を含む)が structuredClone と深く等しく、関数・インスタンス・undefined を持たない', async () => {
    const { plan: p } = await plan(await bundleK(), {
      volumes: [
        prismVolume('V1', [8, 9], [0, 1], [0, 1], { pointCloud: 'fill', panorama: 'blur' }),
        prismVolume('V2', [-1, 1], [-1, 1], [0, 2], { pointCloud: 'blur', panorama: 'none' }),
        prismVolume('V3', [9, 11], [-1, 1], [0, 2], { pointCloud: 'mosaic', panorama: 'none' }),
      ],
      masks2d: [MASK_D0_0],
      export: { panorama: { fillColor: 'average' } },
    });
    const values = [...p.panoramas.map((x) => x.job), ...p.clouds.map((c) => c.context), ...p.plys.map((x) => x.context), p.grids, p.settings];
    expect(p.grids.filter((g) => g !== null)).toHaveLength(2);
    expect(p.panoramas.length).toBeGreaterThan(0);
    expect(p.clouds.length).toBeGreaterThan(0);
    expect(p.plys.length).toBeGreaterThan(0);
    for (const v of values) {
      expect(structuredClone(v)).toStrictEqual(v);
      expect(plainOnly(v)).toEqual([]);
    }
  });
});

// ---- 点群の 4 つの処理(test-unit/mask-fill-voxel.yml の UT-886・UT-887) ----

describe('UT-886 PLY は blur・mosaic のボリュームがあるときだけ色の集計の対象にし、fill の平均色だけなら集計しない', () => {
  /** d0・d1 の両方に PLY を持つ合成 bundle K の変種。 */
  const both = (): Promise<MaskBundle> => bundleOf('K-ply2', { datasets: (d) => [d[0]!, { ...d[1]!, ply: {} }] });
  const far = (pointCloud: 'blur' | 'mosaic' | 'fill' | 'cut') => prismVolume('V', [100, 101], [100, 101], [0, 1], { pointCloud, panorama: 'none' });
  it.each([
    ['a', 'blur', ['d0', 'd1']],
    ['b', 'mosaic', ['d0', 'd1']],
    ['c', 'fill', []],
    ['d', 'cut', []],
  ] as const)('UT-886 1・2. %s の集計する PLY・処理する PLY・集計の候補ノード', async (_, pointCloud, want) => {
    const { plan: p } = await plan(await both(), { volumes: [far(pointCloud)], export: { panorama: { fillColor: 'average' } } });
    expect(aggregatePlys(p).map((x) => x.folder).sort()).toEqual([...want]);
    expect(p.plys.map((x) => x.folder).sort()).toEqual(['d0', 'd1']);
    expect(p.clouds.flatMap((c) => c.aggregate)).toEqual([]);
  });
});

describe('UT-887 ボクセルの格子は外接箱の min・max の添字から範囲を持ち、升の数が 2^53 を超える blur・mosaic のボリュームは計画で VOXEL_LIMIT', () => {
  const big = (zTop: number, pointCloud: 'mosaic' | 'cut' = 'mosaic') =>
    prismVolume('B', [0, 2621.435], [0, 2621.435], [0, zTop], { name: '大きい柱', pointCloud, panorama: 'none' });

  it('UT-887 1. a の範囲は (0, −2, −1)・(5, 4, 3)', async () => {
    const { plan: p } = await plan(await bundleK(), {
      volumes: [prismVolume('A', [0, 1], [-0.5, 0.25], [-0.1, 0.3], { pointCloud: 'blur', panorama: 'none' })],
      export: { pointCloud: { strengthCm: 25 } },
    });
    expect(p.grids[0]).toEqual({ size: 0.25, bx: 0, by: -2, bz: -1, nx: 5, ny: 4, nz: 3 });
  });

  it('UT-887 2. b(升の数ちょうど 2^53)と d(cut)は誤りにならない', async () => {
    const b = await plan(await bundleK(), { volumes: [big(1310.715)], export: { pointCloud: { strengthCm: 1 } } });
    const g = b.plan.grids[0]!;
    expect([g.nx, g.ny, g.nz]).toEqual([2 ** 18, 2 ** 18, 2 ** 17]);
    const d = await plan(await bundleK(), { volumes: [big(1310.725, 'cut')], export: { pointCloud: { strengthCm: 1 } } });
    expect(d.plan.grids).toEqual([null]);
  });

  it('UT-887 3. c は VOXEL_LIMIT で params は id・name・limit・strengthCm', async () => {
    const e = await planError(await bundleK(), { volumes: [big(1310.725)], export: { pointCloud: { strengthCm: 1 } } });
    expect(e.code).toBe(ERROR_CODES.VOXEL_LIMIT);
    expect(Object.keys(e.params).sort()).toEqual(['id', 'limit', 'name', 'strengthCm']);
    expect([e.params['id'], e.params['name'], e.params['strengthCm']]).toEqual(['B', '大きい柱', 1]);
  });

  it('UT-887 4. e の exportBundle も同じ誤りで止まり、出力のフォルダと workDir の一覧が変わらない', async () => {
    const made = await bundleK();
    const input = await dir.write('in.bundle', made.bytes);
    const project = await dir.write(
      'p.mask.json',
      maskProjectText(makeMaskProject({ source: { fileName: 'in.bundle', size: made.bytes.length, serial: '777' }, volumes: [big(1310.725)], export: { pointCloud: { strengthCm: 1 } } })),
    );
    const out = join(dir.path, 'out');
    const work = join(dir.path, 'work');
    await mkdir(out);
    await mkdir(work);
    const before = [await readdir(out), await readdir(work)];
    const error = await exportBundle({ input, project, output: join(out, 'out.bundle'), workDir: work, pool: 'inline' }).catch((e: unknown) => e);
    expect((error as BundleEditorError).code).toBe(ERROR_CODES.VOXEL_LIMIT);
    expect([await readdir(out), await readdir(work)]).toEqual(before);
  });
});

// ---- 垂直のボリューム(詳細設計 §4.55。単体試験仕様 test-unit/core-vertical-volume.yml の UT-1173) ----

describe('UT-1173 計画の点群のノードの候補とボクセルの格子は、垂直のボリュームのサイト座標の箱で決まる', () => {
  const twoBoxes = (): Promise<MaskBundle> =>
    bundleOf('UT-1173', {
      datasets: () =>
        (
          [
            ['d0', { min: [0, 0, 0], max: [1, 1, 1] }, [0.5, 0.5, 0.5]],
            ['d1', { min: [1.5, 1.5, 1.5], max: [2.5, 2.5, 2.5] }, [2, 2, 2]],
          ] as const
        ).map(
          ([folder, boundingBox, position]): MaskDatasetSpec => ({
            folder,
            format: 'equirect',
            siteTransform: rotationZTransform(0),
            panoramas: [{ name: '00000', nvr: false }],
            potree: { boundingBox, offset: [0, 0, 0], depth: 0, points: [{ position }] },
            ply: null,
          }),
        ),
    });
  const vertical = (pointCloud: Record<string, unknown>): Record<string, unknown> => ({ ...structuredClone(V1), pointCloud, panorama: { method: 'none' } });

  it('UT-1173 1. cut の候補のデータセットは d1(B)だけ', async () => {
    const { plan: p } = await plan(await twoBoxes(), { volumes: [vertical({ method: 'cut' })] });
    expect(p.clouds.map((c) => c.folder).sort()).toEqual(['d1']);
  });

  it('UT-1173 2. blur・強さ 25 の格子はサイト座標の箱を区切ったもの', async () => {
    const { plan: p } = await plan(await twoBoxes(), { volumes: [vertical({ method: 'blur', strengthCm: 25 })] });
    expect(p.grids[0]).toEqual({ size: 0.25, bx: 7, by: 0, bz: 4, nx: 2, ny: 9, nz: 5 });
  });
});
