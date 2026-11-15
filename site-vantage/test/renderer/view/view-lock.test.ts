// ビューの固定の純関数(詳細設計 §60.2。単体試験仕様 test-unit/view-lock.yml)。
import { describe, expect, it } from 'vitest';
import { type CloudCamera, pan, upAxis } from '../../../src/renderer/view/cloud-camera.ts';
import { orbitRotate } from '../../../src/renderer/view/orbit-camera.ts';
import {
  LOCK_AHEAD_M,
  LOCK_PITCH,
  LOCK_STAY_M,
  VIEW_LOCKS,
  boxCenter,
  flatAxes,
  flatLockCamera,
  flatPan,
  flatWheel,
  isFlatLock,
  isOrbitLock,
  lockAheadCenter,
  lockDragKind,
  lockOrbit,
  lockRotate,
  lockTransitKind,
  type ViewLock,
} from '../../../src/renderer/view/view-lock.ts';

const CAM: CloudCamera = { position: [1, 2, 3], yaw: 30, pitch: -10, fov: 60 };
const close = (a: readonly number[], b: readonly number[], eps = 1e-9): void => a.forEach((v, i) => expect(Math.abs(v - b[i]!)).toBeLessThanOrEqual(eps));

describe('UT-6700 固定の種類と仰角と組の判定、flatAxes の右と上、flatLockCamera の焦点の真上・今の高さ・方位', () => {
  it('a. 種類と仰角と組の判定', () => {
    expect(VIEW_LOCKS).toEqual(['none', 'top', 'bottom', 'side', 'bird']);
    expect(LOCK_PITCH).toEqual({ top: -89.9, bottom: 89.9, side: 0, bird: -45 });
    expect(VIEW_LOCKS.map((l) => isFlatLock(l))).toEqual([false, true, true, false, false]);
    expect(VIEW_LOCKS.map((l) => isOrbitLock(l))).toEqual([false, false, false, true, true]);
  });
  it('b. flatAxes は仰角 ±89.9° の upAxis の水平成分と同じ向き', () => {
    for (const lock of ['top', 'bottom'] as const) {
      const { right, up } = flatAxes(30, lock);
      const u = upAxis(30, LOCK_PITCH[lock]);
      const n = Math.hypot(u[0], u[1]);
      close(up, [u[0] / n, u[1] / n, 0], 1e-9);
      expect(right[2]).toBe(0);
      expect(Math.hypot(...up)).toBeCloseTo(1, 12);
    }
    close(flatAxes(0, 'top').up, [1, 0, 0]);
    close(flatAxes(0, 'bottom').up, [-1, 0, 0]);
  });
  it('c. flatLockCamera', () => {
    expect(flatLockCamera(CAM, 'top', [7, 8, 9])).toEqual({ position: [7, 8, 3], yaw: 30, pitch: -89.9, fov: 60 });
    expect(flatLockCamera({ ...CAM, orthoMpp: 0.012, yaw: 370 }, 'bottom', [7, 8, 9])).toEqual({ position: [7, 8, 3], yaw: 10, pitch: 89.9, fov: 60 });
  });
});

describe('UT-6701 flatPan は高さと向きを変えずに水平に動かし、トップでは今の平行移動(pan)の水平成分と同じ向き', () => {
  it('a. 水平 b. pan との向き', () => {
    const top = flatLockCamera(CAM, 'top', [0, 0, 0]);
    const moved = flatPan(top, 'top', 10, -20, 0.5);
    expect(moved.position[2]).toBe(3);
    expect([moved.yaw, moved.pitch, moved.fov]).toEqual([top.yaw, top.pitch, top.fov]);
    const ref = pan(top, 10, -20, 0.5);
    const d = [moved.position[0] - top.position[0], moved.position[1] - top.position[1]];
    const r = [ref.position[0] - top.position[0], ref.position[1] - top.position[1]];
    expect((d[0]! * r[0]! + d[1]! * r[1]!) / (Math.hypot(d[0]!, d[1]!) * Math.hypot(r[0]!, r[1]!))).toBeGreaterThan(0.999999);
    expect(Math.hypot(d[0]!, d[1]!)).toBeCloseTo(Math.hypot(10, 20) * 0.5, 9);
  });
  it('c. ボトムは画面の上が方位の後ろ', () => {
    const bottom = flatLockCamera({ ...CAM, yaw: 0 }, 'bottom', [0, 0, 0]);
    // 下へ 10 px ドラッグ(dy > 0)すると、カメラは画面の上の向き(−x)へ 10 × mPerPx 動く。
    close(flatPan(bottom, 'bottom', 0, 10, 1).position, [-10, 0, 3]);
  });
});

describe('UT-6702 flatWheel は鉛直だけに動く', () => {
  it('ホイール', () => {
    const top = flatLockCamera(CAM, 'top', [0, 0, 0]);
    close(flatWheel(top, 'top', -80, 2).position, [0, 0, 1]);
    close(flatWheel(top, 'bottom', -80, 2).position, [0, 0, 5]);
  });
});

describe('UT-6703 lockOrbit(side) は仰角 0° で pitchMax を持たず、lockRotate は縦の動きを捨て、lockDragKind が固定ごとにドラッグを絞り、boxCenter が箱の中心', () => {
  it('a. lockOrbit b. lockRotate', () => {
    const o = lockOrbit('side', [1, 2, 3], 400, 12, 60);
    expect(o).toEqual({ target: [1, 2, 3], distance: 12, yaw: 40, pitch: 0, fov: 60 });
    expect('pitchMax' in o).toBe(false);
    const r = lockRotate(o, 50, 1000);
    expect(r).toEqual(orbitRotate(o, 50, 0, 1000));
    expect(r.pitch).toBe(0);
    expect(r.yaw).not.toBe(40);
  });
  it('c. lockDragKind d. boxCenter', () => {
    const kinds = ['look', 'pan', 'orbit', null] as const;
    expect(kinds.map((k) => lockDragKind(k, 'none', false))).toEqual(['look', 'pan', 'orbit', null]);
    expect(kinds.map((k) => lockDragKind(k, 'top', false))).toEqual(['pan', 'pan', 'pan', null]);
    expect(kinds.map((k) => lockDragKind(k, 'bottom', false))).toEqual(['pan', 'pan', 'pan', null]);
    expect(kinds.map((k) => lockDragKind(k, 'side', false))).toEqual([null, null, 'orbit', null]);
    expect(boxCenter({ min: [0, 2, -4], max: [10, 4, 4] })).toEqual([5, 3, 0]);
  });
});

describe('UT-8608 lockOrbit(bird) は仰角 −45° で pitchMax を持たず、lockRotate が仰角を保ち、lockDragKind はバードで Alt の無い回り込みだけを通し、lockAheadCenter は視線の 10 m 先', () => {
  it('a. lockOrbit b. lockRotate', () => {
    const o = lockOrbit('bird', [1, 2, 3], 400, 12, 60);
    expect(o).toEqual({ target: [1, 2, 3], distance: 12, yaw: 40, pitch: -45, fov: 60 });
    expect('pitchMax' in o).toBe(false);
    const r = lockRotate(o, 50, 1000);
    // 方位は UT-6703 b(サイド)と同じだけ回る。
    expect(r.yaw).toBe(lockRotate(lockOrbit('side', [1, 2, 3], 400, 12, 60), 50, 1000).yaw);
    expect(r.yaw).not.toBe(40);
    expect([r.pitch, r.target, r.distance]).toEqual([-45, [1, 2, 3], 12]);
    expect(lockRotate(o, 0, 1000)).toEqual(o);
  });
  it('c. lockDragKind', () => {
    const kinds = ['look', 'pan', 'orbit', null] as const;
    for (const lock of ['side', 'bird'] as const) {
      expect(kinds.map((k) => lockDragKind(k, lock, false)), lock).toEqual([null, null, 'orbit', null]);
      expect(kinds.map((k) => lockDragKind(k, lock, true)), lock).toEqual([null, null, null, null]);
    }
  });
  it('d. lockAheadCenter', () => {
    expect(LOCK_AHEAD_M).toBe(10);
    close(lockAheadCenter({ position: [1, 2, 3], yaw: 0, pitch: 0, fov: 60 }), [11, 2, 3]);
    close(lockAheadCenter({ position: [1, 2, 3], yaw: 0, pitch: -30, fov: 60 }), [1 + 10 * Math.cos((30 * Math.PI) / 180), 2, -2]);
  });
});

describe('UT-8609 lockTransitKind はサイド・バードで位置の差が 1 mm 以下なら stay・超えれば release、トップ・ボトムは差によらず flat、none は free', () => {
  it('a〜d', () => {
    const from = [0, 0, 0] as const;
    for (const lock of ['side', 'bird'] as const) {
      const tos = [
        [0, 0, 0],
        [0.001, 0, 0],
        [0, 0, -0.001],
        [0.0010001, 0, 0],
        [0.0006, 0.0006, 0.0006],
        [100, 0, 0],
      ] as const;
      expect(tos.map((t) => lockTransitKind(lock, from, t)), lock).toEqual(['stay', 'stay', 'stay', 'release', 'release', 'release']);
    }
    for (const lock of ['top', 'bottom'] as const) {
      expect([lockTransitKind(lock, from, [0, 0, 0]), lockTransitKind(lock, from, [100, 50, -3])], lock).toEqual(['flat', 'flat']);
    }
    const none: ViewLock = 'none';
    expect([lockTransitKind(none, from, [0, 0, 0]), lockTransitKind(none, from, [100, 0, 0])]).toEqual(['free', 'free']);
    expect(LOCK_STAY_M).toBe(0.001);
  });
});
