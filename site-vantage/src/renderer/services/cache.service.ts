// キャッシュと PIN の写しの signal と操作の呼び出し(詳細設計 §8.1、機能設計 §7.10・§7.11)。判断はメインが持ち、ここは写しと並べ替えと知らせだけ。
import { computed, signal } from '@angular/core';
import type { SiteVantageBridge } from '../../shared/bridge-api.ts';
import { CACHE_KINDS, GB_BYTES, type CacheKind, type CacheView, type PinState, type PinView, type WriteFailure } from '../../shared/cache-api.ts';
import type { Result } from '../../shared/result.ts';
import { APP_TARGET_PREFIX, type NoticeService } from './notice.service.ts';

export type CacheBridge = Pick<SiteVantageBridge, 'cacheGet' | 'cacheClear' | 'cachePin' | 'cacheResume' | 'cacheCheck' | 'cacheCancelPin' | 'cacheUnpin' | 'onCacheChanged'>;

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

export class CacheService {
  readonly #bridge: CacheBridge;
  readonly #notices: NoticeService;
  readonly view = signal<CacheView | null>(null);
  /** 並べ替えた PIN の行(サイト単位で 1 行)。 */
  readonly pins = computed<readonly PinView[]>(() => sortPins(this.view()?.pins ?? []));
  #off: (() => void) | null = null;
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
  }

  dispose(): void {
    this.#off?.();
    this.#off = null;
  }

  /** メインの値を写し、書き込みの失敗と索引の作り直しを上端の帯へ知らせる(変わった時点で 1 回)。 */
  apply(view: CacheView): void {
    this.view.set(view);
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
}
