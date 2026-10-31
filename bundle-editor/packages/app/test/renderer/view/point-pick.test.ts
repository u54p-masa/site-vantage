// renderer/view/point-pick.ts(詳細設計 §4.23・§4.27・§4.35。test-unit/app-edit.yml の UT-621、app-edit-branches.yml の UT-W190、app-floors.yml の UT-763、
// app-cloud-crop.yml の UT-824)。UT-621・UT-W190 はパースペクティブ・クロップの箱なし。
import { Matrix4, OrthographicCamera, PerspectiveCamera, Vector3 } from 'three';
import { cropInverse } from '../../../src/renderer/view/crop-box.ts';
import { describe, expect, it } from 'vitest';
import { pickFloorPoint, type PickNode } from '../../../src/renderer/view/point-pick.ts';

const W = 900;
const H = 600;

function camera(): PerspectiveCamera {
  const c = new PerspectiveCamera(60, W / H, 0.01, 1000);
  c.position.set(0, 0, 10);
  c.up.set(0, 1, 0);
  c.lookAt(0, 0, 0);
  c.updateMatrixWorld();
  c.updateProjectionMatrix();
  return c;
}

const node = (points: number[][], box: PickNode['box'], positions?: ArrayLike<number>): PickNode => ({
  box,
  offset: [0, 0, 0],
  matrix: new Matrix4(),
  positions: positions ?? Float32Array.from(points.flat()),
});

/** 読むと例外を投げる位置の配列(交わらないノードの点を読まないことを確かめる)。 */
const trap = new Proxy([] as number[], {
  get(target, prop) {
    if (prop === 'length' || typeof prop === 'symbol') throw new Error('N2 の位置を読んだ');
    return Reflect.get(target, prop);
  },
});

function screen(c: PerspectiveCamera, p: [number, number, number]): [number, number] {
  const v = new Vector3(...p).project(c);
  return [((v.x + 1) / 2) * W, ((1 - v.y) / 2) * H];
}

describe('UT-621 床の点は画面で 6 px 以内に描いている点のうちカメラに最も近い点で、視線の 6 px の円錐に交わるノードだけを見る', () => {
  const p1: [number, number, number] = [0, 0, 0];
  const p2: [number, number, number] = [0.05, 0, 1];
  const p3: [number, number, number] = [0.5, 0, 2];
  const N1 = node([p1, p2, p3], { min: [-1, -1, 0], max: [1, 1, 2] });
  const N2 = node([], { min: [50, 50, 0], max: [51, 51, 1] }, trap);

  it('UT-621 1〜3', () => {
    const c = camera();
    expect(pickFloorPoint([N1, N2], c, [W / 2, H / 2], W, H)?.map((n) => Math.round(n * 1e6) / 1e6)).toEqual(p2);
    const [sx, sy] = screen(c, p2);
    expect(pickFloorPoint([N1, N2], c, [sx + 5.9, sy], W, H)?.map((n) => Math.round(n * 1e6) / 1e6)).toEqual(p2);
    const far = pickFloorPoint([N1, N2], c, [sx + 6.1, sy], W, H);
    expect(far === null || far[0] !== p2[0]).toBe(true);
    expect(pickFloorPoint([N1, N2], c, [10, 10], W, H)).toBeNull();
  });
});

describe('UT-W190 床の点の残りの枝: カメラを含むノードは円錐を見ずに読み、カメラの後ろの点は捨て、同じ画素の遠い点は近い点に勝たない', () => {
  it('UT-W190 カメラ (0,0,10) を含む箱のノードで、後ろ (0,0,20)・近い (0,0,1)・遠い (0,0,0) の順に並べても近い点を取る', () => {
    const c = camera();
    const box: PickNode['box'] = { min: [-1, -1, -1], max: [1, 1, 21] };
    const behind: [number, number, number] = [0, 0, 20];
    const near: [number, number, number] = [0, 0, 1];
    const far: [number, number, number] = [0, 0, 0];
    expect(pickFloorPoint([node([behind, near, far], box)], c, [W / 2, H / 2], W, H)).toEqual(near);
    expect(pickFloorPoint([node([behind, far, near], box)], c, [W / 2, H / 2], W, H)).toEqual(near);
    expect(pickFloorPoint([node([behind], box)], c, [W / 2, H / 2], W, H)).toBeNull();
  });
});

describe('UT-763 床の点を拾う判定は、渡した階の範囲 [下端, 上端) の外の点を拾わない', () => {
  it('UT-763 a〜d', () => {
    const p1: [number, number, number] = [0, 0, 0];
    const p2: [number, number, number] = [0.05, 0, 1];
    const pick = (clip: PickNode['clip']) => {
      const N1: PickNode = { ...node([p1, p2], { min: [-1, -1, 0], max: [1, 1, 2] }), clip };
      return pickFloorPoint([N1], camera(), [W / 2, H / 2], W, H)?.map((n) => Math.round(n * 1e6) / 1e6) ?? null;
    };
    expect([pick(null), pick({ zMin: 0, zMax: 1 }), pick({ zMin: 0, zMax: 1.0001 }), pick({ zMin: 0.0001, zMax: 1 })]).toEqual([p2, p1, p2, null]);
  });
});

describe('UT-824 押した点はオルソでは半径 6 px × metersPerPx の視線の円柱に交わるノードだけを見て奥行きの最も小さい点を取り、どちらの投影でもクロップの箱の外の点を拾わない', () => {
  it('UT-824 1. a オルソ', () => {
    // カメラ (0, 0, 10) から −z・orthoHeight 6・H 600(1 px = 0.01 m)。
    const c = new OrthographicCamera(-3 * (W / H), 3 * (W / H), 3, -3, -10_000, 10_000);
    c.position.set(0, 0, 10);
    c.up.set(0, 1, 0);
    c.lookAt(0, 0, 0);
    c.updateMatrixWorld();
    const h = 600;
    const w = h * (W / H);
    const N1 = node([[0.059, 0, 0], [0.061, 0, 1], [0, 0, -1]], { min: [-1, -1, -1], max: [1, 1, 1] });
    const N2 = node([], { min: [50, 50, 0], max: [51, 51, 1] }, trap);
    const got = pickFloorPoint([N1, N2], c, [w / 2, h / 2], w, h);
    expect(got?.map((n) => Math.round(n * 1e6) / 1e6)).toEqual([0.059, 0, 0]);
  });

  it('UT-824 2. b・c パースペクティブでクロップの箱', () => {
    const p1: [number, number, number] = [0, 0, 0];
    const p2: [number, number, number] = [0.05, 0, 1];
    const p3: [number, number, number] = [0.5, 0, 2];
    const pick = (size: [number, number, number]) => {
      const N1: PickNode = { ...node([p1, p2, p3], { min: [-1, -1, 0], max: [1, 1, 2] }), crop: cropInverse({ center: [0, 0, 0], size, rotation: [1, 0, 0, 0] }) };
      return pickFloorPoint([N1], camera(), [W / 2, H / 2], W, H)?.map((n) => Math.round(n * 1e6) / 1e6) ?? null;
    };
    expect(pick([2, 2, 2])).toEqual(p2);
    expect(pick([2, 2, 1.998])).toEqual(p1);
  });
});
