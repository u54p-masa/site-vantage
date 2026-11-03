// 表示の設定(機能設計 §2.6)。変えた時点で表示に効かせて保存する。
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { SETTINGS_LIMITS } from '../../shared/bridge-api.ts';
import { I18nService } from '../services/i18n.service.ts';
import { SettingsService } from '../services/settings.service.ts';

@Component({
  selector: 'sv-settings-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="panel-head">{{ i18n.t('settings.title') }}</div>
    <div class="body">
      <label class="field">
        <span class="name">{{ i18n.t('settings.budget') }}</span>
        <select data-testid="point-budget" (change)="onBudget($event)">
          @for (b of limits.pointBudget.options; track b) {
            <option [value]="b" [selected]="b === budget()">{{ budgetLabel(b) }}</option>
          }
        </select>
      </label>
      <label class="field">
        <span class="name">{{ i18n.t('settings.pointSize') }}</span>
        <input type="range" data-testid="point-size" [min]="limits.pointSize.min" [max]="limits.pointSize.max" step="1" [value]="size()" (input)="onSize($event)" />
        <span class="value" data-testid="point-size-value">{{ i18n.t('settings.pointSizeValue', { size: size() }) }}</span>
      </label>
      <label class="field check">
        <input type="checkbox" data-testid="show-pois" [checked]="showPois()" (change)="onShowPois($event)" />
        <span>{{ i18n.t('settings.showPois') }}</span>
      </label>
    </div>
  `,
  styles: `
    .body { padding: 8px; font-size: 12px; }
    .field { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }
    .name { flex: none; width: 90px; color: var(--muted); }
    select { flex: 1; min-width: 0; padding: 3px 6px; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--control-border); border-radius: 4px; }
    input { flex: 1; min-width: 0; accent-color: var(--accent); }
    .value { flex: none; width: 36px; text-align: right; }
    .check { gap: 6px; cursor: pointer; }
    .check input { flex: none; margin: 0; }
  `,
})
export class SettingsPanel {
  protected readonly i18n = inject(I18nService);
  readonly #settings = inject(SettingsService);
  protected readonly limits = SETTINGS_LIMITS;
  protected readonly budget = computed(() => this.#settings.settings().pointBudget);
  protected readonly size = computed(() => this.#settings.settings().pointSize);
  protected readonly showPois = computed(() => this.#settings.settings().showPois);

  protected budgetLabel(points: number): string {
    if (this.i18n.language() === 'en') return this.i18n.t('settings.budgetMillion', { count: points / 1_000_000 });
    return points >= 100_000_000 ? this.i18n.t('settings.budgetOku', { count: points / 100_000_000 }) : this.i18n.t('settings.budgetMillion', { count: (points / 10_000).toLocaleString('ja') });
  }

  protected onBudget(e: Event): void {
    void this.#settings.patch({ pointBudget: Number((e.target as HTMLSelectElement).value) });
  }

  protected onSize(e: Event): void {
    void this.#settings.patch({ pointSize: Number((e.target as HTMLInputElement).value) });
  }

  protected onShowPois(e: Event): void {
    void this.#settings.patch({ showPois: (e.target as HTMLInputElement).checked });
  }
}
