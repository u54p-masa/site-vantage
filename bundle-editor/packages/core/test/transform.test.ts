// サイト座標への変換(詳細設計 §4.3。test-unit/bundle.yml の UT-40・UT-41・UT-W12)。
import { describe, expect, it } from 'vitest';
import {
  multiplyQuat,
  quaternionFromMatrix,
  siteTransformOf,
  toSitePose,
  type Mat3,
  type Quat,
  type SiteTransformJson,
  type Vec3,
} from '../src/bundle/transform.ts';

const H = Math.SQRT1_2;

function json(m: Mat3, t: Vec3 = [0, 0, 0]): SiteTransformJson {
  return { r11: m[0], r12: m[1], r13: m[2], r21: m[3], r22: m[4], r23: m[5], r31: m[6], r32: m[7], r33: m[8], tx: t[0], ty: t[1], tz: t[2] };
}

function expectClose(actual: readonly number[], expected: readonly number[], digits = 9): void {
  expect(actual).toHaveLength(expected.length);
  expected.forEach((v, i) => expect(actual[i]).toBeCloseTo(v, digits));
}

/** 軸 u(単位)まわり θ の回転行列(ロドリゲスの式)。 */
function axisAngleMatrix(u: Vec3, theta: number): Mat3 {
  const [x, y, z] = u;
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  const k = 1 - c;
  return [
    c + x * x * k, x * y * k - z * s, x * z * k + y * s,
    y * x * k + z * s, c + y * y * k, y * z * k - x * s,
    z * x * k - y * s, z * y * k + x * s, c + z * z * k,
  ];
}

function axisAngleQuat(u: Vec3, theta: number): Quat {
  const s = Math.sin(theta / 2);
  return [Math.cos(theta / 2), u[0] * s, u[1] * s, u[2] * s];
}

/** 四元数でベクトルを回す(q ⊗ (0, v) ⊗ q*)。 */
function rotateByQuat(q: Quat, v: Vec3): number[] {
  const conj: Quat = [q[0], -q[1], -q[2], -q[3]];
  const r = multiplyQuat(multiplyQuat(q, [0, v[0], v[1], v[2]]), conj);
  return [r[1], r[2], r[3]];
}

function rotateByMatrix(m: Mat3, v: Vec3): number[] {
  return [
    m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
    m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
    m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
  ];
}

const IDENTITY: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const Z90: Mat3 = [0, -1, 0, 1, 0, 0, 0, 0, 1];
const Z180: Mat3 = [-1, 0, 0, 0, -1, 0, 0, 0, 1];

describe('UT-40 toSitePose は位置を R·p + t、向きを q(R) ⊗ q(左から掛ける)でサイト座標へ移す', () => {
  it('UT-40 a 恒等・並進 0 では位置と向きが変わらない', () => {
    const pose = toSitePose(siteTransformOf(json(IDENTITY)), [1, 2, 3], [1, 0, 0, 0]);
    expect(pose.position).toEqual([1, 2, 3]);
    expect(pose.quaternion).toEqual([1, 0, 0, 0]);
  });

  it('UT-40 b z 軸まわり +90°・並進 (1,2,3) で位置 (1,3,3)・向き [√½, 0, 0, √½]', () => {
    const pose = toSitePose(siteTransformOf(json(Z90, [1, 2, 3])), [1, 0, 0], [1, 0, 0, 0]);
    expectClose(pose.position, [1, 3, 3]);
    expectClose(pose.quaternion, [H, 0, 0, H]);
  });

  it('UT-40 c 向きは q(R) ⊗ q = [0.5, 0.5, 0.5, 0.5](右から掛けた [0.5, 0.5, −0.5, 0.5] ではない)', () => {
    const pose = toSitePose(siteTransformOf(json(Z90, [1, 2, 3])), [1, 0, 0], [H, H, 0, 0]);
    expectClose(pose.quaternion, [0.5, 0.5, 0.5, 0.5]);
  });

  it('UT-40 siteTransformOf は 12 個の数を行優先の回転と並進に並べる', () => {
    const t = siteTransformOf({ r11: 1, r12: 2, r13: 3, r21: 4, r22: 5, r23: 6, r31: 7, r32: 8, r33: 9, tx: 10, ty: 11, tz: 12 });
    expect(t.rotation).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(t.translation).toEqual([10, 11, 12]);
  });
});

describe('UT-41 直交からわずかにずれた行列でも単位長の四元数を返し、w ≥ 0 にそろえる', () => {
  it('UT-41 a z 軸まわり 30° の全要素を 1.0001 倍しても単位長で、z 軸まわり 30° と一致する', () => {
    const m = axisAngleMatrix([0, 0, 1], Math.PI / 6).map((v) => v * 1.0001) as unknown as Mat3;
    const q = siteTransformOf(json(m)).quaternion;
    expect(Math.hypot(...q)).toBeCloseTo(1, 12);
    expectClose(q, axisAngleQuat([0, 0, 1], Math.PI / 6), 4);
    const pose = toSitePose(siteTransformOf(json(m)), [0, 0, 0], [1, 0, 0, 0]);
    expect(Math.hypot(...pose.quaternion)).toBeCloseTo(1, 12);
  });

  it('UT-41 b 恒等の変換で q = [−0.6, 0.8, 0, 0] は符号を反転して [0.6, −0.8, 0, 0]', () => {
    const pose = toSitePose(siteTransformOf(json(IDENTITY)), [0, 0, 0], [-0.6, 0.8, 0, 0]);
    expect(pose.quaternion).toEqual([0.6, -0.8, 0, 0]);
  });

  it('UT-41 c z 軸まわり 180° の変換で q = [0, 0, 0, 1] は積 [−1, 0, 0, 0] の符号を反転して [1, 0, 0, 0]', () => {
    expect(multiplyQuat([0, 0, 0, 1], [0, 0, 0, 1])).toEqual([-1, 0, 0, 0]);
    const pose = toSitePose(siteTransformOf(json(Z180)), [0, 0, 0], [0, 0, 0, 1]);
    expect(pose.quaternion).toEqual([1, 0, 0, 0]);
  });
});

describe('UT-W12 回転行列から四元数を作る 4 つの枝(対角和が正・r11・r22・r33 が最大)がそれぞれ正しい', () => {
  it('UT-W12 a z 軸まわり 30°(対角和 > 0)は [cos15°, 0, 0, sin15°]', () => {
    const r = (15 * Math.PI) / 180;
    expectClose(quaternionFromMatrix(axisAngleMatrix([0, 0, 1], Math.PI / 6)), [Math.cos(r), 0, 0, Math.sin(r)]);
  });

  it('UT-W12 b x 軸まわり 180°(r11 が最大)は [0, 1, 0, 0]', () => {
    expect(quaternionFromMatrix([1, 0, 0, 0, -1, 0, 0, 0, -1])).toEqual([0, 1, 0, 0]);
  });

  it('UT-W12 c y 軸まわり 180°(r22 が最大)は [0, 0, 1, 0]', () => {
    expect(quaternionFromMatrix([-1, 0, 0, 0, 1, 0, 0, 0, -1])).toEqual([0, 0, 1, 0]);
  });

  it('UT-W12 d z 軸まわり 180°(r33 が最大)は [0, 0, 0, 1]', () => {
    expect(quaternionFromMatrix(Z180)).toEqual([0, 0, 0, 1]);
  });

  it('UT-W12 e 軸 (1,1,1)/√3 まわり 170° は軸角の四元数と一致し、回したベクトルが行列で回したものと一致する', () => {
    const k = 1 / Math.sqrt(3);
    const axis: Vec3 = [k, k, k];
    const theta = (170 * Math.PI) / 180;
    const m = axisAngleMatrix(axis, theta);
    const q = quaternionFromMatrix(m);
    expectClose(q, axisAngleQuat(axis, theta));
    for (const v of [[1, 0, 0], [0, 1, 0], [0.3, -2, 5]] as const) {
      expectClose(rotateByQuat(q, v), rotateByMatrix(m, v));
    }
  });
});
