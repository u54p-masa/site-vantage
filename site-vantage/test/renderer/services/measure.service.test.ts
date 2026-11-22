// MeasureService(詳細設計 §13.10)。実物の型から Pick した偽の bridge で試す。
import { describe, expect, it, vi } from 'vitest';
import type { SiteVantageBridge } from '../../../src/shared/bridge-api.ts';
import type { MeasureKind, MeasureList, MeasurePutResult, Measurement } from '../../../src/shared/measure.ts';
import { err, ok, type Result } from '../../../src/shared/result.ts';
import { MeasureService, NOTICE_MEASURE_LOAD, NOTICE_MEASURE_SAVE, defaultName, normalizeName } from '../../../src/renderer/services/measure.service.ts';
import { NoticeService } from '../../../src/renderer/services/notice.service.ts';
import { flush } from './service-fakes.ts';

type Api = Pick<SiteVantageBridge, 'measureList' | 'measurePut' | 'measureRemove'>;

const m = (id: string, over: Partial<Measurement> = {}): Measurement => ({ id, kind: 'polyline', name: id, visible: true, points: [[0, 0, 0], [1, 0, 0]], createdAt: 1, ...over });

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

function harness(over: Partial<Api> = {}, kindName: (k: MeasureKind) => string = (k) => k) {
  const api = {
    measureList: vi.fn<Api['measureList']>(async () => ok({ measurements: [], loadFailed: false })),
    measurePut: vi.fn<Api['measurePut']>(async (_h, measurement) => ok({ measurement, saved: true })),
    measureRemove: vi.fn<Api['measureRemove']>(async () => ok({ saved: true })),
    ...over,
  } satisfies Api;
  const notices = new NoticeService();
  const s = new MeasureService({ bridge: api, notices, kindName: (k) => kindName(k) });
  return { s, api, notices };
}

describe('MeasureService', () => {
  it('UT-1166 MeasureService は handle が変わった時だけ読み、古い handle の応答を捨てる', async () => {
    const pending = new Map<number, ReturnType<typeof deferred<Result<MeasureList>>>>();
    const h = harness({
      measureList: vi.fn(async (handle: number) => {
        const d = deferred<Result<MeasureList>>();
        pending.set(handle, d);
        return d.promise;
      }),
    });
    // a. handle 1。
    const one = h.s.siteChanged(1);
    expect(h.api.measureList).toHaveBeenCalledTimes(1);
    expect(h.api.measureList).toHaveBeenLastCalledWith(1);
    // b. 他の signal が変わっても読まない。
    h.s.select(null);
    h.s.toggleTool('polyline');
    expect(h.api.measureList).toHaveBeenCalledTimes(1);
    // c. 1 を保留して 2 にし、1 → 2 の順に返す。
    const two = h.s.siteChanged(2);
    pending.get(1)!.resolve(ok({ measurements: [m('old')], loadFailed: false }));
    await one;
    expect(h.s.measurements()).toEqual([]);
    pending.get(2)!.resolve(ok({ measurements: [m('new')], loadFailed: false }));
    await two;
    expect(h.s.measurements()).toEqual([m('new')]);
    // d. サイトを閉じると空にし、止める事象を出す。
    const stops = h.s.stops();
    await h.s.siteChanged(null);
    expect(h.s.measurements()).toEqual([]);
    expect(h.s.stops()).toBe(stops + 1);
    expect(h.s.tool()).toBeNull();
    expect(h.api.measureList).toHaveBeenCalledTimes(2);
  });

  it('UT-1167 書きは写しへすぐ当て、同じ id の書きが出ている間は最新の 1 件だけを後で出す', async () => {
    const replies: ReturnType<typeof deferred<Result<MeasurePutResult>>>[] = [];
    const h = harness({
      measurePut: vi.fn(async () => {
        const d = deferred<Result<MeasurePutResult>>();
        replies.push(d);
        return d.promise;
      }),
      measureList: async () => ok({ measurements: [m('x'), m('y')], loadFailed: false }),
    });
    await h.s.siteChanged(1);
    const nameOf = (id: string) => h.s.measurements().find((x) => x.id === id)!.name;
    h.s.rename('x', 'A');
    expect(nameOf('x')).toBe('A');
    h.s.rename('x', 'B');
    expect(nameOf('x')).toBe('B');
    h.s.rename('x', 'C');
    expect(nameOf('x')).toBe('C');
    h.s.rename('y', 'Y2');
    const put = vi.mocked(h.api.measurePut);
    const calls = () => put.mock.calls.map((c) => [c[1].id, c[1].name]);
    expect(calls()).toEqual([['x', 'A'], ['y', 'Y2']]);
    replies[0]!.resolve(ok({ measurement: m('x', { name: 'A' }), saved: true }));
    await flush();
    expect(calls()).toEqual([['x', 'A'], ['y', 'Y2'], ['x', 'C']]);
    // 控えた書きがあった応答では写しを戻さない。
    expect(nameOf('x')).toBe('C');
    replies[2]!.resolve(ok({ measurement: m('x', { name: "C'" }), saved: true }));
    await flush();
    expect(nameOf('x')).toBe("C'");
  });

  it('UT-1168 保存の失敗と読めないファイルを上端の帯で知らせ、写しを巻き戻さない', async () => {
    // 応答の measurement はメインが持つ 1 件(書いた値)。
    let reply: (sent: Measurement) => Result<MeasurePutResult> = (sent) => ok({ measurement: sent, saved: false });
    const h = harness({ measurePut: vi.fn(async (_h: number, sent: Measurement) => reply(sent)), measureList: async () => ok({ measurements: [m('x')], loadFailed: true }) });
    await h.s.siteChanged(1);
    // d. 読めないファイルは 1 回だけ。
    expect(h.notices.notices().filter((n) => n.target === NOTICE_MEASURE_LOAD)).toEqual([{ target: NOTICE_MEASURE_LOAD, kind: 'measureLoadFailed', count: 1 }]);
    // a. saved が偽。
    h.s.rename('x', 'A');
    await flush();
    expect(h.notices.of(NOTICE_MEASURE_SAVE)?.kind).toBe('measureSaveFailed');
    expect(h.s.measurements()[0]!.name).toBe('A');
    // b. ok が偽。
    h.notices.clear(NOTICE_MEASURE_SAVE);
    reply = () => err('server');
    h.s.rename('x', 'B');
    await flush();
    expect(h.notices.of(NOTICE_MEASURE_SAVE)).not.toBeNull();
    expect(h.s.measurements()[0]!.name).toBe('B');
    // c. 保存できたら消す。
    reply = (sent) => ok({ measurement: sent, saved: true });
    h.s.rename('x', 'C');
    await flush();
    expect(h.notices.of(NOTICE_MEASURE_SAVE)).toBeNull();
    expect(h.notices.notices().filter((n) => n.target === NOTICE_MEASURE_LOAD)).toHaveLength(1);
    // e. aborted は知らせない。
    reply = () => err('aborted');
    h.s.rename('x', 'D');
    await flush();
    expect(h.notices.of(NOTICE_MEASURE_SAVE)).toBeNull();
  });

  it('UT-1169 削除は確認待ちの signal に置き、確かめてから measure:remove を出す', async () => {
    const h = harness({ measureList: async () => ok({ measurements: [m('x'), m('y')], loadFailed: false }) });
    await h.s.siteChanged(1);
    h.s.select('x');
    h.s.requestRemove('x');
    expect(h.s.confirm()?.id).toBe('x');
    expect(h.api.measureRemove).not.toHaveBeenCalled();
    await h.s.confirmRemove();
    expect(h.api.measureRemove).toHaveBeenCalledWith(1, 'x');
    expect(h.s.measurements().map((x) => x.id)).toEqual(['y']);
    expect(h.s.confirm()).toBeNull();
    expect(h.s.selectedId()).toBeNull();
    // b. 取りやめる。
    h.s.requestRemove('y');
    h.s.cancelRemove();
    expect(h.s.confirm()).toBeNull();
    expect(h.api.measureRemove).toHaveBeenCalledTimes(1);
  });

  it('UT-1187 put の応答を待つ間に消した計測は消すほうを勝たせ、写しに戻さない', async () => {
    const reply = deferred<Result<MeasurePutResult>>();
    let removes = 0;
    const h = harness({
      measurePut: vi.fn(() => reply.promise),
      measureRemove: vi.fn(async () => (++removes === 1 ? ok({ saved: true }) : err('invalidArgument'))),
      measureList: async () => ok({ measurements: [m('x')], loadFailed: false }),
    });
    await h.s.siteChanged(1);
    h.s.rename('x', 'A');
    h.s.requestRemove('x');
    await h.s.confirmRemove();
    expect(h.api.measureRemove).toHaveBeenCalledTimes(1);
    reply.resolve(ok({ measurement: m('x', { name: 'A' }), saved: true }));
    await flush();
    expect(h.api.measureRemove).toHaveBeenCalledTimes(2);
    expect(h.s.measurements()).toEqual([]);
    expect(h.notices.of(NOTICE_MEASURE_SAVE)).toBeNull();
  });

  it('UT-1170 既定の名前は作った時の言語の種類の名前と通し番号で、件数が上限なら種類を選べない', async () => {
    let lang = 'ja';
    const h = harness({}, (k) => (lang === 'ja' ? ({ polyline: '距離' } as Record<string, string>)[k]! : 'Distance'));
    await h.s.siteChanged(1);
    const a = h.s.nameFor('polyline');
    h.s.add(m('a', { name: a }));
    const b = h.s.nameFor('polyline');
    h.s.add(m('b', { name: b }));
    expect(a).toMatch(/^距離/);
    expect(b).toMatch(/^距離/);
    expect(a).not.toBe(b);
    lang = 'en';
    expect(h.s.measurements().map((x) => x.name)).toEqual([a, b]);
    // 削除しても番号を詰めない(今ある番号の最大 + 1)。
    expect(defaultName([m('a', { name: '距離 1' }), m('c', { name: '距離 5' })], 'polyline', '距離')).toBe('距離 6');
    expect(defaultName([m('a', { name: '距離 1', kind: 'areaFree' })], 'polyline', '距離')).toBe('距離 1');
    // b. 999 件で選べ、1,000 件で選べない。
    const many = (n: number) => Array.from({ length: n }, (_, i) => m(`m${i}`));
    const h2 = harness({ measureList: async () => ok({ measurements: many(999), loadFailed: false }) });
    await h2.s.siteChanged(1);
    h2.s.toggleTool('point');
    expect(h2.s.tool()).toBe('point');
    h2.s.toggleTool('point');
    expect(h2.s.tool()).toBeNull();
    const h3 = harness({ measureList: async () => ok({ measurements: many(1000), loadFailed: false }) });
    await h3.s.siteChanged(1);
    h3.s.toggleTool('point');
    expect(h3.s.tool()).toBeNull();
  });

  it('名前の入力は前後の空白を落とし、空と 101 字(コードポイント)は取りやめる', () => {
    expect(normalizeName('  a ')).toBe('a');
    expect(normalizeName('  ')).toBeNull();
    expect(normalizeName('𠮷'.repeat(100))).toBe('𠮷'.repeat(100));
    expect(normalizeName('𠮷'.repeat(101))).toBeNull();
  });

  it('断面を選ぶと帯を開き、点・幅を変えると求め直し、表示を切る・消すと閉じる', async () => {
    const sec = m('s', { kind: 'section', width: 0.5 });
    const h = harness({ measureList: async () => ok({ measurements: [sec, m('d')], loadFailed: false }) });
    await h.s.siteChanged(1);
    h.s.select('d');
    expect(h.s.sectionRequest().measurement).toBeNull();
    h.s.select('s');
    expect(h.s.sectionRequest().measurement?.id).toBe('s');
    const seq = h.s.sectionRequest().seq;
    h.s.rename('s', 'renamed');
    expect(h.s.sectionRequest().seq).toBe(seq);
    h.s.setWidth('s', 1);
    expect(h.s.sectionRequest().measurement?.width).toBe(1);
    h.s.setWidth('s', 51);
    expect(h.s.sectionRequest().measurement?.width).toBe(1);
    h.s.setVisible('s', false);
    expect(h.s.sectionRequest().measurement).toBeNull();
    h.s.setVisible('s', true);
    expect(h.s.sectionRequest().measurement?.id).toBe('s');
    h.s.recomputeSection();
    h.s.requestRemove('s');
    await h.s.confirmRemove();
    expect(h.s.sectionRequest().measurement).toBeNull();
    h.s.fit('d');
    expect(h.s.fitRequest()?.measurement.id).toBe('d');
  });

  it('UT-8961 数字のキーの選びは選んでいる種類でも外さず、上限とサイトを開いていない間は選ばない', async () => {
    const h = harness();
    h.s.selectTool('point');
    expect(h.s.tool()).toBeNull();
    await h.s.siteChanged(1);
    h.s.selectTool('distanceFree');
    expect(h.s.tool()).toBe('distanceFree');
    h.s.selectTool('distanceFree');
    expect(h.s.tool()).toBe('distanceFree');
    h.s.selectTool('polyline');
    expect(h.s.tool()).toBe('polyline');
    const many = Array.from({ length: 1000 }, (_, i) => m(`m${i}`));
    const full = harness({ measureList: async () => ok({ measurements: many, loadFailed: false }) });
    await full.s.siteChanged(1);
    full.s.selectTool('point');
    expect(full.s.tool()).toBeNull();
  });
});
