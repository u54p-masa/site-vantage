// 点群の LOD(詳細設計 §1.5)。IVION(Potree 2.0 系)にそろえ、重み「画面上の半径 + 1 ÷ 距離」の大きい順に取り出し、
// カメラがノードの箱の中にあれば最優先にする(機能設計 §4.6)。視野の外の箱は選ばず、足すと上限を超えるノードを取り出したらそこで選ぶのをやめる。
// 根は必ず候補にし、子は画面上の半径が最小ノードサイズ(既定 50 px)に満たなければ候補にしない。段の上限は既定 8(表示クオリティで替わる。詳細設計 §47.4)。上限の判定は段・視野の判定より先に行う。
// クロップ中は、サイト座標のノードの有向の箱がクロップの箱と交わらないノードを選ばず、proxy でも読まず、子も探さない(詳細設計 §10.6)。カメラごとに箱を持てる(§58.15)。
// 天井を除いている間は、サイト座標のノードの最も低い点が天井の高さより上のノードを同じく扱う(詳細設計 §12.6)。
import { Frustum, Matrix4, OrthographicCamera, Sphere, Vector3, type PerspectiveCamera } from 'three';
import type { AffineMatrix12 } from '../../shared/bridge-api.ts';
import { childBox, type Box3 as PlainBox } from '../../shared/node-box.ts';
import { MAX_NODE_DEPTH, MIN_NODE_PIXELS } from './constants.ts';
import { boxesIntersect, nodeOriented, type OrientedBox } from './crop-box.ts';
import type { LodNode } from './node-tree.ts';
import { nodeLowestZ } from './ceiling.ts';


/** 段の上限と、子を候補に入れる画面上の半径の下限(詳細設計 §47.4)。 */
export interface LodLimits {
  /** 描く段の上限(根が 0)。 */
  readonly maxDepth: number;
  /** 子を候補に入れる画面上の半径の下限(px)。 */
  readonly minNodePixels: number;
  /** 範囲(透視で、外接球の最も近い所がこの距離より遠いノードを選ばない。省けば切らない。詳細設計 §47.6)。 */
  readonly maxDistance?: number;
}
export const LOD_LIMITS_DEFAULT: LodLimits = { maxDepth: MAX_NODE_DEPTH, minNodePixels: MIN_NODE_PIXELS };

export interface LodTree {
  /** データセットの鍵。 */
  readonly dataset: number;
  /** データセット座標 → サイト座標の行列。 */
  readonly matrix: Matrix4;
  /** 根の箱(データセット座標)。 */
  readonly rootBox: PlainBox;
  /** ノードの名前 → 点数と proxy か。 */
  readonly nodes: ReadonlyMap<string, LodNode>;
}

export interface LodSelection {
  readonly dataset: number;
  readonly name: string;
  readonly points: number;
  /** 重み(カメラが中にあれば Infinity)。 */
  readonly priority: number;
}

/** 選択の結果。proxy は点数に数えず分けて返す(木が広がったら選び直す。詳細設計 §5.5)。 */
export interface LodResult {
  readonly selected: LodSelection[];
  readonly proxies: { readonly dataset: number; readonly name: string }[];
}

export interface LodCamera {
  /** 平行投影(平面図)では画面上の半径を外接球の半径 ÷ 1 px の長さで求め、距離の項は使わない(機能設計 §10.4.3)。 */
  readonly camera: PerspectiveCamera | OrthographicCamera;
  /** 画面の高さ(px)。 */
  readonly height: number;
  /** このカメラのクロップの有向の箱(null は切り取らない、省けば select の crop の引数を使う。詳細設計 §58.15)。 */
  readonly crop?: OrientedBox | null;
  /** このカメラの段の上限・最小ノードサイズ・範囲(省けば select の limits の引数を使う。ペインごとの表示設定。詳細設計 §47.6)。 */
  readonly limits?: LodLimits;
  /** このカメラの点の数の上限(省けば select の budget の引数。複数のカメラのどれかが持てば、カメラごとに選んで和を取る。詳細設計 §47.6)。 */
  readonly budget?: number;
}

interface Candidate {
  readonly tree: LodTree;
  readonly name: string;
  readonly box: PlainBox;
  readonly priority: number;
  /** 画面上の半径(px。カメラが中にあれば Infinity)。 */
  readonly pixels: number;
  readonly inFrustum: boolean;
  /** 子を候補に入れてよいか(どれかのカメラで画面上の半径が最小ノードサイズ以上)。 */
  readonly push: boolean;
  /** カメラごとの視野に入るか(カメラごとにクロップの箱が違うときだけ持つ。それ以外は null)。 */
  readonly seen: readonly boolean[] | null;
  /** 候補に入れた順(同じ重みはこの順に取り出す)。 */
  readonly order: number;
}

/** カメラごとに 1 回だけ求める量。 */
interface CameraEye {
  readonly frustum: Frustum;
  readonly eye: Vector3;
  readonly ortho: boolean;
  readonly scale: number;
  /** このカメラのクロップの有向の箱(null は切り取らない)。 */
  readonly crop: OrientedBox | null;
  /** 木ごとのデータセット座標のカメラの位置。 */
  readonly localEyes: ReadonlyMap<LodTree, Vector3>;
  /** このカメラの段の上限・最小ノードサイズ・範囲。 */
  readonly limits: LodLimits;
}

const before = (a: Candidate, b: Candidate): boolean => a.priority > b.priority || (a.priority === b.priority && a.order < b.order);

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

/** three の行列(列優先)から行優先の 12 項目へ。 */
function affine12(m: Matrix4): AffineMatrix12 {
  const e = m.elements;
  return [e[0]!, e[4]!, e[8]!, e[12]!, e[1]!, e[5]!, e[9]!, e[13]!, e[2]!, e[6]!, e[10]!, e[14]!];
}

/** カメラごとに箱が違うとき: どれかのカメラで視野に入り、かつそのカメラの箱が null か箱と交わるか。ノードの有向の箱は要るときに 1 回だけ求める。 */
/** カメラごとに選んだ結果の和(同じノードは重みの大きい方。重みの大きい順)。 */
function mergeResults(results: readonly LodResult[]): LodResult {
  const selected = new Map<string, LodSelection>();
  const proxies = new Map<string, { dataset: number; name: string }>();
  for (const r of results) {
    for (const s of r.selected) {
      const k = `${s.dataset}/${s.name}`;
      const cur = selected.get(k);
      if (cur === undefined || s.priority > cur.priority) selected.set(k, s);
    }
    for (const p of r.proxies) proxies.set(`${p.dataset}/${p.name}`, p);
  }
  return { selected: [...selected.values()].sort((a, b) => (a.priority === b.priority ? 0 : a.priority < b.priority ? 1 : -1)), proxies: [...proxies.values()] };
}

function acceptedByAny(c: Candidate, eyes: readonly CameraEye[], matrix: AffineMatrix12): boolean {
  let oriented: OrientedBox | null = null;
  for (let i = 0; i < eyes.length; i++) {
    if (!c.seen![i]) continue;
    const box = eyes[i]!.crop;
    if (box === null) return true;
    oriented ??= nodeOriented(c.box, matrix);
    if (boxesIntersect(oriented, box)) return true;
  }
  return false;
}

export class LodSelector {
  /**
   * 選んだノードと当たった proxy を重みの順に返す。view は 1 つのカメラか複数のカメラの並び(複数なら和で選ぶ。重みと画面上の半径は最大、視野はどれかで真。詳細設計 §58.10)。
   * crop はクロップの有向の箱(サイト座標。クロップ中でなければ省く)、ceiling は天井の高さ(除いていなければ省く)、limits は段の上限と最小ノードサイズ(範囲は透視のカメラごとに当てる)。
   */
  select(view: LodCamera | readonly LodCamera[], trees: readonly LodTree[], budget: number, crop: OrientedBox | null = null, ceiling: number | null = null, limits: LodLimits = LOD_LIMITS_DEFAULT): LodResult {
    const views: readonly LodCamera[] = Array.isArray(view) ? view : [view as LodCamera];
    // カメラごとの上限(ペインごとの表示設定。詳細設計 §47.6): 複数のカメラのどれかが自分の上限を持てば、カメラごとに自分の上限で選んで和を取る。1 つなら自分の上限で選ぶ。
    if (views.length > 1 && views.some((v) => v.budget !== undefined)) return mergeResults(views.map((v) => this.select([v], trees, v.budget ?? budget, crop, ceiling, limits)));
    if (views.length === 1 && views[0]!.budget !== undefined) budget = views[0]!.budget;
    // カメラごとの視野・位置・投影の倍率・データセット座標の位置は 1 回だけ求め、ノードごとには three のオブジェクトを作らない(上限が大きいと候補が多いため)。
    const eyes: CameraEye[] = views.map(({ camera, height, crop: own, limits: ownLimits }) => {
      camera.updateMatrixWorld();
      const frustum = new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      const eye = camera.getWorldPosition(new Vector3());
      const ortho = camera instanceof OrthographicCamera;
      // 投影の倍率: 透視は H / 2 / tan(θ / 2)(距離で割る)、平行投影は 1 m の px(画面の高さ ÷ 見える高さ)。
      const scale = ortho ? height / ((camera.top - camera.bottom) / camera.zoom) : height / 2 / Math.tan(((camera as PerspectiveCamera).fov * Math.PI) / 360);
      const localEyes = new Map<LodTree, Vector3>();
      for (const tree of trees) localEyes.set(tree, eye.clone().applyMatrix4(tree.matrix.clone().invert()));
      return { frustum, eye, ortho, scale, crop: own === undefined ? crop : own, localEyes, limits: ownLimits ?? limits };
    });
    // どのカメラも同じ箱なら 1 つの箱で判定する(1 つのカメラで crop を省いたときは従来どおり)。違えばカメラごとに「視野に入りかつ箱と交わる」を見る(§58.15)。
    const shared = eyes.every((e) => e.crop === eyes[0]!.crop);
    const sharedCrop = eyes.length === 0 ? crop : eyes[0]!.crop;

    let order = 0;
    const matrices = new Map<LodTree, AffineMatrix12>();
    if (ceiling !== null || eyes.some((e) => e.crop !== null) || (eyes.length === 0 && crop !== null)) for (const tree of trees) matrices.set(tree, affine12(tree.matrix));
    const sphere = new Sphere();
    const evaluate = (tree: LodTree, name: string, box: PlainBox): Candidate => {
      const [x0, y0, z0] = box.min;
      const [x1, y1, z1] = box.max;
      const radius = Math.hypot(x1 - x0, y1 - y0, z1 - z0) / 2;
      sphere.center.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2).applyMatrix4(tree.matrix);
      sphere.radius = radius;
      // カメラが無ければどれにも見えない(選ばない)。
      let priority = -Infinity;
      let pixels = -Infinity;
      let inFrustum = false;
      let push = false;
      const depth = name.length - 1;
      const seen: boolean[] | null = shared ? null : [];
      for (const e of eyes) {
        const local = e.localEyes.get(tree)!;
        const d = Math.max(sphere.center.distanceTo(e.eye), 1e-9);
        const inside = !e.ortho && local.x >= x0 && local.x <= x1 && local.y >= y0 && local.y <= y1 && local.z >= z0 && local.z <= z1;
        const px = inside ? Infinity : e.ortho ? radius * e.scale : (radius / d) * e.scale;
        const pr = inside ? Infinity : e.ortho ? px : px + 1 / d;
        // 範囲・段の上限・最小ノードサイズはカメラごと(ペインごとの表示設定。詳細設計 §47.6)。どれかのカメラが見れば候補に残る。
        const lim = e.limits;
        const inRange = e.ortho || lim.maxDistance === undefined || d - radius <= lim.maxDistance;
        const depthOk = depth <= lim.maxDepth;
        if (px > pixels) pixels = px;
        if (pr > priority) priority = pr;
        if (px >= lim.minNodePixels) push = true;
        const v = depthOk && (inside || (inRange && e.frustum.intersectsSphere(sphere)));
        if (seen !== null) {
          seen.push(v);
          if (v) inFrustum = true;
        } else if (!inFrustum) inFrustum = v;
      }
      return { tree, name, box, priority, pixels, inFrustum, push, seen, order: order++ };
    };

    const heap = new CandidateHeap();
    for (const tree of trees) if (tree.nodes.has('r')) heap.push(evaluate(tree, 'r', tree.rootBox));
    const selected: LodSelection[] = [];
    const proxies: { dataset: number; name: string }[] = [];
    let total = 0;
    while (heap.size > 0) {
      const c = heap.pop();
      // 候補に入れるのは nodes にある名前だけ(根も子も has で確かめてから足す)なので、必ずある。
      const node = c.tree.nodes.get(c.name) as LodNode;
      const points = node.points;
      if (total + points > budget) break;
      // 段の上限はカメラごとに evaluate で見た(上限を超えた段はどのカメラにも見えない扱い)。
      if (!c.inFrustum) continue;
      if (c.seen === null) {
        if (sharedCrop !== null && !boxesIntersect(nodeOriented(c.box, matrices.get(c.tree)!), sharedCrop)) continue;
      } else if (!acceptedByAny(c, eyes, matrices.get(c.tree)!)) continue;
      // 等しいノードは選ぶ(最も低い点が天井より上のときだけ外す)。
      if (ceiling !== null && nodeLowestZ(c.box, matrices.get(c.tree)!) > ceiling) continue;
      if (node.proxy) {
        proxies.push({ dataset: c.tree.dataset, name: c.name });
        continue;
      }
      total += points;
      selected.push({ dataset: c.tree.dataset, name: c.name, points, priority: c.priority });
      for (let i = 0; i < 8; i++) {
        const child = c.name + String(i);
        if (!c.tree.nodes.has(child)) continue;
        const next = evaluate(c.tree, child, childBox(c.box, i));
        if (next.push) heap.push(next);
      }
    }
    return { selected, proxies };
  }
}
