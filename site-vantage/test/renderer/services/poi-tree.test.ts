// POI の表示の木の純関数(詳細設計 §31.3)。グループと種類は kke の実データの形(2026-11-05: name は言語ごと、NavVis 既定は de と en だけ)で作る。
import { describe, expect, it } from 'vitest';
import type { PoiList, PoiView } from '../../../src/shared/bridge-api.ts';
import { UNGROUPED_KEY, UNTYPED_KEY, buildPoiTree, checkOf, isPoiShown, poiShownPredicate, poiTypeKey, shownCount, toggleKeys } from '../../../src/renderer/services/poi-tree.ts';

const poi = (id: number, typeId: number | null): PoiView => ({ id, typeId, location: [0, 0, 0], titles: {}, descriptions: {}, iconId: null, importance: 0, updatedAt: null, attributes: {}, entityId: null, orientation: null, groupRead: null, groupWrite: null, canWrite: false });
const LABELS = { unnamed: '(名前なし)', ungrouped: 'グループなし', untyped: '種類なし' };

const LIST: PoiList = {
  groups: [
    { id: 825, name: { ja: '設備10', en: 'Equip 10' } },
    { id: 779, name: { de: 'Zugang', en: 'Access' } },
    { id: 826, name: { ja: '設備9', en: 'Equip 9' } },
    { id: 900, name: {} },
  ],
  types: [
    { id: 3003, groupId: 779, name: { de: 'Treppe', en: 'Stairs' }, iconId: 1 },
    { id: 3001, groupId: 779, name: { de: 'Aufzug', en: 'Elevator' }, iconId: 2 },
    { id: 3100, groupId: 825, name: { ja: '盤', en: 'Panel' }, iconId: null },
    { id: 3200, groupId: 999, name: { en: 'Orphan' }, iconId: null },
    { id: 3300, groupId: null, name: { en: 'Loose' }, iconId: null },
  ],
  pois: [poi(1, 3003), poi(2, 3003), poi(3, 3001), poi(4, 3200), poi(5, null), poi(6, 4444), poi(7, 3100)],
  typesError: null,
  groupsError: null,
};

describe('POI の表示の木の純関数', () => {
  it('UT-4010 buildPoiTree はグループと種類を名前の順に並べ、件数を数え、一覧に無いグループ・種類をグループなし・種類なしへまとめる', () => {
    const en = buildPoiTree(LIST, 'en', LABELS);
    expect(en.map((g) => [g.key, g.name, g.count])).toEqual([
      ['g900', '(名前なし)', 0],
      ['g779', 'Access', 3],
      ['g826', 'Equip 9', 0],
      ['g825', 'Equip 10', 1],
      [UNGROUPED_KEY, 'グループなし', 3],
    ]);
    expect(en[1]!.types.map((t) => [t.key, t.name, t.count, t.iconId])).toEqual([
      ['t3001', 'Elevator', 1, 2],
      ['t3003', 'Stairs', 2, 1],
    ]);
    // 属すグループが一覧に無い種類・groupId が無い種類の後に「種類なし」(種類が null と一覧に無い種類の POI)。
    expect(en.at(-1)!.types.map((t) => [t.key, t.typeId, t.count])).toEqual([
      ['t3300', 3300, 0],
      ['t3200', 3200, 1],
      [UNTYPED_KEY, null, 2],
    ]);
    // 日本語では NavVis 既定の de と en だけのグループは英語の名前。
    const ja = buildPoiTree(LIST, 'ja', LABELS);
    expect(ja.find((g) => g.key === 'g779')!.name).toBe('Access');
    expect(ja.find((g) => g.key === 'g825')!.name).toBe('設備10');
    // 該当が無ければグループなしも種類なしも無い。
    const clean = buildPoiTree({ ...LIST, types: LIST.types.slice(0, 3), pois: [poi(1, 3003)] }, 'en', LABELS);
    expect(clean.some((g) => g.key === UNGROUPED_KEY)).toBe(false);
    expect(poiTypeKey(null)).toBe(UNTYPED_KEY);
    expect(poiTypeKey(5)).toBe('t5');
  });

  it('UT-4011 isPoiShown は種類が一覧に在れば入っている種類の ID で、無ければ種類なしの入切で決める', () => {
    for (const [types, untyped] of [[[3003], false], [[3003], true], [[], false], [[], true]] as const) {
      const state = { types, untyped };
      const pred = poiShownPredicate(LIST, state);
      for (const p of [poi(1, 3003), poi(5, null), poi(6, 4444)]) {
        const expected = p.typeId === 3003 ? types.includes(3003 as never) : untyped;
        expect(isPoiShown(LIST, p, state)).toBe(expected);
        expect(pred(p)).toBe(expected);
      }
    }
  });

  it('UT-4012 checkOf・toggleKeys・shownCount は入切の 3 状態と、まとめての入切と、表示の件数を返す', () => {
    const keys = ['t1', 't2', UNTYPED_KEY];
    expect(checkOf(keys, { types: [1, 2], untyped: true })).toBe('on');
    expect(checkOf(keys, { types: [2], untyped: false })).toBe('mixed');
    expect(checkOf(keys, { types: [9], untyped: false })).toBe('off');
    expect(checkOf([], { types: [1], untyped: true })).toBe('off');
    expect(toggleKeys({ types: [9, 2], untyped: false }, keys)).toEqual({ types: [1, 2, 9], untyped: true });
    expect(toggleKeys({ types: [1, 2, 9], untyped: true }, keys)).toEqual({ types: [9], untyped: false });
    const tree = buildPoiTree(LIST, 'en', LABELS);
    expect(shownCount(tree, { types: [3003, 3200], untyped: true })).toBe(5);
    expect(shownCount(tree, { types: [], untyped: false })).toBe(0);
  });
});
