// オービットの状態と量(詳細設計 §12.4、機能設計 §11.4)。移植元は BE の cloud-camera.ts の orbit・wheelOrbit・panMetersPerPx。
// 一人称の CloudCamera と別の組 {target, distance, yaw, pitch, fov} で持ち、描くときに orbitToCamera で CloudCamera へ写す。角の定義は cloud-camera.ts と同じ。
import type { Box3 } from '../../shared/node-box.ts';
import { type CloudCamera, type Vec3, add, direction, dot, metersPerPx, orthoHeightAt, rightAxis, scale, sub, upAxis, wrapYaw } from './cloud-camera.ts';
import { FIT_FOV_DEG, fitView } from './site-fit.ts';

export interface OrbitState {
  /** 注視点(サイト座標 m)。 */
  readonly target: Vec3;
  /** 注視点からカメラまでの距離(m)。 */
  readonly distance: number;
  /** カメラの向き(度。CloudCamera と同じ)。 */
  readonly yaw: number;
  readonly pitch: number;
  /** 縦の FOV(度)。 */
  readonly fov: number;
  /** 仰角の上限(度)。無ければ ORBIT_PITCH_MAX。クロップのオービットと向きのボタンで置いたオービットは ORBIT_FREE_PITCH_MAX(詳細設計 §45.2)。 */
  readonly pitchMax?: number;
}

/** オービットの視点の仰角(度。詳細設計 §12.8)。 */
export const ORBIT_VIEW_PITCH_DEG = -35;
/** 仰角の範囲(度)。 */
export const ORBIT_PITCH_MIN = -89.9;
export const ORBIT_PITCH_MAX = 0;
/** 下からも見られるオービットの仰角の上限(度。機能設計 §45.2)。 */
export const ORBIT_FREE_PITCH_MAX = 89.9;
/** 回す量(画面の幅あたりの度)。 */
export const ORBIT_DEG_PER_WIDTH = 360;
/** ホイールの底と割り(距離に 0.9 ^ (−deltaY ÷ 100) を掛ける)。 */
export const ORBIT_WHEEL_BASE = 0.9;
export const ORBIT_WHEEL_DIVISOR = 100;
/** 距離の下限(m)と、上限のオービットの視点の距離に対する倍率。 */
export const ORBIT_MIN_DISTANCE = 0.5;
export const ORBIT_MAX_DISTANCE_FACTOR = 5;
/** 表示の切り替えの動きの時間(ms)。 */
export const VIEW_TRANSITION_MS = 500;

const clampPitch = (deg: number, max: number = ORBIT_PITCH_MAX): number => Math.max(ORBIT_PITCH_MIN, Math.min(max, deg));

/** カメラ: 位置は 注視点 − 向き × 距離 で、注視点を向く。ortho なら見える高さ 2 × 距離 × tan(fov / 2) の平行投影にする(詳細設計 §53.3)。 */
export function orbitToCamera(o: OrbitState, ortho = false): CloudCamera {
  const cam: CloudCamera = { position: sub(o.target, scale(direction(o.yaw, o.pitch), o.distance)), yaw: o.yaw, pitch: o.pitch, fov: o.fov };
  return ortho ? { ...cam, orthoHeight: orthoHeightAt(o.fov, o.distance) } : cam;
}

/** 回す: 押した時の状態 start から求め直す。物を掴んで回す向きで、画面の幅のドラッグで 1 周する。 */
export function orbitRotate(start: OrbitState, dx: number, dy: number, widthPx: number): OrbitState {
  const k = -ORBIT_DEG_PER_WIDTH / Math.max(1, widthPx);
  return { ...start, yaw: wrapYaw(start.yaw + dx * k), pitch: clampPitch(start.pitch + dy * k, start.pitchMax) };
}

/** カメラ cam の位置と向きを変えないオービット: 注視点は位置 + 視線 × distance(詳細設計 §45.2)。pitchMax は渡したときだけ持たせる。 */
export function orbitThrough(cam: CloudCamera, distance: number, pitchMax?: number): OrbitState {
  const o: OrbitState = { target: add(cam.position, scale(direction(cam.yaw, cam.pitch), distance)), distance, yaw: cam.yaw, pitch: cam.pitch, fov: cam.fov };
  return pitchMax === undefined ? o : { ...o, pitchMax };
}

/**
 * 今の視点を変えずにオービットへ入る(機能設計 §11.4、詳細設計 §12.4): 注視点は視線の上で center に最も近い所(0.5 m 以上先)。
 * 見上げている(pitch > 0)間は下からも見られるオービット(pitchMax 89.9°)にして視点を保ち、見下ろしていれば普段のオービット。
 */
export function orbitKeeping(cam: CloudCamera, center: Vec3): OrbitState {
  const t = Math.max(ORBIT_MIN_DISTANCE, dot(sub(center, cam.position), direction(cam.yaw, cam.pitch)));
  return cam.pitch > ORBIT_PITCH_MAX ? orbitThrough(cam, t, ORBIT_FREE_PITCH_MAX) : orbitThrough(cam, t);
}

/** 平行移動の 1 px の長さ(押した時に決める): 注視点の奥行きでの長さ。 */
export function orbitPanMetersPerPx(o: OrbitState, heightPx: number): number {
  return metersPerPx(o.fov, o.distance, heightPx);
}

/** 平行移動: 注視点を −(dx × 右 − dy × 上)× mPerPx だけ動かす(cloud-camera.ts の pan と同じ向き)。 */
export function orbitPan(start: OrbitState, dx: number, dy: number, mPerPx: number): OrbitState {
  const d = scale(sub(scale(rightAxis(start.yaw), dx), scale(upAxis(start.yaw, start.pitch), dy)), -mPerPx);
  return { ...start, target: add(start.target, d) };
}

/** ホイール: 距離に 0.9 ^ (−deltaY ÷ 100) を掛け、0.5 m〜maxDistance に挟む。 */
export function orbitWheel(o: OrbitState, deltaY: number, maxDistance: number): OrbitState {
  const d = o.distance * ORBIT_WHEEL_BASE ** (-deltaY / ORBIT_WHEEL_DIVISOR);
  return { ...o, distance: Math.max(ORBIT_MIN_DISTANCE, Math.min(maxDistance, d)) };
}

/** 一人称の平行投影の見える高さを替えたときの、位置を決めない既定の距離(m。一人称の向きのボタンの回転の中心と同じ 5 m 先。詳細設計 §53.3)。 */
export const FIRST_PERSON_ORTHO_DISTANCE = 5;

/**
 * 一人称の平行投影のホイール(機能設計 §53.3、詳細設計 §53.3)。見える高さにオービットのホイールと同じ倍率(0.9 の (−deltaY ÷ 100) 乗)を掛けて
 * [minHeight, maxHeight] に挟み、カーソルの指す所を画面の同じ位置に保つように位置を横へずらす(向き・画角は変えない)。cam は orthoHeight を持つこと。
 */
export function orthoZoomAt(cam: CloudCamera, x: number, y: number, width: number, height: number, deltaY: number, minHeight: number, maxHeight: number): CloudCamera {
  const h0 = cam.orthoHeight ?? orthoHeightAt(cam.fov, FIRST_PERSON_ORTHO_DISTANCE);
  const h1 = Math.max(minHeight, Math.min(maxHeight, h0 * ORBIT_WHEEL_BASE ** (-deltaY / ORBIT_WHEEL_DIVISOR)));
  const w = Math.max(1, width);
  const hp = Math.max(1, height);
  const nx = (x / w) * 2 - 1;
  const ny = 1 - (y / hp) * 2;
  const k = (h0 - h1) / 2;
  const shift = add(scale(rightAxis(cam.yaw), nx * k * (w / hp)), scale(upAxis(cam.yaw, cam.pitch), ny * k));
  return { ...cam, position: add(cam.position, shift), orthoHeight: h1 };
}

/** オービットの視点: 箱の中心を注視点に、仰角 −35° で、外接球が縦横の画角の狭いほうに収まる距離(site-fit.ts の fitView と同じ式)。 */
export function orbitView(box: Box3, aspect: number, yaw: number, fov: number = FIT_FOV_DEG): OrbitState {
  const target: Vec3 = [(box.min[0] + box.max[0]) / 2, (box.min[1] + box.max[1]) / 2, (box.min[2] + box.max[2]) / 2];
  return { target, distance: fitView(box, aspect, fov).distance, yaw: wrapYaw(yaw), pitch: ORBIT_VIEW_PITCH_DEG, fov };
}

/** 距離の上限: オービットの視点の距離の 5 倍。 */
export function orbitMaxDistance(box: Box3, aspect: number, fov: number = FIT_FOV_DEG): number {
  return fitView(box, aspect, fov).distance * ORBIT_MAX_DISTANCE_FACTOR;
}

const smoothstep = (t: number): number => t * t * (3 - 2 * t);

/** 視点の補間: 位置・仰角・画角は線形、方位は短い側へ。t(0〜1)に smoothstep を掛ける。見える高さは b が持つときだけ持たせ、a も持てば線形(詳細設計 §53.3)。 */
export function interpolateCamera(a: CloudCamera, b: CloudCamera, t: number): CloudCamera {
  if (t <= 0) return a;
  if (t >= 1) return b;
  const s = smoothstep(t);
  const dYaw = wrapYaw(b.yaw - a.yaw + 180) - 180;
  const cam: CloudCamera = {
    position: add(a.position, scale(sub(b.position, a.position), s)),
    yaw: wrapYaw(a.yaw + dYaw * s),
    pitch: a.pitch + (b.pitch - a.pitch) * s,
    fov: a.fov + (b.fov - a.fov) * s,
  };
  if (b.orthoHeight === undefined) return cam;
  return { ...cam, orthoHeight: a.orthoHeight === undefined ? b.orthoHeight : a.orthoHeight + (b.orthoHeight - a.orthoHeight) * s };
}
