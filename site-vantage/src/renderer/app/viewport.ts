// 中央パネル(機能設計 §2.5・§10.4.3・§10.4.5)。3D 表示と、右上の「平面図 / 3D」の切り替えと「全体を表示」、右下の凡例、下端の状態行。
// 体積の計測では平面図の入力(plan-input.ts)と重ね表示(volume-layer.ts)を配線する。
import { ChangeDetectionStrategy, Component, ElementRef, afterNextRender, computed, effect, inject, signal, untracked, viewChild, type OnDestroy } from '@angular/core';
import { createRendererProbe, installRendererProbe } from '../../shared/test-probe.ts';
import { VolumeService } from '../services/volume.service.ts';
import { PlanInput } from '../view/plan-input.ts';
import { planToScreen } from '../view/plan-camera.ts';
import { edgeMidpoints } from '../view/polygon-editor.ts';
import { VolumeLayer, type MarkerState } from '../view/volume-layer.ts';
import { aggregateGrid, legend, overlayFactor, overlayQuads, polygonPositions } from '../view/volume-overlay.ts';
import { planeAt } from '../volume/base-surface.ts';
import { translate } from '../volume/polygon.ts';
import { cellWeights } from '../volume/volume-grid.ts';
import { formatNumber } from './volume-panel.ts';
import { I18nService } from '../services/i18n.service.ts';
import { InstanceService } from '../services/instance.service.ts';
import { APP_TARGET_PREFIX, NoticeService } from '../services/notice.service.ts';
import { SettingsService } from '../services/settings.service.ts';
import { SiteService } from '../services/site.service.ts';
import { ThemeService } from '../services/theme.service.ts';
import { clampPointSize } from '../view/point-size.ts';
import { SiteViewController } from '../view/site-view-controller.ts';
import { ViewEngine } from '../view/view-engine.ts';
import { StatusLine } from './status-line.ts';

/** scripts/build.ts --test-hooks のときだけ真(angular.json の define。詳細設計 §3.4)。 */
declare const __SV_TEST_HOOKS__: boolean;

@Component({
  selector: 'sv-viewport',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [StatusLine],
  template: `
    <canvas #canvas data-testid="view-canvas"></canvas>
    @if (site.selectedSite() !== null) {
      <div class="tools">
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
  `,
  styles: `
    :host { position: relative; display: block; overflow: hidden; background: var(--app-bg); }
    canvas { display: block; width: 100%; height: 100%; touch-action: none; }
    .tools { position: absolute; top: 8px; right: 8px; display: flex; gap: 8px; }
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
    .guide { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; padding: 24px; font-size: 14px; color: var(--muted); text-align: center; pointer-events: none; }
    .fatal { color: var(--state-danger-text); }
  `,
})
export class Viewport implements OnDestroy {
  protected readonly i18n = inject(I18nService);
  protected readonly site = inject(SiteService);
  readonly #settings = inject(SettingsService);
  readonly #theme = inject(ThemeService);
  readonly #instances = inject(InstanceService);
  readonly #notices = inject(NoticeService);
  protected readonly volume = inject(VolumeService);
  readonly #layer = new VolumeLayer();
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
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
      if (color !== '') untracked(() => c?.setBackground(color));
    });
    effect(() => {
      const c = this.controller();
      const enabled = this.#instances.dialog() === null && this.volume.confirm() === null;
      untracked(() => c?.setInputEnabled(enabled));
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
  }

  /** 凡例(色分けを出しているときだけ)。 */
  protected readonly legendView = computed(() => {
    const r = this.volume.result();
    if (r === null || !this.volume.showOverlay()) return null;
    const { maxFill, maxCut } = this.#ranges(r);
    const l = legend(maxFill, maxCut);
    const css = (c: readonly [number, number, number]): string => `rgb(${Math.round(c[0] * 255)}, ${Math.round(c[1] * 255)}, ${Math.round(c[2] * 255)})`;
    const zero = l.top - l.bottom === 0 ? 50 : (l.top / (l.top - l.bottom)) * 100;
    return { top: formatNumber(l.top), bottom: formatNumber(l.bottom), gradient: `linear-gradient(to bottom, ${css(l.topColor)} 0%, ${css(l.zeroColor)} ${zero}%, ${css(l.bottomColor)} 100%)` };
  });

  /** 盛りの最大の高さと掘りの最大の深さ(格子の上面と底面から)。 */
  #ranges(r: NonNullable<ReturnType<VolumeService['result']>>): { maxFill: number; maxCut: number } {
    const g = r.record.grid;
    const plane = r.record.result.plane;
    let maxFill = 0;
    let maxCut = 0;
    for (let row = 0; row < g.rows; row++) {
      for (let col = 0; col < g.cols; col++) {
        const t = r.top[row * g.cols + col]!;
        if (!Number.isFinite(t)) continue;
        const h = t - planeAt(plane, g.x0 + (col + 0.5) * g.cellSize, g.y0 + (row + 0.5) * g.cellSize);
        if (h > maxFill) maxFill = h;
        if (-h > maxCut) maxCut = -h;
      }
    }
    return { maxFill, maxCut };
  }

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
    if (result !== null && show) {
      const g = result.record.grid;
      const grid = { x0: g.x0, y0: g.y0, cellSize: g.cellSize, cols: g.cols, rows: g.rows, top: result.top, filled: result.filled };
      const k = overlayFactor(g.cols * g.rows);
      let weight = (_: number): number => 1;
      if (k > 1) {
        // まとめるときだけ重みを求め直す(数値は元の格子で求めてある)。
        const w = cellWeights(g, translate(result.record.vertices.map((v) => [v.x, v.y] as const), origin[0], origin[1]));
        const full = g.cellSize * g.cellSize;
        const edge = new Map<number, number>();
        w.edgeCells.forEach((cell, i) => edge.set(cell, w.edgeArea[i]!));
        weight = (cell) => (w.status[cell] === 1 ? full : (edge.get(cell) ?? 0));
      }
      const { maxFill, maxCut } = this.#ranges(result);
      this.#layer.setGrid(overlayQuads(aggregateGrid(grid, k, weight), result.record.result.plane, maxFill, maxCut));
    } else {
      this.#layer.setGrid(null);
    }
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
    const controller = new SiteViewController({
      engine,
      loader: this.site.nodeLoader,
      stats: (s) => this.site.setStats(s),
      contextLost: () => {
        const lowered = this.#settings.stepDownBudget();
        if (lowered) this.#notices.report(`${APP_TARGET_PREFIX}gpu`, 'gpuBudgetLowered');
        return lowered;
      },
      fatal: (fatal) => this.fatal.set(fatal),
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
      drawnNodes: () => controller.view.drawnNodes(),
      loadBudget: controller.view.loadBudget,
      retainedPositions: (d, n) => controller.view.retainedPositions(d, n),
    });
    this.site.attachView(controller);
    this.controller.set(controller);
    if (__SV_TEST_HOOKS__) {
      const planToScreenAt = (x: number, y: number): readonly [number, number] | null => {
        const v = controller.planView;
        return v === null ? null : planToScreen(v, x, y, engine.width, engine.height);
      };
      installRendererProbe(
        globalThis,
        createRendererProbe(
          () => this.controller()?.view ?? null,
          () => ({ probe: () => volume.probe(), planToScreen: planToScreenAt }),
        ),
      );
    }
  }

  #offPlan: (() => void) | null = null;

  ngOnDestroy(): void {
    this.#offPlan?.();
    this.volume.detachView();
    this.#layer.dispose();
    this.site.detachView();
    this.controller()?.dispose();
  }
}
