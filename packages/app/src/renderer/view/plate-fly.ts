// 記録へ飛ぶ先の視点の計算(詳細設計 §16.11.4、機能設計 §15.11.5)。純関数。
// 視点を center + n × max(1.5, 3 × 長辺) に置き、注視点を center とする。円筒は n を中心の外向きとして同じに扱う。
// n が上下に近い(|n_z| > 0.95)ときは視点がプレートの真上・真下になるので、上の向きを ẑ の代わりに e2 にする。
// 一人称のカメラ(yaw・pitch。ロールを持たない)へ写すときは、上下を見る向きの yaw を上の向きから決める。
import type { Vec3Tuple } from '../../shared/plate-api.ts';
import { PITCH_LIMIT, wrapYaw, type CloudCamera } from './cloud-camera.ts';

/** 視点の距離の下限(m)と長辺への倍率。 */
export const FLY_MIN_DISTANCE_M = 1.5;
export const FLY_SIDE_FACTOR = 3;
/** 上下に近いとみなす |n_z| の下限(これを超えたら上の向きを e2 にする)。 */
export const FLY_VERTICAL_NZ = 0.95;
/** 単位にする丸めの誤差(0.95 ちょうどを上下に近いとしない)。 */
const EPS = 1e-9;

export interface FlyTarget {
  readonly position: Vec3Tuple;
  readonly target: Vec3Tuple;
  /** 画面の上の向き(単位ベクトル)。 */
  readonly up: Vec3Tuple;
}

const norm = (a: Vec3Tuple): Vec3Tuple => {
  const l = Math.hypot(a[0], a[1], a[2]);
  return l === 0 ? [0, 0, 1] : [a[0] / l, a[1] / l, a[2] / l];
};

/** 上下に近い面の上の向き: e2 があればそれ、無ければ +x を面へ写したもの(+x と平行なら +y)。 */
function verticalUp(n: Vec3Tuple, e2: Vec3Tuple | null): Vec3Tuple {
  if (e2 !== null) return norm(e2);
  const reject = (a: Vec3Tuple): Vec3Tuple | null => {
    const d = a[0] * n[0] + a[1] * n[1] + a[2] * n[2];
    const r: Vec3Tuple = [a[0] - n[0] * d, a[1] - n[1] * d, a[2] - n[2] * d];
    return Math.hypot(r[0], r[1], r[2]) < 1e-9 ? null : norm(r);
  };
  return reject([1, 0, 0]) ?? reject([0, 1, 0])!;
}

/** 飛ぶ先。longSide はプレートの長辺(m)、e2 は平らな面の画像の上(円筒・不明は null)。 */
export function flyTarget(center: Vec3Tuple, n: Vec3Tuple, longSide: number, e2: Vec3Tuple | null = null): FlyTarget {
  const u = norm(n);
  const d = Math.max(FLY_MIN_DISTANCE_M, FLY_SIDE_FACTOR * longSide);
  const position: Vec3Tuple = [center[0] + u[0] * d, center[1] + u[1] * d, center[2] + u[2] * d];
  const up: Vec3Tuple = Math.abs(u[2]) > FLY_VERTICAL_NZ + EPS ? verticalUp(u, e2) : [0, 0, 1];
  return { position, target: [center[0], center[1], center[2]], up };
}

/** 飛ぶ先を一人称のカメラへ写す(fov は今のカメラのもの)。 */
export function flyCamera(t: FlyTarget, fov: number): CloudCamera {
  const dir = norm([t.target[0] - t.position[0], t.target[1] - t.position[1], t.target[2] - t.position[2]]);
  const pitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, (Math.asin(Math.max(-1, Math.min(1, dir[2]))) * 180) / Math.PI));
  let yaw: number;
  if (Math.abs(dir[2]) > FLY_VERTICAL_NZ) {
    // 真下を見るとき画面の上は yaw の向き、真上を見るときは yaw の逆の向き。
    const s = dir[2] < 0 ? 1 : -1;
    yaw = (Math.atan2(s * t.up[1], s * t.up[0]) * 180) / Math.PI;
  } else yaw = (Math.atan2(dir[1], dir[0]) * 180) / Math.PI;
  return { position: t.position, yaw: wrapYaw(yaw), pitch, fov };
}
