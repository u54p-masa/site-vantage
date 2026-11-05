// 右パネルの「表示」の区画(機能設計 §2.6・§21.11、詳細設計 §22.9)。点の上限・点の大きさ・背景色・ロケーションマーカーの遮蔽(詳細設計 §21.4.16)。変えた時点で表示に効かせて保存する。
// 2026-11-05 に「表示の設定」の区画(settings-panel.ts)から分けた。
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { BACKGROUND_PRESETS, DEFAULT_BACKGROUND, SETTINGS_LIMITS } from '../../shared/bridge-api.ts';
import { I18nService } from '../services/i18n.service.ts';
import { SettingsService } from '../services/settings.service.ts';

@Component({
  selector: 'sv-display-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="panel-head">{{ i18n.t('settings.displayTitle') }}</div>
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
        <span class="name">{{ i18n.t('settings.pointSizeMode') }}</span>
        <select data-testid="point-size-mode" (change)="onSizeMode($event)">
          <option value="attenuated" [selected]="sizeMode() === 'attenuated'">{{ i18n.t('settings.pointSizeAttenuated') }}</option>
          <option value="fixed" [selected]="sizeMode() === 'fixed'">{{ i18n.t('settings.pointSizeFixed') }}</option>
        </select>
      </label>
      <label class="field">
        <span class="name">{{ i18n.t('settings.pointSize') }}</span>
        @if (sizeMode() === 'fixed') {
          <input type="range" data-testid="point-size" [min]="limits.pointSize.min" [max]="limits.pointSize.max" step="1" [value]="size()" (input)="onSize($event)" />
          <span class="value" data-testid="point-size-value">{{ i18n.t('settings.pointSizeValue', { size: size() }) }}</span>
        } @else {
          <input type="range" data-testid="point-size" [min]="limits.attenuatedPointSize.min" [max]="limits.attenuatedPointSize.max" [step]="limits.attenuatedPointSize.step" [value]="attenuatedSize()" (input)="onAttenuatedSize($event)" />
          <span class="value" data-testid="point-size-value">{{ i18n.t('settings.attenuatedValue', { size: attenuatedSize().toFixed(2) }) }}</span>
        }
      </label>
      <div class="field">
        <span class="name">{{ i18n.t('settings.background') }}</span>
        <input type="color" data-testid="background-color" [value]="background()" (change)="onBackground($event)" />
        @for (p of presets; track p.color) {
          <button type="button" class="swatch" [attr.data-testid]="'background-preset-' + p.key" [class.on]="background() === p.color" [attr.aria-pressed]="background() === p.color" [style.background]="p.color" [title]="i18n.t('settings.backgroundPreset', { name: i18n.t(p.label) })" [attr.aria-label]="i18n.t('settings.backgroundPreset', { name: i18n.t(p.label) })" (click)="setBackground(p.color)"></button>
        }
        <button type="button" class="btn btn-sm" data-testid="background-reset" [disabled]="background() === defaultBackground" (click)="setBackground(defaultBackground)">{{ i18n.t('settings.backgroundReset') }}</button>
      </div>
      <label class="field check" [title]="i18n.t('settings.markerOcclusionTitle')">
        <input type="checkbox" data-testid="marker-occlusion" [checked]="occlusion()" (change)="onOcclusion($event)" />
        <span>{{ i18n.t('settings.markerOcclusion') }}</span>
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
    .value.wide { width: 64px; }
    input[type='color'] { width: 28px; height: 20px; padding: 0; border: 1px solid var(--border); background: none; cursor: pointer; }
    .swatch { flex: none; width: 18px; height: 18px; padding: 0; border: 1px solid var(--border); border-radius: 3px; cursor: pointer; }
    .field.check input { flex: none; }
    .swatch.on { outline: 2px solid var(--accent); outline-offset: 1px; }
  `,
})
export class DisplayPanel {
  protected readonly i18n = inject(I18nService);
  readonly #settings = inject(SettingsService);
  protected readonly limits = SETTINGS_LIMITS;
  protected readonly budget = computed(() => this.#settings.settings().pointBudget);
  protected readonly size = computed(() => this.#settings.settings().pointSize);
  protected readonly sizeMode = computed(() => this.#settings.settings().pointSizeMode);
  protected readonly attenuatedSize = computed(() => this.#settings.settings().attenuatedPointSize);
  protected readonly background = computed(() => this.#settings.settings().background);
  protected readonly defaultBackground = DEFAULT_BACKGROUND;
  protected readonly occlusion = computed(() => this.#settings.settings().markerOcclusion);
  /** 背景色のプリセット(詳細設計 §12.14)。 */
  protected readonly presets = BACKGROUND_PRESETS.map((color, i) => ({ color, key: (['black', 'dark', 'gray', 'white'] as const)[i]!, label: (['settings.backgroundBlack', 'settings.backgroundDark', 'settings.backgroundGray', 'settings.backgroundWhite'] as const)[i]! }));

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

  protected onSizeMode(e: Event): void {
    const v = (e.target as HTMLSelectElement).value;
    if (v === 'fixed' || v === 'attenuated') void this.#settings.patch({ pointSizeMode: v });
  }

  protected onAttenuatedSize(e: Event): void {
    void this.#settings.patch({ attenuatedPointSize: Math.round(Number((e.target as HTMLInputElement).value) * 100) / 100 });
  }

  protected onBackground(e: Event): void {
    this.setBackground((e.target as HTMLInputElement).value.toLowerCase());
  }

  protected onOcclusion(e: Event): void {
    void this.#settings.patch({ markerOcclusion: (e.target as HTMLInputElement).checked });
  }

  protected setBackground(color: string): void {
    if (color !== this.background()) void this.#settings.patch({ background: color });
  }
}
