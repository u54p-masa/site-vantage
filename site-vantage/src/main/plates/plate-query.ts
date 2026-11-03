// 一覧の問い合わせの SQL と束縛の値(詳細設計 §16.8.5)と、検索の列 search の値(§16.8.2)を作る純関数。
// SQL は条件から決まった形の文と束縛の値の組で作り、利用者の値を SQL の文字列に埋めない。
// 語は前後の空白を除いて NFKC と小文字にし、LIKE の % と _ と \ を逃がす。取り違えやすい字の寄せは当てない(人が打った字のとおりに探す)。
import { ITEM_COLUMNS, type GroupDef, type ItemColumn } from '../../shared/plate-group.ts';
import type { PlateFilter, PlateSort } from '../../shared/plate-api.ts';

/** search の列の区切り(U+001F)。 */
export const SEARCH_SEPARATOR = '\u001f';

export type SqlValue = string | number | null;

export interface SqlStatement {
  readonly sql: string;
  readonly params: readonly SqlValue[];
}

export type RecordColumns = Readonly<Record<ItemColumn, string | null>>;

/** 検索の寄せ(NFKC と小文字)。 */
export const foldSearch = (s: string): string => s.normalize('NFKC').toLowerCase();

/** 記録の search の値: 文字列・共通の列・共通の列に写さない項目の値を U+001F でつなぐ(空の値は入れない)。 */
export function buildSearch(text: string, columns: RecordColumns, items: Readonly<Record<string, string>>, def: Pick<GroupDef, 'items'>): string {
  const mapped = new Set(def.items.filter((i) => i.column !== null).map((i) => i.key));
  const parts = [text, ...ITEM_COLUMNS.map((c) => columns[c] ?? ''), ...Object.entries(items).filter(([k]) => !mapped.has(k)).map(([, v]) => v)];
  return parts.filter((p) => p.length > 0).map(foldSearch).join(SEARCH_SEPARATOR);
}

/** LIKE の特殊な字(%・_・\)を \ で逃がす。 */
export const escapeLike = (word: string): string => word.replace(/[\\%_]/g, (c) => `\\${c}`);

/** 一覧の行の列(record と、その写しの版と色)。 */
export const RECORD_SELECT = 'SELECT r.*, g.rev AS snapshot_rev, g.color AS snapshot_color FROM record r JOIN group_snapshot g ON g.id = r.snapshot_id';

/** 絞り込みの WHERE(条件が無ければ空の文)。 */
export function buildWhere(filter: PlateFilter): SqlStatement {
  const conds: string[] = [];
  const params: SqlValue[] = [];
  if (filter.groupId !== null) {
    conds.push('r.group_id = ?');
    params.push(filter.groupId);
  }
  if (!filter.includeExcluded) conds.push(`r.state = 'normal'`);
  const inSet = (column: string, values: readonly string[]): void => {
    if (values.length === 0) return;
    conds.push(`${column} IN (${values.map(() => '?').join(', ')})`);
    params.push(...values);
  };
  inSet('r.confidence', filter.confidence);
  inSet('r.review', filter.review);
  inSet('r.place', filter.place);
  if (filter.conflictOnly) conds.push('r.conflict = 1');
  const word = foldSearch(filter.word.trim());
  if (word.length > 0) {
    conds.push(`r.search LIKE '%' || ? || '%' ESCAPE '\\'`);
    params.push(escapeLike(word));
  }
  return { sql: conds.length === 0 ? '' : ` WHERE ${conds.join(' AND ')}`, params };
}

const ORDER_BY: Readonly<Record<PlateSort, string>> = {
  updated: ' ORDER BY r.updated_at DESC, r.id',
  text: ' ORDER BY r.normalized, r.id',
  confidence: ` ORDER BY CASE r.confidence WHEN 'high' THEN 0 WHEN 'mid' THEN 1 WHEN 'review' THEN 2 ELSE 3 END, r.updated_at DESC, r.id`,
};

export interface RecordQuery {
  readonly rows: SqlStatement;
  readonly count: SqlStatement;
}

/** 一覧の 1 回分(LIMIT と OFFSET)と総数の文。 */
export function buildRecordQuery(filter: PlateFilter, sort: PlateSort, offset: number, limit: number): RecordQuery {
  const where = buildWhere(filter);
  return {
    rows: { sql: `${RECORD_SELECT}${where.sql}${ORDER_BY[sort]} LIMIT ? OFFSET ?`, params: [...where.params, limit, offset] },
    count: { sql: `SELECT COUNT(*) AS n FROM record r${where.sql}`, params: where.params },
  };
}

/** CSV の書き出しの範囲: 'all' か条件。どちらも除外した記録を含めない(条件の「除外したものを出す」を無視する。§16.10)。 */
export type ExportTarget = 'all' | PlateFilter;

export const ALL_FILTER: PlateFilter = { groupId: null, includeExcluded: false, confidence: [], review: [], place: [], conflictOnly: false, word: '' };

/** CSV の書き出しの文(範囲なし。代表の読みの画像 ID を足す)。 */
export function buildExportQuery(target: ExportTarget, sort: PlateSort): SqlStatement {
  const filter = target === 'all' ? ALL_FILTER : { ...target, includeExcluded: false };
  const where = buildWhere(filter);
  return {
    sql: `SELECT r.*, g.rev AS snapshot_rev, g.color AS snapshot_color, g.name AS snapshot_name, rd.image_id AS representative_image_id FROM record r JOIN group_snapshot g ON g.id = r.snapshot_id LEFT JOIN reading rd ON rd.id = r.representative_id${where.sql}${ORDER_BY[sort]}`,
    params: where.params,
  };
}

/** データベースにある全部のグループの写しの最新の版(削除したグループを切り替えに出すため)。 */
export const LATEST_GROUPS_SQL = 'SELECT g.group_id, g.name, g.color FROM group_snapshot g WHERE g.rev = (SELECT MAX(h.rev) FROM group_snapshot h WHERE h.group_id = g.group_id) ORDER BY g.group_id';
