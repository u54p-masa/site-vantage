// bim-merge.ts の mergeRun(詳細設計 §18.4.2、機能設計 §17.10.3)。部材と範囲を直接渡す。
import { describe, expect, it } from 'vitest';
import { mergeRun } from '../../../src/main/bim/bim-merge.ts';
import type { BimMember, BimNextSeq } from '../../../src/shared/bim-api.ts';
import { NOW, RANGE, columnAt, fittedOf, member, objectMember, pipeAt, record, run, runRecord, slabAt, wallAt } from './bim-record-fixtures.ts';

const ids = (...list: string[]): (() => string) => {
  let i = 0;
  return () => list[i++] ?? `ffffffff-ffff-4fff-8fff-${String(i).padStart(12, '0')}`;
};

describe('UT-2260 mergeRun は範囲の中の候補を除き、範囲の外の候補と確定・却下の部材を残す', () => {
  it('範囲の中の candidate 2 件だけを除き、replaced 2・added 0', () => {
    const inCand1 = member('wall', wallAt(1, 1));
    const inCand2 = member('floor', slabAt(1, 1));
    const approved = member('column', columnAt(5, 5), { state: 'approved' });
    const edited = member('pipe', pipeAt(1, 5), { state: 'edited' });
    const rejected = member('wall', wallAt(1, 7), { state: 'rejected' });
    const outCand = member('wall', wallAt(20, 20));
    const obj = objectMember();
    const input = record([inCand1, inCand2, approved, edited, rejected, outCand, obj]);
    const before = structuredClone(input);
    const out = mergeRun(input, run(), RANGE, [], ids(), NOW);
    expect(out.record.members).toEqual([approved, edited, rejected, outCand, obj]);
    expect(out.counts).toEqual({ added: 0, replaced: 2, skipped: 0 });
    expect(input).toEqual(before);
  });
});

describe('UT-2261 新しい部材のうち確定・却下の部材と同じものは作らず、新しい部材どうしは判定しない', () => {
  it('確定・却下にあたる 3 つを skipped にし、床・互いに同じの壁 2 つ・オブジェクトと重なる柱を足す', () => {
    const obj = objectMember({ state: 'approved', box: { center: [8, 8, 1], size: [1, 1, 2], yaw: 0 } });
    const input = record([
      member('wall', wallAt(1, 1), { state: 'approved' }),
      member('column', columnAt(5, 5), { state: 'edited' }),
      member('pipe', pipeAt(1, 5), { state: 'rejected' }),
      member('floor', slabAt(1, 1)),
      obj,
    ]);
    const fitted = [
      fittedOf('wall', wallAt(1, 1.05)),
      fittedOf('column', columnAt(5.05, 5)),
      fittedOf('pipe', pipeAt(1, 5.02)),
      fittedOf('floor', slabAt(1, 1)),
      fittedOf('wall', wallAt(1, 3)),
      fittedOf('wall', wallAt(1, 3.02)),
      fittedOf('column', columnAt(8, 8)),
    ];
    const out = mergeRun(input, run(), RANGE, fitted, ids(), NOW);
    expect(out.counts).toEqual({ added: 4, replaced: 1, skipped: 3 });
    const added = out.record.members.filter((m): m is BimMember => m.changedAt === NOW && m.kind !== 'object');
    expect(added.map((m) => [m.kind, m.params])).toEqual([
      ['floor', slabAt(1, 1)],
      ['wall', wallAt(1, 3)],
      ['wall', wallAt(1, 3.02)],
      ['column', columnAt(8, 8)],
    ]);
    // 元の候補の床は除かれ、オブジェクトは残る。
    expect(out.record.members.filter((m) => m.kind === 'floor')).toHaveLength(1);
    expect(out.record.members).toContain(obj);
  });
});

describe('UT-2262 採番は newId と種類ごとの nextSeq で、候補・fitted の写し・runId・fit を付ける', () => {
  it('壁 5・6、配管 1、床 1 で nextSeq を進め、object は変えない', () => {
    const nextSeq = { wall: 5, pipe: 1, object: 4 } as unknown as BimNextSeq;
    const r = run();
    const newIds = ['00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-000000000004'];
    const fitted = [fittedOf('wall', wallAt(1, 1)), fittedOf('wall', wallAt(1, 3)), fittedOf('pipe', pipeAt(1, 5)), fittedOf('floor', slabAt(1, 1))];
    const out = mergeRun(record([], { nextSeq }), r, RANGE, fitted, ids(...newIds), NOW);
    const ms = out.record.members as BimMember[];
    expect(ms.map((m) => [m.kind, m.seq])).toEqual([
      ['wall', 5],
      ['wall', 6],
      ['pipe', 1],
      ['floor', 1],
    ]);
    expect(out.record.nextSeq).toEqual({ wall: 7, pipe: 2, object: 4, floor: 2 });
    expect(ms.map((m) => m.id)).toEqual(newIds);
    ms.forEach((m, i) => {
      expect(m.state).toBe('candidate');
      expect(m.fitted).toEqual(m.params);
      expect(m.fitted).not.toBe(m.params);
      expect(m.params).toEqual(fitted[i]!.params);
      expect(m.params).not.toBe(fitted[i]!.params);
      expect(m.runId).toBe(r.runId);
      expect(m.changedBy).toBe('fit');
      expect(m.changedAt).toBe(NOW);
      expect(m.external).toEqual({ plateRecordId: null, equipmentKey: null, poiId: null });
    });
  });
});

describe('UT-2263 実行の記録を先頭に足して 100 件で切り、入力の記録を変えない', () => {
  for (const n of [99, 100]) {
    it(`runs ${n} 件の記録に当てると 100 件になる`, () => {
      const runs = Array.from({ length: n }, () => runRecord());
      const input = record([], { runs });
      const before = structuredClone(input);
      const r = run();
      const out = mergeRun(input, r, RANGE, [fittedOf('wall', wallAt(1, 1))], ids(), NOW);
      expect(out.record.runs).toHaveLength(100);
      expect(out.record.runs[0]).toEqual({ ...r, counts: { added: 1, replaced: 0, skipped: 0 } });
      expect(out.record.runs[0]!.kind).toBe('fit');
      expect(out.record.runs.slice(1)).toEqual(runs.slice(0, 99));
      expect(input).toEqual(before);
    });
  }
});

describe('UT-W1220 mergeRun の空の入力と範囲の種類の分岐', () => {
  it('a 空の記録と部材 0 は部材 0・runs 1', () => {
    const out = mergeRun(record(), run(), RANGE, [], ids(), NOW);
    expect(out.record.members).toEqual([]);
    expect(out.record.runs).toHaveLength(1);
  });
  it('b 空の記録と部材 3 は seq が 1 から', () => {
    const out = mergeRun(record(), run(), RANGE, [fittedOf('wall', wallAt(1, 1)), fittedOf('wall', wallAt(1, 3)), fittedOf('pipe', pipeAt(1, 5))], ids(), NOW);
    expect(out.record.members.map((m) => m.seq)).toEqual([1, 2, 1]);
  });
  const floorRun = run({ range: { kind: 'floor', building: 'B', name: '1F', floor: 0, zMin: 100, zMax: 200 } });
  for (const [label, r] of [
    ['c range が floor', floorRun],
    ['d range が crop', run()],
  ] as const) {
    it(`${label} の実行も範囲の箱で範囲の中を判定する`, () => {
      const inside = member('wall', wallAt(1, 1));
      const outside = member('wall', wallAt(20, 20));
      const out = mergeRun(record([inside, outside]), r, RANGE, [], ids(), NOW);
      expect(out.record.members).toEqual([outside]);
      expect(out.counts.replaced).toBe(1);
    });
  }
});
