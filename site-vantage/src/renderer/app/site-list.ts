// サイトの節(機能設計 §2.4.3)。行のクリックは選択だけ、開くボタンとダブルクリックで開く(機能設計 §57.2・§57.3)。見出しの再読み込みは sites:list を読み直し、失敗しても読めている一覧と選択を残す(§2.10)。
// 行のキャッシュの大きさと、ホバーで出る「⋮」・右クリックのメニューの「キャッシュを削除」(機能設計 §35.1・§35.3)。
// 行のダウンロードの印・節の見出しの下の進みの行・メニューのダウンロードの操作(機能設計 §49、詳細設計 §49.5)。
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import type { SiteView } from '../../shared/bridge-api.ts';
import type { PinView } from '../../shared/cache-api.ts';
import { CacheService, type DownloadAction, type DownloadBadge, canStartDownload, downloadActions, downloadBadge, downloadSummary, formatCacheSize, totalEstimate } from '../services/cache.service.ts';
import { I18nService } from '../services/i18n.service.ts';
import { InstanceService } from '../services/instance.service.ts';
import { NoticeService } from '../services/notice.service.ts';
import { SettingsService } from '../services/settings.service.ts';
import { NOTICE_SITES, SiteService } from '../services/site.service.ts';
import { pinStatusText } from './cache-panel.ts';
import { siteCacheValue, skippedFirstText } from './info-rows.ts';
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
    @if (summary(); as sm) {
      <div class="dl-status" data-testid="site-download-status" [attr.data-state]="sm.current?.state ?? 'queued'">
        @if (sm.current; as c) {
          <span class="dl-icon spin" aria-hidden="true"></span>
          <span class="dl-text">{{ summaryText(c) }}</span>
        }
        @if (sm.queued > 0) {
          <span class="dl-queued" data-testid="site-download-queued">{{ i18n.t('cache.download.status.queued', { count: sm.queued }) }}</span>
        }
        @if (sm.current?.state === 'fetching') {
          <span class="dl-track" aria-hidden="true"><span [style.width.%]="percentOf(sm.current!)"></span></span>
        }
      </div>
    }
    @if (downloadError(); as e) {
      <div class="notice-box warn" data-testid="site-download-error">{{ i18n.t('cache.download.failed', { reason: i18n.t('errors.' + e) }) }}</div>
    }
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
        <li class="item" [class.selected]="s.id === site.pickedSite()?.id" [class.open]="s.id === site.selectedSite()?.id" [attr.data-state]="s.id === site.selectedSite()?.id ? 'open' : null" [class.menu-open]="menuFor() === s.id" (contextmenu)="openMenu($event, s.id)">
          <button type="button" class="row" data-testid="site-row" [class.selected]="s.id === site.pickedSite()?.id" [class.open]="s.id === site.selectedSite()?.id" [attr.aria-current]="s.id === site.selectedSite()?.id ? 'true' : null" (click)="site.pickSite(s)" (dblclick)="open(s)">{{ s.name }}</button>
          @if (badgeOf(s.id); as b) {
            <span class="dl" data-testid="site-download" [attr.data-state]="b.badge.state" [title]="b.title">
              <span class="dl-icon" [class]="'dl-icon ' + b.badge.icon" aria-hidden="true">{{ iconText(b.badge) }}</span>
              <span class="dl-label">{{ b.text }}</span>
              @if (b.badge.percent !== null) {
                <span class="dl-bar" aria-hidden="true"><span [style.width.%]="b.badge.percent"></span></span>
              }
            </span>
          }
          @if (sizeText(s.id); as size) {
            <span class="size" data-testid="site-cache-size" [title]="sizeTitle(s.id)">{{ size }}</span>
          }
          <button type="button" class="open-btn" data-testid="site-open" [title]="i18n.t('sites.open')" [attr.aria-label]="i18n.t('sites.open')" (click)="open(s)">
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M1.5 13V3.5h4.5L7.5 5h6v2.5M1.5 13l2-5.5h11.5l-2 5.5z" fill="none" stroke="currentColor" stroke-width="1.5" /></svg>
          </button>
          <button type="button" class="more" data-testid="site-menu" [title]="i18n.t('instance.menu')" [attr.aria-label]="i18n.t('instance.menu')" (pointerdown)="$event.stopPropagation()" (click)="toggleMenu($event, s.id)">⋮</button>
          @if (menuFor() === s.id) {
            <div class="menu" [style.left.px]="menuAt().x" [style.top.px]="menuAt().y" (pointerdown)="$event.stopPropagation()">
              @for (a of actionsOf(s.id); track a) {
                <button type="button" [attr.data-testid]="'site-download-' + a" [disabled]="!canAct(s.id, a)" (click)="act(s, a)">{{ i18n.t('cache.download.' + (a === 'download' ? 'menu' : a)) }}</button>
              }
              <div class="sep" role="separator"></div>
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
    /* 開いているサイト: 選択より目立つ塗り(--accent-emphasis の上の --on-emphasis は両テーマでコントラスト 4.5 以上)と太字(機能設計 §57.3)。 */
    .item.open, .item.open:hover { background: var(--accent-emphasis); }
    .item.open .row { font-weight: 700; }
    .item.open .row, .item.open .size, .item.open .more, .item.open .open-btn, .item.open .dl { color: var(--on-emphasis); }
    .open-btn { flex: none; display: flex; align-items: center; justify-content: center; width: 22px; height: 22px; padding: 0; color: var(--muted); background: none; border: none; border-radius: 4px; cursor: pointer; }
    .open-btn svg { width: 14px; height: 14px; }
    .open-btn:hover { color: var(--accent); background: var(--hover-bg); }
    .row { flex: 1; min-width: 0; display: block; padding: 5px 8px; overflow: hidden; font-size: 13px; color: var(--app-fg); text-align: left; white-space: nowrap; text-overflow: ellipsis; background: none; border: none; cursor: pointer; }
    .size { flex: none; padding: 0 2px; font-size: 11px; color: var(--muted); white-space: nowrap; }
    .more { flex: none; width: 22px; color: var(--muted); background: none; border: none; cursor: pointer; visibility: hidden; }
    .item:hover .more, .item.menu-open .more, .more:focus-visible { visibility: visible; }
    .menu { position: fixed; transform: translateX(-100%); z-index: var(--z-menu); background: var(--panel-bg); border: 1px solid var(--border); border-radius: 4px; box-shadow: 0 8px 24px var(--shadow); }
    .menu button { display: block; width: 100%; padding: 5px 12px; font-size: 12px; color: var(--app-fg); text-align: left; white-space: nowrap; background: none; border: none; cursor: pointer; }
    .menu button:hover:not(:disabled) { background: var(--hover-bg); }
    .menu button:disabled { opacity: 0.5; cursor: default; }
    .menu .sep { height: 1px; margin: 3px 0; background: var(--border); }
    .dl { flex: none; display: inline-flex; align-items: center; gap: 3px; padding: 0 2px; font-size: 11px; color: var(--muted); white-space: nowrap; }
    .dl[data-state='fetching'], .dl[data-state='estimating'], .dl[data-state='checking'] { color: var(--accent); font-weight: 600; }
    .dl[data-state='diff'], .dl[data-state='stopped'] { color: var(--state-warning-text); }
    .dl[data-state='shortage'] { color: var(--state-danger-text); font-weight: 600; }
    .dl-icon { display: inline-block; min-width: 10px; text-align: center; }
    .dl-icon.spin { width: 10px; height: 10px; border: 2px solid var(--accent); border-right-color: transparent; border-radius: 50%; animation: sv-dl-spin 0.9s linear infinite; }
    .dl-bar, .dl-track { display: inline-block; height: 4px; overflow: hidden; background: var(--surface); border: 1px solid var(--border); border-radius: 2px; }
    .dl-bar { width: 32px; }
    .dl-bar span, .dl-track span { display: block; height: 100%; background: var(--accent); }
    .dl-status { flex: none; display: flex; flex-wrap: wrap; align-items: center; gap: 4px 6px; margin: 4px 8px 0; padding: 4px 8px; font-size: 12px; font-weight: 600; color: var(--accent); background: var(--active-bg); border-radius: 4px; }
    .dl-status .dl-queued { font-weight: normal; color: var(--muted); }
    .dl-track { flex-basis: 100%; width: 100%; }
    @keyframes sv-dl-spin { to { transform: rotate(360deg); } }
    @media (prefers-reduced-motion: reduce) { .dl-icon.spin { animation: none; } }
  `,
})
export class SiteList {
  protected readonly i18n = inject(I18nService);
  protected readonly site = inject(SiteService);
  protected readonly instances = inject(InstanceService);
  readonly #notices = inject(NoticeService);
  readonly #cache = inject(CacheService);
  readonly #settings = inject(SettingsService);
  /** ダウンロードを始められなかった理由(次の操作で消す)。 */
  protected readonly downloadError = signal<string | null>(null);
  /** 進みの行(インスタンスを問わず全部の PIN。機能設計 §49.3)。 */
  protected readonly summary = computed(() => downloadSummary(this.#cache.pins()));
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

  /** 行の大きさのツールチップ: キャッシュ全体とうちダウンロード・普段使い(機能設計 §49.12)。 */
  protected sizeTitle(siteId: number): string | null {
    const instanceId = this.instances.selectedId();
    if (instanceId === null) return null;
    const u = this.#cache.usageOf({ instanceId, siteId });
    const value = siteCacheValue(u.usedBytes, u.pinnedBytes, this.#t, formatCacheSize);
    return value === null ? null : this.i18n.t('cache.download.cacheTitle', { value });
  }

  protected canDelete(siteId: number): boolean {
    const instanceId = this.instances.selectedId();
    return instanceId !== null && this.#cache.sizeOf({ instanceId, siteId }) > 0 && (this.#cache.view()?.deleting ?? null) === null;
  }

  /** 選択中のインスタンスのそのサイトの PIN の行。 */
  #pinOf(siteId: number): PinView | null {
    const instanceId = this.instances.selectedId();
    return instanceId === null ? null : this.#cache.pinOf(instanceId, siteId);
  }

  /** 行の印と文言とツールチップ(機能設計 §49.2)。 */
  protected badgeOf(siteId: number): { readonly badge: DownloadBadge; readonly text: string; readonly title: string } | null {
    const pin = this.#pinOf(siteId);
    const badge = downloadBadge(pin);
    if (pin === null || badge === null) return null;
    const text = badge.state === 'done' ? (formatCacheSize(totalEstimate(pin)) ?? '') : this.i18n.t(`cache.download.state.${badge.state}`, { percent: badge.percent ?? 0 });
    // 完了・差分ありは、印の大きさがダウンロードの大きさであることを先頭の行に添える(機能設計 §49.12)。
    const status = pinStatusText(this.#t, pin);
    const head = pin.state === 'done' || pin.state === 'diff' ? `${this.i18n.t('cache.download.sizeTitle', { size: formatCacheSize(totalEstimate(pin)) ?? '0 MB' })}\n${status}` : status;
    // 飛ばした資源があれば件数と最初の理由を末尾の行に添える(機能設計 §49.13)。
    const first = skippedFirstText(this.#t, pin);
    const title = first === null ? head : `${head}\n${first}`;
    return { badge, text, title };
  }

  protected iconText(b: DownloadBadge): string {
    switch (b.icon) {
      case 'wait':
        return '◷';
      case 'done':
      case 'changed':
        return '✓';
      case 'warn':
      case 'danger':
        return '⚠';
      case 'spin':
        return '';
    }
  }

  protected percentOf(pin: PinView): number {
    return downloadBadge(pin)?.percent ?? 0;
  }

  /** 進みの行の文言。別のインスタンスのサイトならインスタンスの表示名を添える。 */
  protected summaryText(pin: PinView): string {
    const site = pin.instanceId === this.instances.selectedId() ? pin.siteName : `${pin.siteName}(${pin.instanceName})`;
    return this.i18n.t(`cache.download.status.${pin.state === 'fetching' ? 'fetching' : pin.state === 'checking' ? 'checking' : 'estimating'}`, { site, percent: this.percentOf(pin) });
  }

  protected actionsOf(siteId: number): readonly DownloadAction[] {
    return downloadActions(this.#pinOf(siteId));
  }

  protected canAct(siteId: number, a: DownloadAction): boolean {
    if (a === 'cancel' || a === 'unpin' || a === 'log') return true;
    if (a === 'download') return canStartDownload({ action: a, offline: this.instances.offlineReason() !== null || this.site.offline() !== null, limits: this.#settings.settings().cacheLimits });
    const pin = this.#pinOf(siteId);
    return pin !== null && pin.loggedIn && canStartDownload({ action: a, offline: pin.offline, limits: this.#settings.settings().cacheLimits });
  }

  protected act(s: SiteView, a: DownloadAction): void {
    this.menuFor.set(null);
    this.downloadError.set(null);
    const instanceId = this.instances.selectedId();
    if (instanceId === null) return;
    const pin = this.#pinOf(s.id);
    const report = (r: { readonly ok: boolean; readonly error?: { readonly kind: string } }): void => {
      if (!r.ok && r.error !== undefined && r.error.kind !== 'aborted') this.downloadError.set(r.error.kind);
    };
    switch (a) {
      case 'download':
        void this.#cache.download(instanceId, s.id).then(report);
        return;
      case 'refresh':
        if (pin !== null) void this.#cache.refresh(pin.id).then(report);
        return;
      case 'resume':
        if (pin !== null) void this.#cache.resume(pin.id).then(report);
        return;
      case 'cancel':
        if (pin !== null) void this.#cache.cancel(pin.id);
        return;
      case 'log':
        if (pin !== null) void this.#cache.openLog(pin.id).then(report);
        return;
      case 'unpin':
        if (pin !== null) void this.#cache.unpin(pin.id);
    }
  }

  readonly #t = (key: string, params?: Readonly<Record<string, unknown>>): string => this.i18n.t(key, params);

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

  /** 開く(開くボタン・行のダブルクリック)。選択も合わせる(機能設計 §57.2)。 */
  protected open(s: SiteView): void {
    this.site.pickSite(s);
    // 開いている(読み込み中を含む)サイトは開き直さない。データセットの一覧の読み込みに失敗したときだけ開き直す。
    if (this.site.selectedSite()?.id === s.id && this.site.datasetsState() !== 'error') return;
    void this.site.openSite(s);
  }

  protected onFilter(e: Event): void {
    this.site.filter.set((e.target as HTMLInputElement).value);
  }
}
