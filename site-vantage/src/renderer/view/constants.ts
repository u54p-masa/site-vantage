// レンダラの定数(詳細設計 §4.1・§4.4)。

/** 選び直しの最短の間隔(ms)。 */
export const RESELECT_INTERVAL_MS = 100;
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
/** クリックとみなす押下から離すまでの動き(px)。押した位置からのユークリッド距離で、ちょうどこの値は「動いていない」に含める(詳細設計 §14.7.1)。 */
export const CLICK_MOVE_PX = 3;
/** ダブルクリックの 2 回目までの時間(ms。計測と 3D モデルの再配置で共有する。詳細設計 §14.7.3)。 */
export const DOUBLE_CLICK_MS = 400;
/** ダブルクリックの 2 回目の位置の許し(px。ちょうどこの値は同じ位置に含める)。 */
export const DOUBLE_CLICK_PX = 3;
