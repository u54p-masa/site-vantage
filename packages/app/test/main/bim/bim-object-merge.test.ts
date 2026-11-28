// bim-object-merge.ts の mergeObjects・applyJoin・applySplit(詳細設計 §20.4.3、機能設計 §19.9.3)。記録と結果を直接渡す。
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { applyJoin, applySplit, mergeObjects } from '../../../src/main/bim/bim-object-merge.ts';
import type { BimObjectResult } from '../../../src/main/bim/bim-objects.ts';
import type { BimEditRunRecord, BimObjectsRunRecord, BimRecord } from '../../../src/shared/bim-api.ts';
import type { BimObject, BimObjectBox } from '../../../src/shared/bim-object-api.ts';
import type { CropBox } from '../../../src/shared/crop.ts';
import type { Result } from '../../../src/shared/result.ts';
import { NOW, RANGE, member, objectMember, record, runRecord, wallAt } from './bim-record-fixtures.ts';

const cube = (x: number, y = 5, z = 1, s = 1): BimObjectBox => ({ center: [x, y, z], size: [s, s, s], yaw: 0 });
const ref = (id: string, ext: 'glb' | 'svm') => ({ file: `${id}-${'b'.repeat(16)}.${ext}`, size: 200, sha256: 'b'.repeat(64) });

function result(box: BimObjectBox, over: Partial<BimObjectResult> = {}): BimObjectResult {
  const id = over.id ?? randomUUID();
  return {
    id,
    role: null,
    nameCandidate: { labelId: 'L', name: 'cabinet', ratio: 0.7 },
    box,
    touching: ['cccccccc-0000-4000-8000-000000000001'],
    points: 2000,
    meshing: { depth: 9, voxel: 0.02, simplified: true },
    evidence: { confidence: 0.6, repPoints: 1000, labelRatio: 0.7, filledRatio: 0.2, filled: [], membrane: null },
    mesh: ref(id, 'glb'),
    marks: ref(id, 'svm'),
    ...over,
  };
}

const objectsRun = (box: CropBox = RANGE, over: Partial<BimObjectsRunRecord> = {}): Omit<BimObjectsRunRecord, 'counts'> => ({
  kind: 'objects',
  runId: randomUUID(),
  at: NOW,
  range: { kind: 'crop', box },
  labels: [{ id: 'L', name: 'cabinet' }],
  datasets: [],
  members: 12,
  conditions: { voxel: 0.05 },
  inference: { version: '1.0.0', libs: [] },
  stats: { objects: 1 },
  ...over,
});
const joinRun = (targets: string[]): Extract<BimEditRunRecord, { kind: 'join' }> => ({ kind: 'join', runId: randomUUID(), at: NOW, targets, stats: { objects: 1 } });
const splitRun = (id: string): Extract<BimEditRunRecord, { kind: 'split' }> => ({ kind: 'split', runId: randomUUID(), at: NOW, targets: [id], plane: { point: [0, 0, 0], normal: [1, 0, 0] }, stats: { objects: 2 } });
const reasonOf = (r: Result<unknown>): unknown => (r.ok ? 'ok' : (r.error.reason ?? r.error.kind));
const value = <T>(r: Result<T>): T => {
  if (!r.ok) throw new Error(String(r.error.reason));
  return r.value;
};

describe('UT-2636 mergeObjects は範囲の中の候補のオブジェクトだけを除き、部材と範囲の外・確定・却下のオブジェクトを残す', () => {
  it('除くのは範囲の中の candidate のオブジェクト 2 つだけ', () => {
    const wall = member('wall', wallAt(1, 1));
    const c1 = objectMember({ box: cube(2) });
    const c2 = objectMember({ box: cube(3) });
    const ap = objectMember({ state: 'approved', box: cube(4) });
    const ed = objectMember({ state: 'edited', box: cube(6) });
    const rj = objectMember({ state: 'rejected', box: cube(8) });
    const out1 = objectMember({ box: cube(30) });
    const input = record([wall, c1, c2, ap, ed, rj, out1]);
    const before = structuredClone(input);
    const out = mergeObjects(input, objectsRun(), RANGE, [], NOW);
    expect(out.record.members).toEqual([wall, ap, ed, rj, out1]);
    expect(out.counts).toEqual({ added: 0, replaced: 2, skipped: 0 });
    expect(input).toEqual(before);
  });
});

describe('UT-2637 同じ物は外接箱の重なりの体積が小さいほうの 50% 以上で、確定・却下と同じものを作らない', () => {
  it('0.5 ずらした 3 つは skipped、0.51・互いに重なる 2 つ・壁と重なるものは足す', () => {
    const settled = [objectMember({ state: 'approved', box: cube(2, 2) }), objectMember({ state: 'edited', box: cube(2, 5) }), objectMember({ state: 'rejected', box: cube(2, 8) })];
    const wall = member('wall', wallAt(6, 8), { state: 'approved' });
    const input = record([...settled, wall]);
    const half = [result(cube(2.5, 2)), result(cube(2.5, 5)), result(cube(2.5, 8))];
    const apart = [result(cube(2.51, 2)), result(cube(2.51, 5)), result(cube(2.51, 8))];
    const pair = [result(cube(5, 3)), result(cube(5.1, 3))];
    const onWall = result(cube(7, 8));
    const out = mergeObjects(input, objectsRun(), RANGE, [...half, ...apart, ...pair, onWall], NOW);
    expect(out.counts).toEqual({ added: 6, replaced: 0, skipped: 3 });
    const ids = out.record.members.map((m) => m.id);
    for (const h of half) expect(ids).not.toContain(h.id);
    for (const a of [...apart, ...pair, onWall]) expect(ids).toContain(a.id);
  });
});

describe('UT-2638 採番は nextSeq.object で、候補・runId・objectify を付け、kind objects の実行の記録を先頭に足す', () => {
  it('a seq 3・4、nextSeq.object 5、wall 5 のまま、runs 100 件で先頭が objects', () => {
    const runs = Array.from({ length: 100 }, () => runRecord());
    const input = record([], { nextSeq: { wall: 5, floor: 1, ceiling: 1, column: 1, pipe: 1, object: 3 }, runs });
    const before = structuredClone(input);
    const r = objectsRun();
    const news = [result(cube(2)), result(cube(5))];
    const out = mergeObjects(input, r, RANGE, news, NOW);
    const added = out.record.members as BimObject[];
    expect(added.map((m) => m.seq)).toEqual([3, 4]);
    expect(out.record.nextSeq.object).toBe(5);
    expect(out.record.nextSeq.wall).toBe(5);
    for (const [i, m] of added.entries()) {
      expect(m.id).toBe(news[i]!.id);
      expect(m.state).toBe('candidate');
      expect(m.runId).toBe(r.runId);
      expect(m.changedBy).toBe('objectify');
      expect(m.changedAt).toBe(NOW);
      expect(m.name).toBeNull();
      expect(m.box).toEqual(news[i]!.box);
      expect(m.mesh).toEqual(news[i]!.mesh);
    }
    expect(out.record.runs).toHaveLength(100);
    expect(out.record.runs[0]).toEqual({ ...r, counts: { added: 2, replaced: 0, skipped: 0 } });
    expect(input).toEqual(before);
  });
  it('b nextSeq に object が無い記録(読みで 1)は seq 1', () => {
    const out = mergeObjects(record(), objectsRun(), RANGE, [result(cube(2))], NOW);
    expect((out.record.members[0] as BimObject).seq).toBe(1);
  });
});

describe('UT-2639 applyJoin は最初の ID の seq・name・external を残して形を替え、他の対象を除き、消えた・却下の対象は objectMissing', () => {
  const ext = { plateRecordId: 'P', equipmentKey: null, poiId: null };
  const make = () => {
    const a = objectMember({ seq: 2, name: '棚', external: ext, box: cube(2) });
    const b = objectMember({ seq: 3, box: cube(3) });
    const c = objectMember({ seq: 4, box: cube(4) });
    return { a, b, c };
  };
  it('a A だけが残り、形が結果の値で edited・join', () => {
    const { a, b, c } = make();
    const res = result(cube(3, 5, 1, 3), { id: a.id });
    const run = joinRun([a.id, b.id, c.id]);
    const v = value(applyJoin(record([a, b, c]), [a.id, b.id, c.id], res, run, NOW));
    expect(v.changed).toEqual([a.id]);
    expect(v.record.members).toHaveLength(1);
    const m = v.record.members[0] as BimObject;
    expect([m.id, m.seq, m.name, m.external]).toEqual([a.id, 2, '棚', ext]);
    expect([m.box, m.touching, m.nameCandidate, m.evidence, m.mesh, m.marks]).toEqual([res.box, res.touching, res.nameCandidate, res.evidence, res.mesh, res.marks]);
    expect([m.state, m.changedBy, m.changedAt]).toEqual(['edited', 'join', NOW]);
    expect(v.record.runs[0]).toEqual(run);
  });
  it('b B が消えた・c B が却下は objectMissing', () => {
    const { a, b, c } = make();
    const res = result(cube(3), { id: a.id });
    expect(reasonOf(applyJoin(record([a, c]), [a.id, b.id, c.id], res, joinRun([a.id, b.id, c.id]), NOW))).toBe('objectMissing');
    expect(reasonOf(applyJoin(record([a, { ...b, state: 'rejected' }, c]), [a.id, b.id, c.id], res, joinRun([a.id, b.id, c.id]), NOW))).toBe('objectMissing');
  });
});

describe('UT-2640 applySplit は keep を元の ID に、他方を新しい ID・次の通し番号・名前 null にし、両方を edited・split にする', () => {
  const ext = { plateRecordId: null, equipmentKey: 'E', poiId: null };
  it('a nextSeq.object 9 の記録の A を分ける', () => {
    const a = objectMember({ seq: 2, name: '棚', external: ext, box: cube(2) });
    const input = record([a], { nextSeq: { wall: 1, floor: 1, ceiling: 1, column: 1, pipe: 1, object: 9 } });
    const keep = result(cube(2, 5, 1, 0.5), { id: a.id, role: 'keep' });
    const other = result(cube(2.6, 5, 1, 0.4), { role: 'new' });
    const run = splitRun(a.id);
    const v = value(applySplit(input, a.id, keep, other, run, NOW));
    expect(v.changed).toEqual([a.id, other.id]);
    const [k, n] = v.record.members as BimObject[];
    expect([k!.id, k!.seq, k!.name, k!.external, k!.box]).toEqual([a.id, 2, '棚', ext, keep.box]);
    expect([n!.id, n!.seq, n!.name, n!.runId, n!.box]).toEqual([other.id, 9, null, run.runId, other.box]);
    expect(v.record.nextSeq.object).toBe(10);
    for (const m of [k!, n!]) expect([m.state, m.changedBy]).toEqual(['edited', 'split']);
  });
  it('b A が消えた・c A が却下は objectMissing', () => {
    const a = objectMember({ box: cube(2) });
    const keep = result(cube(2), { id: a.id, role: 'keep' });
    const other = result(cube(3), { role: 'new' });
    expect(reasonOf(applySplit(record([]), a.id, keep, other, splitRun(a.id), NOW))).toBe('objectMissing');
    expect(reasonOf(applySplit(record([{ ...a, state: 'rejected' }]), a.id, keep, other, splitRun(a.id), NOW))).toBe('objectMissing');
  });
});

describe('UT-W1411 mergeObjects・applyJoin・applySplit の空の記録と範囲の種類の分岐', () => {
  it('a 空の記録に 2 件は seq 1・2 と runs 1', () => {
    const empty: BimRecord = record();
    const out = mergeObjects(empty, objectsRun(), RANGE, [result(cube(2)), result(cube(4))], NOW);
    expect((out.record.members as BimObject[]).map((m) => m.seq)).toEqual([1, 2]);
    expect(out.record.runs).toHaveLength(1);
  });
  it('b floor の実行・c crop の実行はどちらも範囲の箱で判定する', () => {
    const inside = objectMember({ box: cube(2) });
    const outside = objectMember({ box: cube(2, 5, 9) });
    const floorRun = objectsRun(RANGE, { range: { kind: 'floor', building: 'A', name: '1F', floor: 0, zMin: -1, zMax: 4 } });
    for (const r of [floorRun, objectsRun()]) {
      const out = mergeObjects(record([inside, outside]), r, RANGE, [], NOW);
      expect(out.record.members).toEqual([outside]);
    }
  });
  it('d 2 番目の ID が最初と同じでも最初の ID を残す', () => {
    const a = objectMember({ box: cube(2) });
    const v = value(applyJoin(record([a]), [a.id, a.id], result(cube(2), { id: a.id }), joinRun([a.id, randomUUID()]), NOW));
    expect(v.record.members.map((m) => m.id)).toEqual([a.id]);
  });
});
