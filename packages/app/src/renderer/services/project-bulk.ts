// プロジェクトエクスプローラーのまとめての表示の切り替えと POI のピンの純関数(詳細設計 §63.5.4、機能設計 §63.3.5)。
// 対象の集め方・1 件の判定・隠した POI の集合の更新と刈り込み・終わりの知らせだけを置く(DOM・Angular・各機能のサービスを知らない)。
// 実行(1 件ずつ待って呼ぶ・世代の確かめ・処理中の知らせ)は ProjectService.runBulk が持つ。移植元は mmview2 の project-explorer-bulk-visibility.ts。
import type { ProjectDoc, ProjectItem } from '../../shared/project-api.ts';
import { subtreeItems } from '../../shared/project-tree.ts';

/** 向き(すべて表示 / すべて非表示)。 */
export type BulkDirection = 'show' | 'hide';

/** 1 件ずつ切り替える種類(POI は集合の置き換えで済ませるので入らない)。 */
export type BulkKind = 'model3d' | 'hideVolume' | 'measure';

export interface BulkItem {
  readonly kind: BulkKind;
  readonly ref: string;
}

/** 集めた対象(POI の ID の並びと、1 件ずつ切り替える対象の並び。どちらもツリーの表示の順)。 */
export interface BulkTargets {
  readonly poiIds: readonly number[];
  readonly items: readonly BulkItem[];
}

const BULK_KINDS: ReadonlySet<string> = new Set<BulkKind>(['model3d', 'hideVolume', 'measure']);

/**
 * 対象を集める: そのノードの下のアイテムをツリーの表示の順にたどり、参照切れ(isBroken が真)を除いた POI・3D モデル・領域削除・計測を採る。
 * ビュープリセット・前の版の視点・体積の記録・関連プロジェクトは採らない。同じ鍵のアイテムはサイトの中で 1 つなので重ならない(REQ-1004)。
 */
export function collectBulkTargets(doc: ProjectDoc, nodeId: string, isBroken: (item: ProjectItem) => boolean): BulkTargets {
  const poiIds: number[] = [];
  const items: BulkItem[] = [];
  for (const item of subtreeItems(doc, nodeId)) {
    if (item.kind === 'viewpoint' || item.kind === 'related' || isBroken(item)) continue;
    if (item.kind === 'poi') {
      const id = Number(item.ref);
      if (Number.isSafeInteger(id)) poiIds.push(id);
    } else if (BULK_KINDS.has(item.kind)) {
      items.push({ kind: item.kind as BulkKind, ref: item.ref });
    }
  }
  return { poiIds, items };
}

/**
 * 1 件の判定。上の行が先に効く。
 * - `keep`: 今の状態が目的と同じ(済み)
 * - `blocked`: 押せない状態(済み・失敗に数える)
 * - `limited`: 領域削除を有効にする向きで、上限に当たった(済み。失敗に数えない)
 * - `switch`: 切り替える
 */
export type BulkJudgement = 'keep' | 'blocked' | 'limited' | 'switch';

export function judgeBulkItem(input: { readonly direction: BulkDirection; readonly on: boolean; readonly blocked: boolean; readonly limitReached: boolean; readonly kind: BulkKind }): BulkJudgement {
  if (input.on === (input.direction === 'show')) return 'keep';
  if (input.blocked) return 'blocked';
  if (input.kind === 'hideVolume' && input.direction === 'show' && input.limitReached) return 'limited';
  return 'switch';
}

/** 隠した POI の集合の次の値: 非表示なら対象を足し、表示なら対象を除く。元の集合は書き換えない。 */
export function nextHiddenPois(current: ReadonlySet<number>, direction: BulkDirection, poiIds: readonly number[]): ReadonlySet<number> {
  const next = new Set(current);
  for (const id of poiIds) {
    if (direction === 'hide') next.add(id);
    else next.delete(id);
  }
  return next;
}

/** 隠した POI の集合の刈り込み: 文書のどのノードにも POI のアイテムとして入っていない ID を外す。外すものが無ければ同じ値を返す。 */
export function pruneHiddenPois(hidden: ReadonlySet<number>, doc: ProjectDoc): ReadonlySet<number> {
  if (hidden.size === 0) return hidden;
  const inTree = new Set(doc.items.flatMap((i) => (i.kind === 'poi' ? [Number(i.ref)] : [])));
  const kept = [...hidden].filter((id) => inTree.has(id));
  return kept.length === hidden.size ? hidden : new Set(kept);
}

/** 区画の知らせの行(まとめての切り替え)。next があれば空白を挟んで続ける。 */
export interface BulkNotice {
  readonly key: string;
  readonly params: Readonly<Record<string, number>>;
  readonly next?: BulkNotice;
}

export const BULK_PROGRESS_KEY = 'project.bulkProgress';
export const BULK_FAILED_KEY = 'project.bulkFailed';
/** 除去の上限の文(スペースクリアの区画の上限の知らせと同じ文)。 */
export const BULK_LIMIT_KEY = 'hideVolume.notice.hideLimit';

/** 終わりの知らせ: 失敗があれば失敗の文、上限に当たれば上限の文、両方なら続けて出す。どちらも無ければ null(処理中の文を消す)。 */
export function bulkEndNotice(input: { readonly failed: number; readonly limitReached: boolean; readonly maxEnabled: number }): BulkNotice | null {
  const limit: BulkNotice = { key: BULK_LIMIT_KEY, params: { max: input.maxEnabled } };
  if (input.failed > 0) {
    const failed: BulkNotice = { key: BULK_FAILED_KEY, params: { n: input.failed } };
    return input.limitReached ? { ...failed, next: limit } : failed;
  }
  return input.limitReached ? limit : null;
}
