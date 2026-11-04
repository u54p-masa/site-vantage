// フロアマップ(詳細設計 §21.4.7、機能設計 §20.2・§20.5)。3D 表示の左下(状態行の上)に重ねる小さな地図。見出しの行(階の選び・大きさ・閉じる)と canvas を持ち、
// 地(テーマの面の色)→ その階の地図の画像 → パノラマの印 → 選んだ POI の印 → 視点の扇の順に描く。座標の換算は平面図と同じ PlanView(北 = +y が上)。
// クリックは 8 px 以内のパノラマの印を開き、印の外は点群の表示なら視点をその位置へ移し、パノラマの表示ならその階の最も近いパノラマへ移る。
// DOM と canvas の配線なので単体試験のカバレッジに数えない(式は view/floor-map-geom.ts)。
import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, input, signal, untracked, viewChild, type OnDestroy } from '@angular/core';
import type { AffineMatrix12, FloorView } from '../../shared/bridge-api.ts';
import type { ViewPano } from '../../shared/viewer-api.ts';
import { type FloorMapDrawn, FloorMapService } from '../services/floor-map.service.ts';
import { I18nService } from '../services/i18n.service.ts';
import { PanoViewService } from '../services/pano-view.service.ts';
import { PoiService } from '../services/poi.service.ts';
import { SiteService } from '../services/site.service.ts';
import { ThemeService } from '../services/theme.service.ts';
import { CLICK_MOVE_PX } from '../view/constants.ts';
import { MAP_SIZE, applyAffine, clampMarker, composeAffine, datasetFloors, fanOf, floorIndexOf, hitPano, mapFitRect, mapPixelToSite, siteToScreenAffine, zoomMap } from '../view/floor-map-geom.ts';
import { levelForScale } from '../view/floor-map-raster.ts';
import { nearestPano, PANO_EYE_HEIGHT_M } from '../view/pano-look.ts';
import { type PlanView, fitPlanRect, panPlan, screenToPlan } from '../view/plan-camera.ts';

/** Viewport が渡す 3D 表示の口。 */
export interface FloorMapHost {
  /** データセットの座標変換(まだ準備が無ければ null)。 */
  matrix(datasetId: number): AffineMatrix12 | null;
  /** 3D 表示の縦横比(扇の開き)。 */
  aspect(): number;
  /** 点群の表示の視点を (x, y, z) へ移す(z が null なら今の高さ。向きは保つ)。 */
  flyTo(x: number, y: number, z: number | null): void;
}

const FAN_PX = 28;
const PANO_PX = 4;
const CURRENT_PX = 6;
const POI_PX = 5;

const css = (name: string, fallback: string): string => {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v === '' ? fallback : v;
};

const floorLabel = (floors: readonly FloorView[], f: FloorView): string => {
  const buildings = new Set(floors.map((x) => x.building).filter((b) => b !== null));
  return buildings.size > 1 && f.building !== null ? `${f.building} / ${f.name}` : f.name;
};

@Component({
  selector: 'sv-floor-map',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (map.open()) {
      <div class="floor-map" data-testid="floor-map" [class.large]="map.large()" [attr.data-floor]="map.shownFloor()" [attr.data-auto]="map.choice() === 'auto'">
        <div class="head">
          @if (map.floors().length > 0) {
            <select class="floor" data-testid="floor-map-floor" [attr.aria-label]="i18n.t('floorMap.floor')" (change)="choose($event)">
              <option value="auto" [selected]="map.choice() === 'auto'">{{ autoLabel() }}</option>
              @for (f of map.floors(); track $index) {
                <option [value]="$index" [selected]="map.choice() === $index">{{ labelOf(f) }}</option>
              }
            </select>
          } @else {
            <span class="title">{{ i18n.t('floorMap.title') }}</span>
          }
          <span class="spacer"></span>
          <button type="button" class="icon" data-testid="floor-map-size" [attr.aria-pressed]="map.large()" [title]="i18n.t(map.large() ? 'floorMap.smaller' : 'floorMap.larger')" (click)="map.large.set(!map.large())">{{ map.large() ? '−' : '+' }}</button>
          <button type="button" class="icon" data-testid="floor-map-close" [title]="i18n.t('floorMap.close')" (click)="map.setOpen(false)">×</button>
        </div>
        @if (map.reason(); as r) {
          <div class="reason" data-testid="floor-map-reason" [attr.data-reason]="r" [style.width.px]="size()[0]">{{ i18n.t('floorMap.reason.' + r) }}</div>
        } @else {
          <canvas
            #canvas
            data-testid="floor-map-canvas"
            [style.width.px]="size()[0]"
            [style.height.px]="size()[1]"
            (pointerdown)="down($event)"
            (pointermove)="move($event)"
            (pointerup)="up($event)"
            (pointercancel)="press = null"
            (wheel)="wheel($event)"
            (contextmenu)="$event.preventDefault()"
          ></canvas>
        }
      </div>
    } @else {
      <button type="button" class="btn btn-sm open" data-testid="floor-map-open" (click)="map.setOpen(true)">{{ i18n.t('floorMap.open') }}</button>
    }
  `,
  styles: `
    :host { position: absolute; left: 8px; bottom: 36px; z-index: 2; }
    .floor-map { display: flex; flex-direction: column; background: var(--surface); border: 1px solid var(--border); border-radius: 4px; box-shadow: 0 2px 6px rgba(0, 0, 0, 0.15); overflow: hidden; }
    .head { display: flex; align-items: center; gap: 4px; padding: 3px 4px; border-bottom: 1px solid var(--border); font-size: 12px; color: var(--app-fg); }
    .title { padding: 0 4px; color: var(--muted); }
    .spacer { flex: 1; }
    .floor { max-width: 160px; font-size: 12px; color: var(--app-fg); background: var(--panel-bg); border: 1px solid var(--border); border-radius: 3px; }
    .icon { width: 22px; height: 20px; padding: 0; font-size: 13px; line-height: 1; color: var(--app-fg); background: none; border: 1px solid transparent; border-radius: 3px; cursor: pointer; }
    .icon:hover { background: var(--hover-bg); border-color: var(--border); }
    canvas { display: block; touch-action: none; cursor: crosshair; }
    .reason { box-sizing: border-box; padding: 8px 10px; font-size: 12px; color: var(--state-warning-text); }
  `,
})
export class FloorMap implements OnDestroy {
  protected readonly i18n = inject(I18nService);
  protected readonly map = inject(FloorMapService);
  readonly #pano = inject(PanoViewService);
  readonly #poi = inject(PoiService);
  readonly #site = inject(SiteService);
  readonly #theme = inject(ThemeService);
  readonly host = input<FloorMapHost | null>(null);
  private readonly canvas = viewChild<ElementRef<HTMLCanvasElement>>('canvas');
  /** 地図の見え方(階・大きさ・地図が替わると収め直す)。 */
  readonly #view = signal<PlanView | null>(null);
  protected press: { x: number; y: number; lastX: number; lastY: number; moved: number } | null = null;
  /** 描いたもの(試験の口)。 */
  drawn: FloorMapDrawn = { view: null, panos: [], camera: null, poi: null, maps: 0 };

  protected readonly size = computed(() => (this.map.large() ? MAP_SIZE.large : MAP_SIZE.small));

  /** データセット → 置く階(パノラマの最も多い階。パノラマの無いデータセットは無い)。 */
  readonly #datasetFloors = computed(() => datasetFloors(this.#pano.panos(), this.map.floors()));

  /** 出している階のパノラマ(階の無いサイトは全部)。 */
  readonly #floorPanos = computed<readonly ViewPano[]>(() => {
    const floors = this.map.floors();
    const shown = this.map.shownFloor();
    return shown === null ? this.#pano.panos() : this.#pano.panos().filter((p) => floorIndexOf(floors, p.position[2]) === shown);
  });

  /** 出している階に置く地図。 */
  readonly #floorMaps = computed(() => {
    const shown = this.map.shownFloor();
    const of = this.#datasetFloors();
    return this.map.maps().filter((m) => shown === null || !of.has(m.datasetId) || of.get(m.datasetId) === shown);
  });

  protected readonly autoLabel = computed(() => {
    const floors = this.map.floors();
    const shown = this.map.shownFloor();
    const f = shown === null ? undefined : floors[shown];
    return f === undefined ? this.i18n.t('floorMap.auto') : this.i18n.t('floorMap.autoFloor', { floor: floorLabel(floors, f) });
  });

  constructor() {
    this.map.drawnProbe = () => this.drawn;
    // 階・大きさ・地図・パノラマの一覧・座標変換(準備の届き)が替わると収め直す。
    effect(() => {
      this.map.shownFloor();
      this.size();
      this.#floorMaps();
      this.#floorPanos();
      this.#site.bounds();
      untracked(() => this.#fit());
    });
    effect(() => {
      const canvas = this.canvas()?.nativeElement ?? null;
      this.#view();
      this.map.camera();
      this.#pano.current();
      this.#poi.selectedLocation();
      this.#theme.background();
      this.#theme.theme();
      this.size();
      this.i18n.language();
      untracked(() => this.#draw(canvas));
    });
  }

  protected labelOf(f: FloorView): string {
    return floorLabel(this.map.floors(), f);
  }

  protected choose(e: Event): void {
    const v = (e.target as HTMLSelectElement).value;
    this.map.choice.set(v === 'auto' ? 'auto' : Number(v));
  }

  #fit(): void {
    const host = this.host();
    const corners: (readonly [number, number])[] = [];
    if (host !== null) {
      for (const m of this.#floorMaps()) {
        const matrix = host.matrix(m.datasetId);
        if (matrix === null) continue;
        const t = mapPixelToSite(m, m.height, matrix);
        for (const [i, j] of [[0, 0], [m.width, 0], [0, m.height], [m.width, m.height]] as const) corners.push(applyAffine(t, i, j));
      }
    }
    // パノラマがあればその範囲 + 3 m、無ければ地図の画像の範囲(10 m 四方より狭ければ広げる。§20.5.3)。
    const rect = mapFitRect(this.#floorPanos().map((p) => [p.position[0], p.position[1]] as const), corners);
    const [w, h] = this.size();
    if (rect === null) {
      const b = this.#site.bounds();
      this.#view.set(b === null ? null : fitPlanRect({ x0: b.min[0], y0: b.min[1], x1: b.max[0], y1: b.max[1] }, w / h, null));
      return;
    }
    this.#view.set(fitPlanRect(rect, w / h, null));
  }

  #draw(canvas: HTMLCanvasElement | null): void {
    const view = this.#view();
    if (canvas === null) {
      this.drawn = { view, panos: [], camera: null, poi: null, maps: 0 };
      return;
    }
    const [w, h] = this.size();
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    const ctx = canvas.getContext('2d');
    if (ctx === null) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = css('--surface', '#ffffff');
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const host = this.host();
    if (view === null) {
      this.drawn = { view, panos: [], camera: null, poi: null, maps: 0 };
      return;
    }
    const toScreen = siteToScreenAffine(view, w, h);
    let drawnMaps = 0;
    if (host !== null) {
      for (const m of this.#floorMaps()) {
        const matrix = host.matrix(m.datasetId);
        if (matrix === null) continue;
        const t = composeAffine(toScreen, mapPixelToSite(m, m.height, matrix));
        // 画面の 1 px あたりの画像の画素の数から墨の段を選び、段の縮みの分だけ拡大を足す(§20.5.3)。
        const perPx = 1 / Math.sqrt(Math.abs(t[0] * t[3] - t[1] * t[2]) || 1);
        const k = levelForScale(perPx, m.levels.length);
        const level = m.levels[k] ?? { image: m.image, width: m.width, height: m.height };
        const sx = m.width / level.width;
        const sy = m.height / level.height;
        ctx.setTransform(t[0] * sx * dpr, t[1] * sx * dpr, t[2] * sy * dpr, t[3] * sy * dpr, t[4] * dpr, t[5] * dpr);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.filter = this.#theme.theme() === 'dark' ? 'invert(1)' : 'none';
        ctx.drawImage(level.image, 0, 0);
        ctx.filter = 'none';
        drawnMaps++;
      }
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const accent = css('--accent', '#1a73e8');
    const fg = css('--app-fg', '#1f2328');
    const current = this.#pano.current()?.imageId ?? null;
    const panos = this.#floorPanos().map((p) => {
      const [x, y] = applyAffine(toScreen, p.position[0], p.position[1]);
      return { imageId: p.imageId, x, y };
    });
    for (const p of panos) {
      const now = p.imageId === current;
      ctx.beginPath();
      ctx.arc(p.x, p.y, now ? CURRENT_PX : PANO_PX, 0, Math.PI * 2);
      ctx.fillStyle = accent;
      ctx.fill();
      ctx.lineWidth = now ? 2 : 1;
      ctx.strokeStyle = now ? '#ffffff' : fg;
      ctx.stroke();
    }
    let poi: FloorMapDrawn['poi'] = null;
    const loc = this.#poi.selectedLocation();
    if (loc !== null) {
      const [x, y] = applyAffine(toScreen, loc[0], loc[1]);
      poi = { x, y };
      ctx.beginPath();
      ctx.arc(x, y, POI_PX, 0, Math.PI * 2);
      ctx.fillStyle = css('--state-warning-text', '#d97706');
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = fg;
      ctx.stroke();
    }
    let camera: FloorMapDrawn['camera'] = null;
    const cam = this.map.camera();
    if (cam !== null) {
      const [cx, cy] = applyAffine(toScreen, cam.position[0], cam.position[1]);
      // 地図の外の視点(全体を見下ろす視点など)は縁の内側へ寄せ、縁取りを破線にする(§20.5.3)。
      const { x, y, outside } = clampMarker(cx, cy, w, h);
      camera = { x, y, outside };
      const fan = fanOf(cam, host?.aspect() ?? 1);
      // 画面は y が下向きなので、サイトの反時計回りの角度は符号を反す。
      const a0 = (-(fan.heading + fan.spread / 2) * Math.PI) / 180;
      const a1 = (-(fan.heading - fan.spread / 2) * Math.PI) / 180;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.arc(x, y, FAN_PX, a0, a1);
      ctx.closePath();
      ctx.globalAlpha = 0.35;
      ctx.fillStyle = accent;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = accent;
      ctx.setLineDash(outside ? [4, 3] : []);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(x, y, 3, 0, Math.PI * 2);
      ctx.fillStyle = accent;
      ctx.fill();
    }
    this.drawn = { view, panos, camera, poi, maps: drawnMaps };
  }

  #local(e: { clientX: number; clientY: number; currentTarget: EventTarget | null }): [number, number] {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }

  protected down(e: PointerEvent): void {
    if (e.button !== 0) return;
    const [x, y] = this.#local(e);
    this.press = { x, y, lastX: x, lastY: y, moved: 0 };
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
  }

  protected move(e: PointerEvent): void {
    const p = this.press;
    const view = this.#view();
    if (p === null || view === null) return;
    const [x, y] = this.#local(e);
    p.moved = Math.max(p.moved, Math.hypot(x - p.x, y - p.y));
    if (p.moved > CLICK_MOVE_PX) this.#view.set(panPlan(view, x - p.lastX, y - p.lastY, this.size()[1]));
    p.lastX = x;
    p.lastY = y;
  }

  protected up(e: PointerEvent): void {
    const p = this.press;
    this.press = null;
    if (p === null || p.moved > CLICK_MOVE_PX) return;
    const [x, y] = this.#local(e);
    this.#click(x, y);
  }

  #click(x: number, y: number): void {
    const hit = hitPano(this.drawn.panos, x, y);
    if (hit !== null) {
      void this.#pano.open(hit);
      return;
    }
    const view = this.#view();
    if (view === null) return;
    const [w, h] = this.size();
    const [sx, sy] = screenToPlan(view, x, y, w, h);
    if (this.#pano.kind() === 'pano') {
      const near = nearestPano(this.#floorPanos(), [sx, sy, 0]);
      if (near !== null) void this.#pano.open(near.imageId);
      return;
    }
    const shown = this.map.shownFloor();
    const floor = shown === null ? undefined : this.map.floors()[shown];
    this.host()?.flyTo(sx, sy, floor === undefined ? null : floor.floor + PANO_EYE_HEIGHT_M);
  }

  protected wheel(e: WheelEvent): void {
    const view = this.#view();
    if (view === null) return;
    e.preventDefault();
    const [x, y] = this.#local(e);
    const [w, h] = this.size();
    this.#view.set(zoomMap(view, x, y, e.deltaY, w, h));
  }

  /** 試験の口: サイト座標 → canvas の px(見え方が無ければ null)。 */
  screenOf(x: number, y: number): readonly [number, number] | null {
    const view = this.#view();
    if (view === null) return null;
    const [w, h] = this.size();
    return applyAffine(siteToScreenAffine(view, w, h), x, y);
  }

  ngOnDestroy(): void {
    if (this.map.drawnProbe !== null) this.map.drawnProbe = null;
  }
}
