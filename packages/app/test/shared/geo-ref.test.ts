// サイトの地理基準の行の読み・連なり・アフィン・記録の形(詳細設計 §13.22.1。単体試験仕様 test-unit/measure-coords.yml)。
// 期待値は手計算(行列 x' = rx·x − ry·y + tx、y' = ry·x + rx·y + ty、z' = z + tz)で持ち、本体の関数を通さない。
import { describe, expect, it } from 'vitest';
import { applyAffine, geoChainOf, isSiteGeoRef, parseAffineRefRows, parseGeoRefBytes, parseProj4Response, sridOf, toProjected } from '../../src/shared/geo-ref.ts';

const row = (over: Record<string, unknown>) => ({ id: 1, name: 'r', rx: 1, ry: 0, tx: 0, ty: 0, tz: 0, ...over });

describe('UT-9211 parseAffineRefRows は affine_ref_sys の一覧の行を読む', () => {
  it('項目の読み・id と name の無い行を捨てる・配列でない本文', () => {
    const rows = parseAffineRefRows([
      { id: 5, name: 'site', parent_id: 9, type: 'SITE', spatial_reference: null, spatial_reference_string: '', rx: 0.5, ry: 0.25, tx: 1, ty: 2, tz: 3, extra: 'x' },
      { id: 9, name: 'root', type: 'OTHER', spatial_reference: 'EPSG:6677', spatial_reference_string: 'PROJCS[...]', rx: 1, ry: 0, tx: 0, ty: 0, tz: 0 },
      { name: 'no id' },
      { id: 3 },
      'not a row',
    ]);
    expect(rows).toEqual([
      { id: 5, name: 'site', parentId: 9, type: 'SITE', spatialReference: null, spatialReferenceString: null, rx: 0.5, ry: 0.25, tx: 1, ty: 2, tz: 3 },
      { id: 9, name: 'root', parentId: null, type: 'OTHER', spatialReference: 'EPSG:6677', spatialReferenceString: 'PROJCS[...]', rx: 1, ry: 0, tx: 0, ty: 0, tz: 0 },
    ]);
    expect(parseAffineRefRows({ rows: [] })).toBeNull();
    expect(parseAffineRefRows(undefined)).toBeNull();
    expect(parseAffineRefRows([])).toEqual([]);
  });
});

describe('UT-9212 geoChainOf は SITE の行から親をたどって根の投影までのアフィンを並べる', () => {
  it('a 親 → EPSG の根 b WKT の根 c 親と spatial_reference の両方を持つ行は親を先にたどる d 親の id が見つからなければ自分の spatial_reference', () => {
    const a = geoChainOf(parseAffineRefRows([row({ id: 2, name: 'mid', parent_id: 3, tx: 5 }), row({ id: 1, name: 'site', type: 'SITE', parent_id: 2, tx: 1 }), row({ id: 3, name: 'root', spatial_reference: 'EPSG:6677', tz: 7 })])!);
    expect(a).toEqual({
      chain: [
        { name: 'site', rx: 1, ry: 0, tx: 1, ty: 0, tz: 0 },
        { name: 'mid', rx: 1, ry: 0, tx: 5, ty: 0, tz: 0 },
        { name: 'root', rx: 1, ry: 0, tx: 0, ty: 0, tz: 7 },
      ],
      root: { kind: 'epsg', code: 'EPSG:6677', srid: 6677 },
    });
    const b = geoChainOf(parseAffineRefRows([row({ type: 'SITE', spatial_reference_string: 'GEOGCS["x"]' })])!);
    expect(b?.root).toEqual({ kind: 'wkt', wkt: 'GEOGCS["x"]' });
    const c = geoChainOf(parseAffineRefRows([row({ id: 1, type: 'SITE', parent_id: 2, spatial_reference: 'EPSG:4326' }), row({ id: 2, name: 'p', spatial_reference: 'EPSG:6669' })])!);
    expect(c?.root).toEqual({ kind: 'epsg', code: 'EPSG:6669', srid: 6669 });
    expect(c?.chain).toHaveLength(2);
    const d = geoChainOf(parseAffineRefRows([row({ id: 1, type: 'SITE', parent_id: 99, spatial_reference: 'EPSG:6677' })])!);
    expect(d?.root).toEqual({ kind: 'epsg', code: 'EPSG:6677', srid: 6677 });
  });
});

describe('UT-9213 geoChainOf は連なりが組めなければ null', () => {
  it('SITE の行が無い・係数が数でない・輪・根に投影が無い・EPSG でない名前', () => {
    expect(geoChainOf(parseAffineRefRows([row({ type: 'OTHER', spatial_reference: 'EPSG:6677' })])!)).toBeNull();
    expect(geoChainOf(parseAffineRefRows([row({ type: 'SITE', spatial_reference: 'EPSG:6677', rx: null })])!)).toBeNull();
    expect(geoChainOf(parseAffineRefRows([row({ type: 'SITE', spatial_reference: 'EPSG:6677', tz: '1' })])!)).toBeNull();
    expect(geoChainOf(parseAffineRefRows([row({ id: 1, type: 'SITE', parent_id: 2 }), row({ id: 2, parent_id: 1 })])!)).toBeNull();
    expect(geoChainOf(parseAffineRefRows([row({ type: 'SITE' })])!)).toBeNull();
    expect(geoChainOf(parseAffineRefRows([row({ type: 'SITE', spatial_reference: 'NAVVIS:LOCAL' })])!)).toBeNull();
  });
});

describe('UT-9214 applyAffine・toProjected は IVION の行列で写す', () => {
  it('90° の回転と平行移動、2 倍の拡大の連なり', () => {
    const site = { name: 's', rx: 0, ry: 1, tx: 100, ty: 200, tz: 0.5 };
    const parent = { name: 'p', rx: 2, ry: 0, tx: 1, ty: 1, tz: 10 };
    expect(applyAffine(site, [1, 2, 3])).toEqual([98, 201, 3.5]);
    expect(toProjected([site, parent], [1, 2, 3])).toEqual([197, 403, 13.5]);
    expect(toProjected([], [1, 2, 3])).toEqual([1, 2, 3]);
  });
});

describe('UT-9215 sridOf・parseProj4Response', () => {
  it('EPSG の番号・proj4 の応答の読み', () => {
    expect(sridOf('EPSG:6677')).toBe(6677);
    expect(sridOf('EPSG:')).toBeNull();
    expect(sridOf('epsg:6677')).toBeNull();
    expect(sridOf('NAVVIS:LOCAL')).toBeNull();
    expect(parseProj4Response({ proj4text: '+proj=tmerc', srid: 6677 })).toEqual({ proj4text: '+proj=tmerc', nadgrid: null });
    expect(parseProj4Response({ proj4text: '+proj=tmerc +nadgrids=g', nadgridname: 'g', nadgridcontent: 'AAAA' })).toEqual({ proj4text: '+proj=tmerc +nadgrids=g', nadgrid: { name: 'g', content: 'AAAA' } });
    expect(parseProj4Response({ proj4text: '+proj=tmerc', nadgridname: 'g' })?.nadgrid).toBeNull();
    expect(parseProj4Response({ proj4text: '' })).toBeNull();
    expect(parseProj4Response([])).toBeNull();
  });
});

describe('UT-9216 isSiteGeoRef・parseGeoRefBytes は記録の形を確かめる', () => {
  const good = { version: 1, chain: [{ name: 's', rx: 1, ry: 0, tx: 0, ty: 0, tz: 0 }], crs: { code: 'EPSG:6677', definition: '+proj=tmerc', nadgrid: null } };
  it('良い形・WKT・版違い・空の連なり・係数の欠け・定義の欠け・名前の形・格子の形', () => {
    expect(isSiteGeoRef(good)).toBe(true);
    expect(isSiteGeoRef({ ...good, crs: { code: null, definition: 'GEOGCS[]', nadgrid: { name: 'g', content: '' } } })).toBe(true);
    expect(isSiteGeoRef({ ...good, version: 2 })).toBe(false);
    expect(isSiteGeoRef({ ...good, chain: [] })).toBe(false);
    expect(isSiteGeoRef({ ...good, chain: [{ name: 's', rx: 1, ry: 0, tx: 0, ty: 0 }] })).toBe(false);
    expect(isSiteGeoRef({ ...good, crs: { ...good.crs, definition: '' } })).toBe(false);
    expect(isSiteGeoRef({ ...good, crs: { ...good.crs, code: 'NAVVIS:x' } })).toBe(false);
    expect(isSiteGeoRef({ ...good, crs: { ...good.crs, nadgrid: { name: '' , content: 'x' } } })).toBe(false);
    const enc = (v: unknown) => new TextEncoder().encode(typeof v === 'string' ? v : JSON.stringify(v));
    expect(parseGeoRefBytes(enc(good))).toEqual(good);
    expect(parseGeoRefBytes(enc('{nope'))).toBeNull();
    expect(parseGeoRefBytes(enc({ version: 1 }))).toBeNull();
  });
});
