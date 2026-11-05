// POI の表示の木の入切と保存の形(詳細設計 §33.2)。状態・保存の行・書き込みの操作、その検証、行の列への操作。
// 行の列への操作は site-rows.ts を使い、main(settings-store.ts)と renderer(settings.service.ts)の両方が同じ関数で当てる。shared は Node も electron も import しない。
import { findSiteRow, putSiteRow, readSiteRows } from './site-rows.ts';

/** 入切の状態。types は入れている種類の ID(昇順・重ならない)、untyped は「種類なし」を入れているか。列に無い種類は外れている。 */
export interface PoiFilterState {
  readonly types: readonly number[];
  readonly untyped: boolean;
}

/** 保存の行。collapsed は折り畳んでいるグループの key(`'g' + グループの ID` か `'ungrouped'`。昇順・重ならない)で、空なら持たない(2026-11-05 に足した。無い古い行は全部開いている)。 */
export interface PoiFilterRow {
  readonly instanceId: string;
  readonly siteId: number;
  readonly state: PoiFilterState;
  readonly collapsed?: readonly string[];
}

/** settings:update の 1 組の書き(消す操作は持たない)。 */
export type PoiFilterPatch = PoiFilterRow;

export const POI_FILTER_LIMITS = {
  /** 1 組で覚える種類の数の上限。 */
  typesMax: 2000,
  /** 1 組で覚える折り畳んだグループの数の上限。 */
  collapsedMax: 2000,
} as const;

/** 覚えた入切の無いサイトの状態(どれも出さない。機能設計 §33.6)。 */
export const EMPTY_POI_FILTER: PoiFilterState = { types: [], untyped: false };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isSiteId = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const isTypeId = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v);
const hasOnly = (o: Record<string, unknown>, keys: readonly string[]): boolean => Object.keys(o).every((k) => keys.includes(k));

/** 状態の形と範囲。合わなければ null。種類の ID は昇順にそろえる。 */
export function parsePoiFilterState(v: unknown): PoiFilterState | null {
  if (!isRecord(v) || !hasOnly(v, ['types', 'untyped'])) return null;
  const { types, untyped } = v;
  if (typeof untyped !== 'boolean' || !Array.isArray(types) || types.length > POI_FILTER_LIMITS.typesMax) return null;
  if (!types.every(isTypeId) || new Set(types).size !== types.length) return null;
  return { types: [...(types as number[])].sort((a, b) => a - b), untyped };
}

/** 折り畳んだグループの key の形(`poi-tree.ts` の PoiTreeGroup.key と同じ)。 */
const GROUP_KEY_RE = /^(?:g-?\d{1,16}|ungrouped)$/;

/** 折り畳んだグループの key の列の形と範囲。合わなければ null。昇順にそろえる。 */
export function parsePoiFilterCollapsed(v: unknown): string[] | null {
  if (!Array.isArray(v) || v.length > POI_FILTER_LIMITS.collapsedMax) return null;
  if (!v.every((k) => typeof k === 'string' && GROUP_KEY_RE.test(k)) || new Set(v).size !== v.length) return null;
  return [...(v as string[])].sort();
}

/** 行の折り畳みを付ける(空なら持たない)。 */
function withCollapsed<T extends object>(base: T, collapsed: readonly string[] | undefined): T & { collapsed?: readonly string[] } {
  return collapsed === undefined || collapsed.length === 0 ? base : { ...base, collapsed };
}

/** settings:update の poiFilter の形。合わなければ null。インスタンスが登録済みかは ipc.ts が確かめる。 */
export function parsePoiFilterPatch(v: unknown): PoiFilterPatch | null {
  if (!isRecord(v) || !hasOnly(v, ['instanceId', 'siteId', 'state', 'collapsed'])) return null;
  const { instanceId, siteId } = v;
  if (typeof instanceId !== 'string' || instanceId === '' || !isSiteId(siteId)) return null;
  const state = parsePoiFilterState(v['state']);
  if (state === null) return null;
  if (v['collapsed'] === undefined) return { instanceId, siteId, state };
  const collapsed = parsePoiFilterCollapsed(v['collapsed']);
  return collapsed === null ? null : withCollapsed({ instanceId, siteId, state }, collapsed);
}

/** 行の列へ 1 組の書きを当てる(同じ組の行を除いて末尾へ足し、500 行を超えたら先頭から捨てる)。 */
export function applyPoiFilterPatch(rows: readonly PoiFilterRow[], patch: PoiFilterPatch): PoiFilterRow[] {
  return putSiteRow(rows, withCollapsed({ instanceId: patch.instanceId, siteId: patch.siteId, state: patch.state }, patch.collapsed));
}

/** 読んだ値を確かめる: 形の合わない行と instances に無い行は捨て(collapsed だけが壊れた行は入切を残して collapsed を捨てる)、同じ組は後ろを残し、後ろの 500 行を残す。配列でなければ空。 */
export function readPoiFilterRows(v: unknown, instanceIds: ReadonlySet<string>): PoiFilterRow[] {
  return readSiteRows(v, instanceIds, (key, row) => {
    const state = parsePoiFilterState(row['state']);
    if (state === null) return null;
    return withCollapsed({ ...key, state }, parsePoiFilterCollapsed(row['collapsed']) ?? undefined);
  });
}

/** その組の保存した折り畳み(無ければ空)。 */
export function findPoiFilterCollapsed(rows: readonly PoiFilterRow[], instanceId: string, siteId: number): readonly string[] {
  return findSiteRow(rows, instanceId, siteId)?.collapsed ?? [];
}

/** その組の保存した状態(無ければ null)。 */
export function findPoiFilter(rows: readonly PoiFilterRow[], instanceId: string, siteId: number): PoiFilterState | null {
  return findSiteRow(rows, instanceId, siteId)?.state ?? null;
}
