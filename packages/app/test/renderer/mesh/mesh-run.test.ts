// mesh-run.ts の MeshRun(詳細設計 §17.5.2・§17.6)。worker は mesh-protocol.ts の handleMeshMessage を同じスレッドで呼ぶ偽物、
// bridge は MeshBridge の型から Pick した偽物、読み取りは FullResReader の plan・read の形を真似た偽物(createReader で差し込む)。
import { describe, expect, it, vi } from 'vitest';
import type { AffineMatrix12 } from '../../../src/shared/bridge-api.ts';
import type { MeshBuilt, MeshPanoPrepared, MeshPanoramaRef, MeshPlanItem, MeshStats } from '../../../src/shared/mesh-api.ts';
import { MESH_STAGES } from '../../../src/shared/mesh-api.ts';
import type { Box3, Vec3 } from '../../../src/shared/node-box.ts';
import { planOverlapGrid } from '../../../src/shared/overlap-grid.ts';
import type { WinnerTable } from '../../../src/shared/overlap-table.ts';
import type { OverlapJudge } from '../../../src/renderer/view/cloud-overlap.ts';
import { type Result, type ResultError, err, ok } from '../../../src/shared/result.ts';
import { type MeshRequest, type MeshResponse, VOXEL_TABLE_LIMIT_BYTES, handleMeshMessage, newMeshWorkerState } from '../../../src/renderer/mesh/mesh-protocol.ts';
import {
  MESH_READ_BUDGET_BYTES,
  MESH_WORKER_GRACE_MS,
  MeshRun,
  type MeshReaderFactory,
  type MeshRunBridge,
  type MeshRunDeps,
  type MeshRunReaderDeps,
  type MeshRunTarget,
  type MeshWorkerPort,
} from '../../../src/renderer/mesh/mesh-run.ts';
import { type FullResOptions, type FullResSource, type PlannedNode, ReadFailure } from '../../../src/renderer/volume/full-res-reader.ts';

const IDENTITY: AffineMatrix12 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
const DATASET = 7;
const SOURCE = { id: DATASET, matrix: IDENTITY } as unknown as FullResSource;
const RUN_ID = '00000000-0000-4000-8000-000000000001';

const flush = async (n = 20): Promise<void> => {
  for (let i = 0; i < n; i++) await new Promise<void>((r) => setTimeout(r, 0));
};

interface Deferred<T> {
  readonly promise: Promise<T>;
  resolve(v: T): void;
}
function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

// ---- 偽の worker ----

class FakeWorker implements MeshWorkerPort {
  readonly sent: MeshRequest[] = [];
  readonly transfers: ArrayBuffer[][] = [];
  terminated = 0;
  readonly #listeners = new Map<string, ((e: unknown) => void)[]>();
  readonly #state = newMeshWorkerState();
  /** 偽物の振る舞いの差し替え(既定は本物の処理)。null を返すと何も返さない。 */
  script: ((m: MeshRequest, post: (r: MeshResponse) => void) => boolean) | null = null;
  hang = false;

  postMessage(message: unknown, transfer?: unknown): void {
    const m = message as MeshRequest;
    this.sent.push(m);
    this.transfers.push((transfer as ArrayBuffer[]) ?? []);
    if (this.hang) return;
    const post = (r: MeshResponse): void => void queueMicrotask(() => this.emit('message', { data: r }));
    if (this.script?.(m, post) === true) return;
    handleMeshMessage(this.#state, m, (r) => post(r));
  }
  addEventListener(type: string, listener: unknown): void {
    const list = this.#listeners.get(type) ?? [];
    list.push(listener as (e: unknown) => void);
    this.#listeners.set(type, list);
  }
  terminate(): void {
    this.terminated++;
  }
  emit(type: string, e: unknown): void {
    for (const l of [...(this.#listeners.get(type) ?? [])]) l(e);
  }
}

// ---- 偽の読み取り ----

interface FakeNode {
  readonly name: string;
  readonly box: Box3;
  readonly positions: Float32Array;
  readonly colors: Uint8Array;
}

function cubeNode(name: string, center: Vec3, points: number, half = 0.5): FakeNode {
  const positions = new Float32Array(points * 3);
  const colors = new Uint8Array(points * 3);
  for (let i = 0; i < points; i++) {
    for (let a = 0; a < 3; a++) positions[i * 3 + a] = center[a]! + (((i * 7 + a * 13) % 97) / 97 - 0.5) * half;
    colors.set([i % 256, 100, 200], i * 3);
  }
  return { name, box: { min: [center[0] - half, center[1] - half, center[2] - half], max: [center[0] + half, center[1] + half, center[2] + half] }, positions, colors };
}

function readerFactory(nodes: readonly FakeNode[], log: FullResOptions[]): MeshReaderFactory {
  return (sources, filter, deps, signal, options) => {
    log.push(options);
    const byName = new Map(nodes.map((n) => [n.name, n]));
    return {
      plan: async () =>
        nodes.filter((n) => filter(n.box, 0) !== null).map((n) => ({ source: 0, name: n.name, plan: { points: n.positions.length / 3 } as PlannedNode['plan'], fraction: 1 })),
      read: async (planned) => {
        let sent = 0;
        for (const [i, p] of planned.entries()) {
          const n = byName.get(p.name)!;
          const held = deps.retained(sources[p.source]!.id, p.name);
          let positions: Float32Array;
          if (held !== null) {
            positions = held.positions;
          } else {
            const bytes = await deps.readNodeBytes(sources[p.source]!.id, p.name, p.plan, signal);
            if (signal.aborted) throw new ReadFailure({ ok: false, reason: 'aborted' });
            if (!bytes.ok) throw new ReadFailure({ ok: false, reason: 'read', error: bytes.error });
            const d = await deps.decode({ points: n.positions.length / 3, bytes: bytes.value.bytes, mask: null, attributes: [], scale: [1, 1, 1], offset: [0, 0, 0], origin: [0, 0, 0], colorDivisor: 1, colors: false }, signal);
            if (!d.ok) throw new ReadFailure({ ok: false, reason: 'read', error: d.error });
            positions = d.value.positions;
          }
          const ok = await deps.sink({ node: i, dataset: p.source, name: p.name, nodeMin: [0, 0, 0], points: positions.length / 3, positions, indices: null });
          if (!ok) throw new ReadFailure({ ok: false, reason: 'aborted' });
          sent += positions.length / 3;
        }
        return sent;
      },
    };
  };
}

// ---- 偽の bridge ----

const ZERO_STATS: MeshStats = {
  points: { range: 0, box: 0, representatives: 0, filled: 0 },
  faces: { initial: 0, density: 0, membrane: 0, manual: 0, filled: 0, current: 0 },
  marks: { far: 0, filled: 0, suspect: 0, pointed: 0 },
  membrane: { rounds: 0, visibleRatio: 0, undecidedRatio: 0 },
  skippedStages: [],
  mask: { applied: true },
  skippedPanoramas: { membrane: {}, holes: {}, pointing: {} },
  depth: { value: 10, auto: true },
  durationMs: 0,
};

function built(panos: readonly MeshPanoramaRef[], unused: ReadonlySet<number> = new Set()): MeshBuilt {
  return {
    glb: new Uint8Array(4),
    marks: new Uint8Array(1),
    distances: new Float32Array(1),
    stats: ZERO_STATS,
    panoramas: panos.map((p) => ({
      ...p,
      uses: { membrane: unused.has(p.imageId) ? { state: 'skipped', reason: 'panoNotFound' } : { state: 'used' }, holes: { state: 'notPlanned' }, pointing: { state: 'notPlanned' }, depthSource: 'cloud' },
    })),
    depth: { value: 10, auto: true },
  };
}

type Call = { readonly name: string; readonly arg: unknown };

function makeBridge(panos: readonly MeshPanoramaRef[], over: Partial<{ [K in keyof MeshRunBridge]: MeshRunBridge[K] }> = {}) {
  const calls: Call[] = [];
  const rec = <K extends keyof MeshRunBridge>(name: K, impl: MeshRunBridge[K]): MeshRunBridge[K] =>
    vi.fn((...args: unknown[]) => {
      calls.push({ name, arg: args[0] });
      return (impl as (...a: unknown[]) => unknown)(...args);
    }) as unknown as MeshRunBridge[K];
  let index = 0;
  const bridge: MeshRunBridge = {
    meshPano: rec('meshPano', over.meshPano ?? (async () => ok<MeshPanoPrepared>({ index: index++, depthSource: null, mask: { state: 'ok' }, depthEstimate: { state: 'notPlanned' } }))),
    meshPanoDepth: rec('meshPanoDepth', over.meshPanoDepth ?? (async () => ok(undefined))),
    meshPoints: rec('meshPoints', over.meshPoints ?? (async () => ok(undefined))),
    meshBuild: rec('meshBuild', over.meshBuild ?? (async () => ok(built(panos)))),
    meshComparePano: rec('meshComparePano', over.meshComparePano ?? (async () => ok({ faces: [{ face: 0, status: 'ok', items: [{ id: 'p1', box: [0, 0, 500, 500], text: '壁' }] }] }))),
    meshCancel: rec('meshCancel', over.meshCancel ?? (async () => ok(undefined))),
  };
  return { bridge, calls };
}

function readerDeps(nodes: readonly FakeNode[], over: Partial<MeshRunReaderDeps> = {}): MeshRunReaderDeps & { readonly reads: string[] } {
  const reads: string[] = [];
  const byName = new Map(nodes.map((n) => [n.name, n]));
  const current = { name: '' };
  return {
    reads,
    loadProxy: vi.fn(async () => err('notFound')) as unknown as MeshRunReaderDeps['loadProxy'],
    readNodeBytes:
      over.readNodeBytes ??
      (async (_d, name) => {
        reads.push(name);
        current.name = name;
        return ok({ bytes: new Uint8Array(0), mask: null });
      }),
    decode:
      over.decode ??
      (async (input) => {
        const n = byName.get(current.name)!;
        return ok({ points: n.positions.length / 3, positions: n.positions.slice(), colors: input.colors === false ? new Uint8Array(0) : n.colors.slice() });
      }),
    retained: over.retained ?? (() => null),
    budget: { reserve: () => true, release: () => undefined },
    sleep: async () => undefined,
  };
}

const PLAN_ALL: readonly MeshPlanItem[] = MESH_STAGES.map((stage) => ({ stage, state: 'run' }));

function panoramas(n: number): MeshPanoramaRef[] {
  return Array.from({ length: n }, (_, i) => ({ imageId: 100 + i, datasetId: DATASET, position: [i * 0.5, 0, 1.5] as const }));
}

function target(over: Partial<MeshRunTarget> & { nodes: readonly FakeNode[] }): MeshRunTarget {
  const planned: PlannedNode[] = over.nodes.map((n) => ({ source: 0, name: n.name, plan: { points: n.positions.length / 3 } as PlannedNode['plan'], fraction: 1 }));
  return {
    runId: RUN_ID,
    generation: 3,
    frame: { origin: [0, 0, 0], yaw: 0 },
    box: { center: [0, 0, 0], half: [2, 2, 1.5] },
    range: { center: [0, 0, 0], half: [3, 3, 2.5] },
    voxel: { size: 0.02, origin: [0, 0, 0] },
    panoramas: panoramas(3),
    plan: PLAN_ALL,
    sources: [SOURCE],
    planned,
    estimate: planned.reduce((s, p) => s + p.plan.points, 0),
    depthPointsMax: 1_000_000,
    ...over,
  };
}

const FACE_IDS = (() => {
  const ids = new Uint32Array(1008 * 1008);
  ids.fill(6);
  return ids;
})();
const EMPTY_IDS = new Uint32Array(1008 * 1008);

function harness(opts: { nodes: readonly FakeNode[]; bridge?: MeshRunBridge; reader?: MeshRunReaderDeps; retainedColors?: MeshRunDeps['retainedColors']; setTimer?: MeshRunDeps['setTimer'] }) {
  const worker = new FakeWorker();
  const readerLog: FullResOptions[] = [];
  const renders: Vec3[] = [];
  const deps: MeshRunDeps = {
    bridge: opts.bridge ?? makeBridge(panoramas(3)).bridge,
    reader: opts.reader ?? readerDeps(opts.nodes),
    ...(opts.retainedColors === undefined ? {} : { retainedColors: opts.retainedColors }),
    createWorker: () => worker,
    newRequestId: (() => {
      let n = 0;
      return () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
    })(),
    renderFaces: async (position) => {
      renders.push(position);
      return { faces: Array.from({ length: 6 }, () => new Uint8Array(3)), ids: Array.from({ length: 6 }, (_, f) => (f === 0 ? FACE_IDS : EMPTY_IDS)) };
    },
    createReader: readerFactory(opts.nodes, readerLog),
    ...(opts.setTimer === undefined ? {} : { setTimer: opts.setTimer }),
  };
  return { worker, readerLog, renders, deps };
}

const twentyNodes = (): FakeNode[] => Array.from({ length: 20 }, (_, i) => cubeNode(`r${i}`, [(i % 5) - 2, Math.floor(i / 5) - 1.5, 0], 50));

describe('UT-2100 MeshRun は begin → 点の段階とパノラマの段階 → finish → mesh:points → mesh:build → 指摘の順に段取りする', () => {
  it('使うパノラマ 3 枚(タイルなし)・ノード 20・段階 8 が予定にある目標', async () => {
    const nodes = twentyNodes();
    const panos = panoramas(3);
    const { bridge, calls } = makeBridge(panos);
    // mesh:pano は前の答えの後に次を呼ぶ(重なりを数える)。
    let open = 0;
    let maxOpen = 0;
    let index = 0;
    const meshPano = bridge.meshPano;
    (bridge as { meshPano: MeshRunBridge['meshPano'] }).meshPano = async (r) => {
      open++;
      maxOpen = Math.max(maxOpen, open);
      await flush(2);
      open--;
      void meshPano;
      calls.push({ name: 'meshPano', arg: r });
      return ok({ index: index++, depthSource: null, mask: { state: 'ok' }, depthEstimate: { state: 'notPlanned' } });
    };
    const h = harness({ nodes, bridge });
    const run = new MeshRun(h.deps);
    const outcome = await run.start(target({ nodes, panoramas: panos }));
    expect(outcome.kind).toBe('built');
    const first = h.worker.sent[0]!;
    expect(first).toEqual({
      type: 'begin',
      generation: 3,
      frame: { origin: [0, 0, 0], yaw: 0 },
      box: { center: [0, 0, 0], half: [2, 2, 1.5] },
      range: { center: [0, 0, 0], half: [3, 3, 2.5] },
      voxel: { size: 0.02, origin: [0, 0, 0] },
      matrices: { '7': IDENTITY },
      tableLimitBytes: VOXEL_TABLE_LIMIT_BYTES,
    });
    expect(maxOpen).toBe(1);
    // 各パノラマで depthBegin → node(depth) → depthEnd → mesh:pano-depth。
    const types = h.worker.sent.map((m) => (m.type === 'node' ? `node:${m.target}` : m.type));
    for (let i = 0; i < 3; i++) {
      const b = h.worker.sent.findIndex((m) => m.type === 'depthBegin' && m.index === i);
      const e = h.worker.sent.findIndex((m) => m.type === 'depthEnd' && m.index === i);
      expect(b).toBeGreaterThan(0);
      expect(e).toBeGreaterThan(b);
      expect(types.slice(b + 1, e)).toContain('node:depth');
    }
    expect(calls.filter((c) => c.name === 'meshPanoDepth').map((c) => (c.arg as { index: number }).index)).toEqual([0, 1, 2]);
    // finish は点とパノラマの段階の後で、その後は mesh:points の答えごとの next だけ。voxel のノードは 20。
    const fin = types.indexOf('finish');
    expect(fin).toBeGreaterThan(types.lastIndexOf('depthEnd'));
    expect(types.slice(fin + 1).every((t) => t === 'next')).toBe(true);
    expect(types.slice(fin + 1)).toHaveLength(calls.filter((c) => c.name === 'meshPoints').length);
    expect(types.filter((t) => t === 'node:voxel')).toHaveLength(20);
    const order = calls.map((c) => c.name);
    const lastPoints = order.lastIndexOf('meshPoints');
    expect(order.indexOf('meshPoints')).toBeGreaterThan(order.lastIndexOf('meshPanoDepth'));
    expect(order.indexOf('meshBuild')).toBeGreaterThan(lastPoints);
    expect(calls.filter((c) => c.name === 'meshComparePano').map((c) => (c.arg as { imageId: number }).imageId)).toEqual([100, 101, 102]);
    expect(order.indexOf('meshComparePano')).toBeGreaterThan(order.indexOf('meshBuild'));
    if (outcome.kind === 'built') {
      expect(outcome.pointed.items).toHaveLength(3);
      expect(outcome.pointed.items[0]).toMatchObject({ id: 'p1', imageId: 100, face: 0, text: '壁' });
      expect(outcome.pointed.faces[0]).toEqual({ id: 'p1', faces: [5] });
      expect(outcome.readPoints).toBe(1000);
    }
    expect(run.state()).toBe('done');
    expect(run.probe()).toMatchObject({ state: 'done', readPoints: 1000, plan: PLAN_ALL });
  });
});

describe('UT-2101 代表の点の塊は mesh:points を待ってから次を受け、送り途中は 2 つまで', () => {
  it('worker が塊を 5 つ続けて返し、mesh:points の答えを遅らせる', async () => {
    const nodes = [cubeNode('r0', [0, 0, 0], 10)];
    const answers: Deferred<Result<void>>[] = [];
    let inflight = 0;
    let maxInflight = 0;
    const seqs: number[] = [];
    const { bridge, calls } = makeBridge(panoramas(0), {
      meshPoints: (r) => {
        seqs.push(r.seq);
        inflight++;
        maxInflight = Math.max(maxInflight, inflight);
        const d = deferred<Result<void>>();
        answers.push(d);
        return d.promise.finally(() => inflight--);
      },
    });
    const h = harness({ nodes, bridge });
    h.worker.script = (m, post) => {
      if (m.type !== 'finish') return false;
      for (let seq = 0; seq < 5; seq++) post({ type: 'chunk', generation: m.generation, seq, count: 1, positions: new Float32Array(3), colors: new Uint8Array(3) });
      post({ type: 'done', generation: m.generation, chunks: 5, representatives: 5, rangePoints: 10, boxPoints: 10 });
      return true;
    };
    const run = new MeshRun(h.deps);
    const outcome = run.start(target({ nodes, panoramas: [], plan: PLAN_ALL.map((p) => (p.stage === 'pointing' ? { ...p, state: 'skip', reason: 'noSentenceTier' } : p)) }));
    for (let k = 0; k < 5; k++) {
      await flush();
      expect(inflight).toBeLessThanOrEqual(2);
      expect(calls.some((c) => c.name === 'meshBuild')).toBe(false);
      answers[k]!.resolve(ok(undefined));
    }
    expect((await outcome).kind).toBe('built');
    expect(maxInflight).toBe(2);
    expect(seqs).toEqual([0, 1, 2, 3, 4]);
    expect(calls.at(-1)!.name).toBe('meshBuild');
    expect(calls.find((c) => c.name === 'meshBuild')!.arg).toEqual({ runId: RUN_ID, representatives: 5, chunks: 5, rangePoints: 10, boxPoints: 10 });
  });
});

describe('UT-2102 点群の奥行きの球は 15 m で、見積もりが点の保持の上限を超えれば 0.8 倍ずつ縮める', () => {
  const pano: MeshPanoramaRef = { imageId: 100, datasetId: DATASET, position: [0, 0, 1.5] };
  // 近い 50 点と、10 m 先の 100 点(9.6 m の球には入らない)。
  const nodes = [cubeNode('near', [0, 3, 1.5], 50, 0.2), cubeNode('far', [10.5, 0, 1.5], 100, 0.2)];
  const radiusOf = async (max: number): Promise<number> => {
    const { bridge } = makeBridge([pano]);
    const h = harness({ nodes, bridge });
    const run = new MeshRun(h.deps);
    await run.start(target({ nodes: [nodes[0]!], panoramas: [pano], depthPointsMax: max }));
    const b = h.worker.sent.find((m) => m.type === 'depthBegin');
    return b?.type === 'depthBegin' ? b.radius : NaN;
  };
  it('a 上限の内なら 15', async () => {
    expect(await radiusOf(1000)).toBe(15);
  });
  it('b 15 m と 12 m で上限を超え 9.6 m で内なら 9.6', async () => {
    expect(await radiusOf(100)).toBe(9.6);
  });
});

describe('UT-2103 取り消しは世代を進め、読み込みを切り、worker を 2 秒の猶予で terminate し、mesh:cancel を送ってから実行の前へ戻す', () => {
  it('a 点の段階の途中で取り消すと、AbortController が切れ、mesh:cancel の答えと worker の停止がそろってから戻る', async () => {
    const nodes = [cubeNode('r0', [0, 0, 0], 10)];
    let signal: AbortSignal | null = null;
    const reader = readerDeps(nodes, {
      readNodeBytes: (_d, _n, _p, s) => {
        signal = s;
        return new Promise((resolve) => s.addEventListener('abort', () => resolve(err('aborted'))));
      },
    });
    const cancelAnswer = deferred<Result<void>>();
    const { bridge, calls } = makeBridge(panoramas(0), { meshCancel: () => cancelAnswer.promise });
    const h = harness({ nodes, bridge, reader });
    const run = new MeshRun(h.deps);
    const outcome = run.start(target({ nodes, panoramas: [] }));
    await flush();
    let resolved = false;
    const cancelling = run.cancel().then(() => (resolved = true));
    expect(run.state()).toBe('cancelling');
    expect(signal!.aborted).toBe(true);
    expect(h.worker.terminated).toBe(1);
    await flush();
    expect(resolved).toBe(false);
    cancelAnswer.resolve(ok(undefined));
    await cancelling;
    expect(run.state()).toBe('cancelled');
    expect(await outcome).toEqual({ kind: 'cancelled' });
    expect(calls.filter((c) => c.name === 'meshCancel').map((c) => c.arg)).toEqual([RUN_ID]);
    expect(calls.some((c) => c.name === 'meshBuild')).toBe(false);
  });

  it('b worker の応答を待っている間に取り消し、worker が止まらなければ 2 秒で terminate する', async () => {
    const nodes = [cubeNode('r0', [0, 0, 0], 10)];
    const timers: { fn: () => void; ms: number }[] = [];
    const h = harness({ nodes, setTimer: (fn, ms) => (timers.push({ fn, ms }), () => undefined) });
    h.worker.hang = true;
    const run = new MeshRun(h.deps);
    const outcome = run.start(target({ nodes, panoramas: [] }));
    await flush();
    const cancelling = run.cancel();
    await flush();
    expect(h.worker.terminated).toBe(0);
    expect(timers.map((t) => t.ms)).toEqual([MESH_WORKER_GRACE_MS]);
    timers[0]!.fn();
    await cancelling;
    expect(h.worker.terminated).toBe(1);
    expect(await outcome).toEqual({ kind: 'cancelled' });
  });

  it('c 取り消しの後に届いた前の世代の chunk と mesh:pano の答えは捨て、mesh:points を呼ばない', async () => {
    const nodes = [cubeNode('r0', [0, 0, 0], 10)];
    const pano = deferred<Result<MeshPanoPrepared>>();
    const { bridge, calls } = makeBridge(panoramas(1), { meshPano: () => pano.promise });
    const h = harness({ nodes, bridge });
    const run = new MeshRun(h.deps);
    const outcome = run.start(target({ nodes, panoramas: panoramas(1) }));
    await flush();
    await run.cancel();
    h.worker.emit('message', { data: { type: 'chunk', generation: 3, seq: 0, count: 1, positions: new Float32Array(3), colors: new Uint8Array(3) } });
    pano.resolve(ok({ index: 0, depthSource: null, mask: { state: 'ok' }, depthEstimate: { state: 'notPlanned' } }));
    await flush();
    expect(await outcome).toEqual({ kind: 'cancelled' });
    expect(calls.some((c) => c.name === 'meshPoints' || c.name === 'meshPanoDepth' || c.name === 'meshBuild')).toBe(false);
  });
});

describe('UT-2104 読み込みの失敗と worker の voxelMemory は mesh:cancel を送ってから止める', () => {
  it('a 読み込みが自動の再試行の後も permission(forbidden)で失敗すると cloudUnreadable で止まる', async () => {
    const nodes = [cubeNode('r0', [0, 0, 0], 10)];
    const reader = readerDeps(nodes, { readNodeBytes: async () => err('forbidden', { status: 403 }) });
    const { bridge, calls } = makeBridge(panoramas(0));
    const h = harness({ nodes, bridge, reader });
    const outcome = await new MeshRun(h.deps).start(target({ nodes, panoramas: [] }));
    expect(outcome).toEqual({ kind: 'failed', error: { kind: 'mesh', reason: 'cloudUnreadable', cause: 'forbidden' } });
    expect(calls.map((c) => c.name)).toEqual(['meshCancel']);
  });

  it('b worker の failure voxelMemory で止まり、mesh:build を呼ばない', async () => {
    const nodes = [cubeNode('r0', [0, 0, 0], 400, 2)];
    const { bridge, calls } = makeBridge(panoramas(0));
    const h = harness({ nodes, bridge });
    const outcome = await new MeshRun(h.deps, { tableLimitBytes: 1024 }).start(target({ nodes, panoramas: [] }));
    expect(outcome).toEqual({ kind: 'failed', error: { kind: 'mesh', reason: 'voxelMemory' } });
    expect(calls.map((c) => c.name)).toEqual(['meshCancel']);
    expect(h.worker.terminated).toBe(1);
  });

  it('c worker の例外は実行の失敗', async () => {
    const nodes = [cubeNode('r0', [0, 0, 0], 10)];
    const { bridge, calls } = makeBridge(panoramas(0));
    const h = harness({ nodes, bridge });
    h.worker.script = (m) => {
      if (m.type !== 'node') return false;
      queueMicrotask(() => h.worker.emit('error', new Error('boom')));
      return true;
    };
    const outcome = await new MeshRun(h.deps).start(target({ nodes, panoramas: [] }));
    expect(outcome.kind).toBe('failed');
    expect(outcome.kind === 'failed' && outcome.error.kind).toBe('mesh');
    expect(calls.some((c) => c.name === 'meshBuild')).toBe(false);
  });
});

describe('UT-2105 読み込みはメッシュ化だけの 256 MiB の予算を使い、表示が保持しているノードは写しを使う', () => {
  it('ノード 10 のうち 4 つを表示が保持している', async () => {
    const nodes = Array.from({ length: 10 }, (_, i) => cubeNode(`r${i}`, [i * 0.4 - 2, 0, 0], 20));
    const held = new Map(nodes.slice(0, 4).map((n) => [n.name, { positions: n.positions, colors: n.colors }]));
    const reader = readerDeps(nodes, { retained: (_d, name) => (held.has(name) ? { positions: held.get(name)!.positions, indices: null } : null) });
    const h = harness({ nodes, reader, retainedColors: (_d, name) => held.get(name)?.colors ?? null });
    const outcome = await new MeshRun(h.deps).start(target({ nodes, panoramas: [] }));
    expect(outcome.kind).toBe('built');
    expect((reader as { reads: string[] }).reads.sort()).toEqual(['r4', 'r5', 'r6', 'r7', 'r8', 'r9']);
    // 保持の配列そのものは worker へ移さない(写しを渡す)。
    const posted = h.worker.sent.filter((m) => m.type === 'node').map((m) => (m.type === 'node' ? m.positions : null));
    for (const n of held.values()) expect(posted).not.toContain(n.positions);
    for (const n of held.values()) expect(n.positions.byteLength).toBe(20 * 12);
    expect(h.readerLog.every((o) => o.budgetBytes === MESH_READ_BUDGET_BYTES)).toBe(true);
    expect(MESH_READ_BUDGET_BYTES).toBe(256 * 1024 * 1024);
  });
});

describe('UT-2106 buildPort を注入すると手順 5 の口だけが差し替わる', () => {
  it('UT-2100 と同じ目標で、mesh:build の代わりに buildPort が同じ引数で 1 回呼ばれる', async () => {
    const nodes = twentyNodes();
    const panos = panoramas(3);
    const plain = makeBridge(panos);
    await new MeshRun(harness({ nodes, bridge: plain.bridge }).deps).start(target({ nodes, panoramas: panos }));
    const ported = makeBridge(panos);
    const port = vi.fn(async (): Promise<Result<MeshBuilt>> => ok(built(panos)));
    const outcome = await new MeshRun(harness({ nodes, bridge: ported.bridge }).deps, { buildPort: port }).start(target({ nodes, panoramas: panos }));
    expect(outcome.kind).toBe('built');
    expect(port).toHaveBeenCalledTimes(1);
    expect((port.mock.calls[0] as unknown[])[0]).toEqual(plain.calls.find((c) => c.name === 'meshBuild')!.arg);
    expect(ported.calls.map((c) => c.name)).toEqual(plain.calls.map((c) => c.name).filter((n) => n !== 'meshBuild'));
  });
});

describe('UT-2095 ボクセルの表の上限は MeshRun の構築の引数で差し替えられる(a・b。c は mesh-voxel.test.ts)', () => {
  it('a 上限 N の構築の引数で始めると begin の上限が N', async () => {
    const nodes = [cubeNode('r0', [0, 0, 0], 10)];
    const h = harness({ nodes });
    await new MeshRun(h.deps, { tableLimitBytes: 123_456 }).start(target({ nodes, panoramas: [] }));
    expect(h.worker.sent[0]).toMatchObject({ type: 'begin', tableLimitBytes: 123_456 });
  });
  it('b 上限の引数なしなら 2 GiB(2³¹ バイト)', async () => {
    const nodes = [cubeNode('r0', [0, 0, 0], 10)];
    const h = harness({ nodes });
    await new MeshRun(h.deps).start(target({ nodes, panoramas: [] }));
    expect(h.worker.sent[0]).toMatchObject({ type: 'begin', tableLimitBytes: 2 ** 31 });
  });
});

describe('UT-W1132 MeshRun の分岐(奥行きのタイルあり・パノラマを飛ばした・段階 8 なし)', () => {
  const nodes = [cubeNode('r0', [0, 0, 0], 10)];
  const one = panoramas(1);
  it('a depthSource tile は球の読み込みと depthBegin を行わない', async () => {
    const { bridge, calls } = makeBridge(one, { meshPano: async () => ok({ index: 0, depthSource: 'tile', mask: { state: 'ok' }, depthEstimate: { state: 'notPlanned' } }) });
    const h = harness({ nodes, bridge });
    await new MeshRun(h.deps).start(target({ nodes, panoramas: one }));
    expect(h.worker.sent.some((m) => m.type === 'depthBegin')).toBe(false);
    expect(h.readerLog).toHaveLength(1);
    expect(calls.some((c) => c.name === 'meshPanoDepth')).toBe(false);
  });
  it('b skipped は球の読み込みと depthBegin を行わず、指摘に送らない', async () => {
    const { bridge, calls } = makeBridge(one, {
      meshPano: async () => ok({ index: 0, skipped: 'panoNotFound' }),
      meshBuild: async () => ok(built(one, new Set([100]))),
    });
    const h = harness({ nodes, bridge });
    const run = new MeshRun(h.deps);
    const outcome = await run.start(target({ nodes, panoramas: one }));
    expect(h.worker.sent.some((m) => m.type === 'depthBegin')).toBe(false);
    expect(calls.some((c) => c.name === 'meshComparePano')).toBe(false);
    expect(outcome.kind === 'built' && outcome.pointed.items).toEqual([]);
    expect(run.progress().skippedPanoramas).toBe(1);
  });
  it('c 段階 8 が skip の予定なら mesh:compare-pano を呼ばない', async () => {
    const { bridge, calls } = makeBridge(one);
    const h = harness({ nodes, bridge });
    await new MeshRun(h.deps).start(target({ nodes, panoramas: one, plan: PLAN_ALL.map((p) => (p.stage === 'pointing' ? { ...p, state: 'skip', reason: 'noSentenceTier' } : p)) }));
    expect(calls.some((c) => c.name === 'meshComparePano')).toBe(false);
    expect(h.renders).toEqual([]);
  });
});

describe('MeshRun の指摘の GPU のメモリの不足(§17.4.1)', () => {
  it('2 枚目の mesh:compare-pano が gpuMemory なら以後を送らず pointingSkipped が gpuMemory、1 枚目の指摘は残る', async () => {
    const nodes = [cubeNode('r0', [0, 0, 0], 10)];
    const panos = panoramas(3);
    let n = 0;
    const { bridge, calls } = makeBridge(panos, {
      meshComparePano: async () => (++n === 2 ? (err('mesh', { reason: 'gpuMemory' }) as Result<never>) : ok({ faces: [{ face: 0, status: 'ok', items: [{ id: `p${n}`, box: [0, 0, 10, 10], text: 'x' }] }] })),
    });
    const outcome = await new MeshRun(harness({ nodes, bridge }).deps).start(target({ nodes, panoramas: panos }));
    expect(calls.filter((c) => c.name === 'meshComparePano')).toHaveLength(2);
    expect(outcome.kind === 'built' && outcome.pointingSkipped).toBe('gpuMemory');
    expect(outcome.kind === 'built' && outcome.pointed.items.map((i) => i.id)).toEqual(['p1']);
  });

  it('mesh:build の失敗は mesh:cancel を送って failed', async () => {
    const nodes = [cubeNode('r0', [0, 0, 0], 10)];
    const e: ResultError = { kind: 'mesh', reason: 'inferenceDown' };
    const { bridge, calls } = makeBridge(panoramas(0), { meshBuild: async () => ({ ok: false, error: e }) });
    const outcome = await new MeshRun(harness({ nodes, bridge }).deps).start(target({ nodes, panoramas: [] }));
    expect(outcome).toEqual({ kind: 'failed', error: e });
    expect(calls.at(-1)!.name).toBe('meshCancel');
  });
});

// ---- 重なりの整理が入のとき、負けの点はメッシュ化に渡さない(詳細設計 §72.10.5。UT-9880〜) ----

/** x が 0〜1 の升にある点は、別のデータセット(99)が勝つ升の負けの点になる(それより外の点は格子の外でなし)。 */
const LOSER_JUDGE: OverlapJudge = {
  generation: 1,
  grid: planOverlapGrid([{ min: [0, -1, -1], max: [1, 1, 1] }])!,
  table: { size: 1, get: () => 99, keeps: () => false, heightsAt: () => 0xffff_ffff } as unknown as WinnerTable,
};

/** x = 0.2・5.0・0.8・6.0 の 4 点(1 つ目と 3 つ目が負け)。色は点の番号で見分ける。 */
function overlapNode(): FakeNode {
  const xs = [0.2, 5.0, 0.8, 6.0];
  const positions = new Float32Array(xs.flatMap((x) => [x, 0, 0]));
  const colors = Uint8Array.from(xs.flatMap((_, i) => [10 + i, 100, 200]));
  return { name: 'r0', box: { min: [0, -1, -1], max: [7, 1, 1] }, positions, colors };
}

const sentNodes = (h: ReturnType<typeof harness>, to: 'voxel' | 'depth') => h.worker.sent.flatMap((m) => (m.type === 'node' && m.target === to ? [m] : []));

describe('UT-9880 重なりの整理が入のとき、点の段階の負けの点は位置・色・点の数から除かれ、読んだ点の数も負けを数えない', () => {
  it('4 点のうち負け 2 点を除いた 2 点(x = 5.0・6.0)と、その色だけが worker へ渡る', async () => {
    const nodes = [overlapNode()];
    const h = harness({ nodes });
    const run = new MeshRun({ ...h.deps, overlapJudge: () => LOSER_JUDGE });
    const outcome = await run.start(target({ nodes, panoramas: [] }));
    expect(outcome.kind).toBe('built');
    const [m] = sentNodes(h, 'voxel');
    expect(m!.points).toBe(2);
    expect([...m!.positions]).toEqual([5, 0, 0, 6, 0, 0]);
    expect([...m!.colors!]).toEqual([11, 100, 200, 13, 100, 200]);
    expect(run.probe()?.readPoints).toBe(2);
  });
});

describe('UT-9881 重なりの整理が切(判定が無い・null)なら、点は全部渡る', () => {
  it.each([
    ['判定の口が無い', undefined],
    ['判定が null', () => null],
  ])('%s', async (_name, overlapJudge) => {
    const nodes = [overlapNode()];
    const h = harness({ nodes });
    const run = new MeshRun({ ...h.deps, ...(overlapJudge === undefined ? {} : { overlapJudge }) });
    await run.start(target({ nodes, panoramas: [] }));
    const [m] = sentNodes(h, 'voxel');
    expect(m!.points).toBe(4);
    expect(m!.positions).toHaveLength(12);
    expect(run.probe()?.readPoints).toBe(4);
  });
});

describe('UT-9882 表示が保持しているノードを使うときも、負けの点は除かれる(色の並びとそろう)', () => {
  it('保持のノードの位置と色から負けの 2 点が除かれ、保持の元の配列は変わらない', async () => {
    const nodes = [overlapNode()];
    const held = { positions: nodes[0]!.positions, colors: nodes[0]!.colors };
    const reader = readerDeps(nodes, { retained: () => ({ positions: held.positions, indices: null }) });
    const h = harness({ nodes, reader, retainedColors: () => held.colors });
    const run = new MeshRun({ ...h.deps, overlapJudge: () => LOSER_JUDGE });
    await run.start(target({ nodes, panoramas: [] }));
    const [m] = sentNodes(h, 'voxel');
    expect(m!.points).toBe(2);
    expect([...m!.colors!]).toEqual([11, 100, 200, 13, 100, 200]);
    expect(held.positions).toHaveLength(12);
    expect(held.colors).toHaveLength(12);
  });
});

describe('UT-9883 パノラマの奥行きを点群から補うときの点(depth)からも、負けの点は除かれる', () => {
  it('depth のノードは位置だけ(色なし)で、負けの 2 点が除かれる', async () => {
    const nodes = [overlapNode()];
    const h = harness({ nodes });
    const run = new MeshRun({ ...h.deps, overlapJudge: () => LOSER_JUDGE });
    const outcome = await run.start(target({ nodes, panoramas: panoramas(1), plan: PLAN_ALL }));
    expect(outcome.kind).toBe('built');
    const depth = sentNodes(h, 'depth');
    expect(depth.length).toBeGreaterThan(0);
    for (const m of depth) {
      expect(m.colors).toBeNull();
      expect(m.points).toBe(2);
      expect([...m.positions]).toEqual([5, 0, 0, 6, 0, 0]);
    }
  });
});

describe('UT-9933 メッシュ化は重なりの判定を実行の初めに 1 回だけ取り、実行の間は同じ判定を使う', () => {
  it('判定の口は 1 回だけ呼ばれ、点の段階の 2 つ目のノードも最初の判定で負けの点が除かれる', async () => {
    let calls = 0;
    const nodes = [overlapNode(), { ...overlapNode(), name: 'r1' }];
    const h = harness({ nodes });
    const run = new MeshRun({ ...h.deps, overlapJudge: () => (++calls === 1 ? LOSER_JUDGE : null) });
    expect((await run.start(target({ nodes, panoramas: [] }))).kind).toBe('built');
    const sent = sentNodes(h, 'voxel');
    expect(sent).toHaveLength(2);
    expect(calls).toBe(1);
    for (const m of sent) expect(m.points).toBe(2);
  });
});

describe('UT-9934 重なりの整理が入でも、読みの段の進みは読んだ点(負けを含む)を数えて 1 に届く', () => {
  it('4 点のうち 2 点が負けでも、最後のノードを読んだ時点の進みは 1(パノラマなし)', async () => {
    const nodes = [overlapNode()];
    const h = harness({ nodes });
    const ratios: number[] = [];
    const holder: { run: MeshRun | null } = { run: null };
    holder.run = new MeshRun({ ...h.deps, overlapJudge: () => LOSER_JUDGE, changed: () => ratios.push(holder.run!.progress().ratio) });
    await holder.run.start(target({ nodes, panoramas: [] }));
    // 最初の changed は読みの段でノードを渡した直後。この時点で読み終わっているので 1。
    const ratioAfterRead = ratios[0];
    expect(ratioAfterRead).toBe(1);
    expect(holder.run.probe()?.readPoints).toBe(2);
  });
});

describe('UT-9935 MeshRun は options.overlapJudge があれば deps.overlapJudge を呼ばずそれを使う(タイル化メッシュの全タイルを同じ判定にする)', () => {
  it('deps の口は 0 回で、options の判定で負けの点が除かれる', async () => {
    let calls = 0;
    const nodes = [overlapNode()];
    const h = harness({ nodes });
    const run = new MeshRun({ ...h.deps, overlapJudge: () => (++calls, null) }, { overlapJudge: LOSER_JUDGE });
    expect((await run.start(target({ nodes, panoramas: [] }))).kind).toBe('built');
    expect(calls).toBe(0);
    expect(sentNodes(h, 'voxel')[0]!.points).toBe(2);
  });
});
