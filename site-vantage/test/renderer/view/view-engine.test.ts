// FrameScheduler とカメラの作成(詳細設計 §1.5)。ViewEngine 本体は WebGL を要するので単体では試さない(vitest.config.ts の除外のとおり)。
import { describe, expect, it } from 'vitest';
import { FrameScheduler } from '../../../src/renderer/view/view-engine.ts';

describe('FrameScheduler', () => {
  it('UT-265 FrameScheduler は bundle-editor と同じに描画を束ねる', () => {
    const pending: ((t: number) => void)[] = [];
    let draws = 0;
    const f = new FrameScheduler({ request: (cb) => pending.push(cb), cancel: () => undefined }, () => draws++);
    f.requestRender();
    f.requestRender();
    f.requestRender();
    expect(pending.length).toBe(1);
    pending.shift()!(0);
    expect(draws).toBe(1);
    expect(pending.length).toBe(0);
  });

  it('真を返す間は次のフレームも描き、beforeEach は次を求めない', () => {
    const pending: ((t: number) => void)[] = [];
    let draws = 0;
    const f = new FrameScheduler({ request: (cb) => pending.push(cb), cancel: () => undefined }, () => draws++);
    let each = 0;
    f.beforeEachRender(() => each++);
    let n = 2;
    f.onBeforeRender(() => --n > 0);
    pending.shift()!(0);
    pending.shift()!(0);
    expect(draws).toBe(2);
    expect(each).toBe(2);
    expect(pending.length).toBe(0);
    f.dispose();
    f.requestRender();
    expect(pending.length).toBe(0);
  });
});
