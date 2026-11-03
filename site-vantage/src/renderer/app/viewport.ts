// 中央パネル(機能設計 §2.5)。3D 表示と、右上の「全体を表示」、下端の状態行。
import { ChangeDetectionStrategy, Component, ElementRef, afterNextRender, effect, inject, signal, untracked, viewChild, type OnDestroy } from '@angular/core';
import { createRendererProbe, installRendererProbe } from '../../shared/test-probe.ts';
import { CropService } from '../services/crop.service.ts';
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
      <button type="button" class="btn fit" data-testid="view-fit" (click)="controller()?.fitSite()">{{ i18n.t('view.fit') }}</button>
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
  readonly #crop = inject(CropService);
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
      const enabled = this.#instances.dialog() === null;
      untracked(() => c?.setInputEnabled(enabled));
    });
    // クロップの箱を 3D 表示へ渡す。自分が出した箱は CropController が同じ参照で捨てる(詳細設計 §10.4)。
    effect(() => {
      const c = this.controller();
      const box = this.#crop.box();
      untracked(() => c?.setCrop(box));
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
      cropChanged: (box, done) => this.#crop.viewChanged(box, done),
    });
    controller.attach(this.canvas().nativeElement, window);
    this.site.attachView(controller);
    this.#crop.attachView(controller);
    this.controller.set(controller);
    if (__SV_TEST_HOOKS__) installRendererProbe(globalThis, createRendererProbe(() => this.controller()?.view ?? null, () => this.controller()?.crop ?? null));
  }

  ngOnDestroy(): void {
    this.site.detachView();
    this.#crop.detachView();
    this.controller()?.dispose();
  }
}
