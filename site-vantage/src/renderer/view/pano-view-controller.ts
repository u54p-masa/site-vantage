// 3D 表示の中のパノラマの表示(詳細設計 §21.4.3、機能設計 §20.3)。写真の球・パノラマの位置の印・見回しの入力を持ち、
// SiteViewController に点群を隠させ、視点(CloudNavigator の一人称の視点)を撮影位置へ置く。
// 入力は window の捕捉の段で受け、canvas の上のものだけを見る。パノラマの表示の間は 3D 表示のポインタ・ホイール・キーを止め
// (選択・編集・メニュー・計測の点の追加を起こさない)、点群の表示の間は印の上の押下・クリック・ダブルクリックとホバーだけを見る
// (印のクリックは点群の表示のまま撮影位置へ動く。機能設計 §20.3.7)。印は床の円盤(pano-discs.ts。mmview2 の高さ別表示の形)。
// DOM と WebGL の配線なので単体試験のカバレッジに数えない(式は pano-look.ts、円盤の当たりは height-band.ts)。
import type { Vec3Tuple } from '../../shared/ai-api.ts';
import type { ViewPano } from '../../shared/viewer-api.ts';
import type { CloudCamera, Vec3 } from './cloud-camera.ts';
import { CLICK_MOVE_PX } from './constants.ts';
import { type ScreenDisc, pickDisc } from './height-band.ts';
import { type DiscDraw, PanoDiscs } from './pano-discs.ts';
import { type PanoLook, dragLook, panoCamera, wheelLook } from './pano-look.ts';
import { PanoSphere } from './pano-sphere.ts';
import type { SiteViewController } from './site-view-controller.ts';
import type { ViewEngine } from './view-engine.ts';

export interface PanoViewDeps {
  readonly engine: Pick<ViewEngine, 'scene' | 'camera' | 'width' | 'height' | 'requestRender' | 'beforeEachRender' | 'pixelRatio'>;
  readonly site: Pick<SiteViewController, 'navigator' | 'setPanoMode' | 'panoOn' | 'setCamera' | 'setLook' | 'cameraKind'>;
  readonly events: {
    /** パノラマの表示で隣の印を押した。 */
    pick(imageId: number): void;
    /** パノラマの表示で Escape を押した。 */
    back(): void;
    /** 点群の表示で印をクリック・ダブルクリックした(点群の表示のまま撮影位置へ動く)。 */
    visit(imageId: number): void;
    /** パノラマの表示でダブルクリックした(その位置の POI の印へ移る。詳細設計 §39.4)。 */
    poiDouble?(x: number, y: number): void;
  };
  /** 点群の表示の印を受けない間(計測の道具・体積の計測・メッシュ化の面の選択・3D モデルの再配置・AI のラベル付けの印の選び)。 */
  readonly blocked: () => boolean;
}

export class PanoViewController {
  readonly #deps: PanoViewDeps;
  readonly #sphere: PanoSphere;
  readonly #markers: PanoDiscs;
  #current: ViewPano | null = null;
  #look: PanoLook | null = null;
  #cloud: readonly DiscDraw[] = [];
  #neighbours: readonly DiscDraw[] = [];
  #drawCloud = true;
  readonly #off: (() => void)[] = [];

  constructor(deps: PanoViewDeps) {
    this.#deps = deps;
    this.#sphere = new PanoSphere(deps.engine.scene);
    this.#markers = new PanoDiscs(deps.engine.scene);
    this.#off.push(
      deps.engine.beforeEachRender(() => {
        this.#markers.update(deps.engine.camera, deps.engine.height);
        if (!this.#sphere.visible) return;
        const camera = deps.engine.camera;
        const p = camera.position;
        this.#sphere.place([p.x, p.y, p.z], (camera.near + camera.far) / 2);
      }),
    );
  }

  get look(): PanoLook | null {
    return this.#look;
  }

  get current(): ViewPano | null {
    return this.#current;
  }

  /** 点群の視点(パノラマの表示の間はパノラマの視点)。 */
  cloudCamera(): CloudCamera | null {
    return this.#deps.site.navigator.camera;
  }

  /** 点群の表示のまま、今の向きと画角を保って position へ動かす(印のクリック。機能設計 §20.3.7。地図のクリックの移動と同じ flyTo の動き)。 */
  visit(position: Vec3Tuple): void {
    const nav = this.#deps.site.navigator;
    const cam = nav.camera;
    if (this.#current !== null || cam === null) return;
    nav.flyTo({ ...cam, position: [position[0], position[1], position[2]] });
    this.#deps.engine.requestRender();
  }

  /** パノラマの表示へ入る(点群の表示から、または別のパノラマから)。 */
  enter(pano: ViewPano, look: PanoLook, image: ImageBitmap): void {
    const site = this.#deps.site;
    if (!site.panoOn && site.cameraKind === 'orbit') site.setCamera('firstPerson', false);
    site.navigator.cancel();
    this.#current = pano;
    this.#look = look;
    site.setLook(panoCamera(pano, look));
    site.setPanoMode(true);
    this.#sphere.setImage(image);
    this.#sphere.setQuaternion(pano.quaternion);
    this.#sphere.visible = true;
    this.#drawMarkers();
  }

  /** 今のパノラマの写真の差し替え(違う ID は捨てる)。 */
  setImage(imageId: number, image: ImageBitmap): void {
    if (this.#current?.imageId !== imageId) {
      image.close();
      return;
    }
    this.#sphere.setImage(image);
    this.#deps.engine.requestRender();
  }

  /** 点群の表示へ戻る(視点は撮影位置・向き・画角のまま)。 */
  exit(): void {
    if (this.#current === null) return;
    this.#current = null;
    this.#look = null;
    this.#sphere.visible = false;
    this.#deps.site.setPanoMode(false);
    this.#drawMarkers();
  }

  /**
   * 点群の表示の印と、パノラマの表示の隣の印(どちらも床の円盤)。drawCloud が偽なら点群の表示の印を描かない(AI のラベル付けの層が同じ位置に
   * 描いている)が、クリックとメニューの当たりには使う。
   */
  setMarkers(cloud: readonly DiscDraw[], neighbours: readonly DiscDraw[], drawCloud = true): void {
    this.#cloud = cloud;
    this.#neighbours = neighbours;
    this.#drawCloud = drawCloud;
    this.#drawMarkers();
  }

  #drawMarkers(): void {
    if (this.#current !== null) this.#markers.setDiscs(this.#neighbours);
    else this.#markers.setDiscs(this.#cloud, this.#drawCloud);
    this.#deps.engine.requestRender();
  }

  /** 今の表示の印の画面の位置と半径(試験の口と押した印の判定が使う)。 */
  screenMarkers(): ScreenDisc[] {
    if (this.#deps.site.navigator.camera === null) return [];
    const { camera, width, height } = this.#deps.engine;
    return this.#markers.screenDiscs(camera, width, height);
  }

  /** 位置 (x, y) の印(カーソルが入っている円盤のうち最も手前)。 */
  markerAt(x: number, y: number): number | null {
    return pickDisc(this.screenMarkers(), x, y);
  }

  /** ホバーの円盤と飾り(試験の口)。 */
  get hover(): { readonly id: number | null; readonly decor: boolean } {
    return { id: this.#markers.hover, decor: this.#markers.decorShown };
  }

  #setLook(look: PanoLook): void {
    const pano = this.#current;
    if (pano === null) return;
    this.#look = look;
    this.#deps.site.setLook(panoCamera(pano, look));
  }

  attach(canvas: HTMLCanvasElement, win: Window): () => void {
    const onCanvas = (e: Event): boolean => e.target === canvas;
    // キーは 3D 表示が受ける所(canvas・本文・何も選んでいない)だけを止め、パネルの欄とボタンへの入力は止めない。
    const doc = canvas.ownerDocument;
    const ownsKey = (t: EventTarget | null): boolean => t === null || t === canvas || t === win || t === doc || t === doc.body || t === doc.documentElement;
    const local = (e: { clientX: number; clientY: number }): [number, number] => {
      const r = canvas.getBoundingClientRect();
      return [e.clientX - r.left, e.clientY - r.top];
    };
    let press: { x: number; y: number; lastX: number; lastY: number; moved: number; id: number } | null = null;
    /** 点群の表示で印の上を押した(印へ動く。点群の操作へ渡さない)。 */
    let visit: { x: number; y: number; id: number; moved: number } | null = null;
    const hoverAt = (e: PointerEvent): void => {
      const [x, y] = local(e);
      const id = onCanvas(e) && !this.#deps.blocked() ? this.markerAt(x, y) : null;
      if (this.#markers.setHover(id)) this.#deps.engine.requestRender();
    };
    const stop = (e: Event): void => {
      e.stopImmediatePropagation();
      e.stopPropagation();
    };
    const down = (e: PointerEvent): void => {
      if (this.#current === null && onCanvas(e) && e.button === 0 && !this.#deps.blocked()) {
        const [x, y] = local(e);
        const id = this.markerAt(x, y);
        if (id !== null) {
          stop(e);
          visit = { x, y, id, moved: 0 };
          return;
        }
      }
      if (this.#current === null || !onCanvas(e)) return;
      stop(e);
      if (e.button !== 0) return;
      const [x, y] = local(e);
      press = { x, y, lastX: x, lastY: y, moved: 0, id: e.pointerId };
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch {
        // 捕まえられなくても見回しは続けられる。
      }
    };
    const move = (e: PointerEvent): void => {
      if (visit !== null) {
        stop(e);
        const [x, y] = local(e);
        visit.moved = Math.max(visit.moved, Math.hypot(x - visit.x, y - visit.y));
        return;
      }
      if (this.#current === null) {
        hoverAt(e);
        return;
      }
      if (press === null) {
        if (onCanvas(e)) stop(e);
        return;
      }
      stop(e);
      const [x, y] = local(e);
      const look = this.#look;
      press.moved = Math.max(press.moved, Math.hypot(x - press.x, y - press.y));
      if (look !== null && press.moved > CLICK_MOVE_PX) this.#setLook(dragLook(look, x - press.lastX, y - press.lastY, this.#deps.engine.height));
      press.lastX = x;
      press.lastY = y;
    };
    const up = (e: PointerEvent): void => {
      if (visit !== null) {
        const v = visit;
        visit = null;
        stop(e);
        if (v.moved <= CLICK_MOVE_PX) this.#deps.events.visit(v.id);
        return;
      }
      if (this.#current === null) return;
      const p = press;
      press = null;
      if (p === null) {
        if (onCanvas(e)) stop(e);
        return;
      }
      stop(e);
      if (p.moved > CLICK_MOVE_PX) return;
      const [x, y] = local(e);
      const id = this.markerAt(x, y);
      if (id !== null) this.#deps.events.pick(id);
    };
    const cancel = (e: Event): void => {
      visit = null;
      if (this.#current === null) return;
      press = null;
      if (onCanvas(e)) stop(e);
    };
    const wheel = (e: WheelEvent): void => {
      if (this.#current === null || !onCanvas(e)) return;
      stop(e);
      e.preventDefault();
      const look = this.#look;
      if (look !== null) this.#setLook(wheelLook(look, e.deltaY));
    };
    const menu = (e: Event): void => {
      if (this.#current === null || !onCanvas(e)) return;
      stop(e);
      e.preventDefault();
    };
    const dbl = (e: MouseEvent): void => {
      if (!onCanvas(e)) return;
      if (this.#current !== null) {
        stop(e);
        const [px, py] = local(e);
        this.#deps.events.poiDouble?.(px, py);
        return;
      }
      if (this.#deps.blocked()) return;
      const [x, y] = local(e);
      const id = this.markerAt(x, y);
      if (id === null) return;
      stop(e);
      this.#deps.events.visit(id);
    };
    const key = (e: KeyboardEvent): void => {
      if (this.#current === null || !ownsKey(e.target)) return;
      stop(e);
      if (e.key === 'Escape') {
        e.preventDefault();
        this.#deps.events.back();
      }
    };
    const opts = { capture: true } as const;
    const pairs: [string, EventListener][] = [
      ['pointerdown', down as EventListener],
      ['pointermove', move as EventListener],
      ['pointerup', up as EventListener],
      ['pointercancel', cancel],
      ['dblclick', dbl as EventListener],
      ['contextmenu', menu],
      ['keydown', key as EventListener],
      ['keyup', ((e: KeyboardEvent) => {
        if (this.#current !== null && ownsKey(e.target)) stop(e);
      }) as EventListener],
    ];
    for (const [type, fn] of pairs) win.addEventListener(type, fn, opts);
    win.addEventListener('wheel', wheel as EventListener, { capture: true, passive: false });
    const off = (): void => {
      for (const [type, fn] of pairs) win.removeEventListener(type, fn, opts);
      win.removeEventListener('wheel', wheel as EventListener, opts);
    };
    this.#off.push(off);
    return off;
  }

  dispose(): void {
    for (const off of this.#off.splice(0)) off();
    this.#sphere.dispose();
    this.#markers.dispose();
  }
}
