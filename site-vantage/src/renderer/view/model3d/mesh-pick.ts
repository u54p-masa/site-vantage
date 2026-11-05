// 3D モデルの拾う源(詳細設計 §14.6.3、機能設計 §13.19.1)。カーソルの光線とメッシュの面の最も手前の交点を返し、半径を使わない。
// 対象は層の pickTargets(表示中で読み込み済みのモデルの中身の表示中のメッシュ)だけで、補助の表示・非表示・読み込み中は層が渡さない。光線はサイト座標の倍精度のまま局所へ移す。
// 面の表裏を問わず当て(材質の side に依らない)、法線は三角形から作る(法線の属性を使わない)。
import { Matrix3, Matrix4, Ray, Sphere, Vector3 } from 'three';
import type { Vec3 } from '../../../shared/node-box.ts';
import { type PickHit, type PickQuery, type Pickable, pickDepth } from '../pick.ts';
import type { Model3dLayer } from './model3d-layer.ts';

/** 拾う源が層から使う口。 */
export type MeshPickSource = Pick<Model3dLayer, 'pickTargets'>;

/** メッシュの当たりと、当たったモデルの ID。 */
export interface MeshHit extends PickHit {
  readonly id: string;
}

/** 視線の向きの奥行き(射影 × ビューの 4 行目。透視の射影では −(V × p).z)。 */
export function viewDepth(viewProjection: ArrayLike<number>, p: Vec3): number {
  const m = viewProjection;
  return m[3]! * p[0] + m[7]! * p[1] + m[11]! * p[2] + m[15]!;
}

/** 光線と表示中のモデルの面の最も手前の交点。 */
export function pickMesh(source: MeshPickSource, query: PickQuery): MeshHit | null {
  const origin = new Vector3(...query.ray.origin);
  const direction = new Vector3(...query.ray.direction).normalize();
  const worldRay = new Ray(origin, direction);
  const inverse = new Matrix4();
  const localRay = new Ray();
  const sphere = new Sphere();
  const a = new Vector3();
  const b = new Vector3();
  const c = new Vector3();
  const local = new Vector3();
  const normalMatrix = new Matrix3();
  let best: MeshHit | null = null;
  for (const target of source.pickTargets()) {
    target.outer.updateWorldMatrix(true, true);
    for (const o of target.meshes) {
      const geometry = o.geometry;
      const position = geometry.getAttribute('position');
      if (position === undefined) continue;
      if (geometry.boundingSphere === null) geometry.computeBoundingSphere();
      if (geometry.boundingSphere !== null) {
        sphere.copy(geometry.boundingSphere).applyMatrix4(o.matrixWorld);
        if (!worldRay.intersectsSphere(sphere)) continue;
      }
      inverse.copy(o.matrixWorld).invert();
      localRay.copy(worldRay).applyMatrix4(inverse);
      const index = geometry.getIndex();
      const count = index === null ? position.count : index.count;
      for (let i = 0; i + 2 < count; i += 3) {
        const ia = index === null ? i : index.getX(i);
        const ib = index === null ? i + 1 : index.getX(i + 1);
        const ic = index === null ? i + 2 : index.getX(i + 2);
        a.fromBufferAttribute(position, ia);
        b.fromBufferAttribute(position, ib);
        c.fromBufferAttribute(position, ic);
        if (localRay.intersectTriangle(a, b, c, false, local) === null) continue;
        const world = local.clone().applyMatrix4(o.matrixWorld);
        const point: Vec3 = [world.x, world.y, world.z];
        const depth = pickDepth(query, point);
        if (depth < query.near || (best !== null && depth >= best.depth)) continue;
        // 法線: 三角形から作り、normalMatrix でサイト座標へ移してカメラの側へ向ける。
        const n = b.clone().sub(a).cross(c.clone().sub(a));
        normalMatrix.getNormalMatrix(o.matrixWorld);
        n.applyMatrix3(normalMatrix).normalize();
        if (n.dot(direction) > 0) n.negate();
        best = { point, depth, source: 'mesh', normal: [n.x, n.y, n.z], id: target.id };
      }
    }
  }
  return best;
}

/** 層の表示中のモデルから作る拾う源(詳細設計 §14.6.3)。 */
export function meshPickable(source: MeshPickSource): Pickable {
  return {
    pick: (query) => {
      const hit = pickMesh(source, query);
      return hit === null ? null : { point: hit.point, depth: hit.depth, source: hit.source, ...(hit.normal === undefined ? {} : { normal: hit.normal }) };
    },
  };
}
