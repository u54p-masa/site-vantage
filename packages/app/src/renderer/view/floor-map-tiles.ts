// カラーの地図のタイルの置き方・段の選び方・描くタイル・代わりの描き方・範囲(詳細設計 §21.4.9、機能設計 §20.5.5)。純関数。
// bundle-editor の packages/bundle-editor-app/src/renderer/map/site-map-plan.ts(tilePlacement・chooseLevel・visibleTargets・drawPlan・treeBounds)を、
// IVION の tiled_maps の諸元(根の中心・根の一辺・タイルの px・z 軸まわりの向き)へ写す(写した部分を変えるときは BE の側と一緒に直す)。
import type { FloorView } from '../../shared/bridge-api.ts';
import type { QuadNode } from '../../shared/tiled-map.ts';
import type { TiledMapInfo } from '../../shared/viewer-api.ts';
import { type Affine2, applyAffine, composeAffine } from './floor-map-geom.ts';

/** 段 l のタイルの一辺(m) = sizeM / 2^l。 */
export function tileSide(info: Pick<TiledMapInfo, 'sizeM'>, level: number): number {
  return info.sizeM / 2 ** level;
}

/** 回す前のタイルの箱(左上の角と一辺。y は上が +)。 */
function tileBox(info: TiledMapInfo, node: QuadNode): { readonly x0: number; readonly y0: number; readonly side: number } {
  const side = tileSide(info, node.level);
  return { x0: info.center[0] - info.sizeM / 2 + node.col * side, y0: info.center[1] + info.sizeM / 2 - node.row * side, side };
}

/** 根の中心のまわりに angle だけ回す Affine2(+x から +y へ回る向きを正)。 */
function rotation(info: TiledMapInfo, angle: number): Affine2 {
  const [ox, oy] = info.center;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return [cos, sin, -sin, cos, ox - cos * ox + sin * oy, oy - sin * ox - cos * oy];
}

/** タイルの画素(左上が原点の u, v)→ サイト座標。画素の角を (左上の x + u·s / tilePx, 左上の y − v·s / tilePx) に置き、根の中心のまわりに yaw だけ回す。 */
export function tilePlacement(info: TiledMapInfo, node: QuadNode): Affine2 {
  const box = tileBox(info, node);
  const px = box.side / info.tilePx;
  return composeAffine(rotation(info, info.yaw), [px, 0, 0, -px, box.x0, box.y0]);
}

/** 画面の 1 px の長さ metersPerPx に合う段: sizeM / (tilePx × 2^l) ≤ metersPerPx となる最も浅い l、無ければ depth。 */
export function chooseTileLevel(info: TiledMapInfo, metersPerPx: number): number {
  for (let l = 0; l <= info.depth; l++) if (info.sizeM / (info.tilePx * 2 ** l) <= metersPerPx) return l;
  return info.depth;
}

/**
 * 描くタイル: 見えている範囲(画面の四隅のサイト座標を根の中心のまわりに −yaw だけ回した外接の矩形)に交わるノードを根から辿り、
 * 選んだ段に着いたノードと、選んだ段より浅いが子を持たないノードを返す(幅優先の順)。
 */
export function visibleTiles(info: TiledMapInfo, nodes: readonly QuadNode[], level: number, corners: readonly (readonly [number, number])[]): number[] {
  const back = rotation(info, -info.yaw);
  const pts = corners.map(([x, y]) => applyAffine(back, x, y));
  const minX = Math.min(...pts.map((p) => p[0]));
  const maxX = Math.max(...pts.map((p) => p[0]));
  const minY = Math.min(...pts.map((p) => p[1]));
  const maxY = Math.max(...pts.map((p) => p[1]));
  const out: number[] = [];
  const queue = nodes.length > 0 ? [0] : [];
  for (let i = 0; i < queue.length; i++) {
    const k = queue[i]!;
    const node = nodes[k]!;
    const box = tileBox(info, node);
    if (box.x0 > maxX || box.x0 + box.side < minX || box.y0 < minY || box.y0 - box.side > maxY) continue;
    if (node.level >= level || node.children.length === 0) out.push(k);
    else queue.push(...node.children);
  }
  return out;
}

/** 描き方の 1 つ: target の場所に、source の画像のうち左上 (u, v)・一辺 size(画像の幅に対する割合)の正方形を描く。 */
export interface TileDraw {
  readonly target: number;
  readonly source: number;
  readonly u: number;
  readonly v: number;
  readonly size: number;
}

/** 対象ごとに、自分の画像があればそれ、無ければ画像を持つ最も近い祖先の対応する部分(祖先の画像の 1 / 2^(段の差) の正方形)。どちらも無ければ描かない。 */
export function tileDrawPlan(nodes: readonly QuadNode[], targets: readonly number[], has: (node: number) => boolean): TileDraw[] {
  const out: TileDraw[] = [];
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

/** 葉のタイルの四隅の範囲(サイト座標)。ノードが無ければ null。 */
export function tiledBounds(info: TiledMapInfo, nodes: readonly QuadNode[]): { x0: number; y0: number; x1: number; y1: number } | null {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const node of nodes) {
    if (node.children.length > 0) continue;
    const m = tilePlacement(info, node);
    const p = info.tilePx;
    for (const [u, v] of [[0, 0], [p, 0], [0, p], [p, p]] as const) {
      const [x, y] = applyAffine(m, u, v);
      xs.push(x);
      ys.push(y);
    }
  }
  if (xs.length === 0) return null;
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

/** 出している階に当たるカラーの地図(floorId が FloorView.id と同じもの。無ければ null)。 */
export function tiledMapForFloor<T extends Pick<TiledMapInfo, 'floorId'>>(tiled: readonly T[], floor: Pick<FloorView, 'id'> | undefined): T | null {
  if (floor === undefined || floor.id === null) return null;
  return tiled.find((t) => t.floorId === floor.id) ?? null;
}
