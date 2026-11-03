// 写りの視線の円錐と、読むノードの判定(詳細設計 §16.5.1、機能設計 §15.5.1)。プレートの worker と PlateRun が使う純粋な計算で、Angular と worker の口を知らない。
// 判定は全解像度の読み取り full-res-reader.ts の交わりの判定 NodeFilter の形で渡す。保守的に多く読む側に倒す。
import type { Box3 } from '../../shared/node-box.ts';
import type { AngularBox, QuatTuple, Vec3Tuple } from '../../shared/plate-api.ts';
import { cross, dot, length, sub } from '../../shared/plate-frame.ts';
import { EQUIRECT_HEIGHT, EQUIRECT_WIDTH, equirectDirection, rotateByQuat } from '../../shared/pano-geometry.ts';
import type { NodeFilter } from '../volume/full-res-reader.ts';

/** 写りの外接の角の範囲に足す余白(度)。 */
export const CONE_MARGIN_DEG = 2;
/** 境で読む側に倒す余裕(rad・m)。 */
const EPS = 1e-9;

/** 視線の円錐と球の交わり。apex はパノラマの位置(サイト座標)、axis は単位ベクトル、radius は読む距離 r(m)。 */
export interface ViewCone {
  readonly apex: Vec3Tuple;
  readonly axis: Vec3Tuple;
  readonly halfAngleRad: number;
  readonly radius: number;
}

/** 2 つの単位ベクトルの角(rad)。小さい角でも精度を保つよう atan2 で求める。 */
export function angleBetween(a: Vec3Tuple, b: Vec3Tuple): number {
  return Math.atan2(length(cross(a, b)), dot(a, b));
}

/**
 * 写りの外接の角の範囲(4,096 × 2,048 の基準。x1・y1 は範囲の終わりの境)から局所の円錐を作り、パノラマの向き q でサイトへ回す。
 * 軸は範囲の中心の方向、半角は軸から 4 隅と辺の中点までの角の最大 + 2°。極にかかる写り(y0 ≦ 0 か y1 ≧ 2,048)は軸を極の方向とする。
 */
export function viewCone(box: AngularBox, position: Vec3Tuple, quaternion: QuatTuple, radius: number): ViewCone {
  const xc = (box.x0 + box.x1) / 2;
  const yc = (box.y0 + box.y1) / 2;
  const dir = (x: number, y: number): Vec3Tuple => equirectDirection(EQUIRECT_WIDTH, EQUIRECT_HEIGHT, x, y) as Vec3Tuple;
  let axis: Vec3Tuple;
  if (box.y0 <= 0) axis = [0, 0, 1];
  else if (box.y1 >= EQUIRECT_HEIGHT) axis = [0, 0, -1];
  else axis = dir(xc, yc);
  const probes: readonly (readonly [number, number])[] = [
    [box.x0, box.y0], [box.x1, box.y0], [box.x0, box.y1], [box.x1, box.y1],
    [xc, box.y0], [xc, box.y1], [box.x0, yc], [box.x1, yc],
  ];
  let half = 0;
  for (const [x, y] of probes) half = Math.max(half, angleBetween(axis, dir(x, y)));
  half = Math.min(Math.PI, half + (CONE_MARGIN_DEG * Math.PI) / 180);
  return { apex: position, axis: rotateByQuat(quaternion, axis) as Vec3Tuple, halfAngleRad: half, radius };
}

/**
 * 外接球(中心 m・半径 R)が円錐と球の両方に交わるか(§16.5.1)。
 * |m − p| ≤ r + R かつ、|m − p| ≤ R か ∠(軸, m − p) ≤ 半角 + asin(R / |m − p|)。境は通す。
 */
export function sphereMeetsCone(cone: ViewCone, center: Vec3Tuple, R: number): boolean {
  const v = sub(center, cone.apex);
  const d = length(v);
  if (d > cone.radius + R + EPS) return false;
  if (d <= R) return true;
  const unit: Vec3Tuple = [v[0] / d, v[1] / d, v[2] / d];
  return angleBetween(cone.axis, unit) <= cone.halfAngleRad + Math.asin(R / d) + EPS;
}

/** ノードの判定。サイトへ移した外接箱の外接球が、どれかの円錐と交われば割合 1、どれとも交わらなければ null。 */
export function coneFilter(cones: readonly ViewCone[]): NodeFilter {
  return (box: Box3) => {
    const center: Vec3Tuple = [(box.min[0] + box.max[0]) / 2, (box.min[1] + box.max[1]) / 2, (box.min[2] + box.max[2]) / 2];
    const R = Math.hypot(box.max[0] - box.min[0], box.max[1] - box.min[1], box.max[2] - box.min[2]) / 2;
    return cones.some((c) => sphereMeetsCone(c, center, R)) ? 1 : null;
  };
}
