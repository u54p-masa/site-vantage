// renderer/view/cloud-navigator.ts(詳細設計 §4.32.1・§4.32.2・§5.30・§5.32。test-unit/app-cloud-camera.yml の UT-781・UT-790・UT-794・UT-W261〜UT-W263)。
// CloudNavigator は ViewEngine の描く時機・時計・押した点の取り方を偽物にして直接作り、フレームは試験が時刻を進めて onBeforeRender の関数を呼ぶ。
// 移動の動きの途中の地点の移動・bundle を閉じる・表示の切り替え(UT-W262)は ViewController ごと作る(view-harness.ts)。
import { describe, expect, it } from 'vitest';
import type { Vec3 } from '../../../src/shared/pano-geometry.ts';
import { CloudSettings } from '../../../src/renderer/services/cloud-settings.service.ts';
import { firstPersonCamera, type CloudCamera } from '../../../src/renderer/view/cloud-camera.ts';
import type { ArrowKey } from '../../../src/renderer/view/cloud-gesture.ts';
import { CloudNavigator, type CloudNavigatorDeps, type NavKeyEvent } from '../../../src/renderer/view/cloud-navigator.ts';
import { ViewCameras } from '../../../src/renderer/view/view-engine.ts';
import { controllerHarness, pano, summaryOf } from './view-harness.ts';

const near = (a: number, b: number, eps = 1e-6): void => expect(Math.abs(a - b)).toBeLessThanOrEqual(eps);
const nearV = (a: Vec3, b: Vec3, eps = 1e-6): void => a.forEach((v, i) => near(v, b[i]!, eps));

function world(options: { readonly start?: CloudCamera; readonly pick?: Vec3 | null; readonly width?: number; readonly height?: number } = {}) {
  let now = 0;
  const frames = new Set<(now: number) => boolean>();
  const picks: [number, number][] = [];
  const arrows: ArrowKey[] = [];
  const settings = new CloudSettings();
  let active = true;
  let row = false;
  const deps: CloudNavigatorDeps = {
    frames: { onBeforeRender: (fn) => (frames.add(fn), () => frames.delete(fn)), requestRender: () => undefined },
    cameras: new ViewCameras(),
    size: () => ({ width: options.width ?? 300, height: options.height ?? 200 }),
    now: () => now,
    pickPoint: (x, y) => {
      picks.push([x, y]);
      return options.pick ?? null;
    },
    settings,
    active: () => active,
    orbitRowOpen: () => row,
    arrow: (code) => void arrows.push(code),
    changed: () => undefined,
  };
  const nav = new CloudNavigator(deps);
  nav.set(options.start ?? { ...firstPersonCamera([0, 0, 0], 0, 0, 90) });
  return {
    nav,
    settings,
    picks,
    arrows,
    get cam() {
      return nav.camera!;
    },
    at(t: number) {
      now = t;
    },
    /** 時刻 t のフレーム。onBeforeRender の関数の戻り値を返す(偽を返したものは外す)。 */
    frame(t: number): boolean[] {
      now = t;
      const out: boolean[] = [];
      for (const fn of [...frames]) {
        const r = fn(t);
        out.push(r);
        if (!r) frames.delete(fn);
      }
      return out;
    },
    get frames() {
      return frames.size;
    },
    setActive(v: boolean) {
      active = v;
    },
    setRow(v: boolean) {
      row = v;
    },
  };
}

function key(code: string, mods: Partial<Pick<KeyboardEvent, 'shiftKey' | 'altKey' | 'ctrlKey' | 'metaKey'>> = {}): NavKeyEvent & { prevented: boolean } {
  const e = {
    code,
    shiftKey: false,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    target: null,
    prevented: false,
    preventDefault() {
      e.prevented = true;
    },
    ...mods,
  };
  return e;
}

describe('UT-781 ドラッグの始めの閾値は右・中 3 px、多角形の道具の行き先の左 5 px、ほか 0 で、達するまでは状態を変えず、達したら押した位置から測った量で始める', () => {
  it('UT-781 2. b 右の 2.9 px → 3 px', () => {
    const w = world();
    w.nav.down(100, 100, 2, {}, 'look');
    w.nav.move(102.9, 100);
    expect(w.cam.position).toEqual([0, 0, 0]);
    w.nav.move(103, 100);
    nearV(w.cam.position, [0, 0.03, 0]);
  });

  it('UT-781 3. c 2.9 px で離すと状態が変わらない(contextmenu の既定の動作は止める)', () => {
    const w = world();
    const before = w.cam;
    w.nav.down(100, 100, 2, {}, 'look');
    w.nav.move(102.9, 100);
    w.nav.up(102.9, 100);
    expect(w.cam).toBe(before);
    const canvas = new EventTarget() as EventTarget & { getBoundingClientRect(): DOMRect };
    canvas.getBoundingClientRect = () => ({ left: 0, top: 0 }) as DOMRect;
    const off = w.nav.attach(canvas, new EventTarget() as unknown as Window);
    const menu = new Event('contextmenu', { cancelable: true });
    canvas.dispatchEvent(menu);
    expect(menu.defaultPrevented).toBe(true);
    off();
  });

  it('UT-781 4. d 多角形の行き先の左は 5 px で見回し・e 選ぶ道具の 0.5 px は向きが変わる', () => {
    const d = world();
    d.nav.down(100, 100, 0, {}, 'polygon');
    d.nav.move(104.9, 100);
    expect(d.cam.yaw).toBe(0);
    d.nav.move(105, 100);
    near(d.cam.yaw, (5 / 300) * 100);
    const e = world();
    e.nav.down(100, 100, 0, {}, 'select');
    e.nav.move(100.5, 100);
    expect(e.cam.yaw).not.toBe(0);
  });
});

describe('UT-790 Alt + ホイールは固定の点の大きさを 1 回で 1 px ずつ 1〜5 px の間で変え、アダプティブでは何もしない', () => {
  const wheel = (w: ReturnType<typeof world>, deltaY: number): void => w.nav.wheel(150, 100, { deltaX: 0, deltaY, shiftKey: false, altKey: true });
  it('UT-790 1〜3', () => {
    const run = (size: number, deltaY: number): number => {
      const w = world();
      // 点の大きさの既定はアダプティブなので、固定に替えてから回す。
      w.settings.setSizeMode('fixed');
      w.settings.setPointSize(size);
      const before = w.cam;
      wheel(w, deltaY);
      expect(w.cam).toBe(before);
      return w.settings.pointSize();
    };
    // 決定(1): 上へ回す(deltaY < 0)と大きく、下へ回すと小さく。
    expect([run(2, -100), run(5, -100), run(1, 100)]).toEqual([3, 5, 1]);
    const d = world();
    d.settings.setSizeMode('adaptive');
    d.settings.setPointSize(3);
    wheel(d, -100);
    wheel(d, 100);
    expect([d.settings.sizeMode(), d.settings.pointSize()]).toEqual(['adaptive', 3]);
  });
});

describe('UT-794 慣性は左の見回しを最後の動きから 100 ms 以内に離したときだけ付き、750 ms で止まる', () => {
  const drag = (w: ReturnType<typeof world>, button: number, release: number, mods = {}): void => {
    w.at(0);
    w.nav.down(100, 100, button, mods, 'look');
    w.nav.move(110, 100);
    w.at(16);
    w.nav.move(120, 100);
    w.at(release);
    w.nav.up(120, 100);
  };
  it('UT-794 1. a 116 ms で離すと慣性が付き、750 ms を過ぎたフレームで偽を返す', () => {
    const w = world();
    drag(w, 0, 116);
    const yaws: number[] = [w.cam.yaw];
    for (let t = 132; t <= 116 + 750; t += 16) {
      expect(w.frame(t)).toEqual([true]);
      yaws.push(w.cam.yaw);
    }
    for (let i = 1; i < yaws.length; i++) expect(yaws[i]!).toBeGreaterThan(yaws[i - 1]!);
    expect(w.frame(116 + 760)).toEqual([false]);
    const last = w.cam.yaw;
    expect(w.frame(2000)).toEqual([]);
    expect(w.cam.yaw).toBe(last);
  });

  it('UT-794 2. b 117 ms・c 右・中・Ctrl + 左・オービットのカメラの左は付かない', () => {
    const cases: ReturnType<typeof world>[] = [];
    const b = world();
    drag(b, 0, 117);
    cases.push(b);
    for (const button of [2, 1]) {
      const w = world({ pick: [10, 0, 0] });
      drag(w, button, 116);
      cases.push(w);
    }
    const ctrl = world({ pick: [10, 0, 0] });
    drag(ctrl, 0, 116, { ctrl: true });
    cases.push(ctrl);
    const orbitCam = world({ start: { ...firstPersonCamera([-10, 0, 0], 0, 0, 90), control: 'orbit', target: [0, 0, 0] } });
    drag(orbitCam, 0, 116);
    cases.push(orbitCam);
    for (const w of cases) {
      const before = w.cam;
      expect(w.frames).toBe(0);
      w.frame(200);
      expect(w.cam).toBe(before);
    }
  });

  it('UT-794 3. d pitch 89.9 からの慣性は 89.99 を超えない', () => {
    const w = world({ start: firstPersonCamera([0, 0, 0], 0, 89.9, 90) });
    w.at(0);
    w.nav.down(100, 100, 0, {}, 'look');
    w.nav.move(100, 101);
    w.at(16);
    w.nav.move(100, 102);
    w.at(50);
    w.nav.up(100, 102);
    for (let t = 66; t < 900; t += 16) {
      w.frame(t);
      expect(w.cam.pitch).toBeLessThanOrEqual(89.99);
    }
  });
});

describe('UT-W261 CloudNavigator は押した点を押した時に 1 回だけ取り、新しい押下・ホイール・移動のキーの押下で慣性と移動の動きを止める', () => {
  it('UT-W261 1. a Shift + 左で 10 回動かしても押した点の取り方は 1 回', () => {
    const w = world({ pick: [10, 3, 0] });
    w.nav.down(100, 100, 0, { shift: true }, 'look');
    for (let i = 1; i <= 10; i++) w.nav.move(100 + i, 100);
    expect(w.picks).toEqual([[100, 100]]);
  });

  const inertia = (): ReturnType<typeof world> => {
    const w = world();
    w.at(0);
    w.nav.down(100, 100, 0, {}, 'look');
    w.nav.move(110, 100);
    w.at(16);
    w.nav.move(120, 100);
    w.at(20);
    w.nav.up(120, 100);
    w.frame(36);
    return w;
  };
  const stops: [string, (w: ReturnType<typeof world>) => void][] = [
    ['押下', (w) => w.nav.down(0, 0, 0, {}, 'look')],
    ['ホイール', (w) => w.nav.wheel(150, 100, { deltaX: 0, deltaY: 0, shiftKey: false, altKey: false })],
    ['KeyW', (w) => void w.nav.keydown(key('KeyW'))],
  ];

  it('UT-W261 2. b 慣性の途中', () => {
    for (const [, stop] of stops) {
      const w = inertia();
      stop(w);
      const yaw = w.cam.yaw;
      w.frame(52);
      w.frame(68);
      expect(w.cam.yaw).toBe(yaw);
    }
  });

  it('UT-W261 2. c 移動の動きの途中', () => {
    for (const [, stop] of stops) {
      const w = world();
      w.at(0);
      w.nav.flyToPoint([10, 0, 0]);
      w.frame(250);
      stop(w);
      const x = w.cam.position[0];
      expect(w.nav.flying).toBe(false);
      w.nav.keyup({ code: 'KeyW', shiftKey: false });
      w.frame(260);
      w.frame(400);
      w.frame(600);
      near(w.cam.position[0], x, 1e-9);
    }
  });
});

describe('UT-W261 の残りの枝(状態が無い・点群表示でない・押した点のオービット・Shift と Alt のないホイール・聞き手)', () => {
  it('状態が無い・点群表示でないときは何もしない', () => {
    const empty = new CloudNavigator({
      frames: { onBeforeRender: () => () => undefined, requestRender: () => undefined },
      cameras: new ViewCameras(),
      size: () => ({ width: 300, height: 200 }),
      now: () => 0,
      pickPoint: () => null,
      settings: new CloudSettings(),
      active: () => true,
      orbitRowOpen: () => false,
      arrow: () => undefined,
      changed: () => undefined,
    });
    empty.down(0, 0, 0, {}, 'look');
    empty.move(10, 0);
    empty.up(10, 0);
    empty.wheel(0, 0, { deltaX: 0, deltaY: 100, shiftKey: false, altKey: false });
    empty.flyTo(firstPersonCamera([1, 1, 1], 0, 0, 75));
    empty.flyToPoint([1, 1, 1]);
    expect(empty.camera).toBeNull();
    expect(empty.keydown(key('KeyW'))).toBe(false);
    const w = world();
    w.setActive(false);
    const before = w.cam;
    w.nav.down(0, 0, 0, {}, 'look');
    w.nav.move(10, 0);
    w.nav.wheel(0, 0, { deltaX: 0, deltaY: 100, shiftKey: false, altKey: false });
    expect(w.cam).toBe(before);
  });

  it('押した点のオービット(UT-787 b・c・d を CloudNavigator で)', () => {
    const fp = world({ start: firstPersonCamera([0, 0, 0], 90, 0, 90), width: 1000 });
    fp.nav.down(0, 0, 1, {}, 'look');
    fp.nav.move(180, 0);
    expect(fp.cam.yaw).toBe(90);
    const orbitStart = { ...firstPersonCamera([0, 0, 0], 90, 0, 90), control: 'orbit' as const, target: [0, 20, 0] as Vec3 };
    const none = world({ start: orbitStart, width: 1000 });
    none.nav.down(0, 0, 0, { ctrl: true }, 'look');
    none.nav.move(180, 0);
    nearV(none.cam.position, [-20, 20, 0]);
    const hit = world({ start: orbitStart, width: 1000, pick: [1, 10, 0] });
    hit.nav.down(0, 0, 1, {}, 'look');
    hit.nav.move(180, 0);
    nearV(hit.cam.position, [-9, 11, 0]);
    nearV(hit.cam.target, [1, 11, 0]);
  });

  it('ホイール: Shift は FOV、一人称は光線に沿って、オルソはカーソルの指す所を残す、聞き手は点群表示でだけ受ける', () => {
    const w = world();
    w.nav.wheel(150, 100, { deltaX: 0, deltaY: 100, shiftKey: true, altKey: false });
    expect(w.cam.fov).toBe(95);
    w.nav.wheel(150, 100, { deltaX: 0, deltaY: -80, shiftKey: false, altKey: false });
    nearV(w.cam.position, [1, 0, 0]);
    const o = world({ start: { ...firstPersonCamera([-10, 0, 0], 0, 0, 90), control: 'orbit', target: [0, 0, 0], projection: 'ortho', orthoHeight: 10 }, width: 500, height: 500 });
    o.nav.wheel(350, 250, { deltaX: 0, deltaY: -100, shiftKey: false, altKey: false });
    nearV(o.cam.target, [0, -0.2, 0]);
    const canvas = new EventTarget() as EventTarget & { getBoundingClientRect(): DOMRect };
    canvas.getBoundingClientRect = () => ({ left: 0, top: 0 }) as DOMRect;
    const win = new EventTarget();
    const off = w.nav.attach(canvas, win as unknown as Window);
    const wheel = Object.assign(new Event('wheel', { cancelable: true }), { clientX: 150, clientY: 100, deltaX: 0, deltaY: -80, shiftKey: false, altKey: false });
    canvas.dispatchEvent(wheel);
    expect(wheel.defaultPrevented).toBe(true);
    nearV(w.cam.position, [2, 0, 0]);
    w.setActive(false);
    const idle = Object.assign(new Event('wheel', { cancelable: true }), { clientX: 150, clientY: 100, deltaX: 0, deltaY: -80, shiftKey: false, altKey: false });
    canvas.dispatchEvent(idle);
    expect(idle.defaultPrevented).toBe(false);
    w.setActive(true);
    win.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { code: 'KeyW', shiftKey: false, altKey: false, ctrlKey: false, metaKey: false }));
    expect(w.nav.pressedKeys.has('KeyW')).toBe(true);
    win.dispatchEvent(Object.assign(new Event('keyup'), { code: 'KeyW', shiftKey: false }));
    win.dispatchEvent(new Event('blur'));
    expect(w.nav.pressedKeys.size).toBe(0);
    off();
  });

  it('入力欄にフォーカスがあると移動のキーを受けない', () => {
    const w = world();
    const e = { ...key('KeyW'), target: { tagName: 'INPUT', type: 'text' } };
    expect(w.nav.keydown(e)).toBe(false);
    expect(w.nav.keydown({ ...key('KeyW'), target: { tagName: 'INPUT', type: 'range', isContentEditable: false } })).toBe(false);
    w.setRow(true);
    expect(w.nav.keydown(key('KeyW'))).toBe(false);
    expect(w.nav.keydown(key('KeyX'))).toBe(false);
  });
});

describe('UT-W262 移動の動きは途中の移動を今の位置から動かし直し、途中の操作で止めて移動先を残し、途中の矢印キーを捨て、bundle を閉じる・表示を切り替えると次のフレームで止まる', () => {
  const P = pano('P', [10, 0, 1.6]);
  const Q = pano('Q', [10, 10, 1.6]);
  const start = () => {
    const h = controllerHarness({ summary: summaryOf([P, Q]) });
    h.enterCloud({ position: [0, 0, 1.5], yaw: 30, pitch: -10 });
    h.frame(0);
    h.controller.moveTo('P');
    h.frame(250);
    nearV(h.camera().position, [5, 0, 1.55]);
    return h;
  };

  it('UT-W262 1. a 途中の地点の移動は今の位置から 0.5 秒で動かし直す', () => {
    const h = start();
    h.controller.moveTo('Q');
    h.frame(500);
    nearV(h.camera().position, [7.5, 5, 1.575]);
    h.frame(750);
    nearV(h.camera().position, [10, 10, 1.6]);
    h.dispose();
  });

  it('UT-W262 2. b 左ドラッグを始めるとその場で止め、今の地点は P のまま', () => {
    const h = start();
    h.pointer('pointerdown', 100, 100, 0);
    h.frame(300);
    h.frame(800);
    nearV(h.camera().position, [5, 0, 1.55]);
    expect([h.nav.current(), h.nav.lastPano()]).toEqual(['P', 'P']);
    h.pointer('pointerup', 100, 100, 0);
    h.dispose();
  });

  it('UT-W262 3. c 途中の矢印キーは arrowNeighbor を呼ばず、f 終えてからは呼ぶ', () => {
    const h = start();
    // 途中の (5, 0) から yaw 30 の前(±45°)には Q(方位 63°)があるが、押しっぱなしの繰り返しを含めて捨てる。
    for (let i = 0; i < 4; i++) h.key('keydown', 'ArrowUp');
    expect(h.nav.current()).toBe('P');
    h.frame(500);
    h.frame(520);
    expect(h.controller.navigator.flying).toBe(false);
    // 着いた P から yaw 30 の左(120°)に Q(方位 90°)がある。
    h.key('keydown', 'ArrowLeft');
    expect(h.nav.current()).toBe('Q');
    h.dispose();
  });

  it('UT-W262 4. d bundle を閉じる・e パノラマ表示へ切り替えると次のフレームで偽を返す', () => {
    for (const end of ['close', 'pano'] as const) {
      const h = start();
      const before = h.camera();
      if (end === 'close') h.controller.setSummary(null);
      else h.controller.setMode('pano');
      h.frame(300);
      expect(h.activeFrames).toBe(0);
      if (end === 'pano') expect(h.camera()).toBe(before);
      h.dispose();
    }
  });
});

describe('UT-W263 移動のキーは KeyboardEvent.code で受け、keyup で外し、blur で空にし、押している間だけ onBeforeRender が真で、受けたキーだけ既定の動作を止める', () => {
  it('UT-W263 1. a・b', () => {
    const w = world();
    w.at(0);
    const e = key('KeyW');
    w.nav.keydown({ ...e, preventDefault: e.preventDefault });
    expect(w.frame(16)).toEqual([true]);
    expect(w.cam.position[0]).toBeGreaterThan(0);
    w.nav.keyup({ code: 'KeyW', shiftKey: false });
    const x = w.cam.position[0];
    expect(w.frame(32)).toEqual([false]);
    expect(w.cam.position[0]).toBe(x);
  });

  it('UT-W263 2. c blur で空にする', () => {
    const w = world();
    w.nav.keydown(key('KeyW'));
    w.nav.keydown(key('KeyD'));
    expect([...w.nav.pressedKeys]).toEqual(['KeyW', 'KeyD']);
    w.nav.blur();
    expect(w.nav.pressedKeys.size).toBe(0);
    const p = w.cam.position;
    w.frame(16);
    expect(w.cam.position).toBe(p);
  });

  it('UT-W263 3. d 受ける条件だけ preventDefault', () => {
    const w = world();
    const ok = key('ArrowUp');
    expect(w.nav.keydown(ok)).toBe(true);
    const ctrl = key('ArrowUp', { ctrlKey: true });
    expect(w.nav.keydown(ctrl)).toBe(false);
    expect([ok.prevented, ctrl.prevented]).toEqual([true, false]);
    expect(w.arrows).toEqual(['ArrowUp']);
    // key が別の文字でも code で受ける(配列によらない)。
    const typed = { ...key('KeyW'), key: 'z' } as NavKeyEvent & { prevented: boolean };
    expect(w.nav.keydown(typed)).toBe(true);
  });
});
