// 点群表示のカメラ(詳細設計 §1.5)。CloudCamera を 1 つ持ち、視点の操作を受けて状態を進め、変わるたびに three のカメラへ写して changed を呼ぶ。
// 量の計算はすべて cloud-camera.ts の純関数で、ここは時刻と DOM の配線だけを持つ。ポインタとホイールは canvas に直接付け、キーは window に付ける。
import type { PerspectiveCamera } from 'three';
import {
  INERTIA_MS,
  INERTIA_RELEASE_MS,
  MOVE_KEY_MAX_DT,
  inertiaAmount,
  isMoveKey,
  look,
  moveByKeys,
  pan,
  panMetersPerPx,
  screenRayDir,
  turn,
  upAxis,
  viewDirection,
  wheelMove,
  type CloudCamera,
} from './cloud-camera.ts';
import { dragKind, dragStartPx, focusKind, keyAccepted, type DragKind, type DragModifiers } from './cloud-gesture.ts';
import type { ViewEngine } from './view-engine.ts';

export interface CloudNavigatorDeps {
  readonly frames: Pick<ViewEngine, 'onBeforeRender' | 'requestRender'>;
  readonly camera: PerspectiveCamera;
  /** 描く面の大きさ(px)。 */
  size(): { readonly width: number; readonly height: number };
  now(): number;
  /** 点群を表示しているか(ポインタ・ホイール・キーを受けるか)。 */
  active(): boolean;
  /** 平行移動の奥行き(m)。分からなければ null。 */
  panDepth(): number | null;
  /** ホイールとキーの移動の倍率(既定の量に掛ける)。 */
  moveSpeed(): number;
  /** 状態が変わった(カメラへは写した後)。byUser は利用者の操作か。 */
  changed(cam: CloudCamera, byUser: boolean): void;
  /** ポインタとキーを先に取る持ち手(計測。詳細設計 §13.9.2)。 */
  readonly pointerClaim?: PointerClaim;
}

/** ポインタとキーを先に取る口(詳細設計 §13.9.2)。座標は描く面の左上からの CSS の px。 */
export interface PointerClaim {
  /** 左ボタンで修飾キーの無い押下。真なら以後の移動・離す・取り消しをこちらへ渡し、見回しを始めない。 */
  down(x: number, y: number): boolean;
  move(x: number, y: number): void;
  /** time は離した時刻(動かさずに離したとき、持ち手が点を置くのに使う)。 */
  up(x: number, y: number, time: number): void;
  cancel(): void;
  /** 押していない間の移動。canvas を出たら null。 */
  hover(x: number | null, y: number | null): void;
  /** 左の押下から離すまでの動きが 3 px 以内だった。 */
  click(x: number, y: number, time: number): void;
  /** Enter・Backspace・Escape・Delete。真なら既定の動作を止める。 */
  key(code: string): boolean;
  /** この量(px)を動くまで左の見回しを始めない。 */
  lookDelayPx(): number;
}

/** クリックとみなす押下から離すまでの動き(px)。 */
export const CLICK_MOVE_PX = 3;
/** 持ち手へ先に渡すキー。 */
export const CLAIM_KEYS: readonly string[] = ['Enter', 'Backspace', 'Escape', 'Delete'];

/** キーの知らせの要るところだけ(KeyboardEvent から)。 */
export type NavKeyEvent = Pick<KeyboardEvent, 'code' | 'shiftKey' | 'altKey' | 'ctrlKey' | 'metaKey' | 'preventDefault'> & {
  readonly target: unknown;
};

interface Drag {
  readonly kind: DragKind;
  readonly button: number;
  readonly start: CloudCamera;
  readonly x: number;
  readonly y: number;
  readonly threshold: number;
  /** 真なら閾値ちょうどでは始めない(持ち手の lookDelayPx。3 px では向きを変えない)。 */
  readonly strict: boolean;
  readonly mPerPx: number;
  started: boolean;
  lastTime: number;
  lastYaw: number;
  lastPitch: number;
  vYaw: number;
  vPitch: number;
}

/** three のカメラへ写す。 */
export function writeCloudCamera(cam: CloudCamera, camera: PerspectiveCamera): void {
  const d = viewDirection(cam);
  const up = upAxis(cam.yaw, cam.pitch);
  camera.position.set(cam.position[0], cam.position[1], cam.position[2]);
  camera.up.set(up[0], up[1], up[2]);
  camera.lookAt(cam.position[0] + d[0], cam.position[1] + d[1], cam.position[2] + d[2]);
  camera.up.set(0, 0, 1);
  camera.fov = cam.fov;
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
}

export class CloudNavigator {
  readonly #deps: CloudNavigatorDeps;
  #cam: CloudCamera | null = null;
  #drag: Drag | null = null;
  /** 慣性の印。止めたら null にし、古い印のフレームは偽を返す。 */
  #motion: object | null = null;
  #generation = 0;
  readonly #keys = new Set<string>();
  #fast = false;
  #keysRunning = false;
  #lastKeyTime = 0;
  /** 持ち手が取った押下の間は真。 */
  #claimed = false;
  /** クリックの判定に使う左の押下(動いた最大の量を持つ)。 */
  #press: { x: number; y: number; moved: number } | null = null;

  constructor(deps: CloudNavigatorDeps) {
    this.#deps = deps;
  }

  get camera(): CloudCamera | null {
    return this.#cam;
  }

  /** 視点を動かしている(ドラッグ・慣性・移動のキー)間は真(詳細設計 §13.5.4)。 */
  get moving(): boolean {
    return (this.#drag?.started ?? false) || this.#motion !== null || this.#keysRunning;
  }

  /** 押しているキー(試験で確かめる)。 */
  get pressedKeys(): ReadonlySet<string> {
    return this.#keys;
  }

  /** 状態を置き換える(動きを止める。利用者の操作として数えない)。 */
  set(cam: CloudCamera): void {
    this.#motion = null;
    this.#apply(cam, false);
  }

  #apply(cam: CloudCamera, byUser: boolean): void {
    this.#cam = cam;
    writeCloudCamera(cam, this.#deps.camera);
    this.#deps.changed(cam, byUser);
    this.#deps.frames.requestRender();
  }

  /** サイトを閉じる: カメラの状態を捨て、古い世代の動き・ドラッグ・押しているキーを捨てる。 */
  clear(): void {
    this.#generation++;
    this.#motion = null;
    this.#drag = null;
    this.#press = null;
    if (this.#claimed) this.#deps.pointerClaim?.cancel();
    this.#claimed = false;
    this.#keys.clear();
    this.#cam = null;
  }

  // ---- ポインタ ----

  down(x: number, y: number, button: number, mods: DragModifiers): void {
    const cam = this.#cam;
    if (cam === null || !this.#deps.active()) return;
    this.#motion = null;
    const kind = dragKind(button, mods);
    if (kind === null) return;
    const claim = this.#deps.pointerClaim;
    const plainLeft = button === 0 && mods.shift !== true && mods.ctrl !== true;
    this.#press = plainLeft ? { x, y, moved: 0 } : null;
    if (plainLeft && claim !== undefined && claim.down(x, y)) {
      this.#claimed = true;
      return;
    }
    const now = this.#deps.now();
    this.#drag = {
      kind,
      button,
      start: cam,
      x,
      y,
      threshold: plainLeft && claim !== undefined ? Math.max(dragStartPx(button), claim.lookDelayPx()) : dragStartPx(button),
      strict: plainLeft && claim !== undefined && claim.lookDelayPx() > 0,
      mPerPx: kind === 'pan' ? panMetersPerPx(cam, this.#deps.panDepth(), this.#deps.size().height) : 0,
      started: false,
      lastTime: now,
      lastYaw: cam.yaw,
      lastPitch: cam.pitch,
      vYaw: 0,
      vPitch: 0,
    };
  }

  move(x: number, y: number): void {
    if (this.#press !== null) this.#press.moved = Math.max(this.#press.moved, Math.hypot(x - this.#press.x, y - this.#press.y));
    if (this.#claimed) {
      this.#deps.pointerClaim?.move(x, y);
      return;
    }
    const d = this.#drag;
    if (d === null) {
      if (this.#press === null) this.#deps.pointerClaim?.hover(x, y);
      return;
    }
    const dx = x - d.x;
    const dy = y - d.y;
    if (!d.started) {
      const dist = Math.hypot(dx, dy);
      if (dist < d.threshold || (d.strict && dist <= d.threshold)) return;
      d.started = true;
    }
    const next = d.kind === 'look' ? look(d.start, dx, dy, this.#deps.size().width) : pan(d.start, dx, dy, d.mPerPx);
    const now = this.#deps.now();
    if (d.kind === 'look') {
      const dt = now - d.lastTime;
      if (dt > 0) {
        d.vYaw = (next.yaw - d.lastYaw + 540) % 360 - 180;
        d.vYaw /= dt;
        d.vPitch = (next.pitch - d.lastPitch) / dt;
      }
      d.lastYaw = next.yaw;
      d.lastPitch = next.pitch;
    }
    d.lastTime = now;
    this.#apply(next, true);
  }

  up(x?: number, y?: number): void {
    const press = this.#press;
    this.#press = null;
    if (this.#claimed) {
      this.#claimed = false;
      this.#deps.pointerClaim?.up(x ?? press?.x ?? 0, y ?? press?.y ?? 0, this.#deps.now());
      return;
    }
    const d = this.#drag;
    this.#drag = null;
    // 左の押下から離すまでの動きが 3 px 以内ならクリック(離した位置で)。
    if (press !== null && x !== undefined && y !== undefined && Math.max(press.moved, Math.hypot(x - press.x, y - press.y)) <= CLICK_MOVE_PX) {
      this.#deps.pointerClaim?.click(x, y, this.#deps.now());
    }
    if (d === null || !d.started) return;
    // 慣性は左の見回しだけ。最後の動きから 100 ms 以内に離したとき。
    if (d.kind !== 'look' || d.button !== 0) return;
    const now = this.#deps.now();
    if (now - d.lastTime > INERTIA_RELEASE_MS || (d.vYaw === 0 && d.vPitch === 0)) return;
    this.#startInertia(d.vYaw, d.vPitch, now);
  }

  #startInertia(vYaw: number, vPitch: number, start: number): void {
    const token = {};
    this.#motion = token;
    const generation = this.#generation;
    let done = 0;
    this.#deps.frames.onBeforeRender((now) => {
      const cam = this.#cam;
      if (this.#motion !== token || generation !== this.#generation || cam === null) return false;
      const t = Math.min(INERTIA_MS, now - start);
      const dYaw = inertiaAmount(vYaw, t) - inertiaAmount(vYaw, done);
      const dPitch = inertiaAmount(vPitch, t) - inertiaAmount(vPitch, done);
      done = t;
      this.#apply(turn(cam, dYaw, dPitch), true);
      if (t >= INERTIA_MS) {
        this.#motion = null;
        return false;
      }
      return true;
    });
  }

  // ---- ホイール ----

  wheel(x: number, y: number, deltaY: number): void {
    const cam = this.#cam;
    if (cam === null || !this.#deps.active()) return;
    this.#motion = null;
    const { width, height } = this.#deps.size();
    this.#apply(wheelMove(cam, screenRayDir(cam, x, y, width, height), deltaY, this.#deps.moveSpeed()), true);
  }

  // ---- キー ----

  #accepted(e: NavKeyEvent): boolean {
    const el = e.target as { tagName?: unknown; type?: unknown; isContentEditable?: unknown } | null;
    const focus = focusKind(
      el !== null && typeof el === 'object' && typeof el.tagName === 'string'
        ? { tagName: el.tagName, type: typeof el.type === 'string' ? el.type : undefined, isContentEditable: el.isContentEditable === true }
        : null,
    );
    return keyAccepted({ active: this.#deps.active() && this.#cam !== null, alt: e.altKey, ctrl: e.ctrlKey || e.metaKey, focus });
  }

  /** ポインタの取り消し(pointercancel)。クリックにしない。 */
  cancel(): void {
    this.#press = null;
    if (this.#claimed) {
      this.#claimed = false;
      this.#deps.pointerClaim?.cancel();
      return;
    }
    this.up();
  }

  /** keydown。受けたら真(既定の動作は止めた)。 */
  keydown(e: NavKeyEvent): boolean {
    this.#fast = e.shiftKey;
    const claim = this.#deps.pointerClaim;
    if (claim !== undefined && CLAIM_KEYS.includes(e.code) && this.#accepted(e) && claim.key(e.code)) {
      e.preventDefault();
      return true;
    }
    if (!isMoveKey(e.code) || !this.#accepted(e)) return false;
    e.preventDefault();
    this.#motion = null;
    this.#keys.add(e.code);
    this.#runKeys();
    return true;
  }

  keyup(e: Pick<KeyboardEvent, 'code' | 'shiftKey'>): void {
    this.#fast = e.shiftKey;
    this.#keys.delete(e.code);
  }

  /** window が focus を失った: 押しているキーを空にする。 */
  blur(): void {
    this.#keys.clear();
  }

  #runKeys(): void {
    if (this.#keysRunning) return;
    this.#keysRunning = true;
    this.#lastKeyTime = this.#deps.now();
    const generation = this.#generation;
    this.#deps.frames.onBeforeRender((now) => {
      const cam = this.#cam;
      if (this.#keys.size === 0 || generation !== this.#generation || cam === null) {
        this.#keysRunning = false;
        if (generation !== this.#generation) this.#keys.clear();
        return false;
      }
      const dt = Math.min(MOVE_KEY_MAX_DT, now - this.#lastKeyTime);
      this.#lastKeyTime = now;
      this.#apply(moveByKeys(cam, this.#keys, this.#fast, dt, this.#deps.moveSpeed()), true);
      return true;
    });
  }

  /** ポインタ・ホイール・contextmenu・キーの聞き手を付ける。外す関数を返す。 */
  attach(canvas: Pick<HTMLElement, 'addEventListener' | 'removeEventListener' | 'getBoundingClientRect' | 'setPointerCapture'>, win: Pick<Window, 'addEventListener' | 'removeEventListener'>): () => void {
    const local = (e: { clientX: number; clientY: number }): [number, number] => {
      const r = canvas.getBoundingClientRect();
      return [e.clientX - r.left, e.clientY - r.top];
    };
    const pointerdown = (e: PointerEvent): void => {
      if (!this.#deps.active() || this.#cam === null) return;
      canvas.setPointerCapture(e.pointerId);
      const [x, y] = local(e);
      this.down(x, y, e.button, { shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey });
    };
    const pointermove = (e: PointerEvent): void => {
      const [x, y] = local(e);
      this.move(x, y);
    };
    const pointerup = (e: PointerEvent): void => {
      const [x, y] = local(e);
      this.up(x, y);
    };
    const pointercancel = (): void => this.cancel();
    const pointerleave = (): void => {
      if (this.#press === null) this.#deps.pointerClaim?.hover(null, null);
    };
    const wheel = (e: WheelEvent): void => {
      if (!this.#deps.active() || this.#cam === null) return;
      e.preventDefault();
      const [x, y] = local(e);
      this.wheel(x, y, e.deltaY);
    };
    // 右クリックのメニューは持たない。
    const menu = (e: Event): void => e.preventDefault();
    const keydown = (e: KeyboardEvent): void => void this.keydown(e);
    const keyup = (e: KeyboardEvent): void => this.keyup(e);
    const blur = (): void => this.blur();
    canvas.addEventListener('pointerdown', pointerdown as EventListener);
    canvas.addEventListener('pointermove', pointermove as EventListener);
    canvas.addEventListener('pointerup', pointerup as EventListener);
    canvas.addEventListener('pointercancel', pointercancel);
    canvas.addEventListener('pointerleave', pointerleave);
    canvas.addEventListener('wheel', wheel as EventListener, { passive: false });
    canvas.addEventListener('contextmenu', menu);
    win.addEventListener('keydown', keydown);
    win.addEventListener('keyup', keyup);
    win.addEventListener('blur', blur);
    return () => {
      canvas.removeEventListener('pointerdown', pointerdown as EventListener);
      canvas.removeEventListener('pointermove', pointermove as EventListener);
      canvas.removeEventListener('pointerup', pointerup as EventListener);
      canvas.removeEventListener('pointercancel', pointercancel);
      canvas.removeEventListener('pointerleave', pointerleave);
      canvas.removeEventListener('wheel', wheel as EventListener);
      canvas.removeEventListener('contextmenu', menu);
      win.removeEventListener('keydown', keydown);
      win.removeEventListener('keyup', keyup);
      win.removeEventListener('blur', blur);
    };
  }
}
