// サイト座標への変換(詳細設計 §4.3)。位置 p_site = R · p + t、向き q_site = q(R) ⊗ q(左から掛ける)。
// 四元数は bundle のファイルと同じ [w, x, y, z] の並び。q(R) は対角和の符号で分ける標準の方法で作って正規化し、返す四元数は w ≥ 0 にそろえる。

export type Vec3 = readonly [number, number, number];
/** [w, x, y, z]。 */
export type Quat = readonly [number, number, number, number];
/** 行優先の 3 × 3([r11, r12, r13, r21, …, r33])。 */
export type Mat3 = readonly [number, number, number, number, number, number, number, number, number];

/** alignment.json の site_transform(12 個の数)。 */
export interface SiteTransformJson {
  readonly r11: number;
  readonly r12: number;
  readonly r13: number;
  readonly r21: number;
  readonly r22: number;
  readonly r23: number;
  readonly r31: number;
  readonly r32: number;
  readonly r33: number;
  readonly tx: number;
  readonly ty: number;
  readonly tz: number;
}

export interface SiteTransform {
  readonly rotation: Mat3;
  readonly translation: Vec3;
  /** q(R)(正規化済み)。 */
  readonly quaternion: Quat;
}

export interface Pose {
  readonly position: Vec3;
  readonly quaternion: Quat;
}

/** site_transform から回転と並進を作る。 */
export function siteTransformOf(json: SiteTransformJson): SiteTransform {
  throw new Error('未実装: siteTransformOf');
}

/** データセット座標の姿勢をサイト座標へ移す。 */
export function toSitePose(transform: SiteTransform, position: Vec3, quaternion: Quat): Pose {
  throw new Error('未実装: toSitePose');
}

/** 回転行列から四元数を作る(対角和が正・r11・r22・r33 が最大の 4 つの枝)。正規化し、w ≥ 0 にそろえる。 */
export function quaternionFromMatrix(m: Mat3): Quat {
  throw new Error('未実装: quaternionFromMatrix');
}

/** 四元数の積 a ⊗ b。 */
export function multiplyQuat(a: Quat, b: Quat): Quat {
  throw new Error('未実装: multiplyQuat');
}
