// 偽の保存先(詳細設計 §14.1.1・§14.10、機能設計 §13.6.4)。共通の試験と試験の口だけが使い、本番の束には __SV_TEST_HOOKS__ の分岐の中からだけ入る。
// 保証の段 A は版の照合と書き込みを同期の 1 区間で行い、段 B は読み比べと書き込みの間に await を 1 回挟む(FaultyStorage の interleave がそこへ割り込む)。
// 中身はメモリの表だけに持ち、渡す値と返す値は写しにする(呼び手と表が同じオブジェクトを共有しない)。
import { randomUUID } from 'node:crypto';
import { isConvertedName, normalizeCategoryName, normalizeFileName } from '../../shared/model3d-api.ts';
import type { ExternalCatalog, ExternalWriter, FaultHooks, InterleaveOp, InternalFaultPoint } from './faulty-storage.ts';
import {
  InvalidArgumentError,
  MAX_FILE_BYTES,
  OPERATION_TTL_MS,
  StorageError,
  type Area,
  type FileRef,
  type FileRole,
  type FileWriter,
  type LabelEntry,
  type LibraryItem,
  type LibraryItemInput,
  type LibraryListing,
  type OperationId,
  type OperationState,
  type PlacementInput,
  type PlacementRecord,
  type PlacementScope,
  type RecordId,
  type ResultEntry,
  SITE_DOCS,
  isSiteDocName,
  type SiteDocName,
  type StorageChange,
  type StorageErrorKind,
  type StorageProvider,
  type StorageStatus,
  type Unreadable,
  type Version,
  type Versioned,
  type WriteCondition,
} from './storage-provider.ts';

export interface MemoryStorageOptions {
  /** 機能設計 §13.3.4 の保証の段。 */
  readonly guarantee: 'A' | 'B';
  /** 時計(ミリ秒)。試験が進める。 */
  readonly now?: () => number;
  /** 1 ファイルの上限。既定は MAX_FILE_BYTES。 */
  readonly maxFileBytes?: number;
}

/** グループのアイテム(一覧に出さない。REQ-121)。 */
const GROUP_FILE_NAME = 'group_manifest.json';
const CHUNK_BYTES = 16 * 1024 * 1024;
const RECORD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

interface StoredFile {
  readonly bytes: Uint8Array;
  readonly version: Version;
  readonly createdAt: number;
}
/** 記録ごとのファイルの置き場(配置のモデルの置き場、ライブラリのアイテムの置き場)。 */
interface FileArea {
  readonly files: Map<string, StoredFile>;
  readonly createdAt: number;
}
interface RecordEntry {
  content: PlacementRecord;
  version: Version;
}
interface ItemEntry {
  content: LibraryItem;
  version: Version;
}
interface ScopeStore {
  readonly scope: PlacementScope;
  readonly records: Map<RecordId, RecordEntry>;
  readonly models: Map<RecordId, FileArea>;
  readonly icons: Map<RecordId, StoredFile>;
}
/** ラベルの範囲ごとの置き場(記録は JSON の文字列)。 */
interface LabelScopeStore {
  readonly instanceUrl: string;
  readonly records: Map<RecordId, string>;
  readonly files: Map<RecordId, Map<string, Uint8Array>>;
}
/** 結果の置き場の範囲ごとの置き場(詳細設計 §17.2.4)。記録は JSON の文字列で持ち、読むたびに解く。 */
interface ResultRecordEntry {
  readonly text: string;
  readonly files: readonly string[];
  readonly version: Version;
}
interface ResultScopeStore {
  readonly records: Map<RecordId, ResultRecordEntry>;
  readonly files: Map<RecordId, FileArea>;
}
/** サイトの文書(詳細設計 §18.2.3)。中身はバイト列のまま持つ。 */
interface SiteDocEntry {
  readonly bytes: Uint8Array;
  readonly version: Version;
}
interface StagedFile {
  readonly role: FileRole;
  readonly name: string;
  /** 書いている途中(確定の前)は null。公開は確定したものだけを移す。 */
  bytes: Uint8Array | null;
}
type OpResult =
  | { readonly kind: 'placement'; readonly id: RecordId; readonly version: Version }
  | { readonly kind: 'result'; readonly id: RecordId; readonly version: Version }
  | { readonly kind: 'siteDoc'; readonly id: RecordId; readonly version: Version }
  | { readonly kind: 'item'; readonly id: RecordId; readonly version: Version; readonly catalogVersion: Version; readonly categoryCreated: boolean };
/** 操作の控え(詳細設計 §14.3.5 の op.json にあたる)。 */
interface Staging {
  /** 置き場の区分。写しだけの準備は公開まで決まらない(null)。 */
  areaKey: string | null;
  state: 'preparing' | 'publishing' | 'moving' | 'done';
  readonly files: Map<string, StagedFile>;
  readonly createdAt: number;
  doneAt: number;
  result: OpResult | null;
  /** moving の移しの残り。回収が呼んで前へ進める。 */
  complete: (() => void) | null;
}

const scopeKey = (scope: PlacementScope): string => `p\u0000${scope.instanceUrl}\u0000${scope.siteId}`;
const resultKey = (scope: PlacementScope): string => `r\u0000${scope.instanceUrl}\u0000${scope.siteId}`;
const docKey = (scope: PlacementScope, name: SiteDocName): string => `d\u0000${scope.instanceUrl}\u0000${scope.siteId}\u0000${name}`;
const areaKeyOf = (area: Area): string =>
  area.kind === 'library' ? 'library' : area.kind === 'results' ? resultKey(area.scope) : area.kind === 'siteDoc' ? docKey(area.scope, area.name) : scopeKey(area.scope);
const assertDocName = (name: unknown): SiteDocName => {
  if (!isSiteDocName(name)) throw new InvalidArgumentError();
  return name;
};
const stagedKey = (role: FileRole, name: string): string => `${role}\u0000${name}`;

/** `<元のファイルの名前から拡張子を除いたもの>.json`(機能設計 §13.23)。 */
export function convertedNameOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return `${dot > 0 ? name.slice(0, dot) : name}.json`;
}

const concat = (chunks: readonly Uint8Array[], total: number): Uint8Array => {
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
};

/** 先頭から順に受ける書き込みの手。直前の塊の再送(同じ offset と長さ)は冪等。 */
class MemoryWriter implements FileWriter {
  readonly #total: number;
  readonly #chunks: Uint8Array[] = [];
  readonly #onFinish: (bytes: Uint8Array) => Version | null;
  readonly #onAbort: () => void;
  #written = 0;
  #last: { readonly offset: number; readonly length: number } | null = null;
  #closed = false;

  constructor(total: number, onFinish: (bytes: Uint8Array) => Version | null, onAbort: () => void) {
    this.#total = total;
    this.#onFinish = onFinish;
    this.#onAbort = onAbort;
  }

  async write(offset: number, chunk: Uint8Array): Promise<void> {
    if (this.#closed) throw new StorageError('aborted');
    if (chunk.length < 1 || chunk.length > CHUNK_BYTES) throw new InvalidArgumentError();
    if (this.#last !== null && this.#last.offset === offset && this.#last.length === chunk.length) return;
    if (offset !== this.#written || this.#written + chunk.length > this.#total) throw new InvalidArgumentError();
    this.#chunks.push(chunk.slice());
    this.#written += chunk.length;
    this.#last = { offset, length: chunk.length };
  }

  async finish(): Promise<Version | null> {
    if (this.#closed) throw new StorageError('aborted');
    if (this.#written !== this.#total) throw new InvalidArgumentError();
    const version = this.#onFinish(concat(this.#chunks, this.#total));
    this.#closed = true;
    return version;
  }

  async abort(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    this.#onAbort();
  }
}

export class MemoryStorageProvider implements StorageProvider, FaultHooks {
  readonly #guarantee: 'A' | 'B';
  readonly #now: () => number;
  readonly #maxFileBytes: number;
  readonly #scopes = new Map<string, ScopeStore>();
  readonly #labels = new Map<string, LabelScopeStore>();
  readonly #results = new Map<string, ResultScopeStore>();
  readonly #siteDocs = new Map<string, SiteDocEntry>();
  /** サイトの文書に属するファイルの置き場(鍵は docKey。文書が無くても残りうる)。 */
  readonly #siteDocFiles = new Map<string, FileArea>();
  /** 目録。null は目録がまだ無い(最初の書き込みで作る)。 */
  #catalog: { categories: string[]; items: Map<RecordId, ItemEntry>; version: Version } | null = null;
  readonly #library = new Map<RecordId, FileArea>();
  readonly #staging = new Map<OperationId, Staging>();
  readonly #watchers = new Set<{ readonly key: string; readonly listener: (change: StorageChange) => void }>();
  readonly #statusListeners = new Set<() => void>();
  readonly #interleave = new Map<InterleaveOp, () => Promise<void>>();
  readonly #internalFaults = new Map<InternalFaultPoint, { kind: StorageErrorKind; remaining: number }>();
  #seq = 0;

  constructor(options: MemoryStorageOptions) {
    this.#guarantee = options.guarantee;
    this.#now = options.now ?? Date.now;
    this.#maxFileBytes = options.maxFileBytes ?? MAX_FILE_BYTES;
  }

  // ---- 状態 ----

  async status(): Promise<StorageStatus> {
    return {
      type: 'memory',
      state: 'ready',
      placementsWritable: true,
      libraryWritable: true,
      maxFileBytes: this.#maxFileBytes,
      freeBytes: null,
      cachesLocally: false,
      guarantee: this.#guarantee,
    };
  }

  /** 偽の保存先は認証を持たない(状態は変わらない)。 */
  async startAuth(): Promise<void> {}

  onStatusChanged(listener: () => void): () => void {
    this.#statusListeners.add(listener);
    return () => this.#statusListeners.delete(listener);
  }

  isRecordId(value: string): value is RecordId {
    return RECORD_ID.test(value);
  }

  // ---- 配置 ----

  async listPlacements(scope: PlacementScope): Promise<{ readonly records: Versioned<PlacementRecord>[]; readonly unreadable: Unreadable[] }> {
    const store = this.#scopes.get(scopeKey(scope));
    const records = store === undefined ? [] : [...store.records].map(([id, e]) => this.#versionedRecord(id, e));
    return { records, unreadable: [] };
  }

  async getPlacement(scope: PlacementScope, id: RecordId): Promise<Versioned<PlacementRecord>> {
    const entry = this.#scopes.get(scopeKey(scope))?.records.get(id);
    if (entry === undefined) throw new StorageError('notFound');
    return this.#versionedRecord(id, entry);
  }

  async putPlacement(
    scope: PlacementScope,
    id: RecordId | null,
    content: PlacementInput,
    expected: Version | null,
    op: OperationId | null,
  ): Promise<{ readonly id: RecordId; readonly version: Version }> {
    const prior = this.#priorResult(op, 'placement');
    if (prior !== null) return { id: prior.id, version: prior.version };
    const store = this.#scope(scope);
    const staging = op === null ? null : this.#stagingFor(op, scopeKey(scope));
    if (id === null) {
      if (expected !== null) throw new StorageError('conflict');
      // 新規: ファイルを先に置き場へ移し、記録を最後に書く(記録が見えた時点でファイルがそろう。詳細設計 §14.3.5)。
      if (staging !== null) staging.state = 'publishing';
      this.#hitInternal('move');
      const newId = randomUUID() as RecordId;
      const moved = staging === null ? { model: [], icon: null } : this.#takeStaged(staging, ['model', 'icon']);
      this.#placeModels(store, newId, moved.model);
      if (moved.icon !== null) store.icons.set(newId, this.#file(moved.icon));
      const entry: RecordEntry = { content: this.#buildRecord(newId, scope, content, null, store.icons.has(newId)), version: this.#version() };
      store.records.set(newId, entry);
      const result = { kind: 'placement', id: newId, version: entry.version } as const;
      this.#markDone(staging, result);
      return { id: newId, version: entry.version };
    }
    // 更新: 版を確かめて記録を先に書き、その後に準備のファイルを置き換える。
    const current = store.records.get(id);
    if (current === undefined) throw new StorageError('notFound');
    if (expected === null || current.version !== expected) throw new StorageError('conflict');
    if (this.#guarantee === 'B') await this.#gap('putPlacement');
    const latest = store.records.get(id) ?? current;
    if (staging !== null) staging.state = 'publishing';
    const moved = staging === null ? { model: [], icon: null } : this.#takeStaged(staging, ['model', 'icon']);
    const hasIcon = moved.icon !== null || store.icons.has(id);
    const entry: RecordEntry = { content: this.#buildRecord(id, scope, content, latest.content, hasIcon), version: this.#version() };
    store.records.set(id, entry);
    const result = { kind: 'placement', id, version: entry.version } as const;
    if (staging === null) return { id, version: entry.version };
    staging.result = result;
    staging.state = 'moving';
    staging.complete = () => {
      const area = store.models.get(id);
      const before = area === undefined ? [] : [...area.files.keys()];
      this.#placeModels(store, id, moved.model);
      if (moved.icon !== null) store.icons.set(id, this.#file(moved.icon));
      this.#dropUnreferenced(store.models.get(id), before, new Set(moved.model.map((f) => f.name)), this.#placementRefs(entry.content));
    };
    this.#hitInternal('move');
    this.#completeMove(staging);
    return { id, version: entry.version };
  }

  async removePlacement(scope: PlacementScope, id: RecordId, expected: Version): Promise<{ readonly filesLeft: boolean }> {
    const store = this.#scopes.get(scopeKey(scope));
    const current = store?.records.get(id);
    if (store === undefined || current === undefined) throw new StorageError('notFound');
    if (current.version !== expected) throw new StorageError('conflict');
    if (this.#guarantee === 'B') await this.#gap('removePlacement');
    store.records.delete(id);
    // 記録を消した時点で成立。置き場を消せなければ「ファイルが残った」(機能設計 §13.3.2)。
    if (this.#internalFailed('removeArea')) return { filesLeft: store.models.has(id) || store.icons.has(id) };
    store.models.delete(id);
    store.icons.delete(id);
    return { filesLeft: false };
  }

  // ---- ライブラリ ----

  async listLibrary(): Promise<LibraryListing> {
    const catalog = this.#catalog;
    if (catalog === null) return { categories: [], items: [], unreadable: [], hiddenCount: 0, catalogVersion: null };
    const items = [...catalog.items].filter(([, e]) => e.content.fileName !== GROUP_FILE_NAME);
    return {
      categories: [...catalog.categories],
      items: items.map(([id, e]) => ({ id, version: e.version, content: structuredClone(e.content), writable: true })),
      unreadable: [],
      hiddenCount: catalog.items.size - items.length,
      catalogVersion: catalog.version,
    };
  }

  async putItem(
    id: RecordId | null,
    content: LibraryItemInput,
    expected: Version | null,
    createCategory: string | null,
    op: OperationId | null,
  ): Promise<{ readonly id: RecordId; readonly version: Version; readonly catalogVersion: Version; readonly categoryCreated: boolean }> {
    const prior = this.#priorResult(op, 'item');
    if (prior !== null) return { id: prior.id, version: prior.version, catalogVersion: prior.catalogVersion, categoryCreated: prior.categoryCreated };
    const newCategory = createCategory === null ? null : normalizeCategoryName(createCategory);
    if (createCategory !== null && newCategory === null) throw new InvalidArgumentError();
    const staging = op === null ? null : this.#stagingFor(op, 'library');
    const catalog = this.#catalog;
    const known = (name: string): boolean => (catalog?.categories.includes(name) ?? false) || name === newCategory;
    // 知らないカテゴリへの保存は、カテゴリが他者に消された・名前を変えられたとみて競合にする。
    if (!known(content.categoryName)) throw new StorageError('conflict');
    let current: ItemEntry | undefined;
    if (id === null) {
      if (expected !== null) throw new StorageError('conflict');
    } else {
      current = catalog?.items.get(id);
      if (current === undefined) throw new StorageError('notFound');
      if (expected === null || current.version !== expected) throw new StorageError('conflict');
      if (this.#guarantee === 'B') await this.#gap('putItem');
    }
    if (staging !== null) staging.state = 'publishing';
    if (id === null) this.#hitInternal('move');
    const target = this.#ensureCatalog();
    const categoryCreated = newCategory !== null && !target.categories.includes(newCategory);
    const itemId = id ?? (randomUUID() as RecordId);
    const moved = staging === null ? { model: [], thumbnail: [] } : this.#takeStagedLibrary(staging);
    const files = [...moved.model, ...moved.thumbnail];
    const place = (): void => {
      const area = this.#library.get(itemId);
      const before = area === undefined ? [] : [...area.files.keys()];
      this.#placeFiles(this.#library, itemId, files);
      if (id !== null) this.#dropUnreferenced(this.#library.get(itemId), before, new Set(files.map((f) => f.name)), this.#itemRefs(content));
    };
    // 新規はファイルを先に、更新は目録を先に書く(詳細設計 §14.3.5)。
    if (id === null) place();
    if (categoryCreated && newCategory !== null) target.categories.push(newCategory);
    const entry: ItemEntry = { content: structuredClone(content), version: this.#version() };
    target.items.set(itemId, entry);
    target.version = this.#version();
    const value = { id: itemId, version: entry.version, catalogVersion: target.version, categoryCreated };
    const result = { kind: 'item', ...value } as const;
    if (staging === null) return value;
    if (id === null) {
      this.#markDone(staging, result);
      return value;
    }
    staging.result = result;
    staging.state = 'moving';
    staging.complete = place;
    this.#hitInternal('move');
    this.#completeMove(staging);
    return value;
  }

  async removeItem(id: RecordId, expected: Version): Promise<{ readonly filesLeft: boolean }> {
    const current = this.#catalog?.items.get(id);
    if (current === undefined) throw new StorageError('notFound');
    if (current.version !== expected) throw new StorageError('conflict');
    if (this.#guarantee === 'B') await this.#gap('removeItem');
    const catalog = this.#ensureCatalog();
    catalog.items.delete(id);
    catalog.version = this.#version();
    if (this.#internalFailed('removeArea')) return { filesLeft: this.#library.has(id) };
    this.#library.delete(id);
    return { filesLeft: false };
  }

  async addCategory(name: string): Promise<Version> {
    const normalized = this.#categoryName(name);
    const catalog = this.#ensureCatalog();
    if (catalog.categories.includes(normalized)) throw new StorageError('conflict');
    catalog.categories.push(normalized);
    catalog.version = this.#version();
    return catalog.version;
  }

  async renameCategory(from: string, to: string): Promise<Version> {
    const source = this.#categoryName(from);
    const dest = this.#categoryName(to);
    const catalog = this.#catalog;
    const at = catalog?.categories.indexOf(source) ?? -1;
    if (catalog === null || at < 0) throw new StorageError('notFound');
    if (catalog.categories.includes(dest)) throw new StorageError('conflict');
    // カテゴリ名と該当するアイテムの categoryName を 1 回で替える(REQ-123)。
    catalog.categories[at] = dest;
    for (const entry of catalog.items.values()) {
      if (entry.content.categoryName !== source) continue;
      entry.content = { ...entry.content, categoryName: dest };
      entry.version = this.#version();
    }
    catalog.version = this.#version();
    return catalog.version;
  }

  async removeCategory(name: string): Promise<Version> {
    const normalized = this.#categoryName(name);
    const catalog = this.#catalog;
    const at = catalog?.categories.indexOf(normalized) ?? -1;
    if (catalog === null || at < 0) throw new StorageError('notFound');
    if ([...catalog.items.values()].some((e) => e.content.categoryName === normalized)) throw new StorageError('conflict');
    catalog.categories.splice(at, 1);
    catalog.version = this.#version();
    return catalog.version;
  }

  // ---- ファイル ----

  async statFile(ref: FileRef): Promise<{ readonly size: number; readonly version: Version }> {
    const file = this.#fileAt(ref);
    if (file === undefined) throw new StorageError('notFound');
    return { size: file.bytes.length, version: file.version };
  }

  async readFile(ref: FileRef, offset: number, size: number, expected: Version): Promise<Uint8Array> {
    if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(size) || size < 1 || size > CHUNK_BYTES) throw new InvalidArgumentError();
    const file = this.#fileAt(ref);
    if (file === undefined) throw new StorageError('notFound');
    if (file.version !== expected) throw new StorageError('conflict');
    return file.bytes.slice(offset, offset + size);
  }

  async prepare(op: OperationId, area: Area, role: FileRole, name: string, totalBytes: number): Promise<FileWriter> {
    // サイトの文書の置き場の名前は SITE_DOCS のキーだけ(ローカルの保存先と同じ。詳細設計 §18.2.3)。
    if (area.kind === 'siteDoc') assertDocName(area.name);
    const fileName = this.#preparedName(area.kind, role, name, totalBytes);
    const staging = this.#openStaging(op, areaKeyOf(area));
    const key = stagedKey(role, fileName);
    // 同じ役割と名前の準備は置き換える(確定の応答を失った後のやり直し)。
    const staged: StagedFile = { role, name: fileName, bytes: null };
    staging.files.set(key, staged);
    return new MemoryWriter(
      totalBytes,
      (bytes) => {
        if (staging.files.get(key) !== staged) throw new StorageError('aborted');
        staged.bytes = bytes;
        return null;
      },
      () => {
        if (staging.files.get(key) === staged) staging.files.delete(key);
      },
    );
  }

  async prepareCopy(
    op: OperationId,
    from: FileRef,
    role: FileRole,
    name: string,
    onProgress: (done: number, total: number) => void,
    signal: AbortSignal,
  ): Promise<void> {
    const source = this.#fileAt(from);
    if (source === undefined) throw new StorageError('notFound');
    // 写しは行き先の区分を受けないので、控えの区分は公開で決まる(サムネイルはライブラリ、アイコンは配置)。
    const fileName = this.#preparedName(role === 'thumbnail' ? 'library' : role === 'icon' ? 'placements' : null, role, name, source.bytes.length);
    if (signal.aborted) throw new StorageError('aborted');
    const staging = this.#openStaging(op, role === 'thumbnail' ? 'library' : null);
    const key = stagedKey(role, fileName);
    const staged: StagedFile = { role, name: fileName, bytes: null };
    staging.files.set(key, staged);
    const total = source.bytes.length;
    const out = new Uint8Array(total);
    for (let done = 0; done < total; ) {
      const next = Math.min(total, done + CHUNK_BYTES);
      out.set(source.bytes.subarray(done, next), done);
      done = next;
      onProgress(done, total);
      await Promise.resolve();
      if (signal.aborted) {
        // 取り消しは写しかけを残さない。
        if (staging.files.get(key) === staged) staging.files.delete(key);
        throw new StorageError('aborted');
      }
    }
    staged.bytes = out;
  }

  async writeConverted(ref: FileRef, totalBytes: number, condition: WriteCondition): Promise<FileWriter> {
    if (ref.area === 'placementIcon' || ref.area === 'result' || ref.area === 'siteDocFile' || !isConvertedName(ref.name) || normalizeFileName(ref.name) !== ref.name) throw new InvalidArgumentError();
    if (!Number.isSafeInteger(totalBytes) || totalBytes < 1) throw new InvalidArgumentError();
    if (totalBytes > this.#maxFileBytes) throw new StorageError('noSpace');
    const owner = ref.area === 'library' ? this.#catalog?.items.get(ref.itemId) : this.#scopes.get(scopeKey(ref.scope))?.records.get(ref.id);
    if (owner === undefined) throw new StorageError('notFound');
    this.#checkCondition(ref, condition);
    return new MemoryWriter(
      totalBytes,
      (bytes) => {
        // 置き換えの直前にもう一度条件を確かめ、他の書き手が置いたものを上書きしない。
        this.#checkCondition(ref, condition);
        if (ref.area === 'library') this.#placeFiles(this.#library, ref.itemId, [{ name: ref.name, bytes }]);
        else this.#placeModels(this.#scope(ref.scope), ref.id, [{ name: ref.name, bytes }]);
        const placed = this.#fileAt(ref);
        if (placed === undefined) throw new StorageError('notFound');
        return placed.version;
      },
      () => {},
    );
  }

  // ---- 操作 ----

  async queryOperation(op: OperationId): Promise<OperationState> {
    const staging = this.#staging.get(op);
    if (staging === undefined) return { state: 'none' };
    if ((staging.state === 'done' || staging.state === 'moving') && staging.result !== null) {
      return { state: 'done', id: staging.result.id, version: staging.result.version };
    }
    return { state: 'prepared' };
  }

  async abortOperation(op: OperationId): Promise<void> {
    const staging = this.#staging.get(op);
    if (staging === undefined || staging.state === 'done' || staging.state === 'moving') return;
    this.#staging.delete(op);
  }

  async recover(): Promise<{ readonly removed: number; readonly completed: number }> {
    const now = this.#now();
    const old = (t: number): boolean => now - t > OPERATION_TTL_MS;
    let removed = 0;
    let completed = 0;
    // 1〜3. 控え: 移しの途中は時刻によらず前へ進め、古い準備と古い済みを消す(詳細設計 §14.3.5)。
    for (const [op, staging] of this.#staging) {
      if (staging.state === 'moving') {
        this.#completeMove(staging);
        completed += 1;
      } else if (staging.state === 'done' ? old(staging.doneAt) : old(staging.createdAt)) {
        this.#staging.delete(op);
        removed += 1;
      }
    }
    // 4. どの記録・アイテムからも参照されない古い置き場と、置き場の中の参照されない古いファイル。
    for (const store of this.#scopes.values()) {
      for (const [id, area] of store.models) {
        const record = store.records.get(id);
        if (record === undefined) {
          if (old(area.createdAt)) {
            store.models.delete(id);
            removed += 1;
          }
          continue;
        }
        removed += this.#dropOldUnreferenced(area, this.#placementRefs(record.content), old);
      }
      for (const [id, icon] of store.icons) {
        if (!store.records.has(id) && old(icon.createdAt)) {
          store.icons.delete(id);
          removed += 1;
        }
      }
    }
    for (const store of this.#results.values()) {
      for (const [id, area] of store.files) {
        const record = store.records.get(id);
        if (record === undefined) {
          if (old(area.createdAt)) {
            store.files.delete(id);
            removed += 1;
          }
          continue;
        }
        removed += this.#dropOldUnreferenced(area, new Set(record.files), old);
      }
    }
    for (const [key, area] of this.#siteDocFiles) {
      const name = key.slice(key.lastIndexOf('\u0000') + 1) as SiteDocName;
      const doc = this.#siteDocs.get(key);
      const refs = doc === undefined ? [] : SITE_DOCS[name](doc.bytes);
      // 読めない文書(関数が null)のファイルは消さない。
      if (refs !== null) removed += this.#dropOldUnreferenced(area, new Set(refs), old);
    }
    for (const [id, area] of this.#library) {
      const item = this.#catalog?.items.get(id);
      if (item === undefined) {
        if (old(area.createdAt)) {
          this.#library.delete(id);
          removed += 1;
        }
        continue;
      }
      removed += this.#dropOldUnreferenced(area, this.#itemRefs(item.content), old);
    }
    return { removed, completed };
  }

  // ---- ラベル(詳細設計 §15.8.1)。記録は JSON の文字列で持ち、読むたびに解く ----

  async listLabels(scope: PlacementScope): Promise<{ readonly records: LabelEntry[]; readonly unreadable: Unreadable[] }> {
    const store = this.#labels.get(scopeKey(scope));
    const records: LabelEntry[] = [];
    const unreadable: Unreadable[] = [];
    for (const id of store?.records.keys() ?? []) {
      const entry = this.#labelEntry(store!, id);
      if (entry === null) unreadable.push({ id, kind: 'corrupt' });
      else records.push(entry);
    }
    return { records, unreadable };
  }

  async getLabel(scope: PlacementScope, id: RecordId): Promise<LabelEntry> {
    const store = this.#labels.get(scopeKey(scope));
    if (store === undefined || !store.records.has(id)) throw new StorageError('notFound');
    const entry = this.#labelEntry(store, id);
    if (entry === null) throw new StorageError('corrupt');
    return entry;
  }

  newLabelId(): RecordId {
    return randomUUID() as RecordId;
  }

  async putLabel(scope: PlacementScope, id: RecordId, content: unknown): Promise<void> {
    if (!this.isRecordId(id)) throw new InvalidArgumentError();
    let text: string | undefined;
    try {
      text = JSON.stringify(content);
    } catch {
      throw new InvalidArgumentError();
    }
    if (typeof text !== 'string') throw new InvalidArgumentError();
    this.#labelScope(scope).records.set(id, text);
  }

  async removeLabel(scope: PlacementScope, id: RecordId): Promise<void> {
    const store = this.#labels.get(scopeKey(scope));
    store?.records.delete(id);
    store?.files.delete(id);
  }

  async writeLabelFile(scope: PlacementScope, id: RecordId, name: string, bytes: Uint8Array): Promise<void> {
    const fileName = normalizeFileName(name);
    if (!this.isRecordId(id) || fileName === null || bytes.length > this.#maxFileBytes) throw new InvalidArgumentError();
    const store = this.#labelScope(scope);
    let files = store.files.get(id);
    if (files === undefined) {
      files = new Map();
      store.files.set(id, files);
    }
    files.set(fileName, bytes.slice());
  }

  async readLabelFile(scope: PlacementScope, id: RecordId, name: string): Promise<Uint8Array> {
    const bytes = this.#labels.get(scopeKey(scope))?.files.get(id)?.get(name);
    if (bytes === undefined) throw new StorageError('notFound');
    return bytes.slice();
  }

  async removeLabelInstance(instanceUrl: string): Promise<void> {
    for (const [key, store] of [...this.#labels]) if (store.instanceUrl === instanceUrl) this.#labels.delete(key);
  }

  #labelScope(scope: PlacementScope): LabelScopeStore {
    const key = scopeKey(scope);
    let store = this.#labels.get(key);
    if (store === undefined) {
      store = { instanceUrl: scope.instanceUrl, records: new Map(), files: new Map() };
      this.#labels.set(key, store);
    }
    return store;
  }

  #labelEntry(store: LabelScopeStore, id: RecordId): LabelEntry | null {
    let content: unknown;
    try {
      content = JSON.parse(store.records.get(id)!);
    } catch {
      return null;
    }
    const files = [...(store.files.get(id) ?? new Map<string, Uint8Array>())].map(([name, bytes]) => ({ name, size: bytes.length }));
    return { id, content, files };
  }

  // ---- 結果の置き場(詳細設計 §17.2.4)。見張りの対象にしない ----

  async listResults(scope: PlacementScope): Promise<{ readonly records: Versioned<ResultEntry>[]; readonly unreadable: Unreadable[] }> {
    const store = this.#results.get(resultKey(scope));
    const records: Versioned<ResultEntry>[] = [];
    const unreadable: Unreadable[] = [];
    for (const [id, entry] of store?.records ?? []) {
      const v = this.#resultVersioned(id, entry);
      if (v === null) unreadable.push({ id, kind: 'corrupt' });
      else records.push(v);
    }
    return { records, unreadable };
  }

  async getResult(scope: PlacementScope, id: RecordId): Promise<Versioned<ResultEntry>> {
    const entry = this.#results.get(resultKey(scope))?.records.get(id);
    if (entry === undefined) throw new StorageError('notFound');
    const v = this.#resultVersioned(id, entry);
    if (v === null) throw new StorageError('corrupt');
    return v;
  }

  async putResult(
    scope: PlacementScope,
    id: RecordId | null,
    content: unknown,
    files: readonly string[],
    expected: Version | null,
    op: OperationId | null,
  ): Promise<{ readonly id: RecordId; readonly version: Version }> {
    const prior = this.#priorResult(op, 'result');
    if (prior !== null) return { id: prior.id, version: prior.version };
    let text: string | undefined;
    try {
      text = JSON.stringify(content);
    } catch {
      throw new InvalidArgumentError();
    }
    if (typeof text !== 'string' || !Array.isArray(files) || !files.every((f) => typeof f === 'string' && normalizeFileName(f) === f)) throw new InvalidArgumentError();
    if (id !== null && !this.isRecordId(id)) throw new InvalidArgumentError();
    const store = this.#resultScope(scope);
    const staging = op === null ? null : this.#stagingFor(op, resultKey(scope));
    const take = (): { name: string; bytes: Uint8Array }[] => {
      if (staging === null) return [];
      const out: { name: string; bytes: Uint8Array }[] = [];
      for (const f of staging.files.values()) if (f.bytes !== null && (f.role === 'model' || f.role === 'marks')) out.push({ name: f.name, bytes: f.bytes });
      return out;
    };
    const names = [...files];
    if (id === null) {
      if (expected !== null) throw new StorageError('conflict');
      if (staging !== null) staging.state = 'publishing';
      this.#hitInternal('move');
      const newId = randomUUID() as RecordId;
      this.#placeFiles(store.files, newId, take());
      const entry: ResultRecordEntry = { text, files: names, version: this.#version() };
      store.records.set(newId, entry);
      this.#markDone(staging, { kind: 'result', id: newId, version: entry.version });
      return { id: newId, version: entry.version };
    }
    const current = store.records.get(id);
    if (current === undefined) throw new StorageError('notFound');
    if (expected === null || current.version !== expected) throw new StorageError('conflict');
    if (staging !== null) staging.state = 'publishing';
    const moved = take();
    const entry: ResultRecordEntry = { text, files: names, version: this.#version() };
    store.records.set(id, entry);
    const result = { kind: 'result', id, version: entry.version } as const;
    if (staging === null) return { id, version: entry.version };
    staging.result = result;
    staging.state = 'moving';
    staging.complete = () => {
      const area = store.files.get(id);
      const before = area === undefined ? [] : [...area.files.keys()];
      this.#placeFiles(store.files, id, moved);
      this.#dropUnreferenced(store.files.get(id), before, new Set(moved.map((f) => f.name)), new Set(names));
    };
    this.#hitInternal('move');
    this.#completeMove(staging);
    return { id, version: entry.version };
  }

  async removeResult(scope: PlacementScope, id: RecordId, expected: Version | null): Promise<{ readonly filesLeft: boolean }> {
    const store = this.#results.get(resultKey(scope));
    const current = store?.records.get(id);
    if (store === undefined || current === undefined) throw new StorageError('notFound');
    if (expected === null ? this.#resultVersioned(id, current) !== null : current.version !== expected) throw new StorageError('conflict');
    store.records.delete(id);
    if (this.#internalFailed('removeArea')) return { filesLeft: store.files.has(id) };
    store.files.delete(id);
    return { filesLeft: false };
  }

  #resultScope(scope: PlacementScope): ResultScopeStore {
    const key = resultKey(scope);
    let store = this.#results.get(key);
    if (store === undefined) {
      store = { records: new Map(), files: new Map() };
      this.#results.set(key, store);
    }
    return store;
  }

  #resultVersioned(id: RecordId, entry: ResultRecordEntry): Versioned<ResultEntry> | null {
    let content: unknown;
    try {
      content = JSON.parse(entry.text);
    } catch {
      return null;
    }
    return { id, version: entry.version, content: { content, files: [...entry.files] }, writable: true };
  }

  // ---- サイトの文書(詳細設計 §18.2.3) ----

  async getSiteDoc(scope: PlacementScope, name: SiteDocName): Promise<{ readonly version: Version; readonly bytes: Uint8Array }> {
    const entry = this.#siteDocs.get(docKey(scope, assertDocName(name)));
    if (entry === undefined) throw new StorageError('notFound');
    return { version: entry.version, bytes: entry.bytes.slice() };
  }

  async putSiteDoc(scope: PlacementScope, name: SiteDocName, bytes: Uint8Array, condition: WriteCondition, op: OperationId | null): Promise<Version> {
    const doc = assertDocName(name);
    if (!(bytes instanceof Uint8Array) || typeof condition !== 'object' || condition === null || (condition.kind !== 'absent' && condition.kind !== 'match')) throw new InvalidArgumentError();
    const prior = this.#priorResult(op, 'siteDoc');
    if (prior !== null) return prior.version;
    const key = docKey(scope, doc);
    const current = this.#siteDocs.get(key);
    if (condition.kind === 'absent' ? current !== undefined : current?.version !== condition.version) throw new StorageError('conflict');
    const staging = op === null ? null : this.#stagingFor(op, key);
    // 準備のファイルを先に移す(名前は中身で決まるので前の文書の参照を壊さない)。
    if (staging !== null) {
      staging.state = 'publishing';
      const moved: { name: string; bytes: Uint8Array }[] = [];
      for (const f of staging.files.values()) if (f.bytes !== null && f.role === 'docFile') moved.push({ name: f.name, bytes: f.bytes });
      this.#hitInternal('move');
      this.#placeDocFiles(key, moved);
    }
    const before = current === undefined ? [] : (SITE_DOCS[doc](current.bytes) ?? []);
    const entry: SiteDocEntry = { bytes: bytes.slice(), version: this.#version() };
    this.#siteDocs.set(key, entry);
    const after = new Set(SITE_DOCS[doc](entry.bytes) ?? before);
    const area = this.#siteDocFiles.get(key);
    if (area !== undefined) for (const f of before) if (!after.has(f)) area.files.delete(f);
    this.#markDone(staging, { kind: 'siteDoc', id: randomUUID() as RecordId, version: entry.version });
    return entry.version;
  }

  async removeSiteDoc(scope: PlacementScope, name: SiteDocName, expected: Version): Promise<{ readonly filesLeft: boolean }> {
    const key = docKey(scope, assertDocName(name));
    const current = this.#siteDocs.get(key);
    if (current === undefined) throw new StorageError('notFound');
    if (current.version !== expected) throw new StorageError('conflict');
    this.#siteDocs.delete(key);
    if (this.#internalFailed('removeArea')) return { filesLeft: this.#siteDocFiles.has(key) };
    this.#siteDocFiles.delete(key);
    return { filesLeft: false };
  }

  #placeDocFiles(key: string, files: readonly { readonly name: string; readonly bytes: Uint8Array }[]): void {
    if (files.length === 0) return;
    let area = this.#siteDocFiles.get(key);
    if (area === undefined) {
      area = { files: new Map(), createdAt: this.#now() };
      this.#siteDocFiles.set(key, area);
    }
    for (const f of files) area.files.set(f.name, this.#file(f.bytes));
  }

  // ---- 通知 ----

  watch(target: PlacementScope | 'library', listener: (change: StorageChange) => void): () => void {
    const watcher = { key: target === 'library' ? 'library' : scopeKey(target), listener };
    this.#watchers.add(watcher);
    return () => {
      this.#watchers.delete(watcher);
    };
  }

  async dispose(): Promise<void> {
    this.#watchers.clear();
    this.#statusListeners.clear();
    this.#interleave.clear();
  }

  // ---- 試験の差し込み(FaultHooks。FaultyStorage が使う) ----

  /** 段 B の次の op の読み比べの後・書き込みの前に fn を待つ(1 回だけ)。段 A は読み比べと書き込みを分けないので呼ばれない。 */
  setInterleave(op: InterleaveOp, fn: () => Promise<void>): void {
    this.#interleave.set(op, fn);
  }

  /** 口の内側の段(移し・置き場の消去)を times 回失敗させる。0 で外す。 */
  failInternal(point: InternalFaultPoint, kind: StorageErrorKind, times: number): void {
    if (times <= 0) this.#internalFaults.delete(point);
    else this.#internalFaults.set(point, { kind, remaining: times });
  }

  /** 束の外の書き手。自分の書き込みの抑止を通らず、見ている受け手へ知らせる。 */
  external(): ExternalWriter {
    return {
      writePlacement: async (scope, record) => {
        const store = this.#scope(scope);
        const id = record.id as RecordId;
        store.records.set(id, { content: structuredClone(record), version: this.#version() });
        this.#notify({ area: 'placements', scope, ids: [id] });
      },
      removePlacement: async (scope, id) => {
        this.#scopes.get(scopeKey(scope))?.records.delete(id);
        this.#notify({ area: 'placements', scope, ids: [id] });
      },
      writeCatalog: async (mutate) => {
        const before = this.#catalog;
        const draft: ExternalCatalog = {
          categories: [...(before?.categories ?? [])],
          items: [...(before?.items ?? [])].map(([itemId, e]) => ({ itemId, ...structuredClone(e.content) })),
        };
        mutate(draft);
        const items = new Map<RecordId, ItemEntry>();
        const changed: RecordId[] = [];
        for (const { itemId, ...content } of draft.items) {
          const id = itemId as RecordId;
          const prev = before?.items.get(id);
          const same = prev !== undefined && JSON.stringify(prev.content) === JSON.stringify(content);
          if (!same) changed.push(id);
          items.set(id, same ? prev : { content: structuredClone(content), version: this.#version() });
        }
        for (const id of before?.items.keys() ?? []) if (!items.has(id)) changed.push(id);
        this.#catalog = { categories: draft.categories, items, version: this.#version() };
        this.#notify({ area: 'library', ids: changed });
      },
      writeSiteDoc: async (scope, name, bytes) => {
        const key = docKey(scope, assertDocName(name));
        if (bytes === null) this.#siteDocs.delete(key);
        else this.#siteDocs.set(key, { bytes: bytes.slice(), version: this.#version() });
        this.#notify({ area: 'siteDoc', scope, name });
      },
      writeFile: async (ref, bytes) => {
        if (ref.area === 'siteDocFile') this.#placeDocFiles(docKey(ref.scope, assertDocName(ref.name)), [{ name: ref.file, bytes }]);
        else if (ref.area === 'placementIcon') this.#scope(ref.scope).icons.set(ref.id, this.#file(bytes));
        else if (ref.area === 'result') this.#placeFiles(this.#resultScope(ref.scope).files, ref.id, [{ name: ref.name, bytes }]);
        else if (ref.area === 'library') this.#placeFiles(this.#library, ref.itemId, [{ name: ref.name, bytes }]);
        else this.#placeModels(this.#scope(ref.scope), ref.id, [{ name: ref.name, bytes }]);
      },
    };
  }

  // ---- 内部 ----

  #version(): Version {
    this.#seq += 1;
    return `m${this.#seq}` as Version;
  }

  #file(bytes: Uint8Array): StoredFile {
    return { bytes: bytes.slice(), version: this.#version(), createdAt: this.#now() };
  }

  #scope(scope: PlacementScope): ScopeStore {
    const key = scopeKey(scope);
    let store = this.#scopes.get(key);
    if (store === undefined) {
      store = { scope: { instanceUrl: scope.instanceUrl, siteId: scope.siteId }, records: new Map(), models: new Map(), icons: new Map() };
      this.#scopes.set(key, store);
    }
    return store;
  }

  #ensureCatalog(): { categories: string[]; items: Map<RecordId, ItemEntry>; version: Version } {
    this.#catalog ??= { categories: [], items: new Map(), version: this.#version() };
    return this.#catalog;
  }

  #categoryName(name: string): string {
    const normalized = normalizeCategoryName(name);
    if (normalized === null) throw new InvalidArgumentError();
    return normalized;
  }

  #versionedRecord(id: RecordId, entry: RecordEntry): Versioned<PlacementRecord> {
    return { id, version: entry.version, content: structuredClone(entry.content), writable: true };
  }

  /** 記録の中身。ID・サイト ID・時刻はここで決め、更新では預かりの欄を今の値で置き換える(詳細設計 §14.3.3)。 */
  #buildRecord(id: RecordId, scope: PlacementScope, input: PlacementInput, prev: PlacementRecord | null, hasIcon: boolean): PlacementRecord {
    const at = new Date(this.#now()).toISOString();
    return {
      formatVersion: 1,
      id,
      siteId: scope.siteId,
      title: input.title,
      description: input.description,
      position: { ...input.position },
      quaternion: { ...input.quaternion },
      attributes: input.attributes.map((a) => ({ name: a.name, value: a.value })),
      held: structuredClone(prev === null ? input.held : prev.held),
      ...(input.files === undefined ? {} : { files: [...input.files] }),
      ...(input.pinned === undefined ? {} : { pinned: input.pinned }),
      hasIcon,
      createdAt: prev?.createdAt ?? at,
      updatedAt: at,
    };
  }

  /** 記録が参照するファイル: 属性の値と、その / の後ろの名前のうちファイル名の形のもの、とその変換結果(ローカルと同じ規則。詳細設計 §14.3.5)。 */
  #placementRefs(record: PlacementRecord): Set<string> {
    const refs = new Set<string>();
    for (const name of record.files ?? []) {
      refs.add(name);
      refs.add(convertedNameOf(name));
    }
    for (const { value } of record.attributes) {
      for (const candidate of [value, value.slice(value.lastIndexOf('/') + 1)]) {
        const name = normalizeFileName(candidate);
        if (name === null) continue;
        refs.add(name);
        refs.add(convertedNameOf(name));
      }
    }
    return refs;
  }

  #itemRefs(item: LibraryItem): Set<string> {
    const refs = new Set<string>();
    for (const name of [item.fileName, item.thumbnailFileName, ...(item.files ?? [])]) {
      if (name === null) continue;
      refs.add(name);
      refs.add(convertedNameOf(name));
    }
    return refs;
  }

  #placeModels(store: ScopeStore, id: RecordId, files: readonly { readonly name: string; readonly bytes: Uint8Array }[]): void {
    this.#placeFiles(store.models, id, files);
  }

  #placeFiles(areas: Map<RecordId, FileArea>, id: RecordId, files: readonly { readonly name: string; readonly bytes: Uint8Array }[]): void {
    if (files.length === 0) return;
    let area = areas.get(id);
    if (area === undefined) {
      area = { files: new Map(), createdAt: this.#now() };
      areas.set(id, area);
    }
    for (const f of files) area.files.set(f.name, this.#file(f.bytes));
  }

  /** 更新の公開で、前からあって参照されなくなったファイルを消す(今回移したものは残す)。 */
  #dropUnreferenced(area: FileArea | undefined, before: readonly string[], moved: ReadonlySet<string>, refs: ReadonlySet<string>): void {
    if (area === undefined) return;
    for (const name of before) if (!moved.has(name) && !refs.has(name)) area.files.delete(name);
  }

  #dropOldUnreferenced(area: FileArea, refs: ReadonlySet<string>, old: (t: number) => boolean): number {
    let removed = 0;
    for (const [name, file] of area.files) {
      if (refs.has(name) || !old(file.createdAt)) continue;
      area.files.delete(name);
      removed += 1;
    }
    return removed;
  }

  #fileAt(ref: FileRef): StoredFile | undefined {
    if (ref.area === 'placementIcon') return this.#scopes.get(scopeKey(ref.scope))?.icons.get(ref.id);
    if (ref.area === 'result') return this.#results.get(resultKey(ref.scope))?.files.get(ref.id)?.files.get(ref.name);
    if (ref.area === 'siteDocFile') return isSiteDocName(ref.name) ? this.#siteDocFiles.get(docKey(ref.scope, ref.name))?.files.get(ref.file) : undefined;
    const area = ref.area === 'library' ? this.#library.get(ref.itemId) : this.#scopes.get(scopeKey(ref.scope))?.models.get(ref.id);
    return area?.files.get(ref.name);
  }

  #checkCondition(ref: FileRef, condition: WriteCondition): void {
    const now = this.#fileAt(ref);
    if (condition.kind === 'absent' ? now !== undefined : now?.version !== condition.version) throw new StorageError('conflict');
  }

  #preparedName(areaKind: Area['kind'] | null, role: FileRole, name: string, totalBytes: number): string {
    const fileName = normalizeFileName(name);
    if (fileName === null || !Number.isSafeInteger(totalBytes) || totalBytes < 1) throw new InvalidArgumentError();
    // アイコンは配置だけ、サムネイルはライブラリだけ、印のファイルは結果の置き場だけ。結果の置き場はモデルと印だけ。
    // 文書のファイルはサイトの文書の置き場だけで、その置き場は文書のファイルだけ(詳細設計 §18.2.3)。
    if ((role === 'docFile') !== (areaKind === 'siteDoc')) throw new InvalidArgumentError();
    if (
      areaKind !== null &&
      ((role === 'icon' && areaKind !== 'placements') || (role === 'thumbnail' && areaKind !== 'library') || (role === 'marks' && areaKind !== 'results') || (areaKind === 'results' && role !== 'model' && role !== 'marks'))
    )
      throw new InvalidArgumentError();
    if (totalBytes > this.#maxFileBytes) throw new StorageError('noSpace');
    return fileName;
  }

  #openStaging(op: OperationId, key: string | null): Staging {
    const existing = this.#staging.get(op);
    if (existing !== undefined) {
      if (existing.state !== 'preparing' || (key !== null && existing.areaKey !== null && existing.areaKey !== key)) throw new StorageError('conflict');
      existing.areaKey ??= key;
      return existing;
    }
    const staging: Staging = { areaKey: key, state: 'preparing', files: new Map(), createdAt: this.#now(), doneAt: 0, result: null, complete: null };
    this.#staging.set(op, staging);
    return staging;
  }

  /** 公開に使う控え。準備の無い操作 ID も結果を覚えるために控えを作る。 */
  #stagingFor(op: OperationId, areaKey: string): Staging {
    const existing = this.#staging.get(op);
    if (existing !== undefined) {
      if (existing.areaKey !== null && existing.areaKey !== areaKey) throw new InvalidArgumentError();
      existing.areaKey = areaKey;
      return existing;
    }
    const staging: Staging = { areaKey, state: 'preparing', files: new Map(), createdAt: this.#now(), doneAt: 0, result: null, complete: null };
    this.#staging.set(op, staging);
    return staging;
  }

  #priorResult<K extends OpResult['kind']>(op: OperationId | null, kind: K): Extract<OpResult, { kind: K }> | null {
    if (op === null) return null;
    const staging = this.#staging.get(op);
    if (staging === undefined || staging.result === null || (staging.state !== 'done' && staging.state !== 'moving')) return null;
    if (staging.result.kind !== kind) throw new InvalidArgumentError();
    return staging.result as Extract<OpResult, { kind: K }>;
  }

  #takeStaged(staging: Staging, roles: readonly FileRole[]): { model: { name: string; bytes: Uint8Array }[]; icon: Uint8Array | null } {
    const model: { name: string; bytes: Uint8Array }[] = [];
    let icon: Uint8Array | null = null;
    for (const f of staging.files.values()) {
      if (f.bytes === null || !roles.includes(f.role)) continue;
      if (f.role === 'icon') icon = f.bytes;
      else model.push({ name: f.name, bytes: f.bytes });
    }
    return { model, icon };
  }

  #takeStagedLibrary(staging: Staging): { model: { name: string; bytes: Uint8Array }[]; thumbnail: { name: string; bytes: Uint8Array }[] } {
    const model: { name: string; bytes: Uint8Array }[] = [];
    const thumbnail: { name: string; bytes: Uint8Array }[] = [];
    for (const f of staging.files.values()) {
      if (f.bytes === null) continue;
      (f.role === 'thumbnail' ? thumbnail : model).push({ name: f.name, bytes: f.bytes });
    }
    return { model, thumbnail };
  }

  #markDone(staging: Staging | null, result: OpResult): void {
    if (staging === null) return;
    staging.files.clear();
    staging.result = result;
    staging.state = 'done';
    staging.complete = null;
    staging.doneAt = this.#now();
  }

  #completeMove(staging: Staging): void {
    staging.complete?.();
    if (staging.result !== null) this.#markDone(staging, staging.result);
  }

  /** 段 B だけ、読み比べと書き込みの間に 1 回譲る。割り込みが置かれていればそれを待つ。 */
  async #gap(op: InterleaveOp): Promise<void> {
    const fn = this.#interleave.get(op);
    if (fn === undefined) {
      await Promise.resolve();
      return;
    }
    this.#interleave.delete(op);
    await fn();
  }

  #internalFailed(point: InternalFaultPoint): boolean {
    const fault = this.#internalFaults.get(point);
    if (fault === undefined) return false;
    fault.remaining -= 1;
    if (fault.remaining <= 0) this.#internalFaults.delete(point);
    return true;
  }

  /** 移しの段の失敗: 控えをその段に残したまま失敗を返す(終了に見立てる)。 */
  #hitInternal(point: InternalFaultPoint): void {
    const fault = this.#internalFaults.get(point);
    if (fault === undefined) return;
    this.#internalFailed(point);
    throw new StorageError(fault.kind);
  }

  #notify(change: StorageChange): void {
    const key = change.area === 'library' ? 'library' : scopeKey(change.scope);
    for (const w of [...this.#watchers]) if (w.key === key) w.listener(change);
  }
}
