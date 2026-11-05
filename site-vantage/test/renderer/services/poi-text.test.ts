// poi-text.ts(詳細設計 §9.4.2〜§9.4.4)。
import { describe, expect, it } from 'vitest';
import type { PoiList, PoiTypeView, PoiView } from '../../../src/shared/bridge-api.ts';
import { buildRows, chooseIcon, filterRows, htmlToText, iconCandidates, iconsToLoad, markerIcons, pickLocalized, sortForDrawing, typeOf, type HtmlNode } from '../../../src/renderer/services/poi-text.ts';

const poi = (id: number, over: Partial<PoiView> = {}): PoiView => ({ id, typeId: null, location: [0, 0, 0], titles: {}, descriptions: {}, iconId: null, importance: 0, updatedAt: null, attributes: {}, entityId: null, orientation: null, groupRead: null, groupWrite: null, canWrite: false, ...over });
const list = (pois: PoiView[], types: PoiTypeView[] = [], groups: PoiList['groups'] = []): PoiList => ({ pois, types, groups, typesError: null, groupsError: null });

// 手で組む節点(DOM の無い単体試験)。
const text = (v: string): HtmlNode => ({ nodeType: 3, nodeName: '#text', nodeValue: v, childNodes: [] });
const el = (name: string, ...children: HtmlNode[]): HtmlNode => ({ nodeType: 1, nodeName: name, nodeValue: null, childNodes: children });

describe('UT-640 pickLocalized はアプリの言語・英語・最初の値の順で選ぶ', () => {
  it('a〜g', () => {
    expect(pickLocalized({ de: 'D', en: 'E', ja: 'J' }, 'ja')).toBe('J');
    expect(pickLocalized({ de: 'D', EN: 'E' }, 'ja')).toBe('E');
    expect(pickLocalized({ de: 'D', fr: 'F' }, 'ja')).toBe('D');
    expect(pickLocalized({ ja_JP: 'JJ' }, 'ja')).toBe('JJ');
    expect(pickLocalized({ 'JA-jp': 'X', ja: 'J' }, 'ja')).toBe('X');
    expect(pickLocalized({}, 'ja')).toBe('');
    expect(pickLocalized({ ja: 'J', de: 'D' }, 'en')).toBe('J');
  });
});

describe('UT-641 説明の節点から文を作り、script・style・template を中身ごと飛ばす', () => {
  it('a. script・style・template の中身が無い', () => {
    expect(htmlToText(el('BODY', el('P', text('前'), el('SCRIPT', text('alert(1)')), el('STYLE', text('p{}')), el('TEMPLATE', text('tpl')), text('後'))))).toBe('前後');
  });

  it('b. BR は改行', () => {
    expect(htmlToText(el('BODY', text('一'), el('BR'), text('二')))).toBe('一\n二');
  });

  it('c. DIV・LI・TR・H1・H6 の終わりは改行', () => {
    expect(htmlToText(el('BODY', el('DIV', text('a')), el('LI', text('b')), el('TR', text('c')), el('H1', text('d')), el('H6', text('e'))))).toBe('a\nb\nc\nd\ne');
  });

  it('d. SPAN の入れ子は改行しない', () => {
    expect(htmlToText(el('BODY', el('SPAN', text('a'), el('SPAN', text('b'), el('B', text('c')))), text('d')))).toBe('abcd');
  });

  it('e. 行内の空白は 1 つ、前後を落とし、空行を 1 つに詰める', () => {
    expect(htmlToText(el('BODY', el('P', text('  a \t  b  ')), el('P'), el('P'), el('P', text(' c ')), el('P')))).toBe('a b\n\nc');
  });
});

describe('UT-642 一覧はタイトルの昇順(数字は数値)で、同じタイトルは ID の昇順', () => {
  it.each(['ja', 'en'])('%s', (lang) => {
    const titles = ['POI 10', 'POI 2', 'あ', 'ア', 'b', 'B'];
    const pois = [...titles.map((t, i) => poi(i + 10, { titles: { ja: t, en: t } })), poi(9, { titles: { en: 'Same' } }), poi(3, { titles: { en: 'Same' } })];
    const rows = buildRows(list(pois), lang);
    const order = rows.map((r) => r.title);
    expect(order.indexOf('POI 2')).toBeLessThan(order.indexOf('POI 10'));
    expect(rows.filter((r) => r.title === 'Same').map((r) => r.id)).toEqual([3, 9]);
    const collator = new Intl.Collator(lang, { numeric: true });
    for (let i = 1; i < rows.length; i++) expect(collator.compare(rows[i - 1]!.title, rows[i]!.title)).toBeLessThanOrEqual(0);
  });
});

describe('UT-643 絞り込みはタイトル・種別名・グループ名の部分一致で大文字と小文字を区別しない', () => {
  it('a〜e', () => {
    const rows = buildRows(list([poi(1, { titles: { en: 'Fire Door' }, typeId: 5 })], [{ id: 5, groupId: 6, name: { en: 'Exit' }, iconId: null }], [{ id: 6, name: { en: 'Safety' } }]), 'en');
    for (const q of ['door', 'EXI', 'safe', '', '  ']) expect(filterRows(rows, q), q).toHaveLength(1);
    expect(filterRows(rows, 'xyz')).toHaveLength(0);
  });
});

describe('UT-644 印の絵は POI・種別・既定の順で、読み込み中と失敗の候補を飛ばす', () => {
  const type: PoiTypeView = { id: 5, groupId: null, name: {}, iconId: 2 };
  const withBoth = list([poi(1, { iconId: 1, typeId: 5 })], [type]);
  const pick = (l: PoiList, loaded: number[]): number | null => chooseIcon(iconCandidates(l.pois[0]!, typeOf(l, l.pois[0]!)), (id) => loaded.includes(id));

  it('a〜g', () => {
    expect(pick(withBoth, [1, 2])).toBe(1);
    // b 読み込み中・c 失敗は、どちらも読み込み済みでない。
    expect(pick(withBoth, [2])).toBe(2);
    expect(pick(withBoth, [])).toBeNull();
    const noIcon = list([poi(1, { typeId: 5 })], [type]);
    expect(pick(noIcon, [2])).toBe(2);
    const unknownType = list([poi(1, { typeId: 99 })], [type]);
    expect(pick(unknownType, [2])).toBeNull();
  });
});

describe('UT-645 重なりの順は選択中・ホバー中・重要度・カメラに近い順で手前ほど後', () => {
  it('10 m・5 m・1 m(重要度 0)→ 重要度 5 → ホバー中 → 選択中', () => {
    const at = (id: number, d: number, importance = 0) => ({ id, location: [d, 0, 0] as const, importance });
    const items = [at(1, 1), at(2, 5), at(3, 10), at(4, 10, 5), at(5, 20), at(6, 30)];
    expect(sortForDrawing(items, [0, 0, 0], 5, 6).map((i) => i.id)).toEqual([3, 2, 1, 4, 6, 5]);
  });
});

describe('UT-W305 pickLocalized と sortForDrawing の分岐', () => {
  it('a. jav は ja と一致せず ja-x が当たる', () => {
    expect(pickLocalized({ jav: 'V', 'ja-x': 'X' }, 'ja')).toBe('X');
  });

  it('b. 選択中かつホバー中の 1 件は最後に 1 回だけ。c. どちらも無ければ重要度と距離だけ。d. 空', () => {
    const items = [
      { id: 1, location: [1, 0, 0] as const, importance: 0 },
      { id: 2, location: [2, 0, 0] as const, importance: 0 },
      { id: 3, location: [3, 0, 0] as const, importance: 1 },
    ];
    const b = sortForDrawing(items, [0, 0, 0], 1, 1).map((i) => i.id);
    expect(b).toEqual([2, 3, 1]);
    expect(sortForDrawing(items, [0, 0, 0], null, null).map((i) => i.id)).toEqual([2, 1, 3]);
    expect(sortForDrawing([], [0, 0, 0], null, null)).toEqual([]);
  });
});

describe('UT-5101 読み込むアイコンは印に使うもの(POI の候補の順)の後に、POI の無い種別のアイコンを種別の一覧の順で足す(詳細設計 §9.4.4)', () => {
  it('a〜c', () => {
    const types: PoiTypeView[] = [
      { id: 10, groupId: null, name: {}, iconId: 2 },
      { id: 11, groupId: null, name: {}, iconId: 5 },
      { id: 12, groupId: null, name: {}, iconId: null },
      { id: 13, groupId: null, name: {}, iconId: 4 },
      { id: 14, groupId: null, name: {}, iconId: 2 },
    ];
    const l = list([poi(1, { iconId: 1, typeId: 10 }), poi(2, { typeId: 13 })], types);
    // a. 印に使うのは POI 1 の 1・種別 10 の 2・POI 2 の種別 13 の 4
    expect(markerIcons(l)).toEqual([1, 2, 4]);
    // b. その後に POI の無い種別 11 の 5(null と重なりは足さない)
    expect(iconsToLoad(l)).toEqual([1, 2, 4, 5]);
    // c. POI が 0 件でも種別のアイコンは読む
    expect(markerIcons(list([], types))).toEqual([]);
    expect(iconsToLoad(list([], types))).toEqual([2, 5, 4]);
  });
});
