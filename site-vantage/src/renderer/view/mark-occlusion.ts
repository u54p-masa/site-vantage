// 印の遮蔽の式(詳細設計 §21.4.16、機能設計 §20.5.12)。今のパノラマの奥行きの画像(.nvr の奥行きの段。写真と同じ正距円筒・局所の向き、
// 撮影位置からの距離 mm)の、点の方向の距離と比べ、点より寄せる距離を超えて手前に物があれば隠れる(POI の visibility_check の 0.3 m と同じ寄せ)。
// パノラマの表示の POI の隠れと、奥行きの球のテクスチャ(depthMeters)に使う。純関数で、three を持たない。
import { equirectPosition, rotateByQuat } from '../../shared/pano-geometry.ts';
import type { ViewPanoDepth } from '../../shared/viewer-api.ts';
import type { Vec3 } from './cloud-camera.ts';

/** 隠れの判定で印の側へ寄せる距離(m。POI_OCCLUDE_BIAS_M と同じ)。 */
export const MARK_OCCLUDE_BIAS_M = 0.3;

/**
 * パノラマの表示で 3D モデルなどを奥行きの画像で隠すときの寄せ(m)。IVION 12.1.6 の写真の球が奥行きに足す safety margin(0.1 m)と同じ。
 * 描く側(3D 表示のシーンの奥行きの球)とクリックの当たり(SiteViewController.panoHides)が同じ値を使う(詳細設計 §21.4.19)。
 */
export const PANO_MODEL_OCCLUDE_BIAS_M = 0.1;

/** 四元数 [w, x, y, z]。 */
export type QuatW = readonly [number, number, number, number];

/** 奥行きの画像の、origin から point の方向の距離(m)。画素は最近傍。値なし(0)・同じ位置なら null。 */
export function depthToward(depth: Pick<ViewPanoDepth, 'width' | 'height' | 'mm'>, quaternion: QuatW, origin: Vec3, point: Vec3): number | null {
  const d: [number, number, number] = [point[0] - origin[0], point[1] - origin[1], point[2] - origin[2]];
  if (d[0] === 0 && d[1] === 0 && d[2] === 0) return null;
  // サイト → 局所は共役の回転。
  const [w, x, y, z] = quaternion;
  const local = rotateByQuat([w, -x, -y, -z], d);
  const [px, py] = equirectPosition(depth.width, depth.height, local);
  const ix = Math.min(depth.width - 1, Math.max(0, Math.floor(px)));
  const iy = Math.min(depth.height - 1, Math.max(0, Math.floor(py)));
  const mm = depth.mm[iy * depth.width + ix]!;
  return mm === 0 ? null : mm / 1000;
}

/** 奥行きの画像で point が隠れるか(その方向の物が point より bias を超えて手前)。奥行きが無い方向は隠れない。 */
export function hiddenByDepth(depth: Pick<ViewPanoDepth, 'width' | 'height' | 'mm'>, quaternion: QuatW, origin: Vec3, point: Vec3, bias: number = MARK_OCCLUDE_BIAS_M): boolean {
  const toward = depthToward(depth, quaternion, origin, point);
  if (toward === null) return false;
  return toward < Math.hypot(point[0] - origin[0], point[1] - origin[1], point[2] - origin[2]) - bias;
}

/** 奥行きの画像の mm を同じ並び(行 0 が上 = 緯度 +90°)の m にする(パノラマの表示の奥行きの球のテクスチャ。詳細設計 §21.4.16)。0(値なし)は 0。 */
export function depthMeters(depth: Pick<ViewPanoDepth, 'mm'>): Float32Array {
  const out = new Float32Array(depth.mm.length);
  for (let i = 0; i < out.length; i++) out[i] = depth.mm[i]! / 1000;
  return out;
}
