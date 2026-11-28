// 立面図の視点(詳細設計 §58.8)。水平の向き(北・東・南・西を既定に、回り込みで任意の方位)に見る点群の平行投影で、画面の上をサイトの +z に向ける。
// 2026-11-06 にサイトの箱の中心のサイドビュー固定へ改めた(§60 のサイドの固定と同じ動かし方: 横ドラッグで回り込み、ホイールで見える高さ)。
// 状態は画面の右の向きの座標 cu・高さの中心 cz・視線の向きの座標 cd・見せる高さ(m)の不変の組で、three のカメラはこの組から毎回写す。
// cd(奥行きの中心)を持たなかった版は、サイト座標が原点から数万 m 離れたサイト(本物の kke)で点群が遠い面の外に落ちて真っ黒になった(2026-11-06)。
import type { OrthographicCamera } from 'three';
import type { ElevationFacing } from '../../shared/bridge-api.ts';
import type { Box3 } from '../../shared/node-box.ts';
import { cross, direction, dot, ORTHO_DEPTH_M, ORTHO_FAR_M, ORTHO_NEAR_M, type Vec3 } from './cloud-camera.ts';
import { lockOrbit, lockRotate } from './view-lock.ts';

/** 向きの名前か方位(度。direction(yaw, 0) が視線。東 0・北 90)。 */
export type ElevationYaw = ElevationFacing | number;

export interface ElevationView {
  /** 画面の中央の、画面の右の向きの座標(m。facingRight との内積)。 */
  readonly cu: number;
  /** 画面の中央の高さ(m。サイトの z)。 */
  readonly cz: number;
  /** 画面の高さに見えるサイトの長さ(m)。 */
  readonly height: number;
  /** 画面の中央の、視線の向きの座標(m。facingDir との内積)。カメラはここから ORTHO_DEPTH_M 後ろに置く。省けば 0。 */
  readonly cd?: number;
}

/** 向きの名前の方位(度)。 */
export const FACING_YAW: Readonly<Record<ElevationFacing, number>> = { north: 90, east: 0, south: -90, west: 180 };

/** 見せる高さの下限・上限(m)。初めの見せる高さはサイトの箱を収める高さ(fitHeightAbout)。 */
export const ELEVATION_HEIGHT = { min: 0.5, max: 50_000 } as const;
/** ホイールの 1 単位あたりの拡大・縮小の指数(height × exp(deltaY × rate))。 */
export const ELEVATION_WHEEL_RATE = 0.001;
/** 収めるときの余白の倍率。 */
export const ELEVATION_FIT_MARGIN = 1.1;
/** 視点の印の線の長さ(px)。 */
export const SIGHT_PX = 60;
/** 立面へ写した向きの長さがこれ未満なら線を描かない(ほぼ視線に沿う向き)。 */
export const SIGHT_MIN_RATIO = 0.02;

const RAD = Math.PI / 180;
const UP: Vec3 = [0, 0, 1];

/** 視線の向き(水平の単位ベクトル)。北 +y・東 +x・南 −y・西 −x。方位(度)なら (cos, sin, 0)。 */
export function facingDir(f: ElevationYaw): Vec3 {
  if (typeof f === 'number') return [Math.cos(f * RAD) + 0, Math.sin(f * RAD) + 0, 0];
  switch (f) {
    case 'north':
      return [0, 1, 0];
    case 'east':
      return [1, 0, 0];
    case 'south':
      return [0, -1, 0];
    case 'west':
      return [-1, 0, 0];
  }
}

/** 画面の右の向き(視線 × +z。北なら +x)。 */
export function facingRight(f: ElevationYaw): Vec3 {
  const [x, y, z] = cross(facingDir(f), UP);
  // −0 を 0 にそろえる。
  return [x + 0, y + 0, z + 0];
}

const clampHeight = (h: number): number => Math.max(ELEVATION_HEIGHT.min, Math.min(ELEVATION_HEIGHT.max, h));

/** 軸にそろった箱の 8 隅。 */
export function boxCorners(box: Box3): Vec3[] {
  const out: Vec3[] = [];
  for (let i = 0; i < 8; i++) out.push([i & 4 ? box.max[0] : box.min[0], i & 2 ? box.max[1] : box.min[1], i & 1 ? box.max[2] : box.min[2]]);
  return out;
}

/** サイト座標の点の画面の位置(px。左上が原点、下が +y)。 */
export function projectElevation(view: ElevationView, facing: ElevationYaw, w: number, h: number, p: Vec3): { readonly x: number; readonly y: number } {
  const k = Math.max(1, h) / view.height;
  return { x: w / 2 + (dot(p, facingRight(facing)) - view.cu) * k, y: h / 2 - (p[2] - view.cz) * k };
}

/** 画面の位置(px)の、右の向きの座標と高さ。 */
export function unprojectElevation(view: ElevationView, _facing: ElevationYaw, w: number, h: number, x: number, y: number): { readonly u: number; readonly z: number } {
  const m = view.height / Math.max(1, h);
  return { u: view.cu + (x - w / 2) * m, z: view.cz - (y - h / 2) * m };
}

/** サイドビュー固定の視点: 中心 center(サイトの箱の中心)を画面の中央・奥行きの中心にした方位 yaw の立面(詳細設計 §58.8)。 */
export function sideView(center: Vec3, yaw: number, height: number): ElevationView {
  return { cu: dot(center, facingRight(yaw)), cz: center[2], cd: dot(center, facingDir(yaw)), height: clampHeight(height) };
}

/** 横ドラッグの回り込み: §60 のサイド・バードの固定(view-lock.ts の lockRotate)と同じ量で方位を回す。縦の動きは受けない。 */
export function rotateElevation(yaw: number, dx: number, widthPx: number): number {
  return lockRotate(lockOrbit('side', [0, 0, 0], yaw, 1, 60), dx, widthPx).yaw;
}

/** ホイールのズーム(中心は動かさない): 見せる高さ × exp(deltaY × rate) を 0.5 m〜50 km に挟む。 */
export function zoomHeight(height: number, deltaY: number): number {
  return clampHeight(height * Math.exp(deltaY * ELEVATION_WHEEL_RATE));
}

/** 中心 center を動かさずに点(箱の 8 隅など)を収める見せる高さ: 2 × max(|z − cz|, |u − cu| ÷ aspect) × 1.1 を挟む。 */
export function fitHeightAbout(points: readonly Vec3[], center: Vec3, yaw: number, aspect: number): number {
  const right = facingRight(yaw);
  const cu = dot(center, right);
  let m = 0;
  for (const p of points) m = Math.max(m, Math.abs(p[2] - center[2]), Math.abs(dot(p, right) - cu) / Math.max(aspect, 1e-6));
  return clampHeight(2 * m * ELEVATION_FIT_MARGIN);
}

export interface SightRay {
  /** center は視線、edge は水平の画角の端。 */
  readonly kind: 'center' | 'edge';
  /** 線の端点(px)。 */
  readonly x: number;
  readonly y: number;
}

export interface SightMarks {
  /** カメラの位置の印(px)。 */
  readonly at: { readonly x: number; readonly y: number };
  readonly rays: SightRay[];
}

/**
 * プライマリビューの視点の印: 位置と、視線・水平の画角の両端(yaw ± atan(aspect × tan(fov / 2)))の 3 本の線。
 * 向きを (右の成分, z の成分) へ写し、長さが SIGHT_MIN_RATIO 未満なら除き、他は正規化して SIGHT_PX 延ばした端点にする。yaw・pitch・fov は度。
 */
export function sightMarks(cam: { readonly position: Vec3; readonly yaw: number; readonly pitch: number; readonly fov: number }, aspect: number, facing: ElevationYaw, view: ElevationView, w: number, h: number): SightMarks {
  const at = projectElevation(view, facing, w, h, cam.position);
  const right = facingRight(facing);
  const half = Math.atan(Math.max(aspect, 1e-6) * Math.tan((cam.fov * RAD) / 2)) / RAD;
  const dirs: { kind: SightRay['kind']; dir: Vec3 }[] = [
    { kind: 'center', dir: direction(cam.yaw, cam.pitch) },
    { kind: 'edge', dir: direction(cam.yaw + half, cam.pitch) },
    { kind: 'edge', dir: direction(cam.yaw - half, cam.pitch) },
  ];
  const rays: SightRay[] = [];
  for (const { kind, dir } of dirs) {
    const u = dot(dir, right);
    const z = dir[2];
    const len = Math.hypot(u, z);
    if (len < SIGHT_MIN_RATIO) continue;
    rays.push({ kind, x: at.x + (u / len) * SIGHT_PX, y: at.y - (z / len) * SIGHT_PX });
  }
  return { at, rays };
}

/** three の平行投影のカメラへ写す: 中心の ORTHO_DEPTH_M 後ろから視線の向きに見て、上は +z、範囲は ±height/2 × aspect と ±height/2、近い面 ORTHO_NEAR_M・遠い面 ORTHO_FAR_M(点群の平行投影と同じ。IVION 12.1.6 と同じ値)。 */
export function writeElevationCamera(camera: OrthographicCamera, view: ElevationView, facing: ElevationYaw, aspect: number): void {
  const dir = facingDir(facing);
  const right = facingRight(facing);
  const tx = right[0] * view.cu;
  const ty = right[1] * view.cu;
  const tz = view.cz;
  const half = view.height / 2;
  camera.left = -half * aspect;
  camera.right = half * aspect;
  camera.top = half;
  camera.bottom = -half;
  camera.zoom = 1;
  camera.near = ORTHO_NEAR_M;
  camera.far = ORTHO_FAR_M;
  // 奥行きの中心(cd)まで視線の向きに進めた点を注視点にする(サイトが原点から遠くても遠い面の内に入れる)。
  const cd = view.cd ?? 0;
  const ax = tx + dir[0] * cd;
  const ay = ty + dir[1] * cd;
  camera.position.set(ax - dir[0] * ORTHO_DEPTH_M, ay - dir[1] * ORTHO_DEPTH_M, tz - dir[2] * ORTHO_DEPTH_M);
  camera.up.set(0, 0, 1);
  camera.lookAt(ax, ay, tz);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
}

// ---- 立面のペインの own の箱の編集(詳細設計 §58.15) ----
// 立面は視線が水平なので、3D の取っ手(角は水平面・面の丸は軸に沿う)は真横から見ると動かせない。画面に写した箱の矩形の辺と中で編集する。

/** 立面の箱の取っ手。top・bottom は高さ、left・right は画面の右の向きに最もそろう箱の軸、move は中心を画面に沿って動かす。 */
export type ElevationBoxHandle = 'top' | 'bottom' | 'left' | 'right' | 'move';

/** 辺の取っ手の当たりの半径(px)と描く一辺(px)。 */
export const ELEVATION_HANDLE_HIT_PX = 8;
export const ELEVATION_HANDLE_PX = 10;
/** 箱の辺の長さの範囲(m。crop.ts の CROP_MIN_SIZE・CROP_MAX_SIZE と同じ)。 */
const BOX_MIN = 0.1;
const BOX_MAX = 100_000;

/** 箱(中心・辺・z まわりの角)を立面へ写した矩形(ペインの CSS px)。 */
export function elevationBoxRect(box: { readonly center: Vec3; readonly size: Vec3; readonly yaw: number }, facing: ElevationYaw, view: ElevationView, w: number, h: number): { readonly x0: number; readonly x1: number; readonly y0: number; readonly y1: number } {
  const c = Math.cos(box.yaw);
  const s = Math.sin(box.yaw);
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
    const hx = (sx * box.size[0]) / 2;
    const hy = (sy * box.size[1]) / 2;
    const p = projectElevation(view, facing, w, h, [box.center[0] + c * hx - s * hy, box.center[1] + s * hx + c * hy, box.center[2] + (sz * box.size[2]) / 2]);
    x0 = Math.min(x0, p.x);
    x1 = Math.max(x1, p.x);
    y0 = Math.min(y0, p.y);
    y1 = Math.max(y1, p.y);
  }
  return { x0, x1, y0, y1 };
}

/** 辺の取っ手の位置(辺の中点。上・下・左・右の順)。 */
export function elevationBoxHandles(rect: { readonly x0: number; readonly x1: number; readonly y0: number; readonly y1: number }): { readonly handle: Exclude<ElevationBoxHandle, 'move'>; readonly x: number; readonly y: number }[] {
  const cx = (rect.x0 + rect.x1) / 2;
  const cy = (rect.y0 + rect.y1) / 2;
  return [
    { handle: 'top', x: cx, y: rect.y0 },
    { handle: 'bottom', x: cx, y: rect.y1 },
    { handle: 'left', x: rect.x0, y: cy },
    { handle: 'right', x: rect.x1, y: cy },
  ];
}

/** (x, y) の取っ手: 辺の取っ手の半径の内で最も近いもの、無ければ矩形の中なら move、外なら null。 */
export function pickElevationBoxHandle(rect: { readonly x0: number; readonly x1: number; readonly y0: number; readonly y1: number }, x: number, y: number): ElevationBoxHandle | null {
  let best: ElevationBoxHandle | null = null;
  let bestD = ELEVATION_HANDLE_HIT_PX;
  for (const hd of elevationBoxHandles(rect)) {
    const d = Math.max(Math.abs(hd.x - x), Math.abs(hd.y - y));
    if (d <= bestD) {
      best = hd.handle;
      bestD = d;
    }
  }
  if (best !== null) return best;
  return x >= rect.x0 && x <= rect.x1 && y >= rect.y0 && y <= rect.y1 ? 'move' : null;
}

const clampSize = (n: number): number => Math.min(BOX_MAX, Math.max(BOX_MIN, n));

/**
 * 押した時の箱 start を、画面のずれ (dx, dy)(px)だけ取っ手で動かした箱。1 px は見せる高さ ÷ 高さ(m)。
 * top・bottom は向かいの面を保って高さを、left・right は画面の右の向きに最もそろう箱の軸(x か y)の向かいの面を保ってその辺を変える(軸と右の向きの余弦で割る。下限 0.2)。
 */
export function dragElevationBox(start: { readonly center: Vec3; readonly size: Vec3; readonly yaw: number }, handle: ElevationBoxHandle, facing: ElevationYaw, view: ElevationView, h: number, dx: number, dy: number): { readonly center: Vec3; readonly size: Vec3; readonly yaw: number } {
  const m = view.height / Math.max(1, h);
  const du = dx * m;
  const dz = -dy * m;
  const [cx, cy, cz] = start.center;
  const size: [number, number, number] = [start.size[0], start.size[1], start.size[2]];
  const r = facingRight(facing);
  if (handle === 'move') return { center: [cx + r[0] * du, cy + r[1] * du, cz + dz], size, yaw: start.yaw };
  if (handle === 'top' || handle === 'bottom') {
    const next = clampSize(start.size[2] + (handle === 'top' ? dz : -dz));
    const shift = ((next - start.size[2]) / 2) * (handle === 'top' ? 1 : -1);
    size[2] = next;
    return { center: [cx, cy, cz + shift], size, yaw: start.yaw };
  }
  const axes: Vec3[] = [
    [Math.cos(start.yaw), Math.sin(start.yaw), 0],
    [-Math.sin(start.yaw), Math.cos(start.yaw), 0],
  ];
  const cos = axes.map((a) => dot(a, r));
  const i = Math.abs(cos[0]!) >= Math.abs(cos[1]!) ? 0 : 1;
  const c = cos[i]!;
  const k = Math.max(0.2, Math.abs(c));
  // 右の辺は u の大きい側の面(軸の符号 sign(c))、左の辺は小さい側の面。
  const side = (handle === 'right' ? 1 : -1) * (c >= 0 ? 1 : -1);
  const next = clampSize(start.size[i]! + ((handle === 'right' ? du : -du) / k));
  const shift = ((next - start.size[i]!) / 2) * side;
  size[i] = next;
  const a = axes[i]!;
  return { center: [cx + a[0] * shift, cy + a[1] * shift, cz], size, yaw: start.yaw };
}
