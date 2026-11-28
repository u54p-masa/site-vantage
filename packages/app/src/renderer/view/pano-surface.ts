// パノラマの表示のカーソルの面(詳細設計 §21.4.18、機能設計 §20.3.8)。今のパノラマの奥行きの画像(.nvr の奥行きの段。写真と同じ正距円筒・局所の向き、
// 撮影位置からの距離 mm。§21.4.16)で、画面の点の視線の方向にある面の位置と法線を求める。位置は視線の方向 × その画素の距離、法線は隣の画素
// (左右・上下に PANO_NORMAL_STEP_PX 離れた画素)の位置の差の外積で、カメラの側へ向ける。隣の画素の距離が中心と大きく違う(物の縁)・値なしのときは
// その側を中心で代え、両側とも使えなければ視線の逆向き(IVION が法線の無い当たりに使う向き)にする。純関数で、three を持たない。
import { equirectDirection, equirectPosition, rotateByQuat } from '../../shared/pano-geometry.ts';
import type { ViewPanoDepth } from '../../shared/viewer-api.ts';
import type { Vec3 } from './cloud-camera.ts';
import type { QuatW } from './mark-occlusion.ts';

/** 法線に使う隣の画素までの距離(px。1,024 × 512 の画像で 2 px ≈ 0.7°)。 */
export const PANO_NORMAL_STEP_PX = 2;
/** 隣の画素の距離の差の上限(中心の距離に対する比。超えたら物の縁とみて使わない)。 */
export const PANO_NORMAL_MAX_RATIO = 0.2;
/** 隣の画素の距離の差の上限の下限(m。近い面で比が小さくなりすぎないため)。 */
export const PANO_NORMAL_MIN_DIFF_M = 0.05;

export interface PanoSurface {
  /** 面の位置(サイト座標)。 */
  readonly point: Vec3;
  /** 面の法線(単位。カメラの側を向く)。 */
  readonly normal: Vec3;
  /** 撮影位置からの距離(m)。 */
  readonly distance: number;
  /** 法線を隣の画素から求めた(偽なら視線の逆向き)。 */
  readonly fitted: boolean;
}

type Depth = Pick<ViewPanoDepth, 'width' | 'height' | 'mm'>;

function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function along(origin: Vec3, dir: Vec3, d: number): Vec3 {
  return [origin[0] + dir[0] * d, origin[1] + dir[1] * d, origin[2] + dir[2] * d];
}

/**
 * origin(撮影位置)から dir(単位。サイト座標)の方向にある面。奥行きの画像にその方向の値が無ければ null。
 * quaternion はパノラマの向き [w, x, y, z](局所 → サイト)。
 */
export function panoSurfaceAlong(depth: Depth, quaternion: QuatW, origin: Vec3, dir: Vec3): PanoSurface | null {
  const { width, height, mm } = depth;
  const [w, x, y, z] = quaternion;
  const conj: QuatW = [w, -x, -y, -z];
  const local = rotateByQuat(conj, dir);
  const [px, py] = equirectPosition(width, height, local);
  const ix = Math.min(width - 1, Math.max(0, Math.floor(px)));
  const iy = Math.min(height - 1, Math.max(0, Math.floor(py)));
  const d = mm[iy * width + ix]! / 1000;
  if (d <= 0) return null;
  const point = along(origin, dir, d);
  const fallback: PanoSurface = { point, normal: [-dir[0], -dir[1], -dir[2]], distance: d, fitted: false };
  // 隣の画素の面の位置(画素の中心の方向 × その距離)。値なし・縁は null。
  const limit = Math.max(PANO_NORMAL_MIN_DIFF_M, PANO_NORMAL_MAX_RATIO * d);
  const at = (jx: number, jy: number): Vec3 | null => {
    const cx = ((jx % width) + width) % width;
    const cy = Math.min(height - 1, Math.max(0, jy));
    const dn = mm[cy * width + cx]! / 1000;
    if (dn <= 0 || Math.abs(dn - d) > limit) return null;
    return along(origin, rotateByQuat(quaternion, equirectDirection(width, height, cx + 0.5, cy + 0.5)), dn);
  };
  const center = along(origin, rotateByQuat(quaternion, equirectDirection(width, height, ix + 0.5, iy + 0.5)), d);
  const right = at(ix + PANO_NORMAL_STEP_PX, iy);
  const left = at(ix - PANO_NORMAL_STEP_PX, iy);
  const down = at(ix, iy + PANO_NORMAL_STEP_PX);
  const up = at(ix, iy - PANO_NORMAL_STEP_PX);
  if ((right === null && left === null) || (down === null && up === null)) return fallback;
  const n = cross(sub(right ?? center, left ?? center), sub(down ?? center, up ?? center));
  const len = Math.hypot(n[0], n[1], n[2]);
  if (!(len > 1e-12)) return fallback;
  // カメラ(撮影位置)の側へ向ける。
  const sign = n[0] * dir[0] + n[1] * dir[1] + n[2] * dir[2] > 0 ? -1 / len : 1 / len;
  return { point, normal: [n[0] * sign, n[1] * sign, n[2] * sign], distance: d, fitted: true };
}
