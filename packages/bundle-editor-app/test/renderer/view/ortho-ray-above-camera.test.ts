// オルソのカメラより手前(視線の後ろ)にある描かれた物へ視線が届くこと(詳細設計 §4.32)。単体試験仕様 test-unit/app-cloud-camera.yml の UT-1600〜UT-1603。
// カメラの面より上の階を上から見て、置く・選ぶ・動かす。ViewController は view-harness.ts の偽物で直接作る。
import { Texture, Vector3 } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Vec3, Volume } from '@bundle-editor/core/geometry';
import type { ProjectValue } from '../../../src/renderer/edit/mask-ops.ts';
import { screenRay, viewDirection, type CloudCamera } from '../../../src/renderer/view/cloud-camera.ts';
import { ORTHO_NEAR_FAR } from '../../../src/renderer/view/constants.ts';
import { dragCropBox } from '../../../src/renderer/view/crop-box.ts';
import { horizontal } from '../edit/vertical-fixtures.ts';
import { controllerHarness, H, W } from './view-harness.ts';

vi.mock('../../../src/renderer/view/edit-icons.ts', () => ({ iconTexture: () => new Texture() }));

const harnesses: ReturnType<typeof controllerHarness>[] = [];
afterEach(() => {
  for (const h of harnesses.splice(0)) h.dispose();
});

const rect = (cx: number, cy: number, w: number, d: number) => ({ type: 'rect', center: [cx, cy], width: w, depth: d, rotationDeg: 0 }) as const;

function open(volumes: readonly Volume[] = []): ReturnType<typeof controllerHarness> {
  const h = controllerHarness();
  harnesses.push(h);
  const value: ProjectValue = { version: 2, source: { fileName: 's.bundle', size: 1, serial: '1' }, volumes, masks2d: [], export: {} };
  h.project.value.set(value);
  return h;
}

/** z = camZ から真下を見るオルソ(高さ 20 m)へ入る。 */
function orthoTop(h: ReturnType<typeof controllerHarness>, camZ = 0, projection: 'ortho' | 'perspective' = 'ortho'): void {
  h.enterCloud({ position: [0, 0, camZ] });
  const cam: CloudCamera = { ...h.camera(), control: 'orbit', position: [0, 0, camZ], target: [0, 0, camZ - 10], yaw: 0, pitch: -90, projection, orthoHeight: 20 };
  h.setCamera(cam);
}

function screenOf(h: ReturnType<typeof controllerHarness>, p: Vec3): [number, number] {
  const v = new Vector3(...p).project(h.engine.camera);
  return [((v.x + 1) / 2) * W, ((1 - v.y) / 2) * H];
}

const near = (a: number, b: number, eps = 1e-6): void => expect(Math.abs(a - b)).toBeLessThanOrEqual(eps);

describe('UT-1600 screenRay はオルソの起点を近い面に置き、透視の起点はカメラの位置のまま', () => {
  const cam = (projection: 'ortho' | 'perspective'): CloudCamera => ({ position: [1, 2, 3], yaw: 0, pitch: -90, fov: 90, control: 'orbit', target: [1, 2, -7], projection, orthoHeight: 20 }) as CloudCamera;

  it('UT-1600 a. オルソの中央の視線の起点はカメラから視線の逆へ near の絶対値だけ戻した点', () => {
    const r = screenRay(cam('ortho'), 50, 50, 100, 100);
    const d = viewDirection(cam('ortho'));
    expect(r.dir).toEqual(d);
    r.origin.forEach((v, i) => near(v, [1, 2, 3][i]! + d[i]! * ORTHO_NEAR_FAR[0]));
  });
  it('UT-1600 b. 起点の奥行きは画面の位置によらず、横のずれはカメラの面での位置と同じ', () => {
    const c = cam('ortho');
    const a = screenRay(c, 50, 50, 100, 100);
    const b = screenRay(c, 100, 50, 100, 100);
    near(a.origin[2], b.origin[2]);
    // 真下を見るオルソ・方位 0: 画面の右は −y、右端は中央から 10 m。
    near(b.origin[1] - a.origin[1], -10);
    near(b.origin[0] - a.origin[0], 0);
  });
  it('UT-1600 c. 透視の起点はカメラの位置', () => {
    expect(screenRay(cam('perspective'), 10, 20, 100, 100).origin).toEqual([1, 2, 3]);
  });
});

describe('UT-1601 ViewController はオルソでカメラより上の面に水平のボリュームを置ける', () => {
  it.each([['カメラが z = 0(面より下)', 0], ['対照: カメラが z = 20(面より上)', 20]])('UT-1601 a. 矩形: 床の点が z = 8 のとき、押して動かして離すと、その面に置かれる / %s', (_name, camZ) => {
    const h = open();
    orthoTop(h, camZ);
    h.edit.setTool('volumeRect');
    h.setPick([0, 0, 8]);
    const a = screenOf(h, [0, 0, 8]);
    const b = screenOf(h, [2, -2, 8]);
    h.pointer('pointerdown', ...a);
    h.pointer('pointermove', ...b);
    h.pointer('pointerup', ...b);
    const vols = h.edit.value()!.volumes;
    expect(vols).toHaveLength(1);
    const s = vols[0]!.shape;
    if (s.type !== 'rect') throw new Error('矩形でない');
    near(s.center[0], 1, 1e-3);
    near(s.center[1], -1, 1e-3);
    expect(vols[0]!.zBottom).toBeLessThanOrEqual(8);
    expect(vols[0]!.zTop).toBeGreaterThan(8);
  });
  it('UT-1601 b. 多角形: 床の点が z = 8 のとき、2 点目以降もその面の上の点になる', () => {
    const h = open();
    orthoTop(h);
    h.edit.setTool('volumePolygon');
    h.setPick([0, 0, 8]);
    for (const p of [[0, 0], [2, 0], [2, 2]] as const) {
      const s = screenOf(h, [p[0], p[1], 8]);
      h.pointer('pointerdown', ...s);
      h.pointer('pointerup', ...s);
    }
    const placing = h.edit.placing();
    if (placing?.kind !== 'polygon') throw new Error('多角形を置いていない');
    expect(placing.draft.points).toHaveLength(3);
    near(placing.draft.points[2]![0], 2, 1e-3);
    near(placing.draft.points[2]![1], 2, 1e-3);
    expect(placing.draft.floorZ).toBe(8);
  });
  it('UT-1601 c. 透視はカメラより上の面に視線が交わらず、多角形の 2 点目を受けない', () => {
    const h = open();
    orthoTop(h, 0, 'perspective');
    h.edit.setTool('volumePolygon');
    h.setPick([0, 0, 8]);
    h.pointer('pointerdown', 150, 100);
    h.pointer('pointerup', 150, 100);
    h.pointer('pointerdown', 200, 100);
    h.pointer('pointerup', 200, 100);
    const placing = h.edit.placing();
    if (placing?.kind !== 'polygon') throw new Error('多角形を置いていない');
    expect(placing.draft.points).toHaveLength(1);
  });
});

describe('UT-1602 ViewController はオルソでカメラより上のボリュームを選べ、ハンドルで動かせる', () => {
  const above = (): Volume => horizontal('A', rect(0, 0, 4, 4), 8, 9);
  const below = (): Volume => horizontal('B', rect(0, 0, 4, 4), -5, -4);

  it('UT-1602 a. 選ぶ道具でカメラより上のボリュームが選べる', () => {
    const h = open([above()]);
    orthoTop(h);
    h.edit.setTool('select');
    h.pointer('pointerdown', ...screenOf(h, [1, 1, 8]));
    h.pointer('pointerup', ...screenOf(h, [1, 1, 8]));
    expect(h.edit.selection()?.id).toBe('A');
  });
  it('UT-1602 b. カメラの上と下に重なれば、描かれた手前(上)を選ぶ', () => {
    const h = open([below(), above()]);
    orthoTop(h);
    h.edit.setTool('select');
    h.pointer('pointerdown', ...screenOf(h, [1, 1, 8]));
    h.pointer('pointerup', ...screenOf(h, [1, 1, 8]));
    expect(h.edit.selection()?.id).toBe('A');
  });
  it.each([['カメラが z = 0(ボリュームより下)', 0], ['対照: カメラが z = 20(ボリュームより上)', 20]])('UT-1602 c. ボリュームの本体をドラッグして動かせる / %s', (_name, camZ) => {
    const h = open([above()]);
    orthoTop(h, camZ);
    h.edit.setTool('select');
    h.edit.select('A');
    h.controller.refreshEdit();
    h.pointer('pointerdown', ...screenOf(h, [1, 1, 8]));
    expect(h.edit.drag()?.handle.kind).toBe('body');
    h.pointer('pointermove', ...screenOf(h, [2, 1, 8]));
    const s = (h.edit.drag()!.current as Volume).shape;
    if (s.type !== 'rect') throw new Error('矩形でない');
    near(s.center[0], 1, 1e-3);
    near(s.center[1], 0, 1e-3);
  });
  it.each([['カメラが z = 0(ボリュームより下)', 0], ['対照: カメラが z = 20(ボリュームより上)', 20]])('UT-1602 d. ボリュームの角をドラッグして形を変えられる / %s', (_name, camZ) => {
    const h = open([above()]);
    orthoTop(h, camZ);
    h.edit.setTool('select');
    h.edit.select('A');
    h.controller.refreshEdit();
    h.pointer('pointerdown', ...screenOf(h, [2, 2, 8]));
    expect(h.edit.drag()?.handle.kind).toBe('corner');
    h.pointer('pointermove', ...screenOf(h, [3, 3, 8]));
    const s = (h.edit.drag()!.current as Volume).shape;
    if (s.type !== 'rect') throw new Error('矩形でない');
    near(s.width, 5, 1e-3);
    near(s.depth, 5, 1e-3);
  });
});

describe('UT-1603 視線の起点によらない経路: クロップの掴みは起点を近い面へ動かしても同じ量を動かす', () => {
  it('UT-1603 a. 面のハンドルの変化は視線の起点を視線に沿って動かしても変わらない', () => {
    const box = { center: [0, 0, 8] as Vec3, size: [2, 2, 2] as Vec3, rotation: [1, 0, 0, 0] as [number, number, number, number] };
    const handle = { kind: 'face', axis: 0, sign: 1 } as const;
    const dir: Vec3 = [0, 0, -1];
    const input = (shift: number) => ({ startRay: { origin: [1, 0, shift] as Vec3, dir }, ray: { origin: [3, 0, shift] as Vec3, dir }, startPx: [0, 0] as const, px: [0, 0] as const, centerPx: [0, 0] as const, eye: [0, 0, 1] as Vec3 });
    const a = dragCropBox(box, handle, input(0));
    const b = dragCropBox(box, handle, input(10000));
    expect(a.size).toEqual([4, 2, 2]);
    expect(b).toEqual(a);
  });
});
