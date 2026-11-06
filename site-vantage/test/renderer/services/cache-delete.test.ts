// cache.service.ts のインスタンス単位・サイト単位の削除の写しと純関数(詳細設計 §35.4)。
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SiteVantageBridge } from '../../../src/shared/bridge-api.ts';
import type { CacheKindView, CacheSiteUsage, CacheView } from '../../../src/shared/cache-api.ts';
import { ok } from '../../../src/shared/result.ts';
import { CACHE_USAGE_INTERVAL_MS, CacheService, closesOfflineSite, deleteSummary, formatCacheSize, type CacheBridge } from '../../../src/renderer/services/cache.service.ts';
import { NoticeService } from '../../../src/renderer/services/notice.service.ts';

afterEach(() => vi.useRealTimers());

const KIND: CacheKindView = { limitGb: 10, usedBytes: 0, pinnedUsedBytes: 0, pinnedEstimateBytes: 0, writeFailure: null, indexReset: false };
const VIEW: CacheView = { cloud: KIND, pano: KIND, pins: [] };
const USAGE: CacheSiteUsage[] = [
  { instanceId: 'a', siteId: 1, usedBytes: 3_000_000_000, pinnedBytes: 1_000_000_000 },
  { instanceId: 'a', siteId: 2, usedBytes: 500_000, pinnedBytes: 0 },
  { instanceId: 'b', siteId: 1, usedBytes: 7, pinnedBytes: 7 },
];

describe('UT-4540 formatCacheSize は 0 を出さず、MB と GB で出す', () => {
  it('境目', () => {
    expect([0, -1, Number.NaN].map(formatCacheSize)).toEqual([null, null, null]);
    expect(formatCacheSize(1)).toBe('<1 MB');
    expect(formatCacheSize(999_999)).toBe('<1 MB');
    expect(formatCacheSize(1_000_000)).toBe('1 MB');
    expect(formatCacheSize(999_999_999)).toBe('999 MB');
    expect(formatCacheSize(1_000_000_000)).toBe('1.00 GB');
    expect(formatCacheSize(3_456_000_000)).toBe('3.46 GB');
  });
});

describe('UT-4541 deleteSummary と closesOfflineSite', () => {
  const pins = [{ instanceId: 'a', siteId: 1 }, { instanceId: 'b', siteId: 1 }];
  it('消える大きさは PIN を残すなら PIN していない分、PIN の件数と大きさは対象のもの', () => {
    expect(deleteSummary(USAGE, pins, { instanceId: 'a', siteId: null }, true)).toEqual({ deleteBytes: 2_000_500_000, pinCount: 1, pinBytes: 1_000_000_000 });
    expect(deleteSummary(USAGE, pins, { instanceId: 'a', siteId: null }, false)).toEqual({ deleteBytes: 3_000_500_000, pinCount: 1, pinBytes: 1_000_000_000 });
    expect(deleteSummary(USAGE, pins, { instanceId: 'a', siteId: 2 }, true)).toEqual({ deleteBytes: 500_000, pinCount: 0, pinBytes: 0 });
    expect(deleteSummary([], [], { instanceId: 'z', siteId: null }, true)).toEqual({ deleteBytes: 0, pinCount: 0, pinBytes: 0 });
  });
  it('閉じるのは PIN を消し、オフラインで開いている PIN のサイトが対象に入るときだけ', () => {
    const offlineOpen = { instanceId: 'a', siteId: 1 };
    const base = { offlineOpen, pins };
    expect(closesOfflineSite({ ...base, scope: { instanceId: 'a', siteId: null }, keepPins: false })).toBe(true);
    expect(closesOfflineSite({ ...base, scope: { instanceId: 'a', siteId: 1 }, keepPins: false })).toBe(true);
    expect(closesOfflineSite({ ...base, scope: { instanceId: 'a', siteId: 1 }, keepPins: true })).toBe(false);
    expect(closesOfflineSite({ ...base, scope: { instanceId: 'a', siteId: 2 }, keepPins: false })).toBe(false);
    expect(closesOfflineSite({ ...base, scope: { instanceId: 'b', siteId: null }, keepPins: false })).toBe(false);
    expect(closesOfflineSite({ offlineOpen: null, pins, scope: { instanceId: 'a', siteId: null }, keepPins: false })).toBe(false);
    expect(closesOfflineSite({ offlineOpen, pins: [], scope: { instanceId: 'a', siteId: null }, keepPins: false })).toBe(false);
  });
});

function harness() {
  let fire: ((v: CacheView) => void) | null = null;
  const bridge = {
    cacheGet: vi.fn<SiteVantageBridge['cacheGet']>(async () => ok(VIEW)),
    cacheClear: vi.fn<SiteVantageBridge['cacheClear']>(async () => ok(undefined)),
    cachePin: vi.fn<SiteVantageBridge['cachePin']>(async () => ok('id')),
    cacheResume: vi.fn<SiteVantageBridge['cacheResume']>(async () => ok(undefined)),
    cacheCheck: vi.fn<SiteVantageBridge['cacheCheck']>(async () => ok(undefined)),
    cacheCancelPin: vi.fn<SiteVantageBridge['cacheCancelPin']>(async () => ok(undefined)),
    cacheUnpin: vi.fn<SiteVantageBridge['cacheUnpin']>(async () => ok(undefined)),
    cacheUsage: vi.fn<SiteVantageBridge['cacheUsage']>(async () => ok(USAGE)),
    cacheDeleteScope: vi.fn<SiteVantageBridge['cacheDeleteScope']>(async () => ok({ deletedBytes: 5, deletedCount: 1, removedPins: 0 })),
    cacheDownload: vi.fn<SiteVantageBridge['cacheDownload']>(async () => ok('id')),
    cacheRefresh: vi.fn<SiteVantageBridge['cacheRefresh']>(async () => ok(undefined)),
    cacheOpenLog: vi.fn<SiteVantageBridge['cacheOpenLog']>(async () => ok(undefined)),
    onCacheChanged: vi.fn<SiteVantageBridge['onCacheChanged']>((l) => {
      fire = l;
      return () => undefined;
    }),
  } satisfies CacheBridge;
  return { s: new CacheService(bridge, new NoticeService()), bridge, fire: (v: CacheView) => fire!(v) };
}

describe('UT-4542 CacheService は大きさを読み、cache:changed を受けると 1 秒に 1 回まで読み直す', () => {
  it('load で読み、続けて来た知らせは間隔の終わりに 1 回だけ読み直す。sizeOf は対象の和', async () => {
    vi.useFakeTimers();
    const h = harness();
    await h.s.load();
    await vi.advanceTimersByTimeAsync(CACHE_USAGE_INTERVAL_MS);
    const base = h.bridge.cacheUsage.mock.calls.length;
    expect(h.s.sizeOf({ instanceId: 'a', siteId: null })).toBe(3_000_500_000);
    expect(h.s.sizeOf({ instanceId: 'b', siteId: 1 })).toBe(7);
    h.fire(VIEW);
    h.fire(VIEW);
    h.fire(VIEW);
    expect(h.bridge.cacheUsage.mock.calls.length).toBe(base + 1);
    await vi.advanceTimersByTimeAsync(CACHE_USAGE_INTERVAL_MS);
    expect(h.bridge.cacheUsage.mock.calls.length).toBe(base + 2);
    await vi.advanceTimersByTimeAsync(CACHE_USAGE_INTERVAL_MS * 3);
    expect(h.bridge.cacheUsage.mock.calls.length).toBe(base + 2);
    h.s.dispose();
  });
  it('deleteScope は引数をそのまま渡し、終わったら大きさを読み直す', async () => {
    const h = harness();
    const before = h.bridge.cacheUsage.mock.calls.length;
    const r = await h.s.deleteScope({ instanceId: 'a', siteId: 2, keepPins: true });
    expect(r).toEqual(ok({ deletedBytes: 5, deletedCount: 1, removedPins: 0 }));
    expect(h.bridge.cacheDeleteScope).toHaveBeenCalledWith({ instanceId: 'a', siteId: 2, keepPins: true });
    expect(h.bridge.cacheUsage.mock.calls.length).toBe(before + 1);
  });
});
