// タイルごとの点の数の見積もり(詳細設計 §19.1.3・§19.5.2)。階層のノード(サイト座標の外接箱と点の数)の列から、各タイルの広げた範囲と芯の
// 見積もりを、ノードの点の数 × 交わりの体積の割合(boxFraction)の和で求める純関数。Angular と three を知らない。
import { boxFraction, type MeshBoxL, type MeshFrame } from '../../shared/mesh-box.ts';
import type { TileEstimate } from '../../shared/mesh-tiled-api.ts';
import type { Box3 } from '../../shared/node-box.ts';
import type { TileBox, TileFrame, TileGrid } from '../../shared/tile-grid.ts';

/** 見積もりに使うノード(サイト座標の外接箱と点の数)。 */
export interface EstimateNode {
  readonly siteBox: Box3;
  readonly points: number;
}

/** R の箱 → フレームの直方体(中心と半分の辺)。 */
export const tileBoxToL = (b: TileBox): MeshBoxL => ({
  center: [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2],
  half: [(b.max[0] - b.min[0]) / 2, (b.max[1] - b.min[1]) / 2, (b.max[2] - b.min[2]) / 2],
});

/** 範囲のフレーム → mesh-box のフレーム(o = c)。 */
export const meshFrameOf = (frame: TileFrame): MeshFrame => ({ origin: frame.center, yaw: frame.yaw });

/** 1 つの箱(R)の見積もり。 */
export function estimateIn(frame: TileFrame, box: TileBox, nodes: readonly EstimateNode[]): number {
  const f = meshFrameOf(frame);
  const l = tileBoxToL(box);
  let sum = 0;
  for (const n of nodes) sum += n.points * boxFraction(f, l, n.siteBox);
  return Math.round(sum);
}

/** 格子の行優先の順の、各タイルの広げた範囲と芯の見積もり。 */
export function estimateTiles(frame: TileFrame, grid: Pick<TileGrid, 'tiles'>, nodes: readonly EstimateNode[]): TileEstimate[] {
  return grid.tiles.map((t) => ({ range: estimateIn(frame, t.range, nodes), core: estimateIn(frame, t.core, nodes) }));
}
