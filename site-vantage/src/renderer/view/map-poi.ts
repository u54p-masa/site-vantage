// 2D フロアマップの POI の印(詳細設計 §41.2、機能設計 §41)。出している階の絞り込み・画面への置き方と間引きと重なりの順・当たりの純関数。canvas を知らない。
// 印は IVION の Web のビューワの 2D の表示と同じく、拡大率に依らず画面の上で一辺 32 px の四角。重なる印はパノラマの印(map-marker.ts)と同じ比で間引く。
import type { FloorView } from '../../shared/bridge-api.ts';
import type { Vec3 } from '../../shared/node-box.ts';
import { POI_MARKER_PX } from './constants.ts';
import { floorIndexOf } from './floor-map-geom.ts';
import { MARKER_THIN_RATIO } from './map-marker.ts';

/** 地図に描く POI(PoiService.shownPois の行)。 */
export interface MapPoiSource {
  readonly id: number;
  readonly location: Vec3;
  readonly importance: number;
  readonly iconId: number | null;
}

/** 画面の印の一辺(px。3D 表示の POI_MARKER_PX と同じ)。 */
export const MAP_POI_PX = POI_MARKER_PX;
/** 間引きの間隔の比(印の一辺に掛ける。パノラマの印の MARKER_THIN_RATIO と同じ)。 */
export const MAP_POI_THIN_RATIO = MARKER_THIN_RATIO;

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
 * 画面の位置へ置き、canvas(w × h)に四角が掛からない印を除き、残す順(選んでいる POI → importance の降順 → id の昇順)に
 * 間隔 size × MAP_POI_THIN_RATIO より近い印を間引く。drawn は描く順(残す順の逆。最後が最も上)、hidden は間引いた数(画面の外は数えない)。
 */
export function layoutMapPois(
  pois: readonly MapPoiSource[],
  toScreen: (x: number, y: number) => readonly [number, number],
  w: number,
  h: number,
  selectedId: number | null,
  size: number = MAP_POI_PX,
): { readonly drawn: MapPoiPlaced[]; readonly hidden: number } {
  const half = size / 2;
  const onScreen: (MapPoiPlaced & { readonly importance: number })[] = [];
  for (const p of pois) {
    const [x, y] = toScreen(p.location[0], p.location[1]);
    if (x < -half || y < -half || x > w + half || y > h + half) continue;
    onScreen.push({ id: p.id, x, y, iconId: p.iconId, importance: p.importance });
  }
  onScreen.sort((a, b) => (b.id === selectedId ? 1 : 0) - (a.id === selectedId ? 1 : 0) || b.importance - a.importance || a.id - b.id);
  const spacing = size * MAP_POI_THIN_RATIO;
  // 残した印を一辺 spacing の升に入れ、近くの 3 × 3 の升とだけ比べる(件数に比例する手間)。
  const grid = new Map<string, { x: number; y: number }[]>();
  const kept: MapPoiPlaced[] = [];
  for (const p of onScreen) {
    const gx = Math.floor(p.x / spacing);
    const gy = Math.floor(p.y / spacing);
    let near = false;
    for (let dx = -1; dx <= 1 && !near; dx++) {
      for (let dy = -1; dy <= 1 && !near; dy++) {
        for (const k of grid.get(`${gx + dx},${gy + dy}`) ?? []) {
          if (Math.hypot(p.x - k.x, p.y - k.y) < spacing) {
            near = true;
            break;
          }
        }
      }
    }
    if (near) continue;
    const key = `${gx},${gy}`;
    const cell = grid.get(key);
    if (cell === undefined) grid.set(key, [{ x: p.x, y: p.y }]);
    else cell.push({ x: p.x, y: p.y });
    kept.push({ id: p.id, x: p.x, y: p.y, iconId: p.iconId });
  }
  return { drawn: kept.reverse(), hidden: onScreen.length - kept.length };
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
