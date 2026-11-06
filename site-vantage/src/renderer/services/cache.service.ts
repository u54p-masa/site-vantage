// キャッシュと PIN の写しの signal と操作の呼び出し(詳細設計 §8.1、機能設計 §7.10・§7.11)。判断はメインが持ち、ここは写しと並べ替えと知らせだけ。
import { computed, signal } from '@angular/core';
import type { SiteVantageBridge } from '../../shared/bridge-api.ts';
import { CACHE_KINDS, GB_BYTES, type CacheDeleteRequest, type CacheDeleteResult, type CacheKind, type CacheScope, type CacheSiteUsage, type CacheView, type PinState, type PinView, type WriteFailure, scopeUsage } from '../../shared/cache-api.ts';
import type { Result } from '../../shared/result.ts';
import { APP_TARGET_PREFIX, type NoticeService } from './notice.service.ts';

export type CacheBridge = Pick<SiteVantageBridge, 'cacheGet' | 'cacheClear' | 'cachePin' | 'cacheResume' | 'cacheCheck' | 'cacheCancelPin' | 'cacheUnpin' | 'cacheUsage' | 'cacheDeleteScope' | 'cacheDownload' | 'cacheRefresh' | 'cacheOpenLog' | 'onCacheChanged'>;

/** 進行中の状態(一覧の先に並べる)。 */
export const ACTIVE_PIN_STATES: readonly PinState[] = ['queued', 'estimating', 'fetching', 'checking'];

/** 上端の帯の知らせの対象(種類ごとに 1 つ)。 */
export const cacheWriteTarget = (kind: CacheKind): string => `${APP_TARGET_PREFIX}cache-write-${kind}`;
export const cacheIndexTarget = (kind: CacheKind): string => `${APP_TARGET_PREFIX}cache-index-${kind}`;

/** 進行中を先に、その他をサイト名の昇順に(機能設計 §7.10)。 */
export function sortPins(pins: readonly PinView[]): PinView[] {
  const active = (p: PinView): number => (ACTIVE_PIN_STATES.includes(p.state) ? 0 : 1);
  return [...pins].sort((a, b) => active(a) - active(b) || a.siteName.localeCompare(b.siteName) || a.instanceName.localeCompare(b.instanceName));
}

/** バイトを GB(10^9)の小数 2 桁へ。 */
export const formatGb = (bytes: number): string => (bytes / GB_BYTES).toFixed(2);

/** 両側の見積もりの和。 */
export const totalEstimate = (pin: Pick<PinView, 'estimateBytes'>): number => pin.estimateBytes.cloud + pin.estimateBytes.pano;

/** 取得の割合(0〜100 の整数)。見積もりが 0 なら 0。 */
export function donePercent(pin: Pick<PinView, 'estimateBytes' | 'progress'>): number {
  const total = totalEstimate(pin);
  if (total <= 0) return 0;
  return Math.min(100, Math.floor((pin.progress.doneBytes / total) * 100));
}

/** 行の大きさを読み直す最短の間隔(機能設計 §35.3)。 */
export const CACHE_USAGE_INTERVAL_MS = 1_000;

/** 行に出すキャッシュの大きさ(機能設計 §35.1)。0 は null(出さない)、1 MB 未満は <1 MB、1 GB 未満は MB の整数、それ以上は GB の小数 2 桁。 */
export function formatCacheSize(bytes: number): string | null {
  if (!(bytes > 0)) return null;
  if (bytes < 1_000_000) return '<1 MB';
  if (bytes < GB_BYTES) return `${Math.floor(bytes / 1_000_000)} MB`;
  return `${formatGb(bytes)} GB`;
}

/** 削除の確認の対象(名前は表示だけに使う)。 */
export interface CacheDeleteTarget extends CacheScope {
  readonly instanceName: string;
  readonly siteName: string | null;
}

/** 確認のダイアログに出す値(機能設計 §35.4)。 */
export interface CacheDeleteSummary {
  /** 消える大きさ(keepPins なら PIN していない記録だけ)。 */
  readonly deleteBytes: number;
  readonly pinCount: number;
  readonly pinBytes: number;
}

export function deleteSummary(usage: readonly CacheSiteUsage[], pins: readonly Pick<PinView, 'instanceId' | 'siteId'>[], scope: CacheScope, keepPins: boolean): CacheDeleteSummary {
  const u = scopeUsage(usage, scope);
  const pinCount = pins.filter((p) => p.instanceId === scope.instanceId && (scope.siteId === null || p.siteId === scope.siteId)).length;
  return { deleteBytes: keepPins ? u.usedBytes - u.pinnedBytes : u.usedBytes, pinCount, pinBytes: u.pinnedBytes };
}

/** 消すと閉じるサイトがあるか: PIN を消し、オフラインで(PIN から)開いているサイトが対象に入る(機能設計 §35.6)。 */
export function closesOfflineSite(args: { readonly scope: CacheScope; readonly keepPins: boolean; readonly offlineOpen: { readonly instanceId: string; readonly siteId: number } | null; readonly pins: readonly Pick<PinView, 'instanceId' | 'siteId'>[] }): boolean {
  const o = args.offlineOpen;
  if (args.keepPins || o === null || o.instanceId !== args.scope.instanceId || (args.scope.siteId !== null && args.scope.siteId !== o.siteId)) return false;
  return args.pins.some((p) => p.instanceId === o.instanceId && p.siteId === o.siteId);
}

// ---- サイトごとのダウンロード(詳細設計 §49.4、機能設計 §49) ----

/** 行の印の絵。 */
export type DownloadIcon = 'wait' | 'spin' | 'done' | 'changed' | 'warn' | 'danger';

/** サイトの行の印(PIN の状態と、取得中の割合)。 */
export interface DownloadBadge {
  readonly state: PinState;
  readonly icon: DownloadIcon;
  /** 取得中だけ 0〜100、他は null。 */
  readonly percent: number | null;
}

const BADGE_ICONS: Readonly<Record<PinState, DownloadIcon>> = { queued: 'wait', estimating: 'spin', fetching: 'spin', checking: 'spin', done: 'done', diff: 'changed', stopped: 'warn', shortage: 'danger' };

/** 行の印(機能設計 §49.2)。PIN が無ければ null。 */
export function downloadBadge(pin: PinView | null | undefined): DownloadBadge | null {
  if (pin === null || pin === undefined) return null;
  return { state: pin.state, icon: BADGE_ICONS[pin.state], percent: pin.state === 'fetching' ? donePercent(pin) : null };
}

/** 行のメニューのダウンロードの操作。 */
export type DownloadAction = 'download' | 'cancel' | 'refresh' | 'resume' | 'unpin' | 'log';

/** 状態ごとのメニューの操作(機能設計 §49.4)。 */
export function downloadActions(pin: Pick<PinView, 'state'> & { readonly hasSkipLog?: boolean } | null | undefined): readonly DownloadAction[] {
  if (pin === null || pin === undefined) return ['download'];
  // 取得できなかったときの詳細なログがあれば、終わった状態のメニューの末尾に「ログを開く」を足す(詳細設計 §49.10)。
  const log: readonly DownloadAction[] = pin.hasSkipLog === true ? ['log'] : [];
  switch (pin.state) {
    case 'queued':
    case 'estimating':
    case 'fetching':
    case 'checking':
      return ['cancel'];
    case 'done':
    case 'diff':
      return ['refresh', 'unpin', ...log];
    case 'stopped':
    case 'shortage':
      return ['resume', 'unpin', ...log];
  }
}

/** 進みの行の値(機能設計 §49.3)。 */
export interface DownloadSummary {
  /** 見積もり中・取得中・確認中の 1 件(仕事は 1 件ずつ)。 */
  readonly current: PinView | null;
  readonly queued: number;
}

const RUNNING_STATES: readonly PinState[] = ['estimating', 'fetching', 'checking'];

/** 進みの行。進行中も待機中も無ければ null。 */
export function downloadSummary(pins: readonly PinView[]): DownloadSummary | null {
  const current = pins.find((p) => RUNNING_STATES.includes(p.state)) ?? null;
  const queued = pins.filter((p) => p.state === 'queued').length;
  return current === null && queued === 0 ? null : { current, queued };
}

/** download・refresh・resume を押せるか(機能設計 §49.4)。オフラインは押せず、download は両方の側の上限が 0 でないこと。 */
export function canStartDownload(args: { readonly action: 'download' | 'refresh' | 'resume'; readonly offline: boolean; readonly limits: Readonly<Record<CacheKind, number>> }): boolean {
  if (args.offline) return false;
  return args.action !== 'download' || (args.limits.cloud !== 0 && args.limits.pano !== 0);
}

export class CacheService {
  readonly #bridge: CacheBridge;
  readonly #notices: NoticeService;
  readonly view = signal<CacheView | null>(null);
  /** 並べ替えた PIN の行(サイト単位で 1 行)。 */
  readonly pins = computed<readonly PinView[]>(() => sortPins(this.view()?.pins ?? []));
  /** サイトごとの大きさ(cache:usage の写し)。 */
  readonly usage = signal<readonly CacheSiteUsage[]>([]);
  /** 確認のダイアログの対象(開いていなければ null)。 */
  readonly deleteTarget = signal<CacheDeleteTarget | null>(null);
  #off: (() => void) | null = null;
  #usageTimer: ReturnType<typeof setTimeout> | null = null;
  #usageAgain = false;
  readonly #lastFailure: Record<CacheKind, WriteFailure | null> = { cloud: null, pano: null };
  readonly #indexReported: Record<CacheKind, boolean> = { cloud: false, pano: false };

  constructor(bridge: CacheBridge, notices: NoticeService) {
    this.#bridge = bridge;
    this.#notices = notices;
  }

  /** 購読してから読む(読む間の変化を落とさない)。 */
  async load(): Promise<void> {
    this.#off ??= this.#bridge.onCacheChanged((view) => this.apply(view));
    const result = await this.#bridge.cacheGet();
    if (result.ok) this.apply(result.value);
    await this.refreshUsage();
  }

  dispose(): void {
    this.#off?.();
    this.#off = null;
    if (this.#usageTimer !== null) clearTimeout(this.#usageTimer);
    this.#usageTimer = null;
  }

  /** cache:usage を読み直す。 */
  async refreshUsage(): Promise<void> {
    const result = await this.#bridge.cacheUsage();
    if (result.ok) this.usage.set(result.value);
  }

  /** cache:changed を受けたら 1 秒に 1 回まで読み直す(間に来た分は最後に 1 回)。 */
  #scheduleUsage(): void {
    if (this.#usageTimer !== null) {
      this.#usageAgain = true;
      return;
    }
    void this.refreshUsage();
    this.#usageTimer = setTimeout(() => {
      this.#usageTimer = null;
      if (this.#usageAgain) {
        this.#usageAgain = false;
        this.#scheduleUsage();
      }
    }, CACHE_USAGE_INTERVAL_MS);
  }

  /** その対象の大きさ(siteId が null ならインスタンス全体)。 */
  sizeOf(scope: CacheScope): number {
    return this.usageOf(scope).usedBytes;
  }

  /** その対象のキャッシュ全体の大きさと、うち PIN の所属を持つ記録の大きさ(詳細設計 §57.11)。 */
  usageOf(scope: CacheScope): { readonly usedBytes: number; readonly pinnedBytes: number } {
    return scopeUsage(this.usage(), scope);
  }

  /** インスタンス単位・サイト単位の削除。終わったら大きさを読み直す。 */
  async deleteScope(request: CacheDeleteRequest): Promise<Result<CacheDeleteResult>> {
    const result = await this.#bridge.cacheDeleteScope(request);
    await this.refreshUsage();
    return result;
  }

  /** メインの値を写し、書き込みの失敗と索引の作り直しを上端の帯へ知らせる(変わった時点で 1 回)。 */
  apply(view: CacheView): void {
    this.view.set(view);
    if (this.#off !== null) this.#scheduleUsage();
    for (const kind of CACHE_KINDS) {
      const k = view[kind];
      if (k.writeFailure !== this.#lastFailure[kind]) {
        this.#notices.clear(cacheWriteTarget(kind));
        if (k.writeFailure !== null) this.#notices.report(cacheWriteTarget(kind), `${k.writeFailure === 'diskFull' ? 'cacheDiskFull' : 'cacheDiskError'}.${kind}`);
        this.#lastFailure[kind] = k.writeFailure;
      }
      if (k.indexReset && !this.#indexReported[kind]) {
        this.#indexReported[kind] = true;
        this.#notices.report(cacheIndexTarget(kind), `cacheIndexReset.${kind}`);
      }
    }
  }

  clear(kind: CacheKind): Promise<Result<void>> {
    return this.#bridge.cacheClear(kind);
  }

  pin(handle: number, includePois: boolean): Promise<Result<string>> {
    return this.#bridge.cachePin(handle, includePois);
  }

  resume(pinId: string): Promise<Result<void>> {
    return this.#bridge.cacheResume(pinId);
  }

  check(pinId: string): Promise<Result<void>> {
    return this.#bridge.cacheCheck(pinId);
  }

  cancel(pinId: string): Promise<Result<void>> {
    return this.#bridge.cacheCancelPin(pinId);
  }

  unpin(pinId: string): Promise<Result<void>> {
    return this.#bridge.cacheUnpin(pinId);
  }

  /** サイトごとのダウンロード(開いていないサイトでもよい)。 */
  download(instanceId: string, siteId: number): Promise<Result<string>> {
    return this.#bridge.cacheDownload({ instanceId, siteId });
  }

  /** 差分を確かめ、差分があれば続けて取り直す。 */
  refresh(pinId: string): Promise<Result<void>> {
    return this.#bridge.cacheRefresh(pinId);
  }

  /** 取得できなかったときの詳細なログを開く(詳細設計 §49.10)。 */
  openLog(pinId: string): Promise<Result<void>> {
    return this.#bridge.cacheOpenLog(pinId);
  }

  /** そのサイトの PIN の行(無ければ null)。 */
  pinOf(instanceId: string, siteId: number): PinView | null {
    return this.view()?.pins.find((p) => p.instanceId === instanceId && p.siteId === siteId) ?? null;
  }
}
