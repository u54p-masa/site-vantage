// PoiFilterService(詳細設計 §33.4)。偽の設定・知らせ・POI の一覧で試す。
import { signal } from '@angular/core';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, type AppSettings, type PoiList, type PoiView, type SettingsPatch } from '../../../src/shared/bridge-api.ts';
import { NOTICE_POI_FILTER, NOTICE_POI_FILTER_SAVE_FAILED, PoiFilterService } from '../../../src/renderer/services/poi-filter.service.ts';
import { flush } from './service-fakes.ts';

const poi = (id: number, typeId: number | null): PoiView => ({ id, typeId, location: [0, 0, 0], titles: {}, descriptions: {}, iconId: null, importance: 0, updatedAt: null, attributes: {}, entityId: null, orientation: null, groupRead: null, groupWrite: null, canWrite: false });
const LIST: PoiList = {
  groups: [{ id: 701, name: { en: 'Safety' } }],
  types: [
    { id: 601, groupId: 701, name: { en: 'Extinguisher' }, iconId: null },
    { id: 602, groupId: 701, name: { en: 'Exit' }, iconId: null },
  ],
  pois: [poi(501, 601), poi(502, 602), poi(503, null)],
  typesError: null,
  groupsError: null,
};

function harness(saved: boolean | 'reject' = true) {
  const settings = signal<AppSettings>({ ...DEFAULT_SETTINGS, poiFilters: [{ instanceId: 'A', siteId: 1, state: { types: [602], untyped: false } }] });
  const patch = vi.fn(async (_p: SettingsPatch) => {
    if (saved === 'reject') throw new Error('x');
    return saved;
  });
  const notices = { report: vi.fn(), clear: vi.fn() };
  const list = signal<PoiList | null>(LIST);
  const s = new PoiFilterService({ settings: { settings, patch }, notices, poi: { list }, language: () => 'en', labels: () => ({ unnamed: '-', ungrouped: 'No group', untyped: 'No type' }) });
  return { s, patch, notices, list };
}

describe('UT-4020 PoiFilterService はサイトの組に追従して保存した入切を当て、入切のたびに保存し、失敗を知らせる', () => {
  it('a. 保存した組は保存した入切、他の組と閉じたときは全部外れ', () => {
    const h = harness();
    h.s.follow({ instanceId: 'A', siteId: 1 });
    expect(h.s.state()).toEqual({ types: [602], untyped: false });
    expect(h.s.allCheck()).toBe('mixed');
    expect([h.s.shown(), h.s.total()]).toEqual([1, 3]);
    expect(LIST.pois.filter(h.s.shownPredicate()).map((p) => p.id)).toEqual([502]);
    h.s.follow({ instanceId: 'A', siteId: 2 });
    expect(h.s.state()).toEqual({ types: [], untyped: false });
    expect(LIST.pois.filter(h.s.shownPredicate())).toEqual([]);
    h.s.follow(null);
    expect(h.s.state()).toEqual({ types: [], untyped: false });
  });

  it('b. 種類・グループ・すべてを押すたびに 1 回保存し、状態はまとめての入切の結果', async () => {
    const h = harness();
    h.s.follow({ instanceId: 'A', siteId: 2 });
    h.s.toggleType('t601');
    expect(h.s.state()).toEqual({ types: [601], untyped: false });
    const group = h.s.tree()[0]!;
    expect(h.s.checkOfGroup(group)).toBe('mixed');
    h.s.toggleGroup(group);
    expect(h.s.state()).toEqual({ types: [601, 602], untyped: false });
    expect(h.s.checkOfGroup(group)).toBe('on');
    h.s.toggleAll();
    expect(h.s.state()).toEqual({ types: [601, 602], untyped: true });
    expect(h.s.allCheck()).toBe('on');
    h.s.toggleAll();
    expect(h.s.state()).toEqual({ types: [], untyped: false });
    expect(h.patch.mock.calls.map((c) => c[0])).toEqual([
      { poiFilter: { instanceId: 'A', siteId: 2, state: { types: [601], untyped: false } } },
      { poiFilter: { instanceId: 'A', siteId: 2, state: { types: [601, 602], untyped: false } } },
      { poiFilter: { instanceId: 'A', siteId: 2, state: { types: [601, 602], untyped: true } } },
      { poiFilter: { instanceId: 'A', siteId: 2, state: { types: [], untyped: false } } },
    ]);
    await flush();
    expect(h.notices.clear).toHaveBeenCalledWith(NOTICE_POI_FILTER);
    expect(h.s.isOn('untyped')).toBe(false);
  });

  it.each([[false], ['reject' as const]])('c. 保存が %s なら入切は効かせたまま知らせる', async (saved) => {
    const h = harness(saved);
    h.s.follow({ instanceId: 'A', siteId: 1 });
    h.s.toggleType('t601');
    await flush();
    expect(h.s.state()).toEqual({ types: [601, 602], untyped: false });
    expect(h.notices.report).toHaveBeenCalledWith(NOTICE_POI_FILTER, NOTICE_POI_FILTER_SAVE_FAILED);
  });

  it('d. サイトの無い間は押しても何もしない。一覧が無い間は出さない', () => {
    const h = harness();
    h.s.toggleType('t601');
    h.s.toggleAll();
    expect(h.patch).not.toHaveBeenCalled();
    h.list.set(null);
    expect(h.s.tree()).toEqual([]);
    expect(h.s.shownPredicate()(poi(1, 601))).toBe(false);
  });
});

describe('UT-4046 PoiFilterService はグループの折り畳みをサイトごとに覚えて戻し、畳んでも入切を変えない', () => {
  it('a. 保存した組は保存した折り畳み、他の組と閉じたときは全部開いている', () => {
    const h = harness();
    h.s.follow({ instanceId: 'A', siteId: 1 });
    expect(h.s.collapsed()).toEqual([]);
    const group = h.s.tree()[0]!;
    expect(h.s.isCollapsed(group)).toBe(false);
    h.s.toggleCollapsed(group);
    expect(h.s.isCollapsed(group)).toBe(true);
    expect(h.s.state()).toEqual({ types: [602], untyped: false });
    expect(h.patch.mock.calls.at(-1)![0]).toEqual({ poiFilter: { instanceId: 'A', siteId: 1, state: { types: [602], untyped: false }, collapsed: ['g701'] } });
  });

  it('b. 畳んだまま入切を押すと collapsed も一緒に保存し、開くと collapsed を持たない', () => {
    const h = harness();
    h.s.follow({ instanceId: 'A', siteId: 2 });
    const group = h.s.tree()[0]!;
    h.s.toggleCollapsed(group);
    h.s.toggleGroup(group);
    expect(h.patch.mock.calls.at(-1)![0]).toEqual({ poiFilter: { instanceId: 'A', siteId: 2, state: { types: [601, 602], untyped: false }, collapsed: ['g701'] } });
    h.s.toggleCollapsed(group);
    expect(h.s.collapsed()).toEqual([]);
    expect(h.patch.mock.calls.at(-1)![0]).toEqual({ poiFilter: { instanceId: 'A', siteId: 2, state: { types: [601, 602], untyped: false } } });
  });

  it('c. 保存した折り畳みをサイトを開いたときに当て、別のサイトと閉じたときは空。サイトの無い間は何もしない', () => {
    const h = harness();
    h.s.toggleCollapsed(h.s.tree()[0]!);
    expect(h.patch).not.toHaveBeenCalled();
    expect(h.s.collapsed()).toEqual([]);
    const settings = signal<AppSettings>({ ...DEFAULT_SETTINGS, poiFilters: [{ instanceId: 'A', siteId: 1, state: { types: [], untyped: false }, collapsed: ['g701', 'ungrouped'] }] });
    const s = new PoiFilterService({ settings: { settings, patch: vi.fn(async () => true) }, notices: { report: vi.fn(), clear: vi.fn() }, poi: { list: signal<PoiList | null>(LIST) }, language: () => 'en', labels: () => ({ unnamed: '-', ungrouped: 'No group', untyped: 'No type' }) });
    s.follow({ instanceId: 'A', siteId: 1 });
    expect(s.collapsed()).toEqual(['g701', 'ungrouped']);
    expect(s.tree().map((g) => s.isCollapsed(g))).toEqual([true, true]);
    s.follow({ instanceId: 'A', siteId: 2 });
    expect(s.collapsed()).toEqual([]);
    s.follow(null);
    expect(s.collapsed()).toEqual([]);
  });
});

describe('UT-4005 PoiFilterService.setAllCollapsed は全部のグループを畳む / 開き、入切は変えず、同じなら保存しない', () => {
  it('畳む → 同じ値 → 開く → サイト無し', () => {
    const h = harness();
    h.s.follow({ instanceId: 'A', siteId: 1 });
    const keys = h.s.tree().map((g) => g.key).sort();
    expect(keys.length).toBeGreaterThan(1);
    const state = h.s.state();
    const before = h.patch.mock.calls.length;
    h.s.setAllCollapsed(true);
    expect(h.s.collapsed()).toEqual(keys);
    expect(h.s.state()).toBe(state);
    expect(h.patch.mock.calls.length).toBe(before + 1);
    h.s.setAllCollapsed(true);
    expect(h.patch.mock.calls.length).toBe(before + 1);
    h.s.setAllCollapsed(false);
    expect(h.s.collapsed()).toEqual([]);
    expect(h.patch.mock.calls.length).toBe(before + 2);
    h.s.follow(null);
    h.s.setAllCollapsed(true);
    expect(h.s.collapsed()).toEqual([]);
    expect(h.patch.mock.calls.length).toBe(before + 2);
  });
});

describe('UT-4006 PoiFilterService.selectAll / selectNone は全部を入れる・外し、すでにそうなら保存しない', () => {
  it('外れ → 全部 → 全部(同じ)→ 外す → 外す(同じ)', () => {
    const h = harness();
    h.s.follow({ instanceId: 'A', siteId: 1 });
    h.s.selectNone();
    expect(h.s.allCheck()).toBe('off');
    const before = h.patch.mock.calls.length;
    h.s.selectNone();
    expect(h.patch.mock.calls.length).toBe(before);
    h.s.selectAll();
    expect(h.s.allCheck()).toBe('on');
    expect(h.patch.mock.calls.length).toBe(before + 1);
    h.s.selectAll();
    expect(h.patch.mock.calls.length).toBe(before + 1);
    h.s.selectNone();
    expect(h.s.allCheck()).toBe('off');
    expect(h.s.state()).toEqual({ types: [], untyped: false });
    expect(h.patch.mock.calls.length).toBe(before + 2);
  });
});
