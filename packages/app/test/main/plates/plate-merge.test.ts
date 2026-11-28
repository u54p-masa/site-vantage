// plate-merge.ts の planMerge(詳細設計 §16.7.3、機能設計 §15.7.3)。候補の記録と読みを組んで渡し、計画だけを見る(SQL を通さない)。
import { describe, expect, it } from 'vitest';
import { keepReadings, planMerge, type MergeCandidate, type MergeCluster, type MergeReading } from '../../../src/main/plates/plate-merge.ts';
import type { Confidence, PlateShape, Vec3Tuple } from '../../../src/shared/plate-api.ts';
import { cluster, cylinder, plane, reading } from './plate-fixture.ts';

let seq = 0;
const ids = (): (() => string) => {
  let n = 0;
  return () => `new-${++n}`;
};

function mr(id: string, text: string, quality: number, shape: PlateShape, o: { imageId?: number; confidence?: Confidence } = {}): MergeReading {
  return { id, imageId: o.imageId ?? ++seq, quality, shape, reading: reading(id, text, o.confidence === undefined ? {} : { confidence: o.confidence }) };
}

function record(id: string, center: Vec3Tuple, o: Partial<MergeCandidate> & { texts?: readonly [string, number][] } = {}): MergeCandidate {
  const shape = o.shape ?? plane(center);
  const readings = o.readings ?? (o.texts ?? [['ABC-100', 0.5]]).map(([t, q], i) => mr(`${id}-r${i}`, t, q, shape, { imageId: 1000 + i, confidence: 'review' }));
  return {
    id,
    groupId: o.groupId ?? 'room-sign',
    state: o.state ?? 'normal',
    review: o.review ?? 'unconfirmed',
    matchKey: o.matchKey ?? (readings[0]?.reading.key ?? ''),
    conflict: o.conflict ?? false,
    shape,
    representativeId: o.representativeId !== undefined ? o.representativeId : (readings[0]?.id ?? null),
    readings,
  };
}

function mc(center: Vec3Tuple, texts: readonly [string, number][], o: { groupId?: string; shape?: PlateShape; confidence?: Confidence; prefix?: string } = {}): MergeCluster {
  const shape = o.shape ?? plane(center);
  const prefix = o.prefix ?? `m${++seq}`;
  const readings = texts.map(([t, q], i) => mr(`${prefix}-${i}`, t, q, shape, { imageId: 2000 + seq * 10 + i, ...(o.confidence === undefined ? {} : { confidence: o.confidence }) }));
  return {
    cluster: cluster(o.groupId ?? 'room-sign', center, readings.map((r) => r.reading), { shape, ...(o.confidence === undefined ? {} : { confidence: o.confidence }) }),
    readings,
  };
}

const plan = (clusters: MergeCluster[], candidates: MergeCandidate[]) =>
  planMerge({ clusters, candidates, maxDistance: 0.3, directionOf: () => 'none', newId: ids() });

describe('UT-1879 合わせの候補は同じグループの隣の 27 の格子の記録で、最も近い 1 件に当て、1 件には 1 つのまとめだけ', () => {
  // 幅 50 cm の札(20 cm ずれても範囲が重なる)。
  const wide = (c: Vec3Tuple): PlateShape => plane(c, { w: 0.5 });
  const R1 = record('R1', [0.1, 0, 1], { shape: wide([0.1, 0, 1]) });
  const R2 = record('R2', [0.2, 0, 1], { shape: wide([0.2, 0, 1]) });
  const R3 = record('R3', [0.05, 0, 1], { groupId: 'floor-sign', shape: wide([0.05, 0, 1]) });

  it('M1 は R1、M2 は R2(R3 は候補にならない)', () => {
    const M2 = mc([0, 0, 1], [['ABC-100', 0.5]], { shape: wide([0, 0, 1]) });
    const M1 = mc([0, 0, 1], [['ABC-100', 0.9]], { shape: wide([0, 0, 1]) });
    const p = plan([M2, M1], [R1, R2, R3]);
    expect(p.updates.map((u) => [u.clusterIndex, u.recordId])).toEqual([
      [1, 'R1'],
      [0, 'R2'],
    ]);
    expect(p.newRecords).toEqual([]);
    expect(p.counts).toEqual({ newRecords: 0, mergedRecords: 2, excludedHits: 0 });
  });

  it('M2 だけのときは R1', () => {
    const p = plan([mc([0, 0, 1], [['ABC-100', 0.5]], { shape: wide([0, 0, 1]) })], [R1, R2, R3]);
    expect(p.updates.map((u) => u.recordId)).toEqual(['R1']);
  });
});

describe('UT-1880 当たった記録の状態ごとに、除外は足さず、確認済みと人が直したは文字列を変えず、未確認は決め直す', () => {
  const center: Vec3Tuple = [0, 0, 1];
  const high = (): MergeCluster => mc(center, [['ABC-100', 0.9]], { confidence: 'high' });

  it('a 除外は読みを足さず excludedHits 1', () => {
    const p = plan([high()], [record('R', center, { state: 'excluded' })]);
    expect(p.excluded).toEqual([{ recordId: 'R', clusterIndex: 0 }]);
    expect(p.updates).toEqual([]);
    expect(p.newRecords).toEqual([]);
    expect(p.counts).toEqual({ newRecords: 0, mergedRecords: 0, excludedHits: 1 });
  });

  it('b 確認済み(鍵が同じ)は読みを足し conflict 0', () => {
    const c = high();
    const p = plan([c], [record('R', center, { review: 'confirmed' })]);
    expect(p.updates).toEqual([{ mode: 'append', recordId: 'R', clusterIndex: 0, conflict: false, addReadings: [c.readings[0]!.id], removeReadings: [] }]);
  });

  it('c 人が直した(鍵が違う)は conflict 1', () => {
    const p = plan([high()], [record('R', center, { review: 'edited', matchKey: '機械室' })]);
    expect(p.updates[0]).toMatchObject({ mode: 'append', recordId: 'R', conflict: true });
  });

  it('d 未確認(残した読み 2 つ、確度 review)は残した読みと足した読みの和で決め直し high になる', () => {
    const c = high();
    const R = record('R', center, { texts: [['ABC-1OO', 0.6], ['ABC-100', 0.4]] });
    const p = plan([c], [R]);
    const u = p.updates[0]!;
    expect(u.mode).toBe('redecide');
    if (u.mode !== 'redecide') return;
    expect(u.recordId).toBe('R');
    expect(u.decision.representative).toBe(c.readings[0]!.id);
    expect(u.decision.confidence).toBe('high');
    expect(u.addReadings).toEqual([c.readings[0]!.id]);
    expect(u.removeReadings).toEqual([]);
    expect(new Set(u.decision.keep)).toEqual(new Set([c.readings[0]!.id, 'R-r0', 'R-r1']));
  });
});

describe('UT-1881 読みを足したら残す読みを 4 つへ切り、外した読みを消す計画に入れ、代表は切らない', () => {
  it('確認済みの 4 つ(代表が最も低い)に良さの高い 2 つ、当たらないまとめは新しい記録', () => {
    const center: Vec3Tuple = [0, 0, 1];
    const R = record('R', center, { review: 'confirmed', texts: [['ABC-100', 0.1], ['ABC-100', 0.5], ['ABC-100', 0.4], ['ABC-100', 0.3]] });
    expect(R.representativeId).toBe('R-r0');
    const hit = mc(center, [['ABC-100', 0.9], ['ABC-100', 0.8]]);
    const far = mc([5, 0, 1], [['XYZ', 0.7]]);
    const p = plan([hit, far], [R]);
    const u = p.updates[0]!;
    expect(u).toMatchObject({ mode: 'append', recordId: 'R', addReadings: hit.readings.map((r) => r.id) });
    expect([...u.removeReadings].sort()).toEqual(['R-r2', 'R-r3']);
    expect(p.newRecords).toEqual([{ recordId: 'new-1', clusterIndex: 1, representative: far.readings[0]!.id, addReadings: [far.readings[0]!.id] }]);
  });
});

describe('UT-W1033 plate-merge.ts の分岐', () => {
  it('候補が 0', () => {
    const p = plan([mc([0, 0, 1], [['A', 0.5]])], []);
    expect(p.counts).toEqual({ newRecords: 1, mergedRecords: 0, excludedHits: 0 });
  });

  it('距離が同じ 2 件は記録の ID の順', () => {
    const p = plan([mc([0, 0, 1], [['A', 0.5]])], [record('Rb', [0.1, 0, 1]), record('Ra', [-0.1, 0, 1])]);
    expect(p.updates[0]!.recordId).toBe('Ra');
    const q = plan([mc([0, 0, 1], [['A', 0.5]])], [record('Ra', [-0.1, 0, 1]), record('Rb', [0.1, 0, 1])]);
    expect(q.updates[0]!.recordId).toBe('Ra');
  });

  it('全部すでに使われたら新しい記録', () => {
    const p = plan([mc([0, 0, 1], [['A', 0.9]]), mc([0, 0, 1], [['A', 0.5]])], [record('R', [0, 0, 1])]);
    expect(p.updates.map((u) => u.recordId)).toEqual(['R']);
    expect(p.newRecords.map((n) => n.clusterIndex)).toEqual([1]);
  });

  it('円筒の記録と平らな面のまとめは結ばない、円筒どうしは結ぶ', () => {
    const p = plan([mc([0, 0, 1], [['A', 0.5]])], [record('C', [0, 0, 1], { shape: cylinder([0, 0, 1]) })]);
    expect(p.newRecords).toHaveLength(1);
    const q = plan([mc([0, 0, 1], [['A', 0.5]], { shape: cylinder([0, 0, 1]) })], [record('C', [0, 0, 1], { shape: cylinder([0, 0, 1]) })]);
    expect(q.updates.map((u) => u.recordId)).toEqual(['C']);
  });

  it('版の違う同じグループ ID の記録も候補になる', () => {
    const c = mc([0, 0, 1], [['A', 0.5]]);
    const rev2 = { ...c, cluster: { ...c.cluster, groupSnapshot: { groupId: 'room-sign', rev: 2 } } };
    expect(plan([rev2], [record('R', [0, 0, 1])]).updates.map((u) => u.recordId)).toEqual(['R']);
  });

  it('読めないまとめ(代表なし)は食い違いを立てず、代表の無い記録の残す読みは良さの順', () => {
    const empty: MergeCluster = { cluster: cluster('room-sign', [0, 0, 1], []), readings: [] };
    const p = plan([empty], [record('R', [0, 0, 1], { review: 'edited', matchKey: 'X' })]);
    expect(p.updates[0]).toMatchObject({ mode: 'append', conflict: false, addReadings: [] });
    const n = plan([{ cluster: cluster('room-sign', [0, 0, 1], []), readings: [] }], []);
    expect(n.newRecords[0]).toMatchObject({ representative: null, addReadings: [] });
    // 代表の cropId が読みに無いまとめ。
    const odd = mc([0, 0, 1], [['A', 0.5]]);
    const broken = { ...odd, cluster: { ...odd.cluster, representative: 'missing' } };
    expect(plan([broken], []).newRecords[0]!.representative).toBeNull();
    // 前から立っている印は残す。
    expect(plan([mc([0, 0, 1], [['ABC-100', 0.5]])], [record('R', [0, 0, 1], { review: 'confirmed', conflict: true })]).updates[0]).toMatchObject({ conflict: true });
    const shape = plane([0, 0, 1]);
    const rs = [mr('a', 'A', 0.2, shape, { imageId: 2 }), mr('b', 'A', 0.9, shape, { imageId: 1 }), mr('c', 'A', 0.9, shape, { imageId: 1 }), mr('d', 'A', 0.5, shape), mr('e', 'A', 0.1, shape)];
    expect(keepReadings(rs, null)).toEqual(['b', 'c', 'd', 'a']);
    expect(keepReadings(rs, 'e')).toEqual(['e', 'b', 'c', 'd']);
    expect(keepReadings([rs[2]!, rs[1]!], null)).toEqual(['b', 'c']);
  });
});
