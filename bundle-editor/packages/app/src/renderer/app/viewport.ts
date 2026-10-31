// 中央のビュー(機能設計 §2.9〜§2.12)。three.js のビューと、その上の文言(状態・段・点群の設定・マーカーの吹き出し)。
import { ChangeDetectionStrategy, Component, ElementRef, afterNextRender, computed, effect, inject, signal, untracked, viewChild, type OnDestroy } from '@angular/core';
import { AppInfoService } from '../services/app-info.service.ts';
import { BundleSession } from '../services/bundle-session.service.ts';
import { CloudSettings } from '../services/cloud-settings.service.ts';
import { ErrorMessageService } from '../services/error-message.service.ts';
import { FloorService } from '../services/floor.service.ts';
import { I18nService } from '../services/i18n.service.ts';
import { NavigationService } from '../services/navigation.service.ts';
import { ViewController } from '../view/view-controller.ts';
import { ViewEngine } from '../view/view-engine.ts';
import { normalizeVolume } from '@bundle-editor/core/geometry';
import { PREVIEW_SINK } from '../app.config.ts';
import type { DragValueLabel } from '../edit/edit-look.ts';
import { findMask } from '../edit/mask-ops.ts';
import { EditStore } from '../services/edit-store.service.ts';
import { OverlayService } from '../services/overlay.service.ts';
import { PreviewService } from '../services/preview.service.ts';
import type { HighlightRequest, HighlightResponse } from '../view/highlight-core.ts';
import { EditToolbar } from './edit-toolbar.ts';
import { EditViewRef } from './edit-view-ref.ts';

@Component({
  selector: 'be-viewport',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [EditToolbar],
  template: `
    <canvas #canvas data-testid="view-canvas"></canvas>
    @if (session.summary() !== null) {
      <be-edit-toolbar />
      @if (preview.busy()) {
        <div class="badge" data-testid="preview-busy">{{ i18n.t('edit.previewBusy') }}</div>
      }
    }
    @if (message(); as m) {
      <div class="message" data-testid="view-message">
        <span>{{ m }}</span>
        @if (session.summary() === null && appInfo.text(); as v) {
          <span class="app-version" data-testid="view-app-version">{{ v }}</span>
        }
      </div>
    }
    @if (valueLabel(); as v) {
      <div class="value-label" data-testid="edit-value-label" [style.left.px]="v.x" [style.top.px]="v.y">{{ i18n.t(v.key, v.params) }}</div>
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
            <select data-testid="cloud-point-size-mode" (change)="setSizeMode($event)">
              @for (m of settings.pointSizeModes; track m) {
                <option [value]="m" [selected]="m === settings.sizeMode()">{{ i18n.t(m === 'fixed' ? 'cloud.sizeFixed' : 'cloud.sizeAdaptive') }}</option>
              }
            </select>
            @if (settings.sizeMode() === 'fixed') {
              <select data-testid="cloud-point-size" [value]="settings.pointSize()" (change)="setPointSize($event)">
                @for (s of settings.pointSizeOptions; track s) {
                  <option [value]="s" [selected]="s === settings.pointSize()">{{ i18n.t('cloud.pointSizeOption', { size: s }) }}</option>
                }
              </select>
            }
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
      flex-direction: column; gap: 6px; color: var(--text); pointer-events: none; font-size: 15px; text-shadow: 0 1px 2px #000; }
    .app-version { color: var(--muted); font-size: 11px; }
    .corner { position: absolute; right: 8px; bottom: 8px; display: flex; gap: 10px; align-items: center; padding: 4px 8px;
      background: rgba(30, 31, 34, 0.8); border-radius: 4px; }
    .badge { position: absolute; right: 8px; top: 8px; padding: 2px 8px; background: rgba(30, 31, 34, 0.85); border-radius: 3px; }
    .value-label { position: absolute; padding: 1px 6px; background: #ffffff; color: #333333; border-radius: 3px; font-size: 12px;
      pointer-events: none; white-space: nowrap; box-shadow: 0 1px 2px rgba(0, 0, 0, 0.4); }
    .hover { position: absolute; padding: 2px 6px; background: rgba(30, 31, 34, 0.9); border-radius: 3px; pointer-events: none; white-space: nowrap; }
  `,
})
export class Viewport implements OnDestroy {
  protected readonly i18n = inject(I18nService);
  protected readonly nav = inject(NavigationService);
  protected readonly session = inject(BundleSession);
  protected readonly settings = inject(CloudSettings);
  readonly #floors = inject(FloorService);
  protected readonly appInfo = inject(AppInfoService);
  readonly #errors = inject(ErrorMessageService);
  readonly #edit = inject(EditStore);
  readonly #overlay = inject(OverlayService);
  protected readonly preview = inject(PreviewService);
  readonly #ref = inject(EditViewRef);
  readonly #sink = inject(PREVIEW_SINK);
  #worker: Worker | null = null;
  #workerId = 0;
  readonly #pending = new Map<number, (flags: Uint8Array) => void>();
  #lastHighlight = 0;
  #highlightTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly canvasRef = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  #engine: ViewEngine | null = null;
  #controller: ViewController | null = null;
  /** ドラッグ中の値の札(機能設計 §2.19。ViewController が中身と位置を渡す)。 */
  protected readonly valueLabel = signal<(DragValueLabel & { readonly x: number; readonly y: number }) | null>(null);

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
    // 重ね表示の core のエラーはビューにその旨を出す(詳細設計 §5.22・機能設計 §4.24)。地点を移る・点群表示へ切り替えると OverlayService が消す。
    const overlayError = this.#overlay.error();
    if (overlayError !== null && this.nav.mode() === 'pano') return this.i18n.t('edit.overlayFailed', { message: this.#errors.error(overlayError) });
    // プレビューの core のエラーも同じ行に出す(詳細設計 §5.24 の 4)。OFF・地点の移動・bundle を閉じると PreviewService が消す。
    const previewError = this.preview.error();
    if (previewError !== null && this.nav.mode() === 'pano') return this.i18n.t('edit.previewFailed', { message: this.#errors.error(previewError) });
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
        floors: this.#floors,
        addWarning: (code, params) => this.session.addWarning({ code, params }),
      });
      this.nav.attach(this.#controller);
      this.#controller.setSummary(untracked(() => this.session.summary()));
      this.#controller.attachEdit({ edit: this.#edit, overlay: this.#overlay, preview: this.preview, hoverId: () => this.#ref.hoverId(), valueLabel: (label) => this.valueLabel.set(label) });
      this.#ref.controller = this.#controller;
      this.#sink.sink = this.#controller.previewSink();
    });
    // 編集の層を描き直す(値・選択・下書き・重ね表示・表示・プレビュー・カーソルを載せたマスク)。
    effect(() => {
      this.#edit.value();
      this.#edit.selection();
      this.#edit.drag();
      this.#edit.placing();
      this.#edit.preview();
      this.#overlay.layer();
      this.nav.current();
      this.nav.mode();
      this.nav.moving();
      this.#ref.hoverId();
      untracked(() => this.#controller?.refreshEdit());
    });
    // 点の強調(選択中のボリュームの中の点。ドラッグの間は 200 ms おき)。
    effect(() => {
      const on = this.#edit.highlight() && this.nav.mode() === 'cloud';
      const value = this.#edit.value();
      const sel = this.#edit.selection();
      const drag = this.#edit.drag();
      this.settings.drawn();
      untracked(() => this.#scheduleHighlight(on, value, sel?.id ?? null, drag));
    });
    effect(() => {
      const summary = this.session.summary();
      untracked(() => this.#controller?.setSummary(summary));
    });
    effect(() => {
      this.settings.budget();
      untracked(() => this.#controller?.refreshCloudSettings());
    });
    // 点の大きさは共有の uniform を書き換えるだけ(選び直さない。詳細設計 §5.14)。
    effect(() => {
      this.settings.sizeMode();
      this.settings.pointSize();
      untracked(() => this.#controller?.refreshPointSize());
    });
    // フロアセレクタの選択(と、同じ位置でも階の範囲が替わる要約)で、点群の切り取りと点群表示のマーカーを替える(§5.14)。
    effect(() => {
      this.session.summary();
      this.#floors.selected();
      untracked(() => this.#controller?.refreshFloor());
    });
  }

  #scheduleHighlight(on: boolean, value: ReturnType<EditStore['value']>, id: string | null, drag: ReturnType<EditStore['drag']>): void {
    const found = value === null || id === null ? null : findMask(value, id);
    if (!on || found?.kind !== 'volume') {
      this.#controller?.refreshHighlight(null);
      return;
    }
    const volume = drag !== null && drag.id === id ? drag.current : found.mask;
    const run = (): void => {
      this.#lastHighlight = Date.now();
      let prism: HighlightRequest['prism'];
      try {
        prism = normalizeVolume(volume as typeof found.mask);
      } catch {
        return;
      }
      this.#controller?.refreshHighlight((positions, min, rotation, translation) => this.#askWorker({ positions, min, transform: { rotation: rotation as never, translation: translation as never }, prism }));
    };
    if (this.#highlightTimer !== null) clearTimeout(this.#highlightTimer);
    const wait = drag !== null ? Math.max(0, 200 - (Date.now() - this.#lastHighlight)) : 0;
    this.#highlightTimer = setTimeout(run, wait);
  }

  #askWorker(request: Omit<HighlightRequest, 'id' | 'generation'>): Promise<Uint8Array> {
    this.#worker ??= this.#createWorker();
    const id = ++this.#workerId;
    return new Promise((resolve) => {
      this.#pending.set(id, resolve);
      this.#worker?.postMessage({ ...request, id, generation: id } satisfies HighlightRequest, [request.positions.buffer]);
    });
  }

  #createWorker(): Worker {
    const worker = new Worker(new URL('../view/highlight.worker.ts', import.meta.url), { type: 'module' });
    worker.addEventListener('message', (event: MessageEvent<HighlightResponse>) => {
      const resolve = this.#pending.get(event.data.id);
      this.#pending.delete(event.data.id);
      resolve?.(event.data.flags);
    });
    return worker;
  }

  protected setSizeMode(event: Event): void {
    this.settings.setSizeMode((event.target as HTMLSelectElement).value);
  }

  protected setPointSize(event: Event): void {
    this.settings.setPointSize(Number((event.target as HTMLSelectElement).value));
  }

  protected setBudget(event: Event): void {
    this.settings.setBudget(Number((event.target as HTMLSelectElement).value));
  }

  ngOnDestroy(): void {
    this.#worker?.terminate();
    this.#ref.controller = null;
    this.#sink.sink = null;
    this.nav.attach(null);
    this.#controller?.dispose();
    this.#engine?.dispose();
  }
}
