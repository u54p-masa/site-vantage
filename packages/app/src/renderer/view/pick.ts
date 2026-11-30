// 点を拾う(詳細設計 §13.5、3D モデルのメッシュは §14.6.3、平行投影は §53.7、描画で描かない点を拾わないのは §12.12.3、重なりの整理の負けの点を拾わないのは §74.4.4)。拾える形状を Pickable の口にまとめ、点群は描いているノードの点を CPU で画面へ写して、カーソルの半径の中で最も手前の点を選ぶ。
// 行列はノードごとに倍精度で合成してから点を写す(サイト座標が原点から遠くても画面の位置の誤差を px の桁に入れない)。three と DOM を持たない。
import type { Box3, Vec3 } from '../../shared/node-box.ts';
import { OVERLAP_MARK } from '../../shared/overlap-grid.ts';
import { normalMatrix } from './dollhouse-cull.ts';
import type { HideShape } from './hide-volume.ts';
import { type DrawState, NO_HIDE, hideViewOf, hidesNothing, isPointHidden, siteNormal } from './pick-hidden.ts';

/** カーソルの半径(CSS の px)。 */
export const PICK_RADIUS_PX = 6;
/** 円錐の判定で半径に掛ける余裕(BE と同じ)。 */
const CONE_MARGIN = 1.5;

/** 当たりの出所: 点群・メッシュ(3D モデル・部材)・パノラマの奥行きの画像(パノラマの表示の右クリック。詳細設計 §21.4.18)。 */
export type PickSource = 'cloud' | 'mesh' | 'pano';

/** 4×4 の行列(three と同じ列優先の 16 項目、倍精度)。 */
export type Matrix16 = ArrayLike<number>;

export interface PickQuery {
  /** カーソル(描く面の左上からの CSS の px)。 */
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  /** 描く面の大きさ(CSS の px)。 */
  readonly width: number;
  readonly height: number;
  /** 射影 × ビュー。 */
  readonly viewProjection: Matrix16;
  /** 近平面(m)。 */
  readonly near: number;
  /** カーソルの光線(サイト座標)。direction は単位ベクトル。 */
  readonly ray: { readonly origin: Vec3; readonly direction: Vec3 };
  /** 縦の焦点距離(px)= 高さ ÷ 2 ÷ tan(縦の画角 ÷ 2)。 */
  readonly focalPx: number;
  /** 点を受けるか(クロップの外を落とす口。サイト座標)。 */
  readonly accept?: (p: Vec3) => boolean;
  /** 平行投影(在れば光線は視線に平行で、起点は描くカメラの面。metersPerPx は画面の 1 px の長さ m。詳細設計 §53.7)。 */
  readonly ortho?: { readonly metersPerPx: number };
}

/** 当たりの奥行き: 平行投影は光線の起点からの視線の向きの距離、透視は viewProjection の同次座標の w(詳細設計 §53.7)。 */
export function pickDepth(query: Pick<PickQuery, 'viewProjection' | 'ray' | 'ortho'>, p: Vec3): number {
  if (query.ortho !== undefined) {
    const o = query.ray.origin;
    const d = query.ray.direction;
    return (p[0] - o[0]) * d[0] + (p[1] - o[1]) * d[1] + (p[2] - o[2]) * d[2];
  }
  const m = query.viewProjection;
  return m[3]! * p[0] + m[7]! * p[1] + m[11]! * p[2] + m[15]!;
}

/** 球が直線 origin + t·direction(direction は単位)から within 以内に入り得るか(平行投影のノードの絞り込み)。 */
export function sphereNearLine(center: Vec3, radius: number, origin: Vec3, direction: Vec3, within: number): boolean {
  const v: Vec3 = [center[0] - origin[0], center[1] - origin[1], center[2] - origin[2]];
  const t = v[0] * direction[0] + v[1] * direction[1] + v[2] * direction[2];
  const d2 = v[0] * v[0] + v[1] * v[1] + v[2] * v[2] - t * t;
  const r = radius + within;
  return d2 <= r * r;
}

export interface PickHit {
  /** サイト座標(倍精度)。 */
  readonly point: Vec3;
  /** 視線の向きの奥行き(m)。 */
  readonly depth: number;
  readonly source: PickSource;
  /** 面の法線(サイト座標の単位ベクトル、カメラの側を向く)。メッシュの当たりだけが持つ(詳細設計 §14.6.3)。 */
  readonly normal?: Vec3;
}

export interface Pickable {
  pick(query: PickQuery): PickHit | null;
}

/** 描いているノード 1 つ(詳細設計 §13.5.2)。配列は参照で、読む側は書かない。 */
export interface DrawnNode {
  /** site_transform(S、列優先の 16 項目)。 */
  readonly transform: Matrix16;
  /** ノードの箱の最小の角(データセット座標、倍精度)。 */
  readonly min: Vec3;
  /** ノードの箱(データセット座標)。 */
  readonly box: Box3;
  /** 点の数と、ノード基準の位置(Float32、3 項目ずつ)と色(8 ビット、3 項目ずつ)。 */
  readonly count: number;
  readonly positions: Float32Array;
  readonly colors: ArrayLike<number>;
  /** 点の法線(Int8 × 127、3 項目ずつ。データセット座標の向き)。無ければ null か省く(ドールハウスの判定を当てない。§12.12.3)。 */
  readonly normals?: Int8Array | null;
  /** 重なりの整理の点の印(1 点 1 バイト。OVERLAP_MARK)。入で印のあるノードだけが持ち、負けの点は拾わない(詳細設計 §74.4.4)。 */
  readonly drops?: Uint8Array | null;
}

/** 全部の当たりのうち奥行きが最小のもの。同じ奥行きなら列の先。 */
export function pickNearest(pickables: readonly Pickable[], query: PickQuery): PickHit | null {
  let best: PickHit | null = null;
  for (const p of pickables) {
    const hit = p.pick(query);
    if (hit !== null && (best === null || hit.depth < best.depth)) best = hit;
  }
  return best;
}

/** a × b(列優先の 4×4)。 */
export function multiply(a: Matrix16, b: Matrix16): number[] {
  const out = new Array<number>(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] = a[r]! * b[c * 4]! + a[4 + r]! * b[c * 4 + 1]! + a[8 + r]! * b[c * 4 + 2]! + a[12 + r]! * b[c * 4 + 3]!;
    }
  }
  return out;
}

/** 平行移動の行列。 */
export function translation(v: Vec3): number[] {
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, v[0], v[1], v[2], 1];
}

/** アフィンの行列で点を写す。 */
export function transformPoint(m: Matrix16, p: Vec3): Vec3 {
  return [m[0]! * p[0] + m[4]! * p[1] + m[8]! * p[2] + m[12]!, m[1]! * p[0] + m[5]! * p[1] + m[9]! * p[2] + m[13]!, m[2]! * p[0] + m[6]! * p[1] + m[10]! * p[2] + m[14]!];
}

/** ノードの箱のサイト座標の外接球(中心は S で移した箱の中心、半径は半分の対角 × S の列の長さの最大)。 */
export function nodeSphere(node: Pick<DrawnNode, 'transform' | 'box'>): { readonly center: Vec3; readonly radius: number } {
  const { min, max } = node.box;
  const s = node.transform;
  const center = transformPoint(s, [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2]);
  const half = Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / 2;
  const col = Math.max(Math.hypot(s[0]!, s[1]!, s[2]!), Math.hypot(s[4]!, s[5]!, s[6]!), Math.hypot(s[8]!, s[9]!, s[10]!));
  return { center, radius: half * col };
}

/** 球が光線を軸・半角 halfAngle の円錐に入り得るか。 */
export function sphereInCone(center: Vec3, radius: number, origin: Vec3, direction: Vec3, halfAngle: number): boolean {
  const v: Vec3 = [center[0] - origin[0], center[1] - origin[1], center[2] - origin[2]];
  const len = Math.hypot(v[0], v[1], v[2]);
  if (len <= radius) return true;
  const cos = Math.max(-1, Math.min(1, (v[0] * direction[0] + v[1] * direction[1] + v[2] * direction[2]) / len));
  return Math.acos(cos) <= halfAngle + Math.asin(Math.min(1, radius / len));
}

/** ノードの点 i が描画で描かない点か(判定が要らなければ常に偽を返す関数)。法線の逆転置はノードごとに 1 回だけ求める(詳細設計 §12.12.3)。 */
function hiddenTest(node: DrawnNode, query: PickQuery, state: DrawState): ((i: number, site: Vec3, depth: number) => boolean) | null {
  const view = hideViewOf(query, state);
  if (hidesNothing(view)) return null;
  const ns = view.dollhouse ? (node.normals ?? null) : null;
  const rotate = ns === null ? null : normalMatrix(node.transform);
  return (i, site, depth) => isPointHidden(site, ns === null ? null : siteNormal(ns, i, rotate!), depth, view);
}

/** 点群のピック(詳細設計 §13.5.3。平行投影は §53.7)。state はシェーダと同じ条件で描かない点を外す描画の状態(§12.12.3。省けば外さない)。 */
export function pickCloudPoint(nodes: readonly DrawnNode[], query: PickQuery, state: DrawState = NO_HIDE): PickHit | null {
  if (query.ortho !== undefined) return pickCloudPointOrtho(nodes, query, query.ortho.metersPerPx, state);
  const halfAngle = Math.atan((query.radius * CONE_MARGIN) / Math.max(query.focalPx, 1e-9));
  // 半径ちょうどの点を行列の丸めで落とさないよう、10⁻⁹ の比だけ許す。
  const r2 = query.radius * query.radius * (1 + 1e-9);
  const hw = query.width / 2;
  const hh = query.height / 2;
  let bestDepth = Infinity;
  let best: Vec3 | null = null;
  for (const node of nodes) {
    const sphere = nodeSphere(node);
    if (!sphereInCone(sphere.center, sphere.radius, query.ray.origin, query.ray.direction, halfAngle)) continue;
    const st = multiply(node.transform, translation(node.min));
    const m = multiply(query.viewProjection, st);
    const p = node.positions;
    const hidden = hiddenTest(node, query, state);
    const drops = node.drops ?? null;
    for (let i = 0, o = 0; i < node.count; i++, o += 3) {
      if (drops !== null && drops[i] === OVERLAP_MARK.drop) continue;
      const lx = p[o]!;
      const ly = p[o + 1]!;
      const lz = p[o + 2]!;
      const w = m[3]! * lx + m[7]! * ly + m[11]! * lz + m[15]!;
      if (w < query.near || w >= bestDepth) continue;
      const sx = ((m[0]! * lx + m[4]! * ly + m[8]! * lz + m[12]!) / w + 1) * hw;
      const sy = (1 - (m[1]! * lx + m[5]! * ly + m[9]! * lz + m[13]!) / w) * hh;
      const dx = sx - query.x;
      const dy = sy - query.y;
      if (dx * dx + dy * dy > r2) continue;
      const site = transformPoint(node.transform, [node.min[0] + lx, node.min[1] + ly, node.min[2] + lz]);
      if (hidden !== null && hidden(i, site, w)) continue;
      if (query.accept !== undefined && !query.accept(site)) continue;
      bestDepth = w;
      best = site;
    }
  }
  return best === null ? null : { point: best, depth: bestDepth, source: 'cloud' };
}

/** 平行投影の点群のピック: 光線の直線の近くのノードだけを見て、画面の半径の内側の点のうち pickDepth の最も小さい点(w は 1 なので奥行きに使わない)。 */
function pickCloudPointOrtho(nodes: readonly DrawnNode[], query: PickQuery, metersPerPx: number, state: DrawState): PickHit | null {
  const within = query.radius * CONE_MARGIN * metersPerPx;
  const r2 = query.radius * query.radius * (1 + 1e-9);
  const hw = query.width / 2;
  const hh = query.height / 2;
  let bestDepth = Infinity;
  let best: Vec3 | null = null;
  for (const node of nodes) {
    const sphere = nodeSphere(node);
    if (!sphereNearLine(sphere.center, sphere.radius, query.ray.origin, query.ray.direction, within)) continue;
    const st = multiply(node.transform, translation(node.min));
    const m = multiply(query.viewProjection, st);
    const p = node.positions;
    const hidden = hiddenTest(node, query, state);
    const drops = node.drops ?? null;
    for (let i = 0, o = 0; i < node.count; i++, o += 3) {
      if (drops !== null && drops[i] === OVERLAP_MARK.drop) continue;
      const lx = p[o]!;
      const ly = p[o + 1]!;
      const lz = p[o + 2]!;
      const w = m[3]! * lx + m[7]! * ly + m[11]! * lz + m[15]!;
      if (w < query.near) continue;
      const sx = ((m[0]! * lx + m[4]! * ly + m[8]! * lz + m[12]!) / w + 1) * hw;
      const sy = (1 - (m[1]! * lx + m[5]! * ly + m[9]! * lz + m[13]!) / w) * hh;
      const dx = sx - query.x;
      const dy = sy - query.y;
      if (dx * dx + dy * dy > r2) continue;
      const site = transformPoint(node.transform, [node.min[0] + lx, node.min[1] + ly, node.min[2] + lz]);
      const depth = pickDepth(query, site);
      if (depth >= bestDepth || (hidden !== null && hidden(i, site, depth)) || (query.accept !== undefined && !query.accept(site))) continue;
      bestDepth = depth;
      best = site;
    }
  }
  return best === null ? null : { point: best, depth: bestDepth, source: 'cloud' };
}

/** CloudView の描いているノードから作る点群の Pickable。拾う時点のスペースクリア・ドールハウス・範囲の状態で描かない点を外す(詳細設計 §12.12.3・§62.6。持たない view は外さない)。 */
export function cloudPickable(view: { drawnNodes(): readonly DrawnNode[]; readonly dollhouse?: boolean; readonly rangeFar?: number | null; readonly hideShapes?: readonly HideShape[] }): Pickable {
  return { pick: (query) => pickCloudPoint(view.drawnNodes(), query, { dollhouse: view.dollhouse ?? false, rangeFar: view.rangeFar ?? null, volumes: view.hideShapes ?? [] }) };
}
