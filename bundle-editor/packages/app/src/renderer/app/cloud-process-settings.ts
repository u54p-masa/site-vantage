// 点群表示の道具の行の、選択中のボリュームの点群への処理(詳細設計 §4.54・機能設計 §2.21.2)。「点群のプレビュー」の右に置き、方式(4 つのボタンの切り替え)・
// 強さ(be-strength-input のスライダーと cm の数値)・べた塗りの色(見本と値)を出す。値は選択中のボリュームの pointCloud そのもので、属性の欄(mask-attributes.ts)
// と同じく EditStore.setAttrs で書く(1 操作として履歴に入る)。選択中のボリュームが無いときは何も出さない。
import { afterNextRender, ChangeDetectionStrategy, Component, computed, DestroyRef, ElementRef, inject, signal } from '@angular/core';
import { EXPORT_DEFAULTS, resolveVolumePointCloud, STRENGTH_CM_MAX, STRENGTH_CM_MIN, type CloudProcess, type Volume } from '@bundle-editor/core/geometry';
import { colorInputValue, fillColorText, fillPickerSwatches, parseStrengthCm, settingsEditable, sliderVisible } from '../edit/blur-settings.ts';
import { findMask, type PointCloudPatch } from '../edit/mask-ops.ts';
import { EditStore } from '../services/edit-store.service.ts';
import { I18nService } from '../services/i18n.service.ts';
import { closeColorPicker, ColorSwatchPicker, colorPickerOpen, openColorPicker } from './color-swatch-picker.ts';
import { StrengthInput } from './strength-input.ts';

/** 方式の並び(機能設計 §2.21.2)。 */
export const CLOUD_PROCESS_METHODS: readonly CloudProcess[] = ['cut', 'blur', 'mosaic', 'fill'];

@Component({
  selector: 'be-cloud-process-settings',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ColorSwatchPicker, StrengthInput],
  template: `
    @if (target(); as t) {
      <span class="methods" role="group" [attr.title]="i18n.t('edit.cloudProcessHint')">
        @for (m of methods; track m) {
          <button [attr.data-testid]="'cloud-process-' + m" [class.active]="t.process.method === m" [attr.aria-pressed]="t.process.method === m" [disabled]="ro()" (click)="write(t.volume, { method: m })">
            {{ i18n.t('maskList.pointCloud.' + m) }}
          </button>
        }
      </span>
      @if (t.process.method === 'blur' || t.process.method === 'mosaic') {
        <be-strength-input
          testId="cloud-process-strength"
          unit="cm"
          [value]="t.process.strengthCm"
          [min]="cmMin"
          [max]="cmMax"
          [step]="1"
          [parse]="parseCm"
          [slider]="wide()"
          [sliderWidth]="100"
          [disabled]="ro()"
          (committed)="write(t.volume, { strengthCm: $event })"
        />
      } @else if (t.process.method === 'fill') {
        <button #fillAnchor class="fill" data-testid="cloud-process-fill-color" [disabled]="ro()" [title]="i18n.t('edit.fillColorHint')" (click)="togglePicker()">
          <span class="chip" [class.average]="t.process.fillColor === 'average'" [style.background]="t.process.fillColor === 'average' ? null : t.process.fillColor"></span>
          {{ fillText(t.process.fillColor) }}
        </button>
        @if (pickerOpen()) {
          <be-color-swatch-picker
            testId="cloud-process-fill"
            direction="up"
            [anchor]="fillAnchor"
            [swatches]="swatches()"
            [current]="t.process.fillColor"
            [otherValue]="otherValue(t.process.fillColor)"
            [otherLabel]="i18n.t('edit.fillOther')"
            [resetLabel]="i18n.t('edit.fillReset')"
            [averageMark]="i18n.t('edit.fillAverageMark')"
            (picked)="pick(t.volume, $event)"
            (reset)="pick(t.volume, null)"
            (closed)="closePicker()"
          />
        }
      }
    }
  `,
  styles: `
    :host { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
    button { white-space: nowrap; }
    .methods { display: flex; }
    .methods button { border-radius: 0; }
    .methods button:first-child { border-radius: 3px 0 0 3px; }
    .methods button:last-child { border-radius: 0 3px 3px 0; }
    .methods button.active { background: var(--accent); color: #fff; }
    .fill { display: flex; gap: 6px; align-items: center; }
    .chip { display: inline-block; width: 16px; height: 16px; border: 1px solid var(--line); }
    .chip.average { background: repeating-linear-gradient(45deg, #d8d8d8 0 3px, #f4f4f4 3px 6px); }
  `,
})
export class CloudProcessSettings {
  protected readonly i18n = inject(I18nService);
  readonly #edit = inject(EditStore);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  protected readonly methods = CLOUD_PROCESS_METHODS;
  protected readonly cmMin = STRENGTH_CM_MIN;
  protected readonly cmMax = STRENGTH_CM_MAX;
  protected readonly parseCm = parseStrengthCm;
  protected readonly ro = computed(() => !settingsEditable(this.#edit.readOnly()));
  /** 選択中のボリュームと、その点群への処理(既定値で埋めた値)。ボリュームでなければ null。 */
  protected readonly target = computed(() => {
    const value = this.#edit.value();
    const sel = this.#edit.selection();
    const found = value === null || sel === null ? null : findMask(value, sel.id);
    return found?.kind === 'volume' ? { volume: found.mask, process: resolveVolumePointCloud(found.mask.pointCloud) } : null;
  });
  /** ビューの幅が足りないときはスライダーを隠す(パノラマ表示の道具の行と同じしきい値)。 */
  protected readonly wide = signal(true);
  protected readonly swatches = computed(() => fillPickerSwatches((k) => this.i18n.t(k)));
  protected readonly pickerOpen = computed(() => colorPickerOpen(this));
  #observer: ResizeObserver | null = null;

  constructor() {
    afterNextRender(() => {
      const view = this.#host.nativeElement.closest('be-viewport') ?? this.#host.nativeElement.parentElement;
      if (view === null || typeof ResizeObserver === 'undefined') return;
      this.#observer = new ResizeObserver(() => this.wide.set(sliderVisible((view as HTMLElement).clientWidth)));
      this.#observer.observe(view);
    });
    inject(DestroyRef).onDestroy(() => {
      this.#observer?.disconnect();
      closeColorPicker(this);
    });
  }

  /** 選択中のボリュームの点群への処理を変える(1 操作として履歴に入る。書き出し中・変わらないときは何もしない)。 */
  protected write(volume: Volume, patch: PointCloudPatch): void {
    if (this.ro()) return;
    this.#edit.setAttrs(volume.id, { pointCloud: patch });
  }

  protected fillText(fillColor: string): string {
    return fillColorText(fillColor, (k) => this.i18n.t(k));
  }

  protected otherValue(fillColor: string): string {
    return colorInputValue(fillColor);
  }

  protected togglePicker(): void {
    if (colorPickerOpen(this)) closeColorPicker(this);
    else openColorPicker(this);
  }

  protected closePicker(): void {
    closeColorPicker(this);
  }

  /** 見本・その他の色で選んだ(null は既定に戻す = #808080)。選んだら閉じる。 */
  protected pick(volume: Volume, color: string | null): void {
    this.write(volume, { fillColor: color ?? EXPORT_DEFAULTS.pointCloud.fillColor });
    closeColorPicker(this);
  }
}
