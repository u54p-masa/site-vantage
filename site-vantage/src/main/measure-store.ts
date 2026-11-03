// 計測のファイル(詳細設計 §13.3.1)。userData/measurements/<instanceId>/<siteId>.json をサイトごとに持ち、読んだ列はメモリに写す。
// 書きはメモリへ当ててから全体を書く。書けなくてもメモリの値は新しいものにし、saved を偽で返す(次の書きで全体を書き直す)。
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { MEASURE_LIMITS, type MeasureList, type MeasurePutResult, type MeasureRemoveResult, type Measurement, putMeasurement, removeMeasurement, sanitizeMeasurements } from '../shared/measure.ts';
import { writeJsonAtomic } from './json-file.ts';
import { safeLog } from './safe-log.ts';

export const MEASURE_DIR = 'measurements';
export const MEASURE_VERSION = 1;

interface Entry {
  list: readonly Measurement[];
  /** 読めずに退避した。最初の list で 1 回だけ返す。 */
  loadFailed: boolean;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
/** パスに入れるのはメインが発番した UUID の形と整数だけ(§13.3.1)。 */
const SAFE_ID = /^[0-9A-Za-z-]{1,64}$/;

export class MeasureStore {
  readonly #root: string;
  readonly #entries = new Map<string, Entry>();

  constructor(userData: string) {
    this.#root = join(userData, MEASURE_DIR);
  }

  #dir(instanceId: string): string {
    if (!SAFE_ID.test(instanceId)) throw new Error('instanceId の形が違う');
    return join(this.#root, instanceId);
  }

  #path(instanceId: string, siteId: number): string {
    if (!Number.isSafeInteger(siteId) || siteId < 0) throw new Error('siteId の形が違う');
    return join(this.#dir(instanceId), `${siteId}.json`);
  }

  #entry(instanceId: string, siteId: number): Entry {
    const key = `${instanceId}/${siteId}`;
    let entry = this.#entries.get(key);
    if (entry === undefined) {
      entry = this.#read(this.#path(instanceId, siteId));
      this.#entries.set(key, entry);
    }
    return entry;
  }

  #read(path: string): Entry {
    if (!existsSync(path)) return { list: [], loadFailed: false };
    let parsed: unknown;
    try {
      if (statSync(path).size > MEASURE_LIMITS.fileBytes) return this.#quarantine(path);
      parsed = JSON.parse(readFileSync(path, 'utf8'));
    } catch {
      return this.#quarantine(path);
    }
    if (!isRecord(parsed) || typeof parsed['version'] !== 'number' || parsed['version'] > MEASURE_VERSION || !Array.isArray(parsed['measurements'])) return this.#quarantine(path);
    return { list: sanitizeMeasurements(parsed['measurements']), loadFailed: false };
  }

  /** 読めないファイルは 1 世代だけ <siteId>.json.broken へ残し、空の列で始める。 */
  #quarantine(path: string): Entry {
    safeLog('measureReset');
    try {
      rmSync(`${path}.broken`, { force: true });
      renameSync(path, `${path}.broken`);
    } catch {
      safeLog('measureWriteFailed');
    }
    return { list: [], loadFailed: true };
  }

  #write(instanceId: string, siteId: number, list: readonly Measurement[]): boolean {
    try {
      mkdirSync(this.#dir(instanceId), { recursive: true });
      writeJsonAtomic(this.#path(instanceId, siteId), { version: MEASURE_VERSION, measurements: list });
      return true;
    } catch {
      safeLog('measureWriteFailed');
      return false;
    }
  }

  list(instanceId: string, siteId: number): MeasureList {
    const entry = this.#entry(instanceId, siteId);
    const loadFailed = entry.loadFailed;
    entry.loadFailed = false;
    return { measurements: entry.list, loadFailed };
  }

  /** 検証済みの 1 件を書く。新しい id で上限を超えるなら null。 */
  put(instanceId: string, siteId: number, measurement: Measurement): MeasurePutResult | null {
    const entry = this.#entry(instanceId, siteId);
    const next = putMeasurement(entry.list, measurement);
    if (!next.ok) return null;
    entry.list = next.value;
    return { measurement, saved: this.#write(instanceId, siteId, next.value) };
  }

  /** 消す。そのサイトに無い id なら null。 */
  remove(instanceId: string, siteId: number, id: string): MeasureRemoveResult | null {
    const entry = this.#entry(instanceId, siteId);
    const next = removeMeasurement(entry.list, id);
    if (!next.ok) return null;
    entry.list = next.value;
    return { saved: this.#write(instanceId, siteId, next.value) };
  }

  /** インスタンスの削除: measurements/<instanceId>/ を消し、写しも捨てる。 */
  removeInstance(instanceId: string): void {
    for (const key of [...this.#entries.keys()]) if (key.startsWith(`${instanceId}/`)) this.#entries.delete(key);
    try {
      rmSync(this.#dir(instanceId), { recursive: true, force: true });
    } catch {
      safeLog('measureWriteFailed');
    }
  }
}
