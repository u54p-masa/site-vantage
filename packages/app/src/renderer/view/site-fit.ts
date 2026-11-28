// サイトを収める視点の計算(詳細設計 §1.5・§5.6)。データセットの外接箱の和の外接球を、縦横の画角の狭いほうへ収める距離に置く。

import { Matrix4, Vector3 } from 'three';
import type { AffineMatrix12 } from '../../shared/bridge-api.ts';
import type { Box3, Vec3 } from '../../shared/node-box.ts';
import type { CloudCamera } from './cloud-camera.ts';
import { direction, sub, scale } from './cloud-camera.ts';

/** 視点を収めた直後の向きと縦の画角(機能設計 §2.5.1 の仰角 −45°。方位と画角は決まりが無いので仮置き)。 */
export const FIT_YAW_DEG = 90;
export const FIT_PITCH_DEG = -45;
export const FIT_FOV_DEG = 60;
/** 近い面(m)。 */
export const FIT_NEAR_M = 0.1;
/** サイトの箱が無いときの遠い面(m)。 */
export const DEFAULT_FAR_M = 1000;
/** 箱の中にいるときの平行移動の奥行き(m。機能設計 §2.5.1)。 */
export const PAN_DEPTH_INSIDE_M = 5;
/** 移動の倍率の割り(m。機能設計 §2.5.1)。 */
export const MOVE_SPEED_DIVISOR_M = 20;

/** site_transform の行優先の 12 項目を行列へ(詳細設計 §5.6)。 */
export function affineMatrix(m: AffineMatrix12): Matrix4 {
  return new Matrix4().set(m[0], m[1], m[2], m[3], m[4], m[5], m[6], m[7], m[8], m[9], m[10], m[11], 0, 0, 0, 1);
}

/** データセット座標の箱をサイト座標の外接箱へ。 */
export function siteBox(box: Box3, matrix: Matrix4): Box3 {
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  const v = new Vector3();
  for (let c = 0; c < 8; c++) {
    v.set(c & 4 ? box.max[0] : box.min[0], c & 2 ? box.max[1] : box.min[1], c & 1 ? box.max[2] : box.min[2]).applyMatrix4(matrix);
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i]!, v.getComponent(i));
      max[i] = Math.max(max[i]!, v.getComponent(i));
    }
  }
  return { min, max };
}

/** 箱の和の外接箱。箱が無ければ null。 */
export function unionBoxes(boxes: Iterable<Box3>): Box3 | null {
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  let any = false;
  for (const b of boxes) {
    any = true;
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i]!, b.min[i]!);
      max[i] = Math.max(max[i]!, b.max[i]!);
    }
  }
  return any ? { min, max } : null;
}

export interface FitView {
  readonly camera: CloudCamera;
  /** 視点から外接球の中心までの距離(m)。 */
  readonly distance: number;
}

/** 箱の全体が収まる視点。aspect は幅 ÷ 高さ。半径が 0 の箱(1 点)でも画面に入る距離を返す。 */
export function fitView(box: Box3, aspect: number, fov: number = FIT_FOV_DEG): FitView {
  const center: Vec3 = [(box.min[0] + box.max[0]) / 2, (box.min[1] + box.max[1]) / 2, (box.min[2] + box.max[2]) / 2];
  const radius = Math.max(Math.hypot(box.max[0] - box.min[0], box.max[1] - box.min[1], box.max[2] - box.min[2]) / 2, 1);
  const halfV = (fov * Math.PI) / 360;
  const halfH = Math.atan(Math.tan(halfV) * Math.max(aspect, 1e-3));
  const distance = radius / Math.sin(Math.min(halfV, halfH));
  const dir = direction(FIT_YAW_DEG, FIT_PITCH_DEG);
  return {
    camera: { position: sub(center, scale(dir, distance)), yaw: FIT_YAW_DEG, pitch: FIT_PITCH_DEG, fov },
    distance,
  };
}

/** 点から箱までの距離(箱の中なら 0)。 */
export function distanceToBox(p: Vec3, box: Box3): number {
  const d = [0, 1, 2].map((i) => Math.max(box.min[i]! - p[i]!, 0, p[i]! - box.max[i]!));
  return Math.hypot(d[0]!, d[1]!, d[2]!);
}

/** 平行移動の奥行き: 箱までの距離(箱の中なら 5 m)。 */
export function panDepth(p: Vec3, box: Box3): number {
  const d = distanceToBox(p, box);
  return d > 0 ? d : PAN_DEPTH_INSIDE_M;
}

/** 移動の倍率: 箱までの距離 ÷ 20 m で、1 を下回らない。 */
export function moveSpeed(p: Vec3, box: Box3): number {
  return Math.max(1, distanceToBox(p, box) / MOVE_SPEED_DIVISOR_M);
}

/** 遠平面: 箱の最も遠い点までの距離(境界の点を切らないよう 1% 伸ばす)。近い面より必ず奥にする。 */
export function farPlane(p: Vec3, box: Box3): number {
  const d = [0, 1, 2].map((i) => Math.max(Math.abs(p[i]! - box.min[i]!), Math.abs(p[i]! - box.max[i]!)));
  return Math.max(FIT_NEAR_M + 1, Math.hypot(d[0]!, d[1]!, d[2]!) * 1.01);
}

/** 点から箱までの距離(m。箱の中は 0)。 */
export function boxDistance(p: Vec3, box: Box3): number {
  const d = [0, 1, 2].map((i) => Math.max(box.min[i]! - p[i]!, 0, p[i]! - box.max[i]!));
  return Math.hypot(d[0]!, d[1]!, d[2]!);
}

/** 範囲の遠い面(詳細設計 §47.6): 視点から箱までの距離 + 範囲(近い面 + 1 m を下回らない)。 */
export function rangeFar(p: Vec3, box: Box3, range: number): number {
  return Math.max(FIT_NEAR_M + 1, boxDistance(p, box) + range);
}

/** 今の向きのまま、球を縦横の画角の狭いほうに収める距離へ視点を移す(3D モデルへ視点を移す。詳細設計 §14.6.4)。半径が 0 以下・有限でなければ null。 */
export function fitSphereView(cam: CloudCamera, center: Vec3, radius: number, aspect: number): CloudCamera | null {
  if (!(radius > 0) || !Number.isFinite(radius) || !center.every(Number.isFinite)) return null;
  const halfV = (cam.fov * Math.PI) / 360;
  const halfH = Math.atan(Math.tan(halfV) * Math.max(aspect, 1e-3));
  const distance = radius / Math.sin(Math.min(halfV, halfH));
  return { ...cam, position: sub(center, scale(direction(cam.yaw, cam.pitch), distance)) };
}

/** 点の列を収める半径の下限(m。点 1 つでも寄りすぎない)。 */
export const FIT_POINTS_MIN_RADIUS_M = 1;

/** 今の向きのまま、点の外接箱の外接球を収める距離へ視点を移す(「見る」。詳細設計 §13.10)。球への寄せは fitSphereView と共通。点が無ければ null。 */
export function fitPointsView(cam: CloudCamera, points: readonly Vec3[], aspect: number): CloudCamera | null {
  const box = unionBoxes(points.map((p) => ({ min: p, max: p })));
  if (box === null) return null;
  const center: Vec3 = [(box.min[0] + box.max[0]) / 2, (box.min[1] + box.max[1]) / 2, (box.min[2] + box.max[2]) / 2];
  const radius = Math.max(Math.hypot(box.max[0] - box.min[0], box.max[1] - box.min[1], box.max[2] - box.min[2]) / 2, FIT_POINTS_MIN_RADIUS_M);
  return fitSphereView(cam, center, radius, aspect);
}
