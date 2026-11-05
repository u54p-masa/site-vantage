// POI の表示の木の入切の保存の形と設定の読み・検証・併合(詳細設計 §33.2)。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsStore, normalizeSettings } from '../../src/main/settings-store.ts';
import { DEFAULT_SETTINGS, parseSettingsPatch } from '../../src/shared/bridge-api.ts';
import { POI_FILTER_LIMITS, applyPoiFilterPatch, findPoiFilter, parsePoiFilterPatch, parsePoiFilterState, readPoiFilterRows } from '../../src/shared/poi-filter.ts';
import { mergeSettings } from '../../src/renderer/services/settings.service.ts';
import { makeBackend } from '../main/backend-harness.ts';
import { useTmp } from '../main/helpers.ts';

const tmp = useTmp();
beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => undefined));
afterEach(() => void vi.restoreAllMocks());

const row = (instanceId: string, siteId: number, types: number[], untyped = false) => ({ instanceId, siteId, state: { types, untyped } });

describe('POI の表示の木の入切の形', () => {
  it('UT-4000 parsePoiFilterState と parsePoiFilterPatch は種類の ID の列と種類なしの真偽を受け、形の違いは null', () => {
    expect(parsePoiFilterState({ types: [3, 1], untyped: true })).toEqual({ types: [1, 3], untyped: true });
    expect(parsePoiFilterState({ types: [], untyped: false })).toEqual({ types: [], untyped: false });
    const many = Array.from({ length: POI_FILTER_LIMITS.typesMax + 1 }, (_, i) => i);
    for (const types of [[1.5], ['1'], [1, 1], many, 'x', null]) expect(parsePoiFilterState({ types, untyped: false }), JSON.stringify(types).slice(0, 20)).toBeNull();
    expect(parsePoiFilterState({ types: [-1, 2], untyped: false })).toEqual({ types: [-1, 2], untyped: false });
    for (const untyped of [undefined, 'true', 1]) expect(parsePoiFilterState({ types: [], untyped })).toBeNull();
    expect(parsePoiFilterState({ types: [], untyped: false, x: 1 })).toBeNull();
    expect(parsePoiFilterPatch(row('A', 1, [2, 1]))).toEqual(row('A', 1, [1, 2]));
    expect(parsePoiFilterPatch(row('', 1, []))).toBeNull();
    expect(parsePoiFilterPatch(row('A', -1, []))).toBeNull();
    expect(parsePoiFilterPatch({ instanceId: 'A', siteId: 1, state: { types: [1] } })).toBeNull();
    expect(parsePoiFilterPatch({ ...row('A', 1, []), extra: true })).toBeNull();
  });

  it('UT-4001 readPoiFilterRows・applyPoiFilterPatch・findPoiFilter はサイトごとの行の列を整え、書き、引く', () => {
    const read = readPoiFilterRows([row('A', 1, [1]), row('X', 1, [1]), { instanceId: 'A', siteId: 2, state: { types: 'x', untyped: false } }, row('A', 3, [5]), row('A', 1, [2], true)], new Set(['A']));
    expect(read).toEqual([row('A', 3, [5]), row('A', 1, [2], true)]);
    expect(readPoiFilterRows('x', new Set(['A']))).toEqual([]);
    const applied = applyPoiFilterPatch(read, row('A', 3, [6]));
    expect(applied).toEqual([row('A', 1, [2], true), row('A', 3, [6])]);
    expect(findPoiFilter(applied, 'A', 3)).toEqual({ types: [6], untyped: false });
    expect(findPoiFilter(applied, 'A', 9)).toBeNull();
  });

  it('UT-4002 設定は poiFilters を読み・受け、showPois は読み捨てて変更では拒む', () => {
    const s = normalizeSettings({ showPois: false, poiFilters: [row('A', 1, [1]), row('B', 1, [2])] }, new Set(['A']));
    expect('showPois' in s).toBe(false);
    expect(s.poiFilters).toEqual([row('A', 1, [1])]);
    expect(parseSettingsPatch({ poiFilter: row('A', 1, [1]) })).toEqual({ poiFilter: row('A', 1, [1]) });
    expect(parseSettingsPatch({ poiFilter: row('A', 1, [1.5]) })).toBeNull();
    expect(parseSettingsPatch({ showPois: false })).toBeNull();
    expect(DEFAULT_SETTINGS.poiFilters).toEqual([]);
    expect('showPois' in DEFAULT_SETTINGS).toBe(false);
  });

  it('UT-4003 SettingsStore.patch で poiFilter を書くとファイルに残り、インスタンスを除くとその行を落とし、settings:update は未登録のインスタンスを拒む', async () => {
    const m = makeBackend(tmp());
    const a = m.b.instancesAdd('https://a.example', 'A');
    const b = m.b.instancesAdd('https://b.example', 'B');
    m.settings.patch({ poiFilter: row(a.id, 1, [3], true) });
    m.settings.patch({ poiFilter: row(b.id, 1, [4]) });
    expect(new SettingsStore(m.dir).settings.poiFilters).toEqual([row(a.id, 1, [3], true), row(b.id, 1, [4])]);
    m.b.instancesRemove(a.id);
    expect(m.settings.settings.poiFilters).toEqual([row(b.id, 1, [4])]);
    expect(new SettingsStore(m.dir).settings.poiFilters).toEqual([row(b.id, 1, [4])]);
    await expect(m.b.settingsUpdate({ poiFilter: row('C', 1, [1]) })).rejects.toBeDefined();
    expect(m.settings.settings.poiFilters).toEqual([row(b.id, 1, [4])]);
    const r = await m.b.settingsUpdate({ poiFilter: row(b.id, 2, []) });
    expect(r.settings.poiFilters.at(-1)).toEqual(row(b.id, 2, []));
  });

  it('UT-4004 mergeSettings は poiFilter を同じ関数で当て、showPois を扱わない', () => {
    const a = mergeSettings(DEFAULT_SETTINGS, { poiFilter: row('A', 1, [1]) });
    expect(a.poiFilters).toEqual([row('A', 1, [1])]);
    const b = mergeSettings(a, { pointSize: 3 });
    expect(b.poiFilters).toEqual(a.poiFilters);
    for (const s of [a, b]) expect('showPois' in s).toBe(false);
  });
});
