// 点群表示のカメラ(詳細設計 §1.5・§12.4.2・§53.4)。一人称の CloudCamera かオービットの状態のどちらかを持ち、視点の操作を受けて状態を進め、
// 変わるたびに今描いている CloudCamera を three のカメラへ写して changed を呼ぶ(呼び手は表示の種類を知らない)。表示の切り替えは 500 ms で動かす。
// 量の計算はすべて cloud-camera.ts・orbit-camera.ts の純関数で、ここは時刻と DOM の配線だけを持つ。ポインタとホイールは canvas に直接付け、キーは window に付ける。
// 持ち手(詳細設計 §13.9.2・§14.7.1): どのボタン・修飾キーの押下も先に pointerClaim へ渡し、受けたら以後のポインタをそちらへ渡す。
// クロップの取っ手と計測は左ボタンで修飾キーの無い押下だけを受け、3D モデルのギズモ・再配置・選択・メニューは他のボタンと修飾キーも見る。
import type { PerspectiveCamera } from 'three';
import {
  INERTIA_MS,
  INERTIA_RELEASE_MS,
  MOVE_KEY_MAX_DT,
  inertiaAmount,
  isMoveKey,
  look,
  moveByKeys,
  ORTHO_INITIAL_MPP,
  pan,
  panMetersPerPx,
  screenRayDir,
  turn,
  upAxis,
  viewDirection,
  wheelMove,
  type CloudCamera,
} from './cloud-camera.ts';
import { dragKind, dragStartPx, focusKind, keyAccepted, type DragKind, type DragModifiers, type ViewKind } from './cloud-gesture.ts';
import { VIEW_TRANSITION_MS, interpolateCamera, orbitPan, orbitPanMetersPerPx, orbitRotate, orbitThrough, orbitToCamera, orbitWheel, orthoOrbitWheel, orthoZoomAt, type OrbitState } from './orbit-camera.ts';
import { CLICK_MOVE_PX, POI_CLICK_SLOP_PX, POI_FOCUS_MS } from './constants.ts';
import { focusStep } from './poi-pick.ts';
import type { ViewEngine } from './view-engine.ts';
import { flatPan, flatWheel, isFlatLock, isOrbitLock, lockDragKind, lockRotate, lockTransitKind, type ViewLock } from './view-lock.ts';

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
  /** オービットの距離の上限(m。今の見せる範囲のオービットの視点の距離 × 5)。 */
  orbitMaxDistance(): number;
  /** 状態が変わった(カメラへは写した後)。byUser は利用者の操作か。 */
  changed(cam: CloudCamera, byUser: boolean): void;
  /** 描く CloudCamera を写すたびに呼ぶ(平行投影のカメラへ写す。詳細設計 §53.4)。 */
  projected?(cam: CloudCamera): void;
  /** ポインタとキーを先に取る持ち手(3D モデルのギズモ・再配置 > クロップの取っ手 > 計測 > 3D モデルの選択・メニューの順に問う。詳細設計 §10.4・§13.9.2・§14.7.1)。 */
  readonly pointerClaim?: PointerClaim;
  /** ドラッグでないポインタの移動・クリック・Escape(POI の当たり判定)。 */
  pointer?(note: PointerNote): void;
  /** 飛ぶ操作でビューの固定が解けた(固定は none にした後)。操作の種類の戻し方と固定の変化の知らせは持ち主が受け持つ(詳細設計 §60.3)。 */
  lockReleased?(): void;
}

/** 押下の修飾キー(Ctrl は Ctrl か Meta)。 */
export interface PointerModifiers extends DragModifiers {
  readonly alt?: boolean;
}

/** 持ち手へ渡す押下の中身(詳細設計 §14.7.1)。クリックでも押した時の値。 */
export interface ClaimPress {
  /** 押したボタン(0 左・1 中・2 右)。 */
  readonly button: number;
  readonly shift: boolean;
  readonly ctrl: boolean;
  readonly alt: boolean;
  readonly pointerId: number;
}

/** 左ボタンで修飾キー(Shift・Ctrl)の無い押下か。クロップの取っ手と計測はこの押下だけを受ける。press を渡さない呼び方(単体試験)は左の押下とみなす。 */
export function isPlainLeft(press: ClaimPress | undefined): boolean {
  return press === undefined || (press.button === 0 && !press.shift && !press.ctrl);
}

/** ポインタとキーを先に取る口(詳細設計 §13.9.2。§14.7.1 でボタン・修飾キー・時刻を運ぶ形へ広げた)。座標は描く面の左上からの CSS の px、時刻は deps.now()。 */
export interface PointerClaim {
  /** どのボタン・修飾キーの押下でも先に問う(time は押した時刻)。真なら以後の移動・離す・取り消しをこちらへ渡し、視点を動かさない。 */
  down(x: number, y: number, time: number, press: ClaimPress): boolean;
  move(x: number, y: number): void;
  /** time は離した時刻(動かさずに離したとき、持ち手が点を置くのに使う)。 */
  up(x: number, y: number, time: number): void;
  cancel(): void;
  /** 取らなかった押下の取り消し(pointercancel・入力の停止)。取った押下の取り消しは cancel。無ければ知らせない(3D モデルの調停の pending を消す。詳細設計 §14.7.3)。 */
  passCancel?(): void;
  /** 押していない間の移動。canvas を出たら null。 */
  hover(x: number | null, y: number | null): void;
  /** 取らなかった押下を、押した位置から 3 px 以内(ユークリッド距離。動いた最大で見る)で離した(離した位置で。どのボタンでも)。 */
  click(x: number, y: number, time: number, press: ClaimPress): void;
  /** Enter・Backspace・Escape・Delete。真なら既定の動作を止める。 */
  key(code: string): boolean;
  /** 左の押下を取らなかったとき、この量(px)を超えて動くまで見回しを始めない(ちょうどでは始めない)。 */
  lookDelayPx(): number;
  /** canvas の dblclick(描く面の左上からの px)。真なら先の持ち手で止める。無ければ知らせない(スペースクリアの再配置。詳細設計 §62.22)。 */
  dblclick?(x: number, y: number): boolean;
  /** 取っ手をドラッグしている(Escape を入力欄のフォーカス・視点によらず取り消しに使う。クロップの取っ手と 3D モデルのギズモが持つ)。 */
  readonly dragging?: boolean;
}

export { CLICK_MOVE_PX };
/** 持ち手へ先に渡すキー。 */
export const CLAIM_KEYS: readonly string[] = ['Enter', 'Backspace', 'Escape', 'Delete'];

/** キーの知らせの要るところだけ(KeyboardEvent から)。 */
export type NavKeyEvent = Pick<KeyboardEvent, 'code' | 'shiftKey' | 'altKey' | 'ctrlKey' | 'metaKey' | 'preventDefault'> & {
  readonly target: unknown;
};

/** カメラの状態: 一人称か、オービットか。 */
export type NavState = { readonly kind: 'firstPerson'; readonly cam: CloudCamera } | { readonly kind: 'orbit'; readonly orbit: OrbitState };

/** 平行投影の縮尺を外した CloudCamera(一人称の状態は透視の値で持つ。詳細設計 §53.4)。 */
const plainCamera = (cam: CloudCamera): CloudCamera => {
  if (cam.orthoMpp === undefined) return cam;
  const { orthoMpp: _m, ...rest } = cam;
  return rest;
};

/**
 * 状態の描く CloudCamera(詳細設計 §53.4)。ortho なら、オービットは距離から縮尺(距離 ÷ 300)を決め、一人称は位置と向きのまま縮尺 fpMpp
 * (無ければ ORTHO_INITIAL_MPP)を持たせる。ortho でなければ透視。
 */
const cameraOf = (state: NavState, ortho: boolean, fpMpp: number | null): CloudCamera => {
  if (state.kind === 'orbit') return orbitToCamera(state.orbit, ortho);
  const cam = plainCamera(state.cam);
  return ortho ? { ...cam, orthoMpp: fpMpp ?? ORTHO_INITIAL_MPP } : cam;
};

interface Drag {
  readonly kind: DragKind;
  readonly button: number;
  readonly start: CloudCamera;
  /** オービットで押したときの状態。 */
  readonly startOrbit: OrbitState | null;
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
  /** 行き先の状態(切り替えの動きの間も行き先の種類で受ける)。 */
  #state: NavState | null = null;
  /** 今描いている CloudCamera。 */
  #cam: CloudCamera | null = null;
  /** 切り替えの動きの印。止めたら null にし、古い印のフレームは偽を返す。 */
  #transition: object | null = null;
  #drag: Drag | null = null;
  /** 押下を pointerClaim が受けた(離すまで)。 */
  #claimed = false;
  /** 慣性の印。止めたら null にし、古い印のフレームは偽を返す。 */
  #motion: object | null = null;
  #generation = 0;
  /** 平行投影で描くか(サイトを閉じても捨てない。詳細設計 §53.4)。 */
  #ortho = false;
  /** 一人称の平行投影の縮尺(m/px。まだ決めていなければ null。詳細設計 §53.4)。 */
  #fpOrthoMpp: number | null = null;
  readonly #keys = new Set<string>();
  #fast = false;
  #keysRunning = false;
  #lastKeyTime = 0;
  /** 押している間の押下(クリックの判定と持ち手へ渡す中身。動いた最大の量を持つ)。 */
  #press: { readonly x: number; readonly y: number; readonly info: ClaimPress; moved: number } | null = null;
  /** POI のクリックの判定に使う左の押下(Shift なし。離すまで)。 */
  #poiPress: { readonly x: number; readonly y: number } | null = null;
  /** ビューの固定の種類(詳細設計 §60.3)。入力の動かし方だけを絞り、視点は呼び手が置く。 */
  #lock: ViewLock = 'none';

  constructor(deps: CloudNavigatorDeps) {
    this.#deps = deps;
  }

  /** 今描いている CloudCamera(オービットなら orbitToCamera の結果。動きの間は補間の値)。 */
  get camera(): CloudCamera | null {
    return this.#cam;
  }

  /** 行き先の状態(動きの間も行き先)。 */
  get state(): NavState | null {
    return this.#state;
  }

  /** カメラの操作の種類(状態が無ければ null)。 */
  get kind(): ViewKind | null {
    return this.#state?.kind ?? null;
  }

  /** 視点を動かしている(ドラッグ・慣性・移動のキー)間は真(詳細設計 §13.5.4)。 */
  get moving(): boolean {
    return (this.#drag?.started ?? false) || this.#motion !== null || this.#keysRunning;
  }

  /** 押しているキー(試験で確かめる)。 */
  get pressedKeys(): ReadonlySet<string> {
    return this.#keys;
  }

  /** ビューの固定の種類(詳細設計 §60.3)。 */
  get viewLock(): ViewLock {
    return this.#lock;
  }

  /** 固定の種類を替える。押している途中のドラッグ・慣性・押しているキーを止めるだけで、視点は置かない(呼び手が置く)。 */
  setViewLock(lock: ViewLock): void {
    if (lock === this.#lock) return;
    this.#lock = lock;
    this.#motion = null;
    this.#drag = null;
    this.#keys.clear();
  }

  /** 平行投影で描くか。 */
  get ortho(): boolean {
    return this.#ortho;
  }

  /** 一人称の平行投影の縮尺(m/px。まだ決めていなければ null)。 */
  get firstPersonOrthoMpp(): number | null {
    return this.#fpOrthoMpp;
  }

  /**
   * 平行投影の入切(詳細設計 §53.4)。firstPersonMpp を渡せば一人称の平行投影の縮尺も替える。値が替わらなければ何もしない。
   * 切り替えの動きを捨て、今の状態を写し直す(利用者の操作として数えない)。
   */
  setOrtho(on: boolean, firstPersonMpp?: number): void {
    const mpp = firstPersonMpp ?? this.#fpOrthoMpp;
    if (on === this.#ortho && mpp === this.#fpOrthoMpp) return;
    this.#ortho = on;
    this.#fpOrthoMpp = mpp;
    this.#transition = null;
    if (this.#state !== null) this.#applyState(this.#state, false);
  }

  /** 一人称の状態へすぐ置き換える(setFirstPerson(cam, false))。 */
  set(cam: CloudCamera): void {
    this.setFirstPerson(cam, false);
  }

  /** 一人称の状態へ置き換える。animate なら今の視点から 500 ms で動かす。利用者の操作として数えない。 */
  setFirstPerson(cam: CloudCamera, animate: boolean): void {
    this.#setState({ kind: 'firstPerson', cam }, animate);
  }

  /** オービットの状態へ置き換える。animate なら今の視点から 500 ms で動かす。利用者の操作として数えない。 */
  setOrbit(orbit: OrbitState, animate: boolean): void {
    this.#setState({ kind: 'orbit', orbit }, animate);
  }

  #setState(state: NavState, animate: boolean): void {
    this.#motion = null;
    this.#endTransition();
    const from = this.#cam;
    if (!animate || from === null) {
      this.#applyState(state, false);
      return;
    }
    // 種類は動きの始めに替える(動きの間の入力は行き先の種類で受ける)。
    this.#state = state;
    this.#startTransition(from, cameraOf(state, this.#ortho, this.#fpOrthoMpp));
  }

  #startTransition(from: CloudCamera, to: CloudCamera): void {
    const token = {};
    this.#transition = token;
    const generation = this.#generation;
    const start = this.#deps.now();
    this.#deps.frames.onBeforeRender((now) => {
      const state = this.#state;
      if (this.#transition !== token || generation !== this.#generation || state === null) return false;
      const t = (now - start) / VIEW_TRANSITION_MS;
      if (t >= 1) {
        this.#transition = null;
        this.#applyState(state, false);
        return false;
      }
      this.#apply(interpolateCamera(from, to, t), false);
      return true;
    });
    this.#deps.frames.requestRender();
  }

  /** 切り替えの動きを捨て、行き先の状態を置く。 */
  #endTransition(): void {
    if (this.#transition === null) return;
    this.#transition = null;
    if (this.#state !== null) this.#applyState(this.#state, false);
  }

  #applyState(state: NavState, byUser: boolean): void {
    // 一人称の状態は縮尺を外して持つ(縮尺は #fpOrthoMpp。描く CloudCamera からの写しでも状態の比べ方を変えない)。
    this.#state = state.kind === 'firstPerson' && state.cam.orthoMpp !== undefined ? { kind: 'firstPerson', cam: plainCamera(state.cam) } : state;
    this.#apply(cameraOf(this.#state, this.#ortho, this.#fpOrthoMpp), byUser);
  }

  /** 一人称の状態を進める(オービットでは何もしない)。 */
  #applyFirstPerson(cam: CloudCamera, byUser: boolean): void {
    if (this.#state?.kind === 'orbit') return;
    this.#applyState({ kind: 'firstPerson', cam }, byUser);
  }

  #apply(cam: CloudCamera, byUser: boolean): void {
    this.#cam = cam;
    writeCloudCamera(cam, this.#deps.camera);
    this.#deps.projected?.(cam);
    this.#deps.changed(cam, byUser);
    this.#deps.frames.requestRender();
  }

  /** サイトを閉じる: カメラの状態を捨て、古い世代の動き・ドラッグ・押しているキーを捨てる。 */
  clear(): void {
    this.#generation++;
    this.#motion = null;
    this.#transition = null;
    this.#state = null;
    this.#drag = null;
    this.#press = null;
    if (this.#claimed) this.#deps.pointerClaim?.cancel();
    this.#claimed = false;
    this.#keys.clear();
    this.#cam = null;
    this.#lock = 'none';
  }

  // ---- ポインタ ----

  down(x: number, y: number, button: number, mods: PointerModifiers, pointerId = 0): void {
    if (this.#cam === null || !this.#deps.active()) return;
    this.#motion = null;
    this.#endTransition();
    const cam = this.#cam;
    const state = this.#state;
    const orbit = state?.kind === 'orbit' ? state.orbit : null;
    const claim = this.#deps.pointerClaim;
    // 取った押下の途中で別のボタンを押したら、取った側を取り消してから新しい押下として問う。
    if (this.#claimed) {
      this.#claimed = false;
      claim?.cancel();
    }
    const info: ClaimPress = { button, shift: mods.shift === true, ctrl: mods.ctrl === true, alt: mods.alt === true, pointerId };
    const plainLeft = isPlainLeft(info);
    this.#press = { x, y, info, moved: 0 };
    this.#drag = null;
    // 持ち手を先に見る(Ctrl + 左の再配置・右のメニューも持ち手が判断する)。Shift + 左は取っ手の上でも平行移動。
    if (claim !== undefined && claim.down(x, y, this.#deps.now(), info)) {
      this.#claimed = true;
      return;
    }
    // 固定の間はトップ・ボトムが平行移動だけ、サイド・バードが Alt の無い回り込みだけ(詳細設計 §60.3)。
    const kind = lockDragKind(dragKind(button, mods, orbit === null ? 'firstPerson' : 'orbit'), this.#lock, info.alt);
    if (kind === null) return;
    const now = this.#deps.now();
    this.#drag = {
      kind,
      button,
      start: cam,
      startOrbit: orbit,
      x,
      y,
      threshold: plainLeft && claim !== undefined ? Math.max(dragStartPx(button), claim.lookDelayPx()) : dragStartPx(button),
      strict: plainLeft && claim !== undefined && claim.lookDelayPx() > 0,
      // 平行投影の平行移動は縮尺(画面の 1 px の長さ)で動く(オービットも一人称も。詳細設計 §53.4)。
      mPerPx: kind !== 'pan' ? 0 : cam.orthoMpp !== undefined ? cam.orthoMpp : orbit !== null ? orbitPanMetersPerPx(orbit, this.#deps.size().height) : panMetersPerPx(cam, this.#deps.panDepth(), this.#deps.size().height),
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
    // オービットは慣性を持たない。
    if (d.startOrbit !== null) {
      const width = this.#deps.size().width;
      const orbit = d.kind === 'orbit' ? (isOrbitLock(this.#lock) ? lockRotate(d.startOrbit, dx, width) : orbitRotate(d.startOrbit, dx, dy, width)) : orbitPan(d.startOrbit, dx, dy, d.mPerPx);
      this.#applyState({ kind: 'orbit', orbit }, true);
      return;
    }
    const lock = this.#lock;
    if (isFlatLock(lock)) {
      this.#applyFirstPerson(flatPan(d.start, lock, dx, dy, d.mPerPx), true);
      return;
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
    this.#applyFirstPerson(next, true);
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
    // 押下から離すまでの動きが 3 px 以内ならクリック(離した位置で。どのボタンでも。詳細設計 §14.7.1)。
    if (press !== null && x !== undefined && y !== undefined && Math.max(press.moved, Math.hypot(x - press.x, y - press.y)) <= CLICK_MOVE_PX) {
      this.#deps.pointerClaim?.click(x, y, this.#deps.now(), press.info);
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
      this.#applyFirstPerson(turn(cam, dYaw, dPitch), true);
      if (t >= INERTIA_MS) {
        this.#motion = null;
        return false;
      }
      return true;
    });
  }

  /**
   * 飛ぶ操作の共通の入口(詳細設計 §60.3、機能設計 §60.11)。視点を飛ばす口はどれも先にこれを通す。固定なしは target のまま、
   * トップ・ボトムは今のカメラの向き・高さ・画角のまま水平だけを target にしたカメラ、サイド・バードは位置の差が 1 mm 以下なら null(何もしない)、
   * 超えれば固定を解いて lockReleased を呼んでから target を返す。視点が無ければ target のまま。
   */
  lockTransit(target: CloudCamera): CloudCamera | null {
    const cam = this.#cam;
    if (cam === null) return target;
    switch (lockTransitKind(this.#lock, cam.position, target.position)) {
      case 'free':
        return target;
      case 'flat':
        return { ...cam, position: [target.position[0], target.position[1], cam.position[2]] };
      case 'stay':
        return null;
      case 'release':
        this.setViewLock('none');
        this.#deps.lockReleased?.();
        return target;
    }
  }

  /** 位置だけを 500 ms で移す(緩急は 3 次の ease-out。詳細設計 §9.4.7)。押下・ホイール・移動のキーで止まる。各段は利用者の操作として数える。視点が無ければ何もしない。 */
  flyTo(target: CloudCamera): void {
    // 固定の扱いは共通の入口で決める(詳細設計 §60.3)。今の位置と状態はその後に読む(解除の口が状態を替えることがあるため)。
    const next = this.lockTransit(target);
    if (next === null) return;
    target = next;
    const from = this.#cam;
    const state = this.#state;
    // 下からも見られるオービット(クロップのオービット・向きのボタンで置いたもの)は、行き先の視点を通るオービットへ動かす(詳細設計 §45.5)。
    if (from !== null && state?.kind === 'orbit' && state.orbit.pitchMax !== undefined) {
      this.setOrbit(orbitThrough(target, state.orbit.distance, state.orbit.pitchMax), true);
      return;
    }
    // 他のオービットの間は一人称の視点へ移さず(状態とカメラがずれるため)、注視点を行き先の位置へ動かす(距離・方位・仰角・画角は保つ)。
    // 平行投影の間はオービットで見ることが多く、何もしないと 2D マップの押下で動けない(詳細設計 §45.5)。
    if (from !== null && state?.kind === 'orbit') {
      this.setOrbit({ ...state.orbit, target: [target.position[0], target.position[1], target.position[2]] }, true);
      return;
    }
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
    this.#poiPress = button === 0 && !shift ? { x, y } : null;
  }

  /** 離した: 押下からの移動が 4 px 以内ならクリックを知らせる。 */
  release(x: number, y: number): void {
    const p = this.#poiPress;
    this.#poiPress = null;
    if (p !== null && Math.hypot(x - p.x, y - p.y) <= POI_CLICK_SLOP_PX) this.#deps.pointer?.({ kind: 'click', x, y });
  }

  /** ポインタの移動: ドラッグの間は外し、ドラッグでなければホバーを知らせる。 */
  hover(x: number, y: number): void {
    // 持ち手(クロップの取っ手・計測)が押下を取っている間も外す。
    this.#deps.pointer?.(this.#claimed || (this.#drag !== null && this.#drag.started) ? { kind: 'leave' } : { kind: 'hover', x, y });
  }

  // ---- ホイール ----

  wheel(x: number, y: number, deltaY: number): void {
    if (this.#cam === null || !this.#deps.active()) return;
    this.#motion = null;
    this.#deps.pointer?.({ kind: 'leave' });
    this.#endTransition();
    const state = this.#state;
    if (state?.kind === 'orbit') {
      // 平行投影のオービットは IVION と同じ倍率と縮尺の範囲で距離を変える(詳細設計 §53.4)。
      this.#applyState({ kind: 'orbit', orbit: this.#ortho ? orthoOrbitWheel(state.orbit, deltaY) : orbitWheel(state.orbit, deltaY, this.#deps.orbitMaxDistance()) }, true);
      return;
    }
    const cam = this.#cam;
    const { width, height } = this.#deps.size();
    const lock = this.#lock;
    if (isFlatLock(lock) && !this.#ortho) {
      this.#applyFirstPerson(flatWheel(cam, lock, deltaY, this.#deps.moveSpeed()), true);
      return;
    }
    if (this.#ortho && state?.kind === 'firstPerson') {
      // 一人称の平行投影: 前後に動いても絵が変わらないので、縮尺をカーソルの指す所を保って拡大・縮小する(IVION の倍率と範囲。詳細設計 §53.4)。
      const zoomed = orthoZoomAt(cam, cam.orthoMpp ?? this.#fpOrthoMpp ?? ORTHO_INITIAL_MPP, x, y, width, height, deltaY);
      // トップ・ボトムの固定は高さを変えない(上の向きの僅かな鉛直の成分で動かさない。詳細設計 §60.3)。
      const next: CloudCamera = isFlatLock(lock) ? { ...zoomed, position: [zoomed.position[0], zoomed.position[1], cam.position[2]] } : zoomed;
      this.#fpOrthoMpp = next.orthoMpp ?? null;
      this.#applyFirstPerson(next, true);
      return;
    }
    this.#applyFirstPerson(wheelMove(cam, screenRayDir(cam, x, y, width, height), deltaY, this.#deps.moveSpeed()), true);
  }

  // ---- キー ----

  #accepted(e: NavKeyEvent): boolean {
    const el = e.target as { tagName?: unknown; type?: unknown; isContentEditable?: unknown } | null;
    const focus = focusKind(
      el !== null && typeof el === 'object' && typeof el.tagName === 'string'
        ? { tagName: el.tagName, type: typeof el.type === 'string' ? el.type : undefined, isContentEditable: el.isContentEditable === true }
        : null,
    );
    return keyAccepted({ active: this.#deps.active() && this.#cam !== null, alt: e.altKey, ctrl: e.ctrlKey || e.metaKey, focus, view: this.#state?.kind ?? 'firstPerson' });
  }

  /** ポインタの取り消し(pointercancel)。クリックにしない。取った持ち手(3D モデルのギズモ・再配置、クロップの取っ手、計測)は取り消して押す前の状態へ戻す(途中の変形・箱・点で保存しない。機能設計 §9.5・詳細設計 §10.7・§13.9.2・§14.7.3)。 */
  cancel(): void {
    const pressed = this.#press !== null;
    this.#press = null;
    if (this.#claimed) {
      this.#claimed = false;
      this.#deps.pointerClaim?.cancel();
      return;
    }
    // 取らなかった押下も持ち手へ知らせる(クリックにしない)。
    if (pressed) this.#deps.pointerClaim?.passCancel?.();
    this.up();
  }


  /** keydown。受けたら真(既定の動作は止めた)。取っ手のドラッグ中の Escape は入力欄のフォーカスによらず取り消す。 */
  keydown(e: NavKeyEvent): boolean {
    this.#fast = e.shiftKey;
    const claim = this.#deps.pointerClaim;
    if (e.code === 'Escape' && this.#claimed && claim?.dragging === true) {
      e.preventDefault();
      this.#claimed = false;
      claim.cancel();
      return true;
    }
    if (claim !== undefined && CLAIM_KEYS.includes(e.code) && this.#accepted(e) && claim.key(e.code)) {
      e.preventDefault();
      return true;
    }
    if (e.code === 'Escape') {
      if (this.#accepted(e)) this.#deps.pointer?.({ kind: 'escape' });
      return false;
    }
    if (!isMoveKey(e.code) || !this.#accepted(e)) return false;
    // 固定の間は移動のキーを受けない(既定の動作も止めない。詳細設計 §60.3)。
    if (this.#lock !== 'none') return false;
    e.preventDefault();
    this.#motion = null;
    this.#endTransition();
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
      if (this.#keys.size === 0 || generation !== this.#generation || cam === null || this.#state?.kind === 'orbit') {
        this.#keysRunning = false;
        if (generation !== this.#generation) this.#keys.clear();
        return false;
      }
      const dt = Math.min(MOVE_KEY_MAX_DT, now - this.#lastKeyTime);
      this.#lastKeyTime = now;
      this.#applyFirstPerson(moveByKeys(cam, this.#keys, this.#fast, dt, this.#deps.moveSpeed()), true);
      return true;
    });
  }

  /** canvas の dblclick: 入力が有効なら持ち手へ渡す(詳細設計 §62.22)。持ち手が受けたら真。 */
  dblclick(x: number, y: number): boolean {
    if (!this.#deps.active() || this.#cam === null) return false;
    return this.#deps.pointerClaim?.dblclick?.(x, y) ?? false;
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
      this.down(x, y, e.button, { shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey, alt: e.altKey }, e.pointerId);
    };
    const pointermove = (e: PointerEvent): void => {
      const [x, y] = local(e);
      this.move(x, y);
      this.hover(x, y);
    };
    const pointerup = (e: PointerEvent): void => {
      const [x, y] = local(e);
      // 持ち手(クロップの取っ手・計測)が取った押下は POI のクリックにしない。
      const claimed = this.#claimed;
      this.up(x, y);
      if (claimed) this.#poiPress = null;
      this.release(x, y);
    };
    const pointercancel = (): void => {
      this.#poiPress = null;
      this.cancel();
    };
    const pointerleave = (): void => {
      if (this.#press === null) this.#deps.pointerClaim?.hover(null, null);
      this.#deps.pointer?.({ kind: 'leave' });
    };
    const wheel = (e: WheelEvent): void => {
      if (!this.#deps.active() || this.#cam === null) return;
      e.preventDefault();
      const [x, y] = local(e);
      this.wheel(x, y, e.deltaY);
    };
    const dblclick = (e: MouseEvent): void => {
      const [x, y] = local(e);
      this.dblclick(x, y);
    };
    // ブラウザの右クリックのメニューは出さない(3D 表示のメニューは 3D モデルの持ち手が開く)。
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
    canvas.addEventListener('dblclick', dblclick as EventListener);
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
      canvas.removeEventListener('dblclick', dblclick as EventListener);
      win.removeEventListener('keydown', keydown);
      win.removeEventListener('keyup', keyup);
      win.removeEventListener('blur', blur);
    };
  }
}
