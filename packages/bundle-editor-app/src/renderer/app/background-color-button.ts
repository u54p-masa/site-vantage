// 背景色の見本のボタンと色を選ぶ枠(機能設計 §2.13.4・詳細設計 §4.69)。点群表示の右下の欄と 2D 地図の隅で共有する。値は入力で受け、選んだ色を出すだけ。
import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, input, output } from '@angular/core';
import { backgroundSwatches } from '../services/view-background.ts';
import { I18nService } from '../services/i18n.service.ts';
import { closeColorPicker, ColorSwatchPicker, colorPickerOpen, openColorPicker } from './color-swatch-picker.ts';

@Component({
  selector: 'be-background-color-button',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ColorSwatchPicker],
  template: `
    <button #anchor type="button" class="chip" [attr.data-testid]="testId()" [attr.data-color]="color()" [title]="i18n.t('background.label')" [attr.aria-label]="i18n.t('background.label')" [style.background]="color()" (click)="toggle()"></button>
    @if (open()) {
      <be-color-swatch-picker
        [testId]="testId()"
        direction="up"
        [anchor]="anchor"
        [swatches]="swatches()"
        [current]="color()"
        [otherValue]="color()"
        [otherLabel]="i18n.t('background.other')"
        [resetLabel]="i18n.t('background.reset')"
        (picked)="choose($event)"
        (reset)="choose(null)"
        (closed)="close()"
      />
    }
  `,
  styles: `
    :host { display: inline-flex; }
    .chip { width: 22px; height: 16px; padding: 0; border: 1px solid var(--line); border-radius: 2px; }
  `,
})
export class BackgroundColorButton {
  protected readonly i18n = inject(I18nService);
  /** ボタンの data-testid と枠の頭(cloud-background・map-background)。 */
  readonly testId = input.required<string>();
  /** 今の色。 */
  readonly color = input.required<string>();
  /** この表示の既定の色(見本の先頭)。 */
  readonly defaultColor = input.required<string>();
  /** 選んだ色(null は既定に戻す)。 */
  readonly changed = output<string | null>();

  protected readonly open = computed(() => colorPickerOpen(this));
  protected readonly swatches = computed(() => backgroundSwatches(this.defaultColor(), (k) => this.i18n.t(k)));

  constructor() {
    inject(DestroyRef).onDestroy(() => closeColorPicker(this));
  }

  protected toggle(): void {
    if (colorPickerOpen(this)) closeColorPicker(this);
    else openColorPicker(this);
  }

  protected close(): void {
    closeColorPicker(this);
  }

  /** 見本・その他の色・既定に戻すで選んだ。選んだら閉じる。 */
  protected choose(color: string | null): void {
    this.changed.emit(color);
    closeColorPicker(this);
  }
}
