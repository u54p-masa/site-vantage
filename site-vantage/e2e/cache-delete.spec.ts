// キャッシュのインスタンス単位・サイト単位の削除の見本(機能設計 §35・詳細設計 §35、FT-2300〜FT-2302)。偽 IVION で流す。
import { expect, test } from '@playwright/test';
import { FakeIvion } from './fake-ivion/server.ts';
import { type AppHandle, launchApp } from './support/app.ts';
import { openCache, openLeft } from './support/display.ts';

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
async function usedBytes(a: AppHandle): Promise<{ cloud: number; pano: number }> {
  const s = await a.app.evaluate(() => (globalThis as unknown as { __siteVantageTest: { cacheStats(): { cloud: { usedBytes: number }; pano: { usedBytes: number } } } }).__siteVantageTest.cacheStats());
  return { cloud: s.cloud.usedBytes, pano: s.pano.usedBytes };
}

const siteItem = (a: AppHandle, name: string) => a.page.locator('[data-testid=site-list] li').filter({ has: a.page.getByTestId('site-row').filter({ hasText: name }) });

test('FT-2300 サイトの行の右クリックから開いているサイトのキャッシュを消すと、そのサイトの大きさだけが消え、表示は続く', async () => {
  app = await launchApp({ caseId: 'FT-2300' });
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  await app.openSite('Beta 倉庫');
  await app.waitSettled();
  await app.openSite('Alpha 現場');
  await app.waitSettled();
  const drawn = await app.drawnPoints();
  const alpha = siteItem(app, 'Alpha 現場');
  const beta = siteItem(app, 'Beta 倉庫');
  await expect(alpha.getByTestId('site-cache-size')).toBeVisible();
  await expect(beta.getByTestId('site-cache-size')).toBeVisible();
  const betaSize = await beta.getByTestId('site-cache-size').innerText();
  await expect(app.testId('instance-cache-size')).toBeVisible();

  // 右クリックで行のメニュー → キャッシュを削除 → 確認。キャンセルでは何も消えない。
  await alpha.click({ button: 'right' });
  await alpha.getByTestId('site-cache-delete').click();
  await expect(app.testId('cache-delete-dialog')).toBeVisible();
  await expect(app.testId('cache-delete-target')).toContainText('Alpha 現場');
  await expect(app.testId('cache-delete-size')).toBeVisible();
  await expect(app.testId('cache-delete-pins')).toHaveCount(0);
  const before = await usedBytes(app);
  await app.testId('cache-delete-cancel').click();
  await expect(app.testId('cache-delete-dialog')).toHaveCount(0);
  expect(await usedBytes(app)).toEqual(before);

  // 「⋮」から開き直して消す。
  await alpha.hover();
  await alpha.getByTestId('site-menu').click();
  await alpha.getByTestId('site-cache-delete').click();
  await app.testId('cache-delete-confirm').click();
  await expect(app.testId('cache-delete-done')).toBeVisible();
  await app.shot('done');
  await app.testId('cache-delete-close').click();
  await expect(alpha.getByTestId('site-cache-size')).toHaveCount(0);
  await expect(beta.getByTestId('site-cache-size')).toHaveText(betaSize);
  expect((await usedBytes(app)).cloud).toBeLessThan(before.cloud);

  // 開いたままで描き続け、開き直すとネットから読んで描く。
  expect(await app.drawnPoints()).toBe(drawn);
  const mark = fake.records.length;
  await app.openSite('Beta 倉庫');
  await app.waitSettled();
  await app.openSite('Alpha 現場');
  await app.waitSettled();
  expect(await app.drawnPoints()).toBe(drawn);
  expect(fake.records.slice(mark).some((r) => r.file === 'octree.bin' && r.method === 'GET')).toBe(true);
});

test('FT-2301 インスタンスの行のメニューから消すと、既定では PIN が残り、PIN を残すを外すと PIN の行も消える', async () => {
  app = await launchApp({ caseId: 'FT-2301' });
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  await app.openSite('Alpha 現場');
  await app.waitSettled();
  // キャッシュは左ツールバーの節(2026-11-07 に右パネルから移した)。
  await openCache(app.page);
  await app.testId('cache-pin').click();
  await expect(app.testId('pin-row')).toHaveAttribute('data-pin-state', 'done');
  await app.openSite('Beta 倉庫');
  await app.waitSettled();
  const pinned = await usedBytes(app);

  await app.testId('instance-menu').click();
  // メニューが節のスクロール枠に切られずに見える(§35.3。インスタンスが 1 つだけのとき行の下に出たメニューが枠の外へ出ていた)。
  expect(await app.testId('instance-cache-delete').evaluate((el) => {
    const r = el.getBoundingClientRect();
    return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === el;
  })).toBe(true);
  await app.testId('instance-cache-delete').click();
  await expect(app.testId('cache-delete-target')).toBeVisible();
  await expect(app.testId('cache-delete-pins')).toBeVisible();
  await expect(app.testId('cache-delete-keep-pins')).toBeChecked();
  await app.shot('confirm');
  await app.testId('cache-delete-confirm').click();
  await expect(app.testId('cache-delete-done')).toBeVisible();
  await app.testId('cache-delete-close').click();
  // PIN の行はキャッシュの節、サイトの大きさは接続先とサイトの節にあるので、節を替えて見る。
  await openCache(app.page);
  await expect(app.testId('pin-row')).toHaveCount(1);
  await expect(app.testId('pin-row')).toHaveAttribute('data-pin-state', 'done');
  await openLeft(app.page, 'site');
  // Beta 倉庫(PIN していない)の大きさは消え、Alpha 現場(PIN)は残る。
  await expect(siteItem(app, 'Beta 倉庫').getByTestId('site-cache-size')).toHaveCount(0);
  await expect(siteItem(app, 'Alpha 現場').getByTestId('site-cache-size')).toBeVisible();
  const kept = await usedBytes(app);
  expect(kept.cloud).toBeGreaterThan(0);
  expect(kept.cloud).toBeLessThanOrEqual(pinned.cloud);

  // PIN を残すを外して消すと、PIN の行も記録も消える。
  await app.page.getByTestId('instance-row').click({ button: 'right' });
  await app.testId('instance-cache-delete').click();
  await app.testId('cache-delete-keep-pins').uncheck();
  await app.testId('cache-delete-confirm').click();
  await expect(app.testId('cache-delete-done')).toBeVisible();
  await app.testId('cache-delete-close').click();
  await expect(app.testId('instance-cache-size')).toHaveCount(0);
  await openCache(app.page);
  await expect(app.testId('pin-row')).toHaveCount(0);
  const after = await usedBytes(app);
  // 開いている Beta 倉庫の表示はその後も普段どおりキャッシュへ書くので、0 か Beta の分だけ。
  expect(after.pano).toBe(0);
  expect(after.cloud).toBeLessThan(kept.cloud + 1);
});

test('FT-2302 左パネルのキャッシュの節の「インスタンス・サイトごと」から開いているサイトのキャッシュを消せる', async () => {
  app = await launchApp({ caseId: 'FT-2302' });
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  await app.openSite('Alpha 現場');
  await app.waitSettled();
  await openCache(app.page);
  await expect(app.testId('cache-scope')).toBeVisible();
  await expect(app.testId('cache-scope-instance-size')).not.toHaveText('—');
  await expect(app.testId('cache-scope-site-size')).not.toHaveText('—');
  await app.shot('scope');
  await app.testId('cache-scope-site-delete').click();
  await expect(app.testId('cache-delete-target')).toContainText('Alpha 現場');
  await app.testId('cache-delete-confirm').click();
  await expect(app.testId('cache-delete-done')).toBeVisible();
  await app.testId('cache-delete-close').click();
  await expect(app.testId('cache-scope-site-size')).toHaveText('—');
  await expect(app.testId('cache-scope-site-delete')).toBeDisabled();
});

