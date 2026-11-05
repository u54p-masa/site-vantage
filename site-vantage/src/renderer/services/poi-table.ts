// POIツールの純関数(詳細設計 §26.3)。一覧の並び・絞り込み、エクスポートの表、POIリンク書出し・インポートの突き合わせ、一括編集の差分。
// 写す元は mmview2 の poi/poi-list-order.ts・poi-items.service.ts・poi-export.service.ts・poi-writeback.service.ts・poi-import.service.ts・poi-batch-edit-dialog.ts。
import type { PoiList, PoiTypeView, PoiView } from '../../shared/bridge-api.ts';
import type { Vec3 } from '../../shared/node-box.ts';
import { NEW_POI_ORIENTATION, type PoiCreate, type PoiGroupNode, type PoiUpdate, UNREGISTERED_LOCATION, isUnregistered } from '../../shared/poi-api.ts';
import { type HtmlNode, htmlToText, pickLocalized } from './poi-text.ts';

/** 種別の無い POI のグループ名・種別名(mmview2 と同じ)。 */
export const NO_TYPE_MARK = '㊙';

const INTERNAL_MODELS: ReadonlySet<string> = new Set(['mmviewProject', 'mmviewPcHideVolume', 'mmviewExplorerNode']);

/** mmview2 の他の機能が内部で使う POI(一覧から除く。mmview2 poi-tools REQ-2)。 */
export function isInternalPoi(attributes: Readonly<Record<string, string>>): boolean {
  const model = attributes['RvcPoiModel'];
  return (model !== undefined && INTERNAL_MODELS.has(model)) || attributes['mmviewRouteManaged'] === 'True';
}

export interface ToolRow {
  readonly id: number;
  readonly title: string;
  readonly typeName: string;
  readonly groupName: string;
  /** 「グループ名>種別名」。 */
  readonly typeLabel: string;
  readonly entityName: string;
  /** 説明の文の空白をまとめた 1 行。 */
  readonly summary: string;
  readonly unregistered: boolean;
  readonly poi: PoiView;
}

export type SortMode = 'original' | 'asc' | 'desc';

const collatorOf = (lang: string): Intl.Collator => new Intl.Collator(lang, { numeric: true });

/** 元の並び: グループ名 → 種別名 → タイトル → ID(mmview2 poi-tools REQ-86)。 */
export function compareOriginal(a: ToolRow, b: ToolRow, collator: Intl.Collator): number {
  return collator.compare(a.groupName, b.groupName) || collator.compare(a.typeName, b.typeName) || collator.compare(a.title, b.title) || a.id - b.id;
}

/** 説明の HTML を 1 行の文にする。 */
export function summaryOf(html: string, parseHtml: (html: string) => HtmlNode): string {
  return html === '' ? '' : htmlToText(parseHtml(html)).replace(/\s+/g, ' ').trim();
}

/** 一覧の行(内部の POI を除き、元の並び)。 */
export function toolRows(list: PoiList, lang: string, untitled: string, entityNames: ReadonlyMap<number, string>, parseHtml: (html: string) => HtmlNode): ToolRow[] {
  const types = new Map(list.types.map((t) => [t.id, t]));
  const groups = new Map(list.groups.map((g) => [g.id, g]));
  const rows: ToolRow[] = [];
  for (const poi of list.pois) {
    if (isInternalPoi(poi.attributes)) continue;
    const type = poi.typeId === null ? undefined : types.get(poi.typeId);
    const group = type === undefined || type.groupId === null ? undefined : groups.get(type.groupId);
    const typeName = type === undefined ? NO_TYPE_MARK : pickLocalized(type.name, lang);
    const groupName = type === undefined ? NO_TYPE_MARK : group === undefined ? '' : pickLocalized(group.name, lang);
    rows.push({
      id: poi.id,
      title: pickLocalized(poi.titles, lang) || untitled,
      typeName,
      groupName,
      typeLabel: `${groupName}>${typeName}`,
      entityName: poi.entityId === null ? '' : (entityNames.get(poi.entityId) ?? ''),
      summary: summaryOf(pickLocalized(poi.descriptions, lang), parseHtml),
      unregistered: isUnregistered(poi.location),
      poi,
    });
  }
  const collator = collatorOf(lang);
  return rows.sort((a, b) => compareOriginal(a, b, collator));
}

/** 並べ替え(昇順・降順はタイトル、同じなら元の並びの順)。rows は元の並びで渡す。 */
export function sortRows(rows: readonly ToolRow[], mode: SortMode, lang: string): readonly ToolRow[] {
  if (mode === 'original') return rows;
  const collator = collatorOf(lang);
  const index = new Map(rows.map((r, i) => [r.id, i]));
  const sign = mode === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => sign * collator.compare(a.title, b.title) || index.get(a.id)! - index.get(b.id)!);
}

export const nextSort = (mode: SortMode): SortMode => (mode === 'original' ? 'asc' : mode === 'asc' ? 'desc' : 'original');

/** 位置未登録の切り替え(排他)と検索語で絞る。 */
export function filterToolRows(rows: readonly ToolRow[], query: string, unregistered: boolean): readonly ToolRow[] {
  const q = query.trim().toLowerCase();
  return rows.filter((r) => r.unregistered === unregistered && (q === '' || [r.title, r.typeName, r.groupName, r.summary].some((s) => s.toLowerCase().includes(q))));
}

/** 削除の対象: 出ている行の順で選択中の ID と、出ていないために外れた選択の件数。 */
export function deletePlan(checked: ReadonlySet<number>, shown: readonly ToolRow[]): { readonly ids: number[]; readonly hidden: number } {
  const ids = shown.filter((r) => checked.has(r.id)).map((r) => r.id);
  return { ids, hidden: checked.size - ids.length };
}

/** IVION でその POI を開く URL。 */
export function shareUrl(instanceUrl: string, siteId: number, poiId: number): string {
  return `${instanceUrl.replace(/\/+$/, '')}/?site=${siteId}&poi=${poiId}`;
}

// ---- エクスポート(mmview2 poi-tools REQ-33・REQ-34) ----

export interface Cell {
  readonly v: string | number;
  readonly link?: string;
}

export interface ExportTable {
  readonly header: readonly string[];
  readonly rows: readonly (readonly Cell[])[];
}

export const EXPORT_COLUMNS = ['id', 'title', 'type_id', 'type_name', 'x', 'y', 'z', 'entity_id', 'entity_name', 'url', 'content'] as const;

const linkCell = (v: string): Cell => (v.startsWith('https://') ? { v, link: v } : { v });

export function exportTable(rows: readonly ToolRow[], base: { readonly instanceUrl: string; readonly siteId: number }): ExportTable {
  const keys: string[] = [];
  const seen = new Set<string>();
  for (const r of rows) for (const k of Object.keys(r.poi.attributes)) if (!seen.has(k)) seen.add(k), keys.push(k);
  const out = rows.map((r): Cell[] => {
    const url = shareUrl(base.instanceUrl, base.siteId, r.id);
    const typed = r.poi.typeId !== null && r.typeName !== NO_TYPE_MARK;
    return [
      { v: r.id },
      { v: r.title },
      { v: typed ? (r.poi.typeId as number) : NO_TYPE_MARK },
      { v: typed ? r.typeName : NO_TYPE_MARK },
      { v: r.poi.location[0] },
      { v: r.poi.location[1] },
      { v: r.poi.location[2] },
      { v: r.poi.entityId ?? '' },
      { v: r.entityName },
      { v: url, link: url },
      { v: r.summary },
      ...keys.map((k) => linkCell(r.poi.attributes[k] ?? '')),
    ];
  });
  return { header: [...EXPORT_COLUMNS, ...keys], rows: out };
}

// ---- 欄の読み(mmview2 poi-import-template.ts の規則を実行の時にまとめて見る) ----

const INT = /^\d+$/;

/** 空白で区切った 0 以上の整数の列。空欄・不正の語があれば null。 */
export function parseColumnList(text: string): number[] | null {
  const words = text.trim().split(/\s+/).filter((w) => w !== '');
  if (words.length === 0 || !words.every((w) => INT.test(w))) return null;
  return words.map(Number);
}

/** 0 以上の整数(前後の空白は通す)。 */
export function parseColumn(text: string): number | null {
  const t = text.trim();
  return INT.test(t) ? Number(t) : null;
}

export const parseSkip = parseColumn;

export interface SheetRows {
  readonly headers: readonly string[];
  readonly dataRows: readonly (readonly string[])[];
}

/** skip 行を飛ばした次の行が見出し、その次からがデータ。 */
export function splitSheet(cells: readonly (readonly string[])[], skip: number): SheetRows {
  const rest = cells.slice(skip);
  return { headers: rest[0] ?? [], dataRows: rest.slice(1) };
}

/** 見出しのある列の「見出し → 値」。 */
export function columnAttributes(headers: readonly string[], row: readonly string[], cols: readonly number[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const c of cols) {
    const key = headers[c];
    if (key) out[key] = row[c] ?? '';
  }
  return out;
}

/** 突き合わせの属性。見出しのある列が無い・空の値があれば null。 */
export function idAttributes(headers: readonly string[], row: readonly string[], cols: readonly number[]): Record<string, string> | null {
  const attrs = columnAttributes(headers, row, cols);
  const values = Object.values(attrs);
  return values.length === 0 || values.some((v) => v === '') ? null : attrs;
}

/** ID 列のうち見出しを持つ列が 1 つでもあるか。 */
export const hasIdHeader = (headers: readonly string[], cols: readonly number[]): boolean => cols.some((c) => !!headers[c]);

/** 属性がすべて一致する最初の POI。 */
export function findByAttributes(pois: readonly PoiView[], attrs: Readonly<Record<string, string>>): PoiView | null {
  const entries = Object.entries(attrs);
  return pois.find((p) => entries.every(([k, v]) => p.attributes[k] === v)) ?? null;
}

// ---- POIリンク書出し(mmview2 poi-tools REQ-37・REQ-38) ----

export interface WritebackPlan {
  readonly cells: readonly { readonly row: number; readonly url: string }[];
  readonly written: number;
  readonly skipped: number;
}

export function writebackPlan(sheet: SheetRows, skip: number, idCols: readonly number[], pois: readonly PoiView[], url: (poiId: number) => string): WritebackPlan {
  const cells: { row: number; url: string }[] = [];
  let skipped = 0;
  sheet.dataRows.forEach((row, i) => {
    const attrs = idAttributes(sheet.headers, row, idCols);
    const poi = attrs === null ? null : findByAttributes(pois, attrs);
    if (poi === null) skipped++;
    else cells.push({ row: skip + 1 + i, url: url(poi.id) });
  });
  return { cells, written: cells.length, skipped };
}

// ---- インポート(mmview2 poi-tools REQ-21〜REQ-28) ----

/** {{{C<n>}}}・{{C<n>}} を行の値で置き換える(Handlebars の基本の形だけ)。 */
export function formatTitle(format: string, row: readonly string[]): string {
  return format.replace(/\{\{\{\s*C(\d+)\s*\}\}\}|\{\{\s*C(\d+)\s*\}\}/g, (_m, a: string | undefined, b: string | undefined) => row[Number(a ?? b)] ?? '');
}

export function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** インポート列の「見出し: 値」の 2 列の表(mmview2 の buildPoiContentHtml と同じ)。 */
export function contentHtml(headers: readonly string[], row: readonly string[], cols: readonly number[]): string {
  const value = (v: string): string => (v.startsWith('https://') ? `<a href="${escapeHtml(v)}" target="_blank">${escapeHtml(v)}</a>` : escapeHtml(v));
  const rows = cols
    .map((c) => {
      const style = `padding:5px; height:100%; ${c % 2 === 0 ? 'background-color:snow;' : 'background-color:whitesmoke;'}`;
      return `<tr><td><div style="${style}">${escapeHtml(headers[c] ?? '')}</div></td><td><div style="${style}">${value(row[c] ?? '')}</div></td></tr>`;
    })
    .join('');
  return `<table style="height:100%;width:100%"><tbody>${rows}</tbody></table>`;
}

/** グループの中で、いずれかの言語の名前が値と一致する最初の種別。 */
export function resolveType(types: readonly PoiTypeView[], groupId: number | null, name: string): number | null {
  const want = name.trim();
  if (groupId === null || want === '') return null;
  return types.find((t) => t.groupId === groupId && Object.values(t.name).some((n) => n.trim() === want))?.id ?? null;
}

export interface ImportParams {
  readonly skip: number;
  readonly idCols: readonly number[];
  readonly importCols: readonly number[];
  readonly titleFormat: string;
  readonly groupId: number | null;
  readonly categoryCol: number;
  /** タイトル・説明を書く言語の鍵。 */
  readonly lang: string;
}

export interface ImportPlan {
  readonly creates: readonly PoiCreate[];
  readonly updates: readonly PoiUpdate[];
  readonly added: number;
  readonly updated: number;
  readonly skippedNoType: number;
  readonly skippedNoId: number;
}

/** 行ごとに追加・更新・飛ばす行を決める。同じ ID の 2 行目以降は前の行の結果を後の値で置き換える。 */
export function importPlan(sheet: SheetRows, params: ImportParams, pois: readonly PoiView[], types: readonly PoiTypeView[]): ImportPlan {
  const creates = new Map<string, PoiCreate>();
  const updates = new Map<number, PoiUpdate>();
  let skippedNoType = 0;
  let skippedNoId = 0;
  for (const row of sheet.dataRows) {
    const ids = idAttributes(sheet.headers, row, params.idCols);
    if (ids === null) {
      skippedNoId++;
      continue;
    }
    const typeId = resolveType(types, params.groupId, row[params.categoryCol] ?? '');
    if (typeId === null) {
      skippedNoType++;
      continue;
    }
    const fields = {
      typeId,
      titles: { [params.lang]: formatTitle(params.titleFormat, row) },
      descriptions: { [params.lang]: contentHtml(sheet.headers, row, params.importCols) },
      attributes: { ...ids, ...columnAttributes(sheet.headers, row, params.importCols) },
    };
    const existing = findByAttributes(pois, ids);
    if (existing !== null) updates.set(existing.id, { id: existing.id, ...fields });
    else creates.set(JSON.stringify(Object.entries(ids)), { location: [...UNREGISTERED_LOCATION] as unknown as Vec3, orientation: NEW_POI_ORIENTATION, ...fields });
  }
  return { creates: [...creates.values()], updates: [...updates.values()], added: creates.size, updated: updates.size, skippedNoType, skippedNoId };
}

// ---- 一括編集(mmview2 poi-tools REQ-45〜REQ-48) ----

export interface GroupOption {
  readonly id: number;
  readonly label: string;
  readonly name: string;
}

/** 権限の選択肢: 公開できるときだけ先頭に公開(ID 0)、木を深さ順に ` -` の字下げで並べる。 */
export function selectableGroups(tree: readonly PoiGroupNode[], canMakePublic: boolean, publicLabel: string): GroupOption[] {
  const out: GroupOption[] = canMakePublic ? [{ id: 0, label: publicLabel, name: publicLabel }] : [];
  const walk = (nodes: readonly PoiGroupNode[], prefix: string): void => {
    for (const n of nodes) {
      out.push({ id: n.id, label: `${prefix}${n.name}`.trim(), name: n.name });
      walk(n.children, `${prefix} -`);
    }
  };
  walk(tree, '');
  return out;
}

export interface BatchRow {
  readonly poi: PoiView;
  readonly checked: boolean;
  readonly typeId: number | null;
  readonly groupRead: number | null;
  readonly groupWrite: number | null;
}

/** チェックした行のうち値の変わったものの更新。権限を変えた POI が表示用のグループ名の属性を持てば合わせる。 */
export function batchChanges(rows: readonly BatchRow[], names: ReadonlyMap<number, string>): PoiUpdate[] {
  const out: PoiUpdate[] = [];
  for (const r of rows) {
    if (!r.checked) continue;
    const u: { -readonly [K in keyof PoiUpdate]: PoiUpdate[K] } = { id: r.poi.id };
    if (r.typeId !== null && r.typeId !== r.poi.typeId) u.typeId = r.typeId;
    const attrs: Record<string, string> = { ...r.poi.attributes };
    let attrsChanged = false;
    if (r.groupRead !== null && r.groupRead !== r.poi.groupRead) {
      u.groupRead = r.groupRead;
      if ('view_group_label' in attrs && names.has(r.groupRead)) (attrs['view_group_label'] = names.get(r.groupRead)!), (attrsChanged = true);
    }
    if (r.groupWrite !== null && r.groupWrite !== r.poi.groupWrite) {
      u.groupWrite = r.groupWrite;
      if ('edit_group_label' in attrs && names.has(r.groupWrite)) (attrs['edit_group_label'] = names.get(r.groupWrite)!), (attrsChanged = true);
    }
    if (attrsChanged) u.attributes = attrs;
    if (Object.keys(u).length > 1) out.push(u);
  }
  return out;
}
