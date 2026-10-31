// 書き出しのダイアログ(機能設計 §2.26・詳細設計 §4.42)。初期値はプロジェクトの書き出し設定(省いた項目は既定値)。
// 方式・強さ・塗りつぶしの色・点群のぼかしの強さの 4 つを開いている間はダイアログの中の値だけで持ち、「書き出す」で書き込む。
import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { reportPathFor, STRENGTH_CM_MAX, STRENGTH_CM_MIN, type PanoramaMethod } from '@bundle-editor/core/geometry';
import { cloudStrengthEnabled, colorInputValue, fillColorEnabled, fillColorText, fillPickerSwatches, parseStrengthCm, settingsEditable } from '../edit/blur-settings.ts';
import {
  defaultOutputPath,
  formChanged,
  formFillColor,
  initialExportForm,
  occlusionOf,
  strengthEnabled,
  submitLabelKey,
  switchMethod,
  type ExportForm,
} from '../edit/export-form.ts';
import { EDIT_PORTS } from '../app.config.ts';
import { BundleSession } from '../services/bundle-session.service.ts';
import { EditStore } from '../services/edit-store.service.ts';
import { ErrorMessageService } from '../services/error-message.service.ts';
import { ExportSession } from '../services/export-session.service.ts';
import { I18nService } from '../services/i18n.service.ts';
import { ProjectStore } from '../services/project-store.service.ts';
import { closeColorPicker, ColorSwatchPicker, colorPickerOpen, openColorPicker } from './color-swatch-picker.ts';

@Component({
  selector: 'be-export-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ColorSwatchPicker],
  template: `
    <div class="backdrop">
      <div class="dialog" role="dialog" data-testid="export-dialog">
        <div class="title">{{ i18n.t('export.title') }}</div>
        <label>{{ i18n.t('export.method') }}
          <select data-testid="export-method" (change)="setMethod($any($event.target).value)">
            @for (m of methods; track m) {
              <option [value]="m" [selected]="form().method === m">{{ i18n.t('export.' + m) }}</option>
            }
          </select>
        </label>
        <label>{{ i18n.t('export.strength') }}
          <input data-testid="export-strength" type="number" min="0.1" max="5" step="0.1" [disabled]="!strengthOn()" [value]="form().strengthDeg" (change)="setStrength($any($event.target).value)" />
        </label>
        <div class="field">{{ i18n.t('export.fillColor') }}
          <span class="row">
            <button #fillAnchor class="fill" data-testid="export-fill-color" [disabled]="!fillOn()" (click)="togglePicker()">
              <span class="chip" [class.average]="fillColor() === 'average'" [style.background]="fillColor() === 'average' ? null : fillColor()"></span>
              {{ fillText() }}
            </button>
            <span class="muted">{{ i18n.t('export.fillColorNote') }}</span>
          </span>
          @if (pickerOpen()) {
            <be-color-swatch-picker
              testId="fill-color"
              [anchor]="fillAnchor"
              [swatches]="swatches()"
              [current]="fillColor()"
              [otherValue]="otherValue()"
              [otherLabel]="i18n.t('edit.fillOther')"
              [resetLabel]="i18n.t('edit.fillReset')"
              [averageMark]="i18n.t('edit.fillAverageMark')"
              (picked)="setFillColor($event)"
              (reset)="setFillColor(null)"
              (closed)="closePicker()"
            />
          }
        </div>
        <label>{{ i18n.t('export.cloudStrength') }}
          <input data-testid="export-cloud-strength" type="number" [min]="cmMin" [max]="cmMax" step="1" [disabled]="!cloudStrengthOn()" [value]="form().strengthCm" (change)="setCloudStrength($any($event.target))" />
        </label>
        <div class="row">{{ i18n.t('export.occlusion') }}: {{ i18n.t('export.occlusionValue', occlusion()) }}</div>
        <label>{{ i18n.t('export.output') }}
          <span class="row"><input data-testid="export-output" [value]="output()" (change)="output.set($any($event.target).value)" /><button (click)="browse()">{{ i18n.t('export.browse') }}</button></span>
        </label>
        <div class="muted">{{ i18n.t('export.report', { path: report() }) }}</div>
        @if (error(); as e) {
          <div class="error" data-testid="export-error">{{ e }}</div>
        }
        @if (needsSave()) {
          <div class="muted">{{ i18n.t('export.saveNote') }}</div>
        }
        <div class="buttons">
          <button data-testid="export-cancel" [disabled]="session.checking()" (click)="session.closeDialog()">{{ i18n.t('export.cancel') }}</button>
          <button data-testid="export-start" [disabled]="session.checking()" (click)="start()">{{ i18n.t(submitKey()) }}</button>
        </div>
      </div>
    </div>
  `,
  styles: `
    .backdrop { position: fixed; inset: 0; z-index: 50; display: flex; align-items: center; justify-content: center; background: rgba(0, 0, 0, 0.45); }
    .dialog { display: flex; flex-direction: column; gap: 8px; min-width: 460px; padding: 14px 16px; background: var(--panel); border: 1px solid var(--line); border-radius: 6px; }
    .title { font-weight: 600; }
    label, .field { display: flex; flex-direction: column; gap: 2px; color: var(--muted); }
    .fill { display: flex; gap: 6px; align-items: center; }
    .chip { display: inline-block; width: 16px; height: 16px; border: 1px solid var(--line); }
    .chip.average { background: repeating-linear-gradient(45deg, #d8d8d8 0 3px, #f4f4f4 3px 6px); }
    .row { display: flex; gap: 6px; align-items: center; }
    .row input { flex: 1; }
    .muted { color: var(--muted); font-size: 12px; word-break: break-all; }
    .error { color: var(--warn); }
    .buttons { display: flex; justify-content: flex-end; gap: 8px; }
  `,
})
export class ExportDialog {
  protected readonly i18n = inject(I18nService);
  protected readonly session = inject(ExportSession);
  readonly #project = inject(ProjectStore);
  readonly #edit = inject(EditStore);
  readonly #bundle = inject(BundleSession);
  readonly #errors = inject(ErrorMessageService);
  readonly #exporter = inject(EDIT_PORTS).exporter;
  protected readonly methods: readonly PanoramaMethod[] = ['gaussian', 'mosaic', 'fill'];
  protected readonly cmMin = STRENGTH_CM_MIN;
  protected readonly cmMax = STRENGTH_CM_MAX;
  readonly #volumes = computed(() => this.#edit.value()?.volumes ?? []);
  readonly #exportValue = computed(() => this.#edit.value()?.export ?? {});
  protected readonly form = signal<ExportForm>(initialExportForm(this.#edit.value()?.export ?? {}));
  protected readonly output = signal(defaultOutputPath(this.#bundle.summary()?.bundle.path ?? ''));
  protected readonly occlusion = computed(() => occlusionOf(this.#exportValue()));
  protected readonly report = computed(() => reportPathFor(this.output()));
  protected readonly strengthOn = computed(() => strengthEnabled(this.form()));
  readonly #editable = computed(() => settingsEditable(this.#edit.readOnly()));
  protected readonly fillOn = computed(() => this.#editable() && fillColorEnabled(this.form().method, this.#volumes()));
  protected readonly cloudStrengthOn = computed(() => this.#editable() && cloudStrengthEnabled(this.#volumes()));
  protected readonly fillColor = computed(() => formFillColor(this.form()));
  protected readonly fillText = computed(() => fillColorText(this.fillColor(), (k) => this.i18n.t(k)));
  protected readonly otherValue = computed(() => colorInputValue(this.fillColor()));
  protected readonly swatches = computed(() => fillPickerSwatches((k) => this.i18n.t(k)));
  protected readonly pickerOpen = computed(() => colorPickerOpen(this));
  protected readonly needsSave = computed(() => this.#project.dirty() || this.#project.kind() === 'new' || formChanged(this.#exportValue(), this.form()));
  protected readonly submitKey = computed(() => submitLabelKey(this.#project.dirty() || this.#project.kind() === 'new', formChanged(this.#exportValue(), this.form())));
  protected readonly error = computed(() => {
    const e = this.session.dialogError();
    if (e === null) return null;
    if (e.kind === 'saveFailed') return this.i18n.t('export.saveFailed');
    if (e.kind === 'busy') return this.i18n.t('export.busy');
    if (e.kind === 'unavailable') return this.i18n.t('export.unavailable');
    return this.#errors.error(e.error);
  });

  protected setMethod(method: PanoramaMethod): void {
    this.form.set(switchMethod(this.form(), method));
  }

  protected setStrength(value: string): void {
    const n = Math.round(Number(value) * 10) / 10;
    if (Number.isFinite(n)) this.form.set({ ...this.form(), strengthDeg: Math.min(5, Math.max(0.1, n)) });
  }

  constructor() {
    inject(DestroyRef).onDestroy(() => closeColorPicker(this));
  }

  /** 塗りつぶしの色(ダイアログの中の値。null は既定に戻す = 省いた状態)。選んだら枠を閉じる。 */
  protected setFillColor(color: string | null): void {
    this.form.set({ ...this.form(), fillColor: color === null ? null : color.toLowerCase() });
    closeColorPicker(this);
  }

  /** 点群のぼかしの強さ。1〜30 の整数でなければ受け付けず元に戻す。 */
  protected setCloudStrength(input: HTMLInputElement): void {
    const parsed = parseStrengthCm(input.value);
    if (parsed !== null) this.form.set({ ...this.form(), strengthCm: parsed });
    input.value = String(this.form().strengthCm);
  }

  protected togglePicker(): void {
    if (colorPickerOpen(this)) closeColorPicker(this);
    else openColorPicker(this);
  }

  protected closePicker(): void {
    closeColorPicker(this);
  }

  protected async browse(): Promise<void> {
    const path = await this.#exporter.exportOutputDialog(this.output());
    if (path !== null) this.output.set(path);
  }

  protected start(): void {
    void this.session.submit(this.form(), this.output());
  }
}
