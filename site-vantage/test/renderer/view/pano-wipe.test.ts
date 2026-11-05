// pano-wipe.ts の切り替わりの演出の式(詳細設計 §31.3.1。単体試験仕様 test-unit/pano-wipe.yml)。
import { describe, expect, it } from 'vitest';
import { PANO_WIPE_FEATHER_PX, PANO_WIPE_MS, easeInOutCubic, wipeCircle, wipeProgress } from '../../../src/renderer/view/pano-wipe.ts';

describe('UT-4100 所要は 1,000 ms、ぼかしの幅は 24 px', () => {
  it('定数', () => {
    expect(PANO_WIPE_MS).toBe(1000);
    expect(PANO_WIPE_FEATHER_PX).toBe(24);
  });
});

describe('UT-4101 easeInOutCubic は 0・0.5・1 を通り、前半は遅く始まり後半は遅く終わり、範囲の外と NaN を丸める', () => {
  it('値', () => {
    expect(easeInOutCubic(0)).toBe(0);
    expect(easeInOutCubic(0.5)).toBe(0.5);
    expect(easeInOutCubic(1)).toBe(1);
    expect(easeInOutCubic(0.25)).toBeCloseTo(0.0625, 10);
    expect(easeInOutCubic(0.75)).toBeCloseTo(0.9375, 10);
    expect(easeInOutCubic(-1)).toBe(0);
    expect(easeInOutCubic(2)).toBe(1);
    expect(easeInOutCubic(Number.NaN)).toBe(0);
  });
  it('単調に増える', () => {
    let prev = -1;
    for (let i = 0; i <= 100; i++) {
      const v = easeInOutCubic(i / 100);
      expect(v).toBeGreaterThanOrEqual(prev);
      prev = v;
    }
  });
});

describe('UT-4102 wipeProgress は経過 / 所要を 0〜1 に丸め、所要が 0 以下なら 1', () => {
  it('値', () => {
    expect(wipeProgress(0, 1000)).toBe(0);
    expect(wipeProgress(-5, 1000)).toBe(0);
    expect(wipeProgress(250, 1000)).toBe(0.25);
    expect(wipeProgress(1000, 1000)).toBe(1);
    expect(wipeProgress(5000, 1000)).toBe(1);
    expect(wipeProgress(0, 0)).toBe(1);
    expect(wipeProgress(10, -1)).toBe(1);
    expect(wipeProgress(Number.NaN, 1000)).toBe(0);
  });
});

describe('UT-4103 wipeCircle は画面の中央を中心に、0 で半径 0、1 で対角の半分 + ぼかしの幅、描画の画素へ換える', () => {
  it('800 × 600・画素比 1', () => {
    expect(wipeCircle(0, 800, 600, 1)).toEqual({ cx: 400, cy: 300, radius: 0, feather: 24 });
    expect(wipeCircle(1, 800, 600, 1)).toEqual({ cx: 400, cy: 300, radius: 524, feather: 24 });
    expect(wipeCircle(0.5, 800, 600, 1).radius).toBeCloseTo(262, 10);
  });
  it('画素比 2 は倍、画素比 0 以下は 1、負の幅は 0、ぼかしの幅を渡せる', () => {
    expect(wipeCircle(1, 800, 600, 2)).toEqual({ cx: 800, cy: 600, radius: 1048, feather: 48 });
    expect(wipeCircle(1, 800, 600, 0)).toEqual({ cx: 400, cy: 300, radius: 524, feather: 24 });
    expect(wipeCircle(1, -10, 0, 1, -3)).toEqual({ cx: 0, cy: 0, radius: 0, feather: 0 });
    expect(wipeCircle(1, 300, 400, 1, 0)).toEqual({ cx: 150, cy: 200, radius: 250, feather: 0 });
  });
  it('1 で四隅が円のぼかしの外側にある', () => {
    const c = wipeCircle(1, 1280, 720, 1);
    expect(Math.hypot(c.cx, c.cy)).toBeLessThanOrEqual(c.radius - c.feather + 1e-9);
  });
});
