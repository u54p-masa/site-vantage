// 底面の高さマップとそのキャッシュ(詳細設計 §65.7。単体試験仕様 test-unit/model-physics.yml)。偽の ShapePort で試す。
import { describe, expect, it } from 'vitest';
import { HeightMapCache, baseCells, buildHeightMap, footCells } from '../../../src/renderer/physics/height-map.ts';
import { PHYSICS_FOOTPRINT_CELLS_MAX } from '../../../src/renderer/physics/physics-constants.ts';
import { FakeShape, ID, TiltedBox, Z90, aboutX, modelM, table } from './physics-fakes.ts';

const STEP = 0.1;

describe('UT-7018 高さマップは外接箱の xy を間隔の格子に切り、上向きのレイの高さを持ち、箱のモデルでは全部が足元の下面', () => {
  it('a. M・間隔 0.05 は 10 × 10・高さ 0・足元と下面が 100・edgeDrop 0', () => {
    const map = buildHeightMap(modelM(), ID, 0.05);
    expect([map.nx, map.ny]).toEqual([10, 10]);
    expect([...map.heights].every((h) => h === 0)).toBe(true);
    expect(footCells(map)).toHaveLength(100);
    expect(baseCells(map, STEP)).toHaveLength(100);
    expect(map.edgeDrop).toBe(0);
  });
  it('b. X まわり 30° に傾けた 1 m の立方体・間隔 0.05 の edgeDrop は、標本の最も低い高さ − 外接箱の底で、0 より大きく 0.05 × tan60 / 2 以下', () => {
    const shape = new TiltedBox({ min: [-0.5, -0.5, -0.5], max: [0.5, 0.5, 0.5] });
    const q = aboutX(30);
    const map = buildHeightMap(shape, q, 0.05);
    const bottom = shape.bounds({ position: [0, 0, 0], quaternion: q }).min[2];
    expect(map.edgeDrop).toBeCloseTo(map.lowest - bottom, 12);
    expect(map.edgeDrop).toBeGreaterThan(0);
    expect(map.edgeDrop).toBeLessThanOrEqual((0.05 * Math.tan(Math.PI / 3)) / 2 + 1e-12);
  });
});

describe('UT-7019 脚つきの机では脚の格子だけが足元の下面になり、当たらない格子は足元に入れない', () => {
  it('a. 脚の下の 16 格子が高さ 0 で下面、天板の下は高さ 0.7 で足元だが下面でない', () => {
    const map = buildHeightMap(table(), ID, 0.05);
    const base = baseCells(map, STEP);
    expect(base).toHaveLength(16);
    expect(base.every((c) => Math.abs(c.h) < 1e-9)).toBe(true);
    const foot = footCells(map);
    expect(foot).toHaveLength(400);
    expect(foot.filter((c) => Math.abs(c.h - 0.7) < 1e-9)).toHaveLength(384);
  });
  it('b. 1 本の脚の底を 0.05 にしても下面 16', () => {
    expect(baseCells(buildHeightMap(table([0, 0, 0, 0.05]), ID, 0.05), STEP)).toHaveLength(16);
  });
  it('c. 1 本の脚の底を 0.15 にすると下面 12', () => {
    expect(baseCells(buildHeightMap(table([0, 0, 0, 0.15]), ID, 0.05), STEP)).toHaveLength(12);
  });
  it('d. 天板の穴の格子は足元に入らない', () => {
    const map = buildHeightMap(table([0, 0, 0, 0], true), ID, 0.05);
    expect(footCells(map)).toHaveLength(400 - 16);
    expect(footCells(map).some((c) => Math.abs(c.x) < 0.1 && Math.abs(c.y) < 0.1)).toBe(false);
  });
});

describe('UT-7020 高さマップはモデルごとに 1 つを使い回し、移動では作り直さず、格子が 4096 を超えると間隔を広げる', () => {
  it('a〜e. 位置だけなら同じ物、回転・尺度(形の鍵)・間隔・形の版で作り直す', () => {
    const cache = new HeightMapCache();
    const shape = modelM();
    const first = cache.get('M', '1|1,1,1', shape, ID, 0.05);
    const ups = shape.calls.up;
    // 位置は高さマップの鍵に入らない(位置からの相対で持つ)。
    expect(cache.get('M', '1|1,1,1', shape, ID, 0.05)).toBe(first);
    expect(shape.calls.up).toBe(ups);
    for (const [key, q, s] of [['1|1,1,1', Z90, 0.05], ['1|2,1,1', Z90, 0.05], ['1|2,1,1', Z90, 0.1], ['2|2,1,1', Z90, 0.1]] as const) {
      const before = shape.calls.up;
      cache.get('M', key, shape, q, s);
      expect(shape.calls.up).toBeGreaterThan(before);
    }
  });
  it('f. 10 m × 10 m のモデルは格子が 4096 以下で間隔が 0.05 より広い', () => {
    const big = new FakeShape([{ min: [-5, -5, 0], max: [5, 5, 0.1] }]);
    const map = buildHeightMap(big, ID, 0.05);
    expect(map.nx * map.ny).toBeLessThanOrEqual(PHYSICS_FOOTPRINT_CELLS_MAX);
    expect(map.spacing).toBeGreaterThan(0.05);
  });
});

describe('UT-7019 の分岐: どの格子にも当たらない形', () => {
  it('足元が無く、最も低い高さは NaN', () => {
    const shape = modelM();
    shape.raycastUp = () => null;
    const map = buildHeightMap(shape, ID, 0.05);
    expect(footCells(map)).toEqual([]);
    expect(Number.isNaN(map.lowest)).toBe(true);
  });
});
