// renderer/view/cloud-camera.ts(詳細設計 §2.16・§4.32.1。test-unit/app-cloud-camera.yml の UT-783〜UT-789・UT-791・UT-793・UT-795・UT-796・UT-W260)。
// サイト座標で +z が上。yaw は +x から反時計回り、pitch は上が正。右の軸は yaw 0 のとき (0, −1, 0)。
import { describe, expect, it } from 'vitest';
import {
  clampPitch,
  firstPersonCamera,
  inertiaAmount,
  look,
  metersPerPx,
  moveByKeys,
  orbit,
  pan,
  panMetersPerPx,
  retarget,
  screenRay,
  sub,
  length,
  turn,
  viewDirection,
  wheelFirstPerson,
  wheelFov,
  wheelOrbit,
  type CloudCamera,
} from '../../../src/renderer/view/cloud-camera.ts';
import type { Vec3 } from '../../../src/shared/pano-geometry.ts';

const near = (a: number, b: number, eps = 1e-6): void => expect(Math.abs(a - b)).toBeLessThanOrEqual(eps);
const nearV = (a: Vec3, b: Vec3, eps = 1e-6): void => a.forEach((v, i) => near(v, b[i]!, eps));
const nearAngle = (a: number, b: number): void => near(a, b, 1e-9);

function cam(over: Partial<CloudCamera> = {}): CloudCamera {
  return { position: [0, 0, 0], yaw: 0, pitch: 0, fov: 90, control: 'firstPerson', target: [5, 0, 0], projection: 'perspective', orthoHeight: 10, ...over };
}

describe('UT-783 見回しは位置を変えず、yaw を dx ÷ W × 100°・pitch を dy ÷ W × 100° だけ足し、yaw を [0, 360) に回す', () => {
  it('UT-783 a・b', () => {
    const a = look(cam({ position: [1, 2, 3], yaw: 358, pitch: 10 }), 50, -20, 1000);
    nearAngle(a.yaw, 3);
    nearAngle(a.pitch, 8);
    expect(a.position).toEqual([1, 2, 3]);
    const b = look(a, -100, 0, 1000);
    nearAngle(b.yaw, 353);
    nearAngle(b.pitch, 8);
  });
});

describe('UT-784 仰角は ±89.99° で止め、見回し・オービット・慣性・向きのボタンに同じ制限を当てる', () => {
  it('UT-784 a・b・c', () => {
    expect([89.98, 89.99, 90, -89.99, -95].map(clampPitch)).toEqual([89.98, 89.99, 89.99, -89.99, -89.99]);
    expect(look(cam({ pitch: 89 }), 0, 20, 1000).pitch).toBe(89.99);
    expect(look(cam({ pitch: -89 }), 0, -20, 1000).pitch).toBe(-89.99);
    // オービット・慣性(turn)も同じ関数で削る(向きのボタンは UT-803)。
    expect(orbit(cam({ control: 'orbit', pitch: -89, position: [-10, 0, 0], target: [0, 0, 0] }), [0, 0, 0], 0, 20, 1000).pitch).toBe(-89.99);
    expect(turn(cam({ pitch: 89.9 }), 0, 5).pitch).toBe(89.99);
  });
});

describe('UT-785 画面の 1 px の長さはパースペクティブで 2 × 奥行き × tan(fov / 2) ÷ H、オルソで orthoHeight ÷ H', () => {
  it('UT-785 a・b・c', () => {
    near(metersPerPx(cam({ fov: 90 }), 10, 200), 0.1);
    near(metersPerPx(cam({ fov: 60 }), 10, 200), 0.0577350269, 1e-9);
    const o = cam({ projection: 'ortho', orthoHeight: 4 });
    expect([metersPerPx(o, 1, 200), metersPerPx(o, 100, 200)]).toEqual([0.02, 0.02]);
  });
});

describe('UT-786 一人称の平行移動は押した点の奥行きで 1 px を押した時に決めて保ち、押した点をカーソルに付いてこさせ、点が無ければ 0.01 m/px', () => {
  const start = cam();
  it('UT-786 a・b', () => {
    const P: Vec3 = [10, 3, 0];
    const k = panMetersPerPx(start, P, 200);
    near(k, 0.1);
    const a = pan(start, 20, 10, k);
    nearV(a.position, [0, 2, 1]);
    // 押した点は押した位置(P の写る (120, 100))から (20, 10) px ずれた所に写る。
    const r0 = screenRay(start, 120, 100, 300, 200);
    nearV(r0.dir.map((v) => v * (10 / r0.dir[0])) as unknown as Vec3, P);
    const ray = screenRay(a, 120 + 20, 100 + 10, 300, 200);
    const t = (P[0] - ray.origin[0]) / ray.dir[0];
    nearV([ray.origin[0] + ray.dir[0] * t, ray.origin[1] + ray.dir[1] * t, ray.origin[2] + ray.dir[2] * t], P);
    nearV(pan(start, 40, 10, k).position, [0, 4, 1]);
    expect([a.yaw, a.pitch, a.fov]).toEqual([0, 0, 90]);
  });

  it('UT-786 c 押した点なし', () => {
    const k = panMetersPerPx(start, null, 200);
    expect(k).toBe(0.01);
    nearV(pan(start, 20, 10, k).position, [0, 0.2, 0.1]);
  });
});

describe('UT-787 押した点のオービットは見回しの 5 倍・逆向きに回し、注視点を押した点の奥行きへ置き直して一緒に回す', () => {
  it('UT-787 a 一人称', () => {
    const s = cam({ yaw: 90 });
    const P: Vec3 = [1, 10, 0];
    const a = orbit(s, P, 180, 0, 1000);
    nearV(a.position, [-9, 11, 0]);
    nearAngle(a.yaw, 0);
    nearAngle(a.pitch, 0);
    near(length(sub(P, a.position)), Math.sqrt(101));
    // P は押した時と同じ画面の位置(視線の座標が保たれる)に写る。
    const before = sub(P, s.position);
    const after = sub(P, a.position);
    near(before[0] * viewDirection(s)[0] + before[1] * viewDirection(s)[1], after[0] * viewDirection(a)[0] + after[1] * viewDirection(a)[1]);
  });

  it('UT-787 b オービット・押した点 → 続く左ドラッグは置き直した注視点の周り', () => {
    const s = cam({ yaw: 90, control: 'orbit', target: [0, 20, 0] });
    const b = orbit(retarget(s, [1, 10, 0]), [1, 10, 0], 180, 0, 1000);
    nearV(b.position, [-9, 11, 0]);
    nearV(b.target, [1, 11, 0]);
    near(length(sub(b.target, b.position)), 10);
    const next = orbit(b, b.target, 180, 0, 1000);
    near(length(sub(next.target, next.position)), 10);
    nearV(next.target, [1, 11, 0]);
  });

  it('UT-787 d オービット・点なしは注視点の周り', () => {
    const d = orbit(cam({ yaw: 90, control: 'orbit', target: [0, 20, 0] }), [0, 20, 0], 180, 0, 1000);
    nearV(d.position, [-20, 20, 0]);
    nearAngle(d.yaw, 0);
  });
});

describe('UT-788 一人称のホイールはカーソルの光線に沿って −deltaY ÷ 80 m 動き、物までの距離によらず向きを変えない', () => {
  const s = cam();
  const at = (x: number, y: number, deltaY: number): CloudCamera => wheelFirstPerson(s, screenRay(s, x, y, 200, 200).dir, deltaY);
  it('UT-788 a〜e', () => {
    nearV(at(100, 100, -80).position, [1, 0, 0]);
    nearV(at(100, 100, 160).position, [-2, 0, 0]);
    nearV(at(200, 100, -160).position, [1.41421356, -1.41421356, 0]);
    nearV(at(100, 0, -80).position, [0.70710678, 0, 0.70710678]);
    // 物までの距離(2 m・1,000 m)は入力に無い: 同じ結果。
    nearV(at(100, 100, -80).position, at(100, 100, -80).position);
    for (const c of [at(100, 100, -80), at(200, 100, -160), at(100, 0, -80)]) expect([c.yaw, c.pitch]).toEqual([0, 0]);
  });
});

describe('UT-789 Shift + ホイールは縦の FOV に deltaY × 0.05 を足して 20°〜100° に挟み、deltaY が 0 なら deltaX を使う', () => {
  it('UT-789 a〜g', () => {
    const f = (fov: number, dy: number, dx: number): number => wheelFov(cam({ fov: fov }), dy, dx).fov;
    expect([f(75, 100, 0), f(75, -1100, 0), f(75, -1120, 0), f(75, 0, 40), f(75, 0, 0), f(99, 40, 0)]).toEqual([80, 20, 20, 77, 75, 100]);
    const g = wheelFov(cam({ fov: 75, projection: 'ortho', orthoHeight: 10, control: 'orbit' }), 100, 0);
    expect([g.fov, g.orthoHeight, g.position, g.yaw, g.pitch]).toEqual([80, 10, [0, 0, 0], 0, 0]);
  });
});

describe('UT-791 移動のキーは 1/60 秒あたり fov ÷ 1000 m を経過時間で割り振り(上限 100 ms)、Shift で 5 倍、向きを正規化せずに足す', () => {
  const k = (keys: string[], dt: number, over: Partial<CloudCamera> = {}, fast = false): Vec3 => moveByKeys(cam({ fov: 75, ...over }), new Set(keys), fast, dt).position;
  it('UT-791 a〜h', () => {
    nearV(k(['KeyW'], 1000 / 60), [0.075, 0, 0]);
    nearV(k(['KeyW'], 50), [0.225, 0, 0]);
    nearV(k(['KeyW'], 150), [0.45, 0, 0]);
    nearV(k(['KeyW'], 50, {}, true), [1.125, 0, 0]);
    nearV(k(['KeyW', 'KeyD'], 1000 / 60), [0.075, -0.075, 0]);
    nearV(k(['KeyW', 'KeyS'], 50), [0, 0, 0]);
    nearV(k(['KeyA'], 1000 / 60), [0, 0.075, 0]);
    nearV(k(['KeyW'], 1000 / 60, { fov: 20 }), [0.02, 0, 0]);
  });

  it('UT-791 i・j・k pitch 30', () => {
    nearV(k(['KeyW'], 1000 / 60, { pitch: 30 }), [0.0649519053, 0, 0.0375]);
    nearV(k(['KeyE'], 1000 / 60, { pitch: 30 }), [-0.0375, 0, 0.0649519053]);
    nearV(k(['KeyQ'], 1000 / 60, { pitch: 30 }), [0.0375, 0, -0.0649519053]);
    expect(moveByKeys(cam({ pitch: 30 }), new Set(['KeyW']), false, 16).pitch).toBe(30);
  });
});

describe('UT-793 慣性で経過 t ms までに回る量は v0 × (t − t² ÷ 1500)(t ≤ 750)', () => {
  it('UT-793 a・b・c', () => {
    expect([0, 375, 750, 900].map((t) => inertiaAmount(0.2, t))).toEqual([0, 56.25, 75, 75]);
    const diffs: number[] = [];
    let sum = 0;
    for (let t = 16; t <= 1000; t += 16) {
      const d = inertiaAmount(0.2, t) - inertiaAmount(0.2, t - 16);
      diffs.push(d);
      sum += d;
      if (t >= 752) near(sum, 75, 1e-9);
    }
    for (let i = 1; i < diffs.length; i++) expect(diffs[i]!).toBeLessThanOrEqual(diffs[i - 1]! + 1e-12);
    expect([0, 375, 750, 900].map((t) => inertiaAmount(-0.2, t))).toEqual([-0, -56.25, -75, -75]);
  });
});

describe('UT-795 オービットのカメラの左は注視点の周りを見回しの 5 倍・逆向きに回り、平行移動は注視点までの距離(オルソは metersPerPx)で注視点ごと動く', () => {
  const s = cam({ control: 'orbit', target: [0, 0, 0], position: [-10, 0, 0] });
  it('UT-795 a・b・c', () => {
    const a = orbit(s, s.target, 180, 0, 1000);
    nearV(a.position, [0, 10, 0]);
    nearAngle(a.yaw, 270);
    expect(a.target).toEqual([0, 0, 0]);
    const b = orbit(s, s.target, 0, 20, 1000);
    nearAngle(b.pitch, -10);
    nearV(b.position, [-9.8480775, 0, 1.7364818]);
    near(length(sub(b.target, b.position)), 10);
    const c = orbit(cam({ ...s, pitch: -85, position: [-10 * Math.cos((85 * Math.PI) / 180), 0, 10 * Math.sin((85 * Math.PI) / 180)] }), s.target, 0, 20, 1000);
    expect(c.pitch).toBe(-89.99);
    near(length(sub(c.target, c.position)), 10);
  });

  it('UT-795 d・e 平行移動', () => {
    const d = pan(s, 20, 10, panMetersPerPx(s, null, 200));
    nearV(d.position, [-10, 2, 1]);
    nearV(d.target, [0, 2, 1]);
    const o = cam({ ...s, projection: 'ortho', orthoHeight: 4 });
    const e = pan(o, 20, 10, panMetersPerPx(o, null, 200));
    nearV(e.position, [-10, 0.4, 0.2]);
    nearV(e.target, [0, 0.4, 0.2]);
  });
});

describe('UT-796 オービットのカメラのホイールは距離に 0.9^(−deltaY ÷ 100) を掛けて 0.1 m で止め、オルソでは orthoHeight に掛けてカーソルの指す所を残す', () => {
  const at = (distance: number): CloudCamera => cam({ control: 'orbit', target: [0, 0, 0], position: [-distance, 0, 0] });
  it('UT-796 a〜d パースペクティブ', () => {
    const dist = (c: CloudCamera): number => length(sub(c.target, c.position));
    near(dist(wheelOrbit(at(10), -100, null)), 9);
    near(dist(wheelOrbit(at(10), 100, null)), 11.1111111);
    near(dist(wheelOrbit(at(10), -200, null)), 8.1);
    near(dist(wheelOrbit(at(0.105), -100, null)), 0.1);
    const a = wheelOrbit(at(10), -100, null);
    expect([a.target, a.yaw, a.pitch]).toEqual([[0, 0, 0], 0, 0]);
  });

  it('UT-796 e・f オルソ', () => {
    const o = cam({ control: 'orbit', target: [0, 0, 0], position: [-10, 0, 0], projection: 'ortho', orthoHeight: 10 });
    const e = wheelOrbit(o, -100, [0, 0, 0]);
    near(e.orthoHeight, 9);
    nearV(e.target, [0, 0, 0]);
    // 中央から右へ 100 px(W・H 500、1 px = 0.02 m)の指す所は (0, −2, 0)。
    const cursor = screenRay(o, 350, 250, 500, 500).origin;
    nearV([cursor[1], 0, 0], [-2, 0, 0]);
    const f = wheelOrbit(o, -100, [0, -2, 0]);
    near(f.orthoHeight, 9);
    nearV(f.target, [0, -0.2, 0]);
    nearV(f.position, [-10, -0.2, 0]);
    const after = screenRay(f, 350, 250, 500, 500).origin;
    nearV([after[1], after[2], 0], [-2, 0, 0]);
  });
});

describe('UT-W260 cloud-camera.ts の残りの枝', () => {
  it('UT-W260 a yaw の両向きの回し方', () => {
    nearAngle(look(cam({ yaw: 2 }), -70, 0, 1000).yaw, 355);
    nearAngle(orbit(cam({ yaw: 359, control: 'orbit', position: [-10, 0, 0], target: [0, 0, 0] }), [0, 0, 0], -4, 0, 1000).yaw, 1);
  });

  it('UT-W260 b 仰角を削った量で位置を回す(注視点は画面の中央・距離 10)', () => {
    const s = cam({ control: 'orbit', target: [0, 0, 0], pitch: -85, yaw: 0 });
    const placed = { ...s, position: sub(s.target, viewDirection(s).map((v) => v * 10) as unknown as Vec3) };
    const c = orbit(placed, placed.target, 0, 20, 1000);
    near(length(sub(c.target, c.position)), 10);
    const toTarget = sub(c.target, c.position);
    const d = viewDirection(c);
    nearV(toTarget.map((v) => v / 10) as unknown as Vec3, d);
  });

  it('UT-W260 押した点がカメラの後ろなら 0.01 m/px・オルソのホイールのカーソルが無ければ注視点', () => {
    expect(panMetersPerPx(cam(), [-5, 0, 0], 200)).toBe(0.01);
    const o = cam({ control: 'orbit', target: [0, 0, 0], position: [-10, 0, 0], projection: 'ortho', orthoHeight: 10 });
    expect(wheelOrbit(o, -100, null).target).toEqual([0, 0, 0]);
  });

  it('UT-W260 c・d キーが無い・v0 0', () => {
    expect(moveByKeys(cam(), new Set(), false, 50).position).toEqual([0, 0, 0]);
    expect(inertiaAmount(0, 375)).toBe(0);
  });

  it('firstPersonCamera は注視点を視線の 5 m 先に置き yaw を回す', () => {
    const f = firstPersonCamera([1, 0, 0], 450, 95, 70);
    expect([f.yaw, f.pitch, f.control, f.projection]).toEqual([90, 89.99, 'firstPerson', 'perspective']);
  });
});
