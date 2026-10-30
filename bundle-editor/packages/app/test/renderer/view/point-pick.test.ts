// renderer/view/point-pick.ts(詳細設計 §4.27。test-unit/app-edit.yml の UT-621)。
import { Matrix4, PerspectiveCamera, Vector3 } from 'three';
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
