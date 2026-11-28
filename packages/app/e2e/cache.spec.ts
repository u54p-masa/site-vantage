// キャッシュと PIN の見本(機能設計 §7・詳細設計 §8)。偽 IVION で流す。ケース全部の実装と結果の記録は試験実行者の担当。
import { expect, test } from '@playwright/test';
import { FakeIvion } from './fake-ivion/server.ts';
import { type AppHandle, launchApp } from './support/app.ts';
import { openCache } from './support/display.ts';

let fake: FakeIvion;
let app: AppHandle | null = null;

test.beforeEach(async () => {
  fake = await FakeIvion.start();
});

test.afterEach(async () => {
  await app?.cleanup();
  app = null;
  await fake.stop();
});

/** 試験の口 cacheStats(詳細設計 §8.4.3)。 */
async function cacheStats(a: AppHandle): Promise<{ cloud: { hits: number; fetches: number; writes: number; usedBytes: number }; pano: { usedBytes: number } }> {
  return a.app.evaluate(() => (globalThis as unknown as { __siteVantageTest: { cacheStats(): never } }).__siteVantageTest.cacheStats());
}

/** Alpha 現場を開いて描き終え、サイトを PIN し(POI は必ず含める。機能設計 §49.6)、完了まで待つ。戻りは描いた点数。 */
async function pinAlpha(a: AppHandle): Promise<number> {
  await a.loginWithMandate(fake, fake.F1, 'inst1');
  await a.openSite('Alpha 現場');
  await a.waitSettled();
  // キャッシュは左ツールバーの節(2026-11-07 に右パネルから移した)。
  await openCache(a.page);
  const drawn = await a.drawnPoints();
  await a.testId('cache-pin').click();
  await expect(a.testId('pin-row')).toHaveCount(1);
  await expect(a.testId('pin-row')).toHaveAttribute('data-pin-state', 'done');
  return drawn;
}

test('キャッシュ(見本) サイトを PIN すると、2 回目の表示は octree.bin を通信せずに描く', async () => {
  app = await launchApp({ caseId: 'cache-pin-second-view' });
  const drawn = await pinAlpha(app);

  // PIN は .nvr・2D マップ・site_model・POI も取る(詳細設計 §8.6.2)。
  expect(fake.records.some((r) => r.file?.startsWith('pano/') === true && r.status === 206)).toBe(true);
  expect(fake.records.some((r) => r.file?.startsWith('maps/') === true && r.status === 206)).toBe(true);
  expect(fake.records.some((r) => r.subPath.endsWith('/site_model') && r.status === 200)).toBe(true);
  expect(fake.records.some((r) => r.subPath.endsWith('/poi_types') && r.status === 200)).toBe(true);
  const stats = await cacheStats(app);
  expect(stats.cloud.usedBytes).toBeGreaterThan(0);
  expect(stats.pano.usedBytes).toBeGreaterThan(0);

  // 別のサイトへ移ってから開き直す。
  await app.openSite('Beta 倉庫');
  await app.waitSettled();
  const before = fake.records.length;
  const hitsBefore = (await cacheStats(app)).cloud.hits;
  await app.openSite('Alpha 現場');
  await app.waitSettled();
  expect(await app.drawnPoints()).toBe(drawn);
  const after = fake.records.slice(before);
  // 版と権限は開くたびに IVION で確かめ(metadata・根の塊・probe)、ノードは記録から返す。
  expect(after.some((r) => r.file === 'metadata.json')).toBe(true);
  expect(after.filter((r) => r.file === 'octree.bin' && r.method === 'GET')).toEqual([]);
  expect((await cacheStats(app)).cloud.hits).toBeGreaterThan(hitsBefore);
  expect(await app.findLeaks(fake.secrets())).toEqual([]);
});

test('キャッシュ(見本) 接続できなくなると PIN したサイトだけが一覧に出て、キャッシュから開いて描く', async () => {
  app = await launchApp({ caseId: 'cache-pin-offline' });
  const drawn = await pinAlpha(app);
  await app.openSite('Beta 倉庫');
  await app.waitSettled();

  fake.setUnreachable('iv', true);
  fake.setCdnUnreachable(true);
  await app.testId('sites-reload').click();
  await expect(app.testId('offline-badge')).toBeVisible();
  await expect(app.testId('sites-offline')).toBeVisible();
  await expect(app.testId('site-row')).toHaveText(['Alpha 現場']);

  const before = fake.records.length;
  await app.openSite('Alpha 現場');
  await app.waitSettled();
  expect(await app.drawnPoints()).toBe(drawn);
  await expect(app.testId('view-failed')).toHaveCount(0);
  // キャッシュから開くときは IVION と CDN へ届く要求を出さない(試しの要求は切られて記録だけ残る)。
  expect(fake.records.slice(before).filter((r) => !r.dropped)).toEqual([]);

  // 戻ると印が消え、PIN していないサイトも一覧に出る。
  fake.setUnreachable('iv', false);
  fake.setCdnUnreachable(false);
  await app.testId('offline-retry').click();
  await expect(app.testId('offline-badge')).toHaveCount(0);
  await expect(app.testId('site-row')).toHaveCount(8);
  expect(await app.findLeaks(fake.secrets())).toEqual([]);
});
