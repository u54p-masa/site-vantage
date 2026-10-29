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
  const rotation: Mat3 = [json.r11, json.r12, json.r13, json.r21, json.r22, json.r23, json.r31, json.r32, json.r33];
  return { rotation, translation: [json.tx, json.ty, json.tz], quaternion: quaternionFromMatrix(rotation) };
}

/** データセット座標の姿勢をサイト座標へ移す。 */
export function toSitePose(transform: SiteTransform, position: Vec3, quaternion: Quat): Pose {
  const [r11, r12, r13, r21, r22, r23, r31, r32, r33] = transform.rotation;
  const [x, y, z] = position;
  const [tx, ty, tz] = transform.translation;
  return {
    position: [r11 * x + r12 * y + r13 * z + tx, r21 * x + r22 * y + r23 * z + ty, r31 * x + r32 * y + r33 * z + tz],
    quaternion: nonNegativeW(multiplyQuat(transform.quaternion, quaternion)),
  };
}

/** 回転行列から四元数を作る(対角和が正・r11・r22・r33 が最大の 4 つの枝)。正規化し、w ≥ 0 にそろえる。 */
export function quaternionFromMatrix(m: Mat3): Quat {
  const [r11, r12, r13, r21, r22, r23, r31, r32, r33] = m;
  const trace = r11 + r22 + r33;
  let q: [number, number, number, number];
  if (trace > 0) {
    const s = Math.sqrt(trace + 1) * 2;
    q = [s / 4, (r32 - r23) / s, (r13 - r31) / s, (r21 - r12) / s];
  } else if (r11 > r22 && r11 > r33) {
    const s = Math.sqrt(1 + r11 - r22 - r33) * 2;
    q = [(r32 - r23) / s, s / 4, (r12 + r21) / s, (r13 + r31) / s];
  } else if (r22 > r33) {
    const s = Math.sqrt(1 + r22 - r11 - r33) * 2;
    q = [(r13 - r31) / s, (r12 + r21) / s, s / 4, (r23 + r32) / s];
  } else {
    const s = Math.sqrt(1 + r33 - r11 - r22) * 2;
    q = [(r21 - r12) / s, (r13 + r31) / s, (r23 + r32) / s, s / 4];
  }
  // site_transform の行列は厳密な直交からわずかにずれるため、正規化する(詳細設計 §4.3)。
  const n = Math.hypot(q[0], q[1], q[2], q[3]);
  return nonNegativeW([q[0] / n, q[1] / n, q[2] / n, q[3] / n]);
}

/** 四元数の積 a ⊗ b。 */
export function multiplyQuat(a: Quat, b: Quat): Quat {
  const [aw, ax, ay, az] = a;
  const [bw, bx, by, bz] = b;
  return [
    aw * bw - ax * bx - ay * by - az * bz,
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
  ];
}

/** w < 0 なら符号を反転する。-0 は 0 にそろえる(+ 0 で -0 が 0 になる)。 */
function nonNegativeW(q: Quat): Quat {
  const sign = q[0] < 0 ? -1 : 1;
  return [sign * q[0] + 0, sign * q[1] + 0, sign * q[2] + 0, sign * q[3] + 0];
}
