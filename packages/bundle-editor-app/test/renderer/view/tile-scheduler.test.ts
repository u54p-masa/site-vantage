// renderer/view/tile-scheduler.ts(詳細設計 §5.13。test-unit/app-renderer.yml の UT-493・UT-494)。
import { describe, expect, it } from 'vitest';
import { TileScheduler } from '../../../src/renderer/view/tile-scheduler.ts';

const VIEW = [11, 12, 19, 20];

describe('UT-493 今の段は「視野の全区画が段 L 以上のタイルを持つ最大の L」', () => {
  it('UT-493 a〜f', () => {
    const a = new TileScheduler();
    for (const r of VIEW) for (const l of [0, 1, 2]) a.applied(r, l);
    for (const r of [11, 12, 19]) a.applied(r, 3);
    expect(a.currentLevel(VIEW)).toBe(2);
    a.applied(20, 3);
    expect(a.currentLevel(VIEW)).toBe(3);
    a.applied(0, 0);
    expect(a.currentLevel(VIEW)).toBe(3);
    const d = new TileScheduler();
    d.applied(11, 0);
    d.applied(11, 3);
    for (const r of [12, 19, 20]) for (const l of [0, 1, 2, 3]) d.applied(r, l);
    expect(d.currentLevel(VIEW)).toBe(3);
    // e. 視野の区画のどれかにタイルが 1 枚も無い f. 視野の区画が空
    const e = new TileScheduler();
    for (const r of [11, 12, 19]) e.applied(r, 3);
    expect([e.levelOf(20), e.currentLevel(VIEW), e.currentLevel([])]).toEqual([-1, -1, -1]);
  });
});

describe('UT-494 最上段は視野の区画だけを求め、カメラが動いたらまだ求めていない区画だけを足し、貼った区画は地点にいる間は捨てない', () => {
  it('UT-494 a〜c', () => {
    const s = new TileScheduler();
    expect(new Set(s.takeTopRequests(VIEW))).toEqual(new Set([11, 12, 19, 20]));
    expect(new Set(s.takeTopRequests([12, 13, 20, 21]))).toEqual(new Set([13, 21]));
    expect(new Set(s.topRegions())).toEqual(new Set([11, 12, 13, 19, 20, 21]));
    s.reset();
    expect(new Set(s.takeTopRequests(VIEW))).toEqual(new Set([11, 12, 19, 20]));
  });
});
