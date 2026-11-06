// 点群の立面のペイン(詳細設計 §58.9・§58.15、機能設計 §58.6〜§58.8・§58.13)。プライマリビューの WebGL の canvas の左下へ副ペインとして描いてもらい(ViewEngine.addSubView)、
// この 2D の canvas へ写して、プライマリビューの視点の印を重ねる。見せる範囲はプライマリビューのカメラが動くとその位置を中心にし直し、動かない間は利用者の平行移動・拡大縮小を保つ。
// クロップは linked(プライマリの箱のまま)・own(このペインの箱。取っ手で編集)・off(切り取らず、他の箱を線だけで描く)。
import { ChangeDetectionStrategy, Component, ElementRef, Injector, effect, inject, input, signal, untracked, viewChild, type OnDestroy, type Signal } from '@angular/core';
import { OrthographicCamera, type Object3D } from 'three';
import type { ElevationFacing, PaneCrop } from '../../shared/bridge-api.ts';
import { paneAt, type PaneSlot } from '../../shared/center-layout.ts';
import type { CropBox } from '../../shared/crop.ts';
import type { ElevationProbe } from '../../shared/test-probe.ts';
import { CropService } from '../services/crop.service.ts';
import { I18nService } from '../services/i18n.service.ts';
import { SettingsService } from '../services/settings.service.ts';
import { dot, type Vec3 } from '../view/cloud-camera.ts';
import { cropBoxAt, cropCorners, cropOriented, CROP_EDGE_COLOR } from '../view/crop-box.ts';
import { CropLayer } from '../view/crop-layer.ts';
import { boxCorners, centerOn, dragElevationBox, elevationBoxHandles, elevationBoxRect, ELEVATION_HANDLE_PX, facingDir, facingRight, fitView, initialView, panElevation, pickElevationBoxHandle, sightMarks, writeElevationCamera, zoomElevation, type ElevationBoxHandle, type ElevationView, type SightMarks } from '../view/elevation-camera.ts';
import type { LodCamera } from '../view/lod-selector.ts';
import type { SiteViewController } from '../view/site-view-controller.ts';
import { ORTHO_NEAR_M, type SubView, type SubViewFrame, type ViewEngine } from '../view/view-engine.ts';

/** 立面のペインが Viewport から受ける口(詳細設計 §58.5)。 */
export interface ElevationHost {
  engine(): ViewEngine | null;
  readonly controller: Signal<SiteViewController | null>;
  /** プライマリビューの縦横比(画角の線の水平の画角)。 */
  aspect(): number;
}

/** 他のペインの own の箱を線だけで描く色(機能設計 §58.13)。 */
export const PANE_OUTLINE_COLOR = '#7fd3ff';

const MARK_RADIUS = 6;

@Component({
  selector: 'sv-elevation-pane',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'data-testid': 'elevation-pane', '[attr.data-facing]': 'facing()', '[attr.data-crop]': 'crop()' },
  template: `
    <canvas
      #canvas
      data-testid="elevation-canvas"
      [attr.aria-label]="i18n.t('layout.elevationCanvas')"
      [style.cursor]="cursor() || null"
      (pointerdown)="down($event)"
      (pointermove)="move($event)"
      (pointerup)="up($event)"
      (pointercancel)="up($event)"
      (pointerleave)="leave()"
      (wheel)="wheel($event)"
      (dblclick)="double()"
      (keydown.escape)="escape()"
      (contextmenu)="$event.preventDefault()"
      tabindex="-1"
    ></canvas>
    <div class="facing" data-testid="elevation-facing">{{ i18n.t('layout.facing.' + facing()) }}</div>
  `,
  styles: `
    :host { position: relative; display: block; width: 100%; height: 100%; overflow: hidden; background: #000; }
    canvas { display: block; width: 100%; height: 100%; touch-action: none; outline: none; }
    .facing { position: absolute; top: 8px; right: 8px; padding: 2px 8px; font-size: 11px; color: #e6e6e6; background: rgba(32, 33, 36, 0.8); border: 1px solid rgba(255, 255, 255, 0.2); border-radius: 4px; pointer-events: none; }
  `,
})
export class ElevationPane implements OnDestroy {
  protected readonly i18n = inject(I18nService);
  readonly #crop = inject(CropService);
  readonly #settings = inject(SettingsService);
  readonly #injector = inject(Injector);
  readonly slot = input.required<PaneSlot>();
  readonly facing = input.required<ElevationFacing>();
  readonly crop = input.required<PaneCrop>();
  readonly host = input.required<ElevationHost>();
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  protected readonly cursor = signal('');

  readonly #camera = new OrthographicCamera(-1, 1, 1, -1, ORTHO_NEAR_M, 20_000);
  #view: ElevationView | null = null;
  #lastCam: Vec3 | null = null;
  #facingSeen: ElevationFacing | null = null;
  #size: [number, number] = [1, 1];
  #renders = 0;
  #marks: SightMarks | null = null;
  #handles: { handle: string; x: number; y: number }[] = [];
  #outlineCount = 0;
  #appliedBox: CropBox | null = null;
  readonly #outlines: CropLayer[] = [];
  #drag: { kind: 'pan'; x: number; y: number } | { kind: 'crop'; x: number; y: number; handle: ElevationBoxHandle; start: CropBox } | null = null;
  #off: (() => void)[] = [];

  constructor() {
    // 3D 表示ができたら副ペインと LOD の口を足す(コントローラが替われば足し直す)。
    effect((onCleanup) => {
      const c = this.host().controller();
      const engine = untracked(() => this.host().engine());
      if (c === null || engine === null) return;
      untracked(() => this.#attach(engine, c));
      onCleanup(() => this.#detach());
    });
    // 向き・クロップの選び方・箱・編集の入切が変われば描き直して選び直す。own に替えたら箱を用意する。
    effect(() => {
      this.facing();
      const mode = this.crop();
      this.#crop.paneBoxes();
      this.#crop.box();
      this.#crop.edit();
      untracked(() => {
        if (mode === 'own') this.#crop.ensurePaneBox(this.slot(), () => this.#defaultOwnBox());
        this.#refresh(true);
      });
    });
    effect((onCleanup) => {
      const el = this.canvas().nativeElement;
      const ro = new ResizeObserver(() => {
        this.#size = [Math.max(1, el.clientWidth), Math.max(1, el.clientHeight)];
        this.#refresh(true);
      });
      ro.observe(el);
      this.#size = [Math.max(1, el.clientWidth), Math.max(1, el.clientHeight)];
      onCleanup(() => ro.disconnect());
    }, { injector: this.#injector });
  }

  #attach(engine: ViewEngine, c: SiteViewController): void {
    this.#detach();
    const sub: SubView = { prepare: () => this.#prepare(c), present: (src, sx, sy, sw, sh) => this.#present(src, sx, sy, sw, sh, c) };
    this.#off.push(engine.addSubView(sub), c.addLodView(() => this.#lodView(c)));
  }

  #detach(): void {
    for (const off of this.#off.splice(0)) off();
    this.#drag = null;
    for (const l of this.#outlines.splice(0)) l.dispose();
  }

  #refresh(reselect: boolean): void {
    const c = this.host().controller();
    this.host().engine()?.requestRender();
    if (reselect) c?.requestReselect();
  }

  /** 見せる範囲をプライマリビューのカメラに合わせ、立面のカメラへ書く(カメラが無ければ偽)。 */
  #sync(c: SiteViewController): boolean {
    const cam = c.navigator.camera;
    if (cam === null) return false;
    const facing = this.facing();
    const p = cam.position;
    if (this.#view === null) this.#view = initialView(p, facing, c.view.bounds());
    else if (this.#facingSeen !== facing) this.#view = centerOn(p, facing, this.#view.height);
    else if (this.#lastCam === null || Math.abs(this.#lastCam[0] - p[0]) > 1e-6 || Math.abs(this.#lastCam[1] - p[1]) > 1e-6 || Math.abs(this.#lastCam[2] - p[2]) > 1e-6) this.#view = centerOn(p, facing, this.#view.height);
    this.#facingSeen = facing;
    this.#lastCam = [p[0], p[1], p[2]];
    writeElevationCamera(this.#camera, this.#view, facing, this.#size[0] / this.#size[1]);
    return true;
  }

  #centerPoint(v: ElevationView, p: Vec3): Vec3 {
    const f = this.facing();
    const r = facingRight(f);
    const d = facingDir(f);
    const k = dot(p, d);
    return [r[0] * v.cu + d[0] * k, r[1] * v.cu + d[1] * k, v.cz];
  }

  #defaultOwnBox(): CropBox | null {
    const v = this.#view;
    const p = this.#lastCam;
    return v === null || p === null ? null : cropBoxAt(this.#centerPoint(v, p));
  }

  /** 切り取りに当てる箱(undefined はプライマリの箱のまま)。 */
  #cropBox(): CropBox | null | undefined {
    const mode = this.crop();
    if (mode === 'linked') return undefined;
    if (mode === 'off') return null;
    return this.#crop.paneBox(this.slot());
  }

  #lodView(c: SiteViewController): LodCamera | null {
    if (!this.#sync(c)) return null;
    const box = this.#cropBox();
    return { camera: this.#camera, height: this.#size[1], ...(box === undefined ? {} : { crop: box === null ? null : cropOriented(box) }) };
  }

  #prepare(c: SiteViewController): SubViewFrame | null {
    if (!this.#sync(c)) return null;
    const [w, h] = this.#size;
    const box = this.#cropBox();
    const mode = this.crop();
    const editable = this.#crop.edit();
    const only: Object3D[] = [c.view.root];
    // own の箱: 辺を線で描き、編集が入っていれば矩形の辺の取っ手を 2D で重ねる(詳細設計 §58.15)。
    const outlines: { box: CropBox; color: string }[] = [];
    const own = mode === 'own' ? (box ?? null) : null;
    this.#handles = [];
    if (own !== null) {
      outlines.push({ box: own, color: CROP_EDGE_COLOR });
      if (editable && this.#view !== null) this.#handles = elevationBoxHandles(elevationBoxRect(own, this.facing(), this.#view, w, h));
    }
    if (mode === 'off') {
      const primary = this.#crop.box();
      if (primary !== null) outlines.push({ box: primary, color: CROP_EDGE_COLOR });
      const layout = this.#settings.settings().center;
      for (const [slot, b] of this.#crop.paneBoxes()) if (slot !== this.slot() && paneAt(layout, slot).kind === 'elevation' && paneAt(layout, slot).crop === 'own') outlines.push({ box: b, color: PANE_OUTLINE_COLOR });
    }
    this.#outlineCount = mode === 'off' ? outlines.length : 0;
    const scene = this.host().engine()?.scene ?? null;
    while (scene !== null && this.#outlines.length < outlines.length) this.#outlines.push(new CropLayer(scene, this.#camera));
    this.#outlines.forEach((l, i) => {
      const o = outlines[i];
      l.update(o === undefined ? null : { box: o.box, handles: [], hover: null, metersPerPx: () => 1, edgeColor: o.color });
      if (o !== undefined) only.push(l.group);
      l.group.visible = false;
    });
    const u = c.view.sharedUniforms;
    let saved: { h: number; r: number; d: boolean } | null = null;
    let pushed = false;
    return {
      camera: this.#camera,
      width: w,
      height: h,
      only,
      before: (scale) => {
        saved = { h: u.uViewportHeight.value, r: u.uPixelRatio.value, d: u.uDollhouse.value };
        u.uViewportHeight.value = h;
        u.uPixelRatio.value = window.devicePixelRatio * scale;
        u.uDollhouse.value = false;
        if (box !== undefined) {
          c.view.pushCrop(box);
          pushed = true;
        }
        this.#appliedBox = box === undefined ? this.#crop.box() : box;
      },
      after: () => {
        if (pushed) c.view.popCrop();
        if (saved !== null) {
          u.uViewportHeight.value = saved.h;
          u.uPixelRatio.value = saved.r;
          u.uDollhouse.value = saved.d;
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
    if (this.#handles.length > 0) {
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      const half = ELEVATION_HANDLE_PX / 2;
      for (const hd of this.#handles) {
        ctx.fillStyle = this.#drag?.kind === 'crop' && this.#drag.handle === hd.handle ? CROP_EDGE_COLOR : '#ffffff';
        ctx.strokeStyle = '#333333';
        ctx.lineWidth = 1.5;
        ctx.fillRect(hd.x - half, hd.y - half, ELEVATION_HANDLE_PX, ELEVATION_HANDLE_PX);
        ctx.strokeRect(hd.x - half, hd.y - half, ELEVATION_HANDLE_PX, ELEVATION_HANDLE_PX);
      }
    }
    // プライマリビューの視点の印(機能設計 §58.7)。
    const cam = c.navigator.camera;
    const v = this.#view;
    this.#marks = null;
    if (cam === null || v === null) return;
    const marks = sightMarks(cam, this.host().aspect(), this.facing(), v, w, h);
    if (marks.at.x < 0 || marks.at.y < 0 || marks.at.x > w || marks.at.y > h) return;
    this.#marks = marks;
    const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#1a73e8';
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.strokeStyle = accent;
    ctx.lineCap = 'round';
    for (const r of marks.rays) {
      ctx.lineWidth = r.kind === 'center' ? 2.5 : 1.2;
      ctx.beginPath();
      ctx.moveTo(marks.at.x, marks.at.y);
      ctx.lineTo(r.x, r.y);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(marks.at.x, marks.at.y, MARK_RADIUS, 0, Math.PI * 2);
    ctx.fillStyle = accent;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
  }

  // ---- 操作(見るだけ。own の箱の取っ手だけを例外に受ける) ----

  #local(e: MouseEvent): [number, number] {
    const r = this.canvas().nativeElement.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }

  /** own の箱の取っ手(編集が入っていて箱があるときだけ)。 */
  #ownHandleAt(x: number, y: number): { handle: ElevationBoxHandle; box: CropBox } | null {
    if (this.crop() !== 'own' || !this.#crop.edit() || this.#view === null) return null;
    const box = this.#crop.paneBox(this.slot());
    if (box === null) return null;
    const handle = pickElevationBoxHandle(elevationBoxRect(box, this.facing(), this.#view, this.#size[0], this.#size[1]), x, y);
    return handle === null ? null : { handle, box };
  }

  protected down(e: PointerEvent): void {
    if (e.button !== 0) return;
    const [x, y] = this.#local(e);
    const hit = e.ctrlKey || e.shiftKey || e.altKey ? null : this.#ownHandleAt(x, y);
    this.#drag = hit === null ? { kind: 'pan', x, y } : { kind: 'crop', x, y, handle: hit.handle, start: hit.box };
    if (hit !== null) this.cursor.set('grabbing');
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    (e.target as HTMLElement).focus();
    e.preventDefault();
  }

  protected move(e: PointerEvent): void {
    const [x, y] = this.#local(e);
    const d = this.#drag;
    if (d === null) {
      this.cursor.set(this.#ownHandleAt(x, y) === null ? '' : 'grab');
      return;
    }
    if (this.#view === null) return;
    if (d.kind === 'crop') {
      this.#crop.setPaneBox(this.slot(), dragElevationBox(d.start, d.handle, this.facing(), this.#view, this.#size[1], x - d.x, y - d.y), false);
      return;
    }
    this.#view = panElevation(this.#view, x - d.x, y - d.y, this.#size[1]);
    this.#drag = { kind: 'pan', x, y };
    this.#refresh(true);
  }

  protected up(e: PointerEvent): void {
    const d = this.#drag;
    this.#drag = null;
    if ((e.target as HTMLElement).hasPointerCapture?.(e.pointerId)) (e.target as HTMLElement).releasePointerCapture(e.pointerId);
    if (d?.kind === 'crop') {
      this.cursor.set('grab');
      const box = this.#crop.paneBox(this.slot());
      if (box !== null && box !== d.start) this.#crop.setPaneBox(this.slot(), box, true);
    }
  }

  protected leave(): void {
    if (this.#drag === null) this.cursor.set('');
  }

  /** 箱のドラッグの途中の Escape は押した時の箱へ戻す(保存しない)。 */
  protected escape(): void {
    const d = this.#drag;
    if (d?.kind !== 'crop') return;
    this.#drag = null;
    this.cursor.set('');
    this.#crop.setPaneBox(this.slot(), d.start, false);
  }

  protected wheel(e: WheelEvent): void {
    e.preventDefault();
    if (this.#view === null) return;
    const [x, y] = this.#local(e);
    this.#view = zoomElevation(this.#view, x, y, e.deltaY, this.#size[0], this.#size[1]);
    this.#refresh(true);
  }

  /** 全体(クロップの箱があればその箱)を収める。 */
  protected double(): void {
    const c = this.host().controller();
    if (c === null) return;
    const box = this.#cropBox();
    const crop = box === undefined ? this.#crop.box() : box;
    const corners = crop !== null ? cropCorners(crop) : null;
    const bounds = c.view.bounds();
    const aspect = this.#size[0] / this.#size[1];
    if (corners !== null) this.#view = fitView(corners, this.facing(), aspect);
    else if (bounds !== null) this.#view = fitView(boxCorners(bounds), this.facing(), aspect);
    this.#refresh(true);
  }

  /** 試験の口 elevation() の 1 要素(詳細設計 §58.12)。 */
  probe(): ElevationProbe {
    const m = this.#marks;
    const box = this.crop() === 'linked' ? this.#crop.box() : this.#appliedBox;
    return {
      slot: this.slot(),
      facing: this.facing(),
      crop: this.crop(),
      size: [this.#size[0], this.#size[1]],
      view: this.#view === null ? null : { ...this.#view },
      renders: this.#renders,
      at: m === null ? null : { ...m.at },
      rays: m === null ? [] : m.rays.map((r) => ({ ...r })),
      dir: [...facingDir(this.facing())],
      box: box === null || box === undefined ? null : { center: [...box.center], size: [...box.size], yaw: box.yaw },
      handles: this.#handles.map((h) => ({ id: h.handle, x: h.x, y: h.y })),
      outlines: this.#outlineCount,
    };
  }

  ngOnDestroy(): void {
    this.#detach();
  }
}
