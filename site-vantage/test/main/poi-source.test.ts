// poi-source.ts(詳細設計 §9.2.1・§9.3.1)。行は kke の実データ(2026-11-03)の形で作る。
import { describe, expect, it } from 'vitest';
import { GENERIC_POI_ICON, SVG_SNIFF_BYTES, parseLocalized, parsePoiGroups, parsePoiTypes, parsePois, resolveIconUrl, sniffImage, typeIconRef } from '../../src/main/poi-source.ts';

const BASE = 'https://ivion.example';
const MARK = 'MARK_ICON_TOKEN';

/** 実データの形の pois の 1 行。 */
const poiRow = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: 11,
  scs_location: [1.5, -2.25, 3],
  titles: { ja: '消火器', en: 'Extinguisher', de: 'Feuerlöscher' },
  descriptions: { ja: '<p>1F 東</p>', en: '<p>1F east</p>' },
  poi_type_id: 4,
  icon: 'img/poi_navvis/access_steps.png',
  importance: 2,
  updated_date: 1762128000000,
  visibility_check: true,
  attributes: { secret: 'x' },
  ...over,
});

const ascii = (s: string): Uint8Array => new TextEncoder().encode(s);
const bytes = (...b: number[]): Uint8Array => new Uint8Array(b);

describe('UT-600 pois の行を PoiView にし、読まない項目を返さない', () => {
  it('15 項目を持ち、icon が null・欠落の行は null、読まない項目と icon の文字列が無い', () => {
    const { icon: _drop, ...noIcon } = poiRow({ id: 13 });
    void _drop;
    const out = parsePois([poiRow(), poiRow({ id: 12, icon: null }), noIcon], BASE);
    expect(out).toHaveLength(3);
    expect(Object.keys(out[0]!).sort()).toEqual(['attributes', 'canWrite', 'descriptions', 'entityId', 'groupRead', 'groupWrite', 'iconUrl', 'id', 'importance', 'location', 'orientation', 'titles', 'typeId', 'updatedAt', 'visibilityCheck']);
    expect(out[0]!.location).toEqual([1.5, -2.25, 3]);
    expect(out[0]!.typeId).toBe(4);
    expect(out[0]!.iconUrl).toBe(`${BASE}/img/poi_navvis/access_steps.png`);
    expect(out[1]!.iconUrl).toBeNull();
    expect(out[2]!.iconUrl).toBeNull();
    const text = JSON.stringify(out.map(({ iconUrl: _u, ...rest }) => rest));
    expect(text).not.toContain('visibility_check');
    // UT-4043 visibility_check は真のときだけ visibilityCheck が真(詳細設計 §33.8)。
    expect(out[0]!.visibilityCheck).toBe(true);
    for (const v of [false, 'true', 1, undefined]) expect(parsePois([poiRow({ visibility_check: v })], BASE)[0]!.visibilityCheck).toBe(false);
    // 属性は POIツールのために文字列の値だけを返す(詳細設計 §26.1)。
    expect(out[0]!.attributes).toEqual({ secret: 'x' });
    expect(text).not.toContain('access_steps');
  });
});

describe('UT-601 id と scs_location が読めない行は捨て、id の重複は先の行を採る', () => {
  it('a・b を捨て、c は先の行、d を残す', () => {
    const rows = [
      poiRow({ id: 1.5 }),
      poiRow({ id: '1' }),
      poiRow({ id: 2 ** 53 }),
      poiRow({ id: undefined }),
      poiRow({ id: 21, scs_location: [1, 2] }),
      poiRow({ id: 22, scs_location: [1, 2, 3, 4] }),
      poiRow({ id: 23, scs_location: [1, '2', 3] }),
      poiRow({ id: 24, scs_location: [1, null, 3] }),
      poiRow({ id: 25, scs_location: { x: 1, y: 2, z: 3 } }),
      poiRow({ id: 26, scs_location: undefined }),
      poiRow({ id: 30, scs_location: [1, 1, 1] }),
      poiRow({ id: 30, scs_location: [9, 9, 9] }),
      poiRow({ id: 40 }),
    ];
    const out = parsePois(rows, BASE);
    expect(out.map((p) => p.id)).toEqual([30, 40]);
    expect(out[0]!.location).toEqual([1, 1, 1]);
  });
});

describe('UT-602 titles・descriptions は文字列の値だけを応答の順のまま残す', () => {
  it('pois・poi_types・poi_type_groups のどれも {de, en} の順', () => {
    const dict = { de: 'D', ja: '', en: 'E', fr: 1, it: null };
    const [poi] = parsePois([poiRow({ titles: dict, descriptions: dict })], BASE);
    const [type] = parsePoiTypes([{ id: 1, name: dict }], BASE);
    const [group] = parsePoiGroups([{ id: 1, name: dict }]);
    for (const d of [poi!.titles, poi!.descriptions, type!.name, group!.name]) {
      expect(d).toEqual({ de: 'D', en: 'E' });
      expect(Object.keys(d)).toEqual(['de', 'en']);
    }
    expect(parseLocalized(null)).toEqual({});
    expect(parseLocalized(['a'])).toEqual({});
  });
});

describe('UT-603 種別・アイコン・重要度・更新日時の欠けと型の違い', () => {
  it('a〜d', () => {
    const [a] = parsePois([{ id: 1, scs_location: [0, 0, 0] }], BASE);
    expect(a).toMatchObject({ typeId: null, iconUrl: null, updatedAt: null, importance: 0 });
    for (const importance of ['5', null]) expect(parsePois([poiRow({ importance })], BASE)[0]!.importance).toBe(0);
    const [c] = parsePois([poiRow({ importance: 3, updated_date: 1762128000000 })], BASE);
    expect([c!.importance, c!.updatedAt]).toEqual([3, 1762128000000]);
    expect(parsePois([poiRow({ updated_date: '2025-11-03T00:00:00Z' })], BASE)[0]!.updatedAt).toBeNull();
  });
});

describe('UT-604 poi_types と poi_type_groups を PoiTypeView と PoiGroupView にする', () => {
  it('種別は id・groupId・name・アイコン、グループは id・name', () => {
    const types = parsePoiTypes(
      [
        { id: 1, name: { ja: '階段', en: 'Stairs' }, icon: 'img/poi_navvis/a.png', poi_type_group_id: 7 },
        { id: 2, name: { en: 'Door' }, icon: null, poi_type_group_id: 7 },
      ],
      BASE,
    );
    expect(types).toEqual([
      { id: 1, groupId: 7, name: { ja: '階段', en: 'Stairs' }, iconUrl: `${BASE}/img/poi_navvis/a.png` },
      { id: 2, groupId: 7, name: { en: 'Door' }, iconUrl: `${BASE}/img/poi_navvis/generic_poi.png` },
    ]);
    expect(parsePoiGroups([{ id: 7, name: { ja: '設備' }, extra: 1 }])).toEqual([{ id: 7, name: { ja: '設備' } }]);
    expect(parsePoiTypes([{ id: 3, name: {} }], BASE)[0]!.groupId).toBeNull();
  });
});

describe('UT-605 アイコンの参照はインスタンスと同じオリジンへ解決し、x_authorization を外す', () => {
  it('a〜g', () => {
    expect(resolveIconUrl('img/poi_navvis/a.png', BASE)).toBe(`${BASE}/img/poi_navvis/a.png`);
    expect(resolveIconUrl('/img/a.png', BASE)).toBe(`${BASE}/img/a.png`);
    expect(resolveIconUrl(`${BASE}/img/a.png?x_authorization=${MARK}&v=1`, BASE)).toBe(`${BASE}/img/a.png?v=1`);
    const d = resolveIconUrl(`?X_Authorization=${MARK}`, BASE)!;
    expect(d).not.toContain(MARK);
    expect(new URL(d).searchParams.has('X_Authorization')).toBe(false);
    for (const ref of ['https://cdn.example/a.png', 'data:image/png;base64,AA==', '', 1, null, undefined]) expect(resolveIconUrl(ref, BASE), String(ref)).toBeNull();
  });

  it('インスタンスの URL がパスを持つときはその下へ解決する', () => {
    expect(resolveIconUrl('img/a.png', 'https://x.example/iv')).toBe('https://x.example/iv/img/a.png');
  });
});

describe('UT-606 アイコンの形式は先頭のバイトで判定する', () => {
  it('a〜i', () => {
    expect(sniffImage(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0))).toBe('image/png');
    expect(sniffImage(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe('image/jpeg');
    expect(sniffImage(ascii('GIF87a...'))).toBe('image/gif');
    expect(sniffImage(ascii('GIF89a...'))).toBe('image/gif');
    expect(sniffImage(ascii('RIFF\u0000\u0000\u0000\u0000WEBPVP8 '))).toBe('image/webp');
    expect(sniffImage(ascii('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBe('image/svg+xml');
    expect(sniffImage(ascii('  \n<?xml version="1.0"?>\n<svg/>'))).toBe('image/svg+xml');
    expect(sniffImage(ascii('<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "x"><svg/>'))).toBe('image/svg+xml');
    for (const bad of [ascii('<html></html>'), ascii('x<svg/>'), ascii('RIFF\u0000\u0000\u0000\u0000WAVEfmt '), ascii('BM\u0000\u0000'), new Uint8Array(0)]) expect(sniffImage(bad)).toBeNull();
  });
});

describe('UT-W300 pois の解釈の境界と分岐', () => {
  it('a〜d', () => {
    expect(parsePois([poiRow({ id: 0 }), poiRow({ id: 2 ** 53 - 1 })], BASE).map((p) => p.id)).toEqual([0, 2 ** 53 - 1]);
    const infinite = JSON.parse('[{"id":1,"scs_location":[1e309,0,0]}]') as unknown[];
    expect(parsePois(infinite, BASE)).toEqual([]);
    expect(parsePois([null, 1, 'x', [], { id: 1 }], BASE)).toEqual([]);
    expect(parsePois([], BASE)).toEqual([]);
  });
});

describe('UT-W301 アイコンの参照の解決の分岐', () => {
  it('a〜d', () => {
    expect(resolveIconUrl('http://[', BASE)).toBeNull();
    expect(resolveIconUrl(`img/a.png?a=1&x_authorization=${MARK}&b=2&X_AUTHORIZATION=${MARK}&c=3`, BASE)).toBe(`${BASE}/img/a.png?a=1&b=2&c=3`);
    expect(resolveIconUrl('http://ivion.example/a.png', BASE)).toBeNull();
    expect(resolveIconUrl('https://ivion.example:8443/a.png', BASE)).toBeNull();
  });
});

describe('UT-W302 SVG の判定の境界', () => {
  it('a〜d', () => {
    expect(sniffImage(ascii(' \t\r\n<svg/>'))).toBe('image/svg+xml');
    const pad = (n: number): string => `<!--${'x'.repeat(n - 7)}-->`;
    // <svg の最後の文字が 4,096 バイト目。
    const inside = `${pad(SVG_SNIFF_BYTES - 4)}<svg`;
    expect(ascii(inside).length).toBe(SVG_SNIFF_BYTES);
    expect(sniffImage(ascii(`${inside}/>`))).toBe('image/svg+xml');
    // <svg の最後の文字が 4,097 バイト目。
    const outside = `${pad(SVG_SNIFF_BYTES - 3)}<svg/>`;
    expect(sniffImage(ascii(outside))).toBeNull();
    expect(sniffImage(bytes(0x89, 0x50, 0x4e, 0x47))).toBeNull();
  });
});

describe('UT-5100 種別の icon が null・空・無いときは IVION Web の既定の POI のアイコンを指し、POI の icon には当てない(詳細設計 §9.3.1)', () => {
  it('a〜e', () => {
    const generic = `${BASE}/img/poi_navvis/generic_poi.png`;
    expect(GENERIC_POI_ICON).toBe('img/poi_navvis/generic_poi.png');
    // a〜c. null・空・キーが無い
    const types = parsePoiTypes([{ id: 1, name: {}, icon: null }, { id: 2, name: {}, icon: '' }, { id: 3, name: {} }], BASE);
    expect(types.map((t) => t.iconUrl)).toEqual([generic, generic, generic]);
    // d. 参照があればそのまま、別のオリジン・data: は従来どおり null(既定には落とさない)
    const kept = parsePoiTypes([{ id: 4, name: {}, icon: 'img/poi_navvis/a.png' }, { id: 5, name: {}, icon: 'data:image/png;base64,AA==' }, { id: 6, name: {}, icon: 'https://cdn.example/x.png' }], BASE);
    expect(kept.map((t) => t.iconUrl)).toEqual([`${BASE}/img/poi_navvis/a.png`, null, null]);
    expect([typeIconRef(null), typeIconRef(undefined), typeIconRef(''), typeIconRef('x.png'), typeIconRef(1)]).toEqual([GENERIC_POI_ICON, GENERIC_POI_ICON, GENERIC_POI_ICON, 'x.png', 1]);
    // e. POI の icon が null なら iconUrl は null のまま(種別のアイコンへ落ちる)
    expect(parsePois([{ id: 1, scs_location: [0, 0, 0], icon: null }], BASE)[0]!.iconUrl).toBeNull();
  });
});
