// cache.service.ts のサイトごとのダウンロードの足し分(詳細設計 §49.4、機能設計 §49.2〜§49.4)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { SiteVantageBridge } from '../../../src/shared/bridge-api.ts';
import type { CacheKindView, CacheView, PinState, PinView } from '../../../src/shared/cache-api.ts';
import { ok } from '../../../src/shared/result.ts';
import { CacheService, canStartDownload, downloadActions, downloadBadge, downloadSummary, type CacheBridge } from '../../../src/renderer/services/cache.service.ts';
import { NoticeService } from '../../../src/renderer/services/notice.service.ts';

const SIDE0 = { doneBytes: 0, estimateBytes: 0, doneCount: 0, totalCount: 0 };
const KIND: CacheKindView = { limitGb: 10, usedBytes: 0, pinnedUsedBytes: 0, pinnedEstimateBytes: 0, writeFailure: null, indexReset: false };
const pin = (state: PinState, over: Partial<PinView> = {}): PinView => ({
  id: `p-${state}`,
  instanceId: 'i1',
  instanceName: 'kke',
  loggedIn: true,
  offline: false,
  siteId: 7,
  siteName: 'S',
  includePois: true,
  state,
  estimateBytes: { cloud: 150, pano: 50 },
  skipped: 0,
  skippedItems: [],
  hasSkipLog: false,
  checkedAt: null,
  reason: null,
  shortage: null,
  diff: null,
  progress: { doneBytes: 50, doneCount: 0, totalCount: 0, cloud: SIDE0, pano: SIDE0 },
  ...over,
});
const STATES: readonly PinState[] = ['queued', 'estimating', 'fetching', 'checking', 'done', 'diff', 'stopped', 'shortage'];

describe('UT-6130 downloadBadge は PIN の状態ごとに印と割合を返し、PIN が無ければ null', () => {
  it('8 つの状態の印と、取得中だけの割合', () => {
    expect(downloadBadge(undefined)).toBeNull();
    expect(downloadBadge(null)).toBeNull();
    expect(STATES.map((s) => downloadBadge(pin(s))!.icon)).toEqual(['wait', 'spin', 'spin', 'spin', 'done', 'changed', 'warn', 'danger']);
    expect(STATES.map((s) => downloadBadge(pin(s))!.percent)).toEqual([null, null, 25, null, null, null, null, null]);
    expect(downloadBadge(pin('stopped'))!.state).toBe('stopped');
  });
});

describe('UT-6131 downloadActions は状態ごとにメニューの操作を並べる', () => {
  it('無い・進行中・完了・中断の 4 通り', () => {
    expect(downloadActions(undefined)).toEqual(['download']);
    expect(STATES.map((s) => downloadActions(pin(s)))).toEqual([['cancel'], ['cancel'], ['cancel'], ['cancel'], ['refresh', 'unpin'], ['refresh', 'unpin'], ['resume', 'unpin'], ['resume', 'unpin']]);
  });
});

describe('UT-6132 downloadSummary は進行中の 1 件と待機中の数を返し、どちらも無ければ null', () => {
  it('a〜e', () => {
    expect(downloadSummary([pin('done'), pin('stopped')])).toBeNull();
    const fetching = pin('fetching', { id: 'f' });
    expect(downloadSummary([pin('done'), pin('queued', { id: 'q1' }), fetching, pin('queued', { id: 'q2' })])).toEqual({ current: fetching, queued: 2 });
    expect(downloadSummary([pin('queued')])).toEqual({ current: null, queued: 1 });
    const checking = pin('checking');
    expect(downloadSummary([checking])).toEqual({ current: checking, queued: 0 });
    expect(downloadSummary([])).toBeNull();
  });
});

describe('UT-6133 canStartDownload はログイン済みでオンラインのときだけ真で、download は両方の側の上限が 0 でないことも見る', () => {
  it('3 つの操作 × オンライン・オフライン × 上限', () => {
    const limits = [{ cloud: 10, pano: 1 }, { cloud: 0, pano: 1 }, { cloud: 10, pano: 0 }];
    for (const action of ['download', 'refresh', 'resume'] as const) {
      for (const l of limits) {
        expect(canStartDownload({ action, offline: true, limits: l })).toBe(false);
        const expected = action !== 'download' || (l.cloud !== 0 && l.pano !== 0);
        expect(canStartDownload({ action, offline: false, limits: l }), `${action} ${JSON.stringify(l)}`).toBe(expected);
      }
    }
  });
});

describe('UT-6134 CacheService の download・refresh・pinOf は口を呼び、行を引く', () => {
  it('口の引数と Result、pinOf の引き方', async () => {
    const initial: CacheView = { cloud: KIND, pano: KIND, pins: [pin('done')] };
    const bridge = {
      cacheGet: vi.fn<SiteVantageBridge['cacheGet']>(async () => ok(initial)),
      cacheClear: vi.fn<SiteVantageBridge['cacheClear']>(async () => ok(undefined)),
      cachePin: vi.fn<SiteVantageBridge['cachePin']>(async () => ok('id')),
      cacheResume: vi.fn<SiteVantageBridge['cacheResume']>(async () => ok(undefined)),
      cacheCheck: vi.fn<SiteVantageBridge['cacheCheck']>(async () => ok(undefined)),
      cacheCancelPin: vi.fn<SiteVantageBridge['cacheCancelPin']>(async () => ok(undefined)),
      cacheUnpin: vi.fn<SiteVantageBridge['cacheUnpin']>(async () => ok(undefined)),
      cacheUsage: vi.fn<SiteVantageBridge['cacheUsage']>(async () => ok([])),
      cacheDeleteScope: vi.fn<SiteVantageBridge['cacheDeleteScope']>(async () => ok({ deletedBytes: 0, deletedCount: 0, removedPins: 0 })),
      cacheDownload: vi.fn<SiteVantageBridge['cacheDownload']>(async () => ok('new-pin')),
      cacheRefresh: vi.fn<SiteVantageBridge['cacheRefresh']>(async () => ok(undefined)),
      cacheOpenLog: vi.fn<SiteVantageBridge['cacheOpenLog']>(async () => ok(undefined)),
      onCacheChanged: vi.fn<SiteVantageBridge['onCacheChanged']>(() => () => undefined),
    } satisfies CacheBridge;
    const s = new CacheService(bridge, new NoticeService());
    await s.load();
    expect(await s.download('i1', 7)).toEqual(ok('new-pin'));
    expect(bridge.cacheDownload).toHaveBeenCalledWith({ instanceId: 'i1', siteId: 7 });
    expect(await s.refresh('p1')).toEqual(ok(undefined));
    expect(bridge.cacheRefresh).toHaveBeenCalledWith('p1');
    expect(await s.openLog('p1')).toEqual(ok(undefined));
    expect(bridge.cacheOpenLog).toHaveBeenCalledWith('p1');
    expect(s.pinOf('i1', 7)?.id).toBe('p-done');
    expect(s.pinOf('i1', 8)).toBeNull();
    expect(s.pinOf('i2', 7)).toBeNull();
    s.dispose();
  });
});

describe('UT-6155 ログがある PIN の終わった状態のメニューの末尾に「取得できなかった記録を開く」を足し、押すと cache:open-log を呼ぶ', () => {
  it('a. downloadActions、b. site-list.ts の原文と辞書', () => {
    expect(STATES.map((s) => downloadActions(pin(s, { hasSkipLog: true })))).toEqual([['cancel'], ['cancel'], ['cancel'], ['cancel'], ['refresh', 'unpin', 'log'], ['refresh', 'unpin', 'log'], ['resume', 'unpin', 'log'], ['resume', 'unpin', 'log']]);
    expect(downloadActions(pin('done', { hasSkipLog: false }))).toEqual(['refresh', 'unpin']);
    const src = readFileSync(join(process.cwd(), 'src/renderer/app/site-list.ts'), 'utf8');
    expect(src).toContain("case 'log':");
    expect(src).toContain('this.#cache.openLog(pin.id)');
    for (const lang of ['ja', 'en']) {
      const dl = (JSON.parse(readFileSync(join(process.cwd(), `src/renderer/i18n/${lang}.json`), 'utf8')) as { cache: { download: Record<string, unknown> } }).cache.download;
      expect(typeof dl['log'], lang).toBe('string');
    }
  });
});
