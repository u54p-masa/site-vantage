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
