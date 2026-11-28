// 格子・補い・盛りと掘り(詳細設計 §11.3.4・§11.3.5)。期待値は手計算。
import { describe, expect, it } from 'vitest';
import type { Vec2 } from '../../../src/renderer/volume/polygon.ts';
import { polygonArea, translate } from '../../../src/renderer/volume/polygon.ts';
import { VolumeAccumulator } from '../../../src/renderer/volume/volume-accumulator.ts';
import { cellWeights, computeOrigin, fillGaps, gridSpec, sumVolume, type GridSpec } from '../../../src/renderer/volume/volume-grid.ts';

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0] as const;

describe('UT-913 格子はサイト座標の格子の大きさの倍数の線に置き、外接矩形を線へ広げる', () => {
  const poly: Vec2[] = [
    [0.05, -0.17],
    [1.23, -0.17],
    [1.23, 0.42],
    [0.05, 0.42],
  ];
  it.each([
    [[0, 0], [0.0, -0.2], [0.6, 0.1]],
    [[1_000_000, 2_000_000], [1_000_000.0, 1_999_999.8], [1_000_000.6, 2_000_000.1]],
  ] as const)('ずらし %j', (shift, start, o) => {
    const p = poly.map(([x, y]): Vec2 => [x + shift[0], y + shift[1]]);
    const origin = computeOrigin(p, 0.1, [], 0);
    expect(origin[0]).toBeCloseTo(o[0], 6);
    expect(origin[1]).toBeCloseTo(o[1], 6);
    const g = gridSpec(translate(p, origin[0], origin[1]), 0.1);
    expect([g.cols, g.rows]).toEqual([13, 7]);
    expect(Math.abs(g.x0 - -0.6)).toBeLessThan(1e-9);
    expect(Math.abs(g.y0 - -0.3)).toBeLessThan(1e-9);
    expect(origin[0] + g.x0).toBeCloseTo(start[0], 6);
    expect(origin[1] + g.y0).toBeCloseTo(start[1], 6);
  });
});

describe('UT-916 補いは 8 近傍の前の走査の値の平均で、埋まるまで繰り返す', () => {
  const grid = (cols: number, rows: number): GridSpec => ({ x0: 0, y0: 0, cellSize: 1, cols, rows });
  const run = (cols: number, rows: number, values: (number | null)[], used = values.map(() => 1)) => {
    const top = Float32Array.from(values.map((v) => v ?? Number.NaN));
    const has = Uint8Array.from(values.map((v) => (v === null ? 0 : 1)));
    const filled = new Uint8Array(values.length);
    const ok = fillGaps(grid(cols, rows), Uint8Array.from(used), has, top, filled);
    const n = used.reduce((s, u) => s + u, 0);
    return { ok, top: [...top], ratio: filled.reduce((s: number, f) => s + f, 0) / n };
  };
  it('a・b・c・d', () => {
    expect(run(4, 1, [5, null, null, 9])).toEqual({ ok: true, top: [5, 5, 9, 9], ratio: 0.5 });
    expect(run(5, 1, [5, null, null, null, 9])).toEqual({ ok: true, top: [5, 5, 7, 9, 9], ratio: 0.6 });
    const c = run(3, 3, [1, 2, 3, 4, null, 5, 6, 7, 8]);
    expect(c.top[4]).toBe(4.5);
    // d: 2 行 2 列 [[5, 空], [重み 0, 9]](行 0 が上に書いた行)。
    const d = run(2, 2, [5, null, null, 9], [1, 1, 0, 1]);
    expect(d.top[1]).toBe(7);
    expect(Number.isNaN(d.top[2])).toBe(true);
    expect(d.ratio).toBeCloseTo(1 / 3, 12);
  });
  it('e. すべて空は noPoints', () => {
    expect(run(2, 1, [null, null]).ok).toBe(false);
    const poly: Vec2[] = [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ];
    const acc = new VolumeAccumulator({ origin: [0, 0, 0], polygon: poly, grid: gridSpec(poly, 0.5), base: { kind: 'horizontal', height: 0 }, ceiling: null, matrices: [IDENTITY], maxBytes: 1e9 });
    expect(acc.finish()).toEqual({ ok: false, reason: 'noPoints' });
  });
});

describe('UT-917 盛りと掘りは重みの重心の底面で数え、最大の高さは点のある格子だけ', () => {
  const sums = (poly: Vec2[], cs: number, plane: { a: number; b: number; c: number }, tops: (number | null)[]) => {
    const g = gridSpec(poly, cs);
    const w = cellWeights(g, poly);
    const top = Float32Array.from(tops.map((t) => t ?? Number.NaN));
    const filled = new Uint8Array(tops.length);
    const used = Uint8Array.from(w.status, (s) => (s === 0 ? 0 : 1));
    expect(fillGaps(g, used, Uint8Array.from(tops.map((t) => (t === null ? 0 : 1))), top, filled)).toBe(true);
    return { s: sumVolume(g, w, plane, top, filled), top, area: polygonArea(poly) };
  };
  it('a. 正方形・格子 0.5・底面 z = 0.2 x', () => {
    const { s } = sums(
      [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
      ],
      0.5,
      { a: 0.2, b: 0, c: 0 },
      [1.05, 1.15, 0.05, -0.85],
    );
    expect(s.fill).toBeCloseTo(0.5, 6);
    expect(s.cut).toBeCloseTo(0.25, 6);
    expect(s.maxHeight).toBeCloseTo(1.0, 6);
  });
  it('b. 三角形・格子 1 m・底面は重心の高さ', () => {
    const poly: Vec2[] = [
      [0, 0],
      [1, 0],
      [0, 1],
    ];
    const { s, area } = sums(poly, 1, { a: 0.3, b: 0.6, c: 0 }, [1.3]);
    expect(s.fill).toBeCloseTo(0.5, 6);
    expect(Math.abs(s.weight - area)).toBeLessThan(1e-9);
  });
  it('c. 補った格子は最大の高さに含めない', () => {
    const poly: Vec2[] = [
      [0, 0],
      [2, 0],
      [2, 2],
      [0, 2],
    ];
    const { s, top, area } = sums(poly, 1, { a: -2, b: -2, c: 0 }, [-1, -3, -3, null]);
    expect(top[3]).toBeCloseTo(-7 / 3, 6);
    expect(s.maxHeight).toBeCloseTo(1, 6);
    expect(s.fill).toBeCloseTo(1 + 1 + 1 + 11 / 3, 5);
    expect(Math.abs(s.weight - area)).toBeLessThan(1e-9);
  });
});
