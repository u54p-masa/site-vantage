// 点群の LOD(詳細設計 §4.23・§5.14、機能設計 §4.11)。IVION(Potree 2.0 系)にそろえ、重み「画面上の半径 + 1 ÷ 距離」×
// データセットの重みの大きい順に取り出し、カメラが箱の中にあれば最優先にする。視野の外の箱は選ばず、足すと上限を超えるノードを
// 取り出したらそこで選ぶのをやめる。根は必ず候補にし、子は画面上の半径が最小ノードサイズ(既定 50 px)に満たなければ候補にしない。
// 段が詳細度を超えるノードは読まず点数に足さず子も足さない。上限の判定は段・視野の判定より先に行う(§4.63・§5.47)。
// 階の範囲を受けたら、サイト座標の箱の高さがその範囲に交わらないノードを選ばず、子も候補にしない。クロップの箱も同じく交わらないノードを選ばない(§4.34)。
// オルソでは画面上の大きさを外接球の半径 ÷ 画面の 1 px の長さで求め、カメラを含む箱を最優先にしない(カメラの位置は見え方に関わらない)。
import { Frustum, Matrix4, OrthographicCamera, Sphere, Vector3, type PerspectiveCamera } from 'three';
import { childBox, type Box3 as PlainBox } from '../../shared/node-box.ts';
import type { Vec3 } from '../../shared/pano-geometry.ts';
import { CLOUD_QUALITY_PRESETS, CLOUD_QUALITY_PRESET_DEFAULT, MIN_NODE_PIXELS_DEFAULT } from '../services/cloud-settings.service.ts';
import { boxesIntersect, type OrientedBox } from './crop-box.ts';

/** 段の上限と、子を候補に入れる画面上の半径の下限(§4.63)。 */
export interface LodLimits {
  /** 描く段の上限(根が 0)。 */
  readonly maxDepth: number;
  /** 子を候補に入れる画面上の半径の下限(px)。 */
  readonly minNodePixels: number;
}
export const LOD_LIMITS_DEFAULT: LodLimits = { maxDepth: CLOUD_QUALITY_PRESETS[CLOUD_QUALITY_PRESET_DEFAULT].maxDepth, minNodePixels: MIN_NODE_PIXELS_DEFAULT };
/** データセットの重みを上げる最も近い地点の距離(m)。 */
export const DATASET_WEIGHT_NEAR_M = 10;
/** データセットの重みの係数。 */
export const DATASET_WEIGHT_FACTOR = 100;
/** データセットの重みの距離の下限(m。カメラが地点の上にあるときに割り切れなくしない)。 */
export const DATASET_WEIGHT_MIN_DISTANCE_M = 0.1;
/** 重なりの整理が ON の間の、割る前のデータセットの重みの上限(遠いデータセットの重み 1 に対する倍率。§4.73)。 */
export const OVERLAP_DATASET_WEIGHT_MAX = 4;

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
  /** 重み(カメラが中にあれば Infinity)。 */
  readonly priority: number;
}

export interface LodCamera {
  readonly camera: PerspectiveCamera | OrthographicCamera;
  /** 画面の高さ(px)。 */
  readonly height: number;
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

/** データセットの重みに使う地点(サイト座標の位置とデータセット)。 */
export interface WeightSpot {
  readonly dataset: number;
  readonly position: Vec3;
}

/**
 * データセットの重み(§5.14): カメラから半径(範囲の値。§4.63)以内の地点の数 n と最も近い距離 d から、d ≤ 10 m なら 100 × n ÷ max(d, 0.1)、
 * そうでなければ 1 とし、maxRaw で頭を抑えてから全データセットの和で割る。
 */
export function datasetWeights(eye: Vec3, spots: readonly WeightSpot[], datasets: readonly number[], radius: number, maxRaw = Infinity): Map<number, number> {
  const count = new Map<number, number>();
  const nearest = new Map<number, number>();
  for (const s of spots) {
    const d = Math.hypot(s.position[0] - eye[0], s.position[1] - eye[1], s.position[2] - eye[2]);
    if (d > radius) continue;
    count.set(s.dataset, (count.get(s.dataset) ?? 0) + 1);
    nearest.set(s.dataset, Math.min(nearest.get(s.dataset) ?? Infinity, d));
  }
  const raw = datasets.map((ds): [number, number] => {
    const n = count.get(ds) ?? 0;
    const d = nearest.get(ds) ?? Infinity;
    return [ds, n > 0 && d <= DATASET_WEIGHT_NEAR_M ? Math.min((DATASET_WEIGHT_FACTOR * n) / Math.max(d, DATASET_WEIGHT_MIN_DISTANCE_M), maxRaw) : 1];
  });
  const sum = raw.reduce((a, [, w]) => a + w, 0);
  return new Map(raw.map(([ds, w]) => [ds, w / sum]));
}

interface Candidate {
  readonly tree: LodTree;
  readonly name: string;
  readonly box: PlainBox;
  readonly priority: number;
  /** 画面上の半径(px。カメラが中にあれば Infinity)。 */
  readonly pixels: number;
  readonly inFrustum: boolean;
  /** 候補に入れた順(同じ重みはこの順に取り出す)。 */
  readonly order: number;
}

/** 重みの大きい順(同じ重みは入れた順)に取り出す二分ヒープ。 */
class CandidateHeap {
  readonly #items: Candidate[] = [];

  get size(): number {
    return this.#items.length;
  }

  push(c: Candidate): void {
    const a = this.#items;
    a.push(c);
    let i = a.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (!before(a[i]!, a[parent]!)) break;
      [a[i], a[parent]] = [a[parent]!, a[i]!];
      i = parent;
    }
  }

  pop(): Candidate {
    const a = this.#items;
    const top = a[0]!;
    const last = a.pop()!;
    if (a.length > 0) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && before(a[l]!, a[m]!)) m = l;
        if (r < a.length && before(a[r]!, a[m]!)) m = r;
        if (m === i) break;
        [a[i], a[m]] = [a[m]!, a[i]!];
        i = m;
      }
    }
    return top;
  }
}

const before = (a: Candidate, b: Candidate): boolean => a.priority > b.priority || (a.priority === b.priority && a.order < b.order);

export class LodSelector {
  /**
   * 選んだノードを重みの順に返す。crop はクロップの箱(null は無し)、
   * weights はデータセットの重み(null か載っていないデータセットは 1)、limits は段の上限と最小ノードサイズ。
   */
  select(
    view: LodCamera,
    trees: readonly LodTree[],
    budget: number,
    crop: OrientedBox | null = null,
    weights: ReadonlyMap<number, number> | null = null,
    limits: LodLimits = LOD_LIMITS_DEFAULT,
  ): LodSelection[] {
    const { camera, height } = view;
    camera.updateMatrixWorld();
    const frustum = new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const eye = camera.getWorldPosition(new Vector3());
    const ortho = camera instanceof OrthographicCamera;
    // パースペクティブは H / 2 / tan(θ / 2)(距離で割る)、オルソは 1 ÷ 画面の 1 px の長さ(距離で割らない)。
    const scale = ortho ? height / ((camera.top - camera.bottom) / camera.zoom) : height / 2 / Math.tan((camera.fov * Math.PI) / 360);

    let order = 0;
    // データセット座標のカメラの位置は木ごとに 1 回だけ求め、ノードごとには three のオブジェクトを作らない(上限が大きいと候補が多いため)。
    const localEyes = new Map<LodTree, Vector3>();
    for (const tree of trees) localEyes.set(tree, eye.clone().applyMatrix4(tree.matrix.clone().invert()));
    const sphere = new Sphere();
    const evaluate = (tree: LodTree, name: string, box: PlainBox): Candidate => {
      const local = localEyes.get(tree)!;
      const [x0, y0, z0] = box.min;
      const [x1, y1, z1] = box.max;
      const radius = Math.hypot(x1 - x0, y1 - y0, z1 - z0) / 2;
      const inside = !ortho && local.x >= x0 && local.x <= x1 && local.y >= y0 && local.y <= y1 && local.z >= z0 && local.z <= z1;
      sphere.center.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2).applyMatrix4(tree.matrix);
      sphere.radius = radius;
      const d = Math.max(sphere.center.distanceTo(eye), 1e-9);
      const pixels = inside ? Infinity : ortho ? radius * scale : (radius / d) * scale;
      const weight = weights?.get(tree.dataset) ?? 1;
      const priority = inside ? Infinity : (ortho ? pixels : pixels + 1 / d) * weight;
      return { tree, name, box, priority, pixels, inFrustum: inside || frustum.intersectsSphere(sphere), order: order++ };
    };

    const heap = new CandidateHeap();
    for (const tree of trees) if (tree.nodes.has('r')) heap.push(evaluate(tree, 'r', tree.rootBox));
    const selected: LodSelection[] = [];
    let total = 0;
    while (heap.size > 0) {
      const c = heap.pop();
      // 候補に入れるのは nodes にある名前だけ(根も子も has で確かめてから足す)なので、点数は必ずある。
      const points = c.tree.nodes.get(c.name) as number;
      // 上限の判定は段・視野より先(§5.47)。段はノード名の長さ − 1(r が 0)。
      if (total + points > budget) break;
      if (c.name.length - 1 > limits.maxDepth) continue;
      if (!c.inFrustum) continue;
      if (crop !== null && !boxesIntersect(nodeOriented(c.box, c.tree.matrix), crop)) continue;
      total += points;
      selected.push({ dataset: c.tree.dataset, name: c.name, points, priority: c.priority });
      for (let i = 0; i < 8; i++) {
        const child = c.name + String(i);
        if (!c.tree.nodes.has(child)) continue;
        const next = evaluate(c.tree, child, childBox(c.box, i));
        if (next.pixels >= limits.minNodePixels) heap.push(next);
      }
    }
    return selected;
  }
}
