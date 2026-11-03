// 実行の結果を既存の記録と合わせ、書く計画を作る純関数(詳細設計 §16.7.3、機能設計 §15.7.3)。SQL を読まない(候補の記録は先に読んで渡す)。
// まとめを代表の良さの高い順に処理し、同じグループ(版は問わない)の候補を linkable で絞って中心の最も近い 1 件に当てる。1 件の記録に合わせるまとめは 1 つまで。
// 当たった記録の状態ごと: 除外は読みを足さない。確認済み・人が直したは文字列などを変えず読みを足し、代表の鍵が記録の鍵と違えば食い違いを立てる。
// 未確認は残した読みと足した読みの和で代表・確度・位置を決め直す(shared/plate-cluster.ts の decideReadings)。
import type { ClusterResult, PlateShape, Reading, RecordState, ReviewState, Vec3Tuple } from '../../shared/plate-api.ts';
import { decideReadings, KEEP_READINGS, linkable, type Decision } from '../../shared/plate-cluster.ts';
import { length, sub } from '../../shared/plate-frame.ts';
import type { DirectionKind } from '../../shared/plate-group.ts';

/** 合わせに使う読み(既存の読みは読みの表から、新しい読みは切り出しの控えから組む)。id は読みの ID。 */
export interface MergeReading {
  readonly id: string;
  readonly imageId: number;
  readonly quality: number;
  readonly shape: PlateShape;
  readonly reading: Reading;
}

/** 候補の記録(同じグループ ID で中心の格子が隣り合う記録。除外を含む)。 */
export interface MergeCandidate {
  readonly id: string;
  readonly groupId: string;
  readonly state: RecordState;
  readonly review: ReviewState;
  /** 記録の今の文字列(人が直したものを含む)の鍵。 */
  readonly matchKey: string;
  readonly conflict: boolean;
  readonly shape: PlateShape;
  readonly representativeId: string | null;
  readonly readings: readonly MergeReading[];
}

/** 実行のまとめ 1 つと、その読み(読みの ID を振ったもの。cluster.readings と同じ順)。 */
export interface MergeCluster {
  readonly cluster: ClusterResult;
  readonly readings: readonly MergeReading[];
}

export interface MergeInput {
  readonly clusters: readonly MergeCluster[];
  readonly candidates: readonly MergeCandidate[];
  /** まとめる距離(m)。 */
  readonly maxDistance: number;
  /** グループの向きの読み方(まとめのグループの写しの定義から)。 */
  readonly directionOf: (groupId: string) => DirectionKind;
  readonly newId: () => string;
}

/** 新しい記録。representative は読みの ID(読みが無ければ null)。 */
export interface PlanNew {
  readonly recordId: string;
  readonly clusterIndex: number;
  readonly representative: string | null;
  readonly addReadings: readonly string[];
}

/** 未確認の記録の決め直し。decision の representative と keep は読みの ID。 */
export interface PlanRedecide {
  readonly mode: 'redecide';
  readonly recordId: string;
  readonly clusterIndex: number;
  readonly decision: Decision;
  readonly addReadings: readonly string[];
  readonly removeReadings: readonly string[];
}

/** 確認済み・人が直したの記録に読みを足す(文字列・項目・グループ・向きを変えない)。 */
export interface PlanAppend {
  readonly mode: 'append';
  readonly recordId: string;
  readonly clusterIndex: number;
  readonly conflict: boolean;
  readonly addReadings: readonly string[];
  readonly removeReadings: readonly string[];
}

export interface MergePlan {
  readonly newRecords: readonly PlanNew[];
  readonly updates: readonly (PlanRedecide | PlanAppend)[];
  /** 除外の記録に当たったまとめ(記録を変えない)。 */
  readonly excluded: readonly { readonly recordId: string; readonly clusterIndex: number }[];
  readonly counts: { readonly newRecords: number; readonly mergedRecords: number; readonly excludedHits: number };
}

const distance = (a: Vec3Tuple, b: Vec3Tuple): number => length(sub(a, b));

/** まとめの代表の読み(無ければ null)。 */
function representativeOf(c: MergeCluster): MergeReading | null {
  const rep = c.cluster.representative;
  if (rep === null) return null;
  const i = c.cluster.readings.findIndex((r) => r.cropId === rep);
  return i < 0 ? null : (c.readings[i] ?? null);
}

/** 残す読み: 代表(切らない)と、良さの高い順の他の読みで合わせて 4 つまで。同じ良さは画像 ID の昇順、ID の順。 */
export function keepReadings(readings: readonly MergeReading[], representativeId: string | null): string[] {
  const rep = readings.find((r) => r.id === representativeId) ?? null;
  const others = readings
    .filter((r) => r !== rep)
    .sort((a, b) => b.quality - a.quality || a.imageId - b.imageId || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return rep === null ? others.slice(0, KEEP_READINGS).map((r) => r.id) : [rep.id, ...others.slice(0, KEEP_READINGS - 1).map((r) => r.id)];
}

/** 計画を作る(§16.7.3)。 */
export function planMerge(input: MergeInput): MergePlan {
  const order = input.clusters
    .map((c, index) => ({ c, index, quality: representativeOf(c)?.quality ?? 0 }))
    .sort((a, b) => b.quality - a.quality || a.index - b.index);
  const used = new Set<string>();
  const newRecords: PlanNew[] = [];
  const updates: (PlanRedecide | PlanAppend)[] = [];
  const excluded: { recordId: string; clusterIndex: number }[] = [];

  for (const { c, index } of order) {
    const target = { groupId: c.cluster.groupSnapshot.groupId, shape: c.cluster.shape };
    let hit: MergeCandidate | null = null;
    let best = Infinity;
    for (const r of input.candidates) {
      if (used.has(r.id) || !linkable(target, { groupId: r.groupId, shape: r.shape }, input.maxDistance)) continue;
      const d = distance(r.shape.center, target.shape.center);
      // 距離が同じなら記録の ID の順(決まった結果にするため)。
      if (d < best || (d === best && hit !== null && r.id < hit.id)) {
        best = d;
        hit = r;
      }
    }

    const added = c.readings.map((r) => r.id);
    if (hit === null) {
      newRecords.push({ recordId: input.newId(), clusterIndex: index, representative: representativeOf(c)?.id ?? null, addReadings: added });
      continue;
    }
    used.add(hit.id);
    if (hit.state === 'excluded') {
      excluded.push({ recordId: hit.id, clusterIndex: index });
      continue;
    }
    const existing = hit.readings.map((r) => r.id);
    if (hit.review === 'unconfirmed') {
      const all = [...hit.readings, ...c.readings];
      const decision = decideReadings(
        all.map((r) => ({ id: r.id, imageId: r.imageId, quality: r.quality, shape: r.shape, reading: r.reading })),
        input.directionOf(c.cluster.groupSnapshot.groupId),
      );
      const keep = new Set(decision.keep);
      updates.push({
        mode: 'redecide',
        recordId: hit.id,
        clusterIndex: index,
        decision,
        addReadings: added.filter((id) => keep.has(id)),
        removeReadings: existing.filter((id) => !keep.has(id)),
      });
      continue;
    }
    const keep = new Set(keepReadings([...hit.readings, ...c.readings], hit.representativeId));
    const repKey = representativeOf(c)?.reading.key ?? '';
    updates.push({
      mode: 'append',
      recordId: hit.id,
      clusterIndex: index,
      // 立てた印は人が直す・確認済みにするまで残す。代表の鍵が空(読めない)のまとめでは立てない。
      conflict: hit.conflict || (repKey !== '' && repKey !== hit.matchKey),
      addReadings: added.filter((id) => keep.has(id)),
      removeReadings: existing.filter((id) => !keep.has(id)),
    });
  }

  return {
    newRecords,
    updates,
    excluded,
    counts: { newRecords: newRecords.length, mergedRecords: updates.length, excludedHits: excluded.length },
  };
}
