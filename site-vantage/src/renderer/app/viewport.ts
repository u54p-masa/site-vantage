// 中央パネル(機能設計 §2.5・§8.4.2・§8.4.3・§10.4.3・§10.4.5・§11.3・§12.8・§12.9)。3D 表示と、右上の表示の切り替え「通常 / ドールハウス」・「平面図 / 3D」と「全体を表示」、右下の凡例、下端の状態行、計測の線とラベルの層と断面の帯、POI の吹き出しとカーソル。
// 体積の計測では平面図の入力(plan-input.ts)と重ね表示(volume-layer.ts)を配線する。
import { ChangeDetectionStrategy, Component, ElementRef, afterNextRender, computed, effect, inject, signal, untracked, viewChild, type OnDestroy } from '@angular/core';
import { createRendererProbe, installRendererProbe } from '../../shared/test-probe.ts';
import { CropService } from '../services/crop.service.ts';
import { DollhouseService } from '../services/dollhouse.service.ts';
import { VolumeService } from '../services/volume.service.ts';
import { PlanInput } from '../view/plan-input.ts';
import { planToScreen } from '../view/plan-camera.ts';
import { edgeMidpoints } from '../view/polygon-editor.ts';
import { VolumeLayer, type MarkerState } from '../view/volume-layer.ts';
import { heightRanges, legend, overlayFor, polygonPositions } from '../view/volume-overlay.ts';
import { formatNumber } from './volume-panel.ts';
import { MeasureService } from '../services/measure.service.ts';
import { createLabelFormatter } from '../view/measure-format.ts';
import { measureValues } from '../view/measure-math.ts';
import { MeasureOverlay } from '../view/measure-overlay.ts';
import { MeasureSectionBand } from './measure-section-band.ts';
import { I18nService } from '../services/i18n.service.ts';
import { InstanceService } from '../services/instance.service.ts';
import { APP_TARGET_PREFIX, NoticeService } from '../services/notice.service.ts';
import { PoiService } from '../services/poi.service.ts';
import { SettingsService } from '../services/settings.service.ts';
import { SiteService } from '../services/site.service.ts';
import { ThemeService } from '../services/theme.service.ts';
import { clampPointSize } from '../view/point-size.ts';
import { SiteViewController, type PoiPointerEvent } from '../view/site-view-controller.ts';
import { ViewEngine } from '../view/view-engine.ts';
import { StatusLine } from './status-line.ts';

/** scripts/build.ts --test-hooks のときだけ真(angular.json の define。詳細設計 §3.4)。 */
declare const __SV_TEST_HOOKS__: boolean;

@Component({
  selector: 'sv-viewport',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [StatusLine, MeasureSectionBand],
  template: `
    <div class="stage">
      <canvas #canvas data-testid="view-canvas" [style.cursor]="poi.hoverId() !== null ? 'pointer' : null"></canvas>
      <div #layer class="measure-layer" data-testid="measure-layer"></div>
      @if (poi.hovered(); as h) {
        @if (tip(); as p) {
          <div class="poi-tip" data-testid="poi-tooltip" [style.left.px]="p.x + 14" [style.top.px]="p.y + 18">
            <div class="tip-title">{{ h.title }}</div>
            @if (h.typeName !== '') {
              <div class="tip-type">{{ h.typeName }}</div>
            }
          </div>
        }
      }
      @if (site.selectedSite() !== null) {
        <div class="tools">
          <div class="modes" role="group" [attr.aria-label]="i18n.t('view.modeLabel')">
            <button type="button" class="btn" data-testid="view-mode-normal" [class.on]="!dollhouse.isDollhouse()" [attr.aria-pressed]="!dollhouse.isDollhouse()" [disabled]="!dollhouse.canToggle()" (click)="dollhouse.setMode('normal')">{{ i18n.t('view.modeNormal') }}</button>
            <button type="button" class="btn" data-testid="view-mode-dollhouse" [class.on]="dollhouse.isDollhouse()" [attr.aria-pressed]="dollhouse.isDollhouse()" [disabled]="!dollhouse.canToggle()" (click)="dollhouse.setMode('dollhouse')">{{ i18n.t('view.modeDollhouse') }}</button>
          </div>
          @if (volume.measuring()) {
            <div class="seg" role="group">
              <button type="button" class="btn" data-testid="view-plan" [class.btn-primary]="volume.plan()" [attr.aria-pressed]="volume.plan()" (click)="volume.setPlan(true)">{{ i18n.t('volume.plan') }}</button>
              <button type="button" class="btn" data-testid="view-3d" [class.btn-primary]="!volume.plan()" [attr.aria-pressed]="!volume.plan()" (click)="volume.setPlan(false)">{{ i18n.t('volume.view3d') }}</button>
            </div>
          }
          <button type="button" class="btn" data-testid="view-fit" (click)="controller()?.fitSite()">{{ i18n.t('view.fit') }}</button>
        </div>
        @if (volume.measuring()) {
          <div class="mode-label" data-testid="view-mode">{{ i18n.t(volume.plan() ? 'volume.planLabel' : 'volume.view3dLabel') }}</div>
        }
        @if (legendView(); as l) {
          <div class="legend" data-testid="volume-legend">
            <div class="legend-title">{{ i18n.t('volume.legend') }}</div>
            <div class="legend-body">
              <div class="legend-bar" [style.background]="l.gradient"></div>
              <div class="legend-ticks"><span>+{{ l.top }} m</span><span>0</span><span>{{ l.bottom }} m</span></div>
            </div>
          </div>
        }
        @if (volume.menu(); as m) {
          <div class="vertex-menu" [style.left.px]="m.x" [style.top.px]="m.y">
            <button type="button" class="btn btn-sm" data-testid="volume-vertex-delete" [attr.aria-disabled]="volume.editor().vertices.length <= 3" (click)="volume.editor().vertices.length > 3 && volume.removeVertex(m.index); volume.closeMenu()">{{ i18n.t('volume.deleteVertex') }}</button>
          </div>
        }
        <sv-status-line />
      } @else {
        <div class="guide" data-testid="view-guide">{{ i18n.t('view.guide') }}</div>
      }
      @if (fatal()) {
        <div class="guide fatal" data-testid="view-fatal">{{ i18n.t('view.noWebgl') }}</div>
      }
    </div>
    @if (measure.sectionRequest().measurement !== null) {
      <sv-measure-section-band />
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; overflow: hidden; background: var(--app-bg); }
    .stage { position: relative; flex: 1; min-height: 0; overflow: hidden; }
    canvas { display: block; width: 100%; height: 100%; touch-action: none; }
    .tools { position: absolute; top: 8px; right: 8px; display: flex; gap: 8px; }
    .modes { display: flex; }
    .modes .btn:first-child { border-top-right-radius: 0; border-bottom-right-radius: 0; }
    .modes .btn:last-child { margin-left: -1px; border-top-left-radius: 0; border-bottom-left-radius: 0; }
    .modes .btn.on { color: var(--on-emphasis); background: var(--accent); border-color: var(--accent); }
    .seg { display: flex; }
    .seg .btn:first-child { border-top-right-radius: 0; border-bottom-right-radius: 0; }
    .seg .btn:last-child { border-top-left-radius: 0; border-bottom-left-radius: 0; margin-left: -1px; }
    .mode-label { position: absolute; top: 12px; left: 12px; font-size: 12px; color: var(--muted); pointer-events: none; }
    .legend { position: absolute; right: 8px; bottom: 36px; padding: 6px 8px; font-size: 11px; background: var(--panel-bg); border: 1px solid var(--border); border-radius: 4px; }
    .legend-title { margin-bottom: 4px; color: var(--muted); }
    .legend-body { display: flex; gap: 6px; }
    .legend-bar { width: 14px; height: 120px; border: 1px solid var(--border); }
    .legend-ticks { display: flex; flex-direction: column; justify-content: space-between; }
    .vertex-menu { position: absolute; z-index: var(--z-menu); padding: 4px; background: var(--panel-bg); border: 1px solid var(--border); border-radius: 4px; }
    .measure-layer { position: absolute; inset: 0; overflow: hidden; pointer-events: none; }
    .guide { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; padding: 24px; font-size: 14px; color: var(--muted); text-align: center; pointer-events: none; }
    .fatal { color: var(--state-danger-text); }
    .poi-tip { position: absolute; max-width: 260px; padding: 6px 10px; font-size: 12px; color: var(--app-fg); background: var(--surface); border: 1px solid var(--border); border-radius: 4px; box-shadow: 0 2px 6px rgba(0, 0, 0, 0.15); pointer-events: none; }
    .tip-title { font-weight: 600; overflow-wrap: anywhere; }
    .tip-type { color: var(--muted); }
  `,
})
export class Viewport implements OnDestroy {
  protected readonly i18n = inject(I18nService);
  protected readonly site = inject(SiteService);
  readonly #settings = inject(SettingsService);
  readonly #theme = inject(ThemeService);
  readonly #instances = inject(InstanceService);
  readonly #notices = inject(NoticeService);
  readonly #crop = inject(CropService);
  protected readonly dollhouse = inject(DollhouseService);
  protected readonly volume = inject(VolumeService);
  readonly #layer = new VolumeLayer();
  protected readonly measure = inject(MeasureService);
  protected readonly poi = inject(PoiService);
  /** 吹き出しの位置(canvas の CSS px。ホバーで当たっている間)。 */
  protected readonly tip = signal<{ readonly x: number; readonly y: number } | null>(null);
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private readonly layer = viewChild.required<ElementRef<HTMLElement>>('layer');
  #overlay: MeasureOverlay | null = null;
  protected readonly controller = signal<SiteViewController | null>(null);
  protected readonly fatal = signal(false);

  constructor() {
    afterNextRender(() => this.#start());
    effect(() => {
      const c = this.controller();
      const { pointBudget, pointSize } = this.#settings.settings();
      untracked(() => {
        c?.setBudget(pointBudget);
        c?.setPointSize(clampPointSize(pointSize));
      });
    });
    effect(() => {
      const c = this.controller();
      const color = this.#theme.background();
      if (color !== '')
        untracked(() => {
          c?.setBackground(color);
          // 印の縁と既定の印は強調色(テーマの --accent)。
          const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();
          if (accent !== '') c?.setPoiAccent(accent);
        });
    });
    effect(() => {
      const show = this.#settings.settings().showPois;
      untracked(() => this.poi.setEnabled(show));
    });
    effect(() => {
      const c = this.controller();
      const enabled = this.#instances.dialog() === null && this.volume.confirm() === null && this.measure.confirm() === null;
      untracked(() => c?.setInputEnabled(enabled));
    });
    // クロップの箱を 3D 表示へ渡す。自分が出した箱は CropController が同じ参照で捨てる(詳細設計 §10.4)。
    effect(() => {
      const c = this.controller();
      const box = this.#crop.box();
      untracked(() => c?.setCrop(box));
    });
    // ドールハウスの天井の高さと表示の種類を 3D 表示へ渡す。高さを先に渡し、入るときの視点を見せる範囲で決める。利用者の切り替えだけを動きにする(詳細設計 §12.7.2)。
    effect(() => {
      const c = this.controller();
      const height = this.dollhouse.effectiveCeiling();
      untracked(() => c?.setCeiling(height));
    });
    effect(() => {
      const c = this.controller();
      const mode = this.dollhouse.mode();
      untracked(() => c?.setViewMode(mode.value, mode.byUser));
    });
    // 重ね表示(ポリゴンと上面の格子)を計測の状態に合わせる。
    effect(() => {
      const c = this.controller();
      const measuring = this.volume.measuring();
      const editor = this.volume.editor();
      const provisional = this.volume.provisional();
      const result = this.volume.result();
      const failure = this.volume.failure();
      const plan = this.volume.plan();
      const show = this.volume.showOverlay();
      const invalid = this.volume.dragInvalid();
      const box = this.site.bounds();
      untracked(() => this.#syncLayer(c, measuring, editor, provisional, result, failure, plan, show, invalid, box));
    });
    // 計測の写し・道具・ラベルの文字列・断面・「見る」・止める事象をコントローラへ渡す(詳細設計 §13.10)。
    effect(() => {
      const m = this.controller()?.measure ?? null;
      const list = this.measure.measurements();
      const selected = this.measure.selectedId();
      untracked(() => m?.setMeasurements(list, selected));
    });
    effect(() => {
      const m = this.controller()?.measure ?? null;
      const tool = this.measure.tool();
      untracked(() => m?.setTool(tool));
    });
    effect(() => {
      const m = this.controller()?.measure ?? null;
      const digits = this.#settings.settings().measureDigits;
      this.i18n.language();
      untracked(() => m?.setFormatter(createLabelFormatter(digits, (key, params) => this.i18n.t(key, params))));
    });
    effect(() => {
      const m = this.controller()?.measure ?? null;
      const request = this.measure.sectionRequest();
      untracked(() => m?.scanSection(request.measurement));
    });
    effect(() => {
      const c = this.controller();
      const request = this.measure.fitRequest();
      if (request !== null) untracked(() => c?.fitPoints(request.measurement.points));
    });
    effect(() => {
      const m = this.controller()?.measure ?? null;
      this.measure.stops();
      untracked(() => m?.stop());
    });
  }

  /** 凡例(色分けを出しているときだけ)。 */
  protected readonly legendView = computed(() => {
    const r = this.volume.result();
    if (r === null || !this.volume.showOverlay()) return null;
    const { maxFill, maxCut } = heightRanges(r);
    const l = legend(maxFill, maxCut);
    const css = (c: readonly [number, number, number]): string => `rgb(${Math.round(c[0] * 255)}, ${Math.round(c[1] * 255)}, ${Math.round(c[2] * 255)})`;
    const zero = l.top - l.bottom === 0 ? 50 : (l.top / (l.top - l.bottom)) * 100;
    return { top: formatNumber(l.top), bottom: formatNumber(l.bottom), gradient: `linear-gradient(to bottom, ${css(l.topColor)} 0%, ${css(l.zeroColor)} ${zero}%, ${css(l.bottomColor)} 100%)` };
  });

  #syncLayer(
    c: SiteViewController | null,
    measuring: boolean,
    editor: ReturnType<VolumeService['editor']>,
    provisional: readonly (number | null)[],
    result: ReturnType<VolumeService['result']>,
    failure: ReturnType<VolumeService['failure']>,
    plan: boolean,
    show: boolean,
    invalid: boolean,
    box: ReturnType<SiteService['bounds']>,
  ): void {
    if (c === null) return;
    if (!measuring) {
      this.#layer.setPolygon(null, false, [], false, null);
      this.#layer.setGrid(null);
      c.setOverlay(null);
      return;
    }
    const first = editor.vertices[0];
    const origin: readonly [number, number, number] = result?.record.grid.origin ?? [first?.[0] ?? 0, first?.[1] ?? 0, box?.min[2] ?? 0];
    this.#layer.setOrigin(origin);
    this.#layer.setPixelRatio(c.view.sharedUniforms.uPixelRatio.value as number);
    const planZ = (box?.max[2] ?? origin[2]) - origin[2];
    const confirmed = result?.record.vertices.map((v) => v.z) ?? null;
    const arrays = polygonPositions(editor.vertices, origin, plan, confirmed, provisional, planZ);
    const states: MarkerState[] = editor.vertices.map((_, i) =>
      failure?.reason === 'vertexNoPoints' && failure.vertex === i ? 'error' : editor.selected === i ? 'selected' : arrays.undetermined[i] === 1 ? 'undetermined' : 'normal',
    );
    let mids: Float32Array | null = null;
    if (editor.closed && plan) {
      const m = edgeMidpoints(editor);
      mids = new Float32Array(m.length * 3);
      m.forEach(([x, y], i) => mids!.set([x - origin[0], y - origin[1], planZ], i * 3));
    }
    this.#layer.setPolygon(arrays, editor.closed, states, invalid, mids);
    this.#layer.setGrid(overlayFor(result, show));
    c.setOverlay(this.#layer);
  }

  #start(): void {
    let engine: ViewEngine;
    try {
      engine = new ViewEngine(this.canvas().nativeElement);
    } catch {
      this.fatal.set(true);
      return;
    }
    const canvas = this.canvas().nativeElement;
    const overlay = new MeasureOverlay(this.layer().nativeElement);
    this.#overlay = overlay;
    const measure = this.measure;
    const controller = new SiteViewController({
      engine,
      measure: {
        writer: overlay,
        nameFor: (kind) => measure.nameFor(kind),
        newId: () => crypto.randomUUID(),
        events: {
          add: (m) => measure.add(m),
          update: (m) => measure.update(m),
          select: (id) => measure.select(id),
          confirmRemove: (id) => measure.requestRemove(id),
          tool: (kind) => measure.toolChanged(kind),
          section: (state) => measure.sectionChanged(state),
          cursor: (cursor) => void (canvas.style.cursor = cursor),
        },
      },
      loader: this.site.nodeLoader,
      stats: (s) => this.site.setStats(s),
      contextLost: () => {
        const lowered = this.#settings.stepDownBudget();
        if (lowered) this.#notices.report(`${APP_TARGET_PREFIX}gpu`, 'gpuBudgetLowered');
        return lowered;
      },
      fatal: (fatal) => this.fatal.set(fatal),
      cropChanged: (box, done) => this.#crop.viewChanged(box, done),
    });
    controller.attach(this.canvas().nativeElement, window);
    const volume = this.volume;
    const planInput = new PlanInput({
      frames: engine,
      active: () => controller.planOn && controller.inputEnabled && volume.measuring(),
      size: () => ({ width: engine.width, height: engine.height }),
      view: () => controller.planView,
      setView: (v) => controller.setPlanView(v),
      box: () => controller.view.bounds(),
      editor: () => volume.editor(),
      editable: () => volume.editable(),
      add: (p) => volume.add(p),
      close: () => volume.close(),
      select: (i) => volume.select(i),
      dragMove: (kind, i, p) => volume.dragMove(kind, i, p),
      dragEnd: () => volume.dragEnd(),
      menu: (i, x, y) => volume.openMenu(i, x, y),
      key: (code) => volume.key(code),
    });
    this.#offPlan = planInput.attach(this.canvas().nativeElement, window);
    volume.attachView({
      beginMeasure: () => controller.beginMeasure(),
      endMeasure: () => controller.endMeasure(),
      setPlan: (on) => controller.setPlan(on),
      fitPlan: (rect) => controller.fitPlan(rect),
      volumeDrawnNodes: () => controller.view.volumeDrawnNodes(),
      loadBudget: controller.view.loadBudget,
      retainedPositions: (d, n) => controller.view.retainedPositions(d, n),
    });
    controller.onPoiPointer((e) => this.#poiPointer(e));
    this.site.attachView(controller);
    this.poi.attachView(controller);
    this.#crop.attachView(controller);
    this.controller.set(controller);
    if (__SV_TEST_HOOKS__) {
      const dollhouse = (): { service: DollhouseService; navigator: SiteViewController['navigator'] } | null => {
        const c = this.controller();
        return c === null ? null : { service: this.dollhouse, navigator: c.navigator };
      };
      const planToScreenAt = (x: number, y: number): readonly [number, number] | null => {
        const v = controller.planView;
        return v === null ? null : planToScreen(v, x, y, engine.width, engine.height);
      };
      installRendererProbe(
        globalThis,
        createRendererProbe(
          () => this.controller()?.view ?? null,
          () => this.controller()?.crop ?? null,
          dollhouse,
          () => ({ probe: () => volume.probe(), planToScreen: planToScreenAt }),
          () => {
            const m = this.controller()?.measure ?? null;
            return m === null ? null : { measurements: () => this.measure.measurements(), selectedId: () => this.measure.selectedId(), values: measureValues, controller: m };
          },
          () => this.controller()?.poiScreenPositions() ?? null,
        ),
      );
    }
  }

  /** 当たりを POI の状態へ渡す(文言は PoiService から引く)。 */
  #poiPointer(e: PoiPointerEvent): void {
    switch (e.kind) {
      case 'hover':
        this.poi.setHover(e.id);
        this.tip.set(e.id === null ? null : { x: e.x, y: e.y });
        return;
      case 'click':
        this.poi.select(e.id);
        return;
      case 'leave':
        this.poi.setHover(null);
        this.tip.set(null);
        return;
      case 'escape':
        this.poi.select(null);
    }
  }

  #offPlan: (() => void) | null = null;

  ngOnDestroy(): void {
    this.#offPlan?.();
    this.volume.detachView();
    this.#layer.dispose();
    this.site.detachView();
    this.#crop.detachView();
    this.poi.detachView();
    this.controller()?.dispose();
    this.#overlay?.dispose();
  }
}
