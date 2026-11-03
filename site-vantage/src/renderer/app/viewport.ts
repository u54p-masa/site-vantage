// 中央パネル(機能設計 §2.5・§11.3)。3D 表示と、右上の表示の切り替え「通常 / ドールハウス」と「全体を表示」、下端の状態行。
import { ChangeDetectionStrategy, Component, ElementRef, afterNextRender, effect, inject, signal, untracked, viewChild, type OnDestroy } from '@angular/core';
import { createRendererProbe, installRendererProbe } from '../../shared/test-probe.ts';
import { CropService } from '../services/crop.service.ts';
import { DollhouseService } from '../services/dollhouse.service.ts';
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
        <div class="modes" role="group" [attr.aria-label]="i18n.t('view.modeLabel')">
          <button type="button" class="btn" data-testid="view-mode-normal" [class.on]="!dollhouse.isDollhouse()" [attr.aria-pressed]="!dollhouse.isDollhouse()" [disabled]="!dollhouse.canToggle()" (click)="dollhouse.setMode('normal')">{{ i18n.t('view.modeNormal') }}</button>
          <button type="button" class="btn" data-testid="view-mode-dollhouse" [class.on]="dollhouse.isDollhouse()" [attr.aria-pressed]="dollhouse.isDollhouse()" [disabled]="!dollhouse.canToggle()" (click)="dollhouse.setMode('dollhouse')">{{ i18n.t('view.modeDollhouse') }}</button>
        </div>
        <button type="button" class="btn" data-testid="view-fit" (click)="controller()?.fitSite()">{{ i18n.t('view.fit') }}</button>
      </div>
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
    .modes { display: flex; }
    .modes .btn:first-child { border-top-right-radius: 0; border-bottom-right-radius: 0; }
    .modes .btn:last-child { margin-left: -1px; border-top-left-radius: 0; border-bottom-left-radius: 0; }
    .modes .btn.on { color: var(--on-emphasis); background: var(--accent); border-color: var(--accent); }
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
  protected readonly dollhouse = inject(DollhouseService);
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
    if (__SV_TEST_HOOKS__) {
      const dollhouse = (): { service: DollhouseService; navigator: SiteViewController['navigator'] } | null => {
        const c = this.controller();
        return c === null ? null : { service: this.dollhouse, navigator: c.navigator };
      };
      installRendererProbe(globalThis, createRendererProbe(() => this.controller()?.view ?? null, () => this.controller()?.crop ?? null, dollhouse));
    }
  }

  ngOnDestroy(): void {
    this.site.detachView();
    this.#crop.detachView();
    this.controller()?.dispose();
  }
}
