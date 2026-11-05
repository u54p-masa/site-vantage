// poi-pick.ts(詳細設計 §9.4.6・§9.4.7)。
import { PerspectiveCamera } from 'three';
import { describe, expect, it } from 'vitest';
import type { CloudCamera } from '../../../src/renderer/view/cloud-camera.ts';
import { writeCloudCamera } from '../../../src/renderer/view/cloud-navigator.ts';
import { focusStep, pickPoi, poiBox, poiFocusView, projectPois } from '../../../src/renderer/view/poi-pick.ts';

/** +x を向く、近 0.1 m・遠 100 m・縦横比 800 / 600 のカメラ。 */
function camera(cam: CloudCamera = { position: [0, 0, 0], yaw: 0, pitch: 0, fov: 60 }): PerspectiveCamera {
  const c = new PerspectiveCamera(cam.fov, 800 / 600, 0.1, 100);
  c.up.set(0, 0, 1);
  writeCloudCamera(cam, c);
  return c;
}

describe('UT-646 projectPois は近平面の手前と遠平面の奥を除き、CSS px の画面の位置を返す', () => {
  it('視線の上 10 m だけが (400, 300)', () => {
    const items = [
      { id: 1, location: [10, 0, 0] as const },
      { id: 2, location: [-5, 0, 0] as const },
      { id: 3, location: [0.05, 0, 0] as const },
      { id: 4, location: [101, 0, 0] as const },
    ];
    const out = projectPois(items, camera(), 800, 600);
    expect(out.map((p) => p.id)).toEqual([1]);
    expect(out[0]!.x).toBeCloseTo(400, 6);
    expect(out[0]!.y).toBeCloseTo(300, 6);
  });

  it('上と右は画面の上と右', () => {
    const [p] = projectPois([{ id: 1, location: [10, -1, 1] }], camera(), 800, 600);
    expect(p!.x).toBeGreaterThan(400);
    expect(p!.y).toBeLessThan(300);
  });
});

describe('UT-647・UT-4041 pickPoi は印の四角(一辺 32 px)の中で重なりの順の最も手前を返す(IVION と同じ四角のアイコン。詳細設計 §31.8)', () => {
  it('a. 中心から ±16 px で当たり 16.01 px で外れる。角(16, 16)も当たる', () => {
    expect(pickPoi([{ id: 1, x: 100, y: 100 }], 116, 100, null)).toBe(1);
    expect(pickPoi([{ id: 1, x: 100, y: 100 }], 116.01, 100, null)).toBeNull();
    expect(pickPoi([{ id: 1, x: 100, y: 100 }], 116, 116, null)).toBe(1);
  });

  it('b. 選択中でも大きさは同じ', () => {
    expect(pickPoi([{ id: 1, x: 100, y: 100 }], 100, 116, 1)).toBe(1);
    expect(pickPoi([{ id: 1, x: 100, y: 100 }], 100, 116.01, 1)).toBeNull();
  });

  it('c. 重なった 2 件は列の後ろ。d. 印が無ければ null', () => {
    expect(
      pickPoi(
        [
          { id: 1, x: 50, y: 50 },
          { id: 2, x: 50, y: 50 },
        ],
        50,
        50,
        null,
      ),
    ).toBe(2);
    expect(pickPoi([], 50, 50, null)).toBeNull();
  });
});

describe('UT-648 poiFocusView は向きと画角を保ち、POI から視線の向きに 8 m 手前を位置にする', () => {
  it('a. 方位 30°・仰角 −20°・画角 60° で、POI が画面の中央', () => {
    const cam: CloudCamera = { position: [0, 0, 50], yaw: 30, pitch: -20, fov: 60 };
    const target = [100, 200, 5] as const;
    const out = poiFocusView(cam, target)!;
    expect([out.yaw, out.pitch, out.fov]).toEqual([30, -20, 60]);
    expect(Math.hypot(target[0] - out.position[0], target[1] - out.position[1], target[2] - out.position[2])).toBeCloseTo(8, 9);
    const [p] = projectPois([{ id: 1, location: target }], camera(out), 800, 600);
    expect(p!.x).toBeCloseTo(400, 6);
    expect(p!.y).toBeCloseTo(300, 6);
  });

  it('b. 視点がまだ無ければ null', () => {
    expect(poiFocusView(null, [1, 2, 3])).toBeNull();
  });

  it('移動の途中は 3 次の ease-out で位置だけが変わり、箱は全 POI を含む', () => {
    const from: CloudCamera = { position: [0, 0, 0], yaw: 10, pitch: 5, fov: 50 };
    const to: CloudCamera = { position: [10, 0, 0], yaw: 10, pitch: 5, fov: 50 };
    expect(focusStep(from, to, 0.5).position[0]).toBeCloseTo(8.75);
    expect(focusStep(from, to, 2).position[0]).toBe(10);
    expect(poiBox([])).toBeNull();
    expect(poiBox([[1, 5, -2], [3, 0, 4]])).toEqual({ min: [1, 0, -2], max: [3, 5, 4] });
  });
});
