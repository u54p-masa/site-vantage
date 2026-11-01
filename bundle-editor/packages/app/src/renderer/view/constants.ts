// ビューの値(機能設計 §2.9〜§2.12。実物レビューで決め直す)。

/** マーカーの円盤の半径(m)。 */
export const MARKER_RADIUS_M = 0.25;
/** 点群表示のロケーションマーカーを床から浮かせる高さ(m。パノラマ表示は浮かせない。機能設計 §2.11.4)。 */
export const CLOUD_MARKER_LIFT_M = 0.05;
/** クロスフェードの時間(ms)。 */
export const FADE_MS = 500;
/** クリックとみなす押してからの移動(px)。 */
export const CLICK_SLOP_PX = 4;
/** 選び直しの最短の間隔(ms)。 */
export const RESELECT_INTERVAL_MS = 100;
/** 点群のノードの同時の読み込み数。 */
export const MAX_NODE_LOADS = 16;
/** 点群のノードを GPU へ載せる(描ける印を付ける)数の 1 回の描画あたりの上限。 */
export const MAX_NODE_UPLOADS = 20;
/** 重なりの整理の印を読み取り側へ問い直す同時の数(ノードの読み込みの邪魔をしない)。 */
export const MAX_OVERLAP_REFRESHES = 4;
/** カメラの近い面と遠い面(パノラマ・点群)。 */
export const PANO_NEAR_FAR = [0.05, 1000] as const;
export const CLOUD_NEAR = 0.1;
/** オルソのカメラの近い面と遠い面(m。見え方がカメラの距離によらないので、カメラの後ろに入った点も描く。詳細設計 §2.16)。 */
export const ORTHO_NEAR_FAR = [-10_000, 10_000] as const;
/** 点群表示の透視カメラの遠平面の最大(m。遠平面は min(範囲, この値)。詳細設計 §4.63)。 */
export const CLOUD_FAR_MAX_M = 1000;
