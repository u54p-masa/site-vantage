// カメラの量の計算(詳細設計 §1.5)。
import { describe, expect, it } from 'vitest';
import { clampPitch, inertiaAmount, isMoveKey, look, moveByKeys, pan, panMetersPerPx, projectToScreen, upAxis, wheelMove, wrapYaw, type CloudCamera } from '../../../src/renderer/view/cloud-camera.ts';
import { moveSpeed, panDepth } from '../../../src/renderer/view/site-fit.ts';

const CAM: CloudCamera = { position: [0, 0, 0], yaw: 0, pitch: 0, fov: 60 };

describe('cloud-camera', () => {
  it('UT-261 一人称の量の計算', () => {
    // a. 幅 1,000 px で 500 px の見回し。
    expect(look(CAM, 500, 0, 1000).yaw).toBeCloseTo(50);
    // b. 上下の限界。
    expect(look(CAM, 0, 100000, 1000).pitch).toBe(89.99);
    expect(look(CAM, 0, -100000, 1000).pitch).toBe(-89.99);
    // c. ホイール deltaY 80 で箱までの距離が 10 m と 40 m。
    const box = { min: [0, 0, 0], max: [1, 1, 1] } as const;
    const at10 = [11, 0.5, 0.5] as const;
    const at40 = [41, 0.5, 0.5] as const;
    expect(Math.abs(wheelMove(CAM, [1, 0, 0], 80, moveSpeed(at10, box)).position[0])).toBeCloseTo(1);
    expect(Math.abs(wheelMove(CAM, [1, 0, 0], 80, moveSpeed(at40, box)).position[0])).toBeCloseTo(2);
    // d. W を 1/60 秒で距離 0 m と 100 m、Shift の有無。
    const dt = 1000 / 60;
    const inside = [0.5, 0.5, 0.5] as const;
    const at100 = [101, 0.5, 0.5] as const;
    expect(moveByKeys(CAM, new Set(['KeyW']), false, dt, moveSpeed(inside, box)).position[0]).toBeCloseTo(0.06);
    expect(moveByKeys(CAM, new Set(['KeyW']), false, dt, moveSpeed(at100, box)).position[0]).toBeCloseTo(0.3);
    expect(moveByKeys(CAM, new Set(['KeyW']), true, dt, moveSpeed(inside, box)).position[0]).toBeCloseTo(0.3);
    expect(moveByKeys(CAM, new Set(['KeyW']), true, dt, moveSpeed(at100, box)).position[0]).toBeCloseTo(1.5);
    // e. 箱の外と中の平行移動の奥行き。
    expect(panDepth(at10, box)).toBe(10);
    expect(panDepth(inside, box)).toBe(5);
    // 上は +z。
    const up = upAxis(0, 0);
    expect(up[0]).toBeCloseTo(0);
    expect(up[1]).toBeCloseTo(0);
    expect(up[2]).toBeCloseTo(1);
    expect(moveByKeys(CAM, new Set(['KeyE']), false, dt).position[2]).toBeCloseTo(0.06);
  });

  it('見回しは幅あたり 100°、仰角は ±89.99° で止まる', () => {
    expect(look(CAM, 500, 0, 1000).yaw).toBeCloseTo(50);
    expect(look(CAM, 0, 100000, 1000).pitch).toBe(89.99);
    expect(clampPitch(-100)).toBe(-89.99);
    expect(wrapYaw(-10)).toBe(350);
  });

  it('ホイールは deltaY ÷ 80 × 倍率', () => {
    expect(wheelMove(CAM, [1, 0, 0], -80, 3).position[0]).toBeCloseTo(3);
  });

  it('キーは 1/60 秒あたり 0.06 m × 倍率、Shift で 5 倍、上限 100 ms', () => {
    expect(moveByKeys(CAM, new Set(['KeyW']), false, 1000 / 60).position[0]).toBeCloseTo(0.06);
    expect(moveByKeys(CAM, new Set(['KeyW']), true, 1000 / 60, 2).position[0]).toBeCloseTo(0.6);
    expect(moveByKeys(CAM, new Set(['KeyW']), false, 100000).position[0]).toBeCloseTo(0.36);
    expect(moveByKeys(CAM, new Set(['KeyW', 'KeyS']), false, 16).position).toEqual([0, 0, 0]);
    expect(isMoveKey('KeyQ')).toBe(true);
    expect(isMoveKey('KeyZ')).toBe(false);
  });

  it('平行移動は奥行きから 1 px の量を求める', () => {
    expect(panMetersPerPx(CAM, 10, 100)).toBeCloseTo((2 * 10 * Math.tan(Math.PI / 6)) / 100);
    expect(panMetersPerPx(CAM, null, 100)).toBe(0.01);
    expect(pan(CAM, 100, 0, 0.1).position[1]).toBeCloseTo(10);
  });

  it('慣性は 750 ms で打ち止め', () => {
    expect(inertiaAmount(1, 750)).toBe(375);
    expect(inertiaAmount(1, 9999)).toBe(375);
  });
});

describe('UT-829 サイト座標の点を画面の px と奥行きへ写す', () => {
  const c = { position: [0, 0, 0], yaw: 0, pitch: 0, fov: 90 } as const;
  it('a〜d', () => {
    const a = projectToScreen(c, [10, 0, 0], 200, 200);
    expect([a.x, a.y, a.depth]).toEqual([100, 100, 10]);
    expect(projectToScreen(c, [10, 10, 0], 200, 200).x).toBeCloseTo(0, 9);
    expect(projectToScreen(c, [10, 0, 5], 200, 200).y).toBeCloseTo(50, 9);
    expect(projectToScreen(c, [-10, 0, 0], 200, 200).depth).toBeLessThan(0);
  });
});
