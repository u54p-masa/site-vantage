// site-session.ts の readGeoRef(詳細設計 §13.22.2。単体試験仕様 test-unit/measure-coords.yml)。affine_ref_sys の一覧と transform/proj4 の読み・持たないサイト・失敗・オフライン。
import { describe, expect, it } from 'vitest';
import type { OfflineStore } from '../../src/main/site-session.ts';
import { json } from './ivion-fake.ts';
import { bearer, callsTo, siteFixture, status } from './site-fixture.ts';

const PROJ = '+proj=tmerc +lat_0=36 +lon_0=139.833333333333 +k=0.9999 +x_0=0 +y_0=0 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs';
const ROWS = [
  { id: 11, name: 'site', parent_id: 12, type: 'SITE', rx: 0, ry: 1, tx: 1, ty: 2, tz: 3 },
  { id: 12, name: 'root', type: 'OTHER', spatial_reference: 'EPSG:6677', spatial_reference_string: 'PROJCS[...]', rx: 1, ry: 0, tx: -5, ty: 6, tz: 0 },
];
const EXPECTED = {
  version: 1,
  chain: [
    { name: 'site', rx: 0, ry: 1, tx: 1, ty: 2, tz: 3 },
    { name: 'root', rx: 1, ry: 0, tx: -5, ty: 6, tz: 0 },
  ],
  crs: { code: 'EPSG:6677', definition: PROJ, nadgrid: null },
};

describe('UT-9219 readGeoRef は affine_ref_sys の一覧と根の proj4 の定義を認証つきで読み、セッションの間持つ', () => {
  it('a 一覧と定義 b 2 回目は通信しない c 格子の名前と中身を持つ', async () => {
    const m = siteFixture({ affine_ref_sys: () => json(ROWS), 'transform/proj4': () => json({ proj4text: PROJ, srid: 6677 }) });
    expect(await m.session.readGeoRef()).toEqual(EXPECTED);
    const [list] = callsTo(m.f, 'affine_ref_sys');
    expect(list!.url).toBe('https://x.example/iv/api/site/7/affine_ref_sys');
    expect(bearer(list!)).toBe('Bearer opaque');
    const [def] = callsTo(m.f, 'transform/proj4');
    expect(def!.url).toBe('https://x.example/iv/api/transform/proj4?srid=6677');
    expect(bearer(def!)).toBe('Bearer opaque');
    expect(await m.session.readGeoRef()).toEqual(EXPECTED);
    expect(callsTo(m.f, 'affine_ref_sys')).toHaveLength(1);
    const g = siteFixture({ affine_ref_sys: () => json(ROWS), 'transform/proj4': () => json({ proj4text: `${PROJ} +nadgrids=jp`, nadgridname: 'jp', nadgridcontent: 'AAAA' }) });
    expect((await g.session.readGeoRef())?.crs.nadgrid).toEqual({ name: 'jp', content: 'AAAA' });
  });
  it('d WGS 84 の根は定義を取り寄せない e WKT の根は定義に WKT を持つ', async () => {
    const w = siteFixture({ affine_ref_sys: () => json([{ ...ROWS[0], parent_id: null, spatial_reference: 'EPSG:4326' }]) });
    expect((await w.session.readGeoRef())?.crs).toEqual({ code: 'EPSG:4326', definition: '+proj=longlat +datum=WGS84 +no_defs', nadgrid: null });
    expect(callsTo(w.f, 'transform/proj4')).toHaveLength(0);
    const k = siteFixture({ affine_ref_sys: () => json([{ ...ROWS[0], parent_id: null, spatial_reference_string: 'GEOGCS["x"]' }]) });
    expect((await k.session.readGeoRef())?.crs).toEqual({ code: null, definition: 'GEOGCS["x"]', nadgrid: null });
    expect(callsTo(k.f, 'transform/proj4')).toHaveLength(0);
  });
});

describe('UT-9220 readGeoRef は持たないサイトを null、通信の失敗を投げて次の呼び出しで読み直す', () => {
  it('a 一覧が 404・403 b 連なりが組めない c JSON でない一覧 d 定義が 404・proj4text が無い', async () => {
    expect(await siteFixture({ affine_ref_sys: () => status(404) }).session.readGeoRef()).toBeNull();
    expect(await siteFixture({ affine_ref_sys: () => status(403) }).session.readGeoRef()).toBeNull();
    expect(await siteFixture({ affine_ref_sys: () => json([{ ...ROWS[0], parent_id: null }]) }).session.readGeoRef()).toBeNull();
    expect(await siteFixture({ affine_ref_sys: () => new Response('nope', { status: 200 }) }).session.readGeoRef()).toBeNull();
    expect(await siteFixture({ affine_ref_sys: () => json(ROWS), 'transform/proj4': () => status(404) }).session.readGeoRef()).toBeNull();
    expect(await siteFixture({ affine_ref_sys: () => json(ROWS), 'transform/proj4': () => json({ srid: 6677 }) }).session.readGeoRef()).toBeNull();
  });
  it('e 500 は server で投げ、次の呼び出しは読み直す f 閉じたサイトは aborted', async () => {
    let n = 0;
    const m = siteFixture({ affine_ref_sys: () => (n++ === 0 ? status(500) : json(ROWS)), 'transform/proj4': () => json({ proj4text: PROJ }) });
    await expect(m.session.readGeoRef()).rejects.toMatchObject({ kind: 'server' });
    expect(await m.session.readGeoRef()).toEqual(EXPECTED);
    await expect(siteFixture({ affine_ref_sys: () => Promise.reject(new Error('down')) }).session.readGeoRef()).rejects.toMatchObject({ kind: 'network' });
    const c = siteFixture();
    c.session.close();
    expect(() => c.session.readGeoRef()).toThrow(expect.objectContaining({ kind: 'aborted' }));
  });
});

describe('UT-9221 readGeoRef はオフラインで PIN の記録を読み、通信しない', () => {
  const store = (geoRef: OfflineStore['geoRef']): OfflineStore => ({
    pinId: 'p',
    datasets: async () => [],
    versionOf: () => null,
    dataset: async () => {
      throw new Error('unused');
    },
    read: async () => null,
    api: async () => null,
    iconRefs: () => [],
    icon: async () => null,
    ...(geoRef === undefined ? {} : { geoRef }),
  });
  it('記録在り・記録無し・口の無い読み手・壊れた記録', async () => {
    const enc = (v: unknown) => new TextEncoder().encode(typeof v === 'string' ? v : JSON.stringify(v));
    const cases: [OfflineStore['geoRef'], unknown][] = [
      [async () => enc(EXPECTED), EXPECTED],
      [async () => null, null],
      [undefined, null],
      [async () => enc('{broken'), null],
    ];
    for (const [geo, expected] of cases) {
      const m = siteFixture({ affine_ref_sys: () => json(ROWS) });
      m.session.goOffline(store(geo));
      expect(await m.session.readGeoRef()).toEqual(expected);
      expect(callsTo(m.f, 'affine_ref_sys')).toHaveLength(0);
    }
  });
});
