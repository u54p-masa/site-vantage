// 部材の当てはめの区画の末尾の「設定」(機能設計 §17.13・§19.12・§21.11、詳細設計 §22.9)。既定の厚みとオブジェクト化の条件。変えた時点で保存する。
// 2026-11-05 に「表示の設定」の区画(settings-panel.ts)から移した。範囲の誤りの testId はオブジェクト化の範囲の選択欄(bim-object-range)と分けた。
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { BIM_OBJECTS_DEFAULTS, BIM_OBJECTS_RANGES, type BimObjectConditionKey, objectConditionOk, objectConditionsPairOk } from '../../../shared/bim-object-api.ts';
import { I18nService } from '../../services/i18n.service.ts';
import { SettingsService } from '../../services/settings.service.ts';

/** 割合の項目と点の数の項目(他は長さ)。 */
const OBJECT_PERCENT: ReadonlySet<BimObjectConditionKey> = new Set(['explainPipeRatio', 'nameRatio']);
const OBJECT_COUNT: ReadonlySet<BimObjectConditionKey> = new Set(['minClusterPoints', 'contactPoints']);

@Component({
  selector: 'sv-bim-settings',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="body">
      <div class="sub" data-testid="bim-settings">{{ i18n.t('bim.settings.section') }}</div>
      <label class="field">
        <span class="name">{{ i18n.t('bim.settings.wallThickness') }}</span>
        <select data-testid="bim-wall-thickness" (change)="onThickness('wallThickness', $event)">
          @for (mm of thicknessesMm; track mm) {
            <option [value]="mm" [selected]="mm === wallMm()">{{ mm }} mm</option>
          }
        </select>
      </label>
      <label class="field">
        <span class="name">{{ i18n.t('bim.settings.slabThickness') }}</span>
        <select data-testid="bim-slab-thickness" (change)="onThickness('slabThickness', $event)">
          @for (mm of thicknessesMm; track mm) {
            <option [value]="mm" [selected]="mm === slabMm()">{{ mm }} mm</option>
          }
        </select>
      </label>
      <div class="sub" data-testid="bim-objects-settings">{{ i18n.t('bim.settings.objects') }}</div>
      @for (k of objectKeys; track k) {
        <label class="field">
          <span class="name">{{ i18n.t('bim.settings.object.' + k) }}</span>
          <input
            class="num"
            type="number"
            [attr.data-testid]="'bim-object-' + k"
            [attr.min]="objectShown(k, ranges[k].min)"
            [attr.max]="objectShown(k, ranges[k].max)"
            [attr.step]="objectShown(k, ranges[k].step)"
            [value]="objectShown(k, objectValue(k))"
            (change)="onObject(k, $any($event.target))"
          />
          <span class="unit">{{ objectUnit(k) }}</span>
        </label>
        @if (objectError() === k) {
          <div class="error" data-testid="bim-settings-range">{{ i18n.t('bim.settings.objectRange', { min: objectShown(k, ranges[k].min), max: objectShown(k, ranges[k].max), step: objectShown(k, ranges[k].step), unit: objectUnit(k) }) }}</div>
        }
      }
      @if (objectError() === 'pair') {
        <div class="error" data-testid="bim-settings-pair">{{ i18n.t('bim.settings.objectPair') }}</div>
      }
    </div>
  `,
  styles: `
    .body { padding: 8px; font-size: 12px; }
    .field { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }
    .name { flex: none; width: 90px; color: var(--muted); }
    select { flex: 1; min-width: 0; padding: 3px 6px; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--control-border); border-radius: 4px; }
    input { flex: 1; min-width: 0; accent-color: var(--accent); }
    .sub { margin: 12px 0 6px; font-weight: 600; }
    .error { flex: 1; color: var(--state-danger-text); }
    .num { width: 80px; padding: 2px 4px; text-align: right; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--control-border); border-radius: 4px; }
    .unit { color: var(--muted); }
  `,
})
export class BimSettings {
  protected readonly i18n = inject(I18nService);
  readonly #settings = inject(SettingsService);
  /** 部材の当てはめの既定の厚み(10〜1,000 mm の 10 mm 刻み。機能設計 §17.13)。 */
  protected readonly thicknessesMm = Array.from({ length: 100 }, (_, i) => (i + 1) * 10);
  protected readonly wallMm = computed(() => Math.round(this.#settings.settings().bim.wallThickness * 1000));
  protected readonly slabMm = computed(() => Math.round(this.#settings.settings().bim.slabThickness * 1000));

  /** オブジェクト化の条件(機能設計 §19.12。長さは cm、割合は %、点の数はそのまま出す)。 */
  protected readonly objectKeys = Object.keys(BIM_OBJECTS_DEFAULTS) as BimObjectConditionKey[];
  protected readonly ranges = BIM_OBJECTS_RANGES;
  protected readonly objectError = signal<BimObjectConditionKey | 'pair' | null>(null);

  protected objectValue(k: BimObjectConditionKey): number {
    return this.#settings.settings().bim.objects[k];
  }

  /** 表示の単位(長さは cm、割合は %、点はそのまま)。 */
  protected objectUnit(k: BimObjectConditionKey): string {
    return OBJECT_PERCENT.has(k) ? '%' : OBJECT_COUNT.has(k) ? this.i18n.t('bim.settings.pointsUnit') : 'cm';
  }

  protected objectShown(k: BimObjectConditionKey, v: number): number {
    return OBJECT_COUNT.has(k) ? v : Math.round(v * 100 * 1000) / 1000;
  }

  protected onObject(k: BimObjectConditionKey, input: HTMLInputElement): void {
    const shown = Number(input.value);
    const value = OBJECT_COUNT.has(k) ? shown : shown / 100;
    if (!objectConditionOk(k, value)) {
      this.objectError.set(k);
      input.value = String(this.objectShown(k, this.objectValue(k)));
      return;
    }
    const next = { ...this.#settings.settings().bim.objects, [k]: value };
    if (!objectConditionsPairOk(next)) {
      this.objectError.set('pair');
      input.value = String(this.objectShown(k, this.objectValue(k)));
      return;
    }
    this.objectError.set(null);
    void this.#settings.patch({ bim: { objects: { [k]: value } } });
  }

  protected onThickness(key: 'wallThickness' | 'slabThickness', e: Event): void {
    const mm = Number((e.target as HTMLSelectElement).value);
    void this.#settings.patch({ bim: { [key]: Math.round(mm) / 1000 } });
  }
}
