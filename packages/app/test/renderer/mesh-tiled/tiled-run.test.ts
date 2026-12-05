// renderer/mesh-tiled/tiled-run.ts の TiledRun(詳細設計 §19.5.2・§19.6)。bridge は TiledRunBridge の型の偽物、MeshRun は TiledMeshRunPort の型の偽物
// (buildPort を呼べる)。UT-2522 の点群の奥行きは本物の MeshRun に、mesh-protocol.ts の処理を同じスレッドで呼ぶ偽の worker を付けて確かめる。
import { describe, expect, it } from 'vitest';
import type { AffineMatrix12 } from '../../../src/shared/bridge-api.ts';
import { DEFAULT_MESH_CONDITIONS, type MeshPlanItem } from '../../../src/shared/mesh-api.ts';
import { DEFAULT_TILED_CONDITIONS, type MeshTiledChanged, type MeshTiledNext, type MeshTiledNextTile, type MeshTiledPlanned, type MeshTiledTileGlb } from '../../../src/shared/mesh-tiled-api.ts';
import type { Box3, Vec3 } from '../../../src/shared/node-box.ts';
import { err, ok, type Result, type ResultError } from '../../../src/shared/result.ts';
import { buildTileGrid, outputOrigin } from '../../../src/shared/tile-grid.ts';
import { handleMeshMessage, newMeshWorkerState, type MeshRequest, type MeshResponse } from '../../../src/renderer/mesh/mesh-protocol.ts';
import { MeshRun, type MeshRunBridge, type MeshRunOptions, type MeshRunOutcome, type MeshRunProgress, type MeshRunTarget, type MeshWorkerPort } from '../../../src/renderer/mesh/mesh-run.ts';
import type { OverlapJudge } from '../../../src/renderer/view/cloud-overlap.ts';
import { hierarchyBox, TiledRun, type TiledMeshRunPort, type TiledRunBridge, type TiledRunDeps } from '../../../src/renderer/mesh-tiled/tiled-run.ts';
import { ReadFailure, type FullResSource, type NodeFilter, type PlannedNode } from '../../../src/renderer/volume/full-res-reader.ts';

const IDENTITY: AffineMatrix12 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
const SOURCE = { id: 7, matrix: IDENTITY, rootBox: { min: [-20, -20, -5], max: [20, 20, 5] } } as unknown as FullResSource;
const RUN = '00000000-0000-4000-8000-000000000001';
const tileRunId = (n: number): string => `00000000-0000-4000-8000-1000000000${String(n).padStart(2, '0')}`;
const C: Vec3 = [100, 50, 2];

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

const PLAN: MeshPlanItem[] = [
  { stage: 'read', state: 'run' },
  { stage: 'pointing', state: 'skip', reason: 'conditionOff' },
];
const PLAN_POINTING: MeshPlanItem[] = [
  { stage: 'read', state: 'run' },
  { stage: 'pointing', state: 'run' },
];

const grid = buildTileGrid([25, 15, 3], 10, 1);
function nextTile(name: string, n: number, over: Partial<MeshTiledNextTile> = {}): MeshTiledNextTile {
  const g = grid.tiles.find((t) => t.name === name)!;
  return {
    name,
    frame: { center: C, yaw: 0.3 },
    core: g.core,
    range: g.range,
    tileRunId: tileRunId(n),
    outputOrigin: outputOrigin(g.core),
    voxelSize: 0.02,
    plan: PLAN,
    panoramas: [],
    ...over,
  };
}

type Log = string[];

/** 偽の bridge。next は列のタイルを順に返し、尽きたら end。値を止めたいときは deferred を列に入れる。 */
function makeBridge(log: Log, nexts: (MeshTiledNextTile | Deferred<Result<MeshTiledNext>> | Result<MeshTiledNext>)[], over: Partial<TiledRunBridge> = {}): TiledRunBridge {
  const queue = [...nexts];
  const base: TiledRunBridge = {
    meshTiledPlan: async (r) => {
      log.push(`plan ${r.estimates.length}`);
      return ok({ planId: RUN } as unknown as MeshTiledPlanned);
    },
    meshTiledNext: async () => {
      log.push('next');
      const v = queue.shift();
      if (v === undefined) return ok({ end: true });
      if ('promise' in v) return v.promise;
      if ('ok' in v) return v;
      return ok({ tile: v });
    },
    meshTiledBuild: async (r) => {
      log.push(`build ${r.tileRunId.slice(-2)} ${r.representatives}`);
      return ok({ accepted: true });
    },
    meshTiledTileAbort: async (r) => {
      log.push(`abort ${r.tileRunId.slice(-2)} ${r.state} ${r.reason}${r.cause === undefined ? '' : ` ${r.cause}`}`);
      return ok(undefined);
    },
    meshTiledPointed: async (r) => {
      log.push(`pointed ${r.tile} ${r.items.length}`);
      return ok(undefined);
    },
    meshTiledCancel: async () => {
      log.push('cancel');
      return ok(undefined);
    },
    meshTiledTileGlb: async (r) => {
      log.push(`glb ${r.tile} ${r.level}`);
      return ok({ glb: new Uint8Array(4), marks: new Uint8Array(1), distances: new Float32Array(1), deleted: [] });
    },
    meshPano: async () => ok({ index: 0, depthSource: null, mask: { state: 'ok' }, depthEstimate: { state: 'notPlanned' } }),
    meshPanoDepth: async () => ok(undefined),
    meshPoints: async () => ok(undefined),
    meshComparePano: async (r) => {
      log.push(`compare ${(r as { tile?: string }).tile} ${r.imageId}`);
      return ok({ faces: [{ face: 0, status: 'ok', items: [{ id: '00000000-0000-4000-8000-00000000aaaa', box: [0, 0, 1000, 1000], text: 'x' }] }] });
    },
  };
  return { ...base, ...over };
}

/** 偽の MeshRun。start で目標と options を控え、script が終わり方を決める(既定は buildPort を boxPoints 2,000 で呼ぶ)。 */
class FakeMeshRun implements TiledMeshRunPort {
  target: MeshRunTarget | null = null;
  cancelled = 0;
  readonly options: MeshRunOptions;
  readonly bridge: MeshRunBridge;
  readonly #script: (run: FakeMeshRun) => Promise<MeshRunOutcome>;
  constructor(bridge: MeshRunBridge, options: MeshRunOptions, script: (run: FakeMeshRun) => Promise<MeshRunOutcome>) {
    this.bridge = bridge;
    this.options = options;
    this.#script = script;
  }
  start(target: MeshRunTarget): Promise<MeshRunOutcome> {
    this.target = target;
    return this.#script(this);
  }
  cancel(): Promise<void> {
    this.cancelled++;
    return Promise.resolve();
  }
  progress(): MeshRunProgress {
    return { stage: 'read', ratio: 0, readPoints: 0, preparedPanoramas: 0, skippedPanoramas: 0, representatives: 0, pointed: 0, startedAt: 0 };
  }
}

const submit = (boxPoints = 2000) => async (run: FakeMeshRun): Promise<MeshRunOutcome> => {
  const r = await run.options.buildPort!({ runId: run.target!.runId, representatives: 10, chunks: 1, rangePoints: 5000, boxPoints });
  return r.ok ? { kind: 'submitted', readPoints: 0 } : { kind: 'failed', error: r.error };
};

function setup(opts: {
  nexts: Parameters<typeof makeBridge>[1];
  bridge?: Partial<TiledRunBridge>;
  points?: number;
  planNodes?: TiledRunDeps['planNodes'];
  script?: (run: FakeMeshRun) => Promise<MeshRunOutcome>;
  pointing?: boolean;
  overlapJudge?: TiledRunDeps['overlapJudge'];
}) {
  const log: Log = [];
  const runs: FakeMeshRun[] = [];
  const bridge = makeBridge(log, opts.nexts, opts.bridge);
  const deps: TiledRunDeps = {
    bridge,
    planNodes:
      opts.planNodes ??
      (async () => [{ source: 0, name: 'r', plan: { points: opts.points ?? 1000 } as PlannedNode['plan'], fraction: 1 }]),
    createMeshRun: (b, o) => {
      const r = new FakeMeshRun(b, o, opts.script ?? submit());
      runs.push(r);
      return r;
    },
    newRequestId: () => '00000000-0000-4000-8000-00000000ffff',
    depthPointsMax: () => 1000,
    ...(opts.overlapJudge === undefined ? {} : { overlapJudge: opts.overlapJudge }),
    ...(opts.pointing === true
      ? { renderTileFaces: async (tile: string) => (log.push(`render ${tile}`), { faces: [new Uint8Array(3)], ids: [new Uint32Array(1008 * 1008).fill(1)] }) }
      : {}),
  };
  return { log, runs, run: new TiledRun(deps), bridge };
}

const changed = (tiles: { name: string; state: 'done' | 'failed' | 'skipped' | 'wait'; reason?: 'redoFailed' }[], state: MeshTiledChanged['state'] = 'running'): MeshTiledChanged =>
  ({ workId: RUN, state, tiles: tiles.map((t) => ({ ...t, gen: 1 })), stats: {}, running: [], remainingSec: null, concurrency: { n: 1 } }) as unknown as MeshTiledChanged;

describe('UT-2520 計画では範囲の広げた箱で階層を読み、行優先の列 × 行の長さの見積もりで mesh-tiled:plan を呼ぶ', () => {
  const input = { handle: 1, request: { kind: 'floor', floorId: 'f1' } as const, frame: { center: [0, 0, 0] as Vec3, yaw: 0 }, size: [25, 15, 3] as Vec3, sources: [SOURCE], datasets: [7], conditions: DEFAULT_MESH_CONDITIONS, tiled: DEFAULT_TILED_CONDITIONS };
  it('階層の段階の箱が R の [−13.5, 13.5] × [−8.5, 8.5] × [−1, 4] で、estimates が A1・B1・C1・A2・B2・C2 の順の 6 件', async () => {
    expect(hierarchyBox([25, 15, 3], 1)).toEqual({ min: [-13.5, -8.5, -1], max: [13.5, 8.5, 4] });
    let filter: NodeFilter | null = null;
    const box = (min: Vec3, max: Vec3): Box3 => ({ min, max });
    let sent: number[] = [];
    const { run } = setup({
      nexts: [],
      planNodes: async (_s, f) => {
        filter = f;
        // C2 の芯の中のノード(根を 2 度分けた名前で場所を決める: r → 子 7 → 子 6 は x・y の上半分)。
        return [{ source: 0, name: 'r76', plan: { points: 800 } as PlannedNode['plan'], fraction: 1 }];
      },
      bridge: {
        meshTiledPlan: async (r) => {
          sent = r.estimates.map((e) => e.core);
          return ok({ planId: RUN } as unknown as MeshTiledPlanned);
        },
      },
    });
    const out = await run.plan(input);
    expect(out.kind).toBe('planned');
    const f = filter as unknown as NodeFilter;
    expect(f(box([13.4, 0, 0], [13.45, 1, 1]), 0)).not.toBeNull();
    expect(f(box([13.55, 0, 0], [13.6, 1, 1]), 0)).toBeNull();
    expect(f(box([0, 8.55, 0], [1, 8.6, 1]), 0)).toBeNull();
    expect(f(box([0, 0, -1.2], [1, 1, -1.05]), 0)).toBeNull();
    expect(f(box([0, 0, 3.9], [1, 1, 3.95]), 0)).not.toBeNull();
    expect(f(box([0, 0, 4.05], [1, 1, 4.1]), 0)).toBeNull();
    // r76 は x [10, 20]・y [10, 20]・z [−5, 0](子 7 の 111 → 子 6 の 110)。C2 の芯(x [7.5, 12.5]・y [2.5, 7.5])とは y で交わらない。
    expect(sent).toHaveLength(6);
  });
  it('見積もりの列は行優先で、C2 の芯の中のノードは 6 件目にだけ数える', async () => {
    let sent: { range: number; core: number }[] = [];
    const { run } = setup({
      nexts: [],
      planNodes: async () => [{ source: 0, name: 'r', plan: { points: 4000 } as PlannedNode['plan'], fraction: 1 }],
      bridge: {
        meshTiledPlan: async (r) => {
          sent = [...r.estimates];
          return ok({ planId: RUN } as unknown as MeshTiledPlanned);
        },
      },
    });
    // 根の箱を C2 の芯の中の小さな箱にした源。
    const src = { ...SOURCE, rootBox: { min: [9, 4, 0], max: [11, 6, 2] } } as unknown as FullResSource;
    await run.plan({ ...input, sources: [src] });
    expect(sent.map((e) => e.core)).toEqual([0, 0, 0, 0, 0, 4000]);
  });
  it('階層の読み込みの途中で取りやめると plan を呼ばない', async () => {
    const hold = deferred<PlannedNode[]>();
    const { run, log } = setup({ nexts: [], planNodes: () => hold.promise });
    const p = run.plan(input);
    await run.cancel();
    hold.resolve([]);
    expect((await p).kind).toBe('cancelled');
    expect(log.filter((l) => l.startsWith('plan'))).toEqual([]);
  });
  it('タイルの数が上限を超える計画は見積もりを空で送り、階層の読み込みの失敗は失敗で返す', async () => {
    const a = setup({ nexts: [] });
    await a.run.plan({ ...input, size: [500, 500, 3] });
    expect(a.log).toEqual(['plan 0']);
    const b = setup({ nexts: [], planNodes: async () => Promise.reject(new ReadFailure({ ok: false, reason: 'read', error: { kind: 'network' } })) });
    expect(await b.run.plan(input)).toEqual({ kind: 'failed', error: { kind: 'mesh', reason: 'cloudUnreadable', cause: 'network' } });
    const c = setup({ nexts: [], planNodes: async () => Promise.reject(new Error('x')) });
    expect(await c.run.plan(input)).toEqual({ kind: 'failed', error: { kind: 'mesh', reason: 'cloudUnreadable', cause: 'invalid' } });
  });
});

describe('UT-2522 タイルごとに MeshRun へ R のフレーム・芯の箱・広げた範囲・ボクセルの原点 0・出力の原点 o_t を渡す', () => {
  it('目標がフレーム o = c・yaw、箱 = 芯、範囲 = 広げた範囲、ボクセルの原点 (0, 0, 0)、出力の原点 o_t、使うパノラマ p1・p2', async () => {
    const p1 = { imageId: 11, position: [101, 50, 3.5] as Vec3, depthReady: false };
    const p2 = { imageId: 12, position: [102, 50, 3.5] as Vec3, depthReady: true };
    const tile = nextTile('A1', 1, { panoramas: [p1, p2] });
    const { run, runs } = setup({ nexts: [tile] });
    expect(await run.start(RUN, [SOURCE])).toEqual({ kind: 'ended' });
    const t = runs[0]!.target!;
    expect(t.runId).toBe(tile.tileRunId);
    expect(t.frame).toEqual({ origin: C, yaw: 0.3 });
    expect(t.box).toEqual({ center: [-7.5, -2.5, 1.5], half: [5, 5, 1.5] });
    expect(t.range).toEqual({ center: [-7.5, -2.5, 1.5], half: [6, 6, 2.5] });
    expect(t.voxel).toEqual({ size: 0.02, origin: [0, 0, 0], outputOrigin: [-7.5, -2.5, 1.5] });
    expect(t.panoramas).toEqual([p1, p2]);
    expect(t.plan.some((p) => p.stage === 'pointing')).toBe(false);
  });
  it('本物の MeshRun で、点群の奥行きを作るのは depthReady が偽の p1 だけ', async () => {
    const log: Log = [];
    const tile = nextTile('A1', 1, { panoramas: [{ imageId: 11, position: [101, 50, 3.5], depthReady: false }, { imageId: 12, position: [102, 50, 3.5], depthReady: true }] });
    const bridge = makeBridge(log, [tile], {
      meshPanoDepth: async (r) => (log.push(`depth ${r.index}`), ok(undefined)),
    });
    let index = 0;
    bridge.meshPano = async () => ok({ index: index++, depthSource: null, mask: { state: 'ok' }, depthEstimate: { state: 'notPlanned' } });
    const listeners = new Map<string, ((e: unknown) => void)[]>();
    const state = newMeshWorkerState();
    const worker = {
      postMessage: (m: unknown) => handleMeshMessage(state, m as MeshRequest, (r: MeshResponse) => queueMicrotask(() => listeners.get('message')?.forEach((l) => l({ data: r })))),
      addEventListener: (type: string, l: (e: unknown) => void) => void listeners.set(type, [...(listeners.get(type) ?? []), l]),
      terminate: () => undefined,
    } as unknown as MeshWorkerPort;
    const never = (): never => {
      throw new Error('使わない');
    };
    const run = new TiledRun({
      bridge,
      planNodes: async () => [],
      createMeshRun: (b, o) =>
        new MeshRun(
          {
            bridge: b,
            reader: { loadProxy: never, readNodeBytes: never, decode: never, retained: () => null, budget: { reserve: () => true, release: () => undefined }, sleep: async () => undefined },
            createWorker: () => worker,
            newRequestId: () => '00000000-0000-4000-8000-00000000ffff',
            createReader: () => ({ plan: async () => [], read: async () => 0 }),
          },
          o,
        ),
      newRequestId: () => '00000000-0000-4000-8000-00000000ffff',
      depthPointsMax: () => 1000,
    });
    expect(await run.start(RUN, [SOURCE])).toEqual({ kind: 'ended' });
    expect(log.filter((l) => l.startsWith('depth'))).toEqual(['depth 0']);
    // 箱の中に点が無いので飛ばした(tooFewPoints)。
    expect(log).toContain('abort 01 skipped tooFewPoints');
  });
});

describe('UT-2523 タイルの広げた範囲の見積もりが 5,000 万を超えれば tile-abort(failed・tooManyPoints)で次へ進む', () => {
  it('a. 50,000,000 は MeshRun を始める', async () => {
    const { run, runs } = setup({ nexts: [nextTile('A1', 1)], points: 50_000_000 });
    await run.start(RUN, [SOURCE]);
    expect(runs).toHaveLength(1);
  });
  it('b. 50,000,001 は MeshRun を始めずに tile-abort を送り、続けて next を呼ぶ', async () => {
    const { run, runs, log } = setup({ nexts: [nextTile('A1', 1)], points: 50_000_001 });
    await run.start(RUN, [SOURCE]);
    expect(runs).toHaveLength(0);
    expect(log).toEqual(['next', 'abort 01 failed tooManyPoints', 'next']);
  });
});

describe('UT-2524 buildPort は boxPoints が下限に満たなければ skipped、満たせば mesh-tiled:build を呼んで結果を待たずに次へ進む', () => {
  it('a. L − 1 は tile-abort(skipped, tooFewPoints)を送って next を呼ぶ', async () => {
    const { run, log } = setup({ nexts: [nextTile('A1', 1)], script: submit(999) });
    await run.start(RUN, [SOURCE]);
    expect(log).toEqual(['next', 'abort 01 skipped tooFewPoints', 'next']);
  });
  it('b. L は mesh-tiled:build を tileRunId と代表の点で呼び、その解決の後に結果を待たず next を呼ぶ', async () => {
    const hold = deferred<Result<{ accepted: true }>>();
    const { run, log } = setup({
      nexts: [nextTile('A1', 1)],
      script: submit(1000),
      bridge: {
        meshTiledBuild: (r) => {
          log.push(`build ${r.tileRunId.slice(-2)} ${r.representatives}`);
          return hold.promise;
        },
      },
    });
    const done = run.start(RUN, [SOURCE]);
    await flush();
    expect(log).toEqual(['next', 'build 01 10']);
    hold.resolve(ok({ accepted: true }));
    await done;
    expect(log).toEqual(['next', 'build 01 10', 'next']);
  });
});

describe('UT-2525 MeshRun の cloudUnreadable・voxelMemory は tile-abort(failed)にして次へ進む', () => {
  const failWith = (error: ResultError) => async (): Promise<MeshRunOutcome> => ({ kind: 'failed', error });
  it('a. cloudUnreadable(network)は種別 network を添える', async () => {
    const { run, log } = setup({ nexts: [nextTile('A1', 1)], script: failWith({ kind: 'mesh', reason: 'cloudUnreadable', cause: 'network' }) });
    await run.start(RUN, [SOURCE]);
    expect(log).toEqual(['next', 'abort 01 failed cloudUnreadable network', 'next']);
  });
  it('b. voxelMemory', async () => {
    const { run, log } = setup({ nexts: [nextTile('A1', 1)], script: failWith({ kind: 'mesh', reason: 'voxelMemory' }) });
    await run.start(RUN, [SOURCE]);
    expect(log).toEqual(['next', 'abort 01 failed voxelMemory', 'next']);
  });
});

describe('UT-2526 指摘を行う実行では done になったタイルを待ちに積み、1 つずつ段 0 の面で指摘して mesh-tiled:pointed を返す', () => {
  it('A1・B1 が続けて done になると、A1 の tile-glb → compare → pointed の後に B1 の同じ列が始まり、準備の next は止めない', async () => {
    const last = deferred<Result<MeshTiledNext>>();
    const p = { imageId: 21, position: [100, 50, 3.5] as Vec3, depthReady: false };
    const holdCompare = deferred<void>();
    const { run, log } = setup({
      nexts: [nextTile('A1', 1, { plan: PLAN_POINTING, panoramas: [p] }), nextTile('B1', 2, { plan: PLAN_POINTING, panoramas: [p] }), last],
      pointing: true,
      bridge: {
        meshComparePano: async (r) => {
          const tile = (r as { tile?: string }).tile;
          log.push(`compare ${tile} ${r.imageId}`);
          if (tile === 'A1') await holdCompare.promise;
          return ok({ faces: [{ face: 0, status: 'ok', items: [{ id: '00000000-0000-4000-8000-00000000aaaa', box: [0, 0, 1000, 1000], text: 'x' }] }] });
        },
      },
    });
    const done = run.start(RUN, [SOURCE]);
    await flush();
    run.onChanged(changed([{ name: 'A1', state: 'done' }]));
    run.onChanged(changed([{ name: 'B1', state: 'done' }]));
    await flush();
    expect(run.pointingQueue()).toEqual(['B1']);
    expect(log.filter((l) => !l.startsWith('build') && l !== 'next')).toEqual(['glb A1 0', 'render A1', 'compare A1 21']);
    // 準備の next は止めていない(3 回目の next が待っている)。
    expect(log.filter((l) => l === 'next')).toHaveLength(3);
    holdCompare.resolve();
    await flush();
    expect(log.filter((l) => !l.startsWith('build') && l !== 'next')).toEqual(['glb A1 0', 'render A1', 'compare A1 21', 'pointed A1 1', 'glb B1 0', 'render B1', 'compare B1 21', 'pointed B1 1']);
    last.resolve(ok({ end: true }));
    await flush();
    // 実行が終わる(done)まで解けない。
    let resolved = false;
    void done.then(() => (resolved = true));
    await flush();
    expect(resolved).toBe(false);
    run.onChanged(changed([], 'done'));
    expect(await done).toEqual({ kind: 'ended' });
  });
});

describe('UT-2527 取り消しは世代を進めて MeshRun を止め、指摘の待ちを捨てて mesh-tiled:cancel を送り、遅れた応答を捨てる', () => {
  it('A2 の準備中で指摘の待ちに A1・B1 がある状態で取り消し、遅れた next と tile-glb の値では MeshRun を始めず pointed を送らない', async () => {
    const holdRun = deferred<MeshRunOutcome>();
    const holdGlb = deferred<Result<MeshTiledTileGlb>>();
    const lateNext = deferred<Result<MeshTiledNext>>();
    const p = { imageId: 21, position: [100, 50, 3.5] as Vec3, depthReady: false };
    const tiles = [nextTile('A1', 1, { plan: PLAN_POINTING, panoramas: [p] }), nextTile('B1', 2, { plan: PLAN_POINTING, panoramas: [p] }), nextTile('A2', 3, { plan: PLAN_POINTING, panoramas: [p] })];
    let started = 0;
    const { run, log, runs } = setup({
      nexts: [...tiles, lateNext],
      pointing: true,
      script: async (r) => {
        started++;
        if (r.target!.runId === tileRunId(3)) return holdRun.promise;
        return submit()(r);
      },
      bridge: {
        meshTiledTileGlb: (r) => {
          log.push(`glb ${r.tile} ${r.level}`);
          return holdGlb.promise;
        },
      },
    });
    const done = run.start(RUN, [SOURCE]);
    await flush();
    run.onChanged(changed([{ name: 'A1', state: 'done' }, { name: 'B1', state: 'done' }]));
    await flush();
    expect(run.current()?.name).toBe('A2');
    await run.cancel();
    expect(runs[2]!.cancelled).toBe(1);
    expect(log.filter((l) => l === 'cancel')).toHaveLength(1);
    expect(run.pointingQueue()).toEqual([]);
    holdRun.resolve({ kind: 'cancelled' });
    holdGlb.resolve(ok({ glb: new Uint8Array(4), marks: new Uint8Array(1), distances: new Float32Array(1), deleted: [] }));
    lateNext.resolve(ok({ tile: nextTile('B2', 4) }));
    await flush();
    expect(await done).toEqual({ kind: 'cancelled' });
    expect(started).toBe(3);
    expect(log.filter((l) => l.startsWith('pointed') || l.startsWith('render'))).toEqual([]);
    // 2 回目の取り消しは同じ約束を返し、送らない。
    await run.cancel();
    expect(log.filter((l) => l === 'cancel')).toHaveLength(1);
    expect(run.current()).toBeNull();
  });
});

describe('UT-W1343 TiledRun の分岐', () => {
  it('next の aborted は終わり、invalidArgument は失敗で mesh-tiled:cancel を送り、どちらも MeshRun を残さない', async () => {
    const a = setup({ nexts: [err('aborted')] });
    expect(await a.run.start(RUN, [SOURCE])).toEqual({ kind: 'ended' });
    expect(a.run.current()).toBeNull();
    const b = setup({ nexts: [err('invalidArgument')] });
    expect(await b.run.start(RUN, [SOURCE])).toEqual({ kind: 'failed', error: { kind: 'invalidArgument' } });
    expect(b.log).toEqual(['next', 'cancel']);
  });
  it('build と tile-abort の失敗は実行を止める(aborted は終わり、他は失敗)', async () => {
    const a = setup({ nexts: [nextTile('A1', 1)], bridge: { meshTiledBuild: async () => err('aborted') } });
    expect(await a.run.start(RUN, [SOURCE])).toEqual({ kind: 'ended' });
    const b = setup({ nexts: [nextTile('A1', 1)], bridge: { meshTiledBuild: async () => err('mesh', { reason: 'busy' }) } });
    expect(await b.run.start(RUN, [SOURCE])).toEqual({ kind: 'failed', error: { kind: 'mesh', reason: 'busy' } });
    const c = setup({ nexts: [nextTile('A1', 1)], script: submit(10), bridge: { meshTiledTileAbort: async () => err('invalidArgument') } });
    expect(await c.run.start(RUN, [SOURCE])).toEqual({ kind: 'failed', error: { kind: 'invalidArgument' } });
    const d = setup({ nexts: [nextTile('A1', 1)], points: 60_000_000, bridge: { meshTiledTileAbort: async () => err('aborted') } });
    expect(await d.run.start(RUN, [SOURCE])).toEqual({ kind: 'ended' });
  });
  it('MeshRun の他の失敗は実行の失敗、復号の失敗と worker の例外はタイルの失敗、取り消しは何もしない', async () => {
    const a = setup({ nexts: [nextTile('A1', 1)], script: async () => ({ kind: 'failed', error: { kind: 'server', status: 500 } }) });
    expect(await a.run.start(RUN, [SOURCE])).toEqual({ kind: 'failed', error: { kind: 'server', status: 500 } });
    const b = setup({ nexts: [nextTile('A1', 1)], script: async () => ({ kind: 'failed', error: { kind: 'invalid' } }) });
    await b.run.start(RUN, [SOURCE]);
    expect(b.log).toContain('abort 01 failed cloudUnreadable invalid');
    const c = setup({ nexts: [nextTile('A1', 1)], script: async () => ({ kind: 'failed', error: { kind: 'mesh', reason: 'memory' } }) });
    await c.run.start(RUN, [SOURCE]);
    expect(c.log).toContain('abort 01 failed voxelMemory');
    const d = setup({ nexts: [nextTile('A1', 1)], script: async () => ({ kind: 'failed', error: { kind: 'aborted' } }) });
    expect(await d.run.start(RUN, [SOURCE])).toEqual({ kind: 'ended' });
    const e = setup({ nexts: [nextTile('A1', 1)], script: async () => ({ kind: 'failed', error: { kind: 'mesh', reason: 'cloudUnreadable' } }) });
    await e.run.start(RUN, [SOURCE]);
    expect(e.log).toContain('abort 01 failed cloudUnreadable');
  });
  it('タイルの階層の読み込みの失敗は tile-abort(failed・cloudUnreadable と種別)', async () => {
    const a = setup({ nexts: [nextTile('A1', 1)], planNodes: async () => Promise.reject(new ReadFailure({ ok: false, reason: 'read', error: { kind: 'forbidden' } })) });
    await a.run.start(RUN, [SOURCE]);
    expect(a.log).toEqual(['next', 'abort 01 failed cloudUnreadable forbidden', 'next']);
  });
  it('指摘なしの実行は changed を見ずに準備の終わりで終わり、paused の changed と別の作業 ID は捨てる', async () => {
    const a = setup({ nexts: [nextTile('A1', 1)] });
    a.run.onChanged(changed([{ name: 'A1', state: 'done' }], 'paused'));
    expect(await a.run.start(RUN, [SOURCE])).toEqual({ kind: 'ended' });
    a.run.onChanged(changed([{ name: 'A1', state: 'done' }]));
    expect(a.log.filter((l) => l.startsWith('glb'))).toEqual([]);
    const b = setup({ nexts: [nextTile('A1', 1, { plan: PLAN_POINTING })], pointing: true });
    const done = b.run.start(RUN, [SOURCE]);
    await flush();
    b.run.onChanged({ ...changed([{ name: 'A1', state: 'done' }]), workId: '00000000-0000-4000-8000-0000000000ee' });
    // やり直しの失敗で前の世代を残した done・知らないタイル・済んでいないタイルは指摘しない。
    b.run.onChanged(changed([{ name: 'A1', state: 'done', reason: 'redoFailed' }, { name: 'C2', state: 'done' }, { name: 'A1', state: 'failed' }]));
    b.run.onChanged(changed([], 'paused'));
    expect(await done).toEqual({ kind: 'ended' });
    expect(b.log.filter((l) => l.startsWith('glb'))).toEqual([]);
  });
  it('指摘の tile-glb の失敗はそのタイルを飛ばし、compare の失敗はそのパノラマを飛ばし、gpuMemory はそれまでの指摘を返して以後の指摘を行わない', async () => {
    const p = (id: number) => ({ imageId: id, position: [100, 50, 3.5] as Vec3, depthReady: false });
    const plan = { plan: PLAN_POINTING };
    const tiles = [nextTile('A1', 1, { ...plan, panoramas: [p(1)] }), nextTile('B1', 2, { ...plan, panoramas: [p(2), p(3)] }), nextTile('C1', 3, { ...plan, panoramas: [p(4)] })];
    const { run, log } = setup({
      nexts: tiles,
      pointing: true,
      bridge: {
        meshTiledTileGlb: async (r) => (log.push(`glb ${r.tile}`), r.tile === 'A1' ? err('notFound') : ok({ glb: new Uint8Array(4) })),
        meshComparePano: async (r) => {
          log.push(`compare ${r.imageId}`);
          if (r.imageId === 2) return err('mesh', { reason: 'faceTimeout' });
          if (r.imageId === 3) return ok({ faces: [{ face: 5, status: 'ok', items: [] }, { face: 0, status: 'ok', items: [] }] });
          return err('mesh', { reason: 'gpuMemory' });
        },
      },
    });
    const done = run.start(RUN, [SOURCE]);
    await flush();
    run.onChanged(changed([{ name: 'A1', state: 'done' }, { name: 'B1', state: 'done' }, { name: 'C1', state: 'done' }]));
    await flush();
    run.onChanged(changed([], 'done'));
    expect(await done).toEqual({ kind: 'ended' });
    expect(log.filter((l) => /^(glb|compare|pointed)/.test(l))).toEqual(['glb A1', 'glb B1', 'compare 2', 'compare 3', 'pointed B1 0', 'glb C1', 'compare 4', 'pointed C1 0']);
  });
  it('compare の aborted はそのタイルの指摘をやめる', async () => {
    const p = { imageId: 1, position: [100, 50, 3.5] as Vec3, depthReady: false };
    const { run, log } = setup({ nexts: [nextTile('A1', 1, { plan: PLAN_POINTING, panoramas: [p] })], pointing: true, bridge: { meshComparePano: async () => err('aborted') } });
    const done = run.start(RUN, [SOURCE]);
    await flush();
    run.onChanged(changed([{ name: 'A1', state: 'done' }], 'done'));
    expect(await done).toEqual({ kind: 'ended' });
    expect(log.filter((l) => l.startsWith('pointed'))).toEqual([]);
  });
  it('MeshRun の口の差し替えは mesh:build を使わず mesh:cancel を握り潰し、他は bridge へ渡す', async () => {
    const { run, runs, log } = setup({ nexts: [nextTile('A1', 1)], bridge: { meshPoints: async () => (log.push('points'), ok(undefined)), meshPanoDepth: async () => (log.push('pdepth'), ok(undefined)) } });
    await run.start(RUN, [SOURCE]);
    const b = runs[0]!.bridge;
    expect(await b.meshBuild({ runId: RUN, representatives: 0, chunks: 0, rangePoints: 0, boxPoints: 0 })).toEqual(err('invalidArgument'));
    expect(await b.meshCancel(RUN)).toEqual(ok(undefined));
    await b.meshPoints({ runId: RUN, seq: 0, count: 1, positions: new Uint8Array(12), colors: new Uint8Array(3) });
    await b.meshPanoDepth({ runId: RUN, index: 0, depth: new Float32Array(0), count: new Uint8Array(0) });
    expect((await b.meshPano({ runId: RUN, imageId: 1, requestId: RUN })).ok).toBe(true);
    expect((await b.meshComparePano({ runId: RUN, imageId: 1, faces: [], requestId: RUN })).ok).toBe(true);
    expect(log).toContain('points');
    expect(log).toContain('pdepth');
    expect(run.current()).toBeNull();
  });
  it('取り消しは準備の前でも mesh-tiled:cancel を送らずに解け、実行の途中なら current が MeshRun の進みを返す', async () => {
    const idle = setup({ nexts: [] });
    await idle.run.cancel();
    expect(idle.log).toEqual([]);
    const hold = deferred<MeshRunOutcome>();
    const busy = setup({ nexts: [nextTile('A1', 1)], script: () => hold.promise });
    void busy.run.start(RUN, [SOURCE]);
    await flush();
    expect(busy.run.current()?.progress.stage).toBe('read');
    hold.resolve({ kind: 'submitted', readPoints: 0 });
  });
});

describe('UT-9935 タイル化メッシュは重なりの判定を実行の初めに 1 回だけ取り、全タイルの MeshRun へ同じ判定を渡す', () => {
  it('2 タイルでも判定の口は 1 回だけ呼ばれ、どのタイルの options も最初に取った判定(別の物を取り直さない)', async () => {
    let calls = 0;
    const first = { generation: 1 } as unknown as OverlapJudge;
    const { run, runs } = setup({ nexts: [nextTile('A1', 1), nextTile('B1', 2)], overlapJudge: () => (++calls === 1 ? first : null) });
    expect(await run.start(RUN, [SOURCE])).toEqual({ kind: 'ended' });
    expect(runs).toHaveLength(2);
    expect(calls).toBe(1);
    for (const r of runs) expect(r.options.overlapJudge).toBe(first);
  });
  it('判定の口が無い・null のときは null を渡す(MeshRun は判定の口を呼び直さない)', async () => {
    const { run, runs } = setup({ nexts: [nextTile('A1', 1)] });
    await run.start(RUN, [SOURCE]);
    expect(runs[0]!.options.overlapJudge).toBeNull();
  });
});
