// ライブラリの目録(詳細設計 §14.8.1、機能設計 §13.13・§13.22。移植元 MM `cad-library.service.ts`・`library-category-delete.ts`)。
// アイテムとカテゴリの写し、目録の版、選択、絞り込みを持つ。取り直しはタブを開いたとき・保存先の変更の通知・書き込みの後。
import { computed, signal } from '@angular/core';
import type { FileRole, LibraryItem, LibraryItemInput, LibraryListing, LibraryPutResult, VersionedDto } from '../../shared/model3d-api.ts';
import { err, ok, type ErrorKind, type Result } from '../../shared/result.ts';
import type { Model3dBusyService } from './model3d-busy.service.ts';
import type { Model3dStorageService, PrepareStep } from './model3d-storage.service.ts';
import type { NoticeService } from './notice.service.ts';

export const NOTICE_LIBRARY = 'app:model3d-library';
export const NOTICE_CATEGORY = 'app:model3d-category';

export type LibraryItemView = VersionedDto<LibraryItem>;
export type LibraryListState = 'idle' | 'loading' | 'ready' | 'error';

/** 一覧の並び(タイトルの ja ロケール昇順。MM `compareLibraryItemsByTitle`)。 */
export function compareItemsByTitle(a: LibraryItemView, b: LibraryItemView): number {
  return a.content.title.localeCompare(b.content.title, 'ja');
}

/** カテゴリの削除の対象(一覧の並び)。 */
export function categoryDeletionTargets(items: readonly LibraryItemView[], categoryName: string): LibraryItemView[] {
  return items.filter((i) => i.content.categoryName === categoryName).sort(compareItemsByTitle);
}

/** タイトルかファイル名の部分一致(大文字と小文字を区別しない)。 */
export function matchesQuery(item: LibraryItemView, query: string): boolean {
  const q = query.trim().toLowerCase();
  return q === '' || item.content.title.toLowerCase().includes(q) || item.content.fileName.toLowerCase().includes(q);
}

/** 登録・編集で送るファイル。 */
/**
 * アプリが持つ既定の画像(MM のテナント共通の noimage.png に当たる。詳細設計 §14.8.8)。保存先に置かず、CSP の img-src data: で出す。
 * 灰の枠と山と太陽の線画で、ライトとダークのどちらの背景でも見える中間の灰にする。
 */
export const NO_IMAGE_URL =
  'data:image/svg+xml;charset=utf-8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect x="6" y="10" width="52" height="44" rx="4" fill="none" stroke="#8a8f98" stroke-width="3"/><circle cx="22" cy="24" r="5" fill="#8a8f98"/><path d="M10 48l14-14 10 10 8-8 12 12" fill="none" stroke="#8a8f98" stroke-width="3" stroke-linejoin="round"/></svg>',
  );

/** 一覧の行・タイルが出す画像(MM `cad/library-thumbnail-source.ts` の写し)。 */
export type LibraryThumbnailSource = { readonly kind: 'thumbnail'; readonly url: string } | { readonly kind: 'noimage'; readonly url: string } | { readonly kind: 'ext' };

/** 画像を決めるのに読むパネルの値。 */
export interface LibraryThumbnailInputs {
  /** 読めたサムネイルの URL(アイテム ID → URL)。 */
  readonly thumbnailUrls: ReadonlyMap<string, string>;
  /** サムネイルを読めなかった(保存先から読めない・img の読み込みの失敗)アイテムの ID。 */
  readonly failed: ReadonlySet<string>;
  /** 既定の画像を出せる(img の読み込みに失敗していない)。 */
  readonly noImageAvailable: boolean;
}

/**
 * アイテムの画像を決める純関数(詳細設計 §14.8.8)。サムネイルがあり URL があればそれ、読んでいる間は拡張子のバッジ。
 * サムネイルが無い・読めなかったなら既定の画像(MM は読めないサムネイルを拡張子のバッジにするが、機能設計 §13.13 に従う)。既定の画像を出せなければ拡張子のバッジ。
 */
export function libraryThumbnailSource(item: LibraryItemView, inputs: LibraryThumbnailInputs): LibraryThumbnailSource {
  if (item.content.thumbnailFileName !== null && !inputs.failed.has(item.id)) {
    const url = inputs.thumbnailUrls.get(item.id);
    return url === undefined ? { kind: 'ext' } : { kind: 'thumbnail', url };
  }
  return inputs.noImageAvailable ? { kind: 'noimage', url: NO_IMAGE_URL } : { kind: 'ext' };
}

export interface ItemFile {
  readonly name: string;
  readonly bytes: Uint8Array;
}

export interface ItemWrite {
  readonly content: LibraryItemInput;
  /** 新しく作るカテゴリ名(既存のカテゴリなら null)。 */
  readonly createCategory: string | null;
  /** 登録は必須、編集は差し替えるときだけ。 */
  readonly model?: ItemFile;
  readonly thumbnail?: ItemFile;
}

export interface LibraryCatalogDeps {
  readonly storage: Pick<Model3dStorageService, 'api' | 'run' | 'onChanged'>;
  readonly busy: Pick<Model3dBusyService, 'acquire'>;
  readonly notices: Pick<NoticeService, 'report' | 'reportStorage' | 'clear'>;
}

export class LibraryCatalogService {
  readonly #deps: LibraryCatalogDeps;
  #opened = false;
  #generation = 0;

  readonly items = signal<readonly LibraryItemView[]>([]);
  readonly categories = signal<readonly string[]>([]);
  readonly catalogVersion = signal<string | null>(null);
  readonly unreadableCount = signal(0);
  readonly hiddenCount = signal(0);
  readonly listState = signal<LibraryListState>('idle');
  readonly listError = signal<ErrorKind | null>(null);
  readonly selectedId = signal<string | null>(null);
  readonly selected = computed(() => this.items().find((i) => i.id === this.selectedId()) ?? null);
  /** カテゴリの絞り込み(null はすべて)。 */
  readonly category = signal<string | null>(null);
  readonly query = signal('');
  /** 一覧に出すアイテム(検索は全カテゴリを横断する)。 */
  readonly visibleItems = computed(() => {
    const q = this.query();
    const c = this.category();
    return this.items().filter((i) => (q.trim() !== '' ? matchesQuery(i, q) : c === null || i.content.categoryName === c));
  });

  constructor(deps: LibraryCatalogDeps) {
    this.#deps = deps;
    deps.storage.onChanged((event) => {
      if (event.area === 'library' && this.#opened) void this.refresh();
    });
  }

  /** タブを開いた。 */
  tabOpened(): Promise<void> {
    this.#opened = true;
    return this.refresh();
  }

  /** 取り直す。失敗しても一覧の文言を替えるだけ。 */
  async refresh(): Promise<void> {
    const generation = ++this.#generation;
    if (this.listState() !== 'ready') this.listState.set('loading');
    let result: Result<LibraryListing>;
    try {
      result = await this.#deps.storage.api.libraryList();
    } catch {
      result = err('outcomeUnknown');
    }
    if (generation !== this.#generation) return;
    if (!result.ok) {
      this.listState.set('error');
      this.listError.set(result.error.kind);
      return;
    }
    const listing = result.value;
    this.items.set([...listing.items].sort(compareItemsByTitle));
    this.categories.set(listing.categories);
    this.catalogVersion.set(listing.catalogVersion);
    this.unreadableCount.set(listing.unreadable.length);
    this.hiddenCount.set(listing.hiddenCount);
    this.listError.set(null);
    this.listState.set('ready');
    // 取り直しで消えた選択・絞り込みを外す。
    if (this.selectedId() !== null && !listing.items.some((i) => i.id === this.selectedId())) this.selectedId.set(null);
    if (this.category() !== null && !listing.categories.includes(this.category()!)) this.category.set(null);
  }

  /** アイテムを押す: 選び、選んでいるものなら外す。 */
  toggleSelect(id: string): void {
    this.selectedId.set(this.selectedId() === id ? null : id);
  }

  #filesOf(write: ItemWrite): PrepareStep[] {
    const steps: PrepareStep[] = [];
    const file = (f: ItemFile, role: FileRole): PrepareStep => ({ type: 'file', area: { kind: 'library' }, role, name: f.name, bytes: f.bytes });
    if (write.model !== undefined) steps.push(file(write.model, 'model'));
    if (write.thumbnail !== undefined) steps.push(file(write.thumbnail, 'thumbnail'));
    return steps;
  }

  /** 登録(機能設計 §13.22.1)。成功で取り直して選ぶ。失敗はダイアログが出す。 */
  async register(write: ItemWrite): Promise<Result<string>> {
    if (write.model === undefined) return err('invalidArgument');
    const result = await this.#deps.storage.run<LibraryPutResult>('register', {
      prepare: this.#filesOf(write),
      publish: (opId) => this.#deps.storage.api.libraryPut(null, write.content, null, write.createCategory, opId),
    });
    if (!result.ok) return result;
    await this.refresh();
    this.selectedId.set(result.value.id);
    return ok(result.value.id);
  }

  /** 編集(機能設計 §13.22.2)。読んだ版を添える。 */
  async edit(id: string, write: ItemWrite): Promise<Result<void>> {
    const item = this.items().find((i) => i.id === id);
    if (item === undefined) return err('notFound');
    const result = await this.#deps.storage.run<LibraryPutResult>('itemEdit', {
      prepare: this.#filesOf(write),
      publish: (opId) => this.#deps.storage.api.libraryPut(id, write.content, item.version, write.createCategory, opId),
    });
    if (!result.ok) return result;
    await this.refresh();
    return ok(undefined);
  }

  /** アイテムの削除(確認の後)。ファイルが残ったときはその旨を知らせる。 */
  async removeItem(id: string): Promise<Result<void>> {
    const item = this.items().find((i) => i.id === id);
    if (item === undefined) return err('notFound');
    const lease = this.#deps.busy.acquire('itemRemove', 'remove');
    if (lease === null) return err('busy');
    let result: Result<{ readonly filesLeft: boolean }>;
    try {
      result = await this.#call(() => this.#deps.storage.api.libraryRemove(id, item.version));
    } finally {
      lease.release();
    }
    if (!result.ok) {
      this.#deps.notices.reportStorage(NOTICE_LIBRARY, result.error, () => void this.removeItem(id));
      return err(result.error.kind);
    }
    this.#deps.notices.clear(NOTICE_LIBRARY);
    if (result.value.filesLeft) this.#deps.notices.report(NOTICE_LIBRARY, 'bulkResult', 1, { succeeded: 1, failed: 0, titles: '', filesLeft: 1, conflict: 0 });
    await this.refresh();
    return ok(undefined);
  }

  async #call<V>(call: () => Promise<Result<V>>): Promise<Result<V>> {
    try {
      return await call();
    } catch {
      return err('outcomeUnknown');
    }
  }

  /** カテゴリの追加・名前の変更。失敗は呼び手(ダイアログ)が出す。 */
  async addCategory(name: string): Promise<Result<void>> {
    return this.#categoryOp(() => this.#deps.storage.api.categoryAdd(name));
  }

  async renameCategory(from: string, to: string): Promise<Result<void>> {
    // 絞り込みは取り直しの前に新しい名前へ移す(取り直しは一覧に無い絞り込みを外すため、後で移すと「すべて」に戻ってしまう)。
    return this.#categoryOp(async () => {
      const renamed = await this.#deps.storage.api.categoryRename(from, to);
      if (renamed.ok && this.category() === from) this.category.set(to);
      return renamed;
    });
  }

  async #categoryOp(call: () => Promise<Result<string>>): Promise<Result<void>> {
    const lease = this.#deps.busy.acquire('category', 'category');
    if (lease === null) return err('busy');
    let result: Result<string>;
    try {
      result = await this.#call(call);
    } finally {
      lease.release();
    }
    if (!result.ok) return err(result.error.kind);
    await this.refresh();
    return ok(undefined);
  }

  /** カテゴリの削除(確認の後)。アイテムを含むときは確認の時点のアイテムを 1 件ずつ消し、最初の失敗で止める(REQ-124)。 */
  async removeCategory(name: string): Promise<Result<void>> {
    const targets = categoryDeletionTargets(this.items(), name);
    const lease = this.#deps.busy.acquire('category', 'remove');
    if (lease === null) return err('busy');
    let failure: ErrorKind | null = null;
    let deleted = 0;
    try {
      for (const [i, item] of targets.entries()) {
        lease.step(i + 1, targets.length);
        const removed = await this.#call(() => this.#deps.storage.api.libraryRemove(item.id, item.version));
        if (!removed.ok) {
          failure = removed.error.kind;
          break;
        }
        deleted++;
      }
      if (failure === null) {
        lease.stage('category');
        const removed = await this.#call(() => this.#deps.storage.api.categoryRemove(name));
        if (!removed.ok) failure = removed.error.kind;
      }
    } finally {
      lease.release();
    }
    this.#deps.notices.clear(NOTICE_CATEGORY);
    if (failure !== null && failure !== 'aborted') {
      if (targets.length > 0 && deleted < targets.length) this.#deps.notices.report(NOTICE_CATEGORY, 'categoryPartial', 1, { deleted, total: targets.length });
      else this.#deps.notices.reportStorage(NOTICE_CATEGORY, { kind: failure }, () => void this.removeCategory(name));
    }
    if (failure === null && this.category() === name) this.category.set(null);
    await this.refresh();
    return failure === null ? ok(undefined) : err(failure);
  }
}
