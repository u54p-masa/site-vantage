// 干渉チェックのマージンプレビュー(詳細設計 §61.7)。mmview2 `point-cloud-visualization.service.ts` の `createBoundingBoxWireframes`(破線の枠)の写し。
// マージンを当てる前の箱(灰 #9ca3af)・当てた後の箱(濃い灰 #6b7280)・接地面のガイド(灰の四角)を、深度の判定なしの破線で描く。
import { BufferGeometry, Float32BufferAttribute, Group, LineDashedMaterial, LineSegments, Quaternion } from 'three';
import type { Box3 } from '../../../shared/node-box.ts';
import type { CollisionPreview } from '../../model-collision/collision-judge.ts';

export const COLLISION_PREVIEW_NAME = 'sv-model3d-collision-preview';
export const PREVIEW_BEFORE_COLOR = 0x9ca3af;
export const PREVIEW_AFTER_COLOR = 0x6b7280;
export const PREVIEW_GROUND_COLOR = 0x9ca3af;
const PREVIEW_OPACITY = 0.9;
const DASH = { dashSize: 0.06, gapSize: 0.04 };

/** 箱の 12 辺の線分(24 点)。 */
export function boxEdgeVertices(b: Box3): number[] {
  const c = (i: number): [number, number, number] => [i & 4 ? b.max[0] : b.min[0], i & 2 ? b.max[1] : b.min[1], i & 1 ? b.max[2] : b.min[2]];
  const edges: [number, number][] = [
    [0, 1], [0, 2], [0, 4], [1, 3], [1, 5], [2, 3], [2, 6], [3, 7], [4, 5], [4, 6], [5, 7], [6, 7],
  ];
  return edges.flatMap(([a, z]) => [...c(a), ...c(z)]);
}

/** 接地面のガイド(箱の x・y の範囲の四角を高さ z に描く。mmview2 `buildBottomFaceGuidePoints`)。 */
export function groundGuideVertices(b: Box3, z: number): number[] {
  const p0 = [b.min[0], b.min[1], z];
  const p1 = [b.max[0], b.min[1], z];
  const p2 = [b.max[0], b.max[1], z];
  const p3 = [b.min[0], b.max[1], z];
  return [...p0, ...p1, ...p1, ...p2, ...p2, ...p3, ...p3, ...p0];
}

function dashedLines(vertices: number[], color: number, name: string): LineSegments {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(vertices, 3));
  const material = new LineDashedMaterial({ color, transparent: true, opacity: PREVIEW_OPACITY, dashSize: DASH.dashSize, gapSize: DASH.gapSize, depthTest: false, depthWrite: false });
  const lines = new LineSegments(geometry, material);
  lines.computeLineDistances();
  lines.name = name;
  lines.raycast = () => undefined;
  lines.frustumCulled = false;
  return lines;
}

/** プレビューの組(J の座標で描き、組の位置と姿勢を判定の箱の原点と向きに置く)。描くものが無ければ null。 */
export function createCollisionPreview(preview: CollisionPreview): Group | null {
  const group = new Group();
  group.name = COLLISION_PREVIEW_NAME;
  if (preview.before !== null) group.add(dashedLines(boxEdgeVertices(preview.before), PREVIEW_BEFORE_COLOR, 'Original-BBox-Preview'));
  if (preview.after !== null) group.add(dashedLines(boxEdgeVertices(preview.after), PREVIEW_AFTER_COLOR, 'Adjusted-BBox-Preview'));
  if (preview.ground !== null) group.add(dashedLines(groundGuideVertices(preview.ground.box, preview.ground.z), PREVIEW_GROUND_COLOR, 'Ground-Margin-Preview'));
  if (group.children.length === 0) return null;
  group.position.set(preview.origin[0], preview.origin[1], preview.origin[2]);
  group.quaternion.copy(new Quaternion(preview.quaternion[0], preview.quaternion[1], preview.quaternion[2], preview.quaternion[3]).normalize());
  group.renderOrder = 1100;
  return group;
}
