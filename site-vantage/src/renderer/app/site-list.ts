// サイトの節(機能設計 §2.4.3)。見出しの再読み込みは sites:list を読み直し、失敗しても読めている一覧と選択を残す(§2.10)。
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { I18nService } from '../services/i18n.service.ts';
import { InstanceService } from '../services/instance.service.ts';
import { NoticeService } from '../services/notice.service.ts';
import { NOTICE_SITES, SiteService } from '../services/site.service.ts';

@Component({
  selector: 'sv-site-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="panel-head">
      <span>{{ i18n.t('sites.title') }}@if (site.offline()) {<span class="offline-head" data-testid="sites-offline"> {{ i18n.t('sites.offlineHeading') }}</span>}</span>
      <button type="button" class="cmd-btn" data-testid="sites-reload" [title]="i18n.t('sites.reload')" [attr.aria-label]="i18n.t('sites.reload')" [disabled]="site.sitesState() === 'loading' || site.offline() === 'notLoggedIn'" (click)="site.loadSites()">
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M13.25 8A5.25 5.25 0 1 1 11.7 4.3" fill="none" stroke="currentColor" stroke-width="1.5" /><path d="M12.5 1.75V5H9.25" fill="none" stroke="currentColor" stroke-width="1.5" /></svg>
      </button>
    </div>
    <div class="filter"><input type="text" data-testid="site-filter" [placeholder]="i18n.t('sites.filter')" [value]="site.filter()" (input)="onFilter($event)" /></div>
    @if (failure(); as f) {
      <div class="notice-box" data-testid="sites-error">
        {{ i18n.t('sites.failed', { reason: i18n.t('errors.' + f.kind) }) }}
        <button type="button" class="btn" data-testid="sites-retry" (click)="site.loadSites()">{{ i18n.t('notice.retry') }}</button>
      </div>
    }
    @if (site.closedByOffline()) {
      <div class="notice-box warn" data-testid="site-closed-offline">{{ i18n.t('sites.closedOffline') }}</div>
    }
    @if (instances.auth()?.refresh === 'stalled' && instances.offlineReason() === null) {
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
      <p class="status-text" [attr.data-testid]="site.offline() !== null && site.sites().length === 0 ? 'offline-empty' : 'sites-status'">{{ text }}</p>
    }
  `,
  styles: `
    .offline-head { font-weight: 600; color: var(--state-warning-text); }
    .cmd-btn svg { width: 14px; height: 14px; }
    .cmd-btn:disabled { opacity: 0.5; cursor: default; pointer-events: none; }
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
    if (this.site.sites().length === 0) return this.i18n.t(this.site.offline() !== null ? 'sites.offlineEmpty' : 'sites.empty');
    return this.site.filteredSites().length === 0 ? this.i18n.t('sites.noMatch') : null;
  });

  protected onFilter(e: Event): void {
    this.site.filter.set((e.target as HTMLInputElement).value);
  }
}
