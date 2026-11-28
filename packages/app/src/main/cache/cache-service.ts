// CacheService(詳細設計 §8.1・§8.4・§8.6.2・§8.10)。2 つの DiskCache、台帳 pins.json、仕事の列、cache:changed の送出を束ね、Backend の窓口になる。
import { randomUUID, randomBytes } from 'node:crypto';
import { join } from 'node:path';
import type { AppSettings, SettingsPatch } from '../../shared/bridge-api.ts';
import { CACHE_CHANGED_INTERVAL_MS, type CacheDeleteRequest, type CacheDeleteResult, type CacheDeleting, type CacheKind, type CacheKindView, type CacheSiteUsage, type CacheView, GB_BYTES, OFFLINE_OPENABLE_STATES, type PinView, gbToBytes } from '../../shared/cache-api.ts';
import { IvionError } from '../ivion-client.ts';
import { safeLog } from '../safe-log.ts';
import type { OfflineDatasetRow, OfflineStore, PinSource } from '../site-session.ts';
import { apiKey, iconKey, mapKey, mapPartKey, panoKey, panoPartKey, parseKey } from './cache-key.ts';
import { TEMP_SUFFIX } from './cache-index.ts';
import { type CacheFs, type CacheStats, DiskCache, nodeCacheFs } from './disk-cache.ts';
import { limitCovers, raisedLimit } from './eviction.ts';
import { LEDGER_BROKEN_FILE, LEDGER_FILE, type PinRecord, acceptsOperation, cancelledState, markFileMissing, newPin, parseLedger, recoverPinStates, serializeLedger } from './pin-ledger.ts';
import { type PinJobContext, type PinJobMode, runPinJob } from './pin-job.ts';
import { type SkipLogFs, type SkipLogInput, writeSkipLog } from './skip-log.ts';
import type { ViewerDiskStore, ViewerPinStore } from '../viewer/viewer-service.ts';

/** 自動の確認を列へ足すまでの待ち(詳細設計 §8.6.3)。 */
export const AUTO_CHECK_DELAY_MS = 5_000;
/** 台帳を書くまでの間隔(PIN の変化)。 */
export const LEDGER_DELAY_MS = 1_000;

/** Backend が CacheService へ渡す口。 */
export interface CacheHost {
  instanceName(instanceId: string): string | undefined;
  loggedIn(instanceId: string): boolean;
  /** そのインスタンスがオフライン(ログインが無いか接続できない)。 */
  offline(instanceId: string): boolean;
  /** 仕事の専用のセッション。ログイン済みでなければ null。 */
  openSource(instanceId: string, siteId: number): PinSource | null;
  /** サイトの行(表示に要る項目だけの JSON)。 */
  siteBody(instanceId: string, siteId: number, name: string): Uint8Array;
}

export interface CacheServiceDeps {
  /** <userData>/cache。 */
  readonly dir: string;
  readonly settings: { readonly settings: AppSettings; patch(patch: SettingsPatch): unknown };
  readonly send: (view: CacheView) => void;
  readonly fs?: CacheFs;
  readonly now?: () => number;
  readonly gbBytes?: number;
  /** 試験は偽の仕事を渡す。 */
  readonly runJob?: (ctx: PinJobContext) => Promise<void>;
  /** 取得できなかったときの詳細なログの置き場(<userData>/logs/download。無ければ書かない。詳細設計 §49.10)。 */
  readonly logDir?: string;
  readonly logFs?: SkipLogFs;
  /** 簡易物理の索引のキャッシュ(詳細設計 §65.5.3)。サイト・インスタンス単位の削除で同じ範囲の索引も消す。 */
  readonly physicsIndex?: { removeSite(instanceId: string, siteId: number): void; removeInstance(instanceId: string): void };
}

interface QueuedJob {
  readonly pinId: string;
  readonly mode: PinJobMode;
  /** 確認で差分があれば続けて取り直す(cache:refresh。詳細設計 §49.3)。 */
  readonly refetch?: boolean;
}

interface RunningJob extends QueuedJob {
  readonly controller: AbortController;
}

export class CacheService {
  readonly ready: Promise<void>;
  readonly #deps: CacheServiceDeps;
  readonly #fs: CacheFs;
  readonly #now: () => number;
  readonly #gbBytes: number;
  #caches: { cloud: DiskCache; pano: DiskCache } | null = null;
  #pins: PinRecord[] = [];
  #host: CacheHost | null = null;
  readonly #queue: QueuedJob[] = [];
  #running: RunningJob | null = null;
  #lastSent = Number.NEGATIVE_INFINITY;
  #sendTimer: ReturnType<typeof setTimeout> | null = null;
  #ledgerTimer: ReturnType<typeof setTimeout> | null = null;
  #ledgerWriting: Promise<void> | null = null;
  #closed = false;
  /** 進行中のインスタンス単位・サイト単位の削除(詳細設計 §35.3)。 */
  #deleting: CacheDeleting | null = null;
  readonly #autoChecks = new Set<ReturnType<typeof setTimeout>>();

  constructor(deps: CacheServiceDeps) {
    this.#deps = deps;
    this.#fs = deps.fs ?? nodeCacheFs;
    this.#now = deps.now ?? Date.now;
    this.#gbBytes = deps.gbBytes ?? GB_BYTES;
    this.ready = this.#init();
  }

  bind(host: CacheHost): void {
    this.#host = host;
  }

  get gbBytes(): number {
    return this.#gbBytes;
  }

  // ---- 起動 ----

  async #init(): Promise<void> {
    const open = (kind: CacheKind): Promise<DiskCache> =>
      DiskCache.open({
        dir: join(this.#deps.dir, kind),
        kind,
        fs: this.#fs,
        now: this.#now,
        onChanged: () => this.#notify(),
        pinnedEstimate: () => this.#pins.reduce((s, p) => s + p.estimateBytes[kind], 0),
        hasPin: (id) => this.#pins.some((p) => p.id === id),
        onMissing: (ids, keys) => this.#fileMissing(ids, keys),
      });
    await this.#readLedger();
    this.#caches = { cloud: await open('cloud'), pano: await open('pano') };
    const known = new Set(this.#pins.map((p) => p.id));
    this.#caches.cloud.dropUnknownPins(known);
    this.#caches.pano.dropUnknownPins(known);
    this.#checkSnapshots();
    this.#raiseLimits();
    // 起動時は知らせない(レンダラは cache:get で読む)。
    const limits = this.#deps.settings.settings.cacheLimits;
    for (const side of ['cloud', 'pano'] as const) await this.#caches[side].setLimit(gbToBytes(limits[side], this.#gbBytes));
  }

  async #readLedger(): Promise<void> {
    const path = join(this.#deps.dir, LEDGER_FILE);
    let text: string;
    try {
      text = Buffer.from(await this.#fs.readFile(path)).toString('utf8');
    } catch {
      return;
    }
    const pins = parseLedger(text);
    if (pins === null) {
      safeLog('cacheIndexReset');
      await this.#fs.rm(join(this.#deps.dir, LEDGER_BROKEN_FILE), { recursive: true, force: true }).catch(() => undefined);
      await this.#fs.rename(path, join(this.#deps.dir, LEDGER_BROKEN_FILE)).catch(() => undefined);
      return;
    }
    recoverPinStates(pins);
    this.#pins = pins;
  }

  /** 台帳の控えが指す記録(API の応答・2D マップ・.nvr・アイコン)が索引に無い PIN を fileMissing で中断にする(詳細設計 §8.2.2)。 */
  #checkSnapshots(): void {
    const caches = this.#caches;
    if (caches === null) return;
    for (const pin of this.#pins) {
      if (pin.state === 'stopped' && pin.reason === 'fileMissing') continue;
      const missing = snapshotKeys(pin).some(({ side, key }) => !caches[side].has(key));
      if (missing) markFileMissing(pin);
    }
  }

  /** 起動時に上限が PIN の見積もりの合計より小さければ、合計以上で最小の選択肢へ上げて保存する(詳細設計 §8.3)。 */
  #raiseLimits(): void {
    const limits = this.#deps.settings.settings.cacheLimits;
    const patch: { cloud?: number; pano?: number } = {};
    for (const side of ['cloud', 'pano'] as const) {
      const total = this.#pinned(side);
      if (!limitCovers(limits[side], total, this.#gbBytes)) patch[side] = raisedLimit(side, total, this.#gbBytes);
    }
    if (patch.cloud !== undefined || patch.pano !== undefined) this.#deps.settings.patch({ cacheLimits: patch });
  }

  #pinned(side: CacheKind, except?: string): number {
    return this.#pins.filter((p) => p.id !== except).reduce((s, p) => s + p.estimateBytes[side], 0);
  }

  #cache(side: CacheKind): DiskCache {
    if (this.#caches === null) throw new IvionError('invalidArgument');
    return this.#caches[side];
  }

  // ---- 上限 ----

  /** settings:update の上限の検査。その側の PIN の見積もりの合計より小さければ cacheTooSmall。 */
  checkLimits(limits: { readonly cloud?: number; readonly pano?: number }): void {
    for (const side of ['cloud', 'pano'] as const) {
      const gb = limits[side];
      if (gb === undefined) continue;
      const total = this.#pinned(side);
      if (!limitCovers(gb, total, this.#gbBytes)) throw new IvionError('cacheTooSmall', { detail: total });
    }
  }

  /** 設定の上限を当てる(収まらない普段使いの記録を追い出す)。 */
  async applyLimits(): Promise<void> {
    const limits = this.#deps.settings.settings.cacheLimits;
    for (const side of ['cloud', 'pano'] as const) await this.#cache(side).setLimit(gbToBytes(limits[side], this.#gbBytes));
    this.#notify();
  }

  /** 表示のセッションへ渡す点群の DiskCache(無効・用意できなければ null)。 */
  cloudCache(): DiskCache | null {
    const cache = this.#caches?.cloud ?? null;
    return cache !== null && cache.enabled ? cache : null;
  }

  async clear(kind: CacheKind): Promise<void> {
    await this.ready;
    await this.#cache(kind).clearUnpinned();
    this.#notify();
  }

  // ---- 表示 ----

  view(): CacheView {
    const limits = this.#deps.settings.settings.cacheLimits;
    const side = (kind: CacheKind): CacheKindView => {
      const cache = this.#caches?.[kind];
      const usage = cache?.usage() ?? { usedBytes: 0, pinnedUsedBytes: 0, pinnedEstimateBytes: this.#pinned(kind) };
      return { limitGb: limits[kind], ...usage, writeFailure: cache?.writeFailure ?? null, indexReset: cache?.indexReset ?? false };
    };
    return { cloud: side('cloud'), pano: side('pano'), pins: this.#pins.map((p) => this.#pinView(p)), deleting: this.#deleting };
  }

  #pinView(p: PinRecord): PinView {
    const host = this.#host;
    const cloud = this.#caches?.cloud.pinProgress(p.id) ?? { bytes: 0, count: 0, items: 0 };
    const pano = this.#caches?.pano.pinProgress(p.id) ?? { bytes: 0, count: 0, items: 0 };
    return {
      id: p.id,
      instanceId: p.instanceId,
      instanceName: host?.instanceName(p.instanceId) ?? '',
      loggedIn: host?.loggedIn(p.instanceId) ?? false,
      offline: host?.offline(p.instanceId) ?? true,
      siteId: p.siteId,
      siteName: p.site.name,
      includePois: p.includePois,
      state: p.state,
      estimateBytes: { ...p.estimateBytes },
      checkedAt: p.checkedAt,
      skipped: p.skipped,
      skippedItems: p.skippedItems.map((i) => ({ ...i })),
      hasSkipLog: p.skipLog !== null,
      reason: p.reason,
      shortage: p.shortage,
      diff: p.diff,
      progress: {
        doneBytes: cloud.bytes + pano.bytes,
        doneCount: cloud.count + pano.count,
        totalCount: p.itemCount,
        cloud: { doneBytes: cloud.bytes, estimateBytes: p.estimateBytes.cloud, doneCount: cloud.items, totalCount: p.sideCounts.cloud },
        pano: { doneBytes: pano.bytes, estimateBytes: p.estimateBytes.pano, doneCount: pano.items, totalCount: p.sideCounts.pano },
      },
    };
  }

  /** cache:changed を 250 ms より短い間隔では送らず、最後の値を送る。 */
  #notify(): void {
    if (this.#closed) return;
    const wait = this.#lastSent + CACHE_CHANGED_INTERVAL_MS - this.#now();
    if (wait <= 0 && this.#sendTimer === null) {
      this.#send();
      return;
    }
    if (this.#sendTimer !== null) return;
    this.#sendTimer = setTimeout(() => {
      this.#sendTimer = null;
      this.#send();
    }, Math.max(0, wait));
    this.#sendTimer.unref?.();
  }

  #send(): void {
    this.#lastSent = this.#now();
    this.#deps.send(this.view());
  }

  #pinChanged(): void {
    this.#scheduleLedger();
    this.#notify();
  }

  // ---- 台帳の書き込み ----

  #scheduleLedger(): void {
    if (this.#ledgerTimer !== null || this.#closed) return;
    this.#ledgerTimer = setTimeout(() => {
      this.#ledgerTimer = null;
      void this.#writeLedger();
    }, LEDGER_DELAY_MS);
    this.#ledgerTimer.unref?.();
  }

  async #writeLedger(): Promise<void> {
    if (this.#ledgerWriting !== null) await this.#ledgerWriting;
    const path = join(this.#deps.dir, LEDGER_FILE);
    const temp = `${path}.${randomBytes(6).toString('hex')}${TEMP_SUFFIX}`;
    const text = serializeLedger(this.#pins);
    this.#ledgerWriting = (async () => {
      try {
        await this.#fs.mkdir(this.#deps.dir, { recursive: true });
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
    })();
    await this.#ledgerWriting;
    this.#ledgerWriting = null;
  }

  // ---- PIN の操作 ----

  pin(id: string): PinRecord | undefined {
    return this.#pins.find((p) => p.id === id);
  }

  /** PIN の最後の取得の詳細なログのパス。PIN もログも無ければ notFound(詳細設計 §49.10)。 */
  skipLogPath(id: string): string {
    const path = this.pin(id)?.skipLog ?? null;
    if (path === null) throw new IvionError('notFound');
    return path;
  }

  get pins(): readonly PinRecord[] {
    return this.#pins;
  }

  /** サイトの PIN(無ければ undefined)。 */
  pinOf(instanceId: string, siteId: number): PinRecord | undefined {
    return this.#pins.find((p) => p.instanceId === instanceId && p.siteId === siteId);
  }

  #pinOrThrow(id: string): PinRecord {
    const pin = this.pin(id);
    if (pin === undefined) throw new IvionError('invalidArgument');
    return pin;
  }

  /** ログインとオンラインの確かめ(cache:pin・resume・check)。 */
  #checkOnline(instanceId: string): void {
    const host = this.#host;
    if (host === null || !host.loggedIn(instanceId)) throw new IvionError('forbidden');
    if (host.offline(instanceId)) throw new IvionError('offline');
  }

  /** 新しい PIN(サイト単位)。両側が有効で、同じサイトの PIN が無いこと。 */
  async createPin(instanceId: string, siteId: number, siteName: string, includePois: boolean): Promise<string> {
    await this.ready;
    this.#checkOnline(instanceId);
    if (!this.#cache('cloud').enabled || !this.#cache('pano').enabled || this.pinOf(instanceId, siteId) !== undefined) throw new IvionError('invalidArgument');
    const pin = newPin(randomUUID(), instanceId, siteId, siteName, includePois);
    this.#pins.push(pin);
    this.#enqueue({ pinId: pin.id, mode: 'fetch' });
    this.#pinChanged();
    return pin.id;
  }

  async resume(id: string): Promise<void> {
    await this.ready;
    const pin = this.#pinOrThrow(id);
    if (!acceptsOperation(pin.state, 'resume') || this.#queue.some((q) => q.pinId === id)) throw new IvionError('invalidArgument');
    this.#checkOnline(pin.instanceId);
    this.#includeAll(pin);
    pin.state = 'queued';
    pin.reason = null;
    this.#enqueue({ pinId: id, mode: 'fetch' });
    this.#pinChanged();
  }

  async check(id: string): Promise<void> {
    await this.#enqueueCheck(id, false);
  }

  /** cache:refresh: 差分を確かめ、差分があれば続けて取り直す(詳細設計 §49.3)。 */
  async refresh(id: string): Promise<void> {
    await this.#enqueueCheck(id, true);
  }

  async #enqueueCheck(id: string, refetch: boolean): Promise<void> {
    await this.ready;
    const pin = this.#pinOrThrow(id);
    if (!acceptsOperation(pin.state, 'check') || this.#queue.some((q) => q.pinId === id)) throw new IvionError('invalidArgument');
    this.#checkOnline(pin.instanceId);
    const changed = this.#includeAll(pin);
    this.#enqueue(refetch ? { pinId: id, mode: 'check', refetch: true } : { pinId: id, mode: 'check' });
    if (changed) this.#pinChanged();
    else this.#notify();
  }

  /** POI を含めずに PIN した記録を、POI を含める記録に改める(次の確認・取得が POI を集める。機能設計 §49.6)。改めたら真。 */
  #includeAll(pin: PinRecord): boolean {
    if (pin.includePois) return false;
    pin.includePois = true;
    return true;
  }

  async cancel(id: string): Promise<void> {
    await this.ready;
    const pin = this.#pinOrThrow(id);
    if (!acceptsOperation(pin.state, 'cancel')) throw new IvionError('invalidArgument');
    this.#dequeue((q) => q.pinId === id);
    if (this.#running?.pinId === id) this.#running.controller.abort();
    pin.state = cancelledState(pin);
    pin.checkFrom = null;
    this.#pinChanged();
  }

  async unpin(id: string): Promise<void> {
    await this.ready;
    this.#pinOrThrow(id);
    this.#dequeue((q) => q.pinId === id);
    if (this.#running?.pinId === id) this.#running.controller.abort();
    this.#pins = this.#pins.filter((p) => p.id !== id);
    await this.#cache('cloud').releasePin(id);
    await this.#cache('pano').releasePin(id);
    this.#pinChanged();
  }

  /** インスタンスの削除: 仕事を止めて列から外し、両側の記録と台帳の行を消す。 */
  async removeInstance(instanceId: string): Promise<void> {
    await this.ready;
    const ids = new Set(this.#pins.filter((p) => p.instanceId === instanceId).map((p) => p.id));
    this.#dequeue((q) => ids.has(q.pinId));
    if (this.#running !== null && ids.has(this.#running.pinId)) this.#running.controller.abort();
    this.#pins = this.#pins.filter((p) => p.instanceId !== instanceId);
    await this.#cache('cloud').removeInstance(instanceId);
    await this.#cache('pano').removeInstance(instanceId);
    this.#pinChanged();
  }

  // ---- インスタンス単位・サイト単位の削除(詳細設計 §35.3、機能設計 §35) ----

  /** cache:usage: サイトごとの大きさ(両側の和。0 のサイトは載せない)。 */
  async siteUsage(): Promise<CacheSiteUsage[]> {
    await this.ready;
    const rows = new Map<string, { instanceId: string; siteId: number; usedBytes: number; pinnedBytes: number }>();
    for (const side of ['cloud', 'pano'] as const) {
      for (const [id, r] of this.#cache(side).siteUsage()) {
        const row = rows.get(id);
        if (row === undefined) rows.set(id, { ...r });
        else {
          row.usedBytes += r.usedBytes;
          row.pinnedBytes += r.pinnedBytes;
        }
      }
    }
    return [...rows.values()].filter((r) => r.usedBytes > 0);
  }

  /** 進行中の削除があるか。 */
  get deleting(): CacheDeleting | null {
    return this.#deleting;
  }

  /**
   * cache:delete-scope。keepPins が偽なら対象の PIN の仕事を列から外して止め、台帳の行を除いてから(インスタンスの削除と同じ順)、両側の対象の記録を消す。
   * 進行中の削除があれば busy。戻りの removedPins は台帳から除いた PIN の行(Backend がオフラインで開いているサイトを閉じるのに使う)。
   */
  async deleteScope(req: CacheDeleteRequest): Promise<CacheDeleteResult & { readonly removedPinRecords: readonly PinRecord[] }> {
    await this.ready;
    if (this.#deleting !== null) throw new IvionError('busy');
    const scope = { instanceId: req.instanceId, siteId: req.siteId };
    const inScope = (p: PinRecord): boolean => p.instanceId === scope.instanceId && (scope.siteId === null || p.siteId === scope.siteId);
    const total = (['cloud', 'pano'] as const).reduce((sum, side) => sum + this.#cache(side).scopeEntries(scope, req.keepPins).reduce((s, e) => s + e.entry.length, 0), 0);
    this.#deleting = { ...scope, doneBytes: 0, totalBytes: total };
    this.#notify();
    let removed: PinRecord[] = [];
    let bytes = 0;
    let count = 0;
    try {
      if (!req.keepPins) {
        removed = this.#pins.filter(inScope);
        const ids = new Set(removed.map((p) => p.id));
        this.#dequeue((q) => ids.has(q.pinId));
        if (this.#running !== null && ids.has(this.#running.pinId)) this.#running.controller.abort();
        this.#pins = this.#pins.filter((p) => !ids.has(p.id));
        if (ids.size > 0) this.#scheduleLedger();
      }
      for (const side of ['cloud', 'pano'] as const) {
        const r = await this.#cache(side).removeScope(scope, req.keepPins, (n) => {
          const d = this.#deleting;
          if (d !== null) this.#deleting = { ...d, doneBytes: d.doneBytes + n };
          this.#notify();
        });
        bytes += r.bytes;
        count += r.count;
      }
      if (scope.siteId === null) this.#deps.physicsIndex?.removeInstance(scope.instanceId);
      else this.#deps.physicsIndex?.removeSite(scope.instanceId, scope.siteId);
      // PIN の所属を外した後に残った所属(書いている間に付いたもの)は台帳に無いので外す。
      if (removed.length > 0) {
        const known = new Set(this.#pins.map((p) => p.id));
        this.#cache('cloud').dropUnknownPins(known);
        this.#cache('pano').dropUnknownPins(known);
      }
    } finally {
      this.#deleting = null;
      this.#notify();
    }
    return { deletedBytes: bytes, deletedCount: count, removedPins: removed.length, removedPinRecords: removed };
  }

  /** ログアウト・更新の拒否・オフライン: そのインスタンスの仕事を止めて中断にする(記録と行は残す)。 */
  stopInstance(instanceId: string): void {
    const ids = new Set(this.#pins.filter((p) => p.instanceId === instanceId).map((p) => p.id));
    if (ids.size === 0) return;
    for (const q of this.#dequeue((x) => ids.has(x.pinId))) {
      const pin = this.pin(q.pinId);
      if (pin !== undefined && q.mode === 'fetch') pin.state = 'stopped';
    }
    const running = this.#running;
    if (running !== null && ids.has(running.pinId)) {
      running.controller.abort();
      const pin = this.pin(running.pinId);
      if (pin !== undefined) {
        pin.state = running.mode === 'check' ? (pin.checkFrom ?? 'done') : 'stopped';
        pin.checkFrom = null;
      }
    }
    this.#pinChanged();
  }

  /** site:open の成功から 5 秒後に、そのサイトの PIN(完了・差分あり)の確認を列へ足す。 */
  scheduleAutoCheck(instanceId: string, siteId: number, delayMs = AUTO_CHECK_DELAY_MS): void {
    const timer = setTimeout(() => {
      this.#autoChecks.delete(timer);
      this.#autoCheck(instanceId, siteId);
    }, delayMs);
    timer.unref?.();
    this.#autoChecks.add(timer);
  }

  #autoCheck(instanceId: string, siteId: number): void {
    const pin = this.pinOf(instanceId, siteId);
    if (pin === undefined || !acceptsOperation(pin.state, 'check') || this.#queue.some((q) => q.pinId === pin.id) || this.#running?.pinId === pin.id) return;
    if (this.#host?.loggedIn(instanceId) !== true || this.#host.offline(instanceId)) return;
    this.#enqueue({ pinId: pin.id, mode: 'check' });
    this.#notify();
  }

  /** オンラインへ戻った: 開いているサイトの PIN の確認を列へ足す(詳細設計 §8.10.2)。 */
  onOnline(instanceId: string, openSiteId: number | null): void {
    if (openSiteId !== null) this.#autoCheck(instanceId, openSiteId);
    // 行のオフラインの印が変わる(その インスタンスの PIN があるときだけ)。
    if (this.#pins.some((p) => p.instanceId === instanceId)) this.#notify();
  }

  /** 記録の欠け: 控えの該当する項目の complete を偽にし、その PIN を中断(fileMissing)にする(詳細設計 §8.10.4)。 */
  #fileMissing(ids: readonly string[], keys: readonly string[] = []): void {
    let changed = false;
    const parsed = keys.map(parseKey).filter((k) => k !== null);
    for (const id of ids) {
      const pin = this.pin(id);
      if (pin === undefined || this.#running?.pinId === id) continue;
      for (const k of parsed) {
        if (k.instanceId !== pin.instanceId || k.siteId !== pin.siteId) continue;
        if (k.kind === 'pano') for (const i of pin.images) if (i.storage_file_path === k.path) i.complete = false;
        if (k.kind === 'icon') for (const i of pin.pois?.icons ?? []) if (i.ref === k.path) i.complete = false;
        if ((k.kind === 'cloud' || k.kind === 'map' || k.kind === 'api') && k.datasetId !== null) for (const d of pin.datasets) if (d.datasetId === k.datasetId) d.complete = false;
      }
      if (!(pin.state === 'stopped' && pin.reason === 'fileMissing')) markFileMissing(pin);
      changed = true;
    }
    if (changed) this.#pinChanged();
  }

  // ---- オフライン ----

  /** オフラインで開ける PIN(完了・差分あり。点群の側が有効なとき)。 */
  offlinePins(instanceId: string): PinRecord[] {
    if (this.#caches?.cloud.enabled !== true) return [];
    return this.#pins.filter((p) => p.instanceId === instanceId && OFFLINE_OPENABLE_STATES.includes(p.state));
  }

  /** その PIN の記録の読み手(詳細設計 §8.10.3)。 */
  offlineStore(pin: PinRecord): OfflineStore {
    const cache = this.#cache('cloud');
    const id = { instanceId: pin.instanceId, siteId: pin.siteId };
    const read = async (datasetId: number | null, kind: string, sha: string | null): Promise<Uint8Array | null> => (sha === null ? null : cache.getMember(apiKey({ ...id, datasetId, kind, sha256: sha }), pin.id));
    const invalid = (): IvionError => new IvionError('invalid', { reason: 'response' });
    return {
      pinId: pin.id,
      datasets: async () => {
        const body = await read(null, 'datasets', pin.site.datasetsSha);
        if (body === null) throw invalid();
        let rows: unknown;
        try {
          rows = JSON.parse(new TextDecoder().decode(body));
        } catch {
          throw invalid();
        }
        if (!Array.isArray(rows)) throw invalid();
        const pinned = new Set(pin.datasets.map((d) => d.datasetId));
        return (rows as OfflineDatasetRow[]).map((r) => (pinned.has(r.id) || !r.streamable ? r : { ...r, streamable: false }));
      },
      versionOf: (datasetId) => pin.datasets.find((d) => d.datasetId === datasetId)?.version ?? null,
      dataset: async (datasetId) => {
        const d = pin.datasets.find((x) => x.datasetId === datasetId);
        if (d === undefined) throw invalid();
        const transform = await read(datasetId, 'affine_ref_sys', d.transformSha);
        const metadata = await read(datasetId, 'metadata', d.metadataSha);
        const visibility = d.visibilityMetadataSha === null ? null : await read(datasetId, 'visibility-metadata', d.visibilityMetadataSha);
        if (transform === null || metadata === null || (d.visibilityMetadataSha !== null && visibility === null)) throw invalid();
        return { version: d.version, transform, metadata, visibility };
      },
      read: (key) => cache.getMember(key, pin.id),
      api: async (kind) => {
        // PIN の控えは images の本文を持たない(AI のラベル付けの画像の一覧は接続中だけ読む。詳細設計 §15.16)。
        if (kind === 'images' || kind === 'tiled_maps') return null;
        const sha = kind === 'site_model' ? pin.site.siteModelSha : pin.pois === null ? null : { pois: pin.pois.poisSha, poi_types: pin.pois.typesSha, poi_type_groups: pin.pois.groupsSha }[kind];
        if (sha === null) return null;
        const body = await read(null, kind, sha);
        if (body === null) throw invalid();
        return body;
      },
      geoRef: async () => {
        const sha = pin.site.geoRefSha ?? null;
        return sha === null ? null : read(null, 'geo_ref', sha);
      },
      iconRefs: () => (pin.pois?.icons ?? []).map((i) => i.ref),
      icon: async (ref) => {
        const icon = pin.pois?.icons.find((i) => i.ref === ref);
        return icon === undefined ? null : cache.getMember(iconKey({ ...id, ref, etag: icon.etag, size: icon.size }), pin.id);
      },
    };
  }

  /**
   * パノラマの表示と地図の PIN の記録の読み手(詳細設計 §21.3.4)。images の本文・その画像の .nvr(控えが complete のときだけ)・
   * グリッドマップの画像と置き方(どちらかの控えが無ければ null)・カラーの地図の一覧の本文と階の .nvr を引く。キャッシュが開いていなければどれも null。
   */
  viewerStore(pin: PinRecord): ViewerPinStore {
    const id = { instanceId: pin.instanceId, siteId: pin.siteId };
    const side = (kind: CacheKind): DiskCache | null => this.#caches?.[kind] ?? null;
    return {
      images: async () => {
        const sha = pin.site.imagesSha ?? null;
        const cache = side('cloud');
        return sha === null || cache === null ? null : cache.getMember(apiKey({ ...id, datasetId: null, kind: 'images', sha256: sha }), pin.id);
      },
      pano: async (imageId) => {
        const image = pin.images.find((i) => i.imageId === imageId);
        const cache = side('pano');
        if (image === undefined || !image.complete || cache === null) return null;
        return cache.getMember(panoKey({ ...id, datasetId: image.datasetId, path: image.storage_file_path, etag: image.etag, size: image.size }), pin.id);
      },
      gridmap: async (datasetId) => {
        const d = pin.datasets.find((x) => x.datasetId === datasetId);
        const cache = side('cloud');
        const png = d?.gridmap ?? null;
        const yaml = d?.gridmapYaml ?? null;
        if (png === null || yaml === null || cache === null) return null;
        const pngBytes = await cache.getMember(mapKey({ ...id, datasetId, path: png.path, etag: png.etag, size: png.size }), pin.id);
        const yamlBytes = await cache.getMember(mapKey({ ...id, datasetId, path: yaml.path, etag: yaml.etag, size: yaml.size }), pin.id);
        return pngBytes === null || yamlBytes === null ? null : { png: pngBytes, yaml: yamlBytes };
      },
      tiledMaps: async () => {
        const sha = pin.site.tiledMapsSha ?? null;
        const cache = side('cloud');
        return sha === null || cache === null ? null : cache.getMember(apiKey({ ...id, datasetId: null, kind: 'tiled_maps', sha256: sha }), pin.id);
      },
      tiledMap: async (mapId) => {
        const t = pin.site.tiledMaps?.find((x) => x.id === mapId);
        const cache = side('cloud');
        if (t === undefined || cache === null) return null;
        return cache.getMember(mapKey({ ...id, datasetId: 0, path: t.path, etag: t.etag, size: t.size }), pin.id);
      },
    };
  }

  /**
   * 普段の表示のパノラマ写真と 2D マップの範囲の記録の読み書き(詳細設計 §43.4.4)。pano はパノラマ写真の側、map は点群の側の DiskCache に置く。
   * 読みはその側が有効なときだけ、書きは書ける・同じキーが無い・書いている途中でないときだけ行い、待たない(失敗は捨てる)。PIN の所属は付けない。
   */
  viewerDisk(instanceId: string, siteId: number): ViewerDiskStore {
    const writing = new Set<string>();
    const keyOf = (side: 'pano' | 'map', part: Parameters<ViewerDiskStore['read']>[1]) =>
      side === 'pano' ? panoPartKey({ instanceId, siteId, ...part }) : mapPartKey({ instanceId, siteId, ...part });
    const cacheOf = (side: 'pano' | 'map'): DiskCache | null => this.#caches?.[side === 'pano' ? 'pano' : 'cloud'] ?? null;
    return {
      read: async (side, part) => {
        const cache = cacheOf(side);
        if (cache === null || !cache.enabled) return null;
        return cache.get(keyOf(side, part)).catch(() => null);
      },
      write: (side, part, bytes) => {
        const cache = cacheOf(side);
        if (cache === null || !cache.writable) return;
        const key = keyOf(side, part);
        if (writing.has(key.text) || cache.has(key.text)) return;
        writing.add(key.text);
        cache.noteFetch();
        void cache
          .put(key, bytes)
          .catch(() => false)
          .finally(() => writing.delete(key.text));
      },
    };
  }

  // ---- 仕事の列 ----

  #enqueue(job: QueuedJob): void {
    this.#queue.push(job);
    void this.#pump();
  }

  #dequeue(match: (q: QueuedJob) => boolean): QueuedJob[] {
    const removed = this.#queue.filter(match);
    for (const q of removed) this.#queue.splice(this.#queue.indexOf(q), 1);
    return removed;
  }

  /** 仕事をアプリ全体で 1 件ずつ、受けた順に実行する。 */
  async #pump(): Promise<void> {
    if (this.#running !== null || this.#closed) return;
    const next = this.#queue.shift();
    if (next === undefined) return;
    const pin = this.pin(next.pinId);
    if (pin === undefined) return void this.#pump();
    const controller = new AbortController();
    this.#running = { ...next, controller };
    try {
      await this.#run(pin, next.mode, controller.signal);
      // 確認に続く取り直し(差分ありのときだけ。取り消し・失敗で戻ったときは足さない)。
      if (next.refetch === true && !controller.signal.aborted && pin.state === 'diff' && this.pin(pin.id) === pin) {
        pin.state = 'queued';
        pin.reason = null;
        this.#queue.push({ pinId: pin.id, mode: 'fetch' });
      }
    } finally {
      this.#running = null;
      this.#pinChanged();
      void this.#pump();
    }
  }

  async #run(pin: PinRecord, mode: PinJobMode, signal: AbortSignal): Promise<void> {
    const host = this.#host;
    const source = host?.openSource(pin.instanceId, pin.siteId) ?? null;
    if (mode === 'check') {
      pin.checkFrom = pin.state === 'diff' ? 'diff' : 'done';
      pin.state = 'checking';
      this.#pinChanged();
    }
    if (host === null || source === null) {
      pin.state = mode === 'check' ? (pin.checkFrom ?? 'done') : 'stopped';
      pin.checkFrom = null;
      pin.reason = 'forbidden';
      return;
    }
    const caches = { cloud: this.#cache('cloud'), pano: this.#cache('pano') };
    try {
      await (this.#deps.runJob ?? runPinJob)({
        pin,
        mode,
        source,
        caches,
        otherPinned: { cloud: this.#pinned('cloud', pin.id), pano: this.#pinned('pano', pin.id) },
        siteBody: host.siteBody(pin.instanceId, pin.siteId, pin.site.name),
        signal,
        now: this.#now,
        gbBytes: this.#gbBytes,
        changed: () => this.#pinChanged(),
        ...(this.#deps.logDir === undefined ? {} : { writeLog: (input: SkipLogInput) => writeSkipLog(this.#deps.logDir as string, pin.instanceId, input, this.#deps.logFs) }),
      });
    } catch (error) {
      // 取り消し: 終わりの状態は取り消した側が置いた。
      if (!signal.aborted) {
        safeLog('pinFailed');
        pin.state = mode === 'check' ? (pin.checkFrom ?? 'done') : 'stopped';
        pin.checkFrom = null;
      }
      void error;
    } finally {
      source.close();
      if (pin.state === 'fetching' || pin.state === 'estimating') await caches.cloud.enforce();
    }
  }

  // ---- 試験の口・終了 ----

  stats(): Record<CacheKind, CacheStats & { readonly usedBytes: number }> {
    const one = (kind: CacheKind) => ({ ...(this.#caches?.[kind].stats ?? { hits: 0, fetches: 0, writes: 0, evictions: 0, corrupt: 0 }), usedBytes: this.#caches?.[kind].usage().usedBytes ?? 0 });
    return { cloud: one('cloud'), pano: one('pano') };
  }

  /** アプリの終了: 仕事を止めて索引と台帳を書き切る。 */
  async close(): Promise<void> {
    await this.ready.catch(() => undefined);
    this.#queue.length = 0;
    const running = this.#running;
    if (running !== null) {
      running.controller.abort();
      const pin = this.pin(running.pinId);
      if (pin !== undefined) pin.state = running.mode === 'check' ? (pin.checkFrom ?? 'done') : 'stopped';
    }
    for (const t of this.#autoChecks) clearTimeout(t);
    this.#autoChecks.clear();
    if (this.#ledgerTimer !== null) clearTimeout(this.#ledgerTimer);
    this.#ledgerTimer = null;
    if (this.#sendTimer !== null) clearTimeout(this.#sendTimer);
    this.#sendTimer = null;
    await this.#writeLedger();
    await this.#caches?.cloud.close();
    await this.#caches?.pano.close();
    this.#closed = true;
  }
}

/** 控えが指す記録のキー(取得を終えた項目だけ。点群のノードは控えに無いので数えない)。 */
export function snapshotKeys(pin: PinRecord): { readonly side: CacheKind; readonly key: string }[] {
  const id = { instanceId: pin.instanceId, siteId: pin.siteId };
  const out: { side: CacheKind; key: string }[] = [];
  const api = (datasetId: number | null, kind: string, sha: string | null): void => {
    if (sha !== null) out.push({ side: 'cloud', key: apiKey({ ...id, datasetId, kind, sha256: sha }).text });
  };
  api(null, 'site', pin.site.siteSha);
  api(null, 'datasets', pin.site.datasetsSha);
  api(null, 'site_model', pin.site.siteModelSha);
  for (const d of pin.datasets) {
    if (!d.complete) continue;
    api(d.datasetId, 'affine_ref_sys', d.transformSha);
    api(d.datasetId, 'metadata', d.metadataSha);
    api(d.datasetId, 'visibility-metadata', d.visibilityMetadataSha);
    if (d.gridmap !== null) out.push({ side: 'cloud', key: mapKey({ ...id, datasetId: d.datasetId, ...d.gridmap }).text });
  }
  if (pin.pois !== null) {
    api(null, 'pois', pin.pois.poisSha);
    api(null, 'poi_types', pin.pois.typesSha);
    api(null, 'poi_type_groups', pin.pois.groupsSha);
    for (const i of pin.pois.icons) if (i.complete) out.push({ side: 'cloud', key: iconKey({ ...id, ref: i.ref, etag: i.etag, size: i.size }).text });
  }
  for (const i of pin.images) if (i.complete) out.push({ side: 'pano', key: panoKey({ ...id, datasetId: i.datasetId, path: i.storage_file_path, etag: i.etag, size: i.size }).text });
  return out;
}
