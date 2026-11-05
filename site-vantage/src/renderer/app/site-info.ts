// サイトの情報のサブパネル(機能設計 §57.4。2026-11-06 に右パネルの区画から左パネルのサイトの節の下部へ移した)。
// 内容は一覧で選んだサイト。データセット数・点数・範囲は開いているサイトでしか分からないので、選んだサイトが開いているときだけ出す。
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { I18nService } from '../services/i18n.service.ts';
import { SiteService } from '../services/site.service.ts';
import { type OpenSiteStats, siteInfoRows } from './info-rows.ts';
import { InfoSubpanel } from './info-subpanel.ts';

@Component({
  selector: 'sv-site-info',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [InfoSubpanel],
  template: `<sv-info-subpanel testId="site-info" [heading]="i18n.t('siteInfo.title')" [rows]="rows()" [note]="note()" [empty]="i18n.t('siteInfo.none')" />`,
  styles: `
    :host { flex: none; display: flex; flex-direction: column; max-height: 30%; min-height: 0; }
  `,
})
export class SiteInfo {
  protected readonly i18n = inject(I18nService);
  readonly #site = inject(SiteService);
  readonly #t = (key: string, params?: Readonly<Record<string, unknown>>): string => this.i18n.t(key, params);
  protected readonly rows = computed(() => {
    let open: OpenSiteStats | null = null;
    if (this.#site.pickedIsOpen()) {
      const b = this.#site.bounds();
      open = { shown: this.#site.shownCount(), total: this.#site.datasets().length, points: this.#site.totalPoints(), size: b === null ? null : [b.max[0]! - b.min[0]!, b.max[1]! - b.min[1]!, b.max[2]! - b.min[2]!] };
    }
    return siteInfoRows(this.#site.pickedSite(), open, this.#t);
  });
  /** 選んだサイトが開いていないときの案内。 */
  protected readonly note = computed(() => (this.#site.pickedSite() !== null && !this.#site.pickedIsOpen() ? this.i18n.t('siteInfo.openToSee') : null));
}
