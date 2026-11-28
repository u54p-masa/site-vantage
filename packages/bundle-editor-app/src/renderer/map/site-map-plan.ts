// サイト地図の純粋な判定(詳細設計 §2.9・§4.24、機能設計 §2.13.1)。タイルの置き方・段の選び方・描くタイル・祖先での代わり・範囲。
import type { QuadNode, SiteMapInfo } from '../../shared/site-map.ts';
import { applyAffine, multiplyAffine, type Affine, type MapBounds } from './map-model.ts';

/** 根のタイルの一辺 tile_size を 2^段 で割った、段 l のタイルの一辺(m)。 */
export function tileSide(info: Pick<SiteMapInfo, 'tileSize'>, level: number): number {
  return info.tileSize / 2 ** level;
}

/** 回す前のタイルの箱(左上の角と一辺。y は上が +)。 */
function tileBox(info: SiteMapInfo, node: QuadNode): { readonly x0: number; readonly y0: number; readonly side: number } {
  const side = tileSide(info, node.level);
  return { x0: info.offset[0] - info.tileSize / 2 + node.col * side, y0: info.offset[1] + info.tileSize / 2 - node.row * side, side };
}

/** offset のまわりに orientation だけ回す Affine(+x から +y へ回る向きを正)。 */
function rotation(info: SiteMapInfo, angle: number): Affine {
  const [ox, oy] = info.offset;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return { a: cos, b: sin, c: -sin, d: cos, e: ox - cos * ox + sin * oy, f: oy - sin * ox - cos * oy };
}

/**
 * タイルの画素 → サイト座標(§2.9)。画素 (u, v)(左上が原点)の角を (左上の x + u·s / tile_size_px, 左上の y − v·s / tile_size_px) に置き、
 * offset のまわりに orientation だけ回す。
 */
export function tilePlacement(info: SiteMapInfo, node: QuadNode): Affine {
  const box = tileBox(info, node);
  const px = box.side / info.tileSizePx;
  const local: Affine = { a: px, b: 0, c: 0, d: -px, e: box.x0, f: box.y0 };
  return multiplyAffine(rotation(info, info.orientation), local);
}

/**
 * 段の選び方: 地図の画面の 1 px(CSS の px)が表す長さ m = 1 / scale に対し、tile_size / (tile_size_px × 2^l) ≤ m となる最も浅い l、無ければ depth。
 */
export function chooseLevel(info: SiteMapInfo, scale: number): number {
  const m = 1 / scale;
  for (let l = 0; l <= info.depth; l++) if (info.tileSize / (info.tileSizePx * 2 ** l) <= m) return l;
  return info.depth;
}

/**
 * 描くタイル: 見えている範囲(画面の四隅のサイト座標を offset のまわりに −orientation だけ回した外接の矩形)に交わるノードを根から辿り、
 * 選んだ段に着いたノードと、選んだ段より浅いが子を持たないノードを返す(幅優先の順)。
 */
export function visibleTargets(info: SiteMapInfo, nodes: readonly QuadNode[], level: number, corners: readonly (readonly [number, number])[]): number[] {
  const back = rotation(info, -info.orientation);
  const pts = corners.map(([x, y]) => applyAffine(back, x, y));
  const minX = Math.min(...pts.map((p) => p[0]));
  const maxX = Math.max(...pts.map((p) => p[0]));
  const minY = Math.min(...pts.map((p) => p[1]));
  const maxY = Math.max(...pts.map((p) => p[1]));
  const out: number[] = [];
  const stack = nodes.length > 0 ? [0] : [];
  while (stack.length > 0) {
    const k = stack.shift()!;
    const node = nodes[k]!;
    const box = tileBox(info, node);
    if (box.x0 > maxX || box.x0 + box.side < minX || box.y0 < minY || box.y0 - box.side > maxY) continue;
    if (node.level >= level || node.children.length === 0) out.push(k);
    else stack.push(...node.children);
  }
  return out;
}

/** 描き方の 1 つ: target の場所に、source の画像のうち左上 (u, v)・一辺 size(画像の幅に対する割合)の正方形を描く。 */
export interface DrawItem {
  readonly target: number;
  readonly source: number;
  readonly u: number;
  readonly v: number;
  readonly size: number;
}

/**
 * 代わりの描き方: 対象ごとに、自分の画像があればそれを、無ければ画像を持つ最も近い祖先の対応する部分(祖先の画像の 1 / 2^(段の差) の正方形)を描く。
 * どちらも無ければ描かない。
 */
export function drawPlan(nodes: readonly QuadNode[], targets: readonly number[], has: (node: number) => boolean): DrawItem[] {
  const out: DrawItem[] = [];
  for (const target of targets) {
    const node = nodes[target]!;
    let source: number | null = target;
    while (source !== null && !has(source)) source = nodes[source]!.parent;
    if (source === null) continue;
    const anc = nodes[source]!;
    const n = 2 ** (node.level - anc.level);
    out.push({ target, source, u: (node.col - anc.col * n) / n, v: (node.row - anc.row * n) / n, size: 1 / n });
  }
  return out;
}

/** 範囲: 子を持たないノードのタイルの四隅の外接の矩形(サイト座標)。ノードが無ければ null。 */
export function treeBounds(info: SiteMapInfo, nodes: readonly QuadNode[]): MapBounds | null {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const node of nodes) {
    if (node.children.length > 0) continue;
    const m = tilePlacement(info, node);
    const p = info.tileSizePx;
    for (const [u, v] of [[0, 0], [p, 0], [0, p], [p, p]] as const) {
      const [x, y] = applyAffine(m, u, v);
      xs.push(x);
      ys.push(y);
    }
  }
  if (xs.length === 0) return null;
  return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) };
}

/** 見えている範囲の中心(サイト座標)からタイルの中心までの距離の近い順に並べる(要求の順)。 */
export function byDistance(info: SiteMapInfo, nodes: readonly QuadNode[], targets: readonly number[], center: readonly [number, number]): number[] {
  const dist = (k: number): number => {
    const m = tilePlacement(info, nodes[k]!);
    const [x, y] = applyAffine(m, info.tileSizePx / 2, info.tileSizePx / 2);
    return Math.hypot(x - center[0], y - center[1]);
  };
  return targets
    .map((k, i) => ({ k, d: dist(k), i }))
    .sort((a, b) => a.d - b.d || a.i - b.i)
    .map((x) => x.k);
}
