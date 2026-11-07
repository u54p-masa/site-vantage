// 「3D モデル」の区画(機能設計 §13.10・§13.27、詳細設計 §14.14.5。移植元 MM `right-panel/model3d-view.ts` と `app.html` の右パネルの見出し)。
// 見出し(題・検索窓・更新・設定)・保存バー・アイコンのコマンドバー・一覧の帯・行。選んでいるあいだは一覧の下に操作パネル(競合の下書きならその窓)。
// 見た目は MM の同じ class の CSS を写す(色は共通のトークン、MM が固定の色で書く帯と保存バーは同じ値)。無効のボタンは aria-disabled で表し、押下はハンドラの先頭で捨てる。
// 一覧は残りの高さ(最小 160 px)、操作パネルは内容の高さで、パネルの高さの 60% を超えたら中でスクロールする。
import { ModelPhysicsPanel } from './model-physics-panel.ts';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { I18nService } from '../../services/i18n.service.ts';
import { FILE_NAME_ATTRIBUTE } from '../../services/model-load.service.ts';
import { Model3dBusyService } from '../../services/model3d-busy.service.ts';
import { Model3dDrawService } from '../../services/model3d-draw.service.ts';
import { Model3dSceneService, type SceneRow, attributeOf } from '../../services/model3d-scene.service.ts';
import { Model3dStorageService } from '../../services/model3d-storage.service.ts';
import { NoticeService } from '../../services/notice.service.ts';
import { NOTICE_PLACEMENT_LIST, PlacementCatalogService } from '../../services/placement-catalog.service.ts';
import { SettingsService } from '../../services/settings.service.ts';
import { SiteService } from '../../services/site.service.ts';
import { ConfirmRequests } from '../confirm-dialog.ts';
import { LoadErrorDialog } from './load-error-dialog.ts';
import { Model3dIcon } from './model3d-icon.ts';
import { Model3dOpsHost } from './model3d-ops-host.ts';
import { Model3dUiState } from './model3d-ops-panel.ts';
import { Model3dRow } from './model3d-row.ts';
import { Model3dSettingsPanel } from './model3d-settings.ts';
import { NEXT_TITLE_SORT, TITLE_SORT_LABEL_KEYS, type TitleSort } from './model3d-ui.ts';
import { PlaceDialog, type PlaceDialogRequest } from './place-dialog.ts';

/** UTF-16 のコード単位の順(元の並びと同じ比べ方)。 */
const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const SORT_ICONS = { default: 'sortDefault', asc: 'sortAsc', desc: 'sortDesc' } as const;

@Component({
  selector: 'sv-model3d-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Model3dRow, Model3dOpsHost, Model3dSettingsPanel, LoadErrorDialog, PlaceDialog, Model3dIcon, ModelPhysicsPanel],
  template: `
    <div class="panel-head m3d-head" data-testid="model3d-panel-head">
      <span class="head-title">{{ i18n.t('model3d.panel.title') }}</span>
      <div class="head-search-wrap">
        <input type="text" class="head-search" data-testid="model3d-search" [placeholder]="i18n.t('model3d.panel.search')" [value]="query()" (input)="query.set($any($event.target).value)" />
        @if (query()) {
          <button type="button" class="head-search-clear" data-testid="model3d-search-clear" [title]="i18n.t('model3d.panel.clearSearch')" [attr.aria-label]="i18n.t('model3d.panel.clearSearch')" (click)="query.set('')"><sv-m3d-icon name="close" /></button>
        }
      </div>
      <button type="button" class="head-btn" data-testid="model3d-refresh" [title]="i18n.t('model3d.panel.refresh')" [attr.aria-label]="i18n.t('model3d.panel.refresh')" [attr.aria-disabled]="catalog.listState() === 'loading' || null" (click)="refresh()"><sv-m3d-icon name="refresh" /></button>
      <button type="button" class="head-btn" data-testid="model3d-settings-open" [class.on]="settingsOpen()" [title]="i18n.t('model3d.panel.settings')" [attr.aria-label]="i18n.t('model3d.panel.settings')" [attr.aria-expanded]="settingsOpen()" (pointerdown)="$event.stopPropagation()" (click)="settingsOpen.set(!settingsOpen())"><sv-m3d-icon name="settings" /></button>
    </div>
    @if (settingsOpen()) {
      <sv-model3d-settings (closed)="settingsOpen.set(false)" />
    }
    <div class="site-models">
      <!-- 保存バー(MM .save-bar)。配置に書けないときは描かない(MM の編集の役割 B を満たさないときと同じ) -->
      @if (placementsWritable()) {
        <button type="button" class="save-bar" data-testid="model3d-save-all" [class.need-save]="scene.dirtyCount() > 0" [attr.aria-disabled]="saveDisabled() || null" (click)="saveAll()">
          {{ i18n.t(scene.dirtyCount() > 0 ? 'model3d.panel.saveDirty' : 'model3d.panel.saveClean') }}
        </button>
      }
      <!-- コマンドバー(MM .command-bar): 全選択・全解除・並べ替えは左、表示・非表示と書き込みの操作は右 -->
      <div class="command-bar">
        <button type="button" class="cmd-btn" data-testid="model3d-select-all" [title]="i18n.t('model3d.panel.selectAll')" [attr.aria-label]="i18n.t('model3d.panel.selectAll')" (click)="selectAll()"><sv-m3d-icon name="selectAll" /></button>
        <button type="button" class="cmd-btn" data-testid="model3d-clear-selection" [title]="i18n.t('model3d.panel.clearSelection')" [attr.aria-label]="i18n.t('model3d.panel.clearSelection')" [attr.aria-disabled]="noneChecked() || null" (click)="clearChecked()"><sv-m3d-icon name="clearSelection" /></button>
        <span class="group-gap"></span>
        <button type="button" class="cmd-btn" data-testid="model3d-sort" [class.title-sort-active]="sort() !== 'default'" [attr.data-sort]="sort()" [title]="i18n.t(sortLabelKey())" [attr.aria-label]="i18n.t(sortLabelKey())" (click)="sort.set(nextSort[sort()])"><sv-m3d-icon [name]="sortIcons[sort()]" /></button>
        <span class="spacer"></span>
        <button type="button" class="cmd-btn" data-testid="model3d-bulk-show" [title]="i18n.t('model3d.panel.show')" [attr.aria-label]="i18n.t('model3d.panel.show')" [attr.aria-disabled]="noneChecked() || null" (click)="bulkVisible(true)"><sv-m3d-icon name="show" /></button>
        <button type="button" class="cmd-btn" data-testid="model3d-bulk-hide" [title]="i18n.t('model3d.panel.hide')" [attr.aria-label]="i18n.t('model3d.panel.hide')" [attr.aria-disabled]="noneChecked() || null" (click)="bulkVisible(false)"><sv-m3d-icon name="hide" /></button>
        @if (placementsWritable()) {
          <span class="group-gap"></span>
          <button type="button" class="cmd-btn" data-testid="model3d-bulk-unlock" [title]="i18n.t('model3d.panel.unlock')" [attr.aria-label]="i18n.t('model3d.panel.unlock')" [attr.aria-disabled]="noneChecked() || null" (click)="bulkLock(false)"><sv-m3d-icon name="unlock" /></button>
          <button type="button" class="cmd-btn" data-testid="model3d-bulk-lock" [title]="i18n.t('model3d.panel.lock')" [attr.aria-label]="i18n.t('model3d.panel.lock')" [attr.aria-disabled]="noneChecked() || null" (click)="bulkLock(true)"><sv-m3d-icon name="lock" /></button>
          <span class="group-gap"></span>
          <button type="button" class="cmd-btn" data-testid="model3d-bulk-duplicate" [title]="i18n.t('model3d.panel.duplicate')" [attr.aria-label]="i18n.t('model3d.panel.duplicate')" [attr.aria-disabled]="writeDisabled() || null" (click)="duplicate()"><sv-m3d-icon name="duplicate" /></button>
          <span class="group-gap"></span>
          <button type="button" class="cmd-btn" data-testid="model3d-bulk-remove" [title]="i18n.t('model3d.panel.remove')" [attr.aria-label]="i18n.t('model3d.panel.remove')" [attr.aria-disabled]="writeDisabled() || null" (click)="remove()"><sv-m3d-icon name="remove" /></button>
        }
      </div>
      @if (readOnly()) {
        <div class="list-warn-bar" role="status" data-testid="model3d-readonly">{{ i18n.t('model3d.panel.readOnly') }}</div>
      }
      @if (listError()) {
        <div class="list-error-bar" role="status" data-testid="model3d-list-error">{{ i18n.t('model3d.panel.listFailed') }}</div>
      }
      @if (referenceMissing()) {
        <div class="list-warn-bar" role="status" data-testid="model3d-no-reference">{{ i18n.t('model3d.panel.noReference') }}</div>
      }
      @if (catalog.unreadableCount() > 0) {
        <div class="list-warn-bar" role="status">{{ i18n.t('model3d.panel.unreadable', { count: catalog.unreadableCount() }) }}</div>
      }
      @if (catalog.listState() === 'loading') {
        <p class="loading-band" role="status" data-testid="model3d-list-loading"><sv-m3d-icon class="spinner" name="spinner" />{{ i18n.t('model3d.panel.loading') }}</p>
      }
      <div class="model-list" data-testid="model3d-list" (scroll)="listScrolled()">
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
            (drawEdit)="drawEdit(r)"
            (details)="errorRow.set(r)"
          />
        } @empty {
          @if (catalog.listState() === 'ready') {
            <p class="status">{{ i18n.t('model3d.panel.empty') }}</p>
          }
        }
      </div>
    </div>
    @if (scene.selected()) {
      <div class="ops">
        <!-- 宿の切り替え(機能設計 §64.2): 埋め込みなら宿の中身、切り離しているなら「切り離し中」の行と「戻す」 -->
        @if (floating()) {
          <div class="floating-note" data-testid="model3d-floating-note">
            <span>{{ i18n.t('model3d.dock.note') }}</span>
            <button type="button" class="cmd-btn" data-testid="model3d-panel-dock-here" [title]="i18n.t('model3d.dock.dock')" [attr.aria-label]="i18n.t('model3d.dock.dock')" (click)="dock()"><sv-m3d-icon name="dock" /></button>
          </div>
        } @else {
          <sv-model3d-ops-host [floating]="false" />
        }
      </div>
    }
    <!-- 簡易物理(機能設計 §65.4): 選んだモデルに依らない節なので、操作パネルの宿の外で区画の最下部に置く -->
    <sv-model-physics-panel />
    @if (errorRow(); as e) {
      <sv-load-error-dialog [row]="e" (closed)="errorRow.set(null)" />
    }
    @if (editRequest(); as r) {
      <sv-place-dialog [request]="r" (closed)="editRequest.set(null)" />
    }
  `,
  styles: `
    :host { position: relative; display: flex; flex-direction: column; min-height: 0; }
    /* 見出し(MM app.html の .right-panel-header・.header-search-wrap・.header-search・.header-search-clear) */
    .m3d-head { justify-content: flex-start; gap: 0; border-bottom: 1px solid var(--border); }
    .head-title { flex: none; }
    .head-search-wrap { flex: 1; min-width: 40px; display: flex; align-items: center; gap: 2px; margin: 0 6px; }
    .head-search { flex: 1; min-width: 0; height: 24px; box-sizing: border-box; padding: 0 8px; font-size: 12px; font-weight: 400; color: var(--app-fg); background: var(--surface); border: 1px solid var(--border); border-radius: 4px; }
    .head-search-clear { flex: none; display: flex; align-items: center; justify-content: center; width: 20px; height: 20px; padding: 0; color: var(--muted); background: none; border: none; border-radius: 4px; cursor: pointer; }
    .head-search-clear:hover { background: var(--hover-bg); }
    .head-search-clear sv-m3d-icon { width: 13px; height: 13px; }
    .head-btn { flex: none; display: flex; align-items: center; justify-content: center; width: 28px; height: 28px; padding: 0; color: var(--app-fg); background: none; border: none; border-radius: 4px; cursor: pointer; }
    .head-btn:hover:not([aria-disabled='true']) { background: var(--hover-bg); }
    .head-btn.on { color: var(--accent); }
    .head-btn[aria-disabled='true'] { opacity: 0.4; cursor: default; }
    .head-btn sv-m3d-icon { width: 16px; height: 16px; }
    .site-models { display: flex; flex-direction: column; flex: 1 1 auto; min-height: 160px; padding: 0; box-sizing: border-box; text-align: left; }
    /* 保存バー(MM .save-bar。未保存のときの赤は MM と同じ固定の値) */
    .save-bar { flex: none; width: 100%; padding: 7px 8px; margin: 0; font-size: 11px; text-align: center; color: var(--muted); background: var(--hover-bg); border: none; border-bottom: 1px solid var(--border); border-radius: 0; cursor: default; }
    .save-bar.need-save { color: #d1242f; background: rgba(209, 36, 47, 0.12); border-color: #d1242f; cursor: pointer; transition: transform 0.05s ease, background-color 0.1s ease; }
    .save-bar.need-save:hover { background: rgba(209, 36, 47, 0.2); }
    .save-bar.need-save:active { transform: scale(0.98); background: rgba(209, 36, 47, 0.28); }
    .save-bar.need-save[aria-disabled='true'] { opacity: 0.6; cursor: default; }
    /* 一覧の帯(MM .list-error-bar・.list-warn-bar・.loading-band。色は MM と同じ固定の値) */
    .list-error-bar { flex: none; padding: 7px 8px; font-size: 11px; text-align: center; color: #fff; background: #8f1420; cursor: default; }
    .list-warn-bar { flex: none; padding: 7px 8px; font-size: 11px; text-align: center; color: #2b1a00; background: #f0b429; cursor: default; }
    .loading-band { flex: none; display: flex; align-items: center; gap: 6px; margin: 0; padding: 7px 8px; font-size: 12px; color: var(--muted); }
    .loading-band .spinner { width: 16px; height: 16px; color: var(--accent); animation: m3d-spin 0.8s linear infinite; }
    @keyframes m3d-spin { to { transform: rotate(360deg); } }
    /* コマンドバー(MM .command-bar・.cmd-btn・.group-gap) */
    .command-bar { flex: none; display: flex; flex-wrap: wrap; justify-content: flex-end; align-items: center; gap: 2px; margin: 8px 8px 6px; }
    .cmd-btn { display: flex; align-items: center; justify-content: center; width: 26px; height: 26px; padding: 0; color: var(--muted); background: none; border: 1px solid var(--border); border-radius: 4px; cursor: pointer; transition: transform 0.05s ease, background-color 0.1s ease, border-color 0.1s ease, color 0.1s ease; }
    .cmd-btn:hover:not([aria-disabled='true']) { color: var(--accent); border-color: var(--accent); background: var(--hover-bg); }
    .cmd-btn:active:not([aria-disabled='true']) { transform: scale(0.9); background: var(--active-bg); }
    .cmd-btn.title-sort-active { color: var(--accent); border-color: var(--accent); }
    .cmd-btn[aria-disabled='true'] { opacity: 0.4; cursor: default; }
    .save-bar:focus-visible, .cmd-btn:focus-visible, .head-btn:focus-visible { box-shadow: inset 0 0 0 2px var(--accent); outline: none; }
    .spacer { flex: 1; }
    .group-gap { flex: none; width: 4px; }
    /* 一覧(MM .model-list。上端の線は行の下線と同じ) */
    .model-list { flex: 1; min-height: 0; margin: 0; padding: 0; border-top: 1px solid var(--border); overflow-y: auto; overflow-anchor: none; }
    .status { margin: 12px 4px; font-size: 12px; color: var(--faint); }
    .floating-note { display: flex; align-items: center; justify-content: space-between; gap: 6px; padding: 8px; font-size: 12px; color: var(--muted); }
    .ops { flex: none; max-height: 60%; overflow-y: auto; border-top: 1px solid var(--border); }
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
  /** 操作パネルを切り離しているか(機能設計 §64.2)。 */
  protected readonly floating = computed(() => this.#settings.settings().panels.model3d.dock === 'float');
  readonly #ui = inject(Model3dUiState);
  readonly #draw = inject(Model3dDrawService, { optional: true });
  readonly #confirm = inject(ConfirmRequests);
  protected readonly nextSort = NEXT_TITLE_SORT;
  protected readonly sortIcons = SORT_ICONS;
  protected readonly query = signal('');
  protected readonly sort = signal<TitleSort>('default');
  protected readonly sortLabelKey = computed(() => TITLE_SORT_LABEL_KEYS[this.sort()]);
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
    if (order === 'default') return rows;
    const sign = order === 'asc' ? 1 : -1;
    return [...rows].sort((a, b) => sign * compareText(a.working.title, b.working.title) || compareText(a.id, b.id));
  });
  protected readonly checkedRows = computed(() => {
    const checked = this.scene.checked();
    return this.visibleRows().filter((r) => checked.has(r.id));
  });
  protected readonly noneChecked = computed(() => this.checkedRows().length === 0);
  /** 複製・削除は、チェックが無いか書き込みの操作の途中なら押せない。 */
  protected readonly writeDisabled = computed(() => this.noneChecked() || !this.busy.canWrite());
  protected readonly saveDisabled = computed(() => this.scene.dirtyCount() === 0 || !this.busy.canWrite() || this.catalog.saving());
  /** 参照アイテム未設定の帯(MM REQ-56): 同時変形が ON で、動く行があるのに参照アイテムがそのどれでもない。 */
  protected readonly referenceMissing = computed(() => {
    if (!this.simultaneous()) return false;
    const moving = this.scene.rows().filter((r) => r.visible && !r.locked && r.conflict === null);
    return moving.length > 0 && !moving.some((r) => r.id === this.scene.simultaneousRef());
  });

  /** 一覧のスクロールで行のアイコンの拡大を閉じる。 */
  protected listScrolled(): void {
    this.#ui.listScrolled.update((n) => n + 1);
  }

  protected refresh(): void {
    if (this.catalog.listState() === 'loading') return;
    void this.catalog.refresh();
  }

  protected saveAll(): void {
    if (this.saveDisabled()) return;
    void this.catalog.save();
  }

  /** すべて選択: 検索で絞り込んだ行を全部チェックする(MM `selectAll`)。 */
  protected selectAll(): void {
    this.scene.setChecked(this.visibleRows().map((r) => r.id));
  }

  /** すべて解除(MM `onClickClearChecked`)。 */
  protected clearChecked(): void {
    if (this.noneChecked()) return;
    this.scene.setChecked([]);
  }

  protected focus(r: SceneRow): void {
    this.scene.select(r.id);
    this.#ui.focus(r.id);
  }

  protected bulkVisible(visible: boolean): void {
    if (this.noneChecked()) return;
    for (const r of this.checkedRows()) if (r.conflict === null && r.visible !== visible) void this.catalog.setVisible(r.id, visible);
  }

  /** 一括のアンロックは書けない行を飛ばす(REQ-95)。 */
  protected bulkLock(locked: boolean): void {
    if (this.noneChecked()) return;
    for (const r of this.checkedRows()) if (r.conflict === null && (locked || r.writable)) this.scene.setLocked(r.id, locked);
  }

  protected duplicate(): void {
    if (this.writeDisabled()) return;
    void this.catalog.duplicate(this.checkedRows().map((r) => r.id));
  }

  /** 描画を編集(詳細設計 §69.9)。描画のサービスが無ければ何もしない。 */
  protected drawEdit(r: SceneRow): void {
    void this.#draw?.edit(r.id);
  }

  protected openEdit(r: SceneRow): void {
    const handle = this.#site.openContext?.handle;
    if (handle !== undefined) this.editRequest.set({ type: 'edit', row: r, handle });
  }

  /** 削除の確認: 件数、未保存を含むならその警告、書けずに飛ばす件数(機能設計 §13.15.1)。 */
  protected async remove(): Promise<void> {
    if (this.writeDisabled()) return;
    const rows = this.checkedRows();
    const targets = rows.filter((r) => r.writable && r.conflict === null);
    const skipped = rows.length - targets.length;
    const lines: string[] = [];
    if (targets.some((r) => r.dirty)) lines.push(this.i18n.t('model3d.confirm.removeUnsaved'));
    if (skipped > 0) lines.push(this.i18n.t('model3d.confirm.removeSkipped', { count: skipped }));
    const ok = await this.#confirm.ask({ title: this.i18n.t('model3d.confirm.removeTitle'), body: this.i18n.t('model3d.confirm.removeBody', { count: targets.length }), lines, confirmLabel: this.i18n.t('dialog.remove') });
    if (ok && targets.length > 0) await this.catalog.remove(targets.map((r) => r.id));
  }

  /** 切り離した操作パネルを区画へ戻す(機能設計 §64.4)。 */
  protected dock(): void {
    void this.#settings.patch({ panels: { model3d: { dock: 'embed' } } });
  }
}
