// POI一括編集のダイアログ(機能設計 §26.8、詳細設計 §26.6)。一覧に出ている POI のカテゴリ・閲覧権限・編集権限をまとめて付け替える。
// 背景のクリックと Escape では閉じない(mmview2 poi-tools REQ-44)。
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { I18nService } from '../services/i18n.service.ts';
import { PoiService } from '../services/poi.service.ts';
import { pickLocalized } from '../services/poi-text.ts';
import { type BatchRow, type GroupOption, batchChanges, selectableGroups } from '../services/poi-table.ts';
import { PoiToolsService } from '../services/poi-tools.service.ts';

/** 詳細を切る字数(mmview2 と同じ)。 */
export const DETAIL_CHARS = 30;

interface CategoryOption {
  readonly id: number;
  readonly label: string;
}

@Component({
  selector: 'sv-poi-batch-edit-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="modal-backdrop"></div>
    <div class="modal batch" role="dialog" aria-modal="true" data-testid="poi-batch-dialog">
      <div class="head">
        <h2 class="modal-title">{{ i18n.t('poiTools.batchTitle') }}</h2>
        <div class="btn-row">
          <button type="button" class="btn" data-testid="poi-batch-cancel" [disabled]="running()" (click)="tools.dialog.set(null)">{{ i18n.t('dialog.cancel') }}</button>
          <button type="button" class="btn btn-primary" data-testid="poi-batch-save" [disabled]="running()" (click)="save()">{{ i18n.t('poiTools.batchSave') }}</button>
        </div>
      </div>
      <div class="bulk">
        <span data-testid="poi-batch-count">{{ i18n.t('poiTools.batchChecked', { count: checkedCount() }) }}</span>
        <label>{{ i18n.t('poiTools.category') }}
          <select data-testid="poi-batch-bulk-category" (change)="bulkType.set(num($any($event.target).value))">
            <option value="">{{ i18n.t('poiTools.noChange') }}</option>
            @for (c of categories(); track c.id) {
              <option [value]="c.id">{{ c.label }}</option>
            }
          </select>
        </label>
        <label>{{ i18n.t('poiTools.viewGroup') }}
          <select data-testid="poi-batch-bulk-view" (change)="bulkRead.set(num($any($event.target).value))">
            <option value="">{{ i18n.t('poiTools.noChange') }}</option>
            @for (g of groupOptions(); track g.id) {
              <option [value]="g.id">{{ g.label }}</option>
            }
          </select>
        </label>
        <label>{{ i18n.t('poiTools.editGroup') }}
          <select data-testid="poi-batch-bulk-edit" (change)="bulkWrite.set(num($any($event.target).value))">
            <option value="">{{ i18n.t('poiTools.noChange') }}</option>
            @for (g of groupOptions(); track g.id) {
              <option [value]="g.id">{{ g.label }}</option>
            }
          </select>
        </label>
        <button type="button" class="btn btn-sm" data-testid="poi-batch-apply" (click)="apply()">{{ i18n.t('poiTools.batchApply') }}</button>
      </div>
      @if (groupsFailed()) {
        <p class="note" data-testid="poi-batch-groups-failed">{{ i18n.t('poiTools.groupsFailed') }}</p>
      }
      @if (error(); as e) {
        <p class="error" data-testid="poi-dialog-error">{{ e }}</p>
      }
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th><input type="checkbox" data-testid="poi-batch-check-all" [checked]="checkedCount() === rows().length && rows().length > 0" [attr.aria-label]="i18n.t('poiTools.checkAll')" (change)="checkAll($any($event.target).checked)" /></th>
              <th>{{ i18n.t('poiTools.poiName') }}</th>
              <th>{{ i18n.t('poiTools.detail') }}</th>
              <th>{{ i18n.t('poiTools.category') }}</th>
              <th>{{ i18n.t('poiTools.viewGroup') }}</th>
              <th>{{ i18n.t('poiTools.editGroup') }}</th>
            </tr>
          </thead>
          <tbody>
            @for (r of rows(); track r.poi.id; let i = $index) {
              <tr data-testid="poi-batch-row" [attr.data-poi-id]="r.poi.id">
                <td><input type="checkbox" data-testid="poi-batch-check" [checked]="r.checked" [attr.aria-label]="titles()[i]" (change)="patch(i, { checked: $any($event.target).checked })" /></td>
                <td class="name">{{ titles()[i] }}</td>
                <td class="detail" [title]="summaries()[i]">{{ cut(summaries()[i] ?? "") }}</td>
                <td>
                  <select data-testid="poi-batch-category" (change)="patch(i, { typeId: num($any($event.target).value) })">
                    <option value="" [selected]="r.typeId === null"></option>
                    @for (c of categories(); track c.id) {
                      <option [value]="c.id" [selected]="c.id === r.typeId">{{ c.label }}</option>
                    }
                  </select>
                </td>
                <td>
                  <select data-testid="poi-batch-view" (change)="patch(i, { groupRead: num($any($event.target).value) })">
                    <option value="" [selected]="!hasGroup(r.groupRead)"></option>
                    @for (g of groupOptions(); track g.id) {
                      <option [value]="g.id" [selected]="g.id === r.groupRead">{{ g.label }}</option>
                    }
                  </select>
                </td>
                <td>
                  <select data-testid="poi-batch-edit" (change)="patch(i, { groupWrite: num($any($event.target).value) })">
                    <option value="" [selected]="!hasGroup(r.groupWrite)"></option>
                    @for (g of groupOptions(); track g.id) {
                      <option [value]="g.id" [selected]="g.id === r.groupWrite">{{ g.label }}</option>
                    }
                  </select>
                </td>
              </tr>
            }
          </tbody>
        </table>
      </div>
    </div>
  `,
  styles: `
    .modal.batch { display: flex; flex-direction: column; width: 80vw; max-width: calc(100vw - 32px); height: 80vh; max-height: calc(100vh - 32px); overflow: hidden; }
    .head { flex: none; display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .head .modal-title { margin: 0; }
    .head .btn-row { margin: 0; }
    .bulk { flex: none; display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; margin: 10px 0; padding: 8px; font-size: 12px; background: var(--surface); border: 1px solid var(--border); border-radius: 4px; }
    .bulk label { display: flex; align-items: center; gap: 4px; }
    select { max-width: 200px; padding: 2px 4px; font-size: 12px; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--control-border); border-radius: 4px; }
    .note { flex: none; margin: 0 0 6px; font-size: 12px; color: var(--muted); }
    .error { flex: none; margin: 0 0 6px; font-size: 12px; color: var(--state-danger-text); }
    .table-wrap { flex: 1; min-height: 0; overflow: auto; border: 1px solid var(--border); border-radius: 4px; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; }
    th { position: sticky; top: 0; z-index: 1; padding: 4px 6px; text-align: left; font-weight: 600; background: var(--surface); border-bottom: 1px solid var(--border); }
    td { padding: 3px 6px; border-bottom: 1px solid var(--border); }
    .name { max-width: 240px; overflow-wrap: anywhere; }
    .detail { color: var(--muted); }
  `,
})
export class PoiBatchEditDialog {
  protected readonly i18n = inject(I18nService);
  protected readonly tools = inject(PoiToolsService);
  readonly #poi = inject(PoiService);
  protected readonly rows = signal<readonly BatchRow[]>([]);
  protected readonly titles = signal<readonly string[]>([]);
  protected readonly summaries = signal<readonly string[]>([]);
  protected readonly groupOptions = signal<readonly GroupOption[]>([]);
  protected readonly groupsFailed = signal(false);
  protected readonly bulkType = signal<number | null>(null);
  protected readonly bulkRead = signal<number | null>(null);
  protected readonly bulkWrite = signal<number | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly running = signal(false);
  protected readonly checkedCount = computed(() => this.rows().filter((r) => r.checked).length);
  protected readonly categories = computed<readonly CategoryOption[]>(() => {
    const list = this.#poi.list();
    if (list === null) return [];
    const lang = this.i18n.language();
    const groups = new Map(list.groups.map((g) => [g.id, pickLocalized(g.name, lang)]));
    const collator = new Intl.Collator(lang, { numeric: true });
    return list.types
      .map((t) => ({ id: t.id, label: `${t.groupId === null ? '' : `${groups.get(t.groupId) ?? ''}>`}${pickLocalized(t.name, lang) || t.id}` }))
      .sort((a, b) => collator.compare(a.label, b.label));
  });

  constructor() {
    const shown = this.tools.rows();
    this.rows.set(shown.map((r) => ({ poi: r.poi, checked: false, typeId: r.poi.typeId, groupRead: r.poi.groupRead, groupWrite: r.poi.groupWrite })));
    this.titles.set(shown.map((r) => r.title));
    this.summaries.set(shown.map((r) => r.summary));
    void this.#loadGroups();
  }

  async #loadGroups(): Promise<void> {
    const tree = await this.tools.groups();
    if (tree === null) {
      this.groupsFailed.set(true);
      return;
    }
    this.groupOptions.set(selectableGroups(tree.groups, tree.canMakePublic, this.i18n.t('poiTools.public')));
  }

  protected num(v: string): number | null {
    return v === '' ? null : Number(v);
  }

  protected cut(text: string): string {
    return text.length > DETAIL_CHARS ? `${text.slice(0, DETAIL_CHARS)}…` : text;
  }

  protected hasGroup(id: number | null): boolean {
    return id !== null && this.groupOptions().some((g) => g.id === id);
  }

  protected patch(i: number, change: Partial<BatchRow>): void {
    this.rows.update((rows) => rows.map((r, j) => (j === i ? { ...r, ...change } : r)));
  }

  protected checkAll(on: boolean): void {
    this.rows.update((rows) => rows.map((r) => ({ ...r, checked: on })));
  }

  /** 一括の欄の値をチェックした行に当てる(保存はしない)。 */
  protected apply(): void {
    this.error.set(null);
    if (this.checkedCount() === 0) {
      this.error.set(this.i18n.t('poiTools.batchNoneChecked'));
      return;
    }
    const type = this.bulkType();
    const read = this.bulkRead();
    const write = this.bulkWrite();
    this.rows.update((rows) =>
      rows.map((r) => (r.checked ? { ...r, ...(type === null ? {} : { typeId: type }), ...(read === null ? {} : { groupRead: read }), ...(write === null ? {} : { groupWrite: write }) } : r)),
    );
  }

  protected async save(): Promise<void> {
    this.error.set(null);
    const names = new Map(this.groupOptions().map((g) => [g.id, g.name]));
    const updates = batchChanges(this.rows(), names);
    if (updates.length === 0) {
      this.tools.dialog.set(null);
      return;
    }
    this.running.set(true);
    try {
      const r = await this.tools.writeUpdates(updates);
      if (!r.ok) {
        this.error.set(`${this.i18n.t('poiTools.batchFailed')} ${this.i18n.t('errors.' + r.error)}`);
        return;
      }
      this.tools.message.set({ kind: 'info', text: r.count === null ? this.i18n.t('poiTools.batchDoneNoCount') : this.i18n.t('poiTools.batchDone', { count: r.count }) });
      this.tools.dialog.set(null);
      await this.tools.reload();
    } finally {
      this.running.set(false);
    }
  }
}
