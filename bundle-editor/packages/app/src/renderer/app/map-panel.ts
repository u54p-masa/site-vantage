// 2D 地図(機能設計 §2.13・§2.34・詳細設計 §4.24・§4.62・§4.75.9・§5.16)。表示中の階は FloorService の displayFloors で、地図に階の切り替えは置かない。
// 素材は表示中の階ごとにサイト地図(maps-<階>.nvr。諦めていなければ)、無ければその階に置く占有図、どちらも無ければマーカーと階の輪郭だけ。
// ボリュームは EditStore の値(ドラッグ中は今の形に差し替え)と選択から、表示中の階と重なるものを重ねる(詳細設計 §4.58)。
// 右ドラッグと右上の羅針盤のドラッグで回す。角度は MapModel が持つ表示だけの値で、プロジェクトにも編集の取り消しにも入れない(詳細設計 §4.64・§5.48)。
import { ChangeDetectionStrategy, Component, ElementRef, afterNextRender, computed, effect, inject, signal, untracked, viewChild, type OnDestroy } from '@angular/core';
import { floorLabel, floorRangeOf } from '../../shared/floors.ts';
import { APP_WARNING_CODES, type AppWarningCode, type MapAssets, type TopViewAssets } from '../../shared/protocol.ts';
import { parseQuadtree, type QuadNode } from '../../shared/site-map.ts';
import type { BundleSummary, SummaryDataset } from '../../shared/summary.ts';
import { MapModel, hitMarker, type MapBounds, initialOccupancy, initialTopView, mapPlacement, mapSource, occupancyOnGiveUp, rotationDelta, topViewOnGiveUp } from '../map/map-model.ts';
import { MapRenderer, type MapFloorLayer, type SiteTileDraw } from '../map/map-renderer.ts';
import { mapVolumeFigures, type MapVolumeFigure } from '../map/map-volumes.ts';
import { EditStore } from '../services/edit-store.service.ts';
import type { Volume } from '@bundle-editor/core/geometry';
import { SiteMapLayer, type SiteMapWant } from '../map/site-map-layer.ts';
import { byDistance, chooseLevel, drawPlan, tilePlacement, treeBounds, visibleTargets } from '../map/site-map-plan.ts';
import { BundleSession } from '../services/bundle-session.service.ts';
import { CloudSettings } from '../services/cloud-settings.service.ts';
import { FloorService } from '../services/floor.service.ts';
import { I18nService } from '../services/i18n.service.ts';
import { NavigationService } from '../services/navigation.service.ts';
import { CloudViewService } from '../services/cloud-view.service.ts';
import { DatasetStyleService } from '../services/dataset-style.service.ts';
import { cropOutline } from '../view/crop-box.ts';
import { isAborted } from '../services/reader-client.service.ts';
import { BackgroundColorButton } from './background-color-button.ts';
import { MAP_BACKGROUND_DEFAULT } from '../services/view-background.ts';
import { ViewBackgroundService } from '../services/view-background.service.ts';
import { TopViewColorService, type TopViewColorMode } from '../services/top-view-color.service.ts';

/** クリックとドラッグの境(px)。移動の合計がこれ以下ならクリック。 */
const CLICK_SLOP_PX = 4;

/** 上面図の版の状態(§4.75.9)。復号した画像は #bitmaps に選ばれている版の 1 枚だけ置く。 */
interface TopViewState {
  readonly assets: TopViewAssets;
  /** #bitmaps にある版(まだ置いていなければ null)。 */
  shown: TopViewColorMode | null;
  grayBroken: boolean;
  colorBroken: boolean;
  /** 復号中か(1 データセットにつき同時に 1 つ)。 */
  settling: boolean;
}

@Component({
  selector: 'be-map-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BackgroundColorButton],
  template: `
    <div class="head">
      <span class="title">{{ i18n.t('map.title') }}</span>
    </div>
    <div class="body">
      <canvas #canvas data-testid="map-canvas"></canvas>
      @if (hoverText(); as h) {
        <div class="hover" [style.left.px]="h.x + 10" [style.top.px]="h.y - 10">{{ h.text }}</div>
      }
      @if (topViewBuilding()) {
        <div class="top-view-building" data-testid="map-top-view-building">{{ i18n.t('map.topViewBuilding') }}</div>
      }
      @if (mapLoading() && !topViewBuilding()) {
        <div class="map-loading" data-testid="map-loading" role="status"><span class="spinner"></span>{{ i18n.t('map.loading') }}</div>
      }
      @if (session.summary() === null) {
        <div class="empty">{{ i18n.t('map.empty') }}</div>
      } @else {
        <button type="button" class="compass" data-testid="map-compass" [title]="i18n.t('map.compass')" [attr.aria-label]="i18n.t('map.compass')" (pointerdown)="compassDown($event)" (pointermove)="compassMove($event)" (pointerup)="compassUp()">
          <svg viewBox="0 0 40 40" width="40" height="40" aria-hidden="true">
            <circle cx="20" cy="20" r="18" />
            <g [attr.transform]="'rotate(' + rotation() + ' 20 20)'">
              <path class="north" d="M20 5 25 20H15Z" />
              <path class="south" d="M20 35 25 20H15Z" />
            </g>
          </svg>
        </button>
        <be-background-color-button class="background" testId="map-background" [color]="background.map()" [defaultColor]="mapBackgroundDefault" (changed)="background.setMap($event)" />
        @if (topViewColorShown()) {
          <button type="button" class="top-view-color" data-testid="map-top-view-color" [class.on]="topViewColor.mode() === 'color'" [attr.data-mode]="topViewColor.mode()" [attr.aria-pressed]="topViewColor.mode() === 'color'" [title]="topViewColorLabel()" [attr.aria-label]="topViewColorLabel()" (click)="topViewColor.toggle()">
            <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" /><path d="M8 1.5a6.5 6.5 0 0 1 0 13Z" fill="currentColor" /></svg>
          </button>
        }
      }
    </div>
  `,
  styles: `
    :host { display: flex; flex-direction: column; background: var(--panel); border-top: 1px solid var(--line); border-right: 1px solid var(--line); min-height: 0; }
    .head { display: flex; gap: 4px; align-items: center; padding: 4px 8px; flex-wrap: wrap; }
    .title { color: var(--muted); font-weight: 600; margin-right: 8px; }
    .body { position: relative; flex: 1; min-height: 0; }
    canvas { display: block; width: 100%; height: 100%; cursor: grab; }
    .empty { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; color: var(--muted); pointer-events: none; }
    .top-view-building { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; color: var(--muted); font-size: 12px; pointer-events: none; }
    /* 速く済むときに点滅しないよう、少し遅らせて出す。 */
    .map-loading { position: absolute; top: 6px; left: 6px; display: flex; gap: 6px; align-items: center; padding: 3px 8px; background: rgba(30, 31, 34, 0.85); border-radius: 4px; color: var(--muted); font-size: 12px; pointer-events: none; opacity: 0; animation: map-loading-show 0s 0.2s forwards; }
    .spinner { width: 10px; height: 10px; border: 2px solid var(--line); border-top-color: var(--accent); border-radius: 50%; animation: map-loading-spin 0.8s linear infinite; }
    @keyframes map-loading-show { to { opacity: 1; } }
    @keyframes map-loading-spin { to { transform: rotate(360deg); } }
    .compass { position: absolute; top: 6px; right: 6px; display: flex; padding: 0; background: none; border: 0; border-radius: 50%; cursor: grab; touch-action: none; }
    .compass circle { fill: rgba(30, 31, 34, 0.85); stroke: var(--line); }
    .compass .north { fill: #e5534b; }
    .compass .south { fill: #c9ccd1; }
    .background { position: absolute; left: 4px; bottom: 4px; }
    .top-view-color { position: absolute; left: 32px; bottom: 4px; display: inline-flex; padding: 3px 4px; background: rgba(30, 31, 34, 0.85); border-radius: 4px; }
    .top-view-color.on { background: var(--accent); color: #fff; }
    .hover { position: absolute; padding: 2px 6px; background: rgba(30, 31, 34, 0.9); border-radius: 3px; pointer-events: none; white-space: nowrap; }
  `,
})
export class MapPanel implements OnDestroy {
  protected readonly i18n = inject(I18nService);
  protected readonly session = inject(BundleSession);
  /** 2D 地図の背景色(詳細設計 §4.69)。 */
  protected readonly background = inject(ViewBackgroundService);
  protected readonly mapBackgroundDefault = MAP_BACKGROUND_DEFAULT;
  /** 上面図の白黒と実物の色の選択(§4.75.9)。 */
  protected readonly topViewColor = inject(TopViewColorService);
  protected readonly topViewColorLabel = computed(() => this.i18n.t(this.topViewColor.mode() === 'color' ? 'map.topViewColorReal' : 'map.topViewColorGray'));
  readonly #nav = inject(NavigationService);
  readonly #cloudView = inject(CloudViewService);
  readonly #floors = inject(FloorService);
  readonly #style = inject(DatasetStyleService);
  readonly #edit = inject(EditStore);
  readonly #settings = inject(CloudSettings);
  private readonly canvasRef = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  readonly #model = new MapModel();
  #renderer: MapRenderer | null = null;
  /** 占有図と上面図(データセットの位置 → 画像。同じデータセットを両方で求めない)。 */
  readonly #bitmaps = new Map<number, ImageBitmap>();
  /** 占有図か上面図を求めたデータセット(上面図は諦めたものも含む。同じ入力の間に再び求めない)。 */
  readonly #requested = new Set<number>();
  /** 上面図を求めるが結果が出ていないデータセット(§4.75.9)。 */
  readonly #topViewWanted = new Set<number>();
  /** 届いた上面図の版の状態(データセットの位置 →)。 */
  readonly #topViews = new Map<number, TopViewState>();
  /** 切り替えのボタンを出すか。 */
  protected readonly topViewColorShown = signal(false);
  /** 上面図を作っている間の文言を出すか。 */
  protected readonly topViewBuilding = signal(false);
  /** 読み込み中の占有図の数。 */
  readonly #occupancyLoading = signal(0);
  /** サイト地図のタイルを要求中か。 */
  readonly #tilesLoading = signal(false);
  /** 地図の素材を読み込んでいる間の表示を出すか。 */
  protected readonly mapLoading = computed(() => this.#occupancyLoading() > 0 || this.#tilesLoading());
  /** 階の位置 → サイト地図の四分木。 */
  #quads = new Map<number, QuadNode[]>();
  readonly #layer: SiteMapLayer;
  readonly #hover = signal<{ key: string; x: number; y: number } | null>(null);
  #resize: ResizeObserver | null = null;
  #loadToken = 0;

  protected readonly hoverText = computed(() => {
    const h = this.#hover();
    const summary = this.session.summary();
    const p = h === null ? undefined : summary?.panoramas.find((x) => x.key === h.key);
    if (h === null || p === undefined || summary === null) return null;
    return { x: h.x, y: h.y, text: this.i18n.t('view.markerLabel', { dataset: summary.datasets[p.dataset]?.displayName ?? '', name: p.name }) };
  });

  constructor() {
    this.#layer = new SiteMapLayer({
      request: (floor, nodes, signal) => {
        const client = this.session.client();
        if (client === null) return Promise.reject(new Error('読み取りプロセスがありません'));
        return client.request('siteMapTiles', { floor, nodes }, 'map', { signal });
      },
      decode: (png) => createImageBitmap(new Blob([png as Uint8Array<ArrayBuffer>], { type: 'image/png' })),
      isAborted,
      changed: () => this.#redraw(),
      busy: (busy) => this.#tilesLoading.set(busy),
      gaveUp: (floor) => this.#onGiveUp(floor),
      floorName: (floor) => {
        const f = this.session.summary()?.floors[floor];
        return f === undefined ? String(floor) : floorLabel(f);
      },
      addWarning: (warning) => this.session.addWarning(warning),
    });
    afterNextRender(() => {
      const canvas = this.canvasRef().nativeElement;
      this.#renderer = new MapRenderer(canvas);
      this.#resize = new ResizeObserver(() => {
        const first = this.#model.width <= 1;
        this.#model.setViewport(canvas.clientWidth, canvas.clientHeight);
        if (first) this.#model.fit();
        this.#redraw();
      });
      this.#resize.observe(canvas);
      this.#bindPointer(canvas);
      this.#onSummary(untracked(() => this.session.summary()));
    });
    effect(() => {
      const summary = this.session.summary();
      untracked(() => this.#onSummary(summary));
    });
    // 点群の準備の結果(§5.58.3)。
    effect(() => {
      this.#settings.cloudStates();
      untracked(() => this.#syncTopViews());
    });
    // 表示中の階名が変わったら(フロアセレクタ・全階での地点の移動)、その名の階すべての地図とマーカーが全部入る大きさにする。
    // 同じ名の階の中の移動では配列の同一性が変わらない(§5.46)。
    effect(() => {
      const floors = this.#floors.displayFloors();
      untracked(() => {
        if (floors === this.#model.displayFloors) return;
        this.#applyFloors(floors);
        this.#model.fit();
        this.#redraw();
      });
    });
    // 同じ階の中の地点の移動では、今の地点が外へ出たときだけ中央へ動かす。
    effect(() => {
      const key = this.#nav.current();
      const summary = this.session.summary();
      untracked(() => {
        const p = summary?.panoramas.find((x) => x.key === key);
        if (p !== undefined) this.#model.ensureVisible(p.footprint[0], p.footprint[1]);
        this.#redraw();
      });
    });
    effect(() => {
      this.#nav.yaw();
      this.#nav.cameraPosition();
      this.#nav.mode();
      this.#cloudView.crop();
      // データセットの色と「#」(§5.33)。
      this.#style.colors();
      this.#style.numbered();
      untracked(() => this.#redraw());
    });
    // 上面図の版の切り替え(§4.75.9)。
    effect(() => {
      this.topViewColor.mode();
      untracked(() => {
        const summary = this.session.summary();
        const token = this.#loadToken;
        if (summary === null) return;
        for (const [dataset, state] of this.#topViews) void this.#settleTopView(summary, summary.datasets[dataset]!, state, token);
      });
    });
    // 背景色(§5.52)。
    effect(() => {
      this.background.map();
      untracked(() => this.#redraw());
    });
    // ボリューム: 値・選択・ドラッグが変わったら描き直す(§4.58)。
    effect(() => {
      this.#edit.value();
      this.#edit.selection();
      this.#edit.drag();
      untracked(() => this.#redraw());
    });
  }

  /** 羅針盤の針の角度(度)。 */
  protected readonly rotation = signal(0);
  /** 羅針盤のドラッグ(直前の位置と移動の合計)。 */
  #compass: { x: number; y: number; moved: number } | null = null;

  protected compassDown(e: PointerEvent): void {
    this.#compass = { x: e.clientX, y: e.clientY, moved: 0 };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }

  /** 羅針盤の中心の周りの角度の変化だけ地図を回す(クリックの範囲を超えてから。地図の右ドラッグと同じ)。 */
  protected compassMove(e: PointerEvent): void {
    const c = this.#compass;
    if (c === null) return;
    const moved = c.moved + Math.hypot(e.clientX - c.x, e.clientY - c.y);
    if (moved <= CLICK_SLOP_PX) {
      this.#compass = { ...c, moved };
      return;
    }
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    this.#model.rotateBy(rotationDelta(r.left + r.width / 2, r.top + r.height / 2, c.x, c.y, e.clientX, e.clientY));
    this.#compass = { x: e.clientX, y: e.clientY, moved };
    this.#redraw();
  }

  /** 動かさずに離したら北を上に戻す。 */
  protected compassUp(): void {
    const c = this.#compass;
    this.#compass = null;
    if (c === null || c.moved > CLICK_SLOP_PX) return;
    this.#model.setRotation(0);
    this.#redraw();
  }

  /** 地図に重ねるボリューム(編集の値が無い間は描かない。ドラッグ中は今の形に差し替える)。 */
  #volumes(): MapVolumeFigure[] {
    const value = this.#edit.value();
    if (value === null) return [];
    const drag = this.#edit.drag();
    const volumes = value.volumes.map((v) => (drag !== null && drag.id === v.id ? (drag.current as Volume) : v));
    try {
      return mapVolumeFigures(volumes, floorRangeOf(this.session.summary()?.floors ?? [], this.#model.displayFloors), this.#edit.selection()?.id ?? null);
    } catch {
      // 面の無い垂直のボリューム(検査を通った値では起きない)は描かない。
      return [];
    }
  }

  #onSummary(summary: BundleSummary | null): void {
    for (const b of this.#bitmaps.values()) b.close();
    this.#bitmaps.clear();
    this.#requested.clear();
    this.#topViewWanted.clear();
    this.#topViews.clear();
    this.topViewColorShown.set(false);
    this.topViewBuilding.set(false);
    this.#occupancyLoading.set(0);
    this.#layer.clear();
    this.#quads = new Map();
    for (const [i, f] of (summary?.floors ?? []).entries()) {
      // 要約の siteMap は読み取りプロセスが四分木を読めたものだけなので、ここでも読める。
      if (f.siteMap !== null) this.#quads.set(i, parseQuadtree(f.siteMap.quadtree, f.siteMap.depth)!);
    }
    this.#model.setSummary(summary);
    this.#applyFloors(untracked(() => this.#floors.displayFloors()));
    this.#model.fit();
    this.#redraw();
    ++this.#loadToken;
    if (summary === null) return;
    // 地図の階がサイト地図を使える階でないデータセットの占有図を求める(§5.16)。
    for (const dataset of initialOccupancy(summary)) this.#loadOccupancy(summary, dataset);
    this.#wantTopViews(initialTopView(summary));
  }

  /** 表示中の階と、階ごとの素材(サイト地図か占有図)を決める。 */
  #applyFloors(floors: readonly number[] | null): void {
    this.#model.setDisplayFloors(floors);
    const summary = this.session.summary();
    const bounds = new Map<number, MapBounds>();
    for (const floor of floors ?? []) {
      if (summary === null || mapSource(summary, floor, (f) => this.#layer.isGivenUp(f)).kind !== 'site') continue;
      // サイト地図を出す階は要約の siteMap を持ち、その四分木は #onSummary で読んである。
      const tree = treeBounds(summary.floors[floor]!.siteMap!, this.#quads.get(floor)!);
      if (tree !== null) bounds.set(floor, tree);
    }
    this.#model.setSiteMapBounds(bounds);
    this.#updateTopViewColorShown();
  }

  #loadOccupancy(summary: BundleSummary, dataset: number): void {
    const ds = summary.datasets[dataset];
    const client = this.session.client();
    if (ds === undefined || client === null || this.#requested.has(dataset)) return;
    this.#requested.add(dataset);
    const token = this.#loadToken;
    this.#occupancyLoading.update((n) => n + 1);
    void client
      .request('mapAssets', { dataset: ds.position }, 'map')
      .then(async (assets) => {
        if (assets === null || token !== this.#loadToken) return;
        await this.#placeMap(summary, ds, assets, token, APP_WARNING_CODES.MAP_UNREADABLE);
      })
      .catch(() => undefined)
      .finally(() => {
        if (token === this.#loadToken) this.#occupancyLoading.update((n) => n - 1);
      });
  }

  /** 素材を復号して置く(占有図と上面図で共用。違いは復号の失敗の警告コードだけ。§4.75.9)。復号に失敗したら false。 */
  async #placeMap(summary: BundleSummary, ds: SummaryDataset, assets: MapAssets, token: number, unreadable: AppWarningCode): Promise<boolean> {
    let bitmap: ImageBitmap;
    try {
      bitmap = await createImageBitmap(new Blob([assets.png as Uint8Array<ArrayBuffer>], { type: 'image/png' }));
    } catch {
      this.session.addWarning({ code: unreadable, params: { dataset: ds.folder } });
      return false;
    }
    if (token !== this.#loadToken) {
      bitmap.close();
      return true;
    }
    this.#bitmaps.set(ds.position, bitmap);
    this.#model.addImage({
      dataset: ds.position,
      floor: ds.mapFloor,
      width: bitmap.width,
      height: bitmap.height,
      placement: mapPlacement(bitmap.height, assets.resolution, assets.origin, ds.rotation, ds.translation),
    });
    this.#model.fit();
    const current = this.#nav.current();
    const p = summary.panoramas.find((x) => x.key === current);
    if (p !== undefined) this.#model.ensureVisible(p.footprint[0], p.footprint[1]);
    this.#redraw();
    return true;
  }

  /** 今の選択と状態から出すべき上面図の版。出せる版が無ければ null。 */
  #topViewVersion(state: TopViewState): TopViewColorMode | null {
    if (this.topViewColor.mode() === 'color' && state.assets.colorPng !== null && !state.colorBroken) return 'color';
    return state.grayBroken ? state.shown : 'gray';
  }

  /** 出すべき版になるまで復号する。最初の 1 枚だけ置き方を通し、以後は画像を差し替える(位置も視点も動かさない)。 */
  async #settleTopView(summary: BundleSummary, ds: SummaryDataset, state: TopViewState, token: number): Promise<void> {
    if (state.settling) return;
    state.settling = true;
    try {
      while (token === this.#loadToken) {
        const version = this.#topViewVersion(state);
        if (version === null || version === state.shown) break;
        const png = version === 'color' ? state.assets.colorPng! : state.assets.png;
        const decoded = state.shown === null ? await this.#placeMap(summary, ds, { ...state.assets, png }, token, APP_WARNING_CODES.TOP_VIEW_UNAVAILABLE) : await this.#swapTopView(ds, png, token);
        if (decoded) state.shown = version;
        else if (version === 'color') state.colorBroken = true;
        else state.grayBroken = true;
        this.#updateTopViewColorShown();
      }
    } finally {
      state.settling = false;
    }
  }

  /** #bitmaps の画像を別の版へ差し替える。復号に失敗したら警告を足して false(前の画像を残す)。 */
  async #swapTopView(ds: SummaryDataset, png: Uint8Array, token: number): Promise<boolean> {
    let bitmap: ImageBitmap;
    try {
      bitmap = await createImageBitmap(new Blob([png as Uint8Array<ArrayBuffer>], { type: 'image/png' }));
    } catch {
      if (token === this.#loadToken) this.session.addWarning({ code: APP_WARNING_CODES.TOP_VIEW_UNAVAILABLE, params: { dataset: ds.folder } });
      return false;
    }
    if (token !== this.#loadToken) {
      bitmap.close();
      return true;
    }
    this.#bitmaps.get(ds.position)?.close();
    this.#bitmaps.set(ds.position, bitmap);
    this.#redraw();
    return true;
  }

  /** ボタンを出すか: 実物の色を使える上面図が置かれていて、表示中の階にあるか。 */
  #updateTopViewColorShown(): void {
    let shown = false;
    for (const image of this.#model.images) {
      const state = this.#topViews.get(image.dataset);
      if (state !== undefined && state.assets.colorPng !== null && !state.colorBroken && this.#model.isImageShown(image)) shown = true;
    }
    this.topViewColorShown.set(shown);
  }

  /** 上面図の対象を足して、準備の結果と突き合わせる(一度求めたものは足さない)。 */
  #wantTopViews(datasets: readonly number[]): void {
    for (const dataset of datasets) if (!this.#requested.has(dataset)) this.#topViewWanted.add(dataset);
    this.#syncTopViews();
  }

  /** 準備の結果と対象を突き合わせ、ready なら求め、failed なら外す(§4.75.9。今の要約の結果だけを読む)。 */
  #syncTopViews(): void {
    const summary = this.session.summary();
    const cloud = this.#settings.cloudStates();
    if (summary !== null && cloud?.summary === summary) {
      for (const dataset of [...this.#topViewWanted]) {
        const state = cloud.states.get(dataset);
        if (state === 'ready') this.#loadTopView(summary, dataset);
        else if (state === 'failed') this.#topViewFinished(dataset);
      }
    }
    this.topViewBuilding.set(this.#topViewWanted.size > 0);
  }

  /** 結果が出た(作り直さない)。 */
  #topViewFinished(dataset: number): void {
    this.#requested.add(dataset);
    this.#topViewWanted.delete(dataset);
    this.topViewBuilding.set(this.#topViewWanted.size > 0);
  }

  #loadTopView(summary: BundleSummary, dataset: number): void {
    if (this.#requested.has(dataset)) return;
    const ds = summary.datasets[dataset];
    const client = this.session.client();
    if (ds === undefined || client === null) {
      this.#topViewFinished(dataset);
      return;
    }
    this.#requested.add(dataset);
    const token = this.#loadToken;
    void client
      .request('topViewMap', { dataset: ds.position }, 'map')
      .then(async (assets) => {
        if (assets === null || token !== this.#loadToken) return;
        const state: TopViewState = { assets, shown: null, grayBroken: false, colorBroken: false, settling: false };
        this.#topViews.set(ds.position, state);
        await this.#settleTopView(summary, ds, state, token);
      })
      // 拒否の警告は読み取りプロセスの終了の知らせに任せる(§5.58.3)。
      .catch(() => undefined)
      .finally(() => {
        if (token === this.#loadToken) this.#topViewFinished(dataset);
      });
  }

  /** その階のサイト地図を諦めた(警告は SiteMapLayer が足す): その階に置くデータセットの占有図を求めて切り替える(§5.16)。 */
  #onGiveUp(floor: number): void {
    const summary = this.session.summary();
    if (summary === null) return;
    for (const dataset of occupancyOnGiveUp(summary, floor)) this.#loadOccupancy(summary, dataset);
    this.#wantTopViews(topViewOnGiveUp(summary, floor));
    const floors = this.#model.displayFloors;
    if (floors?.includes(floor) === true) this.#applyFloors(floors);
    this.#redraw();
  }

  /** サイト地図の階ごとに段(階ごとに違う)と描くタイルを決め、足りないものをまとめて求める。返すのは階の位置 → 描く対象。 */
  #siteTargets(): ReadonlyMap<number, readonly number[]> {
    const targets = new Map<number, readonly number[]>();
    const wants: SiteMapWant[] = [];
    const summary = this.session.summary();
    for (const floor of this.#model.displayFloors ?? []) {
      const info = summary?.floors[floor]?.siteMap ?? null;
      const quad = this.#quads.get(floor);
      if (!this.#model.usesSiteMap(floor) || info === null || quad === undefined) continue;
      const level = chooseLevel(info, this.#model.scale);
      const visible = visibleTargets(info, quad, level, this.#model.screenCorners());
      targets.set(floor, visible);
      wants.push({ floor, nodes: byDistance(info, quad, visible, [this.#model.centerX, this.#model.centerY]) });
    }
    this.#layer.want(wants);
    return targets;
  }

  /** 表示中の階の順に、階ごとの描き方を決める(階の無い bundle は階が null の 1 項目)。 */
  #floorLayers(site: ReadonlyMap<number, readonly number[]>): MapFloorLayer[] {
    const floors = this.#model.displayFloors;
    if (floors === null) return [{ floor: null, siteTiles: null }];
    return floors.map((floor) => {
      const targets = site.get(floor);
      return { floor, siteTiles: targets === undefined ? null : this.#siteTiles(floor, targets) };
    });
  }

  #redraw(): void {
    this.rotation.set(this.#model.rotationDeg);
    if (this.#renderer === null) return;
    const summary = this.session.summary();
    const site = this.#siteTargets();
    this.#renderer.request(this.#model, () => {
      const current = this.#nav.current();
      const p = summary?.panoramas.find((x) => x.key === current);
      const shownFloors = this.#model.displayFloors;
      const polygons = summary === null ? [] : summary.floors.filter((_, i) => shownFloors === null || shownFloors.includes(i)).map((f) => f.polygon);
      const cam = this.#nav.cameraPosition();
      const crop = this.#cloudView.crop();
      const fanAt = this.#nav.mode() === 'cloud' ? cam : p === undefined ? null : p.footprint;
      const fanShown = fanAt !== null && this.#model.fanVisible(fanAt[2]);
      return {
        bitmaps: this.#bitmaps,
        floorLayers: this.#floorLayers(site),
        panoramas: summary?.panoramas ?? [],
        polygons,
        current: this.#nav.mode() === 'pano' ? current : null,
        hover: this.#hover()?.key ?? null,
        fan: !fanShown ? null : { x: fanAt[0], y: fanAt[1], yaw: this.#nav.yaw(), fovY: this.#nav.fovY(), aspect: this.#nav.aspect() },
        // クロップの外形は点群表示で箱があるときだけ(表示中の階では絞らない。§4.24)。
        crop: this.#nav.mode() === 'cloud' && crop !== null ? cropOutline(crop) : null,
        colors: this.#style.colors(),
        numbered: this.#style.numbered(),
        volumes: this.#volumes(),
        background: this.background.map(),
      };
    });
  }

  /** 描く時点で持っている画像で、対象ごとの描き方(祖先での代わりを含む)を決める。 */
  #siteTiles(floor: number, targets: readonly number[]): SiteTileDraw[] {
    const info = this.session.summary()?.floors[floor]?.siteMap;
    const quad = this.#quads.get(floor);
    if (info === undefined || info === null || quad === undefined) return [];
    return drawPlan(quad, targets, (k) => this.#layer.has(floor, k)).map((item) => ({
      placement: tilePlacement(info, quad[item.target]!),
      tileSizePx: info.tileSizePx,
      bitmap: this.#layer.bitmap(floor, item.source)!,
      u: item.u,
      v: item.v,
      size: item.size,
    }));
  }

  #bindPointer(canvas: HTMLCanvasElement): void {
    // angleX・angleY は右ドラッグの角度の起点(クリックの範囲を超えるまで押した位置のまま。§5.48)。
    let drag: { x: number; y: number; moved: number; button: number; angleX: number; angleY: number } | null = null;
    canvas.addEventListener('pointerdown', (e) => {
      drag = { x: e.clientX, y: e.clientY, moved: 0, button: e.button, angleX: e.clientX, angleY: e.clientY };
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => {
      const r = canvas.getBoundingClientRect();
      if (drag !== null) {
        const dx = e.clientX - drag.x;
        const dy = e.clientY - drag.y;
        drag = { ...drag, x: e.clientX, y: e.clientY, moved: drag.moved + Math.hypot(dx, dy) };
        if (drag.button !== 2) {
          this.#model.pan(dx, dy);
          this.#redraw();
          return;
        }
        if (drag.moved <= CLICK_SLOP_PX) return;
        this.#model.rotateBy(rotationDelta(r.width / 2, r.height / 2, drag.angleX - r.left, drag.angleY - r.top, e.clientX - r.left, e.clientY - r.top));
        drag = { ...drag, angleX: e.clientX, angleY: e.clientY };
        this.#redraw();
        return;
      }
      const key = hitMarker(this.#model.screenMarkers(), e.clientX - r.left, e.clientY - r.top);
      this.#hover.set(key === null ? null : { key, x: e.clientX - r.left, y: e.clientY - r.top });
      canvas.style.cursor = key === null ? 'grab' : 'pointer';
      this.#redraw();
    });
    // canvas の外へ出たら吹き出しと強調を消す(動かないと pointermove が来ず残り続ける)。ドラッグ中はポインタを捕まえているので来ない。
    canvas.addEventListener('pointerleave', () => {
      if (this.#hover() === null) return;
      this.#hover.set(null);
      this.#redraw();
    });
    canvas.addEventListener('pointerup', (e) => {
      const d = drag;
      drag = null;
      if (d === null || d.moved > CLICK_SLOP_PX) return;
      const r = canvas.getBoundingClientRect();
      const key = hitMarker(this.#model.screenMarkers(), e.clientX - r.left, e.clientY - r.top);
      if (key !== null) this.#nav.moveTo(key);
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const r = canvas.getBoundingClientRect();
        this.#model.zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * 0.0015));
        this.#redraw();
      },
      { passive: false },
    );
  }

  ngOnDestroy(): void {
    this.#resize?.disconnect();
    this.#renderer?.dispose();
    this.#layer.dispose();
    for (const b of this.#bitmaps.values()) b.close();
  }
}
