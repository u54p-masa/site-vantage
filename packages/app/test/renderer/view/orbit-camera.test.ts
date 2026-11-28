// orbit-camera.ts(詳細設計 §12.4)。オービットの状態と量、ドールハウスの視点、視点の補間。
import { describe, expect, it } from 'vitest';
import { direction, length, sub, type CloudCamera } from '../../../src/renderer/view/cloud-camera.ts';
import { orbitView, interpolateCamera, orbitKeeping, orbitMaxDistance, orbitPan, orbitPanMetersPerPx, orbitRotate, orbitToCamera, orbitWheel, type OrbitState } from '../../../src/renderer/view/orbit-camera.ts';
import { fitView } from '../../../src/renderer/view/site-fit.ts';

const close = (a: number, b: number): void => expect(a).toBeCloseTo(b, 4);
const closeVec = (a: readonly number[], b: readonly number[]): void => a.forEach((v, i) => close(v, b[i]!));
const O = (over: Partial<OrbitState> = {}): OrbitState => ({ target: [0, 0, 0], distance: 10, yaw: 0, pitch: -35, fov: 60, ...over });
/** 方位の差(度、−180〜180)。 */
const yawDiff = (a: number, b: number): number => ((a - b + 540) % 360) - 180;

describe('UT-1000 オービットの状態からカメラを求める(位置 = 注視点 − 向き × 距離)', () => {
  it('a. yaw 90・pitch −35 b. yaw 0・pitch 0', () => {
    const a = orbitToCamera(O({ target: [10, 20, 5], distance: 10, yaw: 90, pitch: -35 }));
    closeVec(a.position, [10, 11.8085, 10.7358]);
    expect([a.yaw, a.pitch, a.fov]).toEqual([90, -35, 60]);
    const b = orbitToCamera(O({ target: [10, 20, 5], yaw: 0, pitch: 0 }));
    closeVec(b.position, [0, 20, 5]);
    for (const [cam, target] of [[a, [10, 20, 5]], [b, [10, 20, 5]]] as const) {
      const toTarget = sub(target, cam.position);
      close(length(toTarget), 10);
      closeVec(direction(cam.yaw, cam.pitch), toTarget.map((v) => v / 10));
    }
  });
});

describe('UT-1001 左ドラッグの回す量は画面の幅で 360° で、押した時の状態から求め直す', () => {
  const start = O({ yaw: 0, pitch: -35 });
  it('a〜d', () => {
    const a = orbitRotate(start, 250, 0, 1000);
    close(yawDiff(a.yaw, -90), 0);
    close(a.yaw, 270);
    close(yawDiff(orbitRotate(start, 1000, 0, 1000).yaw, start.yaw), 0);
    close(orbitRotate(start, 0, 100, 1000).pitch, -71);
    orbitRotate(start, 100, 0, 1000);
    const d = orbitRotate(start, 200, 0, 1000);
    expect(d).toEqual(orbitRotate(O({ yaw: 0, pitch: -35 }), 200, 0, 1000));
    close(d.yaw, 288);
    for (const r of [a, d]) {
      expect(r.target).toEqual(start.target);
      expect(r.distance).toBe(start.distance);
      expect(r.fov).toBe(start.fov);
    }
  });
});

describe('UT-1002 仰角は −89.9°〜0° に挟み、注視点より下へ回らない', () => {
  it('a〜d', () => {
    const a = orbitRotate(O({ pitch: -35 }), 0, -200, 1000);
    const b = orbitRotate(O({ pitch: -35 }), 0, 200, 1000);
    const c = orbitRotate(O({ pitch: 0 }), 0, 0, 1000);
    const d = orbitRotate(O({ pitch: -89.9 }), 0, 0, 1000);
    expect([a.pitch, b.pitch, c.pitch, d.pitch]).toEqual([0, -89.9, 0, -89.9]);
    for (const o of [a, b, c, d]) expect(orbitToCamera(o).position[2]).toBeGreaterThanOrEqual(o.target[2] - 1e-9);
  });
});

describe('UT-1003 平行移動は注視点の奥行きの 1 px の長さで注視点ごと動かす', () => {
  it('a. dx b. dy c. 両方', () => {
    const start = O({ fov: 90, distance: 50, yaw: 0, pitch: 0 });
    const mPerPx = orbitPanMetersPerPx(start, 200);
    close(mPerPx, 0.5);
    closeVec(orbitPan(start, 10, 0, mPerPx).target, [0, 5, 0]);
    closeVec(orbitPan(start, 0, 10, mPerPx).target, [0, 0, 5]);
    const c = orbitPan(start, 10, 10, mPerPx);
    closeVec(c.target, [0, 5, 5]);
    expect([c.distance, c.yaw, c.pitch]).toEqual([50, 0, 0]);
  });
});

describe('UT-1004 ホイールは距離に 0.9 ^ (−deltaY ÷ 100) を掛け、0.5 m〜上限に挟む', () => {
  it.each([
    [10, -100, 9],
    [10, 100, 11.111111],
    [10, 0, 10],
    [0.52, -100, 0.5],
    [0.5, -100, 0.5],
    [48, 100, 50],
    [50, 100, 50],
  ])('distance %s・deltaY %s', (distance, deltaY, expected) => {
    const r = orbitWheel(O({ distance, target: [1, 2, 3], yaw: 40, pitch: -20 }), deltaY, 50);
    close(r.distance, expected);
    expect([r.target, r.yaw, r.pitch]).toEqual([[1, 2, 3], 40, -20]);
  });
});

describe('UT-1005 ドールハウスの視点は箱の中心を注視点に、仰角 −35° で外接球が収まる距離に置く', () => {
  const box = { min: [0, 0, 0], max: [20, 10, 6] } as const;
  it('a. aspect 1 b. aspect 0.5 c. 1 点の箱', () => {
    const a = orbitView(box, 1, 30, 60);
    expect(a.target).toEqual([10, 5, 3]);
    expect([a.yaw, a.pitch]).toEqual([30, -35]);
    close(a.distance, 23.1517);
    close(a.distance, fitView(box, 1, 60).distance);
    const b = orbitView(box, 0.5, 30, 60);
    expect(b.distance).toBeCloseTo(41.738, 2);
    close(b.distance, fitView(box, 0.5, 60).distance);
    const c = orbitView({ min: [3, 4, 5], max: [3, 4, 5] }, 1, 30, 60);
    expect(c.target).toEqual([3, 4, 5]);
    close(c.distance, 2);
    close(orbitMaxDistance(box, 1, 60), a.distance * 5);
  });
});

describe('UT-1006 視点の補間は位置と仰角が線形、方位が短い側で、smoothstep を掛ける', () => {
  const a: CloudCamera = { position: [0, 0, 0], yaw: 350, pitch: 0, fov: 60 };
  const b: CloudCamera = { position: [10, 0, 0], yaw: 10, pitch: -30, fov: 60 };
  it('t 0・0.25・0.5・1 と逆向き', () => {
    expect(interpolateCamera(a, b, 0)).toEqual(a);
    expect(interpolateCamera(a, b, 1)).toEqual(b);
    const half = interpolateCamera(a, b, 0.5);
    closeVec(half.position, [5, 0, 0]);
    close(yawDiff(half.yaw, 0), 0);
    close(half.pitch, -15);
    close(interpolateCamera(a, b, 0.25).position[0], 1.5625);
    close(yawDiff(interpolateCamera(b, a, 0.5).yaw, 0), 0);
  });
});

describe('UT-W600 orbit-camera.ts の挟みと補間の全分岐', () => {
  it('挟みの内外・幅 0 px・方位の差の符号・t の端', () => {
    expect(orbitRotate(O({ pitch: -89 }), 0, 100, 1000).pitch).toBe(-89.9);
    expect(orbitRotate(O({ pitch: -10 }), 0, -100, 1000).pitch).toBe(0);
    close(orbitRotate(O({ pitch: -40 }), 0, 10, 1000).pitch, -43.6);
    expect(orbitWheel(O({ distance: 0.4 }), 0, 50).distance).toBe(0.5);
    expect(orbitWheel(O({ distance: 60 }), 0, 50).distance).toBe(50);
    expect(orbitWheel(O({ distance: 20 }), 0, 50).distance).toBe(20);
    const zero = orbitRotate(O(), 10, 10, 0);
    for (const v of [zero.yaw, zero.pitch]) expect(Number.isFinite(v)).toBe(true);
    expect(Number.isFinite(orbitPanMetersPerPx(O(), 0))).toBe(true);
    const cam = (yaw: number): CloudCamera => ({ position: [0, 0, 0], yaw, pitch: 0, fov: 60 });
    close(interpolateCamera(cam(0), cam(170), 0.5).yaw, 85);
    close(interpolateCamera(cam(170), cam(0), 0.5).yaw, 85);
    close(interpolateCamera(cam(0), cam(190), 0.5).yaw, 275);
    close(interpolateCamera(cam(20), cam(20), 0.5).yaw, 20);
    expect(interpolateCamera(cam(0), cam(90), -1)).toEqual(cam(0));
    expect(interpolateCamera(cam(0), cam(90), 2)).toEqual(cam(90));
  });
});

describe('UT-1077 orbitKeeping は視点を変えずに視線の上の注視点のオービットを作り、見上げていれば下からも見られるオービットにする', () => {
  const cam: CloudCamera = { position: [0, 0, 1.6], yaw: 0, pitch: -10, fov: 60 };
  it('a. 視点を変えない・注視点は視線の上', () => {
    const o = orbitKeeping(cam, [10, 2, 0]);
    const back = orbitToCamera(o);
    back.position.forEach((v, i) => expect(v).toBeCloseTo(cam.position[i]!, 9));
    expect(back.yaw).toBe(0);
    expect(back.pitch).toBe(-10);
    expect(back.fov).toBe(60);
    const d = direction(0, -10);
    const t = 10 * d[0] + 2 * d[1] + (0 - 1.6) * d[2];
    expect(o.distance).toBeCloseTo(t, 9);
    expect(length(sub(o.target, cam.position))).toBeCloseTo(t, 9);
    expect(o.pitchMax).toBeUndefined();
  });
  it('b. 中心が後ろなら 0.5 m 先', () => expect(orbitKeeping(cam, [-10, 0, 0]).distance).toBe(0.5));
  it('c. 見上げていれば pitch を保ち pitchMax 89.9', () => expect(orbitKeeping({ ...cam, pitch: 20 }, [10, 0, 0])).toMatchObject({ pitch: 20, pitchMax: 89.9 }));
});
