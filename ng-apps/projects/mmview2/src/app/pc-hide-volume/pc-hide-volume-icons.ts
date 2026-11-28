// スペースクリアだけの線画を図形データ(`FeatureIconDef`)で持つ(pointcloud-hide-volume 詳細設計 §4.14)。
// 3Dモデルの一覧と同じ絵(全選択・選択解除・並べ替え・絞り込み・目・斜線の目・ごみ箱・2 行目のエンティティと POI タイプのピン)と、
// ビュープリセットの一覧と共通の絵(i・追加・編集・取り込み先へ)は `right-panel/list-command-icons.ts` の図形データを使い、
// ここに写さない。描くのは `features/feature-icon.ts` の `appFeatureIcon` で、枠の `<svg class="icon">` と `viewBox`・線の属性
// (3Dモデルの一覧と同じ値)はテンプレートが書く。
// 3Dモデル操作パネルと同じ絵(モデルに移動・比を固定の 2 状態・縮小 / 拡大・移動制限・基準点・水平にする・選択面に合わせる)は
// `floating-panel/cad-float-parts.ts` の図形データを使い、ここに写さない。
import type { FeatureIconDef } from '../features/feature-profile.types';

/** 点の入った箱(除去 OFF の絵。右ツールの意匠から斜線を除いた形)。 */
const BOX_WITH_POINTS: FeatureIconDef['shapes'] = [
  { tag: 'path', attrs: { d: 'M5 9l4-3h10v9l-4 3H5Z' } },
  { tag: 'path', attrs: { d: 'M5 9h10v9M15 9l4-3' } },
  { tag: 'circle', attrs: { cx: '8', cy: '13', r: '0.9' } },
  { tag: 'circle', attrs: { cx: '11', cy: '14', r: '0.9' } },
  { tag: 'circle', attrs: { cx: '9.5', cy: '16', r: '0.9' } },
];

/** 除去 ON(点の入った箱に斜線。本機能の右ツールの絵)。 */
export const PC_HIDE_HIDE_ON_ICON: FeatureIconDef = {
  shapes: [...BOX_WITH_POINTS, { tag: 'line', attrs: { x1: '3', y1: '3', x2: '21', y2: '21' } }],
};

/** 除去 OFF(点の入った箱。斜線なし)。 */
export const PC_HIDE_HIDE_OFF_ICON: FeatureIconDef = { shapes: BOX_WITH_POINTS };

/** 一覧の読み込み中(開いた円弧。回すのはスタイル。3Dモデルの一覧の読み込み中の行と同じ形)。 */
export const PC_HIDE_LOADING_ICON: FeatureIconDef = {
  shapes: [{ tag: 'path', attrs: { d: 'M20 11a8 8 0 1 0-2.3 6.3' } }],
};

/** 領域をポリゴンにする(五角形。操作パネルの形の欄)。 */
export const PC_HIDE_CONVERT_POLYGON_ICON: FeatureIconDef = {
  shapes: [{ tag: 'path', attrs: { d: 'M12 3.5l8.5 6.2-3.2 10H6.7l-3.2-10Z' } }],
};

/**
 * 操作のモードのショートカットの形状編集(§4.20.4)。不等辺の四角形の枠と、4 つの頂点に置いた一辺 4 の小さな四角(塗り無し)。
 * 五角形の「領域をポリゴンにする」と見分けるため、五角形にしない。枠の `<svg>` は 3Dモデルの `.reloc-icon` と同じ viewBox 24・線 1.8。
 */
export const PC_HIDE_SHAPE_EDIT_ICON: FeatureIconDef = {
  shapes: [
    { tag: 'path', attrs: { d: 'M7 6.5 17 4.5M19.3 6.6 19.5 15.7M17.4 17.8 7 18.9M5 16.9 5 8.5' } },
    { tag: 'rect', attrs: { x: '3', y: '4.5', width: '4', height: '4' } },
    { tag: 'rect', attrs: { x: '17', y: '2.6', width: '4', height: '4' } },
    { tag: 'rect', attrs: { x: '17.5', y: '15.7', width: '4', height: '4' } },
    { tag: 'rect', attrs: { x: '3', y: '16.9', width: '4', height: '4' } },
  ],
};

/**
 * 操作のモードのショートカットの属性編集(§4.20.4)。角丸の書類の枠と、その中の 3 行の「小さな点 + 横線」。
 */
export const PC_HIDE_ATTRIBUTES_ICON: FeatureIconDef = {
  shapes: [
    { tag: 'rect', attrs: { x: '5', y: '3', width: '14', height: '18', rx: '2' } },
    { tag: 'circle', attrs: { cx: '8.5', cy: '8', r: '0.9' } },
    { tag: 'circle', attrs: { cx: '8.5', cy: '12', r: '0.9' } },
    { tag: 'circle', attrs: { cx: '8.5', cy: '16', r: '0.9' } },
    { tag: 'path', attrs: { d: 'M11 8h5M11 12h5M11 16h5' } },
  ],
};

/**
 * 管理パネルの「スペースクリアの設定」(§3.8.5)。立体の枠の一部と歯車(歯車はビュープリセットの設定の絵と同じ形。機能は他の機能を
 * import しないので図形を本機能に持つ)。
 */
export const PC_HIDE_SETTINGS_ICON: FeatureIconDef = {
  shapes: [
    { tag: 'path', attrs: { d: 'M4 9l4-3h10v5' } },
    { tag: 'path', attrs: { d: 'M4 9h10v2M14 9l4-3M4 9v9h7' } },
    { tag: 'circle', attrs: { cx: '17.5', cy: '17.5', r: '2' } },
    { tag: 'path', attrs: { d: 'M17.5 13.5v1.5M17.5 20v1.5M13.5 17.5H15M20 17.5h1.5M14.7 14.7l1 1M19.3 19.3l1 1M14.7 20.3l1-1M19.3 15.7l1-1' } },
  ],
};


/**
 * 塗る範囲のトグル(§4.19.5)。立方体の線画の手前の面に斜線を足した形(側面・上面も塗ることを表す)。本機能だけの絵なので
 * 共有の図形データ(`right-panel/list-command-icons.ts`)には置かない。
 */
export const PC_HIDE_FILL_ALL_ICON: FeatureIconDef = {
  shapes: [
    { tag: 'path', attrs: { d: 'M4 9l4-4h12v11l-4 4H4Z' } },
    { tag: 'path', attrs: { d: 'M4 9h12v11M16 9l4-4' } },
    { tag: 'path', attrs: { d: 'M4 13l4-4M4 17l8-8M7 20l9-9M11 20l5-5' } },
  ],
};
