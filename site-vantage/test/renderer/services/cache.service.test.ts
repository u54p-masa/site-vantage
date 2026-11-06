// cache.service.ts と右パネルのキャッシュの節の操作の表(詳細設計 §8.1、機能設計 §7.10・§7.11)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { SiteVantageBridge } from '../../../src/shared/bridge-api.ts';
import type { CacheKindView, CacheView, PinView } from '../../../src/shared/cache-api.ts';
import { err, ok } from '../../../src/shared/result.ts';
import { CacheService, cacheIndexTarget, cacheWriteTarget, donePercent, formatGb, sortPins, type CacheBridge } from '../../../src/renderer/services/cache.service.ts';
import { NoticeService } from '../../../src/renderer/services/notice.service.ts';

const SIDE0 = { doneBytes: 0, estimateBytes: 0, doneCount: 0, totalCount: 0 };

const KIND: CacheKindView = { limitGb: 10, usedBytes: 0, pinnedUsedBytes: 0, pinnedEstimateBytes: 0, writeFailure: null, indexReset: false };
const pin = (over: Partial<PinView> = {}): PinView => ({
  id: '00000000-0000-4000-8000-000000000001',
  instanceId: 'a',
  instanceName: 'kke',
  loggedIn: true,
  offline: false,
  siteId: 1,
  siteName: 'S',
  includePois: false,
  state: 'done',
  estimateBytes: { cloud: 60, pano: 40 },
  skipped: 0,
  skippedItems: [],
  hasSkipLog: false,
  checkedAt: null,
  reason: null,
  shortage: null,
  diff: null,
  progress: { doneBytes: 0, doneCount: 0, totalCount: 0, cloud: SIDE0, pano: SIDE0 },
  ...over,
});
const view = (over: Partial<CacheView> = {}): CacheView => ({ cloud: KIND, pano: { ...KIND, limitGb: 1 }, pins: [], ...over });

function harness(initial: CacheView = view()) {
  let fire: ((v: CacheView) => void) | null = null;
  const off = vi.fn();
  const bridge = {
    cacheGet: vi.fn<SiteVantageBridge['cacheGet']>(async () => ok(initial)),
    cacheClear: vi.fn<SiteVantageBridge['cacheClear']>(async () => ok(undefined)),
    cachePin: vi.fn<SiteVantageBridge['cachePin']>(async () => ok('id')),
    cacheResume: vi.fn<SiteVantageBridge['cacheResume']>(async () => ok(undefined)),
    cacheCheck: vi.fn<SiteVantageBridge['cacheCheck']>(async () => err('forbidden')),
    cacheCancelPin: vi.fn<SiteVantageBridge['cacheCancelPin']>(async () => ok(undefined)),
    cacheUnpin: vi.fn<SiteVantageBridge['cacheUnpin']>(async () => ok(undefined)),
    cacheUsage: vi.fn<SiteVantageBridge['cacheUsage']>(async () => ok([])),
    cacheDeleteScope: vi.fn<SiteVantageBridge['cacheDeleteScope']>(async () => ok({ deletedBytes: 0, deletedCount: 0, removedPins: 0 })),
    cacheDownload: vi.fn<SiteVantageBridge['cacheDownload']>(async () => ok('id')),
    cacheRefresh: vi.fn<SiteVantageBridge['cacheRefresh']>(async () => ok(undefined)),
    cacheOpenLog: vi.fn<SiteVantageBridge['cacheOpenLog']>(async () => ok(undefined)),
    onCacheChanged: vi.fn<SiteVantageBridge['onCacheChanged']>((l) => {
      fire = l;
      return off;
    }),
  } satisfies CacheBridge;
  const notices = new NoticeService();
  const s = new CacheService(bridge, notices);
  return { s, bridge, notices, off, fire: (v: CacheView) => fire!(v) };
}

describe('UT-560 cache.service は CacheView の写しを持ち、操作は種類と ID だけを渡す', () => {
  it('購読してから cache:get を読み、変化の知らせで写しを置き換え、解除できる', async () => {
    const h = harness(view({ pins: [pin()] }));
    await h.s.load();
    expect(h.bridge.onCacheChanged.mock.invocationCallOrder[0]!).toBeLessThan(h.bridge.cacheGet.mock.invocationCallOrder[0]!);
    expect(h.s.view()?.pins).toHaveLength(1);
    expect(h.s.pins()).toHaveLength(1);
    h.fire(view({ pins: [] }));
    expect(h.s.view()?.pins).toEqual([]);
    expect(h.s.pins()).toHaveLength(0);
    h.fire(view({ pins: [pin({ id: 'x', siteName: 'B' }), pin({ id: 'y', siteName: 'A' })] }));
    expect(h.s.pins().map((p) => p.id)).toEqual(['y', 'x']);
    await h.s.load();
    expect(h.bridge.onCacheChanged).toHaveBeenCalledTimes(1);
    h.s.dispose();
    expect(h.off).toHaveBeenCalled();
  });

  it('cache:get の失敗では写しを null のままにする', async () => {
    const h = harness();
    h.bridge.cacheGet.mockResolvedValueOnce(err('invalid'));
    await h.s.load();
    expect(h.s.view()).toBeNull();
  });

  it('操作は対応する口へ ID・種類・取り回し番号だけを渡し、結果をそのまま返す', async () => {
    const h = harness();
    await h.s.clear('pano');
    expect(await h.s.pin(3, true)).toEqual(ok('id'));
    await h.s.resume('p1');
    expect(await h.s.check('p1')).toEqual(err('forbidden'));
    await h.s.cancel('p1');
    await h.s.unpin('p1');
    expect(h.bridge.cacheClear).toHaveBeenCalledWith('pano');
    expect(h.bridge.cachePin).toHaveBeenCalledWith(3, true);
    for (const fn of [h.bridge.cacheResume, h.bridge.cacheCheck, h.bridge.cacheCancelPin, h.bridge.cacheUnpin]) expect(fn).toHaveBeenCalledWith('p1');
  });
});

describe('UT-566 書き込みの失敗と索引の初期化を上端の帯で種類ごとに 1 件だけ知らせる', () => {
  it('点群の diskFull を 3 回、パノラマ写真の indexReset を 2 回送ると知らせは 2 件で、文言のキーにパスが無い', async () => {
    const h = harness();
    await h.s.load();
    for (let i = 0; i < 3; i++) h.fire(view({ cloud: { ...KIND, writeFailure: 'diskFull' } }));
    for (let i = 0; i < 2; i++) h.fire(view({ cloud: { ...KIND, writeFailure: 'diskFull' }, pano: { ...KIND, indexReset: true } }));
    expect(h.notices.appNotices()).toEqual([
      { target: cacheWriteTarget('cloud'), kind: 'cacheDiskFull.cloud', count: 1 },
      { target: cacheIndexTarget('pano'), kind: 'cacheIndexReset.pano', count: 1 },
    ]);
    const ja = JSON.parse(readFileSync(join(process.cwd(), 'src/renderer/i18n/ja.json'), 'utf8')) as { notice: Record<string, Record<string, string>> };
    for (const text of [ja.notice['cacheDiskFull']!['cloud']!, ja.notice['cacheIndexReset']!['pano']!]) expect(text).not.toMatch(/[\\/]|userData|index\.json/);
  });


  it('書き込みの失敗は種類ごとに変わった時点で 1 つ出し、戻れば消す', async () => {
    const h = harness();
    await h.s.load();
    h.fire(view({ cloud: { ...KIND, writeFailure: 'diskFull' } }));
    h.fire(view({ cloud: { ...KIND, writeFailure: 'diskFull' } }));
    expect(h.notices.appNotices()).toEqual([{ target: cacheWriteTarget('cloud'), kind: 'cacheDiskFull.cloud', count: 1 }]);
    // 閉じた後、同じ失敗の知らせが続いても出し直さない。
    h.notices.clear(cacheWriteTarget('cloud'));
    h.fire(view({ cloud: { ...KIND, writeFailure: 'diskFull' } }));
    expect(h.notices.appNotices()).toEqual([]);
    h.fire(view({ cloud: { ...KIND, writeFailure: 'diskError' }, pano: { ...KIND, writeFailure: 'diskFull' } }));
    expect(h.notices.appNotices().map((n) => n.kind).sort()).toEqual(['cacheDiskError.cloud', 'cacheDiskFull.pano']);
    h.fire(view());
    expect(h.notices.appNotices()).toEqual([]);
  });

  it('索引の作り直しは種類ごとに 1 回だけ知らせる', async () => {
    const h = harness(view({ pano: { ...KIND, indexReset: true } }));
    await h.s.load();
    h.fire(view({ pano: { ...KIND, indexReset: true } }));
    expect(h.notices.appNotices()).toEqual([{ target: cacheIndexTarget('pano'), kind: 'cacheIndexReset.pano', count: 1 }]);
  });
});

describe('cache.service の行の並べ替えと表示の値', () => {
  it('進行中を先に、その他をサイト名の昇順に並べる', () => {
    const rows = [pin({ id: '1', siteName: 'B' }), pin({ id: '2', siteName: 'C', state: 'fetching' }), pin({ id: '3', siteName: 'A', state: 'stopped' }), pin({ id: '4', siteName: 'A', state: 'checking' })];
    expect(sortPins(rows).map((p) => p.id)).toEqual(['4', '2', '3', '1']);
  });

  it('GB は 10^9 バイトで小数 2 桁、割合は見積もりに対する済んだバイト', () => {
    expect(formatGb(1_420_000_000)).toBe('1.42');
    expect(formatGb(0)).toBe('0.00');
    expect(donePercent({ estimateBytes: { cloud: 150, pano: 50 }, progress: { doneBytes: 90, doneCount: 0, totalCount: 0, cloud: SIDE0, pano: SIDE0 } })).toBe(45);
    expect(donePercent({ estimateBytes: { cloud: 0, pano: 0 }, progress: { doneBytes: 9, doneCount: 0, totalCount: 0, cloud: SIDE0, pano: SIDE0 } })).toBe(0);
    expect(donePercent({ estimateBytes: { cloud: 10, pano: 0 }, progress: { doneBytes: 20, doneCount: 0, totalCount: 0, cloud: SIDE0, pano: SIDE0 } })).toBe(100);
  });
});
