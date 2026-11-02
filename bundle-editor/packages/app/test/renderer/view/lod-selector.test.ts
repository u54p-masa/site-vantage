// renderer/view/lod-selector.ts(詳細設計 §4.23・§5.14。test-unit/app-renderer.yml の UT-490・UT-491、
// app-cloud-crop.yml の UT-822・UT-823、app-cloud-lod.yml の UT-960〜UT-963)。UT-490・UT-491 はパースペクティブ・クロップの箱なし。
// カメラは縦の画角 90°・画面の高さ 200 px・縦横比 1(画面上の大きさ = 外接球の半径 ÷ 中心までの距離 × 100)。site_transform は恒等。
import { Matrix4, OrthographicCamera, PerspectiveCamera } from 'three';
import { childBox } from '../../../src/shared/node-box.ts';
import { datasetWeights, nodeOriented } from '../../../src/renderer/view/lod-selector.ts';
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

describe('UT-490 LOD は視野の外の箱を選ばず、根は大きさによらず候補にし、カメラが中にある箱を最優先にする', () => {
  it('UT-490 D4・D1・D2・D6 の順に選ぶ', () => {
    const trees = [
      rootOnly(1, [2.985, 0, 0], [1, 2, 2]),
      rootOnly(2, [3.015, 0, 0], [1, 2, 2]),
      rootOnly(3, [-3, 0, 0], [1, 2, 2]),
      rootOnly(4, [0.5, 0, 0], [1, 1, 1]),
      // D5: カメラを含む箱だが実ノードが無い(根 r の無い)データセット
      { ...rootOnly(5, [0.5, 0, 0], [1, 1, 1]), nodes: new Map() },
      // D6: 遠くの小さい根(約 0.17 px)
      rootOnly(6, [100, 0, 0], [0.1, 0.1, 0.1]),
    ];
    const selected = new LodSelector().select({ camera: camera([0, 0, 0]), height: 200 }, trees, 1_000_000);
    expect(selected.map((s) => s.dataset)).toEqual([4, 1, 2, 6]);
  });
});

describe('UT-491 LOD は重みの順に選び、足すと上限を超えるノードを取り出したらそこで選ぶのをやめる(後ろの小さいノードで埋めない)', () => {
  it('UT-491 上限 5 通り', () => {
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
    // b. r2(200,000)は入るが、先に取り出す r1(400,000)で超えるのでそこでやめる
    expect(names(600_000)).toEqual(new Set(['r', 'r3']));
    expect(names(1_000_000)).toEqual(new Set(['r', 'r3', 'r1', 'r2']));
    // d. 最後に取り出す r0 を足すと超える。e. 全部
    expect(names(1_040_000)).toEqual(new Set(['r', 'r3', 'r1', 'r2', 'r12']));
    expect(names(2_000_000)).toEqual(new Set(['r', 'r3', 'r1', 'r2', 'r12', 'r0']));
    expect(pick(1_000_000).map((n) => n.name)).toEqual(['r', 'r3', 'r1', 'r2']);
    for (const budget of [500_000, 600_000, 1_000_000, 1_040_000, 2_000_000]) {
      expect(pick(budget).reduce((sum, n) => sum + n.points, 0)).toBeLessThanOrEqual(budget);
    }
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
    new Set(new LodSelector().select({ camera: cam, height: 10_000 }, [tree], 1_000_000, crop).map((s) => s.name));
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

describe('UT-823 オルソの LOD は重みを外接球の半径 ÷ 画面の 1 px の長さで求め(1 ÷ 距離は足さない)、カメラを含む箱を最優先にせず、カメラの後ろの箱も選ぶ', () => {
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
    expect(new Set(selected.map((s) => s.dataset))).toEqual(new Set([1, 2, 3, 4]));
    expect(selected[0]!.dataset).toBe(1);
    // 重みは画面上の半径だけ(1 ÷ 距離は足さない)。カメラを含む D4 も Infinity にしない。
    const priority = new Map(selected.map((s) => [s.dataset, s.priority]));
    expect(priority.get(1)).toBeCloseTo((4 * 200) / 6, 9);
    expect(priority.get(4)).toBeCloseTo((3.015 * 200) / 6, 9);
  });
});

describe('UT-960 LOD は子のうち画面上の半径が 50 px に満たないものを候補にしない(50 px 以上は候補にする)', () => {
  // 根 [0, 8] × [−4, 4] × [−4, 4]、カメラ (−2, 0, 0) から +x。r0 は中心 (2, −2, −2)・半径 2√3・距離 √24、r4 は中心 (6, −2, −2)・距離 √72。
  const tree: LodTree = { dataset: 0, matrix: new Matrix4(), rootBox: { min: [0, -4, -4], max: [8, 4, 4] }, nodes: new Map(['r', 'r0', 'r4', 'r00'].map((n) => [n, 1000])) };
  const r0px = (2 * Math.sqrt(3)) / Math.sqrt(24);
  const names = (height: number) => new Set(new LodSelector().select({ camera: camera([-2, 0, 0]), height }, [tree], 1_000_000).map((s) => s.name));
  it('UT-960 a. r0 が 50.5 px b. 49.5 px', () => {
    expect(names((2 * 50.5) / r0px)).toEqual(new Set(['r', 'r0']));
    expect(names((2 * 49.5) / r0px)).toEqual(new Set(['r']));
  });
});

describe('UT-961 LOD の重みは画面上の半径に 1 ÷ 距離を足したもので、画面上の半径が同じなら近いノードが先', () => {
  it('UT-961 a. 上限 2,000 b. 上限 1,000', () => {
    // D1 中心 (3, 0, 0)・半分の幅 (1, 1, 1)、D2 中心 (6, 0, 0)・半分の幅 (2, 2, 2)(どちらも画面上の半径 100 ÷ √3 px)。D2 を先に渡す。
    const trees = [rootOnly(2, [6, 0, 0], [2, 2, 2]), rootOnly(1, [3, 0, 0], [1, 1, 1])];
    const pick = (budget: number) => new LodSelector().select({ camera: camera([0, 0, 0]), height: 200 }, trees, budget);
    expect(pick(2000).map((s) => s.dataset)).toEqual([1, 2]);
    expect(pick(1000).map((s) => s.dataset)).toEqual([1]);
    const [p1, p2] = pick(2000).map((s) => s.priority);
    expect(p1! - p2!).toBeCloseTo(1 / 3 - 1 / 6, 9);
  });
});

describe('UT-962 データセットの重みは 150 m 以内の地点の数と最も近い距離から、10 m 以内なら 100 × 数 ÷ 距離(0.1 m を下限)、ほかは 1 とし、和で割る', () => {
  it('UT-962 a', () => {
    const spots = [
      { dataset: 0, position: [2, 0, 0] as [number, number, number] },
      { dataset: 0, position: [0, 5, 0] as [number, number, number] },
      { dataset: 0, position: [0, 0, 200] as [number, number, number] },
      { dataset: 1, position: [20, 0, 0] as [number, number, number] },
      { dataset: 3, position: [0, 0, 0] as [number, number, number] },
    ];
    const w = datasetWeights([0, 0, 0], spots, [0, 1, 2, 3], 150);
    expect([...w.entries()]).toEqual([
      [0, 100 / 1102],
      [1, 1 / 1102],
      [2, 1 / 1102],
      [3, 1000 / 1102],
    ]);
  });
  it('UT-962 b 境: 10 m ちょうどと 150 m ちょうどは含め、150.001 m は数えない', () => {
    const at = (dataset: number, x: number) => ({ dataset, position: [x + 1, 0, 0] as [number, number, number] });
    const w = datasetWeights([1, 0, 0], [at(0, 10), at(0, 150), at(0, 150.001), at(1, 10.001)], [0, 1], 150);
    expect([...w.entries()]).toEqual([
      [0, 20 / 21],
      [1, 1 / 21],
    ]);
  });
});

describe('UT-963 LodSelector はデータセットの重みを掛け(載っていないデータセットは 1)、カメラが中にある箱は重みによらず最優先', () => {
  it('UT-963 a〜c', () => {
    const trees = [rootOnly(1, [3, 0, 0], [1, 1, 1]), rootOnly(2, [6, 0, 0], [2, 2, 2])];
    const order = (weights: ReadonlyMap<number, number> | null, list = trees) =>
      new LodSelector().select({ camera: camera([0, 0, 0]), height: 200 }, list, 1_000_000, null, weights).map((s) => s.dataset);
    expect(order(null)).toEqual([1, 2]);
    expect(order(new Map([[1, 0.1], [2, 0.9]]))).toEqual([2, 1]);
    // c. D4 はカメラを含み重み 0.001、D2 は載っていない(1)
    expect(order(new Map([[4, 0.001], [1, 0.5]]), [...trees, rootOnly(4, [0.5, 0, 0], [1, 1, 1])])).toEqual([4, 2, 1]);
  });
});

describe('点群の品質(§4.63・§5.47。test-unit/app-cloud-quality.yml)', () => {
  /** 根 [0, 8]³ の下へ一本道の実ノード(各 points 点)を depth 段まで持つ木(カメラは箱の中で、どの段も候補に入る)。 */
  const chain = (depth: number, points = 1000): LodTree => ({
    dataset: 0,
    matrix: new Matrix4(),
    rootBox: { min: [0, 0, 0], max: [8, 8, 8] },
    nodes: new Map(Array.from({ length: depth + 1 }, (_, i) => ['r' + '0'.repeat(i), points])),
  });
  const eye = camera([0.01, 0.01, 0.01]);
  const limits = (maxDepth: number, minNodePixels = 50) => ({ maxDepth, minNodePixels });

  it('UT-1520 段 = maxDepth は描き、超えた段は点数に足さず子も足さない。0 は根だけ。カメラの距離では変わらない', () => {
    const pick = (maxDepth: number, cam = eye) => new LodSelector().select({ camera: cam, height: 200 }, [chain(4)], 1_000_000, null, null, limits(maxDepth, 0));
    const a = pick(2);
    expect(a.map((s) => s.name)).toEqual(['r', 'r0', 'r00']);
    expect(a.reduce((t, s) => t + s.points, 0)).toBe(3000);
    expect(pick(0).map((s) => s.name)).toEqual(['r']);
    expect(pick(12).map((s) => s.name)).toEqual(['r', 'r0', 'r00', 'r000', 'r0000']);
    // カメラを離しても(最小ノードサイズ 0 なら全段が候補)同じ段まで
    expect(new Set(pick(2, camera([-100, 4, 4])).map((s) => s.name))).toEqual(new Set(['r', 'r0', 'r00']));
  });

  it('UT-1520 省略時の段の上限は既定の 8', () => {
    const selected = new LodSelector().select({ camera: eye, height: 200 }, [chain(10)], 1_000_000);
    expect(Math.max(...selected.map((s) => s.name.length - 1))).toBe(8);
  });

  it('UT-1521 上限の判定は視野より先: 視野の外のノードでも足すと上限を超えるならそこでやめる', () => {
    // 背後の大きな箱(重みが最大)と前の小さな箱
    const behind: LodTree = { ...rootOnly(0, [-6, 0, 0], [2, 2, 2]), nodes: new Map([['r', 5000]]) };
    const front = rootOnly(1, [20, 0, 0], [1, 1, 1]);
    const pick = (budget: number) => new LodSelector().select({ camera: camera([0, 0, 0]), height: 200 }, [behind, front], budget).map((s) => s.dataset);
    expect(pick(1000)).toEqual([]);
    // 上限を超えなければ背後は選ばず点数にも足さず、前を選ぶ
    expect(pick(5000)).toEqual([1]);
  });

  it('UT-1521 上限の判定は段より先: 段を超えたノードでも足すと上限を超えるならそこでやめる', () => {
    // カメラが r・r0 の中にあるので r → r0 の順。r0 の点数で上限を超えると、後ろのデータセットを選ばない
    const deep: LodTree = { dataset: 0, matrix: new Matrix4(), rootBox: { min: [-8, -8, -8], max: [8, 8, 8] }, nodes: new Map([['r', 100], ['r7', 9000]]) };
    const other = rootOnly(1, [20, 0, 0], [1, 1, 1]);
    const pick = (budget: number) => new LodSelector().select({ camera: camera([1, 1, 1]), height: 200 }, [deep, other], budget, null, null, limits(0)).map((s) => s.dataset + '/' + s.name);
    expect(pick(1100)).toEqual(['0/r']);
    // 上限を超えなければ段を超えたノードは点数に足さず、後ろを選ぶ
    expect(pick(9100)).toEqual(['0/r', '1/r']);
  });

  it('UT-1522 遠平面の外の箱は選ばない(範囲は視錐台で当たる)', () => {
    const near = rootOnly(0, [100, 0, 0], [1, 1, 1]);
    const far = rootOnly(1, [200, 0, 0], [1, 1, 1]);
    const pick = (cameraFar: number) => {
      const c = camera([0, 0, 0]);
      c.far = cameraFar;
      c.updateProjectionMatrix();
      return new LodSelector().select({ camera: c, height: 200 }, [near, far], 1_000_000).map((s) => s.dataset);
    };
    expect(new Set(pick(150))).toEqual(new Set([0]));
    expect(new Set(pick(300))).toEqual(new Set([0, 1]));
  });

  it('UT-1524 データセットの重みの半径は渡した範囲の値で、ちょうどの距離を含む', () => {
    const at = (dataset: number, x: number) => ({ dataset, position: [x, 0, 0] as [number, number, number] });
    // D0 は 5 m と 80 m の 2 地点。範囲 75 なら数 1、範囲 80 なら数 2
    const w = (radius: number) => datasetWeights([0, 0, 0], [at(0, 5), at(0, 80)], [0, 1], radius);
    expect([...w(75).entries()]).toEqual([[0, 20 / 21], [1, 1 / 21]]);
    expect([...w(80).entries()]).toEqual([[0, 40 / 41], [1, 1 / 41]]);
  });

  it('UT-1525 最小ノードサイズの反映: 子の画面上の半径が下限に満たなければ候補にせず、0 なら実ノードの子をすべて候補にする', () => {
    const tree: LodTree = { dataset: 0, matrix: new Matrix4(), rootBox: { min: [0, -4, -4], max: [8, 4, 4] }, nodes: new Map([['r', 1000], ['r0', 1000], ['r4', 1000]]) };
    // r0 の画面上の半径 = 2√3 ÷ √24 × 100 ≒ 70.7 px、r4 = 2√3 ÷ √72 × 100 ≒ 40.8 px
    const pick = (minNodePixels: number) => new Set(new LodSelector().select({ camera: camera([-2, 0, 0]), height: 200 }, [tree], 1_000_000, null, null, limits(8, minNodePixels)).map((s) => s.name));
    expect(pick(100)).toEqual(new Set(['r']));
    expect(pick(50)).toEqual(new Set(['r', 'r0']));
    expect(pick(10)).toEqual(new Set(['r', 'r0', 'r4']));
    expect(pick(0)).toEqual(new Set(['r', 'r0', 'r4']));
  });
});

describe('UT-2058 datasetWeights は上限を渡したときだけ、割る前の重みの頭を抑える', () => {
  const spots = [
    { dataset: 0, position: [1, 0, 0] as [number, number, number] },
    { dataset: 1, position: [5, 0, 0] as [number, number, number] },
    { dataset: 2, position: [100, 0, 0] as [number, number, number] },
  ];
  it('UT-2058 上限なしは今までと同じ、上限ありは近いデータセットどうしが並び、遠いものは 1 のまま', () => {
    expect([...datasetWeights([0, 0, 0], spots, [0, 1, 2], 150).entries()]).toEqual([...datasetWeights([0, 0, 0], spots, [0, 1, 2], 150, Infinity).entries()]);
    expect([...datasetWeights([0, 0, 0], spots, [0, 1, 2], 150).entries()]).toEqual([
      [0, 100 / 121],
      [1, 20 / 121],
      [2, 1 / 121],
    ]);
    expect([...datasetWeights([0, 0, 0], spots, [0, 1, 2], 150, 8).entries()]).toEqual([
      [0, 8 / 17],
      [1, 8 / 17],
      [2, 1 / 17],
    ]);
    // 上限より小さい重みは抑えない。
    expect(datasetWeights([0, 0, 0], spots, [0, 1, 2], 150, 50).get(1)).toBe(20 / 71);
  });
});
