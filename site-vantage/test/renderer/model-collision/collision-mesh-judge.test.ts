// 干渉チェックの高精度(メッシュ形状)の判定の純関数と、ModelShape の表面の口(詳細設計 §61.12。単体試験仕様 test-unit/model-collision.yml)。
import { BoxGeometry } from 'three';
import { describe, expect, it } from 'vitest';
import { DEFAULT_COLLISION_CONDITIONS, type CollisionConditions } from '../../../src/renderer/model-collision/collision-judge.ts';
import { DEFAULT_MESH_SURFACE_TOLERANCE, HitThinner, isMeshJudge, judgeMeshPoints, meshJudgeBox, meshSurfaceThreshold, type MeshSurfacePort } from '../../../src/renderer/model-collision/collision-mesh-judge.ts';
import { ModelShape } from '../../../src/renderer/physics/model-shape.ts';

const UNIT = { min: [-0.5, -0.5, -0.5] as [number, number, number], max: [0.5, 0.5, 0.5] as [number, number, number] };
const AT0 = { position: [0, 0, 0] as [number, number, number], quaternion: [0, 0, 0, 1] as [number, number, number, number], scale: [1, 1, 1] as [number, number, number] };
const cond = (over: Partial<CollisionConditions> = {}): CollisionConditions => ({ ...DEFAULT_COLLISION_CONDITIONS, meshMode: true, ...over });
const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];

describe('UT-6818 表面の許容距離(melco meshSurfaceThreshold)', () => {
  it('正のマージンはそのまま、0 以下・非有限は既定 0.005 m', () => {
    expect(DEFAULT_MESH_SURFACE_TOLERANCE).toBe(0.005);
    expect(meshSurfaceThreshold(0.02)).toBe(0.02);
    expect(meshSurfaceThreshold(0)).toBe(0.005);
    expect(meshSurfaceThreshold(-0.1)).toBe(0.005);
    expect(meshSurfaceThreshold(Number.NaN)).toBe(0.005);
    expect(DEFAULT_COLLISION_CONDITIONS.meshMode).toBe(false);
  });
});

describe('UT-6819 meshJudgeBox は尺度を当てた箱を許容距離だけ広げ、最下点の高さを持つ', () => {
  it('a 尺度 [2, 1, 1]・マージン 0', () => {
    const j = meshJudgeBox(UNIT, { ...AT0, position: [10, 20, 30], scale: [2, 1, 1] }, cond())!;
    expect(isMeshJudge(j)).toBe(true);
    expect(j.threshold).toBe(0.005);
    expect(j.origin).toEqual([10, 20, 30]);
    expect(j.box.min.map((v) => +v.toFixed(6))).toEqual([-1.005, -0.505, -0.505]);
    expect(j.box.max.map((v) => +v.toFixed(6))).toEqual([1.005, 0.505, 0.505]);
    expect(j.bottomZ).toBeCloseTo(-0.5);
    expect(j.groundTop).toBe(-Infinity);
    expect(j.groundMargin).toBe(0.05);
    expect(j.excludeBottom).toBe(false);
  });
  it('b X 軸まわり 90° では局所の y が高さになり、最下点は尺度を当てた y の最小', () => {
    const s = Math.SQRT1_2;
    const j = meshJudgeBox(UNIT, { ...AT0, quaternion: [s, 0, 0, s], scale: [1, 2, 1] }, cond({ boxMargin: 0.1, excludeBottom: true }))!;
    expect(j.bottomZ).toBeCloseTo(-1);
    expect(j.threshold).toBe(0.1);
    expect(j.box.max[1]).toBeCloseTo(1.1);
    expect(j.excludeBottom).toBe(true);
  });
  it('c 箱が無い・空・非有限なら null。簡易の判定の箱は高精度ではない', () => {
    expect(meshJudgeBox(null, AT0, cond())).toBeNull();
    expect(meshJudgeBox({ min: [1, 0, 0], max: [0, 1, 1] }, AT0, cond())).toBeNull();
    expect(meshJudgeBox({ min: [0, 0, Number.NaN], max: [1, 1, 1] }, AT0, cond())).toBeNull();
    expect(isMeshJudge({ origin: [0, 0, 0], rotation: [], box: UNIT, groundTop: 0 })).toBe(false);
  });
});

describe('UT-6820 judgeMeshPoints は箱 → 底面 → 接地面の帯 → 表面の距離の順に外す', () => {
  // 半径 0.5 の球面を表面とする偽の口(距離 = | |p| − 0.5 |)。呼ばれた回数を数える。
  const sphere = (): MeshSurfacePort & { calls: number } => {
    const port = { calls: 0, near: (x: number, y: number, z: number, t: number) => (port.calls++, Math.abs(Math.hypot(x, y, z) - 0.5) <= t) };
    return port;
  };
  const PTS = new Float32Array([0.5, 0, 0, 0.3, 0, 0, 2, 0, 0, 0, 0, -0.505, 0, 0.5, 0.2]);
  it('a 表面から許容距離以内の点だけを干渉とし、箱の外の点は表面を問わない', () => {
    const j = meshJudgeBox(UNIT, AT0, cond({ groundMargin: 0, boxMargin: 0.01 }))!;
    const s = sphere();
    const sink = new HitThinner();
    expect(judgeMeshPoints(PTS, I, j, s, sink)).toBe(2);
    expect(s.calls).toBe(4);
    expect([...sink.positions()].map((v) => +v.toFixed(3))).toEqual([0.5, 0, 0, 0, 0, -0.505]);
    // 内側の点(表面から 0.2 m)は数えない(体積でなく表面からの距離で判定する)
  });
  it('b 底面を除外すると最下点より下の当たりを外し、接地面マージンは最下点から ±の水平な帯を外す', () => {
    const s = sphere();
    expect(judgeMeshPoints(PTS, I, meshJudgeBox(UNIT, AT0, cond({ groundMargin: 0, boxMargin: 0.01, excludeBottom: true }))!, s, new HitThinner())).toBe(1);
    expect(judgeMeshPoints(PTS, I, meshJudgeBox(UNIT, AT0, cond({ groundMargin: 0.05, boxMargin: 0.01 }))!, s, new HitThinner())).toBe(1);
    // 帯は最下点(−0.5)から ±0.05 なので、−0.505 の点と、帯の上(−0.44)は残る
    const above = new Float32Array([0, 0.25, -0.44]);
    const near = { near: () => true };
    expect(judgeMeshPoints(above, I, meshJudgeBox(UNIT, AT0, cond({ groundMargin: 0.05, boxMargin: 0.1 }))!, near, new HitThinner())).toBe(1);
  });
  it('c from・to の範囲だけを判定し、行列でノードの相対の位置を J へ移す', () => {
    const j = meshJudgeBox(UNIT, AT0, cond({ groundMargin: 0, boxMargin: 0.01 }))!;
    const sink = new HitThinner();
    expect(judgeMeshPoints(PTS, I, j, sphere(), sink, 3, 15)).toBe(1);
    // l + (−1, 0, 0): 1.5 → 0.5 で当たる
    const shifted = [1, 0, 0, -1, 0, 1, 0, 0, 0, 0, 1, 0];
    expect(judgeMeshPoints(new Float32Array([1.5, 0, 0]), shifted, j, sphere(), new HitThinner())).toBe(1);
  });
});

describe('UT-6821 HitThinner は 2 cm の升目に 1 点だけ残し、数は間引く前に数え、上限で打ち切る', () => {
  it('升目と上限', () => {
    const t = new HitThinner();
    t.push(0, 0, 0);
    t.push(0.004, 0.004, 0.004);
    t.push(0.009, 0, 0);
    t.push(0.05, 0, 0);
    expect(t.count).toBe(4);
    expect(t.sampled).toBe(false);
    expect(t.positions().length).toBe(6);
    const c = new HitThinner(1);
    c.push(0, 0, 0);
    c.push(1, 1, 1);
    expect(c.count).toBe(2);
    expect(c.sampled).toBe(true);
    expect(c.positions().length).toBe(3);
    expect(HitThinner.VOXEL_M).toBe(0.02);
    expect(HitThinner.LIMIT).toBe(200_000);
  });
});

describe('UT-6826 ModelShape.near は形の座標の点から BVH の表面までの距離で答える', () => {
  it('辺 1 の立方体', () => {
    const shape = new ModelShape(new BoxGeometry(1, 1, 1));
    expect(shape.near(0.5, 0, 0, 0.01)).toBe(true);
    expect(shape.near(0.505, 0.1, 0.1, 0.01)).toBe(true);
    expect(shape.near(0.3, 0, 0, 0.01)).toBe(false);
    expect(shape.near(0, 0, 0, 0.01)).toBe(false);
    expect(shape.near(0.7, 0, 0, 0.1)).toBe(false);
    expect(shape.near(0.55, 0, 0, 0.1)).toBe(true);
  });
});
