// shared/tile-grid.ts(詳細設計 §19.2.1、機能設計 §18.2.2)。期待値は手で決めた値と inference/tests/vectors/tile-grid.json の値で、本体の式を通さない。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Vec3 } from '../../src/shared/node-box.ts';
import {
  buildTileGrid,
  columnLetters,
  outputOrigin,
  outputOriginUnits,
  parseTileName,
  quantizeOrigin,
  serpentineOrder,
  siteToTile,
  tileAt,
  tileName,
  tileToSite,
} from '../../src/shared/tile-grid.ts';

const G = buildTileGrid([25, 15, 3], 10, 1);
const at = (grid: typeof G, x: number, y: number): string => {
  const t = tileAt(grid, x, y);
  return tileName(t.col, t.row);
};
const tile = (grid: typeof G, name: string) => grid.tiles.find((t) => t.name === name)!;
const near = (a: Vec3, b: readonly number[], tol: number): void => {
  for (let i = 0; i < 3; i++) expect(Math.abs(a[i]! - b[i]!)).toBeLessThanOrEqual(tol);
};

describe('UT-2400 25 m × 15 m の範囲は 3 × 2 のタイルに分かれ、端のタイルが残りの幅で、高さには分けない', () => {
  it('芯と広げた範囲', () => {
    expect([G.cols, G.rows]).toEqual([3, 2]);
    expect(G.tiles.map((t) => t.name)).toEqual(['A1', 'B1', 'C1', 'A2', 'B2', 'C2']);
    expect(['A1', 'B1', 'C1'].map((n) => [tile(G, n).core.min[0], tile(G, n).core.max[0]])).toEqual([[-12.5, -2.5], [-2.5, 7.5], [7.5, 12.5]]);
    expect(['A1', 'A2'].map((n) => [tile(G, n).core.min[1], tile(G, n).core.max[1]])).toEqual([[-7.5, 2.5], [2.5, 7.5]]);
    for (const t of G.tiles) expect([t.core.min[2], t.core.max[2]]).toEqual([0, 3]);
    expect(tile(G, 'A1').range).toEqual({ min: [-13.5, -8.5, -1], max: [-1.5, 3.5, 4] });
  });
});

describe('UT-2401 辺が s のちょうど倍なら端の列を増やさず、少しでも超えれば残りの幅の列が 1 つ増える', () => {
  it('a〜d', () => {
    const a = buildTileGrid([20, 10, 3], 10, 1);
    expect(a.cols).toBe(2);
    expect(tile(a, 'B1').core.max[0]).toBe(10);
    const b = buildTileGrid([20.5, 10, 3], 10, 1);
    expect(b.cols).toBe(3);
    expect(tile(b, 'C1').core.max[0] - tile(b, 'C1').core.min[0]).toBeCloseTo(0.5, 12);
    const c = buildTileGrid([10, 10, 3], 10, 1);
    expect(c.cols).toBe(1);
    expect([tile(c, 'A1').core.min[0], tile(c, 'A1').core.max[0]]).toEqual([-5, 5]);
    expect(buildTileGrid([10, 5, 3], 10, 1).rows).toBe(1);
  });
});

describe('UT-2402 tileAt は境の上の点を大きい側に入れ、範囲の最も大きい辺の上の点を最後の列と行に入れる', () => {
  it('a〜e', () => {
    expect(at(G, -2.5, 0)).toBe('B1');
    expect(at(G, -2.5 - 1e-9, 0)).toBe('A1');
    expect(at(G, 12.5, 7.5)).toBe('C2');
    expect(at(G, -12.5, -7.5)).toBe('A1');
    expect(at(G, 7.5, 2.5)).toBe('C2');
  });
  it('f. tile-grid.json の tileAt の例の全部', () => {
    const cases = vectors().tileAt;
    expect(cases.length).toBeGreaterThan(0);
    for (const c of cases) expect(at(buildTileGrid(c.size, c.tileSize, 1), c.point[0], c.point[1]), c.note).toBe(c.name);
  });
});

describe('UT-2403 タイルの名前は列を 0 を持たない 26 進、行を 1 から数え、parseTileName は大文字と 1 以上の行だけを受ける', () => {
  it('名前', () => {
    expect([0, 25, 26, 51, 52, 701, 702].map(columnLetters)).toEqual(['A', 'Z', 'AA', 'AZ', 'BA', 'ZZ', 'AAA']);
    expect(tileName(0, 0)).toBe('A1');
    expect(tileName(0, 2)).toBe('A3');
  });
  it('parseTileName', () => {
    expect(parseTileName('B3')).toEqual({ col: 1, row: 2 });
    expect(parseTileName('AA1')).toEqual({ col: 26, row: 0 });
    expect(parseTileName('ZZ12')).toEqual({ col: 701, row: 11 });
    for (const bad of ['b3', 'B0', 'B', '3', 'B-1', 'B1.5', '', 'A 1']) expect(parseTileName(bad), bad).toBeNull();
  });
});

describe('UT-2404 蛇行の順は奇数の行を列の小さい順、偶数の行を大きい順に並べる', () => {
  const names = (cols: number, rows: number) => serpentineOrder(cols, rows).map((t) => tileName(t.col, t.row));
  it('a〜d', () => {
    expect(names(3, 2)).toEqual(['A1', 'B1', 'C1', 'C2', 'B2', 'A2']);
    expect(names(3, 3)).toEqual(['A1', 'B1', 'C1', 'C2', 'B2', 'A2', 'A3', 'B3', 'C3']);
    expect(names(1, 3)).toEqual(['A1', 'A2', 'A3']);
    expect(names(2, 1)).toEqual(['A1', 'B1']);
  });
});

describe('UT-2405 サイト座標と R の行き来は鉛直の軸の周りの −yaw の回転と c の差し引きで、往復で元に戻る', () => {
  const center: Vec3 = [100, 50, 2];
  it('a. yaw 0 b. yaw 90°', () => {
    expect(siteToTile([103, 49, 5], { center, yaw: 0 })).toEqual([3, -1, 3]);
    near(siteToTile([100, 51, 2], { center, yaw: Math.PI / 2 }), [1, 0, 0], 1e-12);
  });
  it('c. yaw 30° の 100 点の往復', () => {
    const frame = { center, yaw: Math.PI / 6 };
    for (let i = 0; i < 100; i++) {
      const p: Vec3 = [100 + Math.sin(i) * 300, 50 + Math.cos(i * 1.7) * 200, (i % 7) - 3];
      near(tileToSite(siteToTile(p, frame), frame), p, 1e-9);
    }
  });
  it('d. tile-grid.json の回した箱の例', () => {
    const cases = vectors().rotated;
    expect(cases.length).toBeGreaterThan(0);
    for (const c of cases) {
      near(siteToTile(c.site, { center: c.center, yaw: c.yaw }), c.r, 1e-9);
      near(tileToSite(c.r, { center: c.center, yaw: c.yaw }), c.site, 1e-9);
    }
  });
});

describe('UT-2406 outputOrigin は芯の中心を 0.1 mm の格子へ丸めた R の点で、ベクトルと一致する', () => {
  it('a. UT-2400 の A1', () => {
    expect(outputOrigin(tile(G, 'A1').core)).toEqual([-7.5, -2.5, 1.5]);
  });
  it('b. 端数の辺の A1 と B1', () => {
    const g = buildTileGrid([12.34567, 10, 2.5], 10, 1);
    for (const n of ['A1', 'B1']) {
      const core = tile(g, n).core;
      const o = outputOrigin(core);
      const q = outputOriginUnits(core);
      for (let i = 0; i < 3; i++) {
        expect(Number.isInteger(q[i])).toBe(true);
        expect(o[i]).toBe(q[i]! / 10_000);
        expect(Math.abs(o[i]! - (core.min[i]! + core.max[i]!) / 2)).toBeLessThanOrEqual(5e-5 + 1e-12);
      }
    }
  });
  it('c. tile-grid.json の出力の原点の例の全部(整数で比べる)', () => {
    const cases = vectors().outputOrigin;
    expect(cases.length).toBeGreaterThan(0);
    for (const c of cases) expect(outputOriginUnits(tile(buildTileGrid(c.size, c.tileSize, 1), c.tile).core), c.note).toEqual(c.q);
  });
});

interface GridVector {
  readonly note: string;
  readonly size: Vec3;
  readonly tileSize: number;
  readonly overlap: number;
  readonly cols: number;
  readonly rows: number;
  readonly tiles: readonly { name: string; col: number; row: number; core: { min: Vec3; max: Vec3 }; expanded: { min: Vec3; max: Vec3 } }[];
}
interface Vectors {
  readonly grids: readonly GridVector[];
  readonly names: readonly { col: number; row: number; name: string }[];
  readonly serpentine: readonly { cols: number; rows: number; order: string[] }[];
  readonly tileAt: readonly { note: string; size: Vec3; tileSize: number; point: [number, number]; name: string }[];
  readonly outputOrigin: readonly { note: string; size: Vec3; tileSize: number; tile: string; q: Vec3 }[];
  readonly rotated: readonly { note: string; center: Vec3; yaw: number; site: Vec3; r: Vec3 }[];
}
const vectors = (): Vectors => JSON.parse(readFileSync(join(process.cwd(), 'inference/tests/vectors/tile-grid.json'), 'utf8')) as Vectors;

describe('UT-2407 tile-grid.json の格子・名前・蛇行の順の例が vitest で全部一致する(pytest と同じベクトル)', () => {
  it('格子・名前・蛇行の順', () => {
    const v = vectors();
    for (const part of [v.grids, v.names, v.serpentine]) expect(part.length).toBeGreaterThan(0);
    for (const g of v.grids) {
      const grid = buildTileGrid(g.size, g.tileSize, g.overlap);
      expect([grid.cols, grid.rows], g.note).toEqual([g.cols, g.rows]);
      expect(grid.tiles.length).toBe(g.tiles.length);
      g.tiles.forEach((t, i) => {
        const got = grid.tiles[i]!;
        expect([got.name, got.col, got.row]).toEqual([t.name, t.col, t.row]);
        near(got.core.min, t.core.min, 1e-9);
        near(got.core.max, t.core.max, 1e-9);
        near(got.range.min, t.expanded.min, 1e-9);
        near(got.range.max, t.expanded.max, 1e-9);
      });
    }
    for (const n of v.names) {
      expect(tileName(n.col, n.row)).toBe(n.name);
      expect(parseTileName(n.name)).toEqual({ col: n.col, row: n.row });
    }
    for (const s of v.serpentine) expect(serpentineOrder(s.cols, s.rows).map((t) => tileName(t.col, t.row))).toEqual(s.order);
  });
});

describe('UT-W1300 tile-grid.ts の分岐(最後の列と行・頭打ち・名前の桁上がり・回した箱)', () => {
  it('1 × 1・1 × n・n × 1 の格子と tileAt の端', () => {
    const one = buildTileGrid([4, 4, 2], 10, 0.5);
    expect([one.cols, one.rows, one.tiles.length]).toEqual([1, 1, 1]);
    expect(at(one, 100, -100)).toBe('A1');
    const col = buildTileGrid([4, 30, 2], 10, 1);
    expect([col.cols, col.rows]).toEqual([1, 3]);
    expect(at(col, 0, 15)).toBe('A3');
    expect(at(col, 0, 1e6)).toBe('A3');
    const row = buildTileGrid([30, 4, 2], 10, 1);
    expect([row.cols, row.rows]).toEqual([3, 1]);
    expect(at(row, -1e6, 0)).toBe('A1');
    expect(at(row, -15 - 1e-9, 0)).toBe('A1');
    for (const g of [one, col, row]) for (const t of g.tiles) for (const v of [...t.core.min, ...t.core.max, ...t.range.min, ...t.range.max]) expect(Number.isFinite(v)).toBe(true);
  });
  it('名前の 1〜3 桁と parseTileName の拒む形', () => {
    expect(columnLetters(0)).toBe('A');
    expect(columnLetters(27)).toBe('AB');
    expect(columnLetters(18_277)).toBe('ZZZ');
    expect(parseTileName('ZZZ1')).toEqual({ col: 18_277, row: 0 });
    for (const bad of [null, 3, undefined, 'A01', 'AAAAA1', 'A1234567', '1A', 'Ａ1', 'A1 ']) expect(parseTileName(bad)).toBeNull();
  });
  it('丸めの 0 から遠い側と負の 0、yaw 0 と非 0', () => {
    expect(quantizeOrigin(0.00005)).toBe(1);
    expect(quantizeOrigin(-0.00005)).toBe(-1);
    expect(Object.is(quantizeOrigin(-0.00001), 0)).toBe(true);
    expect(quantizeOrigin(0)).toBe(0);
    const p: Vec3 = [3, 4, 5];
    expect(siteToTile(p, { center: [0, 0, 0], yaw: 0 })).toEqual(p);
    near(siteToTile(p, { center: [1, 1, 1], yaw: Math.PI }), [-2, -3, 4], 1e-12);
  });
});
