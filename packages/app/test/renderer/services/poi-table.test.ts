// POIツールの純関数(詳細設計 §26.3)。
import { describe, expect, it } from 'vitest';
import type { PoiList, PoiTypeView, PoiView } from '../../../src/shared/bridge-api.ts';
import { type BatchRow, batchChanges, compareOriginal, contentHtml, deletePlan, exportTable, filterToolRows, findByAttributes, formatTitle, idAttributes, importPlan, isInternalPoi, nextSort, parseColumn, parseColumnList, parseSkip, resolveType, selectableGroups, shareUrl, sortRows, splitSheet, toolRows, writebackPlan, type SortMode, type ToolRow } from '../../../src/renderer/services/poi-table.ts';
import type { HtmlNode } from '../../../src/renderer/services/poi-text.ts';

const poi = (id: number, over: Partial<PoiView> = {}): PoiView => ({ id, typeId: null, location: [1, 1, 1], titles: { ja: `P${id}` }, descriptions: {}, iconId: null, importance: 0, updatedAt: null, attributes: {}, entityId: null, orientation: null, groupRead: null, groupWrite: null, canWrite: true, ...over });
const type = (id: number, groupId: number | null, name: Record<string, string>): PoiTypeView => ({ id, groupId, name, iconId: null });
/** 文字だけの節点(説明の HTML の代わり)。 */
const text = (html: string): HtmlNode => ({ nodeType: 3, nodeName: '#text', nodeValue: html.replace(/<[^>]*>/g, ' '), childNodes: [] });
const rowsOf = (list: PoiList, names: ReadonlyMap<number, string> = new Map()): ToolRow[] => toolRows(list, 'ja', '(なし)', names, text);
const listOf = (pois: PoiView[], types: PoiTypeView[] = [], groups: PoiList['groups'] = []): PoiList => ({ pois, types, groups, typesError: null, groupsError: null });

describe('UT-3420 isInternalPoi は mmview2 の内部の POI を判定する', () => {
  it.each([
    [{ RvcPoiModel: 'mmviewProject' }, true],
    [{ RvcPoiModel: 'mmviewPcHideVolume' }, true],
    [{ RvcPoiModel: 'mmviewExplorerNode' }, true],
    [{ RvcPoiModel: 'mmview' }, false],
    [{ RvcPoiModel: 'mmviewMeasurement' }, false],
    [{ mmviewRouteManaged: 'True' }, true],
    [{ mmviewRouteManaged: 'False' }, false],
    [{}, false],
  ])('%j は %s', (attrs, want) => {
    expect(isInternalPoi(attrs)).toBe(want);
  });
});

const TYPES = [type(10, 1, { ja: '消火器' }), type(11, 1, { ja: '非常口' }), type(12, 2, { ja: '階段' })];
const GROUPS = [{ id: 1, name: { ja: '防災' } }, { id: 2, name: { ja: '動線' } }];
const LIST = listOf(
  [
    poi(1, { typeId: 11, titles: { ja: 'B' } }),
    poi(2, { typeId: 10, titles: { ja: 'Z' }, entityId: 30, descriptions: { ja: '<p>東側</p>' } }),
    poi(3, { typeId: 10, titles: { ja: 'A' } }),
    poi(4, { typeId: 12, titles: { ja: 'C' } }),
    poi(5, { typeId: 10, titles: { ja: 'A' } }),
    poi(6, { titles: { ja: 'Q' } }),
    poi(7, { attributes: { RvcPoiModel: 'mmviewProject' } }),
    poi(8, { typeId: 12, titles: { ja: 'U' }, location: [0, 0, -3776] }),
  ],
  TYPES,
  GROUPS,
);

describe('UT-3421 toolRows は内部の POI を除き、グループ名 → 種別名 → タイトル → ID の順に並べ、種別の無い POI は ㊙', () => {
  it('並びと行の値', () => {
    const rows = rowsOf(LIST, new Map([[30, '事務所 > 10FL']]));
    expect(rows.map((r) => r.id)).toEqual([4, 8, 3, 5, 2, 1, 6]);
    const r6 = rows.find((r) => r.id === 6)!;
    expect(r6.typeLabel).toBe('㊙>㊙');
    const r2 = rows.find((r) => r.id === 2)!;
    expect([r2.typeLabel, r2.entityName, r2.summary]).toEqual(['防災>消火器', '事務所 > 10FL', '東側']);
    expect(rows.find((r) => r.id === 8)!.unregistered).toBe(true);
    expect(compareOriginal(rows[0]!, rows[1]!, new Intl.Collator('ja'))).toBeLessThan(0);
  });
});

describe('UT-3422 sortRows と nextSort はタイトルの昇順・降順・元の並びを巡る', () => {
  it('巡る順と並び', () => {
    const rows = rowsOf(LIST);
    let mode: SortMode = 'original';
    const seen: SortMode[] = [];
    for (let i = 0; i < 3; i++) seen.push((mode = nextSort(mode)));
    expect(seen).toEqual(['asc', 'desc', 'original']);
    expect(sortRows(rows, 'asc', 'ja').map((r) => r.id)).toEqual([3, 5, 1, 4, 6, 8, 2]);
    expect(sortRows(rows, 'desc', 'ja').map((r) => r.id)).toEqual([2, 8, 6, 4, 1, 3, 5]);
    expect(sortRows(rows, 'original', 'ja')).toBe(rows);
  });
});

describe('UT-3423 filterToolRows は位置未登録の切り替えと検索語で絞る', () => {
  it('切り替えと検索語', () => {
    const rows = rowsOf(LIST);
    expect(filterToolRows(rows, '', false).map((r) => r.id)).not.toContain(8);
    expect(filterToolRows(rows, '', true).map((r) => r.id)).toEqual([8]);
    expect(filterToolRows(rows, '消火', false).map((r) => r.id)).toEqual([3, 5, 2]);
    expect(filterToolRows(rows, '東側', false).map((r) => r.id)).toEqual([2]);
    expect(filterToolRows(rows, '防災', false).map((r) => r.id)).toEqual([3, 5, 2, 1]);
  });
});

describe('UT-3424 deletePlan は出ている行の選択だけを対象にし、外れた選択を数える', () => {
  it('3 件のうち 1 件が出ていない', () => {
    const shown = filterToolRows(rowsOf(LIST), '消火', false);
    expect(deletePlan(new Set([2, 3, 4]), shown)).toEqual({ ids: [3, 2], hidden: 1 });
  });
});

describe('UT-3425 shareUrl は IVION の POI の URL を作る', () => {
  it('末尾の / の有無', () => {
    expect(shareUrl('https://x.example/iv', 7, 9)).toBe('https://x.example/iv/?site=7&poi=9');
    expect(shareUrl('https://x.example/iv/', 7, 9)).toBe('https://x.example/iv/?site=7&poi=9');
  });
});

describe('UT-3426 exportTable は 11 列と属性の列を出てきた順に作り、url にリンクを付ける', () => {
  it('列とセル', () => {
    const rows = rowsOf(listOf([poi(1, { typeId: 10, attributes: { b: 'https://doc.example/1', a: 'x' } }), poi(2, { attributes: { c: 'y' } })], TYPES, GROUPS));
    const t = exportTable(rows, { instanceUrl: 'https://x.example/iv', siteId: 7 });
    expect(t.header).toEqual(['id', 'title', 'type_id', 'type_name', 'x', 'y', 'z', 'entity_id', 'entity_name', 'url', 'content', 'b', 'a', 'c']);
    const first = t.rows.find((r) => r[0]!.v === 1)!;
    expect(first[9]).toEqual({ v: 'https://x.example/iv/?site=7&poi=1', link: 'https://x.example/iv/?site=7&poi=1' });
    expect(first[11]).toEqual({ v: 'https://doc.example/1', link: 'https://doc.example/1' });
    expect([first[2]!.v, first[3]!.v]).toEqual([10, '消火器']);
    const second = t.rows.find((r) => r[0]!.v === 2)!;
    expect([second[2]!.v, second[3]!.v]).toEqual(['㊙', '㊙']);
    expect(second[13]).toEqual({ v: 'y' });
  });
});

describe('UT-3427 parseColumnList・parseColumn・parseSkip は 0 以上の整数だけを読む', () => {
  it('値', () => {
    expect(parseColumnList('0 2  3')).toEqual([0, 2, 3]);
    for (const v of ['', '1 x', '-1', '1.5']) expect(parseColumnList(v), v).toBeNull();
    expect(parseColumn(' 4 ')).toBe(4);
    for (const v of ['', '-1', '1.5', 'x']) expect(parseColumn(v), v).toBeNull();
    expect(parseSkip('2')).toBe(2);
  });
});

describe('UT-3428 splitSheet・idAttributes・findByAttributes は見出しの次の行から突き合わせる', () => {
  it('突き合わせ', () => {
    const sheet = splitSheet([['title row'], ['ID', '', 'name'], ['A-1', 'x', 'n1'], ['', 'y', 'n2']], 1);
    expect(sheet.headers).toEqual(['ID', '', 'name']);
    expect(idAttributes(sheet.headers, sheet.dataRows[0]!, [0, 1])).toEqual({ ID: 'A-1' });
    expect(idAttributes(sheet.headers, sheet.dataRows[1]!, [0])).toBeNull();
    expect(idAttributes(sheet.headers, sheet.dataRows[0]!, [1, 5])).toBeNull();
    const pois = [poi(1, { attributes: { ID: 'A-1' } }), poi(2, { attributes: { ID: 'A-1', z: '1' } })];
    expect(findByAttributes(pois, { ID: 'A-1' })!.id).toBe(1);
    expect(findByAttributes(pois, { ID: 'B' })).toBeNull();
  });
});

describe('UT-3429 formatTitle は {{C<n>}} を差し込み、contentHtml は見出しと値の表をエスケープして作る', () => {
  it('書式と表', () => {
    expect(formatTitle('{{C0}}-{{{C2}}}-{{ C9 }}', ['a', 'b', 'c&d'])).toBe('a-c&d-');
    const html = contentHtml(['h<1>', 'url'], ['<script>x</script>', 'https://e.example/?a=1&b=2'], [0, 1]);
    expect(html).toContain('h&lt;1&gt;');
    expect(html).toContain('&lt;script&gt;x&lt;/script&gt;');
    expect(html).not.toContain('<script>');
    expect(html).toContain('<a href="https://e.example/?a=1&amp;b=2" target="_blank">');
  });
});

describe('UT-3430 resolveType はグループの中でいずれかの言語の名前が一致する種別を選ぶ', () => {
  it('グループの中', () => {
    const types = [type(1, 1, { en: 'Door' }), type(2, 2, { ja: '扉', en: 'Door' })];
    expect(resolveType(types, 2, ' Door ')).toBe(2);
    expect(resolveType(types, 1, 'Door')).toBe(1);
    expect(resolveType(types, 1, 'Window')).toBeNull();
    expect(resolveType(types, null, 'Door')).toBeNull();
  });
});

describe('UT-3431 importPlan は追加・更新・飛ばす行を数え、同じ ID の行を 1 つにまとめる', () => {
  it('件数と中身', () => {
    const sheet = splitSheet([['ID', 'cat', 'memo'], ['E-1', '消火器', 'm1'], ['N-1', '消火器', 'm2'], ['N-1', '非常口', 'm3'], ['', '消火器', 'm4'], ['N-2', '無い種別', 'm5'], ['N-3', '階段', 'm6']], 0);
    const pois = [poi(50, { attributes: { ID: 'E-1', other: 'keep?' } })];
    const plan = importPlan(sheet, { skip: 0, idCols: [0], importCols: [2], titleFormat: '{{C0}} {{C2}}', groupId: 1, categoryCol: 1, lang: 'ja' }, pois, TYPES);
    expect([plan.added, plan.updated, plan.skippedNoId, plan.skippedNoType]).toEqual([1, 1, 1, 2]);
    expect(plan.creates).toEqual([{ location: [0, 0, -3776], orientation: [1, 0, 0, 0], typeId: 11, titles: { ja: 'N-1 m3' }, descriptions: { ja: contentHtml(sheet.headers, sheet.dataRows[2]!, [2]) }, attributes: { ID: 'N-1', memo: 'm3' } }]);
    expect(plan.updates).toEqual([{ id: 50, typeId: 10, titles: { ja: 'E-1 m1' }, descriptions: { ja: contentHtml(sheet.headers, sheet.dataRows[0]!, [2]) }, attributes: { ID: 'E-1', memo: 'm1' } }]);
    expect('location' in plan.updates[0]!).toBe(false);
  });
});

describe('UT-3432 writebackPlan は突き合った行の行番号と URL を返し、他を対象外に数える', () => {
  it('スキップ 2', () => {
    const cells = [['x'], ['y'], ['ID', 'name'], ['A', '1'], ['B', '2'], ['', '3'], ['A', '4']];
    const plan = writebackPlan(splitSheet(cells, 2), 2, [0], [poi(9, { attributes: { ID: 'A' } })], (id) => `u${id}`);
    expect(plan).toEqual({ cells: [{ row: 3, url: 'u9' }, { row: 6, url: 'u9' }], written: 2, skipped: 2 });
  });
});

describe('UT-3433 selectableGroups は公開を先頭に置き、木を字下げで並べる', () => {
  it('kke の形', () => {
    const tree = [{ id: 289, name: 'Admin', children: [{ id: 290, name: 'Editor', children: [{ id: 291, name: 'Viewer', children: [] }] }] }];
    expect(selectableGroups(tree, true, '公開').map((g) => [g.id, g.label])).toEqual([[0, '公開'], [289, 'Admin'], [290, '-Editor'], [291, '- -Viewer']]);
    expect(selectableGroups(tree, false, '公開').map((g) => g.id)).toEqual([289, 290, 291]);
  });
});

describe('UT-3434 batchChanges は値の変わった行だけを更新にし、表示用のグループ名の属性を合わせる', () => {
  it('差分', () => {
    const base = (id: number, over: Partial<PoiView> = {}): PoiView => poi(id, { typeId: 10, groupRead: 291, groupWrite: 290, ...over });
    const rows: BatchRow[] = [
      { poi: base(1), checked: true, typeId: 11, groupRead: 291, groupWrite: 290 },
      { poi: base(2, { attributes: { view_group_label: 'Viewer', k: 'v' } }), checked: true, typeId: 10, groupRead: 289, groupWrite: 290 },
      { poi: base(3), checked: true, typeId: 10, groupRead: 291, groupWrite: 290 },
      { poi: base(4), checked: false, typeId: 12, groupRead: 0, groupWrite: 0 },
    ];
    expect(batchChanges(rows, new Map([[289, 'Admin']]))).toEqual([
      { id: 1, typeId: 11 },
      { id: 2, groupRead: 289, attributes: { view_group_label: 'Admin', k: 'v' } },
    ]);
  });
});
