// 書き出しのダイアログ(機能設計 §2.26・詳細設計 §4.42)。初期値はプロジェクトの書き出し設定(省いた項目は既定値)。
// 2D マスクのパノラマへの処理(方式・強さ・べた塗りの色)と、新しく置くボリュームの点群への処理の既定(強さ・べた塗りの色)の 5 つを、
// 開いている間はダイアログの中の値だけで持ち、「書き出す」で書き込む。置いたボリュームはそれぞれの属性の値で書き出す。
// 強さは be-strength-input(スライダーと数値)で受ける。
import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { reportPathFor, STRENGTH_CM_MAX, STRENGTH_CM_MIN, STRENGTH_DEG_MAX, type PanoramaMethod } from '@bundle-editor/core/geometry';
import {
  colorInputValue,
  fillColorEnabled,
  fillColorText,
  fillPickerSwatches,
  parseStrengthCm,
  parseStrengthDeg,
  settingsEditable,
  STRENGTH_DEG_MIN,
  STRENGTH_DEG_STEP,
} from '../edit/blur-settings.ts';
import {
  defaultOutputPath,
  formChanged,
  formCloudFillColor,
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
import { StrengthInput } from './strength-input.ts';

@Component({
  selector: 'be-export-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ColorSwatchPicker, StrengthInput],
  template: `
    <div class="backdrop">
      <div class="dialog" role="dialog" data-testid="export-dialog">
        <div class="title">{{ i18n.t('export.title') }}</div>
        <div class="heading">{{ i18n.t('export.mask2dHeading') }}<span class="muted">{{ i18n.t('export.mask2dHeadingNote') }}</span></div>
        <label>{{ i18n.t('export.method') }}
          <select data-testid="export-method" [disabled]="!editable()" (change)="setMethod($any($event.target).value)">
            @for (m of methods; track m) {
              <option [value]="m" [selected]="form().method === m">{{ i18n.t('export.' + m) }}</option>
            }
          </select>
        </label>
        <div class="field">{{ i18n.t('export.strength') }}
          <be-strength-input
            testId="export-strength"
            unit="°"
            [value]="form().strengthDeg"
            [min]="degMin"
            [max]="degMax"
            [step]="degStep"
            [parse]="parseDeg"
            [sliderWidth]="120"
            [disabled]="!strengthOn()"
            (committed)="setStrength($event)"
          />
        </div>
        <div class="field">{{ i18n.t('export.fillColor') }}
          <span class="row">
            <button #fillAnchor class="fill" data-testid="export-fill-color" [disabled]="!fillOn()" (click)="togglePicker(panoOwner)">
              <span class="chip" [class.average]="fillColor() === 'average'" [style.background]="fillColor() === 'average' ? null : fillColor()"></span>
              {{ fillText(fillColor()) }}
            </button>
            <span class="muted">{{ i18n.t('export.fillColorNote') }}</span>
          </span>
          @if (pickerOpen(panoOwner)) {
            <be-color-swatch-picker
              testId="fill-color"
              [anchor]="fillAnchor"
              [swatches]="swatches()"
              [current]="fillColor()"
              [otherValue]="otherValue(fillColor())"
              [otherLabel]="i18n.t('edit.fillOther')"
              [resetLabel]="i18n.t('edit.fillReset')"
              [averageMark]="i18n.t('edit.fillAverageMark')"
              (picked)="setFillColor($event)"
              (reset)="setFillColor(null)"
              (closed)="closePicker(panoOwner)"
            />
          }
        </div>
        <div class="heading">{{ i18n.t('export.cloudHeading') }}</div>
        <div class="field">{{ i18n.t('export.cloudStrength') }}
          <be-strength-input
            testId="export-cloud-strength"
            unit="cm"
            [value]="form().strengthCm"
            [min]="cmMin"
            [max]="cmMax"
            [step]="1"
            [parse]="parseCm"
            [sliderWidth]="120"
            [disabled]="!editable()"
            (committed)="setCloudStrength($event)"
          />
        </div>
        <div class="field">{{ i18n.t('export.cloudFillColor') }}
          <span class="row">
            <button #cloudAnchor class="fill" data-testid="export-cloud-fill-color" [disabled]="!editable()" (click)="togglePicker(cloudOwner)">
              <span class="chip" [class.average]="cloudFillColor() === 'average'" [style.background]="cloudFillColor() === 'average' ? null : cloudFillColor()"></span>
              {{ fillText(cloudFillColor()) }}
            </button>
          </span>
          @if (pickerOpen(cloudOwner)) {
            <be-color-swatch-picker
              testId="cloud-fill-color"
              [anchor]="cloudAnchor"
              [swatches]="swatches()"
              [current]="cloudFillColor()"
              [otherValue]="otherValue(cloudFillColor())"
              [otherLabel]="i18n.t('edit.fillOther')"
              [resetLabel]="i18n.t('edit.fillReset')"
              [averageMark]="i18n.t('edit.fillAverageMark')"
              (picked)="setCloudFillColor($event)"
              (reset)="setCloudFillColor(null)"
              (closed)="closePicker(cloudOwner)"
            />
          }
        </div>
        <div class="muted" data-testid="export-volumes-note">{{ i18n.t('export.volumesNote') }}</div>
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
    .heading { display: flex; flex-direction: column; font-weight: 600; margin-top: 4px; }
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
  protected readonly degMin = STRENGTH_DEG_MIN;
  protected readonly degMax = STRENGTH_DEG_MAX;
  protected readonly degStep = STRENGTH_DEG_STEP;
  protected readonly parseDeg = parseStrengthDeg;
  protected readonly parseCm = parseStrengthCm;
  /** 色を選ぶ枠の持ち主(2D マスクと点群で 1 つずつ)。 */
  protected readonly panoOwner = {};
  protected readonly cloudOwner = {};
  readonly #exportValue = computed(() => this.#edit.value()?.export ?? {});
  protected readonly form = signal<ExportForm>(initialExportForm(this.#edit.value()?.export ?? {}));
  protected readonly output = signal(defaultOutputPath(this.#bundle.summary()?.bundle.path ?? ''));
  protected readonly occlusion = computed(() => occlusionOf(this.#exportValue()));
  protected readonly report = computed(() => reportPathFor(this.output()));
  protected readonly editable = computed(() => settingsEditable(this.#edit.readOnly()));
  protected readonly strengthOn = computed(() => this.editable() && strengthEnabled(this.form()));
  protected readonly fillOn = computed(() => this.editable() && fillColorEnabled(this.form().method));
  protected readonly fillColor = computed(() => formFillColor(this.form()));
  protected readonly cloudFillColor = computed(() => formCloudFillColor(this.form()));
  protected readonly swatches = computed(() => fillPickerSwatches((k) => this.i18n.t(k)));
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

  /** 2D マスクの強さ(be-strength-input が範囲と丸めを済ませた値)。 */
  protected setStrength(strengthDeg: number): void {
    this.form.set({ ...this.form(), strengthDeg });
  }

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      closeColorPicker(this.panoOwner);
      closeColorPicker(this.cloudOwner);
    });
  }

  protected fillText(fillColor: string): string {
    return fillColorText(fillColor, (k) => this.i18n.t(k));
  }

  protected otherValue(fillColor: string): string {
    return colorInputValue(fillColor);
  }

  /** 2D マスクのべた塗りの色(ダイアログの中の値。null は既定に戻す = 省いた状態)。選んだら枠を閉じる。 */
  protected setFillColor(color: string | null): void {
    this.form.set({ ...this.form(), fillColor: color === null ? null : color.toLowerCase() });
    closeColorPicker(this.panoOwner);
  }

  /** 新しいボリュームの点群のべた塗りの色(null は既定に戻す = 省いた状態)。選んだら枠を閉じる。 */
  protected setCloudFillColor(color: string | null): void {
    this.form.set({ ...this.form(), cloudFillColor: color === null ? null : color.toLowerCase() });
    closeColorPicker(this.cloudOwner);
  }

  /** 新しいボリュームの点群のぼかしの強さ(be-strength-input が 1〜30 の整数に限った値)。 */
  protected setCloudStrength(strengthCm: number): void {
    this.form.set({ ...this.form(), strengthCm });
  }

  protected pickerOpen(owner: object): boolean {
    return colorPickerOpen(owner);
  }

  protected togglePicker(owner: object): void {
    if (colorPickerOpen(owner)) closeColorPicker(owner);
    else openColorPicker(owner);
  }

  protected closePicker(owner: object): void {
    closeColorPicker(owner);
  }

  protected async browse(): Promise<void> {
    const path = await this.#exporter.exportOutputDialog(this.output());
    if (path !== null) this.output.set(path);
  }

  protected start(): void {
    void this.session.submit(this.form(), this.output());
  }
}
