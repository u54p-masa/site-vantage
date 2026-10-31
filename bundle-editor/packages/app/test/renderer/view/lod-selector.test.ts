// renderer/view/lod-selector.ts(詳細設計 §4.23・§5.14。test-unit/app-renderer.yml の UT-490・UT-491、test-unit/app-floors.yml の UT-758、
// app-cloud-crop.yml の UT-822・UT-823・UT-W282)。UT-490・UT-491 はパースペクティブ・クロップの箱なし。
// カメラは縦の画角 90°・画面の高さ 200 px・縦横比 1(画面上の大きさ = 外接球の半径 ÷ 中心までの距離 × 100)。site_transform は恒等。
import { Matrix4, OrthographicCamera, PerspectiveCamera } from 'three';
import { childBox } from '../../../src/shared/node-box.ts';
import { nodeOriented } from '../../../src/renderer/view/lod-selector.ts';
import { boxesIntersect as boxesIntersectOf, cropOriented, type OrientedBox } from '../../../src/renderer/view/crop-box.ts';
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

describe('UT-822 LOD はクロップの箱に交わらないノード(site_transform で移した有向の箱で判定)を選ばず、子も候補にしない', () => {
  const tree: LodTree = {
    dataset: 0,
    matrix: new Matrix4().makeTranslation(10, 0, 0),
    rootBox: { min: [0, 0, 0], max: [8, 8, 8] },
    nodes: new Map(['r', 'r0', 'r00', 'r7', 'r70'].map((n) => [n, 1000])),
  };
  // 箱なしで全ノードを選ぶ配置: 真上から全体を見下ろす(H 10000 で 1 ノードも 100 px を割らない)。
  const cam = new PerspectiveCamera(90, 1, 0.01, 1000);
  cam.up.set(0, 1, 0);
  cam.position.set(14, 4, 30);
  cam.lookAt(14, 4, 0);
  cam.updateMatrixWorld();
  const names = (crop: OrientedBox | null, clip: { zMin: number; zMax: number } | null = null) =>
    new Set(new LodSelector().select({ camera: cam, height: 10_000 }, [tree], 1_000_000, clip, crop).map((s) => s.name));
  const box = (center: [number, number, number], size: [number, number, number], rotation: [number, number, number, number] = [1, 0, 0, 0]) => cropOriented({ center, size, rotation });

  it('UT-822 1・3. a・b・c', () => {
    expect(names(null)).toEqual(new Set(['r', 'r0', 'r00', 'r7', 'r70']));
    expect(names(box([16, 6, 6], [2, 2, 2]))).toEqual(new Set(['r', 'r7', 'r70']));
    expect(names(box([12, 2, 2], [1, 1, 1]))).toEqual(new Set(['r', 'r0', 'r00']));
  });

  it('UT-822 2. d 外接の軸に沿った箱は r0 に重なるが分離軸では分かれる回した箱', () => {
    // r0 はサイト座標で [10, 14] × [0, 4] × [0, 4]。z 軸まわり 45° の細長い箱を r0 の角 (14, 4) の外に、軸に沿った外接箱だけが重なるよう置く。
    const s = Math.SQRT1_2;
    const d = box([16.2, 6.2, 2], [6, 0.4, 2], [Math.cos(Math.PI / 8), 0, 0, Math.sin(Math.PI / 8)]);
    // 確かめ: 外接の軸に沿った箱(x・y の半分の幅 = (6/2·s + 0.4/2·s))は r0 に重なり、分離軸の判定では分かれる。
    const halfX = 3 * s + 0.2 * s;
    expect(16.2 - halfX).toBeLessThan(14);
    expect(6.2 - halfX).toBeLessThan(4);
    expect(boxesIntersectOf(nodeOriented({ min: [0, 0, 0], max: [4, 4, 4] }, tree.matrix), d)).toBe(false);
    const got = names(d);
    expect(got.has('r0')).toBe(false);
    expect(got.has('r00')).toBe(false);
  });
});

describe('UT-823 オルソの LOD は画面上の大きさを外接球の半径 ÷ 画面の 1 px の長さで求め、カメラを含む箱を最優先にせず、カメラの後ろの箱も選ぶ', () => {
  it('UT-823 1・2', () => {
    const cam = new OrthographicCamera(-3, 3, 3, -3, -10_000, 10_000);
    cam.up.set(0, 0, 1);
    cam.position.set(0, 0, 0);
    cam.lookAt(1, 0, 0);
    cam.updateMatrixWorld();
    const r = (radius: number): [number, number, number] => {
      const h = radius / Math.sqrt(3);
      return [h, h, h];
    };
    const trees = [rootOnly(1, [5, 0, 0], r(4)), rootOnly(2, [5, 0, 0], r(2.985)), rootOnly(3, [-5, 0, 0], r(3.015)), rootOnly(4, [0, 0, 0], r(3.015)), rootOnly(5, [5, 10, 0], r(3.015))];
    const selected = new LodSelector().select({ camera: cam, height: 200 }, trees, 1_000_000);
    expect(new Set(selected.map((s) => s.dataset))).toEqual(new Set([1, 3, 4]));
    expect(selected[0]!.dataset).toBe(1);
  });
});

describe('UT-W282 LodSelector は階の範囲とクロップの箱を両方当て、どちらか一方に交わらないノードを選ばない', () => {
  const tree: LodTree = {
    dataset: 0,
    matrix: new Matrix4().makeTranslation(10, 0, 0),
    rootBox: { min: [0, 0, 0], max: [8, 8, 8] },
    nodes: new Map(['r', 'r0', 'r00', 'r7', 'r70'].map((n) => [n, 1000])),
  };
  const cam = new PerspectiveCamera(90, 1, 0.01, 1000);
  cam.up.set(0, 1, 0);
  cam.position.set(14, 4, 30);
  cam.lookAt(14, 4, 0);
  cam.updateMatrixWorld();
  const names = (clip: { zMin: number; zMax: number } | null, crop: OrientedBox | null) =>
    new Set(new LodSelector().select({ camera: cam, height: 10_000 }, [tree], 1_000_000, clip, crop).map((s) => s.name));
  const box = (center: [number, number, number], size: [number, number, number]) => cropOriented({ center, size, rotation: [1, 0, 0, 0] });
  it('UT-W282 1・2', () => {
    expect(childBox(tree.rootBox, 7).min).toEqual([4, 4, 4]);
    expect(names({ zMin: 0, zMax: 4 }, box([16, 6, 6], [2, 2, 2]))).toEqual(new Set(['r']));
    expect(names({ zMin: 0, zMax: 8 }, box([12, 2, 2], [1, 1, 1]))).toEqual(new Set(['r', 'r0', 'r00']));
    const c = names({ zMin: 4.001, zMax: 8 }, null);
    expect(c.has('r0') || c.has('r00')).toBe(false);
  });
});
