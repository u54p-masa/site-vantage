// プライマリの視点の四角錐(詳細設計 §58.16)。
import { describe, expect, it } from 'vitest';
import { frustumDepth, sightFrustum } from '../../../src/renderer/view/sight-frustum.ts';

describe('UT-6538 sightFrustum は頂点をカメラの位置、底面を視線の向きの depth の所に置き、frustumDepth は 1.5〜4 m に挟む', () => {
  it('四角錐と底面の距離', () => {
    const f = sightFrustum({ position: [1, 2, 3], yaw: 0, pitch: 0, fov: 90 }, 2, 2);
    expect(f.apex).toEqual([1, 2, 3]);
    const cx = f.base.reduce((s, p) => s + p[0], 0) / 4;
    const cy = f.base.reduce((s, p) => s + p[1], 0) / 4;
    const cz = f.base.reduce((s, p) => s + p[2], 0) / 4;
    expect(cx).toBeCloseTo(3, 9);
    expect(cy).toBeCloseTo(2, 9);
    expect(cz).toBeCloseTo(3, 9);
    for (const p of f.base) {
      expect(Math.abs(p[2] - 3)).toBeCloseTo(2, 9);
      expect(Math.abs(p[1] - 2)).toBeCloseTo(4, 9);
    }
    expect([frustumDepth(10), frustumDepth(30), frustumDepth(100)].map((v) => Number(v.toFixed(9)))).toEqual([1.5, 2.4, 4]);
  });
});
