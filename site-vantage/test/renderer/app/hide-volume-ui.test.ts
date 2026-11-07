// hide-volume-ui.ts(詳細設計 §62.10。単体試験仕様 test-unit/hide-volume.yml の UT-6884)。名前の絞り込みと並べ替え・チェックの集合・絵柄と並べ替えの表。
import { describe, expect, it } from 'vitest';
import type { HideVolume } from '../../../src/shared/hide-volume.ts';
import { HIDE_SORT_ICONS, HIDE_SORT_LABEL_KEYS, HIDE_VOLUME_ICONS, NEXT_TITLE_SORT, checkedHideIds, toggleChecked, visibleHideVolumes } from '../../../src/renderer/app/hide-volume-ui.ts';
import { M3D_ICONS } from '../../../src/renderer/app/model3d/model3d-ui.ts';

const vol = (id: string, name: string): HideVolume => ({
  id,
  name,
  vertices: [
    [0, 0],
    [1, 0],
    [0, 1],
  ],
  bottom: 0,
  top: 1,
  enabled: true,
});

describe('UT-6884 visibleHideVolumes・checkedHideIds・toggleChecked と絵柄・並べ替えの表', () => {
  const list = [vol('c', 'Beta'), vol('a', 'alpha'), vol('b', 'Beta'), vol('d', '足場')];
  it('a. 絞り込みは前後の空白を除いた部分一致で大文字と小文字を区別せず、空なら全部を元の並びで返す', () => {
    expect(visibleHideVolumes(list, '', 'default')).toBe(list);
    expect(visibleHideVolumes(list, '  ', 'default')).toBe(list);
    expect(visibleHideVolumes(list, ' bet ', 'default').map((v) => v.id)).toEqual(['c', 'b']);
    expect(visibleHideVolumes(list, 'ALP', 'default').map((v) => v.id)).toEqual(['a']);
    expect(visibleHideVolumes(list, '足', 'default').map((v) => v.id)).toEqual(['d']);
    expect(visibleHideVolumes(list, 'none', 'default')).toEqual([]);
  });
  it('b. 並べ替えは名前のコード単位の順で、同じ名前は ID の順(降順でも)。降順は名前の逆。元の列を変えない', () => {
    expect(visibleHideVolumes(list, '', 'asc').map((v) => v.id)).toEqual(['b', 'c', 'a', 'd']);
    expect(visibleHideVolumes(list, '', 'desc').map((v) => v.id)).toEqual(['d', 'a', 'b', 'c']);
    expect(list.map((v) => v.id)).toEqual(['c', 'a', 'b', 'd']);
    expect([NEXT_TITLE_SORT.default, NEXT_TITLE_SORT.asc, NEXT_TITLE_SORT.desc]).toEqual(['asc', 'desc', 'default']);
  });
  it('c. checkedHideIds は一覧に残る ID を一覧の順で返し、toggleChecked は 1 つを反転した新しい集合を返す', () => {
    expect(checkedHideIds(list, new Set(['d', 'gone', 'c']))).toEqual(['c', 'd']);
    const base = new Set(['a']);
    const added = toggleChecked(base, 'b');
    expect([...added].sort()).toEqual(['a', 'b']);
    expect([...toggleChecked(added, 'a')]).toEqual(['b']);
    expect([...base]).toEqual(['a']);
  });
  it('d. 絵柄は空でない path の列で、選択・並べ替え・ごみ箱・編集は 3D モデルの一覧と同じ。並べ替えの表は 3 つの順を持つ', () => {
    for (const [name, paths] of Object.entries(HIDE_VOLUME_ICONS)) {
      expect(paths.length, name).toBeGreaterThan(0);
      for (const d of paths) expect(d, name).toMatch(/^M/);
    }
    for (const name of ['selectAll', 'clearSelection', 'sortDefault', 'sortAsc', 'sortDesc'] as const) expect(HIDE_VOLUME_ICONS[name]).toEqual(M3D_ICONS[name].map((s) => s.d));
    expect(HIDE_VOLUME_ICONS.trash).toEqual(M3D_ICONS.remove.map((s) => s.d));
    expect(HIDE_VOLUME_ICONS.edit).toEqual(M3D_ICONS.edit.map((s) => s.d));
    expect(HIDE_VOLUME_ICONS.hideOn).toEqual([...HIDE_VOLUME_ICONS.hideOff, 'M3 3L21 21']);
    expect(HIDE_SORT_ICONS).toEqual({ default: 'sortDefault', asc: 'sortAsc', desc: 'sortDesc' });
    expect(HIDE_SORT_LABEL_KEYS).toEqual({ default: 'hideVolume.command.sortDefault', asc: 'hideVolume.command.sortAsc', desc: 'hideVolume.command.sortDesc' });
  });
});
