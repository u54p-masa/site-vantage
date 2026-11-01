// 強さの入力の共通の部品 be-strength-input(詳細設計 §4.49.2・機能設計 §2.21.1・§2.23・§2.26)。
// ぼかす・モザイクの強さを、スライダーと数値の入力の組で受ける。パノラマの強さ(度。0.1〜5.0・0.1 刻み)と点群の強さ(cm。1〜30・1 刻み)の
// どちらにも使い、点群の品質の値(詳細設計 §4.63)にも使う(属性の欄 mask-attributes.ts・道具の行 pano-blur-settings.ts と点群表示の道具の行・書き出しのダイアログ export-dialog.ts)。
// 確定の仕方: スライダーは離した時点(ドラッグの間は数値の表示だけを追従させる)、数値の入力は Enter かフォーカスを外したとき。
// 入力の文字列を parse(blur-settings.ts の parseStrengthDeg・parseStrengthCm)に通し、null(範囲の外・数でない)は確定せずに表示を value へ戻す。
// 値は持たず、確定した値を committed で親へ渡す(書き込み先と履歴の扱いは親が決める)。
import { ChangeDetectionStrategy, Component, input, output, signal } from '@angular/core';

@Component({
  selector: 'be-strength-input',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (slider()) {
      <input
        class="range"
        type="range"
        [attr.data-testid]="testId() + '-range'"
        [style.width.px]="sliderWidth()"
        [min]="min()"
        [max]="max()"
        [step]="step()"
        [disabled]="disabled()"
        [value]="draft() ?? value()"
        (input)="draft.set($any($event.target).value)"
        (change)="commit($any($event.target))"
      />
    }
    <input
      class="number"
      type="number"
      [attr.data-testid]="testId() + '-input'"
      [min]="min()"
      [max]="max()"
      [step]="step()"
      [disabled]="disabled()"
      [value]="draft() ?? value()"
      (keydown.enter)="$any($event.target).blur()"
      (blur)="commit($any($event.target))"
    />{{ unit() }}
  `,
  styles: `
    :host { display: inline-flex; gap: 6px; align-items: center; }
    .number { width: 4em; }
  `,
})
export class StrengthInput {
  /** 今の値(確定済みの値。ドラッグの間の表示は draft)。 */
  readonly value = input.required<number>();
  readonly min = input.required<number>();
  readonly max = input.required<number>();
  readonly step = input.required<number>();
  /** 単位の表記(「°」か「 cm」)。 */
  readonly unit = input<string>('');
  /** 入力の文字列 → 確定値か拒否(null)。 */
  readonly parse = input.required<(text: string) => number | null>();
  readonly disabled = input<boolean>(false);
  /** スライダーを出すか(幅が足りないときは隠して数値の入力だけを残す)。 */
  readonly slider = input<boolean>(true);
  readonly sliderWidth = input<number>(100);
  /** data-testid の接頭辞(`<testId>-range`・`<testId>-input`)。 */
  readonly testId = input<string>('strength');
  /** 確定した値(value と同じ値でも渡す。書くかは親が決める)。 */
  readonly committed = output<number>();
  /** スライダーのドラッグの間の表示の値(離した時点で消す)。 */
  readonly draft = signal<string | null>(null);

  /** 確定(スライダーを離した・数値の Enter と blur)。拒否なら渡さずに表示を value へ戻す。 */
  commit(target: HTMLInputElement): void {
    this.draft.set(null);
    const parsed = this.parse()(target.value);
    if (parsed !== null) this.committed.emit(parsed);
    target.value = String(parsed ?? this.value());
  }
}
