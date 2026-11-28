// CloudNavigator(詳細設計 §1.5)。
import { Scene } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { type ClaimPress, CloudNavigator, type PointerClaim, type PointerNote, isPlainLeft, writeCloudCamera } from '../../../src/renderer/view/cloud-navigator.ts';
import type { CloudCamera } from '../../../src/renderer/view/cloud-camera.ts';
import { interpolateCamera, orbitPan, orbitPanMetersPerPx, orbitRotate, orbitToCamera, orthoOrbitWheel, type OrbitState } from '../../../src/renderer/view/orbit-camera.ts';
import { lockRotate, type ViewLock } from '../../../src/renderer/view/view-lock.ts';
import { SiteViewController, type ViewEnginePort, combineClaims } from '../../../src/renderer/view/site-view-controller.ts';
import { type MeasureCamera, MeasureController } from '../../../src/renderer/view/measure-controller.ts';
import { queryAt } from './measure-fakes.ts';
import { FrameScheduler, ViewCameras, createViewCamera } from '../../../src/renderer/view/view-engine.ts';

const CAM: CloudCamera = { position: [0, 0, 0], yaw: 0, pitch: 0, fov: 60 };

function harness(claim?: PointerClaim, lockReleased?: () => void) {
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
    orbitMaxDistance: () => 1000,
    changed: (_c, byUser) => changes.push(byUser),
    ...(claim === undefined ? {} : { pointerClaim: claim }),
    ...(lockReleased === undefined ? {} : { lockReleased }),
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

  it('UT-1479 持ち手の口は押下の中身と時刻を運び、取った後は視点を動かさず、取らない押下の 3 px 以内の離しで click を届ける', () => {
    /** 届いた呼び出しの控え(座標・時刻・押下の中身)。 */
    type Call = { readonly x?: number; readonly y?: number; readonly time?: number; readonly press?: ClaimPress };
    /** 持ち手の記録係(答えを決めて、届いた事象を控える)。 */
    const holder = (answer: boolean) => {
      const log: [string, Call | null][] = [];
      const claim: PointerClaim = {
        down: (x, y, time, press) => (log.push(['down', { x, y, time, press }]), answer),
        move: (x, y) => void log.push(['move', { x, y }]),
        up: (x, y, time) => void log.push(['up', { x, y, time }]),
        cancel: () => void log.push(['cancel', null]),
        hover: () => undefined,
        click: (x, y, time, press) => void log.push(['click', { x, y, time, press }]),
        key: () => false,
        lookDelayPx: () => 0,
      };
      return { claim, log, kinds: () => log.map(([k]) => k) };
    };
    const h1 = holder(true);
    const h2 = holder(false);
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
    expect(h1.log[0]![1]).toEqual({ x: 10, y: 20, time: 5, press: { button: 0, shift: false, ctrl: true, alt: true, pointerId: 7 } });
    expect(h1.log[1]![1]).toEqual({ x: 200, y: 20 });
    expect(h1.log[2]![1]).toEqual({ x: 200, y: 20, time: 5 });
    both.nav.down(10, 20, 2, {});
    both.nav.cancel();
    expect(h1.kinds().slice(-2)).toEqual(['down', 'cancel']);
    expect(both.nav.camera).toEqual(CAM);

    // 2. H2 だけでは視点が動き、3 px の離しで click が届き、4 px では届かない。
    const only = holder(false);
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
      if (clicked) expect(only.log[1]![1]).toEqual({ x, y, time: 42, press: { button: 2, shift: true, ctrl: false, alt: false, pointerId: 0 } });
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
    expect(only.log.map(([k, e]) => `${k}:${e?.press?.button}:${e?.press?.ctrl}`)).toEqual(['down:1:false', 'click:1:false', 'down:0:true', 'click:0:true']);
  });

  it('UT-1479 計測の持ち手は修飾なしの左以外の押下を取らず、そのクリックで点を置かない', () => {
    // 計測の試験と同じカメラ(原点から +Y、200 × 200 px)。点 (0, 10, 0) は画面の中心 (100, 100) に写る。
    const base = queryAt(100, 100);
    const camera: MeasureCamera = { viewProjection: base.viewProjection, width: 200, height: 200, near: 0.1, position: [0, 0, 0], focalPx: 100, rayDirection: (x, y) => queryAt(x, y).ray.direction };
    const frames = new FrameScheduler({ request: () => 0, cancel: () => undefined }, () => undefined);
    const added: unknown[] = [];
    const make = () => {
      const m = new MeasureController({
        frames,
        camera: () => camera,
        pickables: () => [{ pick: () => ({ point: [0, 10, 0], depth: 10, source: 'cloud' }) }],
        drawnNodes: () => [],
        drawnVersion: () => 0,
        moving: () => false,
        writer: { render: () => undefined, labelAt: () => null },
        events: { add: (x) => void added.push(x), update: () => undefined, select: () => undefined, confirmRemove: () => undefined, tool: () => undefined, section: () => undefined, cursor: () => undefined },
        nameFor: () => 'n',
        newId: () => 'id',
      });
      m.setMeasurements([{ id: 's', kind: 'polyline', name: 's', visible: true, points: [[0, 10, 0], [2, 10, 0]], createdAt: 0 }], 's');
      return m;
    };
    const press = (button: number, mods: { shift?: boolean; ctrl?: boolean; alt?: boolean } = {}): ClaimPress => ({ button, shift: mods.shift === true, ctrl: mods.ctrl === true, alt: mods.alt === true, pointerId: 1 });
    // 選んだ計測の印 (100, 100) の上の押下: 右・Ctrl + 左・Shift + 左は取らず、修飾なしの左(Alt は見ない)は取る。
    for (const [p, taken] of [
      [press(2), false],
      [press(0, { ctrl: true }), false],
      [press(0, { shift: true }), false],
      [press(1), false],
      [press(0, { alt: true }), true],
      [press(0), true],
    ] as const) {
      expect(make().down(100, 100, 0, p), JSON.stringify(p)).toBe(taken);
    }
    // 道具を選んだ間のクリック: 右・Ctrl + 左では点を置かず、修飾なしの左で置く(点の種類は 1 回で終わる)。
    const m = make();
    m.setTool('point');
    m.click(100, 100, 1000, press(2));
    m.click(100, 100, 2000, press(0, { ctrl: true }));
    expect(added).toEqual([]);
    expect(m.state.mode).toBe('armed');
    m.click(100, 100, 3000, press(0));
    expect(added).toHaveLength(1);
    // ナビゲータを通しても同じ: 右の押下は計測に取られず、視点の操作(平行移動)へ進む。
    const h = harness(make());
    h.nav.set(CAM);
    h.nav.down(100, 100, 2, {});
    h.nav.move(150, 100);
    expect(h.nav.camera).not.toEqual(CAM);
  });

  it('UT-1479 持ち手の lookDelayPx の分を超えて動くまで見回しを始めない(ちょうどでは始めない)', () => {
    const claim: PointerClaim = { down: () => false, move: () => undefined, up: () => undefined, cancel: () => undefined, hover: () => undefined, click: () => undefined, key: () => false, lookDelayPx: () => 3 };
    const h = harness(claim);
    h.nav.set(CAM);
    h.nav.down(0, 0, 0, {});
    h.nav.move(3, 0);
    expect(h.nav.camera).toEqual(CAM);
    h.nav.move(3.5, 0);
    expect(h.nav.camera!.yaw).not.toBe(0);
  });
});

/** pointerClaim を持つナビゲータ。押下を受けるかは claimDown で決める。 */
function claimHarness(claimDown: boolean, withClaim = true) {
  const frames = new FrameScheduler({ request: () => 0, cancel: () => undefined }, () => undefined);
  let dragging = false;
  const claim = {
    // 実物の取っ手と同じく、左ボタンで修飾キーの無い押下だけを取る。
    down: vi.fn<PointerClaim['down']>((_x, _y, _time, press) => {
      dragging = claimDown && isPlainLeft(press);
      return dragging;
    }),
    move: vi.fn<PointerClaim['move']>(),
    up: vi.fn<PointerClaim['up']>(() => void (dragging = false)),
    cancel: vi.fn<PointerClaim['cancel']>(() => void (dragging = false)),
    hover: vi.fn<PointerClaim['hover']>(),
    click: vi.fn<PointerClaim['click']>(),
    key: vi.fn<PointerClaim['key']>(() => false),
    lookDelayPx: vi.fn<PointerClaim['lookDelayPx']>(() => 0),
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
    orbitMaxDistance: () => 1000,
    changed: () => undefined,
    ...(withClaim ? { pointerClaim: claim } : {}),
  });
  nav.set(CAM);
  return { nav, claim };
}

describe('UT-837 押下を先に pointerClaim へ渡し、取っ手は左ボタンで修飾キーの無い押下だけを取る', () => {
  it('a. 受けたら以後の move・up が pointerClaim へ行き、カメラが動かない', () => {
    const { nav, claim } = claimHarness(true);
    nav.down(10, 20, 0, {});
    expect(claim.down).toHaveBeenCalledExactlyOnceWith(10, 20, 0, { button: 0, shift: false, ctrl: false, alt: false, pointerId: 0 });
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
  it('c. Shift + 左 d. 右 は押下の中身を付けて問い、取られずに平行移動', () => {
    for (const [button, mods] of [[0, { shift: true }], [2, {}]] as const) {
      const { nav, claim } = claimHarness(true);
      nav.down(10, 20, button, mods);
      nav.move(100, 20);
      expect(claim.down).toHaveBeenCalledExactlyOnceWith(10, 20, 0, { button, shift: button === 0, ctrl: false, alt: false, pointerId: 0 });
      expect(claim.down.mock.results[0]!.value).toBe(false);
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

describe('UT-838 Escape はドラッグ中なら入力欄のフォーカスによらず取り消し、pointercancel は取り消し', () => {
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
  it('c. pointercancel は cancel を呼び、up を呼ばない(押した時の箱へ戻す)', () => {
    const { nav, claim } = claimHarness(true);
    const { canvas, win, fire } = targets();
    nav.attach(canvas, win);
    fire(canvas, 'pointerdown', { clientX: 10, clientY: 20, button: 0, pointerId: 1 });
    fire(canvas, 'pointercancel');
    expect(claim.cancel).toHaveBeenCalledOnce();
    expect(claim.up).not.toHaveBeenCalled();
  });
  it('UT-858 計測の持ち手でも pointercancel は取り消しで、POI のクリックにしない', () => {
    const notes: PointerNote[] = [];
    const { claim } = claimHarness(true);
    const plain = { ...claim, down: vi.fn<PointerClaim['down']>(() => true), dragging: false } satisfies PointerClaim;
    const nav2 = new CloudNavigator({
      frames: new FrameScheduler({ request: () => 0, cancel: () => undefined }, () => undefined),
      camera: createViewCamera(),
      size: () => ({ width: 1000, height: 500 }),
      now: () => 0,
      active: () => true,
      panDepth: () => 10,
      moveSpeed: () => 1,
      orbitMaxDistance: () => 1000,
      changed: () => undefined,
      pointerClaim: plain,
      pointer: (n) => void notes.push(n),
    });
    nav2.set(CAM);
    const { canvas, win, fire } = targets();
    nav2.attach(canvas, win);
    fire(canvas, 'pointerdown', { clientX: 10, clientY: 20, button: 0, pointerId: 1 });
    fire(canvas, 'pointercancel');
    expect(plain.cancel).toHaveBeenCalledOnce();
    expect(plain.up).not.toHaveBeenCalled();
    fire(canvas, 'pointerdown', { clientX: 10, clientY: 20, button: 0, pointerId: 1 });
    fire(canvas, 'pointerup', { clientX: 10, clientY: 20, button: 0, pointerId: 1 });
    expect(notes.some((n) => n.kind === 'click')).toBe(false);
  });
  it('d. setInputEnabled(false) は取っ手のドラッグを取り消す', () => {
    const frames = new FrameScheduler({ request: () => 0, cancel: () => undefined }, () => undefined);
    const cameras = new ViewCameras();
    const engine: ViewEnginePort = {
      scene: new Scene(),
      camera: cameras.camera,
      get activeCamera() {
        return cameras.activeCamera;
      },
      setPlan: (view, box) => cameras.setPlan(view, box),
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

// ---- ドールハウス(詳細設計 §12.4.2) ----

const ORBIT: OrbitState = { target: [10, 0, 0], distance: 10, yaw: 0, pitch: -35, fov: 60 };
const FP: CloudCamera = { position: [0, 0, 5], yaw: 30, pitch: 0, fov: 60 };

function orbitHarness(over: { claim?: PointerClaim; maxDistance?: () => number; active?: () => boolean } = {}) {
  let now = 0;
  const pending: ((t: number) => void)[] = [];
  const frames = new FrameScheduler({ request: (cb) => pending.push(cb), cancel: () => undefined }, () => undefined);
  const changes: { cam: CloudCamera; byUser: boolean }[] = [];
  const nav = new CloudNavigator({
    frames,
    camera: createViewCamera(),
    size: () => ({ width: 1000, height: 200 }),
    now: () => now,
    active: over.active ?? (() => true),
    panDepth: () => 10,
    moveSpeed: () => 1,
    orbitMaxDistance: over.maxDistance ?? (() => 1000),
    changed: (cam, byUser) => changes.push({ cam, byUser }),
    ...(over.claim === undefined ? {} : { pointerClaim: over.claim }),
  });
  const tick = (t: number) => {
    now = t;
    for (const cb of pending.splice(0)) cb(t);
  };
  return { nav, changes, tick, pending, setNow: (t: number) => (now = t) };
}

const expectCam = (a: CloudCamera | null, b: CloudCamera): void => {
  expect(a).not.toBeNull();
  a!.position.forEach((v, i) => expect(v).toBeCloseTo(b.position[i]!, 6));
  for (const k of ['yaw', 'pitch', 'fov'] as const) expect(a![k]).toBeCloseTo(b[k], 6);
};

describe('UT-1009 animate が偽の切り替えはすぐ行き先に置き、利用者の操作に数えない', () => {
  it('a. setOrbit b. setFirstPerson', () => {
    const h = orbitHarness();
    h.nav.set(FP);
    h.changes.length = 0;
    h.nav.setOrbit(ORBIT, false);
    expectCam(h.nav.camera, orbitToCamera(ORBIT));
    expect(h.changes).toHaveLength(1);
    expect(h.changes[0]!.byUser).toBe(false);
    expectCam(h.changes[0]!.cam, orbitToCamera(ORBIT));
    expect(h.nav.kind).toBe('orbit');
    h.nav.setFirstPerson(FP, false);
    expect(h.nav.camera).toEqual(FP);
    expect(h.nav.kind).toBe('firstPerson');
    h.tick(1000);
    expect(h.nav.camera).toEqual(FP);
    expect(h.pending).toHaveLength(0);
  });
});

describe('UT-1010 animate が真の切り替えは 500 ms で今の視点から行き先へ動かす', () => {
  it('1〜4', () => {
    const h = orbitHarness();
    h.nav.set(FP);
    h.changes.length = 0;
    const to = orbitToCamera(ORBIT);
    h.nav.setOrbit(ORBIT, true);
    expect(h.nav.kind).toBe('orbit');
    h.tick(0);
    expectCam(h.nav.camera, FP);
    h.tick(250);
    expectCam(h.nav.camera, interpolateCamera(FP, to, 0.5));
    h.tick(500);
    expectCam(h.nav.camera, to);
    h.tick(600);
    expectCam(h.nav.camera, to);
    expect(h.changes.every((c) => !c.byUser)).toBe(true);
    // 戻り。
    h.nav.setFirstPerson(FP, true);
    h.tick(700);
    h.tick(850);
    expectCam(h.nav.camera, interpolateCamera(to, FP, 0.5));
    h.tick(1100);
    expect(h.nav.camera).toEqual(FP);
    expect(h.changes.every((c) => !c.byUser)).toBe(true);
  });
});

describe('UT-1011 動きの間の入力は動きを捨てて行き先の種類と状態から受ける', () => {
  const during = () => {
    const h = orbitHarness();
    h.nav.set(FP);
    h.nav.setOrbit(ORBIT, true);
    h.tick(0);
    h.tick(250);
    return h;
  };
  it('a. 左ドラッグは o を押した時の状態として回す', () => {
    const h = during();
    h.nav.down(0, 0, 0, {});
    h.nav.move(100, 0);
    expectCam(h.nav.camera, orbitToCamera(orbitRotate(ORBIT, 100, 0, 1000)));
    h.tick(400);
    h.tick(600);
    expectCam(h.nav.camera, orbitToCamera(orbitRotate(ORBIT, 100, 0, 1000)));
  });
  it('b. ホイール c. setFirstPerson d. clear', () => {
    const b = during();
    b.nav.wheel(0, 0, -100);
    const state = b.nav.state;
    expect(state?.kind === 'orbit' && state.orbit.distance).toBeCloseTo(9, 9);
    b.tick(400);
    expectCam(b.nav.camera, orbitToCamera({ ...ORBIT, distance: 9 }));
    const c = during();
    const other: CloudCamera = { position: [1, 2, 3], yaw: 10, pitch: 5, fov: 60 };
    c.nav.setFirstPerson(other, false);
    c.tick(400);
    expect(c.nav.camera).toEqual(other);
    const d = during();
    d.nav.clear();
    d.tick(400);
    expect(d.nav.camera).toBeNull();
  });
});

describe('UT-1012 オービットのドラッグは回す・平行移動で、慣性を持たない', () => {
  const start = () => {
    const h = orbitHarness();
    h.nav.setOrbit(ORBIT, false);
    h.changes.length = 0;
    return h;
  };
  const orbitOf = (h: ReturnType<typeof orbitHarness>) => {
    const s = h.nav.state;
    if (s?.kind !== 'orbit') throw new Error('not orbit');
    return s.orbit;
  };
  it('a. 左で dx 250 b. 右で dx 10 c. Shift + 左で dy 10', () => {
    const a = start();
    a.nav.down(0, 0, 0, {});
    a.nav.move(250, 0);
    expect(orbitOf(a).yaw).toBeCloseTo(270, 9);
    const mPerPx = orbitPanMetersPerPx(ORBIT, 200);
    const b = start();
    b.nav.down(0, 0, 2, {});
    b.nav.move(10, 0);
    expect(orbitOf(b)).toEqual(orbitPan(ORBIT, 10, 0, mPerPx));
    const c = start();
    c.nav.down(0, 0, 0, { shift: true });
    c.nav.move(0, 10);
    expect(orbitOf(c)).toEqual(orbitPan(ORBIT, 0, 10, mPerPx));
    for (const h of [b, c]) expect([orbitOf(h).distance, orbitOf(h).yaw, orbitOf(h).pitch]).toEqual([ORBIT.distance, ORBIT.yaw, ORBIT.pitch]);
    for (const h of [a, b, c]) expect(h.changes.length > 0 && h.changes.every((x) => x.byUser)).toBe(true);
  });
  it('d. 速く動かして離しても動かない', () => {
    const h = start();
    h.nav.down(0, 0, 0, {});
    h.setNow(10);
    h.nav.move(300, 0);
    h.setNow(20);
    h.nav.up();
    const after = h.nav.camera;
    h.tick(1000);
    expect(h.nav.camera).toEqual(after);
  });
});

describe('UT-1013 オービットのホイールは距離を変え、上限を依存から読む', () => {
  it.each([
    [50, 11.111111],
    [11, 11],
  ])('上限 %s', (max, expected) => {
    const h = orbitHarness({ maxDistance: () => max });
    h.nav.setOrbit(ORBIT, false);
    h.changes.length = 0;
    h.nav.wheel(500, 100, 100);
    const s = h.nav.state;
    if (s?.kind !== 'orbit') throw new Error('not orbit');
    expect(s.orbit.distance).toBeCloseTo(expected, 5);
    expect([s.orbit.target, s.orbit.yaw, s.orbit.pitch]).toEqual([ORBIT.target, ORBIT.yaw, ORBIT.pitch]);
    expect(h.changes.map((c) => c.byUser)).toEqual([true]);
  });
});

describe('UT-1014 オービットの間は移動のキーで動かない', () => {
  it('オービットと一人称', () => {
    const h = orbitHarness();
    h.nav.setOrbit(ORBIT, false);
    const before = h.nav.camera;
    for (const code of ['KeyW', 'KeyQ']) expect(h.nav.keydown(key(code))).toBe(false);
    h.tick(100);
    expect(h.nav.camera).toEqual(before);
    expect(h.nav.pressedKeys.size).toBe(0);
    h.nav.setFirstPerson(FP, false);
    expect(h.nav.keydown(key('KeyW'))).toBe(true);
    h.tick(200);
    h.tick(300);
    expect(h.nav.camera!.position).not.toEqual(FP.position);
  });
});

describe('UT-1015 オービットの間もクロップの取っ手を先に取り、Escape で取り消せる', () => {
  const claimOf = (accept: boolean) => {
    let dragging = false;
    return {
      down: vi.fn<PointerClaim['down']>((_x, _y, _time, press) => {
        dragging = accept && isPlainLeft(press);
        return dragging;
      }),
      move: vi.fn<PointerClaim['move']>(),
      up: vi.fn<PointerClaim['up']>(() => void (dragging = false)),
      cancel: vi.fn<PointerClaim['cancel']>(() => void (dragging = false)),
      hover: vi.fn<PointerClaim['hover']>(),
      click: vi.fn<PointerClaim['click']>(),
      key: vi.fn<PointerClaim['key']>(() => false),
      lookDelayPx: vi.fn<PointerClaim['lookDelayPx']>(() => 0),
      get dragging() {
        return dragging;
      },
    } satisfies PointerClaim;
  };
  it('a. 受ける b. 受けない c. Shift + 左 d. Escape', () => {
    const a = claimOf(true);
    const ha = orbitHarness({ claim: a });
    ha.nav.setOrbit(ORBIT, false);
    ha.nav.down(1, 2, 0, {});
    ha.nav.move(100, 2);
    expect(a.move).toHaveBeenCalledWith(100, 2);
    expectCam(ha.nav.camera, orbitToCamera(ORBIT));
    let prevented = false;
    expect(ha.nav.keydown(key('Escape', null, { preventDefault: () => void (prevented = true) }))).toBe(true);
    expect(a.cancel).toHaveBeenCalledOnce();
    expect(prevented).toBe(true);
    const b = claimOf(false);
    const hb = orbitHarness({ claim: b });
    hb.nav.setOrbit(ORBIT, false);
    hb.nav.down(1, 2, 0, {});
    hb.nav.move(101, 2);
    expect(hb.nav.state).toEqual({ kind: 'orbit', orbit: orbitRotate(ORBIT, 100, 0, 1000) });
    const c = claimOf(true);
    const hc = orbitHarness({ claim: c });
    hc.nav.setOrbit(ORBIT, false);
    hc.nav.down(1, 2, 0, { shift: true });
    hc.nav.move(11, 2);
    expect(c.down.mock.results.map((r) => r.value)).toEqual([false]);
    expect(hc.nav.state).toEqual({ kind: 'orbit', orbit: orbitPan(ORBIT, 10, 0, orbitPanMetersPerPx(ORBIT, 200)) });
  });
});

describe('UT-W605 cloud-navigator.ts の動きと種類の分岐', () => {
  it('古い世代のフレーム・動きの置き換え・active 偽・pan の分かれ', () => {
    // clear の前に予約した動きのフレームは状態を変えない。
    const a = orbitHarness();
    a.nav.set(FP);
    a.nav.setOrbit(ORBIT, true);
    a.nav.clear();
    a.tick(250);
    expect(a.nav.camera).toBeNull();
    // 動きの間の setOrbit(…, true) は前の動きを捨てて行き先を置き、そこから動かす(前の動きのフレームは効かない)。
    const b = orbitHarness();
    b.nav.set(FP);
    b.nav.setOrbit(ORBIT, true);
    b.tick(0);
    b.tick(250);
    const other: OrbitState = { ...ORBIT, target: [0, 50, 0] };
    b.nav.setOrbit(other, true);
    expectCam(b.nav.camera, orbitToCamera(ORBIT));
    b.tick(500);
    expectCam(b.nav.camera, interpolateCamera(orbitToCamera(ORBIT), orbitToCamera(other), 0.5));
    b.tick(750);
    expectCam(b.nav.camera, orbitToCamera(other));
    // active 偽では押下とホイールで何もしない。
    let active = true;
    const c = orbitHarness({ active: () => active });
    c.nav.setOrbit(ORBIT, false);
    active = false;
    c.nav.down(0, 0, 0, {});
    c.nav.move(100, 0);
    c.nav.wheel(0, 0, 100);
    expect(c.nav.state).toEqual({ kind: 'orbit', orbit: ORBIT });
    // 同じ右ドラッグが、一人称では位置を、オービットでは注視点を動かす。
    const d = orbitHarness();
    d.nav.set(FP);
    d.nav.down(0, 0, 2, {});
    d.nav.move(10, 0);
    expect(d.nav.state?.kind).toBe('firstPerson');
    expect(d.nav.camera!.position).not.toEqual(FP.position);
    d.nav.up();
    d.nav.setOrbit(ORBIT, false);
    d.nav.down(0, 0, 2, {});
    d.nav.move(10, 0);
    expect(d.nav.state).toEqual({ kind: 'orbit', orbit: orbitPan(ORBIT, 10, 0, orbitPanMetersPerPx(ORBIT, 200)) });
  });
});

/** 実物の口から型を取った偽の持ち手(詳細設計 §13.9.2)。 */
function fakeClaim(o: { down?: boolean; key?: boolean; delay?: number } = {}) {
  return {
    // 実物の計測と同じく、左ボタンで修飾キーの無い押下だけを取る。
    down: vi.fn<PointerClaim['down']>((_x, _y, _time, press) => (o.down ?? false) && isPlainLeft(press)),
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
      expect(claim.click.mock.calls, String(dx)).toEqual(clicks === 1 ? [[10 + dx, 10, 700, { button: 0, shift: false, ctrl: false, alt: false, pointerId: 1 }]] : []);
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
      // 右と Shift + 左も押下の中身を付けて問い(3D モデルのメニューが使う)、計測の持ち手は取らずに click でも中身を見て点を置かない。
      expect(claim.down.mock.results.map((r) => r.value)).toEqual([false]);
      expect(claim.click.mock.calls.map((c) => [c[3].button, c[3].shift])).toEqual([[props.button, props.shiftKey === true]]);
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
    expect(d.down.mock.calls.map((c) => c[3].ctrl)).toEqual([true]);
    expect(d.down.mock.results.map((r) => r.value)).toEqual([false]);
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
    orbitMaxDistance: () => 1000,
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

describe('UT-5710 CloudNavigator.flyTo は pitchMax を持つオービットの間は行き先の視点を通るオービットへ動かし、持たないオービットでは注視点を行き先へ動かす', () => {
  const ORBIT: OrbitState = { target: [0, 0, 0], distance: 10, yaw: 30, pitch: -20, fov: 60 };
  const TO: CloudCamera = { position: [5, 6, 7], yaw: 80, pitch: -30, fov: 60 };
  it('a. pitchMax あり', () => {
    const h = poiHarness();
    h.nav.setOrbit({ ...ORBIT, pitchMax: 89.9 }, false);
    h.nav.flyTo(TO);
    for (const t of [0, 250, 600]) h.tick(t);
    const c = h.nav.camera!;
    c.position.forEach((v, i) => expect(v).toBeCloseTo(TO.position[i]!, 6));
    expect(c.yaw).toBeCloseTo(80, 6);
    expect(c.pitch).toBeCloseTo(-30, 6);
    const s = h.nav.state;
    expect(s?.kind).toBe('orbit');
    expect(s?.kind === 'orbit' ? [s.orbit.distance, s.orbit.pitchMax] : null).toEqual([10, 89.9]);
  });
  it('b. pitchMax なし: 注視点を行き先の位置へ動かし、距離・方位・仰角・画角は保つ', () => {
    const h = poiHarness();
    h.nav.setOrbit(ORBIT, false);
    h.nav.flyTo(TO);
    for (const t of [0, 250, 600]) h.tick(t);
    const s = h.nav.state;
    expect(s?.kind).toBe('orbit');
    if (s?.kind !== 'orbit') return;
    s.orbit.target.forEach((v, i) => expect(v).toBeCloseTo(TO.position[i]!, 6));
    expect([s.orbit.distance, s.orbit.yaw, s.orbit.pitch, s.orbit.fov, s.orbit.pitchMax]).toEqual([10, 30, -20, 60, undefined]);
  });
});

// ---- ビューの固定(詳細設計 §60.3。単体試験仕様 test-unit/view-lock.yml) ----

const TOP: CloudCamera = { position: [0, 0, 10], yaw: 0, pitch: -89.9, fov: 60 };

describe('UT-6704 トップの固定の間は左・右・Shift + 左のドラッグが水平の平行移動で向きを変えず慣性も無く、ホイールは透視で鉛直・平行投影で縮尺、移動のキーは受けない', () => {
  it('a. ドラッグ', () => {
    const h = harness();
    h.nav.set(TOP);
    h.nav.setViewLock('top');
    expect(h.nav.viewLock).toBe('top');
    for (const [button, shift] of [[0, false], [0, true], [2, false]] as const) {
      h.nav.set(TOP);
      h.nav.down(500, 250, button, { shift });
      h.nav.move(560, 250);
      h.nav.move(600, 290);
      h.nav.up(600, 290);
      const c = h.nav.camera!;
      expect([c.yaw, c.pitch, c.position[2]]).toEqual([0, -89.9, 10]);
      expect(Math.hypot(c.position[0], c.position[1])).toBeGreaterThan(0);
    }
    // 慣性は起きない(左の見回しが無い): 離した後のフレームで視点が動かない。
    const after = h.nav.camera;
    h.tick(100);
    expect(h.nav.camera).toEqual(after);
  });
  it('b. ホイール(透視・平行投影) c. キー', () => {
    const h = harness();
    h.nav.set(TOP);
    h.nav.setViewLock('top');
    h.nav.wheel(100, 100, -80);
    expect(h.nav.camera!.position).toEqual([0, 0, 8]);
    h.nav.setOrtho(true, 0.02);
    h.nav.wheel(100, 100, -100);
    const c = h.nav.camera!;
    expect(c.orthoMpp).toBeCloseTo(0.02 * 1.1 ** -2.5, 12);
    expect(c.position[2]).toBe(8);
    expect([c.yaw, c.pitch]).toEqual([0, -89.9]);
    expect(h.nav.firstPersonOrthoMpp).toBeCloseTo(0.02 * 1.1 ** -2.5, 12);
    h.nav.setOrtho(false);
    h.nav.set(TOP);
    h.tick(0);
    for (const code of ['KeyW', 'KeyE']) {
      const prevent = vi.fn();
      expect(h.nav.keydown(key(code, null, { preventDefault: prevent })), code).toBe(false);
      expect(prevent).not.toHaveBeenCalled();
    }
    h.tick(1000 / 60);
    expect(h.nav.camera!.position).toEqual([0, 0, 10]);
  });
});

describe('UT-6705 サイドの固定の間は左ドラッグが方位だけを回し、平行移動と縦の動きは受けず、ホイールは距離、移動のキーは受けない。トップの flyTo は向きと高さを保って水平だけ。clear で none', () => {
  it('a. ドラッグ b. ホイール c. キー', () => {
    const h = harness();
    const o: OrbitState = { target: [1, 2, 3], distance: 10, yaw: 30, pitch: 0, fov: 60 };
    h.nav.setOrbit(o, false);
    h.nav.setViewLock('side');
    h.nav.down(500, 250, 0, {});
    h.nav.move(600, 400);
    h.nav.up(600, 400);
    const s = h.nav.state;
    expect(s?.kind).toBe('orbit');
    if (s?.kind !== 'orbit') return;
    expect(s.orbit.pitch).toBe(0);
    expect(s.orbit.target).toEqual([1, 2, 3]);
    expect(s.orbit.yaw).not.toBe(30);
    const turned = s.orbit;
    for (const [button, shift] of [[0, true], [2, false]] as const) {
      h.nav.down(500, 250, button, { shift });
      h.nav.move(600, 300);
      h.nav.up(600, 300);
      expect(h.nav.state).toEqual({ kind: 'orbit', orbit: turned });
    }
    h.nav.wheel(500, 250, -100);
    const w = h.nav.state;
    expect(w?.kind === 'orbit' ? w.orbit.distance : null).toBeCloseTo(9, 9);
    const before = h.nav.camera;
    expect(h.nav.keydown(key('KeyW'))).toBe(false);
    h.tick(1000);
    expect(h.nav.camera).toBe(before);
  });
  it('d. トップの flyTo e. clear', () => {
    const h = harness();
    h.nav.set(TOP);
    h.nav.setViewLock('top');
    h.nav.flyTo({ position: [5, 6, 1], yaw: 90, pitch: 0, fov: 60 });
    h.tick(10_000);
    expect(h.nav.camera).toEqual({ position: [5, 6, 10], yaw: 0, pitch: -89.9, fov: 60 });
    expect(h.nav.viewLock).toBe('top');
    h.nav.clear();
    expect(h.nav.viewLock).toBe('none');
  });
});

describe('UT-8610 4 つの固定の間は移動のキー W・A・S・D・Q・E の keydown が偽で preventDefault せず視点も動かず、入力欄のフォーカスの扱いは変わらず、解けば受ける', () => {
  const states: Record<Exclude<ViewLock, 'none'>, () => { kind: 'fp'; cam: CloudCamera } | { kind: 'orbit'; orbit: OrbitState }> = {
    top: () => ({ kind: 'fp', cam: TOP }),
    bottom: () => ({ kind: 'fp', cam: { position: [0, 0, -10], yaw: 0, pitch: 89.9, fov: 60 } }),
    side: () => ({ kind: 'orbit', orbit: { target: [1, 2, 3], distance: 10, yaw: 30, pitch: 0, fov: 60 } }),
    bird: () => ({ kind: 'orbit', orbit: { target: [1, 2, 3], distance: 10, yaw: 30, pitch: -45, fov: 60 } }),
  };
  it('a. 4 つの固定で W・A・S・D・Q・E と Shift + W', () => {
    for (const lock of ['top', 'bottom', 'side', 'bird'] as const) {
      const h = harness();
      const st = states[lock]();
      if (st.kind === 'fp') h.nav.set(st.cam);
      else h.nav.setOrbit(st.orbit, false);
      h.nav.setViewLock(lock);
      const cam = h.nav.camera;
      const state = h.nav.state;
      h.tick(0);
      for (const [code, shift] of [['KeyW', false], ['KeyA', false], ['KeyS', false], ['KeyD', false], ['KeyQ', false], ['KeyE', false], ['KeyW', true]] as const) {
        const prevent = vi.fn();
        expect(h.nav.keydown(key(code, null, { shiftKey: shift, preventDefault: prevent })), `${lock} ${code}`).toBe(false);
        expect(prevent, `${lock} ${code}`).not.toHaveBeenCalled();
      }
      for (let i = 1; i <= 10; i++) h.tick((i * 1000) / 60);
      expect(h.nav.camera, lock).toBe(cam);
      expect(h.nav.state, lock).toBe(state);
    }
  });
  it('b. side の入力欄 c. 固定なしの入力欄 d. 解いた後', () => {
    const input = { tagName: 'INPUT', type: 'text' };
    const h = harness();
    h.nav.set(CAM);
    h.nav.setViewLock('side');
    const p1 = vi.fn();
    expect(h.nav.keydown(key('KeyW', input, { preventDefault: p1 }))).toBe(false);
    expect(p1).not.toHaveBeenCalled();
    h.nav.setViewLock('none');
    const p2 = vi.fn();
    expect(h.nav.keydown(key('KeyW', input, { preventDefault: p2 }))).toBe(false);
    expect(p2).not.toHaveBeenCalled();
    h.nav.setViewLock('side');
    h.nav.setViewLock('none');
    h.tick(0);
    const p3 = vi.fn();
    expect(h.nav.keydown(key('KeyW', null, { preventDefault: p3 }))).toBe(true);
    expect(p3).toHaveBeenCalled();
    h.tick(1000 / 60);
    expect(h.nav.camera!.position[0]).toBeGreaterThan(0);
  });
});

describe('UT-8611 バードの固定の間は Alt の無い左ドラッグの横の動きだけが方位を回して仰角 −45° と注視点を保ち、Alt + 左・Shift + 左・Ctrl + 左・右は受けず、ホイールは仰角を保って距離か縮尺を替える', () => {
  const BIRD: OrbitState = { target: [1, 2, 3], distance: 10, yaw: 30, pitch: -45, fov: 60 };
  it('a. 左ドラッグ b. 受けないドラッグ', () => {
    const h = harness();
    h.nav.setOrbit(BIRD, false);
    h.nav.setViewLock('bird');
    h.nav.down(500, 250, 0, {});
    h.nav.move(600, 330);
    h.nav.up(600, 330);
    expect(h.nav.state).toEqual({ kind: 'orbit', orbit: lockRotate(BIRD, 100, 1000) });
    const turned = h.nav.state;
    h.tick(1000);
    expect(h.nav.state).toBe(turned);
    for (const [button, mods] of [[0, { alt: true }], [0, { shift: true }], [0, { ctrl: true }], [2, {}]] as const) {
      h.nav.down(500, 250, button, mods);
      h.nav.move(600, 330);
      h.nav.up(600, 330);
      expect(h.nav.state, JSON.stringify([button, mods])).toBe(turned);
    }
  });
  it('c. 透視のホイール d. 平行投影のホイール', () => {
    const h = harness();
    h.nav.setOrbit(BIRD, false);
    h.nav.setViewLock('bird');
    h.nav.wheel(500, 250, -100);
    const w = h.nav.state;
    expect(w?.kind).toBe('orbit');
    if (w?.kind !== 'orbit') return;
    expect(w.orbit.distance).toBeCloseTo(9, 9);
    expect([w.orbit.pitch, w.orbit.target]).toEqual([-45, [1, 2, 3]]);
    const o = harness();
    o.nav.setOrbit(BIRD, false);
    o.nav.setOrtho(true);
    o.nav.setViewLock('bird');
    o.nav.wheel(500, 250, -100);
    const z = o.nav.state;
    expect(z).toEqual({ kind: 'orbit', orbit: orthoOrbitWheel(BIRD, -100) });
    expect(z?.kind === 'orbit' ? [z.orbit.pitch, z.orbit.target] : null).toEqual([-45, [1, 2, 3]]);
  });
});

describe('UT-8612 飛ぶ操作の入口: サイド・バードで行き先が 1 mm を超えると固定を解いて lockReleased を 1 回呼んでから飛び、1 mm 以下は解かず動かず、トップ・ボトムは高さと向きを保つ水平のカメラ、固定なしはそのまま', () => {
  const ORBITS: Record<'side' | 'bird', OrbitState> = {
    side: { target: [1, 2, 3], distance: 10, yaw: 30, pitch: 0, fov: 60 },
    bird: { target: [1, 2, 3], distance: 10, yaw: 30, pitch: -45, fov: 60 },
  };
  const shifted = (cam: CloudCamera, d: readonly [number, number, number]): CloudCamera => ({ position: [cam.position[0] + d[0], cam.position[1] + d[1], cam.position[2] + d[2]], yaw: 90, pitch: 0, fov: 60 });
  it('a. side と bird で解いて飛ぶ', () => {
    for (const lock of ['side', 'bird'] as const) {
      const seen: ViewLock[] = [];
      const h = harness(undefined, () => seen.push(h.nav.viewLock));
      h.nav.setOrbit(ORBITS[lock], false);
      h.nav.setViewLock(lock);
      const target = shifted(h.nav.camera!, [5, 0, 0]);
      h.nav.flyTo(target);
      h.tick(10_000);
      expect(seen, lock).toEqual(['none']);
      expect(h.nav.viewLock).toBe('none');
      const free = harness();
      free.nav.setOrbit(ORBITS[lock], false);
      free.nav.flyTo(target);
      free.tick(10_000);
      expect(h.nav.camera, lock).toEqual(free.nav.camera);
    }
  });
  it('b. side で 1 mm と 1.1 mm', () => {
    let calls = 0;
    const h = harness(undefined, () => calls++);
    h.nav.setOrbit(ORBITS.side, false);
    h.nav.setViewLock('side');
    const cam = h.nav.camera!;
    h.nav.flyTo(shifted(cam, [0.001, 0, 0]));
    h.tick(10_000);
    expect(calls).toBe(0);
    expect(h.nav.viewLock).toBe('side');
    expect(h.nav.camera).toBe(cam);
    h.nav.flyTo(shifted(cam, [0.0011, 0, 0]));
    h.tick(20_000);
    expect(calls).toBe(1);
    expect(h.nav.viewLock).toBe('none');
    expect(h.nav.camera).not.toEqual(cam);
  });
  it('c. top の lockTransit d. 固定なしの lockTransit', () => {
    const h = harness();
    h.nav.set(TOP);
    h.nav.setViewLock('top');
    const target: CloudCamera = { position: [5, 6, 1], yaw: 90, pitch: 0, fov: 60 };
    expect(h.nav.lockTransit(target)).toEqual({ position: [5, 6, 10], yaw: 0, pitch: -89.9, fov: 60 });
    expect(h.nav.viewLock).toBe('top');
    h.nav.setViewLock('none');
    expect(h.nav.lockTransit(target)).toBe(target);
  });
});

describe('UT-7464 canvas の dblclick は持ち手の dblclick へ', () => {
  it('a〜c', () => {
    const dblclick = vi.fn<NonNullable<PointerClaim['dblclick']>>(() => true);
    const claim = { ...fakeClaim(), dblclick } satisfies PointerClaim;
    const h = harness(claim);
    const t = targets();
    const canvas = Object.assign(t.canvas, { getBoundingClientRect: () => ({ left: 10, top: 20 }) });
    h.nav.attach(canvas, t.win);
    h.nav.set(CAM);
    // a. canvas の左上からの px
    t.fire(canvas, 'dblclick', { clientX: 210, clientY: 120 });
    expect(dblclick).toHaveBeenCalledTimes(1);
    expect(dblclick).toHaveBeenCalledWith(200, 100);
    // b. 入力が止まっている間は呼ばない
    h.setActive(false);
    t.fire(canvas, 'dblclick', { clientX: 210, clientY: 120 });
    expect(dblclick).toHaveBeenCalledTimes(1);
    // c. dblclick を持たない持ち手でも例外を投げない
    const plain = harness(fakeClaim());
    const t2 = targets();
    plain.nav.attach(t2.canvas, t2.win);
    plain.nav.set(CAM);
    expect(() => t2.fire(t2.canvas, 'dblclick', { clientX: 1, clientY: 1 })).not.toThrow();
    expect(plain.nav.dblclick(1, 1)).toBe(false);
  });
});
