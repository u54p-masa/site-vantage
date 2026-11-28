// shared/mesh-box.ts(詳細設計 §17.2.1・§17.1.3・§17.9、機能設計 §16.5.4)。期待値は手で決めた値と inference/tests/vectors/mesh-depth.json。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { autoDepth, boxFraction, boxInLocal, containsLocal, expandBox, frameOfBox, localToSite, siteToLocal, sphereIntersects } from '../../src/shared/mesh-box.ts';
import type { Box3, Vec3 } from '../../src/shared/node-box.ts';

const near = (a: Vec3, b: Vec3, eps = 1e-9): void => {
  for (let i = 0; i < 3; i++) expect(Math.abs(a[i]! - b[i]!)).toBeLessThanOrEqual(eps);
};

describe('UT-2009 箱の局所の座標 L とサイト座標を倍精度で行き来する', () => {
  const o: Vec3 = [100000.25, 200000.5, 50];
  const frame = { origin: o, yaw: Math.PI / 2 };
  it('a サイト座標 o + (0, 1, 0) を L へ', () => near(siteToLocal(frame, [o[0], o[1] + 1, o[2]]), [1, 0, 0]));
  it('b L (1, 0, 0) をサイトへ', () => near(localToSite(frame, [1, 0, 0]), [o[0], o[1] + 1, o[2]]));
  it('c 往復の差が 1e-9 m 以内', () => {
    const l: Vec3 = [-3.21, 4.56, 1.23];
    near(siteToLocal(frame, localToSite(frame, l)), l);
  });
  it('d yaw 0 で o + (1, 2, 3)', () => near(siteToLocal({ origin: o, yaw: 0 }, [o[0] + 1, o[1] + 2, o[2] + 3]), [1, 2, 3]));
});

describe('UT-2010 広げた範囲は同じ中心と角で各辺を 1 m ずつ広げ、内外の判定は境を含む', () => {
  const box = { center: [10, 20, 1.5] as Vec3, size: [4, 3, 3] as Vec3, yaw: Math.PI / 6 };
  const range = expandBox(boxInLocal(box));
  it('範囲の半分の辺が (3, 2.5, 2.5)、中心と yaw が箱と同じ', () => {
    expect(range.half).toEqual([3, 2.5, 2.5]);
    expect(range.center).toEqual([0, 0, 0]);
    expect(frameOfBox(box)).toEqual({ origin: box.center, yaw: box.yaw });
  });
  it('a・c は内、b・d は外', () => {
    expect(containsLocal(range, [3, 0, 0])).toBe(true);
    expect(containsLocal(range, [3 + 1e-9, 0, 0])).toBe(false);
    expect(containsLocal(range, [0, 2.5, 2.5])).toBe(true);
    expect(containsLocal(range, [0, 0, 2.6])).toBe(false);
  });
});

describe('UT-2011 boxFraction はノードの箱と範囲の交わりの体積の割合を返す', () => {
  // 範囲 [0, 4]³ を、中心 (2, 2, 2)・半分の辺 2 の yaw 0 のフレームで表す。
  const frame = { origin: [2, 2, 2] as Vec3, yaw: 0 };
  const range = { center: [0, 0, 0] as Vec3, half: [2, 2, 2] as Vec3 };
  const b = (min: Vec3, max: Vec3): Box3 => ({ min, max });
  it('a [1, 2]³ は 1', () => expect(boxFraction(frame, range, b([1, 1, 1], [2, 2, 2]))).toBeCloseTo(1, 12));
  it('b [5, 6]³ は 0', () => expect(boxFraction(frame, range, b([5, 5, 5], [6, 6, 6]))).toBe(0));
  it('c [3, 5] × [0, 1] × [0, 1] は 0.5', () => expect(boxFraction(frame, range, b([3, 0, 0], [5, 1, 1]))).toBeCloseTo(0.5, 12));
  it('d [3, 5] × [3, 5] × [0, 1] は 0.25', () => expect(boxFraction(frame, range, b([3, 3, 0], [5, 5, 1]))).toBeCloseTo(0.25, 12));
  it('e 面で接する [4, 5] × [0, 1] × [0, 1] は 0', () => expect(boxFraction(frame, range, b([4, 0, 0], [5, 1, 1]))).toBe(0));
});

describe('UT-2012 球との交わりは中心から箱までの最短の距離と半径で決める', () => {
  const c: Vec3 = [0, 0, 0];
  it('a・c は交わる、b・d は交わらない', () => {
    expect(sphereIntersects(c, 15, { min: [14.999, 0, 0], max: [16, 1, 1] })).toBe(true);
    expect(sphereIntersects(c, 15, { min: [15.001, 0, 0], max: [16, 1, 1] })).toBe(false);
    expect(sphereIntersects(c, 15, { min: [-1, -1, -1], max: [1, 1, 1] })).toBe(true);
    expect(sphereIntersects(c, 15, { min: [10, 10, 10], max: [11, 11, 11] })).toBe(false);
  });
});

describe('UT-2013 autoDepth は ⌈log₂(1.1 × 最も長い辺 ÷ v)⌉ を 9〜12 に収め、mesh-depth.json と一致する', () => {
  it('a〜d', () => {
    expect(autoDepth(12, 0.02)).toBe(10);
    expect(autoDepth(12, 0.01)).toBe(11);
    expect(autoDepth(3, 0.02)).toBe(9);
    expect(autoDepth(102, 0.01)).toBe(12);
  });
  it('e log₂ の値が 9.99 と 10.01 になる組', () => {
    const v = 0.02;
    const longest = (l2: number): number => (2 ** l2 * v) / 1.1;
    expect(autoDepth(longest(9.99), v)).toBe(10);
    expect(autoDepth(longest(10.01), v)).toBe(11);
  });
  it('f mesh-depth.json の全例', () => {
    const data = JSON.parse(readFileSync(join(process.cwd(), 'inference/tests/vectors/mesh-depth.json'), 'utf8')) as { cases: { longest: number; voxel: number; depth: number }[] };
    expect(data.cases.length).toBeGreaterThan(0);
    for (const c of data.cases) expect(autoDepth(c.longest, c.voxel), `${c.longest}/${c.voxel}`).toBe(c.depth);
  });
});
