// site/quadtree.ts・site/site-map.ts(詳細設計 §1.37・§2.9・§4.21。test-unit/app-sitemap.yml の UT-730〜UT-734・UT-W231・UT-W241)。
// もとはアプリの test/shared/site-map.test.ts(UT-730・UT-731)と test/reader/site-map.test.ts の core の決まりの所。
// アプリの要約(summary.floors[].siteMap・warnings)は core の外なので、readSiteMaps の maps・unreadable で同じ断言をする。
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Bundle } from '../src/bundle/bundle.ts';
import { parseQuadtree } from '../src/site/quadtree.ts';
import { matchInfoFloors, parseInfoXml, readSiteMaps, type SiteMapsResult } from '../src/site/site-map.ts';
import { parseSiteModelFloors } from '../src/site/site-model.ts';
import { makeInfoXml, makeSiteBundle, makeSiteMapNvr, makeSiteModel, type MakeSiteBundleOptions, type SynthFloor, type SynthInfoXml } from './synth/site.ts';
import { makeTempDir, type TempDir } from './synth/util.ts';

let tmp: TempDir;
beforeEach(async () => {
  tmp = await makeTempDir('be-site-map-');
});
afterEach(async () => {
  await tmp.dispose();
});

/** 合成 bundle を開き、site_model.json の階に対して readSiteMaps を呼ぶ(アプリの ReaderService と同じ順)。 */
async function sitemapsOf(options: MakeSiteBundleOptions & { readonly siteModel: string }): Promise<SiteMapsResult> {
  const path = await tmp.write('site.bundle', makeSiteBundle(options).bytes);
  const bundle = await Bundle.open(path);
  try {
    return await readSiteMaps(bundle, parseSiteModelFloors(options.siteModel));
  } finally {
    await bundle.close();
  }
}

describe('UT-730 四分木は幅優先に 1 ノード 1 桁で読み、ビット s の子を列 s mod 2・行 ⌊s/2⌋ に置き、s の小さい順に並べる(子の無い浅いノードも 1 桁)', () => {
  it('UT-730 a〜e', () => {
    const t = parseQuadtree('610', 2)!;
    expect(t.map((n) => [n.level, n.col, n.row])).toEqual([[0, 0, 0], [1, 1, 0], [1, 0, 1], [2, 2, 0]]);
    expect(t.map((n) => n.children)).toEqual([[1, 2], [3], [], []]);
    expect(t).toHaveLength(4);
    const f = parseQuadtree('F', 1)!;
    expect(f.slice(1).map((n) => [n.col, n.row])).toEqual([[0, 0], [1, 0], [0, 1], [1, 1]]);
    expect(f).toHaveLength(5);
    const nine = parseQuadtree('9', 1)!;
    expect(nine.slice(1).map((n) => [n.col, n.row])).toEqual([[0, 0], [1, 1]]);
    expect(nine).toHaveLength(3);
    expect([parseQuadtree('0', 1)!.length, parseQuadtree('', 0)!.length]).toEqual([1, 1]);
    // 小文字の 16 進も読む(大小を問わない)。
    expect(parseQuadtree('f', 1)).toEqual(f);
  });
});

describe('UT-731 四分木の桁が足りない・余る・16 進でない文字を含むときは読めない', () => {
  it('UT-731 a〜g', () => {
    const cases: [string, number][] = [['61', 2], ['6', 2], ['6100', 2], ['6G0', 2], ['', 1], ['0', 0], ['610', 2]];
    const unreadable = cases.map(([q, d], i) => (parseQuadtree(q, d) === null ? 'abcdefg'[i] : null)).filter((x) => x !== null);
    expect(unreadable).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
  });
});

/** UT-732 の a。 */
const INFO_A: SynthInfoXml = {
  buildingId: 1,
  offset: { x: 10.5, y: '-1.0E-6' },
  pixelSize: 0.01,
  floors: [
    { depth: 1, quadtree: '9', tileSize: 81.92, tileSizePx: 256, floorId: 2, geometryHash: 1319064851 },
    { depth: 2, quadtree: '610', tileSize: 64, tileSizePx: 256, floorId: 3, geometryHash: 77, order: ['floor_id', 'geometry_hash', 'quadtree', 'tile_size_px', 'tile_size', 'depth'] },
  ],
};

const floorsOf = (specs: readonly SynthFloor[]): string => makeSiteModel([{ name: 'B', floors: specs }]);

describe('UT-732 info.xml は要素ごとに中身を取り出して読み、子の要素の順に頼らず、数は Number で読み、orientation が無ければ 0', () => {
  it('UT-732 a・b', () => {
    const a = parseInfoXml(makeInfoXml(INFO_A));
    const floors = [
      { depth: 1, quadtree: '9', tileSize: 81.92, tileSizePx: 256, floorId: '2', geometryHash: 1319064851, nodeCount: 3 },
      { depth: 2, quadtree: '610', tileSize: 64, tileSizePx: 256, floorId: '3', geometryHash: 77, nodeCount: 4 },
    ];
    expect(a).toEqual({ buildingId: '1', offset: [10.5, -0.000001], pixelSize: 0.01, orientation: 0, floors });
    const b = parseInfoXml(makeInfoXml({ ...INFO_A, orientation: 0.25 }));
    expect(b).toEqual({ ...a, orientation: 0.25 });
  });
});

describe('UT-733 info.xml の要る値が欠ける・数でない・四分木が読めないときは、その info.xml を使わず読めなかったエントリ名を返す(.bak は読まない)', () => {
  const f1 = INFO_A.floors[0]!;
  const f2 = INFO_A.floors[1]!;
  const D: SynthInfoXml = { ...INFO_A, floors: [f1, { ...f2, quadtree: '61' }] };
  const SITE = floorsOf([
    { name: '9FL', zMin: 0, zMax: 3, geometryHash: 1319064851 },
    { name: '10FL', zMin: 3, zMax: 6, geometryHash: 77 },
  ]);
  const NVRS = { '2': makeSiteMapNvr(3), '3': makeSiteMapNvr(4) };

  it('UT-733 a〜e parseInfoXml は諸元なし', () => {
    const variants: SynthInfoXml[] = [
      { ...INFO_A, offset: { x: 10.5, y: null } },
      { ...INFO_A, pixelSize: 'abc' },
      { ...INFO_A, floors: [f1, { ...f2, depth: null }] },
      D,
      { ...INFO_A, floors: [{ ...f1, tileSizePx: '' }, f2] },
    ];
    expect(variants.map((v) => parseInfoXml(makeInfoXml(v)))).toEqual([null, null, null, null, null]);
  });

  it('UT-733 f 読めない info.xml は警告にして使わない(.bak は読まない)', async () => {
    const r = await sitemapsOf({ siteModel: SITE, siteMaps: [{ folder: 'building_1', infoXml: makeInfoXml(D), bak: makeInfoXml(INFO_A), nvrs: NVRS }] });
    // アプリはこのエントリ名を SITE_MAP_INFO_UNREADABLE の警告にする。
    expect(r.unreadable).toEqual(['bundle_123/maps/building_1/info.xml']);
    expect(r.maps).toEqual([null, null]);
  });

  it('UT-733 g .bak が読めなくても info.xml を使う', async () => {
    const r = await sitemapsOf({ siteModel: SITE, siteMaps: [{ folder: 'building_1', infoXml: makeInfoXml(INFO_A), bak: makeInfoXml(D), nvrs: NVRS }] });
    expect(r.unreadable).toEqual([]);
    expect(r.maps.map((m) => m?.floorId ?? null)).toEqual(['2', '3']);
  });
});

describe('UT-734 階との対応は geometry_hash が同じ FLOOR、無ければ scs_geometry_hash が同じ FLOOR で、対応の無い floor と nvr の無い floor は捨て、site_model の id と floor_id は使わない', () => {
  it('UT-734 対応の集合と諸元', async () => {
    const siteModel = floorsOf([
      { id: 7, name: 'F1', zMin: 0, zMax: 3, geometryHash: 111 },
      { name: 'F2', zMin: 3, zMax: 6, scsGeometryHash: 222 },
      { id: 9, name: 'F3', zMin: 6, zMax: 9, geometryHash: 333 },
    ]);
    const info: SynthInfoXml = {
      buildingId: 5,
      offset: { x: 10.5, y: -1 },
      pixelSize: 0.02,
      orientation: 0.25,
      floors: [
        { floorId: 9, geometryHash: 111, depth: 2, quadtree: '610', tileSize: 8, tileSizePx: 256 },
        { floorId: 8, geometryHash: 222, depth: 1, quadtree: '9' },
        { floorId: 7, geometryHash: 444 },
        { floorId: 10, geometryHash: 333 },
      ],
    };
    const r = await sitemapsOf({ siteModel, siteMaps: [{ folder: 'building_5', infoXml: makeInfoXml(info), nvrs: { '9': makeSiteMapNvr(4), '8': makeSiteMapNvr(3), '7': makeSiteMapNvr(4) } }] });
    const names = parseSiteModelFloors(siteModel).map((f) => f.floor.name);
    expect(names.map((n, i) => [n, r.maps[i]?.floorId ?? null])).toEqual([['F1', '9'], ['F2', '8'], ['F3', null]]);
    expect(r.maps[0]).toEqual({ offset: [10.5, -1], orientation: 0.25, pixelSize: 0.02, depth: 2, quadtree: '610', tileSize: 8, tileSizePx: 256, floorId: '9', nodeCount: 4 });
    expect(r.maps[1]!.nodeCount).toBe(3);
    expect(r.unreadable).toEqual([]);
  });
});

describe('UT-W231 階との対応の枝: 同じ hash の FLOOR が 2 つあれば対応させず、geometry_hash の候補があれば scs_geometry_hash を見ず、同じ階に当たった 2 つめの floor は捨てる', () => {
  it('UT-W231 a〜d', () => {
    const h = (geometryHash: number | null, scsGeometryHash: number | null) => ({ geometryHash, scsGeometryHash });
    expect(matchInfoFloors([h(5, null), h(5, null)], [{ geometryHash: 5 }])).toEqual([null]);
    expect(matchInfoFloors([h(6, null), h(null, 6)], [{ geometryHash: 6 }])).toEqual([0]);
    expect(matchInfoFloors([h(null, 7), h(null, 7)], [{ geometryHash: 7 }])).toEqual([null]);
    expect(matchInfoFloors([h(8, null), h(null, null)], [{ geometryHash: 8 }, { geometryHash: 8 }])).toEqual([0, null]);
  });
});

describe('UT-W241 info.xml の読み方の残りの枝: building・offset・floor の要る要素が無い、orientation が数でない・空の要素、タイルの大きさが正でないときは読めない', () => {
  it('UT-W241 a〜h', () => {
    const ok = makeInfoXml(INFO_A);
    const variants: Record<string, string> = {
      'a. building が無い': ok.replace(/<building>[\s\S]*<\/building>/, ''),
      'b. offset が無い': ok.replace(/<offset>[\s\S]*<\/offset>/, ''),
      'c. orientation が数でない': makeInfoXml({ ...INFO_A, orientation: 'abc' }),
      'd. orientation が空の要素': ok.replace('</map>', '<orientation/></map>'),
      'e. quadtree が無い': makeInfoXml({ ...INFO_A, floors: [{ ...INFO_A.floors[0]!, quadtree: null }] }),
      'f. floor_id が無い': ok.replace('<floor_id>2</floor_id>', ''),
      'g. tile_size が 0・tile_size_px が負': makeInfoXml({ ...INFO_A, floors: [{ ...INFO_A.floors[0]!, tileSize: 0 }] }) + '|' + makeInfoXml({ ...INFO_A, floors: [{ ...INFO_A.floors[0]!, tileSizePx: -1 }] }),
    };
    const read = Object.entries(variants).map(([name, text]) => [name, text.split('|').map((t) => parseInfoXml(t))]);
    for (const [name, results] of read) expect([name, results]).toEqual([name, (results as unknown[]).map(() => null)]);
    // h. 対照: 元の info.xml は読める
    expect(parseInfoXml(ok)).not.toBeNull();
  });
});
