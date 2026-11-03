// ローカルの保存先(詳細設計 §14.3、機能設計 §13.5)。置き場の並び・記録・目録・ファイルの操作を組み合わせる。
// 根は <userData>/model3d/。保証の段は A(版の照合と rename をこのプロセスの中で直列化する)。
import { randomUUID } from 'node:crypto';
import { watch as fsWatch } from 'node:fs';
import type { FileHandle } from 'node:fs/promises';
import * as fsp from 'node:fs/promises';
import { join } from 'node:path';
import { isConvertedName, isReadSize, normalizeCategoryName, parseLibraryItemInput, parsePlacementInput } from '../../shared/model3d-api.ts';
import {
  EMPTY_CATALOG,
  applyAddCategory,
  applyPutItem,
  applyRemoveCategory,
  applyRemoveItem,
  buildRecord,
  corruptListing,
  itemFileNames,
  listingOf,
  parseCatalog,
  parseRecord,
  recordFileNames,
  recordIdOfFileName,
  serializeCatalog,
  serializeRecord,
  applyRenameCategory,
  type Catalog,
} from './local-catalog.ts';
import { LocalFiles, fileVersionOf, isErrno, readIfExists, realFs, sha256Hex, statFileVersion, type LocalFs } from './local-files.ts';
import { LocalPaths, assertFileName, assertOperationId, assertRecordId, assertSiteDocName, assertSiteId, convertedNameOf, isLocalRecordId, normalizeScopeUrl } from './local-paths.ts';
import { LocalStaging, areaControlOf, resultRecordFiles, type BuiltRecord, type PublishTarget, type StagedFile } from './local-staging.ts';
import { LocalWatch, type PowerMonitorLike, type WatchFn } from './local-watch.ts';
import {
  FREE_MARGIN_BYTES,
  InvalidArgumentError,
  MAX_FILE_BYTES,
  OPERATION_TTL_MS,
  StorageError,
  isMainFileRole,
  SITE_DOCS,
  type Area,
  type FileRef,
  type FileRole,
  type FileWriter,
  type LabelEntry,
  type LibraryItemInput,
  type LibraryListing,
  type OperationId,
  type OperationState,
  type PlacementInput,
  type PlacementRecord,
  type PlacementScope,
  type RecordId,
  type ResultEntry,
  type SiteDocName,
  type StorageChange,
  type StorageProvider,
  type StorageStatus,
  type Unreadable,
  type Version,
  type Versioned,
  type WriteCondition,
} from './storage-provider.ts';

export type StatFsFn = (path: string) => Promise<{ readonly bavail: number | bigint; readonly bsize: number | bigint }>;

export interface LocalStorageOptions {
  /** <userData>/model3d。 */
  readonly root: string;
  /** 時計(ミリ秒)。記録の時刻・控えの時刻・回収の 24 時間に使う。 */
  readonly now?: () => number;
  /** 使う fs の関数の差し替え(試験)。渡さないものは node:fs/promises。 */
  readonly fs?: Partial<LocalFs>;
  readonly statfs?: StatFsFn;
  readonly watch?: WatchFn;
  /** スリープからの復帰で全件の照合を知らせる。無ければ見ない。 */
  readonly powerMonitor?: PowerMonitorLike | null;
  /** 回収の猶予(既定 24 時間。試験の口が縮める。詳細設計 §14.10)。 */
  readonly ttlMs?: number;
}

/** 目録の識別に使う unreadable の ID(目録そのものが読めないとき)。 */
export const CATALOG_UNREADABLE_ID = 'catalog';

const defaultWatch: WatchFn = (path, options, listener) => fsWatch(path, options, listener);
const defaultStatfs: StatFsFn = (path) => fsp.statfs(path);

interface CatalogRead {
  readonly catalog: Catalog;
  /** ファイルのバイト列の SHA-256。無ければ null。 */
  readonly version: string | null;
}

/** OS のエラーを保存先の種別へ写す(原文とパスを載せない)。 */
function toStorageError(e: unknown): Error {
  if (e instanceof StorageError || e instanceof InvalidArgumentError) return e;
  if (isErrno(e, 'ENOENT', 'ENOTDIR')) return new StorageError('notFound');
  if (isErrno(e, 'ENOSPC', 'EDQUOT')) return new StorageError('noSpace');
  if (isErrno(e, 'EACCES', 'EPERM', 'EROFS', 'ELOOP', 'EISDIR')) return new StorageError('readOnly');
  return new StorageError('storageUnavailable');
}

async function run<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    throw toStorageError(e);
  }
}

/** 書き込みの手の失敗も種別へ写す。 */
function mappedWriter(inner: FileWriter): FileWriter {
  return {
    write: (offset, chunk) => run(() => inner.write(offset, chunk)),
    finish: () => run(() => inner.finish()),
    abort: () => run(() => inner.abort()),
  };
}

function validScope(scope: PlacementScope): PlacementScope {
  if (typeof scope !== 'object' || scope === null) throw new InvalidArgumentError();
  return { instanceUrl: normalizeScopeUrl(scope.instanceUrl), siteId: assertSiteId(scope.siteId) };
}

export class LocalStorageProvider implements StorageProvider {
  readonly #paths: LocalPaths;
  readonly #files: LocalFiles;
  readonly #staging: LocalStaging;
  readonly #watch: LocalWatch;
  readonly #now: () => number;
  readonly #statfs: StatFsFn;

  private constructor(paths: LocalPaths, files: LocalFiles, staging: LocalStaging, watch: LocalWatch, now: () => number, statfs: StatFsFn) {
    this.#paths = paths;
    this.#files = files;
    this.#staging = staging;
    this.#watch = watch;
    this.#now = now;
    this.#statfs = statfs;
  }

  /** 根を作り、実体を realpath で決め、.tmp/ を空にする(消せないものは次の起動で消す)。 */
  static async create(options: LocalStorageOptions): Promise<LocalStorageProvider> {
    const fs: LocalFs = { ...realFs, ...options.fs };
    const now = options.now ?? Date.now;
    const paths = await LocalPaths.create(options.root, fs);
    const files = new LocalFiles(paths, fs);
    await fs.mkdir(paths.tmpDir, { recursive: true });
    await fs.mkdir(paths.stagingRoot, { recursive: true });
    for (const name of await fs.readdir(paths.tmpDir).catch(() => [] as string[])) {
      await fs.rm(join(paths.tmpDir, name), { recursive: true, force: true }).catch(() => undefined);
    }
    const staging = new LocalStaging(paths, files, now, options.ttlMs ?? OPERATION_TTL_MS);
    const watch = new LocalWatch(paths, fs, options.watch ?? defaultWatch, options.powerMonitor ?? null);
    return new LocalStorageProvider(paths, files, staging, watch, now, options.statfs ?? defaultStatfs);
  }

  /** 監視(試験と storageStats が読む)。 */
  get watcher(): LocalWatch {
    return this.#watch;
  }

  // ---- 状態 ----

  async status(): Promise<StorageStatus> {
    const writable = await this.#probe();
    const catalog = await this.#readCatalog().catch(() => 'corrupt' as const);
    return {
      type: 'local',
      state: 'ready',
      placementsWritable: writable,
      libraryWritable: writable && catalog !== 'corrupt',
      maxFileBytes: MAX_FILE_BYTES,
      freeBytes: await this.#freeBytes(),
      cachesLocally: false,
      guarantee: 'A',
    };
  }

  /** .tmp/ へ小さなファイルを書いて消して、書けるかを確かめる。 */
  async #probe(): Promise<boolean> {
    const path = this.#files.tmpPath('probe-');
    try {
      await this.#files.writeSynced(path, new Uint8Array([1]));
      await this.#files.fs.rm(path, { force: true });
      return true;
    } catch {
      await this.#files.fs.rm(path, { force: true }).catch(() => undefined);
      return false;
    }
  }

  async #freeBytes(): Promise<number | null> {
    try {
      const st = await this.#statfs(this.#paths.root);
      return Number(st.bavail) * Number(st.bsize);
    } catch {
      return null;
    }
  }

  /** 全体の大きさの上限と、空き − 全体 < 64 MiB の noSpace(§14.3.6)。 */
  async #checkSpace(totalBytes: number): Promise<void> {
    if (typeof totalBytes !== 'number' || !Number.isSafeInteger(totalBytes) || totalBytes < 1) throw new InvalidArgumentError();
    if (totalBytes > MAX_FILE_BYTES) throw new StorageError('noSpace');
    const free = await this.#freeBytes();
    if (free !== null && free - totalBytes < FREE_MARGIN_BYTES) throw new StorageError('noSpace');
  }

  async startAuth(): Promise<void> {
    // ローカルは認証が要らない。
  }

  onStatusChanged(_listener: () => void): () => void {
    // ローカルの状態は変わらない(いつも ready)。
    return () => undefined;
  }

  isRecordId(value: string): value is RecordId {
    return isLocalRecordId(value);
  }

  // ---- 配置 ----

  listPlacements(scope: PlacementScope): Promise<{ readonly records: Versioned<PlacementRecord>[]; readonly unreadable: Unreadable[] }> {
    return run(async () => {
      const s = validScope(scope);
      const dir = this.#paths.recordsDir(s);
      await this.#paths.guard(dir);
      const records: Versioned<PlacementRecord>[] = [];
      const unreadable: Unreadable[] = [];
      let entries;
      try {
        entries = await this.#files.fs.readdir(dir, { withFileTypes: true });
      } catch (e) {
        if (isErrno(e, 'ENOENT')) return { records, unreadable };
        throw e;
      }
      for (const entry of entries) {
        const id = recordIdOfFileName(entry.name);
        if (id === null || !entry.isFile()) continue;
        const bytes = await readIfExists(this.#files.fs, join(dir, entry.name));
        if (bytes === null) continue;
        const parsed = parseRecord(bytes, id, s.siteId);
        if (parsed.kind === 'ok') records.push(parsed.versioned);
        else unreadable.push({ id, kind: 'corrupt' });
      }
      return { records, unreadable };
    });
  }

  getPlacement(scope: PlacementScope, id: RecordId): Promise<Versioned<PlacementRecord>> {
    return run(async () => {
      const s = validScope(scope);
      const path = this.#paths.recordFile(s, assertRecordId(id));
      await this.#paths.guard(path);
      const bytes = await readIfExists(this.#files.fs, path);
      if (bytes === null) throw new StorageError('notFound');
      const parsed = parseRecord(bytes, id, s.siteId);
      if (parsed.kind !== 'ok') throw new StorageError('corrupt');
      return parsed.versioned;
    });
  }

  putPlacement(scope: PlacementScope, id: RecordId | null, content: PlacementInput, expected: Version | null, op: OperationId | null): Promise<{ readonly id: RecordId; readonly version: Version }> {
    return run(async () => {
      const s = validScope(scope);
      const input = parsePlacementInput(content);
      if (input === null) throw new InvalidArgumentError();
      if (id !== null) assertRecordId(id);
      if (op !== null) assertOperationId(op);
      if (id === null && expected !== null) throw new InvalidArgumentError();
      await this.#ensureInstanceFile(s);
      const target: PublishTarget = {
        id,
        area: areaControlOf({ kind: 'placements', scope: s }),
        recordKey: (rid) => this.#paths.relativeOf(this.#paths.recordFile(s, rid)),
        destOf: (rid, file) => (file.role === 'icon' ? this.#paths.iconFile(s, rid) : this.#paths.modelFile(s, rid, file.name)),
        build: (rid, files) => this.#buildPlacement(s, rid, input, expected, files),
      };
      const result = op !== null ? await this.#staging.publish(op, target) : await this.#publishDirect(target);
      return { id: result.id as RecordId, version: result.version as Version };
    });
  }

  /** 操作 ID の無い保存(準備を持たない)。直列化の中で確かめて書く。 */
  async #publishDirect(target: PublishTarget) {
    const id = target.id ?? (randomUUID() as RecordId);
    return this.#files.serial(target.recordKey(id), async () => (await target.build(id, [])).write());
  }

  async #ensureInstanceFile(s: PlacementScope): Promise<void> {
    const path = this.#paths.instanceFile(s);
    await this.#paths.guard(path);
    if ((await statFileVersion(this.#files.fs, path)) !== null) return;
    await this.#files.writeAtomic(path, new TextEncoder().encode(`${JSON.stringify({ url: s.instanceUrl }, null, 2)}\n`));
  }

  async #buildPlacement(s: PlacementScope, rid: RecordId, input: PlacementInput, expected: Version | null, files: readonly StagedFile[]): Promise<BuiltRecord> {
    const path = this.#paths.recordFile(s, rid);
    await this.#paths.guard(path);
    await this.#paths.guard(this.#paths.modelDir(s, rid));
    await this.#paths.guard(this.#paths.iconFile(s, rid));
    const bytes = await readIfExists(this.#files.fs, path);
    let previous: PlacementRecord | null = null;
    if (expected === null) {
      if (bytes !== null) throw new StorageError('conflict');
    } else {
      if (bytes === null) throw new StorageError('notFound');
      const parsed = parseRecord(bytes, rid, s.siteId);
      if (parsed.kind !== 'ok' || !parsed.versioned.writable) throw new StorageError('readOnly');
      if (parsed.versioned.version !== expected) throw new StorageError('conflict');
      previous = parsed.versioned.content;
    }
    const hasIcon = files.some((f) => f.role === 'icon') || (previous?.hasIcon ?? false);
    const record = buildRecord({ id: rid, siteId: s.siteId, input, hasIcon, now: new Date(this.#now()).toISOString(), previous });
    const out = serializeRecord(record);
    const version = sha256Hex(out);
    const removes =
      previous !== null && files.length > 0
        ? removedNames(recordFileNames(previous), [...recordFileNames(record), ...files.map((f) => f.name)]).map((n) => this.#paths.modelFile(s, rid, n))
        : [];
    return {
      recordVersion: version,
      removes,
      write: async () => {
        await this.#files.writeAtomic(path, out, async () => this.#watch.noteOwn(path, version));
        return { id: rid, version };
      },
    };
  }

  removePlacement(scope: PlacementScope, id: RecordId, expected: Version): Promise<{ readonly filesLeft: boolean }> {
    return run(async () => {
      const s = validScope(scope);
      const path = this.#paths.recordFile(s, assertRecordId(id));
      const modelDir = this.#paths.modelDir(s, id);
      const icon = this.#paths.iconFile(s, id);
      await this.#paths.guard(path);
      await this.#paths.guard(modelDir);
      await this.#paths.guard(icon);
      await this.#files.serial(this.#paths.relativeOf(path), async () => {
        const bytes = await readIfExists(this.#files.fs, path);
        if (bytes === null) throw new StorageError('notFound');
        const parsed = parseRecord(bytes, id, s.siteId);
        if (parsed.kind !== 'ok' || !parsed.versioned.writable) throw new StorageError('readOnly');
        if (parsed.versioned.version !== expected) throw new StorageError('conflict');
        this.#watch.noteOwn(path, null);
        await this.#files.fs.unlink(path);
      });
      // 記録を消した時点で成立。続く消去の失敗は「ファイルが残った」で返して回収に任せる。
      const iconLeft = !(await this.#files.removeFile(icon));
      const treeLeft = await this.#files.removeTree(modelDir);
      return { filesLeft: iconLeft || treeLeft };
    });
  }

  // ---- ライブラリ ----

  /** 目録を読む。読めなければ 'corrupt'、無ければ空の目録。 */
  async #readCatalog(): Promise<CatalogRead | 'corrupt'> {
    const path = this.#paths.catalogFile;
    await this.#paths.guard(path);
    const bytes = await readIfExists(this.#files.fs, path);
    const parsed = parseCatalog(bytes);
    if (parsed.kind === 'corrupt') return 'corrupt';
    return { catalog: parsed.kind === 'ok' ? parsed.catalog : EMPTY_CATALOG, version: bytes === null ? null : sha256Hex(bytes) };
  }

  async #readCatalogForWrite(): Promise<CatalogRead> {
    const read = await this.#readCatalog();
    // 目録が読めないときはライブラリを書かない(目録に触れない)。
    if (read === 'corrupt') throw new StorageError('readOnly');
    return read;
  }

  /**
   * 目録の書き込み(§14.3.3)。読んだ目録の版を条件に置き換え、外の書き手の割り込みがあれば読み直して同じ確かめから当て直す。
   * 当て直しは 3 回まで(割り込みが 3 回までなら成功、4 回目で conflict)。
   */
  async #writeCatalog<R extends { readonly catalog: Catalog }>(first: CatalogRead, apply: (catalog: Catalog) => R): Promise<{ readonly applied: R; readonly version: Version }> {
    const path = this.#paths.catalogFile;
    let read = first;
    for (let attempt = 0; attempt <= 3; attempt += 1) {
      const applied = apply(read.catalog);
      const out = serializeCatalog(applied.catalog);
      const version = sha256Hex(out) as Version;
      const interrupted = new Error('interrupted');
      try {
        await this.#files.writeAtomic(path, out, async () => {
          const now = await readIfExists(this.#files.fs, path);
          if ((now === null ? null : sha256Hex(now)) !== read.version) throw interrupted;
          this.#watch.noteOwn(path, version);
        });
        return { applied, version };
      } catch (e) {
        if (e !== interrupted) throw e;
        read = await this.#readCatalogForWrite();
      }
    }
    throw new StorageError('conflict');
  }

  listLibrary(): Promise<LibraryListing> {
    return run(async () => {
      const read = await this.#readCatalog();
      if (read === 'corrupt') return { ...corruptListing(), unreadable: [{ id: CATALOG_UNREADABLE_ID, kind: 'corrupt' }] };
      return listingOf(read.catalog, read.version as Version | null);
    });
  }

  putItem(
    id: RecordId | null,
    content: LibraryItemInput,
    expected: Version | null,
    createCategory: string | null,
    op: OperationId | null,
  ): Promise<{ readonly id: RecordId; readonly version: Version; readonly catalogVersion: Version; readonly categoryCreated: boolean }> {
    return run(async () => {
      const input = parseLibraryItemInput(content);
      if (input === null) throw new InvalidArgumentError();
      if (id !== null) assertRecordId(id);
      if (op !== null) assertOperationId(op);
      if (id === null && expected !== null) throw new InvalidArgumentError();
      const category = createCategory === null ? null : normalizeCategoryName(createCategory);
      if (createCategory !== null && category === null) throw new InvalidArgumentError();
      await this.#paths.guard(this.#paths.cadlibDir);
      const target: PublishTarget = {
        id,
        area: { kind: 'library' },
        recordKey: () => this.#paths.relativeOf(this.#paths.catalogFile),
        destOf: (rid, file) => this.#paths.itemFile(rid, file.name),
        build: (rid, files) => this.#buildItem(rid, input, expected, category, files),
      };
      const result = op !== null ? await this.#staging.publish(op, target) : await this.#publishDirect(target);
      return {
        id: result.id as RecordId,
        version: result.version as Version,
        catalogVersion: (result.catalogVersion ?? '') as Version,
        categoryCreated: result.categoryCreated ?? false,
      };
    });
  }

  async #buildItem(rid: RecordId, input: LibraryItemInput, expected: Version | null, category: string | null, files: readonly StagedFile[]): Promise<BuiltRecord> {
    await this.#paths.guard(this.#paths.itemDir(rid));
    const first = await this.#readCatalogForWrite();
    const applied = applyPutItem(first.catalog, rid, input, expected, category);
    const newItem = { ...input };
    const removes =
      applied.previous !== null && files.length > 0
        ? removedNames(itemFileNames(applied.previous), [...itemFileNames(newItem), ...files.map((f) => f.name)]).map((n) => this.#paths.itemFile(rid, n))
        : [];
    return {
      recordVersion: applied.version,
      removes,
      write: async () => {
        const written = await this.#writeCatalog(first, (c) => applyPutItem(c, rid, input, expected, category));
        return { id: rid, version: written.applied.version, catalogVersion: written.version, categoryCreated: written.applied.categoryCreated };
      },
    };
  }

  removeItem(id: RecordId, expected: Version): Promise<{ readonly filesLeft: boolean }> {
    return run(async () => {
      const dir = this.#paths.itemDir(assertRecordId(id));
      await this.#paths.guard(dir);
      await this.#files.serial(this.#paths.relativeOf(this.#paths.catalogFile), async () => {
        const read = await this.#readCatalogForWrite();
        await this.#writeCatalog(read, (c) => applyRemoveItem(c, id, expected));
      });
      return { filesLeft: await this.#files.removeTree(dir) };
    });
  }

  #categoryOp(apply: (catalog: Catalog) => Catalog): Promise<Version> {
    return run(() =>
      this.#files.serial(this.#paths.relativeOf(this.#paths.catalogFile), async () => {
        const read = await this.#readCatalogForWrite();
        return (await this.#writeCatalog(read, (c) => ({ catalog: apply(c) }))).version;
      }),
    );
  }

  addCategory(name: string): Promise<Version> {
    const n = normalizeCategoryName(name);
    if (n === null) return Promise.reject(new InvalidArgumentError());
    return this.#categoryOp((c) => applyAddCategory(c, n));
  }

  renameCategory(from: string, to: string): Promise<Version> {
    const f = normalizeCategoryName(from);
    const t = normalizeCategoryName(to);
    if (f === null || t === null) return Promise.reject(new InvalidArgumentError());
    return this.#categoryOp((c) => applyRenameCategory(c, f, t));
  }

  removeCategory(name: string): Promise<Version> {
    const n = normalizeCategoryName(name);
    if (n === null) return Promise.reject(new InvalidArgumentError());
    return this.#categoryOp((c) => applyRemoveCategory(c, n));
  }

  // ---- ファイル ----

  #refPath(ref: FileRef): string {
    if (typeof ref !== 'object' || ref === null) throw new InvalidArgumentError();
    switch (ref.area) {
      case 'placementModel':
        return this.#paths.modelFile(validScope(ref.scope), ref.id, ref.name);
      case 'placementIcon':
        return this.#paths.iconFile(validScope(ref.scope), ref.id);
      case 'library':
        return this.#paths.itemFile(ref.itemId, ref.name);
      case 'result':
        return this.#paths.resultFile(validScope(ref.scope), ref.id, ref.name);
      case 'siteDocFile':
        return this.#paths.siteDocFilePath(validScope(ref.scope), ref.name, ref.file);
      default:
        throw new InvalidArgumentError();
    }
  }

  statFile(ref: FileRef): Promise<{ readonly size: number; readonly version: Version }> {
    return run(async () => {
      const path = this.#refPath(ref);
      await this.#paths.guard(path);
      const st = await statFileVersion(this.#files.fs, path);
      if (st === null) throw new StorageError('notFound');
      return st;
    });
  }

  readFile(ref: FileRef, offset: number, size: number, expected: Version): Promise<Uint8Array> {
    return run(async () => {
      const path = this.#refPath(ref);
      if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0 || !isReadSize(size)) throw new InvalidArgumentError();
      await this.#paths.guard(path);
      let handle: FileHandle;
      try {
        handle = await this.#files.fs.open(path, 'r');
      } catch (e) {
        if (isErrno(e, 'ENOENT', 'ENOTDIR', 'EISDIR')) throw new StorageError('notFound');
        throw e;
      }
      try {
        const st = await handle.stat({ bigint: true });
        if (!st.isFile()) throw new StorageError('notFound');
        // 読む途中で変わったファイルを継ぎ合わせない。
        if (fileVersionOf(st) !== expected) throw new StorageError('conflict');
        const buffer = new Uint8Array(Math.max(0, Math.min(size, Number(st.size) - offset)));
        let done = 0;
        while (done < buffer.length) {
          const { bytesRead } = await handle.read(buffer, done, buffer.length - done, offset + done);
          if (bytesRead === 0) break;
          done += bytesRead;
        }
        return buffer.subarray(0, done);
      } finally {
        await handle.close();
      }
    });
  }

  prepare(op: OperationId, area: Area, role: FileRole, name: string, totalBytes: number): Promise<FileWriter> {
    return run(async () => {
      assertOperationId(op);
      if (!isMainFileRole(role)) throw new InvalidArgumentError();
      const control = this.#areaControl(area);
      // 印のファイルは結果の置き場だけ、結果の置き場はモデルと印だけ(詳細設計 §17.2.4)。文書のファイルはサイトの文書の置き場だけで、その置き場は文書のファイルだけ(§18.2.3)。
      if (role === 'marks' ? control.kind !== 'results' : control.kind === 'results' && role !== 'model') throw new InvalidArgumentError();
      if ((role === 'docFile') !== (control.kind === 'siteDoc')) throw new InvalidArgumentError();
      await this.#checkSpace(totalBytes);
      return mappedWriter(await this.#staging.begin(op, control, role, name, totalBytes));
    });
  }

  #areaControl(area: Area) {
    if (typeof area !== 'object' || area === null) throw new InvalidArgumentError();
    if (area.kind === 'library') return areaControlOf(area);
    if (area.kind === 'placements') return areaControlOf({ kind: 'placements', scope: validScope(area.scope) });
    if (area.kind === 'results') return areaControlOf({ kind: 'results', scope: validScope(area.scope) });
    if (area.kind === 'siteDoc') return areaControlOf({ kind: 'siteDoc', scope: validScope(area.scope), name: assertSiteDocName(area.name) });
    throw new InvalidArgumentError();
  }

  prepareCopy(op: OperationId, from: FileRef, role: FileRole, name: string, onProgress: (done: number, total: number) => void, signal: AbortSignal): Promise<void> {
    return run(async () => {
      assertOperationId(op);
      if (!isMainFileRole(role)) throw new InvalidArgumentError();
      const source = this.#refPath(from);
      await this.#paths.guard(source);
      const st = await statFileVersion(this.#files.fs, source);
      if (st === null) throw new StorageError('notFound');
      await this.#checkSpace(st.size);
      // 写し先の範囲は口が持たないので、公開(か同じ操作の準備)で決まる。
      await this.#staging.copyIn(op, source, st.size, role, name, onProgress, signal);
    });
  }

  writeConverted(ref: FileRef, totalBytes: number, condition: WriteCondition): Promise<FileWriter> {
    return run(async () => {
      if (ref.area === 'placementIcon' || ref.area === 'result' || ref.area === 'siteDocFile' || !isConvertedName(ref.name)) throw new InvalidArgumentError();
      if (typeof condition !== 'object' || condition === null || (condition.kind !== 'absent' && condition.kind !== 'match')) throw new InvalidArgumentError();
      const target = this.#refPath(ref);
      await this.#paths.guard(target);
      const parent = join(target, '..');
      const dir = await this.#files.fs.stat(parent).catch(() => null);
      if (dir === null || !dir.isDirectory()) throw new StorageError('notFound');
      await this.#checkSpace(totalBytes);
      const tmp = this.#files.tmpPath();
      const handle = await this.#files.fs.open(tmp, 'wx', 0o600);
      return mappedWriter(new ConvertedWriter(this.#files, handle, tmp, target, this.#paths.relativeOf(target), totalBytes, condition));
    });
  }

  // ---- 操作 ----

  queryOperation(op: OperationId): Promise<OperationState> {
    return run(() => this.#staging.query(assertOperationId(op)));
  }

  abortOperation(op: OperationId): Promise<void> {
    return run(() => this.#staging.abort(assertOperationId(op)));
  }

  recover(): Promise<{ readonly removed: number; readonly completed: number }> {
    return run(() => this.#staging.recover());
  }

  // ---- ラベル(詳細設計 §15.8.1)。見張りの対象にしない(この束だけが書く) ----

  listLabels(scope: PlacementScope): Promise<{ readonly records: LabelEntry[]; readonly unreadable: Unreadable[] }> {
    return run(async () => {
      const s = validScope(scope);
      const dir = this.#paths.labelRecordsDir(s);
      await this.#paths.guard(dir);
      const records: LabelEntry[] = [];
      const unreadable: Unreadable[] = [];
      let entries;
      try {
        entries = await this.#files.fs.readdir(dir, { withFileTypes: true });
      } catch (e) {
        if (isErrno(e, 'ENOENT')) return { records, unreadable };
        throw e;
      }
      for (const entry of entries) {
        const id = recordIdOfFileName(entry.name);
        if (id === null || !entry.isFile()) continue;
        const read = await this.#readLabel(s, id);
        if (read === 'missing') continue;
        if (read === 'corrupt') unreadable.push({ id, kind: 'corrupt' });
        else records.push(read);
      }
      return { records, unreadable };
    });
  }

  getLabel(scope: PlacementScope, id: RecordId): Promise<LabelEntry> {
    return run(async () => {
      const read = await this.#readLabel(validScope(scope), assertRecordId(id));
      if (read === 'missing') throw new StorageError('notFound');
      if (read === 'corrupt') throw new StorageError('corrupt');
      return read;
    });
  }

  async #readLabel(s: PlacementScope, id: RecordId): Promise<LabelEntry | 'missing' | 'corrupt'> {
    const path = this.#paths.labelRecordFile(s, id);
    await this.#paths.guard(path);
    const bytes = await readIfExists(this.#files.fs, path);
    if (bytes === null) return 'missing';
    let content: unknown;
    try {
      content = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    } catch {
      return 'corrupt';
    }
    return { id, content, files: await this.#labelFiles(s, id) };
  }

  async #labelFiles(s: PlacementScope, id: RecordId): Promise<{ readonly name: string; readonly size: number }[]> {
    const dir = this.#paths.labelFilesDir(s, id);
    await this.#paths.guard(dir);
    let names: string[];
    try {
      names = await this.#files.fs.readdir(dir);
    } catch (e) {
      if (isErrno(e, 'ENOENT', 'ENOTDIR')) return [];
      throw e;
    }
    const out: { name: string; size: number }[] = [];
    for (const name of names) {
      const st = await statFileVersion(this.#files.fs, join(dir, name));
      if (st !== null) out.push({ name, size: st.size });
    }
    return out;
  }

  newLabelId(): RecordId {
    return randomUUID() as RecordId;
  }

  putLabel(scope: PlacementScope, id: RecordId, content: unknown): Promise<void> {
    return run(async () => {
      const s = validScope(scope);
      const path = this.#paths.labelRecordFile(s, assertRecordId(id));
      await this.#paths.guard(path);
      let text: string | undefined;
      try {
        text = JSON.stringify(content, null, 2);
      } catch {
        throw new InvalidArgumentError();
      }
      if (typeof text !== 'string') throw new InvalidArgumentError();
      const data = new TextEncoder().encode(`${text}\n`);
      await this.#files.serial(this.#paths.relativeOf(path), () => this.#files.writeAtomic(path, data));
    });
  }

  removeLabel(scope: PlacementScope, id: RecordId): Promise<void> {
    return run(async () => {
      const s = validScope(scope);
      const path = this.#paths.labelRecordFile(s, assertRecordId(id));
      const dir = this.#paths.labelFilesDir(s, id);
      await this.#paths.guard(path);
      await this.#paths.guard(dir);
      await this.#files.serial(this.#paths.relativeOf(path), () => this.#files.fs.rm(path, { force: true }));
      // ファイルが残っても記録は消えている(参照されない置き場は次の削除・インスタンスの削除で消える)。
      await this.#files.removeTree(dir);
    });
  }

  writeLabelFile(scope: PlacementScope, id: RecordId, name: string, bytes: Uint8Array): Promise<void> {
    return run(async () => {
      const s = validScope(scope);
      if (!(bytes instanceof Uint8Array) || bytes.length > MAX_FILE_BYTES) throw new InvalidArgumentError();
      const path = this.#paths.labelFile(s, assertRecordId(id), name);
      await this.#paths.guard(path);
      await this.#files.serial(this.#paths.relativeOf(path), () => this.#files.writeAtomic(path, bytes));
    });
  }

  readLabelFile(scope: PlacementScope, id: RecordId, name: string): Promise<Uint8Array> {
    return run(async () => {
      const path = this.#paths.labelFile(validScope(scope), assertRecordId(id), name);
      await this.#paths.guard(path);
      const bytes = await readIfExists(this.#files.fs, path);
      if (bytes === null) throw new StorageError('notFound');
      return bytes;
    });
  }

  removeLabelInstance(instanceUrl: string): Promise<void> {
    return run(async () => {
      const dir = this.#paths.labelInstanceDir(normalizeScopeUrl(instanceUrl));
      await this.#paths.guard(dir);
      if (await this.#files.removeTree(dir)) throw new StorageError('storageUnavailable');
    });
  }

  // ---- 結果の置き場(詳細設計 §17.2.4)。見張りの対象にしない(この束だけが書く) ----
  // 記録のファイルは {files, content} の JSON。版はバイト列の SHA-256(配置の記録と同じ)。

  listResults(scope: PlacementScope): Promise<{ readonly records: Versioned<ResultEntry>[]; readonly unreadable: Unreadable[] }> {
    return run(async () => {
      const s = validScope(scope);
      const dir = this.#paths.resultRecordsDir(s);
      await this.#paths.guard(dir);
      const records: Versioned<ResultEntry>[] = [];
      const unreadable: Unreadable[] = [];
      let entries;
      try {
        entries = await this.#files.fs.readdir(dir, { withFileTypes: true });
      } catch (e) {
        if (isErrno(e, 'ENOENT')) return { records, unreadable };
        throw e;
      }
      for (const entry of entries) {
        const id = recordIdOfFileName(entry.name);
        if (id === null || !entry.isFile()) continue;
        const read = await this.#readResult(s, id);
        if (read === 'missing') continue;
        if (read === 'corrupt') unreadable.push({ id, kind: 'corrupt' });
        else records.push(read);
      }
      return { records, unreadable };
    });
  }

  getResult(scope: PlacementScope, id: RecordId): Promise<Versioned<ResultEntry>> {
    return run(async () => {
      const read = await this.#readResult(validScope(scope), assertRecordId(id));
      if (read === 'missing') throw new StorageError('notFound');
      if (read === 'corrupt') throw new StorageError('corrupt');
      return read;
    });
  }

  async #readResult(s: PlacementScope, id: RecordId): Promise<Versioned<ResultEntry> | 'missing' | 'corrupt'> {
    const path = this.#paths.resultRecordFile(s, id);
    await this.#paths.guard(path);
    const bytes = await readIfExists(this.#files.fs, path);
    if (bytes === null) return 'missing';
    return parseResultFile(bytes, id) ?? 'corrupt';
  }

  putResult(
    scope: PlacementScope,
    id: RecordId | null,
    content: unknown,
    files: readonly string[],
    expected: Version | null,
    op: OperationId | null,
  ): Promise<{ readonly id: RecordId; readonly version: Version }> {
    return run(async () => {
      const s = validScope(scope);
      if (id !== null) assertRecordId(id);
      if (op !== null) assertOperationId(op);
      if (id === null && expected !== null) throw new InvalidArgumentError();
      if (!Array.isArray(files)) throw new InvalidArgumentError();
      const names = files.map((f) => assertFileName(f));
      if (new Set(names).size !== names.length) throw new InvalidArgumentError();
      let text: string | undefined;
      try {
        text = JSON.stringify({ files: names, content }, null, 2);
      } catch {
        throw new InvalidArgumentError();
      }
      if (typeof text !== 'string') throw new InvalidArgumentError();
      const out = new TextEncoder().encode(`${text}\n`);
      const target: PublishTarget = {
        id,
        area: areaControlOf({ kind: 'results', scope: s }),
        recordKey: (rid) => this.#paths.relativeOf(this.#paths.resultRecordFile(s, rid)),
        destOf: (rid, file) => this.#paths.resultFile(s, rid, file.name),
        build: (rid, staged) => this.#buildResult(s, rid, out, names, expected, staged),
      };
      const result = op !== null ? await this.#staging.publish(op, target) : await this.#publishDirect(target);
      return { id: result.id as RecordId, version: result.version as Version };
    });
  }

  async #buildResult(s: PlacementScope, rid: RecordId, out: Uint8Array, names: readonly string[], expected: Version | null, staged: readonly StagedFile[]): Promise<BuiltRecord> {
    const path = this.#paths.resultRecordFile(s, rid);
    await this.#paths.guard(path);
    await this.#paths.guard(this.#paths.resultFilesDir(s, rid));
    const bytes = await readIfExists(this.#files.fs, path);
    let previous: string[] = [];
    if (expected === null) {
      if (bytes !== null) throw new StorageError('conflict');
    } else {
      if (bytes === null) throw new StorageError('notFound');
      const prev = resultRecordFiles(bytes);
      if (prev === null) throw new StorageError('readOnly');
      if (sha256Hex(bytes) !== expected) throw new StorageError('conflict');
      previous = prev;
    }
    const keep = new Set([...names, ...staged.map((f) => f.name)]);
    const version = sha256Hex(out);
    return {
      recordVersion: version,
      removes: previous.filter((n) => !keep.has(n)).map((n) => this.#paths.resultFile(s, rid, n)),
      write: async () => {
        await this.#files.writeAtomic(path, out);
        return { id: rid, version };
      },
    };
  }

  removeResult(scope: PlacementScope, id: RecordId, expected: Version | null): Promise<{ readonly filesLeft: boolean }> {
    return run(async () => {
      const s = validScope(scope);
      const path = this.#paths.resultRecordFile(s, assertRecordId(id));
      const dir = this.#paths.resultFilesDir(s, id);
      await this.#paths.guard(path);
      await this.#paths.guard(dir);
      await this.#files.serial(this.#paths.relativeOf(path), async () => {
        const bytes = await readIfExists(this.#files.fs, path);
        if (bytes === null) throw new StorageError('notFound');
        if (expected === null ? resultRecordFiles(bytes) !== null : sha256Hex(bytes) !== expected) throw new StorageError('conflict');
        await this.#files.fs.unlink(path);
      });
      // 記録を消した時点で成立。続く消去の失敗は「ファイルが残った」で返して回収に任せる。
      return { filesLeft: await this.#files.removeTree(dir) };
    });
  }

  // ---- サイトの文書(詳細設計 §18.2.3)。版はバイト列の SHA-256。監視は配置の範囲の監視が名前の形で分けて知らせる ----

  getSiteDoc(scope: PlacementScope, name: SiteDocName): Promise<{ readonly version: Version; readonly bytes: Uint8Array }> {
    return run(async () => {
      const path = this.#paths.siteDocFile(validScope(scope), assertSiteDocName(name));
      await this.#paths.guard(path);
      const bytes = await readIfExists(this.#files.fs, path);
      if (bytes === null) throw new StorageError('notFound');
      // fs の Buffer を素の Uint8Array にして返す(呼び手が Buffer の作りに依らないため)。
      return { version: sha256Hex(bytes) as Version, bytes: new Uint8Array(bytes) };
    });
  }

  putSiteDoc(scope: PlacementScope, name: SiteDocName, bytes: Uint8Array, condition: WriteCondition, op: OperationId | null): Promise<Version> {
    return run(async () => {
      const s = validScope(scope);
      const doc = assertSiteDocName(name);
      if (!(bytes instanceof Uint8Array) || bytes.length > MAX_FILE_BYTES) throw new InvalidArgumentError();
      if (typeof condition !== 'object' || condition === null || (condition.kind !== 'absent' && condition.kind !== 'match')) throw new InvalidArgumentError();
      if (op !== null) assertOperationId(op);
      await this.#ensureInstanceFile(s);
      const path = this.#paths.siteDocFile(s, doc);
      const out = bytes.slice();
      const target: PublishTarget = {
        // 文書は ID を持たない。控えの ID は採番に任せ、移しは記録を書く前に行う(新規の形。ファイル名は中身で決まるので前の文書の参照を壊さない)。
        id: null,
        area: areaControlOf({ kind: 'siteDoc', scope: s, name: doc }),
        recordKey: () => this.#paths.relativeOf(path),
        destOf: (_rid, file) => this.#paths.siteDocFilePath(s, doc, file.name),
        build: (rid) => this.#buildSiteDoc(s, doc, rid, out, condition),
      };
      const result = op !== null ? await this.#staging.publish(op, target) : await this.#publishDirect(target);
      return result.version as Version;
    });
  }

  async #buildSiteDoc(s: PlacementScope, name: SiteDocName, rid: RecordId, out: Uint8Array, condition: WriteCondition): Promise<BuiltRecord> {
    const path = this.#paths.siteDocFile(s, name);
    const dir = this.#paths.siteDocFilesDir(s, name);
    await this.#paths.guard(path);
    await this.#paths.guard(dir);
    const current = await readIfExists(this.#files.fs, path);
    if (condition.kind === 'absent' ? current !== null : current === null || sha256Hex(current) !== condition.version) throw new StorageError('conflict');
    const before = current === null ? [] : (SITE_DOCS[name](current) ?? []);
    const after = new Set(SITE_DOCS[name](out) ?? before);
    const version = sha256Hex(out);
    return {
      recordVersion: version,
      removes: [],
      write: async () => {
        await this.#files.writeAtomic(path, out, async () => this.#watch.noteOwn(path, version));
        // 前の文書だけが参照するファイルを消す(消せなければ回収に任せる)。
        for (const f of before) if (!after.has(f)) await this.#files.removeFile(this.#paths.siteDocFilePath(s, name, f)).catch(() => false);
        return { id: rid, version };
      },
    };
  }

  removeSiteDoc(scope: PlacementScope, name: SiteDocName, expected: Version): Promise<{ readonly filesLeft: boolean }> {
    return run(async () => {
      const s = validScope(scope);
      const doc = assertSiteDocName(name);
      const path = this.#paths.siteDocFile(s, doc);
      const dir = this.#paths.siteDocFilesDir(s, doc);
      await this.#paths.guard(path);
      await this.#paths.guard(dir);
      await this.#files.serial(this.#paths.relativeOf(path), async () => {
        const bytes = await readIfExists(this.#files.fs, path);
        if (bytes === null) throw new StorageError('notFound');
        if (sha256Hex(bytes) !== expected) throw new StorageError('conflict');
        this.#watch.noteOwn(path, null);
        await this.#files.fs.unlink(path);
      });
      // 文書を消した時点で成立。続く消去の失敗は「ファイルが残った」で返して回収に任せる。
      return { filesLeft: await this.#files.removeTree(dir) };
    });
  }

  // ---- 通知 ----

  watch(target: PlacementScope | 'library', listener: (change: StorageChange) => void): () => void {
    return this.#watch.watch(target === 'library' ? 'library' : validScope(target), listener);
  }

  async dispose(): Promise<void> {
    await this.#watch.dispose();
  }
}

/** 更新で参照されなくなった名前とその変換結果(新しい参照と準備のファイルは残す)。 */
function removedNames(oldNames: readonly string[], keepNames: readonly string[]): string[] {
  const keep = new Set<string>();
  for (const n of keepNames) {
    keep.add(n);
    keep.add(convertedNameOf(n));
  }
  const out = new Set<string>();
  for (const n of oldNames) for (const c of [n, convertedNameOf(n)]) if (!keep.has(c)) out.add(c);
  return [...out];
}

/** 変換結果の書き込みの手。.tmp/ に書き、finish で条件を確かめて置き換える。 */
class ConvertedWriter implements FileWriter {
  readonly #files: LocalFiles;
  readonly #handle: FileHandle;
  readonly #tmp: string;
  readonly #target: string;
  readonly #total: number;
  readonly #condition: WriteCondition;
  readonly #key: string;
  #written = 0;
  #last: { readonly offset: number; readonly length: number } | null = null;
  #closed = false;

  constructor(files: LocalFiles, handle: FileHandle, tmp: string, target: string, key: string, total: number, condition: WriteCondition) {
    this.#files = files;
    this.#key = key;
    this.#handle = handle;
    this.#tmp = tmp;
    this.#target = target;
    this.#total = total;
    this.#condition = condition;
  }

  async write(offset: number, chunk: Uint8Array): Promise<void> {
    if (this.#closed) throw new StorageError('aborted');
    const resend = this.#last !== null && this.#last.offset === offset && this.#last.length === chunk.length;
    if (!resend && offset !== this.#written) throw new InvalidArgumentError();
    if (offset + chunk.length > this.#total) throw new InvalidArgumentError();
    try {
      let done = 0;
      while (done < chunk.length) {
        const { bytesWritten } = await this.#handle.write(chunk, done, chunk.length - done, offset + done);
        done += bytesWritten;
      }
    } catch (e) {
      await this.abort();
      throw e;
    }
    if (!resend) {
      this.#written += chunk.length;
      this.#last = { offset, length: chunk.length };
    }
  }

  async finish(): Promise<Version> {
    if (this.#closed) throw new StorageError('aborted');
    if (this.#written !== this.#total) throw new InvalidArgumentError();
    try {
      await this.#handle.sync();
      await this.#close();
      return await this.#files.serial(this.#key, async () => {
        const current = await statFileVersion(this.#files.fs, this.#target);
        if (this.#condition.kind === 'absent' ? current !== null : current === null || current.version !== this.#condition.version) throw new StorageError('conflict');
        await this.#files.fs.rename(this.#tmp, this.#target);
        const after = await statFileVersion(this.#files.fs, this.#target);
        if (after === null) throw new StorageError('notFound');
        return after.version;
      });
    } catch (e) {
      await this.abort();
      throw e;
    }
  }

  async abort(): Promise<void> {
    await this.#close();
    await this.#files.removeFile(this.#tmp);
  }

  async #close(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    await this.#handle.close().catch(() => undefined);
  }
}

/** 結果の記録のファイル {files, content} を読む。形が合わなければ null。 */
function parseResultFile(bytes: Uint8Array, id: RecordId): Versioned<ResultEntry> | null {
  const files = resultRecordFiles(bytes);
  if (files === null) return null;
  const raw = JSON.parse(new TextDecoder('utf-8').decode(bytes)) as { content: unknown };
  return { id, version: sha256Hex(bytes) as Version, content: { content: raw.content, files }, writable: true };
}
