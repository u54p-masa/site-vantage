// renderer/view/cloud-preset.ts(詳細設計 §4.33。test-unit/app-cloud-view.yml の UT-801〜UT-806・UT-W270・UT-W271・UT-1250・UT-1251)。
import { describe, expect, it } from 'vitest';
import { direction, length, sub, type CloudCamera } from '../../../src/renderer/view/cloud-camera.ts';
import { backToPerspective, orbitRowApply, orbitRowKeyAction, orientButton, placeAround, placeDistance, rotationCenter, switchProjection, type OrbitRow, type RowFocus } from '../../../src/renderer/view/cloud-preset.ts';
import type { CropBox } from '../../../src/renderer/view/crop-box.ts';
import { controllerHarness } from './view-harness.ts';
import type { Vec3 } from '../../../src/shared/pano-geometry.ts';

const near = (a: number, b: number, eps = 1e-6): void => expect(Math.abs(a - b)).toBeLessThanOrEqual(eps);
const nearV = (a: Vec3, b: Vec3, eps = 1e-6): void => a.forEach((v, i) => near(v, b[i]!, eps));

function cam(over: Partial<CloudCamera> = {}): CloudCamera {
  return { position: [0, 0, 0], yaw: 0, pitch: 0, fov: 90, control: 'firstPerson', target: [5, 0, 0], projection: 'perspective', orthoHeight: 10, ...over };
}

describe('UT-801 回転の中心は箱があれば箱の今の中心、無ければ画面の中央に当たる点、当たらなければ注視点(一人称は 5 m 先)', () => {
  it('UT-801 1', () => {
    const Q: Vec3 = [4, 0, 0];
    expect(rotationCenter(cam(), [1, 2, 3], Q)).toEqual([1, 2, 3]);
    expect(rotationCenter(cam(), null, Q)).toEqual(Q);
    nearV(rotationCenter(cam({ yaw: 90 }), null, null), [0, 5, 0]);
    expect(rotationCenter(cam({ control: 'orbit', target: [7, 7, 0] }), null, null)).toEqual([7, 7, 0]);
  });
});

describe('UT-802 投影の切り替えは向きを保ち、オルソへは注視点 C・orthoHeight 2d tan(θ/2)、パースペクティブへは d = h ÷ (2 tan(θ/2)) で C から離す', () => {
  it('UT-802 1. a〜d オルソへ', () => {
    const toOrtho = (C: Vec3): CloudCamera => switchProjection(cam(), 'ortho', C, false);
    const rows = ([[10, 0, 0], [6, 8, 0], [0.05, 0, 0], [0.1, 0, 0]] as Vec3[]).map(toOrtho);
    for (const [i, r] of rows.entries()) {
      expect([r.control, r.projection, r.yaw, r.pitch]).toEqual(['orbit', 'ortho', 0, 0]);
      expect(r.target).toEqual([[10, 0, 0], [6, 8, 0], [0.05, 0, 0], [0.1, 0, 0]][i]);
    }
    rows.map((r) => r.orthoHeight).forEach((h, i) => near(h, [20, 20, 10, 0.2][i]!));
    nearV(rows[0]!.position, [0, 0, 0]);
    nearV(rows[1]!.position, [-4, 8, 0]);
  });

  it('UT-802 2・3. e〜g パースペクティブへ', () => {
    const o = (fov: number): CloudCamera => cam({ control: 'orbit', projection: 'ortho', orthoHeight: 20, target: [10, 0, 0], fov });
    const e = switchProjection(o(90), 'perspective', [10, 0, 0], false);
    expect([e.control, e.projection]).toEqual(['firstPerson', 'perspective']);
    nearV(e.position, [0, 0, 0]);
    nearV(switchProjection(o(60), 'perspective', [10, 0, 0], false).position, [-7.3205081, 0, 0]);
    const g = switchProjection(o(90), 'perspective', [10, 0, 0], true);
    expect([g.control, g.target]).toEqual(['orbit', [10, 0, 0]]);
    near(length(sub(g.target, g.position)), 10);
    expect([e.fov, g.fov]).toEqual([90, 90]);
  });
});

describe('UT-803 向きのボタンの仰角はトップ −89.99・ボトム 89.99・サイド 0・バード −45 で、方位角は今の yaw、|pitch| ≥ 89.9 で上を向いていれば yaw + 180', () => {
  it('UT-803 1・2', () => {
    const c = cam({ yaw: 30, pitch: -20 });
    expect((['top', 'bottom', 'side', 'bird'] as const).map((b) => orientButton(c, b))).toEqual([
      { yaw: 30, pitch: -89.99 },
      { yaw: 30, pitch: 89.99 },
      { yaw: 30, pitch: 0 },
      { yaw: 30, pitch: -45 },
    ]);
    const rows: [number, number][] = [[30, -89.99], [30, 89.99], [300, 89.9], [300, 89.89], [300, -89.9]];
    expect(rows.map(([yaw, pitch]) => orientButton(cam({ yaw, pitch }), 'side'))).toEqual([30, 210, 120, 300, 300].map((yaw) => ({ yaw, pitch: 0 })));
  });
});

describe('UT-804 当て方は d = |押す前の位置 − C|(1e-6 未満は 5 m)で、一人称は C − d·v、オービットは注視点 C・距離 d、オルソは orthoHeight を保つ', () => {
  it('UT-804 1〜4', () => {
    const before = cam({ position: [3, 4, 0] });
    nearV(placeAround(before, [0, 0, 0], 0, 0).position, [-5, 0, 0]);
    nearV(placeAround(before, [0, 0, 0], 0, -45).position, [-3.5355339, 0, 3.5355339]);
    const c = placeAround(cam({ position: [3, 4, 0], control: 'orbit', projection: 'ortho', orthoHeight: 20 }), [0, 0, 0], 0, 0);
    expect(c.target).toEqual([0, 0, 0]);
    near(length(sub(c.target, c.position)), 5);
    nearV(c.position, [-5, 0, 0]);
    expect(c.orthoHeight).toBe(20);
    nearV(placeAround(cam({ position: [1e-7, 0, 0] }), [0, 0, 0], 0, 0).position, [-5, 0, 0]);
    nearV(placeAround(cam({ position: [1e-6, 0, 0] }), [0, 0, 0], 0, 0).position, [-1e-6, 0, 0], 1e-12);
    for (const r of [placeAround(before, [0, 0, 0], 0, 0), c]) expect([r.fov, r.projection]).toEqual([90, r === c ? 'ortho' : 'perspective']);
  });
});

describe('UT-805 回り込みは方位角 lon0 + θ を [0, 360) に回し、保つ仰角のまま C から d の所に置く', () => {
  it('UT-805 1・2', () => {
    const row: OrbitRow = { center: [0, 0, 0], distance: 5, lon0: 350, pitch: 0, button: 'side', angle: 0 };
    for (const [theta, yaw] of [[0, 350], [20, 10], [-180, 170], [180, 170]] as const) {
      const r = orbitRowApply(cam(), row, theta);
      near(r.yaw, yaw, 1e-9);
      expect(r.pitch).toBe(0);
      nearV(r.position, sub([0, 0, 0], direction(yaw, 0).map((v) => v * 5) as unknown as Vec3));
    }
    const e = orbitRowApply(cam(), { ...row, pitch: -45, button: 'bird' }, 20);
    near(e.yaw, 10, 1e-9);
    expect(e.pitch).toBe(-45);
    nearV(e.position, sub([0, 0, 0], direction(10, -45).map((v) => v * 5) as unknown as Vec3));
  });
});

describe('UT-806 回り込みの行のキーは、スライダの ← → と OK の Enter・Space を通し、Tab を行の中で巡回させ、Esc で確定して閉じ、それ以外を止める', () => {
  it('UT-806 1・2', () => {
    const k = (code: string, shift: boolean, focus: RowFocus) => orbitRowKeyAction(code, shift, focus);
    const results = [
      k('ArrowLeft', false, 'slider'),
      k('ArrowRight', false, 'slider'),
      k('Enter', false, 'ok'),
      k('Space', false, 'ok'),
      k('Tab', false, 'slider'),
      k('Tab', false, 'ok'),
      k('Tab', true, 'slider'),
      k('Tab', true, 'ok'),
      k('Escape', false, 'slider'),
      k('Escape', false, 'ok'),
      k('KeyW', false, 'slider'),
      k('Enter', false, 'slider'),
      k('Space', false, 'slider'),
      k('ArrowLeft', false, 'ok'),
    ];
    expect(results).toEqual([
      { kind: 'pass' },
      { kind: 'pass' },
      { kind: 'pass' },
      { kind: 'pass' },
      { kind: 'cycle', to: 'ok' },
      { kind: 'cycle', to: 'slider' },
      { kind: 'cycle', to: 'ok' },
      { kind: 'cycle', to: 'slider' },
      { kind: 'close' },
      { kind: 'close' },
      { kind: 'block' },
      { kind: 'block' },
      { kind: 'block' },
      { kind: 'block' },
    ]);
    expect(new Set(results.map((r) => r.kind))).toEqual(new Set(['pass', 'cycle', 'close', 'block']));
    // 決定(4): スライダの ↑↓ も ±1°(range の既定の動き)として通す。
    expect([k('ArrowUp', false, 'slider'), k('ArrowDown', false, 'slider')]).toEqual([{ kind: 'pass' }, { kind: 'pass' }]);
  });
});

describe('UT-W270 cloud-preset.ts の残りの枝', () => {
  it('UT-W270 a〜d', () => {
    expect(orientButton(cam({ yaw: 200, pitch: 89.95 }), 'bird').yaw).toBe(20);
    const b = switchProjection(cam({ control: 'orbit', target: [1, 0, 0] }), 'ortho', [10, 0, 0], true);
    expect([b.control, b.target]).toEqual(['orbit', [10, 0, 0]]);
    const c = placeAround(cam({ control: 'orbit', projection: 'ortho', target: [0, 0, 0], position: [7, 0, 0], orthoHeight: 33 }), [0, 0, 0], 0, -89.99);
    near(length(sub(c.target, c.position)), 7);
    expect(c.orthoHeight).toBe(33);
    expect(rotationCenter(cam({ control: 'orbit', target: [2, 3, 4] }), null, null)).toEqual([2, 3, 4]);
    // 回り込みの行の距離は placeAround と同じ決め方(1e-6 未満は 5 m)。
    expect([placeDistance(cam({ position: [3, 4, 0] }), [0, 0, 0]), placeDistance(cam({ position: [1e-7, 0, 0] }), [0, 0, 0])]).toEqual([5, 5]);
  });
});

describe('UT-W271 回り込みの行のキーの残りの枝: 行の外にフォーカスがある Tab、スライダの Escape に Shift', () => {
  it('UT-W271 1・2', () => {
    expect(orbitRowKeyAction('Tab', false, 'outside')).toEqual({ kind: 'cycle', to: 'slider' });
    expect(orbitRowKeyAction('Tab', true, 'outside')).toEqual({ kind: 'cycle', to: 'ok' });
    expect(orbitRowKeyAction('Escape', true, 'slider')).toEqual({ kind: 'close' });
  });
});

describe('UT-1250 パースペクティブへ戻すと、オルソの間に動かしていなければ切り替える前のカメラへ戻し、動かしていれば注視点と向きを保つ位置に置く', () => {
  const before = cam({ position: [1, 2, 1.5], yaw: 30, pitch: -10, target: [1, 2, 1.5] });
  const ortho = switchProjection(before, 'ortho', [8, 6, 0], false);
  const B: CropBox = { center: [8, 6, 0], size: [10, 10, 3], rotation: [1, 0, 0, 0] };
  it('UT-1250 1. 動かしていない(値の同じ別の組でもよい)', () => {
    expect(backToPerspective(ortho, { perspective: before, ortho, box: null }, null)).toEqual(before);
    expect(backToPerspective({ ...ortho, position: [...ortho.position] as Vec3 }, { perspective: before, ortho, box: null }, null)).toEqual(before);
    const withBox = { ...before, control: 'orbit' as const, target: B.center };
    const o2 = switchProjection(withBox, 'ortho', B.center, true);
    expect(backToPerspective(o2, { perspective: withBox, ortho: o2, box: B }, B)).toEqual(withBox);
  });
  it('UT-1250 2. 動かした・箱が変わった・控えが無い', () => {
    const moved = { ...ortho, target: [9, 6, 0] as Vec3, position: sub([9, 6, 0], sub(ortho.target, ortho.position)) };
    const a = backToPerspective(moved, { perspective: before, ortho, box: null }, null);
    expect(a).toEqual(switchProjection(moved, 'perspective', [9, 6, 0], false));
    expect([a.yaw, a.pitch, a.control, a.projection]).toEqual([30, -10, 'firstPerson', 'perspective']);
    const zoomed = { ...ortho, orthoHeight: ortho.orthoHeight / 2 };
    expect(backToPerspective(zoomed, { perspective: before, ortho, box: null }, null)).toEqual(switchProjection(zoomed, 'perspective', ortho.target, false));
    // 箱を出した(箱の有無が変わった)ときは、カメラが同じでも戻さず、注視点の周りのオービットにする。
    const c = backToPerspective(ortho, { perspective: before, ortho, box: null }, B);
    expect([c.control, c.target]).toEqual(['orbit', ortho.target]);
    expect(backToPerspective(ortho, { perspective: { ...before, control: 'orbit', target: B.center }, ortho, box: B }, null).control).toBe('firstPerson');
    expect(backToPerspective(ortho, null, null)).toEqual(switchProjection(ortho, 'perspective', ortho.target, false));
  });
});

describe('UT-1251 パースペクティブ → オルソ → パースペクティブで、オルソの画面の中央に当たる点(背後の壁)によらず元のカメラへ戻る', () => {
  it('UT-1251 1・2', () => {
    const h = controllerHarness();
    h.enterCloud({ position: [0, 0, 1.5], yaw: 0, fov: 90 });
    const A = h.camera();
    h.setPick([10, 0, 1.5]);
    h.controller.setProjection('ortho');
    // オルソは近い面が −10,000 m なので、中央に当たる点はカメラの背後の壁になりうる。
    h.setPick([-7, 0, 1.5]);
    h.controller.setProjection('perspective');
    expect(h.camera()).toEqual(A);
    // オルソの間に注視点を動かしたら、注視点と向きを保ち d = h ÷ (2 tan(θ/2)) の所に置く(中央に当たる点は使わない)。
    h.setPick([10, 0, 1.5]);
    h.controller.setProjection('ortho');
    const o = h.camera();
    h.setCamera({ ...o, target: [10, 3, 1.5], position: [0, 3, 1.5] });
    h.setPick([-7, 0, 1.5]);
    h.controller.setProjection('perspective');
    const c = h.camera();
    expect([c.projection, c.control, c.yaw, c.pitch]).toEqual(['perspective', 'firstPerson', 0, 0]);
    nearV(c.position, [0, 3, 1.5]);
    h.dispose();
  });
});
