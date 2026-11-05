// フロアマップ(詳細設計 §21.4.7・§21.4.11、機能設計 §20.2・§20.5)。中央パネルの 3D 表示の下に分けた区画。見出しの行(題・階の選び・高さの帯の凡例・閉じる / 開く)と、
// 区画の残り全部の canvas を持つ。canvas の大きさは区画の大きさ(ResizeObserver)で決め、変わると描き直して収め直す。
// 描く順: 地(テーマの面の色)→ その階のカラーの地図のタイル(無ければグリッドマップの墨)→ パノラマの印(mmview2 の高さ別表示の輪。間引く)→ その階の POI の印(表示の木で入れたもの。間引く。§41)
// → 選んだ POI の印(地図に POI を描いていないときだけ)→ 視点の扇と印。POI の印の当たりはパノラマの印より先に見る(クリックで選び、ダブルクリックで見えるパノラマへ移る)。
// 座標の換算は平面図と同じ PlanView(北 = +y が上)。印のクリックは、点群の表示なら点群のまま撮影位置へ動き、パノラマの表示ならそのパノラマへ移る。
// 印の外は点群の表示なら視点をその位置へ移し、パノラマの表示ならその階の最も近いパノラマへ移る。カーソルは矢印のまま。
// DOM と canvas の配線なので単体試験のカバレッジに数えない(式は view/floor-map-geom.ts・floor-map-tiles.ts・map-marker.ts)。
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
import { applyAffine, clampMarker, composeAffine, datasetFloors, fanOf, floorIndexOf, hitPano, mapFitRect, mapPixelToSite, siteToScreenAffine, zoomMap } from '../view/floor-map-geom.ts';
import { levelForScale } from '../view/floor-map-raster.ts';
import { chooseTileLevel, tileDrawPlan, tilePlacement, tiledBounds, tiledMapForFloor, visibleTiles } from '../view/floor-map-tiles.ts';
import { HEIGHT_COLORS, type HeightBand, bandOf } from '../view/height-band.ts';
import { MAP_POI_PX, floorPois, hitMapPoi, layoutMapPois } from '../view/map-poi.ts';
import { MAP_MARKER_HOVER_OPACITY, MAP_MARKER_MIN_PX, MAP_MARKER_OPACITY, MARKER_THIN_RATIO, drawRing, mapMarkerRadius, thinMarkers } from '../view/map-marker.ts';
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

/** 地図の POI の名札(Viewport の .poi-label と同じ見た目)。 */
interface MapPoiLabel {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly title: string;
  readonly state: 'hover' | 'selected';
}

const sameLabels = (a: readonly MapPoiLabel[], b: readonly MapPoiLabel[]): boolean => a.length === b.length && a.every((l, i) => l.id === b[i]!.id && l.x === b[i]!.x && l.y === b[i]!.y && l.title === b[i]!.title && l.state === b[i]!.state);

/** 絵の無い POI の印(3D 表示の既定の印と同じ形: 強調色の角丸の四角に白い丸)。 */
function drawDefaultPoi(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, accent: string): void {
  const h = size / 2;
  const r = 3;
  ctx.beginPath();
  ctx.moveTo(x - h + r, y - h);
  ctx.arcTo(x + h, y - h, x + h, y + h, r);
  ctx.arcTo(x + h, y + h, x - h, y + h, r);
  ctx.arcTo(x - h, y + h, x - h, y - h, r);
  ctx.arcTo(x - h, y - h, x + h, y - h, r);
  ctx.closePath();
  ctx.fillStyle = accent;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(x, y, 5, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
}

const FAN_PX = 28;
const VIEW_MARK_PX = 6;
const POI_PX = 5;
const BANDS: readonly HeightBand[] = ['low', 'medium', 'high'];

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
    <div class="floor-map" data-testid="floor-map" [class.closed]="!map.open()" [attr.data-floor]="map.shownFloor()" [attr.data-auto]="map.choice() === 'auto'">
      <div class="head">
        <span class="title">{{ i18n.t('floorMap.title') }}</span>
        @if (map.open() && map.floors().length > 0) {
          <select class="floor" data-testid="floor-map-floor" [attr.aria-label]="i18n.t('floorMap.floor')" (change)="choose($event)">
            <option value="auto" [selected]="map.choice() === 'auto'">{{ autoLabel() }}</option>
            @for (f of map.floors(); track $index) {
              <option [value]="$index" [selected]="map.choice() === $index">{{ labelOf(f) }}</option>
            }
          </select>
        }
        @if (map.open()) {
          <span class="legend" data-testid="floor-map-legend" [title]="i18n.t('floorMap.legend')">
            @for (b of bands; track b) {
              <span class="chip"><span class="swatch" [style.background]="colors[b]"></span>{{ i18n.t(bandKey(b)) }}</span>
            }
          </span>
        }
        <span class="spacer"></span>
        @if (map.open()) {
          <button type="button" class="icon" data-testid="floor-map-close" [title]="i18n.t('floorMap.close')" [attr.aria-label]="i18n.t('floorMap.close')" (click)="map.setOpen(false)">×</button>
        } @else {
          <button type="button" class="btn btn-sm" data-testid="floor-map-open" (click)="map.setOpen(true)">{{ i18n.t('floorMap.open') }} ▲</button>
        }
      </div>
      @if (map.open()) {
        <div #body class="body">
          @if (map.reason(); as r) {
            <div class="reason" data-testid="floor-map-reason" [attr.data-reason]="r">{{ i18n.t('floorMap.reason.' + r) }}</div>
          } @else {
            <canvas
              #canvas
              data-testid="floor-map-canvas"
              (pointerdown)="down($event)"
              (pointermove)="move($event)"
              (pointerup)="up($event)"
              (pointercancel)="press = null"
              (pointerleave)="leave()"
              (wheel)="wheel($event)"
              (dblclick)="double($event)"
              (contextmenu)="$event.preventDefault()"
            ></canvas>
            @for (l of poiLabels(); track l.id) {
              <div class="poi-label" data-testid="floor-map-poi-label" [attr.data-poi-id]="l.id" [attr.data-state]="l.state" [style.left.px]="l.x + poiHalf" [style.top.px]="l.y">{{ l.title }}</div>
            }
          }
        </div>
      }
    </div>
  `,
  styles: `
    :host { display: block; min-height: 0; overflow: hidden; }
    .floor-map { display: flex; flex-direction: column; height: 100%; background: var(--surface); border-top: 1px solid var(--border); }
    .head { flex: none; display: flex; align-items: center; gap: 8px; height: 28px; padding: 0 6px; border-bottom: 1px solid var(--border); font-size: 12px; color: var(--app-fg); background: var(--panel-bg); }
    .closed .head { border-bottom: none; }
    .title { font-weight: 600; color: var(--muted); }
    .spacer { flex: 1; }
    .floor { max-width: 180px; font-size: 12px; color: var(--app-fg); background: var(--surface); border: 1px solid var(--border); border-radius: 3px; }
    .legend { display: flex; gap: 8px; color: var(--muted); white-space: nowrap; overflow: hidden; }
    .chip { display: inline-flex; align-items: center; gap: 3px; }
    .swatch { display: inline-block; width: 10px; height: 10px; border-radius: 50%; border: 2px solid rgb(51, 51, 51); }
    .icon { width: 22px; height: 20px; padding: 0; font-size: 13px; line-height: 1; color: var(--app-fg); background: none; border: 1px solid transparent; border-radius: 3px; cursor: pointer; }
    .icon:hover { background: var(--hover-bg); border-color: var(--border); }
    .body { position: relative; flex: 1; min-height: 0; overflow: hidden; }
    canvas { position: absolute; inset: 0; display: block; width: 100%; height: 100%; touch-action: none; cursor: default; }
    .poi-label { position: absolute; transform: translateY(-50%); max-width: 320px; height: 32px; box-sizing: border-box; display: flex; align-items: center; padding: 0 8px; font-size: 12px; color: #ffffff; background: rgba(32, 33, 36, 0.82); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; pointer-events: none; }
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
  private readonly body = viewChild<ElementRef<HTMLElement>>('body');
  protected readonly bands = BANDS;
  protected readonly colors = HEIGHT_COLORS;
  /** 地図の見え方(階・区画の大きさ・地図が替わると収め直す)。 */
  readonly #view = signal<PlanView | null>(null);
  /** canvas の CSS px の大きさ(区画の大きさ)。 */
  protected readonly size = signal<readonly [number, number]>([1, 1], { equal: (a, b) => a[0] === b[0] && a[1] === b[1] });
  readonly #hover = signal<number | null>(null);
  /** 地図でホバーしている POI(地図の中だけの状態。§41.4)。 */
  readonly #poiHover = signal<number | null>(null);
  /** 出している POI の名札。 */
  protected readonly poiLabels = signal<readonly MapPoiLabel[]>([], { equal: sameLabels });
  protected readonly poiHalf = MAP_POI_PX / 2;
  #resize: ResizeObserver | null = null;
  protected press: { x: number; y: number; lastX: number; lastY: number; moved: number } | null = null;
  /** 描いたもの(試験の口)。 */
  drawn: FloorMapDrawn = { view: null, panos: [], hidden: 0, camera: null, poi: null, maps: 0, tiles: 0, pending: 0, size: [1, 1], hover: null, pois: [], poiHidden: 0, poiHover: null };

  /** データセット → 置く階(パノラマの最も多い階。パノラマの無いデータセットは無い)。 */
  readonly #datasetFloors = computed(() => datasetFloors(this.#pano.panos(), this.map.floors()));

  /** 出している階のパノラマ(階の無いサイトは全部)。 */
  readonly #floorPanos = computed<readonly ViewPano[]>(() => {
    const floors = this.map.floors();
    const shown = this.map.shownFloor();
    return shown === null ? this.#pano.panos() : this.#pano.panos().filter((p) => floorIndexOf(floors, p.position[2]) === shown);
  });

  /** 出している階の、表示の木で入れた POI(機能設計 §41.2)。 */
  readonly #floorPois = computed(() => floorPois(this.#poi.shownPois(), this.map.floors(), this.map.shownFloor()));

  /** 出している階のカラーの地図(無い・読めない階は null。機能設計 §20.5.5)。 */
  readonly #floorTiled = computed(() => {
    const shown = this.map.shownFloor();
    const t = tiledMapForFloor(this.map.tiled().map((x) => ({ ...x, floorId: x.info.floorId })), shown === null ? undefined : this.map.floors()[shown]);
    this.map.tilesVersion();
    return t === null || this.map.tilesFailed(t.info.id) ? null : t;
  });

  /** 出している階のカラーの地図の ID(タイルが届くたびに収め直さないよう、値で比べる)。 */
  readonly #floorTiledId = computed(() => this.#floorTiled()?.info.id ?? null);

  /** 出している階に置くグリッドマップ(カラーの地図がある階は描かない)。 */
  readonly #floorMaps = computed(() => {
    if (this.#floorTiledId() !== null) return [];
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
    // 区画の大きさを追う(境目のドラッグ・ウィンドウ・左右のパネル)。
    effect((onCleanup) => {
      const body = this.body()?.nativeElement ?? null;
      if (body === null) return;
      const ro = new ResizeObserver(() => this.size.set([Math.max(1, body.clientWidth), Math.max(1, body.clientHeight)]));
      ro.observe(body);
      this.size.set([Math.max(1, body.clientWidth), Math.max(1, body.clientHeight)]);
      this.#resize = ro;
      onCleanup(() => ro.disconnect());
    });
    // 階・区画の大きさ・地図・パノラマの一覧・座標変換(準備の届き)が替わると収め直す。
    effect(() => {
      this.map.shownFloor();
      this.size();
      this.#floorMaps();
      this.#floorTiledId();
      this.#floorPanos();
      this.#site.bounds();
      untracked(() => this.#fit());
    });
    effect(() => {
      const canvas = this.canvas()?.nativeElement ?? null;
      this.#view();
      this.map.camera();
      this.map.tilesVersion();
      this.#floorTiled();
      this.#pano.current();
      this.#poi.selectedLocation();
      this.#floorPois();
      this.#poi.selectedId();
      this.#poi.rows();
      this.#poiHover();
      this.#theme.background();
      this.#theme.theme();
      this.size();
      this.#hover();
      this.i18n.language();
      untracked(() => this.#draw(canvas));
    });
  }

  protected labelOf(f: FloorView): string {
    return floorLabel(this.map.floors(), f);
  }

  protected bandKey(b: HeightBand): string {
    return b === 'low' ? 'floorMap.bandLow' : b === 'medium' ? 'floorMap.bandMedium' : 'floorMap.bandHigh';
  }

  protected choose(e: Event): void {
    const v = (e.target as HTMLSelectElement).value;
    this.map.choice.set(v === 'auto' ? 'auto' : Number(v));
  }

  #fit(): void {
    const host = this.host();
    const corners: (readonly [number, number])[] = [];
    const tiled = this.#floorTiled();
    if (tiled !== null) {
      const b = tiledBounds(tiled.info, tiled.nodes);
      if (b !== null) corners.push([b.x0, b.y0], [b.x1, b.y1]);
    }
    if (host !== null) {
      for (const m of this.#floorMaps()) {
        const matrix = host.matrix(m.datasetId);
        if (matrix === null) continue;
        const t = mapPixelToSite(m, m.height, matrix);
        for (const [i, j] of [[0, 0], [m.width, 0], [0, m.height], [m.width, m.height]] as const) corners.push(applyAffine(t, i, j));
      }
    }
    // パノラマがあればその範囲 + 3 m、無ければ地図の範囲(10 m 四方より狭ければ広げる。§20.5.3)。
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
    const [w, h] = this.size();
    const empty = (): FloorMapDrawn => ({ view, panos: [], hidden: 0, camera: null, poi: null, maps: 0, tiles: 0, pending: 0, size: [w, h], hover: null, pois: [], poiHidden: 0, poiHover: null });
    if (canvas === null) {
      this.drawn = empty();
      this.poiLabels.set([]);
      return;
    }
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
      this.drawn = empty();
      this.poiLabels.set([]);
      return;
    }
    const toScreen = siteToScreenAffine(view, w, h);
    const metersPerPx = view.height / h;
    // カラーの地図のタイル(機能設計 §20.5.5): 画面の 1 px に合う段の、見えているノードを描く。読めていないタイルは祖先の部分で代わりに描く。
    let drawnTiles = 0;
    let pending = 0;
    const tiled = this.#floorTiled();
    const access = tiled === null ? null : this.map.tilesOf(tiled.info.id);
    if (tiled !== null && access !== null) {
      const level = chooseTileLevel(tiled.info, metersPerPx);
      const corners = ([[0, 0], [w, 0], [0, h], [w, h]] as const).map(([x, y]) => screenToPlan(view, x, y, w, h));
      const targets = visibleTiles(tiled.info, tiled.nodes, level, corners);
      // 選んだ段のタイルの復号を始める(届くと描き直す)。
      for (const k of targets) access.image(k);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      const px = tiled.info.tilePx;
      // 自分の画像で描けていないノードの数(試験の口。詳細設計 §37.4.2)。
      pending = targets.filter((k) => !access.has(k)).length;
      for (const d of tileDrawPlan(tiled.nodes, targets, (k) => access.has(k))) {
        const image = access.image(d.source);
        if (image === null) continue;
        const t = composeAffine(toScreen, tilePlacement(tiled.info, tiled.nodes[d.target]!));
        ctx.setTransform(t[0] * dpr, t[1] * dpr, t[2] * dpr, t[3] * dpr, t[4] * dpr, t[5] * dpr);
        // 隣り合うタイルの継ぎ目が見えないよう、描く先を 0.5 px 広げる。
        ctx.drawImage(image, d.u * image.width, d.v * image.height, d.size * image.width, d.size * image.height, -0.25, -0.25, px + 0.5, px + 0.5);
        drawnTiles++;
      }
    }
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
    // パノラマの印(機能設計 §20.5.6): 実寸 0.4 m で 8 px を下回らない輪。今のパノラマを先に残して重なりを間引く。
    const current = this.#pano.current()?.imageId ?? null;
    const floors = this.map.floors();
    const panos = this.#floorPanos();
    const r = mapMarkerRadius(metersPerPx);
    const points = panos.map((p) => {
      const [x, y] = applyAffine(toScreen, p.position[0], p.position[1]);
      return { imageId: p.imageId, x, y, band: bandOf(p, floors) };
    });
    const first = points.findIndex((p) => p.imageId === current);
    const keep = thinMarkers(points, r * 2 * MARKER_THIN_RATIO, first < 0 ? undefined : first);
    const hover = this.#hover();
    const shown: FloorMapDrawn['panos'][number][] = [];
    points.forEach((p, i) => {
      if (!keep[i]) return;
      const strong = p.imageId === current || p.imageId === hover;
      drawRing(ctx, p.x, p.y, r, HEIGHT_COLORS[p.band], strong ? MAP_MARKER_HOVER_OPACITY : MAP_MARKER_OPACITY);
      shown.push({ imageId: p.imageId, x: p.x, y: p.y, r });
    });
    // その階の POI の印(機能設計 §41.3): 3D と同じ絵を 32 px の四角で、選んでいる POI を先に残して重なりを間引き、残す順の逆に描く。ホバーは最後にもう一度描く。
    const selectedId = this.#poi.selectedId();
    const poiHover = this.#poiHover();
    const layout = layoutMapPois(this.#floorPois(), (x, y) => applyAffine(toScreen, x, y), w, h, selectedId);
    const half = MAP_POI_PX / 2;
    const drawnPois: FloorMapDrawn['pois'][number][] = [];
    const drawPoi = (p: (typeof layout.drawn)[number]): boolean => {
      const image = p.iconId === null ? null : this.#poi.iconImage(p.iconId);
      if (image === null) drawDefaultPoi(ctx, p.x, p.y, MAP_POI_PX, accent);
      else ctx.drawImage(image, p.x - half, p.y - half, MAP_POI_PX, MAP_POI_PX);
      return image !== null;
    };
    for (const p of layout.drawn) drawnPois.push({ id: p.id, x: p.x, y: p.y, size: MAP_POI_PX, icon: drawPoi(p) });
    const hovered = layout.drawn.find((p) => p.id === poiHover);
    if (hovered !== undefined) drawPoi(hovered);
    const titles = new Map(this.#poi.rows().map((row) => [row.id, row.title]));
    const labels: MapPoiLabel[] = [];
    for (const [id, state] of [[selectedId, 'selected'], [poiHover, 'hover']] as const) {
      const p = id === null || labels.some((l) => l.id === id) ? undefined : layout.drawn.find((d) => d.id === id);
      if (p !== undefined) labels.push({ id: p.id, x: p.x, y: p.y, title: titles.get(p.id) ?? '', state });
    }
    this.poiLabels.set(labels);
    let poi: FloorMapDrawn['poi'] = null;
    const loc = this.#poi.selectedLocation();
    // 選んだ POI を地図に描いていなければ、これまでどおり位置に小さな丸を描く(§20.5.3)。
    if (loc !== null && !drawnPois.some((p) => p.id === selectedId)) {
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
      drawRing(ctx, x, y, VIEW_MARK_PX, '#ffffff', 1);
    }
    this.drawn = { view, panos: shown, hidden: points.length - shown.length, camera, poi, maps: drawnMaps, tiles: drawnTiles, pending, size: [w, h], hover, pois: drawnPois, poiHidden: layout.hidden, poiHover: hovered === undefined ? null : hovered.id };
  }

  #local(e: { clientX: number; clientY: number; currentTarget: EventTarget | null }): [number, number] {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }

  /** 描いた印のうち (x, y) の当たり(印の半径の中で最も近い。8 px より小さい印は 8 px)。 */
  #hit(x: number, y: number): number | null {
    const r = this.drawn.panos[0]?.r ?? MAP_MARKER_MIN_PX;
    return hitPano(this.drawn.panos, x, y, Math.max(MAP_MARKER_MIN_PX, r));
  }

  protected down(e: PointerEvent): void {
    if (e.button !== 0) return;
    const [x, y] = this.#local(e);
    this.press = { x, y, lastX: x, lastY: y, moved: 0 };
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
  }

  protected move(e: PointerEvent): void {
    const p = this.press;
    const [x, y] = this.#local(e);
    if (p === null) {
      // POI の印の当たりをパノラマの印より先に見る(§41.4)。
      const poi = hitMapPoi(this.drawn.pois, x, y);
      this.#poiHover.set(poi);
      this.#hover.set(poi === null ? this.#hit(x, y) : null);
      return;
    }
    const view = this.#view();
    if (view === null) return;
    p.moved = Math.max(p.moved, Math.hypot(x - p.x, y - p.y));
    if (p.moved > CLICK_MOVE_PX) this.#view.set(panPlan(view, x - p.lastX, y - p.lastY, this.size()[1]));
    p.lastX = x;
    p.lastY = y;
  }

  protected leave(): void {
    this.#hover.set(null);
    this.#poiHover.set(null);
  }

  /** ダブルクリック: POI の印なら見えるパノラマへ移る(3D 表示の印と同じ PoiService.jump。§41.4)。 */
  protected double(e: MouseEvent): void {
    const [x, y] = this.#local(e);
    const id = hitMapPoi(this.drawn.pois, x, y);
    if (id === null) return;
    e.preventDefault();
    this.#poi.jump(id);
  }

  protected up(e: PointerEvent): void {
    const p = this.press;
    this.press = null;
    if (p === null || p.moved > CLICK_MOVE_PX) return;
    const [x, y] = this.#local(e);
    this.#click(x, y);
  }

  #click(x: number, y: number): void {
    // POI の印は選ぶだけ(視点は動かさない。§41.4)。
    const poi = hitMapPoi(this.drawn.pois, x, y);
    if (poi !== null) {
      this.#poi.select(poi);
      return;
    }
    const hit = this.#hit(x, y);
    const inPano = this.#pano.kind() === 'pano';
    if (hit !== null) {
      // 点群の表示では点群のまま撮影位置へ動き、パノラマの表示ではそのパノラマへ移る(機能設計 §20.5.4・§20.3.7)。
      if (inPano) void this.#pano.open(hit);
      else this.#pano.visit(hit);
      return;
    }
    const view = this.#view();
    if (view === null) return;
    const [w, h] = this.size();
    const [sx, sy] = screenToPlan(view, x, y, w, h);
    if (inPano) {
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
    this.#resize?.disconnect();
    if (this.map.drawnProbe !== null) this.map.drawnProbe = null;
  }
}
