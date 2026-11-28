// renderer/app/mesh-tiled/tile-map-geom.ts の地図の座標・当たり・矩形の選択(詳細設計 §19.5.5)。値を直接渡す。
import { describe, expect, it } from 'vitest';
import { buildTileGrid, tileAt, tileName } from '../../../../src/shared/tile-grid.ts';
import { fromMap, hitTile, mapTransform, MAP_NAME_MIN_PX, rectTiles, showTileName, tileOutline, toMap } from '../../../../src/renderer/app/mesh-tiled/tile-map-geom.ts';

const grid = buildTileGrid([25, 15, 3], 10, 1);
const corners = (w: number, d: number): [number, number][] => [
  [-w / 2, -d / 2],
  [w / 2, -d / 2],
  [w / 2, d / 2],
  [-w / 2, d / 2],
];
const inFrame = (p: readonly [number, number], w: number, h: number): boolean => p[0] >= -1e-9 && p[0] <= w + 1e-9 && p[1] >= -1e-9 && p[1] <= h + 1e-9;

describe('UT-2540 地図はサイトの北を上にして yaw で回した格子を枠に収め、当たりは tileAt で main と同じに決める', () => {
  it('a. yaw 0 の 3 × 2 を 300 × 200 px の枠へ: 外接の矩形が枠に収まり、北(+Y)が上', () => {
    const t = mapTransform(grid.size, 0, 300, 200);
    const px = corners(25, 15).map(([x, y]) => toMap(t, x, y));
    for (const p of px) expect(inFrame(p, 300, 200)).toBe(true);
    // 横の 25 m が 300 px に当たる(12 px/m)。
    expect(t.scale).toBe(12);
    const south = toMap(t, 0, -7.5);
    const north = toMap(t, 0, 7.5);
    expect(north[1]).toBeLessThan(south[1]);
  });
  it('b. yaw 90° の同じ格子の 4 隅が枠の中で、R の +X がサイトの +Y(上)を向く', () => {
    const t = mapTransform(grid.size, Math.PI / 2, 300, 200);
    for (const [x, y] of corners(25, 15)) expect(inFrame(toMap(t, x, y), 300, 200)).toBe(true);
    const east = toMap(t, 10, 0);
    expect(east[1]).toBeLessThan(t.center[1]);
  });
  it('c. A1 と B1 の境の上の点を地図へ移して当てると B1(main の tileAt と同じ)', () => {
    const t = mapTransform(grid.size, 0, 300, 200);
    const p = toMap(t, -2.5, 0);
    expect(hitTile(t, grid, p[0], p[1])).toBe('B1');
    const at = tileAt(grid, -2.5, 0);
    expect(tileName(at.col, at.row)).toBe('B1');
  });
});

describe('UT-2541 矩形の選択は 4 隅を R へ戻した四角形と芯の交わりで決め、1 辺が 12 px 未満では名前を描かない', () => {
  const g = buildTileGrid([20, 20, 3], 10, 1);
  const t = mapTransform(g.size, Math.PI / 4, 400, 400);
  it('a. yaw 45° の格子で A1 の角(R の (−10, −10)、地図の下の端)だけをかすめる矩形は A1 を選ぶ', () => {
    const tip = toMap(t, -10, -10);
    const sel = rectTiles(t, g, [tip[0] - 5, tip[1] - 5], [tip[0] + 5, tip[1] - 2]);
    expect(sel).toEqual(['A1']);
    // B1 の外接の矩形の右下の角の近く(外接の矩形の中だが、B1 の四角形の外で、どの芯とも交わらない)。
    const b1 = tileOutline(t, g.tiles[1]!.core);
    const bx1 = Math.max(...b1.map((p) => p[0]));
    const by1 = Math.max(...b1.map((p) => p[1]));
    expect(rectTiles(t, g, [bx1 - 3, by1 - 3], [bx1 - 1, by1 - 1])).toEqual([]);
  });
  it('b. どの芯とも交わらない矩形は空', () => {
    expect(rectTiles(t, g, [0, 0], [10, 10])).toEqual([]);
  });
  it('c. タイルの 1 辺が 11.9 px は名前を描かず、12 px は描く', () => {
    expect(MAP_NAME_MIN_PX).toBe(12);
    const core = g.tiles[0]!.core;
    expect(showTileName({ scale: 1.19, center: [0, 0], yaw: 0 }, core)).toBe(false);
    expect(showTileName({ scale: 1.2, center: [0, 0], yaw: 0 }, core)).toBe(true);
  });
});

describe('UT-W1342 tile-map-geom.ts の分岐', () => {
  it('1 × 1 と 20 × 20 の格子、枠の縦長と横長で外接の矩形が枠に収まる', () => {
    for (const size of [
      [8, 6, 3],
      [200, 200, 3],
    ] as const) {
      const gg = buildTileGrid(size, 10, 1);
      for (const [w, h] of [
        [100, 400],
        [400, 100],
      ]) {
        const t = mapTransform(gg.size, 0.3, w!, h!, 4);
        for (const [x, y] of corners(size[0], size[1])) expect(inFrame(toMap(t, x, y), w!, h!)).toBe(true);
        const back = fromMap(t, ...toMap(t, 1.5, -2.5));
        expect(back[0]).toBeCloseTo(1.5, 9);
        expect(back[1]).toBeCloseTo(-2.5, 9);
      }
    }
  });
  it('範囲の外の当たりはタイルを返さない(x と y のどちらの外でも)', () => {
    const t = mapTransform(grid.size, 0, 300, 200);
    expect(hitTile(t, grid, -5, 100)).toBeNull();
    expect(hitTile(t, grid, 0, 100)).toBe('A1');
    expect(hitTile(t, grid, 150, 0)).toBeNull();
    expect(hitTile(t, grid, 150, 100)).toBe('B1');
  });
  it('矩形の向きが逆のドラッグでも同じに選び、幅か高さが 0 の矩形は空', () => {
    const t = mapTransform(grid.size, 0, 300, 200);
    const a = rectTiles(t, grid, [10, 10], [140, 190]);
    expect(rectTiles(t, grid, [140, 190], [10, 10])).toEqual(a);
    expect(a).toEqual(['A1', 'B1', 'A2', 'B2']);
    expect(rectTiles(t, grid, [10, 10], [10, 190])).toEqual([]);
  });
});
