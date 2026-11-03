// サイトの情報(機能設計 §2.6)。
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { I18nService } from '../services/i18n.service.ts';
import { SiteService } from '../services/site.service.ts';

@Component({
  selector: 'sv-site-info',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="panel-head">{{ i18n.t('siteInfo.title') }}</div>
    @if (site.selectedSite(); as s) {
      <dl data-testid="site-info">
        <dt>{{ i18n.t('siteInfo.name') }}</dt><dd>{{ s.name }}</dd>
        <dt>{{ i18n.t('siteInfo.description') }}</dt><dd>{{ s.description }}</dd>
        <dt>{{ i18n.t('siteInfo.id') }}</dt><dd>{{ s.id }}</dd>
        <dt>{{ i18n.t('siteInfo.datasets') }}</dt><dd>{{ i18n.t('siteInfo.datasetsValue', { shown: site.shownCount(), total: site.datasets().length }) }}</dd>
        <dt>{{ i18n.t('siteInfo.points') }}</dt><dd>{{ site.totalPoints().toLocaleString() }}</dd>
        <dt>{{ i18n.t('siteInfo.extent') }}</dt><dd>{{ extent() }}</dd>
      </dl>
    } @else {
      <p class="status-text">{{ i18n.t('siteInfo.none') }}</p>
    }
  `,
  styles: `
    dl { display: grid; grid-template-columns: 100px minmax(0, 1fr); gap: 6px 8px; margin: 0; padding: 8px; font-size: 12px; }
    dt { color: var(--muted); }
    dd { margin: 0; overflow-wrap: anywhere; }
  `,
})
export class SiteInfo {
  protected readonly i18n = inject(I18nService);
  protected readonly site = inject(SiteService);
  protected readonly extent = computed(() => {
    const b = this.site.bounds();
    if (b === null) return '';
    const f = (i: number): string => (b.max[i]! - b.min[i]!).toFixed(1);
    return this.i18n.t('siteInfo.extentValue', { x: f(0), y: f(1), z: f(2) });
  });
}
