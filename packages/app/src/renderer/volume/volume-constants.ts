// 体積の計測の定数(詳細設計 §11.11・機能設計 §10)。保存の検証に使う上限は shared/bridge-api.ts の VOLUME_LIMITS。

/** 頂点の高さを取る円の半径(m。要件 REQ-63)。 */
export const VERTEX_RADIUS_M = 0.3;
/** 頂点の高さの分位(下位 10%)と上面の分位(上位 5% の値 = 95 パーセンタイル)。百分率の整数で持つ(順位を整数で求めるため)。 */
export const VERTEX_PERCENT = 10;
export const TOP_PERCENT = 95;
/** 格子の大きさの選択肢と既定(m)。 */
export const CELL_SIZES = [0.05, 0.1, 0.2, 0.5] as const;
export const DEFAULT_CELL_SIZE = 0.1;
/** 格子の数の上限(機能設計 §10.7)。 */
export const MAX_CELLS = 10_000_000;
/** 持つ点のバイト数の上限(要件 §4.1)と 1 点のバイト数(列番号 32 ビット + 高さ単精度)。 */
export const MAX_HELD_BYTES = 2 * 1024 ** 3;
export const HELD_BYTES_PER_POINT = 8;
/** 行ごとの塊の大きさ(点。§11.11)。最初は小さく持ち、倍にしてこの大きさまで伸ばす。 */
export const ROW_CHUNK_POINTS = 65_536;
export const ROW_CHUNK_FIRST = 256;
/** 重ね表示の格子の上限(§11.11)。 */
export const MAX_OVERLAY_CELLS = 1_000_000;
/** 計算の原点の z の丸め(m。§11.11)。 */
export const ORIGIN_Z_STEP_M = 1;
/** ポリゴンの頂点の数の上限と下限、頂点どうしの最小の距離(m)と最小の面積(m²)(機能設計 §10.4.4)。 */
export const MAX_VERTICES = 200;
export const MIN_VERTICES = 3;
export const MIN_VERTEX_GAP_M = 0.01;
export const MIN_AREA_M2 = 0.01;
/** 体積の要求の同時の本数(部分可視のノードと可視性のある proxy は 2 本。§11.4)。 */
export const MAX_VOLUME_REQUESTS = 8;
/** 体積だけの読み込み途中の予算(バイト。§11.4)。 */
export const VOLUME_IN_FLIGHT_BYTES = 256 * 1024 ** 2;
/** busy を受けたときに出し直すまでの時間(ms)。 */
export const VOLUME_BUSY_RETRY_MS = 1000;
/** 予約できずに待つときの見直しの間隔(ms。体積の読み込みが 1 本も無いときだけ使う)。 */
export const VOLUME_BUDGET_RETRY_MS = 100;
/** 高さの上限の範囲(機能設計 §10.4.2): 底面からは 0.1〜1,000 m、サイトの座標の高さと水平面の数値はサイトの箱の高さの範囲から ±100 m。 */
export const CEILING_BASE_MIN_M = 0.1;
export const CEILING_BASE_MAX_M = 1000;
export const SITE_HEIGHT_MARGIN_M = 100;
/** 平面図のクリックとドラッグの境(px)と当たりの半径(px)(機能設計 §10.4.4)。 */
export const PLAN_DRAG_PX = 4;
export const PLAN_HIT_PX = 8;
/** 補った割合の注意の境(機能設計 §10.4.5)。 */
export const FILLED_WARN_RATIO = 0.2;
/** 進み具合の段階の重み(階層 : 点 : 計算。機能設計 §10.8)。 */
export const STAGE_WEIGHTS = [1, 8, 1] as const;
