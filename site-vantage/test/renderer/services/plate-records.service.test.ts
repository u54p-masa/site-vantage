// plate-records.service.ts(詳細設計 §16.11.2、機能設計 §15.11.3〜§15.11.5)。偽の bridge と vi の時計で、検索の待ち・古い応答・500 件ずつ・知らせ・直し・画像・印を見る。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlateChanged, PlateQueried, PlateQueryRequest, RecordDetail, RecordSummary } from '../../../src/shared/plate-api.ts';
import { PLATE_LIMITS } from '../../../src/shared/plate-api.ts';
import { err, ok, type Result } from '../../../src/shared/result.ts';
import { PLATE_SEARCH_WAIT_MS, PlateRecordsService, type PlateRecordsBridge } from '../../../src/renderer/services/plate-records.service.ts';
import { PLANE, deferred, flush, snapshot } from '../plates/plate-run-fakes.ts';

const uuid = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const summary = (n: number, patch: Partial<RecordSummary> = {}): RecordSummary => ({
  id: uuid(n),
  groupId: 'g1',
  snapshotRev: 1,
  color: 0,
  text: `T${n}`,
  mainItem: null,
  confidence: 'high',
  review: 'unconfirmed',
  state: 'normal',
  conflict: false,
  place: 'wall',
  center: [n, 0, 1],
  n: [1, 0, 0],
  width: 0.2,
  height: 0.1,
  direction: { kind: 'none', class: 'absent', vector: null },
  updatedAt: '2026-11-03T00:00:00.000Z',
  ...patch,
});

const detail = (n: number, patch: Partial<RecordDetail> = {}): RecordDetail => ({
  ...summary(n),
  snapshot: snapshot('g1'),
  machineText: `T${n}`,
  normalized: `t${n}`,
  items: {},
  columns: { model: null, product: null, maker: null, location: null, symbol: null, guidance: null },
  shape: PLANE,
  floorHeight: 1,
  ceilingDistance: null,
  unknown: [],
  nearPanos: null,
  representativeId: uuid(1000 + n),
  directionConfidence: null,
  labelRef: null,
  labelMissing: false,
  equipmentKey: null,
  poiId: null,
  createdAt: '2026-11-03T00:00:00.000Z',
  lastRunId: null,
  readings: [],
  edits: [],
  ...patch,
});

/** 偽の bridge。query は total 件の記録の集合(rows で差し替え)から offset・limit を切る。hold なら保留する。 */
function fakeBridge() {
  const state = {
    rows: (_r: PlateQueryRequest): RecordSummary[] => Array.from({ length: 3 }, (_, i) => summary(i + 1)),
    hold: false,
    get: (id: string): Result<RecordDetail> => ok(detail(Number(id.slice(-12)))),
    update: (): Result<RecordDetail> => ok(detail(1, { review: 'edited', updatedAt: '2026-11-03T00:00:01.000Z' })),
  };
  const held: { request: PlateQueryRequest; resolve: (r: Result<PlateQueried>) => void }[] = [];
  let listener: ((e: PlateChanged) => void) | null = null;
  const answer = (request: PlateQueryRequest): Result<PlateQueried> => {
    const all = state.rows(request);
    return ok({ rows: all.slice(request.offset, request.offset + request.limit), total: all.length, ...(request.offset === 0 ? { groups: [{ groupId: 'g1', name: 'G1', color: 0 }] } : {}) });
  };
  const bridge: PlateRecordsBridge = {
    platesQuery: vi.fn<PlateRecordsBridge['platesQuery']>((request) => {
      if (state.hold) {
        const d = deferred<Result<PlateQueried>>();
        held.push({ request, resolve: d.resolve });
        return d.promise;
      }
      return Promise.resolve(answer(request));
    }),
    platesGet: vi.fn<PlateRecordsBridge['platesGet']>((r) => Promise.resolve(state.get(r.id))),
    platesImage: vi.fn<PlateRecordsBridge['platesImage']>(() => Promise.resolve(ok(new Uint8Array([0xff, 0xd8])))),
    platesUpdate: vi.fn<PlateRecordsBridge['platesUpdate']>(() => Promise.resolve(state.update())),
    platesDelete: vi.fn<PlateRecordsBridge['platesDelete']>(() => Promise.resolve(ok({ deleted: 3 }))),
    platesExportCsv: vi.fn<PlateRecordsBridge['platesExportCsv']>(() => Promise.resolve(ok({ written: 3 }))),
    onPlatesChanged: (l) => {
      listener = l;
      return () => undefined;
    },
  };
  return { bridge, state, held, answer, emit: (e: PlateChanged) => listener?.(e) };
}

function harness() {
  const b = fakeBridge();
  let url = 0;
  const createUrl = vi.fn(() => `blob:${++url}`);
  const revokeUrl = vi.fn();
  const service = new PlateRecordsService({ bridge: b.bridge, createUrl, revokeUrl });
  /** 一覧の問い合わせ(印の問い合わせを除く: 印は既定の条件で sort が updated、一覧の問い合わせと見分けるため filter の参照で分ける)。 */
  const listQueries = (): PlateQueryRequest[] => (b.bridge.platesQuery as unknown as { mock: { calls: [PlateQueryRequest][] } }).mock.calls.map((c) => c[0]);
  return { ...b, service, createUrl, revokeUrl, listQueries };
}

describe('UT-1944 一覧の検索は 300 ms 待って送り、古い条件の応答を捨て、500 件ずつ足す', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('a 語を 100 ms おきに 3 回替えると、最後の入力の 300 ms 後に 1 回だけ送る', async () => {
    const h = harness();
    await h.service.siteChanged(9);
    const before = h.listQueries().length;
    h.service.setWord('F');
    await vi.advanceTimersByTimeAsync(100);
    h.service.setWord('FX');
    await vi.advanceTimersByTimeAsync(100);
    h.service.setWord('FXA');
    await vi.advanceTimersByTimeAsync(PLATE_SEARCH_WAIT_MS - 1);
    expect(h.listQueries().length).toBe(before);
    await vi.advanceTimersByTimeAsync(1);
    const sent = h.listQueries().slice(before);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.filter.word).toBe('FXA');
    expect(sent[0]!.offset).toBe(0);
  });

  it('b 1 回目の応答が 2 回目の後に返っても捨てる', async () => {
    const h = harness();
    await h.service.siteChanged(9);
    h.state.hold = true;
    h.service.setFilter({ confidence: ['high'] });
    h.service.setFilter({ confidence: ['mid'] });
    expect(h.held).toHaveLength(2);
    h.held[1]!.resolve(ok({ rows: [summary(2)], total: 1 }));
    await flush();
    h.held[0]!.resolve(ok({ rows: [summary(1)], total: 1 }));
    await flush();
    expect(h.service.rows().map((r) => r.text)).toEqual(['T2']);
  });

  it('c 1,200 件で末尾まで 2 回巻くと offset 0・500・1,000 で 1,200 行。d 条件が変わったら行を捨てて offset 0 から', async () => {
    const h = harness();
    h.state.rows = () => Array.from({ length: 1200 }, (_, i) => summary(i + 1));
    await h.service.siteChanged(9);
    const start = h.listQueries().length;
    await h.service.loadMore();
    await h.service.loadMore();
    await h.service.loadMore();
    const offsets = h.listQueries().slice(start).map((q) => q.offset);
    expect(offsets).toEqual([500, 1000]);
    expect(h.service.rows()).toHaveLength(1200);
    h.service.setFilter({ place: ['wall'] });
    expect(h.service.rows()).toHaveLength(0);
    await flush();
    expect(h.listQueries().at(-1)!.offset).toBe(0);
    expect(h.service.rows()).toHaveLength(500);
  });
});

describe('UT-1945 plates:changed と conflict を受けて読み直し、画像の URL を替えるたびに放す', () => {
  it('a all の plates:changed は今の条件で offset 0 から読み直す', async () => {
    const h = harness();
    await h.service.siteChanged(9);
    h.service.setFilter({ review: ['confirmed'] });
    await flush();
    const before = h.listQueries().length;
    h.emit({ handle: 9, ids: [], all: true });
    await flush();
    const after = h.listQueries().slice(before);
    expect(after.some((q) => q.offset === 0 && q.filter.review.includes('confirmed'))).toBe(true);
    // 他のサイトの知らせは捨てる。
    const n = h.listQueries().length;
    h.emit({ handle: 8, ids: [], all: true });
    await flush();
    expect(h.listQueries().length).toBe(n);
  });

  it('b 読み込んだ行の ID だけを plates:get で読み直す', async () => {
    const h = harness();
    await h.service.siteChanged(9);
    h.state.get = (id) => ok(detail(Number(id.slice(-12)), { text: 'changed' }));
    h.emit({ handle: 9, ids: [uuid(2), uuid(99)], all: false });
    await flush();
    const gets = (h.bridge.platesGet as unknown as { mock: { calls: [{ id: string }][] } }).mock.calls.map((c) => c[0].id);
    expect(gets).toEqual([uuid(2)]);
    expect(h.service.rows().find((r) => r.id === uuid(2))!.text).toBe('changed');
  });

  it('c 直しの conflict は詳細を読み直し、入力を捨て、理由を出す', async () => {
    const h = harness();
    await h.service.siteChanged(9);
    await h.service.select(uuid(1));
    const epoch = h.service.editEpoch();
    h.state.update = () => err('conflict');
    h.state.get = (id) => ok(detail(Number(id.slice(-12)), { text: 'other', updatedAt: '2026-11-03T00:00:09.000Z' }));
    expect(await h.service.update({ op: 'edit', text: 'mine' })).toBe('conflict');
    expect(h.service.conflict()).toBe(true);
    expect(h.service.editEpoch()).toBeGreaterThan(epoch);
    expect(h.service.detail()!.text).toBe('other');
    // 成功した直しは理由を消して詳細を替える。
    h.state.update = () => ok(detail(1, { text: 'mine', review: 'edited' }));
    expect(await h.service.update({ op: 'edit', text: 'mine' })).toBeNull();
    expect(h.service.conflict()).toBe(false);
    expect(h.service.rows()[0]!.review).toBe('edited');
  });

  it('d 記録を 3 回替えると revokeObjectURL が替えた数だけ呼ばれる', async () => {
    const h = harness();
    await h.service.siteChanged(9);
    await h.service.select(uuid(1));
    await h.service.select(uuid(2));
    await h.service.select(uuid(3));
    // 記録ごとに切り出しと周りの見えの 2 つ。前の 2 つの記録の分を放す。
    expect(h.createUrl).toHaveBeenCalledTimes(6);
    expect(h.revokeUrl).toHaveBeenCalledTimes(4);
    await h.service.select(null);
    expect(h.revokeUrl).toHaveBeenCalledTimes(6);
  });
});

describe('UT-1947 印はグループごとに入切でき、除外した記録を持たず、20,000 件で止める', () => {
  it('a 2 つのグループの片方を切ると、切ったグループの印が無い', async () => {
    const h = harness();
    h.state.rows = () => [summary(1, { groupId: 'g1' }), summary(2, { groupId: 'g2' })];
    await h.service.siteChanged(9);
    h.service.setGroupVisible('g2', false);
    expect(h.service.markers().map((m) => m.groupId)).toEqual(['g1']);
    h.service.setGroupVisible('g2', true);
    expect(h.service.markers()).toHaveLength(2);
  });

  it('b 除外の記録を含んでも除外の印が無い', async () => {
    const h = harness();
    h.state.rows = () => [summary(1), summary(2, { state: 'excluded' })];
    await h.service.siteChanged(9);
    expect(h.service.markers().map((m) => m.id)).toEqual([uuid(1)]);
    // 直しで除外した記録は印から外す。
    h.state.update = () => ok(detail(1, { state: 'excluded' }));
    await h.service.select(uuid(1));
    await h.service.update({ op: 'exclude' });
    expect(h.service.markers()).toHaveLength(0);
    expect(h.service.rows().some((r) => r.id === uuid(1))).toBe(false);
  });

  it('c 20,001 件のグループは 20,000 件', async () => {
    const h = harness();
    const all = Array.from({ length: 20_001 }, (_, i) => summary(i + 1));
    h.state.rows = () => all;
    await h.service.siteChanged(9);
    expect(h.service.markerRecords()).toHaveLength(PLATE_LIMITS.markersMax);
    expect(h.service.markerTotal()).toBe(20_001);
    expect(h.service.hasRecords()).toBe(true);
  });

  it('d サイトを開き直すと入切が残らない(保存しない)', async () => {
    const h = harness();
    await h.service.siteChanged(9);
    h.service.setGroupVisible('g1', false);
    await h.service.siteChanged(9);
    expect(h.service.hiddenGroups().size).toBe(0);
  });
});

describe('UT-W1064 plate-records.service.ts の分岐', () => {
  it('サイトの無いときは何も送らず、記録の無い一覧は空', async () => {
    const h = harness();
    await h.service.reload();
    await h.service.loadMore();
    await h.service.reloadMarkers();
    expect(h.bridge.platesQuery).not.toHaveBeenCalled();
    expect(await h.service.update({ op: 'confirm' })).toBe('invalidArgument');
    expect(await h.service.deleteRecords('all')).toEqual({ kind: 'invalidArgument' });
    expect(await h.service.exportCsv('all')).toEqual({ kind: 'invalidArgument' });
    await h.service.showReading(null);
    h.state.rows = () => [];
    await h.service.siteChanged(9);
    expect(h.service.rows()).toEqual([]);
    expect(h.service.hasRecords()).toBe(false);
    await h.service.siteChanged(null);
    expect(h.service.handle).toBeNull();
  });

  it('一覧・詳細の読み込みの失敗、前と次、並び、小札、削除と CSV', async () => {
    const h = harness();
    await h.service.siteChanged(9);
    await h.service.select(uuid(2), true);
    expect(h.service.flyRequest()).toMatchObject({ id: uuid(2), longSide: 0.2, e2: [0, 0, 1] });
    const seq = h.service.flyRequest()!.seq;
    await h.service.select(uuid(2), true);
    expect(h.service.flyRequest()!.seq).toBe(seq + 1);
    await h.service.step(1);
    expect(h.service.selectedId()).toBe(uuid(3));
    await h.service.step(1);
    expect(h.service.selectedId()).toBe(uuid(3));
    await h.service.step(-1);
    expect(h.service.selectedId()).toBe(uuid(2));
    h.state.get = () => err('storage', { reason: 'dbCorrupt' });
    await h.service.select(uuid(1));
    expect(h.service.detailError()).toBe('storage');
    await h.service.step(-1);
    h.service.toggleChip('confidence', 'high');
    expect(h.service.filter().confidence).toEqual(['high']);
    h.service.toggleChip('confidence', 'high');
    expect(h.service.filter().confidence).toEqual([]);
    h.service.setSort('text');
    await flush();
    expect(h.listQueries().at(-1)!.sort).toBe('text');
    (h.bridge.platesQuery as unknown as { mockImplementation: (f: () => Promise<unknown>) => void }).mockImplementation(() => Promise.resolve(err('storage')));
    await h.service.reload();
    expect(h.service.listError()).toBe('storage');
    expect(await h.service.deleteRecords({ groupId: 'g1' })).toBeNull();
    expect(await h.service.exportCsv('filter')).toEqual({ written: 3 });
    (h.bridge.platesExportCsv as unknown as { mockImplementation: (f: () => Promise<unknown>) => void }).mockImplementation(() => Promise.resolve(err('aborted')));
    expect(await h.service.exportCsv('all')).toEqual({ kind: 'aborted' });
    (h.bridge.platesDelete as unknown as { mockImplementation: (f: () => Promise<unknown>) => void }).mockImplementation(() => Promise.resolve(err('storage')));
    expect(await h.service.deleteRecords('all')).toEqual({ kind: 'storage' });
  });

  it('選んだ記録の知らせは詳細を読み直し、代表を替えるとその読みの画像に替える。直しの他の失敗は actionError', async () => {
    const h = harness();
    await h.service.siteChanged(9);
    await h.service.select(uuid(1));
    const gets = (h.bridge.platesGet as unknown as { mock: { calls: unknown[] } }).mock.calls.length;
    h.emit({ handle: 9, ids: [uuid(1)], all: false });
    await flush();
    expect((h.bridge.platesGet as unknown as { mock: { calls: unknown[] } }).mock.calls.length).toBe(gets + 1);
    h.state.update = () => ok(detail(1, { representativeId: uuid(7) }));
    await h.service.update({ op: 'representative', readingId: uuid(7) });
    expect(h.service.readingId()).toBe(uuid(7));
    h.state.update = () => err('invalidArgument');
    expect(await h.service.update({ op: 'confirm' })).toBe('invalidArgument');
    expect(h.service.actionError()).toEqual({ kind: 'invalidArgument' });
    // 一覧に無い選んだ記録の知らせも詳細を読み直す。all の知らせも詳細を読み直す。
    h.service.setFilter({ conflictOnly: true });
    h.state.rows = () => [];
    await flush();
    h.emit({ handle: 9, ids: [uuid(1)], all: false });
    await flush();
    h.emit({ handle: 9, ids: [], all: true });
    await flush();
    expect(h.service.detail()?.id).toBe(uuid(1));
  });
});

describe('UT-2970 飛ぶの要求は代表の読み(無ければ最初の読み)のパノラマを載せ、読みが無ければ null', () => {
  it('代表・最初・無し', async () => {
    const reading = (id: string, imageId: number) => ({ id, imageId }) as unknown as RecordDetail['readings'][number];
    const h = harness();
    await h.service.siteChanged(9);
    h.state.get = (id) => ok(detail(Number(id.slice(-12)), { readings: [reading('r1', 11), reading('r2', 22)], representativeId: 'r2' }));
    await h.service.select(uuid(2), true);
    expect(h.service.flyRequest()?.pano).toEqual({ imageId: 22 });
    h.state.get = (id) => ok(detail(Number(id.slice(-12)), { readings: [reading('r1', 11), reading('r2', 22)], representativeId: null }));
    await h.service.select(uuid(3), true);
    expect(h.service.flyRequest()?.pano).toEqual({ imageId: 11 });
    h.state.get = (id) => ok(detail(Number(id.slice(-12)), { readings: [], representativeId: null }));
    await h.service.select(uuid(4), true);
    expect(h.service.flyRequest()?.pano).toBeNull();
  });
});
