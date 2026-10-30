// 書き出しのダイアログ(機能設計 §2.26)。初期値はプロジェクトの書き出し設定(省いた項目は既定値)。
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { reportPathFor, type PanoramaMethod } from '@bundle-editor/core/geometry';
import { defaultOutputPath, formChanged, initialExportForm, occlusionOf, strengthEnabled, submitLabelKey, switchMethod, type ExportForm } from '../edit/export-form.ts';
import { EDIT_PORTS } from '../app.config.ts';
import { BundleSession } from '../services/bundle-session.service.ts';
import { EditStore } from '../services/edit-store.service.ts';
import { ErrorMessageService } from '../services/error-message.service.ts';
import { ExportSession } from '../services/export-session.service.ts';
import { I18nService } from '../services/i18n.service.ts';
import { ProjectStore } from '../services/project-store.service.ts';

@Component({
  selector: 'be-export-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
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
        <label>{{ i18n.t('export.color') }}
          <select data-testid="export-color" (change)="setColor($any($event.target).value)">
            <option value="average" [selected]="form().color === 'average'">{{ i18n.t('export.average') }}</option>
            <option value="gray" [selected]="form().color === 'gray'">{{ i18n.t('export.gray') }}</option>
          </select>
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
    label { display: flex; flex-direction: column; gap: 2px; color: var(--muted); }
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
  readonly #exportValue = computed(() => this.#edit.value()?.export ?? {});
  protected readonly form = signal<ExportForm>(initialExportForm(this.#edit.value()?.export ?? {}));
  protected readonly output = signal(defaultOutputPath(this.#bundle.summary()?.bundle.path ?? ''));
  protected readonly occlusion = computed(() => occlusionOf(this.#exportValue()));
  protected readonly report = computed(() => reportPathFor(this.output()));
  protected readonly strengthOn = computed(() => strengthEnabled(this.form()));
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

  protected setColor(color: 'average' | 'gray'): void {
    this.form.set({ ...this.form(), color });
  }

  protected async browse(): Promise<void> {
    const path = await this.#exporter.exportOutputDialog(this.output());
    if (path !== null) this.output.set(path);
  }

  protected start(): void {
    void this.session.submit(this.form(), this.output());
  }
}
