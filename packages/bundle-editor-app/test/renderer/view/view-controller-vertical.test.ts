// ViewController の垂直のボリュームの置き方・ハンドル・移り方(詳細設計 §5.44・§5.45・§4.59。test-unit/app-vertical-volume.yml の UT-1204〜UT-1206)。
// ViewController は view-harness.ts の偽物(CloudView は実物)で直接作る。押した点の取り方は harness の pick を押す・離す前に差し替える。
import { Texture, Vector3 } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Vec3, Volume } from '@bundle-editor/core/geometry';
import { volumeCamera } from '../../../src/renderer/edit/mask-list.ts';
import type { ProjectValue } from '../../../src/renderer/edit/mask-ops.ts';
import { viewDirection } from '../../../src/renderer/view/cloud-camera.ts';
import { C, horizontal, P1, P2, V1 } from '../edit/vertical-fixtures.ts';
import { controllerHarness, H, W } from './view-harness.ts';

// edit-icons.ts の canvas は空のテクスチャに差し替える(node に canvas が無いため)。
vi.mock('../../../src/renderer/view/edit-icons.ts', () => ({ iconTexture: () => new Texture() }));

const harnesses: ReturnType<typeof controllerHarness>[] = [];
afterEach(() => {
  for (const h of harnesses.splice(0)) h.dispose();
});

function open(volumes: readonly Volume[] = []): ReturnType<typeof controllerHarness> {
  const h = controllerHarness();
  harnesses.push(h);
  const value: ProjectValue = { version: 2, source: { fileName: 's.bundle', size: 1, serial: '1' }, volumes, masks2d: [], export: {} };
  h.project.value.set(value);
  return h;
}

/** サイト座標の点の画面の位置(px)。 */
function screenOf(h: ReturnType<typeof controllerHarness>, p: Vec3): [number, number] {
  const v = new Vector3(...p).project(h.engine.camera);
  return [((v.x + 1) / 2) * W, ((1 - v.y) / 2) * H];
}

describe('UT-1204 ViewController は垂直の道具で、押した点・離した点の点群の点とカメラの位置で置き、点の無い所の押下は noPoint を出して始めない', () => {
  const A: [number, number] = [100, 100];
  const B: [number, number] = [200, 100];
  const expectPlaced = (h: ReturnType<typeof controllerHarness>): void => {
    const vols = h.edit.value()!.volumes;
    expect(vols).toHaveLength(1);
    expect([vols[0]!.orientation, vols[0]!.plane, vols[0]!.shape]).toEqual(['vertical', { origin: [1, 0], headingDeg: 0 }, { type: 'rect', center: [0, 1.5], width: 2, depth: 1, rotationDeg: 0 }]);
  };

  it('UT-1204 1. a クリック 2 回', () => {
    const h = open();
    h.enterCloud({ position: C });
    h.edit.setTool('volumeVertical');
    h.setPick(P1);
    h.pointer('pointerdown', ...A);
    h.pointer('pointerup', ...A);
    expect(h.edit.placing()?.kind === 'vertical' ? h.edit.placing() : null).toMatchObject({ phase: 'armed', start: P1 });
    h.setPick(P2);
    h.pointer('pointerdown', ...B);
    h.pointer('pointerup', ...B);
    expectPlaced(h);
  });

  it('UT-1204 1. b ドラッグ', () => {
    const h = open();
    h.enterCloud({ position: C });
    h.edit.setTool('volumeVertical');
    h.setPick(P1);
    h.pointer('pointerdown', ...A);
    h.setPick(P2);
    h.pointer('pointermove', ...B);
    h.pointer('pointerup', ...B);
    expectPlaced(h);
  });

  it('UT-1204 2. c 点の無い所', () => {
    const h = open();
    h.enterCloud({ position: C });
    h.edit.setTool('volumeVertical');
    h.setPick(null);
    h.pointer('pointerdown', 150, 100);
    expect([h.edit.notice(), h.edit.placing()]).toEqual(['noPoint', null]);
  });
});

describe('UT-1205 ViewController は垂直のボリュームの角を手前の面との交点で、回転を回転のハンドルの高さの水平面との交点で動かす', () => {
  const prepare = (): ReturnType<typeof controllerHarness> => {
    const h = open([V1]);
    h.enterCloud({ position: [5, 1, 3] });
    // V1 の中心 [2, 1, 1.5] を見る(方位 180°・俯角 atan(1.5 / 3))。
    h.setCamera({ ...h.camera(), control: 'orbit', position: [5, 1, 3], target: [2, 1, 1.5], yaw: 180, pitch: (-Math.atan(0.5) * 180) / Math.PI });
    h.edit.select('V1');
    h.controller.refreshEdit();
    return h;
  };

  it('UT-1205 1. a 角 2 を局所座標 [1.5, 2.5] へ', () => {
    const h = prepare();
    h.pointer('pointerdown', ...screenOf(h, [2.125, 2, 2]));
    expect(h.edit.drag()?.handle).toEqual({ kind: 'corner', index: 2 });
    h.pointer('pointermove', ...screenOf(h, [2.125, 2.5, 2.5]));
    const s = h.edit.drag()!.current as Volume;
    if (s.shape.type !== 'rect') throw new Error('矩形でない');
    expect(Math.abs(s.shape.center[0] - 0.25)).toBeLessThanOrEqual(0.001);
    expect(Math.abs(s.shape.center[1] - 1.75)).toBeLessThanOrEqual(0.001);
    expect(Math.abs(s.shape.width - 2.5)).toBeLessThanOrEqual(0.001);
    expect(Math.abs(s.shape.depth - 1.5)).toBeLessThanOrEqual(0.001);
    expect(s.shape.rotationDeg).toBe(0);
  });

  it('UT-1205 2. b 回転のハンドルを中心 [2, 1] の周りに 90° 回す', () => {
    const h = prepare();
    h.pointer('pointerdown', ...screenOf(h, [2.125, 2.3, 1.5]));
    expect(h.edit.drag()?.handle).toEqual({ kind: 'rotate' });
    h.pointer('pointermove', ...screenOf(h, [0.7, 1.125, 1.5]));
    const v = h.edit.drag()!.current as Volume;
    expect([v.plane?.headingDeg, v.plane?.origin]).toEqual([180, [2, 1]]);
  });
});

describe('UT-1206 一覧からの移り方は垂直で手前から面に正対する向き、水平で今の向きのまま', () => {
  const H2 = horizontal('H2', { type: 'rect', center: [0, 0], width: 2, depth: 2, rotationDeg: 0 }, 0, 1);
  const flyOf = (volume: Volume): { fit: ReturnType<typeof volumeCamera>; got: { position: Vec3; target: Vec3 }; dir: Vec3 } => {
    const h = open([V1, H2]);
    h.enterCloud({ position: [0, -3, 3] });
    // 今の向きを [0, 1, −0.5] の向き(方位 90°・俯角 atan(0.5))にする。
    h.setCamera({ ...h.camera(), yaw: 90, pitch: (-Math.atan(0.5) * 180) / Math.PI });
    const dir = viewDirection(h.camera());
    const fov = h.camera().fov;
    const fit = volumeCamera(volume, volume.orientation === 'vertical' ? [-1, 0, 0] : dir, fov, h.engine.cameras.aspect);
    h.controller.focusVolume(volume);
    for (let t = 1; t <= 20; t++) h.frame(h.now + 100);
    const cam = h.camera();
    return { fit, got: { position: cam.position, target: cam.target }, dir };
  };
  const near = (a: readonly number[], b: readonly number[]): void => a.forEach((x, i) => expect(Math.abs(x - b[i]!)).toBeLessThanOrEqual(1e-6));

  it('UT-1206 1. a 垂直は [−1, 0, 0] の向き', () => {
    const { fit, got } = flyOf(V1);
    near(got.position, fit.position);
    near(got.target, fit.target);
  });

  it('UT-1206 2. b 水平は今の向き', () => {
    const { fit, got, dir } = flyOf(H2);
    expect(dir[2]).toBeLessThan(0);
    near(got.position, fit.position);
    near(got.target, fit.target);
  });
});
