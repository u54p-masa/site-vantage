// CloudNavigator(詳細設計 §1.5)。
import { describe, expect, it, vi } from 'vitest';
import { CloudNavigator, type PointerClaim, writeCloudCamera } from '../../../src/renderer/view/cloud-navigator.ts';
import type { CloudCamera } from '../../../src/renderer/view/cloud-camera.ts';
import { FrameScheduler, createViewCamera } from '../../../src/renderer/view/view-engine.ts';

const CAM: CloudCamera = { position: [0, 0, 0], yaw: 0, pitch: 0, fov: 60 };

function harness(claim?: PointerClaim) {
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
    ...(claim === undefined ? {} : { pointerClaim: claim }),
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

/** 実物の口から型を取った偽の持ち手(詳細設計 §13.9.2)。 */
function fakeClaim(o: { down?: boolean; key?: boolean; delay?: number } = {}) {
  return {
    down: vi.fn<PointerClaim['down']>(() => o.down ?? false),
    move: vi.fn<PointerClaim['move']>(),
    up: vi.fn<PointerClaim['up']>(),
    cancel: vi.fn<PointerClaim['cancel']>(),
    hover: vi.fn<PointerClaim['hover']>(),
    click: vi.fn<PointerClaim['click']>(),
    key: vi.fn<PointerClaim['key']>(() => o.key ?? false),
    lookDelayPx: vi.fn<PointerClaim['lookDelayPx']>(() => o.delay ?? 0),
  } satisfies PointerClaim;
}

describe('ポインタとキーの持ち手(詳細設計 §13.9.2)', () => {
  const setup = (claim: PointerClaim) => {
    const h = harness(claim);
    const t = targets();
    h.nav.attach(t.canvas, t.win);
    h.nav.set(CAM);
    return { ...h, ...t };
  };

  it('UT-1136 クリックは 3 px 以内の押下と離しで離した位置へ出し、道具の間は 3 px まで見回さない', () => {
    for (const [dx, clicks] of [[2, 1], [3, 1], [3.01, 0]] as const) {
      const claim = fakeClaim();
      const h = setup(claim);
      h.setNow(500);
      h.fire(h.canvas, 'pointerdown', { clientX: 10, clientY: 10, button: 0, pointerId: 1 });
      h.fire(h.canvas, 'pointermove', { clientX: 10 + dx, clientY: 10 });
      h.setNow(700);
      h.fire(h.canvas, 'pointerup', { clientX: 10 + dx, clientY: 10 });
      expect(claim.click.mock.calls, String(dx)).toEqual(clicks === 1 ? [[10 + dx, 10, 700]] : []);
    }
    const turned = (delay: number, dist: number) => {
      const h = setup(fakeClaim({ delay }));
      h.fire(h.canvas, 'pointerdown', { clientX: 0, clientY: 0, button: 0, pointerId: 1 });
      h.fire(h.canvas, 'pointermove', { clientX: dist, clientY: 0 });
      return h.nav.camera!.yaw !== CAM.yaw;
    };
    expect([turned(3, 3), turned(3, 4), turned(0, 3)]).toEqual([false, true, true]);
    for (const props of [{ button: 2 }, { button: 0, shiftKey: true }]) {
      const claim = fakeClaim();
      const h = setup(claim);
      h.fire(h.canvas, 'pointerdown', { clientX: 0, clientY: 0, pointerId: 1, ...props });
      h.fire(h.canvas, 'pointerup', { clientX: 0, clientY: 0 });
      expect(claim.down).not.toHaveBeenCalled();
      expect(claim.click).not.toHaveBeenCalled();
    }
  });

  it('UT-1137 持ち手が押下を取ると見回しを始めず、移動・離す・取り消しを渡す', () => {
    const a = fakeClaim({ down: true });
    const h = setup(a);
    h.fire(h.canvas, 'pointerdown', { clientX: 0, clientY: 0, button: 0, pointerId: 1 });
    h.fire(h.canvas, 'pointermove', { clientX: 20, clientY: 0 });
    h.fire(h.canvas, 'pointerup', { clientX: 20, clientY: 0 });
    expect(h.nav.camera).toEqual(CAM);
    expect(a.move).toHaveBeenCalledWith(20, 0);
    expect(a.up).toHaveBeenCalledWith(20, 0, expect.any(Number));
    expect(a.click).not.toHaveBeenCalled();
    h.fire(h.canvas, 'pointerdown', { clientX: 0, clientY: 0, button: 0, pointerId: 1 });
    h.fire(h.canvas, 'pointercancel');
    expect(a.cancel).toHaveBeenCalledOnce();
    expect(a.click).not.toHaveBeenCalled();
    // b. 持ち手が取らなければ見回す。
    const b = setup(fakeClaim({ down: false }));
    b.fire(b.canvas, 'pointerdown', { clientX: 0, clientY: 0, button: 0, pointerId: 1 });
    b.fire(b.canvas, 'pointermove', { clientX: 20, clientY: 0 });
    expect(b.nav.camera!.yaw).not.toBe(CAM.yaw);
    // c. 押していない間の移動と canvas を出る。
    const c = fakeClaim();
    const hc = setup(c);
    hc.fire(hc.canvas, 'pointermove', { clientX: 5, clientY: 6 });
    hc.fire(hc.canvas, 'pointerleave');
    expect(c.hover.mock.calls).toEqual([[5, 6], [null, null]]);
    // d. Ctrl + 左。
    const d = fakeClaim({ down: true });
    const hd = setup(d);
    hd.fire(hd.canvas, 'pointerdown', { clientX: 0, clientY: 0, button: 0, pointerId: 1, ctrlKey: true });
    expect(d.down).not.toHaveBeenCalled();
  });

  it('UT-1138 Enter・Backspace・Escape・Delete は持ち手へ先に渡し、受けたら既定の動作を止める', () => {
    for (const accepted of [true, false]) {
      const claim = fakeClaim({ key: accepted });
      const h = setup(claim);
      for (const code of ['Enter', 'Backspace', 'Escape', 'Delete']) {
        const preventDefault = vi.fn();
        expect(h.nav.keydown(key(code, null, { preventDefault }))).toBe(accepted);
        expect(preventDefault).toHaveBeenCalledTimes(accepted ? 1 : 0);
      }
      expect(claim.key).toHaveBeenCalledTimes(4);
    }
    const c = fakeClaim({ key: true });
    const hc = setup(c);
    hc.nav.keydown(key('Enter', { tagName: 'INPUT', type: 'text' }));
    expect(c.key).not.toHaveBeenCalled();
    hc.setActive(false);
    hc.nav.keydown(key('Enter'));
    expect(c.key).not.toHaveBeenCalled();
    hc.setActive(true);
    expect(hc.nav.keydown(key('KeyW'))).toBe(true);
    expect(c.key).not.toHaveBeenCalled();
    hc.tick(0);
    hc.tick(1000 / 60);
    expect(hc.nav.camera!.position).not.toEqual(CAM.position);
  });

  it('UT-1139 moving はドラッグ・慣性・キーの移動の間だけ真', () => {
    const h = harness();
    h.nav.set(CAM);
    expect(h.nav.moving).toBe(false);
    h.nav.down(0, 0, 0, {});
    h.setNow(10);
    h.nav.move(10, 0);
    expect(h.nav.moving).toBe(true);
    h.setNow(20);
    h.nav.up();
    expect(h.nav.moving).toBe(true);
    h.tick(400);
    expect(h.nav.moving).toBe(true);
    h.tick(800);
    expect(h.nav.moving).toBe(false);
    h.nav.keydown(key('KeyW'));
    expect(h.nav.moving).toBe(true);
    h.nav.keyup({ code: 'KeyW', shiftKey: false });
    h.tick(900);
    expect(h.nav.moving).toBe(false);
    const e = harness(fakeClaim({ down: true }));
    e.nav.set(CAM);
    e.nav.down(0, 0, 0, {});
    e.nav.move(30, 0);
    expect(e.nav.moving).toBe(false);
  });
});
