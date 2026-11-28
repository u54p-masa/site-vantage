// 矢印キーの隣の地点とダブルクリックの移動先(詳細設計 §4.35、機能設計 §2.10.2・§2.10.3)。
import { floorIndexOf, floorMarkerPoints, floorsNamed, type FloorRange, type NamedFloor } from '../../shared/floors.ts';
import type { Vec3 } from '../../shared/pano-geometry.ts';
import { wrapYaw } from './cloud-camera.ts';
import type { ArrowKey } from './cloud-gesture.ts';

/** 隣とみなさない水平の距離(m。これ未満は除く)。 */
export const HOP_MIN_DISTANCE_M = 0.3;
/** 矢印の向きから入れる角(度。境界を含む)。 */
export const HOP_HALF_ANGLE_DEG = 45;

const ARROW_OFFSET: Readonly<Record<ArrowKey, number>> = { ArrowUp: 0, ArrowLeft: 90, ArrowDown: 180, ArrowRight: -90 };

/** 角の差(度。[−180, 180))。 */
function angleDiff(a: number, b: number): number {
  return wrapYaw(a - b + 180) - 180;
}

/**
 * 矢印キーの移動先。候補(呼び手が移れる地点・選択の階で絞ったもの)のうち、cam_head まで水平 0.3 m 以上で、
 * カメラからの水平の方位と矢印の向きの差が ±45° 以内(境界を含む)の、水平の距離が最小の地点(同じなら一覧の順で先)。無ければ null。
 */
export function arrowNeighbor<T extends { readonly position: Vec3 }>(position: Vec3, yaw: number, arrow: ArrowKey, candidates: readonly T[]): T | null {
  const want = yaw + ARROW_OFFSET[arrow];
  let best: T | null = null;
  let bestDistance = Infinity;
  for (const c of candidates) {
    const dx = c.position[0] - position[0];
    const dy = c.position[1] - position[1];
    const distance = Math.hypot(dx, dy);
    if (distance < HOP_MIN_DISTANCE_M) continue;
    const bearing = (Math.atan2(dy, dx) * 180) / Math.PI;
    if (Math.abs(angleDiff(bearing, want)) > HOP_HALF_ANGLE_DEG + 1e-9) continue;
    if (distance < bestDistance) {
      best = c;
      bestDistance = distance;
    }
  }
  return best;
}

/**
 * ダブルクリックの移動先: 候補の階は、選択の階が null でなければそれ(点の高さは見ない。地図に出ている別の建物へも移れるようにするため)、
 * null なら点の高さの階と同じ名の階すべて(階の無い bundle は全体)。その移れる地点のうち、footprint が点から水平の距離で最も近い地点。無ければ null。
 */
export function dblclickTarget<T extends { readonly key: string; readonly footprint: Vec3; readonly hidden: boolean; readonly hasNvr: boolean; readonly floor: number | null }>(
  point: Vec3,
  floors: readonly (FloorRange & NamedFloor)[],
  panoramas: readonly T[],
  selectedFloors: readonly number[] | null,
): T | null {
  const floor = floorIndexOf(floors, point[2]);
  const positions = selectedFloors ?? (floor === null ? null : floorsNamed(floors, floors[floor]!.name));
  let best: T | null = null;
  let bestDistance = Infinity;
  for (const p of floorMarkerPoints(panoramas, positions)) {
    const distance = Math.hypot(p.footprint[0] - point[0], p.footprint[1] - point[1]);
    if (distance < bestDistance) {
      best = p;
      bestDistance = distance;
    }
  }
  return best;
}
