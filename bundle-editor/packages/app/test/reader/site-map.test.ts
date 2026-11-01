// reader/site-map.ts・ReaderService の siteMapTiles(詳細設計 §2.9・§3.10・§4.21。test-unit/app-sitemap.yml の UT-732〜UT-736・UT-W230・UT-W231・UT-W241・UT-W242)。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ZipReader } from '@bundle-editor/core';
import { SITE_MAP_CACHE_SIZE, SiteMapStore, matchInfoFloors, parseInfoXml, siteMapCacheSize } from '../../src/reader/site-map.ts';
import type { SiteMapTile } from '../../src/shared/protocol.ts';
import { connectReader, makeInfoXml, makeSiteMapNvr, makeSiteModel, siteTile, type SynthFloor, type SynthInfoXml, type SynthSiteMapBuilding } from '../synth/viewer.ts';
import { errorOf, openViewer, valueOf, type Opened } from './helpers.ts';

let opened: Opened | null = null;
afterEach(async () => {
  vi.restoreAllMocks();
  await opened?.dispose();
  opened = null;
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

describe('UT-733 info.xml の要る値が欠ける・数でない・四分木が読めないときは、その info.xml を使わず SITE_MAP_INFO_UNREADABLE を要約の warnings[] に入れる(.bak は読まない)', () => {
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
    opened = await openViewer({ siteModel: SITE, siteMaps: [{ folder: 'building_1', infoXml: makeInfoXml(D), bak: makeInfoXml(INFO_A), nvrs: NVRS }] });
    const w = opened.summary.warnings.filter((x) => x.code === 'SITE_MAP_INFO_UNREADABLE');
    expect(w).toEqual([{ code: 'SITE_MAP_INFO_UNREADABLE', params: { entry: 'bundle_123/maps/building_1/info.xml' } }]);
    expect(opened.summary.floors.map((f) => f.siteMap)).toEqual([null, null]);
    expect(opened.reader.received.some((m) => m.t === 'warning')).toBe(false);
  });

  it('UT-733 g .bak が読めなくても info.xml を使う', async () => {
    opened = await openViewer({ siteModel: SITE, siteMaps: [{ folder: 'building_1', infoXml: makeInfoXml(INFO_A), bak: makeInfoXml(D), nvrs: NVRS }] });
    expect(opened.summary.warnings.some((x) => x.code === 'SITE_MAP_INFO_UNREADABLE')).toBe(false);
    expect(opened.summary.floors.map((f) => f.siteMap?.floorId ?? null)).toEqual(['2', '3']);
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
    opened = await openViewer({ siteModel, siteMaps: [{ folder: 'building_5', infoXml: makeInfoXml(info), nvrs: { '9': makeSiteMapNvr(4), '8': makeSiteMapNvr(3), '7': makeSiteMapNvr(4) } }] });
    const pairs = opened.summary.floors.map((f) => [f.name, f.siteMap?.floorId ?? null]);
    expect(pairs).toEqual([['F1', '9'], ['F2', '8'], ['F3', null]]);
    expect(opened.summary.floors[0]!.siteMap).toEqual({ offset: [10.5, -1], orientation: 0.25, pixelSize: 0.02, depth: 2, quadtree: '610', tileSize: 8, tileSizePx: 256, floorId: '9', nodeCount: 4 });
    expect(opened.summary.floors[1]!.siteMap!.nodeCount).toBe(3);
    expect(opened.summary.warnings).toEqual([]);
  });
});

/** 木 T の階 F1 だけを持つ bundle。 */
function oneFloor(nvr: Buffer): { siteModel: string; siteMaps: SynthSiteMapBuilding[] } {
  return {
    siteModel: floorsOf([{ name: 'F1', zMin: 0, zMax: 3, geometryHash: 1 }]),
    siteMaps: [{ folder: 'building_1', infoXml: makeInfoXml({ floors: [{ floorId: 1, geometryHash: 1 }] }), nvrs: { '1': nvr } }],
  };
}

describe('UT-735 siteMapTiles は求めたノードの番号の順に、番号と nvr のエントリ k = 番号の写したバイト列を返し、png の中身は確かめない', () => {
  it('UT-735 a・b', async () => {
    opened = await openViewer(oneFloor(makeSiteMapNvr(4)));
    const a = await valueOf<SiteMapTile[]>(opened.reader.request('siteMapTiles', { floor: 0, nodes: [3, 0, 2] }, 'map').response);
    expect(a.map((t) => [t.node, Buffer.from(t.png).toString('ascii')])).toEqual([[3, 'tile-3'], [0, 'tile-0'], [2, 'tile-2']]);
    for (const t of a) expect(t.png.buffer.byteLength).toBe(siteTile(t.node).length);
    expect(await valueOf<SiteMapTile[]>(opened.reader.request('siteMapTiles', { floor: 0, nodes: [] }, 'map').response)).toEqual([]);
  });
});

describe('UT-736 siteMapTiles はサイト地図の無い階・範囲の外の番号で INTERNAL、容れ物の誤りで NVR_FORMAT・NVR_HASH、エントリ数が合わなければ SITE_MAP_MISMATCH で、後の要求も同じ失敗', () => {
  it('UT-736 a〜f', async () => {
    const before = connectReader();
    try {
      expect((await errorOf(before.request('siteMapTiles', { floor: 0, nodes: [0] }, 'map').response)).code).toBe('NOT_OPEN');
    } finally {
      before.close();
    }
    const siteModel = floorsOf([1, 2, 3, 4, 5].map((h) => ({ name: `F${h}`, zMin: h * 3, zMax: h * 3 + 3, geometryHash: h })));
    const infoXml = makeInfoXml({ floors: [1, 2, 3, 4].map((h) => ({ floorId: h, geometryHash: h })) });
    opened = await openViewer({
      siteModel,
      siteMaps: [{ folder: 'building_1', infoXml, nvrs: { '1': makeSiteMapNvr(4), '2': makeSiteMapNvr(5), '3': makeSiteMapNvr(4, 'hash'), '4': makeSiteMapNvr(4, 'magic') } }],
    });
    expect(opened.summary.floors[4]!.siteMap).toBeNull();
    const ask = async (floor: number, nodes: number[]): Promise<'ok' | { code: string; params: unknown }> => {
      const res = await opened!.reader.request('siteMapTiles', { floor, nodes }, 'map').response;
      return res.ok ? 'ok' : (res as { error: { code: string; params: unknown } }).error;
    };
    const codeOf = (x: Awaited<ReturnType<typeof ask>>): string => (x === 'ok' ? 'ok' : x.code);
    const b = await Promise.all([[3], [4], [-1], [1.5], [0, 4]].map((n) => ask(0, n)));
    expect(b.map(codeOf)).toEqual(['ok', 'INTERNAL', 'INTERNAL', 'INTERNAL', 'INTERNAL']);
    expect([await ask(4, [0]), await ask(99, [0])].map(codeOf)).toEqual(['INTERNAL', 'INTERNAL']);
    expect([await ask(1, [0]), await ask(1, [0])]).toEqual([
      { code: 'SITE_MAP_MISMATCH', params: {} },
      { code: 'SITE_MAP_MISMATCH', params: {} },
    ]);
    expect([await ask(2, [0]), await ask(3, [0])].map(codeOf)).toEqual(['NVR_HASH', 'NVR_FORMAT']);
    expect(await ask(0, [0])).toBe('ok');
  });
});

describe('UT-W230 SiteMapStore は最近に使った 2 階を持ち、読み込み中の Promise を共有し、失敗は控えない', () => {
  const siteModel = floorsOf([1, 2, 3, 4].map((h) => ({ name: `F${h}`, zMin: h * 3, zMax: h * 3 + 3, geometryHash: h })));
  const infoXml = makeInfoXml({ floors: [1, 2, 3, 4].map((h) => ({ floorId: h, geometryHash: h })) });
  const nvrs = { '1': makeSiteMapNvr(4), '2': makeSiteMapNvr(4), '3': makeSiteMapNvr(4), '4': makeSiteMapNvr(4, 'hash') };
  const counts = (): Map<string, number> => {
    const n = new Map<string, number>();
    const original = ZipReader.prototype.readBuffer;
    vi.spyOn(ZipReader.prototype, 'readBuffer').mockImplementation(function (this: ZipReader, entry) {
      const name = typeof entry === 'number' ? '' : entry.name;
      const m = /maps-(\d+)\.nvr$/.exec(name);
      if (m !== null) n.set(m[1]!, (n.get(m[1]!) ?? 0) + 1);
      return original.call(this, entry);
    });
    return n;
  };

  it('UT-W230 a A・B・A・C・B', async () => {
    const n = counts();
    opened = await openViewer({ siteModel, siteMaps: [{ folder: 'building_1', infoXml, nvrs }] });
    for (const floor of [0, 1, 0, 2, 1]) await valueOf(opened.reader.request('siteMapTiles', { floor, nodes: [0] }, 'map').response);
    expect(Object.fromEntries(n)).toEqual({ '1': 1, '2': 2, '3': 1 });
  });

  it('UT-W230 b 同時に 2 回', async () => {
    const n = counts();
    opened = await openViewer({ siteModel, siteMaps: [{ folder: 'building_1', infoXml, nvrs }] });
    const r = await Promise.all([0, 0].map(() => opened!.reader.request('siteMapTiles', { floor: 0, nodes: [0] }, 'map').response));
    expect(r.map((x) => x.ok)).toEqual([true, true]);
    expect(Object.fromEntries(n)).toEqual({ '1': 1 });
  });

  it('UT-W230 c 失敗は控えない', async () => {
    const n = counts();
    opened = await openViewer({ siteModel, siteMaps: [{ folder: 'building_1', infoXml, nvrs }] });
    const codes = [];
    for (let i = 0; i < 2; i++) codes.push((await errorOf(opened.reader.request('siteMapTiles', { floor: 3, nodes: [0] }, 'map').response)).code);
    expect(codes).toEqual(['NVR_HASH', 'NVR_HASH']);
    expect(Object.fromEntries(n)).toEqual({ '4': 2 });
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

describe('UT-W242 SiteMapStore は読み込み中に追い出した階の失敗で、後から控えた階を消さない', () => {
  it('UT-W242 a・b', async () => {
    const loads: number[] = [];
    const rejects = new Map<number, (e: unknown) => void>();
    const store = new SiteMapStore((floor) => {
      loads.push(floor);
      if (floor === 0) return new Promise((_, reject) => rejects.set(0, reject));
      return Promise.resolve([siteTile(floor)]);
    });
    const first = store.get(0);
    await store.get(1);
    await store.get(2);
    // a. 階 0 は追い出された後に失敗する
    rejects.get(0)!(new Error('x'));
    await expect(first).rejects.toThrow('x');
    // b. 控えている 1・2 は読み直さない
    await store.get(1);
    await store.get(2);
    expect(loads).toEqual([0, 1, 2]);
  });
});

describe('UT-1326 siteMapCacheSize はサイト地図を持つ階を階名でまとめた最大の数と SITE_MAP_CACHE_SIZE の多い方', () => {
  it('UT-1326 a〜g', () => {
    const f = (name: string, has: boolean, n = 1) => Array.from({ length: n }, () => ({ name, siteMap: has ? {} : null }));
    const cases = [
      [...f('1F', true, 3), ...f('2F', true)],
      [...f('1F', true, 2), ...f('2F', true, 2)],
      [...f('1F', true), ...f('2F', true), ...f('3F', true)],
      f('1F', false, 3),
      [...f('1F', true, 2), ...f('1F', false, 2)],
      f('', true, 3),
      [],
    ];
    expect(cases.map(siteMapCacheSize)).toEqual([3, 2, 2, 2, 2, 3, 2]);
    expect(SITE_MAP_CACHE_SIZE).toBe(2);
  });
});

describe('UT-1327 同じ名の 3 階のサイト地図を順に求めても追い出し合わず、nvr の解凍は階ごとに 1 回', () => {
  it('UT-1327 A・B・C・A・B・C', async () => {
    const hashes = [1, 2, 3];
    const siteModel = floorsOf(hashes.map((h) => ({ name: 'F', zMin: h * 3, zMax: h * 3 + 3, geometryHash: h })));
    const infoXml = makeInfoXml({ floors: hashes.map((h) => ({ floorId: h, geometryHash: h })) });
    const nvrs = { '1': makeSiteMapNvr(4), '2': makeSiteMapNvr(4), '3': makeSiteMapNvr(4) };
    const n = new Map<string, number>();
    const original = ZipReader.prototype.readBuffer;
    vi.spyOn(ZipReader.prototype, 'readBuffer').mockImplementation(function (this: ZipReader, entry) {
      const m = /maps-(\d+)\.nvr$/.exec(typeof entry === 'number' ? '' : entry.name);
      if (m !== null) n.set(m[1]!, (n.get(m[1]!) ?? 0) + 1);
      return original.call(this, entry);
    });
    opened = await openViewer({ siteModel, siteMaps: [{ folder: 'building_1', infoXml, nvrs }] });
    for (const floor of [0, 1, 2, 0, 1, 2]) await valueOf(opened.reader.request('siteMapTiles', { floor, nodes: [0] }, 'map').response);
    expect(Object.fromEntries(n)).toEqual({ '1': 1, '2': 1, '3': 1 });
  });
});
