// 簡易物理の接触点の組と色の上掛けの three のオブジェクト(詳細設計 §65.13)。接触点は橙・画面上 6 px・深度の判定なしで、干渉した点の組と同じ順に描く。
// 上掛けはモデルの中身のメッシュと同じジオメトリを参照する別のメッシュ(共有の材質)。どちらも拾わない。
import { BufferAttribute, BufferGeometry, Mesh, MeshBasicMaterial, Points, PointsMaterial } from 'three';
import type { Vec3 } from '../../../shared/node-box.ts';
import { PHYSICS_CONTACT_COLOR, PHYSICS_CONTACT_SIZE_PX, PHYSICS_HIT_COLOR, PHYSICS_HIT_OPACITY, PHYSICS_OUTSIDE_COLOR, PHYSICS_OUTSIDE_OPACITY } from '../../physics/physics-constants.ts';
import { COLLISION_RENDER_ORDER } from './collision-points.ts';

export const PHYSICS_CONTACTS_NAME = 'sv-model3d-physics-contacts';
export const PHYSICS_TINT_NAME = 'sv-model3d-physics-tint';

export type PhysicsTint = 'hit' | 'outside';

/** 上掛けの共有の材質(層を捨てても解放しない。描くたびに作らない)。 */
const tintMaterials: Record<PhysicsTint, MeshBasicMaterial> = {
  hit: tintMaterial(PHYSICS_HIT_COLOR, PHYSICS_HIT_OPACITY),
  outside: tintMaterial(PHYSICS_OUTSIDE_COLOR, PHYSICS_OUTSIDE_OPACITY),
};

function tintMaterial(color: number, opacity: number): MeshBasicMaterial {
  return new MeshBasicMaterial({ color, opacity, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
}

/** 上掛けの材質。 */
export const physicsTintMaterial = (tint: PhysicsTint): MeshBasicMaterial => tintMaterials[tint];

/** 中身のメッシュ 1 つの上掛け(同じジオメトリを参照し、行列は層が毎フレーム写す)。 */
export function createTintMesh(source: Mesh, tint: PhysicsTint): Mesh {
  const mesh = new Mesh(source.geometry, tintMaterials[tint]);
  mesh.name = PHYSICS_TINT_NAME;
  mesh.matrixAutoUpdate = false;
  mesh.raycast = () => undefined;
  mesh.renderOrder = COLLISION_RENDER_ORDER - 1;
  return mesh;
}

/** origin からの相対の位置(単精度)で接触点の組を作り、組の位置を origin に置く。 */
export function createPhysicsContacts(origin: Vec3, positions: Float32Array): Points {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  const material = new PointsMaterial({ color: PHYSICS_CONTACT_COLOR, size: PHYSICS_CONTACT_SIZE_PX, sizeAttenuation: false, transparent: true, depthTest: false, depthWrite: false });
  const points = new Points(geometry, material);
  points.name = PHYSICS_CONTACTS_NAME;
  points.position.set(origin[0], origin[1], origin[2]);
  points.renderOrder = COLLISION_RENDER_ORDER;
  points.frustumCulled = false;
  points.raycast = () => undefined;
  return points;
}
