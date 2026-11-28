// hide-volume-ui.ts(詳細設計 §62.10・§62.24.8。hide-volume-4.yml の UT-7274。単体試験仕様 test-unit/hide-volume.yml の UT-6884 と hide-volume-3.yml の UT-7245、hide-volume-5.yml の UT-7289)。埋め込みの高さ(§62.21.3)と操作パネルの表(§62.20)。名前の絞り込みと並べ替え・チェックの集合・絵柄と並べ替えの表。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { HideVolume } from '../../../src/shared/hide-volume.ts';
import { HIDE_EMBED_SPLIT, HIDE_SORT_ICONS, HIDE_SORT_LABEL_KEYS, HIDE_VOLUME_ICONS, NEXT_TITLE_SORT, bulkDeleteTargets, checkedHideIds, resolveHideEmbedHeight, toggleChecked, visibleHideVolumes } from '../../../src/renderer/app/hide-volume-ui.ts';
import { HIDE_MODE_ICONS, HIDE_MODE_LABEL_KEYS, HIDE_MODE_SHORTCUTS, HIDE_NOTICE_KEYS, HIDE_SAVE_BLOCK_KEYS, deletePointReasonKey } from '../../../src/renderer/app/hide-volume-ops-panel.ts';
import { M3D_ICONS, circlePath } from '../../../src/renderer/app/model3d/model3d-ui.ts';

const vol = (id: string, name: string): HideVolume => ({
  id,
  name,
  version: 2,
  origin: [0, 0, 0],
  orientationDeg: [0, 0, 0],
  shape: 'polygon',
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
    // 形状の表示・非表示は mmview2 の LIST_EYE_ICON・LIST_EYE_OFF_ICON(円は circle の属性を path にしたもの)。
    const mm = readFileSync(join(process.cwd(), '..', '..', 'ng-apps', 'projects', 'mmview2', 'src', 'app', 'right-panel', 'list-command-icons.ts'), 'utf8');
    const block = (name: string): string => new RegExp(`export const ${name}: FeatureIconDef = \\{[\\s\\S]*?\\n\\};`).exec(mm)![0];
    const ds = (name: string): string[] => [...block(name).matchAll(/d: '([^']+)'/g)].map((m) => m[1]!);
    const circle = /cx: '([\d.]+)', cy: '([\d.]+)', r: '([\d.]+)'/.exec(block('LIST_EYE_ICON'))!;
    expect(HIDE_VOLUME_ICONS.eye).toEqual([...ds('LIST_EYE_ICON'), circlePath(Number(circle[1]), Number(circle[2]), Number(circle[3]))]);
    expect(HIDE_VOLUME_ICONS.eyeOff).toEqual(ds('LIST_EYE_OFF_ICON'));
    expect(HIDE_SORT_ICONS).toEqual({ default: 'sortDefault', asc: 'sortAsc', desc: 'sortDesc' });
    expect(HIDE_SORT_LABEL_KEYS).toEqual({ default: 'hideVolume.command.sortDefault', asc: 'hideVolume.command.sortAsc', desc: 'hideVolume.command.sortDesc' });
  });
});

describe('UT-7245 resolveHideEmbedHeight(ハンドル 6 px・両側の最小 100 px・既定 min(本体 ÷ 3, 500))と操作パネルの表', () => {
  it('a. 本体がハンドルの高さ以下・有限でなければ出さない(null)', () => {
    expect(HIDE_EMBED_SPLIT).toEqual({ handle: 6, min: 100, defaultMax: 500 });
    expect(resolveHideEmbedHeight(200, 6)).toBeNull();
    expect(resolveHideEmbedHeight(200, 0)).toBeNull();
    expect(resolveHideEmbedHeight(200, Number.NaN)).toBeNull();
    expect(resolveHideEmbedHeight(200, Number.POSITIVE_INFINITY)).toBeNull();
  });
  it('b. 両側の最小を満たせない本体(6 < h < 206)はハンドルを除いた残りを半々(候補値を見ない)', () => {
    expect(resolveHideEmbedHeight(null, 7)).toBe(0.5);
    expect(resolveHideEmbedHeight(150, 106)).toBe(50);
    expect(resolveHideEmbedHeight(999, 205)).toBe(99.5);
  });
  it('c. それ以上は候補値(null・非有限は既定)を [100, 本体 − 106] に挟む', () => {
    expect(resolveHideEmbedHeight(null, 206)).toBe(100);
    expect(resolveHideEmbedHeight(null, 900)).toBe(300);
    expect(resolveHideEmbedHeight(null, 3000)).toBe(500);
    expect(resolveHideEmbedHeight(Number.NaN, 900)).toBe(300);
    expect(resolveHideEmbedHeight(250, 900)).toBe(250);
    expect(resolveHideEmbedHeight(50, 900)).toBe(100);
    expect(resolveHideEmbedHeight(5000, 900)).toBe(794);
  });
  it('d. ショートカットの並び・アイコン・文言、保存の理由と知らせの文言、選んだ点を削除の理由', () => {
    expect(HIDE_MODE_SHORTCUTS).toEqual(['move', 'rotate', 'relocate', 'shape', 'attributes']);
    expect(HIDE_MODE_ICONS).toEqual({ move: 'move', rotate: 'rotate', relocate: 'relocate', shape: 'shapeEdit', attributes: 'attributesEdit' });
    for (const name of Object.values(HIDE_MODE_ICONS)) expect(M3D_ICONS[name].length, name).toBeGreaterThan(0);
    expect(HIDE_MODE_LABEL_KEYS).toEqual({ move: 'model3d.ops.mode.move', rotate: 'model3d.ops.mode.rotate', relocate: 'model3d.ops.mode.relocate', shape: 'hideVolume.editor.shapeEditMode', attributes: 'hideVolume.editor.attributesMode' });
    expect(HIDE_SAVE_BLOCK_KEYS).toEqual({ notPlaced: 'hideVolume.editor.reason.notPlaced', invalidShape: 'hideVolume.editor.reason.invalidShape', nameEmpty: 'hideVolume.editor.name.empty', nameTooLong: 'hideVolume.editor.name.tooLong' });
    expect(HIDE_NOTICE_KEYS).toEqual({ intersect: 'hideVolume.editor.reject.intersect', vertexLimit: 'hideVolume.editor.reject.vertexLimit', minVertices: 'hideVolume.editor.reject.minVertices' });
    expect(deletePointReasonKey(null, 5)).toBe('hideVolume.editor.reason.selectPoint');
    expect(deletePointReasonKey(0, 3)).toBe('hideVolume.editor.reason.minVertices');
    expect(deletePointReasonKey(2, 4)).toBeNull();
  });
});

describe('UT-7289 bulkDeleteTargets は見せている行のうちチェックした行から直している行を除いた ID と、チェックしたが外した数を返す', () => {
  const visible = [vol('a', 'A'), vol('b', 'B'), vol('c', 'C')];
  it('UT-7289 a〜e', () => {
    expect(bulkDeleteTargets(visible, new Set(['a', 'c']), 'c')).toEqual({ ids: ['a'], excluded: 1 });
    expect(bulkDeleteTargets(visible, new Set(['a', 'c']), null)).toEqual({ ids: ['a', 'c'], excluded: 0 });
    expect(bulkDeleteTargets(visible, new Set(), 'c')).toEqual({ ids: [], excluded: 0 });
    expect(bulkDeleteTargets(visible, new Set(['b']), 'b')).toEqual({ ids: [], excluded: 1 });
    // e. 一覧に無い ID は数えない(checkedHideIds で一覧に残る ID だけにしてから渡す)。
    expect(checkedHideIds(visible, new Set(['c', 'gone']))).toEqual(['c']);
    expect(bulkDeleteTargets(visible, new Set(checkedHideIds(visible, new Set(['c', 'gone']))), null)).toEqual({ ids: ['c'], excluded: 0 });
  });
});

describe('UT-7274 絵柄 HIDE_VOLUME_ICONS.fillAll は mmview2 の PC_HIDE_FILL_ALL_ICON と同じ 3 本の path を持つ', () => {
  it('UT-7274 並びと d の文字列が一致する', () => {
    const mm = readFileSync(join(process.cwd(), '..', '..', 'ng-apps', 'projects', 'mmview2', 'src', 'app', 'pc-hide-volume', 'pc-hide-volume-icons.ts'), 'utf8');
    const block = /export const PC_HIDE_FILL_ALL_ICON[\s\S]*?\n\};/.exec(mm)![0];
    const ds = [...block.matchAll(/d: '([^']+)'/g)].map((m) => m[1]);
    expect(ds).toHaveLength(3);
    expect(HIDE_VOLUME_ICONS.fillAll).toEqual(ds);
  });
});
