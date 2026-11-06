// 干渉チェックで干渉した点の組(詳細設計 §61.7)。赤・画面上 4 px・深度の判定なしで、モデルの補助の表示より後に描く。
import { BufferAttribute, BufferGeometry, Points, PointsMaterial } from 'three';
import type { Vec3 } from '../../../shared/node-box.ts';

export const COLLISION_POINTS_NAME = 'sv-model3d-collision';
export const COLLISION_POINT_COLOR = 0xff0000;
export const COLLISION_POINT_SIZE_PX = 4;
/** OVERLAY_RENDER_ORDER(1000)より後。 */
export const COLLISION_RENDER_ORDER = 1100;

/** origin からの相対の位置(単精度)で点の組を作り、組の位置を origin に置く。 */
export function createCollisionPoints(origin: Vec3, positions: Float32Array): Points {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  const material = new PointsMaterial({ color: COLLISION_POINT_COLOR, size: COLLISION_POINT_SIZE_PX, sizeAttenuation: false, transparent: true, depthTest: false, depthWrite: false });
  const points = new Points(geometry, material);
  points.name = COLLISION_POINTS_NAME;
  points.position.set(origin[0], origin[1], origin[2]);
  points.renderOrder = COLLISION_RENDER_ORDER;
  points.frustumCulled = false;
  points.raycast = () => undefined;
  return points;
}
