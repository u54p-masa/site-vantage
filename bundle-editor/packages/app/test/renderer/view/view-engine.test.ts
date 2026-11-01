// renderer/view/view-engine.ts の FrameScheduler(描く時機。詳細設計 §4.23。test-unit/app-renderer.yml の UT-W204)と ViewCameras(§4.32。app-cloud-view.yml の UT-809)。
// WebGL なしでフレームの口を偽物にし、カメラは WebGL を持たない ViewCameras を直接作る。
import { describe, expect, it } from 'vitest';
import { OrthographicCamera, PerspectiveCamera } from 'three';
import { ORTHO_NEAR_FAR } from '../../../src/renderer/view/constants.ts';
import { FrameScheduler, ViewCameras, type FrameClock } from '../../../src/renderer/view/view-engine.ts';

/** 求められたフレームを溜め、試験が 1 つずつ進める偽のフレームの口。 */
class FakeClock implements FrameClock {
  readonly pending = new Map<number, (now: number) => void>();
  #next = 1;
  request(callback: (now: number) => void): number {
    const handle = this.#next++;
    this.pending.set(handle, callback);
    return handle;
  }
  cancel(handle: number): void {
    this.pending.delete(handle);
  }
  /** 溜まったフレームを 1 回分進める。進めたフレームの数を返す。 */
  step(now = 0): number {
    const due = [...this.pending.entries()];
    this.pending.clear();
    for (const [, callback] of due) callback(now);
    return due.length;
  }
}

describe('UT-W204 描く時機は変化とフェードの間だけで、描くたびの置き直しは次のフレームを求めない', () => {
  it('a. beforeEachRender だけでは描かず、requestRender の 1 回だけ描いて止まる(置き直しはその直前に 1 回)', () => {
    const clock = new FakeClock();
    const order: string[] = [];
    const frames = new FrameScheduler(clock, () => order.push('render'));
    frames.beforeEachRender(() => order.push('place'));
    expect(clock.pending.size).toBe(0);
    frames.requestRender();
    frames.requestRender();
    expect(clock.step()).toBe(1);
    expect(order).toEqual(['place', 'render']);
    expect(clock.step()).toBe(0);
    expect(order).toEqual(['place', 'render']);
  });

  it('b. onBeforeRender は真を返す間だけ次のフレームも描き、偽で外れる(beforeEachRender は描くたびに呼ばれる)', () => {
    const clock = new FakeClock();
    let renders = 0;
    let places = 0;
    const frames = new FrameScheduler(clock, () => renders++);
    frames.beforeEachRender(() => places++);
    let left = 3;
    frames.onBeforeRender(() => --left > 0);
    let steps = 0;
    while (steps < 10 && clock.step() > 0) steps++;
    expect(steps).toBe(3);
    expect(renders).toBe(3);
    expect(places).toBe(3);
  });

  it('c. 外した beforeEachRender は呼ばれず、dispose の後は求めても描かない', () => {
    const clock = new FakeClock();
    let renders = 0;
    let places = 0;
    const frames = new FrameScheduler(clock, () => renders++);
    const off = frames.beforeEachRender(() => places++);
    off();
    frames.requestRender();
    clock.step();
    expect([renders, places]).toEqual([1, 0]);
    frames.requestRender();
    frames.dispose();
    expect(clock.pending.size).toBe(0);
    frames.requestRender();
    expect(clock.step()).toBe(0);
    expect(renders).toBe(1);
  });
});

describe('UT-809 ViewEngine はパースペクティブとオルソのカメラを持ち、camera は今の投影の方で、大きさの変化で両方の縦横比を直し、オルソの近い面と遠い面は −10,000 m と 10,000 m', () => {
  it('UT-809 1・2', () => {
    const c = new ViewCameras();
    c.setOrtho(true);
    expect(c.camera).toBeInstanceOf(OrthographicCamera);
    c.setOrtho(false);
    expect(c.camera).toBeInstanceOf(PerspectiveCamera);
    // パノラマ表示はオルソの選択(CloudViewService)を残したまま、呼び手が偽にする。
    expect(c.camera).toBe(c.perspective);
    c.resize(300, 200);
    expect(c.perspective.aspect).toBe(1.5);
    expect((c.ortho.right - c.ortho.left) / (c.ortho.top - c.ortho.bottom)).toBe(1.5);
    expect([c.ortho.near, c.ortho.far]).toEqual([-10000, 10000]);
    expect(ORTHO_NEAR_FAR).toEqual([-10000, 10000]);
    c.setOrthoHeight(4);
    expect([c.ortho.top, c.ortho.bottom, c.ortho.left, c.ortho.right]).toEqual([2, -2, -3, 3]);
  });
});
