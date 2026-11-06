// 簡易物理の内部の値(詳細設計 §65.2.2)。設定に出さない。three も Angular も知らない。

/** 索引に含める箱の外の幅(m)。クリアランスの上限と同じにして、クリアランスを変えても作り直さない。 */
export const PHYSICS_INDEX_MARGIN_M = 0.2;
/** 粗いセルの一辺(m)。 */
export const PHYSICS_CELL_M = 0.25;
/** セルの数の上限。超えるときはセルの一辺を倍にしていく。 */
export const PHYSICS_CELLS_MAX = 2 ** 24;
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
/** 支持でないとした面を飛ばして探し直す回数の上限。 */
export const PHYSICS_DROP_ITER_MAX = 16;
/** 高さマップの格子の数の上限。超えるときはそのモデルだけ間隔を広げる。 */
export const PHYSICS_FOOTPRINT_CELLS_MAX = 4096;
/** 法線の z がこれ以上で上向き、−これ以下で下向き、他は横向き。 */
export const PHYSICS_FACE_COS = 0.7;
/** 示す接触点の数の上限(近い順)。 */
export const PHYSICS_CONTACTS_MAX = 64;
/** 当たっているモデルの上掛け(色の正は機能設計 §65.8)。 */
export const PHYSICS_HIT_COLOR = 0xff0000;
export const PHYSICS_HIT_OPACITY = 0.35;
/** 判定なしのモデルの上掛け。 */
export const PHYSICS_OUTSIDE_COLOR = 0x808080;
export const PHYSICS_OUTSIDE_OPACITY = 0.35;
/** 接触点(§61.7 の赤い点と見分ける)。 */
export const PHYSICS_CONTACT_COLOR = 0xff8c00;
export const PHYSICS_CONTACT_SIZE_PX = 6;
