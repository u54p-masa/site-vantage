// 「3D モデル」のタブ(機能設計 §13.10。移植元 MM `right-panel/model3d-view.ts`)。
// 道具の行・保存バー・コマンドバー・一覧の帯・行、選んでいるあいだは一覧の下に操作パネル(競合の下書きならその窓)。
// 一覧は残りの高さ(最小 160 px)、操作パネルは内容の高さで、パネルの高さの 60% を超えたら中でスクロールする。
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { I18nService } from '../../services/i18n.service.ts';
import { FILE_NAME_ATTRIBUTE } from '../../services/model-load.service.ts';
import { Model3dBusyService } from '../../services/model3d-busy.service.ts';
import { Model3dSceneService, type SceneRow, attributeOf } from '../../services/model3d-scene.service.ts';
import { Model3dStorageService } from '../../services/model3d-storage.service.ts';
import { NoticeService } from '../../services/notice.service.ts';
import { NOTICE_PLACEMENT_LIST, PlacementCatalogService } from '../../services/placement-catalog.service.ts';
import { SettingsService } from '../../services/settings.service.ts';
import { SiteService } from '../../services/site.service.ts';
import { ConfirmRequests } from '../confirm-dialog.ts';
import { ConflictDraftPanel } from './conflict-draft-panel.ts';
import { LoadErrorDialog } from './load-error-dialog.ts';
import { Model3dOpsPanel, Model3dUiState } from './model3d-ops-panel.ts';
import { Model3dRow } from './model3d-row.ts';
import { Model3dSettingsPanel } from './model3d-settings.ts';
import { PlaceDialog, type PlaceDialogRequest } from './place-dialog.ts';

type SortOrder = 'none' | 'asc' | 'desc';
const NEXT_SORT: Record<SortOrder, SortOrder> = { none: 'asc', asc: 'desc', desc: 'none' };

/** UTF-16 のコード単位の順(元の並びと同じ比べ方)。 */
const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

@Component({
  selector: 'sv-model3d-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Model3dRow, Model3dOpsPanel, ConflictDraftPanel, Model3dSettingsPanel, LoadErrorDialog, PlaceDialog],
  template: `
    <div class="tools">
      <input type="search" class="search" data-testid="model3d-search" [placeholder]="i18n.t('model3d.panel.search')" [value]="query()" (input)="query.set($any($event.target).value)" />
      <button type="button" class="btn btn-sm" data-testid="model3d-sort" (click)="sort.set(nextSort[sort()])">{{ i18n.t('model3d.panel.sort.' + sort()) }}</button>
      <button type="button" class="btn btn-sm" data-testid="model3d-refresh" [disabled]="catalog.listState() === 'loading'" (click)="catalog.refresh()">{{ i18n.t('model3d.panel.refresh') }}</button>
      <button type="button" class="btn btn-sm" data-testid="model3d-settings-open" (pointerdown)="$event.stopPropagation()" (click)="settingsOpen.set(!settingsOpen())">{{ i18n.t('model3d.panel.settings') }}</button>
    </div>
    @if (settingsOpen()) {
      <sv-model3d-settings (closed)="settingsOpen.set(false)" />
    }
    @if (readOnly()) {
      <div class="band warn" data-testid="model3d-readonly">{{ i18n.t('model3d.panel.readOnly') }}</div>
    }
    @if (placementsWritable()) {
      <button type="button" class="savebar" data-testid="model3d-save-all" [class.active]="scene.dirtyCount() > 0" [disabled]="scene.dirtyCount() === 0 || !busy.canWrite() || catalog.saving()" (click)="catalog.save()">
        {{ i18n.t('model3d.panel.saveAll', { count: scene.dirtyCount() }) }}
      </button>
    }
    <div class="cmdbar">
      <input type="checkbox" data-testid="model3d-check-all" [checked]="allChecked()" (change)="checkAll($any($event.target).checked)" />
      <button type="button" class="btn btn-sm" data-testid="model3d-bulk-show" [disabled]="checkedRows().length === 0" (click)="bulkVisible(true)">{{ i18n.t('model3d.panel.show') }}</button>
      <button type="button" class="btn btn-sm" data-testid="model3d-bulk-hide" [disabled]="checkedRows().length === 0" (click)="bulkVisible(false)">{{ i18n.t('model3d.panel.hide') }}</button>
      <button type="button" class="btn btn-sm" [disabled]="checkedRows().length === 0" (click)="bulkLock(true)">{{ i18n.t('model3d.panel.lock') }}</button>
      @if (placementsWritable()) {
        <button type="button" class="btn btn-sm" [disabled]="checkedRows().length === 0" (click)="bulkLock(false)">{{ i18n.t('model3d.panel.unlock') }}</button>
        <button type="button" class="btn btn-sm" data-testid="model3d-bulk-duplicate" [disabled]="checkedRows().length === 0 || !busy.canWrite()" (click)="duplicate()">{{ i18n.t('model3d.panel.duplicate') }}</button>
        <button type="button" class="btn btn-sm btn-danger-outline" data-testid="model3d-bulk-remove" [disabled]="checkedRows().length === 0 || !busy.canWrite()" (click)="remove()">{{ i18n.t('model3d.panel.remove') }}</button>
      }
    </div>
    @if (catalog.listState() === 'loading') {
      <div class="band" data-testid="model3d-list-loading">{{ i18n.t('model3d.panel.loading') }}</div>
    }
    @if (listError()) {
      <div class="band error" data-testid="model3d-list-error">{{ i18n.t('model3d.panel.listFailed') }}</div>
    }
    @if (catalog.unreadableCount() > 0) {
      <div class="band warn">{{ i18n.t('model3d.panel.unreadable', { count: catalog.unreadableCount() }) }}</div>
    }
    <div class="rows" data-testid="model3d-list">
      @for (r of visibleRows(); track r.id) {
        <sv-model3d-row
          [row]="r"
          [selected]="scene.selectedId() === r.id"
          [checked]="scene.checked().has(r.id)"
          [writable]="placementsWritable() && r.writable"
          [canWrite]="busy.canWrite()"
          [handle]="handle()"
          [simultaneous]="simultaneous()"
          [reference]="scene.simultaneousRef() === r.id"
          (setReference)="scene.setReference(r.id)"
          (pick)="scene.select(r.id)"
          (focus)="focus(r)"
          (toggleCheck)="scene.toggleChecked(r.id)"
          (toggleVisible)="catalog.setVisible(r.id, !r.visible)"
          (toggleLock)="scene.setLocked(r.id, !r.locked)"
          (edit)="openEdit(r)"
          (details)="errorRow.set(r)"
        />
      } @empty {
        @if (catalog.listState() === 'ready') {
          <p class="status-text">{{ i18n.t('model3d.panel.empty') }}</p>
        }
      }
    </div>
    @if (scene.selected(); as s) {
      <div class="ops">
        @if (s.conflict !== null) {
          <sv-conflict-draft-panel [row]="s" />
        } @else {
          <sv-model3d-ops-panel [row]="s" />
        }
      </div>
    }
    @if (errorRow(); as e) {
      <sv-load-error-dialog [row]="e" (closed)="errorRow.set(null)" />
    }
    @if (editRequest(); as r) {
      <sv-place-dialog [request]="r" (closed)="editRequest.set(null)" />
    }
  `,
  styles: `
    :host { position: relative; display: flex; flex-direction: column; min-height: 0; font-size: 12px; }
    .tools { flex: none; display: flex; gap: 4px; padding: 4px 8px; }
    .search { flex: 1; min-width: 0; padding: 3px 6px; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--control-border); border-radius: 4px; }
    .savebar { flex: none; margin: 2px 8px; padding: 4px; color: var(--muted); background: var(--surface); border: 1px solid var(--border); border-radius: 4px; cursor: default; }
    .savebar.active { color: var(--state-warning-text); background: color-mix(in srgb, var(--state-warning, #f0ad4e) 18%, var(--panel-bg)); border-color: var(--state-warning, #f0ad4e); cursor: pointer; }
    .cmdbar { flex: none; display: flex; align-items: center; gap: 2px; padding: 2px 8px 4px; border-bottom: 1px solid var(--border); }
    .band { flex: none; padding: 3px 8px; color: var(--muted); background: var(--surface); border-bottom: 1px solid var(--border); }
    .band.warn { color: var(--state-warning-text); }
    .band.error { color: var(--state-danger-text); }
    .rows { flex: 1 1 auto; min-height: 160px; overflow-y: auto; }
    .ops { flex: none; max-height: 60%; overflow-y: auto; }
    .status-text { padding: 8px; color: var(--muted); }
    .btn-danger-outline { color: var(--state-danger-text); border-color: var(--state-danger); }
  `,
})
export class Model3dPanel {
  protected readonly i18n = inject(I18nService);
  protected readonly scene = inject(Model3dSceneService);
  protected readonly catalog = inject(PlacementCatalogService);
  protected readonly busy = inject(Model3dBusyService);
  readonly #storage = inject(Model3dStorageService);
  readonly #notices = inject(NoticeService);
  readonly #site = inject(SiteService);
  readonly #settings = inject(SettingsService);
  /** 同時変形の設定(行の参照アイテムの印。詳細設計 §14.8.7)。 */
  protected readonly simultaneous = computed(() => this.#settings.settings().model3d.simultaneous);
  readonly #ui = inject(Model3dUiState);
  readonly #confirm = inject(ConfirmRequests);
  protected readonly nextSort = NEXT_SORT;
  protected readonly query = signal('');
  protected readonly sort = signal<SortOrder>('none');
  protected readonly settingsOpen = signal(false);
  protected readonly errorRow = signal<SceneRow | null>(null);
  protected readonly editRequest = signal<PlaceDialogRequest | null>(null);

  protected readonly placementsWritable = computed(() => this.#storage.status()?.placementsWritable ?? false);
  protected readonly readOnly = computed(() => this.#storage.status()?.state === 'ready' && !this.placementsWritable());
  protected readonly listError = computed(() => this.#notices.notices().some((n) => n.target === NOTICE_PLACEMENT_LIST));
  protected readonly handle = computed(() => {
    this.scene.rows();
    return this.#site.openContext?.handle ?? null;
  });

  /** 検索(タイトルかファイル名の部分一致・大文字と小文字を区別しない)と並べ替え。元の並びは目録の並び(タイトル → ID)。 */
  protected readonly visibleRows = computed(() => {
    const q = this.query().trim().toLowerCase();
    const rows = this.scene.rows().filter((r) => q === '' || r.working.title.toLowerCase().includes(q) || (attributeOf(r.working, FILE_NAME_ATTRIBUTE) ?? '').toLowerCase().includes(q));
    const order = this.sort();
    if (order === 'none') return rows;
    const sign = order === 'asc' ? 1 : -1;
    return [...rows].sort((a, b) => sign * compareText(a.working.title, b.working.title) || compareText(a.id, b.id));
  });
  protected readonly checkedRows = computed(() => {
    const checked = this.scene.checked();
    return this.visibleRows().filter((r) => checked.has(r.id));
  });
  protected readonly allChecked = computed(() => this.visibleRows().length > 0 && this.checkedRows().length === this.visibleRows().length);

  protected checkAll(on: boolean): void {
    this.scene.setChecked(on ? this.visibleRows().map((r) => r.id) : []);
  }

  protected focus(r: SceneRow): void {
    this.scene.select(r.id);
    this.#ui.focus(r.id);
  }

  protected bulkVisible(visible: boolean): void {
    for (const r of this.checkedRows()) if (r.conflict === null && r.visible !== visible) void this.catalog.setVisible(r.id, visible);
  }

  /** 一括のアンロックは書けない行を飛ばす(REQ-95)。 */
  protected bulkLock(locked: boolean): void {
    for (const r of this.checkedRows()) if (r.conflict === null && (locked || r.writable)) this.scene.setLocked(r.id, locked);
  }

  protected duplicate(): void {
    void this.catalog.duplicate(this.checkedRows().map((r) => r.id));
  }

  protected openEdit(r: SceneRow): void {
    const handle = this.#site.openContext?.handle;
    if (handle !== undefined) this.editRequest.set({ type: 'edit', row: r, handle });
  }

  /** 削除の確認: 件数、未保存を含むならその警告、書けずに飛ばす件数(機能設計 §13.15.1)。 */
  protected async remove(): Promise<void> {
    const rows = this.checkedRows();
    const targets = rows.filter((r) => r.writable && r.conflict === null);
    const skipped = rows.length - targets.length;
    const lines: string[] = [];
    if (targets.some((r) => r.dirty)) lines.push(this.i18n.t('model3d.confirm.removeUnsaved'));
    if (skipped > 0) lines.push(this.i18n.t('model3d.confirm.removeSkipped', { count: skipped }));
    const ok = await this.#confirm.ask({ title: this.i18n.t('model3d.confirm.removeTitle'), body: this.i18n.t('model3d.confirm.removeBody', { count: targets.length }), lines, confirmLabel: this.i18n.t('dialog.remove') });
    if (ok && targets.length > 0) await this.catalog.remove(targets.map((r) => r.id));
  }
}
