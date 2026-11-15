// プライマリ以外の 3D 表示のペインの視点(詳細設計 §58.16、機能設計 §58.14)。WebGL を持たない。
// 透視と平行投影のカメラと CloudNavigator を持ち、ペインの設定(投影・カメラの種類・ビューの固定・向き)を当てる。動かし方は SiteViewController の
// 視点の置き方(#placeLock・#matchCameraKind・#syncProjection・orient・#fit)を写したもので、計測・平面図・POI・プレート・3D モデル・クロップの取っ手は持たない。
// サイド・バードの固定の中心は呼び手(Pane3d)が §58.13 の規則で求めて setLockCenter で渡す(null ならサイトの箱の中心)。
// 飛ぶ操作で固定が解けたら操作の種類を設定の nav へ戻し、lockChanged('none') で呼び手へ知らせる(保存は呼び手。view-lock 詳細設計 §60.5)。
// パノラマの表示の間はナビゲータを止め、カメラを撮影位置に置いて見回し(look)と画角(zoomFov)だけを受ける。球と写真は呼び手が持つ。
import type { OrthographicCamera, PerspectiveCamera } from 'three';
import type { ElevationFacing, PaneView3dSetting } from '../../shared/bridge-api.ts';
import type { Box3, Vec3 } from '../../shared/node-box.ts';
import { CloudNavigator } from './cloud-navigator.ts';
import { type CloudCamera, ORTHO_INITIAL_MPP, add, depthMatchingMpp, look, orthoDistanceMatching, orthoDistanceOf, orthoMppAt, orthoMppMatching, scale, viewDirection, wrapYaw } from './cloud-camera.ts';
import { type OrientButton, orientAngles, orientCenter, orientDistance, orientFirstPerson, orientOrbit } from './cloud-preset.ts';
import { type CropBox, type OrientedBox, cropCorners } from './crop-box.ts';
import { FACING_YAW } from './elevation-camera.ts';
import { boxCorners, fitBoxView, fitOrbitState } from './fit-box.ts';
import type { LodCamera, LodLimits } from './lod-selector.ts';
import { ORBIT_MIN_DISTANCE, clampOrthoDistance, orbitKeeping, orbitMaxDistance, orbitToCamera, orbitView } from './orbit-camera.ts';
import { PANO_PITCH_LIMIT, PANO_WHEEL_DEG } from './pano-look.ts';
import { DEFAULT_FAR_M, FIT_FOV_DEG, FIT_NEAR_M, FIT_YAW_DEG, farPlane, fitView, moveSpeed, panDepth } from './site-fit.ts';
import { type ViewLock, boxCenter, flatLockCamera, isFlatLock, isOrbitLock, lockOrbit } from './view-lock.ts';
import { type ViewEngine, createOrthoViewCamera, createViewCamera, writeOrthoCamera } from './view-engine.ts';

/** パノラマの表示の画角の範囲(度。zoomFov で挟む)。 */
export const PANE_PANO_FOV = { min: 30, max: 100 } as const;

export interface PaneViewDeps {
  readonly frames: Pick<ViewEngine, 'onBeforeRender' | 'requestRender'>;
  /** ペインの大きさ(CSS px)。 */
  size(): { readonly width: number; readonly height: number };
  now(): number;
  /** サイトの箱(共有の CloudView.bounds()。まだ無ければ null)。 */
  bounds(): Box3 | null;
  /** 視点が変わった(選び直しを求めるなど)。byUser は利用者の操作か。 */
  changed?(cam: CloudCamera, byUser: boolean): void;
  /** 設定の外で固定が変わった(飛ぶ操作で解けた。view-lock 詳細設計 §60.5)。呼び手が設定へ保存する。 */
  lockChanged?(lock: ViewLock): void;
}

export class PaneView {
  readonly camera: PerspectiveCamera = createViewCamera();
  readonly orthoCamera: OrthographicCamera = createOrthoViewCamera();
  readonly navigator: CloudNavigator;
  readonly #deps: PaneViewDeps;
  /** 当てる設定と向き(パノラマの表示の間も覚え、閉じたら当て直す)。 */
  #view: PaneView3dSetting | null = null;
  #facing: ElevationFacing = 'north';
  /** 呼び手が渡したサイド・バードの固定の中心(null ならサイトの箱の中心)。 */
  #center: Vec3 | null = null;
  /** 直前に写した平行投影の CloudCamera(透視なら null。大きさの変更で範囲を当て直す)。 */
  #orthoCam: CloudCamera | null = null;
  #panoOn = false;
  #panoId: number | null = null;
  /** パノラマへ入る前の点群の画角(閉じたら戻す)。 */
  #cloudFov: number | null = null;
  #disposed = false;

  constructor(deps: PaneViewDeps) {
    this.#deps = deps;
    this.navigator = new CloudNavigator({
      frames: deps.frames,
      camera: this.camera,
      size: () => deps.size(),
      now: () => deps.now(),
      active: () => !this.#disposed && !this.#panoOn && this.navigator.state !== null,
      panDepth: () => {
        const box = deps.bounds();
        const cam = this.navigator.camera;
        return box === null || cam === null ? null : panDepth(cam.position, box);
      },
      moveSpeed: () => {
        const box = deps.bounds();
        const cam = this.navigator.camera;
        return box === null || cam === null ? 1 : moveSpeed(cam.position, box);
      },
      orbitMaxDistance: () => {
        const box = deps.bounds();
        return box === null ? Number.POSITIVE_INFINITY : orbitMaxDistance(box, this.aspect());
      },
      changed: (cam, byUser) => {
        this.#updateFar(cam);
        deps.changed?.(cam, byUser);
      },
      // 平行投影の CloudCamera は平行投影のカメラへペインの大きさ(px)で写す(詳細設計 §53.6 と同じ)。
      projected: (cam) => {
        this.#orthoCam = cam.orthoMpp === undefined ? null : cam;
        const s = deps.size();
        if (this.#orthoCam !== null) writeOrthoCamera(this.#orthoCam, this.orthoCamera, s.width, s.height);
      },
      // 飛ぶ操作で固定が解けた: 操作の種類を設定の nav へ戻して知らせる(view-lock 詳細設計 §60.5)。
      lockReleased: () => {
        this.#matchCameraKind();
        deps.lockChanged?.('none');
      },
    });
  }

  /** 描くカメラ: 平行投影を選んでいてパノラマの表示でない間は平行投影のカメラ、そうでなければ透視のカメラ。 */
  get activeCamera(): PerspectiveCamera | OrthographicCamera {
    return this.#orthoActive() ? this.orthoCamera : this.camera;
  }

  /** 今描いている CloudCamera(視点が無ければ null)。 */
  get cloudCamera(): CloudCamera | null {
    return this.navigator.camera;
  }

  get panoOn(): boolean {
    return this.#panoOn;
  }

  /** 開いているパノラマ(点群の表示の間は null)。 */
  get panoId(): number | null {
    return this.#panoId;
  }

  aspect(): number {
    const s = this.#deps.size();
    return s.width / Math.max(1, s.height);
  }

  /** ペインの高さ(CSS px)。平行投影の縮尺と見える高さの換算に使う。 */
  #heightPx(): number {
    return this.#deps.size().height;
  }

  /**
   * ペインの大きさをカメラへ当てる(描くたびに呼ぶ)。透視の aspect と平行投影の範囲(縮尺 × ペインの px)を合わせる。
   * 視点がまだ無く、サイトの箱が届いていて設定を受けていれば、ここで収める(箱は設定より後に届くことがある)。
   */
  syncSize(): void {
    if (this.#disposed) return;
    const aspect = this.aspect();
    if (this.camera.aspect !== aspect) {
      this.camera.aspect = aspect;
      this.camera.updateProjectionMatrix();
    }
    const s = this.#deps.size();
    if (this.#orthoCam !== null) writeOrthoCamera(this.#orthoCam, this.orthoCamera, s.width, s.height);
    if (this.navigator.state === null && this.#view !== null && !this.#panoOn) this.fit();
  }

  /**
   * 設定を当てる(詳細設計 §58.16)。投影 → ビューの固定 → カメラの種類の順に、今のナビゲータの状態と違うものだけを当てる。
   * サイド・バードの固定へ入るとき・向きが変わったときは方位を向き(FACING_YAW)にする。視点がまだ無ければ fit で置く。パノラマの表示の間は覚えるだけ。
   */
  setState(view: PaneView3dSetting, facing: ElevationFacing): void {
    const facingChanged = facing !== this.#facing;
    this.#view = view;
    this.#facing = facing;
    if (this.#panoOn || this.#disposed) return;
    this.#apply(facingChanged);
  }

  #apply(facingChanged: boolean): void {
    const view = this.#view;
    if (view === null) return;
    const ortho = view.projection === 'ortho';
    const lock: ViewLock = view.viewLock;
    if (this.navigator.state === null) {
      this.navigator.setOrtho(ortho);
      this.navigator.setViewLock(lock);
      this.fit();
      return;
    }
    this.navigator.cancel();
    if (this.navigator.ortho !== ortho) this.#syncProjection(ortho);
    if (this.navigator.viewLock !== lock) {
      this.navigator.setViewLock(lock);
      if (lock === 'none') this.#matchCameraKind();
      else this.#placeLock(lock, false, FACING_YAW[this.#facing]);
    } else if (isOrbitLock(lock) && facingChanged) this.#placeLock(lock, false, FACING_YAW[this.#facing]);
    if (lock === 'none' && this.navigator.state?.kind !== view.nav) this.#matchCameraKind();
  }

  /** サイド・バードの固定の中心(null ならサイトの箱の中心)。サイド・バードの固定の間は距離・方位・仰角を保って注視点だけを移す。 */
  setLockCenter(center: Vec3 | null): void {
    this.#center = center;
    if (!isOrbitLock(this.navigator.viewLock) || this.#panoOn) return;
    const state = this.navigator.state;
    const c = this.#lockCenter();
    if (state?.kind !== 'orbit' || c === null) return;
    const t = state.orbit.target;
    if (t[0] === c[0] && t[1] === c[1] && t[2] === c[2]) return;
    this.navigator.setOrbit({ ...state.orbit, target: c }, false);
  }

  /** 全体を表示: サイトの箱を収める。固定の間は固定の向きのまま、オービットは今の方位(最初は FIT_YAW_DEG)、一人称は初期の視点。箱が無ければ偽。 */
  fit(): boolean {
    const box = this.#deps.bounds();
    const view = this.#view;
    if (box === null || view === null || this.#panoOn || this.#disposed) return false;
    this.navigator.cancel();
    const lock = this.navigator.viewLock;
    const had = this.navigator.camera !== null;
    if (had && lock !== 'none') {
      this.#placeLock(lock, true);
      return true;
    }
    if (view.nav === 'orbit') {
      const o = orbitView(box, this.aspect(), this.navigator.camera?.yaw ?? FIT_YAW_DEG);
      // 平行投影は、注視点の物が透視と同じ見かけになる縮尺の距離にする(SiteViewController の #fit と同じ)。
      this.navigator.setOrbit(this.#orthoActive() ? { ...o, distance: orthoDistanceMatching(o.fov, o.distance, this.#heightPx()) } : o, false);
    }
    else {
      const cam = fitView(box, this.aspect()).camera;
      // 平行投影の一人称は、サイトの箱の中心の奥行きの見かけが透視と同じになる縮尺で置く(SiteViewController の #setFirstPerson と同じ)。
      if (this.#orthoActive()) this.navigator.setOrtho(true, orthoMppMatching(cam.fov, orbitKeeping(cam, boxCenter(box)).distance, this.#heightPx()));
      this.navigator.set(cam);
    }
    // 最初の視点は固定の向きで収め直す(サイドは向きの方位)。
    if (!had && lock !== 'none') this.#placeLock(lock, true, FACING_YAW[this.#facing]);
    return true;
  }

  /**
   * 帯の「全体を表示」(詳細設計 §5.6.1・§58.16): 今の向きのまま、効いているクロップの箱(crop)か、無ければサイトの箱を画面にちょうど収める。
   * 種類は変えない。固定の間は固定の向きで収める。視点がまだ無ければ fit。箱が無い・パノラマの表示の間は偽。
   */
  fitBox(crop: CropBox | null): boolean {
    const state = this.navigator.state;
    if (state === null) return this.fit();
    const box = this.#deps.bounds();
    if (box === null || this.#view === null || this.#panoOn || this.#disposed) return false;
    this.navigator.cancel();
    const corners = crop === null ? boxCorners(box) : cropCorners(crop);
    const lock = this.navigator.viewLock;
    if (lock !== 'none') {
      this.#placeLock(lock, true, undefined, corners);
      return true;
    }
    const cam = state.kind === 'orbit' ? orbitToCamera(state.orbit) : state.cam;
    const f = fitBoxView(corners, cam, this.aspect(), this.#orthoActive() ? this.#heightPx() : null);
    if (state.kind === 'orbit') this.navigator.setOrbit(fitOrbitState(state.orbit, f, false), false);
    else {
      if (f.orthoMpp !== null) this.navigator.setOrtho(true, f.orthoMpp);
      this.navigator.set(f.camera);
    }
    return true;
  }

  /** 向きのボタン(cloud-preset.ts)。中心はサイドの固定の中心(効いている箱の中心かサイトの箱の中心)。視点が無い・固定の間・パノラマの表示の間は偽。 */
  orient(button: OrientButton): boolean {
    const state = this.navigator.state;
    const cam = this.navigator.camera;
    if (state === null || cam === null || this.#panoOn || this.navigator.viewLock !== 'none') return false;
    this.navigator.cancel();
    this.navigator.blur();
    const center = orientCenter(cam, this.#lockCenter(), null, state.kind === 'orbit' ? state.orbit.target : null);
    const { yaw, pitch } = orientAngles(cam, button);
    const distance = orientDistance(cam, center);
    if (state.kind === 'orbit') {
      const box = this.#deps.bounds();
      const max = box === null ? Number.POSITIVE_INFINITY : orbitMaxDistance(box, this.aspect());
      this.navigator.setOrbit(orientOrbit(cam, center, yaw, pitch, distance, max), false);
    } else this.navigator.set(orientFirstPerson(cam, center, yaw, pitch, distance));
    return true;
  }

  // ---- パノラマの表示 ----

  /**
   * パノラマの表示へ入る(移る): 押している途中の操作を取り消し、固定を外し、透視で撮影位置から look(無ければ今の向き)を見る一人称に置く。
   * 入る前の点群の画角を覚える(移るときは覚え直さない)。
   */
  openPano(p: { readonly imageId: number; readonly position: Vec3 }, lookAt?: { readonly yaw: number; readonly pitch: number }): void {
    if (this.#disposed) return;
    const cam = this.navigator.camera;
    if (!this.#panoOn) this.#cloudFov = cam?.fov ?? null;
    this.navigator.cancel();
    this.navigator.blur();
    this.#panoOn = true;
    this.#panoId = p.imageId;
    this.navigator.setViewLock('none');
    this.navigator.setOrtho(false);
    const yaw = lookAt?.yaw ?? cam?.yaw ?? 0;
    const pitch = lookAt?.pitch ?? cam?.pitch ?? 0;
    const fov = clamp(cam?.fov ?? FIT_FOV_DEG, PANE_PANO_FOV.min, PANE_PANO_FOV.max);
    this.navigator.set({ position: [p.position[0], p.position[1], p.position[2]], yaw: wrapYaw(yaw), pitch: clamp(pitch, -PANO_PITCH_LIMIT, PANO_PITCH_LIMIT), fov });
  }

  /** 見回し(cloud-camera.ts の look。位置は変えない)。パノラマの表示の間だけ。 */
  look(dx: number, dy: number, widthPx: number): void {
    const cam = this.navigator.camera;
    if (!this.#panoOn || cam === null) return;
    const next = look(cam, dx, dy, widthPx);
    this.navigator.set({ ...next, pitch: clamp(next.pitch, -PANO_PITCH_LIMIT, PANO_PITCH_LIMIT) });
  }

  /** ホイールで画角を変える(deltaY が正で広げる。PANE_PANO_FOV に挟む)。パノラマの表示の間だけ。 */
  zoomFov(deltaY: number): void {
    const cam = this.navigator.camera;
    if (!this.#panoOn || cam === null) return;
    const fov = clamp(cam.fov + deltaY * PANO_WHEEL_DEG, PANE_PANO_FOV.min, PANE_PANO_FOV.max);
    if (fov !== cam.fov) this.navigator.set({ ...cam, fov });
  }

  /** 点群の表示へ戻る: 撮影位置の一人称(画角は入る前のもの)に置き、設定(投影・固定・カメラの種類)を当て直す。 */
  closePano(): void {
    if (!this.#panoOn) return;
    this.#panoOn = false;
    this.#panoId = null;
    const cam = this.navigator.camera;
    if (cam !== null) this.navigator.set({ ...cam, fov: this.#cloudFov ?? cam.fov });
    this.#cloudFov = null;
    this.#apply(true);
  }

  /** 選び直しの口(点群の表示の間だけ。パノラマの表示・視点が無い間は null)。crop を省けば選び直しのクロップの引数を使う。 */
  lodView(heightPx: number, crop: OrientedBox | null | undefined, limits?: LodLimits, budget?: number): LodCamera | null {
    if (this.#panoOn || this.#disposed || this.navigator.camera === null) return null;
    const camera = this.activeCamera;
    const base: LodCamera = crop === undefined ? { camera, height: heightPx } : { camera, height: heightPx, crop };
    return { ...base, ...(limits === undefined ? {} : { limits }), ...(budget === undefined ? {} : { budget }) };
  }

  dispose(): void {
    this.#disposed = true;
    this.navigator.cancel();
    this.navigator.blur();
    this.navigator.clear();
  }

  // ---- 内部 ----

  #orthoActive(): boolean {
    return this.#view?.projection === 'ortho' && !this.#panoOn;
  }

  /** サイド・バードの固定と向きのボタンの中心: 渡された中心、無ければサイトの箱の中心。 */
  #lockCenter(): Vec3 | null {
    if (this.#center !== null) return this.#center;
    const box = this.#deps.bounds();
    return box === null ? null : boxCenter(box);
  }

  /**
   * 固定の視点を置く(SiteViewController の #placeLock と同じ式。fit なら箱を収める)。サイド・バードの方位は yaw(省けば今の方位)。
   * トップ・ボトムは中心の真上(真下)の一人称、サイド・バードは中心の周りの固定の仰角のオービット(距離は平行投影なら縮尺 × 300、オービットなら今の距離、それ以外は収める距離)。
   */
  #placeLock(lock: Exclude<ViewLock, 'none'>, fit: boolean, yaw?: number, corners?: readonly Vec3[]): void {
    const cam = this.navigator.camera;
    const state = this.navigator.state;
    const box = this.#deps.bounds();
    if (cam === null || state === null || box === null) return;
    const ortho = this.#orthoActive();
    const orthoPx = ortho ? this.#heightPx() : null;
    const aspect = this.aspect();
    if (isFlatLock(lock)) {
      if (fit && corners !== undefined) {
        // 帯の「全体を表示」: 固定の向きのまま頂点を画面にちょうど収める(詳細設計 §5.6.1)。
        const f = fitBoxView(corners, flatLockCamera(cam, lock, boxCenter(box)), aspect, orthoPx);
        if (f.orthoMpp !== null) this.navigator.setOrtho(true, f.orthoMpp);
        this.navigator.setFirstPerson(flatLockCamera({ ...cam, position: [f.center[0], f.center[1], lock === 'top' ? f.center[2] + f.distance : f.center[2] - f.distance] }, lock, f.center), false);
        return;
      }
      if (fit) {
        const c = boxCenter(box);
        const d = fitView(box, aspect, cam.fov).distance;
        if (ortho) this.navigator.setOrtho(true, orthoMppMatching(cam.fov, d, this.#heightPx()));
        this.navigator.setFirstPerson(flatLockCamera({ ...cam, position: [c[0], c[1], lock === 'top' ? c[2] + d : c[2] - d] }, lock, c), false);
        return;
      }
      const focus = orientCenter(cam, this.#lockCenter(), null, state.kind === 'orbit' ? state.orbit.target : null);
      if (ortho && cam.orthoMpp !== undefined) this.navigator.setOrtho(true, cam.orthoMpp);
      this.navigator.setFirstPerson(flatLockCamera(cam, lock, focus), false);
      return;
    }
    const center = this.#lockCenter();
    if (center === null) return;
    const fitView0 = fitView(box, aspect, cam.fov).distance;
    // 平行投影は、収める距離の物が透視と同じ見かけになる縮尺の距離にする(SiteViewController の #placeLock と同じ)。
    const fitDistance = ortho ? orthoDistanceMatching(cam.fov, fitView0, this.#heightPx()) : fitView0;
    const tight = fit && corners !== undefined ? fitBoxView(corners, orbitToCamera(lockOrbit(lock, center, yaw ?? cam.yaw, 1, cam.fov)), aspect, orthoPx).distance : fitDistance;
    const d = fit ? tight : ortho && cam.orthoMpp !== undefined ? orthoDistanceOf(cam.orthoMpp) : state.kind === 'orbit' ? state.orbit.distance : fitDistance;
    const max = Math.max(ORBIT_MIN_DISTANCE, orbitMaxDistance(box, aspect));
    // 平行投影の間は縮尺の範囲になる距離、透視は 0.5 m〜オービットの距離の上限に挟む(SiteViewController の #placeLock と同じ)。
    this.navigator.setOrbit(lockOrbit(lock, center, yaw ?? cam.yaw, ortho ? clampOrthoDistance(d) : Math.max(ORBIT_MIN_DISTANCE, Math.min(max, d)), cam.fov), false);
  }

  /** 視点を動かさずに操作をカメラの種類へ合わせる(SiteViewController の #matchCameraKind と同じ。平行投影の間は縮尺を保つ)。 */
  #matchCameraKind(): void {
    const state = this.navigator.state;
    const kind = this.#view?.nav;
    const box = this.#deps.bounds();
    if (state === null || kind === undefined || box === null) return;
    const ortho = this.#orthoActive();
    if (kind === 'orbit') {
      if (state.kind !== 'firstPerson') return;
      const o = orbitKeeping(state.cam, this.#lockCenter() ?? boxCenter(box));
      const m = this.navigator.firstPersonOrthoMpp;
      this.navigator.setOrbit(ortho && m !== null ? { ...o, distance: orthoDistanceOf(m) } : o, false);
    } else if (state.kind === 'orbit') {
      if (ortho) this.navigator.setOrtho(true, orthoMppAt(state.orbit.distance));
      this.navigator.setFirstPerson(orbitToCamera(state.orbit), false);
    }
  }

  /**
   * 投影を替える(SiteViewController の #syncProjection の控えを持たない版)。平行投影へは IVION と同じ縮尺で始める: 一人称は ORTHO_INITIAL_MPP、
   * 固定の無いオービットは注視点と向きを保って距離をその縮尺の距離にし、サイド・バードの固定は距離のまま。
   * 透視へは、一人称なら中心の見かけを保つ位置へ視線に沿って動かし、固定なしのオービットで一人称の種類なら今の視点の一人称へ戻す。
   */
  #syncProjection(ortho: boolean): void {
    const before = this.navigator.state;
    const box = this.#deps.bounds();
    if (before === null || box === null) {
      this.navigator.setOrtho(ortho);
      return;
    }
    const center = this.#lockCenter() ?? boxCenter(box);
    if (ortho) {
      this.navigator.setOrtho(true, before.kind === 'firstPerson' ? ORTHO_INITIAL_MPP : undefined);
      if (before.kind === 'orbit') {
        const distance = this.navigator.viewLock !== 'none' ? clampOrthoDistance(before.orbit.distance) : orthoDistanceOf(ORTHO_INITIAL_MPP);
        if (distance !== before.orbit.distance) this.navigator.setOrbit({ ...before.orbit, distance }, false);
      }
      return;
    }
    const mpp = this.navigator.firstPersonOrthoMpp;
    this.navigator.setOrtho(false);
    if (before.kind === 'firstPerson') {
      if (mpp === null) return;
      const cam = before.cam;
      const t = orbitKeeping(cam, center).distance;
      const d = depthMatchingMpp(mpp, cam.fov, this.#heightPx());
      this.navigator.set({ ...cam, position: add(cam.position, scale(viewDirection(cam), t - d)) });
      return;
    }
    if (this.#view?.nav === 'firstPerson' && this.navigator.viewLock === 'none') this.navigator.setFirstPerson(orbitToCamera(before.orbit), false);
  }

  /** 透視のカメラの遠い面をサイトの箱の最も遠い点までに合わせる(平行投影のカメラは writeOrthoCamera が置く)。 */
  #updateFar(cam: CloudCamera): void {
    const box = this.#deps.bounds();
    this.camera.near = FIT_NEAR_M;
    this.camera.far = box === null ? DEFAULT_FAR_M : farPlane(cam.position, box);
    this.camera.updateProjectionMatrix();
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}
