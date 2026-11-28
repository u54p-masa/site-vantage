// 進捗イベント(詳細設計 §3.4・§5.10)。roundtrip・export の進捗を全部記録して順・総数・件数を見る。
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Bundle } from '../src/bundle/bundle.ts';
import { planMask, type MaskPlan } from '../src/mask/plan.ts';
import { exportBundle, roundtrip } from '../src/pipeline/pipeline.ts';
import { PROGRESS_PHASES, type ProgressEvent, type ProgressPhase } from '../src/pipeline/progress.ts';
import { validateProject } from '../src/project/schema.ts';
import { timeout } from './timeout.ts';
import {
  makeBundleM,
  makeMaskBundle,
  makeMaskProject,
  makeTempDir,
  maskProjectText,
  maskSetK,
  prismVolume,
  type MaskBundle,
  type SynthBundle,
  type TempDir,
} from './synth/index.ts';

let dir: TempDir;

beforeEach(async () => {
  dir = await makeTempDir('be-progress-');
});

afterEach(async () => {
  await dir.dispose();
});

/** 変換の単位の数: パノラマの nvr(地図の nvr は数えない)+ 実ノード + PLY。 */
function transformUnits(bundle: SynthBundle): number {
  return bundle.datasets.reduce((sum, d) => sum + d.nvrs.size + (d.potree?.nodes.length ?? 0) + (d.ply === null ? 0 : 1), 0);
}

describe('UT-147 進捗は open → transform と write の交互 → verify の順で、総数は変換の単位とエントリ数', () => {
  it('UT-147 合成 bundle M の roundtrip(output あり)の進捗の順・総数・件数', async () => {
    const bundle = makeBundleM();
    const input = await dir.write('in.bundle', bundle.bytes);
    const events: ProgressEvent[] = [];
    await roundtrip({ input, output: join(dir.path, 'out.bundle'), workDir: dir.path, pool: 'inline', onProgress: (e) => events.push(e) });

    // 1. 順: open → (transform と write) → verify。verify の後に transform・write が来ない。
    const phases = events.map((e) => e.phase);
    const lastOpen = phases.lastIndexOf('open');
    const firstVerify = phases.indexOf('verify');
    expect(lastOpen).toBeGreaterThanOrEqual(0);
    expect(firstVerify).toBeGreaterThan(lastOpen);
    expect(phases.slice(0, lastOpen + 1).every((p) => p === 'open')).toBe(true);
    expect(phases.slice(lastOpen + 1, firstVerify).every((p) => p === 'transform' || p === 'write')).toBe(true);
    expect(phases.slice(firstVerify).every((p) => p === 'verify')).toBe(true);
    const middle = phases.slice(lastOpen + 1, firstVerify);
    const switches = middle.filter((p, i) => i > 0 && p !== middle[i - 1]).length;
    expect(switches).toBeGreaterThanOrEqual(1);

    // 2. 総数: transform = nvr 4 + 実ノード数の合計 + PLY 2、write と verify = エントリ数。
    expect(bundle.datasets.reduce((n, d) => n + d.nvrs.size, 0)).toBe(4);
    expect(bundle.datasets.filter((d) => d.ply !== null)).toHaveLength(2);
    const totalOf = (phase: ProgressPhase): number[] => [...new Set(events.filter((e) => e.phase === phase).map((e) => e.total))];
    expect(totalOf('transform')).toEqual([transformUnits(bundle)]);
    expect(totalOf('write')).toEqual([bundle.entries.length]);
    expect(totalOf('verify')).toEqual([bundle.entries.length]);

    // 3. done は 1 ずつ増えて最後が total。各イベントに entry がある。
    for (const phase of ['open', 'transform', 'write', 'verify'] as const) {
      const ofPhase = events.filter((e) => e.phase === phase);
      expect(ofPhase.map((e) => e.done)).toEqual(ofPhase.map((_, i) => i + 1));
      expect(ofPhase.at(-1)?.done).toBe(ofPhase.at(-1)?.total);
    }
    expect(events.every((e) => typeof e.entry === 'string' && e.entry.length > 0)).toBe(true);
  });
});

describe('UT-307 export の進捗は open → aggregate → transform と write の順で、aggregate は集計が要るときだけ来る', () => {
  /** マスク一式と、d0・d1 の両方の点を含む fill の柱 V4(d0 は (0|4|8, 8, 0)、d1 は (0, 4|8, 0) を含む)。a は fillColor average、b は省く。 */
  const content = (color: 'average' | 'gray'): Record<string, unknown> => {
    const { V1, V2, M1 } = maskSetK();
    const V4 = prismVolume('V4', [-1, 3], [-1, 9], [-0.5, 0.5], { pointCloud: 'fill', panorama: 'none' });
    return { volumes: [V1, V2, V4], masks2d: [M1], export: color === 'average' ? { panorama: { fillColor: 'average' } } : {} };
  };

  const run = async (made: MaskBundle, color: 'average' | 'gray'): Promise<{ events: ProgressEvent[]; plan: MaskPlan }> => {
    const input = await dir.write('in.bundle', made.bytes);
    const value = makeMaskProject({ source: { fileName: 'in.bundle', size: made.bytes.length, serial: '777' }, ...content(color) });
    const project = await dir.write('p.mask.json', maskProjectText(value));
    const output = join(dir.path, `out-${color}.bundle`);
    const events: ProgressEvent[] = [];
    await exportBundle({ input, project, output, workDir: dir.path, pool: 'inline', onProgress: (e) => events.push(e) });
    const bundle = await Bundle.open(input);
    try {
      return { events, plan: await planMask(bundle, validateProject(value), () => undefined) };
    } finally {
      await bundle.close();
    }
  };

  it('UT-307 1. PROGRESS_PHASES が [open, aggregate, transform, write, verify]', () => {
    expect(PROGRESS_PHASES).toEqual(['open', 'aggregate', 'transform', 'write', 'verify']);
  });

  it('UT-307 2・3. a は open → aggregate → (transform と write) で verify が来ず、総数は集計の候補・変換の単位、b には aggregate が来ない', async () => {
    const made = await makeMaskBundle();
    const a = await run(made, 'average');
    const phases = a.events.map((e) => e.phase);
    const firstAggregate = phases.indexOf('aggregate');
    const lastAggregate = phases.lastIndexOf('aggregate');
    expect(phases.slice(0, firstAggregate).every((p) => p === 'open')).toBe(true);
    expect(firstAggregate).toBeGreaterThan(0);
    expect(phases.slice(lastAggregate + 1).every((p) => p === 'transform' || p === 'write')).toBe(true);
    expect(phases.slice(firstAggregate, lastAggregate + 1).every((p) => p === 'aggregate')).toBe(true);
    expect(phases).not.toContain('verify');
    // aggregate: total は集計の候補ノードの数、entry は octree.bin、done は 1 ずつ増えて最後が total。
    const aggregateTotal = a.plan.clouds.reduce((n, c) => n + c.aggregate.length, 0);
    expect(new Set(a.plan.clouds.filter((c) => c.aggregate.length > 0).map((c) => c.folder))).toEqual(new Set(['d0', 'd1']));
    const agg = a.events.filter((e) => e.phase === 'aggregate');
    expect(agg.map((e) => e.total)).toEqual(agg.map(() => aggregateTotal));
    expect(agg.map((e) => e.done)).toEqual(agg.map((_, i) => i + 1));
    expect(agg.at(-1)?.done).toBe(aggregateTotal);
    expect(new Set(agg.map((e) => e.entry))).toEqual(new Set(['d0/cloud/octree.bin', 'd1/cloud/octree.bin']));
    // 3. transform の総数 = 開くパノラマ + 候補ノード + 処理する PLY。
    const units = a.plan.panoramas.length + a.plan.clouds.reduce((n, c) => n + c.candidates.length, 0) + a.plan.plys.length;
    const transform = a.events.filter((e) => e.phase === 'transform');
    expect([...new Set(transform.map((e) => e.total))]).toEqual([units]);
    expect(transform.at(-1)?.done).toBe(units);
    const b = await run(made, 'gray');
    expect(b.events.map((e) => e.phase)).not.toContain('aggregate');
    // 書き出しを 2 回流すので単独でも 3 秒近くかかり、全体回の負荷の下では既定の 5 秒を超えて間欠的に打ち切られていた。
  }, timeout(30_000));
});

describe('UT-899 blur・mosaic があるとき aggregate の総数は集計の候補ノードの数と集計する PLY の数の和で、entry は octree.bin か PLY のエントリ名', () => {
  it.each(['blur', 'mosaic'] as const)('UT-899 1〜3. %s の aggregate の total・done・entry ごとの回数と phase の順', async (pc) => {
    // 合成 bundle K の既定は PLY を d0 だけに持つ。柱は d0 の (0|4|8, 8, 0)・d1 の (0, 4|8, 0) を含む。
    const made = await makeMaskBundle();
    const input = await dir.write('in.bundle', made.bytes);
    const value = makeMaskProject({
      source: { fileName: 'in.bundle', size: made.bytes.length, serial: '777' },
      volumes: [prismVolume('V', [-1, 3], [-1, 9], [-0.5, 0.5], { pointCloud: pc, panorama: 'none' })],
      export: { pointCloud: { strengthCm: 25 } },
    });
    const project = await dir.write('p.mask.json', maskProjectText(value));
    const events: ProgressEvent[] = [];
    await exportBundle({ input, project, output: join(dir.path, `out-${pc}.bundle`), workDir: dir.path, pool: 'inline', onProgress: (e) => events.push(e) });
    const bundle = await Bundle.open(input);
    let plan: MaskPlan;
    try {
      plan = await planMask(bundle, validateProject(value), () => undefined);
    } finally {
      await bundle.close();
    }
    const d0 = plan.clouds.find((c) => c.folder === 'd0')?.aggregate.length ?? 0;
    const d1 = plan.clouds.find((c) => c.folder === 'd1')?.aggregate.length ?? 0;
    expect([d0 > 0, d1 > 0]).toEqual([true, true]);
    const agg = events.filter((e) => e.phase === 'aggregate');
    expect(agg.map((e) => e.total)).toEqual(agg.map(() => d0 + d1 + 1));
    expect(agg.map((e) => e.done)).toEqual(agg.map((_, i) => i + 1));
    const counts = new Map<string, number>();
    for (const e of agg) counts.set(e.entry, (counts.get(e.entry) ?? 0) + 1);
    expect(counts).toEqual(new Map([['d0/cloud/octree.bin', d0], ['d1/cloud/octree.bin', d1], ['d0/pointcloud-pcs.ply', 1]]));
    const phases = events.map((e) => e.phase);
    const first = phases.indexOf('aggregate');
    const last = phases.lastIndexOf('aggregate');
    expect(phases.slice(0, first).every((p) => p === 'open')).toBe(true);
    expect(first).toBeGreaterThan(0);
    expect(phases.slice(first, last + 1).every((p) => p === 'aggregate')).toBe(true);
    expect(phases.slice(last + 1).every((p) => p === 'transform' || p === 'write')).toBe(true);
  }, timeout(30_000));
});
