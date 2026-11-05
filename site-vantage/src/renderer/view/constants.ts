// レンダラの定数(詳細設計 §4.1・§4.4)。

/** 選び直しの最短の間隔(ms)。 */
export const RESELECT_INTERVAL_MS = 100;
/** 点群の読み込みの進みによる描き直しの最短の間隔(ms。詳細設計 §21.4.14)。続けて描くとホバーの入力と描画がその後ろで待つため。 */
export const LOAD_RENDER_INTERVAL_MS = 150;
/** 読み込みの同時の本数(cloud:read-hierarchy と cloud:read-node の要求の数。部分可視のノードは 2 本)。 */
export const MAX_NODE_LOADS = 32;
/** 点群のノードを GPU へ載せる(描ける印を付ける)数の 1 回の描画あたりの上限。 */
export const MAX_NODE_UPLOADS = 20;
/** 子を候補に入れる画面上の半径の下限(px)。 */
export const MIN_NODE_PIXELS = 50;
/** 描く段の上限(根が 0)。 */
export const MAX_NODE_DEPTH = 8;
/** 失敗したノードを読み直さない時間(ms)。 */
export const NODE_RETRY_AFTER_MS = 30_000;
/** dataset:open の同時の数。 */
export const MAX_DATASET_OPENS = 4;

// ---- POI(詳細設計 §9.4.9) ----

/** 印の直径(CSS px): 通常・選択中。 */
export const POI_MARKER_PX = 28;
export const POI_SELECTED_PX = 36;
/** 台の中の絵の四角(CSS px)。 */
export const POI_ICON_PX = 20;
/** 一覧の行の絵(CSS px)。 */
export const POI_LIST_ICON_PX = 16;
/** アトラスの 1 区画の px と、縦横の区画の数。 */
export const POI_ATLAS_CELL_PX = 64;
export const POI_ATLAS_GRID = 16;
/** クリックとして許す押下から離すまでの移動(px)。 */
export const POI_CLICK_SLOP_PX = 4;
/** 視点の移動: POI から手前へ置く距離(m)と時間(ms)。 */
export const POI_FOCUS_DISTANCE_M = 8;
export const POI_FOCUS_MS = 500;
/** クリックとみなす押下から離すまでの動き(px)。押した位置からのユークリッド距離で、ちょうどこの値は「動いていない」に含める(詳細設計 §14.7.1)。 */
export const CLICK_MOVE_PX = 3;
/** ダブルクリックの 2 回目までの時間(ms。計測と 3D モデルの再配置で共有する。詳細設計 §14.7.3)。 */
export const DOUBLE_CLICK_MS = 400;
/** ダブルクリックの 2 回目の位置の許し(px。ちょうどこの値は同じ位置に含める)。 */
export const DOUBLE_CLICK_PX = 3;
