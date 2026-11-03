// 表示の設定(機能設計 §2.6・§9.3)。変えた時点で表示に効かせて保存する。クロップの入切と箱のリセットもここに置く。
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { SETTINGS_LIMITS } from '../../shared/bridge-api.ts';
import { CropService } from '../services/crop.service.ts';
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
      <label class="field">
        <span class="name">{{ i18n.t('settings.crop') }}</span>
        <span class="switch">
          <input type="checkbox" role="switch" data-testid="crop-toggle" [title]="i18n.t('settings.cropTitle')" [attr.aria-label]="i18n.t('settings.cropTitle')" [checked]="crop.active()" [disabled]="!crop.canToggle()" (change)="onCrop($event)" />
          <span class="track" aria-hidden="true"></span>
        </span>
      </label>
      <div class="field">
        <span class="name"></span>
        <button type="button" class="btn btn-sm" data-testid="crop-reset" [title]="i18n.t('settings.cropResetTitle')" [attr.aria-label]="i18n.t('settings.cropResetTitle')" [disabled]="!crop.canReset()" (click)="crop.reset()">{{ i18n.t('settings.cropReset') }}</button>
      </div>
    </div>
  `,
  styles: `
    .body { padding: 8px; font-size: 12px; }
    .field { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }
    .name { flex: none; width: 90px; color: var(--muted); }
    select { flex: 1; min-width: 0; padding: 3px 6px; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--control-border); border-radius: 4px; }
    input { flex: 1; min-width: 0; accent-color: var(--accent); }
    .value { flex: none; width: 36px; text-align: right; }
    .switch { position: relative; flex: none; width: 34px; height: 18px; }
    .switch input { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: pointer; }
    .switch input:disabled { cursor: default; }
    .track { position: absolute; inset: 0; pointer-events: none; background: var(--control-border); border-radius: 9px; transition: background-color 0.15s; }
    .track::after { content: ''; position: absolute; top: 2px; left: 2px; width: 14px; height: 14px; background: var(--on-emphasis); border-radius: 50%; transition: transform 0.15s; }
    .switch input:checked + .track { background: var(--accent); }
    .switch input:checked + .track::after { transform: translateX(16px); }
    .switch input:disabled + .track { opacity: 0.5; }
    .switch input:focus-visible + .track { box-shadow: 0 0 0 2px var(--accent); }
  `,
})
export class SettingsPanel {
  protected readonly i18n = inject(I18nService);
  readonly #settings = inject(SettingsService);
  protected readonly crop = inject(CropService);
  protected readonly limits = SETTINGS_LIMITS;
  protected readonly budget = computed(() => this.#settings.settings().pointBudget);
  protected readonly size = computed(() => this.#settings.settings().pointSize);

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

  protected onCrop(e: Event): void {
    const input = e.target as HTMLInputElement;
    this.crop.setEnabled(input.checked);
    // 入れられなかったとき(サイトの箱が無い)はスイッチを状態へ戻す。
    input.checked = this.crop.active();
  }
}
