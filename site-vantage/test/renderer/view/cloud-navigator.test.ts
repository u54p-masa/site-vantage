// CloudNavigator(詳細設計 §1.5)。
import { describe, expect, it } from 'vitest';
import { type ClaimPointerEvent, type ClaimResult, CloudNavigator, type PointerClaim, writeCloudCamera } from '../../../src/renderer/view/cloud-navigator.ts';
import { combineClaims } from '../../../src/renderer/view/site-view-controller.ts';
import type { CloudCamera } from '../../../src/renderer/view/cloud-camera.ts';
import { FrameScheduler, createViewCamera } from '../../../src/renderer/view/view-engine.ts';

const CAM: CloudCamera = { position: [0, 0, 0], yaw: 0, pitch: 0, fov: 60 };

function harness(pointerClaim?: PointerClaim) {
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
    ...(pointerClaim === undefined ? {} : { pointerClaim }),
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

  it('UT-1479 持ち手の口は事象を運び、claim の後は視点を動かさず、pass の 3 px 以内の離しで click を届ける', () => {
    /** 持ち手の記録係(答えを決めて、届いた事象を控える)。 */
    const holder = (answer: ClaimResult) => {
      const log: [string, ClaimPointerEvent | null][] = [];
      const claim: PointerClaim = {
        down: (e) => (log.push(['down', e]), answer),
        move: (e) => void log.push(['move', e]),
        up: (e) => void log.push(['up', e]),
        cancel: () => void log.push(['cancel', null]),
        hover: () => undefined,
        click: (e) => void log.push(['click', e]),
        key: () => false,
        lookDelayPx: () => 0,
      };
      return { claim, log, kinds: () => log.map(([k]) => k) };
    };
    const h1 = holder('claim');
    const h2 = holder('pass');
    const both = harness(combineClaims([h1.claim, h2.claim]));
    both.nav.set(CAM);
    both.setNow(5);
    both.nav.down(10, 20, 0, { ctrl: true, alt: true }, 7);
    both.nav.move(200, 20);
    both.nav.up(200, 20);
    // 1. H1 が取った間は H2 に届かず、移動・離すが H1 に届き、カメラが動かない。
    expect(h2.log).toEqual([]);
    expect(h1.kinds()).toEqual(['down', 'move', 'up']);
    expect(both.nav.camera).toEqual(CAM);
    // 3. 事象がボタン・修飾キー・時刻・ポインタを持つ。
    expect(h1.log[0]![1]).toEqual({ x: 10, y: 20, button: 0, shift: false, ctrl: true, alt: true, time: 5, pointerId: 7 });
    expect(h1.log[1]![1]).toMatchObject({ x: 200, y: 20, button: 0, ctrl: true });
    both.nav.down(10, 20, 2, {});
    both.nav.cancel();
    expect(h1.kinds().slice(-2)).toEqual(['down', 'cancel']);
    expect(both.nav.camera).toEqual(CAM);

    // 2. H2 だけでは視点が動き、3 px の離しで click が届き、4 px では届かない。
    const only = holder('pass');
    const h = harness(only.claim);
    h.nav.set(CAM);
    h.nav.down(0, 0, 0, {});
    h.nav.move(100, 0);
    expect(h.nav.camera!.yaw).not.toBe(0);
    h.nav.up(100, 0);
    expect(only.kinds()).toEqual(['down']);
    for (const [x, y, clicked] of [
      [3, 0, true],
      [2, 2, true],
      [4, 0, false],
      [3, 1, false],
    ] as const) {
      only.log.length = 0;
      h.setNow(42);
      h.nav.down(0, 0, 2, { shift: true });
      h.nav.up(x, y);
      expect(only.kinds(), `${x},${y}`).toEqual(clicked ? ['down', 'click'] : ['down']);
      if (clicked) expect(only.log[1]![1]).toEqual({ x, y, button: 2, shift: true, ctrl: false, alt: false, time: 42, pointerId: 0 });
    }
    // 動いた最大で見る: 4 px 動いて戻っても click にしない。
    only.log.length = 0;
    h.nav.down(0, 0, 0, {});
    h.nav.move(4, 0);
    h.nav.up(0, 0);
    expect(only.kinds()).toEqual(['down']);
    // 中ボタンと Ctrl + 左も持ち手に問う(視点の操作の割り当てが無くても)。
    only.log.length = 0;
    h.nav.down(0, 0, 1, {});
    h.nav.up(1, 0);
    h.nav.down(0, 0, 0, { ctrl: true });
    h.nav.up(0, 0);
    expect(only.log.map(([k, e]) => `${k}:${e?.button}:${e?.ctrl}`)).toEqual(['down:1:false', 'click:1:false', 'down:0:true', 'click:0:true']);
  });

  it('UT-1479 持ち手の lookDelayPx の分を超えて動くまで見回しを始めない(ちょうどでは始めない)', () => {
    const claim: PointerClaim = { down: () => 'pass', move: () => undefined, up: () => undefined, cancel: () => undefined, hover: () => undefined, click: () => undefined, key: () => false, lookDelayPx: () => 3 };
    const h = harness(claim);
    h.nav.set(CAM);
    h.nav.down(0, 0, 0, {});
    h.nav.move(3, 0);
    expect(h.nav.camera).toEqual(CAM);
    h.nav.move(3.5, 0);
    expect(h.nav.camera!.yaw).not.toBe(0);
  });
});
