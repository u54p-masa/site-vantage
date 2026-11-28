// FrameScheduler とカメラの作成(詳細設計 §1.5)。ViewEngine 本体は WebGL を要するので単体では試さない(vitest.config.ts の除外のとおり)。
import { describe, expect, it } from 'vitest';
import { OrthographicCamera, PerspectiveCamera, Vector3 } from 'three';
import { FrameScheduler, ViewCameras } from '../../../src/renderer/view/view-engine.ts';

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

describe('UT-979 平面図のカメラは箱の上端 + 1 m に置き、far は箱の高さ + 2 m、near は 0.1 m', () => {
  it('平面図の間は OrthographicCamera、戻すと PerspectiveCamera', () => {
    const c = new ViewCameras();
    c.resize(400, 200);
    const box = { min: [-50, -50, -3], max: [50, 50, 12] } as const;
    c.setPlan({ cx: 5, cy: 6, height: 20 }, box);
    const cam = c.activeCamera as OrthographicCamera;
    expect(cam).toBeInstanceOf(OrthographicCamera);
    expect([cam.position.x, cam.position.y, cam.position.z]).toEqual([5, 6, 13]);
    expect(cam.far).toBe(17);
    expect(cam.near).toBe(0.1);
    const dir = cam.getWorldDirection(new Vector3());
    expect(dir.z).toBeCloseTo(-1, 12);
    // 画面の上(カメラの up)が +y。
    const up = new Vector3(0, 1, 0).applyQuaternion(cam.quaternion);
    expect(up.y).toBeCloseTo(1, 12);
    expect([cam.left, cam.right, cam.top, cam.bottom]).toEqual([-20, 20, 10, -10]);
    c.resize(200, 200);
    expect([cam.left, cam.right]).toEqual([-10, 10]);
    c.setPlan(null, null);
    expect(c.activeCamera).toBeInstanceOf(PerspectiveCamera);
    expect((c.activeCamera as PerspectiveCamera).aspect).toBe(1);
  });
});
