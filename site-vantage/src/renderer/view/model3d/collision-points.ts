// 干渉チェックで干渉した点の組(詳細設計 §61.7)。赤・深度の判定なしで、モデルの補助の表示より後に描く。
// 点の大きさは「球半径(m)」の直径(距離で変わる。mmview2 の干渉球の半径 `updateVisualizationRadius` の写し)。
import { BufferAttribute, BufferGeometry, Points, PointsMaterial } from 'three';
import type { Vec3 } from '../../../shared/node-box.ts';

export const COLLISION_POINTS_NAME = 'sv-model3d-collision';
export const COLLISION_POINT_COLOR = 0xff0000;
/** 既定の球半径(m。mmview2 `DEFAULT_MODEL_COLLISION_SETTINGS.sphereRadius`)。 */
export const COLLISION_SPHERE_RADIUS_DEFAULT = 0.02;
/** OVERLAY_RENDER_ORDER(1000)より後。 */
export const COLLISION_RENDER_ORDER = 1100;

/** origin からの相対の位置(単精度)で点の組を作り、組の位置を origin に置く。点の大きさは球半径の直径(m)。 */
export function createCollisionPoints(origin: Vec3, positions: Float32Array, radius = COLLISION_SPHERE_RADIUS_DEFAULT): Points {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  const material = new PointsMaterial({ color: COLLISION_POINT_COLOR, size: radius * 2, sizeAttenuation: true, transparent: true, opacity: 0.5, depthTest: false, depthWrite: false });
  const points = new Points(geometry, material);
  points.name = COLLISION_POINTS_NAME;
  points.position.set(origin[0], origin[1], origin[2]);
  points.renderOrder = COLLISION_RENDER_ORDER;
  points.frustumCulled = false;
  points.raycast = () => undefined;
  return points;
}

export const COLLISION_HIGHLIGHT_NAME = 'sv-model3d-collision-highlight';
/** 重ねたクラスターの強調の色(melco `hoverCluster` の 0xfacc15)。 */
export const COLLISION_HIGHLIGHT_COLOR = 0xfacc15;
/** 干渉した点の組より後に描く。 */
export const COLLISION_HIGHLIGHT_RENDER_ORDER = COLLISION_RENDER_ORDER + 1;

/** 重ねたクラスターの点の組(黄・不透明度 0.95・深度の判定なし。大きさは radius の直径。詳細設計 §61.13)。 */
export function createCollisionHighlight(origin: Vec3, positions: Float32Array, radius: number): Points {
  const points = createCollisionPoints(origin, positions, radius);
  const material = points.material as PointsMaterial;
  material.color.setHex(COLLISION_HIGHLIGHT_COLOR);
  material.opacity = 0.95;
  points.name = COLLISION_HIGHLIGHT_NAME;
  points.renderOrder = COLLISION_HIGHLIGHT_RENDER_ORDER;
  return points;
}
