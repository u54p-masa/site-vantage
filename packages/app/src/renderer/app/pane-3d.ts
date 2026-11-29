// プライマリ以外の 3D 表示のペイン(詳細設計 §58.16、機能設計 §58.14。段階 ③ で立面のペイン elevation-pane.ts を置き換えた)。
// 視点は PaneView(ペインごとのカメラとナビゲータ)が持ち、描画はプライマリの WebGL の canvas の左下へ副ペインとして描いてもらい(ViewEngine.addSubView)、
// この 2D の canvas へ写して、ロケーションマーカー・own の箱の取っ手を重ねる。プライマリの視点は四角錐(SightFrustumLayer)で描く。
// 上部の帯(ViewToolbar)はプライマリと同じ選択肢で、操作は設定(center のペインの view)へ保存してから PaneView へ写す。
// 計測・POI・プレート・3D モデル・体積の計測はプライマリだけ(このペインでは受けない)。
import { ChangeDetectionStrategy, Component, ElementRef, Injector, computed, effect, inject, input, output, signal, untracked, viewChild, type OnDestroy, type Signal } from '@angular/core';
import { Color, Vector3, type Object3D } from 'three';
import type { PaneCrop, PaneSetting, PaneView3dSetting } from '../../shared/bridge-api.ts';
import { monoPointColor, pointOpacity } from '../../shared/cloud-display.ts';
import { mergePaneDisplay } from '../../shared/pane-display.ts';
import { paneAt, type PaneSlot } from '../../shared/center-layout.ts';
import type { CropBox } from '../../shared/crop.ts';
import type { ViewPano } from '../../shared/viewer-api.ts';
import type { Pane3dProbe } from '../../shared/test-probe.ts';
import { CropService } from '../services/crop.service.ts';
import { I18nService } from '../services/i18n.service.ts';
import { PanoViewService } from '../services/pano-view.service.ts';
import { PanoAdjustService } from '../services/pano-adjust.service.ts';
import { SettingsService } from '../services/settings.service.ts';
import { type Vec3, orthoViewHeight } from '../view/cloud-camera.ts';
import { cropBoxAt, cropOriented, CROP_EDGE_COLOR } from '../view/crop-box.ts';
import { depthSlab } from '../view/crop-mode.ts';
import type { CropDepthSetting } from '../../shared/crop-mode.ts';
import { CropLayer } from '../view/crop-layer.ts';
import { dragElevationBox, elevationBoxHandles, elevationBoxRect, ELEVATION_HANDLE_PX, pickElevationBoxHandle, type ElevationBoxHandle, type ElevationView } from '../view/elevation-camera.ts';
import { hideClipPlanes } from '../view/hide-volume.ts';
import type { HideVolumeLayer } from '../view/hide-volume-layer.ts';
import { nearestPano } from '../view/pano-look.ts';
import { PanoSphere } from '../view/pano-sphere.ts';
import type { LodLimits } from '../view/lod-selector.ts';
import { PaneView } from '../view/pane-view.ts';
import { clampPointSize } from '../view/point-size.ts';
import { rangeFar } from '../view/site-fit.ts';
import { frustumDepth, sightFrustum, SightFrustumLayer } from '../view/sight-frustum.ts';
import type { SiteViewController } from '../view/site-view-controller.ts';
import type { SubViewMarks } from '../view/pano-view-controller.ts';
import { boxCenter, isOrbitLock } from '../view/view-lock.ts';
import type { SubView, SubViewFrame, ViewEngine } from '../view/view-engine.ts';
import { ViewToolbar, type ViewToolbarAction, type ViewToolbarState } from './view-toolbar.ts';

/** 3D 表示のペインが Viewport から受ける口(詳細設計 §58.5)。 */
export interface Pane3dHost {
  engine(): ViewEngine | null;
  readonly controller: Signal<SiteViewController | null>;
  /** プライマリビューの縦横比(四角錐の横)。 */
  aspect(): number;
  /** スペースクリアの立体の枠線の層(3D 表示ができる前は null。詳細設計 §62.14.7)。 */
  hideOutline(): HideVolumeLayer | null;
  /** マスクの輪郭の層(3D 表示ができる前は null。詳細設計 §73.6.1)。 */
  maskOutline(): HideVolumeLayer | null;
  /** プライマリと同じロケーションマーカーの印(3D 表示ができる前は null。詳細設計 §58.7)。 */
  marks(): SubViewMarks | null;
}

/** 他のペインの own の箱を線だけで描く色(機能設計 §58.13)。 */
export const PANE_OUTLINE_COLOR = '#7fd3ff';
/** ロケーションマーカーの当たりの半径の下限(px)。 */
const MARKER_HIT_PX = 10;
const CLICK_PX = 4;

type Drag = { kind: 'look'; x: number; y: number } | { kind: 'crop'; x: number; y: number; handle: ElevationBoxHandle; start: CropBox } | { kind: 'click'; x: number; y: number };

@Component({
  selector: 'sv-pane-3d',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ViewToolbar],
  host: { 'data-testid': 'pane-3d', '[attr.data-slot]': 'slot()', '[attr.data-source]': 'setting().view.source' },
  template: `
    <canvas #canvas data-testid="pane-3d-canvas" [attr.aria-label]="i18n.t('layout.kind.view3d')" [style.cursor]="cursor() || null" tabindex="-1" (contextmenu)="$event.preventDefault()" (dblclick)="$event.preventDefault()"></canvas>
    <sv-view-toolbar [prefix]="'pane-' + slot() + '-'" [slot]="slot()" [state]="toolbar()" (action)="act($event)" />
  `,
  styles: `
    :host { position: relative; display: block; width: 100%; height: 100%; overflow: hidden; background: #000; }
    canvas { display: block; width: 100%; height: 100%; touch-action: none; outline: none; }
  `,
})
export class Pane3d implements OnDestroy {
  protected readonly i18n = inject(I18nService);
  readonly #crop = inject(CropService);
  readonly #settings = inject(SettingsService);
  readonly #pano = inject(PanoViewService);
  /** パノラマの画質調整(プライマリと同じ 1 組の値をこのペインの写真の球にも当てる。詳細設計 §68.7)。 */
  readonly #panoAdjust = inject(PanoAdjustService);
  readonly #injector = inject(Injector);
  readonly slot = input.required<PaneSlot>();
  readonly setting = input.required<PaneSetting>();
  readonly host = input.required<Pane3dHost>();
  /** 閉じるボタンを出すか(左右に分けた段のペインだけ)。 */
  readonly closable = input(false);
  /** 帯の操作で替わった 3D 表示の選択肢(保存は呼び手)。 */
  readonly viewChange = output<Partial<PaneView3dSetting>>();
  readonly cropChange = output<PaneCrop>();
  readonly close = output<void>();
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  /** 帯(canvas の押下を止めるときにポップオーバーを閉じさせる。詳細設計 §68.10)。 */
  private readonly toolbarRef = viewChild(ViewToolbar);
  protected readonly cursor = signal('');
  /** 視点がある(帯を押せる)。 */
  readonly #ready = signal(false);

  #view: PaneView | null = null;
  #sphere: PanoSphere | null = null;
  #frustum: SightFrustumLayer | null = null;
  readonly #outlines: CropLayer[] = [];
  #size: [number, number] = [1, 1];
  #renders = 0;
  #center: Vec3 | null = null;
  #handles: { handle: ElevationBoxHandle; x: number; y: number }[] = [];
  /** 画面に写したロケーションマーカー(プライマリと同じ印をペインのカメラで写したもの。当たりと試験の口)。 */
  #markers: { imageId: number; x: number; y: number; r: number }[] = [];
  #frustumPx: { apex: { x: number; y: number }; base: { x: number; y: number }[] } | null = null;
  #outlineCount = 0;
  #appliedBox: CropBox | null = null;
  #panoLoading: number | null = null;
  #drag: Drag | null = null;
  #off: (() => void)[] = [];

  protected readonly toolbar = computed((): ViewToolbarState => {
    const v = this.setting().view;
    return {
      source: v.source,
      canPano: this.#pano.panos().length > 0,
      hasPanos: this.#pano.panos().length > 0,
      markers: v.markers,
      dollhouse: v.dollhouse,
      orbit: v.nav === 'orbit' || isOrbitLock(v.viewLock),
      orbitDisabled: false,
      projection: v.projection,
      crop: this.setting().crop,
      primaryCrop: this.#crop.active(),
      display: v.display,
      viewLock: v.viewLock,
      ready: this.#ready(),
      closable: this.closable(),
    };
  });

  /** 帯の押した見た目のための、効いているクロップの箱(signal)。 */
  readonly #effectiveBoxSignal = computed(() => {
    const mode = this.setting().crop;
    if (mode === 'off') return null;
    if (mode === 'own') return this.#crop.paneViewBox(this.slot());
    // プライマリと同じ箱: 矩形は箱、フロアはフロアの箱、奥行きは切らない(詳細設計 §10.15.4)。
    return this.#crop.viewBox();
  });

  constructor() {
    effect((onCleanup) => {
      const c = this.host().controller();
      const engine = untracked(() => this.host().engine());
      if (c === null || engine === null) return;
      untracked(() => this.#attach(engine, c));
      onCleanup(() => this.#detach());
    });
    // 選択肢・向きを PaneView へ写す。パノラマの入出も選択肢の source で決める。
    effect(() => {
      const s = this.setting();
      untracked(() => this.#apply(s));
    });
    // クロップの選び方・箱・編集の入切が変われば描き直して選び直す。own に替えたら箱を用意する。
    effect(() => {
      const mode = this.setting().crop;
      this.#crop.paneBoxes();
      this.#crop.viewBox();
      this.#crop.edit();
      this.#crop.depth();
      // 「クロップ(独自)」のモード・フロア・奥行き・領域表示(詳細設計 §10.15.8)。
      this.#crop.paneViewBox(this.slot());
      this.#crop.paneDepth(this.slot());
      this.#crop.paneBoxEditable(this.slot());
      untracked(() => {
        if (mode === 'own') this.#crop.ensurePaneBox(this.slot(), () => (this.#center === null ? null : cropBoxAt(this.#center)));
        this.#refresh(true);
      });
    });
    // 画質調整の状態をこのペインの写真の球へ写す(写真ごとの量は球が自分の写真の統計で決める)。
    effect(() => {
      const state = this.#panoAdjust.state();
      untracked(() => {
        this.#sphere?.setAdjust(state);
        this.#refresh(false);
      });
    });
    // ロケーションマーカーの一覧が変われば描き直す。
    effect(() => {
      this.#pano.panos();
      untracked(() => this.#refresh(false));
    });
    effect(
      (onCleanup) => {
        const el = this.canvas().nativeElement;
        const ro = new ResizeObserver(() => {
          this.#size = [Math.max(1, el.clientWidth), Math.max(1, el.clientHeight)];
          this.#refresh(true);
        });
        ro.observe(el);
        this.#size = [Math.max(1, el.clientWidth), Math.max(1, el.clientHeight)];
        onCleanup(() => ro.disconnect());
      },
      { injector: this.#injector },
    );
  }

  #attach(engine: ViewEngine, c: SiteViewController): void {
    this.#detach();
    const view = new PaneView({
      frames: engine,
      size: () => ({ width: this.#size[0], height: this.#size[1] }),
      now: () => performance.now(),
      bounds: () => c.view.bounds(),
      changed: () => {
        c.requestReselect();
        engine.requestRender();
      },
      // 飛ぶ操作で解けた固定を設定へ保存する(次の setState は none を当てて何もしない。view-lock 詳細設計 §60.5)。
      lockChanged: () => this.viewChange.emit({ viewLock: 'none' }),
    });
    this.#view = view;
    this.#sphere = new PanoSphere(engine.scene);
    this.#sphere.setAdjust(this.#panoAdjust.state());
    this.#frustum = new SightFrustumLayer(engine.scene);
    const canvas = this.canvas().nativeElement;
    // own の箱の取っ手・パノラマの見回し・印のクリックは、ナビゲータより先に捕まえる(捕捉の段)。
    const down = (e: PointerEvent): void => this.#down(e);
    const move = (e: PointerEvent): void => this.#move(e);
    const up = (e: PointerEvent): void => this.#up(e);
    const wheel = (e: WheelEvent): void => this.#wheel(e);
    canvas.addEventListener('pointerdown', down, true);
    canvas.addEventListener('pointermove', move, true);
    canvas.addEventListener('pointerup', up, true);
    canvas.addEventListener('wheel', wheel, { capture: true, passive: false });
    this.#off.push(view.navigator.attach(canvas, window), () => {
      canvas.removeEventListener('pointerdown', down, true);
      canvas.removeEventListener('pointermove', move, true);
      canvas.removeEventListener('pointerup', up, true);
      canvas.removeEventListener('wheel', wheel, true);
    });
    const sub: SubView = { prepare: () => this.#prepare(c), present: (src, sx, sy, sw, sh) => this.#present(src, sx, sy, sw, sh, c) };
    this.#off.push(engine.addSubView(sub), c.addLodView(() => this.#lodView(c)));
    this.#apply(this.setting());
  }

  #detach(): void {
    for (const off of this.#off.splice(0)) off();
    this.#drag = null;
    for (const l of this.#outlines.splice(0)) l.dispose();
    this.#sphere?.dispose();
    this.#sphere = null;
    this.#frustum?.dispose();
    this.#frustum = null;
    this.#view?.dispose();
    this.#view = null;
    this.#ready.set(false);
  }

  #refresh(reselect: boolean): void {
    this.host().engine()?.requestRender();
    if (reselect) this.host().controller()?.requestReselect();
  }

  /** 選択肢を PaneView へ写す。source が pano なら最も近いパノラマを開き、cloud なら閉じる。 */
  #apply(s: PaneSetting): void {
    const view = this.#view;
    if (view === null) return;
    if (s.view.source === 'pano' && !view.panoOn) {
      const cam = view.cloudCamera;
      const bounds = this.host().controller()?.view.bounds() ?? null;
      const at = cam?.position ?? (bounds === null ? null : boxCenter(bounds));
      const near = at === null ? null : nearestPano(this.#pano.panos(), at);
      if (near !== null) void this.#openPano(near);
      else view.setState(s.view, s.facing);
    } else if (s.view.source === 'cloud' && view.panoOn) {
      view.closePano();
      if (this.#sphere !== null) this.#sphere.visible = false;
      view.setState(s.view, s.facing);
    } else if (!view.panoOn) view.setState(s.view, s.facing);
    this.#refresh(true);
  }

  /** パノラマを開く: 粗い段を読んで球に貼り、撮影位置へ置く。続けて細かい段に差し替える。 */
  async #openPano(p: ViewPano): Promise<void> {
    const view = this.#view;
    if (view === null) return;
    this.#panoLoading = p.imageId;
    const first = await this.#pano.paneImage(p.imageId, 'coarse');
    if (first === null || this.#view !== view || this.#panoLoading !== p.imageId) {
      first?.close();
      return;
    }
    const cam = view.cloudCamera;
    view.openPano({ imageId: p.imageId, position: [p.position[0], p.position[1], p.position[2]] }, cam === null ? undefined : { yaw: cam.yaw, pitch: Math.max(-30, Math.min(30, cam.pitch)) });
    this.#sphere?.setImage(first);
    this.#sphere?.setQuaternion(p.quaternion);
    this.#refresh(true);
    const fine = await this.#pano.paneImage(p.imageId, 'fine');
    if (fine === null) return;
    if (this.#view !== view || view.panoId !== p.imageId) {
      fine.close();
      return;
    }
    this.#sphere?.setImage(fine);
    this.#refresh(false);
  }

  /** 切り取りに当てる箱(undefined はプライマリの入切と箱のまま)。own はそのペインのモードの箱(矩形は自分の箱、フロアはフロアの箱、奥行きは null)。 */
  #cropBox(): CropBox | null | undefined {
    const mode = this.setting().crop;
    if (mode === 'linked') return undefined;
    if (mode === 'off') return null;
    return this.#crop.paneViewBox(this.slot());
  }

  /**
   * このペインの奥行きの範囲(詳細設計 §10.15.8): own はそのペインの設定、linked はプライマリのニアとファー(どちらもこのペインのカメラで測る)、off は切らない。
   */
  #depthRange(): CropDepthSetting | null {
    const mode = this.setting().crop;
    if (mode === 'own') return this.#crop.paneDepth(this.slot());
    if (mode === 'linked') return this.#crop.depth();
    return null;
  }

  /** サイドの固定の中心を §58.13 の規則で置き直す(箱のドラッグの間は前の中心)。 */
  #syncCenter(c: SiteViewController): void {
    const view = this.#view;
    const bounds = c.view.bounds();
    if (view === null || bounds === null) return;
    const box = this.#cropBox() === undefined ? this.#crop.viewBox() : (this.#cropBox() ?? null);
    const dragging = this.#drag?.kind === 'crop' || (this.setting().crop === 'linked' && (c.crop.dragging || this.#crop.mapLive()));
    const center: Vec3 = dragging && this.#center !== null ? this.#center : box !== null ? [box.center[0], box.center[1], box.center[2]] : boxCenter(bounds);
    if (this.#center === null || center[0] !== this.#center[0] || center[1] !== this.#center[1] || center[2] !== this.#center[2]) {
      this.#center = center;
      view.setLockCenter(center);
    }
  }

  #lodView(c: SiteViewController): ReturnType<PaneView['lodView']> {
    const view = this.#view;
    if (view === null) return null;
    this.#syncCenter(c);
    view.syncSize();
    const box = this.#cropBox();
    // ペインごとの上限(display.pointBudget)はカメラごとの budget で渡す(詳細設計 §47.6)。
    return view.lodView(this.#size[1], box === undefined ? undefined : box === null ? null : cropOriented(box), this.#lodLimits(c), this.setting().view.display.pointBudget);
  }

  /** そのペインの表示設定の段の上限・最小ノードサイズ・範囲(透視のときだけ。詳細設計 §47.6)。 */
  #lodLimits(c: SiteViewController): LodLimits {
    const q = this.setting().view.display.cloudQuality;
    const far = this.#paneRangeFar(c);
    return far === null ? { maxDepth: q.maxDepth, minNodePixels: q.minNodePixels } : { maxDepth: q.maxDepth, minNodePixels: q.minNodePixels, maxDistance: far };
  }

  /** 範囲(m)から求めた遠い面(透視のカメラのときだけ。平行投影・視点が無い・サイトの箱が無ければ null)。 */
  #paneRangeFar(c: SiteViewController): number | null {
    const cam = this.#view?.cloudCamera ?? null;
    const site = c.view.bounds();
    if (cam === null || cam.orthoMpp !== undefined || site === null) return null;
    return rangeFar(cam.position, site, this.setting().view.display.cloudQuality.range);
  }

  /** 平行投影でサイドの固定の間の、箱の矩形の取っ手のための立面の見え方(他の状態は null。詳細設計 §58.16)。 */
  #sideView(): { view: ElevationView; yaw: number } | null {
    const v = this.#view;
    const cam = v?.cloudCamera ?? null;
    const s = this.setting().view;
    if (v === null || cam === null || v.panoOn || s.projection !== 'ortho' || s.viewLock !== 'side' || cam.orthoMpp === undefined || Math.abs(cam.pitch) > 0.5) return null;
    const yaw = cam.yaw;
    // 画面の右の向き = 視線 × +z。平行投影の画面の中央の点を右の向きと高さで表す(位置は視線の上にあるので右の成分は同じ)。
    const r: Vec3 = [Math.sin((yaw * Math.PI) / 180), -Math.cos((yaw * Math.PI) / 180), 0];
    const p = cam.position;
    return { view: { cu: p[0] * r[0] + p[1] * r[1], cz: p[2], height: orthoViewHeight(cam.orthoMpp, this.#size[1]) }, yaw };
  }

  #prepare(c: SiteViewController): SubViewFrame | null {
    const view = this.#view;
    if (view === null) return null;
    this.#syncCenter(c);
    view.syncSize();
    const cam = view.cloudCamera;
    this.#ready.set(cam !== null);
    if (cam === null) return null;
    const [w, h] = this.#size;
    const s = this.setting();
    const box = this.#cropBox();
    const mode = s.crop;
    const editable = this.#crop.paneBoxEditable(this.slot());
    // 奥行きのスラブはこのペインのカメラから作る(視点のカメラ。平行投影でも視点から測る)。
    const range = this.#depthRange();
    const slab = range === null ? null : depthSlab(cam, range);
    const only: Object3D[] = [];
    const camera = view.activeCamera;
    if (view.panoOn && this.#sphere !== null) {
      const p = cam.position;
      const pc = view.camera;
      this.#sphere.place([p[0], p[1], p[2]], (pc.near + pc.far) / 2);
      only.push(this.#sphere.mesh);
    } else only.push(c.view.root);
    // 立体の枠線は点群・パノラマのどちらでも描く(詳細設計 §62.14.7)。
    const hideOutline = this.host().hideOutline();
    if (hideOutline !== null) only.push(hideOutline.group);
    // マスクの輪郭もスペースクリアと同じ描き方(詳細設計 §73.6.1)。
    const maskOutline = this.host().maskOutline();
    if (maskOutline !== null) only.push(maskOutline.group);
    // own の箱: 辺を線で描き、平行投影のサイドの固定の間だけ矩形の辺の取っ手を 2D で重ねる(詳細設計 §58.15・§58.16)。
    const outlines: { box: CropBox; color: string }[] = [];
    // 線と取っ手は矩形のモードの自分の箱だけ(フロア・奥行きは出さない。プライマリと同じ)。
    const own = mode === 'own' && this.#crop.paneMode(this.slot()) === 'box' ? this.#crop.paneBox(this.slot()) : null;
    this.#handles = [];
    const side = this.#sideView();
    if (own !== null && !view.panoOn) {
      outlines.push({ box: own, color: CROP_EDGE_COLOR });
      if (editable && side !== null) this.#handles = elevationBoxHandles(elevationBoxRect(own, side.yaw, side.view, w, h));
    }
    if (mode === 'off' && !view.panoOn) {
      // プライマリの箱の線は矩形のモードのときだけ(詳細設計 §10.15.3)。
      const primary = this.#crop.mapBox();
      if (primary !== null) outlines.push({ box: primary, color: CROP_EDGE_COLOR });
      const layout = this.#settings.settings().center;
      for (const [slot, b] of this.#crop.paneBoxes()) if (slot !== this.slot() && paneAt(layout, slot).kind === 'view3d' && paneAt(layout, slot).crop === 'own') outlines.push({ box: b, color: PANE_OUTLINE_COLOR });
    }
    this.#outlineCount = mode === 'off' ? outlines.length : 0;
    const scene = this.host().engine()?.scene ?? null;
    while (scene !== null && this.#outlines.length < outlines.length) this.#outlines.push(new CropLayer(scene, camera));
    this.#outlines.forEach((l, i) => {
      const o = outlines[i];
      l.update(o === undefined ? null : { box: o.box, handles: [], hover: null, metersPerPx: () => 1, edgeColor: o.color });
      if (o !== undefined) only.push(l.group);
      l.group.visible = false;
    });
    // プライマリの視点の四角錐(機能設計 §58.7)。底面の距離はペインの見える高さから決める。
    const primary = c.navigator.camera;
    this.#frustumPx = null;
    if (primary !== null && this.#frustum !== null && !(view.panoOn && view.panoId !== null && samePos(primary.position, cam.position))) {
      const viewHeight = cam.orthoMpp !== undefined ? orthoViewHeight(cam.orthoMpp, this.#size[1]) : 2 * dist(primary.position, cam.position) * Math.tan((cam.fov * Math.PI) / 360);
      const f = sightFrustum(primary, this.host().aspect(), frustumDepth(viewHeight));
      this.#frustum.update(f);
      only.push(this.#frustum.group);
      camera.updateMatrixWorld();
      const px = (p: Vec3): { x: number; y: number } => {
        const v = new Vector3(p[0], p[1], p[2]).project(camera);
        return { x: ((v.x + 1) / 2) * w, y: ((1 - v.y) / 2) * h };
      };
      this.#frustumPx = { apex: px(f.apex), base: f.base.map(px) };
      this.#frustum.group.visible = false;
    }
    const u = c.view.sharedUniforms;
    let saved: { h: number; r: number; d: boolean } | null = null;
    let pushed = false;
    // ペインごとの表示設定(詳細設計 §47.6・§58.16): 描く間だけ共有の uniform・不透明度・背景を差し替え、終わったら戻す。
    const d = s.view.display;
    // ロケーションマーカー(プライマリと同じ印をペインのカメラで描く。遮蔽はペインの表示設定で、点群の表示の間だけ。詳細設計 §58.7)。
    const marks = s.view.markers ? this.host().marks() : null;
    const occlude = d.markerOcclusion && !view.panoOn;
    camera.updateMatrixWorld();
    this.#markers = marks === null ? [] : marks.screenGroups(camera, w, h).map((m) => ({ imageId: m.imageId, x: m.x, y: m.y, r: m.r }));
    const paneOpacity = pointOpacity(d.pointTransparency);
    const paneFar = this.#paneRangeFar(c);
    let savedDisplay: { fixed: number; att: boolean; attSize: number; color: number; mono: string; opacity: number; far: number; background: Color | null } | null = null;
    return {
      camera,
      width: w,
      height: h,
      only,
      edlCloud: d.edl && paneOpacity === 1 ? c.view.root : null,
      ...(marks === null ? {} : { marks: { scene: marks.scene, occlude, before: (heightPx: number) => marks.before(camera, heightPx, occlude), after: () => marks.after() } }),
      before: (scale) => {
        saved = { h: u.uViewportHeight.value, r: u.uPixelRatio.value, d: u.uDollhouse.value };
        // プライマリの奥行きのスラブはプライマリのカメラに付くので、描く間はこのペインのスラブ(無ければ切らない)へ差し替える(機能設計 §9.14.6)。
        c.view.pushDepth(slab);
        u.uViewportHeight.value = h;
        u.uPixelRatio.value = window.devicePixelRatio * scale;
        u.uDollhouse.value = s.view.dollhouse;
        savedDisplay = { fixed: u.uFixedPx.value, att: u.uAttenuated.value, attSize: u.uAttenuatedSize.value, color: u.uColorMode.value, mono: `#${u.uMonoColor.value.getHexString()}`, opacity: u.uOpacity.value, far: u.uRangeFar.value, background: scene?.background instanceof Color ? scene.background : null };
        c.view.setPointSize(clampPointSize(d.pointSize));
        c.view.setPointSizeMode(d.pointSizeMode, d.attenuatedPointSize);
        c.view.setColorMode(d.pointColorMode);
        c.view.setMonoColor(monoPointColor(d.background));
        if (paneOpacity !== savedDisplay.opacity) c.view.setPointOpacity(paneOpacity);
        u.uRangeFar.value = paneFar ?? 0;
        if (scene !== null) scene.background = new Color(d.background);
        if (box !== undefined) {
          c.view.pushCrop(box);
          pushed = true;
        }
        hideOutline?.pushView(hideClipPlanes(c.view.crop, slab), w * scale, h * scale);
        maskOutline?.pushView(hideClipPlanes(c.view.crop, slab), w * scale, h * scale);
        this.#appliedBox = box === undefined ? this.#crop.viewBox() : box;
      },
      after: () => {
        hideOutline?.popView();
        maskOutline?.popView();
        if (pushed) c.view.popCrop();
        c.view.popDepth();
        if (saved !== null) {
          u.uViewportHeight.value = saved.h;
          u.uPixelRatio.value = saved.r;
          u.uDollhouse.value = saved.d;
        }
        if (savedDisplay !== null) {
          u.uFixedPx.value = savedDisplay.fixed;
          u.uAttenuated.value = savedDisplay.att;
          u.uAttenuatedSize.value = savedDisplay.attSize;
          u.uColorMode.value = savedDisplay.color;
          u.uMonoColor.value.set(savedDisplay.mono);
          u.uRangeFar.value = savedDisplay.far;
          if (paneOpacity !== savedDisplay.opacity) c.view.setPointOpacity(savedDisplay.opacity);
          if (scene !== null) scene.background = savedDisplay.background;
        }
      },
    };
  }

  #present(src: HTMLCanvasElement, sx: number, sy: number, sw: number, sh: number, c: SiteViewController): void {
    const el = this.canvas().nativeElement;
    const ratio = window.devicePixelRatio;
    const [w, h] = this.#size;
    const bw = Math.max(1, Math.round(w * ratio));
    const bh = Math.max(1, Math.round(h * ratio));
    if (el.width !== bw || el.height !== bh) {
      el.width = bw;
      el.height = bh;
    }
    const ctx = el.getContext('2d');
    if (ctx === null) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, bw, bh);
    ctx.drawImage(src, sx, sy, sw, sh, 0, 0, bw, bh);
    this.#renders++;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    // ロケーションマーカーはプライマリと同じ印を 3D 表示が描く(#prepare の marks。2026-11-07 ユーザー指示。それまでは 2D の円盤をここで描いていた)。
    if (this.#handles.length > 0) {
      const half = ELEVATION_HANDLE_PX / 2;
      for (const hd of this.#handles) {
        ctx.fillStyle = this.#drag?.kind === 'crop' && this.#drag.handle === hd.handle ? CROP_EDGE_COLOR : '#ffffff';
        ctx.strokeStyle = '#333333';
        ctx.lineWidth = 1.5;
        ctx.fillRect(hd.x - half, hd.y - half, ELEVATION_HANDLE_PX, ELEVATION_HANDLE_PX);
        ctx.strokeRect(hd.x - half, hd.y - half, ELEVATION_HANDLE_PX, ELEVATION_HANDLE_PX);
      }
    }
    void c;
  }

  // ---- 入力(own の箱の取っ手・パノラマの見回し・印のクリック。点群の視点の操作はナビゲータ) ----

  #local(e: MouseEvent): [number, number] {
    const r = this.canvas().nativeElement.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }

  #ownHandleAt(x: number, y: number): { handle: ElevationBoxHandle; box: CropBox } | null {
    if (this.setting().crop !== 'own' || !this.#crop.paneBoxEditable(this.slot())) return null;
    const side = this.#sideView();
    const box = this.#crop.paneBox(this.slot());
    if (side === null || box === null) return null;
    const handle = pickElevationBoxHandle(elevationBoxRect(box, side.yaw, side.view, this.#size[0], this.#size[1]), x, y);
    return handle === null || handle === 'move' ? null : { handle, box };
  }

  #markerAt(x: number, y: number): number | null {
    let best: number | null = null;
    let bestD = Number.POSITIVE_INFINITY;
    for (const m of this.#markers) {
      const d = Math.hypot(m.x - x, m.y - y);
      if (d <= Math.max(m.r, MARKER_HIT_PX) && d < bestD) {
        best = m.imageId;
        bestD = d;
      }
    }
    return best;
  }

  #down(e: PointerEvent): void {
    if (e.button !== 0 || this.#view === null) return;
    const [x, y] = this.#local(e);
    const hit = e.ctrlKey || e.shiftKey || e.altKey ? null : this.#ownHandleAt(x, y);
    if (hit !== null) {
      this.#drag = { kind: 'crop', x, y, handle: hit.handle, start: hit.box };
      this.cursor.set('grabbing');
    } else if (this.#view.panoOn) this.#drag = { kind: 'look', x, y };
    else {
      // 点群の表示はナビゲータへ通し、離した位置が近ければ印のクリックにする。
      this.#drag = { kind: 'click', x, y };
      return;
    }
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    // 止めると document の外クリックの受けへ届かないので、帯のポップオーバーを先に閉じる(詳細設計 §68.10)。
    this.toolbarRef()?.closePopovers();
    e.stopImmediatePropagation();
    e.preventDefault();
  }

  #move(e: PointerEvent): void {
    const [x, y] = this.#local(e);
    const d = this.#drag;
    if (d === null || d.kind === 'click') {
      this.cursor.set(this.#ownHandleAt(x, y) !== null ? 'grab' : this.#markerAt(x, y) !== null ? 'pointer' : '');
      return;
    }
    e.stopImmediatePropagation();
    if (d.kind === 'look') {
      this.#view?.look(x - d.x, y - d.y, this.#size[0]);
      this.#drag = { kind: 'look', x, y };
      this.#refresh(false);
      return;
    }
    const side = this.#sideView();
    if (side === null) return;
    this.#crop.setPaneBox(this.slot(), dragElevationBox(d.start, d.handle, side.yaw, side.view, this.#size[1], x - d.x, y - d.y), false);
  }

  #up(e: PointerEvent): void {
    const d = this.#drag;
    this.#drag = null;
    if (d === null) return;
    const [x, y] = this.#local(e);
    if (d.kind === 'crop') {
      e.stopImmediatePropagation();
      this.cursor.set('grab');
      const box = this.#crop.paneBox(this.slot());
      if (box !== null && box !== d.start) this.#crop.setPaneBox(this.slot(), box, true);
      return;
    }
    if (Math.hypot(x - d.x, y - d.y) > CLICK_PX) return;
    const id = this.#markerAt(x, y);
    if (id === null) return;
    const pano = this.#pano.panos().find((p) => p.imageId === id);
    const view = this.#view;
    if (pano === undefined || view === null) return;
    // パノラマの表示ならそのパノラマへ移り、点群の表示なら向きと画角を保って撮影位置へ飛ぶ(プライマリの PanoViewController.visit と同じ動き)。
    // カメラの種類と投影は変えない。固定の扱いはナビゲータの飛ぶ操作の入口で決まる(view-lock 詳細設計 §60.5)。
    if (view.panoOn) void this.#openPano(pano);
    else {
      const cam = view.cloudCamera;
      if (cam !== null) {
        view.navigator.flyTo({ ...cam, position: [pano.position[0], pano.position[1], pano.position[2]] });
        this.#refresh(true);
      }
    }
  }

  #wheel(e: WheelEvent): void {
    const view = this.#view;
    if (view === null || !view.panoOn) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    view.zoomFov(e.deltaY);
    this.#refresh(false);
  }

  // ---- 帯 ----

  protected act(a: ViewToolbarAction): void {
    const v = this.setting().view;
    const view = this.#view;
    switch (a.kind) {
      case 'source':
        // パノラマの表示へ入るときは固定を解いて一緒に保存する(点群の表示へ戻ったときに固定し直さない。view-lock 詳細設計 §60.5)。
        if (a.source !== v.source) this.viewChange.emit(a.source === 'pano' && v.viewLock !== 'none' ? { source: a.source, viewLock: 'none' } : { source: a.source });
        return;
      case 'markers':
        this.viewChange.emit({ markers: !v.markers });
        return;
      case 'dollhouse':
        this.viewChange.emit({ dollhouse: !v.dollhouse });
        return;
      case 'orbit':
        this.viewChange.emit({ nav: v.nav === 'orbit' ? 'firstPerson' : 'orbit' });
        return;
      case 'projection':
        this.viewChange.emit({ projection: v.projection === 'ortho' ? 'perspective' : 'ortho' });
        return;
      case 'crop':
        if (a.crop !== this.setting().crop) this.cropChange.emit(a.crop);
        return;
      case 'display': {
        // ペインごとの表示設定(機能設計 §47.2)。レイアウトと一緒に保存する。
        const next = mergePaneDisplay(v.display, a.patch);
        if (next !== v.display) this.viewChange.emit({ display: next });
        return;
      }
      case 'occlusion': {
        // ロケーションマーカーの遮蔽の入切(帯のアイコンボタン。機能設計 §20.5.12・§58.14)。
        const next = mergePaneDisplay(v.display, { markerOcclusion: !v.display.markerOcclusion });
        this.viewChange.emit({ display: next });
        return;
      }
      case 'orient':
        if (view?.orient(a.button)) this.#refresh(true);
        return;
      case 'lock':
        this.viewChange.emit({ viewLock: v.viewLock === a.lock ? 'none' : a.lock });
        return;
      case 'fit':
        if (view?.fitBox(this.#effectiveBoxSignal())) this.#refresh(true);
        return;
      case 'close':
        this.close.emit();
    }
  }

  /** 試験の口 panes3d() の 1 要素(詳細設計 §58.16)。 */
  probe(): Pane3dProbe {
    const view = this.#view;
    const cam = view?.cloudCamera ?? null;
    const box = this.setting().crop === 'linked' ? this.#crop.viewBox() : this.#appliedBox;
    return {
      slot: this.slot(),
      facing: this.setting().facing,
      crop: this.setting().crop,
      view: { ...this.setting().view },
      size: [this.#size[0], this.#size[1]],
      renders: this.#renders,
      panoId: view?.panoId ?? null,
      camera: cam === null ? null : { position: [...cam.position], yaw: cam.yaw, pitch: cam.pitch, fov: cam.fov, orthoMpp: cam.orthoMpp ?? null },
      center: this.#center === null ? null : [...this.#center],
      box: box === null || box === undefined ? null : { center: [...box.center], size: [...box.size], yaw: box.yaw },
      handles: this.#handles.map((h) => ({ id: h.handle, x: h.x, y: h.y })),
      outlines: this.#outlineCount,
      markers: this.#markers.map((m) => ({ imageId: m.imageId, x: m.x, y: m.y })),
      frustum: this.#frustumPx === null ? null : { apex: { ...this.#frustumPx.apex }, base: this.#frustumPx.base.map((b) => ({ ...b })) },
    };
  }

  ngOnDestroy(): void {
    this.#detach();
  }
}

const samePos = (a: Vec3, b: Vec3): boolean => Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6 && Math.abs(a[2] - b[2]) < 1e-6;
const dist = (a: Vec3, b: Vec3): number => Math.max(1, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]));
