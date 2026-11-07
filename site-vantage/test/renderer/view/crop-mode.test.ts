// view/crop-mode.ts(詳細設計 §10.15.2・§10.15.4)。クロップのモードの純関数: フロアの箱・階の選び方・高さの既定、奥行きのスラブ・内外・ノードの係数・切り取りの平面・値の丸め・スライダーの範囲。
import { describe, expect, it } from 'vitest';
import type { AffineMatrix12, FloorView } from '../../../src/shared/bridge-api.ts';
import type { CloudCamera } from '../../../src/renderer/view/cloud-camera.ts';
import { cropContains } from '../../../src/renderer/view/crop-box.ts';
import { clampDepth, clampFloorHeight, defaultFloorHeight, depthClipPlanes, depthMax, depthNodePlane, depthSlab, floorCropBox, floorHeightMax, pickCropFloor, sameSlab, slabContains, slabDistance, type DepthSlab } from '../../../src/renderer/view/crop-mode.ts';

const F = (name: string, floor: number, top: number | null = null, building: string | null = null): FloorView => ({ name, building, floor, top, id: null, region: null });
const SITE = { min: [0, 0, -1], max: [20, 10, 30] } as const;
const apply = (p: readonly number[], l: readonly number[]): number => p[0]! * l[0]! + p[1]! * l[1]! + p[2]! * l[2]! + p[3]!;

describe('UT-7500 フロアの箱は xy がサイトの箱いっぱい、z が床から高さまでで、角は 0', () => {
  it('a. 床 3・高さ 2.5 b. 床が null ならサイトの箱の下面 c. 高さは 0.1 m 以上へ丸め、下面は床のまま', () => {
    const a = floorCropBox(SITE, 3, 2.5);
    expect(a).toEqual({ center: [10, 5, 4.25], size: [20, 10, 2.5], yaw: 0 });
    expect(cropContains(a, [0.5, 9.5, 3.01])).toBe(true);
    expect(cropContains(a, [10, 5, 2.9])).toBe(false);
    expect(cropContains(a, [10, 5, 5.6])).toBe(false);
    expect(floorCropBox(SITE, null, 4)).toEqual({ center: [10, 5, 1], size: [20, 10, 4], yaw: 0 });
    const c = floorCropBox(SITE, 3, 0.01);
    expect(c.size[2]).toBe(0.1);
    expect(c.center[2] - c.size[2] / 2).toBeCloseTo(3, 9);
  });
});

describe('UT-7501 選んだ階は床の z が 1 cm 未満で合う階で、合わない・未指定なら床の最も低い階、階が無ければ null', () => {
  const floors = [F('2F', 3.5), F('1F', 0), F('B1', -3), F('3F', 7)];
  it.each([
    [3.5, '2F'],
    [3.509, '2F'],
    [3.52, 'B1'],
    [null, 'B1'],
    [7, '3F'],
  ] as const)('floor %s', (z, name) => {
    expect(pickCropFloor(floors, z)?.name).toBe(name);
  });
  it('階が無い・未着', () => {
    expect(pickCropFloor([], 0)).toBeNull();
    expect(pickCropFloor(null, null)).toBeNull();
  });
});

describe('UT-7502 高さの既定は同じ建物の 1 つ上の階の床までで、無ければ階の高さ − 床、0.1〜1,000 m の 0.1 m 刻み', () => {
  it('a〜e', () => {
    const a1 = F('1F', 0, null, 'A');
    const a2 = F('2F', 3.2, null, 'A');
    const a3 = F('3F', 6.5, 8, 'A');
    const b1 = F('1F', 1, null, 'B');
    const floors = [a3, a1, b1, a2];
    expect(defaultFloorHeight(a1, floors)).toBe(3.2);
    expect(defaultFloorHeight(a2, floors)).toBe(3.3);
    // 上の階が無い: 上端が床 + 2.5 m より低ければ上端まで。
    expect(defaultFloorHeight(a3, floors)).toBe(1.5);
    // 別の建物の階は数えない。
    expect(defaultFloorHeight(b1, floors)).toBe(2.5);
    // 同じ床の階は上の階と見ない。
    expect(defaultFloorHeight(F('x', 0), [F('x', 0), F('y', 0.005)])).toBe(2.5);
    expect([clampFloorHeight(0), clampFloorHeight(5000), clampFloorHeight(2.46)]).toEqual([0.1, 1000, 2.5]);
  });
});

describe('UT-7503 奥行きの値は 0〜10,000 m の 0.1 m 刻みで、ファー − ニア ≥ 0.1 を保ち、越えたら動かした側が他方を押し出す', () => {
  it.each([
    ['a. そのまま', { near: 1, far: 20 }, 'near', { near: 1, far: 20 }],
    ['b. 丸め', { near: 1.04, far: 19.96 }, 'far', { near: 1, far: 20 }],
    ['c. ニアがファーを越える', { near: 30, far: 20 }, 'near', { near: 30, far: 30.1 }],
    ['d. ファーがニアを越える', { near: 5, far: 2 }, 'far', { near: 1.9, far: 2 }],
    ['e. ファーを 0 へ', { near: 0, far: 0 }, 'far', { near: 0, far: 0.1 }],
    ['f. ニアを右端へ', { near: 10_000, far: 10_000 }, 'near', { near: 9999.9, far: 10_000 }],
    ['g. 範囲の外', { near: -5, far: 20_000 }, 'near', { near: 0, far: 10_000 }],
  ] as const)('%s', (_t, d, moved, want) => {
    const r = clampDepth(d, moved);
    expect(r.near).toBeCloseTo(want.near, 9);
    expect(r.far).toBeCloseTo(want.far, 9);
    expect(r.far - r.near).toBeGreaterThanOrEqual(0.1 - 1e-9);
  });
});

describe('UT-7504 奥行きのスラブはカメラの位置と視線で、視線方向の距離がニア〜ファーの点だけを内側とする(境界を含む)', () => {
  const cam: CloudCamera = { position: [10, 0, 2], yaw: 90, pitch: 0, fov: 60 };
  it('a. 水平 b. 見下ろし c. 平行投影も視点から測る', () => {
    const slab = depthSlab(cam, { near: 2, far: 5 });
    expect(slab.origin).toEqual([10, 0, 2]);
    expect(slab.near).toBe(2);
    expect(slab.far).toBe(5);
    const ahead = (d: number): [number, number, number] => [10 + slab.dir[0] * d, slab.dir[1] * d, 2 + slab.dir[2] * d];
    expect(slabDistance(slab, ahead(3))).toBeCloseTo(3, 9);
    expect([1.9, 2, 3, 5, 5.1].map((d) => slabContains(slab, ahead(d)))).toEqual([false, true, true, true, false]);
    // 視線に直交する向きへずらしても距離は変わらない(横は切らない)。
    const side: [number, number, number] = [ahead(3)[0] + slab.dir[1] * 100, ahead(3)[1] - slab.dir[0] * 100, ahead(3)[2] + 50];
    expect(slabContains(slab, side)).toBe(true);
    const down = depthSlab({ ...cam, pitch: -90 }, { near: 0, far: 1 });
    expect(down.dir[2]).toBeCloseTo(-1, 9);
    expect(slabContains(down, [10, 0, 1.5])).toBe(true);
    expect(slabContains(down, [10, 0, 2.5])).toBe(false);
    expect(depthSlab({ ...cam, orthoHeight: 30 }, { near: 0, far: 1 }).origin).toEqual([10, 0, 2]);
  });
});

describe('UT-7505 ノードの奥行きの係数はノード基準の座標から 視線 · (点 − 視点) を求め、原点から遠い座標でも 32 ビットへ丸めた判定が倍精度と一致する', () => {
  it('a. S 恒等 b. 回った S', () => {
    const slab: DepthSlab = { origin: [1, 2, 3], dir: [0, 0, 1], near: 0, far: 10 };
    const I: AffineMatrix12 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
    const a = depthNodePlane(slab, I, [0, 0, 5]);
    expect(a).toEqual([0, 0, 1, 2]);
    expect(apply(a, [7, 7, 1])).toBe(3);
    const t = 0.3;
    const m: AffineMatrix12 = [Math.cos(t), -Math.sin(t), 0, 100, Math.sin(t), Math.cos(t), 0, 200, 0, 0, 1, 50];
    const s2: DepthSlab = { origin: [90, 210, 52], dir: [0.6, 0.8, 0], near: 0, far: 10 };
    const nodeMin = [3, 4, 1] as const;
    const p = depthNodePlane(s2, m, nodeMin);
    for (const l of [[0, 0, 0], [2, 5, 7], [-3, 1, 2]]) {
      const site: [number, number, number] = [0, 1, 2].map((r) => m[r * 4]! * (nodeMin[0] + l[0]!) + m[r * 4 + 1]! * (nodeMin[1] + l[1]!) + m[r * 4 + 2]! * (nodeMin[2] + l[2]!) + m[r * 4 + 3]!) as [number, number, number];
      expect(apply(p, l)).toBeCloseTo(slabDistance(s2, site), 9);
    }
  });
  it('c. 21³ の格子(サイト座標 50 万 m 台)', () => {
    const m: AffineMatrix12 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 120];
    const nodeMin = [512_000.25, 3_987_000.75, 1_203.5] as const;
    const dir: [number, number, number] = [0.48, 0.6, -0.64];
    const origin: [number, number, number] = [512_010.5, 3_987_005.25, 1_340.125];
    // 格子の点の幾つかがニアから 1 mm 以内に来る距離。
    const near = dir[0] * (nodeMin[0] + 20 - origin[0]) + dir[1] * (nodeMin[1] + 20 - origin[1]) + dir[2] * (nodeMin[2] + 120 + 20 - origin[2]) + 0.0017;
    const slab: DepthSlab = { origin, dir, near, far: near + 1000 };
    const p32 = depthNodePlane(slab, m, nodeMin).map(Math.fround);
    let checked = 0;
    let mismatched = 0;
    for (let i = 0; i <= 20; i++)
      for (let j = 0; j <= 20; j++)
        for (let k = 0; k <= 20; k++) {
          const l = [i * 2, j * 2, k * 2];
          const exact = slabDistance(slab, [nodeMin[0] + l[0]!, nodeMin[1] + l[1]!, nodeMin[2] + l[2]! + 120]) - near;
          if (Math.abs(exact) <= 0.001) continue;
          checked++;
          const l32 = l.map(Math.fround);
          const f32 = Math.fround(Math.fround(Math.fround(p32[0]! * l32[0]!) + Math.fround(p32[1]! * l32[1]!)) + Math.fround(Math.fround(p32[2]! * l32[2]!) + p32[3]!)) - Math.fround(near);
          if (Math.sign(f32) !== Math.sign(exact)) mismatched++;
        }
    expect(checked).toBeGreaterThan(9000);
    expect(mismatched).toBe(0);
  });
});

describe('UT-7506 スラブの切り取りの平面はニアの手前とファーの奥を捨てる 2 枚で、sameSlab は視点・視線・範囲の全部を比べる', () => {
  it('a. 2 枚 b. 比べ方', () => {
    const slab: DepthSlab = { origin: [0, 0, 10], dir: [0, 0, -1], near: 2, far: 6 };
    const planes = depthClipPlanes(slab);
    expect(planes).toHaveLength(2);
    const kept = (p: [number, number, number]) => planes.every((q) => q[0] * p[0] + q[1] * p[1] + q[2] * p[2] + q[3] >= -1e-9);
    expect([9, 8, 6, 4, 3].map((z) => kept([5, 5, z]))).toEqual([false, true, true, true, false]);
    expect(sameSlab(null, null)).toBe(true);
    expect(sameSlab(slab, null)).toBe(false);
    expect(sameSlab(slab, { ...slab, origin: [0, 0, 10] })).toBe(true);
    for (const other of [{ ...slab, near: 1 }, { ...slab, far: 7 }, { ...slab, origin: [0, 0.1, 10] as const }, { ...slab, dir: [0, 0.1, -1] as const }]) expect(sameSlab(slab, other)).toBe(false);
  });
});

describe('UT-7507 スライダーの右端: 高さはサイトの箱の高さ、奥行きはサイトの箱の対角線の切り上げ(箱が無ければ 10 m・100 m)', () => {
  it('a〜d', () => {
    expect(floorHeightMax(SITE)).toBe(31);
    expect(floorHeightMax(null)).toBe(10);
    expect(floorHeightMax({ min: [0, 0, 5], max: [1, 1, 5] })).toBe(0.1);
    expect(depthMax({ min: [0, 0, 0], max: [3, 4, 0] })).toBe(5);
    expect(depthMax({ min: [0, 0, 0], max: [0.1, 0.1, 0.1] })).toBe(1);
    expect(depthMax({ min: [0, 0, 0], max: [1e5, 0, 0] })).toBe(10_000);
    expect(depthMax(null)).toBe(100);
  });
});
