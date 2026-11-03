// タイルの地図の座標・当たり・矩形の選択の純関数(詳細設計 §19.5.5、機能設計 §18.8.4)。範囲の底面を、サイトの北(+Y)を上にして yaw で回した格子を
// 地図の枠に収める変換を作る。当たりは地図の点を R へ戻して tileAt で求め(main の見比べの対象と同じ式)、矩形の選択は 4 隅を R へ戻した四角形と
// 各芯の交わり(面積が正)で決める。1 辺が 12 px 未満のタイルには名前を描かない。canvas を知らない。
import type { Vec3 } from '../../../shared/node-box.ts';
import { tileAt, tileName, type GridTile, type TileBox, type TileGrid } from '../../../shared/tile-grid.ts';

/** 名前を描く最小の 1 辺(px)。 */
export const MAP_NAME_MIN_PX = 12;

export type MapPoint = readonly [number, number];

export interface TileMapTransform {
  /** 1 m あたりの px。 */
  readonly scale: number;
  /** 範囲の底面の中心の地図の位置(px)。 */
  readonly center: MapPoint;
  readonly yaw: number;
}

/** 範囲の底面(W・D)を yaw で回した外接の矩形が枠(width × height、余白 padding px)に収まる変換。 */
export function mapTransform(size: Vec3, yaw: number, width: number, height: number, padding = 0): TileMapTransform {
  const c = Math.abs(Math.cos(yaw));
  const s = Math.abs(Math.sin(yaw));
  const bw = size[0] * c + size[1] * s;
  const bh = size[0] * s + size[1] * c;
  const scale = Math.min((width - 2 * padding) / bw, (height - 2 * padding) / bh);
  return { scale, center: [width / 2, height / 2], yaw };
}

/** R の水平の点 → 地図の px(北が上なので y は下向きに反す)。 */
export function toMap(t: TileMapTransform, x: number, y: number): MapPoint {
  const c = Math.cos(t.yaw);
  const s = Math.sin(t.yaw);
  const sx = c * x - s * y;
  const sy = s * x + c * y;
  return [t.center[0] + t.scale * sx, t.center[1] - t.scale * sy];
}

/** 地図の px → R の水平の点。 */
export function fromMap(t: TileMapTransform, px: number, py: number): MapPoint {
  const sx = (px - t.center[0]) / t.scale;
  const sy = (t.center[1] - py) / t.scale;
  const c = Math.cos(t.yaw);
  const s = Math.sin(t.yaw);
  return [c * sx + s * sy, -s * sx + c * sy];
}

/** 芯の底面の 4 隅の地図の位置(反時計回り)。 */
export function tileOutline(t: TileMapTransform, core: TileBox): MapPoint[] {
  return [toMap(t, core.min[0], core.min[1]), toMap(t, core.max[0], core.min[1]), toMap(t, core.max[0], core.max[1]), toMap(t, core.min[0], core.max[1])];
}

/** そのタイルに名前を描くか(芯の短い辺が 12 px 以上)。 */
export function showTileName(t: TileMapTransform, core: TileBox): boolean {
  return Math.min(core.max[0] - core.min[0], core.max[1] - core.min[1]) * t.scale >= MAP_NAME_MIN_PX;
}

type Grid = Pick<TileGrid, 'size' | 'tileSize' | 'cols' | 'rows'>;

/** 地図の点の当たったタイルの名前。範囲の外なら null。 */
export function hitTile(t: TileMapTransform, grid: Grid, px: number, py: number): string | null {
  const [x, y] = fromMap(t, px, py);
  if (Math.abs(x) > grid.size[0] / 2 || Math.abs(y) > grid.size[1] / 2) return null;
  const at = tileAt(grid, x, y);
  return tileName(at.col, at.row);
}

/** 凸の多角形を軸にそろった矩形で切った面積(Sutherland–Hodgman)。 */
function clippedArea(poly: readonly MapPoint[], x0: number, y0: number, x1: number, y1: number): number {
  let pts: MapPoint[] = [...poly];
  const planes: readonly (readonly [0 | 1, 1 | -1, number])[] = [
    [0, 1, x0],
    [0, -1, x1],
    [1, 1, y0],
    [1, -1, y1],
  ];
  for (const [axis, dir, value] of planes) {
    const out: MapPoint[] = [];
    const inside = (p: MapPoint): boolean => (p[axis] - value) * dir >= 0;
    for (let i = 0; i < pts.length; i++) {
      const cur = pts[i]!;
      const prev = pts[(i + pts.length - 1) % pts.length]!;
      if (inside(cur) !== inside(prev)) {
        const k = (value - prev[axis]) / (cur[axis] - prev[axis]);
        out.push(axis === 0 ? [value, prev[1] + k * (cur[1] - prev[1])] : [prev[0] + k * (cur[0] - prev[0]), value]);
      }
      if (inside(cur)) out.push(cur);
    }
    pts = out;
  }
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!;
    const q = pts[(i + 1) % pts.length]!;
    a += p[0] * q[1] - q[0] * p[1];
  }
  return Math.abs(a / 2);
}

/** 地図の矩形(どの向きのドラッグでもよい)と交わる芯のタイルの名前(格子の行優先の順)。 */
export function rectTiles(t: TileMapTransform, grid: { readonly tiles: readonly Pick<GridTile, 'name' | 'core'>[] }, a: MapPoint, b: MapPoint): string[] {
  const x0 = Math.min(a[0], b[0]);
  const x1 = Math.max(a[0], b[0]);
  const y0 = Math.min(a[1], b[1]);
  const y1 = Math.max(a[1], b[1]);
  if (!(x1 > x0) || !(y1 > y0)) return [];
  const quad: MapPoint[] = [fromMap(t, x0, y0), fromMap(t, x1, y0), fromMap(t, x1, y1), fromMap(t, x0, y1)];
  return grid.tiles.filter((tile) => clippedArea(quad, tile.core.min[0], tile.core.min[1], tile.core.max[0], tile.core.max[1]) > 0).map((tile) => tile.name);
}
