// 正距円筒の表示(詳細設計 §4.39・§4.40・機能設計 §2.28)。平面のシーンと正射影のカメラ・描き方・拡大と移動の入力・2D マスクの写しの口・
// 目盛と読み値を持つ。値の式は equirect-plane.ts の純関数。描き方は scissor を外して全面を地の灰色で消し、窓の矩形に scissor をかけて、
// 畳んだカメラを X 方向に −360・0・+360 ずらした 3 回を消さずに重ねて描く(どの層も 1 組のまま継ぎ目を越えて見える)。3 回は描く順の段ごとに行う。
import { Color, Group, OrthographicCamera, Scene, type WebGLRenderer } from 'three';
import type { Point2 } from '@bundle-editor/core/geometry';
import type { PanoFormat } from '../../shared/pano-geometry.ts';
import {
  COPY_SHIFTS,
  cameraFrustum,
  clampState,
  dragPlane,
  drawable,
  enterState,
  foldLon,
  foldedCamera,
  latLonToScreen,
  planeTicks,
  readLevel,
  scaleOf,
  scissorRect,
  screenToLatLon,
  visiblePlaneRegions,
  zoomAt,
  type PlaneState,
  type PlaneViewSize,
} from './equirect-plane.ts';
import type { PlaneReadout } from '../services/navigation.service.ts';

/** 地の灰色(ViewEngine の背景と同じ色)。 */
export const PLANE_BACKGROUND = 0x2b2d31;

/** 平面が変わったときの知らせ(拡大・移動・ビューの大きさ。R が変わったか・倍率が変わったか)。 */
export interface PlaneChange {
  readonly rChanged: boolean;
  readonly zoomChanged: boolean;
}

export class EquirectView {
  readonly scene = new Scene();
  readonly camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 100);
  /** 描く順の段: タイル(PanoNode の平面の group)・重ね表示(OverlayLayer の平面の group)・編集の層(平面の EditLayer)。 */
  readonly tiles = new Group();
  readonly overlays = new Group();
  readonly edits = new Group();
  #state: PlaneState = enterState(0);
  #view: PlaneViewSize = { width: 1, height: 1 };
  #cursor: readonly [number, number] | null = null;
  readonly #clearColor = new Color();

  constructor() {
    this.scene.add(this.tiles, this.overlays, this.edits);
    this.camera.position.set(0, 0, 10);
    this.camera.lookAt(0, 0, 0);
  }

  get state(): PlaneState {
    return this.#state;
  }

  get view(): PlaneViewSize {
    return this.#view;
  }

  /** 画面の 1 px あたりの度の逆数(s)。 */
  get scale(): number {
    return scaleOf(this.#state, this.#view);
  }

  /** 入るたびに倍率 1・yc 0 にし、xc を通常の表示の水平の向きに合わせる(前の拡大・位置は持ち越さない)。 */
  enter(xc: number): void {
    this.#state = clampState(enterState(xc), this.#view);
  }

  /** 中心の X だけを合わせ直す(地点の移動。倍率と yc は保つ)。 */
  setCenterX(xc: number): void {
    this.#state = clampState({ ...this.#state, xc }, this.#view);
  }

  /** 中心を緯度経度へ(一覧から 2D マスクへ。倍率は保ち、yc は挟む。X は今の xc に最も近い写し)。 */
  centerOn(lat: number, lon: number): void {
    const x0 = -lon;
    const xc = x0 + 360 * Math.round((this.#state.xc - x0) / 360);
    this.#state = clampState({ xc, yc: lat, zoom: this.#state.zoom }, this.#view);
  }

  /** ビューの大きさを合わせる(変わったら挟み直す)。変わったら真。 */
  setViewSize(width: number, height: number): boolean {
    if (width === this.#view.width && height === this.#view.height) return false;
    this.#view = { width: Math.max(0, width), height: Math.max(0, height) };
    this.#state = clampState(this.#state, this.#view);
    return true;
  }

  /** ドラッグで平面を動かす。 */
  drag(dx: number, dy: number): PlaneChange {
    return this.#change(dragPlane(this.#state, dx, dy, this.#view));
  }

  /** ホイールでカーソルを中心に拡大・縮小する。 */
  wheel(px: number, py: number, deltaY: number): PlaneChange {
    return this.#change(zoomAt(this.#state, this.#view, px, py, deltaY));
  }

  #change(next: PlaneState): PlaneChange {
    const before = this.#state;
    this.#state = next;
    return { rChanged: foldedCamera(before).r !== foldedCamera(next).r, zoomChanged: before.zoom !== next.zoom };
  }

  /** カーソルの画面の位置(外れたら null)。 */
  setCursor(cursor: readonly [number, number] | null): void {
    this.#cursor = cursor;
  }

  /** 画面の px → [緯度, 続けた経度](窓の外は null)。 */
  latLon(x: number, y: number): Point2 | null {
    return screenToLatLon(this.#state, this.#view, x, y);
  }

  /** [緯度, 経度] → 画面の px(窓の中で最も近い写し。窓の外は null)。 */
  screen(lat: number, lon: number): readonly [number, number] | null {
    return latLonToScreen(this.#state, this.#view, lat, lon);
  }

  /** 読む段(画素比は物理 px の換算)。 */
  readLevel(format: PanoFormat, pixelRatio: number, bottomWidth: number, levelCount: number): number {
    return readLevel(format, this.scale, pixelRatio, bottomWidth, levelCount);
  }

  /** 見えている区画(中心に近い順)。 */
  visibleRegions(format: PanoFormat): number[] {
    return visiblePlaneRegions(format, this.#state, this.#view);
  }

  /** 平面の読み値(倍率・カーソルの緯度経度・目盛)。 */
  readout(): PlaneReadout {
    const c = this.#cursor;
    const ll = c === null ? null : this.latLon(c[0], c[1]);
    return { zoom: this.#state.zoom, cursor: ll === null ? null : [ll[0], foldLon(ll[1])], ticks: planeTicks(this.#state, this.#view) };
  }

  /** 平面を描く(scissor を外して全面を地の灰色で消し、窓の矩形に scissor をかけて 3 回重ねて描き、scissor を外す)。 */
  render(renderer: WebGLRenderer): void {
    const view = this.#view;
    if (!drawable(view)) return;
    const s = this.scale;
    const f = cameraFrustum(view, s);
    this.camera.left = f.left;
    this.camera.right = f.right;
    this.camera.top = f.top;
    this.camera.bottom = f.bottom;
    this.camera.updateProjectionMatrix();
    const cam = foldedCamera(this.#state);
    renderer.getClearColor(this.#clearColor);
    const alpha = renderer.getClearAlpha();
    const autoClear = renderer.autoClear;
    renderer.setScissorTest(false);
    renderer.setClearColor(PLANE_BACKGROUND, 1);
    renderer.clear();
    const sc = scissorRect(this.#state, view);
    renderer.setScissor(sc.x, sc.y, sc.width, sc.height);
    renderer.setScissorTest(true);
    renderer.autoClear = false;
    // 描く順の段(タイル → 重ね表示 → 編集の層)ごとに 3 回描く。段をまたいで写しを描くと、後の写しのタイルが前の写しの線・ハンドルを
    // 塗りつぶすため(写しどうしは窓の中で重ならないので、同じ段の 3 回は互いを消さない)。
    const tiers = [this.tiles, this.overlays, this.edits];
    const visible = tiers.map((t) => t.visible);
    try {
      for (const tier of tiers) {
        for (const t of tiers) t.visible = t === tier;
        for (const shift of COPY_SHIFTS) {
          this.camera.position.set(cam.x + shift, cam.y, 10);
          this.camera.updateMatrixWorld();
          renderer.render(this.scene, this.camera);
        }
      }
    } finally {
      tiers.forEach((t, i) => (t.visible = visible[i] as boolean));
      renderer.autoClear = autoClear;
      renderer.setScissorTest(false);
      renderer.setClearColor(this.#clearColor, alpha);
    }
  }

  /**
   * 拡大と移動の入力(詳細設計 §4.40)。移動は、通常の表示で見回しになる左ドラッグ(編集のポインタが止めなかったもの)と、どの道具でも右ドラッグ。
   * ホイールはいつも拡大・縮小。右ドラッグの間のコンテキストメニューは出さない。解除の関数を返す。
   */
  attachInput(element: HTMLElement, isActive: () => boolean, onChange: (change: PlaneChange) => void, onCursor: () => void): () => void {
    let dragging: { x: number; y: number } | null = null;
    const local = (e: MouseEvent): [number, number] => {
      const r = element.getBoundingClientRect();
      return [e.clientX - r.left, e.clientY - r.top];
    };
    const down = (e: PointerEvent): void => {
      if (!isActive() || (e.button !== 0 && e.button !== 2)) return;
      dragging = { x: e.clientX, y: e.clientY };
    };
    const move = (e: PointerEvent): void => {
      if (!isActive()) return;
      if (dragging !== null) {
        const change = this.drag(e.clientX - dragging.x, e.clientY - dragging.y);
        dragging = { x: e.clientX, y: e.clientY };
        onChange(change);
      }
      if (e.target === element) {
        // 押している間はポインタを捕まえるので(§4.32.2)、target が element でも窓の外のことがある。読み値に窓の外の緯度経度を出さない。
        const [x, y] = local(e);
        this.setCursor(x >= 0 && y >= 0 && x < this.#view.width && y < this.#view.height ? [x, y] : null);
        onCursor();
      }
    };
    const up = (): void => {
      dragging = null;
    };
    const leave = (): void => {
      if (!isActive()) return;
      this.setCursor(null);
      onCursor();
    };
    const wheel = (e: WheelEvent): void => {
      if (!isActive()) return;
      e.preventDefault();
      const [x, y] = local(e);
      onChange(this.wheel(x, y, e.deltaY));
    };
    const menu = (e: MouseEvent): void => {
      if (isActive()) e.preventDefault();
    };
    element.addEventListener('pointerdown', down);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    element.addEventListener('pointerleave', leave);
    element.addEventListener('wheel', wheel, { passive: false });
    element.addEventListener('contextmenu', menu);
    return () => {
      element.removeEventListener('pointerdown', down);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      element.removeEventListener('pointerleave', leave);
      element.removeEventListener('wheel', wheel);
      element.removeEventListener('contextmenu', menu);
    };
  }
}
