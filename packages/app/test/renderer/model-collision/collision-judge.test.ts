// 干渉チェックの判定の純関数(詳細設計 §61.2〜§61.4。単体試験仕様 test-unit/model-collision.yml)。
import { describe, expect, it } from 'vitest';
import type { AffineMatrix12 } from '../../../src/shared/bridge-api.ts';
import {
  COLLISION_DRAW_MAX,
  DEFAULT_COLLISION_CONDITIONS,
  HitSampler,
  applyBoxMargin,
  boxFilter,
  boxSize,
  judgeBox,
  judgePoints,
  nodeToJudge,
  parseBoxMargin,
  parseGroundMargin,
  parseSphereRadius,
  previewBoxes,
  quaternionMatrix,
  scaledBox,
  SPHERE_RADIUS_RANGE,
} from '../../../src/renderer/model-collision/collision-judge.ts';

const Z90: [number, number, number, number] = [0, 0, Math.SQRT1_2, Math.SQRT1_2];
const Z45: [number, number, number, number] = [0, 0, Math.sin(Math.PI / 8), Math.cos(Math.PI / 8)];
const UNIT = { min: [-0.5, -0.5, -0.5] as const, max: [0.5, 0.5, 0.5] as const };
const close = (a: readonly number[], b: readonly number[], eps = 1e-9): void => {
  expect(a.length).toBe(b.length);
  a.forEach((v, i) => expect(v, `${i}`).toBeCloseTo(b[i]!, -Math.log10(eps)));
};

describe('UT-6800 既定の条件と数値の受け方', () => {
  it('定数', () => {
    expect(DEFAULT_COLLISION_CONDITIONS).toEqual({ meshMode: false, groundMargin: 0.05, sphereRadius: 0.02, boxMargin: 0, excludeBottom: false, previewEnabled: false, flashing: true });
    expect(COLLISION_DRAW_MAX).toBe(200000);
  });
  it('地面の余裕', () => {
    expect(parseGroundMargin('0.1')).toBe(0.1);
    expect(parseGroundMargin('0')).toBe(0);
    expect(Object.is(parseGroundMargin('-0'), 0)).toBe(true);
    for (const raw of ['-0.1', 'abc', '']) expect(parseGroundMargin(raw)).toBeNull();
  });
  it('箱の余裕', () => {
    expect(parseBoxMargin('-0.2')).toBe(-0.2);
    expect(parseBoxMargin('1e3')).toBe(1000);
    expect(parseBoxMargin('Infinity')).toBeNull();
    expect(parseBoxMargin('x')).toBeNull();
  });
});

describe('UT-6801 applyBoxMargin', () => {
  const box = { min: [0, 0, 0] as const, max: [2, 4, 6] as const };
  it('a・b 広げる', () => {
    expect(applyBoxMargin(box, 0.5, false)).toEqual({ min: [-0.5, -0.5, -0.5], max: [2.5, 4.5, 6.5] });
    expect(applyBoxMargin(box, 0.5, true)).toEqual({ min: [-0.5, -0.5, 0], max: [2.5, 4.5, 6.5] });
  });
  it('c 反転を中点へ潰す', () => {
    expect(applyBoxMargin(box, -3, false)).toEqual({ min: [1, 2, 3], max: [1, 2, 3] });
  });
  it('d 0 と NaN は写し', () => {
    for (const m of [0, Number.NaN]) {
      const out = applyBoxMargin(box, m, false);
      expect(out).toEqual(box);
      expect(out).not.toBe(box);
    }
  });
});

describe('UT-6802 judgeBox', () => {
  it('a 尺度・向き・地面の余裕', () => {
    const j = judgeBox(UNIT, { position: [10, 20, 30], quaternion: Z90, scale: [2, 1, -1] }, DEFAULT_COLLISION_CONDITIONS)!;
    expect(j.origin).toEqual([10, 20, 30]);
    close(j.rotation, [0, -1, 0, 1, 0, 0, 0, 0, 1]);
    expect(j.box).toEqual({ min: [-1, -0.5, -0.5], max: [1, 0.5, 0.5] });
    expect(j.groundTop).toBeCloseTo(-0.45, 12);
    expect(boxSize(j)).toEqual([2, 1, 1]);
  });
  it('b 余裕', () => {
    const j = judgeBox(UNIT, { position: [0, 0, 0], quaternion: [0, 0, 0, 1], scale: [2, 1, 1] }, { ...DEFAULT_COLLISION_CONDITIONS, boxMargin: 0.1 })!;
    close([...j.box.min, ...j.box.max], [-1.1, -0.6, -0.6, 1.1, 0.6, 0.6]);
    expect(j.groundTop).toBeCloseTo(-0.55, 12);
  });
  it('c 箱が無い・空', () => {
    const pose = { position: [0, 0, 0] as const, quaternion: [0, 0, 0, 1] as const, scale: [1, 1, 1] as const };
    expect(judgeBox(null, pose, DEFAULT_COLLISION_CONDITIONS)).toBeNull();
    expect(judgeBox({ min: [1, 0, 0], max: [0, 1, 1] }, pose, DEFAULT_COLLISION_CONDITIONS)).toBeNull();
  });
  it('部品: scaledBox と長さ 0 のクォータニオン', () => {
    expect(scaledBox(UNIT, [-2, 1, 1])).toEqual({ min: [-1, -0.5, -0.5], max: [1, 0.5, 0.5] });
    expect(quaternionMatrix([0, 0, 0, 0])).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1]);
  });
});

describe('UT-6803 boxFilter', () => {
  const j = judgeBox({ min: [-1, -1, -1], max: [1, 1, 1] }, { position: [0, 0, 0], quaternion: Z45, scale: [1, 1, 1] }, DEFAULT_COLLISION_CONDITIONS)!;
  const f = boxFilter(j);
  it('a 中心を含む・b 角にわずかに触れる', () => {
    expect(f({ min: [-0.1, -0.1, -0.1], max: [0.1, 0.1, 0.1] }, 0)).toBe(1);
    expect(f({ min: [Math.SQRT2 - 1e-9, -0.1, -1], max: [3, 0.1, 1] }, 0)).toBe(1);
  });
  it('c 離れた・d 外接箱の角', () => {
    expect(f({ min: [10, 10, 10], max: [11, 11, 11] }, 0)).toBeNull();
    expect(f({ min: [1.15, 1.15, -0.1], max: [1.3, 1.3, 0.1] }, 0)).toBeNull();
  });
});

describe('UT-6804 judgePoints', () => {
  it('地面の帯と外を除き、t からの相対のサイト座標を保持へ渡す', () => {
    const j = judgeBox({ min: [-1, -1, -1], max: [1, 1, 1] }, { position: [100, 0, 0], quaternion: Z90, scale: [1, 1, 1] }, DEFAULT_COLLISION_CONDITIONS)!;
    const S: AffineMatrix12 = [1, 0, 0, 100, 0, 1, 0, 0, 0, 0, 1, 0];
    const m = nodeToJudge(j, S, [0, 0, 0]);
    const sampler = new HitSampler(10);
    const pos = new Float32Array([0, 0, 0, 0, 0, -0.97, 0, 1.5, 0, 0.5, 0, 0.5]);
    expect(judgePoints(pos, m, j, sampler)).toBe(2);
    close([...sampler.positions()], [0, 0, 0, 0.5, 0, 0.5], 1e-6);
  });
});

describe('UT-6805 HitSampler', () => {
  it('上限を超えると乱数で置き換える', () => {
    const rs = [0.1, 0.9];
    const s = new HitSampler(2, () => rs.shift()!);
    for (let i = 1; i <= 4; i++) s.push(i, i, i);
    expect(s.count).toBe(4);
    expect(s.sampled).toBe(true);
    expect([...s.positions()]).toEqual([3, 3, 3, 2, 2, 2]);
  });
  it('上限以下は押した順', () => {
    const s = new HitSampler(5, () => 0);
    s.push(1, 2, 3);
    s.push(4, 5, 6);
    expect(s.sampled).toBe(false);
    expect([...s.positions()]).toEqual([1, 2, 3, 4, 5, 6]);
  });
});

describe('UT-6817 球半径の受け方とマージンプレビューの箱', () => {
  it('a parseSphereRadius は有限で 0 より大きい値だけ', () => {
    expect(SPHERE_RADIUS_RANGE).toEqual({ min: 0.005, max: 0.1, step: 0.005 });
    expect(['0.02', '0.005', '0', '-0.01', 'abc', ''].map(parseSphereRadius)).toEqual([0.02, 0.005, null, null, null, null]);
  });
  it('b previewBoxes はマージンが 0 なら箱を描かず、接地面マージンが 0 ならガイドを描かず、空の箱では null', () => {
    const pose = { position: [10, 20, 30] as const, quaternion: [0, 0, 0.7071068, 0.7071068] as const, scale: [2, 1, 1] as const };
    const local = { min: [-0.5, -0.5, -0.5] as [number, number, number], max: [0.5, 0.5, 0.5] as [number, number, number] };
    const p = previewBoxes(local, pose, DEFAULT_COLLISION_CONDITIONS)!;
    expect(p.origin).toEqual([10, 20, 30]);
    expect(p.quaternion).toEqual([0, 0, 0.7071068, 0.7071068]);
    expect(p.before).toBeNull();
    expect(p.after).toBeNull();
    expect(p.ground!.box).toEqual({ min: [-1, -0.5, -0.5], max: [1, 0.5, 0.5] });
    expect(p.ground!.z).toBeCloseTo(-0.45);
    const q = previewBoxes(local, pose, { ...DEFAULT_COLLISION_CONDITIONS, boxMargin: 0.1, excludeBottom: true, groundMargin: 0 })!;
    expect(q.before).toEqual({ min: [-1, -0.5, -0.5], max: [1, 0.5, 0.5] });
    expect(q.after!.min[2]).toBeCloseTo(-0.5);
    expect(q.after!.max[2]).toBeCloseTo(0.6);
    expect(q.ground).toBeNull();
    expect(previewBoxes(null, pose, DEFAULT_COLLISION_CONDITIONS)).toBeNull();
    expect(previewBoxes({ min: [1, 0, 0], max: [0, 1, 1] }, pose, DEFAULT_COLLISION_CONDITIONS)).toBeNull();
  });
});
