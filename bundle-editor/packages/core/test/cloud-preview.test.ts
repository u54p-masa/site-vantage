// 点群のプレビューの判定と塗り方の集計(詳細設計 §4.50・§4.51。test-unit/app-cloud-process-preview.yml の UT-1060〜UT-1064)。
// 判定は手で組んだボリュームで集合と値を固定し、書き出しとの一致は合成 bundle K の上で planMask・aggregateCloudColors・maskOctreeNode の結果と突き合わせる。
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Bundle } from '../src/bundle/bundle.ts';
import { ERROR_CODES } from '../src/errors.ts';
import { maskOctreeNode } from '../src/mask/cloud-mask.ts';
import { CLOUD_PREVIEW_CUT, CLOUD_PREVIEW_KEEP, CloudPreviewJudge, localCloudPaint, needsCloudCollect } from '../src/mask/cloud-preview.ts';
import { prismBox, boundingSphere, toSite } from '../src/mask/geometry.ts';
import { planMask } from '../src/mask/plan.ts';
import type { CloudProcessValues, PlannedVolume, VolumePaint } from '../src/mask/types.ts';
import { buildVoxelColorTable, voxelGridOf, voxelKey, VoxelSumTable } from '../src/mask/voxel.ts';
import { aggregateCloudColors } from '../src/pipeline/cloud-group.ts';
import { collectCloudPreview } from '../src/pipeline/cloud-preview-collect.ts';
import { ProgressReporter } from '../src/pipeline/progress.ts';
import type { MaskProjectData, Volume } from '../src/project/schema.ts';
import { decodeNode, decompressNode } from '../src/potree/node-codec.ts';
import { parsePotreeMetadata } from '../src/potree/potree-cloud.ts';
import { InlinePool } from '../src/workers/pool.ts';
import { runTask, type Task, type TaskResult } from '../src/workers/tasks.ts';
import { makeMaskBundle, makeTempDir, type MaskPoint, type TempDir } from './synth/index.ts';

let dir: TempDir;
const opened: Bundle[] = [];
beforeEach(async () => {
  dir = await makeTempDir('be-cloud-preview-');
});
afterEach(async () => {
  for (const b of opened.splice(0)) await b.close();
  await dir.dispose();
});

const pc = (method: CloudProcessValues['method'], strengthCm = 5, fillColor = '#808080'): CloudProcessValues => ({ method, strengthCm, fillColor });

/** 柱 [x0,x1] × [y0,y1] z a〜b(サイト座標)の計画済みのボリューム。 */
function prism(id: string, pointCloud: CloudProcessValues, x: readonly [number, number], y: readonly [number, number], z: readonly [number, number]): PlannedVolume {
  const polygon = [
    [x[0], y[0]],
    [x[1], y[0]],
    [x[1], y[1]],
    [x[0], y[1]],
  ] as const;
  const box = prismBox(polygon, z[0], z[1]);
  return { id, name: id, pointCloud, panorama: { method: 'none', strengthDeg: 1, fillColor: '#808080' }, polygon, zBottom: z[0], zTop: z[1], box, sphere: boundingSphere(box) };
}

const red: VolumePaint = { kind: 'color', rgb: [255, 0, 0] };
const blue: VolumePaint = { kind: 'color', rgb: [0, 0, 255] };
const packed = (r: number, g: number, b: number): number => (r << 16) | (g << 8) | b;

describe('UT-1060 集計が要るのはぼかす・モザイク・平均色のべた塗りで、点を見ずに決まる塗り方は切り取りが null・色を決めたべた塗りがその 1 色', () => {
  it('UT-1060 6 つの組の集計の要否と塗り方', () => {
    const cases = [pc('cut'), pc('blur'), pc('mosaic'), pc('fill', 5, 'average'), pc('fill', 5, '#12ab34'), pc('fill', 5, '#808080')];
    expect(cases.map((c) => needsCloudCollect(c))).toEqual([false, true, true, true, false, false]);
    expect(cases.map((c) => localCloudPaint({ pointCloud: c }))).toEqual([
      null,
      undefined,
      undefined,
      undefined,
      { kind: 'color', rgb: [0x12, 0xab, 0x34] },
      { kind: 'color', rgb: [128, 128, 128] },
    ]);
  });
});

describe('UT-1061 判定は切り取りが最も強く、塗るボリュームは方式 → 強さ → 並びの後ろの順で 1 つを選び、外・塗り方の無い・表に鍵の無い点は元の色', () => {
  it('UT-1061 1. 重なりの順位と色', () => {
    // 柱は x の範囲だけを変え、y・z は 0〜10 で共通。
    const vs = [
      prism('blur9', pc('blur', 9), [0, 10], [0, 10], [0, 10]),
      prism('mosaic2', pc('mosaic', 2), [0, 4], [0, 10], [0, 10]),
      prism('fillR', pc('fill', 5, '#ff0000'), [2, 6], [0, 10], [0, 10]),
      prism('fillB', pc('fill', 5, '#0000ff'), [3, 6], [0, 10], [0, 10]),
      prism('cut', pc('cut'), [5, 6], [0, 10], [0, 10]),
    ];
    // ぼかす・モザイクは、試す点のボクセルだけに 1 色を持つ表(モザイクの作り方で、自分のボクセルの色)で引く。
    const voxelPaint = (v: PlannedVolume, rgb: readonly [number, number, number], xs: readonly number[]): VolumePaint => {
      const grid = voxelGridOf(v.box, v.pointCloud.strengthCm);
      const sums = new VoxelSumTable();
      for (const x of xs) sums.add(voxelKey(grid, x, 5, 5), rgb[0] * 256, rgb[1] * 256, rgb[2] * 256, 1);
      return { kind: 'voxel', grid, table: buildVoxelColorTable(sums, grid, 'mosaic') };
    };
    const judge = new CloudPreviewJudge(vs, [voxelPaint(vs[0]!, [10, 20, 30], [0.5, 2.5, 3.5, 8.5]), voxelPaint(vs[1]!, [40, 50, 60], [0.5, 2.5, 3.5]), red, blue, null]);
    const xs = [0.5, 2.5, 3.5, 5.5, 8.5, 11];
    expect(xs.map((x) => judge.judge([x, 5, 5]))).toEqual([
      packed(40, 50, 60), // blur9 と mosaic2 → モザイク
      packed(255, 0, 0), // blur9・mosaic2・fillR → べた塗り
      packed(0, 0, 255), // fillR と fillB → 並びの後ろ
      CLOUD_PREVIEW_CUT, // 切り取りの中
      packed(10, 20, 30), // blur9 だけ
      CLOUD_PREVIEW_KEEP, // どれの中でもない
    ]);
    expect(judge.size).toBe(5);
  });

  it('UT-1061 2. 同じ方式は強さの大きい方、塗り方の無いボリュームが選ばれた点と表に鍵の無い点は元の色', () => {
    const a = prism('a', pc('fill', 5, 'average'), [0, 2], [0, 2], [0, 2]);
    const b5 = prism('b5', pc('blur', 5), [0, 2], [0, 2], [0, 2]);
    const b7 = prism('b7', pc('blur', 7), [0, 2], [0, 2], [0, 2]);
    const grid = voxelGridOf(b7.box, 7);
    const sums = new VoxelSumTable();
    sums.add(voxelKey(grid, 0.01, 0.01, 0.01), 1 * 256, 2 * 256, 3 * 256, 1);
    const b7Paint: VolumePaint = { kind: 'voxel', grid, table: buildVoxelColorTable(sums, grid, 'mosaic') };
    const blurOnly = new CloudPreviewJudge([b7, b5], [b7Paint, blue]);
    expect([blurOnly.judge([0.01, 0.01, 0.01]), blurOnly.judge([1.5, 1.5, 1.5])]).toEqual([packed(1, 2, 3), CLOUD_PREVIEW_KEEP]);
    // 平均色を求めていない(undefined)べた塗りが選ばれる点は、弱いぼかすの色にせず元の色のまま。
    const unknown = new CloudPreviewJudge([a, b5], [undefined, blue]);
    expect(unknown.judge([1, 1, 1])).toBe(CLOUD_PREVIEW_KEEP);
  });

  it('UT-1061 3. 交わりの前の判定は外接箱で、境界で接する箱も交わる', () => {
    const judge = new CloudPreviewJudge([prism('a', pc('cut'), [0, 1], [0, 1], [0, 1]), prism('b', pc('cut'), [5, 6], [5, 6], [5, 6])], [null, null]);
    const boxes = [
      { min: [1, 1, 1], max: [2, 2, 2] },
      { min: [2, 2, 2], max: [4, 4, 4] },
      { min: [5.5, 5.5, -9], max: [9, 9, 5] },
      { min: [1.01, 0, 0], max: [4.99, 9, 9] },
    ] as const;
    expect(boxes.map((b) => judge.intersects({ min: [...b.min], max: [...b.max] }))).toEqual([true, false, true, false]);
    expect(new CloudPreviewJudge([], []).intersects({ min: [0, 0, 0], max: [1, 1, 1] })).toBe(false);
  });
});

/** d0 の点: データセット座標の 0〜2 m に 0.25 m おき(9 × 9 × 9 = 729 点)、色は位置から決める。 */
const D0_POINTS: readonly MaskPoint[] = (() => {
  const out: MaskPoint[] = [];
  for (let i = 0; i <= 8; i++) for (let j = 0; j <= 8; j++) for (let k = 0; k <= 8; k++) out.push({ position: [i * 0.25, j * 0.25, k * 0.25], color: [i * 30, j * 30, k * 30] });
  return out;
})();

/** サイト座標の矩形のボリューム(プロジェクトの形)。d0 の点はサイト座標の x 8〜10・y 0〜2・z 0〜2。 */
const vol = (id: string, pointCloud: Volume['pointCloud'], center: readonly [number, number], width: number, depth: number, z: readonly [number, number]): Volume => ({
  id,
  name: id,
  shape: { type: 'rect', center: [center[0], center[1]], width, depth, rotationDeg: 0 },
  zBottom: z[0],
  zTop: z[1],
  pointCloud,
  panorama: { method: 'gaussian' },
});

const VOLUMES: readonly Volume[] = [
  vol('cut', { method: 'cut' }, [9.5, 0.5], 1, 1, [0, 1]),
  vol('blur', { method: 'blur', strengthCm: 30 }, [9, 1], 1.2, 2.2, [-0.1, 2.1]),
  vol('mosaic', { method: 'mosaic', strengthCm: 50 }, [8.5, 1.5], 1, 1, [0, 2]),
  vol('avg', { method: 'fill', fillColor: 'average' }, [9, 1.5], 0.6, 3, [1, 2.1]),
  vol('red', { method: 'fill', fillColor: '#ff0000' }, [9, 1.8], 2, 0.4, [-1, 3]),
];

async function openK(): Promise<{ bundle: Bundle; mask: Awaited<ReturnType<typeof makeMaskBundle>> }> {
  const mask = await makeMaskBundle({
    datasets: (defaults) => defaults.map((d) => (d.folder === 'd0' ? { ...d, potree: { ...d.potree, points: D0_POINTS } } : d)),
  });
  const bundle = await Bundle.open(await dir.write(`K-${opened.length}.bundle`, mask.bytes));
  opened.push(bundle);
  return { bundle, mask };
}

const project = (volumes: readonly Volume[]): MaskProjectData => ({ version: 2, source: { fileName: 'k.bundle', size: 1, serial: '1' }, volumes, masks2d: [], export: {} });

describe('UT-1062 塗り方の集計は書き出しの planMask と aggregateCloudColors と同じ塗り方を、集計の要るボリュームだけ渡した並びで返す', () => {
  it('UT-1062 1. 集計の要る 3 つ(blur・mosaic・avg)の id と塗り方が書き出しの値と一致する', async () => {
    const { bundle } = await openK();
    const got = await collectCloudPreview(bundle, VOLUMES);
    const plan = await planMask(bundle, project(VOLUMES), () => undefined);
    const { paints } = await aggregateCloudColors({ bundle, plan, pool: () => new InlinePool(), window: 2, progress: new ProgressReporter() });
    expect(got.map((p) => p.id)).toEqual(['blur', 'mosaic', 'avg']);
    expect(got.map((p) => p.paint)).toEqual([paints[1], paints[2], paints[3]]);
    expect(paints[3]).toEqual({ kind: 'color', rgb: expect.any(Array) });
    expect([paints[1]?.kind, paints[2]?.kind]).toEqual(['voxel', 'voxel']);
  });

  it('UT-1062 2. 集計の要るボリュームが無ければ仕事を 1 つも配らずに空を返し、プールは渡したものを閉じない', async () => {
    const { bundle } = await openK();
    const tasks: string[] = [];
    let closed = 0;
    const inner = new InlinePool(async (task: Task): Promise<TaskResult> => {
      tasks.push(task.kind);
      return runTask(task);
    });
    const pool = { run: inner.run.bind(inner), close: async () => void closed++ };
    expect(await collectCloudPreview(bundle, [VOLUMES[0]!, VOLUMES[4]!], { pool })).toEqual([]);
    expect(tasks).toEqual([]);
    await collectCloudPreview(bundle, [VOLUMES[1]!], { pool });
    expect(new Set(tasks)).toEqual(new Set(['octreeNodeCollect', 'plyCollect']));
    expect(closed).toBe(0);
  });
});

/** 書き出しの点の判定(maskOctreeNode)の結果と、プレビューの判定から作った期待を候補ノードの点ごとに突き合わせる(UT-1063)。 */
async function checkAgainstExport(volumes: readonly Volume[]): Promise<void> {
  const { bundle, mask } = await openK();
  const collected = await collectCloudPreview(bundle, volumes);
  const plan = await planMask(bundle, project(volumes), () => undefined);
  const byId = new Map(collected.map((p) => [p.id, p.paint]));
  const paints = plan.volumes.map((v) => (needsCloudCollect(v.pointCloud) ? byId.get(v.id) : localCloudPaint(v)));
  const judge = new CloudPreviewJudge(plan.volumes, paints);
  const exportPaints = paints.map((p) => p ?? null);
  let checked = 0;
  const verdicts = new Set<string>();
  for (const cloud of plan.clouds) {
    const potree = mask.potrees.get(cloud.folder);
    if (potree === null || potree === undefined) continue;
    const attributes = parsePotreeMetadata(potree.metadataText).attributes;
    for (const c of cloud.candidates) {
      const compressed = potree.nodes.find((n) => n.name === c.name)!.compressed;
      const input = { entry: `${cloud.folder}/cloud/octree.bin`, node: c.name, pointCount: c.pointCount, attributes, context: cloud.context };
      const outcome = maskOctreeNode(compressed, input, exportPaints);
      const original = decodeNode(decompressNode(compressed, c.name), attributes, c.pointCount, c.name);
      const { scale, offset, siteTransform, colorScale } = cloud.context;
      const expected: { position: number[]; color: number[] }[] = [];
      for (let i = 0; i < original.pointCount; i++) {
        const raw = [0, 1, 2].map((a) => original.positions[i * 3 + a] as number);
        const verdict = judge.judge(toSite(siteTransform, [raw[0]! * scale[0] + offset[0], raw[1]! * scale[1] + offset[1], raw[2]! * scale[2] + offset[2]]));
        verdicts.add(verdict === CLOUD_PREVIEW_CUT ? 'cut' : verdict === CLOUD_PREVIEW_KEEP ? 'keep' : 'paint');
        const color = [0, 1, 2].map((a) => original.colors![i * 3 + a] as number);
        if (verdict === CLOUD_PREVIEW_CUT) continue;
        expected.push({ position: raw, color: verdict === CLOUD_PREVIEW_KEEP ? color : [(verdict >> 16) & 0xff, (verdict >> 8) & 0xff, verdict & 0xff].map((v) => v * colorScale) });
        checked++;
      }
      if (outcome.compressed === null) {
        expect(expected).toHaveLength(original.pointCount);
        continue;
      }
      const after = decodeNode(decompressNode(Buffer.from(outcome.compressed), c.name), attributes, outcome.pointCount, c.name);
      const got = Array.from({ length: after.pointCount }, (_, i) => ({
        position: [0, 1, 2].map((a) => after.positions[i * 3 + a] as number),
        color: [0, 1, 2].map((a) => after.colors![i * 3 + a] as number),
      }));
      if (outcome.keptOne) expect(expected).toEqual([]);
      else expect(got).toEqual(expected);
    }
  }
  // 落とす・塗る・そのままの 3 つとも通り、点を 1 つ以上比べた。
  expect(verdicts).toEqual(new Set(['cut', 'keep', 'paint']));
  expect(checked).toBeGreaterThan(0);
}

/** 垂直のボリューム(詳細設計 §4.55。面の向きが 90° の倍数でないものを含む)。d0 の点(サイト座標 x 8〜10・y 0〜2・z 0〜2)に掛かる位置に置く。 */
const vertical = (id: string, pointCloud: Volume['pointCloud'], origin: readonly [number, number], headingDeg: number, center: readonly [number, number], width: number, depth: number, w: readonly [number, number]): Volume => ({
  id,
  name: id,
  orientation: 'vertical',
  plane: { origin: [origin[0], origin[1]], headingDeg },
  shape: { type: 'rect', center: [center[0], center[1]], width, depth, rotationDeg: 0 },
  zBottom: w[0],
  zTop: w[1],
  pointCloud,
  panorama: { method: 'gaussian' },
});

const VERTICAL_VOLUMES: readonly Volume[] = [
  vertical('vcut', { method: 'cut' }, [9, 0.5], 30, [0, 1], 1, 1, [-0.2, 0.2]),
  vertical('vblur', { method: 'blur', strengthCm: 30 }, [9, 1.2], 120, [0, 1], 1.5, 1.6, [-0.3, 0.4]),
  vertical('vred', { method: 'fill', fillColor: '#ff0000' }, [8.6, 1.5], 0, [0, 0.8], 1, 1.2, [-0.25, 0.25]),
  vertical('vavg', { method: 'fill', fillColor: 'average' }, [9.5, 1], -45, [0, 1.5], 1, 0.8, [-0.3, 0.3]),
];

describe('UT-1063 書き出しの点の判定(maskOctreeNode)と同じ点を落とし、同じ色で塗る(合成 bundle K の全候補ノード)', () => {
  it('UT-1063 候補ノードの点ごとの残す・色が判定から作った期待と完全一致する', async () => {
    await checkAgainstExport(VOLUMES);
  });

  it('UT-1063 垂直のボリューム(向き 0°・30°・120°・−45°)でも点ごとに完全一致する', async () => {
    await checkAgainstExport(VERTICAL_VOLUMES);
  });
});

describe('UT-1064 塗り方の集計は自己交差のボリュームを書き出しと同じ誤りで、中断を ABORTED で止める', () => {
  it('UT-1064 1. VOLUME_SELF_INTERSECT と ABORTED', async () => {
    const { bundle } = await openK();
    const bow: Volume = {
      ...VOLUMES[1]!,
      id: 'bow',
      shape: {
        type: 'polygon',
        points: [
          [8, 0],
          [10, 2],
          [10, 0],
          [8, 2],
        ],
      },
    };
    await expect(collectCloudPreview(bundle, [bow])).rejects.toMatchObject({ code: ERROR_CODES.VOLUME_SELF_INTERSECT, params: { id: 'bow', name: 'blur' } });
    const controller = new AbortController();
    controller.abort();
    await expect(collectCloudPreview(bundle, [VOLUMES[1]!], { signal: controller.signal })).rejects.toMatchObject({ code: ERROR_CODES.ABORTED });
  });
});
