// 頂点の高さ・底面(詳細設計 §11.3.2)。期待値は手計算。
import { describe, expect, it } from 'vitest';
import { fitPlane, planeAt, resolveBase, vertexHeight } from '../../../src/renderer/volume/base-surface.ts';
import { VolumeAccumulator } from '../../../src/renderer/volume/volume-accumulator.ts';
import { gridSpec } from '../../../src/renderer/volume/volume-grid.ts';
import type { Vec2 } from '../../../src/renderer/volume/polygon.ts';

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0] as const;

describe('UT-907 頂点の高さは水平 0.3 m 以内の点の z の下位 10% で、点が無ければ vertexNoPoints', () => {
  const square: Vec2[] = [
    [0, 0],
    [10, 0],
    [10, 10],
    [0, 10],
  ];
  /** 頂点 (0, 0) の周りに点を置いた集計(原点 O は (0, 0, 0))。 */
  const run = (pts: [number, number, number][], poly: Vec2[] = square) => {
    const acc = new VolumeAccumulator({ origin: [0, 0, 0], polygon: poly, grid: gridSpec(poly, 0.5), base: { kind: 'surface' }, ceiling: null, matrices: [IDENTITY], maxBytes: 1e9 });
    acc.addNode(0, [0, 0, 0], pts.length, Float32Array.from(pts.flat()));
    return acc;
  };
  const a: [number, number, number][] = Array.from({ length: 20 }, (_, i) => [0.2 * Math.cos(i), 0.2 * Math.sin(i), i + 1]);
  it('a. 0.3 m の外の点は使わない', () => {
    const acc = run([...a, [0.3001, 0, -5]]);
    expect(vertexHeight(acc.candidates(0))).toBe(2);
  });
  it('b. ちょうど 0.3 の点は使う', () => {
    const acc = run(a);
    // 単精度の位置では 0.3 を表せないので、ノードの最小の角(倍精度)に置く。
    for (const min of [
      [0.3, 0, 0],
      [0, 0.3, 0],
      [-0.3, 0, 0],
    ] as const)
      acc.addNode(0, min, 1, Float32Array.of(0, 0, -5));
    expect(acc.candidates(0)).toHaveLength(23);
    expect(vertexHeight(acc.candidates(0))).toBe(-5);
  });
  it('c. 円に点の無い頂点は vertexNoPoints で番号を添える', () => {
    const c = [Float32Array.of(1), Float32Array.of(1), new Float32Array(0), Float32Array.of(1)];
    expect(resolveBase([0, 10, 10, 0], [0, 0, 10, 10], c, { kind: 'surface' }, null)).toEqual({ ok: false, reason: 'vertexNoPoints', vertex: 2 });
  });
});

describe('UT-908 頂点の面は頂点の (x, y, 高さ) への最小二乗の平面', () => {
  const FAR = [1e7, -1e7];
  const cases: [string, [number, number, number][], (p: { a: number; b: number; c: number }) => void][] = [
    [
      'a. 3 頂点',
      [
        [0, 0, 1],
        [10, 0, 2],
        [0, 10, 3],
      ],
      (p) => {
        expect(p.a).toBeCloseTo(0.1, 12);
        expect(p.b).toBeCloseTo(0.2, 12);
      },
    ],
    [
      'b. 同一平面の 4 頂点',
      [
        [0, 0, 1],
        [10, 0, 2],
        [10, 10, 4],
        [0, 10, 3],
      ],
      () => undefined,
    ],
    [
      'c. 4 頂点',
      [
        [0, 0, 0],
        [1, 0, 0],
        [0, 1, 0],
        [1, 1, 1],
      ],
      (p) => {
        expect(p.a).toBeCloseTo(0.5, 12);
        expect(p.b).toBeCloseTo(0.5, 12);
        expect(planeAt(p, 0, 0)).toBeCloseTo(-0.25, 12);
      },
    ],
  ];
  it.each(cases)('%s', (_n, v, check) => {
    const p = fitPlane(
      v.map((q) => q[0]),
      v.map((q) => q[1]),
      v.map((q) => q[2]),
    );
    check(p);
    if (_n !== 'c. 4 頂点') for (const q of v) expect(planeAt(p, q[0], q[1])).toBeCloseTo(q[2], 9);
    // d. 遠い座標: O からの相対で求めた面を、サイト座標へ戻すと同じ高さ。
    const o = [FAR[0]!, FAR[1]!];
    const pf = fitPlane(
      v.map((q) => q[0] + o[0]! - o[0]!),
      v.map((q) => q[1] + o[1]! - o[1]!),
      v.map((q) => q[2]),
    );
    for (const q of v) expect(Math.abs(planeAt(pf, q[0], q[1]) - planeAt(p, q[0], q[1]))).toBeLessThan(1e-6);
  });
});

describe('UT-909 水平面は最も低い頂点の高さか入れた数値', () => {
  it('a. 最も低い頂点 b. 数値', () => {
    const c = [Float32Array.of(1.2), Float32Array.of(0.7), Float32Array.of(3)];
    const lowest = resolveBase([0, 1, 0], [0, 0, 1], c, { kind: 'horizontal', height: null }, null);
    expect(lowest.ok && lowest.plane).toEqual({ a: 0, b: 0, c: Math.fround(0.7) });
    // 数値 5.25(O.z = 0 なので相対も 5.25)。
    const value = resolveBase([0, 1, 0], [0, 0, 1], c, { kind: 'horizontal', height: 5.25 }, null);
    expect(value.ok && value.plane).toEqual({ a: 0, b: 0, c: 5.25 });
  });
});
