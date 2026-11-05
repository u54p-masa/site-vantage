// サイトの節(機能設計 §2.4.3)。見出しの再読み込みは sites:list を読み直し、失敗しても読めている一覧と選択を残す(§2.10)。
// 行のキャッシュの大きさと、ホバーで出る「⋮」・右クリックのメニューの「キャッシュを削除」(機能設計 §35.1・§35.3)。
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import type { SiteView } from '../../shared/bridge-api.ts';
import { CacheService, formatCacheSize } from '../services/cache.service.ts';
import { I18nService } from '../services/i18n.service.ts';
import { InstanceService } from '../services/instance.service.ts';
import { NoticeService } from '../services/notice.service.ts';
import { NOTICE_SITES, SiteService } from '../services/site.service.ts';
import { type RowMenuAnchor, rowMenuAnchor } from './row-menu.ts';

@Component({
  selector: 'sv-site-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:pointerdown)': 'menuFor.set(null)', '(document:keydown.escape)': 'menuFor.set(null)' },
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
        <li class="item" [class.selected]="s.id === site.selectedSite()?.id" [class.menu-open]="menuFor() === s.id" (contextmenu)="openMenu($event, s.id)">
          <button type="button" class="row" data-testid="site-row" [class.selected]="s.id === site.selectedSite()?.id" (click)="site.openSite(s)">{{ s.name }}</button>
          @if (sizeText(s.id); as size) {
            <span class="size" data-testid="site-cache-size">{{ size }}</span>
          }
          <button type="button" class="more" data-testid="site-menu" [title]="i18n.t('instance.menu')" [attr.aria-label]="i18n.t('instance.menu')" (pointerdown)="$event.stopPropagation()" (click)="toggleMenu($event, s.id)">⋮</button>
          @if (menuFor() === s.id) {
            <div class="menu" [style.left.px]="menuAt().x" [style.top.px]="menuAt().y" (pointerdown)="$event.stopPropagation()">
              <button type="button" data-testid="site-cache-delete" [disabled]="!canDelete(s.id)" (click)="askDeleteCache(s)">{{ i18n.t('cache.delete.menu') }}</button>
            </div>
          }
        </li>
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
    .item { position: relative; display: flex; align-items: center; }
    .item:hover { background: var(--hover-bg); }
    .item.selected { background: var(--active-bg); }
    .row { flex: 1; min-width: 0; display: block; padding: 5px 8px; overflow: hidden; font-size: 13px; color: var(--app-fg); text-align: left; white-space: nowrap; text-overflow: ellipsis; background: none; border: none; cursor: pointer; }
    .size { flex: none; padding: 0 2px; font-size: 11px; color: var(--muted); white-space: nowrap; }
    .more { flex: none; width: 22px; color: var(--muted); background: none; border: none; cursor: pointer; visibility: hidden; }
    .item:hover .more, .item.menu-open .more, .more:focus-visible { visibility: visible; }
    .menu { position: fixed; transform: translateX(-100%); z-index: var(--z-menu); background: var(--panel-bg); border: 1px solid var(--border); border-radius: 4px; box-shadow: 0 8px 24px var(--shadow); }
    .menu button { display: block; width: 100%; padding: 5px 12px; font-size: 12px; color: var(--app-fg); text-align: left; white-space: nowrap; background: none; border: none; cursor: pointer; }
    .menu button:hover:not(:disabled) { background: var(--hover-bg); }
    .menu button:disabled { opacity: 0.5; cursor: default; }
  `,
})
export class SiteList {
  protected readonly i18n = inject(I18nService);
  protected readonly site = inject(SiteService);
  protected readonly instances = inject(InstanceService);
  readonly #notices = inject(NoticeService);
  readonly #cache = inject(CacheService);
  protected readonly menuFor = signal<number | null>(null);
  /** 開いているメニューの起点(「⋮」の右下。画面の座標)。 */
  protected readonly menuAt = signal<RowMenuAnchor>({ x: 0, y: 0 });
  protected readonly failure = computed(() => this.#notices.of(NOTICE_SITES));
  protected readonly status = computed(() => {
    if (this.site.sitesState() === 'loading' && this.site.sites().length === 0) return this.i18n.t('sites.loading');
    if (this.site.sitesState() !== 'ready') return null;
    if (this.site.sites().length === 0) return this.i18n.t(this.site.offline() !== null ? 'sites.offlineEmpty' : 'sites.empty');
    return this.site.filteredSites().length === 0 ? this.i18n.t('sites.noMatch') : null;
  });

  /** 選択中のインスタンスのそのサイトの大きさ。 */
  protected sizeText(siteId: number): string | null {
    const instanceId = this.instances.selectedId();
    return instanceId === null ? null : formatCacheSize(this.#cache.sizeOf({ instanceId, siteId }));
  }

  protected canDelete(siteId: number): boolean {
    const instanceId = this.instances.selectedId();
    return instanceId !== null && this.#cache.sizeOf({ instanceId, siteId }) > 0 && (this.#cache.view()?.deleting ?? null) === null;
  }

  protected toggleMenu(event: Event, siteId: number): void {
    if (this.menuFor() === siteId) {
      this.menuFor.set(null);
      return;
    }
    this.menuAt.set(rowMenuAnchor(event.currentTarget));
    this.menuFor.set(siteId);
  }

  /** 右クリックでも「⋮」と同じメニューを同じ位置に開く。 */
  protected openMenu(event: MouseEvent, siteId: number): void {
    event.preventDefault();
    this.menuAt.set(rowMenuAnchor((event.currentTarget as HTMLElement | null)?.querySelector('.more') ?? null));
    this.menuFor.set(siteId);
  }

  protected askDeleteCache(s: SiteView): void {
    this.menuFor.set(null);
    const instance = this.instances.selected();
    if (instance === null) return;
    this.#cache.deleteTarget.set({ instanceId: instance.id, siteId: s.id, instanceName: instance.name, siteName: s.name });
  }

  protected onFilter(e: Event): void {
    this.site.filter.set((e.target as HTMLInputElement).value);
  }
}
