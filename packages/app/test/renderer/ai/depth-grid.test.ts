// renderer/ai/depth-grid.ts の奥行きの格子と見えの分類(詳細設計 §15.7.2、機能設計 §14.9.3)。
// パノラマの位置 p = (0, 0, 0)・q = 恒等を既定とし、点の格子の位置は equirectPosition / equirectDirection で試験の中で別に決める。距離は m、dmin は mm。
import { describe, expect, it } from 'vitest';
import { createBitGrid, getBit, setBit } from '../../../src/shared/bit-grid.ts';
import { DEPTH_GRID_HEIGHT as H, DEPTH_GRID_WIDTH as W, equirectDirection, equirectPosition, type Quat, type Vec3 } from '../../../src/shared/pano-geometry.ts';
import {
  DEPTH_CELLS,
  DEPTH_MAX_MM,
  DepthGrid,
  Projector,
  VIS_HIDDEN,
  VIS_HIT,
  VIS_MISS,
  VIS_UNKNOWN,
  addPositions,
  classify,
  classifyProjected,
  inverseQuat,
  isUnknownCell,
  type DepthCells,
} from '../../../src/renderer/ai/depth-grid.ts';

const ORIGIN: Vec3 = [0, 0, 0];
const IDENTITY: Quat = [1, 0, 0, 0];
const cellOf = (x: number, y: number): number => y * W + x;
/** 格子 (x, y) の中心の方向に距離 d の点。 */
const pointAt = (x: number, y: number, d: number): number[] => equirectDirection(W, H, x + 0.5, y + 0.5).map((c) => c * d);
const grid = (points: readonly number[][], radius = 15): DepthGrid => {
  const g = new DepthGrid();
  addPositions(g, new Projector(ORIGIN, IDENTITY, radius), Float32Array.from(points.flat()));
  g.finish();
  return g;
};

describe('depth-grid', () => {
  it('UT-1740 点の局所の方向は q の逆で回し、0.5 m 未満と r より遠い点を写さない', () => {
    // a. z 軸まわり 90° の向きでは、サイトの (0, 5, 0) は局所の (5, 0, 0) の方向。
    const s = Math.SQRT1_2;
    const turned = new Projector(ORIGIN, [s, 0, 0, s], 15);
    expect(turned.project(0, 5, 0)).toBe(true);
    const [ex, ey] = equirectPosition(W, H, [5, 0, 0]);
    expect(turned.depthCell).toBe(cellOf(Math.floor(ex), Math.floor(ey)));
    expect(turned.d).toBeCloseTo(5, 6);
    // b. 0.5 と 15 だけ写る。
    // 単精度で丸まらないよう、軸の上の点にする(方向ごとに格子が違う)。
    const axes: [number, number, number][] = [
      [0.499, 0, 0],
      [0, 0.5, 0],
      [-15, 0, 0],
      [0, -15.001, 0],
    ];
    const g = grid(axes);
    expect([...g.count].reduce((a, b) => a + b, 0)).toBe(2);
    const cellOfPoint = (v: Vec3): number => {
      const [x, y] = equirectPosition(W, H, v);
      return cellOf(Math.floor(x), Math.floor(y));
    };
    expect(axes.map((v) => g.count[cellOfPoint(v)])).toEqual([0, 1, 1, 0]);
    const p = new Projector(ORIGIN, IDENTITY, 15);
    expect([0.499, 0.5, 15, 15.001].map((d) => p.project(d, 0, 0))).toEqual([false, true, true, false]);
  });

  it('UT-1741 格子ごとの dmin は mm の整数、点の数は 255 で頭打ち', () => {
    const many = (x: number, y: number, n: number): number[][] => Array.from({ length: n }, () => pointAt(x, y, 4));
    const g = grid([pointAt(100, 100, 3.0004), pointAt(100, 100, 3.2), ...many(200, 100, 256), ...many(300, 100, 255)]);
    expect(g.dmin).toBeInstanceOf(Uint16Array);
    expect(g.dmin[cellOf(100, 100)]).toBe(3000);
    expect(g.count[cellOf(100, 100)]).toBe(2);
    expect(g.count[cellOf(200, 100)]).toBe(255);
    expect(g.count[cellOf(300, 100)]).toBe(255);
  });

  it('UT-1742 近傍の 3 × 3 は横を輪にし、上下の端は wrapEquirectPixel で引く', () => {
    const three = (x: number, y: number, d: number): number[][] => [pointAt(x, y, d), pointAt(x, y, d), pointAt(x, y, d)];
    const g = grid([...three(2047, 500, 4), ...three(1124, 0, 6)]);
    // a. (0, 500) の左は (2,047, 500)。
    expect(g.near[cellOf(0, 500)]).toBe(4000);
    expect(isUnknownCell(g, cellOf(0, 500))).toBe(false);
    // b. (100, 0) の上は経度の反対側の (1,124, 0)。
    expect(g.near[cellOf(100, 0)]).toBe(6000);
    expect(isUnknownCell(g, cellOf(100, 0))).toBe(false);
    // 近傍の外は点が無いので不明。
    expect(isUnknownCell(g, cellOf(2, 500))).toBe(true);
    expect(g.near[cellOf(2, 500)]).toBe(DEPTH_MAX_MM);
  });

  it('UT-1743 不明は近傍の点が 3 未満か、奥行きの幅が max(0.3 m, near × 5%) を超えるとき', () => {
    // 近傍の 2 つの格子に、near の点 2 つと幅の分だけ遠い点 1 つを置く。
    const scene = (y: number, near: number, far: number | null, n = 3): number[][] => {
      const pts = [pointAt(500, y, near), pointAt(500, y, near)];
      if (n >= 3) pts.push(pointAt(501, y, far ?? near));
      return n === 2 ? pts.slice(0, 2) : pts;
    };
    const g = grid([...scene(100, 4, null, 2), ...scene(200, 4, null), ...scene(300, 4, 4.3), ...scene(400, 4, 4.301), ...scene(500, 10, 10.5), ...scene(600, 10, 10.501)]);
    const at = (y: number): boolean => isUnknownCell(g, cellOf(500, y));
    expect([100, 200, 300, 400, 500, 600].map(at)).toEqual([true, false, false, true, false, true]);
  });

  it('UT-1744 分類は 不明 → 隠れた → 縁 → 当たり → 当たらない の順', () => {
    const cells: DepthCells = { near: new Uint16Array(DEPTH_CELLS), unknown: createBitGrid(W, H) };
    const known = 1;
    const unknown = 2;
    setBit(cells.unknown, unknown, 0);
    cells.near[known] = 5000;
    cells.near[unknown] = 5000;
    const far = 3;
    cells.near[far] = 20_000;
    expect(classify(cells, unknown, 5, true, false)).toBe(VIS_UNKNOWN); // a
    expect(classify(cells, known, 5.1, true, false)).toBe(VIS_HIT); // b
    expect(classify(cells, known, 5.101, true, false)).toBe(VIS_HIDDEN); // c
    expect(classify(cells, far, 20.2, false, false)).toBe(VIS_MISS); // d(閾値 0.202 m)
    expect(classify(cells, far, 20.21, false, false)).toBe(VIS_HIDDEN); // e
    expect(classify(cells, known, 5, true, true)).toBe(VIS_UNKNOWN); // f
    expect(classify(cells, known, 5, true, false)).toBe(VIS_HIT); // g
    expect(classify(cells, known, 5, false, false)).toBe(VIS_MISS); // h
  });

  describe('UT-W950 depth-grid の分岐', () => {
    it('点 0 個は全部の格子が不明で near は上限', () => {
      const g = grid([]);
      expect(isUnknownCell(g, 0)).toBe(true);
      expect(isUnknownCell(g, DEPTH_CELLS - 1)).toBe(true);
      expect(g.near[cellOf(1000, 500)]).toBe(DEPTH_MAX_MM);
    });
    it('全点が近すぎれば格子に数えない', () => {
      const g = grid([pointAt(10, 10, 0.1), pointAt(20, 20, 0.3)]);
      expect([...g.count].every((c) => c === 0)).toBe(true);
    });
    it('65,535 mm を超える距離は dmin が頭打ち', () => {
      const g = grid([pointAt(700, 500, 70)], 100);
      expect(g.dmin[cellOf(700, 500)]).toBe(DEPTH_MAX_MM);
      expect(g.count[cellOf(700, 500)]).toBe(1);
    });
    it('dmin は小さい値だけで書き換わる', () => {
      const g = grid([pointAt(800, 500, 3), pointAt(800, 500, 5)]);
      expect(g.dmin[cellOf(800, 500)]).toBe(3000);
    });
    it('3 つの近傍の端の組(左右の端・上下の端・隅)', () => {
      const three = (x: number, y: number): number[][] => [pointAt(x, y, 4), pointAt(x, y, 4), pointAt(x, y, 4)];
      // 右の端 (2,047, 600) の右は (0, 600)。下の端 (10, 1,023) の下は (1,034, 1,023)。隅 (0, 0) の左上は (1,023, 0)。
      const g = grid([...three(0, 600), ...three(1034, 1023), ...three(1023, 0)]);
      expect(g.near[cellOf(2047, 600)]).toBe(4000);
      expect(g.near[cellOf(10, 1023)]).toBe(4000);
      expect(g.near[cellOf(0, 0)]).toBe(4000);
      expect(isUnknownCell(g, cellOf(2047, 600))).toBe(false);
    });
    it('写しの切り出しの画素は奥行きの格子の 2 倍で、和と縁の格子を引く', () => {
      const p = new Projector(ORIGIN, IDENTITY, 15);
      expect(p.project(...(pointAt(900, 400, 5) as [number, number, number]))).toBe(true);
      expect([p.cutX >> 1, p.cutY >> 1]).toEqual([900, 400]);
      const union = createBitGrid(4096, 2048);
      const edge = createBitGrid(4096, 2048);
      setBit(union, p.cutX, p.cutY);
      const cells: DepthCells = { near: new Uint16Array(DEPTH_CELLS).fill(5000), unknown: createBitGrid(W, H) };
      expect(classifyProjected(cells, p, union, edge)).toBe(VIS_HIT);
      setBit(edge, p.cutX, p.cutY);
      expect(getBit(edge, p.cutX, p.cutY)).toBe(true);
      expect(classifyProjected(cells, p, union, edge)).toBe(VIS_UNKNOWN);
    });
    it('四元数の逆は正規化した共役で、長さ 0 は恒等', () => {
      expect(inverseQuat([0, 0, 0, 0])).toEqual([1, 0, 0, 0]);
      const inv = inverseQuat([2, 0, 0, 2]);
      expect(inv[0]).toBeCloseTo(Math.SQRT1_2, 12);
      expect(inv[3]).toBeCloseTo(-Math.SQRT1_2, 12);
    });
  });
});
