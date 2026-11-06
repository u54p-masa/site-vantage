// 立面図の視点(詳細設計 §58.8)。北・東・南・西のどれかの水平の向きに見る平行投影で、画面の上をサイトの +z に向ける。
// 状態は画面の右の向きの座標 cu・高さの中心 cz・見せる高さ(m)だけを持つ不変の組で、操作の関数は新しい組を返す。three のカメラはこの組から毎回写す。
// 奥行きの向きの位置は持たない(サイト座標の原点から視線の向きに ±ORTHO_DEPTH_M を描く)。
import type { OrthographicCamera } from 'three';
import type { ElevationFacing } from '../../shared/bridge-api.ts';
import type { Box3 } from '../../shared/node-box.ts';
import { cross, direction, dot, ORTHO_DEPTH_M, type Vec3 } from './cloud-camera.ts';

export interface ElevationView {
  /** 画面の中央の、画面の右の向きの座標(m。facingRight との内積)。 */
  readonly cu: number;
  /** 画面の中央の高さ(m。サイトの z)。 */
  readonly cz: number;
  /** 画面の高さに見えるサイトの長さ(m)。 */
  readonly height: number;
}

/** 見せる高さの下限・上限と、初めの見せる高さの下限(m)。 */
export const ELEVATION_HEIGHT = { min: 0.5, max: 50_000, initialMin: 10 } as const;
/** ホイールの 1 単位あたりの拡大・縮小の指数(height × exp(deltaY × rate))。 */
export const ELEVATION_WHEEL_RATE = 0.001;
/** 収めるときの余白の倍率。 */
export const ELEVATION_FIT_MARGIN = 1.1;
/** 視点の印の線の長さ(px)。 */
export const SIGHT_PX = 60;
/** 立面へ写した向きの長さがこれ未満なら線を描かない(ほぼ視線に沿う向き)。 */
export const SIGHT_MIN_RATIO = 0.02;
/** 範囲が無いときの初めの見せる高さ(m)。 */
const INITIAL_FALLBACK_M = 20;
/** 初めの見せる高さの、点群の高さに掛ける倍率。 */
const INITIAL_FACTOR = 1.2;

const RAD = Math.PI / 180;
const UP: Vec3 = [0, 0, 1];

/** 視線の向き(水平の単位ベクトル)。北 +y・東 +x・南 −y・西 −x。 */
export function facingDir(f: ElevationFacing): Vec3 {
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
export function facingRight(f: ElevationFacing): Vec3 {
  const [x, y, z] = cross(facingDir(f), UP);
  // −0 を 0 にそろえる。
  return [x + 0, y + 0, z + 0];
}

const clampHeight = (h: number): number => Math.max(ELEVATION_HEIGHT.min, Math.min(ELEVATION_HEIGHT.max, h));

/** 位置 p を画面の中央にする(見せる高さは与えたまま)。 */
export function centerOn(p: Vec3, facing: ElevationFacing, height: number): ElevationView {
  return { cu: dot(p, facingRight(facing)), cz: p[2], height };
}

/** 初めの視点: 位置を中央にし、見せる高さを点群の高さ × 1.2(下限 10 m。範囲が無ければ 20 m)にする。 */
export function initialView(p: Vec3, facing: ElevationFacing, bounds: Box3 | null): ElevationView {
  const height = bounds === null ? INITIAL_FALLBACK_M : Math.max(ELEVATION_HEIGHT.initialMin, (bounds.max[2] - bounds.min[2]) * INITIAL_FACTOR);
  return centerOn(p, facing, height);
}

/** 軸にそろった箱の 8 隅。 */
export function boxCorners(box: Box3): Vec3[] {
  const out: Vec3[] = [];
  for (let i = 0; i < 8; i++) out.push([i & 4 ? box.max[0] : box.min[0], i & 2 ? box.max[1] : box.min[1], i & 1 ? box.max[2] : box.min[2]]);
  return out;
}

/** 箱(軸にそろった箱か、有向の箱の 8 隅)を収める: 右の向きと z へ写した範囲の中心と、max(z の幅, u の幅 ÷ aspect) × 1.1(下限 0.5 m)。 */
export function fitView(box: Box3 | readonly Vec3[], facing: ElevationFacing, aspect: number): ElevationView {
  const corners = Array.isArray(box) ? (box as readonly Vec3[]) : boxCorners(box as Box3);
  const right = facingRight(facing);
  let u0 = Infinity;
  let u1 = -Infinity;
  let z0 = Infinity;
  let z1 = -Infinity;
  for (const c of corners) {
    const u = dot(c, right);
    u0 = Math.min(u0, u);
    u1 = Math.max(u1, u);
    z0 = Math.min(z0, c[2]);
    z1 = Math.max(z1, c[2]);
  }
  const height = clampHeight(Math.max(z1 - z0, (u1 - u0) / Math.max(aspect, 1e-6)) * ELEVATION_FIT_MARGIN);
  return { cu: (u0 + u1) / 2, cz: (z0 + z1) / 2, height };
}

/** サイト座標の点の画面の位置(px。左上が原点、下が +y)。 */
export function projectElevation(view: ElevationView, facing: ElevationFacing, w: number, h: number, p: Vec3): { readonly x: number; readonly y: number } {
  const k = Math.max(1, h) / view.height;
  return { x: w / 2 + (dot(p, facingRight(facing)) - view.cu) * k, y: h / 2 - (p[2] - view.cz) * k };
}

/** 画面の位置(px)の、右の向きの座標と高さ。 */
export function unprojectElevation(view: ElevationView, _facing: ElevationFacing, w: number, h: number, x: number, y: number): { readonly u: number; readonly z: number } {
  const m = view.height / Math.max(1, h);
  return { u: view.cu + (x - w / 2) * m, z: view.cz - (y - h / 2) * m };
}

/** ドラッグの平行移動(px): 中心を (−dx, +dy) × 見せる高さ ÷ 画面の高さ だけ動かす(掴んだ点がカーソルに付いてくる)。 */
export function panElevation(view: ElevationView, dx: number, dy: number, h: number): ElevationView {
  const m = view.height / Math.max(1, h);
  return { ...view, cu: view.cu - dx * m, cz: view.cz + dy * m };
}

/** ホイールの拡大・縮小(カーソルの下の (u, z) を動かさない。見せる高さは 0.5 m〜50 km)。 */
export function zoomElevation(view: ElevationView, x: number, y: number, deltaY: number, w: number, h: number): ElevationView {
  const height = clampHeight(view.height * Math.exp(deltaY * ELEVATION_WHEEL_RATE));
  const hh = Math.max(1, h);
  const m0 = view.height / hh;
  const m1 = height / hh;
  const dx = x - w / 2;
  const dy = y - h / 2;
  return { cu: view.cu + dx * (m0 - m1), cz: view.cz - dy * (m0 - m1), height };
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
export function sightMarks(cam: { readonly position: Vec3; readonly yaw: number; readonly pitch: number; readonly fov: number }, aspect: number, facing: ElevationFacing, view: ElevationView, w: number, h: number): SightMarks {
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

/** three の平行投影のカメラへ写す: 中心の ORTHO_DEPTH_M 後ろから視線の向きに見て、上は +z、範囲は ±height/2 × aspect と ±height/2、近い面 1・遠い面 2 × ORTHO_DEPTH_M。 */
export function writeElevationCamera(camera: OrthographicCamera, view: ElevationView, facing: ElevationFacing, aspect: number): void {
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
  camera.near = 1;
  camera.far = 2 * ORTHO_DEPTH_M;
  camera.position.set(tx - dir[0] * ORTHO_DEPTH_M, ty - dir[1] * ORTHO_DEPTH_M, tz - dir[2] * ORTHO_DEPTH_M);
  camera.up.set(0, 0, 1);
  camera.lookAt(tx, ty, tz);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
}
