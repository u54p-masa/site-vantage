// モデルの形(詳細設計 §65.6。単体試験仕様 test-unit/model-physics.yml)。WebGL を持たない three の Scene の上で試す。
import { BoxGeometry, BufferAttribute, BufferGeometry, Group, Matrix4, Mesh, MeshBasicMaterial, Scene } from 'three';
import { describe, expect, it, vi } from 'vitest';
import type { Vec3 } from '../../../src/shared/node-box.ts';
import type { Quat, ShapePort } from '../../../src/renderer/physics/contact.ts';
import { ModelShape, ShapeCache, buildModelShape } from '../../../src/renderer/physics/model-shape.ts';
import { collectRootLocalMeshes } from '../../../src/renderer/view/model3d/model3d-layer.ts';

const ID: Quat = [0, 0, 0, 1];
const Z90: Quat = [0, 0, Math.SQRT1_2, Math.SQRT1_2];

/** 外側の局所の箱 [−0.5, 0.5]³ の Mesh を持つ外側を場面に置き、尺度 scale の形を作る。 */
function shapeOf(scale: Vec3): ModelShape {
  const scene = new Scene();
  const outer = new Group();
  outer.add(new Mesh(new BoxGeometry(1, 1, 1), new MeshBasicMaterial()));
  scene.add(outer);
  outer.updateMatrixWorld(true);
  const shape = buildModelShape(collectRootLocalMeshes(outer, () => false), scale);
  if (shape === null) throw new Error('形が無い');
  return shape;
}

describe('UT-7016 形は尺度まで当てた頂点で BVH を作り、表面への最短の点を位置とクォータニオンで I の m の距離で返す', () => {
  const shape = shapeOf([2, 1, 1]);
  const pose = { position: [1, 0, 0] as Vec3, quaternion: ID };
  it('a. 点 (2.01, 0, 0) は距離 0.01・最短の点 (2, 0, 0)', () => {
    const c = shape.closestPoint(pose, [2.01, 0, 0], 0.02)!;
    expect(c.distance).toBeCloseTo(0.01, 6);
    c.point.forEach((v, a) => expect(v).toBeCloseTo([2, 0, 0][a]!, 6));
  });
  it('b. 点 (1, 0.51, 0) は距離 0.01', () => {
    expect(shape.closestPoint(pose, [1, 0.51, 0], 0.02)!.distance).toBeCloseTo(0.01, 6);
  });
  it('c. 点 (2.05, 0, 0) は上限の外で無し', () => {
    expect(shape.closestPoint(pose, [2.05, 0, 0], 0.02)).toBeNull();
  });
  it('d. Z 90° の外接箱は [0.5, 1.5] × [−1, 1] × [−0.5, 0.5]', () => {
    const b = shape.bounds({ position: [1, 0, 0], quaternion: Z90 });
    [0.5, -1, -0.5].forEach((v, a) => expect(b.min[a]).toBeCloseTo(v, 6));
    [1.5, 1, 0.5].forEach((v, a) => expect(b.max[a]).toBeCloseTo(v, 6));
  });
  it('UT-7016 (support). Z 90° の姿勢で向き +x の成分の最大は 0.5、+y は 1、斜め (1, 1)/√2 は 1.5/√2(位置は含めない)', () => {
    const p = { position: [9, 9, 9] as const, quaternion: Z90 };
    expect(shape.support(p, [1, 0, 0])).toBeCloseTo(0.5, 6);
    expect(shape.support(p, [0, 1, 0])).toBeCloseTo(1, 6);
    expect(shape.support(p, [Math.SQRT1_2, Math.SQRT1_2, 0])).toBeCloseTo(1.5 * Math.SQRT1_2, 6);
  });
});

describe('UT-7017 真下・上向きのレイと交差は姿勢つきで I の値を返し、形は尺度か形の版が替わったときだけ作り直す', () => {
  const a = shapeOf([1, 1, 1]);
  const b = shapeOf([1, 1, 1]);
  const at = (p: Vec3) => ({ position: p, quaternion: ID });
  it('a. A に (0, 0, 3) から真下は z 1.0', () => expect(a.raycastDown(at([0, 0, 0.5]), [0, 0, 3])).toBeCloseTo(1, 6));
  it('b. A に (0, 0, −1) から上向きは z 0', () => expect(a.raycastUp(at([0, 0, 0.5]), [0, 0, -1])).toBeCloseTo(0, 6));
  it('c. A と B(0.8 離れ)は交わる', () => expect(a.intersects(at([0, 0, 0.5]), b, at([0.8, 0, 0.5]))).toBe(true));
  it('d. B を 1.2 へ動かすと交わらない', () => expect(a.intersects(at([0, 0, 0.5]), b, at([1.2, 0, 0.5]))).toBe(false));
  it('e. A に (3, 3, 3) から真下は当たり無し', () => expect(a.raycastDown(at([0, 0, 0.5]), [3, 3, 3])).toBeNull());
  it('f. 位置・回転では作り直さず、尺度と形の版で作り直す', () => {
    const cache = new ShapeCache();
    const build = vi.fn(() => shapeOf([1, 1, 1]));
    const first = cache.get('A', 1, [1, 1, 1], build);
    // 位置と回転は鍵に入らない(問い合わせの姿勢で渡す)ので同じ形のまま。
    expect(cache.get('A', 1, [1, 1, 1], build)).toBe(first);
    expect(build).toHaveBeenCalledTimes(1);
    cache.get('A', 1, [2, 1, 1], build);
    expect(build).toHaveBeenCalledTimes(2);
    cache.get('A', 2, [2, 1, 1], build);
    expect(build).toHaveBeenCalledTimes(3);
  });
});

describe('UT-7017 の分岐: 形の作り方と問い合わせの前提', () => {
  it('ModelShape でない相手とは交わらないとし、控えの無いモデルの鍵は null', () => {
    const a = shapeOf([1, 1, 1]);
    const fake = { closestPoint: () => null, raycastDown: () => null, raycastUp: () => null, intersects: () => true, bounds: () => ({ min: [0, 0, 0], max: [1, 1, 1] }), support: () => 0 } as const satisfies ShapePort;
    expect(a.intersects({ position: [0, 0, 0], quaternion: ID }, fake, { position: [0, 0, 0], quaternion: ID })).toBe(false);
    expect(new ShapeCache().keyOf('X')).toBeNull();
  });
  it('索引の無いジオメトリから作り、3 成分でない位置と非有限の三角形を除き、三角形が無ければ null', () => {
    const plain = new Mesh(new BoxGeometry(1, 1, 1).toNonIndexed(), new MeshBasicMaterial());
    const flat = new Mesh(new BufferGeometry().setAttribute('position', new BufferAttribute(new Float32Array(6), 2)), new MeshBasicMaterial());
    const nan = new Mesh(new BufferGeometry().setAttribute('position', new BufferAttribute(new Float32Array([Number.NaN, 0, 0, 1, 0, 0, 0, 1, 0]), 3)), new MeshBasicMaterial());
    const id = new Matrix4();
    const shape = buildModelShape([{ mesh: plain, toRoot: id }, { mesh: flat, toRoot: id }, { mesh: nan, toRoot: id }], [1, 1, 1]);
    expect(shape?.triangles).toBe(12);
    expect(buildModelShape([{ mesh: flat, toRoot: id }, { mesh: nan, toRoot: id }], [1, 1, 1])).toBeNull();
  });
});
