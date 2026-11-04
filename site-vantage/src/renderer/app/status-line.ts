// 状態行(機能設計 §2.5・§9.3・§11.3)。表示点数と点の上限、ドールハウスと除く高さ、クロップ中、読み込み中のノード数、読めていないノード数と再試行。
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { CropService } from '../services/crop.service.ts';
import { DollhouseService } from '../services/dollhouse.service.ts';
import { I18nService } from '../services/i18n.service.ts';
import { InstanceService } from '../services/instance.service.ts';
import { SettingsService } from '../services/settings.service.ts';
import { SiteService } from '../services/site.service.ts';

@Component({
  selector: 'sv-status-line',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.failed]': 'site.stats().failed > 0', 'data-testid': 'view-status' },
  template: `
    @if (instances.offlineReason(); as r) {
      <span class="offline-badge" data-testid="status-offline">{{ i18n.t('offline.badge') }}</span>
    }
    <span data-testid="view-drawn">{{ drawnText() }}</span>
    @if (dollhouse.isDollhouse()) {
      <span class="mode" data-testid="view-dollhouse">{{ i18n.t('view.dollhouse') }}</span>
    }
    @if (dollhouse.isOrbit()) {
      <span class="mode" data-testid="view-orbit-mode">{{ i18n.t('view.orbitMode') }}</span>
    }
    @if (floorCutText(); as text) {
      <span class="mode" data-testid="view-floor-cut">{{ text }}</span>
    }
    @if (crop.active()) {
      <span class="cropping" data-testid="view-cropping">{{ i18n.t('view.cropping') }}</span>
    }
    @if (site.stats().loading > 0) {
      <span data-testid="view-loading">{{ i18n.t('view.separator') }}{{ i18n.t('view.loading', { count: site.stats().loading }) }}</span>
    }
    @if (site.stats().failed > 0) {
      <span data-testid="view-failed">{{ i18n.t('view.separator') }}{{ i18n.t('view.failed', { count: site.stats().failed }) }}</span>
      <button type="button" class="btn btn-sm retry" data-testid="view-retry" (click)="site.retryNodes()">{{ i18n.t('notice.retry') }}</button>
    }
    @if (instances.offlineReason() === 'unreachable') {
      <button type="button" class="btn btn-sm reconnect" data-testid="offline-retry" (click)="instances.retryRefresh()">{{ i18n.t('offline.retry') }}</button>
    }
  `,
  styles: `
    :host { position: absolute; left: 0; right: 0; bottom: 0; display: flex; align-items: center; gap: 4px; min-height: 26px; padding: 2px 8px; font-size: 12px; background: var(--surface); border-top: 1px solid var(--border); }
    :host(.failed) { color: var(--state-danger-text); }
    .retry, .reconnect { margin-left: auto; }
    .retry + .reconnect { margin-left: 0; }
    .mode { margin-left: 4px; }
    .cropping { margin-left: 4px; padding: 0 6px; color: var(--accent); border: 1px solid var(--accent); border-radius: 4px; }
    .offline-badge { padding: 0 8px; font-size: 11px; line-height: 18px; color: var(--state-warning-text); border: 1px solid var(--state-warning-text); border-radius: 4px; }
  `,
})
export class StatusLine {
  protected readonly i18n = inject(I18nService);
  protected readonly site = inject(SiteService);
  protected readonly crop = inject(CropService);
  protected readonly dollhouse = inject(DollhouseService);
  protected readonly instances = inject(InstanceService);
  readonly #settings = inject(SettingsService);
  /** 階の切り取りを効かせている間だけの添え書き(機能設計 §11.3)。 */
  protected readonly floorCutText = computed(() => {
    const h = this.dollhouse.effectiveCeiling();
    return h === null ? null : this.i18n.t('view.floorCut', { height: h.toFixed(1) });
  });
  protected readonly drawnText = computed(() =>
    this.i18n.t('view.drawn', { drawn: this.site.stats().drawn.toLocaleString(), budget: this.#settings.settings().pointBudget.toLocaleString() }),
  );
}
