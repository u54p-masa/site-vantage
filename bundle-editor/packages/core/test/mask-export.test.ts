// マスクを当てる書き出し(詳細設計 §5.8・§5.10)のうち、点群の担当の分(平均色の集計・マスクを当てる点群のまとまり)。
// exportBundle(pipeline.ts)の経路が通るまでは、pipeline/cloud-group.ts の aggregateCloudColors・processMaskedCloudGroup と
// workers/tasks.ts の plyMask を直接呼んで確かめる。計画は試験の中で §4.12 の箱の比較のとおりに組む(mask/plan.ts は使わない)。
import { readdirSync } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Bundle } from '../src/bundle/bundle.ts';
import { BundleEditorError, ERROR_CODES } from '../src/errors.ts';
import { GRAY_RGB } from '../src/mask/cloud-mask.ts';
import { boundingSphere, boxesIntersect, prismBox, transformBox } from '../src/mask/geometry.ts';
import { resolveExportSettings } from '../src/mask/plan.ts';
import type { CloudPlan, MaskPlan } from '../src/mask/plan.ts';
import type { PlannedVolume, VolumeColors, VolumePaints } from '../src/mask/types.ts';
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
function prism(id: string, pointCloud: 'cut' | 'fill', x: readonly [number, number], y: readonly [number, number], z: readonly [number, number]): PlannedVolume {
  const polygon = [
    [x[0], y[0]],
    [x[1], y[0]],
    [x[1], y[1]],
    [x[0], y[1]],
  ] as const;
  const box = prismBox(polygon, z[0], z[1]);
  return {
    id,
    name: `${id} の名前`,
    pointCloud: { method: pointCloud, strengthCm: 5, fillColor: 'average' },
    panorama: { method: 'none', strengthDeg: 1.0, fillColor: '#808080' },
    polygon,
    zBottom: z[0],
    zTop: z[1],
    box,
    sphere: boundingSphere(box),
  };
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

/**
 * §4.12 のとおりに点群の計画を組む(ノードの箱をサイト座標へ写してボリュームの外接箱と比べ、交わる実ノードを候補にする)。
 * color はボリュームの点群のべた塗りの色(average か #808080)にする。
 */
function planOf(o: Opened, given: readonly PlannedVolume[], color: 'average' | 'gray' = 'average'): Pick<MaskPlan, 'settings' | 'volumes' | 'grids' | 'clouds' | 'plys'> {
  const settings = resolveExportSettings({});
  const volumes = given.map((v) => ({ ...v, pointCloud: { ...v.pointCloud, fillColor: color === 'gray' ? '#808080' : 'average' } }));
  const clouds: CloudPlan[] = [];
  for (const ds of o.bundle.datasets) {
    const potree = o.mask.potrees.get(ds.folder) ?? null;
    if (potree === null || volumes.length === 0) continue;
    const t = { rotation: ds.siteTransform.rotation, translation: ds.siteTransform.translation };
    const hit = (name: string, vs: readonly PlannedVolume[]): boolean => vs.some((v) => boxesIntersect(transformBox(t, potree.nodeBox(name)), v.box));
    const candidates = potree.nodes.filter((n) => hit(n.name, volumes)).map((n) => ({ name: n.name, offset: n.offset, size: n.size, pointCount: n.pointCount }));
    if (candidates.length === 0) continue;
    const averages = volumes.filter((v) => color === 'average' && v.pointCloud.method === 'fill');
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
  return { settings, volumes, grids: volumes.map(() => null), clouds, plys: [] };
}

/** 1 色の塗り方の並び(null は塗らない)。 */
const paintsOf = (colors: VolumeColors): VolumePaints => colors.map((c) => (c === null ? null : { kind: 'color' as const, rgb: c }));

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

async function aggregate(plan: Pick<MaskPlan, 'settings' | 'volumes' | 'grids' | 'clouds' | 'plys'>, o: Opened, pool: WorkerPool, extra: { window?: number; events?: ProgressEvent[]; signal?: AbortSignal; onEvent?: (e: ProgressEvent) => void } = {}) {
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
  return processMaskedCloudGroup({ bundle: o.bundle, plan: cloud, paints: paintsOf(colors), workRoot, pool, window: 2, progress: new ProgressReporter() });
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
const V1 = prism('V1', 'fill', [1.5, 2.5], [3.5, 4.5], [-0.5, 0.5]);
/** 箱は d0 のノードと交わるが点の無い所(サイト [12,13] × [−4,−3] は d0 の x ∈ [−4,−3]・y ∈ [−3,−2])。 */
const V2 = prism('V2', 'fill', [12, 13], [-4, -3], [-0.5, 0.5]);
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

describe('UT-283(cloud-group の単位)平均色は全データセットの八分木の中の点の整数の和から Σ(和 ÷ 倍率)÷ 点の数を四捨五入し、点が 0 なら灰色', () => {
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
    // ThreadPool を起こして集計を 3 回流すので、全体回の負荷の下では既定の 5 秒を超えて間欠的に打ち切られていた。
  }, 30_000);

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
      paints: paintsOf(colors),
    })) as PlyMaskTaskResult;
    expect(PlyCloud.parse(ply.bytes as Buffer).getColor(0)).toEqual([101, 101, 101]);
  });
});

/** d0 の全ノードを囲む average の柱(サイト座標で d0 の外接箱を覆い、d1 の外接箱とも交わる)。 */
const ALL_D0 = prism('A', 'fill', [-2, 16], [-6, 12], [-6, 12]);

describe('UT-288(cloud-group の単位)色の集計は候補ノードを元の offset の順に流して取り出し、範囲がファイルを超えれば POTREE_NODE、進捗は aggregate', () => {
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

describe('UT-W85(cloud-group の単位)fill だけのときの集計は fillColor が average のときにそのボリュームと交わる候補ノードだけを配り、#rrggbb の fill や cut だけでは行わない', () => {
  // サイト (10, 8, 0)(d0 の (8, 0, 0))の周りだけ。d1 の外接箱(サイト x ≤ 5)とは x で交わらない位置に置く。
  const D0_ONLY = prism('B', 'fill', [9.5, 10.5], [7.5, 8.5], [-0.5, 0.5]);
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
  it('UT-W85 b #808080・c cut だけなら 0 回で、aggregate の進捗が来ない', async () => {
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

describe('UT-W86(cloud-group の単位、fillColor average)中の点の数・平均は切り取りの前の点で数え、八分木の点の無いボリュームは PLY に頂点があっても点 0', () => {
  it('UT-W86 a B の色は (45, 45, 45) で、塗り 2・切り取り 0', async () => {
    // d0 のデータセット座標 (4, 8, z) はサイト (2, 4, z)。B は z −1〜1、C は z 0.25〜1 で色 50 の 2 点だけを含む。
    const o = await openK(withPoints([
      { position: [4, 8, -0.5], color: g(40) },
      { position: [4, 8, -0.25], color: g(40) },
      { position: [4, 8, 0.5], color: g(50) },
      { position: [4, 8, 0.75], color: g(50) },
      ...FAR,
    ], null));
    const B = prism('B', 'fill', [1.5, 2.5], [3.5, 4.5], [-1, 1]);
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
    const D = prism('D', 'fill', [-10.5, -9.5], [9.5, 10.5], [29.5, 30.5]);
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
      paints: paintsOf(colors),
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
      paints: paintsOf([[1, 2, 3]]),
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
  it('UT-305 b #808080 の fill なら metadata.json は写し、hierarchy.bin・octree.bin は書き直す', async () => {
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

// ---- 書き出しの流れの担当の分(UT-304・UT-306・UT-308・UT-309・UT-W90)。exportBundle を端から端まで通す ----
// 合成 bundle K(in.bundle)とプロジェクト(p.mask.json)を一時フォルダに置き、出力先は out/、workDir は workRoot、pool: 'inline'。
// 点群の担当の分と名前がぶつからないよう、ここの部品は ex で始める。
import { createHash as exCreateHash } from 'node:crypto';
import { promises as exFs } from 'node:fs';
import { readdir as exReaddir } from 'node:fs/promises';
import exYauzl from 'yauzl';
import { vi as exVi } from 'vitest';
import { WARNING_CODES as EX_WARNING_CODES } from '../src/errors.ts';
import { exportBundle as exExportBundle, WORK_DIR_PREFIX as EX_WORK_DIR_PREFIX, type ExportOptions as ExExportOptions } from '../src/pipeline/pipeline.ts';
import {
  MASK_DEFAULT_SCENE as EX_DEFAULT_SCENE,
  MASK_K_GRID as EX_K_GRID,
  makeMaskProject as exMakeProject,
  maskProjectText as exProjectText,
  maskSetK as exMaskSet,
  prismVolume as exPrism,
  rectMask2d as exRect,
  sceneDepth as exSceneDepth,
} from './synth/index.ts';

interface ExRawEntry {
  readonly name: string;
  readonly nameBytes: Buffer;
  readonly crc32: number;
  readonly compressedSize: number;
  readonly uncompressedSize: number;
  readonly method: number;
  readonly raw: Buffer;
}

/** yauzl で全エントリの名前のバイト列・CRC・サイズ・方式・圧縮済みのバイト列を読む。 */
async function exReadRaw(path: string): Promise<ExRawEntry[]> {
  const zip = await exYauzl.openPromise(path, { lazyEntries: true, decodeStrings: false });
  const out: ExRawEntry[] = [];
  try {
    for await (const entry of zip.eachEntry()) {
      const stream = await zip.openReadStreamPromise(entry, entry.compressionMethod === 0 ? {} : { decompress: false });
      const chunks: Buffer[] = [];
      for await (const c of stream) chunks.push(c as Buffer);
      const nameBytes = Buffer.from(entry.fileName as unknown as Buffer);
      out.push({
        name: nameBytes.toString('utf8'),
        nameBytes,
        crc32: entry.crc32,
        compressedSize: entry.compressedSize,
        uncompressedSize: entry.uncompressedSize,
        method: entry.compressionMethod,
        raw: Buffer.concat(chunks),
      });
    }
  } finally {
    zip.close();
  }
  return out;
}

const exSha = async (path: string): Promise<string> => exCreateHash('sha256').update(await exFs.readFile(path)).digest('hex');

interface ExPlaced {
  readonly input: string;
  readonly project: string;
  readonly outDir: string;
  readonly output: string;
}

/** in.bundle・p.mask.json・出力先のフォルダ out/ を置く。 */
async function exPlace(
  made: MaskBundle,
  content: {
    readonly version?: 1 | 2;
    readonly volumes?: readonly Record<string, unknown>[];
    readonly masks2d?: readonly Record<string, unknown>[];
    readonly export?: Record<string, unknown>;
  },
): Promise<ExPlaced> {
  const input = await dir.write('in.bundle', made.bytes);
  const project = await dir.write(
    'p.mask.json',
    // 書き出し設定を省いたら塗りつぶしの色を average にする(fill のボリュームを平均色で塗る。前の形の既定の average と同じ見た目)。
    exProjectText(exMakeProject({ source: { fileName: 'in.bundle', size: made.bytes.length, serial: '777' }, export: { panorama: { fillColor: 'average' } }, ...content })),
  );
  const outDir = join(dir.path, 'out');
  await mkdir(outDir, { recursive: true });
  return { input, project, outDir, output: join(outDir, 'out.bundle') };
}

const exOptions = (p: ExPlaced, extra: Partial<ExExportOptions> = {}): ExExportOptions => ({
  input: p.input,
  project: p.project,
  output: p.output,
  workDir: workRoot,
  pool: 'inline',
  ...extra,
});

/** マスク一式(V1・V2・M1)。 */
const exSet = (): { volumes: Record<string, unknown>[]; masks2d: Record<string, unknown>[] } => {
  const { V1: v1, V2: v2, M1: m1 } = exMaskSet();
  return { volumes: [v1, v2], masks2d: [m1] };
};

/** 後片付けの判定 C(.partial にはレポートの一時ファイルも含む)と、出力・レポートが無いこと。 */
async function exExpectCleanedUp(p: ExPlaced): Promise<void> {
  const files = await exReaddir(p.outDir);
  expect(files).not.toContain('out.bundle');
  expect(files).not.toContain('out.report.json');
  expect(files.filter((f) => f.endsWith('.partial'))).toEqual([]);
  expect((await exReaddir(workRoot)).filter((f) => f.startsWith(EX_WORK_DIR_PREFIX))).toEqual([]);
}

describe('UT-304 マスクを当てる export は変えたエントリだけを deflate で書き、それ以外は元の圧縮済みのバイト列を写す', () => {
  it('UT-304 1〜3. エントリの数・順・名前、違うエントリの集合と方式、開いたが変えなかった nvr', async () => {
    const p = await exPlace(await makeMaskBundle(EX_K_GRID), exSet());
    const { report } = await exExportBundle(exOptions(p));
    const [a, b] = await Promise.all([exReadRaw(p.input), exReadRaw(p.output)]);
    // 1.
    expect(b).toHaveLength(a.length);
    for (const [i, e] of a.entries()) expect((b[i] as ExRawEntry).nameBytes.equals(e.nameBytes)).toBe(true);
    // 2. 違うエントリの集合。
    const differs = a.filter((e, i) => !(b[i] as ExRawEntry).raw.equals(e.raw)).map((e) => e.name);
    const want = new Set<string>(report.panoramas.map((x) => x.entry));
    for (const c of report.pointClouds) {
      if (c.nodes.length > 0) {
        want.add(`${c.dataset}/cloud/hierarchy.bin`);
        want.add(`${c.dataset}/cloud/octree.bin`);
        // points の変わった metadata.json(切り取りがあった)。
        if (c.nodes.some((n) => n.pointsAfter !== n.pointsBefore)) want.add(`${c.dataset}/cloud/metadata.json`);
      }
      if (c.ply !== null) want.add(`${c.dataset}/pointcloud-pcs.ply`);
    }
    expect(report.panoramas.length).toBeGreaterThan(0);
    expect(report.pointClouds.length).toBeGreaterThan(0);
    expect(differs.sort()).toEqual([...want].sort());
    for (const name of differs) expect((b.find((e) => e.name === name) as ExRawEntry).method).toBe(8);
    // 3. 開いたが変えなかった nvr は元と同じ。
    const changed = new Set(report.panoramas.map((x) => x.entry));
    for (const [i, e] of a.entries()) {
      if (!e.name.endsWith('.nvr') || changed.has(e.name)) continue;
      const o = b[i] as ExRawEntry;
      expect([o.raw.equals(e.raw), o.crc32, o.compressedSize, o.uncompressedSize]).toEqual([true, e.crc32, e.compressedSize, e.uncompressedSize]);
    }
  });
});

describe('UT-306 マスクの警告は計画の分 → 書き終えた後の分(ボリューム → 2D マスク)の順で、1 つのボリューム・マスクに 1 件だけ出す', () => {
  /** d1 のパノラマ 1 の nvr が無く、全パノラマの深度が局所の平面 x = ±1・y = ±1(1 m 先の壁)。 */
  const variant = (): Promise<MaskBundle> =>
    makeMaskBundle({
      scene: [
        { type: 'plane', axis: 'x', value: 1 },
        { type: 'plane', axis: 'x', value: -1 },
        { type: 'plane', axis: 'y', value: 1 },
        { type: 'plane', axis: 'y', value: -1 },
      ],
      datasets: (d) => [d[0]!, { ...d[1]!, panoramas: [d[1]!.panoramas[0]!, { ...d[1]!.panoramas[1]!, nvr: false }] }],
    });
  const content = {
    volumes: [
      exPrism('V1', [100, 101], [100, 101], [0, 1], { pointCloud: 'fill', panorama: 'none' }),
      exPrism('V2', [200, 201], [200, 201], [0, 1], { pointCloud: 'cut', panorama: 'none' }),
      // d0 のデータセット座標 (8, 8, 8) の点(サイト (2, 8, 8))を含み、どのパノラマからも壁の向こう。
      exPrism('V3', [1.5, 2.5], [7.5, 8.5], [7.5, 8.5], { pointCloud: 'cut', panorama: 'blur' }),
    ],
    masks2d: [exRect('M1', { dataset: 'd0', index: 0 }, [-0.001, 0.001], [-0.001, 0.001]), exRect('M2', { dataset: 'd1', index: 1 }, [-10, 10], [-10, 10])],
  };

  it('UT-306 1〜3. a(fillColor average)と b(export {}。#808080)の警告の列・params・レポートの warnings', async () => {
    const made = await variant();
    const run = async (exportValue: Record<string, unknown>) => {
      const p = await exPlace(made, { ...content, export: exportValue });
      const warnings: BundleWarningLike[] = [];
      const { report } = await exExportBundle(exOptions(p, { onWarning: (w) => warnings.push(w) }));
      await exFs.rm(p.outDir, { recursive: true });
      return { warnings, report };
    };
    const a = await run({ panorama: { fillColor: 'average' } });
    const name = (id: string): { id: string; name: string } => ({ id, name: id });
    expect(a.warnings).toEqual([
      { code: 'PANO_NVR_MISSING', params: expect.objectContaining({ dataset: 'd1', panorama: '00001' }) },
      { code: EX_WARNING_CODES.MASK2D_NVR_MISSING, params: { id: 'M2', dataset: 'd1', panorama: '00001', entry: 'd1/pano/00001.nvr' } },
      { code: EX_WARNING_CODES.VOLUME_NO_POINTS_GRAY, params: name('V1') },
      { code: EX_WARNING_CODES.VOLUME_NO_POINTS, params: name('V2') },
      { code: EX_WARNING_CODES.VOLUME_NOT_VISIBLE, params: name('V3') },
      { code: EX_WARNING_CODES.MASK2D_NOT_VISIBLE, params: { id: 'M1' } },
    ]);
    // 2.
    const b = await run({});
    expect(b.warnings).toEqual(a.warnings.map((w, i) => (i === 2 ? { code: EX_WARNING_CODES.VOLUME_NO_POINTS, params: name('V1') } : w)));
    // 3.
    expect(a.report.warnings).toEqual(a.warnings);
    expect(b.report.warnings).toEqual(b.warnings);
  });
});

type BundleWarningLike = { readonly code: string; readonly params: Record<string, unknown> };

describe('UT-308 マスクの書き出しの途中の失敗・中断は後片付けを終えて止まり、レポートの改名に失敗したら改名した bundle も消す', () => {
  afterEach(() => {
    exVi.restoreAllMocks();
  });

  const expectStopped = async (made: MaskBundle, extra: Partial<ExExportOptions>, check: (error: BundleEditorError) => void): Promise<void> => {
    const p = await exPlace(made, exSet());
    const before = [await exSha(p.input), await exSha(p.project)];
    const error = await exExportBundle(exOptions(p, extra)).then(
      () => null,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(BundleEditorError);
    check(error as BundleEditorError);
    await exExpectCleanedUp(p);
    expect([await exSha(p.input), await exSha(p.project)]).toEqual(before);
  };

  it('UT-308 a. M1 の当たるタイル(d1 のパノラマ 1 の段 0・面 0・行 1・列 0 = 番号 2)を 64 バイトの 0 にすると TILE_FORMAT', async () => {
    const made = await makeMaskBundle({
      datasets: (d) => [
        d[0]!,
        { ...d[1]!, panoramas: [d[1]!.panoramas[0]!, { ...d[1]!.panoramas[1]!, nvr: { entry: (k) => (k === 2 ? Buffer.alloc(64) : undefined) } }] },
      ],
    });
    await expectStopped(made, {}, (e) => {
      expect(e.code).toBe(ERROR_CODES.TILE_FORMAT);
      expect(e.params).toEqual({ entry: 'd1/pano/00001.nvr', index: 2 });
    });
  });

  it('UT-308 b. onProgress の transform の 1 回目で abort すると ABORTED', async () => {
    const controller = new AbortController();
    await expectStopped(
      await makeMaskBundle(),
      { signal: controller.signal, onProgress: (e) => (e.phase === 'transform' ? controller.abort() : undefined) },
      (e) => expect(e.code).toBe(ERROR_CODES.ABORTED),
    );
  });

  it('UT-308 c. レポートの一時ファイルの改名だけを EIO で失敗させると INTERNAL(cause が EIO)で、改名した out.bundle も消す', async () => {
    const original = exFs.rename;
    const eio = Object.assign(new Error('EIO: i/o error'), { code: 'EIO' });
    exVi.spyOn(exFs, 'rename').mockImplementation(async (from, to) => {
      if (String(from).includes('.out.report.json.')) throw eio;
      return original(from, to);
    });
    await expectStopped(await makeMaskBundle(), {}, (e) => {
      expect(e.code).toBe(ERROR_CODES.INTERNAL);
      expect(e.cause).toBe(eio);
    });
  });

  it('UT-308 d. 深度タイル 1 枚を 7 × 8 にする(d0 のパノラマ 0)と DEPTH_FORMAT', async () => {
    const depth = exSceneDepth({ format: 'equirect', scene: EX_DEFAULT_SCENE, tileSize: (k) => (k === 128 ? [7, 8] : undefined) });
    const made = await makeMaskBundle({ datasets: (d) => [{ ...d[0]!, panoramas: [{ ...d[0]!.panoramas[0]!, nvr: { depth } }, ...d[0]!.panoramas.slice(1)] }, d[1]!] });
    await expectStopped(made, {}, (e) => {
      expect(e.code).toBe(ERROR_CODES.DEPTH_FORMAT);
      expect(e.params['entry']).toBe('d0/pano/00000.nvr');
    });
  });
});

describe('UT-309 ボリュームも 2D マスクも無いプロジェクトは全エントリを写し、空のレポートを書く', () => {
  it('UT-309 1・2. 出力の全エントリが入力と一致し、レポートの配列が空で settings が mosaic・1.0', async () => {
    const p = await exPlace(await makeMaskBundle(), { export: { panorama: { method: 'mosaic' } } });
    const { report } = await exExportBundle(exOptions(p));
    const [a, b] = await Promise.all([exReadRaw(p.input), exReadRaw(p.output)]);
    expect(b).toHaveLength(a.length);
    for (const [i, e] of a.entries()) {
      const o = b[i] as ExRawEntry;
      expect([o.nameBytes.equals(e.nameBytes), o.raw.equals(e.raw), o.crc32, o.method]).toEqual([true, true, e.crc32, e.method]);
    }
    expect([report.panoramas, report.pointClouds, report.volumes, report.warnings]).toEqual([[], [], [], []]);
    expect(report.settings.panorama).toEqual({ method: 'mosaic', strengthDeg: 1.0, fillColor: '#808080' });
  });
});

describe('UT-W90 レポートは bundle の一時ファイルを閉じた後に一時ファイルへ書いて fsync し、bundle の改名の直後に改名する', () => {
  afterEach(() => {
    exVi.restoreAllMocks();
  });

  it('UT-W90 1・2. sync → bundle の改名 → レポートの改名の順で、書き終えた後の警告の時点では出力もレポートも無い', async () => {
    // 書き終えた後の警告を出すため、点の無い所の柱 V3(cut・none)を足す。
    const { V1: v1, V2: v2, M1: m1 } = exMaskSet();
    const p = await exPlace(await makeMaskBundle(), {
      volumes: [v1, v2, exPrism('V3', [100, 101], [100, 101], [0, 1], { pointCloud: 'cut', panorama: 'none' })],
      masks2d: [m1],
    });
    const calls: string[] = [];
    const pathOf = new WeakMap<object, string>();
    const originalOpen = exFs.open;
    exVi.spyOn(exFs, 'open').mockImplementation(async (...args: Parameters<typeof exFs.open>) => {
      const handle = await originalOpen(...args);
      pathOf.set(handle, String(args[0]));
      return handle;
    });
    const probe = await originalOpen(p.input, 'r');
    const handleProto = Object.getPrototypeOf(probe) as { sync: () => Promise<void> };
    await probe.close();
    const originalSync = handleProto.sync;
    exVi.spyOn(handleProto, 'sync').mockImplementation(async function (this: object) {
      calls.push(`sync ${pathOf.get(this) ?? '?'}`);
      return originalSync.call(this);
    });
    const originalRename = exFs.rename;
    exVi.spyOn(exFs, 'rename').mockImplementation(async (from, to) => {
      calls.push(`rename ${String(from)} -> ${String(to)}`);
      return originalRename(from, to);
    });
    let atWarning: string[] | null = null;
    await exExportBundle(
      exOptions(p, {
        onWarning: (w) => {
          if (w.code === EX_WARNING_CODES.VOLUME_NO_POINTS) atWarning = readdirSync(p.outDir);
        },
      }),
    );
    const reportTemp = /\/\.out\.report\.json\.\d+-[0-9a-f]+\.partial$/;
    const bundleTemp = /\/\.out\.bundle\.\d+-[0-9a-f]+\.partial$/;
    const iSync = calls.findIndex((c) => c.startsWith('sync ') && reportTemp.test(c.slice(5)));
    const iBundle = calls.findIndex((c) => c.startsWith('rename ') && bundleTemp.test(c.split(' -> ')[0] as string));
    const iReport = calls.findIndex((c) => c.startsWith('rename ') && reportTemp.test(c.split(' -> ')[0] as string));
    expect(iSync).toBeGreaterThanOrEqual(0);
    expect([iSync < iBundle, iBundle + 1 === iReport]).toEqual([true, true]);
    expect(calls[iBundle]?.endsWith(`-> ${p.output}`)).toBe(true);
    expect(calls[iReport]?.endsWith(`-> ${join(p.outDir, 'out.report.json')}`)).toBe(true);
    // 2.
    expect(atWarning).not.toBeNull();
    const seen = atWarning as unknown as string[];
    expect(seen).not.toContain('out.bundle');
    expect(seen).not.toContain('out.report.json');
    expect(seen.some((f) => /^\.out\.bundle\.\d+-[0-9a-f]+\.partial$/.test(f))).toBe(true);
  });
});

// ---- 点群の担当のケースの exportBundle の経路(UT-283・UT-288・UT-W85・UT-W86・UT-W92・UT-305)。書き出しの流れの担当が足す ----
// 計画は mask/plan.ts(exportBundle の中と同じ)で作り、レポート・警告・エントリの圧縮方式・後片付けの判定 C を見る。
import { planMask as exPlanMask, type MaskPlan as ExMaskPlan } from '../src/mask/plan.ts';
import { validateProject as exValidate } from '../src/project/schema.ts';

/** 点群だけを変える柱(panorama は none。パノラマを開かない)。 */
const exCloudPrism = (id: string, pointCloud: 'cut' | 'fill', x: readonly [number, number], y: readonly [number, number], z: readonly [number, number]) =>
  exPrism(id, x, y, z, { name: `${id} の名前`, pointCloud, panorama: 'none' });

/** 置いた入力の計画(exportBundle の中と同じ planMask)。 */
async function exPlanOf(p: ExPlaced): Promise<ExMaskPlan> {
  const bundle = await Bundle.open(p.input);
  try {
    return await exPlanMask(bundle, exValidate(JSON.parse(await exFs.readFile(p.project, 'utf8'))), () => undefined);
  } finally {
    await bundle.close();
  }
}

const exAllD0 = (): Record<string, unknown> => exCloudPrism('A', 'fill', [-2, 16], [-6, 12], [-6, 12]);

describe('UT-283(exportBundle の経路)export.panorama.fillColor average のレポートの平均色は全データセットの八分木の点の整数の和から求め、点が 0 なら灰色で、プールとデータセットの並びによらない', () => {
  const volumes = [exCloudPrism('V1', 'fill', [1.5, 2.5], [3.5, 4.5], [-0.5, 0.5]), exCloudPrism('V2', 'fill', [12, 13], [-4, -3], [-0.5, 0.5])];
  const run = async (options: MakeMaskBundleOptions, extra: Partial<ExExportOptions>) => {
    const p = await exPlace(await makeMaskBundle(options), { volumes });
    const result = await exExportBundle(exOptions(p, extra));
    await exFs.rm(p.outDir, { recursive: true });
    return result.report;
  };

  it('UT-283 1・2. a(inline・jobs 1)・b(ThreadPool・jobs 2)・c(データセットの並びを入れ替え)とも V1 は (101, 101, 101)、V2 は灰色で、V1 は八分木 3 点・PLY 1 頂点を塗る', async () => {
    const swapped: MakeMaskBundleOptions = { datasets: (d) => [...(k283().datasets as NonNullable<MakeMaskBundleOptions['datasets']>)(d)].reverse() };
    const reports = [
      await run(k283(), { jobs: 1 }),
      await run(k283(), { pool: 'thread', jobs: 2 }),
      await run(swapped, { jobs: 1 }),
    ];
    for (const r of reports) {
      expect(r.volumes.map((v) => v.color)).toEqual([
        [101, 101, 101],
        [128, 128, 128],
      ]);
      expect(r.volumes.map((v) => [v.paintedPoints, v.paintedPlyVertices])).toEqual([
        [3, 1],
        [0, 0],
      ]);
      expect(r.warnings.filter((w) => w.code === EX_WARNING_CODES.VOLUME_NO_POINTS_GRAY)).toEqual([
        { code: EX_WARNING_CODES.VOLUME_NO_POINTS_GRAY, params: { id: 'V2', name: 'V2 の名前' } },
      ]);
    }
  });
});

describe('UT-288(exportBundle の経路)集計は候補ノードを元の offset の順に流し、作業領域へ書かず、範囲の超過は POTREE_NODE・中断は ABORTED で後片付けを終える', () => {
  it('UT-288 1. 受けたノードの順が元の offset の昇順、aggregate の total・entry が合い、集計の間 workDir の下のファイルが増えない', async () => {
    const p = await exPlace(await makeMaskBundle(withPoints(null, null, { d0Reverse: true })), { volumes: [exAllD0()] });
    const plan = await exPlanOf(p);
    const d0 = plan.clouds.find((c) => c.folder === 'd0') as CloudPlan;
    const { pool, collected } = recordingPool();
    const listings: string[][] = [];
    const events: ProgressEvent[] = [];
    await exExportBundle(
      exOptions(p, {
        pool,
        onProgress: (e) => {
          events.push(e);
          if (e.phase === 'aggregate') listings.push((readdirSync(workRoot, { recursive: true }) as string[]).sort());
        },
      }),
    );
    const byOffset = [...d0.aggregate].sort((x, y) => x.offset - y.offset).map((n) => `d0/cloud/octree.bin:${n.name}`);
    expect(d0.aggregate.map((n) => `d0/cloud/octree.bin:${n.name}`)).not.toEqual(byOffset);
    expect(collected.filter((c) => c.startsWith('d0/'))).toEqual(byOffset);
    const total = plan.clouds.reduce((n, c) => n + c.aggregate.length, 0);
    const agg = events.filter((e) => e.phase === 'aggregate');
    expect(agg.map((e) => e.total)).toEqual(agg.map(() => total));
    expect(agg.filter((e) => e.entry === 'd0/cloud/octree.bin')).toHaveLength(d0.aggregate.length);
    expect(listings.length).toBeGreaterThan(1);
    for (const l of listings) expect(l).toEqual(listings[0]);
  });

  it('UT-288 2. b は POTREE_NODE(entry が d0/cloud/octree.bin)、c(aggregate の 1 回目で abort)は ABORTED で、どちらも後片付けの判定 C を満たす', async () => {
    const plain = await makeMaskBundle();
    const d0 = plain.potrees.get('d0');
    const last = [...(d0?.nodes ?? [])].sort((x, y) => x.offset - y.offset).at(-1)?.name as string;
    const broken = await makeMaskBundle({ datasets: (d) => [{ ...d[0]!, potree: { ...d[0]!.potree, outOfRange: last } }, d[1]!] });
    const pb = await exPlace(broken, { volumes: [exAllD0()] });
    const eb = await exExportBundle(exOptions(pb)).catch((e: unknown) => e);
    expect((eb as BundleEditorError).code).toBe(ERROR_CODES.POTREE_NODE);
    expect((eb as BundleEditorError).params['entry']).toBe('d0/cloud/octree.bin');
    await exExpectCleanedUp(pb);

    await exFs.rm(pb.outDir, { recursive: true });
    const pc = await exPlace(plain, { volumes: [exAllD0()] });
    const controller = new AbortController();
    const ec = await exExportBundle(
      exOptions(pc, { signal: controller.signal, onProgress: (e) => (e.phase === 'aggregate' ? controller.abort() : undefined) }),
    ).catch((e: unknown) => e);
    expect((ec as BundleEditorError).code).toBe(ERROR_CODES.ABORTED);
    await exExpectCleanedUp(pc);
  });
});

describe('UT-W85(exportBundle の経路)fill だけのときの集計は fillColor が average のときにそのボリュームと交わる候補ノードだけを配り、#rrggbb の fill や cut だけでは行わない', () => {
  const B = (): Record<string, unknown> => exCloudPrism('B', 'fill', [9.5, 10.5], [7.5, 8.5], [-0.5, 0.5]);
  const run = async (volumes: Record<string, unknown>[], color: 'average' | 'gray') => {
    const p = await exPlace(await makeMaskBundle(), { volumes, export: { panorama: { fillColor: color === 'gray' ? '#808080' : 'average' } } });
    const { pool, collected } = recordingPool();
    const events: ProgressEvent[] = [];
    await exExportBundle(exOptions(p, { pool, onProgress: (e) => events.push(e) }));
    const plan = await exPlanOf(p);
    await exFs.rm(p.outDir, { recursive: true });
    return { collected, events, plan };
  };

  it('UT-W85 1. a は d0 の集計の候補ノードの数だけ呼ばれ、d1 のノードでは呼ばれない', async () => {
    const a = await run([B(), exCloudPrism('C', 'cut', [-3, -2], [3.5, 4.5], [-0.5, 0.5])], 'average');
    const d0 = a.plan.clouds.find((c) => c.folder === 'd0') as CloudPlan;
    expect(a.plan.clouds.find((c) => c.folder === 'd1')?.candidates.length).toBeGreaterThan(0);
    expect(a.collected.length).toBe(d0.aggregate.length);
    expect(a.collected.length).toBeGreaterThan(0);
    expect(a.collected.every((c) => c.startsWith('d0/'))).toBe(true);
  });

  it('UT-W85 2. b(#808080)・c(cut だけ)は 0 回で、aggregate の進捗が来ない', async () => {
    for (const r of [await run([B()], 'gray'), await run([exCloudPrism('C', 'cut', [9.5, 10.5], [7.5, 8.5], [-0.5, 0.5])], 'average')]) {
      expect(r.collected).toEqual([]);
      expect(r.events.filter((e) => e.phase === 'aggregate')).toEqual([]);
    }
  });
});

describe('UT-W86(exportBundle の経路、fillColor average)中の点の数・平均は切り取りの前の点で数え、八分木の点の無いボリュームは PLY に頂点があっても点 0', () => {
  it('UT-W86 1. a の B の color は (45, 45, 45)、塗り 2・切り取り 0、警告に B の VOLUME_NO_POINTS(_GRAY) が無い', async () => {
    const made = await makeMaskBundle(
      withPoints(
        [
          { position: [4, 8, -0.5], color: g(40) },
          { position: [4, 8, -0.25], color: g(40) },
          { position: [4, 8, 0.5], color: g(50) },
          { position: [4, 8, 0.75], color: g(50) },
          ...FAR,
        ],
        null,
      ),
    );
    const p = await exPlace(made, {
      volumes: [exCloudPrism('C', 'cut', [1.5, 2.5], [3.5, 4.5], [0.25, 1]), exCloudPrism('B', 'fill', [1.5, 2.5], [3.5, 4.5], [-1, 1])],
    });
    const { report } = await exExportBundle(exOptions(p));
    const b = report.volumes.find((v) => v.id === 'B');
    expect([b?.color, b?.paintedPoints, b?.removedPoints]).toEqual([[45, 45, 45], 2, 0]);
    expect(report.volumes.find((v) => v.id === 'C')?.removedPoints).toBe(2);
    expect(report.warnings.filter((w) => w.params['id'] === 'B')).toEqual([]);
  });

  it('UT-W86 2. b の D は (128, 128, 128) で VOLUME_NO_POINTS_GRAY が 1 件、paintedPlyVertices が中の頂点の数', async () => {
    const p = await exPlace(await makeMaskBundle(), { volumes: [exCloudPrism('D', 'fill', [-10.5, -9.5], [9.5, 10.5], [29.5, 30.5])] });
    const warnings: BundleWarningLike[] = [];
    const { report } = await exExportBundle(exOptions(p, { onWarning: (w) => warnings.push(w) }));
    const d = report.volumes[0];
    expect([d?.color, d?.paintedPlyVertices]).toEqual([[128, 128, 128], 1]);
    expect(warnings.filter((w) => w.params['id'] === 'D')).toEqual([
      { code: EX_WARNING_CODES.VOLUME_NO_POINTS_GRAY, params: { id: 'D', name: 'D の名前' } },
    ]);
  });
});

describe('UT-W92(exportBundle の経路)集計の未完了の仕事は jobs × 2 までに抑え、結果はノードの順に受けて足す', () => {
  it('UT-W92 1・2. jobs 2・候補ノード 10 個で逆の順に解決させても未完了は 4 件以下で、レポートの平均色は包まないときと同じ', async () => {
    const pts: MaskPoint[] = [];
    for (const x of [-4, 0]) for (const y of [-4, 0]) for (const z of [-4, 0]) pts.push({ position: [x, y, z], color: g(40 + x + y + z + 20) });
    const made = await makeMaskBundle(withPoints(pts, null));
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
    const p = await exPlace(made, { volumes: [exAllD0()] });
    expect((await exPlanOf(p)).clouds.find((c) => c.folder === 'd0')?.aggregate).toHaveLength(10);
    const wrapped = await exExportBundle(exOptions(p, { pool, jobs: 2 }));
    await exFs.rm(p.outDir, { recursive: true });
    const p2 = await exPlace(made, { volumes: [exAllD0()] });
    const plain = await exExportBundle(exOptions(p2, { jobs: 2 }));
    expect(maxInFlight).toBeLessThanOrEqual(4);
    expect(maxInFlight).toBeGreaterThan(1);
    expect(wrapped.report.volumes.map((v) => v.color)).toEqual(plain.report.volumes.map((v) => v.color));
  });
});

describe('UT-305(exportBundle の経路)点群のまとまりは変えたノードが 0 なら 3 エントリとも写し、あれば metadata.json は文字列が同じなら写し、points を合計で書き直して hash を残す', () => {
  const CLOUD = ['d0/cloud/metadata.json', 'd0/cloud/hierarchy.bin', 'd0/cloud/octree.bin'];
  const run = async (made: MaskBundle, volumes: Record<string, unknown>[], color: 'average' | 'omit' = 'average') => {
    const p = await exPlace(made, { volumes, export: color === 'omit' ? {} : { panorama: { fillColor: 'average' } } });
    const { report } = await exExportBundle(exOptions(p));
    const [a, b] = await Promise.all([exReadRaw(p.input), exReadRaw(p.output)]);
    const pick = (list: ExRawEntry[]) => CLOUD.map((n) => list.find((e) => e.name === n) as ExRawEntry);
    return { report, input: pick(a), output: pick(b), p };
  };

  it('UT-305 1. a(候補ノードはあるが中に点が無い cut)は 3 エントリとも元のまま写し、pointClouds[] が空', async () => {
    const r = await run(await makeMaskBundle(), [exCloudPrism('V', 'cut', [12, 13], [-4, -3], [-0.5, 0.5])]);
    expect((await exPlanOf(r.p)).clouds.find((c) => c.folder === 'd0')?.candidates.length).toBeGreaterThan(0);
    r.input.forEach((e, i) => expect([r.output[i]!.raw.equals(e.raw), r.output[i]!.method]).toEqual([true, e.method]));
    expect(r.report.pointClouds).toEqual([]);
  });

  it('UT-305 2. b(fill。fillColor は省く)は metadata.json を写し、hierarchy.bin・octree.bin を方式 8 で書く', async () => {
    const r = await run(await makeMaskBundle(), [exAllD0()], 'omit');
    expect(r.output[0]!.raw.equals(r.input[0]!.raw)).toBe(true);
    expect([r.output[1]!.method, r.output[2]!.method]).toEqual([8, 8]);
    expect(r.output[2]!.raw.equals(r.input[2]!.raw)).toBe(false);
  });

  it('UT-305 3. c(3 点を切り、どのノードも空にしない)は metadata.json の points だけを (元 − 3) にし、hierarchy.bin の pointCount の合計も (元 − 3)', async () => {
    // (4, 8, z) はサイト (2, 4, z)。相方の (4.5, 8, z)(サイト (2, 4.5, z))は同じ葉に残る。
    const pts: MaskPoint[] = [];
    for (const z of [-4, 0, 4]) pts.push({ position: [4, 8, z] }, { position: [4.5, 8, z] });
    const made = await makeMaskBundle(withPoints([...pts, ...FAR], null));
    const r = await run(made, [exCloudPrism('V', 'cut', [1.5, 2.5], [3.5, 4.25], [-4.5, 4.5])]);
    expect(r.report.volumes[0]?.removedPoints).toBe(3);
    expect(r.report.pointClouds[0]?.nodes.every((n) => !n.keptOne)).toBe(true);
    expect(r.output[0]!.method).toBe(8);
    const entries = async (path: string): Promise<Map<string, Buffer>> => {
      const zip = await exYauzl.openPromise(path, { lazyEntries: true });
      const out = new Map<string, Buffer>();
      try {
        for await (const entry of zip.eachEntry()) {
          const stream = await zip.openReadStreamPromise(entry);
          const chunks: Buffer[] = [];
          for await (const c of stream) chunks.push(c as Buffer);
          out.set(entry.fileName, Buffer.concat(chunks));
        }
      } finally {
        zip.close();
      }
      return out;
    };
    const [inE, outE] = await Promise.all([entries(r.p.input), entries(r.p.output)]);
    const before = (inE.get(CLOUD[0]!) as Buffer).toString('utf8');
    const after = (outE.get(CLOUD[0]!) as Buffer).toString('utf8');
    const points = parsePotreeMetadata(before).points;
    expect(after).toBe(before.replace(`"points": ${points}`, `"points": ${points - 3}`).replace(`"points":${points}`, `"points":${points - 3}`));
    expect(after).toContain(String(SYNTH_HASH));
    const meta = parsePotreeMetadata(after);
    const sum = parseHierarchy(outE.get(CLOUD[1]!) as Buffer, meta.firstChunkSize).nodes.reduce((n, x) => n + x.pointCount, 0);
    expect(sum).toBe(points - 3);
  });
});

// ---- 結果の保持(UT-W93。詳細設計 §4.19・§5.8)。buildReport を包んで、書き出しのループがレポートへ渡す結果を見る ----
import type { MaskResults as W93MaskResults } from '../src/mask/report.ts';

/** 包んだ buildReport に渡った results(recording が true の間だけ記録する)。 */
const w93 = vi.hoisted(() => ({ recording: false, results: [] as unknown[] }));
vi.mock('../src/mask/report.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/mask/report.ts')>();
  return {
    ...actual,
    buildReport: (input: Parameters<typeof actual.buildReport>[0]) => {
      if (w93.recording) w93.results.push(input.results);
      return actual.buildReport(input);
    },
  };
});

describe('UT-W93 書き出しのループはレポートのために残す nvrMask・plyMask の結果から、書き終えたバイト列を外して空にする', () => {
  afterEach(() => {
    w93.recording = false;
    w93.results.length = 0;
  });

  /** 格子の K とマスク一式で書き出し、出力の SHA-256・startedAt と elapsedMs を除いたレポートを返す。 */
  const run = async (record: boolean): Promise<{ sha: string; report: Record<string, unknown> }> => {
    const p = await exPlace(await makeMaskBundle(EX_K_GRID), exSet());
    w93.recording = record;
    try {
      await exExportBundle(exOptions(p));
    } finally {
      w93.recording = false;
    }
    const sha = await exSha(p.output);
    const { startedAt: _startedAt, elapsedMs: _elapsedMs, ...report } = JSON.parse(await exFs.readFile(join(p.outDir, 'out.report.json'), 'utf8')) as Record<string, unknown>;
    await exFs.rm(p.outDir, { recursive: true });
    return { sha, report };
  };

  it('UT-W93 1・2. a の変えたパノラマ・PLY の outcome.bytes はすべて空で、a と b の出力とレポートが一致する', async () => {
    const a = await run(true);
    expect(w93.results).toHaveLength(1);
    const results = w93.results[0] as W93MaskResults;
    // 1.
    const panoramaBytes = results.panoramas.flatMap(({ outcome }) => (outcome.changed ? [outcome.bytes.byteLength] : []));
    const plyBytes = results.plys.flatMap(({ outcome }) => (outcome.bytes === null ? [] : [outcome.bytes.byteLength]));
    expect(panoramaBytes.length).toBeGreaterThan(0);
    expect(plyBytes.length).toBeGreaterThan(0);
    expect(panoramaBytes.every((n) => n === 0)).toBe(true);
    expect(plyBytes.every((n) => n === 0)).toBe(true);
    // 2.
    const b = await run(false);
    expect(w93.results).toHaveLength(1);
    expect(b.sha).toBe(a.sha);
    expect(b.report).toStrictEqual(a.report);
  });
});

// ---- 点群の 4 つの処理(UT-891・UT-892・UT-893・UT-898・UT-W322・UT-W326。詳細設計 §4.17・§4.17.1・§5.8・§5.10) ----
/** UT-892 の上限の差し替え(value が null なら元の値)。 */
const voxLimit = vi.hoisted(() => ({ value: null as number | null, actual: 0 }));
vi.mock('../src/mask/voxel.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/mask/voxel.ts')>();
  voxLimit.actual = actual.VOXEL_LIMIT;
  return {
    ...actual,
    get VOXEL_LIMIT(): number {
      return voxLimit.value ?? actual.VOXEL_LIMIT;
    },
  };
});

/** 出力の bundle の点群(データセットのフォルダ → ノード名 → 点)。位置はデータセット座標(× 0.125 − 5)、色は八分木の値。 */
async function voxCloudPoints(path: string, folder: string): Promise<Map<string, { positions: number[][]; colors: number[][]; others: Buffer[] }>> {
  const zip = await exYauzl.openPromise(path, { lazyEntries: true });
  const files = new Map<string, Buffer>();
  try {
    for await (const entry of zip.eachEntry()) {
      if (!entry.fileName.startsWith(`${folder}/cloud/`)) continue;
      const stream = await zip.openReadStreamPromise(entry);
      const chunks: Buffer[] = [];
      for await (const c of stream) chunks.push(c as Buffer);
      files.set(entry.fileName.slice(folder.length + 7), Buffer.concat(chunks));
    }
  } finally {
    zip.close();
  }
  const meta = parsePotreeMetadata((files.get('metadata.json') as Buffer).toString('utf8'));
  const octree = files.get('octree.bin') as Buffer;
  const out = new Map<string, { positions: number[][]; colors: number[][]; others: Buffer[] }>();
  for (const n of parseHierarchy(files.get('hierarchy.bin') as Buffer, meta.firstChunkSize).nodes) {
    if (n.pointCount === 0) continue;
    const node = decodeNode(decompressNode(octree.subarray(n.offset, n.offset + n.size), n.name), meta.attributes, n.pointCount, n.name);
    const positions: number[][] = [];
    const colors: number[][] = [];
    for (let i = 0; i < node.pointCount; i++) {
      positions.push([0, 1, 2].map((a) => (node.positions[i * 3 + a] as number) * 0.125 - 5));
      colors.push(node.colors === null ? [] : [...node.colors.subarray(i * 3, i * 3 + 3)]);
    }
    out.set(n.name, { positions, colors, others: node.others.map((o) => Buffer.from(o.data)) });
  }
  return out;
}

/** 出力の点群で、データセット座標 p の点の色を全部(ノード名と組で)。 */
function voxColorsAt(points: Map<string, { positions: number[][]; colors: number[][] }>, p: readonly number[]): [string, number[]][] {
  const found: [string, number[]][] = [];
  for (const [name, n] of points) n.positions.forEach((q, i) => (q.every((v, a) => v === p[a]) ? found.push([name, n.colors[i] as number[]]) : undefined));
  return found;
}

/** 出力の bundle の d0 の PLY。 */
async function voxPly(path: string): Promise<PlyCloud> {
  const zip = await exYauzl.openPromise(path, { lazyEntries: true });
  try {
    for await (const entry of zip.eachEntry()) {
      if (entry.fileName !== 'd0/pointcloud-pcs.ply') continue;
      const stream = await zip.openReadStreamPromise(entry);
      const chunks: Buffer[] = [];
      for await (const c of stream) chunks.push(c as Buffer);
      return PlyCloud.parse(Buffer.concat(chunks));
    }
  } finally {
    zip.close();
  }
  throw new Error('PLY が無い');
}

const voxVertex = (position: readonly [number, number, number], c: number) => ({ position, color: [c, c, c] as const, normal: [0, 0, 1] as const, curvature: 0.5 });

/** d0 の八分木を名指しのノードの点だけにし、d0 の PLY の頂点を差し替えた合成 bundle K。 */
function voxD0(nodes: Record<string, readonly MaskPoint[]>, vertices: readonly ReturnType<typeof voxVertex>[]): MakeMaskBundleOptions {
  return { datasets: (d) => [{ ...d[0]!, potree: { ...d[0]!.potree, nodes }, ply: { vertices } }, d[1]!] };
}

describe('UT-891 blur・mosaic は全段の八分木の点と PLY をまとめて集計し、同じボクセルの点は段・ノード・PLY・並列数によらず同じ色になる', () => {
  // d0 の site = (10 − y, x, z)。Q1 = サイト [12, 12.25) × [−2, −1.75) × [−2, −1.75)、Q2 はその x の隣 [12.25, 12.5)。
  // r・r0・r00 の Q1 の点は d0 の (−2, −2, −2)・(−1.875, −2, −2)・(−2, −2, −1.875)、Q2 の点は (−2, −2.25, −2)、PLY の Q1 の頂点は (−1.875, −2.0625, −1.9375)。
  const options = voxD0(
    {
      r: [{ position: [-2, -2, -2], color: g(10) }],
      r0: [{ position: [-1.875, -2, -2], color: g(20) }, { position: [-2, -2.25, -2], color: g(200) }],
      r00: [{ position: [-2, -2, -1.875], color: g(30) }],
    },
    [voxVertex([-1.875, -2.0625, -1.9375], 40), voxVertex([5, 5, 5], 7)],
  );
  const V = (pc: 'blur' | 'mosaic') => exPrism('V', [11.9, 12.4], [-2.1, -1.8], [-2.1, -1.8], { name: 'V の名前', pointCloud: pc, panorama: 'none' });

  it.each(['mosaic', 'blur'] as const)('UT-891 1〜4. %s の点・頂点の色・レポート・並列数で同じ出力', async (pc) => {
    const made = await makeMaskBundle(options);
    const hashes: string[] = [];
    for (const extra of [{ pool: 'inline' as const }, { pool: 'thread' as const, jobs: 2 }]) {
      const p = await exPlace(made, { volumes: [V(pc)], export: { pointCloud: { strengthCm: 25 } } });
      const { report } = await exExportBundle(exOptions(p, extra));
      const pts = await voxCloudPoints(p.output, 'd0');
      const q1 = pc === 'mosaic' ? 25 : 60;
      const q2 = pc === 'mosaic' ? 200 : 60;
      expect(voxColorsAt(pts, [-2, -2, -2])).toEqual([['r', [q1, q1, q1]]]);
      expect(voxColorsAt(pts, [-1.875, -2, -2])).toEqual([['r0', [q1, q1, q1]]]);
      expect(voxColorsAt(pts, [-2, -2, -1.875])).toEqual([['r00', [q1, q1, q1]]]);
      expect(voxColorsAt(pts, [-2, -2.25, -2])).toEqual([['r0', [q2, q2, q2]]]);
      const ply = await voxPly(p.output);
      expect([ply.getColor(0), ply.getColor(1)]).toEqual([[q1, q1, q1], [7, 7, 7]]);
      expect(report.volumes).toEqual([
        {
          id: 'V',
          name: 'V の名前',
          orientation: 'horizontal',
          panorama: { method: 'none', strengthDeg: 1.0, fillColor: '#808080' },
          pointCloud: { method: pc, strengthCm: 25, fillColor: '#808080' },
          panoramas: 0,
          removedPoints: 0,
          paintedPoints: 4,
          removedPlyVertices: 0,
          paintedPlyVertices: 1,
          color: null,
        },
      ]);
      hashes.push(await exSha(p.output));
      await exFs.rm(p.outDir, { recursive: true });
    }
    expect(hashes[1]).toBe(hashes[0]);
  }, 30_000);
});

describe('UT-892 ボクセルの鍵の数が全ボリュームの合計で VOXEL_LIMIT を超えた時点で止め、ちょうどなら通る', () => {
  afterEach(() => {
    voxLimit.value = null;
  });
  // strengthCm 5。V1(blur)は d0 の (0|4, 4, 0|4)(サイト (6, 0|4, 0|4))の 4 点 = 4 ボクセル、V2(mosaic)は d1 の (0, 4, 0|4)(サイト (0, 6, 0|4))の 2 点。
  const V1 = () => exPrism('V1', [5.9, 6.1], [-0.1, 4.1], [-0.1, 4.1], { name: 'V1 の名前', pointCloud: 'blur', panorama: 'none' });
  const V2 = (z: readonly [number, number]) => exPrism('V2', [-0.1, 0.1], [5.9, 6.1], z, { name: 'V2 の名前', pointCloud: 'mosaic', panorama: 'none' });
  const run = async (z: readonly [number, number]) => {
    const p = await exPlace(await makeMaskBundle(), { volumes: [V1(), V2(z)], export: { pointCloud: { strengthCm: 5 } } });
    const { pool, collected } = recordingPool();
    const error = await exExportBundle(exOptions(p, { pool })).then(
      () => null,
      (e: unknown) => e as BundleEditorError,
    );
    const atThrow = collected.length;
    await new Promise((r) => setTimeout(r, 30));
    return { p, error, atThrow, after: collected.length };
  };

  it('UT-892 1. 上限の定数は 2,000,000', () => {
    expect(voxLimit.actual).toBe(2_000_000);
  });

  it('UT-892 2〜4. a(合計 6 = 上限)は通り、b は V2・c は V1 の VOXEL_LIMIT で止まり、投げた後に集計を配らず後片付けを終える', async () => {
    voxLimit.value = 6;
    const a = await run([-0.1, 4.1]);
    expect(a.error).toBeNull();
    await exFs.rm(a.p.outDir, { recursive: true });

    const b = await run([-4.1, 4.1]);
    expect([b.error?.code, b.error?.params]).toEqual([ERROR_CODES.VOXEL_LIMIT, { id: 'V2', name: 'V2 の名前', limit: 6, strengthCm: 5 }]);
    expect(b.after).toBe(b.atThrow);
    await exExpectCleanedUp(b.p);
    await exFs.rm(b.p.outDir, { recursive: true });

    voxLimit.value = 3;
    const c = await run([-0.1, 4.1]);
    expect([c.error?.code, c.error?.params]).toEqual([ERROR_CODES.VOXEL_LIMIT, { id: 'V1', name: 'V1 の名前', limit: 3, strengthCm: 5 }]);
    expect(c.after).toBe(c.atThrow);
    await exExpectCleanedUp(c.p);
  });
});

describe('UT-893 点群の fill の #rrggbb は集計をせずにその色で八分木と PLY を塗り、レポートの volumes[].color に点が 0 でも入れる', () => {
  it('UT-893 1〜4. V1 の点と頂点が (31, 42, 68)、volumes の pointCloud・color、集計なし、V2 の VOLUME_NO_POINTS', async () => {
    // V1 はサイト (10, 0, 0)(d0 の (0, 0, 0))と d0 の PLY の頂点 (0.1, 0.2, 0.3)(サイト (9.8, 0.1, 0.3))を含む。V3 は d1 の (0, 4, 0)(サイト (0, 6, 0))を含む。
    const p = await exPlace(await makeMaskBundle(), {
      volumes: [
        exCloudPrism('V1', 'fill', [9.5, 10.5], [-0.5, 0.5], [-0.5, 0.5]),
        exCloudPrism('V2', 'fill', [100, 101], [100, 101], [0, 1]),
        exCloudPrism('V3', 'cut', [-0.5, 0.5], [5.5, 6.5], [-0.5, 0.5]),
      ],
      export: { panorama: { fillColor: '#1F2A44' } },
    });
    const calls: string[] = [];
    const pool = new InlinePool(async (task: Task): Promise<TaskResult> => {
      if (task.kind === 'octreeNodeCollect' || task.kind === 'plyCollect') calls.push(task.kind);
      return runTask(task);
    });
    const events: ProgressEvent[] = [];
    const warnings: BundleWarningLike[] = [];
    const { report } = await exExportBundle(exOptions(p, { pool, onProgress: (e) => events.push(e), onWarning: (w) => warnings.push(w) }));
    expect(voxColorsAt(await voxCloudPoints(p.output, 'd0'), [0, 0, 0]).map(([, c]) => c)).toEqual([[31, 42, 68]]);
    expect((await voxPly(p.output)).getColor(3)).toEqual([31, 42, 68]);
    expect(report.volumes.map((v) => [v.pointCloud.method, v.color])).toEqual([
      ['fill', [31, 42, 68]],
      ['fill', [31, 42, 68]],
      ['cut', null],
    ]);
    expect(calls).toEqual([]);
    expect(events.filter((e) => e.phase === 'aggregate')).toEqual([]);
    expect(warnings.filter((w) => w.params['id'] === 'V2').map((w) => w.code)).toEqual([EX_WARNING_CODES.VOLUME_NO_POINTS]);
    expect(warnings.filter((w) => w.code === EX_WARNING_CODES.VOLUME_NO_POINTS_GRAY)).toEqual([]);
  });
});

describe('UT-898 版 1 のプロジェクトの export は開いた後に PROJECT_LEGACY_MIGRATED を 1 件出し、プロジェクトファイルを書き換えない', () => {
  const variant = (): Promise<MaskBundle> =>
    makeMaskBundle({ datasets: (d) => [d[0]!, { ...d[1]!, panoramas: [d[1]!.panoramas[0]!, { ...d[1]!.panoramas[1]!, nvr: false }] }] });
  const M2 = exRect('M2', { dataset: 'd1', index: 1 }, [-10, 10], [-10, 10]);
  const volumes = (pc: 'blurColor' | 'fill') => [
    exPrism('A', [100, 101], [100, 101], [0, 1], { pointCloud: pc, panorama: 'none' }),
    exPrism('B', [200, 201], [200, 201], [0, 1], { pointCloud: pc, panorama: 'none' }),
  ];
  const cases = [
    ['a', 'blurColor', { panorama: { method: 'fill' }, pointCloud: { color: 'gray' } }, EX_WARNING_CODES.PROJECT_LEGACY_MIGRATED, '#808080'],
    ['b', 'blurColor', { panorama: { method: 'gaussian' }, pointCloud: { color: 'average' } }, EX_WARNING_CODES.PROJECT_LEGACY_MIGRATED, 'average'],
    ['c', 'blurColor', { panorama: { method: 'fill' } }, EX_WARNING_CODES.PROJECT_LEGACY_MIGRATED, 'average'],
    ['d', 'fill', { panorama: { method: 'fill' } }, null, '#808080'],
  ] as const;

  it.each(cases)('UT-898 1〜3. %s の読み替えの警告・プロジェクトファイル・settings.panorama.fillColor・ボリュームの点群の色', async (_, pc, exportValue, code, cloudColor) => {
    const p = await exPlace(await variant(), { version: code === null ? 2 : 1, volumes: volumes(pc), masks2d: [M2], export: exportValue as Record<string, unknown> });
    const before = await exSha(p.project);
    const warnings: BundleWarningLike[] = [];
    const { report } = await exExportBundle(exOptions(p, { onWarning: (w) => warnings.push(w) }));
    const migrated = warnings.filter((w) => w.code === EX_WARNING_CODES.PROJECT_LEGACY_MIGRATED);
    if (code === null) {
      expect(migrated).toEqual([]);
    } else {
      expect(migrated).toEqual([{ code, params: { volumes: 2 } }]);
      const at = (c: string): number => warnings.findIndex((w) => w.code === c);
      expect(at(code)).toBeLessThan(at(EX_WARNING_CODES.MASK2D_NVR_MISSING));
      expect(at(EX_WARNING_CODES.MASK2D_NVR_MISSING)).toBeGreaterThanOrEqual(0);
    }
    expect(report.warnings).toEqual(warnings);
    expect(await exSha(p.project)).toBe(before);
    expect(report.settings.panorama.fillColor).toBe('#808080');
    expect(report.volumes.map((v) => v.pointCloud.fillColor)).toEqual([cloudColor, cloudColor]);
  });
});

describe('UT-W322 rgb の無い点群の点はボクセルの和にも平均色にも足さず、塗らず、表を引かない', () => {
  // サイト (2, 4, z) は d0 の (4, 8, z)、d1 の (−2, 6, z)。d1 の点群は position・intensity だけ。
  const made = () =>
    makeMaskBundle({
      datasets: (d) => [
        { ...d[0]!, potree: { ...d[0]!.potree, points: [{ position: [4, 8, 0], color: g(10) }, { position: [4, 8, 0.125], color: g(30) }, ...FAR] } },
        { ...d[1]!, potree: { attributes: ['position', 'intensity'], rgbMax: null, points: [{ position: [-2, 6, 0] }, { position: [-2, 6, 4] }, ...FAR] } },
      ],
    });

  it('UT-W322 1. a(mosaic)は誤りにならず、d0 の 2 点が 20、d1 の点の intensity が元と同じ', async () => {
    const m = await made();
    const p = await exPlace(m, { volumes: [exCloudPrism('A', 'mosaic' as 'fill', [1.9, 2.1], [3.9, 4.1], [-0.1, 0.2])], export: { panorama: { fillColor: 'average' }, pointCloud: { strengthCm: 25 } } });
    await exExportBundle(exOptions(p));
    const d0 = await voxCloudPoints(p.output, 'd0');
    expect([...voxColorsAt(d0, [4, 8, 0]), ...voxColorsAt(d0, [4, 8, 0.125])].map(([, c]) => c)).toEqual([g(20), g(20)]);
    const [inD1, outD1] = [await voxCloudPoints(p.input, 'd1'), await voxCloudPoints(p.output, 'd1')];
    expect([...outD1.entries()].map(([n, v]) => [n, v.others])).toEqual([...inD1.entries()].map(([n, v]) => [n, v.others]));
  });

  it('UT-W322 2. b(d1 の点だけを含む fill)の color は灰色で、VOLUME_NO_POINTS_GRAY が 1 件', async () => {
    const p = await exPlace(await made(), { volumes: [exCloudPrism('B', 'fill', [1.9, 2.1], [3.9, 4.1], [3.9, 4.1])], export: { panorama: { fillColor: 'average' } } });
    const { report } = await exExportBundle(exOptions(p));
    expect(report.volumes[0]?.color).toEqual([128, 128, 128]);
    expect(report.warnings.filter((w) => w.code === EX_WARNING_CODES.VOLUME_NO_POINTS_GRAY)).toEqual([
      { code: EX_WARNING_CODES.VOLUME_NO_POINTS_GRAY, params: { id: 'B', name: 'B の名前' } },
    ]);
  });
});

describe('UT-W326 ボクセルの集計の結果を受ける順が逆でも、色の表と出力が同じになる', () => {
  it('UT-W326 1・2. 包んで逆の順に解決させても未完了は 4 件以下で、out.bundle が包まない回と一致する', async () => {
    const pts: MaskPoint[] = [];
    for (const x of [-4, 0]) for (const y of [-4, 0]) for (const z of [-4, 0]) pts.push({ position: [x, y, z], color: g(40 + x + y + z + 20) });
    const made = await makeMaskBundle(withPoints(pts, null));
    let inFlight = 0;
    let maxInFlight = 0;
    let held: (() => void)[] = [];
    let scheduled = false;
    const pool = new InlinePool(async (task: Task): Promise<TaskResult> => {
      if (task.kind !== 'octreeNodeCollect' && task.kind !== 'plyCollect') return runTask(task);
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
    const content = { volumes: [exCloudPrism('A', 'blur' as 'fill', [-2, 16], [-6, 12], [-6, 12])], export: { pointCloud: { strengthCm: 30 } } };
    const p = await exPlace(made, content);
    expect((await exPlanOf(p)).clouds.find((c) => c.folder === 'd0')?.aggregate).toHaveLength(10);
    await exExportBundle(exOptions(p, { pool, jobs: 2 }));
    const wrapped = await exSha(p.output);
    await exFs.rm(p.outDir, { recursive: true });
    const p2 = await exPlace(made, content);
    await exExportBundle(exOptions(p2, { jobs: 2 }));
    expect(maxInFlight).toBeLessThanOrEqual(4);
    expect(maxInFlight).toBeGreaterThan(1);
    expect(await exSha(p2.output)).toBe(wrapped);
  });
});
