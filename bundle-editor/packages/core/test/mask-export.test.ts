// マスクを当てる書き出し(詳細設計 §5.8・§5.10)のうち、点群の担当の分(平均色の集計・マスクを当てる点群のまとまり)。
// exportBundle(pipeline.ts)の経路が通るまでは、pipeline/cloud-group.ts の aggregateCloudColors・processMaskedCloudGroup と
// workers/tasks.ts の plyMask を直接呼んで確かめる。計画は試験の中で §4.12 の箱の比較のとおりに組む(mask/plan.ts は使わない)。
import { readdirSync } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Bundle } from '../src/bundle/bundle.ts';
import { BundleEditorError, ERROR_CODES } from '../src/errors.ts';
import { GRAY_RGB } from '../src/mask/cloud-mask.ts';
import { boundingSphere, boxesIntersect, prismBox, transformBox } from '../src/mask/geometry.ts';
import { resolveExportSettings } from '../src/mask/plan.ts';
import type { CloudPlan, MaskPlan } from '../src/mask/plan.ts';
import type { PlannedVolume, VolumeColors } from '../src/mask/types.ts';
import { aggregateCloudColors, processMaskedCloudGroup, type MaskedCloudGroupOutcome } from '../src/pipeline/cloud-group.ts';
import { ProgressReporter, type ProgressEvent } from '../src/pipeline/progress.ts';
import { PlyCloud } from '../src/ply/ply-cloud.ts';
import { parseHierarchy } from '../src/potree/hierarchy.ts';
import { decodeNode, decompressNode } from '../src/potree/node-codec.ts';
import { parsePotreeMetadata } from '../src/potree/potree-cloud.ts';
import { InlinePool, ThreadPool, type WorkerPool } from '../src/workers/pool.ts';
import { runTask, type PlyMaskTaskResult, type Task, type TaskResult } from '../src/workers/tasks.ts';
import { makeMaskBundle, makeTempDir, SYNTH_HASH, type MakeMaskBundleOptions, type MaskBundle, type MaskPoint, type TempDir } from './synth/index.ts';

let dir: TempDir;
let workRoot: string;

beforeEach(async () => {
  dir = await makeTempDir('be-mask-export-');
  workRoot = join(dir.path, 'work');
  await mkdir(workRoot);
});

afterEach(async () => {
  await dir.dispose();
});

/** 柱 [x0,x1] × [y0,y1] z a〜b(サイト座標)の計画済みのボリューム。 */
function prism(id: string, pointCloud: 'cut' | 'blurColor', x: readonly [number, number], y: readonly [number, number], z: readonly [number, number]): PlannedVolume {
  const polygon = [
    [x[0], y[0]],
    [x[1], y[0]],
    [x[1], y[1]],
    [x[0], y[1]],
  ] as const;
  const box = prismBox(polygon, z[0], z[1]);
  return { id, name: `${id} の名前`, pointCloud, panorama: 'none', polygon, zBottom: z[0], zTop: z[1], box, sphere: boundingSphere(box) };
}

interface Opened {
  readonly mask: MaskBundle;
  readonly bundle: Bundle;
}

const opened: Bundle[] = [];
afterEach(async () => {
  for (const b of opened.splice(0)) await b.close();
});

async function openK(options: MakeMaskBundleOptions = {}): Promise<Opened> {
  const mask = await makeMaskBundle(options);
  const bundle = await Bundle.open(await dir.write(`K-${opened.length}.bundle`, mask.bytes));
  opened.push(bundle);
  return { mask, bundle };
}

/** 点群の点だけを差し替えた合成 bundle K(d0 は PLY の頂点も差し替えられる)。 */
function withPoints(d0: readonly MaskPoint[] | null, d1: readonly MaskPoint[] | null, extra: { readonly d0Reverse?: boolean; readonly d0Ply?: MakeMaskBundleOptions['datasets'] } = {}): MakeMaskBundleOptions {
  return {
    datasets: (defaults) => {
      const [a, b] = defaults;
      const out = [
        { ...a!, potree: { ...a!.potree, ...(d0 === null ? {} : { points: d0 }), ...(extra.d0Reverse ? { octreeOrder: 'reverse' as const } : {}) } },
        { ...b!, potree: d1 === null ? b!.potree : { ...b!.potree, points: d1 } },
      ];
      return extra.d0Ply ? extra.d0Ply(out) : out;
    },
  };
}

/** §4.12 のとおりに点群の計画を組む(ノードの箱をサイト座標へ写してボリュームの外接箱と比べ、交わる実ノードを候補にする)。 */
function planOf(o: Opened, volumes: readonly PlannedVolume[], color: 'average' | 'gray' = 'average'): Pick<MaskPlan, 'settings' | 'volumes' | 'clouds'> {
  const settings = resolveExportSettings({ pointCloud: { color } });
  const clouds: CloudPlan[] = [];
  for (const ds of o.bundle.datasets) {
    const potree = o.mask.potrees.get(ds.folder) ?? null;
    if (potree === null || volumes.length === 0) continue;
    const t = { rotation: ds.siteTransform.rotation, translation: ds.siteTransform.translation };
    const hit = (name: string, vs: readonly PlannedVolume[]): boolean => vs.some((v) => boxesIntersect(transformBox(t, potree.nodeBox(name)), v.box));
    const candidates = potree.nodes.filter((n) => hit(n.name, volumes)).map((n) => ({ name: n.name, offset: n.offset, size: n.size, pointCount: n.pointCount }));
    if (candidates.length === 0) continue;
    const averages = volumes.filter((v) => color === 'average' && v.pointCloud === 'blurColor');
    const rgb = (JSON.parse(potree.metadataText) as { attributes: { name: string; max?: number[] }[] }).attributes.find((a) => a.name === 'rgb');
    clouds.push({
      dataset: ds.position,
      folder: ds.folder,
      context: {
        siteTransform: t,
        volumes,
        scale: [potree.scale, potree.scale, potree.scale],
        offset: potree.offset,
        colorScale: Math.max(...(rgb?.max ?? [0])) <= 255 ? 1 : 256,
      },
      candidates,
      aggregate: candidates.filter((c) => hit(c.name, averages)),
    });
  }
  return { settings, volumes, clouds };
}

/** octreeNodeCollect の呼び出しを記録する InlinePool。 */
function recordingPool(onCollect: (task: Extract<Task, { kind: 'octreeNodeCollect' }>) => void = () => undefined): { pool: WorkerPool; collected: string[] } {
  const collected: string[] = [];
  const pool = new InlinePool(async (task: Task): Promise<TaskResult> => {
    if (task.kind === 'octreeNodeCollect') {
      collected.push(`${task.entry}:${task.node}`);
      onCollect(task);
    }
    return runTask(task);
  });
  return { pool, collected };
}

async function aggregate(plan: Pick<MaskPlan, 'settings' | 'volumes' | 'clouds'>, o: Opened, pool: WorkerPool, extra: { window?: number; events?: ProgressEvent[]; signal?: AbortSignal; onEvent?: (e: ProgressEvent) => void } = {}) {
  const events = extra.events ?? [];
  return aggregateCloudColors({
    bundle: o.bundle,
    plan,
    pool: () => pool,
    window: extra.window ?? 2,
    ...(extra.signal === undefined ? {} : { signal: extra.signal }),
    progress: new ProgressReporter((e) => {
      events.push(e);
      extra.onEvent?.(e);
    }),
  });
}

async function maskGroup(o: Opened, cloud: CloudPlan, colors: VolumeColors, pool: WorkerPool = new InlinePool()): Promise<MaskedCloudGroupOutcome> {
  return processMaskedCloudGroup({ bundle: o.bundle, plan: cloud, colors, workRoot, pool, window: 2, progress: new ProgressReporter() });
}

/** 詰め直した点群のノードを名前 → 点(位置のサイト座標ではなく整数座標と色)で読む。 */
async function readGroupPoints(o: Opened, outcome: MaskedCloudGroupOutcome, folder: string): Promise<Map<string, { positions: number[]; colors: number[] }>> {
  const potree = o.mask.potrees.get(folder);
  if (potree === undefined || potree === null) throw new Error(folder);
  const attributes = parsePotreeMetadata(potree.metadataText).attributes;
  const octree = await readFile(outcome.octreePath);
  const out = new Map<string, { positions: number[]; colors: number[] }>();
  for (const n of parseHierarchy(outcome.hierarchy, potree.firstChunkSize).nodes) {
    const node = decodeNode(decompressNode(octree.subarray(n.offset, n.offset + n.size), n.name), attributes, n.pointCount, n.name);
    out.set(n.name, { positions: [...node.positions], colors: [...(node.colors ?? [])] });
  }
  return out;
}

/** 整数座標(× 0.125 − 5)の点の色を引く。 */
function colorAt(points: Map<string, { positions: number[]; colors: number[] }>, p: readonly [number, number, number]): number[] {
  const want = p.map((v) => (v + 5) / 0.125);
  for (const { positions, colors } of points.values()) {
    for (let i = 0; i < positions.length / 3; i++) {
      if (positions[i * 3] === want[0] && positions[i * 3 + 1] === want[1] && positions[i * 3 + 2] === want[2]) return colors.slice(i * 3, i * 3 + 3);
    }
  }
  throw new Error(`点が無い: ${p.join(',')}`);
}

const g = (v: number): readonly [number, number, number] => [v, v, v];

// 合成 bundle K の d0 は site = (10 − y, x, z)、d1 は site = (−x, 10 − y, z)。
// サイト座標 (2, 4, 0) は d0 の (4, 8, 0)、d1 の (−2, 6, 0)。
const V1 = prism('V1', 'blurColor', [1.5, 2.5], [3.5, 4.5], [-0.5, 0.5]);
/** 箱は d0 のノードと交わるが点の無い所(サイト [12,13] × [−4,−3] は d0 の x ∈ [−4,−3]・y ∈ [−3,−2])。 */
const V2 = prism('V2', 'blurColor', [12, 13], [-4, -3], [-0.5, 0.5]);
const FAR: readonly MaskPoint[] = [{ position: [-4, -4, -4] }, { position: [8, -4, 8] }];

function k283(): MakeMaskBundleOptions {
  return withPoints(
    [{ position: [4, 8, 0], color: g(101) }, ...FAR],
    [{ position: [-2, 6, 0], color: g(25600) }, { position: [-2, 6.125, 0], color: g(25728) }, ...FAR],
    {
      d0Ply: (ds) => [{ ...ds[0]!, ply: { vertices: [
        { position: [4, 8, 0], color: [255, 255, 255], normal: [0, 0, 1], curvature: 0.5 },
        { position: [-4, -4, -4], color: [1, 2, 3], normal: [0, 0, 1], curvature: 0.5 },
      ] } }, ds[1]!],
    },
  );
}

describe('UT-283(cloud-group の単位)平均色は全データセットの八分木の中の点の整数の和から求め、点が 0 なら灰色', () => {
  it('UT-283 a・b・c とも V1 は (101, 101, 101)、V2 は灰色', async () => {
    const o = await openK(k283());
    const plan = planOf(o, [V1, V2]);
    expect(plan.clouds.map((c) => c.folder)).toEqual(['d0', 'd1']);
    const a = await aggregate(plan, o, new InlinePool(), { window: 2 });
    const thread = new ThreadPool(2);
    let b: Awaited<ReturnType<typeof aggregate>>;
    try {
      b = await aggregate(plan, o, thread, { window: 4 });
    } finally {
      await thread.close();
    }
    const c = await aggregate({ ...plan, clouds: [...plan.clouds].reverse() }, o, new InlinePool());
    for (const r of [a, b, c]) {
      expect(r.colors).toEqual([[101, 101, 101], GRAY_RGB]);
      expect(r.points).toEqual([3, 0]);
    }
  });

  it('UT-283 V1 の中の八分木の点は d0 で 101、d1 で 25856、PLY の頂点は 101', async () => {
    const o = await openK(k283());
    const plan = planOf(o, [V1, V2]);
    const { colors } = await aggregate(plan, o, new InlinePool());
    const d0 = await maskGroup(o, plan.clouds[0]!, colors);
    expect(colorAt(await readGroupPoints(o, d0, 'd0'), [4, 8, 0])).toEqual([101, 101, 101]);
    await d0.release();
    const d1 = await maskGroup(o, plan.clouds[1]!, colors);
    const p1 = await readGroupPoints(o, d1, 'd1');
    expect(colorAt(p1, [-2, 6, 0])).toEqual([25856, 25856, 25856]);
    expect(colorAt(p1, [-2, 6.125, 0])).toEqual([25856, 25856, 25856]);
    await d1.release();
    const ds = o.bundle.datasets[0]!;
    const ply = (await runTask({
      kind: 'plyMask',
      entry: 'd0/pointcloud-pcs.ply',
      bytes: await o.bundle.reader.readBuffer(ds.ply!),
      context: { siteTransform: { rotation: ds.siteTransform.rotation, translation: ds.siteTransform.translation }, volumes: [V1, V2] },
      colors,
    })) as PlyMaskTaskResult;
    expect(PlyCloud.parse(ply.bytes as Buffer).getColor(0)).toEqual([101, 101, 101]);
  });
});

/** d0 の全ノードを囲む average の柱(サイト座標で d0 の外接箱を覆い、d1 の外接箱とも交わる)。 */
const ALL_D0 = prism('A', 'blurColor', [-2, 16], [-6, 12], [-6, 12]);

describe('UT-288(cloud-group の単位)平均色の集計は候補ノードを元の offset の順に流して取り出し、範囲がファイルを超えれば POTREE_NODE、進捗は aggregate', () => {
  it('UT-288 受けたノードの順が元の offset の昇順で、aggregate の total・entry が合い、作業領域へ何も書かない', async () => {
    const o = await openK(withPoints(null, null, { d0Reverse: true }));
    const plan = planOf(o, [ALL_D0]);
    const d0 = plan.clouds[0]!;
    const { pool, collected } = recordingPool();
    const events: ProgressEvent[] = [];
    const before = readdirSync(dir.path, { recursive: true });
    await aggregate({ ...plan, clouds: [d0] }, o, pool, { events });
    const byOffset = [...d0.aggregate].sort((x, y) => x.offset - y.offset).map((n) => `d0/cloud/octree.bin:${n.name}`);
    // 記録の順と offset の順が違う変種であること。
    expect(d0.aggregate.map((n) => `d0/cloud/octree.bin:${n.name}`)).not.toEqual(byOffset);
    expect(collected).toEqual(byOffset);
    const agg = events.filter((e) => e.phase === 'aggregate');
    expect(agg.map((e) => [e.done, e.total, e.entry])).toEqual(byOffset.map((_, i) => [i + 1, d0.aggregate.length, 'd0/cloud/octree.bin']));
    expect(readdirSync(dir.path, { recursive: true })).toEqual(before);
  });

  it('UT-288 b 候補ノードの範囲が octree.bin を超えれば POTREE_NODE(entry は d0/cloud/octree.bin)', async () => {
    const o = await openK();
    const plan = planOf(o, [ALL_D0]);
    const d0 = plan.clouds[0]!;
    const octreeSize = o.bundle.datasets[0]!.cloud!.octree.uncompressedSize;
    const last = [...d0.aggregate].sort((x, y) => x.offset - y.offset).at(-1)!;
    const broken: CloudPlan = { ...d0, aggregate: d0.aggregate.map((n) => (n === last ? { ...n, size: octreeSize - n.offset + 1 } : n)) };
    const error = await aggregate({ ...plan, clouds: [broken] }, o, new InlinePool()).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BundleEditorError);
    expect((error as BundleEditorError).code).toBe(ERROR_CODES.POTREE_NODE);
    expect((error as BundleEditorError).params).toEqual({ entry: 'd0/cloud/octree.bin', node: last.name });
  });

  it('UT-288 c aggregate の 1 回目で中断すれば ABORTED', async () => {
    const o = await openK();
    const plan = planOf(o, [ALL_D0]);
    const controller = new AbortController();
    const { pool, collected } = recordingPool();
    const error = await aggregate(plan, o, pool, {
      signal: controller.signal,
      onEvent: (e) => {
        if (e.phase === 'aggregate' && e.done === 1) controller.abort();
      },
    }).catch((e: unknown) => e);
    expect((error as BundleEditorError).code).toBe(ERROR_CODES.ABORTED);
    expect(collected.length).toBeLessThan(plan.clouds.reduce((n, c) => n + c.aggregate.length, 0));
  });
});

describe('UT-W85(cloud-group の単位)集計は average の色のぼかしのボリュームと交わる候補ノードだけを配り、gray や cut だけでは行わない', () => {
  // サイト (10, 8, 0)(d0 の (8, 0, 0))の周りだけ。d1 の外接箱(サイト x ≤ 5)とは x で交わらない位置に置く。
  const D0_ONLY = prism('B', 'blurColor', [9.5, 10.5], [7.5, 8.5], [-0.5, 0.5]);
  it('UT-W85 a average は d0 の集計の候補ノードの数だけ呼ばれ、d1 では呼ばれない', async () => {
    const o = await openK();
    // d1 は cut の柱(サイト (−2, 4, 0) の周り。d0 の外接箱(サイト x ≥ −1)の外)で候補ノードを持つが、集計の候補は持たない。
    const plan = planOf(o, [D0_ONLY, prism('C', 'cut', [-3, -2], [3.5, 4.5], [-0.5, 0.5])]);
    expect(plan.clouds.map((c) => [c.folder, c.candidates.length > 0, c.aggregate.length > 0])).toEqual([
      ['d0', true, true],
      ['d1', true, false],
    ]);
    const { pool, collected } = recordingPool();
    await aggregate(plan, o, pool);
    expect(collected.length).toBe(plan.clouds[0]!.aggregate.length);
    expect(collected.length).toBeGreaterThan(0);
    expect(collected.every((c) => c.startsWith('d0/'))).toBe(true);
  });
  it('UT-W85 b gray・c cut だけなら 0 回で、aggregate の進捗が来ない', async () => {
    const o = await openK();
    for (const [volumes, color] of [
      [[D0_ONLY], 'gray'],
      [[prism('C', 'cut', [9.5, 10.5], [7.5, 8.5], [-0.5, 0.5])], 'average'],
    ] as const) {
      const plan = planOf(o, volumes, color);
      let created = 0;
      const { pool, collected } = recordingPool();
      const events: ProgressEvent[] = [];
      const result = await aggregateCloudColors({
        bundle: o.bundle,
        plan,
        pool: () => {
          created++;
          return pool;
        },
        window: 2,
        progress: new ProgressReporter((e) => events.push(e)),
      });
      expect(collected).toEqual([]);
      expect(created).toBe(0);
      expect(events.filter((e) => e.phase === 'aggregate')).toEqual([]);
      expect(result.colors).toEqual(color === 'gray' ? [GRAY_RGB] : [null]);
    }
  });
});

describe('UT-W86(cloud-group の単位)中の点の数・平均は切り取りの前の点で数え、八分木の点の無いボリュームは PLY に頂点があっても点 0', () => {
  it('UT-W86 a B の色は (45, 45, 45) で、塗り 2・切り取り 0', async () => {
    // d0 のデータセット座標 (4, 8, z) はサイト (2, 4, z)。B は z −1〜1、C は z 0.25〜1 で色 50 の 2 点だけを含む。
    const o = await openK(withPoints([
      { position: [4, 8, -0.5], color: g(40) },
      { position: [4, 8, -0.25], color: g(40) },
      { position: [4, 8, 0.5], color: g(50) },
      { position: [4, 8, 0.75], color: g(50) },
      ...FAR,
    ], null));
    const B = prism('B', 'blurColor', [1.5, 2.5], [3.5, 4.5], [-1, 1]);
    const C = prism('C', 'cut', [1.5, 2.5], [3.5, 4.5], [0.25, 1]);
    const plan = planOf(o, [C, B]);
    const { colors, points } = await aggregate(plan, o, new InlinePool());
    expect(colors).toEqual([null, [45, 45, 45]]);
    expect(points).toEqual([null, 4]);
    const d0 = await maskGroup(o, plan.clouds.find((c) => c.folder === 'd0')!, colors);
    expect(d0.counts.map((c) => [c.inside, c.removed, c.painted])).toEqual([[2, 2, 0], [4, 0, 2]]);
    await d0.release();
  });
  it('UT-W86 b d0 の PLY の頂点だけを含む D は点 0 で灰色、PLY の塗りは中の頂点の数', async () => {
    // 既定の PLY の頂点 (10, 20, 30) はサイト (−10, 10, 30)。八分木の外接箱の外。
    const o = await openK();
    const D = prism('D', 'blurColor', [-10.5, -9.5], [9.5, 10.5], [29.5, 30.5]);
    const plan = planOf(o, [D]);
    expect(plan.clouds).toEqual([]);
    const { colors, points } = await aggregate(plan, o, new InlinePool());
    expect(colors).toEqual([GRAY_RGB]);
    expect(points).toEqual([0]);
    const ds = o.bundle.datasets[0]!;
    const ply = (await runTask({
      kind: 'plyMask',
      entry: 'd0/pointcloud-pcs.ply',
      bytes: await o.bundle.reader.readBuffer(ds.ply!),
      context: { siteTransform: { rotation: ds.siteTransform.rotation, translation: ds.siteTransform.translation }, volumes: [D] },
      colors,
    })) as PlyMaskTaskResult;
    expect(ply.counts).toEqual([{ inside: 1, removed: 0, painted: 1 }]);
  });
});

describe('UT-W92(cloud-group の単位)集計の未完了の仕事は jobs × 2 までに抑え、結果はノードの順に受けて足す', () => {
  it('UT-W92 候補ノード 10 個・窓 4 で、受け取った順と逆に解決させても未完了は 4 件以下で、平均色は同じ', async () => {
    // r0 の下の 8 つの葉(x・y・z ∈ {−4, 0})と r・r0 で実ノード 10 個。
    const pts: MaskPoint[] = [];
    for (const x of [-4, 0]) for (const y of [-4, 0]) for (const z of [-4, 0]) pts.push({ position: [x, y, z], color: g(40 + x + y + z + 20) });
    const o = await openK(withPoints(pts, null));
    const plan = planOf(o, [ALL_D0]);
    const d0 = plan.clouds.find((c) => c.folder === 'd0')!;
    expect(d0.aggregate).toHaveLength(10);
    const only = { ...plan, clouds: [d0] };

    let inFlight = 0;
    let maxInFlight = 0;
    let held: (() => void)[] = [];
    let scheduled = false;
    const pool = new InlinePool(async (task: Task): Promise<TaskResult> => {
      if (task.kind !== 'octreeNodeCollect') return runTask(task);
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise<void>((resolve) => {
        held.push(resolve);
        if (!scheduled) {
          scheduled = true;
          setTimeout(() => {
            scheduled = false;
            const batch = held.reverse();
            held = [];
            for (const r of batch) r();
          }, 0);
        }
      });
      inFlight--;
      return runTask(task);
    });
    const wrapped = await aggregate(only, o, pool, { window: 4 });
    const plain = await aggregate(only, o, new InlinePool(), { window: 4 });
    expect(maxInFlight).toBeLessThanOrEqual(4);
    expect(maxInFlight).toBeGreaterThan(1);
    expect(wrapped.colors).toEqual(plain.colors);
  });
});

describe('processMaskedCloudGroup の後片付け', () => {
  it('中断されたら ABORTED で、cloud-<n>/ を消す', async () => {
    const o = await openK();
    const plan = planOf(o, [ALL_D0]);
    const controller = new AbortController();
    controller.abort();
    const error = await processMaskedCloudGroup({
      bundle: o.bundle,
      plan: plan.clouds[0]!,
      colors: [[1, 2, 3]],
      workRoot,
      pool: new InlinePool(),
      window: 2,
      signal: controller.signal,
      progress: new ProgressReporter(),
    }).catch((e: unknown) => e);
    expect((error as BundleEditorError).code).toBe(ERROR_CODES.ABORTED);
    expect(readdirSync(workRoot)).toEqual([]);
  });
});

describe('UT-305(cloud-group の単位)点群のまとまりは変えたノードが 0 なら 3 エントリとも写し、あれば metadata.json は文字列が同じなら写し、points を合計で書き直して hash を残す', () => {
  it('UT-305 a 候補ノードはあるが中に点が無い cut なら 3 エントリとも写し、変えたノードが無い', async () => {
    const o = await openK();
    const plan = planOf(o, [prism('V2', 'cut', [12, 13], [-4, -3], [-0.5, 0.5])]);
    const d0 = plan.clouds.find((c) => c.folder === 'd0')!;
    expect(d0.candidates.length).toBeGreaterThan(0);
    const outcome = await maskGroup(o, d0, [null]);
    expect(outcome.same).toEqual({ metadata: true, hierarchy: true, octree: true });
    expect(outcome.nodes).toEqual([]);
    await outcome.release();
  });
  it('UT-305 b gray の blurColor なら metadata.json は写し、hierarchy.bin・octree.bin は書き直す', async () => {
    const o = await openK();
    const plan = planOf(o, [ALL_D0], 'gray');
    const outcome = await maskGroup(o, plan.clouds.find((c) => c.folder === 'd0')!, [GRAY_RGB]);
    expect(outcome.same).toEqual({ metadata: true, hierarchy: false, octree: false });
    expect(outcome.nodes.length).toBeGreaterThan(0);
    await outcome.release();
  });
  it('UT-305 c d0 の点 3 つを含む cut なら points を (元 − 3) にし、hash は元のまま、階層の合計も (元 − 3)', async () => {
    // 葉 r000 に 5 点を置き、そのうち y = −4・z = −4 の 3 点(サイト (14, x, −4))を切り取る(葉は空にならない)。
    const o = await openK(withPoints([
      { position: [-4, -4, -4] },
      { position: [-3, -4, -4] },
      { position: [-2, -4, -4] },
      { position: [-4, -2, -4] },
      { position: [-4, -2, -2] },
      { position: [8, -4, 8] },
    ], null));
    const potree = o.mask.potrees.get('d0')!;
    const plan = planOf(o, [prism('C', 'cut', [13.5, 14.5], [-4.5, -1.5], [-4.5, -3.5])]);
    const outcome = await maskGroup(o, plan.clouds.find((c) => c.folder === 'd0')!, [null]);
    expect(outcome.same).toEqual({ metadata: false, hierarchy: false, octree: false });
    expect(outcome.nodes.every((n) => !n.keptOne)).toBe(true);
    expect(outcome.metadataText).toBe(potree.metadataText.replace(`"points": ${potree.points}`, `"points": ${potree.points - 3}`));
    expect(outcome.metadataText).toContain(SYNTH_HASH);
    const total = parseHierarchy(outcome.hierarchy, potree.firstChunkSize).nodes.reduce((n, x) => n + x.pointCount, 0);
    expect(total).toBe(potree.points - 3);
    await outcome.release();
  });
});
