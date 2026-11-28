// 足場の見本。機能試験のケースの一部を偽 IVION で流す。ケース全部の実装と結果の記録は試験実行者の担当。
import { expect, test } from '@playwright/test';
import { FakeIvion } from './fake-ivion/server.ts';
import { type AppHandle, launchApp } from './support/app.ts';
import { GREEN, RED, colorPixels } from './support/pixels.ts';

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

test('FT-25(抜粋) ブラウザの承認でログインし、サイトの一覧が出る', async () => {
  app = await launchApp({ caseId: 'FT-25' });
  const exchange = fake.inject({ path: '/api/auth/mandate/exchange', action: { type: 'hold' } });
  await app.addInstance(fake.F1, 'inst1');
  await app.selectInstance('inst1');
  await expect(app.testId('login-start')).toBeVisible();
  await expect(app.page.locator('input[type=password]')).toHaveCount(0);

  await app.testId('login-start').click();
  await app.testId('login-waiting').waitFor();
  await expect(app.testId('login-remaining')).toBeVisible();
  let opened: string[] = [];
  await expect.poll(async () => (opened = await app!.takeOpenedUrls()).length).toBe(1);
  expect(opened[0]).toMatch(new RegExp(`^${fake.F1}/\\?mandate=[^&]+&supplicant=SiteVantage$`));

  await app.testId('login-reopen').click();
  let reopened: string[] = [];
  await expect.poll(async () => (reopened = await app!.takeOpenedUrls()).length).toBe(1);
  expect(reopened[0]).toBe(opened[0]);
  expect(fake.records.filter((r) => r.subPath === '/api/auth/mandate/request')).toHaveLength(1);

  fake.authorize(opened[0]!);
  await exchange.waitHeld();
  await app.testId('login-progress').waitFor();
  exchange.release();

  await app.testId('site-row').first().waitFor();
  await expect(app.testId('site-row')).toHaveText(['Alpha 現場', 'Beta 倉庫', 'Deep 棟', 'Large 敷地', 'Near 基準', 'Proxy 棟', 'Visibility 棟', '遠方 Far']);
  await expect(app.testId('user-menu')).toContainText('user01');

  for (const path of ['/api/auth/mandate/request', '/api/auth/mandate/validate', '/api/auth/mandate/exchange']) {
    const records = fake.records.filter((r) => r.subPath === path);
    expect(records.length, path).toBeGreaterThan(0);
    expect(records.every((r) => !r.hasAuthorization), path).toBe(true);
  }
  expect(fake.records.filter((r) => r.subPath === '/api/sites').every((r) => r.hasAuthorization && r.status === 200)).toBe(true);
  expect(await app.findLeaks(fake.secrets())).toEqual([]);
});

test('FT-52(抜粋) サイトの点群を範囲の取得で読み、元の色で描く', async () => {
  app = await launchApp({ caseId: 'FT-52' });
  // dataset:open の probe(HEAD)ではなく、ノードの取得(GET)を遅らせる。
  fake.inject({ dataset: 'D1', file: 'octree.bin', method: 'GET', count: 1, delayMs: 3_000, action: { type: 'pass' } });
  await app.loginWithMandate(fake, fake.F1, 'inst1');

  await app.openSite('Alpha 現場');
  await app.testId('view-loading').waitFor();
  await expect(app.testId('view-loading')).toContainText(/\d/);
  await app.waitSettled();

  await expect(app.testId('view-loading')).toHaveCount(0);
  expect(await app.drawnPoints()).toBe(18_000);
  await expect(app.testId('view-drawn')).toContainText('8,000,000');
  console.log(`renderer: ${await app.webglRenderer()}`);

  const { image, exclude } = await app.canvasShot();
  expect(colorPixels(image, RED, exclude).count).toBeGreaterThan(0);
  expect(colorPixels(image, GREEN, exclude).count).toBeGreaterThan(0);
  await app.shot('settled');

  const cloud = fake.records.filter((r) => r.subPath.startsWith('/_cdn/'));
  const files = cloud.filter((r) => r.file === 'hierarchy.bin' || r.file === 'octree.bin');
  // 本文の取得は範囲の 206 だけ。版のための probe(詳細設計 §8.2.3)は本文の無い HEAD。
  const binaries = files.filter((r) => r.method === 'GET');
  expect(binaries.length).toBeGreaterThan(0);
  expect(binaries.every((r) => r.range !== null && r.status === 206)).toBe(true);
  const probes = files.filter((r) => r.method === 'HEAD');
  expect(probes.length).toBeGreaterThan(0);
  expect(probes.every((r) => r.status === 200 && r.bytesSent === 0)).toBe(true);
  expect(files.length).toBe(binaries.length + probes.length);
  expect(cloud.every((r) => !r.hasAuthorization && r.url.includes('sig='))).toBe(true);
  expect(await app.blocked()).toBe(0);
  expect(await app.findLeaks(fake.secrets())).toEqual([]);
});

test('FT-76(抜粋) Range に 200 全体を返すノードは受信を切り、再試行せず、他の点を描く', async () => {
  app = await launchApp({ caseId: 'FT-76' });
  const apparentBytes = 2 ** 30;
  fake.inject({ dataset: 'D1', file: 'octree.bin', node: 'r0', action: { type: 'full200', apparentBytes } });
  await app.loginWithMandate(fake, fake.F1, 'inst1');

  await app.openSite('Alpha 現場');
  await app.testId('view-failed').waitFor();
  await expect(app.testId('view-failed')).toContainText('1');
  await app.waitSettled();

  const hit = fake.records.filter((r) => r.dataset === 'D1' && r.node === 'r0');
  expect(hit).toHaveLength(1);
  expect(hit[0]!.status).toBe(200);
  await expect.poll(() => hit[0]!.aborted).toBe(true);
  expect(hit[0]!.bytesSent).toBeLessThan(apparentBytes);

  const { image, exclude } = await app.canvasShot();
  expect(colorPixels(image, RED, exclude).count).toBeGreaterThan(0);
  expect(colorPixels(image, GREEN, exclude).count).toBeGreaterThan(0);
  expect(await app.drawnPoints()).toBe(17_000);
});

test('UT-364 の回帰(Proxy 棟) proxy の塊を読んだ後に r0 の octree.bin を読み、全ノードを描く', async () => {
  app = await launchApp({ caseId: 'proxy-regression' });
  await app.loginWithMandate(fake, fake.F1, 'inst1');

  await app.openSite('Proxy 棟');
  await app.waitSettled();

  const d10 = fake.records.filter((r) => r.dataset === 'D10');
  // 根の塊と r0 の proxy の塊を範囲で読む。
  expect(d10.filter((r) => r.file === 'hierarchy.bin' && r.status === 206).length).toBeGreaterThanOrEqual(2);
  // proxy の先の r0 も octree.bin から読む。
  expect(d10.filter((r) => r.file === 'octree.bin' && r.node === 'r0' && r.status === 206)).toHaveLength(1);
  await expect(app.testId('view-failed')).toHaveCount(0);
  expect(await app.drawnPoints()).toBe(9_000);
});
