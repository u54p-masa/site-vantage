// モデルの形(詳細設計 §65.6)。three-mesh-bvh の MeshBVH を 1 本作り、姿勢つきの問い合わせの口 ShapePort を実装する。physics/ で three を知るのはこのファイルだけ。
// 形は外側の局所(補正の後)の頂点に外側の尺度までを当てた座標(位置と姿勢は外す)。問い合わせは点やレイを形の座標へ逆に移して BVH に問い、結果を I へ戻す。
import { Box3 as ThreeBox3, BufferAttribute, BufferGeometry, DoubleSide, Matrix4, Quaternion, Ray, Vector3, type InterleavedBufferAttribute } from 'three';
import { MeshBVH, type HitPointInfo } from 'three-mesh-bvh';
import type { Box3, Vec3 } from '../../shared/node-box.ts';
import type { RootLocalMesh } from '../view/model3d/model3d-layer.ts';
import type { ShapePort, ShapePose } from './contact.ts';

const tmp = new Vector3();

/** 姿勢の行列(形の座標 → I)。 */
function poseMatrix(pose: ShapePose): Matrix4 {
  return new Matrix4().compose(new Vector3(pose.position[0], pose.position[1], pose.position[2]), new Quaternion(pose.quaternion[0], pose.quaternion[1], pose.quaternion[2], pose.quaternion[3]), new Vector3(1, 1, 1));
}

export class ModelShape implements ShapePort {
  readonly geometry: BufferGeometry;
  readonly bvh: MeshBVH;
  /** 形の座標の外接箱。 */
  readonly localBox: ThreeBox3;
  /** 三角形の数。 */
  readonly triangles: number;

  constructor(geometry: BufferGeometry) {
    this.geometry = geometry;
    this.bvh = new MeshBVH(geometry);
    geometry.computeBoundingBox();
    this.localBox = geometry.boundingBox!.clone();
    this.triangles = geometry.attributes['position']!.count / 3;
  }

  readonly #nearPoint = new Vector3();
  readonly #nearHit: HitPointInfo = { point: new Vector3(), distance: 0, faceIndex: 0 };

  /**
   * 形の座標の点から表面までの距離が threshold 以内か(干渉チェックの高精度の口 MeshSurfacePort。詳細設計 §61.12)。
   * 形の座標は干渉チェックの J(外側の局所 × 尺度)と同じなので、姿勢を当てずに問う。許容距離より近い面が見つかった時点で打ち切る(melco と同じ閾値の渡し方)。
   */
  near(x: number, y: number, z: number, threshold: number): boolean {
    const hit = this.bvh.closestPointToPoint(this.#nearPoint.set(x, y, z), this.#nearHit, threshold, threshold);
    return hit !== null && hit.distance <= threshold;
  }

  #toLocal(pose: ShapePose, p: Vec3): Vector3 {
    const q = new Quaternion(pose.quaternion[0], pose.quaternion[1], pose.quaternion[2], pose.quaternion[3]).invert();
    return new Vector3(p[0] - pose.position[0], p[1] - pose.position[1], p[2] - pose.position[2]).applyQuaternion(q);
  }

  #toI(pose: ShapePose, v: Vector3): Vec3 {
    const w = v.clone().applyQuaternion(new Quaternion(pose.quaternion[0], pose.quaternion[1], pose.quaternion[2], pose.quaternion[3]));
    return [w.x + pose.position[0], w.y + pose.position[1], w.z + pose.position[2]];
  }

  closestPoint(pose: ShapePose, p: Vec3, maxDistance: number): { readonly point: Vec3; readonly distance: number } | null {
    const hit = this.bvh.closestPointToPoint(this.#toLocal(pose, p), undefined, 0, maxDistance);
    if (hit === null || !(hit.distance <= maxDistance)) return null;
    return { point: this.#toI(pose, hit.point), distance: hit.distance };
  }

  #raycast(pose: ShapePose, from: Vec3, dz: number): number | null {
    const q = new Quaternion(pose.quaternion[0], pose.quaternion[1], pose.quaternion[2], pose.quaternion[3]).invert();
    const ray = new Ray(this.#toLocal(pose, from), new Vector3(0, 0, dz).applyQuaternion(q));
    const hit = this.bvh.raycastFirst(ray, DoubleSide);
    return hit === null ? null : this.#toI(pose, hit.point)[2];
  }

  raycastDown(pose: ShapePose, from: Vec3): number | null {
    return this.#raycast(pose, from, -1);
  }

  raycastUp(pose: ShapePose, from: Vec3): number | null {
    return this.#raycast(pose, from, 1);
  }

  intersects(pose: ShapePose, other: ShapePort, otherPose: ShapePose): boolean {
    if (!(other instanceof ModelShape)) return false;
    // 相手の形の座標 → 自分の形の座標
    const m = poseMatrix(pose).invert().multiply(poseMatrix(otherPose));
    return this.bvh.intersectsGeometry(other.geometry, m);
  }

  bounds(pose: ShapePose): Box3 {
    const b = this.localBox.clone().applyMatrix4(poseMatrix(pose));
    return { min: [b.min.x, b.min.y, b.min.z], max: [b.max.x, b.max.y, b.max.z] };
  }

  support(pose: ShapePose, dir: Vec3): number {
    const q = new Quaternion(pose.quaternion[0], pose.quaternion[1], pose.quaternion[2], pose.quaternion[3]);
    const { min, max } = this.localBox;
    let best = -Infinity;
    for (let c = 0; c < 8; c++) {
      tmp.set(c & 4 ? max.x : min.x, c & 2 ? max.y : min.y, c & 1 ? max.z : min.z).applyQuaternion(q);
      best = Math.max(best, tmp.x * dir[0] + tmp.y * dir[1] + tmp.z * dir[2]);
    }
    return best;
  }
}

/** 1 頂点を読む(交互配置の属性も)。 */
function readVertex(attr: BufferAttribute | InterleavedBufferAttribute, i: number, out: Vector3): Vector3 {
  return out.set(attr.getX(i), attr.getY(i), attr.getZ(i));
}

/**
 * 集めた Mesh(`collectRootLocalMeshes` の結果)の三角形を、外側の局所へ移して尺度を当て、1 つの位置だけの BufferGeometry に合わせて形を作る(§65.6)。
 * 三角形が 1 つも無ければ null。
 */
export function buildModelShape(meshes: readonly RootLocalMesh[], scale: Vec3): ModelShape | null {
  const s = new Matrix4().makeScale(scale[0], scale[1], scale[2]);
  const out: number[] = [];
  for (const { mesh, toRoot } of meshes) {
    const attr = mesh.geometry.attributes['position'] as BufferAttribute | InterleavedBufferAttribute | undefined;
    if (attr === undefined || attr.itemSize !== 3) continue;
    const m = new Matrix4().multiplyMatrices(s, toRoot);
    const index = mesh.geometry.index;
    const count = index !== null ? index.count : attr.count;
    for (let k = 0; k + 2 < count; k += 3) {
      const tri: number[] = [];
      for (let c = 0; c < 3; c++) {
        const i = index !== null ? index.getX(k + c) : k + c;
        readVertex(attr, i, tmp).applyMatrix4(m);
        tri.push(tmp.x, tmp.y, tmp.z);
      }
      if (tri.every(Number.isFinite)) out.push(...tri);
    }
  }
  if (out.length === 0) return null;
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(out), 3));
  return new ModelShape(geometry);
}

/** モデルごとの形のキャッシュ。鍵は形の版と尺度で、位置と姿勢では作り直さない(§65.6)。 */
export class ShapeCache {
  readonly #shapes = new Map<string, { readonly key: string; readonly shape: ShapePort | null }>();

  /** 形の鍵(形の版と尺度)。 */
  static key(revision: number, scale: Vec3): string {
    return `${revision}|${scale[0]},${scale[1]},${scale[2]}`;
  }

  /** 鍵が同じなら控えを、違えば build で作り直す。 */
  get(id: string, revision: number, scale: Vec3, build: () => ShapePort | null): ShapePort | null {
    const key = ShapeCache.key(revision, scale);
    const hit = this.#shapes.get(id);
    if (hit !== undefined && hit.key === key) return hit.shape;
    const shape = build();
    this.#shapes.set(id, { key, shape });
    return shape;
  }

  /** 控えている形の鍵(無ければ null)。 */
  keyOf(id: string): string | null {
    return this.#shapes.get(id)?.key ?? null;
  }

  has(id: string): boolean {
    return this.#shapes.has(id);
  }

  delete(id: string): void {
    this.#shapes.delete(id);
  }

  clear(): void {
    this.#shapes.clear();
  }

  ids(): string[] {
    return [...this.#shapes.keys()];
  }
}
