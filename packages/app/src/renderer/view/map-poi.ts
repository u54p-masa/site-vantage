// 2D フロアマップの POI の印(詳細設計 §41.2、機能設計 §41)。出している階の絞り込み・画面への置き方と重なりの順・当たりの純関数。canvas を知らない。
// 印は IVION の Web のビューワの 2D の表示と同じく、拡大率に依らず画面の上で一辺 32 px の四角で、重なる印を間引かずに全部描く(2026-11-05 に間引く形から改めた)。
import type { FloorView } from '../../shared/bridge-api.ts';
import type { Vec3 } from '../../shared/node-box.ts';
import { POI_MARKER_PX } from './constants.ts';
import { floorIndexOf } from './floor-map-geom.ts';

/** 地図に描く POI(PoiService.shownPois の行)。 */
export interface MapPoiSource {
  readonly id: number;
  readonly location: Vec3;
  readonly importance: number;
  readonly iconId: number | null;
}

/** 画面の印の一辺(px。3D 表示の POI_MARKER_PX と同じ)。 */
export const MAP_POI_PX = POI_MARKER_PX;

/** 出している階の POI(shown が null なら全部)。階は floorIndexOf(floors, location[2])。 */
export function floorPois<T extends { readonly location: Vec3 }>(pois: readonly T[], floors: readonly FloorView[], shown: number | null): T[] {
  return shown === null ? [...pois] : pois.filter((p) => floorIndexOf(floors, p.location[2]) === shown);
}

export interface MapPoiPlaced {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly iconId: number | null;
}

/**
 * 画面の位置へ置き、canvas(w × h)に四角が掛からない印を除き、上に描く順(選んでいる POI → importance の降順 → id の昇順)の逆に並べて返す
 * (描く順。最後が最も上)。重なる印は間引かない(IVION の Web のビューワと同じ。機能設計 §41.3)。
 */
export function layoutMapPois(
  pois: readonly MapPoiSource[],
  toScreen: (x: number, y: number) => readonly [number, number],
  w: number,
  h: number,
  selectedId: number | null,
  size: number = MAP_POI_PX,
): MapPoiPlaced[] {
  const half = size / 2;
  const onScreen: (MapPoiPlaced & { readonly importance: number })[] = [];
  for (const p of pois) {
    const [x, y] = toScreen(p.location[0], p.location[1]);
    if (x < -half || y < -half || x > w + half || y > h + half) continue;
    onScreen.push({ id: p.id, x, y, iconId: p.iconId, importance: p.importance });
  }
  onScreen.sort((a, b) => (b.id === selectedId ? 1 : 0) - (a.id === selectedId ? 1 : 0) || b.importance - a.importance || a.id - b.id);
  return onScreen.reverse().map(({ id, x, y, iconId }) => ({ id, x, y, iconId }));
}

/** (x, y) を一辺 size の四角に含む印のうち、最も上(drawn の後ろ)のもの。無ければ null。 */
export function hitMapPoi(drawn: readonly { readonly id: number; readonly x: number; readonly y: number }[], x: number, y: number, size: number = MAP_POI_PX): number | null {
  const half = size / 2;
  for (let i = drawn.length - 1; i >= 0; i--) {
    const p = drawn[i]!;
    if (Math.abs(x - p.x) <= half && Math.abs(y - p.y) <= half) return p.id;
  }
  return null;
}
