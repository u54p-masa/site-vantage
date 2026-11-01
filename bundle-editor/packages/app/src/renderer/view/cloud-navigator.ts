// 点群表示のカメラ(詳細設計 §4.32、機能設計 §2.10.1〜§2.10.4)。CloudCamera を 1 つ持ち、点群表示の視点の操作を受けて状態を進め、
// 変わるたびに ViewEngine のカメラへ写して changed を呼ぶ。量の計算はすべて cloud-camera.ts の純関数で、ここは時刻と DOM の配線だけを持つ。
// ポインタの聞き手は canvas に付けない(ViewController の EditPointer の振り分けの結果を down・move・up で受ける)。ホイール・contextmenu・キーは自分で付ける。
import type { Vec3 } from '../../shared/pano-geometry.ts';
import type { CloudSettings } from '../services/cloud-settings.service.ts';
import { POINT_SIZE_OPTIONS } from '../services/cloud-settings.service.ts';
import {
  FLY_MS,
  INERTIA_MS,
  INERTIA_RELEASE_MS,
  MOVE_KEY_MAX_DT,
  inertiaAmount,
  interpolate,
  isMoveKey,
  look,
  moveByKeys,
  orbit,
  pan,
  panMetersPerPx,
  retarget,
  screenRay,
  translatedTo,
  turn,
  upAxis,
  viewDirection,
  wheelFirstPerson,
  wheelFov,
  wheelOrbit,
  add,
  type CloudCamera,
} from './cloud-camera.ts';
import { dragKind, dragStartPx, focusKind, isArrowKey, keyAccepted, type ArrowKey, type DragKind, type DragModifiers } from './cloud-gesture.ts';
import type { ViewCameras, ViewEngine } from './view-engine.ts';

export interface CloudNavigatorDeps {
  readonly frames: Pick<ViewEngine, 'onBeforeRender' | 'requestRender'>;
  readonly cameras: ViewCameras;
  /** 描く面の大きさ(px)。 */
  size(): { readonly width: number; readonly height: number };
  now(): number;
  /** 画面の位置に当たる描いている点(§4.35)。無ければ null。 */
  pickPoint(x: number, y: number): Vec3 | null;
  readonly settings: Pick<CloudSettings, 'sizeMode' | 'pointSize' | 'setPointSize'>;
  /** 点群表示で bundle を開いているか(ポインタ・ホイール・キーを受けるか)。 */
  active(): boolean;
  /** 回り込みの行が開いているか。 */
  orbitRowOpen(): boolean;
  /** 矢印キー(移動の動きの間は呼ばない)。 */
  arrow(code: ArrowKey): void;
  /** 状態が変わった(カメラへは写した後)。 */
  changed(cam: CloudCamera): void;
}

/** キーの知らせの要るところだけ(KeyboardEvent から)。 */
export type NavKeyEvent = Pick<KeyboardEvent, 'code' | 'shiftKey' | 'altKey' | 'ctrlKey' | 'metaKey' | 'preventDefault'> & {
  readonly target: unknown;
};

export type NavWheelEvent = Pick<WheelEvent, 'deltaX' | 'deltaY' | 'shiftKey' | 'altKey'>;

interface Drag {
  readonly kind: DragKind;
  readonly button: number;
  readonly start: CloudCamera;
  readonly x: number;
  readonly y: number;
  readonly threshold: number;
  readonly pressed: Vec3 | null;
  readonly mPerPx: number;
  started: boolean;
  lastTime: number;
  lastYaw: number;
  lastPitch: number;
  vYaw: number;
  vPitch: number;
}

/** three のカメラへ写す(パースペクティブとオルソの両方に置き、描く方を投影で選ぶ)。 */
export function writeCloudCamera(cam: CloudCamera, cameras: ViewCameras): void {
  const d = viewDirection(cam);
  const up = upAxis(cam.yaw, cam.pitch);
  for (const c of [cameras.perspective, cameras.ortho]) {
    c.position.set(...cam.position);
    c.up.set(...up);
    c.lookAt(cam.position[0] + d[0], cam.position[1] + d[1], cam.position[2] + d[2]);
    c.up.set(0, 0, 1);
  }
  cameras.perspective.fov = cam.fov;
  cameras.perspective.updateProjectionMatrix();
  cameras.setOrthoHeight(cam.orthoHeight);
  cameras.setOrtho(cam.projection === 'ortho');
  cameras.perspective.updateMatrixWorld();
  cameras.ortho.updateMatrixWorld();
}

export class CloudNavigator {
  readonly #deps: CloudNavigatorDeps;
  #cam: CloudCamera | null = null;
  #drag: Drag | null = null;
  /** 動き(慣性・移動の動き)の印。止めたら null にし、古い印のフレームは偽を返す。 */
  #motion: object | null = null;
  #flying = false;
  #generation = 0;
  readonly #keys = new Set<string>();
  #fast = false;
  #keysRunning = false;
  #lastKeyTime = 0;

  constructor(deps: CloudNavigatorDeps) {
    this.#deps = deps;
  }

  get camera(): CloudCamera | null {
    return this.#cam;
  }

  /** 移動の動きの途中か。 */
  get flying(): boolean {
    return this.#flying;
  }

  /** 押しているキー(試験で確かめる)。 */
  get pressedKeys(): ReadonlySet<string> {
    return this.#keys;
  }

  /** 状態を置き換える(動きを止める)。 */
  set(cam: CloudCamera): void {
    this.stop();
    this.#apply(cam);
  }

  #apply(cam: CloudCamera): void {
    this.#cam = cam;
    writeCloudCamera(cam, this.#deps.cameras);
    this.#deps.changed(cam);
    this.#deps.frames.requestRender();
  }

  /** 慣性と移動の動きを止める。 */
  stop(): void {
    this.#motion = null;
    this.#flying = false;
  }

  /** bundle を閉じる・表示を切り替える: 古い世代の動きを捨て、押しているキーを空にする。 */
  invalidate(): void {
    this.#generation++;
    this.stop();
    this.#drag = null;
    this.#keys.clear();
  }

  // ---- ポインタ(EditPointer の look の行き先) ----

  down(x: number, y: number, button: number, mods: DragModifiers, route: string | null): void {
    const cam = this.#cam;
    if (cam === null || !this.#deps.active()) return;
    this.stop();
    const kind = dragKind(button, mods, cam.control);
    const needsPoint = kind === 'pointOrbit' || (kind === 'pan' && cam.control === 'firstPerson' && cam.projection === 'perspective');
    const pressed = needsPoint ? this.#deps.pickPoint(x, y) : null;
    const height = this.#deps.size().height;
    const now = this.#deps.now();
    this.#drag = {
      kind,
      button,
      start: cam,
      x,
      y,
      threshold: dragStartPx(button, route),
      pressed,
      mPerPx: kind === 'pan' ? panMetersPerPx(cam, pressed, height) : 0,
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
    const next = this.#dragged(d, dx, dy);
    if (next === null) return;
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
    this.#apply(next);
  }

  #dragged(d: Drag, dx: number, dy: number): CloudCamera | null {
    const width = this.#deps.size().width;
    const s = d.start;
    if (d.kind === 'look') return look(s, dx, dy, width);
    if (d.kind === 'pan') return pan(s, dx, dy, d.mPerPx);
    if (d.kind === 'targetOrbit') return orbit(s, s.target, dx, dy, width);
    // 押した点のオービット: 点が無ければ一人称は何もせず、オービットは注視点の周り。
    if (d.pressed === null) return s.control === 'orbit' ? orbit(s, s.target, dx, dy, width) : null;
    return orbit(s.control === 'orbit' ? retarget(s, d.pressed) : s, d.pressed, dx, dy, width);
  }

  up(_x: number, _y: number): void {
    const d = this.#drag;
    this.#drag = null;
    if (d === null || !d.started) return;
    // 慣性は一人称の左の見回しだけ。最後の動きから 100 ms 以内に離したとき。
    if (d.kind !== 'look' || d.button !== 0 || d.start.control !== 'firstPerson') return;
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
      this.#apply(turn(cam, dYaw, dPitch));
      if (t >= INERTIA_MS) {
        this.#motion = null;
        return false;
      }
      return true;
    });
  }

  // ---- 移動の動き ----

  /** 状態 to へ 0.5 秒で動かす(位置・注視点・orthoHeight を 3t² − 2t³ で補間。動きの途中なら今の状態から動かし直す)。 */
  flyTo(to: CloudCamera): void {
    const from = this.#cam;
    if (from === null) return;
    const token = {};
    this.#motion = token;
    this.#flying = true;
    const generation = this.#generation;
    const start = this.#deps.now();
    let finished = false;
    this.#deps.frames.onBeforeRender((now) => {
      if (this.#motion !== token || generation !== this.#generation || finished) {
        if (this.#motion === token) this.stop();
        return false;
      }
      const t = Math.min(1, (now - start) / FLY_MS);
      this.#apply(interpolate(from, to, t));
      if (t >= 1) {
        // 着いた。次のフレームで偽を返して外れる(着いた後の矢印キーは受ける)。
        finished = true;
        this.#flying = false;
      }
      return true;
    });
  }

  /** 一人称は位置を、オービットは注視点を point へ、向きを保って動かす。 */
  flyToPoint(point: Vec3): void {
    const cam = this.#cam;
    if (cam === null) return;
    this.flyTo(translatedTo(cam, point));
  }

  // ---- ホイール ----

  wheel(x: number, y: number, e: NavWheelEvent): void {
    const cam = this.#cam;
    if (cam === null || !this.#deps.active()) return;
    this.stop();
    if (e.altKey) {
      this.#pointSize(e.deltaY);
      return;
    }
    if (e.shiftKey) {
      this.#apply(wheelFov(cam, e.deltaY, e.deltaX));
      return;
    }
    const { width, height } = this.#deps.size();
    const ray = screenRay(cam, x, y, width, height);
    if (cam.control === 'firstPerson') {
      this.#apply(wheelFirstPerson(cam, ray.dir, e.deltaY));
      return;
    }
    // オルソのカーソルの指す所: 注視点を通り視線に垂直な面の上の点。
    const dir = viewDirection(cam);
    const t = (dir[0] * (cam.target[0] - ray.origin[0]) + dir[1] * (cam.target[1] - ray.origin[1]) + dir[2] * (cam.target[2] - ray.origin[2]));
    this.#apply(wheelOrbit(cam, e.deltaY, add(ray.origin, [dir[0] * t, dir[1] * t, dir[2] * t])));
  }

  /** Alt + ホイール: 上へ回す(deltaY < 0)と 1 px 大きく、下へ回すと 1 px 小さく(固定の 1〜5 px。減衰とアダプティブは何もしない)。 */
  #pointSize(deltaY: number): void {
    const s = this.#deps.settings;
    if (s.sizeMode() !== 'fixed' || deltaY === 0) return;
    const min = POINT_SIZE_OPTIONS[0];
    const max = POINT_SIZE_OPTIONS[POINT_SIZE_OPTIONS.length - 1]!;
    s.setPointSize(Math.max(min, Math.min(max, s.pointSize() + (deltaY < 0 ? 1 : -1))));
  }

  // ---- キー ----

  #accepted(e: NavKeyEvent): boolean {
    const cam = this.#cam;
    const el = e.target as { tagName?: unknown; type?: unknown; isContentEditable?: unknown } | null;
    const focus = focusKind(
      el !== null && typeof el === 'object' && typeof el.tagName === 'string'
        ? { tagName: el.tagName, type: typeof el.type === 'string' ? el.type : undefined, isContentEditable: el.isContentEditable === true }
        : null,
    );
    return keyAccepted({
      cloud: this.#deps.active(),
      control: cam?.control ?? 'orbit',
      orbitRow: this.#deps.orbitRowOpen(),
      alt: e.altKey,
      ctrl: e.ctrlKey || e.metaKey,
      focus,
      bundle: cam !== null,
    });
  }

  /** keydown。受けたら真(既定の動作は止めた)。 */
  keydown(e: NavKeyEvent): boolean {
    this.#fast = e.shiftKey;
    const move = isMoveKey(e.code);
    const arrow = isArrowKey(e.code);
    if ((!move && !arrow) || !this.#accepted(e)) return false;
    e.preventDefault();
    if (arrow) {
      // 移動の動きの間の矢印キー(押しっぱなしの繰り返しを含む)は捨てる。
      if (!this.#flying) this.#deps.arrow(e.code as ArrowKey);
      return true;
    }
    this.stop();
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
      if (this.#keys.size === 0 || generation !== this.#generation || cam === null || cam.control !== 'firstPerson') {
        this.#keysRunning = false;
        this.#keys.clear();
        return false;
      }
      const dt = Math.min(MOVE_KEY_MAX_DT, now - this.#lastKeyTime);
      this.#lastKeyTime = now;
      this.#apply(moveByKeys(cam, this.#keys, this.#fast, dt));
      return true;
    });
  }

  /** ホイール・contextmenu・キーの聞き手を付ける。外す関数を返す。 */
  attach(canvas: Pick<HTMLElement, 'addEventListener' | 'removeEventListener' | 'getBoundingClientRect'>, win: Pick<Window, 'addEventListener' | 'removeEventListener'>): () => void {
    const wheel = (e: WheelEvent): void => {
      if (!this.#deps.active() || this.#cam === null) return;
      e.preventDefault();
      const r = canvas.getBoundingClientRect();
      this.wheel(e.clientX - r.left, e.clientY - r.top, e);
    };
    // 右クリックのメニューは持たない(閾値に達しないまま離した右クリックは何もしない)。
    const menu = (e: Event): void => e.preventDefault();
    const keydown = (e: KeyboardEvent): void => {
      this.keydown(e);
    };
    const keyup = (e: KeyboardEvent): void => this.keyup(e);
    const blur = (): void => this.blur();
    canvas.addEventListener('wheel', wheel as EventListener, { passive: false });
    canvas.addEventListener('contextmenu', menu);
    win.addEventListener('keydown', keydown);
    win.addEventListener('keyup', keyup);
    win.addEventListener('blur', blur);
    return () => {
      canvas.removeEventListener('wheel', wheel as EventListener);
      canvas.removeEventListener('contextmenu', menu);
      win.removeEventListener('keydown', keydown);
      win.removeEventListener('keyup', keyup);
      win.removeEventListener('blur', blur);
    };
  }
}
