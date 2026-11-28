// 右パネルの一覧のコマンドバーと行の線画を図形データで持つ(pointcloud-hide-volume 詳細設計 §4.14)。
// 他のパネル(スペースクリア・ビュープリセット)が `features/feature-icon.ts` の `appFeatureIcon` で描く。枠の `<svg class="icon">` と
// `viewBox`・線の属性は描く側のテンプレートが書く。持つ絵は 2 種類:
// - 3Dモデルの一覧と同じ絵(全選択・選択解除・並べ替えの 3 状態・絞り込み・目・斜線の目・ごみ箱・2 行目のエンティティと POI タイプのピン)。
//   **`model3d-view.ts` のインラインの線画は書き換えない**(3Dモデルの DOM を変えない)。2か所がずれたら
//   `list-command-icons.spec.ts` が `model3d-view.ts` の原文と照合して落とす。
// - 2 つの機能の一覧に共通の絵(i・追加・編集・取り込み先へ)。3Dモデルの一覧に無いので、ここの図形データが唯一の正。
import type { FeatureIconDef } from '../features/feature-profile.types';

/** 全て選択(枠 + チェック)。 */
export const LIST_SELECT_ALL_ICON: FeatureIconDef = {
  shapes: [
    { tag: 'rect', attrs: { x: '4', y: '4', width: '16', height: '16', rx: '2' } },
    { tag: 'path', attrs: { d: 'M8 12l3 3 5-6' } },
  ],
};

/** 選択解除(枠 + ×)。 */
export const LIST_CLEAR_SELECTION_ICON: FeatureIconDef = {
  shapes: [
    { tag: 'rect', attrs: { x: '4', y: '4', width: '16', height: '16', rx: '2' } },
    { tag: 'path', attrs: { d: 'M9 9l6 6M15 9l-6 6' } },
  ],
};

/** タイトル順の並べ替え: 元の並び(上向きの矢印と下向きの矢印を左右に並べる)。 */
export const LIST_SORT_DEFAULT_ICON: FeatureIconDef = {
  shapes: [
    { tag: 'path', attrs: { d: 'M8 19V5M4.5 8.5 8 5l3.5 3.5' } },
    { tag: 'path', attrs: { d: 'M16 5v14M12.5 15.5 16 19l3.5-3.5' } },
  ],
};

/** タイトル順の並べ替え: 昇順(上向きの矢印 + 上から「A」「Z」)。 */
export const LIST_SORT_ASC_ICON: FeatureIconDef = {
  shapes: [
    { tag: 'path', attrs: { d: 'M6 20V4M3 7l3-3 3 3' } },
    { tag: 'path', attrs: { d: 'M13.5 10.5 16.5 3l3 7.5M14.6 7.8h3.8' } },
    { tag: 'path', attrs: { d: 'M13.5 13.5h6l-6 7.5h6' } },
  ],
};

/** タイトル順の並べ替え: 降順(下向きの矢印 + 上から「Z」「A」)。 */
export const LIST_SORT_DESC_ICON: FeatureIconDef = {
  shapes: [
    { tag: 'path', attrs: { d: 'M6 4v16M3 17l3 3 3-3' } },
    { tag: 'path', attrs: { d: 'M13.5 3h6l-6 7.5h6' } },
    { tag: 'path', attrs: { d: 'M13.5 21l3-7.5 3 7.5M14.6 18.3h3.8' } },
  ],
};

/** 絞り込み(漏斗)。 */
export const LIST_FILTER_ICON: FeatureIconDef = {
  shapes: [{ tag: 'path', attrs: { d: 'M4 5h16l-6 7.5V19l-4 1.5v-8L4 5Z' } }],
};

/** 目(表示)。 */
export const LIST_EYE_ICON: FeatureIconDef = {
  shapes: [
    { tag: 'path', attrs: { d: 'M2 12s3.5-6.5 10-6.5S22 12 22 12s-3.5 6.5-10 6.5S2 12 2 12Z' } },
    { tag: 'circle', attrs: { cx: '12', cy: '12', r: '2.6' } },
  ],
};

/** 斜線の目(非表示)。 */
export const LIST_EYE_OFF_ICON: FeatureIconDef = {
  shapes: [
    {
      tag: 'path',
      attrs: {
        d: 'M3 3l18 18M10.6 5.1A10 10 0 0 1 22 12a15 15 0 0 1-3.2 3.8M6.6 6.6A14 14 0 0 0 2 12s3.5 6.5 10 6.5c1.4 0 2.7-.3 3.9-.8',
      },
    },
  ],
};

/** ごみ箱(削除)。 */
export const LIST_TRASH_ICON: FeatureIconDef = {
  shapes: [{ tag: 'path', attrs: { d: 'M4 7h16M9 7V5h6v2M6.5 7l1 13h9l1-13M10 11v6M14 11v6' } }],
};

/** 行の2行目のエンティティ(四隅に印のある枠)。 */
export const LIST_ENTITY_ICON: FeatureIconDef = {
  shapes: [
    { tag: 'rect', attrs: { x: '5', y: '5', width: '14', height: '14', rx: '1' } },
    { tag: 'rect', attrs: { x: '2.5', y: '2.5', width: '3', height: '3', fill: 'currentColor', stroke: 'none' } },
    { tag: 'rect', attrs: { x: '18.5', y: '2.5', width: '3', height: '3', fill: 'currentColor', stroke: 'none' } },
    { tag: 'rect', attrs: { x: '2.5', y: '18.5', width: '3', height: '3', fill: 'currentColor', stroke: 'none' } },
    { tag: 'rect', attrs: { x: '18.5', y: '18.5', width: '3', height: '3', fill: 'currentColor', stroke: 'none' } },
  ],
};

/** 行の2行目の POI タイプ(ピン)。 */
export const LIST_POI_TYPE_ICON: FeatureIconDef = {
  shapes: [
    { tag: 'path', attrs: { d: 'M12 21s6-5.2 6-10a6 6 0 0 0-12 0c0 4.8 6 10 6 10Z' } },
    { tag: 'circle', attrs: { cx: '12', cy: '10.5', r: '2' } },
  ],
};

// ---- 2 つの機能の一覧に共通の絵(3Dモデルの一覧に無い) ----

/** 機能の説明(丸に i)。 */
export const LIST_INFO_ICON: FeatureIconDef = {
  shapes: [
    { tag: 'circle', attrs: { cx: '12', cy: '12', r: '9' } },
    { tag: 'path', attrs: { d: 'M12 11v6M12 7.5v.5' } },
  ],
};

/** 追加(+)。 */
export const LIST_ADD_ICON: FeatureIconDef = {
  shapes: [{ tag: 'path', attrs: { d: 'M12 5v14M5 12h14' } }],
};

/** 編集(鉛筆)。 */
export const LIST_EDIT_ICON: FeatureIconDef = {
  shapes: [{ tag: 'path', attrs: { d: 'M4 20h4L19 9l-4-4L4 16v4ZM13.5 6.5l4 4' } }],
};

/** 行の「取り込み先へ」(プロジェクトエクスプローラーのポート。project-explorer 詳細設計 §1.3)。 */
export const LIST_SEND_TO_INTAKE_ICON: FeatureIconDef = {
  shapes: [
    { tag: 'path', attrs: { d: 'M6 6l10 10M16 9v7H9' } },
    { tag: 'path', attrs: { d: 'M4 20h16' } },
  ],
};

/** 個人ライブラリの鍵の印(南京錠。model3d-library 詳細設計 §4.14.4)。 */
export const LIBRARY_LOCK_ICON: FeatureIconDef = {
  shapes: [
    { tag: 'rect', attrs: { x: '5', y: '11', width: '14', height: '10', rx: '2' } },
    { tag: 'path', attrs: { d: 'M8 11V7a4 4 0 0 1 8 0v4' } },
  ],
};
