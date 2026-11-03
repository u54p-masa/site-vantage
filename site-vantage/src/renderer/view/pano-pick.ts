// 押したパノラマの印の判定(詳細設計 §15.10.4、機能設計 §14.5.3)。純関数で、three のオブジェクトを作る pano-markers.ts と分けて試験で数える。
// 印は押した位置から 5 px 以内のうち最も手前(深さの小さい)もの。深さが等しければ列の先のものを採る。
// 押してから離すまでの移動が 3 px 以内(cloud-gesture.ts の右ドラッグの閾値と同じ)のときだけ選びを変える。
import { CLICK_MOVE_PX } from './constants.ts';

/** 印の直径(画面の px)。 */
export const PANO_MARKER_PX = 10;
/** 押した位置から印の中心までの許す距離(px)。 */
export const PANO_PICK_RADIUS_PX = 5;

/** 画面へ投影した印。depth はカメラからの奥行き(小さいほど手前)。 */
export interface ScreenMarker {
  readonly imageId: number;
  readonly x: number;
  readonly y: number;
  readonly depth: number;
}

/** 押した位置 (x, y) の印の画像 ID。無ければ null。 */
export function pickMarker(markers: readonly ScreenMarker[], x: number, y: number): number | null {
  let best: ScreenMarker | null = null;
  for (const m of markers) {
    if (Math.hypot(m.x - x, m.y - y) > PANO_PICK_RADIUS_PX) continue;
    if (best === null || m.depth < best.depth) best = m;
  }
  return best === null ? null : best.imageId;
}

/** 押してから離すまでの移動の最大(px)で、選びを変える押下か。 */
export const isMarkerTap = (movedPx: number): boolean => movedPx <= CLICK_MOVE_PX;
