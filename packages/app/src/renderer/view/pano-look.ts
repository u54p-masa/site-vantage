// パノラマの表示の見回しの式と、近い・隣のパノラマ・足元の高さ(詳細設計 §21.4.1、機能設計 §20.3)。純関数だけを持つ。
// 向きは CloudCamera と同じく yaw が +x から反時計回りの度、pitch が上が正の度、fov が縦の画角の度。見回しは bundle-editor の look-controls.ts を写した
// 「写真をつかんで動かす」向き(右へドラッグで yaw が増える)。
import type { FloorView } from '../../shared/bridge-api.ts';
import type { ViewPano } from '../../shared/viewer-api.ts';
import { type CloudCamera, type Vec3, wrapYaw } from './cloud-camera.ts';
import { floorIndexOf } from './floor-map-geom.ts';

/** 画角の範囲(度)。 */
export const PANO_FOV_MIN = 30;
export const PANO_FOV_MAX = 100;
/** 視点が無いときの画角。 */
export const PANO_FOV_DEFAULT = 75;
/** 上下の向きの限り(度)。 */
export const PANO_PITCH_LIMIT = 85;
/** ホイールの 1 単位あたりの画角の変化(度)。 */
export const PANO_WHEEL_DEG = 0.05;
/** 隣の印を出す水平の距離(m)。 */
export const PANO_NEIGHBOUR_M = 10;
/** 階が分からないときの撮影位置から足元までの高さ(m)。 */
export const PANO_EYE_HEIGHT_M = 1.6;

export interface PanoLook {
  readonly yaw: number;
  readonly pitch: number;
  readonly fov: number;
}

const DEG = 180 / Math.PI;
const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

/** yaw を [0, 360) へ、pitch を ±85° へ、fov を 30〜100° へ丸める。 */
export function clampLook(l: PanoLook): PanoLook {
  return { yaw: wrapYaw(l.yaw), pitch: clamp(l.pitch, -PANO_PITCH_LIMIT, PANO_PITCH_LIMIT), fov: clamp(l.fov, PANO_FOV_MIN, PANO_FOV_MAX) };
}

/** 点群の視点から入るときの向き(水平と上下の向きと画角を引き継ぐ)。視点が無ければ yaw 0・pitch 0・fov 75。 */
export function enterLook(cam: CloudCamera | null): PanoLook {
  return cam === null ? { yaw: 0, pitch: 0, fov: PANO_FOV_DEFAULT } : clampLook({ yaw: cam.yaw, pitch: cam.pitch, fov: cam.fov });
}

/** from から target を向く向き(同じ位置なら yaw 0・pitch 0)。 */
export function lookToward(from: Vec3, target: Vec3, fov: number): PanoLook {
  const dx = target[0] - from[0];
  const dy = target[1] - from[1];
  const dz = target[2] - from[2];
  const h = Math.hypot(dx, dy);
  if (h === 0 && dz === 0) return clampLook({ yaw: 0, pitch: 0, fov });
  return clampLook({ yaw: h === 0 ? 0 : Math.atan2(dy, dx) * DEG, pitch: Math.atan2(dz, h) * DEG, fov });
}

/** ドラッグ(dx・dy は CSS の px)。1 px あたり 画角 / 高さ の度だけ写真をつかんで動かす。 */
export function dragLook(l: PanoLook, dx: number, dy: number, heightPx: number): PanoLook {
  const k = l.fov / Math.max(1, heightPx);
  return clampLook({ yaw: l.yaw + dx * k, pitch: l.pitch + dy * k, fov: l.fov });
}

/** ホイール(deltaY が正で画角を広げる)。 */
export function wheelLook(l: PanoLook, deltaY: number): PanoLook {
  return clampLook({ ...l, fov: l.fov + deltaY * PANO_WHEEL_DEG });
}

/** パノラマの撮影位置から向き l で見る一人称の視点。 */
export function panoCamera(p: Pick<ViewPano, 'position'>, l: PanoLook): CloudCamera {
  const c = clampLook(l);
  return { position: [p.position[0], p.position[1], p.position[2]], yaw: c.yaw, pitch: c.pitch, fov: c.fov };
}

export function horizontalDistance(a: Vec3, b: Vec3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

/** point に水平の距離で最も近いもの(並べば画像 ID の小さいほう。exclude の ID は除く)。無ければ null。 */
export function nearestPano<T extends Pick<ViewPano, 'imageId' | 'position'>>(panos: readonly T[], point: Vec3, exclude?: number): T | null {
  let best: T | null = null;
  let bestD = Infinity;
  for (const p of panos) {
    if (p.imageId === exclude) continue;
    const d = horizontalDistance(p.position, point);
    if (d < bestD || (d === bestD && best !== null && p.imageId < best.imageId)) {
      best = p;
      bestD = d;
    }
  }
  return best;
}

/** current から水平に radius 以内の他のパノラマ(並びは元のまま)。 */
export function neighbours<T extends Pick<ViewPano, 'imageId' | 'position'>>(panos: readonly T[], current: T, radius: number = PANO_NEIGHBOUR_M): T[] {
  return panos.filter((p) => p.imageId !== current.imageId && horizontalDistance(p.position, current.position) <= radius);
}

/** 足元の位置: 撮影位置の階の床が撮影位置より下にあればその高さ、無ければ撮影位置の 1.6 m 下。 */
export function footprint(p: Pick<ViewPano, 'position'>, floors: readonly FloorView[]): Vec3 {
  const [x, y, z] = p.position;
  const i = floorIndexOf(floors, z);
  const floor = i === null ? null : (floors[i] as FloorView).floor;
  return [x, y, floor !== null && floor < z ? floor : z - PANO_EYE_HEIGHT_M];
}
