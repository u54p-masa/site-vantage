// 向きのボタンとクロップのオービットの純関数(詳細設計 §45.2・§45.3・§45.6。単体試験仕様 test-unit/crop-orient.yml)。
import { describe, expect, it } from 'vitest';
import { type CloudCamera, type Vec3, add, length, scale, sub, viewDirection } from '../../../src/renderer/view/cloud-camera.ts';
import { ORIENT_BUTTONS, cropOrbitFrom, leaveFreeOrbit, orientAngles, orientCenter, orientDistance, orientFirstPerson, orientOrbit } from '../../../src/renderer/view/cloud-preset.ts';
import { cropHasPano, filterInCrop } from '../../../src/renderer/view/crop-box.ts';
import { ORBIT_FREE_PITCH_MAX, type OrbitState, orbitRotate, orbitThrough, orbitToCamera } from '../../../src/renderer/view/orbit-camera.ts';

const cam = (over: Partial<CloudCamera> = {}): CloudCamera => ({ position: [0, 0, 0], yaw: 40, pitch: -10, fov: 60, ...over });
const near = (a: readonly number[], b: readonly number[], eps = 1e-9): void => {
  expect(a.length).toBe(b.length);
  a.forEach((v, i) => expect(Math.abs(v - b[i]!)).toBeLessThanOrEqual(eps));
};

describe('UT-5700 orientAngles は 4 つのボタンの仰角を −89.9・89.9・0・−45 にし、方位を今のまま保つ', () => {
  it('4 つ', () => {
    const got = ORIENT_BUTTONS.map((b) => orientAngles(cam(), b));
    expect(got).toEqual([
      { yaw: 40, pitch: -89.9 },
      { yaw: 40, pitch: 89.9 },
      { yaw: 40, pitch: 0 },
      { yaw: 40, pitch: -45 },
    ]);
  });
});

describe('UT-5701 orientAngles は真上を向いているとき、ボトム以外で方位に 180° を足す', () => {
  it('89.9 と 89.89', () => {
    const up = cam({ yaw: 300, pitch: 89.9 });
    expect(ORIENT_BUTTONS.map((b) => orientAngles(up, b).yaw)).toEqual([120, 300, 120, 120]);
    const almost = cam({ yaw: 300, pitch: 89.89 });
    expect(ORIENT_BUTTONS.map((b) => orientAngles(almost, b).yaw)).toEqual([300, 300, 300, 300]);
  });
});

describe('UT-5702 orientCenter は箱の中心、画面の中央の点、注視点、視線の 5 m 先の順に選ぶ', () => {
  it('4 通り', () => {
    const c = cam({ yaw: 0, pitch: 0, position: [1, 2, 3] });
    const box: Vec3 = [9, 9, 9];
    const hit: Vec3 = [5, 5, 5];
    const target: Vec3 = [7, 7, 7];
    expect(orientCenter(c, box, hit, target)).toEqual(box);
    expect(orientCenter(c, null, hit, target)).toEqual(hit);
    expect(orientCenter(c, null, null, target)).toEqual(target);
    near(orientCenter(c, null, null, null), [6, 2, 3]);
  });
});

describe('UT-5703 orientDistance は位置と中心の距離で、1e−6 未満は 5', () => {
  it('3-4-5・0・6-8-10', () => {
    const c = cam({ position: [1, 1, 1] });
    expect(orientDistance(c, [4, 5, 1])).toBeCloseTo(5, 12);
    expect(orientDistance(c, [1, 1, 1])).toBe(5);
    expect(orientDistance(c, [7, 9, 1])).toBeCloseTo(10, 12);
  });
});

describe('UT-5704 orientFirstPerson はカメラを C − d·v に置いて C を向け、画角を保つ', () => {
  it('トップ', () => {
    const center: Vec3 = [10, 20, 0];
    const next = orientFirstPerson(cam({ fov: 50 }), center, 90, -89.9, 5);
    near(add(next.position, scale(viewDirection(next), 5)), center);
    expect([next.yaw, next.pitch, next.fov]).toEqual([90, -89.9, 50]);
  });
});

describe('UT-5705 orientOrbit は注視点を C にし、距離を 0.5〜上限に丸め、仰角の上限を 89.9 にする', () => {
  it('0.1・20・200', () => {
    const center: Vec3 = [1, 2, 3];
    const make = (d: number): OrbitState => orientOrbit(cam(), center, 10, 89.9, d, 100);
    expect([make(0.1).distance, make(20).distance, make(200).distance]).toEqual([0.5, 20, 100]);
    expect(make(20)).toEqual({ target: center, distance: 20, yaw: 10, pitch: 89.9, fov: 60, pitchMax: ORBIT_FREE_PITCH_MAX });
  });
});

describe('UT-5706 cropOrbitFrom はカメラの位置と向きを変えず、注視点を視線の上で箱の中心に最も近い所(0.5 m 以上)に置く', () => {
  it('a. 前の箱 b. 後ろの箱 c. 仰角の丸め', () => {
    const c = cam({ yaw: 0, pitch: 0 });
    const a = cropOrbitFrom(c, [10, 3, 0]);
    near(a.target, [10, 0, 0]);
    expect(a.distance).toBeCloseTo(10, 12);
    expect(a.pitchMax).toBe(ORBIT_FREE_PITCH_MAX);
    const back = orbitToCamera(a);
    near(back.position, c.position);
    expect([back.yaw, back.pitch, back.fov]).toEqual([c.yaw, c.pitch, c.fov]);
    const b = cropOrbitFrom(c, [-5, 0, 0]);
    expect(b.distance).toBe(0.5);
    near(orbitToCamera(b).position, c.position);
    const up = cropOrbitFrom(cam({ pitch: 89.99 }), [0, 0, 10]);
    expect(up.pitch).toBe(89.9);
  });
});

describe('UT-5707 leaveFreeOrbit は pitchMax を除き、仰角を 0 以下へ丸める', () => {
  it('30 と −20', () => {
    const o: OrbitState = { target: [1, 2, 3], distance: 4, yaw: 5, pitch: 30, fov: 60, pitchMax: 89.9 };
    expect(leaveFreeOrbit(o)).toEqual({ target: [1, 2, 3], distance: 4, yaw: 5, pitch: 0, fov: 60 });
    expect(leaveFreeOrbit({ ...o, pitch: -20 })).toEqual({ target: [1, 2, 3], distance: 4, yaw: 5, pitch: -20, fov: 60 });
    expect('pitchMax' in leaveFreeOrbit(o)).toBe(false);
  });
});

describe('UT-5708 orbitRotate は pitchMax があればその値まで、無ければ 0 まで仰角を上げ、pitchMax を引き継ぐ', () => {
  it('上へ大きく回す', () => {
    const o: OrbitState = { target: [0, 0, 0], distance: 4, yaw: 0, pitch: -10, fov: 60 };
    // dy が負(上へ)だと k が負なので仰角が上がる。
    const free = orbitRotate({ ...o, pitchMax: ORBIT_FREE_PITCH_MAX }, 0, -10_000, 1000);
    expect(free.pitch).toBe(89.9);
    expect(free.pitchMax).toBe(ORBIT_FREE_PITCH_MAX);
    expect(orbitRotate(o, 0, -10_000, 1000).pitch).toBe(0);
  });
  it('orbitThrough はカメラを変えない', () => {
    const c = cam({ position: [3, 4, 5], yaw: 123, pitch: 20 });
    const o = orbitThrough(c, 7);
    expect('pitchMax' in o).toBe(false);
    near(orbitToCamera(o).position, c.position);
    expect(length(sub(o.target, c.position))).toBeCloseTo(7, 12);
  });
});

describe('UT-5709 filterInCrop は箱が無ければ同じ配列を返し、あれば箱の中(境界を含む)の物だけを返す', () => {
  it('中・境界・外', () => {
    const items: Vec3[] = [
      [5, 5, 5],
      [10, 5, 5],
      [11, 5, 5],
    ];
    expect(filterInCrop(items, null, (p) => p)).toBe(items);
    expect(filterInCrop(items, { center: [5, 5, 5], size: [10, 10, 10], yaw: 0 }, (p) => p)).toEqual([items[0], items[1]]);
  });
});

describe('UT-5711 cropHasPano は撮影位置の水平の位置が箱の断面の中で、床から撮影位置までの縦の線が箱の高さにかかるときだけ真', () => {
  // 床 z = 0 に中心を置いた 10 × 10 × 3 m の箱(高さ −1.5〜1.5)。撮影位置の高さ 1.6 m は箱の上にはみ出す。
  const box = { center: [0, 0, 0] as Vec3, size: [10, 10, 3] as Vec3, yaw: 0 };
  it('撮影位置が箱の上でも、床からの縦の線が箱にかかれば真(以前の箱の内外の判定では偽)', () => {
    expect(cropHasPano(box, [2, 2, 1.6], 0)).toBe(true);
  });
  it('水平に箱の外なら偽、境界は真', () => {
    expect(cropHasPano(box, [6, 0, 1.6], 0)).toBe(false);
    expect(cropHasPano(box, [5, 0, 1.6], 0)).toBe(true);
  });
  it('縦の線が箱の上・下に外れれば偽(別の階)、縦の線の端が箱の上の面に触れれば真', () => {
    expect(cropHasPano(box, [0, 0, 5.1], 3.5)).toBe(false);
    expect(cropHasPano(box, [0, 0, -2], -3.5)).toBe(false);
    expect(cropHasPano(box, [0, 0, 3], 1.5)).toBe(true);
  });
  it('箱の向き(yaw)で回した断面で判定する', () => {
    const turned = { ...box, size: [20, 2, 3] as Vec3, yaw: Math.PI / 2 };
    expect(cropHasPano(turned, [0, 8, 1.6], 0)).toBe(true);
    expect(cropHasPano(turned, [8, 0, 1.6], 0)).toBe(false);
  });
});
