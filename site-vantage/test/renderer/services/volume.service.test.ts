// 体積の計測の状態機械・記録の口・体積の worker の生成と立て直し(詳細設計 §11.6・機能設計 §10.4.6)。
// 偽の bridge・偽の体積の worker(実物の handleVolumeMessage を後で動かす)・偽の SiteService の口で試す。
import { signal } from '@angular/core';
import { describe, expect, it, vi } from 'vitest';
import type { SiteVantageBridge, VolumeListItem, VolumeLoaded, VolumeRecord } from '../../../src/shared/bridge-api.ts';
import { err, ok, type ErrorKind, type Result } from '../../../src/shared/result.ts';
import { DEFAULT_CONDITIONS, VolumeService, overallFraction, type VolumeServiceDeps, type VolumeSitePort, type VolumeViewPort, type VolumeWorkerPort } from '../../../src/renderer/services/volume.service.ts';
import { LoadBudget } from '../../../src/renderer/view/load-budget.ts';
import type { NodeLoader } from '../../../src/renderer/view/cloud-view.ts';
import { NodeTree } from '../../../src/renderer/view/node-tree.ts';
import { overlayFor } from '../../../src/renderer/view/volume-overlay.ts';
import type { Vec2 } from '../../../src/renderer/volume/polygon.ts';
import { createVolumeWorkerState, handleVolumeMessage, type VolumeRequest, type VolumeResponse } from '../../../src/renderer/volume/volume-protocol.ts';
import type { NodeBytes, VolumeSource } from '../../../src/renderer/volume/volume-reader.ts';
import { volumeRecordInput } from '../../shared/volume-fixtures.ts';
import { flush } from './service-fakes.ts';

/** 実物の handleVolumeMessage を後で動かす偽の worker(manual では通知を試験が出す)。 */
function fakeWorker(manual = false) {
  const message: ((e: { data: VolumeResponse }) => void)[] = [];
  const error: (() => void)[] = [];
  const posted: VolumeRequest[] = [];
  const state = createVolumeWorkerState();
  let terminated = false;
  const emit = (data: VolumeResponse): void => {
    if (!terminated) for (const l of message) l({ data });
  };
  const worker = {
    postMessage: (m: VolumeRequest) => {
      posted.push(m);
      if (!manual) queueMicrotask(() => handleVolumeMessage(state, m, emit));
    },
    addEventListener: (type: string, l: (e: { data: VolumeResponse }) => void) => (type === 'message' ? message.push(l) : error.push(l as () => void)),
    terminate: vi.fn(() => void (terminated = true)),
  } as unknown as VolumeWorkerPort;
  return { worker, posted, emit: (data: VolumeResponse) => message.forEach((l) => l({ data })), crash: () => error.forEach((l) => l()), terminate: (worker as unknown as { terminate: ReturnType<typeof vi.fn> }).terminate };
}

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0] as const;
const ROOT = { min: [0, 0, 0], max: [16, 16, 16] } as const;

/** 0.25 m おきの格子点(地面 z = 0、[4, 6]² に高さ 2 の台)。 */
function groundPoints(): Float32Array {
  const out: number[] = [];
  for (let i = 0; i < 40; i++) for (let j = 0; j < 40; j++) {
    const x = 0.125 + i * 0.25;
    const y = 0.125 + j * 0.25;
    out.push(x, y, x > 4 && x < 6 && y > 4 && y < 6 ? 2 : 0);
  }
  return Float32Array.from(out);
}

const SQUARE: Vec2[] = [
  [1, 1],
  [9, 1],
  [9, 9],
  [1, 9],
];

interface Options {
  readonly nodes?: readonly string[];
  readonly manual?: boolean;
  readonly read?: VolumeSitePort['readNodeBytes'];
  readonly positions?: () => Float32Array;
  readonly maxBytes?: number;
  readonly ready?: () => boolean;
  readonly now?: Date;
}

function harness(o: Options = {}) {
  const workers: ReturnType<typeof fakeWorker>[] = [];
  let listener: () => void = () => undefined;
  let handle: number | null = 1;
  const nodes = o.nodes ?? ['r'];
  const tree = new NodeTree({ nodes: nodes.map((name, i) => ({ name, points: 1600, offset: i * 10, size: 10 })), proxies: [] }, null);
  const source: VolumeSource = { id: 3, name: 'ヤード 2026-10', tree, rootBox: ROOT, matrix: IDENTITY, attributes: [], scale: [1, 1, 1], offset: [0, 0, 0], colorDivisor: 1, pointBytes: 24 };
  const reads: AbortSignal[] = [];
  const site: VolumeSitePort = {
    get handle() {
      return handle;
    },
    nodeLoader: { loadProxy: (async () => err('notFound')) as NodeLoader['loadProxy'] },
    volumeSources: () => [source],
    volumeReady: o.ready ?? (() => true),
    bounds: () => ({ min: [0, 0, -3.6], max: [16, 16, 12] }),
    readNodeBytes:
      o.read ??
      (async (_d, _n, _p, signal) => {
        reads.push(signal);
        return ok({ bytes: new Uint8Array(0), mask: null });
      }),
    setSiteListener: (l) => void (listener = l),
  };
  const api = {
    volumeList: vi.fn(async (_h: number) => ok({ items: [] as VolumeListItem[], reset: false })),
    volumeLoad: vi.fn(async (_h: number, _id: string): Promise<Result<VolumeLoaded>> => err('notFound')),
    volumeSave: vi.fn(async (_h: number, _r: unknown): Promise<Result<{ saved: string } | { exists: true }>> => ok({ saved: 'new-id' })),
    volumeDelete: vi.fn(async () => ok(undefined)),
  };
  const budget = new LoadBudget();
  const view: VolumeViewPort = { beginMeasure: vi.fn(), endMeasure: vi.fn(), setPlan: vi.fn(), fitPlan: vi.fn(), volumeDrawnNodes: () => [], loadBudget: budget, retainedPositions: () => null };
  const deps: VolumeServiceDeps = {
    api: api as unknown as Pick<SiteVantageBridge, 'volumeList' | 'volumeLoad' | 'volumeSave' | 'volumeDelete'>,
    site,
    decode: async () => {
      const positions = (o.positions ?? groundPoints)();
      return ok({ points: positions.length / 3, positions, colors: new Uint8Array(0) });
    },
    createWorker: () => {
      const w = fakeWorker(o.manual);
      workers.push(w);
      return w.worker;
    },
    now: () => o.now ?? new Date(2026, 10, 3, 9, 5),
    defaultName: (d) => `計測 ${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`,
    sleep: async () => undefined,
    ...(o.maxBytes === undefined ? {} : { maxBytes: o.maxBytes }),
  };
  const s = new VolumeService(deps);
  s.attachView(view);
  /** 頂点を置いて閉じる。 */
  const draw = (poly: readonly Vec2[] = SQUARE): void => {
    s.start();
    for (const p of poly) s.add(p);
    s.close();
  };
  return { s, api, view, budget, workers, reads, source, siteChanged: () => listener(), setHandle: (h: number | null) => (handle = h), draw };
}

const RECORD = (over: Partial<VolumeRecord> = {}): VolumeRecord => ({ ...volumeRecordInput(), id: 'rec-x', savedAt: '2026-11-02T00:00:00.000Z', ...over });
const loaded = (record = RECORD()): Result<VolumeLoaded> => ok({ record, top: new Float32Array(6), filled: new Uint8Array(6) });
const ITEM = (over: Partial<VolumeListItem> = {}): VolumeListItem => ({ id: 'rec-x', name: '北側の山 10月末', fill: 1, savedAt: '2026-11-02T00:00:00.000Z', readable: true, ...over });

describe('UT-964 計測の状態は機能設計の状態遷移のとおりに移る', () => {
  it('一連の操作', async () => {
    let fail = false;
    const h = harness({ read: async () => (fail ? err('network') : ok({ bytes: new Uint8Array(0), mask: null })) });
    const seen: string[] = [h.s.mode()];
    const note = (): void => void seen.push(h.s.mode());
    h.s.start();
    note();
    for (const p of SQUARE.slice(0, 3)) h.s.add(p);
    h.s.close();
    note();
    const first = h.s.compute();
    note();
    await first;
    note();
    h.s.dragMove('vertex', 2, [8, 9]);
    h.s.dragEnd();
    note();
    fail = true;
    const second = h.s.compute();
    note();
    await second;
    note();
    fail = false;
    const third = h.s.retry();
    note();
    await third;
    note();
    h.s.clearPolygon();
    note();
    await h.s.finish();
    note();
    expect(seen).toEqual(['idle', 'draw', 'edit', 'calc', 'done', 'edit', 'calc', 'fail', 'calc', 'done', 'draw', 'idle']);
    // 記録を開くと結果あり。
    h.api.volumeLoad.mockResolvedValueOnce(loaded());
    await h.s.openRecord(ITEM());
    expect(h.s.mode()).toBe('done');
  });
  it('表に無い遷移の操作は状態を変えない', async () => {
    const h = harness();
    h.s.close();
    await h.s.compute();
    h.s.cancel();
    h.s.clearPolygon();
    expect(h.s.mode()).toBe('idle');
    h.s.start();
    await h.s.compute();
    h.s.cancel();
    expect(h.s.mode()).toBe('draw');
  });
});

describe('UT-965 計算はポリゴンが閉じて表示中のデータセットの準備が済んだときだけ始め、格子数 1,000 万超は始めない', () => {
  it('a. 置いている途中 b・c. 準備中', async () => {
    const ready = signal(false);
    const h = harness({ ready: () => ready() });
    h.s.start();
    h.s.add([0, 0]);
    expect(h.s.blocked()).toBe('notClosed');
    for (const p of SQUARE) h.s.add(p);
    h.s.close();
    expect(h.s.blocked()).toBe('preparing');
    await h.s.compute();
    expect(h.s.mode()).toBe('edit');
    ready.set(true);
    expect(h.s.blocked()).toBeNull();
  });
  it('d. 10,000,000 は始め、e. 10,000,001 は tooLarge で worker を作らず読まない', async () => {
    const big = harness({ manual: true });
    big.s.setConditions({});
    big.draw([[0, 0], [200, 0], [200, 125], [0, 125]]);
    big.s.setConditions({ cellSize: 0.05 });
    void big.s.compute();
    await flush();
    expect(big.s.mode()).toBe('calc');
    expect(big.workers).toHaveLength(1);
    const begin = big.workers[0]!.posted[0] as Extract<VolumeRequest, { type: 'begin' }>;
    expect(begin.grid.cols * begin.grid.rows).toBe(10_000_000);
    big.s.cancel();
    const over = harness();
    over.draw([[0, 0], [200.05, 0], [200.05, 125], [0, 125]]);
    over.s.setConditions({ cellSize: 0.05 });
    await over.s.compute();
    expect(over.s.failure()).toEqual({ reason: 'tooLarge', retry: false });
    expect(over.workers).toHaveLength(0);
    expect(over.reads).toHaveLength(0);
  });
});

/** 応答を止める読み取り。 */
function gatedRead() {
  const pending: { resolve: (r: Result<NodeBytes>) => void; signal: AbortSignal }[] = [];
  // 取り消されたら aborted で返す(bridge.service.ts が cloud:cancel を送ったときと同じ)。
  const read: VolumeSitePort['readNodeBytes'] = (_d, _n, _p, signal) =>
    new Promise((resolve) => {
      pending.push({ resolve, signal });
      signal.addEventListener('abort', () => resolve(err('aborted')), { once: true });
    });
  return { read, pending, release: (i = 0) => pending[i]!.resolve(ok({ bytes: new Uint8Array(0), mask: null })) };
}

describe('UT-966 取り消しは世代を進め、読み込みを切り、予約を返し、worker を terminate して閉じた状態へ戻す', () => {
  it('1〜4', async () => {
    const g = gatedRead();
    const h = harness({ nodes: ['r', 'r0', 'r1', 'r2'], read: g.read });
    h.draw();
    h.s.setConditions({ cellSize: 0.2 });
    const conditions = h.s.conditions();
    const editor = h.s.editor();
    const running = h.s.compute();
    await flush();
    g.release(0);
    await flush();
    expect(g.pending.length).toBeGreaterThanOrEqual(3);
    expect(h.budget.used).toBeGreaterThan(0);
    h.s.cancel();
    await running;
    for (const p of g.pending.slice(1)) expect(p.signal.aborted).toBe(true);
    expect(h.budget.used).toBe(0);
    expect(h.workers[0]!.terminate).toHaveBeenCalledTimes(1);
    expect(h.s.mode()).toBe('edit');
    expect(h.s.editor()).toBe(editor);
    expect(h.s.conditions()).toBe(conditions);
    // 遅れた通知は捨てる。
    h.workers[0]!.emit({ type: 'ack', generation: 1, node: 1, inside: 1 });
    h.workers[0]!.emit({ type: 'result', generation: 1, fill: 1, cut: 0, area: 1, weightSum: 1, maxHeight: 1, points: 1, excluded: 0, filledRatio: 0, plane: { a: 0, b: 0, c: 0 }, vertexZ: [], top: new Float32Array(0), filled: new Uint8Array(0) });
    expect(h.s.mode()).toBe('edit');
    expect(h.s.result()).toBeNull();
    // 次の計算で worker を作り直す。
    void h.s.compute();
    await flush();
    expect(h.workers).toHaveLength(2);
  });
});

describe('UT-967 サイトを閉じた・開き直したら、取り消してから確認なしに計測していないへ戻す', () => {
  it('a. 計算中 b. 保存していない結果 c. 置いている途中', async () => {
    const g = gatedRead();
    const a = harness({ read: g.read });
    a.draw();
    const running = a.s.compute();
    await flush();
    a.siteChanged();
    await running;
    expect(g.pending[0]!.signal.aborted).toBe(true);
    expect(a.budget.used).toBe(0);
    expect(a.workers[0]!.terminate).toHaveBeenCalled();
    expect([a.s.mode(), a.s.editor().vertices.length, a.s.result(), a.s.confirm()]).toEqual(['idle', 0, null, null]);
    const b = harness();
    b.draw();
    await b.s.compute();
    expect(b.s.unsaved()).toBe(true);
    b.siteChanged();
    expect([b.s.mode(), b.s.result(), b.s.confirm()]).toEqual(['idle', null, null]);
    const c = harness();
    c.s.start();
    c.s.add([1, 1]);
    c.siteChanged();
    expect([c.s.mode(), c.s.editor().vertices.length]).toEqual(['idle', 0]);
    expect(c.view.endMeasure).toHaveBeenCalled();
  });
});

describe('UT-968 計算の失敗は理由を持って失敗の状態にし、worker の例外では立て直す', () => {
  it('a. worker の failure', async () => {
    // noPoints: ポリゴンの中に点が無い。
    const none = harness({ positions: () => Float32Array.of(0.1, 0.1, 0, 9.9, 9.9, 0) });
    none.draw([[2, 2], [8, 2], [8, 8], [2, 8]]);
    none.s.setConditions({ base: 'horizontal', horizontal: 'value', horizontalValue: 0 });
    await none.s.compute();
    expect(none.s.failure()).toEqual({ reason: 'noPoints', retry: false });
    // vertexNoPoints: 頂点 1 の近くに点が無い。
    const far = harness();
    far.draw([[1, 1], [12, 1], [9, 9], [1, 9]]);
    await far.s.compute();
    expect(far.s.failure()).toEqual({ reason: 'vertexNoPoints', vertex: 1, retry: false });
    expect(far.s.probe()).toMatchObject({ state: 'fail', failure: 'vertexNoPoints', vertex: 1 });
    // tooLarge: 持つ点の上限。
    const large = harness({ maxBytes: 64 });
    large.draw();
    await large.s.compute();
    expect(large.s.failure()?.reason).toBe('tooLarge');
  });
  it.each(['network', 'forbidden', 'server'] as ErrorKind[])('b. 読み取りの %s', async (kind) => {
    let failing = true;
    const h = harness({ read: async () => (failing ? err(kind) : ok({ bytes: new Uint8Array(0), mask: null })) });
    h.draw();
    await h.s.compute();
    expect(h.s.failure()).toEqual({ reason: 'read', kind, retry: true });
    expect(h.s.result()).toBeNull();
    failing = false;
    await h.s.retry();
    expect(h.s.mode()).toBe('done');
  });
  it('c. worker の error イベント', async () => {
    const h = harness({ manual: true });
    h.draw();
    const running = h.s.compute();
    await flush();
    h.workers[0]!.crash();
    await running;
    expect(h.s.failure()).toEqual({ reason: 'compute', retry: true });
    expect(h.workers[0]!.terminate).toHaveBeenCalled();
    void h.s.retry();
    await flush();
    expect(h.workers).toHaveLength(2);
  });
});

describe('UT-969 ポリゴンか条件を変えると結果と重ね表示を捨てる', () => {
  const changes: [string, (s: VolumeService) => void][] = [
    ['a. 頂点を動かす', (s) => (s.dragMove('vertex', 0, [1.5, 1.5]), s.dragEnd())],
    ['b. 頂点を足す', (s) => (s.dragMove('mid', 0, [5, 0.5]), s.dragEnd())],
    ['c. 頂点を消す', (s) => (s.dragMove('mid', 0, [5, 0.5]), s.dragEnd(), s.removeVertex(1))],
    ['d. 底面の方式', (s) => s.setConditions({ base: 'horizontal' })],
    ['e. 水平面の高さ', (s) => s.setConditions({ horizontalValue: 3 })],
    ['f. 格子の大きさ', (s) => s.setConditions({ cellSize: 0.5 })],
    ['g. 高さの上限', (s) => s.setConditions({ ceilingOn: true, ceilingRef: 'site', ceilingValue: 3 })],
  ];
  it.each(changes)('計算した結果: %s', async (_n, change) => {
    const h = harness();
    h.draw();
    await h.s.compute();
    expect(h.s.result()).not.toBeNull();
    expect(overlayFor(h.s.result(), h.s.showOverlay())).not.toBeNull();
    change(h.s);
    expect([h.s.result(), h.s.mode()]).toEqual([null, 'edit']);
    // 重ね表示の格子を外す(viewport.ts は overlayFor の null で setGrid(null) を呼ぶ)。
    expect(overlayFor(h.s.result(), h.s.showOverlay())).toBeNull();
  });
  it.each(changes)('開いた記録: %s', async (_n, change) => {
    const h = harness();
    h.api.volumeLoad.mockResolvedValueOnce(loaded(RECORD({ vertices: SQUARE.map(([x, y]) => ({ x, y, z: 0 })) })));
    await h.s.openRecord(ITEM());
    expect(overlayFor(h.s.result(), h.s.showOverlay())).not.toBeNull();
    change(h.s);
    expect([h.s.result(), h.s.mode()]).toEqual([null, 'edit']);
    expect(overlayFor(h.s.result(), h.s.showOverlay())).toBeNull();
  });
});

describe('UT-970 保存していない結果は終える・別の記録を開く前に確かめ、保存の失敗では残る', () => {
  it('a. 計算した直後に終える', async () => {
    const h = harness();
    h.draw();
    await h.s.compute();
    const refused = h.s.finish();
    expect(h.s.confirm()).toEqual({ kind: 'discard' });
    h.s.answer(false);
    expect(await refused).toBe(false);
    expect(h.s.mode()).toBe('done');
    const accepted = h.s.finish();
    h.s.answer(true);
    expect(await accepted).toBe(true);
    expect(h.s.mode()).toBe('idle');
    expect(h.view.endMeasure).toHaveBeenCalled();
  });
  it('b. 保存の後 c. 記録を開いた直後は確認なし、d. 計算の直後に別の記録を開くと確認', async () => {
    const b = harness();
    b.draw();
    await b.s.compute();
    await b.s.save('x');
    expect(await b.s.finish()).toBe(true);
    const c = harness();
    c.api.volumeLoad.mockResolvedValue(loaded());
    await c.s.openRecord(ITEM());
    await c.s.openRecord(ITEM({ id: 'other' }));
    expect(c.s.confirm()).toBeNull();
    expect(c.api.volumeLoad).toHaveBeenCalledTimes(2);
    const d = harness();
    d.api.volumeLoad.mockResolvedValue(loaded());
    d.draw();
    await d.s.compute();
    const opening = d.s.openRecord(ITEM());
    expect(d.s.confirm()).toEqual({ kind: 'discard' });
    d.s.answer(true);
    await opening;
    expect(d.api.volumeLoad).toHaveBeenCalledTimes(1);
  });
  it('e. 保存の失敗', async () => {
    const h = harness();
    h.api.volumeSave.mockResolvedValueOnce(err('storage'));
    h.draw();
    await h.s.compute();
    const result = h.s.result();
    h.s.saveStart();
    await h.s.save('x');
    expect(h.s.saveError()).toBe('storage');
    expect(h.s.result()).toBe(result);
    expect(h.s.editor().vertices).toHaveLength(4);
    expect(h.s.unsaved()).toBe(true);
  });
});

describe('UT-971 保存は既定の名前を出し、同じ名前は確認のうえ overwrite で送る', () => {
  it('1〜3', async () => {
    const a = harness();
    a.draw();
    await a.s.compute();
    a.s.saveStart();
    expect(a.s.saving()).toEqual({ name: '計測 2026-11-03 09:05' });
    a.api.volumeSave.mockResolvedValueOnce(ok({ exists: true }));
    const saving = a.s.save('計測 2026-11-03 09:05');
    await flush();
    const sent = a.api.volumeSave.mock.calls[0]![1] as { record: Record<string, unknown>; overwrite: boolean };
    expect(sent.overwrite).toBe(false);
    expect(sent.record).not.toHaveProperty('id');
    expect(sent.record).not.toHaveProperty('savedAt');
    expect(sent.record['datasets']).toEqual([{ id: 3, name: 'ヤード 2026-10' }]);
    expect((sent.record['conditions'] as { ceiling: unknown }).ceiling).toBeNull();
    const vs = sent.record['vertices'] as { z: number }[];
    for (const v of vs) expect(v.z).toBeCloseTo(0, 6);
    expect(a.s.confirm()).toEqual({ kind: 'overwrite', name: '計測 2026-11-03 09:05' });
    a.s.answer(true);
    await saving;
    expect((a.api.volumeSave.mock.calls[1]![1] as { overwrite: boolean }).overwrite).toBe(true);
    const b = harness();
    b.api.volumeLoad.mockResolvedValueOnce(loaded(RECORD({ name: 'X' })));
    await b.s.openRecord(ITEM());
    b.s.saveStart();
    expect(b.s.saving()).toEqual({ name: 'X' });
  });
  it('上限の条件どおりの ceiling を送る', async () => {
    const h = harness();
    h.draw();
    h.s.setConditions({ ceilingOn: true, ceilingRef: 'base', ceilingValue: 6 });
    await h.s.compute();
    await h.s.save('c');
    expect((h.api.volumeSave.mock.calls[0]![1] as { record: { conditions: { ceiling: unknown } } }).record.conditions.ceiling).toEqual({ ref: 'base', height: 6 });
  });
});

describe('UT-972 記録の一覧・開く・削除', () => {
  it('a〜f', async () => {
    const h = harness();
    await h.s.loadList();
    expect(h.api.volumeList).toHaveBeenCalledWith(1);
    // b. 読める記録を開く。
    const rec = RECORD();
    h.api.volumeLoad.mockResolvedValueOnce(loaded(rec));
    await h.s.openRecord(ITEM());
    expect(h.s.mode()).toBe('done');
    expect(h.s.editor().vertices).toEqual(rec.vertices.map((v) => [v.x, v.y]));
    expect(h.s.result()?.record.result).toEqual(rec.result);
    expect(h.s.result()?.top).toHaveLength(6);
    expect(h.view.fitPlan).toHaveBeenCalledWith({ x0: 1000.5, y0: 2000.25, x1: 1010.5, y1: 2010.25 });
    // c. 読めない記録 d. 計算中は開かない。
    h.api.volumeLoad.mockClear();
    await h.s.openRecord(ITEM({ readable: false }));
    const g = gatedRead();
    const busy = harness({ read: g.read });
    busy.draw();
    void busy.s.compute();
    await flush();
    await busy.s.openRecord(ITEM());
    expect(h.api.volumeLoad).not.toHaveBeenCalled();
    expect(busy.api.volumeLoad).not.toHaveBeenCalled();
    // e. reset。
    h.api.volumeList.mockResolvedValueOnce(ok({ items: [], reset: true }));
    await h.s.loadList();
    expect([h.s.records(), h.s.listReset()]).toEqual([[], true]);
    // f. 削除。
    h.api.volumeList.mockClear();
    const removing = h.s.deleteRecord(ITEM());
    expect(h.s.confirm()).toEqual({ kind: 'delete', name: '北側の山 10月末' });
    h.s.answer(true);
    await removing;
    expect(h.api.volumeDelete).toHaveBeenCalledWith(1, 'rec-x');
    expect(h.api.volumeList).toHaveBeenCalledTimes(1);
  });
});

describe('UT-973 条件の既定は計測を始めるたびに当て、設定に保存しない', () => {
  it('終えて始め直すと既定', async () => {
    const h = harness();
    h.draw();
    h.s.setConditions({ base: 'horizontal', horizontal: 'value', horizontalValue: 3, cellSize: 0.5, ceilingOn: true, ceilingRef: 'site', ceilingValue: 12 });
    await h.s.finish();
    h.s.start();
    expect(h.s.conditions()).toEqual(DEFAULT_CONDITIONS);
    expect(DEFAULT_CONDITIONS).toMatchObject({ base: 'surface', horizontal: 'lowest', cellSize: 0.1, ceilingOn: false, ceilingRef: 'base' });
  });
});

describe('UT-974 全体の進み具合は 3 つの段階を 1 : 8 : 1 で並べる', () => {
  it('割合と段階の順', async () => {
    expect(overallFraction('hierarchy', 1 / 2)).toBeCloseTo(0.05, 12);
    expect(overallFraction('points', 0.5)).toBeCloseTo(0.5, 12);
    expect(overallFraction('compute', 0.5)).toBeCloseTo(0.95, 12);
    const h = harness({ manual: true });
    h.draw();
    const stages: string[] = [];
    const running = h.s.compute();
    const w = (): ReturnType<typeof fakeWorker> => h.workers[0]!;
    for (let i = 0; i < 5; i++) {
      await flush();
      const p = h.s.progress();
      if (p !== null && stages.at(-1) !== p.stage) stages.push(p.stage);
      for (const m of w().posted.splice(0)) {
        if (m.type === 'node') w().emit({ type: 'ack', generation: m.generation, node: m.node, inside: 1 });
        if (m.type === 'finish') {
          // worker の progress を 2 回届けると、届いた値の順に計算の段階の割合が進む(UT-941 の行の数)。
          w().emit({ type: 'progress', generation: m.generation, rows: 20 });
          stages.push(h.s.progress()!.stage);
          const first = h.s.progress()!.fraction;
          w().emit({ type: 'progress', generation: m.generation, rows: 40 });
          const second = h.s.progress()!.fraction;
          expect(first).toBeCloseTo(overallFraction('compute', 20 / 80), 12);
          expect(second).toBeCloseTo(overallFraction('compute', 40 / 80), 12);
          expect(h.s.progress()!.points).toBe(1600);
          w().emit({ type: 'failure', generation: m.generation, reason: 'noPoints' });
        }
      }
    }
    await running;
    expect([...new Set(stages)]).toEqual(['points', 'compute']);
  });
});

describe('UT-975 計算の原点 O は外接矩形の中心を格子へ切り下げ、z は仮の高さの中央値を 1 m に丸める', () => {
  const poly: Vec2[] = [
    [0.05, -0.17],
    [1.23, -0.17],
    [1.23, 0.42],
    [0.05, 0.42],
  ];
  it.each([
    [[10.2, 10.7, null, 11.4], 11],
    [[null, null, null, null], -3.6],
  ] as const)('仮の高さ %j', async (prov, z) => {
    const h = harness({ manual: true });
    h.draw(poly);
    h.s.provisional.set(prov);
    void h.s.compute();
    await flush();
    const begin = h.workers[0]!.posted[0] as Extract<VolumeRequest, { type: 'begin' }>;
    expect(begin.origin[0]).toBeCloseTo(0.6, 9);
    expect(begin.origin[1]).toBeCloseTo(0.1, 9);
    expect(begin.origin[2]).toBe(z);
    expect(begin.polygon[0]![0]).toBeCloseTo(0.05 - 0.6, 9);
    expect(begin.polygon[0]![1]).toBeCloseTo(-0.17 - 0.1, 9);
    h.s.cancel();
  });
});

describe('UT-W522 体積のサービスの遅れと重なりの分岐', () => {
  it('a〜e', async () => {
    const g = gatedRead();
    const h = harness({ read: g.read });
    h.draw();
    void h.s.compute();
    await flush();
    // c. 計算中にもう一度計算を呼んでも始めない。
    void h.s.compute();
    await flush();
    expect(h.workers).toHaveLength(1);
    // a. 取り消しを 2 回。
    h.s.cancel();
    h.s.cancel();
    expect(h.workers[0]!.terminate).toHaveBeenCalledTimes(1);
    // b. terminate の後の message は無視。
    h.workers[0]!.emit({ type: 'failure', generation: 1, reason: 'noPoints' });
    expect(h.s.mode()).toBe('edit');
    // d. 計測していない状態で取り消す。
    const idle = harness();
    idle.s.cancel();
    expect(idle.s.mode()).toBe('idle');
    // e. 閉じたサイトの後に届いた一覧は使わない。
    let answer!: (r: Result<{ items: VolumeListItem[]; reset: boolean }>) => void;
    idle.api.volumeList.mockImplementationOnce(() => new Promise((r) => (answer = r)));
    const listing = idle.s.loadList();
    idle.siteChanged();
    answer(ok({ items: [ITEM()], reset: false }));
    await listing;
    expect(idle.s.records()).toEqual([]);
  });
});
