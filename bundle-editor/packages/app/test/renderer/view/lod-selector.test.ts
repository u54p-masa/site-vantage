// renderer/view/lod-selector.ts(詳細設計 §4.23・§5.14。test-unit/app-renderer.yml の UT-490・UT-491、test-unit/app-floors.yml の UT-758)。
// カメラは縦の画角 90°・画面の高さ 200 px・縦横比 1(画面上の大きさ = 外接球の半径 ÷ 中心までの距離 × 100)。site_transform は恒等。
import { Matrix4, PerspectiveCamera } from 'three';
import { describe, expect, it } from 'vitest';
import { LodSelector, type LodTree } from '../../../src/renderer/view/lod-selector.ts';

function camera(position: [number, number, number]): PerspectiveCamera {
  const c = new PerspectiveCamera(90, 1, 0.01, 1000);
  c.up.set(0, 0, 1);
  c.position.set(...position);
  c.lookAt(position[0] + 1, position[1], position[2]);
  c.updateMatrixWorld();
  return c;
}

function rootOnly(dataset: number, center: [number, number, number], half: [number, number, number]): LodTree {
  return {
    dataset,
    matrix: new Matrix4(),
    rootBox: { min: [center[0] - half[0], center[1] - half[1], center[2] - half[2]], max: [center[0] + half[0], center[1] + half[1], center[2] + half[2]] },
    nodes: new Map([['r', 1000]]),
  };
}

describe('UT-490 LOD は視野の外の箱と画面上 100 px に満たないノードを選ばず、カメラが中にある箱を最優先にする', () => {
  it('UT-490 D1・D4 を選び D4 が先', () => {
    const trees = [
      rootOnly(1, [2.985, 0, 0], [1, 2, 2]),
      rootOnly(2, [3.015, 0, 0], [1, 2, 2]),
      rootOnly(3, [-3, 0, 0], [1, 2, 2]),
      rootOnly(4, [0.5, 0, 0], [1, 1, 1]),
      // D5: カメラを含む箱だが実ノードが無い(根 r の無い)データセット
      { ...rootOnly(5, [0.5, 0, 0], [1, 1, 1]), nodes: new Map() },
    ];
    const selected = new LodSelector().select({ camera: camera([0, 0, 0]), height: 200 }, trees, 1_000_000);
    expect(selected.map((s) => s.dataset)).toEqual([4, 1]);
  });
});

describe('UT-491 LOD は優先度の順に点の合計が上限を超えないノードを選び、超えるノードは選ばずその子も候補にしない', () => {
  it('UT-491 上限 4 通り', () => {
    const tree: LodTree = {
      dataset: 0,
      matrix: new Matrix4(),
      rootBox: { min: [0, -4, -4], max: [8, 4, 4] },
      nodes: new Map([
        ['r', 100_000],
        ['r3', 300_000],
        ['r1', 400_000],
        ['r2', 200_000],
        ['r12', 10_000],
        ['r0', 50_000],
      ]),
    };
    const pick = (budget: number) => new LodSelector().select({ camera: camera([1, 0.5, 0.5]), height: 200 }, [tree], budget);
    const names = (budget: number) => new Set(pick(budget).map((s) => s.name));
    expect(names(500_000)).toEqual(new Set(['r', 'r3']));
    expect(names(600_000)).toEqual(new Set(['r', 'r3', 'r2']));
    expect(names(1_000_000)).toEqual(new Set(['r', 'r3', 'r1', 'r2']));
    expect(names(2_000_000)).toEqual(new Set(['r', 'r3', 'r1', 'r2', 'r12']));
    for (const budget of [500_000, 600_000, 1_000_000, 2_000_000]) {
      const s = pick(budget);
      expect(s.reduce((sum, n) => sum + n.points, 0)).toBeLessThanOrEqual(budget);
      expect(s.some((n) => n.name === 'r0')).toBe(false);
    }
  });
});

describe('UT-758 LOD は階の範囲 [下端, 上端) を受け、site_transform で移した箱の z が交わらない(上 < 下端 か 下 ≥ 上端)ノードを選ばず、子も候補にしない', () => {
  const tree = (matrix: Matrix4, names: string[]): LodTree => ({ dataset: 0, matrix, rootBox: { min: [0, 0, 0], max: [8, 8, 8] }, nodes: new Map(names.map((n) => [n, 1000])) });
  const names = (t: LodTree, cam: [number, number, number], clip: { zMin: number; zMax: number } | null) =>
    new Set(new LodSelector().select({ camera: camera(cam), height: 200 }, [t], 1_000_000, clip).map((s) => s.name));

  it('UT-758 a〜f 並進 (0, 0, 10)', () => {
    const t = tree(new Matrix4().makeTranslation(0, 0, 10), ['r', 'r0', 'r1']);
    const cam: [number, number, number] = [2, 2, 14];
    expect(names(t, cam, null)).toEqual(new Set(['r', 'r0', 'r1']));
    expect(names(t, cam, { zMin: 14, zMax: 20 })).toEqual(new Set(['r', 'r0', 'r1']));
    expect(names(t, cam, { zMin: 14.001, zMax: 20 })).toEqual(new Set(['r', 'r1']));
    expect(names(t, cam, { zMin: 6, zMax: 10 })).toEqual(new Set());
    expect(names(t, cam, { zMin: 6, zMax: 10.001 })).toEqual(new Set(['r', 'r0']));
    expect(names(t, cam, { zMin: 18, zMax: 30 })).toEqual(new Set(['r', 'r1']));
  });

  it('UT-758 g x 軸まわり +90° の回転', () => {
    const t = tree(new Matrix4().makeRotationX(Math.PI / 2).setPosition(0, 0, 10), ['r', 'r0', 'r1', 'r2']);
    const cam: [number, number, number] = [2, -4, 14];
    expect(names(t, cam, null)).toEqual(new Set(['r', 'r0', 'r1', 'r2']));
    expect(names(t, cam, { zMin: 14.001, zMax: 20 })).toEqual(new Set(['r', 'r2']));
  });
});
