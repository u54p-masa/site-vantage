// マスクのパノラマの処理の欄(方式のボタン・ぼかす/モザイクの強さ・べた塗りの色)。3D のマスクの属性の欄(mask-attributes.ts。詳細設計 §73.5.4)と、
// パノラマの 2D マスクの操作パネル(mask-pano-ops.ts。§73.22)が共有する。値と出す方式は入力で受け、変えた項目だけを patch で返す(書き先は持ち主が決める)。
// 方式の欄に何を出すかは methods で決める(3D は なし を含む 4 つ、パノラマのマスクは なし を除く 3 つ)。
import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import type { VolumePanorama, VolumePanoramaMethod } from '../../shared/be-core.ts';
import { I18nService } from '../services/i18n.service.ts';
import {
  MASK_FILL_AVERAGE,
  MASK_FILL_SECRET,
  MASK_PANORAMA_METHODS,
  MASK_STRENGTH_DEG_MIN,
  MASK_STRENGTH_DEG_STEP,
  MASK_SWATCH_NAMES,
  STRENGTH_DEG_MAX,
  clampStrengthDeg,
  maskColorInputValue,
  maskHasStrength,
  maskSwatches,
} from './mask-ui.ts';

/** 処理の欄(パノラマ・点群)の見た目。mask-attributes.ts の点群の欄も同じ値を使う。文字は 3D の属性の欄(.mask-attributes)と同じ 12 px(パノラマのマスクの操作パネルの 13 px の中でもそろえる)。 */
export const MASK_PROCESS_CSS = `
    .process { display: flex; flex-direction: column; gap: 4px; font-size: 12px; }
    .label { color: var(--muted); }
    .methods { display: flex; flex-wrap: wrap; }
    .method { padding: 2px 8px; font-size: 12px; color: var(--app-fg); background: var(--surface); border: 1px solid var(--border); border-radius: 0; cursor: pointer; }
    .method + .method { margin-left: -1px; }
    .method:first-child { border-radius: 3px 0 0 3px; }
    .method:last-child { border-radius: 0 3px 3px 0; }
    .method.active { color: #fff; background: var(--accent); border-color: var(--accent); }
    .method:focus-visible { box-shadow: inset 0 0 0 2px var(--accent); outline: none; }
    .strength { display: flex; align-items: center; gap: 6px; }
    .strength input { flex: 1; min-width: 60px; }
    .value { flex: none; min-width: 44px; text-align: right; font-variant-numeric: tabular-nums; }
    .swatches { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; }
    .swatch { width: 18px; height: 18px; padding: 0; border: 1px solid var(--border); border-radius: 3px; cursor: pointer; }
    .swatch.active { box-shadow: 0 0 0 2px var(--accent); }
    .swatch.average { background: repeating-linear-gradient(45deg, #d8d8d8 0 3px, #f4f4f4 3px 6px); }
    .swatch.secret { background: repeating-linear-gradient(0deg, #ffffff 0 4px, #d00000 4px 5px), #ffffff; }
    .other { width: 26px; height: 20px; padding: 0; border: 1px solid var(--border); background: none; cursor: pointer; }
`;

@Component({
  selector: 'sv-mask-panorama-process',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <!-- パノラマの処理 -->
    <div class="process" data-testid="mask-attr-panorama">
      <span class="label">{{ i18n.t('mask.attr.panorama') }}</span>
      <span class="methods" role="group" [attr.aria-label]="i18n.t('mask.attr.panorama')">
        @for (m of methods(); track m) {
          <button type="button" class="method" [attr.data-testid]="'mask-attr-panorama-' + m" [class.active]="value().method === m" [attr.aria-pressed]="value().method === m" (click)="setPanoramaMethod(m)">{{ i18n.t('mask.method.' + m) }}</button>
        }
      </span>
      @if (panoramaStrengthShown()) {
        <label class="strength">
          <span>{{ i18n.t('mask.attr.strength') }}</span>
          <input type="range" data-testid="mask-attr-panorama-strength" [min]="degMin" [max]="degMax" [step]="degStep" [value]="value().strengthDeg" (input)="setPanoramaStrength(numberOf($event))" />
          <span class="value" data-testid="mask-attr-panorama-strength-value">{{ i18n.t('mask.attr.deg', { value: degText(value().strengthDeg) }) }}</span>
        </label>
      }
      @if (panoramaColorShown()) {
        <div class="swatches" role="group" data-testid="mask-attr-panorama-colors" [attr.aria-label]="i18n.t('mask.attr.color')">
          @for (c of panoramaSwatches; track c) {
            <button type="button" class="swatch" [attr.data-testid]="'mask-attr-panorama-color-' + swatchName(c)" [class.average]="c === average" [class.secret]="c === secret" [class.active]="value().fillColor === c" [attr.aria-pressed]="value().fillColor === c" [style.background]="swatchBackground(c)" [title]="swatchLabel(c)" [attr.aria-label]="swatchLabel(c)" (click)="setPanoramaColor(c)"></button>
          }
          <input type="color" class="other" data-testid="mask-attr-panorama-color-other" [title]="i18n.t('mask.fill.other')" [attr.aria-label]="i18n.t('mask.fill.other')" [value]="colorInput(value().fillColor)" (change)="setPanoramaColor(textOf($event))" />
        </div>
      }
    </div>
  `,
  styles: [':host { display: contents; }', MASK_PROCESS_CSS],
})
export class MaskPanoramaProcess {
  protected readonly i18n = inject(I18nService);
  /** 今の値。 */
  readonly value = input.required<VolumePanorama>();
  /** 方式の欄に出す方式(並びのまま)。 */
  readonly methods = input<readonly VolumePanoramaMethod[]>(MASK_PANORAMA_METHODS);
  /** 変えた項目(パノラマのマスクは なし を出さないので method は none にならない)。 */
  readonly patch = output<Partial<VolumePanorama>>();
  protected readonly panoramaSwatches = maskSwatches('panorama');
  protected readonly average = MASK_FILL_AVERAGE;
  protected readonly secret = MASK_FILL_SECRET;
  protected readonly degMin = MASK_STRENGTH_DEG_MIN;
  protected readonly degMax = STRENGTH_DEG_MAX;
  protected readonly degStep = MASK_STRENGTH_DEG_STEP;
  /** 強さはぼかす・モザイク、色はべた塗りのときだけ(なしはどちらも出さない)。 */
  protected readonly panoramaStrengthShown = computed(() => maskHasStrength(this.value().method));
  protected readonly panoramaColorShown = computed(() => this.value().method === 'fill');

  protected setPanoramaMethod(method: VolumePanoramaMethod): void {
    this.patch.emit({ method });
  }

  protected setPanoramaStrength(value: number): void {
    this.patch.emit({ strengthDeg: clampStrengthDeg(value) });
  }

  protected setPanoramaColor(fillColor: string): void {
    this.patch.emit({ fillColor });
  }

  protected numberOf(e: Event): number {
    return Number((e.target as HTMLInputElement).value);
  }

  protected textOf(e: Event): string {
    return (e.target as HTMLInputElement).value;
  }

  /** 度の値の表示(0.1 刻みなので小数 1 桁。値は core の既定で埋めてあるので undefined は来ない)。 */
  protected degText(value: number | undefined): string {
    return (value ?? clampStrengthDeg(Number.NaN)).toFixed(1);
  }

  protected swatchName(color: string): string {
    return MASK_SWATCH_NAMES[color] ?? color;
  }

  protected swatchLabel(color: string): string {
    return this.i18n.t(`mask.fill.swatch.${this.swatchName(color)}`);
  }

  /** 見本の背景(平均の色と模様は class の背景)。 */
  protected swatchBackground(color: string): string | null {
    return color === MASK_FILL_AVERAGE || color === MASK_FILL_SECRET ? null : color;
  }

  protected colorInput(fillColor: string | undefined): string {
    return maskColorInputValue(fillColor ?? '');
  }
}
