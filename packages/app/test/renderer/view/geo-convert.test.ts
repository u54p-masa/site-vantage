// サイト座標から地理座標への変換(詳細設計 §13.22.3。単体試験仕様 test-unit/measure-coords.yml)。
// 期待値: 投影の原点(平面直角座標系 IX の x = y = 0)は定義の lat_0・lon_0 そのもの。経度緯度の根はアフィンの結果がそのまま経度緯度になる。
import { describe, expect, it } from 'vitest';
import type { SiteGeoRef } from '../../../src/shared/geo-ref.ts';
import { createGeoConverter } from '../../../src/renderer/view/geo-convert.ts';

const JGD_IX = '+proj=tmerc +lat_0=36 +lon_0=139.833333333333 +k=0.9999 +x_0=0 +y_0=0 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs +type=crs';
const ref = (chain: SiteGeoRef['chain'], crs: Partial<SiteGeoRef['crs']>): SiteGeoRef => ({ version: 1, chain, crs: { code: 'EPSG:6677', definition: JGD_IX, nadgrid: null, ...crs } });
const shift = (tx: number, ty: number, tz = 0) => ({ name: 's', rx: 1, ry: 0, tx, ty, tz });

describe('UT-9217 createGeoConverter はアフィンの連なりの後に根の投影から WGS 84 の経度・緯度へ写す', () => {
  it('a 平面直角座標系 IX の原点 b 経度緯度の根(EPSG:4326) c WKT の根 d 根の単位が us-ft なら高さに to_meter を掛ける', () => {
    const a = createGeoConverter(ref([shift(-10, 20, 1), shift(10, -20, 0)], {}))!;
    const g = a.toGeo([0, 0, 5])!;
    expect(g[0]).toBeCloseTo(139.833333333333, 9);
    expect(g[1]).toBeCloseTo(36, 9);
    expect(g[2]).toBeCloseTo(6, 9);
    // 北へ 1000 m は緯度が増え、経度は変わらない(中央子午線の上)。
    const north = a.toGeo([0, 1000, 0])!;
    expect(north[1]).toBeGreaterThan(36.008);
    expect(north[1]).toBeLessThan(36.0091);
    expect(north[0]).toBeCloseTo(139.833333333333, 9);
    const b = createGeoConverter(ref([shift(135, 35)], { code: 'EPSG:4326', definition: '+proj=longlat +datum=WGS84 +no_defs' }))!;
    expect(b.toGeo([0.5, 0.25, 2])).toEqual([135.5, 35.25, 2]);
    const wkt = 'GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433]]';
    const c = createGeoConverter(ref([shift(135, 35)], { code: null, definition: wkt }))!;
    const cg = c.toGeo([0, 0, 1])!;
    expect(cg[0]).toBeCloseTo(135, 9);
    expect(cg[1]).toBeCloseTo(35, 9);
    expect(cg[2]).toBeCloseTo(1, 9);
    const d = createGeoConverter(ref([shift(0, 0)], { code: 'EPSG:990001', definition: JGD_IX.replace('+units=m', '+units=us-ft') }))!;
    expect(d.toGeo([0, 0, 10])![2]).toBeCloseTo(10 * (1200 / 3937), 9);
  });
});

describe('UT-9218 createGeoConverter は定義を読めなければ null', () => {
  it('投影の名前の無い定義・読めない WKT・壊れた格子', () => {
    expect(createGeoConverter(ref([shift(0, 0)], { code: 'EPSG:990002', definition: '+ellps=GRS80' }))).toBeNull();
    expect(createGeoConverter(ref([shift(0, 0)], { code: null, definition: 'PROJCS[' }))).toBeNull();
    expect(createGeoConverter(ref([shift(0, 0)], { code: 'EPSG:990003', definition: `${JGD_IX} +nadgrids=broken`, nadgrid: { name: 'broken', content: 'AAAA' } }))).toBeNull();
  });
});
