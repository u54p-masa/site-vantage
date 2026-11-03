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
import { POI_CLICK_SLOP_PX, POI_FOCUS_MS } from './constants.ts';
import { focusStep } from './poi-pick.ts';
import type { ViewEngine } from './view-engine.ts';

/**
 * ドラッグでないポインタの知らせ(詳細設計 §9.4.6)。hover はドラッグでない移動、leave は外れた・ドラッグ・ホイールの間、
 * click は左の押下から離すまでの移動が 4 px 以内で押下のときに Shift が無いもの、escape は移動のキーと同じ条件で受けた Escape。
 */
export type PointerNote = { readonly kind: 'hover' | 'click'; readonly x: number; readonly y: number } | { readonly kind: 'leave' | 'escape' };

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
  /** ドラッグでないポインタの移動・クリック・Escape(POI の当たり判定)。 */
  pointer?(note: PointerNote): void;
}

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
  /** 左の押下(クリックの判定。離すまで)。 */
  #press: { readonly x: number; readonly y: number } | null = null;

  constructor(deps: CloudNavigatorDeps) {
    this.#deps = deps;
  }

  get camera(): CloudCamera | null {
    return this.#cam;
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
    const now = this.#deps.now();
    this.#drag = {
      kind,
      button,
      start: cam,
      x,
      y,
      threshold: dragStartPx(button),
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
    const d = this.#drag;
    if (d === null) return;
    const dx = x - d.x;
    const dy = y - d.y;
    if (!d.started) {
      if (Math.hypot(dx, dy) < d.threshold) return;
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

  up(): void {
    const d = this.#drag;
    this.#drag = null;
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

  /** 位置だけを 500 ms で移す(緩急は 3 次の ease-out。詳細設計 §9.4.7)。押下・ホイール・移動のキーで止まる。各段は利用者の操作として数える。視点が無ければ何もしない。 */
  flyTo(target: CloudCamera): void {
    const from = this.#cam;
    if (from === null) return;
    const token = {};
    this.#motion = token;
    const generation = this.#generation;
    const start = this.#deps.now();
    this.#deps.frames.onBeforeRender((now) => {
      if (this.#motion !== token || generation !== this.#generation || this.#cam === null) return false;
      const t = Math.min(1, (now - start) / POI_FOCUS_MS);
      this.#apply(focusStep(from, target, t), true);
      if (t >= 1) {
        this.#motion = null;
        return false;
      }
      return true;
    });
  }

  // ---- クリックとホバー ----

  /** 左の押下(Shift なし)を覚える。 */
  press(x: number, y: number, button: number, shift: boolean): void {
    this.#press = button === 0 && !shift ? { x, y } : null;
  }

  /** 離した: 押下からの移動が 4 px 以内ならクリックを知らせる。 */
  release(x: number, y: number): void {
    const p = this.#press;
    this.#press = null;
    if (p !== null && Math.hypot(x - p.x, y - p.y) <= POI_CLICK_SLOP_PX) this.#deps.pointer?.({ kind: 'click', x, y });
  }

  /** ポインタの移動: ドラッグの間は外し、ドラッグでなければホバーを知らせる。 */
  hover(x: number, y: number): void {
    this.#deps.pointer?.(this.#drag !== null && this.#drag.started ? { kind: 'leave' } : { kind: 'hover', x, y });
  }

  // ---- ホイール ----

  wheel(x: number, y: number, deltaY: number): void {
    const cam = this.#cam;
    if (cam === null || !this.#deps.active()) return;
    this.#motion = null;
    this.#deps.pointer?.({ kind: 'leave' });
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

  /** keydown。受けたら真(既定の動作は止めた)。 */
  keydown(e: NavKeyEvent): boolean {
    this.#fast = e.shiftKey;
    if (e.code === 'Escape') {
      if (this.#accepted(e)) this.#deps.pointer?.({ kind: 'escape' });
      return false;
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
      this.press(x, y, e.button, e.shiftKey);
      this.down(x, y, e.button, { shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey });
    };
    const pointermove = (e: PointerEvent): void => {
      const [x, y] = local(e);
      this.move(x, y);
      this.hover(x, y);
    };
    const pointerup = (e: PointerEvent): void => {
      const [x, y] = local(e);
      this.up();
      this.release(x, y);
    };
    const pointercancel = (): void => {
      this.#press = null;
      this.up();
    };
    const pointerleave = (): void => this.#deps.pointer?.({ kind: 'leave' });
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
