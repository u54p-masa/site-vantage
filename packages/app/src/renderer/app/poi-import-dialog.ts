// インポートのダイアログ(機能設計 §26.7、詳細設計 §26.6)。行から POI を作り、ID 列で突き合わせた POI を書き換える。背景のクリックと Escape では閉じない。
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ConfirmRequests } from './confirm-dialog.ts';
import { I18nService } from '../services/i18n.service.ts';
import { PoiService } from '../services/poi.service.ts';
import { pickLocalized } from '../services/poi-text.ts';
import { hasIdHeader, importPlan, parseColumn, parseColumnList, parseSkip, splitSheet } from '../services/poi-table.ts';
import { PoiToolsService } from '../services/poi-tools.service.ts';
import { PoiFileState } from './poi-file-state.ts';
import { PoiSheetPreview } from './poi-sheet-preview.ts';

@Component({
  selector: 'sv-poi-import-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PoiSheetPreview],
  template: `
    <div class="modal-backdrop"></div>
    <div class="modal wide" role="dialog" aria-modal="true" data-testid="poi-import-dialog">
      <h2 class="modal-title">{{ i18n.t('poiTools.importTitle') }}</h2>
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
        <label class="form-field"><span>{{ i18n.t('poiTools.importCols') }}</span><input type="text" data-testid="poi-import-cols" [value]="importCols()" (input)="importCols.set($any($event.target).value)" /></label>
      </div>
      <label class="form-field"><span>{{ i18n.t('poiTools.titleFormat') }}</span><input type="text" data-testid="poi-title-format" [title]="i18n.t('poiTools.titleFormatHelp', { example: titleExample })" [value]="titleFormat()" (input)="titleFormat.set($any($event.target).value)" /></label>
      <div class="grid two">
        <label class="form-field">
          <span>{{ i18n.t('poiTools.categoryGroup') }}</span>
          <select data-testid="poi-category-group" (change)="groupId.set($any($event.target).value === '' ? null : +$any($event.target).value)">
            <option value="" [selected]="groupId() === null">—</option>
            @for (g of groups(); track g.id) {
              <option [value]="g.id" [selected]="g.id === groupId()">{{ g.name }}</option>
            }
          </select>
        </label>
        <label class="form-field"><span>{{ i18n.t('poiTools.categoryCol') }}</span><input type="text" data-testid="poi-category-col" [value]="categoryCol()" (input)="categoryCol.set($any($event.target).value)" /></label>
      </div>
      <p class="note">{{ i18n.t('poiTools.columnsNote') }}</p>
      @if (tools.progress(); as p) {
        <p class="note" data-testid="poi-import-progress">{{ i18n.t('poiTools.progress', { done: p.done, total: p.total }) }}</p>
      }
      @if (error(); as e) {
        <p class="error" data-testid="poi-dialog-error">{{ e }}</p>
      }
      <div class="btn-row">
        <button type="button" class="btn" data-testid="poi-dialog-close" [disabled]="running()" (click)="tools.dialog.set(null)">{{ i18n.t('poiTools.close') }}</button>
        <button type="button" class="btn btn-primary" data-testid="poi-import-run" [disabled]="running() || file.workbook() === null" (click)="run()">{{ i18n.t('poiTools.importRun') }}</button>
      </div>
    </div>
  `,
  styles: `
    .modal.wide { width: 560px; }
    .file-row { display: flex; align-items: center; gap: 8px; margin-bottom: 10px; font-size: 12px; }
    .file-name { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; color: var(--muted); }
    .grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0 8px; }
    .grid.two { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .note { margin: 0 0 8px; font-size: 11px; color: var(--muted); }
    .error { margin: 0 0 8px; font-size: 12px; color: var(--state-danger-text); }
  `,
})
export class PoiImportDialog {
  protected readonly i18n = inject(I18nService);
  protected readonly tools = inject(PoiToolsService);
  readonly #poi = inject(PoiService);
  readonly #confirm = inject(ConfirmRequests);
  protected readonly titleExample = '{{C0}}';
  protected readonly file = new PoiFileState();
  protected readonly skip = signal('0');
  protected readonly idCols = signal('0');
  protected readonly importCols = signal('');
  protected readonly titleFormat = signal('{{C0}}');
  protected readonly categoryCol = signal('1');
  protected readonly groupId = signal<number | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly running = signal(false);
  protected readonly groups = computed(() => (this.#poi.list()?.groups ?? []).map((g) => ({ id: g.id, name: pickLocalized(g.name, this.i18n.language()) || String(g.id) })));

  protected async run(): Promise<void> {
    const t = (k: string, p?: Record<string, unknown>): string => this.i18n.t(k, p);
    this.error.set(null);
    const skip = parseSkip(this.skip());
    const idCols = parseColumnList(this.idCols());
    const importCols = this.importCols().trim() === '' ? [] : parseColumnList(this.importCols());
    const categoryCol = parseColumn(this.categoryCol());
    const bad = [
      skip === null ? t('poiTools.skipRows') : null,
      idCols === null ? t('poiTools.idCols') : null,
      importCols === null ? t('poiTools.importCols') : null,
      categoryCol === null ? t('poiTools.categoryCol') : null,
    ].filter((x) => x !== null);
    if (bad.length > 0) {
      this.error.set(t('poiTools.invalidFields', { fields: bad.join('・') }));
      return;
    }
    const sheet = splitSheet(this.file.cells(), skip!);
    if (!hasIdHeader(sheet.headers, idCols!)) {
      this.error.set(t('poiTools.noIdHeader'));
      return;
    }
    const list = this.#poi.list();
    const plan = importPlan(sheet, { skip: skip!, idCols: idCols!, importCols: importCols!, titleFormat: this.titleFormat(), groupId: this.groupId(), categoryCol: categoryCol!, lang: this.i18n.language() }, list?.pois ?? [], list?.types ?? []);
    const lines = plan.skippedNoType > 0 ? [t('poiTools.importNoType', { count: plan.skippedNoType })] : [];
    const ok = await this.#confirm.ask({ title: t('poiTools.importConfirmTitle'), body: t('poiTools.importConfirmBody', { added: plan.added, updated: plan.updated }), lines, confirmLabel: t('poiTools.importRun') });
    if (!ok || plan.added + plan.updated === 0) return;
    this.running.set(true);
    try {
      const created = plan.creates.length === 0 ? { ok: true as const, count: 0 } : await this.tools.writeCreates(plan.creates);
      if (!created.ok) {
        this.error.set(t('poiTools.importFailed', { done: created.done, reason: t('errors.' + created.error) }));
        return;
      }
      const updated = plan.updates.length === 0 ? { ok: true as const, count: 0 } : await this.tools.writeUpdates(plan.updates);
      if (!updated.ok) {
        this.error.set(t('poiTools.importFailed', { done: plan.creates.length + updated.done, reason: t('errors.' + updated.error) }));
        return;
      }
      this.tools.message.set({ kind: 'info', text: t('poiTools.imported', { added: plan.added, updated: plan.updated }) });
      this.tools.dialog.set(null);
      await this.tools.reload();
    } finally {
      this.running.set(false);
    }
  }
}
