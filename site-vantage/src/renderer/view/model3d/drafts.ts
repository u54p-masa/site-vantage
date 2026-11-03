// 下書きの表(詳細設計 §14.8.3)。鍵「インスタンスの URL + サイト ID」→「記録の ID → {読んだ版, 保存で書く中身}」の純関数で、表は作り直して返す。
// UnsavedGuardService のメモリにだけ持ち、アプリの終了とレンダラの読み直しで消える。
import type { PlacementInput } from '../../../shared/model3d-api.ts';

export interface DraftEntry {
  /** 読んだ版(戻すときに今の版と比べる)。 */
  readonly version: string;
  /** 保存で書く中身。 */
  readonly content: PlacementInput;
}

export type DraftSet = ReadonlyMap<string, DraftEntry>;
export type DraftTable = ReadonlyMap<string, DraftSet>;

export const EMPTY_DRAFTS: DraftTable = new Map();

/** 表の鍵。URL は正規化の後の値(機能設計 §2.4.1)。 */
export function draftKey(instanceUrl: string, siteId: number): string {
  return `${instanceUrl}\n${siteId}`;
}

/** 呼び手が後で値を変えても表が変わらないよう写す。 */
function copyEntry(entry: DraftEntry): DraftEntry {
  return { version: entry.version, content: structuredClone(entry.content) };
}

/** 鍵へ入れる。同じ ID は置き換える。 */
export function putDrafts(table: DraftTable, key: string, entries: Iterable<readonly [string, DraftEntry]>): DraftTable {
  const set = new Map(table.get(key) ?? []);
  for (const [id, entry] of entries) set.set(id, copyEntry(entry));
  if (set.size === 0) return table;
  return new Map(table).set(key, set);
}

/** 鍵を取り出して表から消す。無ければ drafts が null。 */
export function takeDrafts(table: DraftTable, key: string): { readonly table: DraftTable; readonly drafts: DraftSet | null } {
  const drafts = table.get(key);
  if (drafts === undefined) return { table, drafts: null };
  const next = new Map(table);
  next.delete(key);
  return { table: next, drafts };
}

/** 全範囲の件数。 */
export function countDrafts(table: DraftTable): number {
  let n = 0;
  for (const set of table.values()) n += set.size;
  return n;
}
