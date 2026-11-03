// 保存先の種類 → 実装の表(詳細設計 §14.1.1、機能設計 §13.4)。今は local の 1 行。
// 種類が表に無い・接続の情報の形が合わない・作るのに失敗したときは UnavailableStorage を返し、ローカルを含む別の保存先へ読み書きしない。
import { LocalStorageProvider, type LocalStorageOptions } from './local-storage.ts';
import {
  MAX_FILE_BYTES,
  StorageError,
  type FileWriter,
  type LabelEntry,
  type LibraryListing,
  type OperationState,
  type PlacementRecord,
  type RecordId,
  type StorageProvider,
  type StorageStatus,
  type Unreadable,
  type Version,
  type Versioned,
} from './storage-provider.ts';

export interface StorageDeps {
  /** <userData>/model3d。 */
  readonly root: string;
  readonly now?: () => number;
  /** ローカルの保存先へそのまま渡す差し替え(スリープからの復帰の powerMonitor、回収の猶予、試験の fs など)。 */
  readonly local?: Omit<LocalStorageOptions, 'root' | 'now'>;
}

type Factory = (options: Readonly<Record<string, unknown>>, deps: StorageDeps) => Promise<StorageProvider>;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** 種類 → 実装。Box・S3・Google Drive は実装を足すときにここへ 1 行足す(機能設計 §13.6.1)。 */
const FACTORIES: Readonly<Record<string, Factory>> = {
  local: async (options, deps) => {
    // ローカルの接続の情報は空。
    if (Object.keys(options).length > 0) throw new Error('options');
    return LocalStorageProvider.create({ ...deps.local, root: deps.root, ...(deps.now ? { now: deps.now } : {}) });
  },
};

/** 状態に出す種類の名前(知らない値は unknown)。 */
function typeLabel(type: unknown): string {
  return typeof type === 'string' && /^[a-z0-9-]{1,32}$/.test(type) ? type : 'unknown';
}

/**
 * 設定の storage の項目から保存先を作る。項目なしはローカル。
 * 形は {type: string, options?: object}。知らないキーを持つもの・種類が表に無いもの・作るのに失敗したものは UnavailableStorage。
 */
export async function createStorage(setting: unknown, deps: StorageDeps): Promise<StorageProvider> {
  if (setting === undefined || setting === null) return FACTORIES['local']!({}, deps).catch(() => new UnavailableStorage('local'));
  if (!isObject(setting) || !Object.keys(setting).every((k) => k === 'type' || k === 'options')) return new UnavailableStorage('unknown');
  const { type, options } = setting;
  const factory = typeof type === 'string' && Object.hasOwn(FACTORIES, type) ? FACTORIES[type] : undefined;
  if (factory === undefined) return new UnavailableStorage(typeLabel(type));
  if (options !== undefined && !isObject(options)) return new UnavailableStorage(typeLabel(type));
  try {
    return await factory(options ?? {}, deps);
  } catch {
    return new UnavailableStorage(typeLabel(type));
  }
}

const unavailable = (): Promise<never> => Promise.reject(new StorageError('storageUnavailable'));

/** 使えない保存先。状態は unavailable で、他の操作はすべて storageUnavailable。 */
export class UnavailableStorage implements StorageProvider {
  readonly #type: string;

  constructor(type: string) {
    this.#type = type;
  }

  async status(): Promise<StorageStatus> {
    return {
      type: this.#type,
      state: 'unavailable',
      placementsWritable: false,
      libraryWritable: false,
      maxFileBytes: MAX_FILE_BYTES,
      freeBytes: null,
      cachesLocally: false,
      guarantee: 'A',
    };
  }
  startAuth(): Promise<void> {
    return unavailable();
  }
  onStatusChanged(_listener: () => void): () => void {
    return () => undefined;
  }
  isRecordId(_value: string): _value is RecordId {
    return false;
  }
  listPlacements(): Promise<{ readonly records: Versioned<PlacementRecord>[]; readonly unreadable: Unreadable[] }> {
    return unavailable();
  }
  getPlacement(): Promise<Versioned<PlacementRecord>> {
    return unavailable();
  }
  putPlacement(): Promise<{ readonly id: RecordId; readonly version: Version }> {
    return unavailable();
  }
  removePlacement(): Promise<{ readonly filesLeft: boolean }> {
    return unavailable();
  }
  listLibrary(): Promise<LibraryListing> {
    return unavailable();
  }
  putItem(): Promise<{ readonly id: RecordId; readonly version: Version; readonly catalogVersion: Version; readonly categoryCreated: boolean }> {
    return unavailable();
  }
  removeItem(): Promise<{ readonly filesLeft: boolean }> {
    return unavailable();
  }
  addCategory(): Promise<Version> {
    return unavailable();
  }
  renameCategory(): Promise<Version> {
    return unavailable();
  }
  removeCategory(): Promise<Version> {
    return unavailable();
  }
  statFile(): Promise<{ readonly size: number; readonly version: Version }> {
    return unavailable();
  }
  readFile(): Promise<Uint8Array> {
    return unavailable();
  }
  prepare(): Promise<FileWriter> {
    return unavailable();
  }
  prepareCopy(): Promise<void> {
    return unavailable();
  }
  writeConverted(): Promise<FileWriter> {
    return unavailable();
  }
  queryOperation(): Promise<OperationState> {
    return unavailable();
  }
  abortOperation(): Promise<void> {
    return unavailable();
  }
  recover(): Promise<{ readonly removed: number; readonly completed: number }> {
    return unavailable();
  }
  listLabels(): Promise<{ readonly records: LabelEntry[]; readonly unreadable: Unreadable[] }> {
    return unavailable();
  }
  getLabel(): Promise<LabelEntry> {
    return unavailable();
  }
  newLabelId(): RecordId {
    throw new StorageError('storageUnavailable');
  }
  putLabel(): Promise<void> {
    return unavailable();
  }
  removeLabel(): Promise<void> {
    return unavailable();
  }
  writeLabelFile(): Promise<void> {
    return unavailable();
  }
  readLabelFile(): Promise<Uint8Array> {
    return unavailable();
  }
  removeLabelInstance(): Promise<void> {
    return unavailable();
  }
  listResults(): Promise<never> {
    return unavailable();
  }
  getResult(): Promise<never> {
    return unavailable();
  }
  putResult(): Promise<never> {
    return unavailable();
  }
  removeResult(): Promise<never> {
    return unavailable();
  }
  getSiteDoc(): Promise<never> {
    return unavailable();
  }
  putSiteDoc(): Promise<never> {
    return unavailable();
  }
  removeSiteDoc(): Promise<never> {
    return unavailable();
  }
  watch(): () => void {
    return () => undefined;
  }
  async dispose(): Promise<void> {
    // 持つものが無い。
  }
}
