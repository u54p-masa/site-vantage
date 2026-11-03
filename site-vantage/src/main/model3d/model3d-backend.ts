// 3D モデルの IPC の受け手(詳細設計 §14.4)。取り回し番号 → 範囲の引き当て、ID の形の問い、書き込みの手の表と時間切れ、
// 写しの取り消しと進み、変更の知らせの 500 ms のまとめ、回収の時機を持つ。保存先の実装の型を知らない。
// 引数の形と上限は IPC の層(ipc.ts の registerModel3dIpc)が確かめた後に呼ばれる。
import { randomUUID } from 'node:crypto';
import {
  type AreaDto,
  type FileRefDto,
  type FileRole,
  type LibraryItemInput,
  type LibraryListing,
  type LibraryPutResult,
  MODEL3D_EVENTS,
  MODEL3D_LIMITS,
  type Model3dChanged,
  type Model3dProgress,
  type OperationStateDto,
  type PlacementInput,
  type PlacementListing,
  type PlacementPutResult,
  type PlacementRecord,
  type RemoveResult,
  type StorageStatusDto,
  type VersionedDto,
  type WriteConditionDto,
  isConvertedName,
} from '../../shared/model3d-api.ts';
import { safeLog } from '../safe-log.ts';
import {
  type Area,
  type FileRef,
  type FileWriter,
  InvalidArgumentError,
  type PlacementScope,
  type RecordId,
  type StorageChange,
  StorageError,
  type StorageProvider,
  type Version,
} from './storage-provider.ts';

/** 書き込みの手の時間切れ(最後の塊か開始から。詳細設計 §14.4.4)。 */
export const WRITER_TIMEOUT_MS = 60_000;
/** 変更の知らせをまとめる時間(機能設計 §13.3.6)。 */
export const CHANGE_BATCH_MS = 500;
/** 写しの進みを送る最短の間隔(詳細設計 §14.4.1)。 */
export const PROGRESS_INTERVAL_MS = 100;

/** 開いているサイト(取り回し番号と範囲)。 */
export interface OpenSite {
  readonly handle: number;
  readonly scope: PlacementScope;
}

/** Backend(ipc.ts)が持つサイトの口。閉じた番号の placementScope は aborted を投げる。 */
export interface SiteScopes {
  placementScope(handle: number): PlacementScope;
  /** サイトを開いた・閉じた・選択が変わったときに呼ぶ。閉じたら null。戻りの関数で解除する。 */
  onSiteChanged(listener: (site: OpenSite | null) => void): () => void;
}

/** registerModel3dIpc が検証の後に呼ぶ口(詳細設計 §14.4.1)。 */
export interface Model3dHandlers {
  status(): Promise<StorageStatusDto>;
  authStart(): Promise<void>;
  placementsList(handle: number): Promise<PlacementListing>;
  placementGet(handle: number, id: string): Promise<VersionedDto<PlacementRecord>>;
  placementPut(handle: number, id: string | null, input: PlacementInput, version: string | null, opId: string | null): Promise<PlacementPutResult>;
  placementRemove(handle: number, id: string, version: string): Promise<RemoveResult>;
  libraryList(): Promise<LibraryListing>;
  libraryPut(id: string | null, input: LibraryItemInput, version: string | null, createCategory: string | null, opId: string | null): Promise<LibraryPutResult>;
  libraryRemove(itemId: string, version: string): Promise<RemoveResult>;
  categoryAdd(name: string): Promise<string>;
  categoryRename(from: string, to: string): Promise<string>;
  categoryRemove(name: string): Promise<string>;
  fileStat(ref: FileRefDto): Promise<{ readonly size: number; readonly version: string }>;
  fileRead(ref: FileRefDto, offset: number, size: number, version: string): Promise<Uint8Array>;
  prepareBegin(opId: string, area: AreaDto, role: FileRole, name: string, totalBytes: number): Promise<string>;
  convertedBegin(ref: FileRefDto, totalBytes: number, condition: WriteConditionDto): Promise<string>;
  writeChunk(writeId: string, offset: number, chunk: Uint8Array): Promise<void>;
  writeFinish(writeId: string): Promise<string | null>;
  writeAbort(writeId: string): Promise<void>;
  prepareCopy(opId: string, from: FileRefDto, role: FileRole, name: string): Promise<void>;
  opQuery(opId: string): Promise<OperationStateDto>;
  opAbort(opId: string): Promise<void>;
  cancel(opId: string): void;
}

export interface Model3dBackendDeps {
  readonly storage: StorageProvider;
  readonly sites: SiteScopes;
  /** メイン → レンダラの知らせ(model3d:changed・model3d:progress)。 */
  readonly send: (channel: string, payload: Model3dChanged | Model3dProgress) => void;
}

/** 試験の口(storageStats)が読む数。 */
export interface Model3dStats {
  readonly writers: number;
  readonly copies: number;
  readonly watches: number;
  readonly recovered: { readonly runs: number; readonly removed: number; readonly completed: number };
}

interface WriteHandle {
  readonly writer: FileWriter;
  /** 配置の手はサイトの取り回し番号、ライブラリの手は null。 */
  readonly handle: number | null;
  readonly total: number;
  written: number;
  /** 直前に受けた塊(再送の判定)。 */
  last: { readonly offset: number; readonly length: number } | null;
  /** 塊の応答を待っている。 */
  busy: boolean;
  timer: ReturnType<typeof setTimeout>;
}

interface CopyOperation {
  readonly controller: AbortController;
  readonly handle: number | null;
}

/** まとめている ID。undefined は無し、null は全件の照合。 */
type Pending = Set<string> | null | undefined;

const sameScope = (a: PlacementScope, b: PlacementScope): boolean => a.instanceUrl === b.instanceUrl && a.siteId === b.siteId;
const merge = (pending: Pending, ids: readonly string[] | null): Pending => {
  if (pending === null || ids === null) return null;
  const out = pending ?? new Set<string>();
  for (const id of ids) out.add(id);
  return out;
};
const aborted = (): StorageError => new StorageError('aborted');
const invalid = (): InvalidArgumentError => new InvalidArgumentError();

export class Model3dBackend implements Model3dHandlers {
  readonly #storage: StorageProvider;
  readonly #sites: SiteScopes;
  readonly #send: Model3dBackendDeps['send'];
  readonly #writers = new Map<string, WriteHandle>();
  /** 開始の応答を待っている手の数(8 個までの数に入れる)。 */
  #opening = 0;
  readonly #copies = new Map<string, CopyOperation>();
  #site: OpenSite | null = null;
  #stopLibraryWatch: (() => void) | null = null;
  #stopSiteWatch: (() => void) | null = null;
  readonly #stopSiteListener: () => void;
  #pendingPlacements: Pending = undefined;
  #pendingLibrary: Pending = undefined;
  #flushTimer: ReturnType<typeof setTimeout> | null = null;
  #recovered = { runs: 0, removed: 0, completed: 0 };
  #disposed = false;

  constructor(deps: Model3dBackendDeps) {
    this.#storage = deps.storage;
    this.#sites = deps.sites;
    this.#send = deps.send;
    this.#stopLibraryWatch = this.#watch('library');
    this.#stopSiteListener = deps.sites.onSiteChanged((site) => this.#siteChanged(site));
    // 回収は起動の後に裏で 1 回(機能設計 §13.3.8)。画面の操作を待たせない。
    void this.recoverNow().catch(() => undefined);
  }

  // ---- 引き当て ----

  /** ID の形は保存先が決める(詳細設計 §14.4.2)。 */
  #id(value: string): RecordId {
    if (!this.#storage.isRecordId(value)) throw invalid();
    return value;
  }

  #ref(dto: FileRefDto): FileRef {
    switch (dto.area) {
      case 'placementModel': {
        const id = this.#id(dto.id);
        return { area: 'placementModel', scope: this.#sites.placementScope(dto.handle), id, name: dto.name };
      }
      case 'placementIcon': {
        const id = this.#id(dto.id);
        return { area: 'placementIcon', scope: this.#sites.placementScope(dto.handle), id };
      }
      case 'library':
        return { area: 'library', itemId: this.#id(dto.itemId), name: dto.name };
    }
  }

  #area(dto: AreaDto): Area {
    return dto.kind === 'library' ? { kind: 'library' } : { kind: 'placements', scope: this.#sites.placementScope(dto.handle) };
  }

  // ---- 記録とライブラリ ----

  status(): Promise<StorageStatusDto> {
    return this.#storage.status();
  }

  authStart(): Promise<void> {
    return this.#storage.startAuth();
  }

  placementsList(handle: number): Promise<PlacementListing> {
    return this.#storage.listPlacements(this.#sites.placementScope(handle));
  }

  placementGet(handle: number, id: string): Promise<VersionedDto<PlacementRecord>> {
    const recordId = this.#id(id);
    return this.#storage.getPlacement(this.#sites.placementScope(handle), recordId);
  }

  placementPut(handle: number, id: string | null, input: PlacementInput, version: string | null, opId: string | null): Promise<PlacementPutResult> {
    const recordId = id === null ? null : this.#id(id);
    return this.#storage.putPlacement(this.#sites.placementScope(handle), recordId, input, version as Version | null, opId);
  }

  async placementRemove(handle: number, id: string, version: string): Promise<RemoveResult> {
    const recordId = this.#id(id);
    return this.#afterRemove(await this.#storage.removePlacement(this.#sites.placementScope(handle), recordId, version as Version));
  }

  libraryList(): Promise<LibraryListing> {
    return this.#storage.listLibrary();
  }

  libraryPut(id: string | null, input: LibraryItemInput, version: string | null, createCategory: string | null, opId: string | null): Promise<LibraryPutResult> {
    const itemId = id === null ? null : this.#id(id);
    return this.#storage.putItem(itemId, input, version as Version | null, createCategory, opId);
  }

  async libraryRemove(itemId: string, version: string): Promise<RemoveResult> {
    const id = this.#id(itemId);
    return this.#afterRemove(await this.#storage.removeItem(id, version as Version));
  }

  /** ファイルが残ったら裏で回収する(機能設計 §13.3.8)。結果はレンダラへ送らない。 */
  #afterRemove(result: RemoveResult): RemoveResult {
    if (result.filesLeft) void this.recoverNow().catch(() => undefined);
    return result;
  }

  categoryAdd(name: string): Promise<string> {
    return this.#storage.addCategory(name);
  }

  categoryRename(from: string, to: string): Promise<string> {
    return this.#storage.renameCategory(from, to);
  }

  categoryRemove(name: string): Promise<string> {
    return this.#storage.removeCategory(name);
  }

  // ---- ファイル ----

  fileStat(ref: FileRefDto): Promise<{ readonly size: number; readonly version: string }> {
    return this.#storage.statFile(this.#ref(ref));
  }

  fileRead(ref: FileRefDto, offset: number, size: number, version: string): Promise<Uint8Array> {
    return this.#storage.readFile(this.#ref(ref), offset, size, version as Version);
  }

  prepareBegin(opId: string, area: AreaDto, role: FileRole, name: string, totalBytes: number): Promise<string> {
    const target = this.#area(area);
    const handle = area.kind === 'placements' ? area.handle : null;
    return this.#open(handle, totalBytes, () => this.#storage.prepare(opId, target, role, name, totalBytes));
  }

  convertedBegin(ref: FileRefDto, totalBytes: number, condition: WriteConditionDto): Promise<string> {
    // 変換結果の名前(<名前>.json)だけを受ける(機能設計 §13.7)。
    if (ref.area === 'placementIcon' || !isConvertedName(ref.name)) throw invalid();
    const target = this.#ref(ref);
    const handle = ref.area === 'placementModel' ? ref.handle : null;
    const cond = condition.kind === 'absent' ? condition : { kind: 'match' as const, version: condition.version as Version };
    return this.#open(handle, totalBytes, () => this.#storage.writeConverted(target, totalBytes, cond));
  }

  /** 手を開く。開いている手(と開きかけ)は 8 個まで。開く間にサイトが替われば捨てて aborted。 */
  async #open(handle: number | null, total: number, start: () => Promise<FileWriter>): Promise<string> {
    if (this.#disposed) throw aborted();
    if (this.#writers.size + this.#opening >= MODEL3D_LIMITS.openWriters) throw invalid();
    this.#opening++;
    let writer: FileWriter;
    try {
      writer = await start();
    } finally {
      this.#opening--;
    }
    if (this.#disposed || (handle !== null && this.#site?.handle !== handle)) {
      void writer.abort().catch(() => undefined);
      throw aborted();
    }
    const writeId = randomUUID();
    const entry: WriteHandle = { writer, handle, total, written: 0, last: null, busy: false, timer: this.#timeout(writeId) };
    this.#writers.set(writeId, entry);
    return writeId;
  }

  #timeout(writeId: string): ReturnType<typeof setTimeout> {
    return setTimeout(() => {
      const entry = this.#writers.get(writeId);
      if (entry !== undefined) this.#drop(writeId, entry);
    }, WRITER_TIMEOUT_MS);
  }

  #touch(writeId: string, entry: WriteHandle): void {
    clearTimeout(entry.timer);
    entry.timer = this.#timeout(writeId);
  }

  /** 表から外して時計を止め、手を捨てる。準備の置き場は消さない(取りやめは op-abort か回収)。 */
  #drop(writeId: string, entry: WriteHandle): void {
    this.#writers.delete(writeId);
    clearTimeout(entry.timer);
    void entry.writer.abort().catch(() => undefined);
  }

  /** 塊は送り済みの位置から順に受け、直前の塊の再送(同じ offset と長さ)だけを重ねて受ける。前の塊の応答の前に次を受けない。 */
  async writeChunk(writeId: string, offset: number, chunk: Uint8Array): Promise<void> {
    const entry = this.#writers.get(writeId);
    if (entry === undefined || entry.busy) throw invalid();
    const length = chunk.byteLength;
    const last = entry.last;
    const resend = last !== null && last.offset === offset && last.length === length && offset + length === entry.written;
    if (!resend && (offset !== entry.written || entry.written + length > entry.total)) throw invalid();
    entry.busy = true;
    this.#touch(writeId, entry);
    try {
      await entry.writer.write(offset, chunk);
    } finally {
      entry.busy = false;
    }
    // 書いている間に捨てられた手は結果を返さない。
    if (this.#writers.get(writeId) !== entry) throw aborted();
    if (!resend) {
      entry.written += length;
      entry.last = { offset, length };
    }
    this.#touch(writeId, entry);
  }

  /** 送り済みが全体と一致するときだけ終える。成功・失敗を問わず手を表から外す。 */
  async writeFinish(writeId: string): Promise<string | null> {
    const entry = this.#writers.get(writeId);
    if (entry === undefined || entry.busy || entry.written !== entry.total) throw invalid();
    this.#writers.delete(writeId);
    clearTimeout(entry.timer);
    return entry.writer.finish();
  }

  async writeAbort(writeId: string): Promise<void> {
    const entry = this.#writers.get(writeId);
    if (entry === undefined) throw invalid();
    this.#writers.delete(writeId);
    clearTimeout(entry.timer);
    await entry.writer.abort().catch(() => undefined);
  }

  // ---- 写し ----

  /** 準備へ写す。同じ操作 ID の写しが走っていれば拒む。取り消し・サイトの切り替えで切った写しは aborted。 */
  async prepareCopy(opId: string, from: FileRefDto, role: FileRole, name: string): Promise<void> {
    if (this.#disposed) throw aborted();
    if (this.#copies.has(opId)) throw invalid();
    const ref = this.#ref(from);
    // 写しの先は配置(ライブラリから置く・複製。詳細設計 §14.9.2)なので、開いているサイトに結びつける。
    const op: CopyOperation = { controller: new AbortController(), handle: from.area === 'library' ? (this.#site?.handle ?? null) : from.handle };
    this.#copies.set(opId, op);
    const signal = op.controller.signal;
    let lastSent = Number.NEGATIVE_INFINITY;
    let lastDone = -1;
    const onProgress = (done: number, total: number): void => {
      if (signal.aborted || done < lastDone) return;
      const now = Date.now();
      if (now - lastSent < PROGRESS_INTERVAL_MS) return;
      lastSent = now;
      lastDone = done;
      this.#send(MODEL3D_EVENTS.progress, { opId, done, total });
    };
    try {
      await this.#storage.prepareCopy(opId, ref, role, name, onProgress, signal);
      if (signal.aborted) throw aborted();
    } catch (error) {
      if (signal.aborted) throw aborted();
      throw error;
    } finally {
      if (this.#copies.get(opId) === op) this.#copies.delete(opId);
    }
  }

  cancel(opId: string): void {
    this.#copies.get(opId)?.controller.abort();
  }

  opQuery(opId: string): Promise<OperationStateDto> {
    return this.#storage.queryOperation(opId);
  }

  opAbort(opId: string): Promise<void> {
    return this.#storage.abortOperation(opId);
  }

  // ---- サイトと知らせ ----

  /** サイトの切り替え: そのサイトの配置の手と写しを切り、監視を掛け替える。ライブラリの手は残す。 */
  #siteChanged(site: OpenSite | null): void {
    for (const [writeId, entry] of [...this.#writers]) if (entry.handle !== null && entry.handle !== site?.handle) this.#drop(writeId, entry);
    for (const op of this.#copies.values()) if (op.handle !== null && op.handle !== site?.handle) op.controller.abort();
    this.#stopSiteWatch?.();
    this.#stopSiteWatch = null;
    this.#pendingPlacements = undefined;
    this.#site = site;
    if (site !== null && !this.#disposed) this.#stopSiteWatch = this.#watch(site.scope);
  }

  #watch(target: PlacementScope | 'library'): (() => void) | null {
    try {
      return this.#storage.watch(target, (change) => this.#changed(change));
    } catch {
      safeLog('storageFailed');
      return null;
    }
  }

  #changed(change: StorageChange): void {
    if (this.#disposed) return;
    // サイトの文書の変更は部材の当てはめ(BimService)が自分の監視で受ける(詳細設計 §18.2.3)。
    if (change.area === 'siteDoc') return;
    if (change.area === 'placements') {
      // 配置は開いているサイトの範囲のものだけ(機能設計 §13.3.6)。
      if (this.#site === null || !sameScope(change.scope, this.#site.scope)) return;
      this.#pendingPlacements = merge(this.#pendingPlacements, change.ids);
    } else {
      this.#pendingLibrary = merge(this.#pendingLibrary, change.ids);
    }
    this.#flushTimer ??= setTimeout(() => this.#flush(), CHANGE_BATCH_MS);
  }

  #flush(): void {
    this.#flushTimer = null;
    const placements = this.#pendingPlacements;
    const library = this.#pendingLibrary;
    this.#pendingPlacements = undefined;
    this.#pendingLibrary = undefined;
    if (placements !== undefined && this.#site !== null) {
      this.#send(MODEL3D_EVENTS.changed, { area: 'placements', handle: this.#site.handle, ids: placements === null ? null : [...placements] });
    }
    if (library !== undefined) this.#send(MODEL3D_EVENTS.changed, { area: 'library', ids: library === null ? null : [...library] });
  }

  // ---- 回収・寿命・試験の口 ----

  /** 回収を呼んで累計に足す。失敗はログにだけ残す。 */
  async recoverNow(): Promise<{ readonly removed: number; readonly completed: number }> {
    try {
      const result = await this.#storage.recover();
      this.#recovered = { runs: this.#recovered.runs + 1, removed: this.#recovered.removed + result.removed, completed: this.#recovered.completed + result.completed };
      return result;
    } catch (error) {
      safeLog('storageFailed', error instanceof StorageError ? { kind: error.kind } : {});
      throw error;
    }
  }

  statsForTest(): Model3dStats {
    return {
      writers: this.#writers.size,
      copies: this.#copies.size,
      watches: (this.#stopLibraryWatch === null ? 0 : 1) + (this.#stopSiteWatch === null ? 0 : 1),
      recovered: { ...this.#recovered },
    };
  }

  /** レンダラが落ちた・アプリの終了: 全部の手と写しを捨て、監視を止める。準備は回収に任せる。重ねて呼んでよい。 */
  async dispose(): Promise<void> {
    if (this.#disposed) return;
    this.#disposed = true;
    const writers = [...this.#writers.values()];
    this.#writers.clear();
    for (const entry of writers) clearTimeout(entry.timer);
    for (const op of this.#copies.values()) op.controller.abort();
    this.#stopSiteListener();
    this.#stopSiteWatch?.();
    this.#stopSiteWatch = null;
    this.#stopLibraryWatch?.();
    this.#stopLibraryWatch = null;
    if (this.#flushTimer !== null) clearTimeout(this.#flushTimer);
    this.#flushTimer = null;
    await Promise.all(writers.map((e) => e.writer.abort().catch(() => undefined)));
  }
}
