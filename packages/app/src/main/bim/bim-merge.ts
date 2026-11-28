// 実行の結果を部材の記録へ当てる(詳細設計 §18.4.2、機能設計 §17.10.3)。純関数。
// 1. 範囲の候補を除く 2. 確定・却下の部材と同じ部材を作らない 3. 新しい部材を候補として採番して足す 4. 実行の記録を足す。
// 部材の ID と通し番号を振るのはこの関数だけ。入力の記録と部材を書き換えない。
import {
  BIM_LIMITS,
  isBimKind,
  type BimFitRunRecord,
  type BimFittedMember,
  type BimMember,
  type BimNextSeq,
  type BimRecord,
  type BimRunCounts,
  type BimRunRecord,
  type BimShape,
} from '../../shared/bim-api.ts';
import { inRange, sameMember } from '../../shared/bim-match.ts';
import type { CropBox } from '../../shared/crop.ts';

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** 当てはめの部材(オブジェクトなど他の種類は持たない)。オブジェクト(§20)は範囲の除きにも同じ部材の判定にも入れない。 */
const isFitMember = (m: { readonly kind: string }): m is BimMember => isBimKind(m.kind);

/**
 * 実行の結果を記録へ当てた新しい記録と件数を返す。rangeBox は実行の範囲の箱(クロップの箱か階の箱。どちらも箱で範囲の中を判定する)。
 * newId は部材の ID を 1 つずつ返す。now は ISO 8601。
 */
export function mergeRun(
  record: BimRecord,
  run: Omit<BimFitRunRecord, 'counts'>,
  rangeBox: CropBox,
  fitted: readonly BimFittedMember[],
  newId: () => string,
  now: string,
): { readonly record: BimRecord; readonly counts: BimRunCounts } {
  // 1. 範囲の中の候補を除く。範囲の外の候補・確定・却下・オブジェクトは残す。
  const kept = record.members.filter((m) => !(isFitMember(m) && m.state === 'candidate' && inRange(m as BimShape, rangeBox)));
  const replaced = record.members.length - kept.length;
  // 2. 確定・却下の部材と同じ部材を作らない(新しい部材どうしは判定しない)。
  const settled = kept.filter((m) => isFitMember(m) && m.state !== 'candidate') as BimShape[];
  const nextSeq: Record<string, number> = { ...record.nextSeq };
  const added: BimMember[] = [];
  let skipped = 0;
  for (const f of fitted) {
    if (settled.some((s) => sameMember(s, f))) {
      skipped += 1;
      continue;
    }
    // 3. 採番して候補として足す。
    const seq = nextSeq[f.kind] ?? 1;
    nextSeq[f.kind] = seq + 1;
    added.push({
      id: newId(),
      kind: f.kind,
      seq,
      params: clone(f.params),
      state: 'candidate',
      fitted: clone(f.params),
      defaultThickness: f.defaultThickness,
      evidence: clone(f.evidence),
      external: { plateRecordId: null, equipmentKey: null, poiId: null },
      runId: run.runId,
      changedAt: now,
      changedBy: 'fit',
    } as BimMember);
  }
  const counts: BimRunCounts = { added: added.length, replaced, skipped };
  // 4. 実行の記録を先頭に足し、古いものから捨てる。
  const runs: BimRunRecord[] = [{ ...clone(run), counts }, ...record.runs].slice(0, BIM_LIMITS.runs);
  return { record: { ...record, members: [...kept, ...added], nextSeq: nextSeq as BimNextSeq, runs }, counts };
}
