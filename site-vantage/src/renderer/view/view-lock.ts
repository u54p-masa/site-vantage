// ビューの固定(詳細設計 §60.2、機能設計 §60)。固定の種類と、固定の間の視点の量の純関数だけを持つ。
// トップ・ボトムは一人称の CloudCamera を真下・真上の向きのまま水平に動かし、サイドは仰角 0° のオービットを鉛直の軸の周りにだけ回す。
import type { Box3 } from '../../shared/node-box.ts';
import { MOVE_KEY_FAST, MOVE_KEY_M_PER_FRAME, MOVE_KEY_MAX_DT, WHEEL_DIVISOR, type CloudCamera, type Vec3, add, rightAxis, scale, wrapYaw } from './cloud-camera.ts';
import type { DragKind } from './cloud-gesture.ts';
import { type OrbitState, orbitRotate } from './orbit-camera.ts';

export const VIEW_LOCKS = ['none', 'top', 'bottom', 'side'] as const;
export type ViewLock = (typeof VIEW_LOCKS)[number];
/** 真下・真上を向いたまま水平に動く固定。 */
export type FlatLock = 'top' | 'bottom';

/** トップ・ボトムの仰角(度)。真下・真上ちょうどは方位が決まらないので向きのボタン(ORIENT_PITCH)と同じ ±89.9°。 */
export const LOCK_PITCH: Readonly<Record<FlatLock, number>> = { top: -89.9, bottom: 89.9 };

export function isFlatLock(lock: ViewLock): lock is FlatLock {
  return lock === 'top' || lock === 'bottom';
}

const RAD = Math.PI / 180;

/** 画面の右と上のサイトの水平の向き(単位の長さ)。上はトップで方位の前、ボトムで方位の後ろ。 */
export function flatAxes(yaw: number, lock: FlatLock): { readonly right: Vec3; readonly up: Vec3 } {
  const k = lock === 'top' ? 1 : -1;
  return { right: rightAxis(yaw), up: [k * Math.cos(yaw * RAD), k * Math.sin(yaw * RAD), 0] };
}

/** トップ・ボトムへ入る視点: 焦点の真上(真下)の水平の位置、今の高さ・方位・画角。見える高さは持たせない(ナビゲータが持つ)。 */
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

/** 移動のキー: W・S は画面の上下、A・D は画面の左右の水平の向き。Q・E は動かさない。量は moveByKeys と同じ。 */
export function flatMoveByKeys(cam: CloudCamera, lock: FlatLock, keys: ReadonlySet<string>, fast: boolean, dtMs: number, speed = 1): CloudCamera {
  const { right, up } = flatAxes(cam.yaw, lock);
  const fwd = (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0);
  const side = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0);
  const v = add(scale(up, fwd), scale(right, side));
  const frames = Math.min(MOVE_KEY_MAX_DT, Math.max(0, dtMs)) / (1000 / 60);
  const step = MOVE_KEY_M_PER_FRAME * frames * (fast ? MOVE_KEY_FAST : 1) * speed;
  return { ...cam, position: [cam.position[0] + v[0] * step, cam.position[1] + v[1] * step, cam.position[2]] };
}

/** サイドの視点: 中心を注視点にした仰角 0° のオービット(pitchMax を持たない)。 */
export function sideLockOrbit(center: Vec3, yaw: number, distance: number, fov: number): OrbitState {
  return { target: center, distance, yaw: wrapYaw(yaw), pitch: 0, fov };
}

/** サイドの回り込み: 横の動きだけで回す(縦の動きは受けない)。 */
export function sideRotate(start: OrbitState, dx: number, widthPx: number): OrbitState {
  return orbitRotate(start, dx, 0, widthPx);
}

/** 固定の間のドラッグの種類。none はそのまま、トップ・ボトムは割り当てがあれば平行移動、サイドは回すときだけ回す(平行移動は受けない)。 */
export function lockDragKind(kind: DragKind | null, lock: ViewLock): DragKind | null {
  if (lock === 'none' || kind === null) return kind;
  if (isFlatLock(lock)) return 'pan';
  return kind === 'orbit' ? 'orbit' : null;
}

export function boxCenter(box: Box3): Vec3 {
  return [(box.min[0] + box.max[0]) / 2, (box.min[1] + box.max[1]) / 2, (box.min[2] + box.max[2]) / 2];
}
