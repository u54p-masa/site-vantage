// renderer/bim/bim-split-plane.ts(詳細設計 §20.5.5)。外接箱と平面を直接渡し、期待値は手計算で作る。「遠い座標」は外接箱の中心に (1e6, −1e6, 0) を足したもの。
import { describe, expect, it } from 'vitest';
import type { Vec3Tuple } from '../../../src/shared/bim-api.ts';
import type { BimObjectBox } from '../../../src/shared/bim-object-api.ts';
import {
  DEFAULT_SPLIT_PLANE,
  clampSplitPlane,
  countSides,
  localNormal,
  offsetLimit,
  sitePlane,
  splitRectangle,
  withOrientation,
} from '../../../src/renderer/bim/bim-split-plane.ts';

const deg = (d: number): number => (d * Math.PI) / 180;
const box = (size: Vec3Tuple, yaw: number, center: Vec3Tuple = [0, 0, 0]): BimObjectBox => ({ center, size, yaw });
const far = (b: BimObjectBox): BimObjectBox => ({ ...b, center: [b.center[0] + 1e6, b.center[1] - 1e6, b.center[2]] });
const rot = (v: Vec3Tuple, yaw: number): Vec3Tuple => [v[0] * Math.cos(yaw) - v[1] * Math.sin(yaw), v[0] * Math.sin(yaw) + v[1] * Math.cos(yaw), v[2]];
const close = (a: readonly number[], b: readonly number[], eps = 1e-9): void => a.forEach((x, i) => expect(Math.abs(x - b[i]!)).toBeLessThanOrEqual(eps));

describe('UT-2693 分ける平面の既定は long・offset 0・angle 0 で、向きを変えると offset と angle を 0 に戻す', () => {
  const b = box([1, 2, 0.8], 0.3);
  it('UT-2693 a 既定は long で、法線が外接箱の長い水平の辺(局所の y)の向き', () => {
    expect(DEFAULT_SPLIT_PLANE).toEqual({ orientation: 'long', offset: 0, angle: 0 });
    close(localNormal(b, DEFAULT_SPLIT_PLANE), [0, 1, 0]);
    close(sitePlane(b, DEFAULT_SPLIT_PLANE).normal, rot([0, 1, 0], 0.3));
  });
  it('UT-2693 b long の offset 0.2・angle 0.5 を short・horizontal に変えると 0 に戻る', () => {
    expect(withOrientation('short')).toEqual({ orientation: 'short', offset: 0, angle: 0 });
    expect(withOrientation('horizontal')).toEqual({ orientation: 'horizontal', offset: 0, angle: 0 });
    close(localNormal(b, withOrientation('short')), [1, 0, 0]);
    close(localNormal(b, withOrientation('horizontal')), [0, 0, 1]);
  });
});

describe('UT-2694 切り詰めは offset を法線の向きの最も遠い頂点まで、angle を ±90° に収める', () => {
  const b = box([2, 1, 0.8], 0);
  it('UT-2694 a long の offset 1・1.01・−1.01 は 1・1・−1', () => {
    expect([1, 1.01, -1.01].map((o) => clampSplitPlane(b, { orientation: 'long', offset: o, angle: 0 }).offset)).toEqual([1, 1, -1]);
  });
  it('UT-2694 b long・angle 30° の offset 2 は 1 × cos30° + 0.5 × sin30°', () => {
    const r = clampSplitPlane(b, { orientation: 'long', offset: 2, angle: deg(30) });
    expect(r.offset).toBeCloseTo(Math.cos(deg(30)) + 0.5 * Math.sin(deg(30)), 12);
  });
  it('UT-2694 c angle 90°・91°・−91° は 90°・90°・−90°', () => {
    expect([90, 91, -91].map((a) => clampSplitPlane(b, { orientation: 'long', offset: 0, angle: deg(a) }).angle)).toEqual([deg(90), deg(90), deg(-90)]);
  });
});

/** 頂点が凸の順(隣どうしの外積の符号がそろう)か。 */
function convex(p: readonly Vec3Tuple[], n: Vec3Tuple): boolean {
  const signs = p.map((a, i) => {
    const b = p[(i + 1) % p.length]!;
    const c = p[(i + 2) % p.length]!;
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const v = [c[0] - b[0], c[1] - b[1], c[2] - b[2]];
    const x = [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!];
    return Math.sign(x[0]! * n[0] + x[1]! * n[1] + x[2]! * n[2]);
  });
  return signs.every((s) => s === signs[0]) && signs[0] !== 0;
}

describe('UT-2695 平面と外接箱の 12 本の稜線の交点を角で並べた凸多角形を矩形にする', () => {
  const b = box([2, 1, 0.8], 0.3, [3, 4, 1]);
  const cases = [
    { name: 'a long・中心', plane: { orientation: 'long' as const, offset: 0, angle: 0 }, w: 1, h: 0.8 },
    { name: 'b horizontal・offset 0.2', plane: { orientation: 'horizontal' as const, offset: 0.2, angle: 0 }, w: 2, h: 1 },
    { name: 'c long・angle 45°', plane: { orientation: 'long' as const, offset: 0, angle: deg(45) }, w: null, h: null },
  ];
  for (const c of cases) {
    it(`UT-2695 ${c.name}(遠い座標でも同じ形)`, () => {
      for (const bx of [b, far(b)]) {
        const r = splitRectangle(bx, c.plane);
        const p = sitePlane(bx, c.plane);
        expect(r.vertices.length).toBe(4);
        for (const v of r.vertices) expect(Math.abs((v[0] - p.point[0]) * p.normal[0] + (v[1] - p.point[1]) * p.normal[1] + (v[2] - p.point[2]) * p.normal[2])).toBeLessThanOrEqual(1e-9);
        expect(convex(r.local, p.normal)).toBe(true);
        if (c.w !== null) {
          const d = (i: number, j: number): number => Math.hypot(r.local[i]![0] - r.local[j]![0], r.local[i]![1] - r.local[j]![1], r.local[i]![2] - r.local[j]![2]);
          const sides = [d(0, 1), d(1, 2)].sort((x, y) => x - y);
          close(sides, [Math.min(c.w, c.h!), Math.max(c.w, c.h!)], 1e-9);
        }
        if (c.plane.orientation === 'horizontal') for (const v of r.vertices) expect(v[2]).toBeCloseTo(bx.center[2] + 0.2, 9);
      }
      expect(splitRectangle(far(b), c.plane).local.map((v) => v.map((x) => x.toFixed(9)))).toEqual(splitRectangle(b, c.plane).local.map((v) => v.map((x) => x.toFixed(9))));
    });
  }
});

describe('UT-2696 両側の頂点の数は法線との内積の符号で数え、0 は表、片側が 0 なら分けられない', () => {
  const plane = { point: [0, 0, 0] as Vec3Tuple, normal: [1, 0, 0] as Vec3Tuple };
  const verts = (xs: readonly number[]): Float32Array => new Float32Array(xs.flatMap((x) => [x, 0, 0]));
  it('UT-2696 a x が −1・0・0・1・2 は表 4・裏 1 で分けられる', () => {
    expect(countSides(verts([-1, 0, 0, 1, 2]), [0, 0, 0], plane)).toEqual({ front: 4, back: 1, splittable: true });
  });
  it('UT-2696 b x が −2・−1・−0.5 は表 0 で分けられない', () => {
    expect(countSides(verts([-2, -1, -0.5]), [0, 0, 0], plane)).toEqual({ front: 0, back: 3, splittable: false });
  });
  it('UT-2696 c 送る時のサイト座標の {point, normal}(yaw 0.3 の箱・offset 0.2)', () => {
    const b = box([2, 1, 0.8], 0.3, [10, 20, 1]);
    const p = sitePlane(b, { orientation: 'long', offset: 0.2, angle: 0 });
    // long の法線は局所の x。点は局所の (0.2, 0, 0) を 0.3 回して中心を足したもの。
    close(p.point, [10 + 0.2 * Math.cos(0.3), 20 + 0.2 * Math.sin(0.3), 1]);
    close(p.normal, [Math.cos(0.3), Math.sin(0.3), 0]);
    expect(Math.hypot(...p.normal)).toBeCloseTo(1, 12);
  });
});

describe('UT-W1431 分ける平面の向きごとの angle の扱いと、offset が端のときの分岐', () => {
  it('UT-W1431 a horizontal に angle 30° を渡しても法線は z のまま', () => {
    close(localNormal(box([1, 2, 1], 0), { orientation: 'horizontal', angle: deg(30) }), [0, 0, 1]);
    expect(clampSplitPlane(box([1, 2, 1], 0), { orientation: 'horizontal', offset: 0, angle: deg(30) }).angle).toBe(0);
  });
  it('UT-W1431 b 立方体の long・angle 45°・offset 0 は対角の矩形(幅 √2 × 辺)', () => {
    const r = splitRectangle(box([1, 1, 1], 0), { orientation: 'long', offset: 0, angle: deg(45) });
    expect(r.local.length).toBe(4);
    const horiz = r.local.map((v) => Math.hypot(v[0], v[1]));
    for (const h of horiz) expect(h).toBeCloseTo(Math.SQRT2 / 2, 12);
  });
  it('UT-W1431 c offset を端ちょうど(法線の逆の向きの端)にすると矩形が縦の稜線 1 本に潰れ、裏が 0 で分けられない', () => {
    const b = box([1, 1, 1], 0);
    const n = localNormal(b, { orientation: 'long', angle: deg(45) });
    const plane = clampSplitPlane(b, { orientation: 'long', offset: -10, angle: deg(45) });
    expect(plane.offset).toBeCloseTo(-offsetLimit(b, n), 15);
    const r = splitRectangle(b, plane);
    expect(r.local.length).toBe(2);
    expect(r.local[0]![0]).toBeCloseTo(r.local[1]![0], 9);
    expect(r.local[0]![1]).toBeCloseTo(r.local[1]![1], 9);
    const corners = new Float32Array([0, 1, 2, 3, 4, 5, 6, 7].flatMap((i) => [i & 1 ? 0.5 : -0.5, i & 2 ? 0.5 : -0.5, i & 4 ? 0.5 : -0.5]));
    expect(countSides(corners, [0, 0, 0], sitePlane(b, plane))).toEqual({ front: 8, back: 0, splittable: false });
  });
});
