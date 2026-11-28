// POIリンク書出しのダイアログ(機能設計 §26.5.2、詳細設計 §26.6)。ID 列で突き合わせた行に共有 URL を書き、形式を選んで保存する。背景のクリックと Escape では閉じない。
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { I18nService } from '../services/i18n.service.ts';
import { PoiService } from '../services/poi.service.ts';
import { toBytes, writeLinks } from '../services/poi-sheet.ts';
import { hasIdHeader, parseColumn, parseColumnList, parseSkip, splitSheet, writebackPlan } from '../services/poi-table.ts';
import { PoiToolsService } from '../services/poi-tools.service.ts';
import { PoiFileState } from './poi-file-state.ts';
import { PoiSheetPreview } from './poi-sheet-preview.ts';

/** 書出し先列の既定(mmview2 と同じ)。 */
export const DEFAULT_URL_COLUMN = 10;

@Component({
  selector: 'sv-poi-writeback-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PoiSheetPreview],
  template: `
    <div class="modal-backdrop"></div>
    <div class="modal wide" role="dialog" aria-modal="true" data-testid="poi-writeback-dialog">
      <h2 class="modal-title">{{ i18n.t('poiTools.writebackTitle') }}</h2>
      <div class="file-row">
        <button type="button" class="btn btn-sm" data-testid="poi-file-pick" [disabled]="running()" (click)="file.pick(tools)">{{ i18n.t('poiTools.pickFile') }}</button>
        <span class="file-name" data-testid="poi-file-name">{{ file.fileName() ?? i18n.t('poiTools.noFile') }}</span>
      </div>
      @if (file.failed()) {
        <p class="error" data-testid="poi-file-error">{{ i18n.t('poiTools.fileFailed') }}</p>
      }
      <label class="form-field">
        <span>{{ i18n.t('poiTools.sheet') }}</span>
        <select data-testid="poi-sheet" [disabled]="file.sheets().length === 0" (change)="file.sheet.set($any($event.target).value)">
          @for (s of file.sheets(); track s) {
            <option [value]="s" [selected]="s === file.sheet()">{{ s }}</option>
          }
        </select>
      </label>
      <sv-poi-sheet-preview [rows]="file.preview()" [columns]="file.previewColumns()" />
      <div class="grid">
        <label class="form-field"><span>{{ i18n.t('poiTools.skipRows') }}</span><input type="text" data-testid="poi-skip" [value]="skip()" (input)="skip.set($any($event.target).value)" /></label>
        <label class="form-field"><span>{{ i18n.t('poiTools.idCols') }}</span><input type="text" data-testid="poi-id-cols" [value]="idCols()" (input)="idCols.set($any($event.target).value)" /></label>
        <label class="form-field"><span>{{ i18n.t('poiTools.urlCol') }}</span><input type="text" data-testid="poi-url-col" [value]="urlCol()" (input)="urlCol.set($any($event.target).value)" /></label>
      </div>
      <p class="note">{{ i18n.t('poiTools.columnsNote') }}</p>
      @if (error(); as e) {
        <p class="error" data-testid="poi-dialog-error">{{ e }}</p>
      }
      @if (result(); as r) {
        <p class="result" data-testid="poi-dialog-result">{{ r }}</p>
      }
      <div class="btn-row">
        <button type="button" class="btn" data-testid="poi-dialog-close" [disabled]="running()" (click)="tools.dialog.set(null)">{{ i18n.t('poiTools.close') }}</button>
        <button type="button" class="btn btn-primary" data-testid="poi-writeback-run" [disabled]="running() || file.workbook() === null" (click)="run()">{{ i18n.t('poiTools.writebackRun') }}</button>
      </div>
    </div>
  `,
  styles: `
    .modal.wide { width: 560px; }
    .file-row { display: flex; align-items: center; gap: 8px; margin-bottom: 10px; font-size: 12px; }
    .file-name { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; color: var(--muted); }
    .grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0 8px; }
    .note { margin: 0 0 8px; font-size: 11px; color: var(--muted); }
    .error { margin: 0 0 8px; font-size: 12px; color: var(--state-danger-text); }
    .result { margin: 0 0 8px; font-size: 12px; color: var(--app-fg); }
  `,
})
export class PoiWritebackDialog {
  protected readonly i18n = inject(I18nService);
  protected readonly tools = inject(PoiToolsService);
  readonly #poi = inject(PoiService);
  protected readonly file = new PoiFileState();
  protected readonly skip = signal('0');
  protected readonly idCols = signal('0');
  protected readonly urlCol = signal(String(DEFAULT_URL_COLUMN));
  protected readonly error = signal<string | null>(null);
  protected readonly result = signal<string | null>(null);
  protected readonly running = signal(false);

  protected async run(): Promise<void> {
    const t = (k: string, p?: Record<string, unknown>): string => this.i18n.t(k, p);
    this.error.set(null);
    this.result.set(null);
    const wb = this.file.workbook();
    const skip = parseSkip(this.skip());
    const idCols = parseColumnList(this.idCols());
    const urlCol = parseColumn(this.urlCol());
    const bad = [skip === null ? t('poiTools.skipRows') : null, idCols === null ? t('poiTools.idCols') : null, urlCol === null ? t('poiTools.urlCol') : null].filter((x) => x !== null);
    if (bad.length > 0) {
      this.error.set(t('poiTools.invalidFields', { fields: bad.join('・') }));
      return;
    }
    if (wb === null) return;
    const sheet = splitSheet(this.file.cells(), skip!);
    if (!hasIdHeader(sheet.headers, idCols!)) {
      this.error.set(t('poiTools.noIdHeader'));
      return;
    }
    const pois = this.#poi.list()?.pois ?? [];
    const plan = writebackPlan(sheet, skip!, idCols!, pois, (id) => this.tools.urlOf(id) ?? '');
    const format = await this.tools.askFormat(t('poiTools.writebackFormat'));
    if (format === null) return;
    this.running.set(true);
    try {
      const out = writeLinks(wb, this.file.sheet(), plan.cells, urlCol!);
      const r = await this.tools.saveFile(`out.${format}`, format, toBytes(out, this.file.sheet(), format));
      if (!r.ok) this.error.set(`${t('poiTools.writebackFailed')} ${t('errors.' + r.error.kind)}`);
      else if (r.value !== null) this.result.set(t('poiTools.writebackDone', { written: plan.written, skipped: plan.skipped }));
    } catch {
      this.error.set(t('poiTools.writebackFailed'));
    } finally {
      this.running.set(false);
    }
  }
}
