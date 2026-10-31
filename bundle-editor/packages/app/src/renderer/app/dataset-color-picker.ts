// データセットの色を選ぶ枠(詳細設計 §4.37・§4.41・機能設計 §2.11.1)。共通の ColorSwatchPicker に既定の 10 色の見本の表を渡す包み。
// 見本で setColor、「その他の色…」は決まった change で setColor、「既定に戻す」で resetColor して閉じる。Esc と枠の外の押下は何も変えずに閉じる
// (押下は止めずに通す)。枠は見本の下に開く。開閉は開いた側(DatasetList)が持つ。
import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import { DatasetStyleService } from '../services/dataset-style.service.ts';
import { DEFAULT_DATASET_COLORS, colorOfDataset } from '../services/dataset-style.ts';
import { I18nService } from '../services/i18n.service.ts';
import { ColorSwatchPicker, type PickerSwatch } from './color-swatch-picker.ts';

/** データセットの色の見本の表(既定の 10 色。表示名は色の値)。 */
export const DATASET_SWATCHES: readonly PickerSwatch[] = DEFAULT_DATASET_COLORS.map((value) => ({ value, label: value }));

@Component({
  selector: 'be-dataset-color-picker',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ColorSwatchPicker],
  template: `
    <be-color-swatch-picker
      [swatches]="swatches"
      [current]="current()"
      [otherValue]="current()"
      [anchor]="anchor()"
      direction="down"
      testId="dataset-color"
      [otherLabel]="i18n.t('list.colorOther')"
      [resetLabel]="i18n.t('list.colorReset')"
      (picked)="pick($event)"
      (reset)="reset()"
      (closed)="closed.emit()"
    />
  `,
})
export class DatasetColorPicker {
  /** データセットの位置。 */
  readonly position = input.required<number>();
  /** 開いた色の見本(位置の基準)。 */
  readonly anchor = input.required<HTMLElement>();
  /** 閉じる(選んだ・既定に戻した・Esc・枠の外の押下)。 */
  readonly closed = output<void>();

  protected readonly i18n = inject(I18nService);
  readonly #style = inject(DatasetStyleService);
  protected readonly swatches = DATASET_SWATCHES;
  /** 今の色(印を付ける見本と「その他の色…」の初期値)。 */
  protected readonly current = computed(() => colorOfDataset(this.#style.colors(), this.position()));

  protected pick(color: string): void {
    this.#style.setColor(this.position(), color);
    this.closed.emit();
  }

  protected reset(): void {
    this.#style.resetColor(this.position());
    this.closed.emit();
  }
}
