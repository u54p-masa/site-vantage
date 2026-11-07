// 右パネル「スペースクリア」の区画の絵柄・並べ替え・絞り込みの純関数と表(詳細設計 §62.10)。Angular に依存しない。
// 絵柄は mmview2 の pc-hide-volume-icons.ts と right-panel/list-command-icons.ts の図形データ(24 × 24 の線画)を path の d に写す。
import { type HideVolume } from '../../shared/hide-volume.ts';
import { NEXT_TITLE_SORT, circlePath, rectPath, type TitleSort } from './model3d/model3d-ui.ts';

export { NEXT_TITLE_SORT, type TitleSort };

/** 点の入った箱(MM の BOX_WITH_POINTS。除去 OFF の絵)。 */
const BOX_WITH_POINTS: readonly string[] = ['M5 9l4-3h10v9l-4 3H5Z', 'M5 9h10v9M15 9l4-3', circlePath(8, 13, 0.9), circlePath(11, 14, 0.9), circlePath(9.5, 16, 0.9)];

/** 区画の絵柄(各要素が 1 本の path の d)。 */
export const HIDE_VOLUME_ICONS = {
  // コマンドバー(MM LIST_SELECT_ALL_ICON・LIST_CLEAR_SELECTION_ICON・LIST_SORT_*_ICON・LIST_TRASH_ICON・LIST_ADD_ICON)
  selectAll: [rectPath(4, 4, 16, 16, 2), 'M8 12l3 3 5-6'],
  clearSelection: [rectPath(4, 4, 16, 16, 2), 'M9 9l6 6M15 9l-6 6'],
  sortDefault: ['M8 19V5M4.5 8.5 8 5l3.5 3.5', 'M16 5v14M12.5 15.5 16 19l3.5-3.5'],
  sortAsc: ['M6 20V4M3 7l3-3 3 3', 'M13.5 10.5 16.5 3l3 7.5M14.6 7.8h3.8', 'M13.5 13.5h6l-6 7.5h6'],
  sortDesc: ['M6 4v16M3 17l3 3 3-3', 'M13.5 3h6l-6 7.5h6', 'M13.5 21l3-7.5 3 7.5M14.6 18.3h3.8'],
  // 除去 ON(MM PC_HIDE_HIDE_ON_ICON。点の入った箱に斜線)・除去 OFF(PC_HIDE_HIDE_OFF_ICON)
  hideOn: [...BOX_WITH_POINTS, 'M3 3L21 21'],
  hideOff: BOX_WITH_POINTS,
  trash: ['M4 7h16M9 7V5h6v2M6.5 7l1 13h9l1-13M10 11v6M14 11v6'],
  add: ['M12 5v14M5 12h14'],
  // 多角形を描く(SiteVantage だけの入口。絵は MM PC_HIDE_CONVERT_POLYGON_ICON の五角形)
  polygon: ['M12 3.5l8.5 6.2-3.2 10H6.7l-3.2-10Z'],
  // 行の編集(MM LIST_EDIT_ICON)
  edit: ['M4 20h4L19 9l-4-4L4 16v4ZM13.5 6.5l4 4'],
  // 埋め込みの見出しの閉じる(MM panel-embed-split.ts の閉じる)
  close: ['M5 5l14 14M19 5L5 19'],
} as const satisfies Record<string, readonly string[]>;

export type HideVolumeIconName = keyof typeof HIDE_VOLUME_ICONS;

/** 並べ替えのボタンの絵。 */
export const HIDE_SORT_ICONS: Readonly<Record<TitleSort, HideVolumeIconName>> = { default: 'sortDefault', asc: 'sortAsc', desc: 'sortDesc' };

/** 並べ替えのボタンのツールチップ・読み上げ名(MM SORT_LABEL_KEYS と同じ文)。 */
export const HIDE_SORT_LABEL_KEYS: Readonly<Record<TitleSort, string>> = {
  default: 'hideVolume.command.sortDefault',
  asc: 'hideVolume.command.sortAsc',
  desc: 'hideVolume.command.sortDesc',
};

/** UTF-16 のコード単位の順(3D モデルの一覧と同じ比べ方)。 */
const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** 見せる行: 名前の部分一致(前後の空白を除き、大文字と小文字を区別しない)で絞り、名前の順に並べる(同じ名前は ID の順)。元の並びは保存の順。 */
export function visibleHideVolumes(volumes: readonly HideVolume[], query: string, sort: TitleSort): readonly HideVolume[] {
  const q = query.trim().toLowerCase();
  const rows = q === '' ? volumes : volumes.filter((v) => v.name.toLowerCase().includes(q));
  if (sort === 'default') return rows;
  const sign = sort === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => sign * compareText(a.name, b.name) || compareText(a.id, b.id));
}

/** チェックの付いた行のうち、今の一覧に残っている ID(一覧の順)。 */
export function checkedHideIds(volumes: readonly HideVolume[], checked: ReadonlySet<string>): readonly string[] {
  return volumes.filter((v) => checked.has(v.id)).map((v) => v.id);
}

/** 1 つの ID のチェックを反転した集合。 */
export function toggleChecked(checked: ReadonlySet<string>, id: string): ReadonlySet<string> {
  const next = new Set(checked);
  if (!next.delete(id)) next.add(id);
  return next;
}
