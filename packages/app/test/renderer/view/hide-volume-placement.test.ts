// 追加で置く向きの自動の決め方(詳細設計 §62.25.11。単体試験仕様 test-unit/hide-volume-10.yml の UT-8881〜UT-8883)。
// 手本は mmview2 の pc-hide-volume-placement.spec.ts と pointcloud-hide-volume 機能設計 §2.22.5 の具体例の表。
import { describe, expect, it } from 'vitest';
import { hideLocalToSite } from '../../../src/shared/hide-volume-pose.ts';
import type { Vec3 } from '../../../src/shared/node-box.ts';
import { HIDE_PLACEMENT_EPSILON, defaultHideRect, hidePlacementNormal, hidePlacementOf, placeRect, startCreateSession } from '../../../src/renderer/view/hide-volume-session.ts';

const BOX = [
  [-1, -1],
  [1, -1],
  [1, 1],
  [-1, 1],
];

const r6 = (v: number): number => Math.round(v * 1e6) / 1e6 + 0;

/** 立体の 8 隅のサイト座標の範囲(箱の占める範囲)。 */
function extent(p: Vec3, n: Vec3 | null): { min: number[]; max: number[] } {
  const s = defaultHideRect(p, n);
  const pts = s.vertices.flatMap(([x, y]) => [hideLocalToSite(s, [x, y, s.bottom]), hideLocalToSite(s, [x, y, s.top])]);
  return { min: [0, 1, 2].map((i) => r6(Math.min(...pts.map((q) => q[i]!)))), max: [0, 1, 2].map((i) => r6(Math.max(...pts.map((q) => q[i]!)))) };
}

describe('UT-8881 判定: 法線と鉛直の成す角が 45° 未満なら水平(上向きは床・下向きは天井)、45° 以上は垂直、法線なしは床', () => {
  it('a〜f', () => {
    // a. 床・天井・傾いた床と天井
    expect(hidePlacementOf([0, 0, 0], [0, 0, 1]).kind).toBe('floor');
    expect(hidePlacementOf([0, 0, 0], [0, 0, -1]).kind).toBe('ceiling');
    expect(hidePlacementOf([0, 0, 0], [0.6, 0, 0.8]).kind).toBe('floor');
    expect(hidePlacementOf([0, 0, 0], [0.6, 0, -0.8]).kind).toBe('ceiling');
    // b. 壁・傾いた壁・ちょうど 45°(上向きも下向きも)
    expect(hidePlacementOf([0, 0, 0], [-1, 0, 0]).kind).toBe('wall');
    expect(hidePlacementOf([0, 0, 0], [0.8, 0, 0.6]).kind).toBe('wall');
    expect(hidePlacementOf([0, 0, 0], [0.5, 0.5, Math.SQRT1_2]).kind).toBe('wall');
    expect(hidePlacementOf([0, 0, 0], [Math.SQRT1_2, 0, -Math.SQRT1_2]).kind).toBe('wall');
    // c. 境目の幅: 幅より水平寄りは水平、幅の内側は垂直
    const t = Math.PI / 4 - 1e-6;
    expect(hidePlacementOf([0, 0, 0], [Math.sin(t), 0, Math.cos(t)]).kind).toBe('floor');
    const u = Math.PI / 4 - HIDE_PLACEMENT_EPSILON / 4;
    expect(hidePlacementOf([0, 0, 0], [Math.sin(u), 0, Math.cos(u)]).kind).toBe('wall');
    // d. 法線なし(null・省略・非有限・長さが下限未満)は床
    expect(hidePlacementOf([0, 0, 0], null).kind).toBe('floor');
    expect(hidePlacementOf([0, 0, 0]).kind).toBe('floor');
    expect(hidePlacementOf([0, 0, 0], [Number.NaN, 0, 1]).kind).toBe('floor');
    expect(hidePlacementOf([0, 0, 0], [1e-7, 0, 0]).kind).toBe('floor');
    // e. 長さ 1 でない法線は長さ 1 にしてから見る
    expect(hidePlacementNormal([0, 0, 2])).toEqual([0, 0, 1]);
    expect(hidePlacementNormal([3, 0, 4])).toEqual([0.6, 0, 0.8]);
    expect(hidePlacementNormal(undefined)).toBeNull();
    expect(hidePlacementNormal([0, Number.POSITIVE_INFINITY, 0])).toBeNull();
    expect(hidePlacementOf([0, 0, 0], [0, -5, 0]).kind).toBe('wall');
    // f. 入力を書き換えない
    const n: Vec3 = [0, 0, 2];
    hidePlacementOf([0, 0, 0], n);
    expect(n).toEqual([0, 0, 2]);
  });
});

describe('UT-8882 置き方: 基準の点・向き・局所の形が mmview2 の具体例の表どおりで、局所の形は 3 つとも同じ', () => {
  it('a〜e', () => {
    // a. 押した点, 法線, origin, orientationDeg(mmview2 pointcloud-hide-volume 機能設計 §2.22.5 の表)
    const cases: [Vec3, Vec3 | null, Vec3, Vec3][] = [
      [[4.25, 3.1, 0.02], [0, 0, 1], [4.25, 3.1, 0.02], [0, 0, 0]],
      [[4.25, 3.1, 2.7], [0, 0, -1], [4.25, 3.1, 1.7], [0, 0, 0]],
      [[0, 0, 0], [0.6, 0, 0.8], [0, 0, 0], [0, 0, 0]],
      [[6, 3.1, 1.4], [-1, 0, 0], [6, 3.1, 1.4], [90, 0, -90]],
      [[2, 5, 1.2], [0, -1, 0], [2, 5, 1.2], [90, 0, 0]],
      [[0, 0, 0], [0.8, 0, 0.6], [0, 0, 0], [90, 0, 90]],
      [[0, 0, 0], [0.5, 0.5, Math.SQRT1_2], [0, 0, 0], [90, 0, 135]],
      [[4.25, 3.1, 0.02], null, [4.25, 3.1, 0.02], [0, 0, 0]],
    ];
    for (const [p, n, origin, deg] of cases) {
      const s = defaultHideRect(p, n);
      expect(s.origin, `${p} ${n}`).toEqual(origin);
      expect(s.orientationDeg, `${p} ${n}`).toEqual(deg);
      expect(s).toMatchObject({ kind: 'rect', vertices: BOX, bottom: 0, top: 1 });
    }
    // b. 法線 +Y は γ = 180、(−1, −1, 0) は −45
    expect(defaultHideRect([0, 0, 0], [0, 1, 0]).orientationDeg).toEqual([90, 0, 180]);
    expect(defaultHideRect([0, 0, 0], [-1, -1, 0]).orientationDeg).toEqual([90, 0, -45]);
    // c. 箱の占める範囲(表の右の列)
    expect(extent([4.25, 3.1, 0.02], [0, 0, 1])).toEqual({ min: [3.25, 2.1, 0.02], max: [5.25, 4.1, 1.02] });
    expect(extent([4.25, 3.1, 2.7], [0, 0, -1])).toEqual({ min: [3.25, 2.1, 1.7], max: [5.25, 4.1, 2.7] });
    expect(extent([6, 3.1, 1.4], [-1, 0, 0])).toEqual({ min: [5, 2.1, 0.4], max: [6, 4.1, 2.4] });
    expect(extent([2, 5, 1.2], [0, -1, 0])).toEqual({ min: [1, 4, 0.2], max: [3, 5, 2.2] });
    // d. 垂直の局所 Z は法線を水平へ寄せた向き、局所 Y は真上
    const w = defaultHideRect([0, 0, 0], [0.8, 0, 0.6]);
    expect(hideLocalToSite(w, [0, 0, 1]).map((v) => r6(v))).toEqual([1, 0, 0]);
    expect(hideLocalToSite(w, [0, 1, 0]).map((v) => r6(v))).toEqual([0, 0, 1]);
    // e. 基準の点は 1e-6 m に丸め、天井は引いてから丸める
    expect(defaultHideRect([1.0000004, 2, 3.0000006], [0, 0, -1]).origin).toEqual([1, 2, 2.000001]);
  });
});

describe('UT-8883 placeRect・startCreateSession は法線を受けて置き、置いた後は置き直さず、法線を省けば今までどおり水平', () => {
  it('a〜d', () => {
    const s0 = startCreateSession('N', null);
    // a. 壁の法線で置く
    const w = placeRect(s0, [50, 64, 1.5], [1, 0, 0]);
    expect(w.shape).toMatchObject({ origin: [50, 64, 1.5], orientationDeg: [90, 0, 90] });
    expect(w.mode).toBe('shape');
    // b. 置いた後は別の法線でも置き直さない
    expect(placeRect(w, [0, 0, 0], [0, 0, -1])).toBe(w);
    // c. startCreateSession の点と法線
    expect(startCreateSession('N', [4.25, 3.1, 2.7], [0, 0, -1]).shape).toMatchObject({ origin: [4.25, 3.1, 1.7], orientationDeg: [0, 0, 0] });
    // d. 法線を省くと床の置き方
    expect(placeRect(s0, [1, 2, 3]).shape).toEqual(defaultHideRect([1, 2, 3], [0, 0, 1]));
    expect(startCreateSession('N', [1, 2, 3]).shape).toEqual(defaultHideRect([1, 2, 3]));
  });
});
