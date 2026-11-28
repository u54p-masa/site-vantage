// 「ライブラリ」の区画(機能設計 §13.13・§13.27、詳細設計 §14.14.8。移植元 MM `right-panel/model3d-library-view.ts` と `app.html` の右パネルの見出し)。ログインとサイトに依らず使える。
// 見出しの検索・カテゴリの行・表示形式・一覧(タイルかリスト)・置き方の案内・操作の行を MM と同じ class と CSS で並べる。アイテムは 3D 表示へのドラッグ元で、型 application/x-sv-library-item に ID だけを載せる。
// 書けないときはカテゴリの操作と操作の行を出さず、閲覧と配置への引き渡しは出す。
import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked, type OnDestroy } from '@angular/core';
import type { LibraryView } from '../../../shared/bridge-api.ts';
import { I18nService } from '../../services/i18n.service.ts';
import { LibraryCatalogService, type LibraryItemView, type LibraryThumbnailSource, categoryDeletionTargets, libraryThumbnailSource } from '../../services/library-catalog.service.ts';
import { Model3dBusyService } from '../../services/model3d-busy.service.ts';
import { Model3dStorageService } from '../../services/model3d-storage.service.ts';
import { NoticeService, storageErrorKey } from '../../services/notice.service.ts';
import { SettingsService } from '../../services/settings.service.ts';
import { acceptedModelFileTypes, fileNameExtension } from '../../view/model3d/file-types.ts';
import { ConfirmRequests } from '../confirm-dialog.ts';
import { ItemDialog, type ItemDialogRequest } from './item-dialog.ts';
import { Model3dIcon } from './model3d-icon.ts';
import { NameDialog } from './name-dialog.ts';
import { rejectPickedModelFile } from './place-dialog.ts';

/** ライブラリのアイテムのドラッグの型(詳細設計 §14.8.2)。 */
export const LIBRARY_ITEM_DRAG_TYPE = 'application/x-sv-library-item';
const VIEW_MODES: readonly LibraryView[] = ['icon-l', 'icon-s', 'list'];
/** カテゴリの削除の確認に出すタイトルの件数。 */
const DELETE_PREVIEW_TITLES = 5;

type NameRequest = { readonly type: 'add' } | { readonly type: 'rename'; readonly from: string };

@Component({
  selector: 'sv-library-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ItemDialog, NameDialog, Model3dIcon, NgTemplateOutlet],
  template: `
    <!-- 見出し(MM app.html の右パネルの見出し: 題・検索窓・空でないときのクリア) -->
    <div class="panel-head lib-head" data-testid="library-panel-head">
      <span class="head-title">{{ i18n.t('model3d.library.title') }}</span>
      <div class="head-search-wrap">
        <input type="text" class="head-search" data-testid="library-search" [placeholder]="i18n.t('model3d.library.search')" [value]="library.query()" (input)="library.query.set($any($event.target).value)" />
        @if (library.query()) {
          <button type="button" class="head-search-clear" data-testid="library-search-clear" [title]="i18n.t('model3d.library.clearSearch')" [attr.aria-label]="i18n.t('model3d.library.clearSearch')" (click)="library.query.set('')"><sv-m3d-icon name="close" /></button>
        }
      </div>
    </div>
    <div class="library">
      <!-- カテゴリ選択 + カテゴリ管理(MM .toolbar) -->
      <div class="toolbar">
        <select class="category-select" data-testid="library-category" (change)="selectCategory($any($event.target).value)">
          <option value="" [selected]="library.category() === null">{{ i18n.t('model3d.library.allCategories') }}</option>
          @for (c of library.categories(); track c) {
            <option [value]="c" [selected]="library.category() === c">{{ c }}</option>
          }
        </select>
        @if (writable()) {
          <button type="button" class="btn btn-sm" data-testid="library-category-add" [title]="i18n.t('model3d.library.addCategory')" [attr.aria-label]="i18n.t('model3d.library.addCategory')" [attr.aria-disabled]="!busy.canWrite() || null" (click)="busy.canWrite() && nameRequest.set({ type: 'add' })">+</button>
          @if (library.category(); as c) {
            <button type="button" class="btn btn-sm" data-testid="library-category-rename" [title]="i18n.t('model3d.library.renameCategory')" [attr.aria-label]="i18n.t('model3d.library.renameCategory')" [attr.aria-disabled]="!busy.canWrite() || null" (click)="busy.canWrite() && nameRequest.set({ type: 'rename', from: c })"><sv-m3d-icon name="pencil" /></button>
            <button type="button" class="btn btn-sm" data-testid="library-category-remove" [title]="i18n.t('model3d.library.removeCategory')" [attr.aria-label]="i18n.t('model3d.library.removeCategory')" [attr.aria-disabled]="!busy.canWrite() || null" (click)="busy.canWrite() && removeCategory(c)"><sv-m3d-icon name="trash" /></button>
          }
        }
      </div>
      <!-- 表示切替(MM .view-switch: 大アイコン・小アイコン・リスト) -->
      <div class="view-switch">
        @for (m of viewModes; track m) {
          <button type="button" class="switch-btn" [attr.data-testid]="'library-view-' + m" [class.active]="viewMode() === m" [attr.aria-pressed]="viewMode() === m" (click)="setView(m)">{{ i18n.t('model3d.library.view.' + viewKey(m)) }}</button>
        }
      </div>
      <!-- アイテム一覧(MM .items-scroll。タイルは .item-grid、リストは .item-list) -->
      <div class="items-scroll" data-testid="library-list">
        @switch (library.listState()) {
          @case ('loading') {
            <p class="status">{{ i18n.t('model3d.library.loading') }}</p>
          }
          @case ('error') {
            <p class="status error">{{ i18n.t('model3d.library.failed') }}</p>
          }
          @default {
            @if (library.visibleItems().length === 0) {
              <p class="status">{{ i18n.t('model3d.library.empty') }}</p>
            } @else if (viewMode() === 'list') {
              <ul class="item-list">
                @for (item of library.visibleItems(); track item.id) {
                  <li class="item-row" draggable="true" data-testid="library-item" [attr.data-id]="item.id" [class.selected]="library.selectedId() === item.id" (click)="library.toggleSelect(item.id)" (dragstart)="dragStart($event, item)">
                    <span class="thumb thumb-row">
                      <ng-container *ngTemplateOutlet="thumbTpl; context: { $implicit: item }" />
                    </span>
                    <div class="item-info">
                      <span class="item-title">{{ item.content.title }}</span>
                      <span class="item-meta" data-testid="library-item-meta">{{ item.content.categoryName }} / {{ item.content.fileName }}</span>
                    </div>
                  </li>
                }
              </ul>
            } @else {
              <div class="item-grid" [class.grid-small]="viewMode() === 'icon-s'">
                @for (item of library.visibleItems(); track item.id) {
                  <div class="item-tile" draggable="true" data-testid="library-item" [attr.data-id]="item.id" [class.selected]="library.selectedId() === item.id" [title]="item.content.title + ' (' + item.content.fileName + ')'" (click)="library.toggleSelect(item.id)" (dragstart)="dragStart($event, item)">
                    <span class="thumb thumb-tile">
                      <ng-container *ngTemplateOutlet="thumbTpl; context: { $implicit: item }" />
                    </span>
                    <span class="tile-title">{{ item.content.title }}</span>
                  </div>
                }
              </div>
            }
          }
        }
      </div>
      <p class="hint">{{ i18n.t('model3d.library.guide') }}</p>
      <!-- アイテム操作(MM .actions: アイテム追加・編集、右端に削除) -->
      @if (writable()) {
        <div class="actions">
          <button type="button" class="btn btn-sm btn-primary" data-testid="library-add" [title]="i18n.t('model3d.library.addTip')" [attr.aria-disabled]="!busy.canWrite() || null" (click)="busy.canWrite() && fileInput.click()">{{ i18n.t('model3d.library.add') }}</button>
          <input #fileInput type="file" hidden data-testid="library-add-file" [accept]="accept" (change)="onPick($event)" />
          <button type="button" class="btn btn-sm" data-testid="library-edit" [title]="i18n.t('model3d.library.editTip')" [attr.aria-disabled]="itemOpDisabled() || null" (click)="edit()">{{ i18n.t('model3d.library.edit') }}</button>
          <span class="spacer"></span>
          <button type="button" class="btn btn-sm btn-danger" data-testid="library-remove" [title]="i18n.t('model3d.library.removeTip')" [attr.aria-disabled]="itemOpDisabled() || null" (click)="removeItem()">{{ i18n.t('model3d.library.removeItem') }}</button>
        </div>
      }
    </div>
    <ng-template #thumbTpl let-item>
      @let source = thumbnailSource(item);
      @if (source.kind === 'thumbnail') {
        <img class="thumb-img" [src]="source.url" alt="" data-testid="library-thumb" (error)="thumbFailed(item.id)" />
      } @else if (source.kind === 'noimage') {
        <img class="thumb-img" [src]="source.url" alt="" data-testid="library-noimage" (error)="noImageAvailable.set(false)" />
      } @else {
        <span class="thumb-ext">{{ extension(item) }}</span>
      }
    </ng-template>
    @if (itemRequest(); as r) {
      <sv-item-dialog [request]="r" (closed)="itemRequest.set(null)" />
    }
    @if (nameRequest(); as n) {
      <sv-name-dialog
        [title]="i18n.t(n.type === 'add' ? 'model3d.library.addCategory' : 'model3d.library.renameCategory')"
        [label]="i18n.t('model3d.library.categoryName')"
        [confirmLabel]="i18n.t(n.type === 'add' ? 'model3d.library.addConfirm' : 'model3d.library.renameConfirm')"
        [initial]="n.type === 'rename' ? n.from : ''"
        [existing]="library.categories()"
        [run]="n.type === 'add' ? addCategory : renameCategory(n.from)"
        (closed)="nameRequest.set(null)"
      />
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; min-height: 0; }
    /* 見出し(MM app.html の .right-panel-header・.header-search ほか) */
    .lib-head { justify-content: flex-start; border-bottom: 1px solid var(--border); }
    .head-title { flex: none; }
    .head-search-wrap { flex: 1; min-width: 40px; display: flex; align-items: center; gap: 2px; margin: 0 6px; }
    .head-search { flex: 1; min-width: 0; height: 24px; box-sizing: border-box; padding: 0 8px; font-size: 12px; font-weight: 400; color: var(--app-fg); background: var(--surface); border: 1px solid var(--border); border-radius: 4px; }
    .head-search-clear { flex: none; display: flex; align-items: center; justify-content: center; width: 20px; height: 20px; padding: 0; color: var(--muted); background: none; border: none; border-radius: 4px; cursor: pointer; }
    .head-search-clear:hover { background: var(--hover-bg); }
    .head-search-clear sv-m3d-icon { width: 13px; height: 13px; }
    /* 本体(MM right-panel/model3d-library-view.ts の styles を写す) */
    .library { display: flex; flex-direction: column; flex: 1; min-height: 0; padding: 8px; box-sizing: border-box; text-align: left; }
    .toolbar { display: flex; align-items: center; gap: 4px; margin-bottom: 6px; }
    .toolbar sv-m3d-icon { width: 1em; height: 1em; }
    .category-select { flex: 1; min-width: 0; padding: 4px 6px; font-size: 12px; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--border); border-radius: 4px; }
    .view-switch { display: flex; margin-bottom: 6px; }
    .switch-btn { flex: 1; padding: 4px 2px; font-size: 11px; color: var(--muted); background: var(--app-bg); border: 1px solid var(--border); cursor: pointer; }
    .switch-btn:first-child { border-radius: 4px 0 0 4px; }
    .switch-btn:last-child { border-radius: 0 4px 4px 0; }
    .switch-btn + .switch-btn { border-left: none; }
    .switch-btn.active { color: var(--accent); background: var(--active-bg); font-weight: 600; }
    .items-scroll { flex: 1; min-height: 0; overflow-y: auto; }
    .status { margin: 12px 4px; font-size: 12px; color: var(--faint); }
    .status.error { color: #d1242f; }
    .item-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(96px, 1fr)); gap: 8px; padding: 2px; }
    .item-grid.grid-small { grid-template-columns: repeat(auto-fill, minmax(64px, 1fr)); gap: 6px; }
    .item-tile { display: flex; flex-direction: column; gap: 4px; padding: 6px; border: 1px solid var(--border); border-radius: 6px; cursor: grab; user-select: none; }
    .item-tile:hover { background: var(--hover-bg); }
    .item-tile.selected { border: 2px solid var(--accent); padding: 5px; }
    .thumb { display: flex; align-items: center; justify-content: center; background: var(--hover-bg); border-radius: 4px; overflow: hidden; }
    .thumb-tile { width: 100%; aspect-ratio: 1; }
    .thumb-row { width: 40px; height: 40px; flex: none; }
    .thumb-img { width: 100%; height: 100%; object-fit: contain; }
    .thumb-ext { font-size: 11px; font-weight: 700; color: var(--faint); text-transform: uppercase; }
    .tile-title { font-size: 11px; line-height: 1.3; word-break: break-all; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
    .grid-small .tile-title { font-size: 10px; }
    .item-list { list-style: none; margin: 0; padding: 0; }
    .item-row { display: flex; align-items: center; gap: 8px; padding: 5px 4px; border: 1px solid transparent; border-bottom: 1px solid var(--border); cursor: grab; user-select: none; }
    .item-row:hover { background: var(--hover-bg); }
    .item-row.selected { border: 1px solid var(--accent); border-radius: 4px; background: var(--active-bg); }
    .item-info { display: flex; flex-direction: column; min-width: 0; }
    .item-title { font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .item-meta { font-size: 11px; color: var(--faint); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .hint { margin: 6px 2px 4px; font-size: 10px; line-height: 1.4; color: var(--faint); }
    .actions { display: flex; align-items: center; gap: 6px; }
    .spacer { flex: 1; }
    .btn[aria-disabled='true'] { opacity: 0.5; cursor: default; }
    .btn-danger { color: #fff; background: #d1242f; border-color: #d1242f; }
    .btn-danger:hover:not([aria-disabled='true']) { background-image: linear-gradient(rgb(0 0 0 / 10%), rgb(0 0 0 / 10%)); }
    .btn:focus-visible { box-shadow: inset 0 0 0 2px var(--accent); outline: none; }
    .btn-primary:focus-visible, .btn-danger:focus-visible { box-shadow: inset 0 0 0 2px var(--surface); }
  `,
})
export class LibraryPanel implements OnDestroy {
  protected readonly i18n = inject(I18nService);
  protected readonly library = inject(LibraryCatalogService);
  protected readonly busy = inject(Model3dBusyService);
  readonly #storage = inject(Model3dStorageService);
  readonly #settings = inject(SettingsService);
  readonly #notices = inject(NoticeService);
  readonly #confirm = inject(ConfirmRequests);
  protected readonly accept = acceptedModelFileTypes().accept;
  protected readonly viewModes = VIEW_MODES;
  protected readonly viewMode = computed(() => this.#settings.settings().model3d.libraryView);
  protected readonly writable = computed(() => this.#storage.status()?.libraryWritable ?? false);
  protected readonly itemRequest = signal<ItemDialogRequest | null>(null);
  protected readonly nameRequest = signal<NameRequest | null>(null);
  /** 編集・削除はアイテムを選んでいて、書き込みの操作の途中でないときだけ押せる。 */
  protected readonly itemOpDisabled = computed(() => this.library.selected() === null || !this.busy.canWrite());
  /** サムネイルの URL(ID → blob の URL)。読めないものは載せず、failed に入れる(既定の画像になる。詳細設計 §14.8.8)。 */
  protected readonly thumbs = signal<ReadonlyMap<string, string>>(new Map());
  protected readonly failed = signal<ReadonlySet<string>>(new Set());
  /** 既定の画像を出せる(出せなければ拡張子のバッジ)。 */
  protected readonly noImageAvailable = signal(true);
  readonly #thumbKeys = new Map<string, string>();

  constructor() {
    void this.library.tabOpened();
    // 取り直しのたびに、版の変わったアイテムのサムネイルを読み直す。
    effect(() => {
      const items = this.library.items();
      untracked(() => this.#syncThumbs(items));
    });
  }

  #syncThumbs(items: readonly LibraryItemView[]): void {
    const live = new Set(items.map((i) => i.id));
    const next = new Map(this.thumbs());
    for (const [id, url] of next) {
      if (!live.has(id)) {
        URL.revokeObjectURL(url);
        next.delete(id);
        this.#thumbKeys.delete(id);
      }
    }
    this.thumbs.set(next);
    for (const item of items) {
      const name = item.content.thumbnailFileName;
      const key = `${item.version}/${name}`;
      if (this.#thumbKeys.get(item.id) === key) continue;
      this.#thumbKeys.set(item.id, key);
      this.#setFailed(item.id, false);
      if (name === null) {
        this.#setThumb(item.id, null);
        continue;
      }
      void this.#storage.readFile({ area: 'library', itemId: item.id, name }).then((res) => {
        if (this.#thumbKeys.get(item.id) !== key) return;
        this.#setThumb(item.id, res.ok ? URL.createObjectURL(new Blob([res.value.bytes as Uint8Array<ArrayBuffer>], { type: 'image/png' })) : null);
        if (!res.ok) this.#setFailed(item.id, true);
      });
    }
  }

  #setThumb(id: string, url: string | null): void {
    this.thumbs.update((m) => {
      const next = new Map(m);
      const old = next.get(id);
      if (old !== undefined) URL.revokeObjectURL(old);
      if (url === null) next.delete(id);
      else next.set(id, url);
      return next;
    });
  }

  #setFailed(id: string, failed: boolean): void {
    if (this.failed().has(id) === failed) return;
    this.failed.update((s) => {
      const next = new Set(s);
      if (failed) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  protected thumbFailed(id: string): void {
    this.#setThumb(id, null);
    this.#setFailed(id, true);
  }

  protected thumbnailSource(item: LibraryItemView): LibraryThumbnailSource {
    return libraryThumbnailSource(item, { thumbnailUrls: this.thumbs(), failed: this.failed(), noImageAvailable: this.noImageAvailable() });
  }

  protected extension(item: LibraryItemView): string {
    return fileNameExtension(item.content.fileName).toUpperCase();
  }

  protected viewKey(mode: LibraryView): string {
    return mode.replace('-', '');
  }

  protected setView(mode: LibraryView): void {
    void this.#settings.setModel3d({ libraryView: mode });
  }

  protected selectCategory(value: string): void {
    this.library.category.set(value === '' ? null : value);
  }

  protected dragStart(e: DragEvent, item: LibraryItemView): void {
    e.dataTransfer?.setData(LIBRARY_ITEM_DRAG_TYPE, item.id);
    if (e.dataTransfer !== null) e.dataTransfer.effectAllowed = 'copy';
  }

  /** アイテム追加: 受け付けるファイルを選んだときだけ追加ダイアログを開く(REQ-125)。 */
  protected onPick(e: Event): void {
    const el = e.target as HTMLInputElement;
    const file = el.files?.[0];
    el.value = '';
    if (file === undefined) return;
    const rejected = rejectPickedModelFile(file);
    if (rejected !== null) {
      this.#notices.report('app:model3d-file', rejected, 1);
      return;
    }
    this.#notices.clear('app:model3d-file');
    this.itemRequest.set({ type: 'add', file });
  }

  protected edit(): void {
    if (this.itemOpDisabled()) return;
    const item = this.library.selected();
    if (item !== null) this.itemRequest.set({ type: 'edit', item });
  }

  protected async removeItem(): Promise<void> {
    if (this.itemOpDisabled()) return;
    const item = this.library.selected();
    if (item === null) return;
    const ok = await this.#confirm.ask({ title: this.i18n.t('model3d.confirm.itemRemoveTitle'), body: this.i18n.t('model3d.confirm.itemRemoveBody', { title: item.content.title }), confirmLabel: this.i18n.t('dialog.remove') });
    if (ok) await this.library.removeItem(item.id);
  }

  protected async removeCategory(name: string): Promise<void> {
    const targets = categoryDeletionTargets(this.library.items(), name);
    const ok =
      targets.length === 0
        ? await this.#confirm.ask({ title: this.i18n.t('model3d.confirm.categoryRemoveTitle'), body: this.i18n.t('model3d.confirm.categoryRemoveBody', { name }), confirmLabel: this.i18n.t('dialog.remove') })
        : await this.#confirm.ask({
            title: this.i18n.t('model3d.confirm.categoryRemoveTitle'),
            body: this.i18n.t('model3d.confirm.categoryRemoveItems', { name, count: targets.length }),
            lines: targets.slice(0, DELETE_PREVIEW_TITLES).map((t) => `・${t.content.title}`),
            confirmLabel: this.i18n.t('dialog.remove'),
            match: name,
            matchLabel: this.i18n.t('model3d.confirm.categoryMatch'),
          });
    if (ok) await this.library.removeCategory(name);
  }

  protected readonly addCategory = async (name: string): Promise<string | null> => {
    const result = await this.library.addCategory(name);
    return result.ok ? null : this.i18n.t(storageErrorKey(result.error) ?? 'model3d.errors.failed');
  };

  protected renameCategory(from: string): (name: string) => Promise<string | null> {
    return async (name) => {
      const result = await this.library.renameCategory(from, name);
      return result.ok ? null : this.i18n.t(storageErrorKey(result.error) ?? 'model3d.errors.failed');
    };
  }

  ngOnDestroy(): void {
    for (const url of this.thumbs().values()) URL.revokeObjectURL(url);
  }
}
