// 右パネル「スペースクリア」の区画の絵柄・並べ替え・絞り込み・埋め込みの高さの純関数と表(詳細設計 §62.10・§62.21.3)。Angular に依存しない。
// 絵柄は mmview2 の pc-hide-volume-icons.ts と right-panel/list-command-icons.ts の図形データ(24 × 24 の線画)を path の d に写す。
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
  // 塗る範囲の全面(MM PC_HIDE_FILL_ALL_ICON。立方体の線画の手前の面に斜線。詳細設計 §62.24.8)
  fillAll: ['M4 9l4-4h12v11l-4 4H4Z', 'M4 9h12v11M16 9l4-4', 'M4 13l4-4M4 17l8-8M7 20l9-9M11 20l5-5'],
  // 形状の表示(MM LIST_EYE_ICON)・非表示(LIST_EYE_OFF_ICON)
  eye: ['M2 12s3.5-6.5 10-6.5S22 12 22 12s-3.5 6.5-10 6.5S2 12 2 12Z', circlePath(12, 12, 2.6)],
  eyeOff: ['M3 3l18 18M10.6 5.1A10 10 0 0 1 22 12a15 15 0 0 1-3.2 3.8M6.6 6.6A14 14 0 0 0 2 12s3.5 6.5 10 6.5c1.4 0 2.7-.3 3.9-.8'],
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

/** 一覧の行の要る項目(スペースクリアの立体とマスクの行が共有する。詳細設計 §73.5.2)。 */
export interface NamedRow {
  readonly id: string;
  readonly name: string;
}

/** 見せる行: 名前の部分一致(前後の空白を除き、大文字と小文字を区別しない)で絞り、名前の順に並べる(同じ名前は ID の順)。元の並びは保存の順。 */
export function visibleHideVolumes<T extends NamedRow>(volumes: readonly T[], query: string, sort: TitleSort): readonly T[] {
  const q = query.trim().toLowerCase();
  const rows = q === '' ? volumes : volumes.filter((v) => v.name.toLowerCase().includes(q));
  if (sort === 'default') return rows;
  const sign = sort === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => sign * compareText(a.name, b.name) || compareText(a.id, b.id));
}

/** チェックの付いた行のうち、今の一覧に残っている ID(一覧の順)。 */
export function checkedHideIds(volumes: readonly NamedRow[], checked: ReadonlySet<string>): readonly string[] {
  return volumes.filter((v) => checked.has(v.id)).map((v) => v.id);
}

/**
 * まとめての削除の対象: 見せている行のうちチェックした行で、直している行を除いたもの(ids)と、
 * チェックしたが対象から外した数(excluded。絞り込みで隠れている行・直している行)。checked は一覧に残る ID だけを渡す(checkedHideIds の値)。
 */
export function bulkDeleteTargets(visible: readonly NamedRow[], checked: ReadonlySet<string>, editingId: string | null): { readonly ids: readonly string[]; readonly excluded: number } {
  const ids = visible.filter((v) => checked.has(v.id) && v.id !== editingId).map((v) => v.id);
  return { ids, excluded: checked.size - ids.length };
}

/** 1 つの ID のチェックを反転した集合。 */
export function toggleChecked(checked: ReadonlySet<string>, id: string): ReadonlySet<string> {
  const next = new Set(checked);
  if (!next.delete(id)) next.add(id);
  return next;
}

/** 埋め込みの分割ハンドルの高さ(px)・両側の最小(px)・既定の上限(px)(mmview2 MODEL3D_SPLIT_HANDLE_HEIGHT・MODEL3D_SPLIT_MIN_HEIGHT・MODEL3D_EMBED_DEFAULT_MAX_HEIGHT)。 */
export const HIDE_EMBED_SPLIT = { handle: 6, min: 100, defaultMax: 500 } as const;

/**
 * 埋め込みの操作パネルの高さ(px。詳細設計 §62.21.3。mmview2 resolveModel3dEmbedHeight の写し)。段の判定を先に行い、そのあとで候補値を使う:
 * 本体の高さがハンドルの高さ以下なら出さない(null)、両側の最小を満たせなければハンドルを除いた残りを半々、それ以上なら候補値(null・非有限は既定 min(本体 ÷ 3, 500))を
 * [最小, 本体 − 最小 − ハンドル] に挟む。
 */
export function resolveHideEmbedHeight(candidate: number | null, bodyHeight: number): number | null {
  const { handle, min, defaultMax } = HIDE_EMBED_SPLIT;
  if (!Number.isFinite(bodyHeight) || bodyHeight <= handle) return null;
  if (bodyHeight < min * 2 + handle) return (bodyHeight - handle) / 2;
  const base = candidate !== null && Number.isFinite(candidate) ? candidate : Math.min(bodyHeight / 3, defaultMax);
  return Math.min(Math.max(base, min), bodyHeight - min - handle);
}
