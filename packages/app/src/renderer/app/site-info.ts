// サイトの情報のサブパネル(機能設計 §57.4。2026-11-06 に右パネルの区画から左パネルのサイトの節の下部へ移した)。
// 内容は一覧で選んだサイト。データセット数・点数・範囲は開いているサイトでしか分からないので、選んだサイトが開いているときだけ出す。
// キャッシュの状況(ダウンロードの状態と大きさ、キャッシュ全体と内訳)は開いていなくても出す(機能設計 §57.8)。見出しで開閉する(機能設計 §57.7)。
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { entryHasCache } from '../services/bundle-entry.ts';
import { CacheService, donePercent, formatCacheSize } from '../services/cache.service.ts';
import { I18nService } from '../services/i18n.service.ts';
import { InstanceService } from '../services/instance.service.ts';
import { LeftInfoService } from '../services/left-info.service.ts';
import { SiteService } from '../services/site.service.ts';
import { type InfoRow, type OpenSiteStats, siteCacheRows, siteInfoRows } from './info-rows.ts';
import { InfoSubpanel } from './info-subpanel.ts';

@Component({
  selector: 'sv-site-info',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [InfoSubpanel],
  template: `<sv-info-subpanel testId="site-info" [collapsible]="true" [(open)]="info.siteOpen" [heading]="i18n.t('siteInfo.title')" [rows]="rows()" [note]="note()" [empty]="i18n.t('siteInfo.none')" />`,
  styles: `
    :host { flex: none; display: flex; flex-direction: column; max-height: 30%; min-height: 0; }
  `,
})
export class SiteInfo {
  protected readonly i18n = inject(I18nService);
  protected readonly info = inject(LeftInfoService);
  readonly #site = inject(SiteService);
  readonly #instances = inject(InstanceService);
  readonly #cache = inject(CacheService);
  readonly #t = (key: string, params?: Readonly<Record<string, unknown>>): string => this.i18n.t(key, params);
  protected readonly rows = computed(() => {
    let open: OpenSiteStats | null = null;
    if (this.#site.pickedIsOpen()) {
      const b = this.#site.bounds();
      open = { shown: this.#site.shownCount(), total: this.#site.datasets().length, points: this.#site.totalPoints(), size: b === null ? null : [b.max[0]! - b.min[0]!, b.max[1]! - b.min[1]!, b.max[2]! - b.min[2]!] };
    }
    return siteInfoRows(this.#site.pickedSite(), open, this.#t, this.#cacheRows());
  });
  /** 選んだサイトのキャッシュの行(接続しているインスタンスのそのサイト。詳細設計 §57.11)。 */
  readonly #cacheRows = computed<readonly InfoRow[]>(() => {
    const site = this.#site.pickedSite();
    const instanceId = this.#instances.selectedId();
    // bundle の入口はダウンロードとキャッシュを持たない(詳細設計 §72.7.1)。
    if (site === null || instanceId === null || !entryHasCache(this.#instances.selected())) return [];
    const pin = this.#cache.pinOf(instanceId, site.id);
    const usage = this.#cache.usageOf({ instanceId, siteId: site.id });
    return siteCacheRows({ pin, percent: pin === null ? 0 : donePercent(pin), usedBytes: usage.usedBytes, pinnedBytes: usage.pinnedBytes }, this.#t, formatCacheSize);
  });
  /** 選んだサイトが開いていないときの案内。 */
  protected readonly note = computed(() => (this.#site.pickedSite() !== null && !this.#site.pickedIsOpen() ? this.i18n.t('siteInfo.openToSee') : null));
}
