// 失敗を差し込む包み(詳細設計 §14.10・§14.11.2、機能設計 §13.6.4)。どの保存先も包め、共通の試験と試験の口だけが使う。本番の束には __SV_TEST_HOOKS__ の分岐の中からだけ入る。
// 口の操作の失敗の規則に加え、知らせの落とし・再同期の起こし・読み比べと書き込みの間の割り込み・束の外の書き手を持つ。
// 保存先の内側に届く差し込み(割り込み・内側の段の失敗・外の書き手)は FaultHooks を通す。偽の保存先は自分で持ち、ローカルは試験の補助が渡す。
import {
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

/** 規則を置ける口の操作。 */
export const PROVIDER_FAULT_OPS = [
  'status',
  'startAuth',
  'listPlacements',
  'getPlacement',
  'putPlacement',
  'removePlacement',
  'listLibrary',
  'putItem',
  'removeItem',
  'addCategory',
  'renameCategory',
  'removeCategory',
  'statFile',
  'readFile',
  'prepare',
  'prepareCopy',
  'writeConverted',
  'queryOperation',
  'abortOperation',
  'recover',
  'listLabels',
  'getLabel',
  'putLabel',
  'removeLabel',
  'writeLabelFile',
  'readLabelFile',
  'removeLabelInstance',
  'listResults',
  'getResult',
  'putResult',
  'removeResult',
  'getSiteDoc',
  'putSiteDoc',
  'removeSiteDoc',
] as const;
/** 書き込みの手(FileWriter)の操作。 */
export const WRITER_FAULT_OPS = ['write', 'finish', 'abort'] as const;
/** 口の内側の段。move は更新の公開で記録を書いた後・移しの前(新規ではファイルを移す前)、removeArea は記録の削除に続く置き場の消去。 */
export const INTERNAL_FAULT_POINTS = ['move', 'removeArea'] as const;

export type InternalFaultPoint = (typeof INTERNAL_FAULT_POINTS)[number];
export type FaultOp = (typeof PROVIDER_FAULT_OPS)[number] | (typeof WRITER_FAULT_OPS)[number] | InternalFaultPoint;
/** 読み比べと書き込みを分けて持つ操作(段 B)。 */
export type InterleaveOp = 'putPlacement' | 'putItem' | 'removePlacement' | 'removeItem';

export interface FaultRule {
  readonly op: FaultOp;
  readonly kind: StorageErrorKind;
  /** 失敗させる回数。無ければ規則を外すまで続ける。 */
  readonly times?: number;
  /** 真なら中身を呼んで成立させてから失敗を返す(応答の消失)。偽なら中身を呼ばずに失敗を返す。内側の段には効かない。 */
  readonly afterCommit?: boolean;
  /** rateLimited の待つ時間(ミリ秒)。 */
  readonly retryAfterMs?: number;
}

/** 束の外の書き手が書き替える目録(ローカルの catalog.json と同じ形)。 */
export interface ExternalCatalog {
  categories: string[];
  items: ({ itemId: string } & LibraryItem)[];
}

/** 束の外の書き手(自分の書き込みの抑止を通らず、知らせの対象になる)。 */
export interface ExternalWriter {
  /** 記録を直接書く(無ければ作る)。 */
  writePlacement(scope: PlacementScope, record: PlacementRecord): Promise<void>;
  removePlacement(scope: PlacementScope, id: RecordId): Promise<void>;
  /** 目録を読んで mutate で書き替えて書く。 */
  writeCatalog(mutate: (catalog: ExternalCatalog) => void): Promise<void>;
  /** サイトの文書を直接書く(null は消す。詳細設計 §18.2.3)。 */
  writeSiteDoc(scope: PlacementScope, name: SiteDocName, bytes: Uint8Array | null): Promise<void>;
  /** ファイルを直接置く(記録が無ければ参照されない置き場になる)。 */
  writeFile(ref: FileRef, bytes: Uint8Array): Promise<void>;
}

/** 保存先の内側へ届く差し込み。 */
export interface FaultHooks {
  setInterleave(op: InterleaveOp, fn: () => Promise<void>): void;
  failInternal(point: InternalFaultPoint, kind: StorageErrorKind, times: number): void;
  external(): ExternalWriter;
}

export interface FaultyStorageOptions {
  /** 無ければ中身が FaultHooks を持つときそれを使う(偽の保存先)。 */
  readonly hooks?: Partial<FaultHooks>;
}

const isInternal = (op: FaultOp): op is InternalFaultPoint => (INTERNAL_FAULT_POINTS as readonly string[]).includes(op);
type RunFault = <T>(op: FaultOp, call: () => Promise<T>) => Promise<T>;

class FaultyWriter implements FileWriter {
  readonly #inner: FileWriter;
  readonly #run: RunFault;
  constructor(inner: FileWriter, run: RunFault) {
    this.#inner = inner;
    this.#run = run;
  }
  write(offset: number, chunk: Uint8Array): Promise<void> {
    return this.#run('write', () => this.#inner.write(offset, chunk));
  }
  finish(): Promise<Version | null> {
    return this.#run('finish', () => this.#inner.finish());
  }
  abort(): Promise<void> {
    return this.#run('abort', () => this.#inner.abort());
  }
}

export class FaultyStorage implements StorageProvider {
  readonly #inner: StorageProvider;
  readonly #hooks: Partial<FaultHooks>;
  #rule: { readonly rule: FaultRule; remaining: number } | null = null;
  #internal: InternalFaultPoint | null = null;
  #drop = 0;
  readonly #listeners = new Set<{ readonly target: PlacementScope | 'library'; readonly listener: (change: StorageChange) => void }>();

  constructor(inner: StorageProvider, options: FaultyStorageOptions = {}) {
    this.#inner = inner;
    this.#hooks = options.hooks ?? FaultyStorage.#hooksOf(inner);
  }

  static #hooksOf(inner: StorageProvider): Partial<FaultHooks> {
    const candidate = inner as StorageProvider & Partial<FaultHooks>;
    return typeof candidate.external === 'function' ? candidate : {};
  }

  // ---- 差し込みの口 ----

  /** 規則を置く。null で外す(内側の段の規則も外す)。 */
  setRule(rule: FaultRule | null): void {
    if (this.#internal !== null) {
      this.#hooks.failInternal?.(this.#internal, 'storageUnavailable', 0);
      this.#internal = null;
    }
    this.#rule = null;
    if (rule === null) return;
    const times = rule.times ?? Number.POSITIVE_INFINITY;
    if (!(times > 0)) return;
    if (isInternal(rule.op)) {
      if (this.#hooks.failInternal === undefined) throw new Error('internal faults are not supported by this storage');
      this.#hooks.failInternal(rule.op, rule.kind, times);
      this.#internal = rule.op;
      return;
    }
    this.#rule = { rule, remaining: times };
  }

  /** 次の n 件の変更の知らせを受け手へ渡さない。 */
  dropChanges(n: number): void {
    this.#drop = Math.max(0, Math.floor(n));
  }

  /** 見ている受け手へ全件の照合(ids: null)を送る。 */
  resync(): void {
    for (const { target, listener } of [...this.#listeners]) {
      listener(target === 'library' ? { area: 'library', ids: null } : { area: 'placements', scope: target, ids: null });
    }
  }

  /** 段 B の保存先で、次の op の読み比べの後・書き込みの前に fn を待つ。 */
  interleave(op: InterleaveOp, fn: () => Promise<void>): void {
    if (this.#hooks.setInterleave === undefined) throw new Error('interleave is not supported by this storage');
    this.#hooks.setInterleave(op, fn);
  }

  /** 束の外の書き手。 */
  external(): ExternalWriter {
    if (this.#hooks.external === undefined) throw new Error('external writer is not supported by this storage');
    return this.#hooks.external();
  }

  // ---- 口(規則を当てて中身へ渡す) ----

  status(): Promise<StorageStatus> {
    return this.#run('status', () => this.#inner.status());
  }
  startAuth(): Promise<void> {
    return this.#run('startAuth', () => this.#inner.startAuth());
  }
  onStatusChanged(listener: () => void): () => void {
    return this.#inner.onStatusChanged(listener);
  }
  isRecordId(value: string): value is RecordId {
    return this.#inner.isRecordId(value);
  }
  listPlacements(scope: PlacementScope): Promise<{ readonly records: Versioned<PlacementRecord>[]; readonly unreadable: Unreadable[] }> {
    return this.#run('listPlacements', () => this.#inner.listPlacements(scope));
  }
  getPlacement(scope: PlacementScope, id: RecordId): Promise<Versioned<PlacementRecord>> {
    return this.#run('getPlacement', () => this.#inner.getPlacement(scope, id));
  }
  putPlacement(
    scope: PlacementScope,
    id: RecordId | null,
    content: PlacementInput,
    expected: Version | null,
    op: OperationId | null,
  ): Promise<{ readonly id: RecordId; readonly version: Version }> {
    return this.#run('putPlacement', () => this.#inner.putPlacement(scope, id, content, expected, op));
  }
  removePlacement(scope: PlacementScope, id: RecordId, expected: Version): Promise<{ readonly filesLeft: boolean }> {
    return this.#run('removePlacement', () => this.#inner.removePlacement(scope, id, expected));
  }
  listLibrary(): Promise<LibraryListing> {
    return this.#run('listLibrary', () => this.#inner.listLibrary());
  }
  putItem(
    id: RecordId | null,
    content: LibraryItemInput,
    expected: Version | null,
    createCategory: string | null,
    op: OperationId | null,
  ): Promise<{ readonly id: RecordId; readonly version: Version; readonly catalogVersion: Version; readonly categoryCreated: boolean }> {
    return this.#run('putItem', () => this.#inner.putItem(id, content, expected, createCategory, op));
  }
  removeItem(id: RecordId, expected: Version): Promise<{ readonly filesLeft: boolean }> {
    return this.#run('removeItem', () => this.#inner.removeItem(id, expected));
  }
  addCategory(name: string): Promise<Version> {
    return this.#run('addCategory', () => this.#inner.addCategory(name));
  }
  renameCategory(from: string, to: string): Promise<Version> {
    return this.#run('renameCategory', () => this.#inner.renameCategory(from, to));
  }
  removeCategory(name: string): Promise<Version> {
    return this.#run('removeCategory', () => this.#inner.removeCategory(name));
  }
  statFile(ref: FileRef): Promise<{ readonly size: number; readonly version: Version }> {
    return this.#run('statFile', () => this.#inner.statFile(ref));
  }
  readFile(ref: FileRef, offset: number, size: number, expected: Version): Promise<Uint8Array> {
    return this.#run('readFile', () => this.#inner.readFile(ref, offset, size, expected));
  }
  async prepare(op: OperationId, area: Area, role: FileRole, name: string, totalBytes: number): Promise<FileWriter> {
    const writer = await this.#run('prepare', () => this.#inner.prepare(op, area, role, name, totalBytes));
    return new FaultyWriter(writer, (o, call) => this.#run(o, call));
  }
  prepareCopy(op: OperationId, from: FileRef, role: FileRole, name: string, onProgress: (done: number, total: number) => void, signal: AbortSignal): Promise<void> {
    return this.#run('prepareCopy', () => this.#inner.prepareCopy(op, from, role, name, onProgress, signal));
  }
  async writeConverted(ref: FileRef, totalBytes: number, condition: WriteCondition): Promise<FileWriter> {
    const writer = await this.#run('writeConverted', () => this.#inner.writeConverted(ref, totalBytes, condition));
    return new FaultyWriter(writer, (o, call) => this.#run(o, call));
  }
  queryOperation(op: OperationId): Promise<OperationState> {
    return this.#run('queryOperation', () => this.#inner.queryOperation(op));
  }
  abortOperation(op: OperationId): Promise<void> {
    return this.#run('abortOperation', () => this.#inner.abortOperation(op));
  }
  recover(): Promise<{ readonly removed: number; readonly completed: number }> {
    return this.#run('recover', () => this.#inner.recover());
  }
  listLabels(scope: PlacementScope): Promise<{ readonly records: LabelEntry[]; readonly unreadable: Unreadable[] }> {
    return this.#run('listLabels', () => this.#inner.listLabels(scope));
  }
  getLabel(scope: PlacementScope, id: RecordId): Promise<LabelEntry> {
    return this.#run('getLabel', () => this.#inner.getLabel(scope, id));
  }
  newLabelId(): RecordId {
    return this.#inner.newLabelId();
  }
  putLabel(scope: PlacementScope, id: RecordId, content: unknown): Promise<void> {
    return this.#run('putLabel', () => this.#inner.putLabel(scope, id, content));
  }
  removeLabel(scope: PlacementScope, id: RecordId): Promise<void> {
    return this.#run('removeLabel', () => this.#inner.removeLabel(scope, id));
  }
  writeLabelFile(scope: PlacementScope, id: RecordId, name: string, bytes: Uint8Array): Promise<void> {
    return this.#run('writeLabelFile', () => this.#inner.writeLabelFile(scope, id, name, bytes));
  }
  readLabelFile(scope: PlacementScope, id: RecordId, name: string): Promise<Uint8Array> {
    return this.#run('readLabelFile', () => this.#inner.readLabelFile(scope, id, name));
  }
  removeLabelInstance(instanceUrl: string): Promise<void> {
    return this.#run('removeLabelInstance', () => this.#inner.removeLabelInstance(instanceUrl));
  }
  listResults(scope: PlacementScope): Promise<{ readonly records: Versioned<ResultEntry>[]; readonly unreadable: Unreadable[] }> {
    return this.#run('listResults', () => this.#inner.listResults(scope));
  }

  getResult(scope: PlacementScope, id: RecordId): Promise<Versioned<ResultEntry>> {
    return this.#run('getResult', () => this.#inner.getResult(scope, id));
  }

  putResult(
    scope: PlacementScope,
    id: RecordId | null,
    content: unknown,
    files: readonly string[],
    expected: Version | null,
    op: OperationId | null,
  ): Promise<{ readonly id: RecordId; readonly version: Version }> {
    return this.#run('putResult', () => this.#inner.putResult(scope, id, content, files, expected, op));
  }

  removeResult(scope: PlacementScope, id: RecordId, expected: Version | null): Promise<{ readonly filesLeft: boolean }> {
    return this.#run('removeResult', () => this.#inner.removeResult(scope, id, expected));
  }

  getSiteDoc(scope: PlacementScope, name: SiteDocName): Promise<{ readonly version: Version; readonly bytes: Uint8Array }> {
    return this.#run('getSiteDoc', () => this.#inner.getSiteDoc(scope, name));
  }

  putSiteDoc(scope: PlacementScope, name: SiteDocName, bytes: Uint8Array, condition: WriteCondition, op: OperationId | null): Promise<Version> {
    return this.#run('putSiteDoc', () => this.#inner.putSiteDoc(scope, name, bytes, condition, op));
  }

  removeSiteDoc(scope: PlacementScope, name: SiteDocName, expected: Version): Promise<{ readonly filesLeft: boolean }> {
    return this.#run('removeSiteDoc', () => this.#inner.removeSiteDoc(scope, name, expected));
  }

  watch(target: PlacementScope | 'library', listener: (change: StorageChange) => void): () => void {
    const entry = { target, listener };
    this.#listeners.add(entry);
    const stop = this.#inner.watch(target, (change) => {
      if (this.#drop > 0) {
        this.#drop -= 1;
        return;
      }
      listener(change);
    });
    return () => {
      this.#listeners.delete(entry);
      stop();
    };
  }
  dispose(): Promise<void> {
    this.#listeners.clear();
    return this.#inner.dispose();
  }

  // ---- 内部 ----

  /** 規則が op に当たれば回数を 1 減らし、印に従って中身を呼ぶか呼ばずに失敗を返す。 */
  async #run<T>(op: FaultOp, call: () => Promise<T>): Promise<T> {
    const current = this.#rule;
    if (current === null || current.rule.op !== op) return call();
    current.remaining -= 1;
    if (current.remaining <= 0) this.#rule = null;
    if (current.rule.afterCommit === true) await call();
    throw new StorageError(current.rule.kind, current.rule.retryAfterMs);
  }
}
