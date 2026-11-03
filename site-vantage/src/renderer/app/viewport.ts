// 中央パネル(機能設計 §2.5・§8.4.2・§8.4.3)。3D 表示と、右上の「全体を表示」、下端の状態行、POI の吹き出しとカーソル。
import { ChangeDetectionStrategy, Component, ElementRef, afterNextRender, effect, inject, signal, untracked, viewChild, type OnDestroy } from '@angular/core';
import { createRendererProbe, installRendererProbe } from '../../shared/test-probe.ts';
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
  imports: [StatusLine],
  template: `
    <canvas #canvas data-testid="view-canvas" [style.cursor]="poi.hoverId() !== null ? 'pointer' : null"></canvas>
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
  protected readonly poi = inject(PoiService);
  /** 吹き出しの位置(canvas の CSS px。ホバーで当たっている間)。 */
  protected readonly tip = signal<{ readonly x: number; readonly y: number } | null>(null);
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
      const enabled = this.#instances.dialog() === null;
      untracked(() => c?.setInputEnabled(enabled));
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
    });
    controller.attach(this.canvas().nativeElement, window);
    controller.onPoiPointer((e) => this.#poiPointer(e));
    this.site.attachView(controller);
    this.poi.attachView(controller);
    this.controller.set(controller);
    if (__SV_TEST_HOOKS__)
      installRendererProbe(
        globalThis,
        createRendererProbe(
          () => this.controller()?.view ?? null,
          () => this.controller()?.poiScreenPositions() ?? null,
        ),
      );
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

  ngOnDestroy(): void {
    this.site.detachView();
    this.poi.detachView();
    this.controller()?.dispose();
  }
}
