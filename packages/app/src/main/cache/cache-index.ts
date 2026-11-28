// 索引 index.json(詳細設計 §8.2.2)。形の検証・読み書き・PIN の所属の付け外し・起動時の突き合わせの計画。純関数だけを置く。PIN の行は台帳 pins.json(pin-ledger.ts)。

export const INDEX_VERSION = 1;
export const INDEX_FILE = 'index.json';
/** 一時ファイルの末尾(記録と索引)。 */
export const TEMP_SUFFIX = '.tmp';

export interface IndexEntry {
  readonly length: number;
  readonly sha256: string;
  lastUsed: number;
  /** その記録を含む PIN の ID。空なら PIN していない記録。 */
  pins: string[];
}

export interface IndexData {
  readonly entries: Map<string, IndexEntry>;
}

export const emptyIndex = (): IndexData => ({ entries: new Map() });

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
export const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
export const isTime = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
export const isSha = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);
export const isText = (v: unknown): v is string => typeof v === 'string' && v !== '';

function readEntry(v: unknown): IndexEntry | null {
  if (!isRecord(v) || !isCount(v['length']) || !isSha(v['sha256']) || !isTime(v['lastUsed']) || !Array.isArray(v['pins']) || !v['pins'].every(isText)) return null;
  return { length: v['length'], sha256: v['sha256'], lastUsed: v['lastUsed'], pins: [...new Set(v['pins'] as string[])] };
}

/** 索引の形の検証。全体の形が違えば null(読めない索引)。1 行だけの型違いはその行だけを捨てる。 */
export function parseIndex(text: string): IndexData | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(value) || value['version'] !== INDEX_VERSION || !isRecord(value['entries'])) return null;
  const entries = new Map<string, IndexEntry>();
  for (const [key, row] of Object.entries(value['entries'])) {
    const entry = readEntry(row);
    if (entry !== null) entries.set(key, entry);
  }
  return { entries };
}

export function serializeIndex(data: IndexData): string {
  return JSON.stringify({ version: INDEX_VERSION, entries: Object.fromEntries(data.entries) });
}

/** PIN の所属を付ける(重ねない)。 */
export function addPinMember(entry: IndexEntry, pinId: string): void {
  if (!entry.pins.includes(pinId)) entry.pins.push(pinId);
}

/** PIN の所属を外す。戻りは PIN していない記録になったか。 */
export function removePinMember(entry: IndexEntry, pinId: string): boolean {
  entry.pins = entry.pins.filter((p) => p !== pinId);
  return entry.pins.length === 0;
}

export interface ReconcilePlan {
  /** 消すファイル(objects/ からの相対 <2 桁>/<名前>)。 */
  readonly deleteFiles: string[];
  /** 索引から外すキー(ファイルが無い記録)。 */
  readonly dropKeys: string[];
  /** 外したキーを含んでいた PIN の ID(中断にする。理由は fileMissing)。 */
  readonly missingPins: string[];
}

/**
 * 突き合わせの計画(フォルダの一覧だけで決める)。files は objects/ の下の <2 桁>/<名前>。
 * keys は一覧を読む前の索引のキーとファイル名。busy は書き込み中のファイルで、消さない。
 */
export function planReconcile(files: readonly string[], keys: ReadonlyMap<string, string | null>, entries: ReadonlyMap<string, IndexEntry>, busy: ReadonlySet<string> = new Set()): ReconcilePlan {
  const known = new Set<string>();
  for (const hash of keys.values()) if (hash !== null) known.add(`${hash.slice(0, 2)}/${hash}`);
  const present = new Set(files);
  const deleteFiles = files.filter((f) => !busy.has(f) && (f.endsWith(TEMP_SUFFIX) || !known.has(f)));
  const dropKeys: string[] = [];
  const missing = new Set<string>();
  for (const [key, hash] of keys) {
    if (hash !== null && present.has(`${hash.slice(0, 2)}/${hash}`)) continue;
    dropKeys.push(key);
    for (const p of entries.get(key)?.pins ?? []) missing.add(p);
  }
  return { deleteFiles, dropKeys, missingPins: [...missing] };
}
