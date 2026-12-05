// bim-run.ts の BimRun(詳細設計 §18.5.2)。読み取りは FullResReader の plan・read の形を真似た偽物(createReader で差し込む)、
// worker は postMessage を控えて試験が塊・done・error を返す偽物、bridge は BimBridge・AiBridge の型から Pick した偽物。
import { describe, expect, it, vi } from 'vitest';
import type { BimCommitted, BimFitted, BimPrepared } from '../../../src/shared/bim-api.ts';
import type { AffineMatrix12 } from '../../../src/shared/bridge-api.ts';
import { encodeLabelPoints, type LabelPoints, type LabelZip } from '../../../src/shared/label-codec.ts';
import { type Result, type ResultError, err, ok } from '../../../src/shared/result.ts';
import type { BimWorkerReply, BimWorkerRequest } from '../../../src/renderer/bim/bim-protocol.ts';
import {
  BIM_READ_BUDGET_BYTES,
  BIM_WORKER_GRACE_MS,
  BimRun,
  type BimReaderFactory,
  type BimRunBridge,
  type BimRunInput,
  type BimRunReaderDeps,
  type BimWorkerPort,
} from '../../../src/renderer/bim/bim-run.ts';
import { type FullResOptions, type FullResSource, type PlannedNode, ReadFailure } from '../../../src/renderer/volume/full-res-reader.ts';
import { planOverlapGrid } from '../../../src/shared/overlap-grid.ts';
import type { WinnerTable } from '../../../src/shared/overlap-table.ts';
import type { OverlapJudge } from '../../../src/renderer/view/cloud-overlap.ts';

const IDENTITY: AffineMatrix12 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
const RUN_ID = '00000000-0000-4000-8000-000000000001';
const REQ_ID = '00000000-0000-4000-8000-0000000000aa';
const SOURCES = [{ id: 7, matrix: IDENTITY } as unknown as FullResSource, { id: 9, matrix: IDENTITY } as unknown as FullResSource];
const INPUT: BimRunInput = {
  handle: 1,
  range: { kind: 'crop', box: { center: [10, 20, 1], size: [4, 4, 2], yaw: 0 } },
  labels: [],
  sources: SOURCES,
};

const flush = async (n = 30): Promise<void> => {
  for (let i = 0; i < n; i++) await Promise.resolve();
  await new Promise<void>((r) => setTimeout(r, 0));
  for (let i = 0; i < n; i++) await Promise.resolve();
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

class FakeWorker implements BimWorkerPort {
  readonly sent: BimWorkerRequest[] = [];
  terminated = 0;
  readonly #listeners = new Map<string, ((e: unknown) => void)[]>();
  /** 受けた通への答え(既定は node に ack だけ、finish に done 0)。 */
  script: (m: BimWorkerRequest, post: (r: BimWorkerReply) => void) => void = (m, post) => {
    if (m.type === 'node') post({ type: 'ack', generation: m.generation, nodes: 1, points: m.points });
    if (m.type === 'finish') post({ type: 'done', generation: m.generation, chunks: 0, points: 0 });
  };

  postMessage(message: unknown): void {
    const m = message as BimWorkerRequest;
    this.sent.push(m);
    this.script(m, (r) => void queueMicrotask(() => this.emit('message', { data: r })));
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

const chunk = (generation: number, seq: number, count: number): BimWorkerReply => ({ type: 'chunk', generation, seq, count, bytes: new Uint8Array(count * 13) });

// ---- 偽の読み取り ----

interface FakeNode {
  readonly source: number;
  readonly name: string;
  readonly points: number;
  readonly fraction: number;
}

function readerFactory(nodes: readonly FakeNode[], log: { options: FullResOptions[]; reads: number; failRead?: ResultError; holdRead?: Promise<void>; xs?: readonly number[] }): BimReaderFactory {
  return (_sources, _filter, deps, signal, options) => {
    log.options.push(options);
    return {
      plan: async () => nodes.map((n) => ({ source: n.source, name: n.name, plan: { kind: 'read', points: n.points } as PlannedNode['plan'], fraction: n.fraction })),
      read: async (planned) => {
        let sent = 0;
        for (const [i, p] of planned.entries()) {
          log.reads++;
          if (log.holdRead !== undefined) await log.holdRead;
          if (signal.aborted) throw new ReadFailure({ ok: false, reason: 'aborted' });
          if (log.failRead !== undefined) throw new ReadFailure({ ok: false, reason: 'read', error: log.failRead });
          // xs があれば x だけを並べた点(y・z は 0)を渡す(重なりの整理の試験。UT-9875)。
          const positions = log.xs === undefined ? new Float32Array(6) : new Float32Array(log.xs.flatMap((x) => [x, 0, 0]));
          const ok = await deps.sink({ node: i, dataset: p.source, name: p.name, nodeMin: [0, 0, 0], points: positions.length / 3, positions, indices: null });
          if (!ok) throw new ReadFailure({ ok: false, reason: 'aborted' });
          sent += positions.length / 3;
        }
        return sent;
      },
    };
  };
}

const readerDeps: BimRunReaderDeps = {
  loadProxy: vi.fn(async () => err('notFound')) as unknown as BimRunReaderDeps['loadProxy'],
  readNodeBytes: async () => ok({ bytes: new Uint8Array(0), mask: null }),
  decode: async () => err('invalid'),
  retained: () => null,
  budget: { reserve: () => true, release: () => undefined },
  sleep: async () => undefined,
};

// ---- 偽の bridge ----

type Call = { readonly name: string; readonly arg: unknown };
const PREPARED: BimPrepared = { runId: RUN_ID, origin: [10, 20, 1] };
const FITTED: BimFitted = { stats: { members: 3 } };
const COMMITTED: BimCommitted = { version: 'v2', added: 3, replaced: 0, skipped: 0 };

function makeBridge(over: Partial<{ [K in keyof BimRunBridge]: BimRunBridge[K] }> = {}) {
  const calls: Call[] = [];
  const rec = <K extends keyof BimRunBridge>(name: K, impl: BimRunBridge[K]): BimRunBridge[K] =>
    ((...args: unknown[]) => {
      calls.push({ name, arg: args[0] });
      return (impl as (...a: unknown[]) => unknown)(...args);
    }) as unknown as BimRunBridge[K];
  const bridge: BimRunBridge = {
    bimPrepare: rec('bimPrepare', over.bimPrepare ?? (async () => ok(PREPARED))),
    bimPoints: rec('bimPoints', over.bimPoints ?? (async () => ok(undefined))),
    bimFit: rec('bimFit', over.bimFit ?? (async () => ok(FITTED))),
    bimObjectify: rec('bimObjectify', over.bimObjectify ?? (async () => ok(FITTED))),
    bimCommit: rec('bimCommit', over.bimCommit ?? (async () => ok(COMMITTED))),
    bimCancel: rec('bimCancel', over.bimCancel ?? (async () => ok(undefined))),
    bimDiscard: rec('bimDiscard', over.bimDiscard ?? (async () => ok(undefined))),
    labelsLoad: rec('labelsLoad', over.labelsLoad ?? (async () => err('notFound'))),
  };
  return { bridge, calls };
}

/** 展開しない偽の deflate-raw(試験の中で符号化と復号を往復させるだけ)。 */
const plainZip: LabelZip = { deflate: async (d) => d.slice(), inflate: async (d, max) => (d.length > max ? null : d.slice()) };

type Script = FakeWorker['script'];

function setup(
  nodes: readonly FakeNode[],
  over: { bridge?: Partial<{ [K in keyof BimRunBridge]: BimRunBridge[K] }>; input?: Partial<BimRunInput>; log?: Partial<{ failRead: ResultError; holdRead: Promise<void>; xs: readonly number[] }>; setTimer?: (fn: () => void, ms: number) => () => void; script?: Script; overlapJudge?: () => OverlapJudge | null } = {},
) {
  const { bridge, calls } = makeBridge(over.bridge);
  const workers: FakeWorker[] = [];
  const log: { options: FullResOptions[]; reads: number; failRead?: ResultError; holdRead?: Promise<void>; xs?: readonly number[] } = { options: [], reads: 0, ...over.log };
  const changed = vi.fn();
  const run = new BimRun(
    {
      bridge,
      reader: readerDeps,
      zip: plainZip,
      createWorker: () => {
        const w = new FakeWorker();
        if (over.script !== undefined) w.script = over.script;
        workers.push(w);
        calls.push({ name: 'createWorker', arg: null });
        return w;
      },
      newRequestId: () => REQ_ID,
      changed,
      createReader: readerFactory(nodes, log),
      ...(over.setTimer === undefined ? {} : { setTimer: over.setTimer }),
      ...(over.overlapJudge === undefined ? {} : { overlapJudge: over.overlapJudge }),
    },
    { ...INPUT, ...over.input },
  );
  const order = (): string[] => {
    const out: string[] = [];
    for (const c of calls) out.push(c.name);
    return out;
  };
  return { run, bridge, calls, workers, log, changed, order };
}

/** 最初の n 個の node にだけ ack を返し、後の node には答えない(処理中の worker)。 */
const ackFirst = (n: number): Script => {
  let seen = 0;
  return (m, post) => {
    if (m.type === 'node' && seen++ < n) post({ type: 'ack', generation: m.generation, nodes: 1, points: m.points });
  };
};

const names = (n: number): FakeNode[] => Array.from({ length: n }, (_, i) => ({ source: 0, name: `r${i}`, points: 100_000, fraction: 1 }));

describe('UT-2294 BimRun は見積もり → prepare → begin → node → points → finish → fit → commit の順に進む', () => {
  it('UT-2294 見積もりは点数 × 割合の和で、呼びの順と終わりの terminate', async () => {
    const nodes: FakeNode[] = [
      { source: 0, name: 'r0', points: 100_000, fraction: 1 },
      { source: 0, name: 'r1', points: 100_000, fraction: 0.5 },
      { source: 0, name: 'r2', points: 100_000, fraction: 0.25 },
    ];
    let chunks = 0;
    // 最初のノードで 1 塊、finish で残りの 1 塊を返す。
    const t = setup(nodes, {
      script: (m, post) => {
        if (m.type === 'node') {
          if (chunks === 0) post(chunk(m.generation, chunks++, 2_000_000));
          post({ type: 'ack', generation: m.generation, nodes: 1, points: 2 });
        }
        if (m.type === 'finish') {
          post(chunk(m.generation, chunks++, 1_000));
          post({ type: 'done', generation: m.generation, chunks: 2, points: 2_001_000 });
        }
      },
    });
    const r = await t.run.start();
    const w = t.workers[0]!;
    expect(r.kind).toBe('committed');
    const prepare = t.calls.find((c) => c.name === 'bimPrepare')!.arg as { kind: string; estimate: number };
    expect(prepare.kind).toBe('fit');
    expect(prepare.estimate).toBe(175_000);
    expect(t.log.options[0]!.budgetBytes).toBe(BIM_READ_BUDGET_BYTES);
    const sent = w.sent.map((m) => m.type);
    expect(sent).toEqual(['begin', 'node', 'node', 'node', 'finish']);
    const begin = w.sent[0] as Extract<BimWorkerRequest, { type: 'begin' }>;
    expect(begin.format).toBe(1);
    expect(begin.origin).toEqual([10, 20, 1]);
    expect(begin.range.center).toEqual([0, 0, 0]);
    const seqs = t.calls.filter((c) => c.name === 'bimPoints').map((c) => (c.arg as { seq: number }).seq);
    expect(seqs).toEqual([0, 1]);
    expect(t.order()).toEqual(['bimPrepare', 'createWorker', 'bimPoints', 'bimPoints', 'bimFit', 'bimCommit']);
    expect(w.terminated).toBeGreaterThanOrEqual(1);
    // bim.service へ読み直しを知らせる(changed と committed の結果)。
    expect(t.changed).toHaveBeenCalled();
    expect(r.kind === 'committed' && r.committed.version).toBe('v2');
    expect(t.run.state()).toBe('done');
  });

  it('UT-2294 部材が 0 は commit を送らず empty(bim:discard で結果を捨てる)', async () => {
    const t = setup(names(1), { bridge: { bimFit: async () => ok({ stats: { members: 0 } }) } });
    const r = await t.run.start();
    expect(r.kind).toBe('empty');
    expect(t.order()).not.toContain('bimCommit');
    expect(t.order()).toContain('bimDiscard');
  });
});

describe('UT-2295 送り途中の塊は 2 つまでで、2 つあるうちは worker へ node を送らない', () => {
  it('UT-2295 未解決の bim:points が 2 つで node が止まり、1 つ解くと 1 つ送る', async () => {
    const pending: Deferred<Result<void>>[] = [];
    let live = 0;
    let maxLive = 0;
    let seq = 0;
    const t = setup(names(5), {
      script: (m, post) => {
        if (m.type === 'node') {
          post(chunk(m.generation, seq++, 10));
          post({ type: 'ack', generation: m.generation, nodes: 1, points: 2 });
        }
        if (m.type === 'finish') post({ type: 'done', generation: m.generation, chunks: seq, points: seq * 10 });
      },
      bridge: {
        bimPoints: () => {
          const d = deferred<Result<void>>();
          pending.push(d);
          live++;
          maxLive = Math.max(maxLive, live);
          return d.promise.then((v) => (live--, v));
        },
      },
    });
    const outcome = t.run.start();
    await flush();
    const w = t.workers[0]!;
    const nodeCount = (): number => w.sent.filter((m) => m.type === 'node').length;
    expect(pending.length).toBe(2);
    expect(nodeCount()).toBe(2);
    await flush();
    expect(nodeCount()).toBe(2);
    pending[0]!.resolve(ok(undefined));
    await flush();
    expect(nodeCount()).toBe(3);
    for (let i = 0; i < 20; i++) {
      for (const p of pending) p.resolve(ok(undefined));
      await flush();
    }
    const r = await outcome;
    expect(r.kind).toBe('committed');
    expect(maxLive).toBeLessThanOrEqual(2);
  });
});

describe('UT-2296 prepare の拒否は理由を出して終わり、worker を作らない', () => {
  it.each([
    ['a busy(持ち主 mesh)', { kind: 'bim', reason: 'busy', owner: 'mesh' } as ResultError],
    ['b tooManyPoints', { kind: 'bim', reason: 'tooManyPoints' } as ResultError],
  ])('UT-2296 %s', async (_, error) => {
    const t = setup(names(2), { bridge: { bimPrepare: async () => ({ ok: false, error }) } });
    const r = await t.run.start();
    expect(r).toEqual({ kind: 'failed', error, retry: false });
    expect(t.workers.length).toBe(0);
    expect(t.log.reads).toBe(0);
  });
});

describe('UT-2297 取り消しは世代を進め、読み込みを止め、worker を 2 秒の猶予で終わらせ、bim:cancel を送る', () => {
  function timers() {
    vi.useFakeTimers();
    return (fn: () => void, ms: number) => {
      const id = setTimeout(fn, ms);
      return () => clearTimeout(id);
    };
  }

  it('UT-2297 a 読み込みの途中で取り消し、worker が 1 秒で終わる', async () => {
    const setTimer = timers();
    try {
      const t = setup(names(3), { setTimer, script: ackFirst(1) });
      const outcome = t.run.start();
      await vi.advanceTimersByTimeAsync(0);
      const w = t.workers[0]!;
      expect(w.sent.filter((m) => m.type === 'node').length).toBe(2);
      let cancelled = false;
      const c = t.run.cancel().then(() => (cancelled = true));
      expect(t.calls.filter((x) => x.name === 'bimCancel').length).toBe(1);
      await vi.advanceTimersByTimeAsync(1000);
      w.emit('message', { data: { type: 'ack', generation: w.sent[0]!.generation, nodes: 1, points: 0 } });
      await vi.advanceTimersByTimeAsync(0);
      expect(w.terminated).toBe(1);
      await c;
      expect(cancelled).toBe(true);
      expect((await outcome).kind).toBe('cancelled');
      expect(t.run.state()).toBe('cancelled');
      expect(t.calls.filter((x) => x.name === 'bimCancel').length).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('UT-2297 b worker が終わらなければ 2 秒で terminate してから待機へ戻る', async () => {
    const setTimer = timers();
    try {
      const t = setup(names(3), { setTimer, script: ackFirst(1) });
      const outcome = t.run.start();
      await vi.advanceTimersByTimeAsync(0);
      const w = t.workers[0]!;
      const c = t.run.cancel();
      await vi.advanceTimersByTimeAsync(BIM_WORKER_GRACE_MS - 1);
      expect(w.terminated).toBe(0);
      expect(t.run.state()).toBe('cancelling');
      await vi.advanceTimersByTimeAsync(1);
      expect(w.terminated).toBe(1);
      await c;
      expect((await outcome).kind).toBe('cancelled');
      expect(t.calls.filter((x) => x.name === 'bimCancel').length).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('UT-2297 c bim:fit の途中で取り消すと遅れて届く結果を捨て、bim:commit を送らない', async () => {
    const fit = deferred<Result<BimFitted>>();
    const t = setup(names(1), { bridge: { bimFit: () => fit.promise } });
    const outcome = t.run.start();
    await flush();
    expect(t.run.state()).toBe('fitting');
    await t.run.cancel();
    fit.resolve(ok(FITTED));
    expect((await outcome).kind).toBe('cancelled');
    expect(t.order()).not.toContain('bimCommit');
    expect(t.calls.filter((x) => x.name === 'bimCancel').length).toBe(1);
  });
});

describe('UT-2298 読み込みの失敗は bim:cancel を送ってから理由と「やり直す」、保存の失敗は「保存し直す」と「捨てる」', () => {
  it('UT-2298 a 読み取りが network で失敗し、やり直すと見積もりから始める', async () => {
    const t = setup(names(2), { log: { failRead: { kind: 'network' } } });
    const r = await t.run.start();
    expect(r).toEqual({ kind: 'failed', error: { kind: 'bim', reason: 'cloudUnreadable', cause: 'network' }, retry: true });
    expect(t.order()).toContain('bimCancel');
    expect(t.order().indexOf('bimCancel')).toBeGreaterThan(t.order().indexOf('bimPrepare'));
    delete t.log.failRead;
    const plans = t.log.options.length;
    const again = await t.run.start();
    expect(again.kind).toBe('committed');
    expect(t.log.options.length).toBe(plans + 1);
    expect(t.calls.filter((c) => c.name === 'bimPrepare').length).toBe(2);
  });

  it('UT-2298 b bim:commit が保存先の種別で失敗し、保存し直すと 2 回目で済む', async () => {
    let n = 0;
    const t = setup(names(1), { bridge: { bimCommit: async () => (n++ === 0 ? err('noSpace') : ok(COMMITTED)) } });
    const r = await t.run.start();
    expect(r).toEqual({ kind: 'saveFailed', error: { kind: 'noSpace' } });
    expect(t.run.state()).toBe('saveFailed');
    const again = await t.run.retrySave();
    expect(again.kind).toBe('committed');
    expect(t.calls.filter((c) => c.name === 'bimCommit').length).toBe(2);
  });

  it('UT-2298 c 保存の失敗の後で捨てると bim:discard を送る', async () => {
    const t = setup(names(1), { bridge: { bimCommit: async () => err('noSpace') } });
    await t.run.start();
    await t.run.discard();
    expect(t.calls.filter((c) => c.name === 'bimDiscard').map((c) => c.arg)).toEqual([RUN_ID]);
  });

  it('UT-2298 d worker が error イベントを出すと terminate して失敗', async () => {
    const t = setup(names(2), { script: ackFirst(1) });
    const outcome = t.run.start();
    await flush();
    const w = t.workers[0]!;
    w.emit('error', {});
    const r = await outcome;
    expect(r.kind).toBe('failed');
    expect(w.terminated).toBeGreaterThanOrEqual(1);
    expect(t.order()).toContain('bimCancel');
  });
});

describe('UT-2299 読み取りの進みは送った点 ÷ 見積もりを renderer で求め、全体は 3 : 4 : 3 の重み', () => {
  it('UT-2299 2,000,000 / 4,000,000 で読み取り 0.5・全体 0.15、segment 0.5 で全体 0.5', async () => {
    const fit = deferred<Result<BimFitted>>();
    const nodes: FakeNode[] = [{ source: 0, name: 'r0', points: 4_000_000, fraction: 1 }];
    const pointsDone = deferred<void>();
    const t = setup(nodes, {
      // finish で 2,000,000 点の塊を返し、その後 done。
      script: (m, post) => {
        if (m.type === 'node') post({ type: 'ack', generation: m.generation, nodes: 1, points: 2 });
        if (m.type === 'finish') {
          post(chunk(m.generation, 0, 2_000_000));
          post({ type: 'done', generation: m.generation, chunks: 1, points: 2_000_000 });
        }
      },
      bridge: {
        bimFit: () => fit.promise,
        bimPoints: async () => {
          pointsDone.resolve();
          return ok(undefined);
        },
      },
    });
    const outcome = t.run.start();
    await pointsDone.promise;
    await flush();
    // 送り終えた後は当てはめへ進むので、読み取りの値は送った直後の進みで読む。
    expect(t.run.progress().sentPoints).toBe(2_000_000);
    expect(t.run.progress().estimate).toBe(4_000_000);
    // 当てはめに入る前の読み取りの段の値は overallOf と同じ式。
    const { overallOf } = await import('../../../src/renderer/bim/bim-run.ts');
    expect(overallOf('read', 2_000_000 / 4_000_000)).toBeCloseTo(0.15, 12);
    expect(t.run.state()).toBe('fitting');
    t.run.onProgress({ runId: RUN_ID, stage: 'segment', ratio: 0.5 });
    expect(t.run.progress()).toMatchObject({ stage: 'segment', ratio: 0.5 });
    expect(t.run.progress().overall).toBeCloseTo(0.5, 12);
    // 違う runId の知らせは捨てる。
    t.run.onProgress({ runId: REQ_ID, stage: 'fit', ratio: 1 });
    expect(t.run.progress().stage).toBe('segment');
    expect(overallOf('fit', 1)).toBeCloseTo(0.85, 12);
    expect(overallOf('evidence', 1)).toBeCloseTo(1, 12);
    fit.resolve(ok(FITTED));
    await outcome;
  });

  it('UT-2299 読み取りの途中の進みは送った点 ÷ 見積もり', async () => {
    const hold = deferred<Result<void>>();
    const nodes: FakeNode[] = [
      { source: 0, name: 'r0', points: 2_000_000, fraction: 1 },
      { source: 0, name: 'r1', points: 2_000_000, fraction: 1 },
    ];
    let calls = 0;
    let seq = 0;
    const t = setup(nodes, {
      script: (m, post) => {
        if (m.type === 'node') {
          post(chunk(m.generation, seq++, 2_000_000));
          post({ type: 'ack', generation: m.generation, nodes: 1, points: 2 });
        }
        if (m.type === 'finish') post({ type: 'done', generation: m.generation, chunks: seq, points: seq * 2_000_000 });
      },
      bridge: { bimPoints: async () => (calls++ === 0 ? ok(undefined) : hold.promise) },
    });
    const outcome = t.run.start();
    await flush();
    expect(t.run.progress()).toMatchObject({ stage: 'read', ratio: 0.5 });
    expect(t.run.progress().overall).toBeCloseTo(0.15, 12);
    hold.resolve(ok(undefined));
    await outcome;
  });
});

describe('UT-2300 選んだラベルは labels:load と label-codec で復号し、ラベルの一覧の順にノードごとの番号の列にする', () => {
  it('UT-2300 node のラベルはラベルの一覧の順(窓が先)の種類と、ノードに当たる番号だけの昇順の列', async () => {
    const windowPoints: LabelPoints = [{ dataset: 7, nodes: [{ name: 'r0', indices: Uint32Array.from([1, 4]) }] }];
    const wallPoints: LabelPoints = [
      { dataset: 7, nodes: [{ name: 'r0', indices: Uint32Array.from([0, 2, 3]) }] },
      { dataset: 9, nodes: [{ name: 'r1', indices: Uint32Array.from([5]) }] },
    ];
    const files: Record<string, Uint8Array> = { win: await encodeLabelPoints(windowPoints, plainZip), wall: await encodeLabelPoints(wallPoints, plainZip) };
    const nodes: FakeNode[] = [
      { source: 0, name: 'r0', points: 10, fraction: 1 },
      { source: 1, name: 'r1', points: 10, fraction: 1 },
      { source: 0, name: 'r2', points: 10, fraction: 1 },
    ];
    const t = setup(nodes, {
      input: { labels: [{ labelId: 'win', kind: 7 }, { labelId: 'wall', kind: 1 }] },
      bridge: { labelsLoad: async (_h, id) => ok(files[id]!) },
    });
    await t.run.start();
    const w = t.workers[0]!;
    const sentNodes = w.sent.filter((m) => m.type === 'node') as Extract<BimWorkerRequest, { type: 'node' }>[];
    const asArrays = sentNodes.map((n) => n.labels.map((l) => ({ kind: l.kind, indices: [...l.indices] })));
    expect(asArrays).toEqual([
      [
        { kind: 7, indices: [1, 4] },
        { kind: 1, indices: [0, 2, 3] },
      ],
      [{ kind: 1, indices: [5] }],
      [],
    ]);
    // ラベルの一覧の順の表(当たらないラベルは空の列)。
    expect(t.run.labelsOf(9, 'r1').map((l) => [...l])).toEqual([[], [5]]);
    expect(t.run.labelsOf(7, 'r2').map((l) => [...l])).toEqual([[], []]);
    expect(sentNodes.map((n) => n.dataset)).toEqual([7, 9, 7]);
    expect(t.calls.filter((c) => c.name === 'labelsLoad').length).toBe(2);
  });
});

describe('UT-W1231 BimRun の段ごとの取り消しの分岐', () => {
  it('UT-W1231 a 見積もりの途中(runId がまだ無い)は bim:cancel を送らない', async () => {
    const plan = deferred<PlannedNode[]>();
    const { bridge, calls } = makeBridge();
    const run = new BimRun(
      {
        bridge,
        reader: readerDeps,
        zip: plainZip,
        createWorker: () => new FakeWorker(),
        newRequestId: () => REQ_ID,
        createReader: (_s, _f, _d, signal) => ({
          plan: () => {
            signal.addEventListener('abort', () => plan.resolve([]));
            return plan.promise;
          },
          read: async () => 0,
        }),
      },
      INPUT,
    );
    const outcome = run.start();
    await flush();
    await run.cancel();
    expect((await outcome).kind).toBe('cancelled');
    expect(calls.map((c) => c.name)).not.toContain('bimCancel');
    expect(calls.map((c) => c.name)).not.toContain('bimPrepare');
    expect(run.state()).toBe('cancelled');
  });

  it('UT-W1231 b finish の後の残りの塊の送りの途中は bim:cancel を送り、残りの塊と bim:fit を送らない', async () => {
    const pending: Deferred<Result<void>>[] = [];
    const t = setup(names(1), {
      script: (m, post) => {
        if (m.type === 'node') post({ type: 'ack', generation: m.generation, nodes: 1, points: 2 });
        if (m.type === 'finish') {
          for (let i = 0; i < 4; i++) post(chunk(m.generation, i, 10));
          post({ type: 'done', generation: m.generation, chunks: 4, points: 40 });
        }
      },
      bridge: {
        bimPoints: () => {
          const d = deferred<Result<void>>();
          pending.push(d);
          return d.promise;
        },
      },
    });
    const outcome = t.run.start();
    await flush();
    expect(pending.length).toBe(2);
    await t.run.cancel();
    for (const p of pending) p.resolve(ok(undefined));
    await flush();
    expect((await outcome).kind).toBe('cancelled');
    expect(t.calls.filter((c) => c.name === 'bimPoints').length).toBe(2);
    expect(t.order()).not.toContain('bimFit');
    expect(t.calls.filter((c) => c.name === 'bimCancel').length).toBe(1);
  });

  it('UT-W1231 c bim:commit の途中は取り消しを受けず commit の結果で終わる', async () => {
    const commit = deferred<Result<BimCommitted>>();
    const t = setup(names(1), { bridge: { bimCommit: () => commit.promise } });
    const outcome = t.run.start();
    await flush();
    expect(t.run.state()).toBe('saving');
    await t.run.cancel();
    commit.resolve(ok(COMMITTED));
    expect((await outcome).kind).toBe('committed');
    expect(t.order()).not.toContain('bimCancel');
  });
});

describe('UT-2700 BimRun(objects)は prepare → ラベルの読み込み → 形 2 の begin → node → points → finish → objectify → commit → load の順', () => {
  it('UT-2700 bim:prepare が labels 2 つを返し、worker が塊 2 つと done を返す', async () => {
    const files: Record<string, Uint8Array> = {
      L1: await encodeLabelPoints([{ dataset: 7, nodes: [{ name: 'r0', indices: Uint32Array.from([0]) }] }], plainZip),
      L2: await encodeLabelPoints([{ dataset: 7, nodes: [{ name: 'r0', indices: Uint32Array.from([0, 1]) }] }], plainZip),
    };
    let chunks = 0;
    const t = setup(names(2), {
      input: { job: { kind: 'objects' } },
      bridge: {
        // 表の順は番号の順に並べ直す(no 2 を先に返しても labels:load は no 1 から)。
        bimPrepare: async () => ok({ ...PREPARED, labels: [{ no: 2, labelId: 'L2', name: 'shelf' }, { no: 1, labelId: 'L1', name: 'cabinet' }] }),
        bimCommit: async () => ok({ version: 'v3', added: 2, replaced: 0, skipped: 0 }),
        labelsLoad: async (_h, id) => ok(files[id]!),
      },
      script: (m, post) => {
        if (m.type === 'node') {
          post({ type: 'chunk', generation: m.generation, seq: chunks++, count: 4, bytes: new Uint8Array(4 * 16) });
          post({ type: 'ack', generation: m.generation, nodes: 1, points: 2 });
        }
        if (m.type === 'finish') post({ type: 'done', generation: m.generation, chunks: 2, points: 8 });
      },
    });
    const r = await t.run.start();
    expect(r.kind).toBe('committed');
    const prepare = t.calls.find((c) => c.name === 'bimPrepare')!.arg as Record<string, unknown>;
    expect(prepare['kind']).toBe('objects');
    expect(Object.hasOwn(prepare, 'labels')).toBe(false);
    expect(t.calls.filter((c) => c.name === 'labelsLoad').map((c) => c.arg)).toEqual([1, 1]);
    expect(t.calls.filter((c) => c.name === 'labelsLoad').length).toBe(2);
    expect(t.order()).toEqual(['bimPrepare', 'labelsLoad', 'labelsLoad', 'createWorker', 'bimPoints', 'bimPoints', 'bimObjectify', 'bimCommit']);
    expect(t.order()).not.toContain('bimFit');
    const w = t.workers[0]!;
    expect(w.sent.map((m) => m.type)).toEqual(['begin', 'node', 'node', 'finish']);
    const begin = w.sent[0] as Extract<BimWorkerRequest, { type: 'begin' }>;
    expect(begin.format).toBe(2);
    // ノードのラベルは番号の小さいほうが先(no 1 の cabinet・no 2 の shelf)で、元の色を添える。
    const n0 = w.sent[1] as Extract<BimWorkerRequest, { type: 'node' }>;
    expect(n0.labels.map((l) => ({ kind: l.kind, indices: [...l.indices] }))).toEqual([
      { kind: 1, indices: [0] },
      { kind: 2, indices: [0, 1] },
    ]);
    expect(n0.colors).toBeInstanceOf(Uint8Array);
    expect(n0.colors!.length).toBe(n0.points * 3);
    // 読み取りは元の色を読む形で頼む。
    expect(t.log.options[0]!.colors).toBe(true);
    // 終わりに bim.service へ読み直しを知らせる。
    expect(t.changed).toHaveBeenCalled();
    expect(r.kind === 'committed' && r.committed.version).toBe('v3');
  });

  it('UT-2700 面張りの進みは bim:progress の done・total を持ち、全体の棒は 3 : 1 : 1 : 5', async () => {
    const gate = deferred<Result<BimFitted>>();
    const t = setup(names(1), { input: { job: { kind: 'objects' } }, bridge: { bimObjectify: () => gate.promise } });
    const p = t.run.start();
    await flush();
    expect(t.run.state()).toBe('fitting');
    t.run.onProgress({ runId: RUN_ID, stage: 'mesh', ratio: 0.5, done: 5, total: 10 });
    expect(t.run.progress()).toMatchObject({ stage: 'mesh', done: 5, total: 10, overall: 0.75 });
    t.run.onProgress({ runId: RUN_ID, stage: 'remove', ratio: 0.5 });
    expect(t.run.progress().overall).toBeCloseTo(0.35, 12);
    gate.resolve(ok(FITTED));
    await p;
  });
});

describe('UT-2701 BimRun(join・split)は objectReadBox を範囲の箱として読み、prepare に ids か id と plane を載せる', () => {
  const box = { center: [1, 2, 0.5] as [number, number, number], size: [1.2, 0.8, 1.0] as [number, number, number], yaw: 0 };
  const A = '40000000-0000-4000-8000-00000000000a';
  const B = '40000000-0000-4000-8000-00000000000b';

  it('UT-2701 a 対象 2 つの join は {kind: join, ids(チェックした順), box, estimate}', async () => {
    const t = setup(names(1), { input: { range: { kind: 'crop', box }, job: { kind: 'join', ids: [B, A] } }, bridge: { bimCommit: async () => ok({ version: 'v4', changed: [B] }) } });
    const r = await t.run.start();
    expect(r.kind).toBe('committed');
    expect(t.calls.find((c) => c.name === 'bimPrepare')!.arg).toEqual({ handle: 1, kind: 'join', ids: [B, A], box, estimate: 100_000 });
    const begin = t.workers[0]!.sent[0] as Extract<BimWorkerRequest, { type: 'begin' }>;
    expect(begin.range).toEqual({ center: [1 - 10, 2 - 20, 0.5 - 1], size: box.size, yaw: 0 });
    expect(t.order().slice(-2)).toEqual(['bimObjectify', 'bimCommit']);
  });

  it('UT-2701 b 対象 1 つと平面の split は {kind: split, id, plane: {point, normal}, box, estimate}', async () => {
    const plane = { point: [1, 2, 0.5] as [number, number, number], normal: [1, 0, 0] as [number, number, number] };
    const t = setup(names(1), { input: { range: { kind: 'crop', box }, job: { kind: 'split', id: A, plane } }, bridge: { bimCommit: async () => ok({ version: 'v5', changed: [A, B] }) } });
    await t.run.start();
    expect(t.calls.find((c) => c.name === 'bimPrepare')!.arg).toEqual({ handle: 1, kind: 'split', id: A, plane, box, estimate: 100_000 });
    expect(t.order().slice(-2)).toEqual(['bimObjectify', 'bimCommit']);
  });
});

// ---- 重なりの整理が入のとき、負けの点は当てはめに渡さない(詳細設計 §72.10.5。UT-9875・UT-9876) ----

/** x が 0〜1 の升にある点は、別のデータセット(99)が勝つ升の負けの点になる。 */
const LOSER_JUDGE: OverlapJudge = {
  generation: 1,
  grid: planOverlapGrid([{ min: [0, -1, -1], max: [1, 1, 1] }])!,
  table: { size: 1, get: () => 99, keeps: () => false, heightsAt: () => 0xffff_ffff } as unknown as WinnerTable,
};

/** 読んだノードの点を x = 0.2・5.0・0.8・6.0 の 4 点にして実行し、worker へ渡った node の通知を返す。 */
async function bimNodesWithFourPoints(overlapJudge: (() => OverlapJudge | null) | undefined): Promise<Extract<BimWorkerRequest, { type: 'node' }>[]> {
  const t = setup(names(1), { log: { xs: [0.2, 5.0, 0.8, 6.0] }, ...(overlapJudge === undefined ? {} : { overlapJudge }) });
  expect((await t.run.start()).kind).toBe('committed');
  return t.workers[0]!.sent.filter((m): m is Extract<BimWorkerRequest, { type: 'node' }> => m.type === 'node');
}

describe('UT-9875 重なりの整理が入のとき、当てはめに渡す点から負けの点が除かれ、元の番号が残る', () => {
  it('4 点のうち負け 2 点(x = 0.2・0.8)を除いた 2 点と、その元の番号 1・3 が worker へ渡る', async () => {
    const nodes = await bimNodesWithFourPoints(() => LOSER_JUDGE);
    expect(nodes).toHaveLength(1);
    expect(nodes[0]!.points).toBe(2);
    expect([...nodes[0]!.positions]).toEqual([5, 0, 0, 6, 0, 0]);
    expect([...nodes[0]!.indices!]).toEqual([1, 3]);
  });
});

describe('UT-9876 重なりの整理が切(判定の口が無い・null)なら、BIM へ点は全部渡る', () => {
  it.each([
    ['判定の口が無い', undefined],
    ['判定が null', () => null],
  ])('%s', async (_name, overlapJudge) => {
    const nodes = await bimNodesWithFourPoints(overlapJudge);
    expect(nodes).toHaveLength(1);
    expect(nodes[0]!.points).toBe(4);
    expect(nodes[0]!.positions).toHaveLength(12);
    expect(nodes[0]!.indices).toBeNull();
  });
});

describe('UT-9930 BIM は重なりの判定を実行の初めに 1 回だけ取り、実行の間は同じ判定を使う', () => {
  it('判定の口は 1 回だけ呼ばれ、2 つ目のノードも最初の判定で負けの点が除かれる', async () => {
    let calls = 0;
    const t = setup(names(2), { log: { xs: [0.2, 5.0, 0.8, 6.0] }, overlapJudge: () => (++calls === 1 ? LOSER_JUDGE : null) });
    expect((await t.run.start()).kind).toBe('committed');
    const nodes = t.workers[0]!.sent.filter((m): m is Extract<BimWorkerRequest, { type: 'node' }> => m.type === 'node');
    expect(nodes).toHaveLength(2);
    expect(calls).toBe(1);
    for (const m of nodes) expect(m.points).toBe(2);
  });
});
