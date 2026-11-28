// renderer/mesh-tiled/tile-estimate.ts の見積もり(詳細設計 §19.5.2)。UT-2520 の格子(W 25・D 15・H 3、s 10、w 1)で、ノードを直接渡す。
import { describe, expect, it } from 'vitest';
import type { Box3 } from '../../../src/shared/node-box.ts';
import { buildTileGrid } from '../../../src/shared/tile-grid.ts';
import { estimateIn, estimateTiles } from '../../../src/renderer/mesh-tiled/tile-estimate.ts';

const grid = buildTileGrid([25, 15, 3], 10, 1);
const frame = { center: [0, 0, 0] as const, yaw: 0 };
const node = (x0: number, x1: number): { siteBox: Box3; points: number } => ({ siteBox: { min: [x0, 0, 0], max: [x1, 1, 1] }, points: 1000 });
const byName = (est: ReturnType<typeof estimateTiles>): Record<string, { range: number; core: number }> => Object.fromEntries(grid.tiles.map((t, i) => [t.name, est[i]!]));

describe('UT-2521 tile-estimate はノードの点の数に広げた範囲と芯との交わりの割合を掛けて足す', () => {
  it('a. A1 の芯の中のノードは A1 の芯 1,000・広げた範囲 1,000', () => {
    const e = byName(estimateTiles(frame, grid, [node(-5, -4)]));
    expect(e['A1']).toEqual({ range: 1000, core: 1000 });
    expect(e['B1']).toEqual({ range: 0, core: 0 });
  });
  it('b. A1 と B1 の境をまたぐノードは芯 500 ずつ・広げた範囲 1,000 ずつ', () => {
    const e = byName(estimateTiles(frame, grid, [node(-3, -2)]));
    expect(e['A1']).toEqual({ range: 1000, core: 500 });
    expect(e['B1']).toEqual({ range: 1000, core: 500 });
  });
  it('c. 範囲の外のノードはどのタイルにも数えない。列は行優先の 6 件', () => {
    const est = estimateTiles(frame, grid, [node(20, 21)]);
    expect(est).toHaveLength(6);
    expect(est.every((x) => x.range === 0 && x.core === 0)).toBe(true);
    expect(estimateIn(frame, grid.tiles[0]!.core, [])).toBe(0);
  });
});
