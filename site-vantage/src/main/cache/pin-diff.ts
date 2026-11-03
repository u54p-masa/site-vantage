// PIN の控えと IVION の現況の差分と、取り直しの後の見積もり(詳細設計 §8.6.3)。純関数だけを置く。
import type { PinDiffView } from '../../shared/cache-api.ts';

/** 点群の比べる項目(データセットごと)。 */
export interface CloudDiffItem {
  readonly datasetId: number;
  readonly version: string;
  readonly hierarchyDigest: string;
  readonly bytes: number;
  readonly complete: boolean;
  /** 座標変換(affine_ref_sys)の本文の SHA-256。版に入らないのでデータセットの変更として比べる。 */
  readonly transformSha?: string;
}

/** ファイルの比べる項目(.nvr・2D マップの画像・アイコン)。id は storage_file_path か参照。 */
export interface FileDiffItem {
  readonly id: string;
  readonly etag: string | null;
  readonly size: number;
  readonly complete: boolean;
}

/** API の応答の比べる項目。id は種類(とデータセット)。 */
export interface ApiDiffItem {
  readonly id: string;
  readonly sha256: string;
  readonly size: number;
  readonly complete: boolean;
}

/** パノラマ写真の控え・現況の形(pin-ledger の ImageSnapshot と同じ項目)。 */
export interface PanoDiffItem {
  readonly storage_file_path: string;
  readonly etag: string | null;
  readonly size: number;
  readonly complete: boolean;
}

export interface PinDiff extends PinDiffView {
  /** complete でない控えの項目(差分に数えず、取り直しの対象にする)。点群はデータセット ID、パノラマ写真は storage_file_path。 */
  readonly missing: readonly (number | string)[];
  /** 変更と削除の項目(取り直しで古い記録の所属を外す)。 */
  readonly changedIds: readonly (number | string)[];
  readonly removedIds: readonly (number | string)[];
}

interface Item<Id> {
  readonly id: Id;
  readonly bytes: number;
  readonly complete: boolean;
}

function diffItems<Id, T extends Item<Id>>(snapshot: readonly T[], current: readonly T[], changed: (before: T, after: T) => boolean): PinDiff {
  const before = new Map(snapshot.map((s) => [s.id, s]));
  const after = new Map(current.map((c) => [c.id, c]));
  const added = { count: 0, bytes: 0 };
  const change = { count: 0, bytes: 0, oldBytes: 0 };
  const removed = { count: 0, bytes: 0 };
  const missing: Id[] = [];
  const changedIds: Id[] = [];
  const removedIds: Id[] = [];
  for (const [id, b] of before) {
    const a = after.get(id);
    if (!b.complete) {
      if (a !== undefined) missing.push(id);
      continue;
    }
    if (a === undefined) {
      removed.count++;
      removed.bytes += b.bytes;
      removedIds.push(id);
    } else if (changed(b, a)) {
      change.count++;
      change.bytes += a.bytes;
      change.oldBytes += b.bytes;
      changedIds.push(id);
    }
  }
  for (const [id, a] of after) {
    if (before.has(id)) continue;
    added.count++;
    added.bytes += a.bytes;
  }
  return { added, changed: change, removed, refetchBytes: added.bytes + change.bytes, removeBytes: removed.bytes, missing: missing as (number | string)[], changedIds: changedIds as (number | string)[], removedIds: removedIds as (number | string)[] };
}

/** 点群: データセット単位。版か全階層のハッシュが違えば変更。 */
export function diffCloud(snapshot: readonly CloudDiffItem[], current: readonly CloudDiffItem[]): PinDiff {
  const wrap = (s: CloudDiffItem) => ({ ...s, id: s.datasetId });
  return diffItems(snapshot.map(wrap), current.map(wrap), (b, a) => b.version !== a.version || b.hierarchyDigest !== a.hierarchyDigest || (b.transformSha !== undefined && a.transformSha !== undefined && b.transformSha !== a.transformSha));
}

/** パノラマ写真: .nvr 単位。両側に ETag があれば ETag、無ければ大きさで比べる。 */
export function diffPano(snapshot: readonly PanoDiffItem[], current: readonly PanoDiffItem[]): PinDiff {
  return diffFiles(
    snapshot.map((s) => ({ ...s, id: s.storage_file_path })),
    current.map((s) => ({ ...s, id: s.storage_file_path })),
  );
}

/** ファイル(.nvr・2D マップ・アイコン): 両側に ETag があれば ETag、無ければ大きさで比べる。 */
export function diffFiles(snapshot: readonly FileDiffItem[], current: readonly FileDiffItem[]): PinDiff {
  const wrap = (s: FileDiffItem) => ({ ...s, bytes: s.size });
  return diffItems(snapshot.map(wrap), current.map(wrap), (b, a) => (b.etag !== null && a.etag !== null ? b.etag !== a.etag : b.size !== a.size));
}

/** API の応答: 本文の SHA-256 で比べる。 */
export function diffApi(snapshot: readonly ApiDiffItem[], current: readonly ApiDiffItem[]): PinDiff {
  const wrap = (s: ApiDiffItem) => ({ ...s, bytes: s.size });
  return diffItems(snapshot.map(wrap), current.map(wrap), (b, a) => b.sha256 !== a.sha256);
}

/** 差分を足し合わせる(点群の側はデータセット・2D マップ・API の応答・アイコンの和)。 */
export function sumDiffs(diffs: readonly PinDiff[]): PinDiff {
  const part = (f: (d: PinDiff) => { count: number; bytes: number }) => ({ count: diffs.reduce((s, d) => s + f(d).count, 0), bytes: diffs.reduce((s, d) => s + f(d).bytes, 0) });
  return {
    added: part((d) => d.added),
    changed: { ...part((d) => d.changed), oldBytes: diffs.reduce((s, d) => s + d.changed.oldBytes, 0) },
    removed: part((d) => d.removed),
    refetchBytes: diffs.reduce((s, d) => s + d.refetchBytes, 0),
    removeBytes: diffs.reduce((s, d) => s + d.removeBytes, 0),
    missing: diffs.flatMap((d) => d.missing),
    changedIds: diffs.flatMap((d) => d.changedIds),
    removedIds: diffs.flatMap((d) => d.removedIds),
  };
}

/** 差分があるか(complete でない控えは数えない)。 */
export const hasDiff = (diff: PinDiffView): boolean => diff.added.count + diff.changed.count + diff.removed.count > 0;

/** 取り直しの後の見積もり: 今 − 削除 − 変更の古い分 + 追加 + 変更の新しい分。 */
export const estimateAfter = (now: number, diff: PinDiffView): number => now - diff.removed.bytes - diff.changed.oldBytes + diff.added.bytes + diff.changed.bytes;

/** 行に載せる形(項目の ID を除く)。 */
export const diffView = (diff: PinDiffView): PinDiffView => ({ added: diff.added, changed: diff.changed, removed: diff.removed, refetchBytes: diff.refetchBytes, removeBytes: diff.removeBytes });
