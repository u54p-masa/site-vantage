// DiskCache(詳細設計 §8.1・§8.2・§8.5)。種類ごとに 1 個。記録の読み・書き・消去・追い出し・インスタンスの削除・使用量と、索引(PIN の行を含む)を持つ。通信を持たない。
// ファイルの操作は CacheFs で受け、すべて非同期で行う(メインのイベントループを止めない)。
import { createHash, randomBytes } from 'node:crypto';
import * as fsp from 'node:fs/promises';
import { join } from 'node:path';
import { type CacheKind, type CacheScope, type WriteFailure, keyInScope, scopeOfKey } from '../../shared/cache-api.ts';
import { IvionError } from '../ivion-client.ts';
import { safeLog } from '../safe-log.ts';
import { type CacheKey, hashOfText, objectPath, parseKey } from './cache-key.ts';
import { INDEX_FILE, type IndexData, type IndexEntry, TEMP_SUFFIX, addPinMember, emptyIndex, parseIndex, planReconcile, removePinMember, serializeIndex } from './cache-index.ts';
import { planWrite } from './eviction.ts';

export interface CacheFileHandle {
  write(data: Uint8Array): Promise<unknown>;
  close(): Promise<void>;
}

/** 使うファイルの操作だけ(詳細設計 §8.8)。試験は偽物で ENOSPC・EACCES・途中で落ちた一時ファイルを再現する。 */
export interface CacheFs {
  readFile(path: string): Promise<Uint8Array>;
  open(path: string, flags: 'w'): Promise<CacheFileHandle>;
  rename(from: string, to: string): Promise<void>;
  unlink(path: string): Promise<void>;
  readdir(path: string): Promise<string[]>;
  mkdir(path: string, options: { readonly recursive: true }): Promise<unknown>;
  rm(path: string, options: { readonly recursive: true; readonly force: true }): Promise<void>;
  statfs(path: string): Promise<{ readonly bavail: number | bigint; readonly bsize: number | bigint }>;
}

export const nodeCacheFs: CacheFs = {
  readFile: (p) => fsp.readFile(p),
  open: (p, flags) => fsp.open(p, flags),
  rename: (a, b) => fsp.rename(a, b),
  unlink: (p) => fsp.unlink(p),
  readdir: (p) => fsp.readdir(p),
  mkdir: (p, o) => fsp.mkdir(p, o),
  rm: (p, o) => fsp.rm(p, o),
  statfs: (p) => fsp.statfs(p),
};

/** 索引を書くまでの間隔(PIN の変化・記録の増減・最後に使った時刻だけの変化)。 */
export const INDEX_DELAY_MS = { pin: 1_000, entries: 5_000, lastUsed: 60_000 } as const;
export type IndexChange = keyof typeof INDEX_DELAY_MS;
/** 普段使いの書き込みを diskFull で止める時間(詳細設計 §8.6.1)。 */
export const WRITE_PAUSE_MS = 5 * 60 * 1000;

/** 書き込みの失敗の分類(詳細設計 §8.4.2)。 */
export class CacheWriteError extends Error {
  readonly kind: WriteFailure;
  constructor(kind: WriteFailure) {
    super(kind);
    this.name = 'CacheWriteError';
    this.kind = kind;
  }
}

export function classifyWriteError(error: unknown): WriteFailure {
  if (error instanceof CacheWriteError) return error.kind;
  const code = (error as { code?: unknown } | null)?.code;
  return code === 'ENOSPC' || code === 'EDQUOT' ? 'diskFull' : 'diskError';
}

export interface CacheStats {
  hits: number;
  fetches: number;
  writes: number;
  evictions: number;
  corrupt: number;
}

export interface DiskCacheDeps {
  /** 種類のフォルダ(<userData>/cache/<kind>)。 */
  readonly dir: string;
  readonly kind: CacheKind;
  readonly fs?: CacheFs;
  readonly now?: () => number;
  /** 使用量・書き込みの失敗が変わった。 */
  readonly onChanged?: () => void;
  /** この側の PIN の見積もりの合計(台帳が持つ)。 */
  readonly pinnedEstimate?: () => number;
  /** 台帳にある PIN か(無い ID の所属は付けない・外す)。 */
  readonly hasPin?: (pinId: string) => boolean;
  /** 記録の欠け(起動時の突き合わせ・壊れた記録)で外れた記録を含んでいた PIN。 */
  readonly onMissing?: (pinIds: readonly string[], keys: readonly string[]) => void;
}

/** 流しながら書く記録(PIN の取得)。commit で確かめてから置き換え、索引に載せる。 */
export interface PendingWrite {
  write(chunk: Uint8Array): Promise<void>;
  /** やり直しのために中身を空にする。 */
  reset(): Promise<void>;
  /** 長さと SHA-256 が合えば置き換えて索引に載せる。合わなければ invalid として投げる。 */
  commit(expected: { readonly length: number; readonly sha256: string }): Promise<void>;
  abort(): Promise<void>;
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return Buffer.from(await crypto.subtle.digest('SHA-256', copy)).toString('hex');
}

export class DiskCache {
  readonly kind: CacheKind;
  readonly stats: CacheStats = { hits: 0, fetches: 0, writes: 0, evictions: 0, corrupt: 0 };
  readonly #dir: string;
  readonly #fs: CacheFs;
  readonly #now: () => number;
  readonly #onChanged: () => void;
  readonly #pinnedEstimate: () => number;
  readonly #hasPin: (pinId: string) => boolean;
  readonly #onMissing: (pinIds: readonly string[], keys: readonly string[]) => void;
  #index: IndexData = emptyIndex();
  /** キーの文字列 → ファイル名のハッシュ。 */
  readonly #hashes = new Map<string, string>();
  /** 書き込み中のファイル(objects/ からの相対)。突き合わせで消さない。 */
  readonly #busy = new Set<string>();
  #limitBytes = 0;
  #failed = false;
  #indexReset = false;
  #writeFailure: WriteFailure | null = null;
  #blockedUntil = 0;
  #indexTimer: ReturnType<typeof setTimeout> | null = null;
  #indexDeadline = Number.POSITIVE_INFINITY;
  #indexWriting: Promise<void> | null = null;
  #indexAgain = false;
  #closed = false;
  /** 起動時の突き合わせ(終わるまで読み書きは止めない)。 */
  reconciled: Promise<void> = Promise.resolve();

  private constructor(deps: DiskCacheDeps) {
    this.kind = deps.kind;
    this.#dir = deps.dir;
    this.#fs = deps.fs ?? nodeCacheFs;
    this.#now = deps.now ?? Date.now;
    this.#onChanged = deps.onChanged ?? (() => undefined);
    this.#pinnedEstimate = deps.pinnedEstimate ?? (() => 0);
    this.#hasPin = deps.hasPin ?? (() => true);
    this.#onMissing = deps.onMissing ?? (() => undefined);
  }

  /** 索引を読み、起動時の状態を戻し、突き合わせを始める。置き場を用意できなければ diskError で読み書きしない。 */
  static async open(deps: DiskCacheDeps): Promise<DiskCache> {
    const cache = new DiskCache(deps);
    await cache.#load();
    return cache;
  }

  get #objects(): string {
    return join(this.#dir, 'objects');
  }

  async #load(): Promise<void> {
    try {
      await this.#fs.mkdir(this.#objects, { recursive: true });
    } catch {
      this.#failed = true;
      this.#writeFailure = 'diskError';
      safeLog('cacheUnavailable');
      return;
    }
    let text: string | null = null;
    try {
      text = Buffer.from(await this.#fs.readFile(join(this.#dir, INDEX_FILE))).toString('utf8');
    } catch (error) {
      if ((error as { code?: unknown }).code !== 'ENOENT') text = '';
    }
    if (text !== null) {
      const parsed = parseIndex(text);
      if (parsed === null) {
        this.#indexReset = true;
        safeLog('cacheIndexReset');
        try {
          await this.#fs.rm(this.#objects, { recursive: true, force: true });
          await this.#fs.mkdir(this.#objects, { recursive: true });
        } catch {
          safeLog('cacheWriteFailed');
        }
        this.#dirty('entries');
      } else {
        this.#index = parsed;
        for (const key of parsed.entries.keys()) {
          const hash = hashOfText(key);
          if (hash === null) parsed.entries.delete(key);
          else this.#hashes.set(key, hash);
        }
      }
    }
    this.reconciled = this.#reconcile();
  }

  async #listObjects(): Promise<string[]> {
    const out: string[] = [];
    for (const sub of await this.#fs.readdir(this.#objects)) {
      let names: string[];
      try {
        names = await this.#fs.readdir(join(this.#objects, sub));
      } catch {
        continue;
      }
      for (const n of names) out.push(`${sub}/${n}`);
    }
    return out;
  }

  /** 起動時の突き合わせ(フォルダの一覧だけ。中身は読まない)。 */
  async #reconcile(): Promise<void> {
    const before = new Map(this.#index.entries);
    const keys = new Map<string, string | null>([...before.keys()].map((k) => [k, this.#hashes.get(k) ?? null]));
    let files: string[];
    try {
      files = await this.#listObjects();
    } catch {
      return;
    }
    const plan = planReconcile(files, keys, before, this.#busy);
    for (const key of plan.dropKeys) {
      // 一覧の後に書き直された記録は残す。
      if (this.#index.entries.get(key) === before.get(key) && !this.#busy.has(this.#rel(this.#hashes.get(key) ?? ''))) this.#forget(key);
    }
    for (const f of plan.deleteFiles) {
      // 一覧の後に索引へ載った記録のファイルは消さない。
      const name = f.split('/')[1] ?? '';
      if (this.#busy.has(f) || (!f.endsWith(TEMP_SUFFIX) && [...this.#hashes.values()].includes(name))) continue;
      await this.#fs.unlink(join(this.#objects, f)).catch(() => undefined);
    }
    if (plan.missingPins.length > 0) this.#onMissing(plan.missingPins, plan.dropKeys);
    if (plan.dropKeys.length > 0) this.#onChanged();
  }

  #rel(hash: string): string {
    return `${hash.slice(0, 2)}/${hash}`;
  }

  // ---- 状態 ----

  get limitBytes(): number {
    return this.#limitBytes;
  }

  /** 上限を当てる(0 は無効で、PIN していない記録を全部消す)。 */
  async setLimit(bytes: number): Promise<void> {
    this.#limitBytes = bytes;
    await this.enforce();
  }

  /** 読み書きできる(上限が正で、置き場を用意できた)。 */
  get enabled(): boolean {
    return this.#limitBytes > 0 && !this.#failed;
  }

  /** 普段使いの書き込みをしてよい(停止中でない)。 */
  get writable(): boolean {
    return this.enabled && this.#now() >= this.#blockedUntil;
  }

  get writeFailure(): WriteFailure | null {
    return this.#writeFailure;
  }

  get indexReset(): boolean {
    return this.#indexReset;
  }

  usage(): { readonly usedBytes: number; readonly pinnedUsedBytes: number; readonly pinnedEstimateBytes: number } {
    let usedBytes = 0;
    let pinnedUsedBytes = 0;
    for (const e of this.#index.entries.values()) {
      usedBytes += e.length;
      if (e.pins.length > 0) pinnedUsedBytes += e.length;
    }
    return { usedBytes, pinnedUsedBytes, pinnedEstimateBytes: this.#pinnedEstimate() };
  }

  has(key: string): boolean {
    return this.#index.entries.has(key);
  }

  entry(key: string): Readonly<IndexEntry> | undefined {
    return this.#index.entries.get(key);
  }

  /** 取得した(試験の口の数)。 */
  noteFetch(): void {
    this.stats.fetches++;
  }

  // ---- 読み ----

  /** 記録を読む。長さと SHA-256 が合わない・開けない記録は消して null。 */
  async get(key: CacheKey): Promise<Uint8Array | null> {
    const entry = this.#index.entries.get(key.text);
    if (entry === undefined || this.#failed) return null;
    let bytes: Uint8Array;
    try {
      bytes = await this.#fs.readFile(objectPath(this.#dir, key.hash));
    } catch {
      this.#corrupt(key.text, entry, false);
      return null;
    }
    if (bytes.byteLength !== entry.length || (await sha256Hex(bytes)) !== entry.sha256) {
      this.#corrupt(key.text, entry, true);
      return null;
    }
    if (this.#index.entries.get(key.text) !== entry) return null;
    entry.lastUsed = this.#now();
    this.stats.hits++;
    this.#dirty('lastUsed');
    return bytes;
  }

  /** PIN の所属を持つ記録だけを読む(キャッシュから開くとき。詳細設計 §8.10.3)。無い・壊れていれば null。 */
  async getMember(key: CacheKey, pinId: string): Promise<Uint8Array | null> {
    const entry = this.#index.entries.get(key.text);
    if (entry === undefined || !entry.pins.includes(pinId)) {
      this.#onMissing([pinId], [key.text]);
      return null;
    }
    return this.get(key);
  }

  #corrupt(text: string, entry: IndexEntry, unlink: boolean): void {
    if (this.#index.entries.get(text) !== entry) return;
    this.stats.corrupt++;
    if (entry.pins.length > 0) this.#onMissing([...entry.pins], [text]);
    void this.#delete(text, unlink);
  }

  // ---- 書き ----

  /** 普段使いの書き込み。収まらなければ追い出してから書き、失敗は書き込みの停止にして外へ出さない。戻りは書いたか。 */
  async put(key: CacheKey, bytes: Uint8Array): Promise<boolean> {
    if (!this.writable || this.#index.entries.has(key.text)) return false;
    const plan = planWrite(this.#candidates(), this.#limitBytes, this.usage().pinnedEstimateBytes, bytes.byteLength);
    if (!plan.fits) return false;
    for (const k of plan.evict) await this.#evict(k);
    try {
      const writer = await this.beginWrite(key, null);
      await writer.write(bytes);
      await writer.commit({ length: bytes.byteLength, sha256: await sha256Hex(bytes) });
      if (this.#writeFailure !== null && !this.#failed) {
        this.#writeFailure = null;
        this.#onChanged();
      }
      return true;
    } catch (error) {
      const kind = classifyWriteError(error);
      this.#writeFailure = kind;
      this.#blockedUntil = kind === 'diskFull' ? this.#now() + WRITE_PAUSE_MS : Number.POSITIVE_INFINITY;
      safeLog('cacheWriteFailed', { kind });
      this.#onChanged();
      return false;
    }
  }

  /** 流しながら書く。pinId があれば PIN の所属を付けて載せる(PIN の記録は見積もりの取り置きの中なので追い出しを見ない)。失敗は CacheWriteError で投げる。 */
  async beginWrite(key: CacheKey, pinId: string | null): Promise<PendingWrite> {
    if (!this.enabled) throw new CacheWriteError('diskError');
    const finalPath = objectPath(this.#dir, key.hash);
    const tempName = `${key.hash}.${randomBytes(6).toString('hex')}${TEMP_SUFFIX}`;
    const tempRel = `${key.hash.slice(0, 2)}/${tempName}`;
    const tempPath = join(this.#objects, tempRel);
    const finalRel = this.#rel(key.hash);
    this.#busy.add(tempRel);
    this.#busy.add(finalRel);
    let handle: CacheFileHandle | null = null;
    let length = 0;
    let hash = createHash('sha256');
    let done = false;
    const release = (): void => {
      this.#busy.delete(tempRel);
      this.#busy.delete(finalRel);
    };
    const wrap = async <T>(fn: () => Promise<T>): Promise<T> => {
      try {
        return await fn();
      } catch (error) {
        throw new CacheWriteError(classifyWriteError(error));
      }
    };
    const openFile = async (): Promise<void> => {
      await wrap(() => this.#fs.mkdir(join(this.#objects, key.hash.slice(0, 2)), { recursive: true }));
      handle = await wrap(() => this.#fs.open(tempPath, 'w'));
    };
    const closeFile = async (): Promise<void> => {
      const h = handle;
      handle = null;
      if (h !== null) await h.close();
    };
    const cleanup = async (): Promise<void> => {
      if (done) return;
      done = true;
      await closeFile().catch(() => undefined);
      await this.#fs.unlink(tempPath).catch(() => undefined);
      release();
    };
    try {
      await openFile();
    } catch (error) {
      await cleanup();
      throw error;
    }
    return {
      write: async (chunk) => {
        try {
          await wrap(async () => {
            await handle!.write(chunk);
          });
          length += chunk.byteLength;
          hash.update(chunk);
        } catch (error) {
          await cleanup();
          throw error;
        }
      },
      reset: async () => {
        try {
          await wrap(closeFile);
          length = 0;
          hash = createHash('sha256');
          await openFile();
        } catch (error) {
          await cleanup();
          throw error;
        }
      },
      commit: async (expected) => {
        try {
          await wrap(closeFile);
          const sha256 = hash.digest('hex');
          if (length !== expected.length || sha256 !== expected.sha256) throw new IvionError('invalid', { reason: 'length' });
          await wrap(() => this.#fs.rename(tempPath, finalPath));
        } catch (error) {
          await cleanup();
          throw error;
        }
        done = true;
        const previous = this.#index.entries.get(key.text);
        const pins = previous?.pins ?? [];
        const entry: IndexEntry = { length, sha256: expected.sha256, lastUsed: this.#now(), pins: [...pins] };
        // 書いている間に解除された PIN の所属は付けない。
        if (pinId !== null && this.#hasPin(pinId)) addPinMember(entry, pinId);
        this.#index.entries.set(key.text, entry);
        this.#hashes.set(key.text, key.hash);
        release();
        this.stats.writes++;
        this.#dirty('entries');
        this.#onChanged();
      },
      abort: cleanup,
    };
  }

  // ---- 消す ----

  #candidates(): { key: string; length: number; lastUsed: number; pinned: boolean }[] {
    return [...this.#index.entries].map(([key, e]) => ({ key, length: e.length, lastUsed: e.lastUsed, pinned: e.pins.length > 0 }));
  }

  /** 索引から外す(ファイルは呼び手が消す)。 */
  #forget(key: string): string | undefined {
    const hash = this.#hashes.get(key);
    this.#index.entries.delete(key);
    this.#hashes.delete(key);
    this.#dirty('entries');
    return hash;
  }

  /** 索引から外してファイルを消す。消すのに失敗しても索引から外し、次の起動の突き合わせで消す。 */
  async #delete(key: string, unlink = true): Promise<void> {
    const hash = this.#forget(key);
    this.#onChanged();
    if (hash !== undefined && unlink) await this.#fs.unlink(objectPath(this.#dir, hash)).catch(() => undefined);
  }

  async #evict(key: string): Promise<void> {
    this.stats.evictions++;
    await this.#delete(key);
  }

  /** 記録を消す(解凍に失敗した記録など)。 */
  async delete(key: string): Promise<void> {
    if (this.#index.entries.has(key)) await this.#delete(key);
  }

  /** 壊れた記録として消す(SiteSession が解凍に失敗したとき)。 */
  async discardCorrupt(key: string): Promise<void> {
    const entry = this.#index.entries.get(key);
    if (entry === undefined) return;
    this.stats.corrupt++;
    if (entry.pins.length > 0) this.#onMissing([...entry.pins], [key]);
    await this.#delete(key);
  }

  /** 上限に合わせて PIN していない記録を古い順に消す。 */
  async enforce(): Promise<void> {
    const plan = planWrite(this.#candidates(), this.#limitBytes, this.usage().pinnedEstimateBytes, 0);
    for (const k of plan.evict) await this.#evict(k);
  }

  /** 消去: PIN していない記録を全部消す。 */
  async clearUnpinned(): Promise<void> {
    for (const [key, e] of [...this.#index.entries]) if (e.pins.length === 0) await this.#delete(key);
  }

  /** そのインスタンスの記録を消す(PIN の行は台帳が消す)。 */
  async removeInstance(instanceId: string): Promise<void> {
    for (const key of [...this.#index.entries.keys()]) if (parseKey(key)?.instanceId === instanceId) await this.#delete(key);
    this.#onChanged();
  }

  /** サイトごとの大きさ(`${instanceId}|${siteId}` → 和。詳細設計 §35.3)。読めないキーは数えない。 */
  siteUsage(): Map<string, { readonly instanceId: string; readonly siteId: number; usedBytes: number; pinnedBytes: number }> {
    const out = new Map<string, { readonly instanceId: string; readonly siteId: number; usedBytes: number; pinnedBytes: number }>();
    for (const [key, e] of this.#index.entries) {
      const s = scopeOfKey(key);
      if (s === null) continue;
      const id = `${s.instanceId}|${s.siteId}`;
      let row = out.get(id);
      if (row === undefined) out.set(id, (row = { instanceId: s.instanceId, siteId: s.siteId, usedBytes: 0, pinnedBytes: 0 }));
      row.usedBytes += e.length;
      if (e.pins.length > 0) row.pinnedBytes += e.length;
    }
    return out;
  }

  /** 対象の記録(開始の時点の索引から選ぶ)。keepPinned なら PIN の所属を持つ記録を除く。 */
  scopeEntries(scope: CacheScope, keepPinned: boolean): { readonly key: string; readonly entry: IndexEntry }[] {
    const out: { key: string; entry: IndexEntry }[] = [];
    for (const [key, entry] of this.#index.entries) if (keyInScope(key, scope) && !(keepPinned && entry.pins.length > 0)) out.push({ key, entry });
    return out;
  }

  /**
   * インスタンス単位・サイト単位の削除(詳細設計 §35.3)。開始の時点で選んだ記録を 1 件ずつ索引から外してファイルを消す。
   * 選んだ後に書き直された記録(索引の行が替わった)と、その間に PIN の所属が付いた記録(keepPinned のとき)は残す。書き込み中のファイルには触れない。
   */
  async removeScope(scope: CacheScope, keepPinned: boolean, onDeleted: (bytes: number) => void = () => undefined): Promise<{ readonly bytes: number; readonly count: number }> {
    let bytes = 0;
    let count = 0;
    for (const { key, entry } of this.scopeEntries(scope, keepPinned)) {
      if (this.#index.entries.get(key) !== entry || (keepPinned && entry.pins.length > 0)) continue;
      // 同じキーを書き直している最中の記録は置き換え先のファイルを消し合わないよう残す(書き終われば新しい記録になる)。
      if (this.#busy.has(this.#rel(this.#hashes.get(key) ?? ''))) continue;
      await this.#delete(key);
      bytes += entry.length;
      count++;
      onDeleted(entry.length);
    }
    if (count > 0) this.#onChanged();
    return { bytes, count };
  }

  /** そのデータセットの別の版の PIN していない記録を消す(dataset:open で版が求まったとき)。 */
  async removeOtherVersions(instanceId: string, siteId: number, datasetId: number, version: string): Promise<void> {
    for (const [key, e] of [...this.#index.entries]) {
      if (e.pins.length > 0) continue;
      const p = parseKey(key);
      if (p?.kind === 'cloud' && p.instanceId === instanceId && p.siteId === siteId && p.datasetId === datasetId && p.version !== version) await this.#delete(key);
    }
  }

  /** 置き場のボリュームの空き。読めなければ 0。 */
  async freeBytes(): Promise<number> {
    try {
      const s = await this.#fs.statfs(this.#dir);
      return Number(s.bavail) * Number(s.bsize);
    } catch {
      return 0;
    }
  }

  // ---- PIN の所属 ----

  /** その PIN の所属を全部の記録から外し(記録は PIN していない記録として残す)、上限に合わせて追い出す。 */
  async releasePin(id: string): Promise<void> {
    for (const e of this.#index.entries.values()) removePinMember(e, id);
    this.#dirty('pin');
    await this.enforce();
    this.#onChanged();
  }

  /** 台帳に無い PIN の ID を所属から外す(起動時の突き合わせ)。 */
  dropUnknownPins(known: ReadonlySet<string>): void {
    let changed = false;
    for (const e of this.#index.entries.values()) {
      const kept = e.pins.filter((p) => known.has(p));
      if (kept.length !== e.pins.length) {
        e.pins = kept;
        changed = true;
      }
    }
    if (changed) this.#dirty('pin');
  }

  /** 記録に PIN の所属を付ける。記録が無ければ偽。 */
  addMember(key: string, pinId: string): boolean {
    const e = this.#index.entries.get(key);
    if (e === undefined || !this.#hasPin(pinId)) return false;
    addPinMember(e, pinId);
    this.#dirty('pin');
    return true;
  }

  /** PIN の所属を外し、どの PIN にも属さなくなったら消す。 */
  async releaseMember(key: string, pinId: string): Promise<void> {
    const e = this.#index.entries.get(key);
    if (e === undefined) return;
    this.#dirty('pin');
    if (removePinMember(e, pinId)) await this.#delete(key);
  }

  /** その PIN に属する記録のキー。 */
  keysOfPin(pinId: string): string[] {
    return [...this.#index.entries].filter(([, e]) => e.pins.includes(pinId)).map(([k]) => k);
  }

  /** その PIN に属する記録の大きさと件数。items は点群のノードとマスク(octree.bin の範囲)か .nvr の数。 */
  pinProgress(pinId: string): { readonly bytes: number; readonly count: number; readonly items: number } {
    let bytes = 0;
    let count = 0;
    let items = 0;
    for (const [key, e] of this.#index.entries) {
      if (!e.pins.includes(pinId)) continue;
      bytes += e.length;
      count++;
      if (key.startsWith('pano|') || (key.startsWith('cloud|') && key.split('|')[6] === 'octree')) items++;
    }
    return { bytes, count, items };
  }

  // ---- 索引の書き込み ----

  /** 索引を書く予定を立てる(PIN の所属を変えたら 'pin')。 */
  markDirty(change: IndexChange): void {
    this.#dirty(change);
  }

  #dirty(change: IndexChange): void {
    if (this.#failed || this.#closed) return;
    const deadline = this.#now() + INDEX_DELAY_MS[change];
    if (deadline >= this.#indexDeadline) return;
    this.#indexDeadline = deadline;
    if (this.#indexTimer !== null) clearTimeout(this.#indexTimer);
    this.#indexTimer = setTimeout(() => void this.#writeIndex(), deadline - this.#now());
    this.#indexTimer.unref?.();
  }

  #writeIndex(): Promise<void> {
    if (this.#indexTimer !== null) clearTimeout(this.#indexTimer);
    this.#indexTimer = null;
    this.#indexDeadline = Number.POSITIVE_INFINITY;
    if (this.#indexWriting !== null) {
      this.#indexAgain = true;
      return this.#indexWriting;
    }
    const text = serializeIndex(this.#index);
    const path = join(this.#dir, INDEX_FILE);
    const temp = `${path}.${randomBytes(6).toString('hex')}${TEMP_SUFFIX}`;
    const run = async (): Promise<void> => {
      try {
        const h = await this.#fs.open(temp, 'w');
        try {
          await h.write(Buffer.from(text, 'utf8'));
        } finally {
          await h.close();
        }
        await this.#fs.rename(temp, path);
      } catch {
        safeLog('cacheIndexWriteFailed');
        await this.#fs.unlink(temp).catch(() => undefined);
      }
    };
    this.#indexWriting = run().finally(() => {
      this.#indexWriting = null;
      if (this.#indexAgain) {
        this.#indexAgain = false;
        this.#dirty('pin');
      }
    });
    return this.#indexWriting;
  }

  /** 待たずに索引を書き切る(アプリの終了)。 */
  async flush(): Promise<void> {
    if (this.#failed) return;
    if (this.#indexWriting !== null) await this.#indexWriting;
    await this.#writeIndex();
  }

  async close(): Promise<void> {
    await this.flush();
    this.#closed = true;
    if (this.#indexTimer !== null) clearTimeout(this.#indexTimer);
    this.#indexTimer = null;
  }
}
