// 簡易物理の索引の 1 回の構築の実行(詳細設計 §65.4.1。単体試験仕様 test-unit/model-physics.yml・model-physics-4.yml・bundle-source-2.yml)。偽の木・偽の読み取りの口・偽の worker の口で試す。
import { describe, expect, it } from 'vitest';
import type { AffineMatrix12 } from '../../../src/shared/bridge-api.ts';
import { err, ok } from '../../../src/shared/result.ts';
import type { HierarchyChunk, HierarchyNode } from '../../../src/shared/potree-hierarchy.ts';
import { physicsTiles, rangeJudgeBox, runPhysicsIndex, tileNodeFilter, type IndexRunDeps, type IndexRunInput, type IndexRunProgress, type PhysicsWorkerPort } from '../../../src/renderer/physics/index-run.ts';
import { boxFilter } from '../../../src/renderer/model-collision/collision-judge.ts';
import { indexCellSize } from '../../../src/renderer/physics/occupancy-index.ts';
import { PHYSICS_TILE_M } from '../../../src/renderer/physics/physics-constants.ts';
import { PHYSICS_INDEX_MAX_BYTES } from '../../../src/shared/model-physics.ts';
import type { CropBox } from '../../../src/shared/crop.ts';
import type { PhysicsRequest, PhysicsResponse } from '../../../src/renderer/physics/physics-protocol.ts';
import { NodeTree } from '../../../src/renderer/view/node-tree.ts';
import type { FullResSource } from '../../../src/renderer/volume/full-res-reader.ts';
import type { OverlapJudge } from '../../../src/renderer/view/cloud-overlap.ts';
import { planOverlapGrid } from '../../../src/shared/overlap-grid.ts';
import { WinnerTable } from '../../../src/shared/overlap-table.ts';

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
  /** tileEnd を受けたときに呼ぶ(開いていたタイルの番号。失敗の理由を返すとその場で答える)。 */
  onTileEnd: ((tile: number) => 'tooLarge' | 'memory' | void) | null = null;
  /** 届いた通と読み取りを 1 本に並べた記録(試験が順を見る)。 */
  log: string[] | null = null;
  #tile = -1;

  postMessage(message: PhysicsRequest, transfer?: Transferable[] | StructuredSerializeOptions): void {
    this.posted.push({ message, transfer: Array.isArray(transfer) ? transfer : [] });
    this.log?.push(message.type === 'tileBegin' ? `tileBegin ${message.tile.index}` : message.type);
    if (message.type === 'tileBegin') this.#tile = message.tile.index;
    if (message.type === 'tileEnd') {
      const reason = this.onTileEnd?.(this.#tile);
      if (reason !== undefined) this.#emit('message', Object.assign(new Event('message'), { data: { type: 'failure', generation: message.generation, reason } }));
      return;
    }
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

  /** 答えを 1 通その場で渡す(試験が時機を決める)。 */
  receive(data: PhysicsResponse): void {
    this.#emit('message', Object.assign(new Event('message'), { data }));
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
    expect(worker.posted.map((p) => p.message.type)).toEqual(['begin', 'tileBegin', 'node', 'node', 'tileEnd', 'finish']);
    const tb = worker.posted[1]!.message;
    expect(tb.type === 'tileBegin' && tb.tile).toMatchObject({ index: 0, lo: [0, 0, 0] });
    const stages = progress.map((p) => p.stage).filter((s, i, a) => a[i - 1] !== s);
    expect(stages).toEqual(['hierarchy', 'points', 'voxel']);
    for (const p of progress) expect(p.tile).toEqual(p.stage === 'voxel' ? undefined : { done: 0, total: 1 });
    expect(PHYSICS_TILE_M).toBe(10);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.stats).toEqual({ nodes: 2, points: 8, representatives: 3, unreadable: 0, elapsedMs: 600 });
    expect(out.index.origin).toEqual([2, 2, 2]);
  });
});

describe('UT-7008 読めないノードを数えて続け、階層・形・worker の失敗と取り消しを分ける', () => {
  it('a. r0 の読み取りが offline で失敗すると点 0 の node として送り、読めないノード 1', async () => {
    const worker = new FakeWorker();
    const out = await runPhysicsIndex(input(), deps(worker, { readNodeBytes: async (_d, name) => (name === 'r0' ? err('offline') : ok({ bytes: new Uint8Array([0]), mask: null })) }), new AbortController().signal, () => undefined);
    expect(out.ok && out.stats.unreadable).toBe(1);
    expect(out.ok && out.index.unreadable).toBe(1);
    expect(out.ok && out.stats.nodes).toBe(1);
    const nodes = worker.posted.filter((p) => p.message.type === 'node');
    expect(nodes.map((n) => (n.message as Extract<PhysicsRequest, { type: 'node' }>).points).sort()).toEqual([0, 4]);
    // 点 0 の位置は移さない(共有の空の配列を切り離さない)。
    expect(nodes.find((n) => (n.message as Extract<PhysicsRequest, { type: 'node' }>).points === 0)!.transfer).toEqual([]);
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
    expect(begin.type === 'begin' && begin.indexBytesLimit).toBe(PHYSICS_INDEX_MAX_BYTES);
    expect(PHYSICS_INDEX_MAX_BYTES).toBe(1024 ** 3);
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

// ---- タイル単位の構築(単体試験仕様 test-unit/model-physics-4.yml の UT-7078〜) ----

/** 共通の場面の箱(中心 (0, 0, 1)・3 辺 [10, 10, 4]・yaw 0)。 */
const SCENE: CropBox = { center: [0, 0, 1], size: [10, 10, 4], yaw: 0 };
const tilesFor = (mode: 'points' | 'bitmap', voxel: number, tileM: number, box: CropBox = SCENE) => physicsTiles({ mode, box, margin: 0.2, cell: indexCellSize(mode, voxel), voxel, tileM });

describe('UT-7078 physicsTiles のタイルの一辺は単位 u(points は v、bitmap は cell)の整数倍で、k = (u / v) × max(1, round(tileM / u))', () => {
  it.each([
    ['a', 'points', 0.01, 10, 1000, 10],
    ['b', 'points', 0.03, 10, 333, 9.99],
    ['c', 'bitmap', 0.01, 10, 1000, 10],
    ['d', 'bitmap', 0.03, 10, 333, 9.99],
    ['e', 'points', 0.07, 1, 14, 0.98],
    ['f', 'bitmap', 0.2, 2.9, 14, 2.8],
    ['g', 'bitmap', 0.05, 0.1, 5, 0.25],
    ['h', 'points', 0.05, 0.01, 1, 0.05],
  ] as const)('%s. %s・v %f・tileM %f は size %i・一辺 %f', (_n, mode, voxel, tileM, k, side) => {
    const t = tilesFor(mode, voxel, tileM);
    expect(t[0]!.spec.size).toBe(k);
    expect(Math.abs(t[0]!.box.max[0] - t[0]!.box.min[0] - side)).toBeLessThanOrEqual(1e-9);
  }, 60_000);
});

describe('UT-7079 physicsTiles は外接箱を半開区間 [lo, lo + k) で切り、各軸 ceil(幅 / v / k) 個、範囲と交わらないタイルを除いて z・y・x の順に番号を振る', () => {
  it('a. タイル T は 32 個で、番号 0・1・4・16・31 の lo、size はどれも 60', () => {
    const t = tilesFor('points', 0.05, 3);
    expect(t).toHaveLength(32);
    expect([0, 1, 4, 16, 31].map((i) => t[i]!.spec.lo)).toEqual([[0, 0, 0], [60, 0, 0], [0, 60, 0], [0, 0, 60], [180, 180, 60]]);
    expect(t.every((x, i) => x.spec.size === 60 && x.spec.index === i)).toBe(true);
  });
  it('b. 幅 6 m(120 ボクセル)の外接箱は各軸 2 で 8 個', () => {
    expect(tilesFor('points', 0.05, 3, { center: [0, 0, 1], size: [5.6, 5.6, 5.6], yaw: 0 })).toHaveLength(8);
  });
  it('c. yaw 45° の細長い箱は 3 × 3 × 1 のうち (2, 0)・(0, 2) を除く 7 個で、番号 4 の lo は [120, 60, 0]', () => {
    const t = tilesFor('points', 0.05, 3, { center: [0, 0, 1], size: [10, 0.4, 0.4], yaw: Math.PI / 4 });
    expect(t.map((x) => [x.spec.lo[0] / 60, x.spec.lo[1] / 60])).toEqual([[0, 0], [1, 0], [0, 1], [1, 1], [2, 1], [1, 2], [2, 2]]);
    expect(t[4]!.spec.lo).toEqual([120, 60, 0]);
  });
});

describe('UT-7080 tileNodeFilter はノードの箱がタイルの箱(o を足したサイトの箱)と境を含めて交わり、かつ範囲の boxFilter を通るときだけ 1', () => {
  const filterOf = (box: CropBox, tile: number) => {
    const t = tilesFor('points', 0.05, 3, box)[tile]!;
    return tileNodeFilter(t.box, box.center, boxFilter(rangeJudgeBox(box, 0.2)));
  };
  it('a〜d. タイル T の番号 0', () => {
    const f = filterOf(SCENE, 0);
    expect(f({ min: [-4, -4, 0], max: [-3, -3, 1] }, 0)).toBe(1);
    expect(f({ min: [-2.2, -4, 0], max: [-1, -3, 1] }, 0)).toBe(1);
    expect(f({ min: [-2.2 + 1e-6, -4, 0], max: [-1 + 1e-6, -3, 1] }, 0)).toBeNull();
    expect(f({ min: [-1, -4, 0], max: [0, -3, 1] }, 0)).toBeNull();
  });
  it('e〜g. yaw 45° の箱の番号 2', () => {
    const f = filterOf({ center: [0, 0, 1], size: [10, 0.4, 0.4], yaw: Math.PI / 4 }, 2);
    expect(f({ min: [-3.9, 1.5, 0.8], max: [-3.5, 2, 1.2] }, 0)).toBeNull();
    expect(f({ min: [-1.5, -1, 0.8], max: [-1, -0.5, 1.2] }, 0)).toBe(1);
    expect(f({ min: [0, 0, 0.8], max: [0.5, 0.5, 1.2] }, 0)).toBeNull();
  });
});

/** UT-7086〜: 子が x に隣り合う rA = r0 = [0, 4]³・rB = r4 = [4, 8] × [0, 4]² の木で、範囲の x が [2.75, 5.75] の箱。 */
const ADJ = (tileM: number): IndexRunInput => ({ ...input(), box: { center: [4.25, 2, 2], size: [2.6, 0.6, 0.6], yaw: 0 }, tileM });
function logDeps(worker: FakeWorker, over: Partial<IndexRunDeps> = {}): IndexRunDeps {
  const log: string[] = [];
  worker.log = log;
  return deps(worker, {
    readNodeBytes: async (_d, name) => {
      log.push(`read ${name}`);
      return ok({ bytes: new Uint8Array([NAMES.indexOf(name)]), mask: null });
    },
    ...over,
  });
}
/** 記録をタイルの区切りで分ける(tileBegin から tileEnd まで)。 */
const segments = (log: readonly string[]): string[][] => {
  const out: string[][] = [];
  for (const e of log) {
    if (e.startsWith('tileBegin')) out.push([e]);
    else if (out.length > 0 && !out.at(-1)!.includes('tileEnd')) out.at(-1)!.push(e);
  }
  return out;
};

describe('UT-7086 index-run はタイルごとに読み取りを 1 つずつ作り、begin → tileBegin・node・tileEnd → finish の順で流し、境をまたぐノードを各タイルで読み、統計を延べで数える', () => {
  it('a. tileM 1 は 3 タイルで r・rA / r・rA・rB / r・rB を読み、次のタイルは前の tileEnd の後', async () => {
    const worker = new FakeWorker();
    const d = logDeps(worker);
    const out = await runPhysicsIndex(ADJ(1), d, new AbortController().signal, () => undefined);
    const log = worker.log!;
    expect(log[0]).toBe('begin');
    expect(log.at(-1)).toBe('finish');
    const begin = worker.posted[0]!.message;
    expect(Object.keys(begin)).not.toContain('tileM');
    const tbs = worker.posted.filter((p) => p.message.type === 'tileBegin').map((p) => (p.message as Extract<PhysicsRequest, { type: 'tileBegin' }>).tile);
    expect(tbs).toEqual([{ index: 0, lo: [0, 0, 0], size: 20 }, { index: 1, lo: [20, 0, 0], size: 20 }, { index: 2, lo: [40, 0, 0], size: 20 }]);
    const segs = segments(log);
    const reads = segs.map((s) => s.filter((e) => e.startsWith('read ')).map((e) => e.slice(5)).sort());
    expect(reads).toEqual([['r', 'r0'], ['r', 'r0', 'r4'], ['r', 'r4']]);
    for (const s of segs) {
      expect(s.at(-1)).toBe('tileEnd');
      expect(s.filter((e) => e === 'node')).toHaveLength(s.filter((e) => e.startsWith('read ')).length);
    }
    expect(out.ok && out.stats).toMatchObject({ nodes: 7, points: 28 });
  });
  it('b. tileM 100 はタイル 1 つで r・rA・rB を 1 度ずつ', async () => {
    const worker = new FakeWorker();
    await runPhysicsIndex(ADJ(100), logDeps(worker), new AbortController().signal, () => undefined);
    const segs = segments(worker.log!);
    expect(segs).toHaveLength(1);
    expect(segs[0]!.filter((e) => e.startsWith('read ')).sort()).toEqual(['read r', 'read r0', 'read r4']);
  });
});

describe('UT-7087 index-run の進み具合はタイルの中の stage・done・total に tile {done, total} を添え、voxel の段は tile を持たない', () => {
  it('UT-7086 の a の進み具合', async () => {
    const worker = new FakeWorker();
    const progress: IndexRunProgress[] = [];
    await runPhysicsIndex(ADJ(1), logDeps(worker), new AbortController().signal, (p) => progress.push(p));
    const reading = progress.filter((p) => p.stage !== 'voxel');
    expect(reading.every((p) => p.tile?.total === 3)).toBe(true);
    expect([...new Set(reading.map((p) => p.tile!.done))]).toEqual([0, 1, 2]);
    const lastPoints = [0, 1, 2].map((t) => progress.filter((p) => p.stage === 'points' && p.tile?.done === t).at(-1)!.done);
    expect(lastPoints).toEqual([8, 12, 8]);
    const firstVoxel = progress.findIndex((p) => p.stage === 'voxel');
    expect(progress.slice(firstVoxel).every((p) => p.stage === 'voxel' && p.tile === undefined)).toBe(true);
  });
});

describe('UT-7088 index-run はタイルの途中と間の取り消しで cancel を送って aborted、worker の tileEnd への早い失敗で次のタイルへ進まず、読めないノードを重ねて数えない', () => {
  it('a. 番号 1 のタイルの最初の node の後に取り消すと、番号 2 の tileBegin と finish を送らず cancel で aborted', async () => {
    const worker = new FakeWorker();
    const ac = new AbortController();
    let inTile1 = false;
    const d = logDeps(worker);
    worker.onNode = () => {
      if (worker.log!.includes('tileBegin 1') && !inTile1) {
        inTile1 = true;
        ac.abort();
      }
    };
    expect(await runPhysicsIndex(ADJ(1), d, ac.signal, () => undefined)).toEqual({ ok: false, reason: 'aborted' });
    expect(worker.log).not.toContain('tileBegin 2');
    expect(worker.log).not.toContain('finish');
    expect(worker.log!.at(-1)).toBe('cancel');
  });
  it('b. 番号 0 の tileEnd を受けた worker の中で取り消すと、番号 1 の読み取りも tileBegin も無く cancel で aborted', async () => {
    const worker = new FakeWorker();
    const ac = new AbortController();
    worker.onTileEnd = () => ac.abort();
    const d = logDeps(worker);
    expect(await runPhysicsIndex(ADJ(1), d, ac.signal, () => undefined)).toEqual({ ok: false, reason: 'aborted' });
    expect(worker.log).not.toContain('tileBegin 1');
    expect(worker.log!.slice(worker.log!.indexOf('tileEnd'))).toEqual(['tileEnd', 'cancel']);
  });
  it.each([['c', 'tooLarge'], ['d', 'memory']] as const)('%s. 番号 0 の tileEnd にその場で %s で答えると、番号 1 の読み取りを作らずその理由', async (_n, reason) => {
    const worker = new FakeWorker();
    worker.onTileEnd = (t) => (t === 0 ? reason : undefined);
    const d = logDeps(worker);
    expect(await runPhysicsIndex(ADJ(1), d, new AbortController().signal, () => undefined)).toEqual({ ok: false, reason });
    expect(worker.log!.slice(worker.log!.indexOf('tileEnd'))).toEqual(['tileEnd']);
  });
  it('補. tileEnd に次のマイクロタスクで答えても、次のタイルへ進まない', async () => {
    const worker = new FakeWorker();
    const d = logDeps(worker);
    const real = worker.postMessage.bind(worker);
    worker.postMessage = (m, t) => {
      real(m, t);
      if ((m as PhysicsRequest).type === 'tileEnd') queueMicrotask(() => worker.receive({ type: 'failure', generation: 7, reason: 'memory' }));
    };
    expect(await runPhysicsIndex(ADJ(1), d, new AbortController().signal, () => undefined)).toEqual({ ok: false, reason: 'memory' });
    expect(worker.log).not.toContain('tileBegin 1');
  });
  it('補. タイルの読みの途中で worker が失敗を返すと、読みを止めてその理由(cancel を送らない)', async () => {
    const worker = new FakeWorker();
    worker.rejectNodes = true;
    const d = logDeps(worker);
    expect(await runPhysicsIndex(ADJ(1), d, new AbortController().signal, () => undefined)).toEqual({ ok: false, reason: 'invalid' });
    expect(worker.log).not.toContain('tileBegin 1');
    expect(worker.log).not.toContain('cancel');
  });
  it('補. 始める前に取り消されていれば、タイルを読まずに aborted', async () => {
    const worker = new FakeWorker();
    const ac = new AbortController();
    ac.abort();
    expect(await runPhysicsIndex(ADJ(1), logDeps(worker), ac.signal, () => undefined)).toEqual({ ok: false, reason: 'aborted' });
    expect(worker.log).not.toContain('tileBegin 0');
  });
  it('e. rB の読み取りが offline で失敗すると、番号 1・2 で点 0 の node として送り、読めないノードは 1', async () => {
    const worker = new FakeWorker();
    const d = logDeps(worker, { readNodeBytes: async (_d, name) => (name === 'r4' ? err('offline') : ok({ bytes: new Uint8Array([NAMES.indexOf(name)]), mask: null })) });
    const out = await runPhysicsIndex(ADJ(1), d, new AbortController().signal, () => undefined);
    expect(out.ok && out.stats.unreadable).toBe(1);
    const zero = worker.posted.filter((p) => p.message.type === 'node' && p.message.points === 0);
    expect(zero).toHaveLength(2);
  });
  it('補. 同じノードの復号の失敗も重ねて数えない', async () => {
    const worker = new FakeWorker();
    const d = logDeps(worker, { decode: async (i) => (i.bytes[0] === NAMES.indexOf('r4') ? err('invalid') : ok({ points: 4, positions: new Float32Array(FOUR), colors: new Uint8Array(0) })) });
    const out = await runPhysicsIndex(ADJ(1), d, new AbortController().signal, () => undefined);
    expect(out.ok && out.stats.unreadable).toBe(1);
  });
});


describe('UT-9924 index-run は入力の重なりの整理の判定で負けの点を除いてから worker へ流し、読んだ点の数に負けを数えない(詳細設計 §65.4.1・§72.10.5)', () => {
  // 格子の間隔 4 m: 点 (6, 6, 6) だけが升 13 に入る。升 13 の勝ちはデータセット 2 なので、データセット 1 のその点は負け。
  const grid = planOverlapGrid([{ min: [0, 0, 0], max: [8, 8, 8] }], 4)!;
  const judge: OverlapJudge = { generation: 3, grid, table: WinnerTable.build([[13, 2]]) };
  const nodesOf = (w: FakeWorker) => w.posted.flatMap((p) => (p.message.type === 'node' ? [p.message] : []));
  it('a. 判定があれば各ノードから (6, 6, 6) を除いた 3 点を送り、統計の点の数は 6', async () => {
    const worker = new FakeWorker();
    const out = await runPhysicsIndex({ ...input(), overlap: judge }, deps(worker), new AbortController().signal, () => undefined);
    const nodes = nodesOf(worker);
    expect(nodes).toHaveLength(2);
    for (const n of nodes) {
      expect(n.points).toBe(3);
      expect([...n.positions]).toEqual([2, 2, 2, 2, 2, 1.02, 2.5, 2, 2].map((v) => Math.fround(v)));
    }
    expect(out.ok && out.stats.points).toBe(6);
  });
  it('b. 判定が null・無ければ 4 点のまま送る', async () => {
    for (const overlap of [null, undefined]) {
      const worker = new FakeWorker();
      const out = await runPhysicsIndex({ ...input(), overlap }, deps(worker), new AbortController().signal, () => undefined);
      expect(nodesOf(worker).map((n) => n.points)).toEqual([4, 4]);
      expect(out.ok && out.stats.points).toBe(8);
    }
  });
  it('c. 升 13 の勝ちがデータセット 1 なら除かない', async () => {
    const worker = new FakeWorker();
    await runPhysicsIndex({ ...input(), overlap: { ...judge, table: WinnerTable.build([[13, 1]]) } }, deps(worker), new AbortController().signal, () => undefined);
    expect(nodesOf(worker).map((n) => n.points)).toEqual([4, 4]);
  });
});
