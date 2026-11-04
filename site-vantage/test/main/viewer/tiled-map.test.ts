// main/viewer/tiled-map.ts(詳細設計 §21.3.5、機能設計 §20.5.5。単体試験仕様 test-unit/pano-map.yml)。行の形は kke の実物の tiled_maps(2026-11-04)を写す。
import { describe, expect, it } from 'vitest';
import { parseNvr } from '../../../src/main/ai/nvr.ts';
import { parseTiledMaps, splitTiledMap, tiledInfo, tiledMapPrefix } from '../../../src/main/viewer/tiled-map.ts';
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
