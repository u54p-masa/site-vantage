// 中央のビュー(機能設計 §2.9〜§2.12)。three.js のビューと、その上の文言(状態・段・点群の設定・マーカーの吹き出し)。
import { ChangeDetectionStrategy, Component, ElementRef, afterNextRender, computed, effect, inject, untracked, viewChild, type OnDestroy } from '@angular/core';
import { BundleSession } from '../services/bundle-session.service.ts';
import { CloudSettings } from '../services/cloud-settings.service.ts';
import { ErrorMessageService } from '../services/error-message.service.ts';
import { I18nService } from '../services/i18n.service.ts';
import { NavigationService } from '../services/navigation.service.ts';
import { ViewController } from '../view/view-controller.ts';
import { ViewEngine } from '../view/view-engine.ts';

@Component({
  selector: 'be-viewport',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <canvas #canvas data-testid="view-canvas"></canvas>
    @if (message(); as m) {
      <div class="message" data-testid="view-message">{{ m }}</div>
    }
    @if (hoverLabel(); as h) {
      <div class="hover" [style.left.px]="h.x + 12" [style.top.px]="h.y - 8">{{ h.text }}</div>
    }
    @if (session.summary() !== null) {
      <div class="corner" data-testid="view-corner">
        @if (nav.mode() === 'pano') {
          <span data-testid="view-level">{{ levelText() }}</span>
        } @else {
          <span data-testid="cloud-counts">{{ i18n.t('cloud.counts', { drawn: settings.drawn().toLocaleString(), budget: settings.budget().toLocaleString() }) }}</span>
          <label>{{ i18n.t('cloud.pointSize') }}
            <select data-testid="cloud-point-size" [value]="settings.pointSize()" (change)="setPointSize($event)">
              @for (s of settings.pointSizeOptions; track s) {
                <option [value]="s" [selected]="s === settings.pointSize()">{{ i18n.t('cloud.pointSizeOption', { size: s }) }}</option>
              }
            </select>
          </label>
          <label>{{ i18n.t('cloud.budget') }}
            <select data-testid="cloud-budget" (change)="setBudget($event)">
              @for (b of settings.budgetOptions; track b) {
                <option [value]="b" [selected]="b === settings.budget()">{{ i18n.t('cloud.budgetOption', { count: b / 10000 }) }}</option>
              }
            </select>
          </label>
        }
      </div>
    }
  `,
  styles: `
    :host { position: relative; display: block; overflow: hidden; background: #111214; }
    canvas { display: block; width: 100%; height: 100%; touch-action: none; }
    .message { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; padding: 24px; text-align: center;
      color: var(--text); pointer-events: none; font-size: 15px; text-shadow: 0 1px 2px #000; }
    .corner { position: absolute; right: 8px; bottom: 8px; display: flex; gap: 10px; align-items: center; padding: 4px 8px;
      background: rgba(30, 31, 34, 0.8); border-radius: 4px; }
    .hover { position: absolute; padding: 2px 6px; background: rgba(30, 31, 34, 0.9); border-radius: 3px; pointer-events: none; white-space: nowrap; }
  `,
})
export class Viewport implements OnDestroy {
  protected readonly i18n = inject(I18nService);
  protected readonly nav = inject(NavigationService);
  protected readonly session = inject(BundleSession);
  protected readonly settings = inject(CloudSettings);
  readonly #errors = inject(ErrorMessageService);
  private readonly canvasRef = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  #engine: ViewEngine | null = null;
  #controller: ViewController | null = null;

  protected readonly message = computed(() => {
    const notice = this.session.notice();
    if (this.session.summary() === null) {
      if (notice?.kind === 'readerExited') return this.i18n.t('view.readerExited');
      if (this.session.opening()) return this.i18n.t('view.opening');
      if (notice?.kind === 'openFailed') return this.#errors.error(notice.error);
      return this.i18n.t('view.openPrompt');
    }
    if (notice?.kind === 'openFailed') return this.#errors.error(notice.error);
    const error = this.nav.panoError();
    if (error !== null && this.nav.mode() === 'pano') return this.i18n.t('view.panoFailed', { reason: this.#errors.error(error) });
    if (this.nav.current() === null && this.nav.mode() === 'pano') return this.i18n.t('view.noPanorama');
    if (this.nav.mode() === 'cloud' && this.settings.unavailable() !== null) return this.i18n.t('cloud.workDirUnavailable');
    return null;
  });

  protected readonly levelText = computed(() => {
    const l = this.nav.level();
    if (l === null) return '';
    return this.i18n.t('view.level', { size: l.size, level: l.level + 1, count: l.count });
  });

  protected readonly hoverLabel = computed(() => {
    const h = this.nav.hover();
    const summary = this.session.summary();
    if (h === null || summary === null) return null;
    const p = summary.panoramas.find((x) => x.key === h.key);
    if (p === undefined) return null;
    const ds = summary.datasets[p.dataset];
    return { x: h.x, y: h.y, text: this.i18n.t('view.markerLabel', { dataset: ds?.displayName ?? '', name: p.name }) };
  });

  constructor() {
    afterNextRender(() => {
      this.#engine = new ViewEngine(this.canvasRef().nativeElement);
      this.#controller = new ViewController(this.#engine, {
        session: this.session,
        nav: this.nav,
        settings: this.settings,
        addWarning: (code, params) => this.session.addWarning({ code, params }),
      });
      this.nav.attach(this.#controller);
      this.#controller.setSummary(untracked(() => this.session.summary()));
    });
    effect(() => {
      const summary = this.session.summary();
      untracked(() => this.#controller?.setSummary(summary));
    });
    effect(() => {
      this.settings.pointSize();
      this.settings.budget();
      untracked(() => this.#controller?.refreshCloudSettings());
    });
  }

  protected setPointSize(event: Event): void {
    this.settings.setPointSize(Number((event.target as HTMLSelectElement).value));
  }

  protected setBudget(event: Event): void {
    this.settings.setBudget(Number((event.target as HTMLSelectElement).value));
  }

  ngOnDestroy(): void {
    this.nav.attach(null);
    this.#controller?.dispose();
    this.#engine?.dispose();
  }
}
