// floor-map-tiles.ts(詳細設計 §21.4.9、機能設計 §20.5.5。単体試験仕様 test-unit/pano-map.yml)。
import { describe, expect, it } from 'vitest';
import { parseQuadtree } from '../../../src/shared/tiled-map.ts';
import type { TiledMapInfo } from '../../../src/shared/viewer-api.ts';
import { applyAffine } from '../../../src/renderer/view/floor-map-geom.ts';
import { chooseTileLevel, tileDrawPlan, tilePlacement, tileSide, tiledBounds, tiledMapForFloor, visibleTiles } from '../../../src/renderer/view/floor-map-tiles.ts';

const info = (over: Partial<TiledMapInfo> = {}): TiledMapInfo => ({ id: 1, floorId: '3005', center: [10, 20, 0], yaw: 0, sizeM: 8, tilePx: 256, depth: 2, quadtree: 'fffff', ...over });
const close = (a: readonly number[], b: readonly number[]): void => a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, 9));

describe('UT-2989 tilePlacement は根の中心から左上の角を置いて段の一辺で画素を写し、根の中心のまわりに yaw だけ回す。tiledBounds は葉の範囲', () => {
  it('a 根・b 段 1・c yaw 90°・d 右下の子だけ', () => {
    const nodes = parseQuadtree('f', 1)!;
    const root = tilePlacement(info(), nodes[0]!);
    close(applyAffine(root, 0, 0), [6, 24]);
    close(applyAffine(root, 256, 256), [14, 16]);
    expect(tileSide(info(), 1)).toBe(4);
    close(applyAffine(tilePlacement(info(), nodes[2]!), 0, 0), [10, 24]);
    close(applyAffine(tilePlacement(info({ yaw: Math.PI / 2 }), nodes[0]!), 0, 0), [6, 16]);
    const only = parseQuadtree('8', 1)!;
    expect(tiledBounds(info(), only)).toEqual({ x0: 10, y0: 16, x1: 14, y1: 20 });
    expect(tiledBounds(info(), [])).toBeNull();
  });
});

describe('UT-2990 chooseTileLevel・visibleTiles・tileDrawPlan・tiledMapForFloor', () => {
  it('a 段の選び方', () => {
    const k = info({ sizeM: 81.92, depth: 5 });
    expect([0.5, 0.04, 0.001].map((m) => chooseTileLevel(k, m))).toEqual([0, 3, 5]);
  });
  it('b 見える範囲の左上の孫だけ', () => {
    const nodes = parseQuadtree('fffff', 2)!;
    // 根の左上の角 (6, 24) の近くの 1 m 四方。
    const got = visibleTiles(info(), nodes, 2, [[6.2, 23.8], [6.8, 23.8], [6.2, 23.2], [6.8, 23.2]]);
    expect(got.map((k) => [nodes[k]!.level, nodes[k]!.col, nodes[k]!.row])).toEqual([[2, 0, 0]]);
    expect(visibleTiles(info(), nodes, 0, [[6.2, 23.8], [6.8, 23.2]])).toEqual([0]);
    expect(visibleTiles(info(), nodes, 2, [[100, 100], [101, 101]])).toEqual([]);
  });
  it('c 読めていない孫は根の 1/4 で代わりに描く', () => {
    const nodes = parseQuadtree('fffff', 2)!;
    const grand = nodes.findIndex((n) => n.level === 2 && n.col === 3 && n.row === 1);
    expect(tileDrawPlan(nodes, [grand], (k) => k === 0)).toEqual([{ target: grand, source: 0, u: 0.75, v: 0.25, size: 0.25 }]);
    expect(tileDrawPlan(nodes, [grand], () => false)).toEqual([]);
    expect(tileDrawPlan(nodes, [grand], () => true)[0]).toMatchObject({ source: grand, size: 1 });
  });
  it('d 階の id で引く', () => {
    const t = [info({ floorId: '3005' }), info({ id: 2, floorId: '3004' })];
    expect(tiledMapForFloor(t, { id: '3005' })?.id).toBe(1);
    expect(tiledMapForFloor(t, { id: null })).toBeNull();
    expect(tiledMapForFloor(t, undefined)).toBeNull();
  });
});
