// POI の印の投影・当たり判定・視点の移動先(詳細設計 §9.4.6・§9.4.7)。three の Raycaster は使わない(Points の光線の判定は世界の距離の閾値で、画面上の円と描く順に合わないため)。
import { Vector3, type Matrix4 } from 'three';
import type { Vec3 } from '../../shared/node-box.ts';
import { sub, scale, viewDirection, type CloudCamera } from './cloud-camera.ts';
import { POI_FOCUS_DISTANCE_M, POI_MARKER_PX, POI_SELECTED_PX } from './constants.ts';

/** 投影に使うカメラの口(PerspectiveCamera の一部)。 */
export interface ProjectionCamera {
  readonly matrixWorldInverse: Matrix4;
  readonly projectionMatrix: Matrix4;
  readonly near: number;
  readonly far: number;
}

/** 画面の位置(CSS px。左上が原点)。 */
export interface ScreenPoi {
  readonly id: number;
  readonly x: number;
  readonly y: number;
}

/** 印を画面へ投影する。近平面より手前・カメラの後ろ・遠平面より奥の印は除く。並びは入力の順を保つ。 */
export function projectPois(items: readonly { readonly id: number; readonly location: Vec3 }[], camera: ProjectionCamera, width: number, height: number): ScreenPoi[] {
  const out: ScreenPoi[] = [];
  const v = new Vector3();
  for (const item of items) {
    v.set(item.location[0], item.location[1], item.location[2]).applyMatrix4(camera.matrixWorldInverse);
    // three のカメラは −z を向く。
    const depth = -v.z;
    if (!(depth >= camera.near && depth <= camera.far)) continue;
    v.applyMatrix4(camera.projectionMatrix);
    out.push({ id: item.id, x: ((v.x + 1) / 2) * width, y: ((1 - v.y) / 2) * height });
  }
  return out;
}

/** 印の円の半径(CSS px)。 */
export const markerRadius = (selected: boolean): number => (selected ? POI_SELECTED_PX : POI_MARKER_PX) / 2;

/** 当たり: 円の中の印のうち、描く順(手前ほど後)で最も手前のもの。無ければ null。 */
export function pickPoi(drawn: readonly ScreenPoi[], x: number, y: number, selectedId: number | null): number | null {
  for (let i = drawn.length - 1; i >= 0; i--) {
    const p = drawn[i]!;
    if (Math.hypot(p.x - x, p.y - y) <= markerRadius(p.id === selectedId)) return p.id;
  }
  return null;
}

/** 今の方位・仰角・画角を保ち、POI から視線の向きに 8 m 手前を位置とする(POI が画面の中央に来る)。視点がまだ無ければ null(移さない)。 */
export function poiFocusView(cam: CloudCamera | null, target: Vec3): CloudCamera | null {
  return cam === null ? null : { ...cam, position: sub(target, scale(viewDirection(cam), POI_FOCUS_DISTANCE_M)) };
}

/** 位置だけを移す動きの途中(t は 0〜1、緩急は 3 次の ease-out)。 */
export function focusStep(from: CloudCamera, to: CloudCamera, t: number): CloudCamera {
  const k = 1 - (1 - Math.min(1, Math.max(0, t))) ** 3;
  const p = (i: number): number => from.position[i]! + (to.position[i]! - from.position[i]!) * k;
  return { ...from, position: [p(0), p(1), p(2)] };
}

/** POI の箱(遠平面に入れる)。無ければ null。 */
export function poiBox(locations: readonly Vec3[]): { readonly min: Vec3; readonly max: Vec3 } | null {
  if (locations.length === 0) return null;
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const l of locations) {
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i]!, l[i]!);
      max[i] = Math.max(max[i]!, l[i]!);
    }
  }
  return { min, max };
}
