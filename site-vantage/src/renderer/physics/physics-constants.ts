// 簡易物理の内部の値(詳細設計 §65.2.2)。設定に出さない。three も Angular も知らない。

/** 索引に含める箱の外の幅(m)。クリアランスの上限と同じにして、クリアランスを変えても作り直さない。 */
export const PHYSICS_INDEX_MARGIN_M = 0.2;
/** 粗いセルの一辺(m)。 */
export const PHYSICS_CELL_M = 0.25;
/** セルの数の上限。超えるときはセルの一辺を倍にしていく。 */
export const PHYSICS_CELLS_MAX = 2 ** 24;
/** 構築のタイルの一辺の目安(m)。実の一辺は単位(points は v、bitmap は cell)の整数倍に丸める(§65.4.1)。 */
export const PHYSICS_TILE_M = 10;
/** 代表点の数の上限(メッシュ化の間引きと同じ。超えたら tooMany)。 */
export const PHYSICS_POINTS_MAX = 4_194_304;
/** 間引きの表の上限(バイト。超えたら memory で失敗)。 */
export const PHYSICS_VOXEL_TABLE_LIMIT_BYTES = 2 ** 30;
/** 二分探索の回数。 */
export const PHYSICS_BISECT_STEPS = 8;
/** 1 回の移動を刻む長さの上限(m)。 */
export const PHYSICS_SUBSTEP_M = 0.05;
/** 刻みの数の上限(超える移動は刻みを長くする)。 */
export const PHYSICS_SUBSTEPS_MAX = 64;
/** 壁ずりの向きの探索の角の刻み(度)。 */
export const PHYSICS_SLIDE_PROBE_STEP_DEG = 15;
/** 壁ずりの向きの探索の角の範囲(度。残りの移動の向きから ± この角まで)。 */
export const PHYSICS_SLIDE_PROBE_MAX_DEG = 90;
/** 壁ずりの接線への投影を採る、進んだ距離の下限(m)。これ未満なら向きの探索へ落とす。 */
export const PHYSICS_SLIDE_MIN_ADVANCE_M = PHYSICS_SUBSTEP_M / 4;
/** 壁ずりの押し出しの刻みの数(接線の線分の終点を、クリアランスをこの数で割った幅ずつ壁から離して試す)。 */
export const PHYSICS_SLIDE_PUSH_DIVS = 4;
/** 壁ずりの法線を当てはめた直線から取るとみなす、点の xy の広がりの小さい固有値 / 大きい固有値の上限。 */
export const PHYSICS_SLIDE_LINE_RATIO_MAX = 0.25;
/** 当たりが残る水平の移動で相手の側の向きを無しとする、点の重心と外接箱の中心の近さ(m。§65.21)。 */
export const PHYSICS_TOWARDS_CENTROID_MIN_M = 0.001;
/** 支持に要る足元の柱の数の下限(§65.10。足元の下面の柱がこれより少なければその数。1・2 点の浮いた点で支えない)。支持面の走査は回数の上限を持たない。 */
export const PHYSICS_SUPPORT_MIN_COLUMNS = 3;
/** 高さマップの格子の数の上限。超えるときはそのモデルだけ間隔を広げる。 */
export const PHYSICS_FOOTPRINT_CELLS_MAX = 4096;
/** 法線の z がこれ以上で上向き、−これ以下で下向き、他は横向き。 */
export const PHYSICS_FACE_COS = 0.7;
/** 示す接触点の数の上限(近い順)。 */
export const PHYSICS_CONTACTS_MAX = 64;
/** 当たっているモデルの上掛け(色の正は機能設計 §65.8)。 */
export const PHYSICS_HIT_COLOR = 0xff0000;
export const PHYSICS_HIT_OPACITY = 0.35;
/** 判定なしのモデルの上掛け(明るい灰。#808080 では周りの点群と明度が離れない)。 */
export const PHYSICS_OUTSIDE_COLOR = 0xe0e0e0;
export const PHYSICS_OUTSIDE_OPACITY = 0.35;
/** 接触点(§61.7 の赤い点と見分ける)。 */
export const PHYSICS_CONTACT_COLOR = 0xff8c00;
export const PHYSICS_CONTACT_SIZE_PX = 6;
