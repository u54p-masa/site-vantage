// map-poi.ts の階の絞り込み・置き方と重なりの順・当たり(詳細設計 §41.2。単体試験仕様 test-unit/map-poi.yml)。
import { describe, expect, it } from 'vitest';
import type { FloorView } from '../../../src/shared/bridge-api.ts';
import { MAP_POI_PX, type MapPoiSource, floorPois, hitMapPoi, layoutMapPois } from '../../../src/renderer/view/map-poi.ts';

const floor = (f: number, top: number | null): FloorView => ({ name: 'F', building: null, floor: f, top, id: null, region: null });
const FLOORS = [floor(0, 3.5), floor(3.5, 7)];
const at = (z: number) => ({ location: [0, 0, z] as const });
const src = (id: number, x: number, y: number, importance = 0, iconId: number | null = null): MapPoiSource => ({ id, location: [x, y, 0], importance, iconId });
/** サイトの x・y をそのまま画面の px にする。 */
const same = (x: number, y: number): readonly [number, number] => [x, y];

describe('UT-5300 floorPois は高さが床 ≤ z < 上端の階の POI だけを返し、階の上端ちょうどは上の階に入る', () => {
  it('1F と 2F', () => {
    const pois = [at(1.0), at(3.5), at(5.0)];
    expect(floorPois(pois, FLOORS, 0)).toEqual([at(1.0)]);
    expect(floorPois(pois, FLOORS, 1)).toEqual([at(3.5), at(5.0)]);
  });
});

describe('UT-5301 floorPois は階の範囲の外の POI を最も近い階に入れ、shown が null なら全部を返す', () => {
  it('範囲の外', () => {
    const pois = [at(-2), at(9)];
    expect(floorPois(pois, FLOORS, 0)).toEqual([at(-2)]);
    expect(floorPois(pois, FLOORS, 1)).toEqual([at(9)]);
  });
  it('shown が null', () => {
    const pois = [at(-2), at(1), at(9)];
    expect(floorPois(pois, FLOORS, null)).toEqual(pois);
    expect(floorPois(pois, [], null)).toEqual(pois);
  });
});

describe('UT-5302 layoutMapPois は toScreen で画面へ置き、四角が canvas に掛からない印を除く', () => {
  it('縁の内外', () => {
    const r = layoutMapPois([src(1, -17, 50), src(2, -15, 50), src(3, 217, 50), src(4, 100, 117)], same, 200, 100, null, 32);
    expect(r.map((p) => p.id)).toEqual([2]);
  });
});

describe('UT-5303 layoutMapPois は iconId と id をそのまま写す', () => {
  it('写す', () => {
    const r = layoutMapPois([src(1, 10, 10, 0, 7), src(2, 100, 50, 0, null)], (x, y) => [x * 2, y + 1], 400, 200, null);
    expect(r).toEqual([
      { id: 2, x: 200, y: 51, iconId: null },
      { id: 1, x: 20, y: 11, iconId: 7 },
    ]);
  });
});

describe('UT-5304 layoutMapPois は重なる印を間引かず全部を返す(IVION と同じ)', () => {
  it('同じ位置と 0.5 px 違い', () => {
    expect(MAP_POI_PX).toBe(32);
    expect(layoutMapPois([src(1, 50, 50), src(2, 50, 50)], same, 400, 400, null)).toHaveLength(2);
    expect(layoutMapPois([src(1, 50, 50), src(2, 50.5, 50)], same, 400, 400, null)).toHaveLength(2);
  });
});

describe('UT-5305 layoutMapPois の上に描く順は選んでいる POI → importance の降順 → id の昇順', () => {
  const pois = [src(3, 50, 50, 0), src(2, 50, 50, 5), src(1, 50, 50, 0)];
  const top = (r: readonly { id: number }[]): number => r[r.length - 1]!.id;
  it('importance', () => expect(top(layoutMapPois(pois, same, 100, 100, null))).toBe(2));
  it('id', () => expect(top(layoutMapPois([pois[0]!, pois[2]!], same, 100, 100, null))).toBe(1));
  it('選んでいる POI', () => expect(top(layoutMapPois(pois, same, 100, 100, 3))).toBe(3));
});

describe('UT-5306 layoutMapPois の戻りは上に描く順の逆(選んでいる POI が最後)', () => {
  it('描く順', () => {
    const r = layoutMapPois([src(1, 10, 10, 1), src(2, 60, 10, 2), src(3, 110, 10, 3)], same, 200, 100, 1);
    expect(r.map((p) => p.id)).toEqual([2, 3, 1]);
  });
});

describe('UT-5308 hitMapPoi は一辺 size の四角の中(縁を含む)の印を返し、外は null', () => {
  const drawn = [{ id: 1, x: 100, y: 100 }];
  it('縁と外', () => {
    expect(hitMapPoi(drawn, 116, 116)).toBe(1);
    expect(hitMapPoi(drawn, 84, 84)).toBe(1);
    expect(hitMapPoi(drawn, 116.1, 100)).toBeNull();
  });
});

describe('UT-5309 hitMapPoi は重なる印のうち drawn の後ろ(上に描いたもの)を返す', () => {
  it('重なり', () => {
    expect(hitMapPoi([{ id: 1, x: 100, y: 100 }, { id: 2, x: 110, y: 100 }], 105, 100)).toBe(2);
    expect(hitMapPoi([], 105, 100)).toBeNull();
  });
});
