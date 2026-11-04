// 3D 表示の中のパノラマの表示(詳細設計 §21.4.3、機能設計 §20.3)。写真の球・パノラマの位置の印・見回しの入力を持ち、
// SiteViewController に点群を隠させ、視点(CloudNavigator の一人称の視点)を撮影位置へ置く。
// 入力は window の捕捉の段で受け、canvas の上のものだけを見る。パノラマの表示の間は 3D 表示のポインタ・ホイール・キーを止め
// (選択・編集・メニュー・計測の点の追加を起こさない)、点群の表示の間はダブルクリックだけを見る。
// DOM と WebGL の配線なので単体試験のカバレッジに数えない(式は pano-look.ts、印の判定は pano-pick.ts)。
import type { PerspectiveCamera } from 'three';
import type { ViewPano } from '../../shared/viewer-api.ts';
import type { CloudCamera, Vec3 } from './cloud-camera.ts';
import { CLICK_MOVE_PX } from './constants.ts';
import { PANO_STATE, PanoMarkers } from './pano-markers.ts';
import { type ScreenMarker, pickMarker } from './pano-pick.ts';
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
    /** 点群の表示で印をダブルクリックした。 */
    open(imageId: number): void;
  };
}

/** 隣の印(足元の位置)。 */
export interface NeighbourMarker {
  readonly imageId: number;
  readonly foot: Vec3;
}

/** サイト座標の点の画面の位置と奥行き(近平面より手前は null)。 */
function project(camera: PerspectiveCamera, p: Vec3, width: number, height: number): { x: number; y: number; depth: number } | null {
  const e = camera.matrixWorldInverse.elements;
  const vx = e[0]! * p[0] + e[4]! * p[1] + e[8]! * p[2] + e[12]!;
  const vy = e[1]! * p[0] + e[5]! * p[1] + e[9]! * p[2] + e[13]!;
  const vz = e[2]! * p[0] + e[6]! * p[1] + e[10]! * p[2] + e[14]!;
  const depth = -vz;
  if (depth < camera.near) return null;
  const f = 1 / Math.tan((camera.fov * Math.PI) / 360);
  return { x: ((f * vx) / camera.aspect / depth + 1) * (width / 2), y: (1 - (f * vy) / depth) * (height / 2), depth };
}

export class PanoViewController {
  readonly #deps: PanoViewDeps;
  readonly #sphere: PanoSphere;
  readonly #markers: PanoMarkers;
  #current: ViewPano | null = null;
  #look: PanoLook | null = null;
  #cloud: readonly ViewPano[] = [];
  #neighbours: readonly NeighbourMarker[] = [];
  #drawCloud = true;
  readonly #off: (() => void)[] = [];

  constructor(deps: PanoViewDeps) {
    this.#deps = deps;
    this.#sphere = new PanoSphere(deps.engine.scene);
    this.#markers = new PanoMarkers(deps.engine.scene);
    this.#off.push(
      deps.engine.beforeEachRender(() => {
        this.#markers.setPixelRatio(deps.engine.pixelRatio);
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
   * 点群の表示の印(撮影位置)と、パノラマの表示の隣の印(足元)。drawCloud が偽なら点群の表示の印を描かない(AI のラベル付けの層が同じ位置に
   * 描いている・印を隠した)が、ダブルクリックとメニューの当たりには使う。
   */
  setMarkers(cloud: readonly ViewPano[], neighbours: readonly NeighbourMarker[], drawCloud = true): void {
    this.#cloud = cloud;
    this.#neighbours = neighbours;
    this.#drawCloud = drawCloud;
    this.#drawMarkers();
  }

  setAccent(color: string): void {
    this.#markers.setAccent(color);
    this.#deps.engine.requestRender();
  }

  #drawMarkers(): void {
    if (this.#current !== null) this.#markers.setMarkers(this.#neighbours.map((n) => ({ imageId: n.imageId, position: n.foot, state: PANO_STATE.selected })));
    else this.#markers.setMarkers(this.#drawCloud ? this.#cloud.map((p) => ({ imageId: p.imageId, position: p.position, state: PANO_STATE.normal })) : []);
    this.#deps.engine.requestRender();
  }

  /** 今の表示の印の画面の位置(試験の口と押した印の判定が使う)。 */
  screenMarkers(): ScreenMarker[] {
    if (this.#deps.site.navigator.camera === null) return [];
    const { camera, width, height } = this.#deps.engine;
    camera.updateMatrixWorld();
    const list: readonly { imageId: number; position: Vec3 }[] = this.#current !== null ? this.#neighbours.map((n) => ({ imageId: n.imageId, position: n.foot })) : this.#cloud;
    const out: ScreenMarker[] = [];
    for (const m of list) {
      const s = project(camera, m.position, width, height);
      if (s !== null) out.push({ imageId: m.imageId, ...s });
    }
    return out;
  }

  /** 位置 (x, y) の印(5 px 以内の最も手前)。 */
  markerAt(x: number, y: number): number | null {
    return pickMarker(this.screenMarkers(), x, y);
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
    const stop = (e: Event): void => {
      e.stopImmediatePropagation();
      e.stopPropagation();
    };
    const down = (e: PointerEvent): void => {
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
      if (this.#current === null) return;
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
        return;
      }
      const [x, y] = local(e);
      const id = this.markerAt(x, y);
      if (id === null) return;
      stop(e);
      this.#deps.events.open(id);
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
