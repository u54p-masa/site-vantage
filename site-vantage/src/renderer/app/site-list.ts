// サイトの節(機能設計 §2.4.3)。
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { I18nService } from '../services/i18n.service.ts';
import { InstanceService } from '../services/instance.service.ts';
import { NoticeService } from '../services/notice.service.ts';
import { NOTICE_SITES, SiteService } from '../services/site.service.ts';

@Component({
  selector: 'sv-site-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="panel-head">{{ i18n.t('sites.title') }}</div>
    <div class="filter"><input type="text" data-testid="site-filter" [placeholder]="i18n.t('sites.filter')" [value]="site.filter()" (input)="onFilter($event)" /></div>
    @if (failure(); as f) {
      <div class="notice-box" data-testid="sites-error">
        {{ i18n.t('sites.failed', { reason: i18n.t('errors.' + f.kind) }) }}
        <button type="button" class="btn" data-testid="sites-retry" (click)="site.loadSites()">{{ i18n.t('notice.retry') }}</button>
      </div>
    }
    @if (instances.auth()?.refresh === 'stalled') {
      <div class="notice-box" data-testid="refresh-stalled">
        {{ i18n.t('sites.refreshStalled') }}
        <button type="button" class="btn" data-testid="refresh-retry" (click)="instances.retryRefresh()">{{ i18n.t('notice.retry') }}</button>
      </div>
    }
    <ul class="rows" data-testid="site-list">
      @for (s of site.filteredSites(); track s.id) {
        <li><button type="button" class="row" data-testid="site-row" [class.selected]="s.id === site.selectedSite()?.id" (click)="site.openSite(s)">{{ s.name }}</button></li>
      }
    </ul>
    @if (status(); as text) {
      <p class="status-text" data-testid="sites-status">{{ text }}</p>
    }
  `,
  styles: `
    .filter { flex: none; padding: 6px 8px; }
    input { width: 100%; padding: 4px 8px; font-size: 12px; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--control-border); border-radius: 4px; }
    .rows { flex: 1; min-height: 0; overflow-y: auto; list-style: none; margin: 0; padding: 0; }
    .row { display: block; width: 100%; padding: 5px 8px; overflow: hidden; font-size: 13px; color: var(--app-fg); text-align: left; white-space: nowrap; text-overflow: ellipsis; background: none; border: none; cursor: pointer; }
    .row:hover { background: var(--hover-bg); }
    .row.selected { background: var(--active-bg); }
  `,
})
export class SiteList {
  protected readonly i18n = inject(I18nService);
  protected readonly site = inject(SiteService);
  protected readonly instances = inject(InstanceService);
  readonly #notices = inject(NoticeService);
  protected readonly failure = computed(() => this.#notices.of(NOTICE_SITES));
  protected readonly status = computed(() => {
    if (this.site.sitesState() === 'loading' && this.site.sites().length === 0) return this.i18n.t('sites.loading');
    if (this.site.sitesState() !== 'ready') return null;
    if (this.site.sites().length === 0) return this.i18n.t('sites.empty');
    return this.site.filteredSites().length === 0 ? this.i18n.t('sites.noMatch') : null;
  });

  protected onFilter(e: Event): void {
    this.site.filter.set((e.target as HTMLInputElement).value);
  }
}
