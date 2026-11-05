// POI の表示の木の純関数(詳細設計 §31.3、機能設計 §31.4・§31.5)。木の組み立て・見える判定・チェックの 3 状態・まとめての入切・件数。Angular に依存しない。
import type { PoiList, PoiView } from '../../shared/bridge-api.ts';
import type { PoiFilterState } from '../../shared/poi-filter.ts';
import { pickLocalized } from './poi-text.ts';

/** 「種類なし」の行の鍵と「グループなし」の鍵。 */
export const UNTYPED_KEY = 'untyped';
export const UNGROUPED_KEY = 'ungrouped';

/** 種類の行の鍵(種類なしは UNTYPED_KEY)。 */
export const poiTypeKey = (typeId: number | null): string => (typeId === null ? UNTYPED_KEY : `t${typeId}`);

export interface PoiTreeType {
  readonly key: string;
  /** null は「種類なし」。 */
  readonly typeId: number | null;
  readonly name: string;
  readonly iconId: number | null;
  readonly count: number;
}

export interface PoiTreeGroup {
  readonly key: string;
  /** null は「グループなし」。 */
  readonly groupId: number | null;
  readonly name: string;
  readonly types: readonly PoiTreeType[];
  readonly count: number;
}

export interface PoiTreeLabels {
  /** 名前の空のグループ・種類。 */
  readonly unnamed: string;
  readonly ungrouped: string;
  readonly untyped: string;
}

export type CheckState = 'on' | 'off' | 'mixed';

/** 木を作る(機能設計 §31.4)。グループと種類はそれぞれ名前の順(今の言語の照合順、数字は数値として、同じなら ID の順)。 */
export function buildPoiTree(list: PoiList, lang: string, labels: PoiTreeLabels): PoiTreeGroup[] {
  const collator = new Intl.Collator(lang, { numeric: true });
  const types = new Map(list.types.map((t) => [t.id, t]));
  const groups = new Set(list.groups.map((g) => g.id));
  const counts = new Map<number | null, number>();
  for (const poi of list.pois) {
    const key = poi.typeId !== null && types.has(poi.typeId) ? poi.typeId : null;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const named = (dict: Parameters<typeof pickLocalized>[0]): string => pickLocalized(dict, lang) || labels.unnamed;
  const byName = <T extends { readonly name: string; readonly id: number }>(a: T, b: T): number => collator.compare(a.name, b.name) || a.id - b.id;
  const typeRows = (groupId: number | null): PoiTreeType[] =>
    list.types
      .filter((t) => (groupId === null ? t.groupId === null || !groups.has(t.groupId) : t.groupId === groupId))
      .map((t) => ({ id: t.id, name: named(t.name), iconId: t.iconId }))
      .sort(byName)
      .map((t) => ({ key: poiTypeKey(t.id), typeId: t.id, name: t.name, iconId: t.iconId, count: counts.get(t.id) ?? 0 }));
  const sum = (rows: readonly PoiTreeType[]): number => rows.reduce((n, r) => n + r.count, 0);
  const out: PoiTreeGroup[] = list.groups
    .map((g) => ({ id: g.id, name: named(g.name) }))
    .sort(byName)
    .map((g) => {
      const rows = typeRows(g.id);
      return { key: `g${g.id}`, groupId: g.id, name: g.name, types: rows, count: sum(rows) };
    });
  const loose = typeRows(null);
  const untyped = counts.get(null) ?? 0;
  if (untyped > 0) loose.push({ key: UNTYPED_KEY, typeId: null, name: labels.untyped, iconId: null, count: untyped });
  if (loose.length > 0) out.push({ key: UNGROUPED_KEY, groupId: null, name: labels.ungrouped, types: loose, count: sum(loose) });
  return out;
}

/** その POI を出すか。種類が一覧に在ればその種類の入切、無ければ「種類なし」の入切。 */
export function isPoiShown(list: Pick<PoiList, 'types'>, poi: PoiView, state: PoiFilterState): boolean {
  const typed = poi.typeId !== null && list.types.some((t) => t.id === poi.typeId);
  return typed ? state.types.includes(poi.typeId as number) : state.untyped;
}

const isOn = (state: PoiFilterState, key: string): boolean => (key === UNTYPED_KEY ? state.untyped : state.types.includes(Number(key.slice(1))));

/** 行の列(種類の鍵)の入切の 3 状態。空の列は off。 */
export function checkOf(keys: readonly string[], state: PoiFilterState): CheckState {
  const on = keys.filter((k) => isOn(state, k)).length;
  return on === 0 ? 'off' : on === keys.length ? 'on' : 'mixed';
}

/** 全部入っていれば列を全部外し、それ以外なら全部入れた新しい状態(列に無い種類の入切は変えない)。 */
export function toggleKeys(state: PoiFilterState, keys: readonly string[]): PoiFilterState {
  const turnOn = checkOf(keys, state) !== 'on';
  const ids = new Set(state.types);
  let untyped = state.untyped;
  for (const key of keys) {
    if (key === UNTYPED_KEY) untyped = turnOn;
    else if (turnOn) ids.add(Number(key.slice(1)));
    else ids.delete(Number(key.slice(1)));
  }
  return { types: [...ids].sort((a, b) => a - b), untyped };
}

/** 入っている種類の件数の和。 */
export function shownCount(tree: readonly PoiTreeGroup[], state: PoiFilterState): number {
  let n = 0;
  for (const g of tree) for (const t of g.types) if (isOn(state, t.key)) n += t.count;
  return n;
}

/** isPoiShown と同じ判定を、種類の表を一度だけ作って多くの POI に当てる関数にする。 */
export function poiShownPredicate(list: Pick<PoiList, 'types'>, state: PoiFilterState): (poi: PoiView) => boolean {
  const known = new Set(list.types.map((t) => t.id));
  const on = new Set(state.types);
  return (poi) => (poi.typeId !== null && known.has(poi.typeId) ? on.has(poi.typeId) : state.untyped);
}
