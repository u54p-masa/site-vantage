// 干渉チェックで干渉した点の組(詳細設計 §61.7)。赤・深度の判定なしで、モデルの補助の表示より後に描く。
// 点の大きさは「球半径(m)」の直径(距離で変わる。mmview2 の干渉球の半径 `updateVisualizationRadius` の写し)。
// three の点は平行投影では大きさをそのまま px にするので、描くたびに直径を見える高さあたりの px へ換える(詳細設計 §61.7)。
import { BufferAttribute, BufferGeometry, type Camera, type OrthographicCamera, Points, PointsMaterial, Vector2 } from 'three';
import type { Vec3 } from '../../../shared/node-box.ts';

export const COLLISION_POINTS_NAME = 'sv-model3d-collision';
export const COLLISION_POINT_COLOR = 0xff0000;
/** 既定の球半径(m。mmview2 `DEFAULT_MODEL_COLLISION_SETTINGS.sphereRadius`)。 */
export const COLLISION_SPHERE_RADIUS_DEFAULT = 0.02;
/** OVERLAY_RENDER_ORDER(1000)より後。 */
export const COLLISION_RENDER_ORDER = 1100;

/** 点の組の userData に置く直径(m)のキー。 */
export const COLLISION_DIAMETER_KEY = 'collisionDiameter';

/**
 * 描くときの PointsMaterial.size。透視は直径(m)のまま(three が 描画の高さ ÷ 2 ÷ 奥行き を掛ける)。
 * 平行投影は three が距離で割らず size × 画素比 を px にするので、直径 × CSS の高さ ÷ 見える高さ(m)にする。
 */
export function collisionPointSize(diameter: number, camera: Camera, cssHeight: number): number {
  const ortho = camera as Partial<OrthographicCamera>;
  if (ortho.isOrthographicCamera !== true) return diameter;
  const visible = ((ortho.top ?? 1) - (ortho.bottom ?? -1)) / (ortho.zoom ?? 1);
  return visible > 0 ? (diameter * cssHeight) / visible : diameter;
}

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
  points.userData[COLLISION_DIAMETER_KEY] = radius * 2;
  const size = new Vector2();
  points.onBeforeRender = (renderer, _scene, camera) => {
    material.size = collisionPointSize(points.userData[COLLISION_DIAMETER_KEY] as number, camera, renderer.getSize(size).y);
  };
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
