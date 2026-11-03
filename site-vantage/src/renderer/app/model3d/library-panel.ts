// 「ライブラリ」のタブ(機能設計 §13.13。移植元 MM `right-panel/model3d-library-view.ts`)。ログインとサイトに依らず使える。
// 検索・カテゴリの行・表示形式・一覧・置き方の案内・操作の行。アイテムは 3D 表示へのドラッグ元で、型 application/x-sv-library-item に ID だけを載せる。
// 書けないときはカテゴリの操作と操作の行を出さず、閲覧と配置への引き渡しは出す。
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
  imports: [ItemDialog, NameDialog],
  template: `
    <div class="tools">
      <input type="search" class="search" data-testid="library-search" [placeholder]="i18n.t('model3d.library.search')" [value]="library.query()" (input)="library.query.set($any($event.target).value)" />
    </div>
    <div class="tools">
      <select class="grow" data-testid="library-category" (change)="selectCategory($any($event.target).value)">
        <option value="" [selected]="library.category() === null">{{ i18n.t('model3d.library.allCategories') }}</option>
        @for (c of library.categories(); track c) {
          <option [value]="c" [selected]="library.category() === c">{{ c }}</option>
        }
      </select>
      @if (writable()) {
        <button type="button" class="btn btn-sm" data-testid="library-category-add" [disabled]="!busy.canWrite()" (click)="nameRequest.set({ type: 'add' })">+</button>
        @if (library.category(); as c) {
          <button type="button" class="btn btn-sm" data-testid="library-category-rename" [disabled]="!busy.canWrite()" (click)="nameRequest.set({ type: 'rename', from: c })">{{ i18n.t('model3d.library.rename') }}</button>
          <button type="button" class="btn btn-sm" data-testid="library-category-remove" [disabled]="!busy.canWrite()" (click)="removeCategory(c)">{{ i18n.t('model3d.library.remove') }}</button>
        }
      }
    </div>
    <div class="tools">
      @for (m of viewModes; track m) {
        <button type="button" class="btn btn-sm" [class.on]="viewMode() === m" (click)="setView(m)">{{ i18n.t('model3d.library.view.' + viewKey(m)) }}</button>
      }
    </div>
    <div class="list" [class]="'list ' + viewMode()" data-testid="library-list">
      @switch (library.listState()) {
        @case ('loading') {
          <p class="status-text">{{ i18n.t('model3d.library.loading') }}</p>
        }
        @case ('error') {
          <p class="status-text error">{{ i18n.t('model3d.library.failed') }}</p>
        }
        @default {
          @for (item of library.visibleItems(); track item.id) {
            <button type="button" class="item" draggable="true" data-testid="library-item" [attr.data-id]="item.id" [class.selected]="library.selectedId() === item.id" (click)="library.toggleSelect(item.id)" (dragstart)="dragStart($event, item)">
              <span class="thumb">
                @let source = thumbnailSource(item);
                @if (source.kind === 'thumbnail') {
                  <img [src]="source.url" alt="" data-testid="library-thumb" (error)="thumbFailed(item.id)" />
                } @else if (source.kind === 'noimage') {
                  <img [src]="source.url" alt="" data-testid="library-noimage" (error)="noImageAvailable.set(false)" />
                } @else {
                  <span class="badge">{{ extension(item) }}</span>
                }
              </span>
              <span class="name">{{ item.content.title }}</span>
            </button>
          } @empty {
            <p class="status-text">{{ i18n.t('model3d.library.empty') }}</p>
          }
        }
      }
    </div>
    <p class="guide">{{ i18n.t('model3d.library.guide') }}</p>
    @if (writable()) {
      <div class="tools ops">
        <button type="button" class="btn btn-primary" data-testid="library-add" [disabled]="!busy.canWrite()" (click)="fileInput.click()">{{ i18n.t('model3d.library.add') }}</button>
        <input #fileInput type="file" hidden data-testid="library-add-file" [accept]="accept" (change)="onPick($event)" />
        <button type="button" class="btn" data-testid="library-edit" [disabled]="library.selected() === null || !busy.canWrite()" (click)="edit()">{{ i18n.t('model3d.library.edit') }}</button>
        <button type="button" class="btn btn-danger" data-testid="library-remove" [disabled]="library.selected() === null || !busy.canWrite()" (click)="removeItem()">{{ i18n.t('model3d.library.removeItem') }}</button>
      </div>
    }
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
    :host { display: flex; flex-direction: column; min-height: 0; font-size: 12px; }
    .tools { flex: none; display: flex; gap: 4px; padding: 4px 8px; }
    .search, select { flex: 1; min-width: 0; padding: 3px 6px; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--control-border); border-radius: 4px; }
    .on { color: var(--accent); border-color: var(--accent); }
    .list { flex: 1; min-height: 120px; overflow-y: auto; padding: 4px 8px; display: grid; gap: 6px; align-content: start; }
    .list.icon-l { grid-template-columns: repeat(auto-fill, minmax(110px, 1fr)); }
    .list.icon-s { grid-template-columns: repeat(auto-fill, minmax(70px, 1fr)); }
    .list.list { grid-template-columns: 1fr; }
    .item { display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 6px; color: var(--app-fg); background: none; border: 1px solid var(--border); border-radius: 4px; cursor: pointer; }
    .list.list .item { flex-direction: row; padding: 3px 6px; }
    .item:hover { background: var(--hover-bg); }
    .item.selected { border: 2px solid var(--accent); background: var(--active-bg); }
    .thumb { display: flex; align-items: center; justify-content: center; width: 80px; height: 80px; background: var(--surface); border-radius: 3px; overflow: hidden; }
    .list.icon-s .thumb { width: 48px; height: 48px; }
    .list.list .thumb { width: 24px; height: 24px; }
    .thumb img { width: 100%; height: 100%; object-fit: contain; }
    .badge { font-size: 10px; font-weight: 700; color: var(--muted); }
    .name { max-width: 100%; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
    .status-text { grid-column: 1 / -1; color: var(--muted); }
    .error { color: var(--state-danger-text); }
    .guide { flex: none; margin: 4px 8px; color: var(--muted); }
    .ops { padding-bottom: 8px; }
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
    const item = this.library.selected();
    if (item !== null) this.itemRequest.set({ type: 'edit', item });
  }

  protected async removeItem(): Promise<void> {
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
