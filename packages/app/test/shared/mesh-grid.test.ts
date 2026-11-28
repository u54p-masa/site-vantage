// shared/mesh-grid.ts(詳細設計 §17.2.1・§17.7.5・§17.1.3・§17.5.6、機能設計 §16.4.3)。期待値は手で決めた値と inference/tests/vectors/mesh-grid.json。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { azElDirection, gridDirection, gridNeighbors, gridPixel, meshFaceDirection } from '../../src/shared/mesh-grid.ts';
import type { Vec3 } from '../../src/shared/node-box.ts';
import { wideFaceDirection } from '../../src/shared/pano-geometry.ts';

interface GridVectors {
  readonly pixelToDirection: { i: number; j: number; direction: Vec3 }[];
  readonly directionToPixel: { direction: Vec3; i: number; j: number }[];
  readonly neighbors: { i: number; j: number; cells: [number, number][] }[];
}
const vectors = (): GridVectors => JSON.parse(readFileSync(join(process.cwd(), 'inference/tests/vectors/mesh-grid.json'), 'utf8')) as GridVectors;

const angle = (a: Vec3, b: Vec3): number => {
  const d = (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (Math.hypot(...a) * Math.hypot(...b));
  return Math.acos(Math.min(1, Math.max(-1, d)));
};

describe('UT-2014 格子の画素と方向の式(サイトの軸、列は輪、行は 0〜1,023 に収める)', () => {
  it('a〜f 方向 → 画素', () => {
    expect(gridPixel([1, 0, 0])).toEqual([512, 1024]);
    expect(gridPixel([0, 1, 0])[1]).toBe(1536);
    expect(gridPixel([-1, 0, 0])[1]).toBe(0);
    expect(gridPixel([0, 0, 1])[0]).toBe(0);
    expect(gridPixel([0, 0, -1])[0]).toBe(1023);
    expect(gridPixel(azElDirection(-179.99, 0))[1]).toBe(0);
  });
  it('g 画素の中心の方向を求めて画素へ戻す', () => {
    for (const [i, j] of [
      [0, 0],
      [512, 1024],
      [1023, 2047],
    ] as const)
      expect(gridPixel(gridDirection(i, j))).toEqual([i, j]);
  });
  it('h mesh-grid.json の画素 ↔ 方向の全例', () => {
    const v = vectors();
    expect(v.pixelToDirection.length).toBeGreaterThan(0);
    for (const c of v.pixelToDirection) {
      const d = gridDirection(c.i, c.j);
      for (let k = 0; k < 3; k++) expect(Math.abs(d[k]! - c.direction[k]!), `${c.i},${c.j}`).toBeLessThanOrEqual(1e-9);
    }
    for (const c of v.directionToPixel) expect(gridPixel(c.direction), JSON.stringify(c.direction)).toEqual([c.i, c.j]);
  });
});

describe('UT-2015 3 × 3 の近傍は横を輪で、上下の端の外を経度を半周ずらした画素で引く', () => {
  const has = (cells: (readonly [number, number])[], i: number, j: number): boolean => cells.some((c) => c[0] === i && c[1] === j);
  it('a (500, 0) は列 2047・0・1 を含む', () => {
    const n = gridNeighbors(500, 0);
    for (const j of [2047, 0, 1]) expect(has(n, 500, j)).toBe(true);
  });
  it('b (500, 2047) は列 2046・2047・0', () => {
    const n = gridNeighbors(500, 2047);
    expect(n.filter((c) => c[0] === 500).map((c) => c[1])).toEqual([2046, 2047, 0]);
  });
  it('c (0, 100) の上の行の 3 つは (0, 1123)・(0, 1124)・(0, 1125)', () => {
    expect(gridNeighbors(0, 100).slice(0, 3)).toEqual([
      [0, 1123],
      [0, 1124],
      [0, 1125],
    ]);
  });
  it('d (1023, 2000) の下の行は (1023, 975)・(1023, 976)・(1023, 977)', () => {
    expect(gridNeighbors(1023, 2000).slice(6)).toEqual([
      [1023, 975],
      [1023, 976],
      [1023, 977],
    ]);
  });
  it('e mesh-grid.json の近傍の全例', () => {
    const v = vectors();
    expect(v.neighbors.length).toBeGreaterThan(0);
    for (const c of v.neighbors) expect(gridNeighbors(c.i, c.j).map((x) => [x[0], x[1]]), `${c.i},${c.j}`).toEqual(c.cells);
  });
});

describe('UT-2016 視野 110° の 6 面の方向は wideFaceDirection を向きなしで呼んだものと一致する', () => {
  const axes: Vec3[] = [];
  for (let f = 0; f < 6; f++) {
    it(`面 ${f}`, () => {
      // a 画素 (503, 503) と (504, 504) の方向の和の向き(面の中心)
      const a = meshFaceDirection(f, 503.5, 503.5);
      const b = meshFaceDirection(f, 504.5, 504.5);
      const center: Vec3 = [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
      const n = Math.hypot(...center);
      const axis = center.map((x) => Math.round(x / n)) as unknown as Vec3;
      expect(Math.abs(axis[0]) + Math.abs(axis[1]) + Math.abs(axis[2])).toBe(1);
      expect(angle(center, axis)).toBeLessThan(1e-9);
      expect(axes.some((x) => x[0] === axis[0] && x[1] === axis[1] && x[2] === axis[2])).toBe(false);
      axes.push(axis);
      // b 上端の中央の画素 (行 0、列 503) と a のなす角が 55°
      const top = meshFaceDirection(f, 504, 0);
      expect(Math.abs((angle(top, center) * 180) / Math.PI - 55)).toBeLessThan(0.1);
      // c 左上の角
      expect(meshFaceDirection(f, 0, 0)).toEqual(wideFaceDirection(1008, f, 0, 0));
    });
  }
});

describe('UT-W1102 格子の逆の写しの分岐(列の 2,048 の輪・負の方位・行の両端の収め)', () => {
  it('a +180° と b −180° は列 0', () => {
    expect(gridPixel(azElDirection(180, 0))[1]).toBe(0);
    expect(gridPixel(azElDirection(-180, 0))[1]).toBe(0);
  });
  it('c 仰角 +90° は行 0、d −90° は行 1023', () => {
    expect(gridPixel(azElDirection(30, 90))[0]).toBe(0);
    expect(gridPixel(azElDirection(30, -90))[0]).toBe(1023);
  });
  it('e 任意の大きさの方向は正規化した方向と同じ画素', () => {
    const d: Vec3 = [0.3, -0.7, 0.2];
    const n = Math.hypot(...d);
    for (const s of [1e-6, 3, 1e6]) expect(gridPixel([d[0] * s, d[1] * s, d[2] * s])).toEqual(gridPixel([d[0] / n, d[1] / n, d[2] / n]));
  });
});
