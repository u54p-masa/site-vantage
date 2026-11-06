// 向きのボタン(トップ・ボトム・サイド・バード)の当て方と、クロップのオービットの出し入れ(詳細設計 §45.3、機能設計 §45.2・§45.3)。
// 移植元は BE の cloud-preset.ts の rotationCenter・orientButton・placeAround・placeDistance。投影の切り替えの控え(BE の OrthoEntry・backToPerspective)は ProjectionEntry・sameNavState(詳細設計 §53.3)。回り込みの行は移さない。
// DOM・three を持たない純関数だけ。当て方はアニメーションを付けずにすぐ当てる前提で、画角は変えない。
import { type CloudCamera, type Vec3, add, direction, dot, length, scale, sub, viewDirection, wrapYaw } from './cloud-camera.ts';
import { ORBIT_FREE_PITCH_MAX, ORBIT_MIN_DISTANCE, ORBIT_PITCH_MAX, ORBIT_PITCH_MIN, type OrbitState, orbitThrough } from './orbit-camera.ts';
import type { NavState } from './cloud-navigator.ts';
import type { CropBox } from '../../shared/crop.ts';

export type OrientButton = 'top' | 'bottom' | 'side' | 'bird';
export const ORIENT_BUTTONS: readonly OrientButton[] = ['top', 'bottom', 'side', 'bird'];

/** 向きのボタンの仰角(度)。端はオービットの仰角の制限(±89.9°)に合わせる(BE は ±89.99°)。 */
export const ORIENT_PITCH: Readonly<Record<OrientButton, number>> = { top: -89.9, bottom: 89.9, side: 0, bird: -45 };
/** この仰角以上なら真上を向いているとみなす(度)。 */
export const ORIENT_UP_PITCH = 89.9;
/** 中心が決まらないときの視線の先・距離が 0 に近いときの距離(m)。 */
export const ORIENT_FALLBACK_M = 5;
/** 距離が 0 とみなす長さ(m)。 */
const ORIENT_MIN_M = 1e-6;

/** 回転の中心: 箱の中心 → 画面の中央の点 → オービットの注視点 → 視線の 5 m 先。 */
export function orientCenter(cam: CloudCamera, boxCenter: Vec3 | null, centerHit: Vec3 | null, orbitTarget: Vec3 | null): Vec3 {
  return boxCenter ?? centerHit ?? orbitTarget ?? add(cam.position, scale(viewDirection(cam), ORIENT_FALLBACK_M));
}

/** ボタンの (yaw, pitch)。方位は今のもの、真上を向いていればボトム以外で +180°(画面の上の方向を保つ)。 */
export function orientAngles(cam: CloudCamera, button: OrientButton): { readonly yaw: number; readonly pitch: number } {
  const up = cam.pitch >= ORIENT_UP_PITCH && button !== 'bottom';
  return { yaw: wrapYaw(up ? cam.yaw + 180 : cam.yaw), pitch: ORIENT_PITCH[button] };
}

/** 押す前の位置と中心の距離(0 に近ければ 5 m)。 */
export function orientDistance(cam: CloudCamera, center: Vec3): number {
  const d = length(sub(cam.position, center));
  return d < ORIENT_MIN_M ? ORIENT_FALLBACK_M : d;
}

/** 一人称: カメラを center − d·v に置いて v を向ける。 */
export function orientFirstPerson(cam: CloudCamera, center: Vec3, yaw: number, pitch: number, distance: number): CloudCamera {
  return { position: sub(center, scale(direction(yaw, pitch), distance)), yaw: wrapYaw(yaw), pitch, fov: cam.fov };
}

/** オービット: 注視点 center、距離は 0.5 m〜上限、仰角は下からも見られる範囲。 */
export function orientOrbit(cam: CloudCamera, center: Vec3, yaw: number, pitch: number, distance: number, maxDistance: number): OrbitState {
  const d = Math.max(ORBIT_MIN_DISTANCE, Math.min(Math.max(ORBIT_MIN_DISTANCE, maxDistance), distance));
  return { target: center, distance: d, yaw: wrapYaw(yaw), pitch, fov: cam.fov, pitchMax: ORBIT_FREE_PITCH_MAX };
}

/** クロップのオービット: 画面を動かさず、注視点を視線の上で箱の中心に最も近い所(0.5 m 以上先)に置く。仰角はオービットの範囲へ丸める。 */
export function cropOrbitFrom(cam: CloudCamera, boxCenter: Vec3): OrbitState {
  const pitch = Math.max(ORBIT_PITCH_MIN, Math.min(ORBIT_FREE_PITCH_MAX, cam.pitch));
  const c = pitch === cam.pitch ? cam : { ...cam, pitch };
  const t = Math.max(ORBIT_MIN_DISTANCE, dot(sub(boxCenter, c.position), viewDirection(c)));
  return orbitThrough(c, t, ORBIT_FREE_PITCH_MAX);
}

/** 下からも見られるオービットを普段のオービットへ: pitchMax を除き、仰角を 0 以下へ丸める。 */
export function leaveFreeOrbit(o: OrbitState): OrbitState {
  const { pitchMax: _drop, ...rest } = o;
  return { ...rest, pitch: Math.min(o.pitch, ORBIT_PITCH_MAX) };
}

/** 透視から平行投影へ切り替えたときの控え(BE の OrthoEntry。透視へ戻すとき、間に視点も箱も変えていなければ before へ戻す)。 */
export interface ProjectionEntry {
  /** 切り替える前の状態。 */
  readonly before: NavState;
  /** 切り替えた直後の状態。 */
  readonly after: NavState;
  /** 切り替えた時のクロップの箱(無ければ null)。 */
  readonly box: CropBox | null;
  /** 切り替えた直後の一人称の平行投影の見える高さ(一人称でなければ null。詳細設計 §53.3)。 */
  readonly height: number | null;
}

const sameVec = (a: readonly number[], b: readonly number[]): boolean => a.length === b.length && a.every((v, i) => v === b[i]);

/** 2 つの状態が同じか(種類と各値が === で一致。null どうしは偽)。 */
export function sameNavState(a: NavState | null, b: NavState | null): boolean {
  if (a === null || b === null || a.kind !== b.kind) return false;
  if (a.kind === 'firstPerson' && b.kind === 'firstPerson') {
    return sameVec(a.cam.position, b.cam.position) && a.cam.yaw === b.cam.yaw && a.cam.pitch === b.cam.pitch && a.cam.fov === b.cam.fov && a.cam.orthoHeight === b.cam.orthoHeight;
  }
  if (a.kind === 'orbit' && b.kind === 'orbit') {
    const p = a.orbit;
    const q = b.orbit;
    return sameVec(p.target, q.target) && p.distance === q.distance && p.yaw === q.yaw && p.pitch === q.pitch && p.fov === q.fov && p.pitchMax === q.pitchMax;
  }
  return false;
}
