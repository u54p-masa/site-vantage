// CloudNavigator(詳細設計 §1.5)。
import { Scene } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { CloudNavigator, writeCloudCamera } from '../../../src/renderer/view/cloud-navigator.ts';
import type { CloudCamera } from '../../../src/renderer/view/cloud-camera.ts';
import type { PointerClaim } from '../../../src/renderer/view/crop-controller.ts';
import { SiteViewController, type ViewEnginePort } from '../../../src/renderer/view/site-view-controller.ts';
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

/** pointerClaim を持つナビゲータ。押下を受けるかは claimDown で決める。 */
function claimHarness(claimDown: boolean, withClaim = true) {
  const frames = new FrameScheduler({ request: () => 0, cancel: () => undefined }, () => undefined);
  let dragging = false;
  const claim = {
    down: vi.fn<PointerClaim['down']>(() => {
      dragging = claimDown;
      return claimDown;
    }),
    move: vi.fn<PointerClaim['move']>(),
    up: vi.fn<PointerClaim['up']>(() => void (dragging = false)),
    cancel: vi.fn<PointerClaim['cancel']>(() => void (dragging = false)),
    hover: vi.fn<PointerClaim['hover']>(),
    get dragging() {
      return dragging;
    },
  } satisfies PointerClaim;
  const nav = new CloudNavigator({
    frames,
    camera: createViewCamera(),
    size: () => ({ width: 1000, height: 500 }),
    now: () => 0,
    active: () => true,
    panDepth: () => 10,
    moveSpeed: () => 1,
    changed: () => undefined,
    ...(withClaim ? { pointerClaim: claim } : {}),
  });
  nav.set(CAM);
  return { nav, claim };
}

describe('UT-837 左ボタンで修飾キーの無い押下だけを先に pointerClaim へ渡す', () => {
  it('a. 受けたら以後の move・up が pointerClaim へ行き、カメラが動かない', () => {
    const { nav, claim } = claimHarness(true);
    nav.down(10, 20, 0, {});
    expect(claim.down).toHaveBeenCalledExactlyOnceWith(10, 20);
    nav.move(100, 20);
    nav.up();
    expect(claim.move).toHaveBeenCalledExactlyOnceWith(100, 20);
    expect(claim.up).toHaveBeenCalledOnce();
    expect(nav.camera).toEqual(CAM);
  });
  it('b. 受けなければ見回し', () => {
    const { nav, claim } = claimHarness(false);
    nav.down(10, 20, 0, {});
    nav.move(100, 20);
    expect(claim.move).not.toHaveBeenCalled();
    expect(nav.camera!.yaw).not.toBe(CAM.yaw);
  });
  it('c. Shift + 左 d. 右 は down を呼ばず平行移動', () => {
    for (const [button, mods] of [[0, { shift: true }], [2, {}]] as const) {
      const { nav, claim } = claimHarness(true);
      nav.down(10, 20, button, mods);
      nav.move(100, 20);
      expect(claim.down).not.toHaveBeenCalled();
      expect(nav.camera!.position).not.toEqual(CAM.position);
      expect(nav.camera!.yaw).toBe(CAM.yaw);
    }
  });
  it('e. 押していない間の移動は hover へ f. pointerClaim なしは見回し', () => {
    const { nav, claim } = claimHarness(true);
    nav.move(30, 40);
    expect(claim.hover).toHaveBeenCalledExactlyOnceWith(30, 40);
    const plain = claimHarness(true, false);
    plain.nav.down(10, 20, 0, {});
    plain.nav.move(100, 20);
    expect(plain.nav.camera!.yaw).not.toBe(CAM.yaw);
  });
});

describe('UT-838 Escape はドラッグ中なら入力欄のフォーカスによらず取り消し、pointercancel は離した扱い', () => {
  const escape = (target: unknown) => {
    const preventDefault = vi.fn();
    return { e: key('Escape', target, { preventDefault }), preventDefault };
  };
  it('a. フォーカスなし b. text の input', () => {
    for (const target of [null, { tagName: 'INPUT', type: 'text' }]) {
      const { nav, claim } = claimHarness(true);
      nav.down(10, 20, 0, {});
      const { e, preventDefault } = escape(target);
      expect(nav.keydown(e)).toBe(true);
      expect(claim.cancel).toHaveBeenCalledOnce();
      expect(preventDefault).toHaveBeenCalledOnce();
      // 取り消しの後の離すは渡さない。
      nav.up();
      expect(claim.up).not.toHaveBeenCalled();
    }
  });
  it('c. pointercancel は up を呼ぶ', () => {
    const { nav, claim } = claimHarness(true);
    const { canvas, win, fire } = targets();
    nav.attach(canvas, win);
    fire(canvas, 'pointerdown', { clientX: 10, clientY: 20, button: 0, pointerId: 1 });
    fire(canvas, 'pointercancel');
    expect(claim.up).toHaveBeenCalledOnce();
  });
  it('d. setInputEnabled(false) は取っ手のドラッグを取り消す', () => {
    const frames = new FrameScheduler({ request: () => 0, cancel: () => undefined }, () => undefined);
    const engine: ViewEnginePort = {
      scene: new Scene(),
      camera: createViewCamera(),
      width: 200,
      height: 200,
      pixelRatio: 1,
      requestRender: () => frames.requestRender(),
      onBeforeRender: (fn) => frames.onBeforeRender(fn),
      beforeEachRender: (fn) => frames.beforeEachRender(fn),
      onResize: () => () => true,
      onContextLost: () => () => true,
      onContextRestored: () => () => true,
      setBackground: () => undefined,
      dispose: () => undefined,
    };
    const c = new SiteViewController({ engine, loader: { loadNode: () => new Promise(() => undefined), loadProxy: () => new Promise(() => undefined) }, stats: () => undefined, contextLost: () => true, fatal: () => undefined, now: () => 0, schedule: () => undefined });
    const cancel = vi.spyOn(c.crop, 'cancel');
    c.setInputEnabled(false);
    expect(cancel).toHaveBeenCalledOnce();
  });
  it('e. ドラッグしていない間の Escape は取り消さず既定の動作を止めない', () => {
    const { nav, claim } = claimHarness(false);
    const { e, preventDefault } = escape(null);
    expect(nav.keydown(e)).toBe(false);
    expect(claim.cancel).not.toHaveBeenCalled();
    expect(preventDefault).not.toHaveBeenCalled();
  });
});
