// CloudNavigator(詳細設計 §1.5)。
import { describe, expect, it } from 'vitest';
import { CloudNavigator, writeCloudCamera, type PointerNote } from '../../../src/renderer/view/cloud-navigator.ts';
import type { CloudCamera } from '../../../src/renderer/view/cloud-camera.ts';
import { FrameScheduler, createViewCamera } from '../../../src/renderer/view/view-engine.ts';

const CAM: CloudCamera = { position: [0, 0, 0], yaw: 0, pitch: 0, fov: 60 };

function harness() {
  let now = 0;
  const pending: ((t: number) => void)[] = [];
  const frames = new FrameScheduler({ request: (cb) => pending.push(cb), cancel: () => undefined }, () => undefined);
  const changes: boolean[] = [];
  let active = true;
  const nav = new CloudNavigator({
    frames,
    camera: createViewCamera(),
    size: () => ({ width: 1000, height: 500 }),
    now: () => now,
    active: () => active,
    panDepth: () => 10,
    moveSpeed: () => 2,
    changed: (_c, byUser) => changes.push(byUser),
  });
  const tick = (t: number) => {
    now = t;
    for (const cb of pending.splice(0)) cb(t);
  };
  return { nav, changes, tick, setNow: (t: number) => (now = t), setActive: (v: boolean) => (active = v), pending };
}

const key = (code: string, target: unknown = null, over: Partial<KeyboardEvent> = {}) => ({ code, shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, preventDefault: () => undefined, target, ...over });

/** 実物の EventTarget の上の偽の canvas と window。 */
function targets() {
  const canvas = Object.assign(new EventTarget(), { getBoundingClientRect: () => ({ left: 0, top: 0 }), setPointerCapture: () => undefined }) as unknown as Parameters<CloudNavigator['attach']>[0];
  const win = new EventTarget() as unknown as Parameters<CloudNavigator['attach']>[1];
  const fire = (target: unknown, type: string, props: Record<string, unknown> = {}): void => void (target as EventTarget).dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, ...props }));
  return { canvas, win, fire };
}

describe('CloudNavigator', () => {
  it('UT-262 ナビゲータは一人称だけで、ホイールの画角の変更と矢印キーを持たない', () => {
    const h = harness();
    const { canvas, win, fire } = targets();
    const off = h.nav.attach(canvas, win);
    h.nav.set(CAM);

    // ドラッグでカメラが動く。
    fire(canvas, 'pointerdown', { clientX: 0, clientY: 0, button: 0, pointerId: 1 });
    fire(canvas, 'pointermove', { clientX: 100, clientY: 0 });
    expect(h.nav.camera!.yaw).not.toBe(0);
    fire(canvas, 'pointerup');

    // ホイールは修飾キーがあっても移動で、画角は変わらない。
    h.nav.set(CAM);
    fire(canvas, 'wheel', { clientX: 500, clientY: 250, deltaY: -80 });
    expect(h.nav.camera!.position[0]).toBeGreaterThan(0);
    expect(h.nav.camera!.fov).toBe(60);
    h.nav.set(CAM);
    fire(canvas, 'wheel', { clientX: 500, clientY: 250, deltaY: -80, ctrlKey: true, shiftKey: true, altKey: true });
    expect(h.nav.camera!.position[0]).toBeGreaterThan(0);
    expect(h.nav.camera!.fov).toBe(60);

    // 矢印キーで動かない。
    h.nav.set(CAM);
    h.tick(0);
    for (const code of ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']) fire(win, 'keydown', { code });
    expect(h.nav.pressedKeys.size).toBe(0);
    expect(h.pending.length).toBe(0);
    expect(h.nav.camera).toEqual(CAM);

    // 同時のキーは方向を足す(W は +x、D は −y)。
    fire(win, 'keydown', { code: 'KeyW' });
    fire(win, 'keydown', { code: 'KeyD' });
    h.tick(1000 / 60);
    const [x, y] = h.nav.camera!.position;
    expect(x).toBeCloseTo(0.12);
    expect(y).toBeCloseTo(-0.12);
    fire(win, 'keyup', { code: 'KeyW' });
    fire(win, 'keyup', { code: 'KeyD' });
    h.tick(1000 / 30);

    // dispose の後はリスナが外れる。
    off();
    h.nav.set(CAM);
    fire(canvas, 'pointerdown', { clientX: 0, clientY: 0, button: 0, pointerId: 1 });
    fire(canvas, 'pointermove', { clientX: 100, clientY: 0 });
    fire(canvas, 'wheel', { clientX: 500, clientY: 250, deltaY: -80 });
    fire(win, 'keydown', { code: 'KeyW' });
    expect(h.nav.camera).toEqual(CAM);
    expect(h.nav.pressedKeys.size).toBe(0);

    // 離す前の最後の移動が 100 ms 以内だけ慣性が付き、750 ms で止まる。
    const inertia = (gap: number) => {
      const n = harness();
      n.nav.set(CAM);
      n.tick(0);
      n.setNow(0);
      n.nav.down(0, 0, 0, {});
      n.setNow(10);
      n.nav.move(10, 0);
      const released = 10 + gap;
      n.setNow(released);
      n.nav.up();
      return { n, released, yaw: n.nav.camera!.yaw };
    };
    const within = inertia(100);
    within.n.tick(within.released + 749);
    const before = within.n.nav.camera!.yaw;
    expect(before).toBeGreaterThan(within.yaw);
    within.n.tick(within.released + 750);
    const end = within.n.nav.camera!.yaw;
    expect(end).toBeGreaterThan(before);
    within.n.tick(within.released + 900);
    expect(within.n.nav.camera!.yaw).toBe(end);

    const late = inertia(101);
    late.n.tick(late.released + 100);
    expect(late.n.nav.camera!.yaw).toBe(late.yaw);
  });

  it('set は利用者の操作に数えず、ドラッグは数える', () => {
    const h = harness();
    h.nav.set(CAM);
    expect(h.changes).toEqual([false]);
    h.nav.down(0, 0, 0, {});
    h.nav.move(500, 0);
    expect(h.nav.camera!.yaw).toBeCloseTo(50);
    expect(h.changes).toEqual([false, true]);
  });

  it('右ドラッグは 3 px まで始めず、平行移動する。中ボタンは何もしない', () => {
    const h = harness();
    h.nav.set(CAM);
    h.nav.down(0, 0, 2, {});
    h.nav.move(2, 0);
    expect(h.nav.camera).toEqual(CAM);
    h.nav.move(10, 0);
    expect(h.nav.camera!.position[1]).not.toBe(0);
    h.nav.up();
    const before = h.nav.camera;
    h.nav.down(0, 0, 1, {});
    h.nav.move(100, 100);
    expect(h.nav.camera).toBe(before);
  });

  it('左の見回しは 100 ms 以内に離すと慣性で回り、止まる。遅ければ慣性なし', () => {
    const h = harness();
    h.nav.set(CAM);
    h.nav.down(0, 0, 0, {});
    h.setNow(10);
    h.nav.move(10, 0);
    const yaw = h.nav.camera!.yaw;
    h.setNow(20);
    h.nav.up();
    h.tick(400);
    expect(h.nav.camera!.yaw).toBeGreaterThan(yaw);
    h.tick(800);
    const end = h.nav.camera!.yaw;
    h.tick(900);
    expect(h.nav.camera!.yaw).toBe(end);

    const s = harness();
    s.nav.set(CAM);
    s.tick(0);
    s.nav.down(0, 0, 0, {});
    s.setNow(10);
    s.nav.move(10, 0);
    s.setNow(500);
    s.nav.up();
    const y = s.nav.camera!.yaw;
    s.tick(600);
    expect(s.nav.camera!.yaw).toBe(y);
  });

  it('ホイールは倍率を掛けて動く', () => {
    const h = harness();
    h.nav.set(CAM);
    h.nav.wheel(500, 250, -80);
    expect(h.nav.camera!.position[0]).toBeCloseTo(2);
  });

  it('キーは押している間動き、離すと止まる。入力欄のフォーカスでは受けない', () => {
    const h = harness();
    h.nav.set(CAM);
    h.tick(0);
    expect(h.nav.keydown(key('KeyW'))).toBe(true);
    h.tick(1000 / 60);
    expect(h.nav.camera!.position[0]).toBeCloseTo(0.12);
    h.nav.keyup({ code: 'KeyW', shiftKey: false });
    h.tick(100);
    const x = h.nav.camera!.position[0];
    h.tick(200);
    expect(h.nav.camera!.position[0]).toBe(x);
    expect(h.nav.keydown(key('KeyW', { tagName: 'INPUT', type: 'text' }))).toBe(false);
    expect(h.nav.keydown(key('KeyZ'))).toBe(false);
    expect(h.nav.keydown(key('KeyW', null, { ctrlKey: true }))).toBe(false);
    h.setActive(false);
    expect(h.nav.keydown(key('KeyW'))).toBe(false);
  });

  it('blur と clear で押しているキーを空にする', () => {
    const h = harness();
    h.nav.set(CAM);
    h.nav.keydown(key('KeyW'));
    h.nav.blur();
    expect(h.nav.pressedKeys.size).toBe(0);
    h.nav.keydown(key('KeyS'));
    h.nav.clear();
    expect(h.nav.pressedKeys.size).toBe(0);
    expect(h.nav.camera).toBeNull();
  });

  it('three のカメラへ写すと視線と +z の上になる', () => {
    const c = createViewCamera();
    writeCloudCamera({ position: [1, 2, 3], yaw: 90, pitch: 0, fov: 40 }, c);
    expect(c.position.toArray()).toEqual([1, 2, 3]);
    expect(c.fov).toBe(40);
    expect(c.up.toArray()).toEqual([0, 0, 1]);
  });
});

// ---- POI(詳細設計 §9.4.6・§9.4.7)----

function poiHarness() {
  let now = 0;
  const pending: ((t: number) => void)[] = [];
  const frames = new FrameScheduler({ request: (cb) => pending.push(cb), cancel: () => undefined }, () => undefined);
  const notes: PointerNote[] = [];
  const changes: boolean[] = [];
  const nav = new CloudNavigator({
    frames,
    camera: createViewCamera(),
    size: () => ({ width: 1000, height: 500 }),
    now: () => now,
    active: () => true,
    panDepth: () => 10,
    moveSpeed: () => 1,
    changed: (_c, byUser) => changes.push(byUser),
    pointer: (n) => notes.push(n),
  });
  const tick = (t: number) => {
    now = t;
    for (const cb of pending.splice(0)) cb(t);
  };
  return { nav, notes, changes, tick, setNow: (t: number) => (now = t) };
}

describe('UT-680 ナビゲータはドラッグでない移動とクリックを知らせ、ドラッグとホイールの間はホバーを外す', () => {
  const setup = () => {
    const h = poiHarness();
    const { canvas, win, fire } = targets();
    h.nav.attach(canvas, win);
    h.nav.set(CAM);
    return { ...h, fire: (type: string, props: Record<string, unknown> = {}) => fire(canvas, type, { pointerId: 1, ...props }) };
  };

  it('a. ボタンを押さない pointermove は位置を知らせる', () => {
    const h = setup();
    h.fire('pointermove', { clientX: 30, clientY: 40 });
    expect(h.notes).toEqual([{ kind: 'hover', x: 30, y: 40 }]);
  });

  it('b. 左の押下から 4 px 動いて離すとクリック。押下の間は見回しが動く', () => {
    const h = setup();
    h.fire('pointerdown', { clientX: 100, clientY: 100, button: 0 });
    h.fire('pointermove', { clientX: 104, clientY: 100 });
    expect(h.nav.camera!.yaw).not.toBe(CAM.yaw);
    h.fire('pointerup', { clientX: 104, clientY: 100 });
    expect(h.notes.at(-1)).toEqual({ kind: 'click', x: 104, y: 100 });
  });

  it('c. 4.01 px はクリックでなく、ドラッグの間はホバーを外す', () => {
    const h = setup();
    h.fire('pointerdown', { clientX: 100, clientY: 100, button: 0 });
    h.fire('pointermove', { clientX: 104.01, clientY: 100 });
    expect(h.notes).toEqual([{ kind: 'leave' }]);
    h.fire('pointerup', { clientX: 104.01, clientY: 100 });
    expect(h.notes.some((n) => n.kind === 'click')).toBe(false);
  });

  it('d. Shift の左の押下、e. 右の押下は 0 px で離してもクリックでない', () => {
    const h = setup();
    h.fire('pointerdown', { clientX: 10, clientY: 10, button: 0, shiftKey: true });
    h.fire('pointerup', { clientX: 10, clientY: 10 });
    h.fire('pointerdown', { clientX: 10, clientY: 10, button: 2 });
    h.fire('pointerup', { clientX: 10, clientY: 10 });
    expect(h.notes.some((n) => n.kind === 'click')).toBe(false);
  });

  it('f. pointerleave と g. ホイールはホバーを外す', () => {
    const h = setup();
    h.fire('pointerleave');
    h.fire('wheel', { clientX: 10, clientY: 10, deltaY: 80 });
    expect(h.notes).toEqual([{ kind: 'leave' }, { kind: 'leave' }]);
  });

  it('Escape は移動のキーと同じ条件で受けたときだけ知らせる', () => {
    const h = poiHarness();
    h.nav.set(CAM);
    h.nav.keydown(key('Escape'));
    h.nav.keydown(key('Escape', { tagName: 'INPUT', type: 'text' }));
    h.nav.keydown(key('Escape', null, { altKey: true }));
    expect(h.notes).toEqual([{ kind: 'escape' }]);
  });
});

describe('UT-681 視点の移動は 500 ms の 3 次の ease-out で位置だけを移し、操作で止まる', () => {
  const FROM: CloudCamera = { position: [0, 0, 0], yaw: 30, pitch: -10, fov: 60 };
  const TO: CloudCamera = { ...FROM, position: [10, 0, 0] };

  it('x が 0・8.75・10・10 で、向きと画角が変わらず、各段は利用者の操作', () => {
    const h = poiHarness();
    h.nav.set(FROM);
    h.changes.length = 0;
    h.nav.flyTo(TO);
    const xs: number[] = [];
    for (const t of [0, 250, 500, 600]) {
      h.tick(t);
      xs.push(h.nav.camera!.position[0]);
    }
    expect(xs[0]).toBeCloseTo(0);
    expect(xs[1]).toBeCloseTo(8.75);
    expect(xs.slice(2)).toEqual([10, 10]);
    expect([h.nav.camera!.yaw, h.nav.camera!.pitch, h.nav.camera!.fov]).toEqual([30, -10, 60]);
    expect(h.changes.length).toBeGreaterThan(0);
    expect(h.changes.every((byUser) => byUser)).toBe(true);
  });

  it.each([
    ['a. 押下', (n: CloudNavigator) => n.down(0, 0, 0, {})],
    ['b. ホイール', (n: CloudNavigator) => n.wheel(500, 250, 0)],
    ['c. W キー', (n: CloudNavigator) => void n.keydown(key('KeyW'))],
  ])('%s でその位置で止まり、以後は操作に従う', (_name, act) => {
    const h = poiHarness();
    h.nav.set(FROM);
    h.nav.flyTo(TO);
    h.tick(0);
    h.tick(250);
    const at = h.nav.camera!.position[0];
    act(h.nav);
    h.nav.keyup({ code: 'KeyW', shiftKey: false });
    h.tick(500);
    h.tick(600);
    expect(h.nav.camera!.position[0]).toBeCloseTo(at);
  });

  it('視点が無ければ何もしない', () => {
    const h = poiHarness();
    h.nav.flyTo(TO);
    h.tick(500);
    expect(h.nav.camera).toBeNull();
  });
});
