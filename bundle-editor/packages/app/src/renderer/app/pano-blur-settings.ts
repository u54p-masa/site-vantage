// 道具の行のぼかしの設定(詳細設計 §4.41・§2.19・機能設計 §2.21.1)。パノラマ表示の「ぼかしのプレビュー」の右に置き、
// 方式(3 つのボタンの切り替え)・強さ(be-strength-input のスライダーと度の数値)・べた塗りの色(見本と値)を出す。値は export.panorama
// そのもの(2D マスクの処理と、新しく置くボリュームのパノラマへの処理の既定)で、確定した時点で blur-settings.ts の writeBlurSettings を
// 通して ProjectStore.setValue に書く(履歴の外。プレビューは値の変化で作り直る)。置いたボリュームの処理は変わらない。
import { afterNextRender, ChangeDetectionStrategy, Component, computed, DestroyRef, ElementRef, inject, signal } from '@angular/core';
import { resolveExportSettings, STRENGTH_DEG_MAX, type PanoramaMethod } from '@bundle-editor/core/geometry';
import {
  colorInputValue,
  fillColorText,
  fillPickerSwatches,
  parseStrengthDeg,
  settingsEditable,
  sliderVisible,
  STRENGTH_DEG_MIN,
  STRENGTH_DEG_STEP,
  writeBlurSettings,
  type BlurSettingsPatch,
} from '../edit/blur-settings.ts';
import type { ProjectValue } from '../edit/mask-ops.ts';
import { EditStore } from '../services/edit-store.service.ts';
import { I18nService } from '../services/i18n.service.ts';
import { ProjectStore } from '../services/project-store.service.ts';
import { closeColorPicker, ColorSwatchPicker, colorPickerOpen, openColorPicker } from './color-swatch-picker.ts';
import { StrengthInput } from './strength-input.ts';

const METHODS: readonly PanoramaMethod[] = ['gaussian', 'mosaic', 'fill'];

@Component({
  selector: 'be-pano-blur-settings',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ColorSwatchPicker, StrengthInput],
  host: { '[attr.title]': 'i18n.t("edit.blurSettingsHint")' },
  template: `
    <span class="methods" role="group">
      @for (m of methods; track m) {
        <button [attr.data-testid]="'blur-method-' + m" [class.active]="settings().method === m" [attr.aria-pressed]="settings().method === m" [disabled]="ro()" (click)="write({ method: m })">
          {{ i18n.t('export.' + m) }}
        </button>
      }
    </span>
    @if (settings().method === 'fill') {
      <button #fillAnchor class="fill" data-testid="blur-fill-color" [disabled]="ro()" [title]="i18n.t('edit.fillColorHint')" (click)="togglePicker(fillAnchor)">
        <span class="chip" [class.average]="settings().fillColor === 'average'" [style.background]="settings().fillColor === 'average' ? null : settings().fillColor"></span>
        {{ fillText() }}
      </button>
      @if (pickerOpen()) {
        <be-color-swatch-picker
          testId="fill-color"
          direction="up"
          [anchor]="fillAnchor"
          [swatches]="swatches()"
          [current]="settings().fillColor"
          [otherValue]="otherValue()"
          [otherLabel]="i18n.t('edit.fillOther')"
          [resetLabel]="i18n.t('edit.fillReset')"
          [averageMark]="i18n.t('edit.fillAverageMark')"
          (picked)="pick($event)"
          (reset)="pick(null)"
          (closed)="closePicker()"
        />
      }
    } @else {
      <be-strength-input
        testId="blur-strength"
        unit="°"
        [value]="strength()"
        [min]="min"
        [max]="max"
        [step]="step"
        [parse]="parse"
        [slider]="wide()"
        [sliderWidth]="120"
        [disabled]="ro()"
        (committed)="write({ strengthDeg: $event })"
      />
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
export class PanoBlurSettings {
  protected readonly i18n = inject(I18nService);
  readonly #edit = inject(EditStore);
  readonly #project = inject(ProjectStore);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  protected readonly methods = METHODS;
  protected readonly min = STRENGTH_DEG_MIN;
  protected readonly max = STRENGTH_DEG_MAX;
  protected readonly step = STRENGTH_DEG_STEP;
  protected readonly parse = parseStrengthDeg;
  protected readonly ro = computed(() => !settingsEditable(this.#edit.readOnly()));
  readonly #export = computed(() => (this.#project.value() as ProjectValue | null)?.export ?? {});
  protected readonly settings = computed(() => resolveExportSettings(this.#export()).panorama);
  protected readonly strength = computed(() => this.settings().strengthDeg ?? 0);
  /** ビューの幅が足りないときはスライダーを隠す。 */
  protected readonly wide = signal(true);
  protected readonly swatches = computed(() => fillPickerSwatches((k) => this.i18n.t(k)));
  protected readonly fillText = computed(() => fillColorText(this.settings().fillColor, (k) => this.i18n.t(k)));
  protected readonly otherValue = computed(() => colorInputValue(this.settings().fillColor));
  protected readonly pickerOpen = computed(() => colorPickerOpen(this));

  constructor() {
    // 親のビューの要素の幅を見る(CSS のコンテナクエリにしないのは、ビューの要素にコンテナの指定を足すと renderer/view の配置に触れるため)。
    afterNextRender(() => {
      const view = this.#host.nativeElement.closest('be-viewport') ?? this.#host.nativeElement.parentElement;
      if (view !== null) this.observeView(view as HTMLElement);
    });
    inject(DestroyRef).onDestroy(() => {
      this.#observer?.disconnect();
      closeColorPicker(this);
    });
  }

  #observer: ResizeObserver | null = null;

  /** 親のビューの要素の幅を見て、しきい値を下回ればスライダーを隠す。 */
  observeView(view: HTMLElement): void {
    if (typeof ResizeObserver === 'undefined') return;
    this.#observer?.disconnect();
    this.#observer = new ResizeObserver(() => this.wide.set(sliderVisible(view.clientWidth)));
    this.#observer.observe(view);
  }

  /** 書き出し設定へ書く(書き出し中は書かない。値が変わらなければ setValue を呼ばない)。 */
  protected write(patch: BlurSettingsPatch): void {
    const value = this.#project.value() as ProjectValue | null;
    if (value === null || this.ro()) return;
    const next = writeBlurSettings(value.export, patch);
    if (next !== value.export) this.#project.setValue({ ...value, export: next });
  }

  protected togglePicker(_anchor: HTMLElement): void {
    if (colorPickerOpen(this)) closeColorPicker(this);
    else openColorPicker(this);
  }

  protected closePicker(): void {
    closeColorPicker(this);
  }

  /** 見本・その他の色で選んだ(null は既定に戻す)。選んだら閉じる。 */
  protected pick(color: string | null): void {
    this.write({ fillColor: color });
    closeColorPicker(this);
  }
}
