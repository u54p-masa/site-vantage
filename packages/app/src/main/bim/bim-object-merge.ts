// 実行の結果を記録へ当てる(詳細設計 §20.4.3、機能設計 §19.9.3)。オブジェクト化の mergeObjects(範囲の候補のオブジェクトを除く → 同じ物を作らない →
// 候補として足す → 実行の記録を足す)と、つなぐ・分けるの applyJoin・applySplit。純関数。入力の記録を書き換えない。
import { BIM_LIMITS, type BimEditRunRecord, type BimNextSeq, type BimObjectsRunRecord, type BimRecord, type BimRecordMember, type BimRunCounts, type BimRunRecord } from '../../shared/bim-api.ts';
import { boxOverlapVolume, objectInRange } from '../../shared/bim-object-geometry.ts';
import type { BimObject } from '../../shared/bim-object-api.ts';
import type { CropBox } from '../../shared/crop.ts';
import { type Result, err, ok } from '../../shared/result.ts';
import type { BimObjectResult } from './bim-objects.ts';

/** 同じ物とする体積の重なりの割合(小さいほうの体積に対して。機能設計 §19.9.3)。 */
export const SAME_OBJECT_RATIO = 0.5;

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const isObject = (m: BimRecordMember): m is BimObject => m.kind === 'object';
const volume = (b: BimObject['box']): number => b.size[0] * b.size[1] * b.size[2];
const objectMissing = (): Result<never> => err('bim', { reason: 'objectMissing' });
const EMPTY_EXTERNAL = { plateRecordId: null, equipmentKey: null, poiId: null } as const;

/** 結果の形の項目(形・外接箱・接している部材・名前の候補・根拠・ファイル)を写す。 */
const shapeOf = (r: BimObjectResult): Pick<BimObject, 'nameCandidate' | 'box' | 'touching' | 'points' | 'meshing' | 'evidence' | 'mesh' | 'marks'> => ({
  nameCandidate: clone(r.nameCandidate),
  box: clone(r.box),
  touching: [...r.touching],
  points: r.points,
  meshing: clone(r.meshing),
  evidence: clone(r.evidence),
  mesh: { ...r.mesh },
  marks: { ...r.marks },
});

const withRun = (record: BimRecord, run: BimRunRecord): BimRunRecord[] => [clone(run), ...record.runs].slice(0, BIM_LIMITS.runs);

/**
 * オブジェクト化の結果を当てる。box は実行の範囲の箱(objectInRange で範囲の候補を除く)。同じ物は記録の承認・人が直した・却下のオブジェクトと
 * boxOverlapVolume が小さいほうの体積の 0.5 以上のもの。採番は nextSeq.object、state candidate・changedBy objectify。実行の記録を先頭に足す(100 件まで)。
 */
export function mergeObjects(
  record: BimRecord,
  run: Omit<BimObjectsRunRecord, 'counts'>,
  box: CropBox,
  objects: readonly BimObjectResult[],
  now: string,
): { readonly record: BimRecord; readonly counts: BimRunCounts } {
  // 1. 範囲の中の候補のオブジェクトを除く(部材には触れない)。
  const kept = record.members.filter((m) => !(isObject(m) && m.state === 'candidate' && objectInRange(m, box)));
  const replaced = record.members.length - kept.length;
  // 2. 確定・却下のオブジェクトと同じ物を作らない(新しいオブジェクトどうしは比べない)。
  const settled = kept.filter((m): m is BimObject => isObject(m) && m.state !== 'candidate');
  let seq = record.nextSeq.object;
  const added: BimObject[] = [];
  let skipped = 0;
  for (const o of objects) {
    if (settled.some((s) => boxOverlapVolume(s.box, o.box) >= SAME_OBJECT_RATIO * Math.min(volume(s.box), volume(o.box)))) {
      skipped += 1;
      continue;
    }
    // 3. 採番して候補として足す。
    added.push({ id: o.id, kind: 'object', seq: seq++, state: 'candidate', name: null, ...shapeOf(o), external: { ...EMPTY_EXTERNAL }, runId: run.runId, changedAt: now, changedBy: 'objectify' });
  }
  const counts: BimRunCounts = { added: added.length, replaced, skipped };
  // 4. 実行の記録を先頭に足す。
  const nextSeq: BimNextSeq = { ...record.nextSeq, object: seq };
  return { record: { ...record, members: [...kept, ...added], nextSeq, runs: withRun(record, { ...run, counts }) }, counts };
}

/** 対象が記録にあって却下でないか。 */
const live = (record: BimRecord, id: string): BimObject | null => {
  const m = record.members.find((x) => x.id === id);
  return m !== undefined && isObject(m) && m.state !== 'rejected' ? m : null;
};

/** つなぐの結果を当てる。対象のどれかが無い・却下なら objectMissing。変えた ID は残した最初の ID。実行の記録を先頭に足す。 */
export function applyJoin(
  record: BimRecord,
  ids: readonly string[],
  object: BimObjectResult,
  run: Extract<BimEditRunRecord, { kind: 'join' }>,
  now: string,
): Result<{ readonly record: BimRecord; readonly changed: readonly string[] }> {
  const first = ids[0];
  if (first === undefined || ids.some((id) => live(record, id) === null)) return objectMissing();
  const base = live(record, first)!;
  const drop = new Set(ids.slice(1));
  drop.delete(first);
  const joined: BimObject = { ...base, ...shapeOf(object), state: 'edited', runId: run.runId, changedAt: now, changedBy: 'join' };
  const members = record.members.filter((m) => !drop.has(m.id)).map((m) => (m.id === first ? joined : m));
  return ok({ record: { ...record, members, runs: withRun(record, run) }, changed: [first] });
}

/** 分けるの結果を当てる。対象が無い・却下なら objectMissing。keep を元の ID に、other(新しい ID は結果で振ったもの)を次の通し番号で足す。変えた ID は [元, 新]。 */
export function applySplit(
  record: BimRecord,
  id: string,
  keep: BimObjectResult,
  other: BimObjectResult,
  run: Extract<BimEditRunRecord, { kind: 'split' }>,
  now: string,
): Result<{ readonly record: BimRecord; readonly changed: readonly string[] }> {
  const base = live(record, id);
  if (base === null) return objectMissing();
  const kept: BimObject = { ...base, ...shapeOf(keep), state: 'edited', runId: run.runId, changedAt: now, changedBy: 'split' };
  const seq = record.nextSeq.object;
  const added: BimObject = { id: other.id, kind: 'object', seq, state: 'edited', name: null, ...shapeOf(other), external: { ...EMPTY_EXTERNAL }, runId: run.runId, changedAt: now, changedBy: 'split' };
  const members = [...record.members.map((m) => (m.id === id ? kept : m)), added];
  const nextSeq: BimNextSeq = { ...record.nextSeq, object: seq + 1 };
  return ok({ record: { ...record, members, nextSeq, runs: withRun(record, run) }, changed: [id, other.id] });
}
