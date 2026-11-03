// 中央パネル(機能設計 §2.5)。3D 表示と、右上の「全体を表示」、下端の状態行。計測の線とラベルの層と断面の帯(機能設計 §12.8・§12.9)も置く。
import { ChangeDetectionStrategy, Component, ElementRef, afterNextRender, effect, inject, signal, untracked, viewChild, type OnDestroy } from '@angular/core';
import { createRendererProbe, installRendererProbe } from '../../shared/test-probe.ts';
import { MeasureService } from '../services/measure.service.ts';
import { createLabelFormatter } from '../view/measure-format.ts';
import { measureValues } from '../view/measure-math.ts';
import { MeasureOverlay } from '../view/measure-overlay.ts';
import { MeasureSectionBand } from './measure-section-band.ts';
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
  imports: [StatusLine, MeasureSectionBand],
  template: `
    <div class="stage">
      <canvas #canvas data-testid="view-canvas"></canvas>
      <div #layer class="measure-layer" data-testid="measure-layer"></div>
      @if (site.selectedSite() !== null) {
        <button type="button" class="btn fit" data-testid="view-fit" (click)="controller()?.fitSite()">{{ i18n.t('view.fit') }}</button>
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
    .measure-layer { position: absolute; inset: 0; overflow: hidden; pointer-events: none; }
    .fit { position: absolute; top: 8px; right: 8px; }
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
  protected readonly measure = inject(MeasureService);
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
      if (color !== '') untracked(() => c?.setBackground(color));
    });
    effect(() => {
      const c = this.controller();
      const enabled = this.#instances.dialog() === null && this.measure.confirm() === null;
      untracked(() => c?.setInputEnabled(enabled));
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
    });
    controller.attach(this.canvas().nativeElement, window);
    this.site.attachView(controller);
    this.controller.set(controller);
    if (__SV_TEST_HOOKS__) {
      installRendererProbe(
        globalThis,
        createRendererProbe(
          () => this.controller()?.view ?? null,
          () => {
            const m = this.controller()?.measure ?? null;
            return m === null ? null : { measurements: () => this.measure.measurements(), selectedId: () => this.measure.selectedId(), values: measureValues, controller: m };
          },
        ),
      );
    }
  }

  ngOnDestroy(): void {
    this.site.detachView();
    this.controller()?.dispose();
    this.#overlay?.dispose();
  }
}
