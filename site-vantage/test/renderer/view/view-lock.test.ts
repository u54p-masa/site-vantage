// ビューの固定の純関数(詳細設計 §60.2。単体試験仕様 test-unit/view-lock.yml)。
import { describe, expect, it } from 'vitest';
import { type CloudCamera, MOVE_KEY_M_PER_FRAME, pan, upAxis } from '../../../src/renderer/view/cloud-camera.ts';
import { orbitRotate } from '../../../src/renderer/view/orbit-camera.ts';
import { LOCK_PITCH, VIEW_LOCKS, boxCenter, flatAxes, flatLockCamera, flatMoveByKeys, flatPan, flatWheel, isFlatLock, lockDragKind, sideLockOrbit, sideRotate } from '../../../src/renderer/view/view-lock.ts';

const CAM: CloudCamera = { position: [1, 2, 3], yaw: 30, pitch: -10, fov: 60 };
const close = (a: readonly number[], b: readonly number[], eps = 1e-9): void => a.forEach((v, i) => expect(Math.abs(v - b[i]!)).toBeLessThanOrEqual(eps));

describe('UT-6700 固定の種類と仰角、flatAxes の右と上、flatLockCamera の焦点の真上・今の高さ・方位', () => {
  it('a. 種類と仰角', () => {
    expect(VIEW_LOCKS).toEqual(['none', 'top', 'bottom', 'side']);
    expect(LOCK_PITCH).toEqual({ top: -89.9, bottom: 89.9 });
    expect(['none', 'top', 'bottom', 'side'].map((l) => isFlatLock(l as never))).toEqual([false, true, true, false]);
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
    expect(flatLockCamera({ ...CAM, orthoHeight: 12, yaw: 370 }, 'bottom', [7, 8, 9])).toEqual({ position: [7, 8, 3], yaw: 10, pitch: 89.9, fov: 60 });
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

describe('UT-6702 flatWheel は鉛直だけに動き、flatMoveByKeys は W・S・A・D を水平に動かし Q・E を動かさない', () => {
  it('a. ホイール', () => {
    const top = flatLockCamera(CAM, 'top', [0, 0, 0]);
    close(flatWheel(top, 'top', -80, 2).position, [0, 0, 1]);
    close(flatWheel(top, 'bottom', -80, 2).position, [0, 0, 5]);
  });
  it('b. キー', () => {
    const top = flatLockCamera({ ...CAM, yaw: 0 }, 'top', [0, 0, 0]);
    const step = MOVE_KEY_M_PER_FRAME;
    close(flatMoveByKeys(top, 'top', new Set(['KeyW']), false, 1000 / 60).position, [step, 0, 3]);
    close(flatMoveByKeys(top, 'top', new Set(['KeyD']), false, 1000 / 60).position, [0, -step, 3]);
    close(flatMoveByKeys(top, 'top', new Set(['KeyQ', 'KeyE']), false, 1000 / 60).position, [0, 0, 3]);
    close(flatMoveByKeys(top, 'top', new Set(['KeyW']), true, 1000, 2).position, [step * 6 * 5 * 2, 0, 3]);
  });
});

describe('UT-6703 sideLockOrbit は仰角 0° で pitchMax を持たず、sideRotate は縦の動きを捨て、lockDragKind が固定ごとにドラッグを絞り、boxCenter が箱の中心', () => {
  it('a. sideLockOrbit b. sideRotate', () => {
    const o = sideLockOrbit([1, 2, 3], 400, 12, 60);
    expect(o).toEqual({ target: [1, 2, 3], distance: 12, yaw: 40, pitch: 0, fov: 60 });
    expect('pitchMax' in o).toBe(false);
    const r = sideRotate(o, 50, 1000);
    expect(r).toEqual(orbitRotate(o, 50, 0, 1000));
    expect(r.pitch).toBe(0);
    expect(r.yaw).not.toBe(40);
  });
  it('c. lockDragKind d. boxCenter', () => {
    const kinds = ['look', 'pan', 'orbit', null] as const;
    expect(kinds.map((k) => lockDragKind(k, 'none'))).toEqual(['look', 'pan', 'orbit', null]);
    expect(kinds.map((k) => lockDragKind(k, 'top'))).toEqual(['pan', 'pan', 'pan', null]);
    expect(kinds.map((k) => lockDragKind(k, 'bottom'))).toEqual(['pan', 'pan', 'pan', null]);
    expect(kinds.map((k) => lockDragKind(k, 'side'))).toEqual([null, null, 'orbit', null]);
    expect(boxCenter({ min: [0, 2, -4], max: [10, 4, 4] })).toEqual([5, 3, 0]);
  });
});
