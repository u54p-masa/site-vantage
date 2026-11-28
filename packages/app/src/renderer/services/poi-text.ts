// POI の文字と順序の純関数(詳細設計 §9.4.2〜§9.4.4)。言語の選択・HTML の節点から文を作る処理・並べ替え・絞り込み・アイコンの候補・重なりの順。
import type { LocalizedText, PoiGroupView, PoiList, PoiTypeView, PoiView } from '../../shared/bridge-api.ts';
import type { Vec3 } from '../../shared/node-box.ts';

/** 言語の鍵の言語の部分(_・- の前。小文字)。 */
const languageOf = (key: string): string => key.split(/[-_]/)[0]!.toLowerCase();

/** アプリの言語 → 英語 → 辞書の最初の値 → 空文字の順で、最初に当たった値。 */
export function pickLocalized(dict: LocalizedText, lang: string): string {
  const entries = Object.entries(dict).filter(([, v]) => typeof v === 'string' && v !== '');
  const want = lang.toLowerCase();
  return entries.find(([k]) => languageOf(k) === want)?.[1] ?? entries.find(([k]) => languageOf(k) === 'en')?.[1] ?? entries[0]?.[1] ?? '';
}

/** 文にする関数が読む節点の最小の形(DOM の Node の一部)。 */
export interface HtmlNode {
  readonly nodeType: number;
  readonly nodeName: string;
  readonly nodeValue: string | null;
  readonly childNodes: ArrayLike<HtmlNode>;
}

const TEXT_NODE = 3;
const ELEMENT_NODE = 1;
const SKIPPED = new Set(['SCRIPT', 'STYLE', 'TEMPLATE']);
const BLOCKS = new Set(['P', 'DIV', 'LI', 'TR', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6']);

/** 不活性な文書の節点を文にする(詳細設計 §9.4.3)。script・style・template は中身ごと飛ばし、br とブロックの終わりを改行にする。 */
export function htmlToText(root: HtmlNode): string {
  let out = '';
  const walk = (node: HtmlNode): void => {
    if (node.nodeType === TEXT_NODE) {
      out += node.nodeValue ?? '';
      return;
    }
    const name = node.nodeName.toUpperCase();
    if (node.nodeType === ELEMENT_NODE && SKIPPED.has(name)) return;
    if (name === 'BR') {
      out += '\n';
      return;
    }
    for (let i = 0; i < node.childNodes.length; i++) walk(node.childNodes[i]!);
    if (BLOCKS.has(name)) out += '\n';
  };
  walk(root);
  const lines = out.split('\n').map((line) => line.replace(/\s+/g, ' ').trim());
  const kept: string[] = [];
  for (const line of lines) if (line !== '' || (kept.length > 0 && kept[kept.length - 1] !== '')) kept.push(line);
  while (kept.length > 0 && kept[kept.length - 1] === '') kept.pop();
  return kept.join('\n');
}

/** 一覧の 1 行(言語の値を選んだ後)。 */
export interface PoiRow {
  readonly id: number;
  /** 選んだタイトル。無ければ untitled(辞書の「(タイトルなし)」)。 */
  readonly title: string;
  /** 種別名・グループ名。種別・グループが無い・一覧に無ければ空文字。 */
  readonly typeName: string;
  readonly groupName: string;
  readonly poi: PoiView;
}

/** 種別・グループの引き当て。一覧に無い ID は無しと同じ。 */
export function typeOf(list: Pick<PoiList, 'types'>, poi: PoiView): PoiTypeView | null {
  return poi.typeId === null ? null : (list.types.find((t) => t.id === poi.typeId) ?? null);
}

export function groupOf(list: Pick<PoiList, 'groups'>, type: PoiTypeView | null): PoiGroupView | null {
  return type === null || type.groupId === null ? null : (list.groups.find((g) => g.id === type.groupId) ?? null);
}

/** 行を作り、タイトルの昇順(アプリの言語の照合順、数字は数値として)、同じなら ID の昇順に並べる。タイトルが空なら untitled を出す。 */
export function buildRows(list: PoiList, lang: string, untitled = ''): PoiRow[] {
  const types = new Map(list.types.map((t) => [t.id, t]));
  const groups = new Map(list.groups.map((g) => [g.id, g]));
  const rows = list.pois.map((poi): PoiRow => {
    const type = poi.typeId === null ? undefined : types.get(poi.typeId);
    const group = type === undefined || type.groupId === null ? undefined : groups.get(type.groupId);
    return { id: poi.id, title: pickLocalized(poi.titles, lang) || untitled, typeName: type === undefined ? '' : pickLocalized(type.name, lang), groupName: group === undefined ? '' : pickLocalized(group.name, lang), poi };
  });
  const collator = new Intl.Collator(lang, { numeric: true });
  return rows.sort((a, b) => collator.compare(a.title, b.title) || a.id - b.id);
}

/** タイトル・種別名・グループ名の部分一致(大文字と小文字を区別しない)。 */
export function filterRows(rows: readonly PoiRow[], query: string): readonly PoiRow[] {
  const q = query.trim().toLowerCase();
  return q === '' ? rows : rows.filter((r) => [r.title, r.typeName, r.groupName].some((s) => s.toLowerCase().includes(q)));
}

/** 絵の候補: POI の iconId → 種別の iconId(無いものは除く)。 */
export function iconCandidates(poi: PoiView, type: PoiTypeView | null): number[] {
  const out: number[] = [];
  if (poi.iconId !== null) out.push(poi.iconId);
  if (type !== null && type.iconId !== null && !out.includes(type.iconId)) out.push(type.iconId);
  return out;
}

/** 読み込み済みの最初の候補。無ければ null(既定の印)。読み込み中と失敗した候補は飛ばす。 */
export function chooseIcon(candidates: readonly number[], loaded: (iconId: number) => boolean): number | null {
  return candidates.find(loaded) ?? null;
}

/** 印に使う iconId を重ねずに集める(POI の候補の順)。 */
export function markerIcons(list: PoiList): number[] {
  const types = new Map(list.types.map((t) => [t.id, t]));
  const out = new Set<number>();
  for (const poi of list.pois) for (const id of iconCandidates(poi, poi.typeId === null ? null : (types.get(poi.typeId) ?? null))) out.add(id);
  return [...out];
}

/** 読み込む iconId: 印に使うもの(POI の候補の順)の後に、印に使わない種別のアイコン(種別の一覧の順。左パネルの木の種類の行に出す)。詳細設計 §9.4.4。 */
export function iconsToLoad(list: PoiList): number[] {
  const out = new Set(markerIcons(list));
  for (const type of list.types) if (type.iconId !== null) out.add(type.iconId);
  return [...out];
}

/** 重なりの順の入力。 */
export interface DrawItem {
  readonly id: number;
  readonly location: Vec3;
  readonly importance: number;
}

/** 描く順(手前ほど後): 選択中 → ホバー中 → importance の大きい順 → カメラに近い順。同じなら ID の昇順で後。 */
export function sortForDrawing<T extends DrawItem>(items: readonly T[], camera: Vec3, selectedId: number | null, hoverId: number | null): T[] {
  const dist = (p: Vec3): number => Math.hypot(p[0] - camera[0], p[1] - camera[1], p[2] - camera[2]);
  const keyed = items.map((item) => ({ item, selected: item.id === selectedId ? 1 : 0, hover: item.id === hoverId ? 1 : 0, d: dist(item.location) }));
  keyed.sort((a, b) => a.selected - b.selected || a.hover - b.hover || a.item.importance - b.item.importance || b.d - a.d || a.item.id - b.item.id);
  return keyed.map((k) => k.item);
}

/** 更新日時をアプリの言語の書式で、PC の時刻帯で出す。null は null。 */
export function formatUpdated(ms: number | null, lang: string, timeZone?: string): string | null {
  if (ms === null) return null;
  return new Intl.DateTimeFormat(lang, { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', ...(timeZone === undefined ? {} : { timeZone }) }).format(ms);
}
