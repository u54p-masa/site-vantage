// 平面図の視点(詳細設計 §11.7・機能設計 §10.4.3)。
import { describe, expect, it } from 'vitest';
import type { Box3 } from '../../../src/shared/node-box.ts';
import { clampPlan, fitPlanRect, initialPlan, panPlan, planKeyMove, planToScreen, screenToPlan, zoomPlan } from '../../../src/renderer/view/plan-camera.ts';

describe('UT-980 平面図の初めの当て方は画面の中央の光線と箱の底の交点を中心にし、表示の高さは 2 d tan(fov/2)', () => {
  const box: Box3 = { min: [-100, -100, 0], max: [100, 100, 10] };
  it('a. 見下ろす b. 上を見る c. 記録のポリゴンに合わせる', () => {
    const a = initialPlan({ position: [0, 0, 10], yaw: 90, pitch: -45, fov: 90 }, box);
    expect(a.cx).toBeCloseTo(0, 9);
    expect(a.cy).toBeCloseTo(10, 9);
    expect(a.height).toBeCloseTo(2 * 10 * Math.SQRT2, 9);
    const b = initialPlan({ position: [0, 0, 10], yaw: 90, pitch: 10, fov: 90 }, box);
    expect([b.cx, b.cy]).toEqual([0, 0]);
    const c = fitPlanRect({ x0: 0, y0: 0, x1: 40, y1: 10 }, 2, box);
    expect([c.cx, c.cy]).toEqual([20, 5]);
    // 幅 40 が縦横比 2 の画面に収まる(見える幅 = 表示の高さ × 2)。
    expect(c.height * 2).toBeGreaterThanOrEqual(40);
    expect(c.height).toBeGreaterThanOrEqual(10);
  });
});

describe('UT-981 平面図の拡大縮小はカーソルの下の位置を保ち、表示の高さは 1 m〜箱の大きいほうの辺の 4 倍', () => {
  const box: Box3 = { min: [0, 0, 0], max: [60, 20, 5] };
  const W = 400;
  const H = 300;
  it('a〜e', () => {
    let v = { cx: 30, cy: 10, height: 50 };
    for (const d of [-200, 300]) {
      const before = screenToPlan(v, 0, 0, W, H);
      const next = zoomPlan(v, 0, 0, d, W, H, box);
      const after = screenToPlan(next, 0, 0, W, H);
      expect(Math.abs(after[0] - before[0])).toBeLessThan(1e-9);
      expect(Math.abs(after[1] - before[1])).toBeLessThan(1e-9);
      v = next;
    }
    let z = v;
    for (let i = 0; i < 100; i++) z = zoomPlan(z, 200, 150, 500, W, H, box);
    expect(z.height).toBe(240);
    for (let i = 0; i < 100; i++) z = zoomPlan(z, 200, 150, -500, W, H, box);
    expect(z.height).toBe(1);
    // c. 100 px のドラッグ: 押した位置の下のサイトの点がカーソルについてくる。
    const start = screenToPlan(v, 100, 100, W, H);
    const moved = panPlan(v, 100, 0, H);
    const now = screenToPlan(moved, 200, 100, W, H);
    expect(now[0]).toBeCloseTo(start[0], 9);
    expect(now[1]).toBeCloseTo(start[1], 9);
    // d. W は +y、D は +x。
    expect(planKeyMove(v, new Set(['KeyW']), 100).cy).toBeGreaterThan(v.cy);
    expect(planKeyMove(v, new Set(['KeyD']), 100).cx).toBeGreaterThan(v.cx);
    expect(planKeyMove(v, new Set(['KeyS']), 100).cy).toBeLessThan(v.cy);
    expect(planKeyMove(v, new Set(['KeyA']), 100).cx).toBeLessThan(v.cx);
    // e. 画面 → サイト → 画面。
    const p = screenToPlan(v, 123, 45, W, H);
    const back = planToScreen(v, p[0], p[1], W, H);
    expect(back[0]).toBeCloseTo(123, 9);
    expect(back[1]).toBeCloseTo(45, 9);
  });
});

describe('UT-982 平面図の全体を表示はサイトの箱を真上から収める', () => {
  it('縦横比 1 は幅、4 は高さが画面いっぱい', () => {
    const box: Box3 = { min: [100, -10, 0], max: [160, 10, 5] };
    const rect = { x0: 100, y0: -10, x1: 160, y1: 10 };
    const one = fitPlanRect(rect, 1, box, 1);
    expect([one.cx, one.cy]).toEqual([130, 0]);
    expect(one.height).toBe(60);
    const four = fitPlanRect(rect, 4, box, 1);
    expect(four.height).toBe(20);
  });
});

describe('UT-W524 平面図の視点の端の分岐', () => {
  it('NaN が無く、表示の高さが 1 m 以上', () => {
    const zero: Box3 = { min: [5, 5, 5], max: [5, 5, 5] };
    const tiny: Box3 = { min: [0, 0, 0], max: [0.1, 0.1, 0.1] };
    const views = [
      fitPlanRect({ x0: 5, y0: 5, x1: 5, y1: 5 }, 1, zero),
      clampPlan({ cx: 0, cy: 0, height: 100 }, tiny),
      initialPlan({ position: [0, 0, 0], yaw: 0, pitch: 0, fov: 60 }, zero),
      initialPlan({ position: [1, 2, 5], yaw: 0, pitch: -30, fov: 60 }, null),
    ];
    const s = screenToPlan(views[0]!, 10, 10, 100, 0);
    for (const v of views) {
      expect([v.cx, v.cy, v.height].some(Number.isNaN)).toBe(false);
      expect(v.height).toBeGreaterThanOrEqual(1);
    }
    expect(s.some(Number.isNaN)).toBe(false);
  });
});
