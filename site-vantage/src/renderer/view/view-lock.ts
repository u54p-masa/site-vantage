// ビューの固定(詳細設計 §60.2、機能設計 §60)。固定の種類と、固定の間の視点の量・飛ぶ操作の扱いの純関数だけを持つ。
// トップ・ボトム(FlatLock)は一人称の CloudCamera を真下・真上の向きのまま水平に動かし、サイド・バード(OrbitLock)は仰角を決めたオービットを鉛直の軸の周りにだけ回す。
import type { Box3 } from '../../shared/node-box.ts';
import { type CloudCamera, type Vec3, WHEEL_DIVISOR, add, length, rightAxis, scale, sub, viewDirection, wrapYaw } from './cloud-camera.ts';
import type { DragKind } from './cloud-gesture.ts';
import { type OrbitState, orbitRotate } from './orbit-camera.ts';

export const VIEW_LOCKS = ['none', 'top', 'bottom', 'side', 'bird'] as const;
export type ViewLock = (typeof VIEW_LOCKS)[number];
/** 真下・真上を向いたまま水平に動く固定。 */
export type FlatLock = 'top' | 'bottom';
/** 仰角を決めたオービットを鉛直の軸の周りにだけ回す固定。 */
export type OrbitLock = 'side' | 'bird';

/**
 * 固定ごとの仰角(度)。向きのボタンの ORIENT_PITCH(cloud-preset.ts)と同じ値を保つ。
 * 真下・真上ちょうどは方位が決まらないので ±89.9°。
 */
export const LOCK_PITCH: Readonly<Record<Exclude<ViewLock, 'none'>, number>> = { top: -89.9, bottom: 89.9, side: 0, bird: -45 };

export function isFlatLock(lock: ViewLock): lock is FlatLock {
  return lock === 'top' || lock === 'bottom';
}

export function isOrbitLock(lock: ViewLock): lock is OrbitLock {
  return lock === 'side' || lock === 'bird';
}

const RAD = Math.PI / 180;

/** 画面の右と上のサイトの水平の向き(単位の長さ)。上はトップで方位の前、ボトムで方位の後ろ。 */
export function flatAxes(yaw: number, lock: FlatLock): { readonly right: Vec3; readonly up: Vec3 } {
  const k = lock === 'top' ? 1 : -1;
  return { right: rightAxis(yaw), up: [k * Math.cos(yaw * RAD), k * Math.sin(yaw * RAD), 0] };
}

/** トップ・ボトムへ入る視点: 焦点の真上(真下)の水平の位置、今の高さ・方位・画角。縮尺は持たせない(ナビゲータが持つ)。 */
export function flatLockCamera(cam: CloudCamera, lock: FlatLock, focus: Vec3): CloudCamera {
  return { position: [focus[0], focus[1], cam.position[2]], yaw: wrapYaw(cam.yaw), pitch: LOCK_PITCH[lock], fov: cam.fov };
}

/** 水平の平行移動: 位置に (−dx × 右 + dy × 上) × mPerPx を足す(cloud-camera.ts の pan と同じ向き)。高さと向きは変えない。 */
export function flatPan(cam: CloudCamera, lock: FlatLock, dx: number, dy: number, mPerPx: number): CloudCamera {
  const { right, up } = flatAxes(cam.yaw, lock);
  const d = add(scale(right, -dx * mPerPx), scale(up, dy * mPerPx));
  return { ...cam, position: [cam.position[0] + d[0], cam.position[1] + d[1], cam.position[2]] };
}

/** 透視のホイール: 視線の向き(鉛直)に −deltaY ÷ 80 × speed m 動く(奥へ回すとトップは下がり、ボトムは上がる)。 */
export function flatWheel(cam: CloudCamera, lock: FlatLock, deltaY: number, speed = 1): CloudCamera {
  const dz = (-deltaY / WHEEL_DIVISOR) * speed * (lock === 'top' ? -1 : 1);
  return { ...cam, position: [cam.position[0], cam.position[1], cam.position[2] + dz] };
}

/** サイド・バードの視点: 中心を注視点にした仰角 LOCK_PITCH[lock] のオービット(方位は丸めて保つ。pitchMax を持たない = 下からも見られるオービットにしない)。 */
export function lockOrbit(lock: OrbitLock, center: Vec3, yaw: number, distance: number, fov: number): OrbitState {
  return { target: center, distance, yaw: wrapYaw(yaw), pitch: LOCK_PITCH[lock], fov };
}

/** サイド・バードの回り込み: 横の動きだけで方位を回す(縦の動きは受けないので仰角を保つ)。立面の回り込み(§58.8)もこの量を使う。 */
export function lockRotate(start: OrbitState, dx: number, widthPx: number): OrbitState {
  return orbitRotate(start, dx, 0, widthPx);
}

/**
 * 固定の間のドラッグの種類。none はそのまま、トップ・ボトムは割り当てがあれば平行移動、
 * サイド・バードは回り込みで Alt を押していないときだけ回り込み、他(Shift の平行移動・Ctrl・右ドラッグ)は受けない。
 */
export function lockDragKind(kind: DragKind | null, lock: ViewLock, alt: boolean): DragKind | null {
  if (lock === 'none' || kind === null) return kind;
  if (isFlatLock(lock)) return 'pan';
  return kind === 'orbit' && !alt ? 'orbit' : null;
}

/** クロップ無しで画面の中央に点が当たらないときの、サイド・バードの中心までの視線の距離(m)。向きのボタンの 5 m(ORIENT_FALLBACK_M)とは別の値。 */
export const LOCK_AHEAD_M = 10;

/** 視線の LOCK_AHEAD_M 先の点。 */
export function lockAheadCenter(cam: CloudCamera): Vec3 {
  return add(cam.position, scale(viewDirection(cam), LOCK_AHEAD_M));
}

/** 飛ぶ操作の行き先が今の位置とこの距離(m)以下なら、サイド・バードの固定を解かず動かない。 */
export const LOCK_STAY_M = 0.001;

/** 飛ぶ操作の扱い: free はそのまま、flat は水平だけ動く、stay は動かない、release は固定を解いて飛ぶ。 */
export type LockTransitKind = 'free' | 'flat' | 'stay' | 'release';

/** 固定の間の飛ぶ操作の扱い(詳細設計 §60.2・§60.3)。サイド・バードは位置の差(3 次元の距離)が LOCK_STAY_M 以下なら stay。 */
export function lockTransitKind(lock: ViewLock, from: Vec3, to: Vec3): LockTransitKind {
  if (lock === 'none') return 'free';
  if (isFlatLock(lock)) return 'flat';
  // 座標の引き算の丸め(1e-9 m 未満)では release にしない(ちょうど 1 mm を stay にするため)。
  return length(sub(to, from)) <= LOCK_STAY_M + 1e-9 ? 'stay' : 'release';
}

export function boxCenter(box: Box3): Vec3 {
  return [(box.min[0] + box.max[0]) / 2, (box.min[1] + box.max[1]) / 2, (box.min[2] + box.max[2]) / 2];
}
