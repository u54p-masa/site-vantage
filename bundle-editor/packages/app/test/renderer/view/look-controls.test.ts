// renderer/view/look-controls.ts の LookState(機能設計 §2.9。test-unit/app-renderer.yml の UT-499)。DOM なしで呼ぶ。
import { describe, expect, it } from 'vitest';
import { LookState } from '../../../src/renderer/view/look-controls.ts';

describe('UT-499 見回しの上下は ±85° に、画角は 30°〜100°(既定 75°)に留め、右へのドラッグで水平の向きの角が増える', () => {
  it('UT-499 a〜d', () => {
    const s = new LookState();
    expect(s.fov).toBe(75);
    expect([84.9, 85, 85.1, 90, -85, -90].map((p) => s.setPitch(p))).toEqual([84.9, 85, 85, 85, -85, -85]);
    expect([30, 29.9, 100, 100.1, 10].map((f) => s.setFov(f))).toEqual([30, 30, 100, 100, 30]);
    const d = new LookState();
    d.setYaw(0);
    d.drag(50, 0, 500);
    expect(d.yaw).toBeGreaterThan(0);
    expect(d.yaw).toBeLessThan(180);
  });
});
