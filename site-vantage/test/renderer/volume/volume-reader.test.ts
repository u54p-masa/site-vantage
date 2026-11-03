// 全解像度の読み取り(詳細設計 §11.4)。偽の木(NodeTree)・偽の NodeLoader・偽の readNodeBytes・表示と共有の予算で試す。
import { brotliDecompressSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AffineMatrix12, VolumeConditions } from '../../../src/shared/bridge-api.ts';
import type { Box3 } from '../../../src/shared/node-box.ts';
import { err, ok, type ErrorKind, type Result } from '../../../src/shared/result.ts';
import { ceilingBeforeRead } from '../../../src/renderer/services/volume.service.ts';
import { LoadBudget, nodeLoadBytes } from '../../../src/renderer/view/load-budget.ts';
import { decodeNode, type DecodedNode, type NodeDecodeInput } from '../../../src/renderer/view/node-decode.ts';
import { NodeTree } from '../../../src/renderer/view/node-tree.ts';
import { readHierarchyChunk, type HierarchyChunk, type HierarchyNode } from '../../../src/renderer/view/potree-hierarchy.ts';
import { pointInPolygon, rectFractionInPolygon, translate, type Vec2 } from '../../../src/renderer/volume/polygon.ts';
import { VolumeAccumulator } from '../../../src/renderer/volume/volume-accumulator.ts';
import { MAX_HELD_BYTES } from '../../../src/renderer/volume/volume-constants.ts';
import { computeOrigin, gridSpec } from '../../../src/renderer/volume/volume-grid.ts';
import { VolumeReader, type NodeBytes, type ReadPlan, type ReaderInput, type ReaderProgress, type VolumeNodeData, type VolumeReaderDeps, type VolumeSource } from '../../../src/renderer/volume/volume-reader.ts';
import { decodeShape } from './shape-pipeline.ts';
import { BOX_VOLUME, CONE_VOLUME, IDENTITY, boxScene, junkScene, shapeCloud, type ShapeCloud } from '../../../e2e/fake-ivion/shapes.ts';

const I12: AffineMatrix12 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
const ATTRS = [
  { name: 'position', size: 12 },
  { name: 'rgb', size: 6 },
];
const flush = async (): Promise<void> => {
  for (let i = 0; i < 30; i++) await Promise.resolve();
};

afterEach(() => void vi.useRealTimers());

const row = (name: string, points = 10, offset = 0, size = 10, visibility?: number): HierarchyNode => (visibility === undefined ? { name, points, offset, size } : { name, points, offset, size, visibility });

function source(tree: NodeTree, rootBox: Box3, over: Partial<VolumeSource> = {}): VolumeSource {
  return { id: 1, name: 'd1', tree, rootBox, matrix: I12, attributes: ATTRS, scale: [0.001, 0.001, 0.001], offset: [0, 0, 0], colorDivisor: 256, pointBytes: 24, ...over };
}

const square = (x0: number, y0: number, x1: number, y1: number): Vec2[] => [
  [x0, y0],
  [x1, y0],
  [x1, y1],
  [x0, y1],
];

interface Harness {
  readonly deps: VolumeReaderDeps;
  readonly reads: { dataset: number; name: string; plan: ReadPlan; signal: AbortSignal }[];
  readonly sunk: VolumeNodeData[];
  readonly progress: ReaderProgress[];
  readonly decoded: NodeDecodeInput[];
  readonly budget: LoadBudget;
  readonly proxies: string[];
}

/** 応答はすぐ返す偽。points は plan の点数(マスクがあれば半分)。 */
function harness(over: Partial<VolumeReaderDeps> = {}, budget = new LoadBudget()): Harness {
  const reads: Harness['reads'] = [];
  const sunk: VolumeNodeData[] = [];
  const progress: ReaderProgress[] = [];
  const decoded: NodeDecodeInput[] = [];
  const proxies: string[] = [];
  const deps: VolumeReaderDeps = {
    loadProxy: async (_d, name) => {
      proxies.push(name);
      return err('notFound');
    },
    readNodeBytes: async (dataset, name, plan, signal) => {
      reads.push({ dataset, name, plan, signal });
      return ok({ bytes: new Uint8Array(0), mask: plan.mask === null ? null : new Uint8Array(plan.points) });
    },
    decode: async (input) => {
      decoded.push(input);
      const n = input.mask === null ? input.points : input.points / 2;
      return ok({ points: n, positions: new Float32Array(n * 3), colors: new Uint8Array(0) });
    },
    retained: () => null,
    budget,
    sink: async (n) => {
      sunk.push(n);
      return true;
    },
    progress: (p) => void progress.push(p),
    sleep: async () => undefined,
    ...over,
  };
  return { deps, reads, sunk, progress, decoded, budget, proxies };
}

const run = (sources: VolumeSource[], input: ReaderInput, deps: VolumeReaderDeps, signal = new AbortController().signal) => new VolumeReader(sources, input, deps, signal).run();

describe('UT-931 読み取りは柱に交わるノードだけを根から段の上限なしに降り、浅い段から読む', () => {
  it('交わる枝だけを段 12 まで、浅い段から', async () => {
    const names = ['r'];
    for (let l = 1; l <= 12; l++) names.push(`r${'0'.repeat(l)}`);
    const nodes = [...names.map((n) => row(n)), row('r1'), row('r7'), row('r70'), row('r01')];
    const tree = new NodeTree({ nodes, proxies: [] }, null);
    const h = harness();
    const r = await run([source(tree, { min: [0, 0, 0], max: [4096, 4096, 4096] })], { polygon: square(0.2, 0.2, 0.8, 0.8), ceilingZ: null }, h.deps);
    expect(r.ok).toBe(true);
    const order = h.reads.map((x) => x.name);
    expect(order).toContain('r000000000000');
    expect(order).not.toContain('r7');
    expect(order).not.toContain('r70');
    expect(order.slice(0, 4)).toEqual(['r', 'r0', 'r1', 'r00']);
    for (let i = 1; i < order.length; i++) expect(order[i]!.length).toBeGreaterThanOrEqual(order[i - 1]!.length);
    expect(order.indexOf('r01')).toBe(order.indexOf('r00') + 1);
  });
});

describe('UT-932 proxy は loadProxy で読んで表示と共有の木を広げ、表示が広げていれば読まない', () => {
  it('a. 柱の中の proxy を読み、b. 広げ済み、c. 柱の外は読まない', async () => {
    const root: HierarchyChunk = { nodes: [row('r'), row('r0')], proxies: [{ name: 'r04', offset: 0, size: 22 }, { name: 'r05', offset: 22, size: 22 }, { name: 'r07', offset: 44, size: 22 }] };
    const tree = new NodeTree(root, null);
    // b. 表示が先に r05 を広げた。
    tree.insert({ nodes: [row('r05')], proxies: [] }, null);
    const h = harness({
      loadProxy: async (_d, name) => {
        h.proxies.push(name);
        return ok({ cloud: { nodes: [row(name), row(`${name}0`)], proxies: [] }, visibility: null });
      },
    });
    const r = await run([source(tree, { min: [0, 0, 0], max: [4096, 4096, 4096] })], { polygon: square(1100, 100, 1200, 200), ceilingZ: null }, h.deps);
    expect(r.ok).toBe(true);
    expect(h.proxies).toEqual(['r04']);
    expect(tree.nodes.get('r04')?.proxy).toBe(false);
    expect(h.reads.map((x) => x.name)).toEqual(expect.arrayContaining(['r04', 'r040', 'r05']));
    expect(h.reads.map((x) => x.name)).not.toContain('r07');
  });
});

describe('UT-933 planNode の read は読み、skip は読まずに子を辿り、invalid は計算の失敗', () => {
  const box: Box3 = { min: [0, 0, 0], max: [16, 16, 16] };
  it('部分可視・全不可視・点数 0', async () => {
    const cloud: HierarchyChunk = { nodes: [row('r', 10), row('r0', 10), row('r00', 10), row('r1', 0), row('r10', 10)], proxies: [] };
    const vis: HierarchyChunk = { nodes: [row('r', 0, 0, 0, 1), row('r0', 0, 0, 0, 2), row('r00', 0, 0, 0, 0), row('r1', 0, 0, 0, 1), row('r10', 0, 5, 3, 1)].map((n) => (n.name === 'r00' ? { ...n, offset: 0, size: 4 } : n)), proxies: [] };
    const tree = new NodeTree(cloud, vis);
    const h = harness();
    const r = await run([source(tree, box)], { polygon: square(1, 1, 15, 15), ceilingZ: null }, h.deps);
    expect(r.ok).toBe(true);
    expect(h.reads.map((x) => x.name).sort()).toEqual(['r', 'r00', 'r10']);
    const partial = h.reads.find((x) => x.name === 'r00')!;
    expect(partial.plan.mask).not.toBeNull();
    expect(h.sunk.find((n) => n.points === 5)).toBeDefined();
  });
  it('d. 可視性の木に無いノードは invalid で点の段階へ進まない', async () => {
    const tree = new NodeTree({ nodes: [row('r'), row('r0')], proxies: [] }, { nodes: [row('r', 0, 0, 0, 1)], proxies: [] });
    const h = harness();
    expect(await run([source(tree, box)], { polygon: square(1, 1, 15, 15), ceilingZ: null }, h.deps)).toEqual({ ok: false, reason: 'invalid' });
    expect(h.reads).toEqual([]);
  });
});

describe('UT-934 振り分けで捨てる上限のときは、箱の下端が上限より上のノードとその子孫を辿らない', () => {
  const cond = (base: VolumeConditions['base'], height: number | null, ceiling: VolumeConditions['ceiling']): VolumeConditions => ({ base, height, cellSize: 0.1, ceiling });
  it.each([
    ['a. site 4', cond('surface', null, { ref: 'site', z: 4 }), true],
    ['b. 水平面 1 と base 3', cond('horizontal', 1, { ref: 'base', height: 3 }), true],
    ['c. 頂点の面と base 3', cond('surface', null, { ref: 'base', height: 3 }), false],
    ['d. null', cond('surface', null, null), false],
  ] as const)('%s', async (_n, c, cut) => {
    const tree = () => new NodeTree({ nodes: [row('r'), row('r1'), row('r10')], proxies: [] }, null);
    const box: Box3 = { min: [0, 0, 0], max: [8, 8, 8] };
    // A: 単位行列で r1 の下端が 4.0、B: z を 0.01 上げて r1 の下端が 4.01。
    const a = source(tree(), box, { id: 1 });
    const b = source(tree(), box, { id: 2, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0.01] });
    const h = harness();
    const r = await run([a, b], { polygon: square(1, 1, 7, 7), ceilingZ: ceilingBeforeRead(c) }, h.deps);
    expect(r.ok).toBe(true);
    const read = h.reads.map((x) => `${x.dataset}/${x.name}`).sort();
    if (cut) {
      expect(read).toEqual(['1/r', '1/r1', '1/r10', '2/r']);
      // 見積もりにも B の r1・r10 を入れない(4 ノードぶんの点数より小さい)。
      expect(r.ok && r.estimate).toBeLessThanOrEqual(40);
    } else expect(read).toEqual(['1/r', '1/r1', '1/r10', '2/r', '2/r1', '2/r10']);
  });
});

describe('UT-935 見積もり × 8 バイトが 2 GiB を超えたら点を読まずに tooLarge', () => {
  // 根の箱の x・y [0, 10]² を 0.3 m 広げた矩形の半分(x < 5)をポリゴンが覆い、柱の中の割合が 0.5(丸めの範囲)になる。
  const poly = square(-100, -100, 5, 100);
  // 読み取りと同じに、最初の頂点を原点にした相対で求める。
  const fraction = rectFractionInPolygon({ x0: -0.3 + 100, y0: -0.3 + 100, x1: 10.3 + 100, y1: 10.3 + 100 }, translate(poly, -100, -100));
  // 見積もり × 8 が 2 GiB ちょうどになる点数(丸めで 1 点ずれないよう、割合から逆に求める)。
  const atLimit = Math.floor(268_435_456 / fraction);
  const make = (points: number) => new NodeTree({ nodes: [row('r', points)], proxies: [] }, null);
  const box: Box3 = { min: [0, 0, 0], max: [10, 10, 10] };
  const always = { reserve: () => true, release: () => undefined };
  it('a. ちょうど 2 GiB は進む', async () => {
    const h = harness({ budget: always });
    expect(fraction).toBeCloseTo(0.5, 12);
    const r = await run([source(make(atLimit), box)], { polygon: poly, ceilingZ: null }, h.deps);
    expect(r.ok).toBe(true);
    expect(r.ok && r.estimate).toBeCloseTo(atLimit * fraction, 3);
    expect(r.ok && r.estimate * 8).toBeLessThanOrEqual(2 * 1024 ** 3);
    expect(h.reads).toHaveLength(1);
  });
  it('b. 1 点超えると tooLarge で読まない', async () => {
    const h = harness({ budget: always });
    expect(await run([source(make(atLimit + 3), box)], { polygon: poly, ceilingZ: null }, h.deps)).toEqual({ ok: false, reason: 'tooLarge' });
    expect(h.reads).toEqual([]);
  });
});

describe('UT-936 表示が保持しているノードは写しを使い、他は readNodeBytes で読んで色を作らずに復号する', () => {
  it('保持の 1 つは読まない', async () => {
    const tree = new NodeTree({ nodes: [row('r'), row('r0'), row('r1')], proxies: [] }, null);
    const kept = Float32Array.of(1, 2, 3);
    const h = harness({ retained: (d, n) => (d === 1 && n === 'r0' ? kept : null) });
    const r = await run([source(tree, { min: [0, 0, 0], max: [8, 8, 8] })], { polygon: square(1, 1, 3, 3), ceilingZ: null }, h.deps);
    expect(r.ok).toBe(true);
    expect(h.reads.map((x) => x.name).sort()).toEqual(['r', 'r1']);
    expect(h.decoded).toHaveLength(2);
    for (const d of h.decoded) expect(d.colors).toBe(false);
    const r0 = h.sunk.find((n) => n.positions === kept)!;
    expect(r0).toMatchObject({ dataset: 0, nodeMin: [0, 0, 0], points: 1 });
    expect(h.sunk.find((n) => n.points === 10 && n.nodeMin[2] === 4)).toBeDefined();
  });
});

describe('UT-937 体積の読み込みは同時に 8 本、部分可視のノードと可視性のある proxy は 2 本まで', () => {
  /** 応答を止める偽。 */
  function gated() {
    const pending: (() => void)[] = [];
    let active = 0;
    let max = 0;
    const gate = async <T>(value: T): Promise<T> => {
      active++;
      max = Math.max(max, active);
      await new Promise<void>((r) => pending.push(r));
      active--;
      return value;
    };
    return { gate, pending, max: () => max };
  }
  const box: Box3 = { min: [0, 0, 0], max: [64, 64, 64] };
  it('a. 全可視 20 は 8 本まで、1 本を返すと次が出る', async () => {
    const names = ['r', ...Array.from({ length: 8 }, (_, i) => `r${i}`), ...Array.from({ length: 11 }, (_, i) => `r0${i % 8}${Math.floor(i / 8)}`)];
    const tree = new NodeTree({ nodes: [...new Set(names)].map((n) => row(n)), proxies: [] }, null);
    const g = gated();
    const h = harness({ readNodeBytes: (_d, _n, plan) => g.gate(ok({ bytes: new Uint8Array(0), mask: plan.mask === null ? null : new Uint8Array(plan.points) })) });
    const done = run([source(tree, box)], { polygon: square(1, 1, 63, 63), ceilingZ: null }, h.deps);
    await flush();
    expect(g.pending).toHaveLength(8);
    g.pending.shift()!();
    await flush();
    expect(g.pending).toHaveLength(8);
    while (g.pending.length > 0) {
      g.pending.shift()!();
      await flush();
    }
    expect((await done).ok).toBe(true);
    expect(g.max()).toBe(8);
  });
  it('b. 部分可視 5 は 2 本ずつ数えて 4 ノードまで', async () => {
    const names = ['r0', 'r1', 'r2', 'r3', 'r4'];
    const tree = new NodeTree({ nodes: [row('r', 0), ...names.map((n) => row(n))], proxies: [] }, { nodes: [row('r', 0, 0, 0, 1), ...names.map((n) => row(n, 0, 0, 2, 0))], proxies: [] });
    const g = gated();
    const h = harness({ readNodeBytes: (_d, _n, plan) => g.gate(ok({ bytes: new Uint8Array(0), mask: new Uint8Array(plan.points) })) });
    const done = run([source(tree, box)], { polygon: square(1, 1, 63, 63), ceilingZ: null }, h.deps);
    await flush();
    expect(g.pending).toHaveLength(4);
    while (g.pending.length > 0) {
      g.pending.shift()!();
      await flush();
    }
    expect((await done).ok).toBe(true);
    expect(g.max()).toBe(4);
  });
  it('c. 可視性のある木の proxy 5 は 2 本ずつ数えて 4 つまで', async () => {
    const names = ['r0', 'r1', 'r2', 'r3', 'r4'];
    const proxies = names.map((name) => ({ name, offset: 0, size: 22 }));
    const tree = new NodeTree({ nodes: [row('r', 0)], proxies }, { nodes: [row('r', 0, 0, 0, 1)], proxies });
    const g = gated();
    const h = harness({ loadProxy: (_d, name) => g.gate(ok({ cloud: { nodes: [row(name, 0)], proxies: [] }, visibility: { nodes: [row(name, 0, 0, 0, 1)], proxies: [] } })) });
    const done = run([source(tree, box)], { polygon: square(1, 1, 63, 63), ceilingZ: null }, h.deps);
    await flush();
    expect(g.pending).toHaveLength(4);
    while (g.pending.length > 0) {
      g.pending.shift()!();
      await flush();
    }
    expect((await done).ok).toBe(true);
    expect(g.max()).toBe(4);
  });
});

/** worker の受け取りと待ちを試験が進める。 */
function sinkGate() {
  const acks: ((ok: boolean) => void)[] = [];
  let sleeps: (() => void)[] = [];
  return {
    acks,
    sink: () => new Promise<boolean>((r) => acks.push(r)),
    sleep: () => new Promise<void>((r) => sleeps.push(r)),
    wake: () => {
      const s = sleeps;
      sleeps = [];
      for (const f of s) f();
    },
  };
}

describe('UT-938 読み込み途中の予算は表示と共有の予算と体積の 256 MiB の両方から予約し、受け取り・失敗・取り消しで返す', () => {
  const box: Box3 = { min: [0, 0, 0], max: [8, 8, 8] };
  const big = 4_000_000;
  const bytes = nodeLoadBytes(10, big * 24, big);
  it('a. 体積の 256 MiB に達すると次を出さず、ack で返った分だけ出す', async () => {
    const tree = new NodeTree({ nodes: [row('r', big), row('r0', big), row('r1', big)], proxies: [] }, null);
    const g = sinkGate();
    const h = harness({ sink: g.sink, sleep: g.sleep });
    const done = run([source(tree, box)], { polygon: square(1, 1, 3, 3), ceilingZ: null }, h.deps);
    await flush();
    // 1 ノードで 156 MB、2 つ目は 256 MiB を超えるので待つ。
    expect(h.reads).toHaveLength(1);
    expect(h.budget.used).toBe(bytes);
    g.wake();
    await flush();
    expect(h.reads).toHaveLength(1);
    g.acks.shift()!(true);
    await flush();
    g.wake();
    await flush();
    expect(h.reads).toHaveLength(2);
    g.acks.shift()!(true);
    await flush();
    g.wake();
    await flush();
    g.acks.shift()!(true);
    expect((await done).ok).toBe(true);
    expect(h.budget.used).toBe(0);
  });
  it('b. 表示の予約で共有の予算が残り少ない間は 2 本目を出さない', async () => {
    const shared = new LoadBudget(1024 ** 3);
    shared.reserve(1024 ** 3 - 100);
    const tree = new NodeTree({ nodes: [row('r'), row('r0')], proxies: [] }, null);
    const g = sinkGate();
    const h = harness({ sink: g.sink, sleep: g.sleep }, shared);
    const done = run([source(tree, box)], { polygon: square(1, 1, 3, 3), ceilingZ: null }, h.deps);
    await flush();
    // 1 本目は体積の読み込みが 0 本なので出す(UT-995)。2 本目は共有の空きが足りないので待つ。
    expect(h.reads).toHaveLength(1);
    g.wake();
    await flush();
    expect(h.reads).toHaveLength(1);
    shared.release(1024 ** 3 - 100);
    g.wake();
    await flush();
    expect(h.reads).toHaveLength(2);
    expect(shared.used).toBeGreaterThan(0);
    for (const a of g.acks.splice(0)) a(true);
    await flush();
    expect((await done).ok).toBe(true);
    expect(shared.used).toBe(0);
  });
  it('c. 失敗・取り消しでも予約が 0 に戻る', async () => {
    const tree = new NodeTree({ nodes: [row('r'), row('r0')], proxies: [] }, null);
    const failing = harness({ readNodeBytes: async (_d, name) => (name === 'r' ? err('server') : ok({ bytes: new Uint8Array(0), mask: null })) });
    expect(await run([source(tree, box)], { polygon: square(1, 1, 3, 3), ceilingZ: null }, failing.deps)).toEqual({ ok: false, reason: 'read', error: { kind: 'server' } });
    expect(failing.budget.used).toBe(0);
    const g = sinkGate();
    const ctl = new AbortController();
    const cancel = harness({ sink: g.sink });
    const done = run([source(new NodeTree({ nodes: [row('r'), row('r0')], proxies: [] }, null), box)], { polygon: square(1, 1, 3, 3), ceilingZ: null }, cancel.deps, ctl.signal);
    await flush();
    expect(cancel.budget.used).toBeGreaterThan(0);
    ctl.abort();
    for (const a of g.acks) a(false);
    expect(await done).toEqual({ ok: false, reason: 'aborted' });
    expect(cancel.budget.used).toBe(0);
  });
});

describe('UT-939 busy は 1 秒後に出し直し、他の失敗は計算全体の失敗', () => {
  const box: Box3 = { min: [0, 0, 0], max: [8, 8, 8] };
  const sleep = (ms: number, signal: AbortSignal): Promise<void> =>
    new Promise((resolve) => {
      const t = setTimeout(resolve, ms);
      signal.addEventListener('abort', () => {
        clearTimeout(t);
        resolve();
      });
    });
  it('a. busy は 999 ms で出さず 1,000 ms で同じノードを出し直す', async () => {
    vi.useFakeTimers();
    const tree = new NodeTree({ nodes: [row('r')], proxies: [] }, null);
    let calls = 0;
    const h = harness({ sleep, readNodeBytes: async () => (++calls === 1 ? err('busy') : ok({ bytes: new Uint8Array(0), mask: null })) });
    const done = run([source(tree, box)], { polygon: square(1, 1, 3, 3), ceilingZ: null }, h.deps);
    await vi.advanceTimersByTimeAsync(999);
    expect(calls).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toBe(2);
    expect((await done).ok).toBe(true);
  });
  it.each(['network', 'forbidden', 'server', 'invalid'] as ErrorKind[])('b. %s は計算の失敗で、走っている要求を切る', async (kind) => {
    const tree = new NodeTree({ nodes: ['r', 'r0', 'r1', 'r2'].map((n) => row(n)), proxies: [] }, null);
    const signals: AbortSignal[] = [];
    let n = 0;
    const h = harness({
      readNodeBytes: (_d, _name, _p, signal) => {
        signals.push(signal);
        // 1 本目だけ失敗し、他は止めたまま。
        return ++n === 1 ? Promise.resolve(err(kind)) : new Promise<Result<NodeBytes>>(() => undefined);
      },
    });
    const r = await run([source(tree, box)], { polygon: square(1, 1, 7, 7), ceilingZ: null }, h.deps);
    expect(r).toEqual({ ok: false, reason: 'read', error: { kind } });
    expect(h.sunk).toEqual([]);
    // 走っていた要求の signal は呼び手が計算を止めるときに切る(reader は以後を出さない)。
    expect(n).toBe(4);
  });
  it('c. proxy の server は計算の失敗', async () => {
    const tree = new NodeTree({ nodes: [row('r')], proxies: [{ name: 'r0', offset: 0, size: 22 }] }, null);
    const h = harness({ loadProxy: async () => err('server') });
    expect(await run([source(tree, box)], { polygon: square(1, 1, 3, 3), ceilingZ: null }, h.deps)).toEqual({ ok: false, reason: 'read', error: { kind: 'server' } });
    expect(h.reads).toEqual([]);
  });
});

describe('UT-940 取り消しは走っている読み込みを切り、以後を出さず、予約を返す', () => {
  const box: Box3 = { min: [0, 0, 0], max: [8, 8, 8] };
  it('階層の段階', async () => {
    const tree = new NodeTree({ nodes: [row('r')], proxies: [{ name: 'r0', offset: 0, size: 22 }] }, null);
    const ctl = new AbortController();
    let late: ((r: Result<{ cloud: HierarchyChunk; visibility: null }>) => void) | null = null;
    let seen: AbortSignal | null = null;
    const h = harness({
      loadProxy: (_d, _n, _p, signal) => {
        seen = signal;
        return new Promise((r) => (late = r));
      },
    });
    const done = run([source(tree, box)], { polygon: square(1, 1, 3, 3), ceilingZ: null }, h.deps, ctl.signal);
    await flush();
    ctl.abort();
    expect(seen!.aborted).toBe(true);
    late!(ok({ cloud: { nodes: [row('r0')], proxies: [] }, visibility: null }));
    expect(await done).toEqual({ ok: false, reason: 'aborted' });
    expect(h.reads).toEqual([]);
    expect(h.sunk).toEqual([]);
  });
  it('点の段階', async () => {
    const tree = new NodeTree({ nodes: ['r', 'r0', 'r1'].map((n) => row(n)), proxies: [] }, null);
    const ctl = new AbortController();
    const pending: ((r: Result<NodeBytes>) => void)[] = [];
    const h = harness({
      readNodeBytes: (dataset, name, plan, signal) => {
        h.reads.push({ dataset, name, plan, signal });
        return new Promise((r) => pending.push(r));
      },
    });
    const done = run([source(tree, box)], { polygon: square(1, 1, 7, 7), ceilingZ: null }, h.deps, ctl.signal);
    await flush();
    expect(h.budget.used).toBeGreaterThan(0);
    ctl.abort();
    for (const r of h.reads) expect(r.signal.aborted).toBe(true);
    for (const p of pending) p(ok({ bytes: new Uint8Array(0), mask: null }));
    expect(await done).toEqual({ ok: false, reason: 'aborted' });
    expect(h.sunk).toEqual([]);
    expect(h.budget.used).toBe(0);
  });
});

describe('UT-941 進捗は塊の数・渡した点の数 ÷ 見積もり・終えた行の数の 3 つを返す', () => {
  it('塊 1/2・2/2 と点の割合', async () => {
    const box: Box3 = { min: [0, 0, 0], max: [8, 8, 8] };
    const tree = new NodeTree({ nodes: [row('r', 500)], proxies: [{ name: 'r0', offset: 0, size: 22 }, { name: 'r1', offset: 22, size: 22 }] }, null);
    const h = harness({
      loadProxy: async (_d, name) => ok({ cloud: { nodes: [row(name, name === 'r0' ? 250 : 250)], proxies: [] }, visibility: null }),
    });
    const r = await run([source(tree, box)], { polygon: square(-1, -1, 9, 9), ceilingZ: null }, h.deps);
    expect(r.ok && r.estimate).toBeCloseTo(1000, 6);
    const chunks = h.progress.filter((p) => p.stage === 'hierarchy' && p.chunksTotal > 0).map((p) => `${p.chunksDone}/${p.chunksTotal}`);
    expect(chunks).toEqual(expect.arrayContaining(['0/2', '1/2', '2/2']));
    const points = h.progress.filter((p) => p.stage === 'points').map((p) => p.pointsSent / p.estimate);
    expect(points[0]).toBe(0);
    expect(points.at(-1)).toBeCloseTo(1, 6);
    for (let i = 1; i < points.length; i++) expect(points[i]!).toBeGreaterThanOrEqual(points[i - 1]!);
  });
});

/** 既知の形の点群を偽 IVION と同じバイト列で読む口(proxy・可視性・ノード)。 */
function cloudDeps(sc: ShapeCloud, read: string[]): Pick<VolumeReaderDeps, 'loadProxy' | 'readNodeBytes' | 'decode'> {
  const file = (layer: 'cloud' | 'visibility', f: 'hierarchy.bin' | 'octree.bin') => sc.cloud.file(layer, f)!;
  return {
    loadProxy: async (_d, name, plan) =>
      ok({
        cloud: readHierarchyChunk(file('cloud', 'hierarchy.bin').read(plan.cloud.offset, plan.cloud.size), name, false),
        visibility: plan.visibility === null ? null : readHierarchyChunk(file('visibility', 'hierarchy.bin').read(plan.visibility.offset, plan.visibility.size), name, true),
      }),
    readNodeBytes: async (_d, name, plan) => {
      read.push(name);
      return ok({
        bytes: new Uint8Array(brotliDecompressSync(file('cloud', 'octree.bin').read(plan.cloud.offset, plan.cloud.size))),
        mask: plan.mask === null ? null : new Uint8Array(brotliDecompressSync(file('visibility', 'octree.bin').read(plan.mask.offset, plan.mask.size))),
      });
    },
    decode: async (input) => ok(decodeNode(input) as DecodedNode),
  };
}

/** 形を読み取りと集計に通す(原点は §11.2 の決め方)。 */
async function measureShape(sc: ShapeCloud, polygon: readonly Vec2[], over: Partial<VolumeReaderDeps> = {}, maskFree = false) {
  const meta = sc.cloud.metadata as { hierarchy: { firstChunkSize: number }; scale: [number, number, number]; offset: [number, number, number] };
  const first = meta.hierarchy.firstChunkSize;
  const vis = sc.cloud.file('visibility', 'hierarchy.bin');
  const tree = new NodeTree(readHierarchyChunk(sc.cloud.file('cloud', 'hierarchy.bin')!.read(0, first), 'r', false), vis === null || maskFree ? null : readHierarchyChunk(vis.read(0, first), 'r', true));
  const src = source(tree, sc.rootBox, { matrix: sc.matrix as unknown as AffineMatrix12, scale: meta.scale, offset: meta.offset });
  const origin = computeOrigin(polygon, 0.1, polygon.map(() => 0), 0);
  const rel = translate(polygon, origin[0], origin[1]);
  const acc = new VolumeAccumulator({ origin, polygon: rel, grid: gridSpec(rel, 0.1), base: { kind: 'surface' }, ceiling: null, matrices: [src.matrix], maxBytes: MAX_HELD_BYTES });
  const read: string[] = [];
  const h = harness({
    ...cloudDeps(sc, read),
    sink: async (n) => {
      acc.addNode(n.dataset, n.nodeMin, n.points, n.positions);
      return true;
    },
    ...over,
  });
  const r = await run([src], { polygon, ceilingZ: null }, h.deps);
  expect(r.ok).toBe(true);
  const out = acc.finish();
  if (!out.ok) throw new Error(out.reason);
  return { value: out.value, read, tree };
}

describe('UT-942 精度: 非表示の浮いた点はマスクで落ち、全不可視のノードは読まない', () => {
  it('盛りが ±2%、全不可視のノードを読まない、マスクなしは外れる', async () => {
    const scene = junkScene();
    const sc = shapeCloud(scene, IDENTITY, { proxies: ['r0', 'r4'] });
    const { value, read, tree } = await measureShape(sc, scene.polygon);
    expect(value.fill).toBeGreaterThanOrEqual(CONE_VOLUME * 0.98);
    expect(value.fill).toBeLessThanOrEqual(CONE_VOLUME * 1.02);
    const none = [...tree.nodes.keys()].filter((n) => tree.planNode(n).kind === 'skip' && (sc.nodes.get(n) ?? 0) > 0);
    expect(none.length).toBeGreaterThan(0);
    for (const n of none) expect(read).not.toContain(n);
    // 比べ: マスクを当てずに(可視性の木を持たずに)同じ点を渡す。
    const raw = await measureShape(sc, scene.polygon, {}, true);
    expect(Math.abs(raw.value.fill - CONE_VOLUME) / CONE_VOLUME).toBeGreaterThan(0.02);
  }, 60_000);
});

describe('UT-943 精度: 全段と proxy を読み、表示の保持の有無で結果が変わらない', () => {
  it('保持なし・一部・全部で同じ', async () => {
    const scene = boxScene(0);
    const sc = shapeCloud(scene, IDENTITY, { proxies: ['r0', 'r4', 'r12'] });
    // 保持の写しは同じノードを復号した位置(マスクの後)。
    const cache = new Map(decodeShape(sc).map((n) => [n.name, n.positions]));
    const retainedOf = (pick: (name: string) => boolean): VolumeReaderDeps['retained'] => (_d, name) => (pick(name) ? (cache.get(name)?.slice() ?? null) : null);
    const first = await measureShape(sc, scene.polygon);
    const some = await measureShape(sc, scene.polygon, { retained: retainedOf((n) => n.length % 2 === 0) });
    const all = await measureShape(sc, scene.polygon, { retained: retainedOf(() => true) });
    expect(all.read).toEqual([]);
    for (const r of [some, all]) {
      expect(r.value.points).toBe(first.value.points);
      expect(r.value.fill).toBe(first.value.fill);
      expect(r.value.cut).toBe(first.value.cut);
    }
    let inside = 0;
    for (let i = 0; i < scene.points.length; i += 3) if (pointInPolygon(scene.points[i]!, scene.points[i + 1]!, scene.polygon)) inside++;
    expect(first.value.points).toBe(inside);
    expect(first.value.fill).toBeGreaterThanOrEqual(BOX_VOLUME * 0.98);
    expect(first.value.fill).toBeLessThanOrEqual(BOX_VOLUME * 1.02);
  }, 60_000);
});

describe('UT-W505 読み取りの分岐', () => {
  const box: Box3 = { min: [0, 0, 0], max: [8, 8, 8] };
  it('a. 2 データセットの片方だけ保持の写しがある', async () => {
    const t = () => new NodeTree({ nodes: [row('r')], proxies: [] }, null);
    const h = harness({ retained: (d) => (d === 1 ? Float32Array.of(0, 0, 0) : null) });
    expect((await run([source(t(), box, { id: 1 }), source(t(), box, { id: 2 })], { polygon: square(1, 1, 3, 3), ceilingZ: null }, h.deps)).ok).toBe(true);
    expect(h.reads.map((r) => r.dataset)).toEqual([2]);
  });
  it('b. busy の待ちの間の取り消しは出し直さない', async () => {
    const ctl = new AbortController();
    let calls = 0;
    const h = harness({
      readNodeBytes: async () => {
        calls++;
        return err('busy');
      },
      sleep: async () => {
        ctl.abort();
      },
    });
    expect(await run([source(new NodeTree({ nodes: [row('r')], proxies: [] }, null), box)], { polygon: square(1, 1, 3, 3), ceilingZ: null }, h.deps, ctl.signal)).toEqual({ ok: false, reason: 'aborted' });
    expect(calls).toBe(1);
  });
  it('c. 読むノードが 0 の木', async () => {
    const h = harness();
    expect(await run([source(new NodeTree({ nodes: [row('r', 0)], proxies: [] }, null), box)], { polygon: square(1, 1, 3, 3), ceilingZ: null }, h.deps)).toEqual({ ok: true, nodes: 0, estimate: 0, sentPoints: 0 });
    expect(h.reads).toEqual([]);
  });
  it('d. 子の名前の一部だけが木にある', async () => {
    const h = harness();
    await run([source(new NodeTree({ nodes: [row('r'), row('r3'), row('r35')], proxies: [] }, null), box)], { polygon: square(0, 0, 8, 8), ceilingZ: null }, h.deps);
    expect(h.reads.map((r) => r.name)).toEqual(['r', 'r3', 'r35']);
  });
});

describe('UT-995 体積の読み込みが 0 本のときは、予算を超えるノードでも 1 本だけ出す', () => {
  const box: Box3 = { min: [0, 0, 0], max: [8, 8, 8] };
  // 1 ノードの見積もりが共有の予算(ここでは 1 MiB)と体積だけの予算(512 KiB)のどちらも超える。
  const points = 100_000;
  it('1 本ずつ出し、共有の予算に数えず、受け取りで次を出す', async () => {
    const shared = new LoadBudget(1024 ** 2);
    const tree = new NodeTree({ nodes: [row('r', points), row('r0', points)], proxies: [] }, null);
    const g = sinkGate();
    const h = harness({ sink: g.sink, sleep: g.sleep }, shared);
    const done = run([source(tree, box)], { polygon: square(1, 1, 3, 3), ceilingZ: null, volumeBudgetBytes: 512 * 1024 }, h.deps);
    await flush();
    expect(h.reads.map((r) => r.name)).toEqual(['r']);
    expect(shared.used).toBe(0);
    g.wake();
    await flush();
    expect(h.reads).toHaveLength(1);
    g.acks.shift()!(true);
    await flush();
    g.wake();
    await flush();
    expect(h.reads.map((r) => r.name)).toEqual(['r', 'r0']);
    g.acks.shift()!(true);
    expect(await done).toMatchObject({ ok: true, nodes: 2 });
    expect(shared.used).toBe(0);
  });
  it('表示が共有の予算を使い切っていても、体積の読み込みが 0 本なら出す', async () => {
    const shared = new LoadBudget(1024 ** 2);
    shared.reserve(1024 ** 2);
    const tree = new NodeTree({ nodes: [row('r')], proxies: [] }, null);
    const h = harness({}, shared);
    expect((await run([source(tree, box)], { polygon: square(1, 1, 3, 3), ceilingZ: null }, h.deps)).ok).toBe(true);
    expect(shared.used).toBe(1024 ** 2);
  });
});
