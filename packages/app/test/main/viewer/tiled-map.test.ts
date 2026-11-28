// main/viewer/tiled-map.ts(詳細設計 §21.3.5、機能設計 §20.5.5。単体試験仕様 test-unit/pano-map.yml)。行の形は kke の実物の tiled_maps(2026-11-04)を写す。
import { describe, expect, it } from 'vitest';
import { parseNvr } from '../../../src/main/ai/nvr.ts';
import { IvionError } from '../../../src/main/ivion-client.ts';
import type { ByteSink, DataRef } from '../../../src/main/site-session.ts';
import { fetchTiledEntry, parseTiledIndex, parseTiledMaps, readTiledIndex, splitTiledMap, tiledIndexTail, tiledInfo, tiledMapPrefix } from '../../../src/main/viewer/tiled-map.ts';
import { makeNvr } from '../ai/pano-fixtures.ts';

const enc = (v: unknown): Uint8Array => new TextEncoder().encode(typeof v === 'string' ? v : JSON.stringify(v));
const S15 = Math.sin((15 * Math.PI) / 180);
const C15 = Math.cos((15 * Math.PI) / 180);
const row = (over: Record<string, unknown> = {}) => ({
  id: 2027,
  scs_location: [0.48, 13.69, -0.17],
  scs_orientation: [C15, 0, 0, S15],
  file_path: 'data/7/datasets_web/bundle_x/maps/building_1/maps-3.nvr',
  storage_file_path: '7/datasets_web/bundle_x/maps/building_1/maps-3.nvr',
  file_name: '',
  type: 'TILED_PYRAMID',
  map_size_m: 81.92,
  tile_size_px: 256,
  max_depth: 5,
  quadtree: '582c2841ad3',
  outdoor: false,
  floor_id: 3005,
  bundle_id: 896,
  ...over,
});

describe('UT-2981 parseTiledMaps は tiled_maps の使える行だけを諸元へ写し、yaw を四元数の z 回りの角にする', () => {
  it('a kke の形の行', () => {
    const [r] = parseTiledMaps(enc([row()]), 7);
    expect(r).toMatchObject({ id: 2027, floorId: '3005', center: [0.48, 13.69, -0.17], sizeM: 81.92, tilePx: 256, depth: 5, quadtree: '582c2841ad3', storagePath: '7/datasets_web/bundle_x/maps/building_1/maps-3.nvr', nodeCount: 18 });
    expect(r!.yaw).toBeCloseTo(Math.PI / 6, 12);
    expect(Object.keys(tiledInfo(r!)).sort()).toEqual(['center', 'depth', 'floorId', 'id', 'quadtree', 'sizeM', 'tilePx', 'yaw']);
  });
  it('b 使えない行は外す', () => {
    const bad = [
      row({ type: 'IMAGE' }),
      row({ outdoor: true }),
      row({ quadtree: 'f' }),
      row({ storage_file_path: '8/datasets_web/bundle_x/maps/building_1/maps-3.nvr' }),
      row({ map_size_m: 0 }),
      row({ tile_size_px: -1 }),
      row({ max_depth: 13 }),
      row({ scs_location: [1, 2] }),
      row({ scs_orientation: [1, 0, 0] }),
      row({ floor_id: null }),
      row({ id: 'x' }),
      1,
    ];
    expect(parseTiledMaps(enc(bad), 7)).toEqual([]);
    expect(parseTiledMaps(enc([row({ floor_id: 'F1' })]), 7)[0]!.floorId).toBe('F1');
  });
  it('c 配列でない・JSON でない本文は空', () => {
    expect(parseTiledMaps(enc({ a: 1 }), 7)).toEqual([]);
    expect(parseTiledMaps(enc('{'), 7)).toEqual([]);
  });
});

describe('UT-2982 tiledMapPrefix は storage_file_path の 2〜3 番目の区間を署名の接頭辞にし、形の違うパスは null', () => {
  it('a・b', () => {
    expect(tiledMapPrefix('7/datasets_web/bundle_x/maps/building_1/maps-3.nvr', 7)).toBe('datasets_web/bundle_x');
    for (const p of ['8/datasets_web/bundle_x/maps/maps-3.nvr', '7/datasets_web/maps-3.nvr', '7/datasets_web/../maps/maps-3.nvr', '7/datasets_web/bundle_x/maps/map.png']) expect(tiledMapPrefix(p, 7)).toBeNull();
  });
});

describe('UT-2983 splitTiledMap は .nvr をエントリの列に分け、エントリの数が四分木のノードの数と違えば null', () => {
  const entries = [1, 2, 3, 4, 5].map((n) => Uint8Array.from([0x89, n, n]));
  it('a 正しい .nvr', () => {
    expect(splitTiledMap(makeNvr(entries), 5)?.map((e) => [...e])).toEqual(entries.map((e) => [...e]));
  });
  it('b 数が違う・c 壊れている', () => {
    expect(splitTiledMap(makeNvr(entries), 4)).toBeNull();
    const broken = makeNvr(entries);
    broken[broken.byteLength - 20]! ^= 0xff;
    expect(splitTiledMap(broken, 5)).toBeNull();
  });
  it('d parseNvr はエントリの数の型を見たまま', () => {
    const eq = Array.from({ length: 160 }, (_, i) => Uint8Array.from([i]));
    expect(parseNvr(makeNvr(eq))?.format).toBe('equirect');
    expect(parseNvr(makeNvr(entries))).toBeNull();
  });
});

const ENTRIES = [Uint8Array.from([0x89, 1, 1]), new Uint8Array(0), Uint8Array.from([0x89, 3])];
const tailOf = (nvr: Uint8Array, n: number): Uint8Array => nvr.subarray(nvr.byteLength - tiledIndexTail(n));

describe('UT-4701 parseTiledIndex は末尾のサイズ表とフッタをエントリの位置と長さにし、形が合わなければ null', () => {
  const nvr = makeNvr(ENTRIES);
  it('a 正しい末尾', () => {
    expect(tiledIndexTail(3)).toBe(54);
    expect(parseTiledIndex(tailOf(nvr, 3), nvr.byteLength, 3)).toEqual({ offsets: [4, 7, 7], sizes: [3, 0, 2] });
  });
  it('b 末尾の長さ違い・RVN 違い・件数違い・合計違い・全長が足りない', () => {
    expect(parseTiledIndex(nvr.subarray(nvr.byteLength - 50), nvr.byteLength, 3)).toBeNull();
    const rvn = Uint8Array.from(tailOf(nvr, 3));
    rvn[rvn.length - 1] = 0;
    expect(parseTiledIndex(rvn, nvr.byteLength, 3)).toBeNull();
    const four = makeNvr([...ENTRIES, ENTRIES[0]!]);
    expect(parseTiledIndex(four.subarray(four.byteLength - 54), four.byteLength, 3)).toBeNull();
    expect(parseTiledIndex(tailOf(nvr, 3), nvr.byteLength + 1, 3)).toBeNull();
    expect(parseTiledIndex(tailOf(nvr, 3), 57, 3)).toBeNull();
  });
});

describe('UT-4702 readTiledIndex は probe と末尾の範囲の 2 回で目次を読み、fetchTiledEntry はエントリの範囲だけを読む', () => {
  const nvr = makeNvr(ENTRIES);
  const fake = (bytes: Uint8Array, short = false) => {
    const calls: string[] = [];
    return {
      calls,
      probe: async (_d: number, ref: DataRef) => (calls.push(`probe ${'sitePath' in ref ? ref.sitePath : ''}`), { size: bytes.byteLength, etag: null }),
      fetchTo: async (_d: number, ref: DataRef, offset: number, size: number, sink: ByteSink) => {
        calls.push(`range ${offset}+${size}`);
        const part = bytes.subarray(offset, offset + (short ? size - 1 : size));
        await sink.write(part);
        return { length: part.byteLength, sha256: '', etag: null, total: bytes.byteLength };
      },
    };
  };
  const row = { storagePath: '7/datasets_web/bundle_b/maps/building_1/maps-1.nvr', nodeCount: 3 };
  const signal = new AbortController().signal;
  it('a 目次とエントリ', async () => {
    const src = fake(nvr);
    const index = await readTiledIndex(src, row, signal);
    expect(index).toEqual({ offsets: [4, 7, 7], sizes: [3, 0, 2], probe: { size: nvr.byteLength, etag: null } });
    expect([...(await fetchTiledEntry(src, row, index!, 2, signal))]).toEqual([0x89, 3]);
    expect((await fetchTiledEntry(src, row, index!, 1, signal)).byteLength).toBe(0);
    expect(src.calls).toEqual([`probe ${row.storagePath}`, `range ${nvr.byteLength - 54}+54`, 'range 7+2']);
  });
  it('b 全長が足りなければ null・届いた長さが違えば invalid', async () => {
    expect(await readTiledIndex(fake(nvr.subarray(0, 50)), row, signal)).toBeNull();
    await expect(readTiledIndex(fake(nvr, true), row, signal)).rejects.toBeInstanceOf(IvionError);
  });
});
