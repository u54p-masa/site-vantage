// 「全体を表示」で箱を今の視線の向きのまま画面にちょうど収める視点の計算(機能設計 §2.5.1、詳細設計 §5.6.1)。
// 箱は 8 頂点で受ける(クロップの有向の箱は cropCorners、サイトの軸に沿う箱は boxCorners)。外接球ではなく頂点を写して収めるので、余白は FIT_MARGIN だけになる。
import type { Box3, Vec3 } from '../../shared/node-box.ts';
import { type CloudCamera, clampOrthoMpp, direction, dot, orthoDistanceOf, rightAxis, scale, sub, upAxis } from './cloud-camera.ts';
import { ORBIT_PITCH_MAX, type OrbitState } from './orbit-camera.ts';
import { FIT_NEAR_M } from './site-fit.ts';

/** 画面の端に残す余白(画面の半幅・半高に対する割合)。写した頂点の最も外の点が端から 2 % の所に来る。 */
export const FIT_MARGIN = 0.02;
/** 平行投影の見える高さの下限(m。箱が 1 点に潰れていても 0 にしない)。 */
export const FIT_BOX_MIN_HEIGHT_M = 0.1;

type Orientation = Pick<CloudCamera, 'yaw' | 'pitch'>;

/** 軸に沿う箱の 8 頂点。 */
export function boxCorners(box: Box3): Vec3[] {
  const out: Vec3[] = [];
  for (let c = 0; c < 8; c++) out.push([c & 4 ? box.max[0] : box.min[0], c & 2 ? box.max[1] : box.min[1], c & 1 ? box.max[2] : box.min[2]]);
  return out;
}

/** 頂点の重心(直方体の 8 頂点なら箱の中心)。頂点が無ければ原点。 */
export function cornersCenter(corners: readonly Vec3[]): Vec3 {
  const n = Math.max(1, corners.length);
  return [0, 1, 2].map((k) => corners.reduce((a, p) => a + p[k]!, 0) / n) as unknown as Vec3;
}

/** 頂点を、注視点(重心)を原点にしたカメラの右・上・視線の座標へ写す。 */
function cameraFrame(corners: readonly Vec3[], cam: Orientation): { readonly x: number; readonly y: number; readonly z: number }[] {
  const c = cornersCenter(corners);
  const f = direction(cam.yaw, cam.pitch);
  const r = rightAxis(cam.yaw);
  const u = upAxis(cam.yaw, cam.pitch);
  return corners.map((p) => {
    const rel = sub(p, c);
    return { x: dot(rel, r), y: dot(rel, u), z: dot(rel, f) };
  });
}

/**
 * 透視: 注視点(頂点の重心)から視点までの距離 d。向き(yaw・pitch)は cam のまま、頂点を縦の画角 fovY(度)と横の画角(aspect = 幅 ÷ 高さ)の
 * 両方の 1 − FIT_MARGIN の内に収める最小の d(頂点ごとに |x| ÷ (tanH (1 − m)) − z と |y| ÷ (tanV (1 − m)) − z の最大)。
 * 最も手前の頂点が近平面(FIT_NEAR_M)より手前にならない下限を持つ。頂点が無ければ FIT_NEAR_M。
 */
export function fitBoxDistance(corners: readonly Vec3[], cam: Orientation, aspect: number, fovY: number): number {
  const k = 1 - FIT_MARGIN;
  const tanV = Math.tan((fovY * Math.PI) / 360) * k;
  const tanH = tanV * Math.max(aspect, 1e-3);
  let d = FIT_NEAR_M;
  for (const q of cameraFrame(corners, cam)) d = Math.max(d, Math.abs(q.x) / tanH - q.z, Math.abs(q.y) / tanV - q.z, FIT_NEAR_M - q.z);
  return d;
}

/** 平行投影: 注視点を頂点の重心にして、写した頂点の縦の広がりと横の広がり ÷ aspect の大きいほうを 1 − FIT_MARGIN に収める見える高さ(m)。 */
export function fitBoxOrthoHeight(corners: readonly Vec3[], cam: Orientation, aspect: number): number {
  let half = 0;
  const a = Math.max(aspect, 1e-3);
  for (const q of cameraFrame(corners, cam)) half = Math.max(half, Math.abs(q.y), Math.abs(q.x) / a);
  return Math.max(FIT_BOX_MIN_HEIGHT_M, (2 * half) / (1 - FIT_MARGIN));
}

export interface FitBoxView {
  /** 注視点(頂点の重心)。 */
  readonly center: Vec3;
  /** 注視点から視点までの距離(m)。平行投影は 縮尺 × 300(オービットの縮尺の式 距離 ÷ 300 で同じ縮尺になる距離)。 */
  readonly distance: number;
  /** 置く視点(向きと画角は cam のまま、位置は 注視点 − 視線 × distance。縮尺は持たない)。 */
  readonly camera: CloudCamera;
  /** 平行投影の縮尺(m/px。透視なら null)。 */
  readonly orthoMpp: number | null;
}

/**
 * 今の向きのまま箱の頂点を収める視点(透視は fitBoxDistance、平行投影は fitBoxOrthoHeight)。orthoHeightPx は平行投影なら描く面の高さ(px)、透視なら null。
 * 平行投影の縮尺は 見える高さ ÷ orthoHeightPx を縮尺の範囲に挟んだもの。
 */
export function fitBoxView(corners: readonly Vec3[], cam: CloudCamera, aspect: number, orthoHeightPx: number | null): FitBoxView {
  const center = cornersCenter(corners);
  const orthoMpp = orthoHeightPx !== null ? clampOrthoMpp(fitBoxOrthoHeight(corners, cam, aspect) / Math.max(1, orthoHeightPx)) : null;
  const distance = orthoMpp !== null ? orthoDistanceOf(orthoMpp) : fitBoxDistance(corners, cam, aspect, cam.fov);
  const camera: CloudCamera = { position: sub(center, scale(direction(cam.yaw, cam.pitch), distance)), yaw: cam.yaw, pitch: cam.pitch, fov: cam.fov };
  return { center, distance, camera, orthoMpp };
}

/**
 * オービットの状態へ収めた視点を当てる: 注視点と距離だけを替え、方位・仰角・画角は保つ。クロップのオービット(keepFree)でなく、
 * 下からも見られるオービット(pitchMax を持つ)で仰角が 0° 以下なら、pitchMax を外して普段のオービットへ戻す(機能設計 §45.3。見上げていれば向きを保つため残す)。
 */
export function fitOrbitState(o: OrbitState, fit: FitBoxView, keepFree: boolean): OrbitState {
  const next: OrbitState = { ...o, target: fit.center, distance: fit.distance };
  if (keepFree || next.pitchMax === undefined || next.pitch > ORBIT_PITCH_MAX) return next;
  const { pitchMax: _drop, ...rest } = next;
  return rest;
}
