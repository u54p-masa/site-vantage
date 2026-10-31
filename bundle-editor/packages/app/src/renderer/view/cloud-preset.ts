// 点群表示の回転の中心・投影の切り替え・向きのボタン・回り込みの当て方と、回り込みの行のキーの振り分け(詳細設計 §2.16・§4.33、機能設計 §2.10.5〜§2.10.7)。
// 当て方はアニメーションを付けずにすぐ当てる。FOV・投影・クロップの箱は変えない。
import type { Vec3 } from '../../shared/pano-geometry.ts';
import { FIRST_PERSON_TARGET_M, ORBIT_MIN_DISTANCE, VERTICAL_PITCH, direction, focusPoint, length, scale, sub, viewDirection, wrapYaw, type CloudCamera } from './cloud-camera.ts';
import type { CropBox } from './crop-box.ts';

export type OrientButton = 'top' | 'bottom' | 'side' | 'bird';
export const ORIENT_BUTTONS: readonly OrientButton[] = ['top', 'bottom', 'side', 'bird'];

/** 向きのボタンの仰角(度)。 */
export const ORIENT_PITCH: Readonly<Record<OrientButton, number>> = { top: -89.99, bottom: 89.99, side: 0, bird: -45 };

/** 回り込みの行(閉じるまで基準を固定する)。 */
export interface OrbitRow {
  /** 回転の中心 C。 */
  readonly center: Vec3;
  /** C からの距離 d。 */
  readonly distance: number;
  /** 当て終えた直後の方位角。 */
  readonly lon0: number;
  /** 保つ仰角(サイド 0°・バード −45°)。 */
  readonly pitch: number;
  readonly button: OrientButton;
  /** 今の角度(整数の度。−180〜180)。 */
  readonly angle: number;
}

/** 回転の中心: 箱があれば箱の今の中心、無ければ画面の中央に当たる点、当たらなければ注視点(一人称は 5 m 先)。 */
export function rotationCenter(cam: CloudCamera, boxCenter: Vec3 | null, centerPoint: Vec3 | null): Vec3 {
  return boxCenter ?? centerPoint ?? focusPoint(cam);
}

/**
 * 投影の切り替え(向きを保つ)。オルソへは注視点 C・orthoHeight 2d tan(θ/2)(d = |位置 − C|、0.1 m 未満は 5 m)・位置 C − d·v。
 * パースペクティブへは d = h ÷ (2 tan(θ/2)) で C から離し、箱が無ければ一人称へ戻す(C はオルソの注視点。呼び手は backToPerspective)。
 */
export function switchProjection(cam: CloudCamera, to: CloudCamera['projection'], center: Vec3, hasBox: boolean): CloudCamera {
  const v = viewDirection(cam);
  const tan = Math.tan((cam.fov * Math.PI) / 360);
  if (to === 'ortho') {
    let d = length(sub(cam.position, center));
    if (d < ORBIT_MIN_DISTANCE) d = FIRST_PERSON_TARGET_M;
    return { ...cam, projection: 'ortho', control: 'orbit', target: center, position: sub(center, scale(v, d)), orthoHeight: 2 * d * tan };
  }
  const d = cam.orthoHeight / (2 * tan);
  return { ...cam, projection: 'perspective', control: hasBox ? 'orbit' : 'firstPerson', target: center, position: sub(center, scale(v, d)) };
}

/** オルソへ切り替えた時の控え(パースペクティブへ戻すときに使う)。 */
export interface OrthoEntry {
  /** 切り替える前のカメラ。 */
  readonly perspective: CloudCamera;
  /** 切り替えた直後のカメラ。 */
  readonly ortho: CloudCamera;
  /** 切り替えた時のクロップの箱(無ければ null)。 */
  readonly box: CropBox | null;
}

function sameCamera(a: CloudCamera, b: CloudCamera): boolean {
  const v = (p: readonly number[], q: readonly number[]): boolean => p.length === q.length && p.every((x, i) => x === q[i]);
  return (
    v(a.position, b.position) &&
    v(a.target, b.target) &&
    a.yaw === b.yaw &&
    a.pitch === b.pitch &&
    a.fov === b.fov &&
    a.control === b.control &&
    a.projection === b.projection &&
    a.orthoHeight === b.orthoHeight
  );
}

/**
 * オルソ → パースペクティブ(機能設計 §2.10.5)。オルソの間にカメラも箱も変わっていなければ、切り替える前のカメラへそのまま戻す。
 * 変わっていれば、オルソの注視点と向きを保って switchProjection で置く(画面の中央に当たる点は使わない。オルソは近い面が
 * カメラの後ろにあり、中央に当たる点がカメラの背後の物になりうるため)。
 */
export function backToPerspective(cam: CloudCamera, entry: OrthoEntry | null, box: CropBox | null): CloudCamera {
  if (entry !== null && entry.box === box && sameCamera(cam, entry.ortho)) return entry.perspective;
  return switchProjection(cam, 'perspective', cam.target, box !== null);
}

/** 向きのボタンの (yaw, pitch)。方位角は今の yaw、ただし真上・真下とみなす範囲で上を向いていれば yaw + 180°。 */
export function orientButton(cam: CloudCamera, button: OrientButton): { readonly yaw: number; readonly pitch: number } {
  const up = Math.abs(cam.pitch) >= VERTICAL_PITCH && cam.pitch > 0;
  return { yaw: wrapYaw(up ? cam.yaw + 180 : cam.yaw), pitch: ORIENT_PITCH[button] };
}

/** 当て方: d = |押す前の位置 − C|(1e-6 未満は 5 m)。一人称は C − d·v に置き、オービットは注視点 C・距離 d。オルソは orthoHeight を保つ。 */
export function placeAround(cam: CloudCamera, center: Vec3, yaw: number, pitch: number, distance?: number): CloudCamera {
  let d = distance ?? length(sub(cam.position, center));
  if (d < 1e-6) d = FIRST_PERSON_TARGET_M;
  const v = direction(yaw, pitch);
  const position = sub(center, scale(v, d));
  return { ...cam, yaw: wrapYaw(yaw), pitch, position, target: center };
}

/** 置いた距離(placeAround と同じ決め方)。 */
export function placeDistance(cam: CloudCamera, center: Vec3): number {
  const d = length(sub(cam.position, center));
  return d < 1e-6 ? FIRST_PERSON_TARGET_M : d;
}

/** 回り込み: 向き (lon0 + θ, 保つ仰角) で C から d の所に置く。 */
export function orbitRowApply(cam: CloudCamera, row: OrbitRow, theta: number): CloudCamera {
  return placeAround(cam, row.center, wrapYaw(row.lon0 + theta), row.pitch, row.distance);
}

export type RowFocus = 'slider' | 'ok' | 'outside';
export type RowKeyAction = { readonly kind: 'pass' } | { readonly kind: 'cycle'; readonly to: 'slider' | 'ok' } | { readonly kind: 'close' } | { readonly kind: 'block' };

const SLIDER_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']);
const OK_KEYS = new Set(['Enter', 'NumpadEnter', 'Space']);

/** 回り込みの行のキー(KeyboardEvent.code): スライダの矢印と OK の Enter・Space を通し、Tab を行の中で巡回させ、Esc で確定して閉じ、それ以外を止める。 */
export function orbitRowKeyAction(code: string, shift: boolean, focus: RowFocus): RowKeyAction {
  if (code === 'Escape') return { kind: 'close' };
  if (code === 'Tab') {
    if (focus === 'slider') return { kind: 'cycle', to: 'ok' };
    if (focus === 'ok') return { kind: 'cycle', to: 'slider' };
    return { kind: 'cycle', to: shift ? 'ok' : 'slider' };
  }
  if (focus === 'slider' && SLIDER_KEYS.has(code)) return { kind: 'pass' };
  if (focus === 'ok' && OK_KEYS.has(code)) return { kind: 'pass' };
  return { kind: 'block' };
}
