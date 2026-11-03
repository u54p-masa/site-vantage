// 保存先の口の型(詳細設計 §14.2)。保存先の実装はこの形を満たし、メインの他の部品は実装の型を知らない。実装を 1 つも import しない。
import type {
  FileRole as SharedFileRole,
  LibraryItem,
  LibraryItemInput,
  LibraryListing,
  OperationStateDto,
  PlacementInput,
  PlacementRecord,
  StorageStatusDto,
} from '../../shared/model3d-api.ts';
import { bimRecordFiles } from '../../shared/bim-api.ts';
import type { ResultError } from '../../shared/result.ts';

export type { LibraryItem, LibraryItemInput, LibraryListing, PlacementInput, PlacementRecord };

/**
 * 準備のファイルの役割。renderer から受ける役割(shared の FileRole)に、main の中だけで使う marks(メッシュ化の結果の印のファイル。
 * 詳細設計 §17.2.4)を足したもの。IPC の isFileRole は marks を受けない。
 */
export type FileRole = SharedFileRole | 'marks' | 'docFile';
/** main の中の役割の確かめ(保存先の prepare が使う)。docFile はサイトの文書に属するファイル(詳細設計 §18.2.3)。 */
export const isMainFileRole = (v: unknown): v is FileRole => v === 'model' || v === 'icon' || v === 'thumbnail' || v === 'marks' || v === 'docFile';

/** 保存先が決める不透明な値。比べず、受けて返すだけ。 */
export type Version = string & { readonly __brand: 'StorageVersion' };
export type RecordId = string & { readonly __brand: 'StorageRecordId' };
/** レンダラが決める操作 ID(UUID)。保存先は 24 時間覚える。 */
export type OperationId = string;

/** 配置の範囲。instanceUrl は正規化の後(機能設計 §2.4.1)、siteId は IVION のサイト ID。 */
export interface PlacementScope {
  readonly instanceUrl: string;
  readonly siteId: number;
}
/**
 * サイトの文書の表(詳細設計 §18.2.3)。名前ごとに「文書のバイト列から参照するファイル名の列を返す関数」を持ち、読めない文書には null を返す。
 * 保存先は文書の中身をこの関数でしか解釈しない。名前は表のキーだけを受け、パスに直接入れない。
 */
export const SITE_DOCS = { bim: bimRecordFiles } as const satisfies Readonly<Record<string, (bytes: Uint8Array) => readonly string[] | null>>;
export type SiteDocName = keyof typeof SITE_DOCS;
export const isSiteDocName = (v: unknown): v is SiteDocName => typeof v === 'string' && Object.hasOwn(SITE_DOCS, v);

/** results は配置の記録とは別の結果の置き場(メッシュ化の結果。詳細設計 §17.2.4)。siteDoc はサイトの文書に属するファイルの置き場(§18.2.3)。範囲は配置と同じ。 */
export type Area =
  | { readonly kind: 'placements'; readonly scope: PlacementScope }
  | { readonly kind: 'library' }
  | { readonly kind: 'results'; readonly scope: PlacementScope }
  | { readonly kind: 'siteDoc'; readonly scope: PlacementScope; readonly name: SiteDocName };

export type FileRef =
  | { readonly area: 'placementModel'; readonly scope: PlacementScope; readonly id: RecordId; readonly name: string }
  | { readonly area: 'placementIcon'; readonly scope: PlacementScope; readonly id: RecordId }
  | { readonly area: 'library'; readonly itemId: RecordId; readonly name: string }
  | { readonly area: 'result'; readonly scope: PlacementScope; readonly id: RecordId; readonly name: string }
  | { readonly area: 'siteDocFile'; readonly scope: PlacementScope; readonly name: SiteDocName; readonly file: string };
export type WriteCondition = { readonly kind: 'absent' } | { readonly kind: 'match'; readonly version: Version };

export const STORAGE_ERROR_KINDS = [
  'notFound',
  'readOnly',
  'forbidden',
  'conflict',
  'network',
  'outcomeUnknown',
  'rateLimited',
  'noSpace',
  'authRequired',
  'reauthResumable',
  'corrupt',
  'aborted',
  'storageUnavailable',
] as const;
export type StorageErrorKind = (typeof STORAGE_ERROR_KINDS)[number];

/** 保存先の失敗。種別と待つ時間だけを持ち、実装の原文(OS のエラー・HTTP の本文・パス)を載せない。 */
export class StorageError extends Error {
  readonly kind: StorageErrorKind;
  readonly retryAfterMs: number | undefined;
  constructor(kind: StorageErrorKind, retryAfterMs?: number) {
    super(kind);
    this.name = 'StorageError';
    this.kind = kind;
    this.retryAfterMs = retryAfterMs;
  }
  toResultError(): ResultError {
    return { kind: this.kind, ...(this.kind === 'rateLimited' && this.retryAfterMs !== undefined ? { retryAfterMs: this.retryAfterMs } : {}) };
  }
}

/**
 * 入力の形の誤り(詳細設計 §14.3.4)。保存先の誤りではないので StorageErrorKind に足さず、IPC の層が Result の invalidArgument に写す。
 * 原文とパスを持たない。
 */
export class InvalidArgumentError extends Error {
  constructor() {
    super('invalidArgument');
    this.name = 'InvalidArgumentError';
  }
  toResultError(): ResultError {
    return { kind: 'invalidArgument' };
  }
}

export type StorageStatus = StorageStatusDto;

export interface Versioned<T> {
  readonly id: RecordId;
  readonly version: Version;
  readonly content: T;
  readonly writable: boolean;
}
export interface Unreadable {
  readonly id: RecordId;
  readonly kind: 'corrupt' | 'newerFormat';
}

export interface FileWriter {
  /** 先頭から順に送る。1 回 16 MiB まで。同じ offset の再送は冪等。 */
  write(offset: number, chunk: Uint8Array): Promise<void>;
  /** 送った量が全体と一致するときだけ終える。準備なら準備の確定(null)、変換結果なら条件を確かめて置き換え、版を返す。 */
  finish(): Promise<Version | null>;
  abort(): Promise<void>;
}

export type OperationState = OperationStateDto;

/**
 * ラベルの置き場の記録(AI のラベル付け。詳細設計 §15.8.1)。範囲は配置と同じ。中身は JSON の値のまま返し、形は label-repository.ts が確かめる。
 */
export interface LabelEntry {
  readonly id: RecordId;
  readonly content: unknown;
  /** その記録のファイルの名前と大きさ。 */
  readonly files: readonly { readonly name: string; readonly size: number }[];
}

/**
 * 結果の置き場の記録(詳細設計 §17.2.4)。content は JSON の値のまま持ち(形は呼び手の parseMeshRecord などが確かめる)、
 * files は記録が参照するファイルの名前の列(回収はこれで参照を数える)。
 */
export interface ResultEntry {
  readonly content: unknown;
  readonly files: readonly string[];
}

export type StorageChange =
  | { readonly area: 'placements'; readonly scope: PlacementScope; readonly ids: readonly RecordId[] | null }
  | { readonly area: 'library'; readonly ids: readonly RecordId[] | null }
  | { readonly area: 'siteDoc'; readonly scope: PlacementScope; readonly name: SiteDocName };

export interface StorageProvider {
  status(): Promise<StorageStatus>;
  startAuth(): Promise<void>;
  onStatusChanged(listener: () => void): () => void;
  /** 保存先の形の検証。IPC は長さだけを見て、ここで形を見る。 */
  isRecordId(value: string): value is RecordId;

  listPlacements(scope: PlacementScope): Promise<{ readonly records: Versioned<PlacementRecord>[]; readonly unreadable: Unreadable[] }>;
  getPlacement(scope: PlacementScope, id: RecordId): Promise<Versioned<PlacementRecord>>;
  putPlacement(
    scope: PlacementScope,
    id: RecordId | null,
    content: PlacementInput,
    expected: Version | null,
    op: OperationId | null,
  ): Promise<{ readonly id: RecordId; readonly version: Version }>;
  removePlacement(scope: PlacementScope, id: RecordId, expected: Version): Promise<{ readonly filesLeft: boolean }>;

  listLibrary(): Promise<LibraryListing>;
  putItem(
    id: RecordId | null,
    content: LibraryItemInput,
    expected: Version | null,
    createCategory: string | null,
    op: OperationId | null,
  ): Promise<{ readonly id: RecordId; readonly version: Version; readonly catalogVersion: Version; readonly categoryCreated: boolean }>;
  removeItem(id: RecordId, expected: Version): Promise<{ readonly filesLeft: boolean }>;
  addCategory(name: string): Promise<Version>;
  renameCategory(from: string, to: string): Promise<Version>;
  removeCategory(name: string): Promise<Version>;

  statFile(ref: FileRef): Promise<{ readonly size: number; readonly version: Version }>;
  /** expected と今の版が違えば conflict(読む途中で変わったファイルを継ぎ合わせない)。 */
  readFile(ref: FileRef, offset: number, size: number, expected: Version): Promise<Uint8Array>;
  prepare(op: OperationId, area: Area, role: FileRole, name: string, totalBytes: number): Promise<FileWriter>;
  prepareCopy(op: OperationId, from: FileRef, role: FileRole, name: string, onProgress: (done: number, total: number) => void, signal: AbortSignal): Promise<void>;
  /** 変換結果(機能設計 §13.23)だけ。準備を通さない。 */
  writeConverted(ref: FileRef, totalBytes: number, condition: WriteCondition): Promise<FileWriter>;

  queryOperation(op: OperationId): Promise<OperationState>;
  abortOperation(op: OperationId): Promise<void>;
  recover(): Promise<{ readonly removed: number; readonly completed: number }>;

  // ---- ラベル(詳細設計 §15.8.1・§15.8.4)。置き換えの順は label-repository.ts が持ち、ここは 1 操作ずつ ----

  /** JSON として読めない記録は unreadable(corrupt)。 */
  listLabels(scope: PlacementScope): Promise<{ readonly records: LabelEntry[]; readonly unreadable: Unreadable[] }>;
  /** 無ければ notFound、JSON として読めなければ corrupt。 */
  getLabel(scope: PlacementScope, id: RecordId): Promise<LabelEntry>;
  /** 新しい記録の ID を採番する(ファイルを記録より先に書くため、書く前に決める)。 */
  newLabelId(): RecordId;
  /** 記録を書く(無ければ作り、あれば置き換える)。content は JSON にできる値。 */
  putLabel(scope: PlacementScope, id: RecordId, content: unknown): Promise<void>;
  /** 記録を消してからファイルを消す。無くても成功。記録を消せなければ失敗(ファイルに触れない)。 */
  removeLabel(scope: PlacementScope, id: RecordId): Promise<void>;
  writeLabelFile(scope: PlacementScope, id: RecordId, name: string, bytes: Uint8Array): Promise<void>;
  /** 無ければ notFound。 */
  readLabelFile(scope: PlacementScope, id: RecordId, name: string): Promise<Uint8Array>;
  /** インスタンスの全サイトのラベルの記録とファイルを消す。 */
  removeLabelInstance(instanceUrl: string): Promise<void>;

  // ---- 結果の置き場(詳細設計 §17.2.4)。版・準備と公開・回収は配置の記録と同じ規則。監視・3D モデルのタブの一覧・インスタンスの削除の対象にしない ----

  /** JSON として読めない・形の合わない記録は unreadable(corrupt)。 */
  listResults(scope: PlacementScope): Promise<{ readonly records: Versioned<ResultEntry>[]; readonly unreadable: Unreadable[] }>;
  /** 無ければ notFound、読めなければ corrupt。 */
  getResult(scope: PlacementScope, id: RecordId): Promise<Versioned<ResultEntry>>;
  /**
   * 記録を書く。id が null は新規(expected も null)、更新は読んだ版を expected に添える(違えば conflict)。
   * op の準備({kind: 'results', scope})のファイルを記録の置き場へ移す。files は記録が参照するファイルの名前の列。
   */
  putResult(
    scope: PlacementScope,
    id: RecordId | null,
    content: unknown,
    files: readonly string[],
    expected: Version | null,
    op: OperationId | null,
  ): Promise<{ readonly id: RecordId; readonly version: Version }>;
  /**
   * 読んだ版を添えて記録を消し、続けてファイルを消す。消せないファイルが残れば filesLeft。
   * expected が null は保存先が読めない記録(版が無い)を消すときだけで、読める記録なら conflict。
   */
  removeResult(scope: PlacementScope, id: RecordId, expected: Version | null): Promise<{ readonly filesLeft: boolean }>;

  // ---- サイトの文書(詳細設計 §18.2.3)。範囲ごとに名前 1 つの文書。版・原子的な書き込み・直列化は配置の記録と同じ規則 ----

  /** 無ければ notFound。 */
  getSiteDoc(scope: PlacementScope, name: SiteDocName): Promise<{ readonly version: Version; readonly bytes: Uint8Array }>;
  /**
   * 条件付きで文書を書き、新しい版を返す。条件が合わなければ conflict。op があればその操作の準備({kind: 'siteDoc'})のファイルを
   * 文書のファイルの置き場へ移してから書き、書けたら前の文書だけが参照するファイルを消す。成立した op の 2 回目は前の結果を返す。
   */
  putSiteDoc(scope: PlacementScope, name: SiteDocName, bytes: Uint8Array, condition: WriteCondition, op: OperationId | null): Promise<Version>;
  /** 読んだ版を条件に文書とファイルの置き場を消す。条件が合わなければ conflict。ファイルの一部を消せずに残したら filesLeft。 */
  removeSiteDoc(scope: PlacementScope, name: SiteDocName, expected: Version): Promise<{ readonly filesLeft: boolean }>;

  /** 自分の書き込みは知らせない。ids が null は全件の照合。戻りの関数で止める。範囲の監視はサイトの文書の変更も {area: 'siteDoc'} で知らせる。 */
  watch(target: PlacementScope | 'library', listener: (change: StorageChange) => void): () => void;
  dispose(): Promise<void>;
}

/** 1 ファイルの上限(機能設計 §13.3.5)。 */
export const MAX_FILE_BYTES = 1024 * 1024 * 1024;
/** 準備の開始で残す空き(詳細設計 §14.3.6)。 */
export const FREE_MARGIN_BYTES = 64 * 1024 * 1024;
/** 操作の控えと準備を覚える時間・回収の猶予(機能設計 §13.3.8)。 */
export const OPERATION_TTL_MS = 24 * 60 * 60 * 1000;
