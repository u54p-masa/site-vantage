// 簡易物理の索引の 1 回の構築の実行(詳細設計 §65.4.1。単体試験仕様 test-unit/model-physics.yml)。偽の木・偽の読み取りの口・偽の worker の口で試す。
import { describe, expect, it } from 'vitest';
import type { AffineMatrix12 } from '../../../src/shared/bridge-api.ts';
import { err, ok } from '../../../src/shared/result.ts';
import type { HierarchyChunk, HierarchyNode } from '../../../src/shared/potree-hierarchy.ts';
import { runPhysicsIndex, type IndexRunDeps, type IndexRunInput, type IndexRunProgress, type PhysicsWorkerPort } from '../../../src/renderer/physics/index-run.ts';
import type { PhysicsRequest, PhysicsResponse } from '../../../src/renderer/physics/physics-protocol.ts';
import { NodeTree } from '../../../src/renderer/view/node-tree.ts';
import type { FullResSource } from '../../../src/renderer/volume/full-res-reader.ts';

const I12: AffineMatrix12 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
const NAMES = ['r', 'r0', 'r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7'];
const row = (name: string, points = 4, offset = 0, size = 10): HierarchyNode => ({ name, points, offset, size });
const FOUR = [2, 2, 2, 2, 2, 1.02, 6, 6, 6, 2.5, 2, 2];

function source(cloud: HierarchyChunk = { nodes: NAMES.map((n) => row(n)), proxies: [] }): FullResSource {
  return { id: 1, name: 'd1', tree: new NodeTree(cloud, null), rootBox: { min: [0, 0, 0], max: [8, 8, 8] }, matrix: I12, attributes: [{ name: 'position', size: 12 }] as never, scale: [0.001, 0.001, 0.001], offset: [0, 0, 0], colorDivisor: 256, pointBytes: 12 };
}

type Finish = 'done' | 'bitmap' | 'tooMany' | 'tooLarge' | 'memory' | 'crash' | 'hang';

/** 届いた通を控え、finish で決めた答えを返す偽の worker(実物の Worker の口の一部だけを持つ)。 */
class FakeWorker implements PhysicsWorkerPort {
  readonly posted: { readonly message: PhysicsRequest; readonly transfer: readonly Transferable[] }[] = [];
  readonly #listeners = new Map<string, Set<(e: Event) => void>>();
  finish: Finish = 'done';
  /** 真なら node に invalid の失敗を返す(finish の前に答えが来る)。 */
  rejectNodes = false;
  /** node を受けたときに呼ぶ(試験が取り消しの時機を決める)。 */
  onNode: (() => void) | null = null;

  postMessage(message: PhysicsRequest, transfer?: Transferable[] | StructuredSerializeOptions): void {
    this.posted.push({ message, transfer: Array.isArray(transfer) ? transfer : [] });
    if (message.type === 'node') this.onNode?.();
    if (message.type === 'node' && this.rejectNodes) {
      queueMicrotask(() => this.#emit('message', Object.assign(new Event('message'), { data: { type: 'failure', generation: message.generation, reason: 'invalid' } })));
      return;
    }
    if (message.type !== 'finish' || this.finish === 'hang') return;
    queueMicrotask(() => {
      // 別の世代の答えは受け手が捨てる
      this.#emit('message', Object.assign(new Event('message'), { data: { type: 'failure', generation: message.generation + 100, reason: 'memory' } }));
      if (this.finish === 'crash') {
        this.#emit('error', new Event('error'));
        return;
      }
      const grid = { min: [0, 0, 0] as [number, number, number], cell: 0.25, nx: 1, ny: 1, nz: 1 };
      const reply: PhysicsResponse =
        this.finish === 'done'
          ? { type: 'done', generation: message.generation, kind: 'points', grid, cellStart: new Uint32Array([0, 3]), positions: new Float32Array(9), count: 3, points: 8 }
          : this.finish === 'bitmap'
            ? { type: 'done', generation: message.generation, kind: 'bitmap', grid, cellBlock: new Int32Array([0]), bits: new Uint32Array([0x7f, 0, 0, 0]), count: 7, points: 8 }
            : { type: 'failure', generation: message.generation, reason: this.finish as 'tooMany' | 'tooLarge' | 'memory' };
      this.#emit('message', Object.assign(new Event('message'), { data: reply }));
    });
  }

  addEventListener(type: string, fn: EventListenerOrEventListenerObject): void {
    const set = this.#listeners.get(type) ?? new Set();
    set.add(fn as (e: Event) => void);
    this.#listeners.set(type, set);
  }

  removeEventListener(type: string, fn: EventListenerOrEventListenerObject): void {
    this.#listeners.get(type)?.delete(fn as (e: Event) => void);
  }

  #emit(type: string, e: Event): void {
    for (const fn of [...(this.#listeners.get(type) ?? [])]) fn(e);
  }
}

const input = (cloud?: HierarchyChunk): IndexRunInput => ({
  mode: 'points',
  sources: [source(cloud)],
  box: { center: [2, 2, 2], size: [1, 1, 1], yaw: Math.PI / 4 },
  margin: 0.2,
  cell: 0.25,
  voxel: 0.05,
  occupancyMin: 1,
  hide: [],
  generation: 7,
});

function deps(worker: FakeWorker, over: Partial<IndexRunDeps> = {}, reads: string[] = []): IndexRunDeps {
  const times = [1000, 1600];
  return {
    loadProxy: async () => err('notFound'),
    readNodeBytes: async (_d, name) => {
      reads.push(name);
      return ok({ bytes: new Uint8Array([NAMES.indexOf(name)]), mask: null });
    },
    decode: async () => ok({ points: 4, positions: new Float32Array(FOUR), colors: new Uint8Array(0) }),
    sleep: async () => undefined,
    now: () => times.shift() ?? 2000,
    worker,
    ...over,
  };
}

describe('UT-7007 index-run は範囲と交わるノードだけを読み、バッファを移して worker へ流し、進み具合と統計を返す', () => {
  it('r と r0 だけを読み、node 2 通・段階は 階層 → 点 → 間引く・統計', async () => {
    const worker = new FakeWorker();
    const reads: string[] = [];
    const progress: IndexRunProgress[] = [];
    const out = await runPhysicsIndex(input(), deps(worker, {}, reads), new AbortController().signal, (p) => progress.push(p));
    expect(reads.sort()).toEqual(['r', 'r0']);
    const nodes = worker.posted.filter((p) => p.message.type === 'node');
    expect(nodes).toHaveLength(2);
    for (const n of nodes) expect(n.transfer).toContain((n.message as Extract<PhysicsRequest, { type: 'node' }>).positions.buffer);
    const stages = progress.map((p) => p.stage).filter((s, i, a) => a[i - 1] !== s);
    expect(stages).toEqual(['hierarchy', 'points', 'voxel']);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.stats).toEqual({ nodes: 2, points: 8, representatives: 3, unreadable: 0, elapsedMs: 600 });
    expect(out.index.origin).toEqual([2, 2, 2]);
  });
});

describe('UT-7008 読めないノードを数えて続け、階層・形・worker の失敗と取り消しを分ける', () => {
  it('a. r0 の読み取りが offline で失敗すると点 0 で流して読めないノード 1', async () => {
    const worker = new FakeWorker();
    const out = await runPhysicsIndex(input(), deps(worker, { readNodeBytes: async (_d, name) => (name === 'r0' ? err('offline') : ok({ bytes: new Uint8Array([0]), mask: null })) }), new AbortController().signal, () => undefined);
    expect(out.ok && out.stats.unreadable).toBe(1);
    expect(out.ok && out.index.unreadable).toBe(1);
    expect(worker.posted.filter((p) => p.message.type === 'node')).toHaveLength(1);
  });
  it('b. proxy の失敗は hierarchy', async () => {
    const cloud: HierarchyChunk = { nodes: [row('r')], proxies: [{ name: 'r0', offset: 0, size: 22 }] };
    const out = await runPhysicsIndex(input(cloud), deps(new FakeWorker(), { loadProxy: async () => err('network') }), new AbortController().signal, () => undefined);
    expect(out).toEqual({ ok: false, reason: 'hierarchy' });
  });
  it('c. 形の崩れた hierarchy は invalid', async () => {
    const out = await runPhysicsIndex(input({ nodes: [row('r', 4, 0, 0)], proxies: [] }), deps(new FakeWorker()), new AbortController().signal, () => undefined);
    expect(out).toEqual({ ok: false, reason: 'invalid' });
  });
  it.each([
    ['d. tooMany', 'tooMany', 'tooMany'],
    ['e. memory', 'memory', 'memory'],
    ['f. 異常終了', 'crash', 'memory'],
  ] as [string, Finish, string][])('%s', async (_n, finish, reason) => {
    const worker = new FakeWorker();
    worker.finish = finish;
    expect(await runPhysicsIndex(input(), deps(worker), new AbortController().signal, () => undefined)).toEqual({ ok: false, reason });
  });
  it('g. 取り消しは cancel を送って aborted', async () => {
    const worker = new FakeWorker();
    const ac = new AbortController();
    const out = await runPhysicsIndex(input(), deps(worker, { readNodeBytes: async () => (ac.abort(), err('aborted')) }), ac.signal, () => undefined);
    expect(out).toEqual({ ok: false, reason: 'aborted' });
    expect(worker.posted.at(-1)?.message).toEqual({ type: 'cancel', generation: 7 });
  });
});

describe('UT-7008 の分岐: 取り消しの時機と finish の前の答え', () => {
  it('復号が aborted を返すと aborted', async () => {
    const ac = new AbortController();
    const out = await runPhysicsIndex(input(), deps(new FakeWorker(), { decode: async () => (ac.abort(), err('aborted')) }), ac.signal, () => undefined);
    expect(out).toEqual({ ok: false, reason: 'aborted' });
  });
  it('読み終えた直後に取り消されると cancel を送って aborted', async () => {
    const worker = new FakeWorker();
    const ac = new AbortController();
    const out = await runPhysicsIndex(input(), deps(worker), ac.signal, (p) => {
      if (p.stage === 'points' && p.done >= p.total && p.total > 0) ac.abort();
    });
    expect(out).toEqual({ ok: false, reason: 'aborted' });
    expect(worker.posted.at(-1)?.message.type).toBe('cancel');
  });
  it('finish の前に worker が失敗を返せば finish を送らずその理由', async () => {
    const worker = new FakeWorker();
    worker.rejectNodes = true;
    const out = await runPhysicsIndex(input(), deps(worker), new AbortController().signal, () => undefined);
    expect(out).toEqual({ ok: false, reason: 'invalid' });
    expect(worker.posted.some((p) => p.message.type === 'finish')).toBe(false);
  });
  it('finish の答えを待つ間に取り消すと cancel を送って aborted', async () => {
    const worker = new FakeWorker();
    worker.finish = 'hang';
    const ac = new AbortController();
    const run = runPhysicsIndex(input(), deps(worker), ac.signal, (p) => {
      if (p.stage === 'voxel') queueMicrotask(() => ac.abort());
    });
    expect(await run).toEqual({ ok: false, reason: 'aborted' });
    expect(worker.posted.at(-1)?.message).toEqual({ type: 'cancel', generation: 7 });
  });
});

describe('UT-7008 の分岐: 復号できないノードと、最後のノードを送った時点の取り消し', () => {
  it('復号の失敗は点 0 で流して読めないノードに数える', async () => {
    const out = await runPhysicsIndex(input(), deps(new FakeWorker(), { decode: async (i) => (i.bytes[0] === 1 ? err('invalid') : ok({ points: 4, positions: new Float32Array(FOUR), colors: new Uint8Array(0) })) }), new AbortController().signal, () => undefined);
    expect(out.ok && out.stats.unreadable).toBe(1);
  });
  it('最後のノードを送った時点で取り消されると cancel を送って aborted', async () => {
    const worker = new FakeWorker();
    const ac = new AbortController();
    let n = 0;
    worker.onNode = () => {
      if (++n === 2) ac.abort();
    };
    expect(await runPhysicsIndex(input(), deps(worker), ac.signal, () => undefined)).toEqual({ ok: false, reason: 'aborted' });
    expect(worker.posted.at(-1)?.message.type).toBe('cancel');
  });
});

describe('UT-7068 index-run は入力の方式を begin へそのまま渡し、worker の tooLarge を reason tooLarge で返し、統計のボクセルの数を索引の count から取る', () => {
  it.each([['bitmap'], ['points']] as const)('a. mode %s は begin の mode が同じ', async (mode) => {
    const worker = new FakeWorker();
    await runPhysicsIndex({ ...input(), mode }, deps(worker), new AbortController().signal, () => undefined);
    const begin = worker.posted.find((p) => p.message.type === 'begin')!.message;
    expect(begin.type === 'begin' && begin.mode).toBe(mode);
  });
  it('b. worker の finish が tooLarge なら { ok: false, reason: tooLarge }', async () => {
    const worker = new FakeWorker();
    worker.finish = 'tooLarge';
    expect(await runPhysicsIndex({ ...input(), mode: 'bitmap' }, deps(worker), new AbortController().signal, () => undefined)).toEqual({ ok: false, reason: 'tooLarge' });
  });
  it('c. count 7 の bitmap の索引は成功で統計のボクセルの数 7、索引は kind bitmap で v を持つ', async () => {
    const worker = new FakeWorker();
    worker.finish = 'bitmap';
    const out = await runPhysicsIndex({ ...input(), mode: 'bitmap' }, deps(worker, { indexBytesLimit: 1024 }), new AbortController().signal, () => undefined);
    expect(out.ok && out.stats.representatives).toBe(7);
    expect(out.ok && out.index).toMatchObject({ kind: 'bitmap', count: 7, voxel: 0.05 });
    const begin = worker.posted.find((p) => p.message.type === 'begin')!.message;
    expect(begin.type === 'begin' && begin.indexBytesLimit).toBe(1024);
  });
});
