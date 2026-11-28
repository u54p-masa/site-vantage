// 点群表示のカメラの状態と幾何(詳細設計 §2.16・§4.32.1、機能設計 §2.10.1・§2.10.4)。
// CloudCamera はサイト座標の値だけを持つ不変の組で、操作の関数は新しい組を返す。three のカメラはこの組から毎回写す。
// yaw は +x から反時計回りの度([0, 360))、pitch は上が正の度。カメラは +z を上にして傾けない(ロールを持たない)。
import type { Vec3 } from '../../shared/pano-geometry.ts';
import { ORTHO_NEAR_FAR } from './constants.ts';

export type CloudControl = 'firstPerson' | 'orbit';
export type CloudProjection = 'perspective' | 'ortho';

export interface CloudCamera {
  readonly position: Vec3;
  readonly yaw: number;
  readonly pitch: number;
  /** 縦の FOV(度)。オルソの間も保つ。 */
  readonly fov: number;
  readonly control: CloudControl;
  /** 注視点(orbit のときだけ意味を持つ)。 */
  readonly target: Vec3;
  readonly projection: CloudProjection;
  /** オルソで画面の縦に入る長さ(m)。 */
  readonly orthoHeight: number;
}

/** 仰角の制限(度)。 */
export const PITCH_LIMIT = 89.99;
/** 真上・真下とみなす仰角(度。|pitch| がこれ以上)。 */
export const VERTICAL_PITCH = 89.9;
export const FOV_MIN = 20;
export const FOV_MAX = 100;
/** 見回しの係数(画面の幅あたりの度)。 */
export const LOOK_DEG_PER_WIDTH = 100;
/** オービットの速さ(見回しの倍)。 */
export const ORBIT_FACTOR = 5;
/** 押した点が無いときの平行移動の 1 px の長さ(m)。 */
export const PAN_FALLBACK_M_PER_PX = 0.01;
/** 一人称のホイールの 1 段の割り(deltaY ÷ この値 m)。 */
export const WHEEL_DIVISOR = 80;
/** Shift + ホイールの FOV の量(deltaY あたりの度)。 */
export const FOV_WHEEL_DEG = 0.05;
/** オービットのホイールの倍率の底(deltaY 100 で 10 %)。 */
export const ORBIT_WHEEL_BASE = 0.9;
/** オービットの距離の下限(m)。 */
export const ORBIT_MIN_DISTANCE = 0.1;
/** 一人称の注視点(視線の先 m)。 */
export const FIRST_PERSON_TARGET_M = 5;
/** 移動のキーの 1 フレームの経過時間の上限(ms)。 */
export const MOVE_KEY_MAX_DT = 100;
/** 移動のキーの Shift の倍率。 */
export const MOVE_KEY_FAST = 5;
/** 慣性: 最後の動きから離すまでの上限(ms)と減速の時間(ms)。 */
export const INERTIA_RELEASE_MS = 100;
export const INERTIA_MS = 750;
/** 移動の動きの時間(ms)。 */
export const FLY_MS = 500;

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

export function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

export function length(a: Vec3): number {
  return Math.hypot(a[0], a[1], a[2]);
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

/** 注視点(一人称は視線の先 5 m。状態には持たない)。 */
export function focusPoint(cam: CloudCamera): Vec3 {
  return cam.control === 'orbit' ? cam.target : add(cam.position, scale(viewDirection(cam), FIRST_PERSON_TARGET_M));
}

/** 画面の 1 px の長さ(m)。パースペクティブは 2 × 奥行き × tan(fov / 2) ÷ 高さ、オルソは orthoHeight ÷ 高さ。 */
export function metersPerPx(cam: Pick<CloudCamera, 'projection' | 'fov' | 'orthoHeight'>, depth: number, heightPx: number): number {
  const h = Math.max(1, heightPx);
  return cam.projection === 'ortho' ? cam.orthoHeight / h : (2 * depth * Math.tan((cam.fov * RAD) / 2)) / h;
}

/**
 * 画面の px の視線(起点と単位の向き)。オルソは光線が平行で、起点は画面の位置に合わせてずらし、視線に沿って近い面まで戻す
 * (オルソはカメラの後ろの物も描くので、カメラの面を起点にすると描かれた物に届かない。詳細設計 §4.32)。
 */
export function screenRay(cam: CloudCamera, x: number, y: number, width: number, height: number): { readonly origin: Vec3; readonly dir: Vec3 } {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const nx = (x / w) * 2 - 1;
  const ny = 1 - (y / h) * 2;
  const fwd = viewDirection(cam);
  const right = rightAxis(cam.yaw);
  const up = upAxis(cam.yaw, cam.pitch);
  if (cam.projection === 'ortho') {
    const halfH = cam.orthoHeight / 2;
    const halfW = (halfH * w) / h;
    return { origin: add(cam.position, add(add(scale(right, nx * halfW), scale(up, ny * halfH)), scale(fwd, ORTHO_NEAR_FAR[0]))), dir: fwd };
  }
  const tanV = Math.tan((cam.fov * RAD) / 2);
  const tanH = (tanV * w) / h;
  const d = add(fwd, add(scale(right, nx * tanH), scale(up, ny * tanV)));
  return { origin: cam.position, dir: scale(d, 1 / length(d)) };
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

/** 平行移動。mPerPx は押した時に決めた 1 px の長さ。位置と注視点を −(dx × 右 − dy × 上)× mPerPx だけ動かす。 */
export function pan(cam: CloudCamera, dx: number, dy: number, mPerPx: number): CloudCamera {
  const right = rightAxis(cam.yaw);
  const up = upAxis(cam.yaw, cam.pitch);
  const d = scale(sub(scale(right, dx), scale(up, dy)), -mPerPx);
  return { ...cam, position: add(cam.position, d), target: add(cam.target, d) };
}

/** 平行移動の 1 px の長さ(押した時に決める)。一人称は押した点の奥行き、オービットは注視点までの距離(オルソは metersPerPx)。 */
export function panMetersPerPx(cam: CloudCamera, pressed: Vec3 | null, heightPx: number): number {
  if (cam.projection === 'ortho') return metersPerPx(cam, 1, heightPx);
  if (cam.control === 'orbit') return metersPerPx(cam, length(sub(cam.target, cam.position)), heightPx);
  if (pressed === null) return PAN_FALLBACK_M_PER_PX;
  const depth = dot(sub(pressed, cam.position), viewDirection(cam));
  return depth > 0 ? metersPerPx(cam, depth, heightPx) : PAN_FALLBACK_M_PER_PX;
}

/** ベクトルを向き (yaw0, pitch0) のカメラの基底から (yaw1, pitch1) の基底へ写す(カメラと一緒に剛体として回す)。 */
function carry(v: Vec3, yaw0: number, pitch0: number, yaw1: number, pitch1: number): Vec3 {
  const f0 = direction(yaw0, pitch0);
  const r0 = rightAxis(yaw0);
  const u0 = upAxis(yaw0, pitch0);
  const a = dot(v, f0);
  const b = dot(v, r0);
  const c = dot(v, u0);
  return add(scale(direction(yaw1, pitch1), a), add(scale(rightAxis(yaw1), b), scale(upAxis(yaw1, pitch1), c)));
}

/**
 * オービット。中心の周りに位置を鉛直の軸で Δyaw、カメラの右の軸で Δpitch(仰角の制限で削った後の量)だけ回し、向きも同じだけ回す。
 * 向きは物を掴んで回す向き(見回しと符号が逆)で、速さは見回しの 5 倍。注視点も一緒に回す。
 */
export function orbit(cam: CloudCamera, center: Vec3, dx: number, dy: number, widthPx: number): CloudCamera {
  const k = (-LOOK_DEG_PER_WIDTH * ORBIT_FACTOR) / Math.max(1, widthPx);
  const yaw = wrapYaw(cam.yaw + dx * k);
  const pitch = clampPitch(cam.pitch + dy * k);
  const position = add(center, carry(sub(cam.position, center), cam.yaw, cam.pitch, yaw, pitch));
  const target = add(center, carry(sub(cam.target, center), cam.yaw, cam.pitch, yaw, pitch));
  return { ...cam, yaw, pitch, position, target };
}

/** 押した点を中心に回すとき、注視点を視線の上の押した点の奥行きの所へ置き直す(押した点へ注視点を移すと画面が跳ぶため)。 */
export function retarget(cam: CloudCamera, pressed: Vec3): CloudCamera {
  const f = viewDirection(cam);
  const depth = Math.max(ORBIT_MIN_DISTANCE, dot(sub(pressed, cam.position), f));
  return { ...cam, target: add(cam.position, scale(f, depth)) };
}

/** 一人称のホイール: カーソルの光線に沿って −deltaY ÷ 80 m 動く(距離によらない)。 */
export function wheelFirstPerson(cam: CloudCamera, rayDir: Vec3, deltaY: number): CloudCamera {
  return { ...cam, position: add(cam.position, scale(rayDir, -deltaY / WHEEL_DIVISOR)) };
}

/** オービットのホイール: 倍率 k = 0.9^(−deltaY ÷ 100)。パースペクティブは距離に掛け(0.1 m で止める)、オルソは orthoHeight に掛けてカーソルの指す所を残す。 */
export function wheelOrbit(cam: CloudCamera, deltaY: number, cursorPoint: Vec3 | null): CloudCamera {
  const k = ORBIT_WHEEL_BASE ** (-deltaY / 100);
  const f = viewDirection(cam);
  if (cam.projection === 'ortho') {
    const q = cursorPoint ?? cam.target;
    const target = add(q, scale(sub(cam.target, q), k));
    const d = sub(target, cam.target);
    return { ...cam, orthoHeight: cam.orthoHeight * k, target, position: add(cam.position, d) };
  }
  const distance = Math.max(ORBIT_MIN_DISTANCE, length(sub(cam.target, cam.position)) * k);
  return { ...cam, position: sub(cam.target, scale(f, distance)) };
}

/** Shift + ホイール: 縦の FOV に deltaY × 0.05 を足して 20°〜100° に挟む(deltaY が 0 なら deltaX)。 */
export function wheelFov(cam: CloudCamera, deltaY: number, deltaX: number): CloudCamera {
  const delta = deltaY !== 0 ? deltaY : deltaX;
  return { ...cam, fov: Math.max(FOV_MIN, Math.min(FOV_MAX, cam.fov + delta * FOV_WHEEL_DEG)) };
}

/** 移動のキーの向き(W/S 前後・A/D 左右・Q/E 上下)。 */
export const MOVE_KEYS = ['KeyW', 'KeyS', 'KeyA', 'KeyD', 'KeyQ', 'KeyE'] as const;
export type MoveKey = (typeof MOVE_KEYS)[number];

export function isMoveKey(code: string): code is MoveKey {
  return (MOVE_KEYS as readonly string[]).includes(code);
}

/** 移動のキー: 1/60 秒あたり fov ÷ 1000 m を経過時間で割り振り(上限 100 ms)、Shift で 5 倍。向きは正規化せずに足す。 */
export function moveByKeys(cam: CloudCamera, keys: ReadonlySet<string>, fast: boolean, dtMs: number): CloudCamera {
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
  const step = (cam.fov / 1000) * frames * (fast ? MOVE_KEY_FAST : 1);
  return { ...cam, position: add(cam.position, scale(v, step)), target: add(cam.target, scale(v, step)) };
}

/** 慣性で経過 t ms までに回った量 v0 × (t − t² ÷ 1500)(t ≤ 750。以後は v0 × 375)。 */
export function inertiaAmount(v0: number, tMs: number): number {
  const t = Math.min(INERTIA_MS, Math.max(0, tMs));
  return v0 * (t - (t * t) / (2 * INERTIA_MS));
}

/** 移動の動きの補間(3t² − 2t³)。 */
export function smooth(t: number): number {
  const u = Math.min(1, Math.max(0, t));
  return 3 * u * u - 2 * u * u * u;
}

/** 2 つの状態の間(位置・注視点・orthoHeight を補間し、向きは to のもの)。 */
export function interpolate(from: CloudCamera, to: CloudCamera, t: number): CloudCamera {
  const s = smooth(t);
  const mix = (a: Vec3, b: Vec3): Vec3 => add(a, scale(sub(b, a), s));
  return { ...to, position: mix(from.position, to.position), target: mix(from.target, to.target), orthoHeight: from.orthoHeight + (to.orthoHeight - from.orthoHeight) * s };
}

/** 移動先: 一人称は位置を、オービットは注視点を point へ(位置も同じだけ)。 */
export function translatedTo(cam: CloudCamera, point: Vec3): CloudCamera {
  const d = sub(point, cam.control === 'orbit' ? cam.target : cam.position);
  return { ...cam, position: add(cam.position, d), target: add(cam.target, d) };
}

/** 一人称の既定の状態。 */
export function firstPersonCamera(position: Vec3, yaw: number, pitch: number, fov: number): CloudCamera {
  const cam: CloudCamera = { position, yaw: wrapYaw(yaw), pitch: clampPitch(pitch), fov, control: 'firstPerson', target: position, projection: 'perspective', orthoHeight: 10 };
  return { ...cam, target: focusPoint(cam) };
}
