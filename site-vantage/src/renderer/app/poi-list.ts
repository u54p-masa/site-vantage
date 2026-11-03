// 左パネルの POI の節(機能設計 §8.4.5・§8.4.9、詳細設計 §9.4.1)。選択の行を見える位置へ送るスクロールもここが持つ。
import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject } from '@angular/core';
import { I18nService } from '../services/i18n.service.ts';
import { NoticeService } from '../services/notice.service.ts';
import { NOTICE_POI_META, NOTICE_POIS, PoiService } from '../services/poi.service.ts';

@Component({
  selector: 'sv-poi-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="panel-head" data-testid="poi-head">{{ head() }}</div>
    @if (poi.state() === 'ready') {
      <div class="filter"><input type="text" data-testid="poi-filter" [placeholder]="i18n.t('pois.filter')" [value]="poi.filter()" (input)="onFilter($event)" /></div>
    }
    @if (failure(); as f) {
      <div class="notice-box" data-testid="pois-error">
        {{ i18n.t('pois.failed', { reason: i18n.t('errors.' + f.kind) }) }}
        <button type="button" class="btn" data-testid="pois-retry" (click)="poi.retry()">{{ i18n.t('notice.retry') }}</button>
      </div>
    }
    @if (metaFailure(); as f) {
      <div class="notice-box warn" data-testid="poi-meta-error">
        {{ i18n.t('pois.metaFailed', { reason: i18n.t('errors.' + f.kind) }) }}
        <button type="button" class="btn" data-testid="poi-meta-retry" (click)="poi.retry()">{{ i18n.t('notice.retry') }}</button>
      </div>
    }
    <ul class="rows" data-testid="poi-list">
      @for (r of poi.filteredRows(); track r.id) {
        <li>
          <button type="button" class="row" data-testid="poi-row" [attr.data-poi-id]="r.id" [class.selected]="r.id === poi.selectedId()" (click)="poi.open(r.id)">
            <span class="icon" aria-hidden="true">
              @if (poi.iconUrlOf(r.poi); as url) {
                <img [src]="url" alt="" />
              } @else {
                <span class="dot"></span>
              }
            </span>
            <span class="title" data-testid="poi-row-title">{{ r.title }}</span>
            <span class="type">{{ r.typeName }}</span>
          </button>
        </li>
      }
    </ul>
    @if (status(); as text) {
      <p class="status-text" data-testid="pois-status">{{ text }}</p>
    }
  `,
  styles: `
    .filter { flex: none; padding: 6px 8px; }
    input { width: 100%; padding: 4px 8px; font-size: 12px; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--control-border); border-radius: 4px; }
    .rows { flex: 1; min-height: 0; overflow-y: auto; list-style: none; margin: 0; padding: 0; }
    .row { display: flex; align-items: center; gap: 6px; width: 100%; padding: 4px 8px; font-size: 13px; color: var(--app-fg); text-align: left; background: none; border: none; cursor: pointer; }
    .row:hover { background: var(--hover-bg); }
    .row.selected { background: var(--active-bg); }
    .icon { flex: none; display: flex; align-items: center; justify-content: center; width: 16px; height: 16px; }
    .icon img { max-width: 16px; max-height: 16px; }
    .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--accent); }
    .title { flex: 1; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
    .type { flex: none; max-width: 40%; overflow: hidden; font-size: 12px; color: var(--muted); white-space: nowrap; text-overflow: ellipsis; }
  `,
})
export class PoiList {
  protected readonly i18n = inject(I18nService);
  protected readonly poi = inject(PoiService);
  readonly #notices = inject(NoticeService);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  protected readonly failure = computed(() => this.#notices.of(NOTICE_POIS));
  protected readonly metaFailure = computed(() => this.#notices.of(NOTICE_POI_META));
  protected readonly head = computed(() => {
    if (this.poi.state() !== 'ready') return this.i18n.t('pois.title');
    const total = this.poi.rows().length;
    return this.poi.filter().trim() === '' ? this.i18n.t('pois.count', { count: total }) : this.i18n.t('pois.countFiltered', { shown: this.poi.filteredRows().length, total });
  });
  protected readonly status = computed(() => {
    switch (this.poi.state()) {
      case 'closed':
        return this.i18n.t('pois.none');
      case 'off':
        return this.i18n.t('pois.off');
      case 'loading':
        return this.i18n.t('pois.loading');
      case 'ready':
        if (this.poi.rows().length === 0) return this.i18n.t('pois.empty');
        return this.poi.filteredRows().length === 0 ? this.i18n.t('pois.noMatch') : null;
      default:
        return null;
    }
  });

  constructor() {
    // 3D で選んだ POI の行を見える位置までスクロールする(描き直しの後)。
    effect(() => {
      const id = this.poi.selectedId();
      if (id === null) return;
      requestAnimationFrame(() => this.#host.nativeElement.querySelector(`[data-poi-id="${id}"]`)?.scrollIntoView({ block: 'nearest' }));
    });
  }

  protected onFilter(e: Event): void {
    this.poi.filter.set((e.target as HTMLInputElement).value);
  }
}
