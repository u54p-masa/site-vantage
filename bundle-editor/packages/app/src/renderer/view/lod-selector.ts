// 点群の LOD(詳細設計 §4.23・§5.14、機能設計 §4.11)。視野の外の箱と画面上 100 px に満たないノードは選ばず、
// カメラが箱の中にあれば最優先にし、優先度の順に点の合計が上限を超えないノードを選んで子を候補に足す。
// 階の範囲を受けたら、サイト座標の箱の高さがその範囲に交わらないノードを選ばず、子も候補にしない。クロップの箱も同じく交わらないノードを選ばない(§4.34)。
// オルソでは画面上の大きさを外接球の半径 ÷ 画面の 1 px の長さで求め、カメラを含む箱を最優先にしない(カメラの位置は見え方に関わらない)。
import { Box3, Frustum, Matrix4, OrthographicCamera, Sphere, Vector3, type PerspectiveCamera } from 'three';
import { childBox, type Box3 as PlainBox } from '../../shared/node-box.ts';
import type { Vec3 } from '../../shared/pano-geometry.ts';
import { boxesIntersect, type OrientedBox } from './crop-box.ts';

/** 選ばない画面上の大きさ(px)。 */
export const MIN_NODE_PIXELS = 100;

export interface LodTree {
  /** データセットの位置。 */
  readonly dataset: number;
  /** データセット座標 → サイト座標の行列。 */
  readonly matrix: Matrix4;
  /** 根の箱(データセット座標)。 */
  readonly rootBox: PlainBox;
  /** 実ノードの名前 → 点数。 */
  readonly nodes: ReadonlyMap<string, number>;
}

export interface LodSelection {
  readonly dataset: number;
  readonly name: string;
  readonly points: number;
  /** 画面上の大きさ(カメラが中にあれば Infinity)。 */
  readonly priority: number;
}

export interface LodCamera {
  readonly camera: PerspectiveCamera | OrthographicCamera;
  /** 画面の高さ(px)。 */
  readonly height: number;
}

/** 階の範囲(サイト座標の z。下端を含み上端を含まない)。 */
export interface FloorClip {
  readonly zMin: number;
  readonly zMax: number;
}

/** 箱(データセット座標)の 8 隅を行列で移した外接の箱の z が [下端, 上端) に交わるか。 */
export function boxMeetsClip(box: PlainBox, matrix: Matrix4, clip: FloorClip): boolean {
  let lo = Infinity;
  let hi = -Infinity;
  const v = new Vector3();
  for (let c = 0; c < 8; c++) {
    v.set(c & 4 ? box.max[0] : box.min[0], c & 2 ? box.max[1] : box.min[1], c & 1 ? box.max[2] : box.min[2]).applyMatrix4(matrix);
    lo = Math.min(lo, v.z);
    hi = Math.max(hi, v.z);
  }
  return !(hi < clip.zMin || lo >= clip.zMax);
}

/** ノードの箱(データセット座標の軸に沿った箱)を行列で移した有向の箱。 */
export function nodeOriented(box: PlainBox, matrix: Matrix4): OrientedBox {
  const e = matrix.elements;
  const center = new Vector3((box.min[0] + box.max[0]) / 2, (box.min[1] + box.max[1]) / 2, (box.min[2] + box.max[2]) / 2).applyMatrix4(matrix);
  const axes: Vec3[] = [];
  const half: number[] = [];
  for (let i = 0; i < 3; i++) {
    const col: Vec3 = [e[i * 4]!, e[i * 4 + 1]!, e[i * 4 + 2]!];
    const len = Math.hypot(col[0], col[1], col[2]);
    axes.push([col[0] / len, col[1] / len, col[2] / len]);
    half.push(((box.max[i]! - box.min[i]!) / 2) * len);
  }
  return { center: [center.x, center.y, center.z], axes: axes as [Vec3, Vec3, Vec3], half: half as [number, number, number] };
}

interface Candidate {
  readonly tree: LodTree;
  readonly name: string;
  readonly box: PlainBox;
  readonly priority: number;
  readonly inFrustum: boolean;
}

export class LodSelector {
  /** 選んだノードを優先度の順に返す。clip は階の範囲(null は全階)、crop はクロップの箱(null は無し)。 */
  select(view: LodCamera, trees: readonly LodTree[], budget: number, clip: FloorClip | null = null, crop: OrientedBox | null = null): LodSelection[] {
    const { camera, height } = view;
    camera.updateMatrixWorld();
    const frustum = new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const eye = camera.getWorldPosition(new Vector3());
    const ortho = camera instanceof OrthographicCamera;
    // パースペクティブは H / 2 / tan(θ / 2)(距離で割る)、オルソは 1 ÷ 画面の 1 px の長さ(距離で割らない)。
    const scale = ortho ? height / ((camera.top - camera.bottom) / camera.zoom) : height / 2 / Math.tan((camera.fov * Math.PI) / 360);

    const evaluate = (tree: LodTree, name: string, box: PlainBox): Candidate => {
      const b = new Box3(new Vector3(...box.min), new Vector3(...box.max));
      const center = b.getCenter(new Vector3());
      const radius = b.getSize(new Vector3()).length() / 2;
      const local = eye.clone().applyMatrix4(tree.matrix.clone().invert());
      const inside = !ortho && b.containsPoint(local);
      const worldCenter = center.clone().applyMatrix4(tree.matrix);
      const distance = worldCenter.distanceTo(eye);
      const sphere = new Sphere(worldCenter, radius);
      const priority = inside ? Infinity : ortho ? radius * scale : (radius / Math.max(distance, 1e-9)) * scale;
      return { tree, name, box, priority, inFrustum: inside || frustum.intersectsSphere(sphere) };
    };

    const queue: Candidate[] = [];
    for (const tree of trees) if (tree.nodes.has('r')) queue.push(evaluate(tree, 'r', tree.rootBox));
    const selected: LodSelection[] = [];
    let total = 0;
    while (queue.length > 0) {
      queue.sort((a, b) => b.priority - a.priority);
      const c = queue.shift() as Candidate;
      if (!c.inFrustum || c.priority < MIN_NODE_PIXELS) continue;
      if (clip !== null && !boxMeetsClip(c.box, c.tree.matrix, clip)) continue;
      if (crop !== null && !boxesIntersect(nodeOriented(c.box, c.tree.matrix), crop)) continue;
      // 候補に入れるのは nodes にある名前だけ(根も子も has で確かめてから足す)なので、点数は必ずある。
      const points = c.tree.nodes.get(c.name) as number;
      if (total + points > budget) continue;
      total += points;
      selected.push({ dataset: c.tree.dataset, name: c.name, points, priority: c.priority });
      for (let i = 0; i < 8; i++) {
        const child = c.name + String(i);
        if (c.tree.nodes.has(child)) queue.push(evaluate(c.tree, child, childBox(c.box, i)));
      }
    }
    return selected;
  }
}
