// 点群表示のカメラの状態と幾何(詳細設計 §1.5・§53.2)。一人称の量の計算だけを持つ。
// CloudCamera はサイト座標の値だけを持つ不変の組で、操作の関数は新しい組を返す。three のカメラはこの組から毎回写す。
// yaw は +x から反時計回りの度([0, 360))、pitch は上が正の度。カメラは +z を上にして傾けない(ロールを持たない)。

import type { Vec3 } from '../../shared/node-box.ts';

export type { Vec3 };

export interface CloudCamera {
  readonly position: Vec3;
  readonly yaw: number;
  readonly pitch: number;
  /** 縦の FOV(度)。平行投影の間も保つ(透視へ戻すときに使う)。 */
  readonly fov: number;
  /**
   * 平行投影の縮尺(画面の 1 px あたりの m。IVION 12.1.6 の resolution と同じ)。在れば平行投影で、position は視点(注視点 − 視線 × 距離)。無ければ透視。
   * 見える範囲は縮尺 × 描く面の px で決まり、窓の大きさを変えても縮尺は変わらない(詳細設計 §53.2)。
   */
  readonly orthoMpp?: number;
}

/**
 * 平行投影のカメラを視点の後ろに置く距離(m)。光線の起点もここに置き、視点の後ろの物にも届かせる(詳細設計 §53.2)。
 * IVION 12.1.6 の OrbitCameraController の ORTHOGRAPHIC_CAMERA_PROJECTION_DISTANCE と同じ 300。遠く置くとシェーダのビュー座標が大きくなり、
 * float32 の刻みで面の向きを画素の差分から求める材質(flatShading)に縞が出る。
 */
export const ORTHO_DEPTH_M = 300;
/** オービットの距離から平行投影の縮尺への係数(1 ÷ ORTHO_DEPTH_M。IVION の DISTANCE_TO_RESOLUTION_FACTOR)。縮尺 = 距離 × この値。 */
export const ORTHO_MPP_PER_DISTANCE = 1 / ORTHO_DEPTH_M;
/** 平行投影の縮尺の下限(m/px。IVION の ORTHOGRAPHIC_MIN_ZOOM_PROXY 0.075 m ÷ 300)。 */
export const ORTHO_MPP_MIN = 0.00025;
/** 平行投影の縮尺の上限(m/px。IVION の MIN_ZOOM 1,000 m ÷ 300)。 */
export const ORTHO_MPP_MAX = 1000 / ORTHO_DEPTH_M;
/**
 * 透視から平行投影へ切り替えたときの縮尺(m/px)。IVION の enableOrthographicMode はオービットの距離を ORBITING_DISTANCE_FOR_ORTHOGRAPHIC_CAMERA(10 m)にしてから
 * applyPositionFromFirstPersonCameraController で 10 m 足すので、距離 20 m ÷ 300 = 1/15(約 0.0667)になる。
 */
export const ORTHO_INITIAL_MPP = 20 / ORTHO_DEPTH_M;
/** 平行投影のホイールの底と割り(縮尺に 1.1 ^ (deltaY ÷ 40) を掛ける。IVION の ORTHOGRAPHIC_WHEEL_STEP 0.1 と getMouseWheelDelta の 40)。 */
export const ORTHO_WHEEL_BASE = 1.1;
export const ORTHO_WHEEL_DIVISOR = 40;
/** 平行投影のカメラの近い面(m。IVION と同じ 0.1)。 */
export const ORTHO_NEAR_M = 0.1;
/** 平行投影のカメラの遠い面(m。IVION と同じ 20,000)。 */
export const ORTHO_FAR_M = 20_000;

/** 仰角の制限(度)。 */
export const PITCH_LIMIT = 89.99;
/** 見回しの係数(画面の幅あたりの度)。 */
export const LOOK_DEG_PER_WIDTH = 100;
/** 奥行きが分からないときの平行移動の 1 px の長さ(m)。 */
export const PAN_FALLBACK_M_PER_PX = 0.01;
/** 移動のキーの 1/60 秒あたりの量(m。機能設計 §2.5.1)。 */
export const MOVE_KEY_M_PER_FRAME = 0.06;
/** ホイールの 1 段の割り(deltaY ÷ この値 m)。 */
export const WHEEL_DIVISOR = 80;
/** 移動のキーの 1 フレームの経過時間の上限(ms)。 */
export const MOVE_KEY_MAX_DT = 100;
/** 移動のキーの Shift の倍率。 */
export const MOVE_KEY_FAST = 5;
/** 慣性: 最後の動きから離すまでの上限(ms)と減速の時間(ms)。 */
export const INERTIA_RELEASE_MS = 100;
export const INERTIA_MS = 750;

const RAD = Math.PI / 180;

export function wrapYaw(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

export function clampPitch(deg: number): number {
  return Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, deg));
}

export function add(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

export function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

export function scale(a: Vec3, k: number): Vec3 {
  return [a[0] * k, a[1] * k, a[2] * k];
}

export function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

export function length(a: Vec3): number {
  return Math.hypot(a[0], a[1], a[2]);
}

export function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

/** 向き (yaw, pitch) の単位ベクトル。 */
export function direction(yaw: number, pitch: number): Vec3 {
  const y = yaw * RAD;
  const p = pitch * RAD;
  return [Math.cos(p) * Math.cos(y), Math.cos(p) * Math.sin(y), Math.sin(p)];
}

/** カメラの右の軸(水平。yaw 0 のとき (0, −1, 0))。 */
export function rightAxis(yaw: number): Vec3 {
  const y = yaw * RAD;
  return [Math.sin(y), -Math.cos(y), 0];
}

/** カメラの上の軸(右の軸 × 視線)。 */
export function upAxis(yaw: number, pitch: number): Vec3 {
  return cross(rightAxis(yaw), direction(yaw, pitch));
}

export function viewDirection(cam: CloudCamera): Vec3 {
  return direction(cam.yaw, cam.pitch);
}

/** 画面の 1 px の長さ(m): 2 × 奥行き × tan(fov / 2) ÷ 高さ。 */
export function metersPerPx(fov: number, depth: number, heightPx: number): number {
  return (2 * depth * Math.tan((fov * RAD) / 2)) / Math.max(1, heightPx);
}

/** 平行投影の縮尺を範囲 [ORTHO_MPP_MIN, ORTHO_MPP_MAX] に挟む。 */
export function clampOrthoMpp(mpp: number): number {
  return Math.max(ORTHO_MPP_MIN, Math.min(ORTHO_MPP_MAX, mpp));
}

/** オービットの距離の平行投影の縮尺: 距離 ÷ 300(IVION の OrbitCameraController.updateCamera と同じ)。 */
export function orthoMppAt(distance: number): number {
  return distance * ORTHO_MPP_PER_DISTANCE;
}

/** 縮尺 mpp になるオービットの距離(orthoMppAt の逆。縮尺 × 300)。 */
export function orthoDistanceOf(mpp: number): number {
  return mpp / ORTHO_MPP_PER_DISTANCE;
}

/** 奥行き depth の物が透視と同じ見かけになる平行投影の縮尺(metersPerPx を範囲に挟む。全体を表示・寄せる操作の一人称の縮尺)。 */
export function orthoMppMatching(fov: number, depth: number, heightPx: number): number {
  return clampOrthoMpp(metersPerPx(fov, depth, heightPx));
}

/** 縮尺 mpp と同じ見かけになる透視の奥行き(m): 縮尺 × 高さ ÷ (2 tan(fov ÷ 2))(orthoMppMatching の逆。透視へ戻すときの一人称の位置)。 */
export function depthMatchingMpp(mpp: number, fov: number, heightPx: number): number {
  return (mpp * Math.max(1, heightPx)) / (2 * Math.tan((fov * RAD) / 2));
}

/** 奥行き depth の物が透視と同じ見かけになる縮尺のオービットの距離(縮尺 × 300)。透視の式で求めた収める・寄せる距離を平行投影のオービットへ写す。 */
export function orthoDistanceMatching(fov: number, depth: number, heightPx: number): number {
  return orthoDistanceOf(orthoMppMatching(fov, depth, heightPx));
}

/** 平行投影の見える高さ(m): 縮尺 × 描く面の高さ(px)。 */
export function orthoViewHeight(mpp: number, heightPx: number): number {
  return mpp * Math.max(1, heightPx);
}

/** 画面の 1 px の長さ(m)。平行投影は縮尺(奥行きを使わない)、透視は metersPerPx。 */
export function cameraMetersPerPx(cam: Pick<CloudCamera, 'fov' | 'orthoMpp'>, depth: number, heightPx: number): number {
  return cam.orthoMpp !== undefined ? cam.orthoMpp : metersPerPx(cam.fov, depth, heightPx);
}

/**
 * 画面の px の視線(起点と単位の向き)。透視は起点が視点。平行投影は向きが視線で、起点は画面の位置に合わせて横へ(縮尺 × px)ずらし、
 * 視線に沿って ORTHO_DEPTH_M だけ戻す(描く平行投影のカメラの面。視点の後ろの物にも届く。詳細設計 §53.2)。
 */
export function screenRay(cam: CloudCamera, x: number, y: number, width: number, height: number): { readonly origin: Vec3; readonly dir: Vec3 } {
  if (cam.orthoMpp === undefined) return { origin: cam.position, dir: screenRayDir(cam, x, y, width, height) };
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const nx = (x / w) * 2 - 1;
  const ny = 1 - (y / h) * 2;
  const halfH = (cam.orthoMpp * h) / 2;
  const halfW = (cam.orthoMpp * w) / 2;
  const f = viewDirection(cam);
  const lateral = add(scale(rightAxis(cam.yaw), nx * halfW), scale(upAxis(cam.yaw, cam.pitch), ny * halfH));
  return { origin: add(cam.position, add(lateral, scale(f, -ORTHO_DEPTH_M))), dir: f };
}

/** 画面の px の視線の単位の向き(平行投影は視線)。 */
export function screenRayDir(cam: CloudCamera, x: number, y: number, width: number, height: number): Vec3 {
  if (cam.orthoMpp !== undefined) return viewDirection(cam);
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const nx = (x / w) * 2 - 1;
  const ny = 1 - (y / h) * 2;
  const tanV = Math.tan((cam.fov * RAD) / 2);
  const tanH = (tanV * w) / h;
  const d = add(viewDirection(cam), add(scale(rightAxis(cam.yaw), nx * tanH), scale(upAxis(cam.yaw, cam.pitch), ny * tanV)));
  return scale(d, 1 / length(d));
}

/** 画面へ写した点: px と奥行き(視線に沿う距離 m)。 */
export interface ScreenPoint {
  readonly x: number;
  readonly y: number;
  readonly depth: number;
}

/** サイト座標の点を画面の px と奥行きへ写す(screenRayDir の逆。詳細設計 §10.7.1。平行投影は §53.2)。奥行きが 0 以下(カメラの横か後ろ)の点の px は意味を持たないので、呼び手が奥行きで捨てる。 */
export function projectToScreen(cam: CloudCamera, p: Vec3, width: number, height: number): ScreenPoint {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const rel = sub(p, cam.position);
  const depth = dot(rel, viewDirection(cam));
  if (cam.orthoMpp !== undefined) {
    // 平行投影: 右・上の成分を半幅・半高(縮尺 × px ÷ 2)で割る。depth は視点からの奥行き(負にもなる)。
    const halfH = (cam.orthoMpp * h) / 2;
    const halfW = (cam.orthoMpp * w) / 2;
    const ox = dot(rel, rightAxis(cam.yaw)) / halfW;
    const oy = dot(rel, upAxis(cam.yaw, cam.pitch)) / halfH;
    return { x: ((ox + 1) / 2) * w, y: ((1 - oy) / 2) * h, depth };
  }
  const tanV = Math.tan((cam.fov * RAD) / 2);
  const tanH = (tanV * w) / h;
  const nx = dot(rel, rightAxis(cam.yaw)) / (depth * tanH);
  const ny = dot(rel, upAxis(cam.yaw, cam.pitch)) / (depth * tanV);
  return { x: ((nx + 1) / 2) * w, y: ((1 - ny) / 2) * h, depth };
}

/** 見回し(位置は変えない)。yaw に dx ÷ W × 100°、pitch に dy ÷ W × 100° を足す。 */
export function look(cam: CloudCamera, dx: number, dy: number, widthPx: number): CloudCamera {
  const k = LOOK_DEG_PER_WIDTH / Math.max(1, widthPx);
  return turn(cam, dx * k, dy * k);
}

/** 向きだけを変える(慣性・見回しの共通)。 */
export function turn(cam: CloudCamera, dYaw: number, dPitch: number): CloudCamera {
  return { ...cam, yaw: wrapYaw(cam.yaw + dYaw), pitch: clampPitch(cam.pitch + dPitch) };
}

/** 平行移動。mPerPx は押した時に決めた 1 px の長さ。位置を −(dx × 右 − dy × 上)× mPerPx だけ動かす。 */
export function pan(cam: CloudCamera, dx: number, dy: number, mPerPx: number): CloudCamera {
  const d = scale(sub(scale(rightAxis(cam.yaw), dx), scale(upAxis(cam.yaw, cam.pitch), dy)), -mPerPx);
  return { ...cam, position: add(cam.position, d) };
}

/** 平行移動の 1 px の長さ(押した時に決める)。奥行きが分からなければ既定の長さ。 */
export function panMetersPerPx(cam: CloudCamera, depth: number | null, heightPx: number): number {
  return depth !== null && depth > 0 ? metersPerPx(cam.fov, depth, heightPx) : PAN_FALLBACK_M_PER_PX;
}

/** ホイール: カーソルの光線に沿って −deltaY ÷ 80 × speed m 動く。 */
export function wheelMove(cam: CloudCamera, rayDir: Vec3, deltaY: number, speed = 1): CloudCamera {
  return { ...cam, position: add(cam.position, scale(rayDir, (-deltaY / WHEEL_DIVISOR) * speed)) };
}

/** 移動のキーの向き(W/S 前後・A/D 左右・Q/E 上下)。 */
export const MOVE_KEYS = ['KeyW', 'KeyS', 'KeyA', 'KeyD', 'KeyQ', 'KeyE'] as const;
export type MoveKey = (typeof MOVE_KEYS)[number];

export function isMoveKey(code: string): code is MoveKey {
  return (MOVE_KEYS as readonly string[]).includes(code);
}

/** 移動のキー: 1/60 秒あたり 0.06 × speed m を経過時間で割り振り(上限 100 ms)、Shift で 5 倍。向きは正規化せずに足す。 */
export function moveByKeys(cam: CloudCamera, keys: ReadonlySet<string>, fast: boolean, dtMs: number, speed = 1): CloudCamera {
  const f = viewDirection(cam);
  const r = rightAxis(cam.yaw);
  const u = upAxis(cam.yaw, cam.pitch);
  let v: Vec3 = [0, 0, 0];
  if (keys.has('KeyW')) v = add(v, f);
  if (keys.has('KeyS')) v = sub(v, f);
  if (keys.has('KeyD')) v = add(v, r);
  if (keys.has('KeyA')) v = sub(v, r);
  if (keys.has('KeyE')) v = add(v, u);
  if (keys.has('KeyQ')) v = sub(v, u);
  const frames = Math.min(MOVE_KEY_MAX_DT, Math.max(0, dtMs)) / (1000 / 60);
  const step = MOVE_KEY_M_PER_FRAME * frames * (fast ? MOVE_KEY_FAST : 1) * speed;
  return { ...cam, position: add(cam.position, scale(v, step)) };
}

/** 慣性で経過 t ms までに回った量 v0 × (t − t² ÷ 1500)(t ≤ 750。以後は v0 × 375)。 */
export function inertiaAmount(v0: number, tMs: number): number {
  const t = Math.min(INERTIA_MS, Math.max(0, tMs));
  return v0 * (t - (t * t) / (2 * INERTIA_MS));
}
