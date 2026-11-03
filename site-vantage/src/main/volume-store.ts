// 体積の計測の記録(詳細設計 §11.9)。userData/volumes/<インスタンス ID>/ にサイトごとの索引 <サイトの鍵>.json と、記録ごとの上面の格子
// <サイトの鍵>/<記録 ID>.grid を置く。点群もトークンも見ない。IVION から届く値(サイト ID)はハッシュにしてからパスに入れる。
import { createHash, randomUUID } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type VolumeList, type VolumeListItem, type VolumeLoaded, type VolumeRecord, type VolumeSaveRequest, type VolumeSaved, parseVolumeRecord } from '../shared/bridge-api.ts';
import { IvionError } from './ivion-client.ts';
import { writeJsonAtomic } from './json-file.ts';
import { safeLog } from './safe-log.ts';

export const VOLUMES_DIR = 'volumes';
export const VOLUME_INDEX_VERSION = 1;
export const GRID_MAGIC = 'SVVG';
export const GRID_VERSION = 1;
export const GRID_HEADER_BYTES = 16;

/** メインが発番した ID の形(パスに入れる値)。 */
const SAFE_ID = /^[A-Za-z0-9-]{1,64}$/;

/** サイトの鍵: インスタンス ID と改行とサイト ID をつないだ文字列の SHA-256 の 16 進。 */
export function siteKey(instanceId: string, siteId: number | string): string {
  return createHash('sha256').update(`${instanceId}\n${siteId}`).digest('hex');
}

/** 上面の格子のファイルの中身(little-endian)。 */
export function encodeGrid(cols: number, rows: number, top: Float32Array, filled: Uint8Array): Buffer {
  const cells = cols * rows;
  const out = Buffer.alloc(GRID_HEADER_BYTES + cells * 5);
  out.write(GRID_MAGIC, 0, 'ascii');
  out.writeUInt32LE(GRID_VERSION, 4);
  out.writeUInt32LE(cols, 8);
  out.writeUInt32LE(rows, 12);
  for (let i = 0; i < cells; i++) out.writeFloatLE(top[i]!, GRID_HEADER_BYTES + i * 4);
  out.set(filled.subarray(0, cells), GRID_HEADER_BYTES + cells * 4);
  return out;
}

/** 格子のファイルを読む。長さと列・行が合わなければ null。 */
export function decodeGrid(bytes: Buffer, cols: number, rows: number): { top: Float32Array; filled: Uint8Array } | null {
  const cells = cols * rows;
  if (bytes.byteLength !== GRID_HEADER_BYTES + cells * 5 || !headerMatches(bytes, cols, rows)) return null;
  const top = new Float32Array(cells);
  for (let i = 0; i < cells; i++) top[i] = bytes.readFloatLE(GRID_HEADER_BYTES + i * 4);
  const filled = new Uint8Array(bytes.subarray(GRID_HEADER_BYTES + cells * 4));
  return { top, filled };
}

function headerMatches(header: Buffer, cols: number, rows: number): boolean {
  return header.byteLength >= GRID_HEADER_BYTES && header.toString('ascii', 0, 4) === GRID_MAGIC && header.readUInt32LE(4) === GRID_VERSION && header.readUInt32LE(8) === cols && header.readUInt32LE(12) === rows;
}

interface IndexRow {
  readonly raw: unknown;
  readonly id: string | null;
  readonly record: VolumeRecord | null;
}

/** 書けない失敗(事象名だけをログに出し、パスと記録の名前を出さない)。 */
const storage = (): IvionError => {
  safeLog('volumeWriteFailed');
  return new IvionError('storage');
};

/** 後始末の削除(失敗しても元の失敗を返す)。 */
function removeQuietly(path: string): void {
  try {
    rmSync(path, { force: true });
  } catch {
    // 消せなくても続ける。
  }
}

export interface VolumeStoreOptions {
  readonly newId?: () => string;
  readonly now?: () => Date;
}

export class VolumeStore {
  readonly #root: string;
  readonly #newId: () => string;
  readonly #now: () => Date;

  constructor(userData: string, options: VolumeStoreOptions = {}) {
    this.#root = join(userData, VOLUMES_DIR);
    this.#newId = options.newId ?? randomUUID;
    this.#now = options.now ?? (() => new Date());
  }

  #dir(instanceId: string): string {
    if (!SAFE_ID.test(instanceId)) throw new IvionError('invalidArgument');
    return join(this.#root, instanceId);
  }

  #indexPath(instanceId: string, siteId: number | string): string {
    return join(this.#dir(instanceId), `${siteKey(instanceId, siteId)}.json`);
  }

  #gridPath(instanceId: string, siteId: number | string, id: string): string | null {
    return SAFE_ID.test(id) ? join(this.#dir(instanceId), siteKey(instanceId, siteId), `${id}.grid`) : null;
  }

  /** 索引を読む。読めない・版が新しいときは 1 世代だけ別名で退避して空にする。 */
  #readIndex(instanceId: string, siteId: number | string): { rows: IndexRow[]; reset: boolean } {
    const path = this.#indexPath(instanceId, siteId);
    if (!existsSync(path)) return { rows: [], reset: false };
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(path, 'utf8'));
    } catch {
      return this.#quarantine(path);
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return this.#quarantine(path);
    const o = parsed as Record<string, unknown>;
    if (typeof o['version'] !== 'number' || o['version'] > VOLUME_INDEX_VERSION || !Array.isArray(o['records'])) return this.#quarantine(path);
    const rows = (o['records'] as unknown[]).map((raw): IndexRow => {
      const id = typeof raw === 'object' && raw !== null && typeof (raw as { id?: unknown }).id === 'string' && (raw as { id: string }).id !== '' ? (raw as { id: string }).id : null;
      return { raw, id, record: parseVolumeRecord(raw) };
    });
    return { rows, reset: false };
  }

  #quarantine(path: string): { rows: IndexRow[]; reset: boolean } {
    safeLog('volumeIndexReset');
    try {
      rmSync(`${path}.broken`, { force: true });
      renameSync(path, `${path}.broken`);
    } catch {
      // 退避できなくても空の一覧で続ける(次の保存で書き直す)。
      safeLog('volumeWriteFailed');
    }
    return { rows: [], reset: true };
  }

  #writeIndex(instanceId: string, siteId: number | string, rows: readonly IndexRow[]): void {
    mkdirSync(this.#dir(instanceId), { recursive: true });
    writeJsonAtomic(this.#indexPath(instanceId, siteId), { version: VOLUME_INDEX_VERSION, records: rows.map((r) => r.raw) });
  }

  /** 格子のファイルの頭と長さが記録と合うか(一覧では中身を読まない)。 */
  #gridReadable(instanceId: string, siteId: number | string, record: VolumeRecord): boolean {
    const path = this.#gridPath(instanceId, siteId, record.id);
    if (path === null) return false;
    try {
      const { cols, rows } = record.grid;
      if (statSync(path).size !== GRID_HEADER_BYTES + cols * rows * 5) return false;
      const fd = openSync(path, 'r');
      try {
        const header = Buffer.alloc(GRID_HEADER_BYTES);
        readSync(fd, header, 0, GRID_HEADER_BYTES, 0);
        return headerMatches(header, cols, rows);
      } finally {
        closeSync(fd);
      }
    } catch {
      return false;
    }
  }

  /** 一覧(保存した日時の新しい順)。行に ID の無い記録は扱えないので出さない。 */
  list(instanceId: string, siteId: number | string): VolumeList {
    const { rows, reset } = this.#readIndex(instanceId, siteId);
    const items: VolumeListItem[] = [];
    for (const row of rows) {
      if (row.id === null) continue;
      const r = row.record;
      if (r !== null && this.#gridReadable(instanceId, siteId, r)) {
        items.push({ id: r.id, name: r.name, fill: r.result.fill, savedAt: r.savedAt, readable: true });
        continue;
      }
      const raw = row.raw as Record<string, unknown>;
      const name = typeof raw['name'] === 'string' ? raw['name'].slice(0, 100) : '';
      const savedAt = typeof raw['savedAt'] === 'string' && !Number.isNaN(Date.parse(raw['savedAt'])) ? raw['savedAt'] : null;
      items.push({ id: row.id, name, fill: null, savedAt, readable: false });
    }
    items.sort((a, b) => (b.savedAt === null ? -Infinity : Date.parse(b.savedAt)) - (a.savedAt === null ? -Infinity : Date.parse(a.savedAt)) || 0);
    return { items, reset };
  }

  load(instanceId: string, siteId: number | string, id: string): VolumeLoaded {
    const row = this.#readIndex(instanceId, siteId).rows.find((r) => r.id === id);
    if (row === undefined) throw new IvionError('notFound');
    const record = row.record;
    if (record === null) throw new IvionError('invalid');
    const path = this.#gridPath(instanceId, siteId, record.id);
    if (path === null) throw new IvionError('invalid');
    let bytes: Buffer;
    try {
      bytes = readFileSync(path);
    } catch {
      throw new IvionError('invalid');
    }
    const grid = decodeGrid(bytes, record.grid.cols, record.grid.rows);
    if (grid === null) throw new IvionError('invalid');
    return { record, ...grid };
  }

  /** 同じ名前があり overwrite が偽なら書かない。真ならその記録の ID を保って置き換える。 */
  save(instanceId: string, siteId: number | string, request: VolumeSaveRequest): VolumeSaved {
    const { rows } = this.#readIndex(instanceId, siteId);
    const same = rows.findIndex((r) => r.id !== null && (r.record?.name ?? (r.raw as { name?: unknown }).name) === request.record.name);
    if (same >= 0 && !request.overwrite) return { exists: true };
    const id = same >= 0 ? (rows[same]!.id as string) : this.#newId();
    const record: VolumeRecord = { ...request.record, id, savedAt: this.#now().toISOString() };
    const gridPath = this.#gridPath(instanceId, siteId, id);
    if (gridPath === null) throw storage();
    const bytes = encodeGrid(record.grid.cols, record.grid.rows, request.top, request.filled);
    const next = [...rows];
    const row: IndexRow = { raw: record, id, record };
    if (same >= 0) next[same] = row;
    else next.push(row);
    // 格子を先に一時ファイルと rename で置き、索引を後に書く。上書きでは新しい格子を別名に置き、索引を書いた後に古い格子と置き換える。
    const tmp = `${gridPath}.tmp-${process.pid}`;
    const placed = same >= 0 ? `${gridPath}.next` : gridPath;
    try {
      mkdirSync(join(this.#dir(instanceId), siteKey(instanceId, siteId)), { recursive: true });
      writeFileSync(tmp, bytes, { mode: 0o600 });
      renameSync(tmp, placed);
    } catch {
      removeQuietly(tmp);
      throw storage();
    }
    try {
      this.#writeIndex(instanceId, siteId, next);
    } catch {
      removeQuietly(placed);
      throw storage();
    }
    if (placed !== gridPath) {
      try {
        renameSync(placed, gridPath);
      } catch {
        throw storage();
      }
    }
    return { saved: id };
  }

  delete(instanceId: string, siteId: number | string, id: string): void {
    const { rows } = this.#readIndex(instanceId, siteId);
    const at = rows.findIndex((r) => r.id === id);
    if (at < 0) throw new IvionError('notFound');
    try {
      this.#writeIndex(instanceId, siteId, rows.filter((_, i) => i !== at));
      const path = this.#gridPath(instanceId, siteId, id);
      if (path !== null) rmSync(path, { force: true });
    } catch {
      throw storage();
    }
  }

  /** インスタンスの置き場を丸ごと消す(インスタンスの削除)。 */
  removeInstance(instanceId: string): void {
    if (!SAFE_ID.test(instanceId)) return;
    try {
      rmSync(join(this.#root, instanceId), { recursive: true, force: true });
    } catch {
      // インスタンスの削除は止めない。
      safeLog('volumeWriteFailed');
    }
  }
}
