// データセットの節(機能設計 §2.4.4・§2.10)。bundle の解凍中は行に「解凍中 42%」を出し、開けなかった理由は入口の種類で文言を分ける(詳細設計 §72.7.3・§72.7.5)。点の色がデータセットの色の間は行に色の見本を出す(機能設計 §47.2)。
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { datasetColorOf } from '../../shared/cloud-display.ts';
import { extractPercent, openFailureText } from '../services/bundle-entry.ts';
import { I18nService } from '../services/i18n.service.ts';
import { SettingsService } from '../services/settings.service.ts';
import { NoticeService } from '../services/notice.service.ts';
import { NOTICE_DATASETS, SiteService } from '../services/site.service.ts';

@Component({
  selector: 'sv-dataset-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="panel-head">{{ i18n.t('datasets.title', { shown: site.shownCount(), total: site.datasets().length }) }}</div>
    @if (failure(); as f) {
      <div class="notice-box" data-testid="datasets-error">
        {{ i18n.t(f.key, { reason: i18n.t(f.reasonKey, f.params) }) }}
        <button type="button" class="btn" data-testid="datasets-retry" (click)="site.retryDatasets()">{{ i18n.t('notice.retry') }}</button>
      </div>
    }
    <ul class="rows" data-testid="dataset-list">
      @for (d of site.datasets(); track d.id; let i = $index) {
        <li class="row" data-testid="dataset-row" [class.unavailable]="d.state === 'unavailable'" [class.failed]="d.state === 'failed'">
          @if (d.state === 'unavailable') {
            <span class="dash" aria-hidden="true">−</span>
            <span class="label" data-testid="dataset-unavailable">{{ d.label }} — {{ i18n.t(d.reason === null ? 'datasets.unavailable' : 'datasets.reason.' + d.reason) }}</span>
          } @else if (d.state === 'failed') {
            <span aria-hidden="true">⚠</span>
            <span class="label" [title]="i18n.t('errors.' + (d.error ?? 'invalid'))">{{ d.label }} — {{ i18n.t('datasets.failedRow') }}</span>
            <button type="button" class="btn btn-sm" data-testid="dataset-retry" (click)="site.retryDataset(d.id)">{{ i18n.t('notice.retry') }}</button>
          } @else {
            <label class="check">
              <input type="checkbox" data-testid="dataset-toggle" [checked]="d.visible" (change)="toggle(d.id, $event)" />
              @if (datasetColors()) {
                <span class="swatch" data-testid="dataset-color" [style.background]="colorOf(i)" [title]="i18n.t('datasets.colorTitle')"></span>
              }
              <span class="label">{{ d.label }}</span>
            </label>
            @if (d.state === 'preparing' && d.extract) {
              <span class="progress" data-testid="dataset-extracting">{{ i18n.t('bundle.extracting', { percent: percentOf(d.extract) }) }}</span>
            } @else if (d.state === 'preparing') {
              <span class="progress">{{ i18n.t('datasets.preparing') }}</span>
            }
          }
        </li>
      }
    </ul>
    @if (status(); as text) {
      <p class="status-text" data-testid="datasets-status">{{ text }}</p>
    }
  `,
  styles: `
    .rows { flex: 1; min-height: 0; overflow-y: auto; list-style: none; margin: 0; padding: 0; }
    .row { display: flex; align-items: center; gap: 6px; padding: 4px 8px; font-size: 13px; }
    .row:hover { background: var(--hover-bg); }
    .check { flex: 1; min-width: 0; display: flex; align-items: center; gap: 6px; cursor: pointer; }
    input { flex: none; margin: 0; }
    .label { flex: 1; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
    .unavailable { color: var(--faint); }
    .failed { color: var(--state-danger-text); }
    .swatch { flex: none; width: 10px; height: 10px; border: 1px solid var(--border); border-radius: 2px; }
    .progress { flex: none; font-size: 11px; color: var(--faint); }
  `,
})
export class DatasetList {
  protected readonly i18n = inject(I18nService);
  protected readonly site = inject(SiteService);
  readonly #notices = inject(NoticeService);
  readonly #settings = inject(SettingsService);
  /** 点の色がデータセットの色か。 */
  protected readonly datasetColors = computed(() => this.#settings.settings().pointColorMode === 'dataset');
  protected readonly failure = computed(() => {
    const n = this.#notices.of(NOTICE_DATASETS);
    return n === null ? null : openFailureText(n, this.site.isBundle());
  });
  protected readonly status = computed(() => {
    if (this.site.datasetsState() === 'loading') return this.i18n.t('datasets.loading');
    if (this.site.selectedSite() === null) return this.i18n.t('datasets.none');
    return this.site.datasetsState() === 'ready' && this.site.datasets().length === 0 ? this.i18n.t('datasets.empty') : null;
  });

  protected percentOf(p: { readonly done: number; readonly total: number }): number {
    return extractPercent(p);
  }

  protected colorOf(position: number): string {
    return datasetColorOf(position);
  }

  protected toggle(id: number, e: Event): void {
    this.site.setVisible(id, (e.target as HTMLInputElement).checked);
  }
}
