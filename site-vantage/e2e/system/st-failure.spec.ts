// 総合試験 通信の失敗(test-system/failure.yml)。環境 F。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { FakeIvion, InjectAction } from '../fake-ivion/server.ts';
import { APP_ROOT, type AppHandle } from '../support/app.ts';
import { meanDifference } from '../support/pixels.ts';
import { S_BLUE, S_GREEN, S_RED, S_YELLOW, counts, failedCount, keepMoving, observe, prepA, sleep, startFake, stLaunch, wheel } from './st-support.ts';

const ja = JSON.parse(readFileSync(join(APP_ROOT, 'src/renderer/i18n/ja.json'), 'utf8')) as { errors: Record<string, string> };

let fakes: FakeIvion[] = [];
let app: AppHandle | null = null;

test.afterEach(async () => {
  await app?.cleanup();
  app = null;
  for (const f of fakes) await f.stop();
  fakes = [];
});

async function fake(): Promise<FakeIvion> {
  const f = await startFake();
  fakes.push(f);
  return f;
}

const MODES: [string, InjectAction][] = [
  ['drop', { type: 'drop' }],
  ['403', { type: 'status', status: 403 }],
  ['500', { type: 'status', status: 500 }],
];

const rowByLabel = (a: AppHandle, label: string) => a.testId('dataset-row').filter({ hasText: label });

test('ST-44 サイトの一覧の失敗を見分けられる文言で知らせ、再試行で回復し、表示済みの一覧と点を消さない', async () => {
  test.setTimeout(8 * 60_000);
  const f = await fake();
  f.setTokenPolicy('iv', { accessTtlSec: 75 });
  app = await stLaunch('ST-44');
  await app.addInstance('https://dummy.example.invalid', 'dummy');
  await app.addInstance(f.F1, 'inst');
  const t = f.issueTokens('iv', { accessTtlSec: 75 });
  await app.setTokens(f.F1, { accessToken: t.accessToken, refreshToken: t.refreshToken });
  const texts: Record<string, string> = {};
  for (const [name, action] of MODES) {
    const rule = f.inject({ path: '/api/sites', action });
    await app.selectInstance('dummy');
    await app.selectInstance('inst');
    await app.testId('sites-error').waitFor({ timeout: 60_000 });
    texts[name] = (await app.testId('sites-error').innerText()).trim();
    await expect(app.testId('sites-retry')).toBeVisible();
    await expect(app.page.locator('[data-testid=instance-row].selected .name')).toHaveText('inst');
    rule.remove();
    await app.testId('sites-retry').click();
    await expect(app.testId('site-row').first()).toBeVisible({ timeout: 30_000 });
    await expect(app.testId('sites-error')).toHaveCount(0);
  }
  expect(texts['drop']).toContain(ja.errors['network']!);
  expect(texts['403']).toContain(ja.errors['forbidden']!);
  expect(texts['500']).toContain(ja.errors['server']!);
  expect(new Set(Object.values(texts)).size).toBe(3);
  // 表示済みの状態で更新待ちへ入れる(アクセストークンは 75 秒で、60 秒前に更新が走る)。
  await app.openSite('S-A');
  await expect.poll(() => app!.drawnPoints(), { timeout: 120_000 }).toBeGreaterThan(0);
  await app.waitSettled();
  const before = await counts(app, { r: S_RED });
  const refreshDrop = f.inject({ path: '/api/auth/refresh_access_token', action: { type: 'drop' } });
  await app.testId('refresh-stalled').waitFor({ timeout: 120_000 });
  const stalled = { rows: await app.testId('site-row').count(), r: (await counts(app, { r: S_RED })).r };
  refreshDrop.remove();
  const mark = f.records.length;
  await app.testId('refresh-retry').click();
  await expect(app.testId('refresh-stalled')).toHaveCount(0, { timeout: 60_000 });
  await sleep(2_000);
  // 更新待ちの再試行は更新だけで、一覧を読み直さない(機能設計 §2.9.2)。
  const refetchAfterRetry = f.records.slice(mark).filter((r) => r.subPath === '/api/sites');
  // 表示済みの状態での一覧の再取得は、サイトの節の再読み込みで起こす(機能設計 §2.4.3・§2.10)。
  const sites500 = f.inject({ path: '/api/sites', action: { type: 'status', status: 500 } });
  const mark2 = f.records.length;
  await app.testId('sites-reload').click();
  await app.testId('sites-error').waitFor({ timeout: 60_000 });
  const reload = f.records.slice(mark2).filter((r) => r.subPath === '/api/sites');
  const rows = await app.testId('site-row').count();
  const selected = await app.page.locator('[data-testid=site-row].selected').innerText().catch(() => '');
  const after = await counts(app, { r: S_RED });
  await app.shot('after-refetch-fail');
  sites500.remove();
  observe('ST-44', { texts, stalled, refetchAfterRetry: refetchAfterRetry.map((r) => r.status), reload: reload.map((r) => r.status), rowsKept: rows, selectedKept: selected, redBefore: before.r, redAfter: after.r });
  expect(stalled.rows).toBeGreaterThan(0);
  expect(stalled.r).toBeGreaterThan(0);
  expect(refetchAfterRetry.length).toBe(0);
  expect(reload.map((r) => r.status)).toEqual([500]);
  expect(rows).toBeGreaterThan(0);
  expect(selected).toBe('S-A');
  expect(after.r).toBeGreaterThan(0);
});

test('ST-45 データセットの一覧の失敗を見分けられる文言で知らせ、再試行で回復し、サイトの選択を保つ', async () => {
  const f = await fake();
  app = await stLaunch('ST-45');
  await prepA(app, f);
  await app.openSite('S-A');
  await expect.poll(() => app!.drawnPoints(), { timeout: 120_000 }).toBeGreaterThan(0);
  const texts: Record<string, string> = {};
  for (const [name, action] of MODES) {
    const rule = f.inject({ path: '/api/site/202/datasets', action });
    await app.openSite('S-B');
    await app.testId('datasets-error').waitFor({ timeout: 60_000 });
    texts[name] = (await app.testId('datasets-error').innerText()).trim();
    await expect(app.testId('datasets-retry')).toBeVisible();
    await expect(app.testId('site-row')).toHaveCount(6);
    await expect(app.page.locator('[data-testid=site-row].selected')).toHaveText('S-B');
    rule.remove();
    await app.testId('datasets-retry').click();
    await expect(app.testId('dataset-row')).toHaveCount(1, { timeout: 30_000 });
    await expect(app.testId('datasets-error')).toHaveCount(0);
    await expect.poll(async () => (await counts(app!, { y: S_YELLOW })).y, { timeout: 120_000 }).toBeGreaterThan(0);
    await app.openSite('S-A');
    await expect.poll(() => app!.drawnPoints(), { timeout: 120_000 }).toBeGreaterThan(0);
  }
  observe('ST-45', { texts });
  expect(texts['drop']).toContain(ja.errors['network']!);
  expect(texts['403']).toContain(ja.errors['forbidden']!);
  expect(texts['500']).toContain(ja.errors['server']!);
  expect(new Set(Object.values(texts)).size).toBe(3);
});

test('ST-46 点群の一部を読めなくても読めた点を見続けられ、自動と手動の再試行で回復する', async () => {
  const f = await fake();
  f.inject({ dataset: 'D1', file: 'octree.bin', node: 'r0', count: 2, action: { type: 'status', status: 503 } });
  const n2 = f.inject({ dataset: 'D1', file: 'octree.bin', node: 'r1', action: { type: 'status', status: 503 } });
  app = await stLaunch('ST-46');
  await prepA(app, f);
  await app.openSite('S-A');
  await expect(app.testId('view-failed')).toBeVisible({ timeout: 60_000 });
  await app.waitSettled();
  const failed = await failedCount(app);
  const drawn = await app.drawnPoints();
  const n1 = f.records.filter((r) => r.dataset === 'D1' && r.node === 'r0').map((r) => r.status);
  const n2r = f.records.filter((r) => r.dataset === 'D1' && r.node === 'r1').map((r) => r.status);
  await app.shot('n2-failed');
  await keepMoving(app, 4_000);
  const red = (await counts(app, { r: S_RED })).r;
  n2.remove();
  await app.testId('view-retry').click();
  await expect(app.testId('view-failed')).toHaveCount(0, { timeout: 60_000 });
  await app.waitSettled();
  const n2After = f.records.filter((r) => r.dataset === 'D1' && r.node === 'r1').map((r) => r.status);
  observe('ST-46', { n1Statuses: n1, n2StatusesBeforeManual: n2r, failedCount: failed, drawnWithFailure: drawn, redWhileFailed: red, n2StatusesAfter: n2After });
  expect(n1).toEqual([503, 503, 206]);
  expect(n2r.length).toBe(4);
  expect(failed).toBe(1);
  expect(red).toBeGreaterThan(0);
  expect(n2After.at(-1)).toBe(206);
});

test('ST-47 データセット単位で読めないとき、一覧のそのデータセットに失敗が出て、再試行で回復する', async () => {
  const f = await fake();
  const rule = f.inject({ dataset: 'D3', file: 'hierarchy.bin', action: { type: 'status', status: 503 } });
  app = await stLaunch('ST-47');
  await prepA(app, f);
  await app.openSite('S-A');
  await app.openLeftSection('dataset');
  await expect(rowByLabel(app, 'sa-blue').getByTestId('dataset-retry')).toBeVisible({ timeout: 90_000 });
  await app.waitSettled();
  const s1 = await app.canvasShot();
  const c1 = await counts(app, { r: S_RED, g: S_GREEN, b: S_BLUE });
  await app.openLeftSection('dataset');
  await rowByLabel(app, 'sa-blue').getByTestId('dataset-retry').click();
  await sleep(20_000);
  await app.openLeftSection('dataset');
  await expect(rowByLabel(app, 'sa-blue').getByTestId('dataset-retry')).toBeVisible();
  const s2 = await app.canvasShot();
  const diff = meanDifference(s1.image, s2.image);
  const selected = await app.page.locator('[data-testid=site-row].selected').innerText();
  rule.remove();
  await app.openLeftSection('dataset');
  await rowByLabel(app, 'sa-blue').getByTestId('dataset-retry').click();
  await expect.poll(async () => (await counts(app!, { b: S_BLUE })).b, { timeout: 60_000 }).toBeGreaterThan(0);
  await expect(rowByLabel(app, 'sa-blue').getByTestId('dataset-retry')).toHaveCount(0);
  observe('ST-47', { pixelsWhileFailed: c1, diffAfterFailedRetry: Number(diff.toFixed(3)), selected });
  expect(c1.r).toBeGreaterThan(0);
  expect(c1.g).toBeGreaterThan(0);
  expect(c1.b).toBe(0);
  expect(diff).toBeLessThanOrEqual(0.5);
  expect(selected).toBe('S-A');
});

test('ST-48 署名付き URL の期限をまたいでも利用者の操作なしに読み込みが続く', async () => {
  test.setTimeout(10 * 60_000);
  const f = await fake();
  f.setSignedUrlTtl('iv', 90_000);
  app = await stLaunch('ST-48');
  await prepA(app, f);
  await app.page.evaluate(() => {
    const w = window as unknown as { __st48: number };
    w.__st48 = 0;
    setInterval(() => {
      if (document.querySelector('[data-testid=view-failed]') !== null || document.querySelector('[data-testid=datasets-error]') !== null) w.__st48++;
    }, 200);
  });
  await app.openSite('S-A');
  await expect.poll(() => app!.drawnPoints(), { timeout: 120_000 }).toBeGreaterThan(0);
  const end = Date.now() + 180_000;
  let k = 0;
  while (Date.now() < end) {
    await app.testId('view-fit').click();
    await wheel(app, -120, 4 + (k % 8));
    await keepMoving(app, 4_000);
    k++;
  }
  const signed = f.records.filter((r) => r.subPath.endsWith('/storage/download/prefix/signed/url'));
  const forbiddenBefore = f.records.filter((r) => r.subPath.startsWith('/_cdn/') && r.status === 403).length;
  f.revokeSignedUrls('iv');
  const mark = f.records.length;
  await app.testId('view-fit').click();
  await wheel(app, 120, 3);
  await wheel(app, -120, 14);
  await keepMoving(app, 6_000);
  await sleep(5_000);
  const after = f.records.slice(mark);
  const reissued = after.filter((r) => r.subPath.endsWith('/storage/download/prefix/signed/url')).length;
  const okAfter = after.filter((r) => r.subPath.startsWith('/_cdn/') && r.status === 206).length;
  const forbiddenAfter = after.filter((r) => r.subPath.startsWith('/_cdn/') && r.status === 403).length;
  const failedSeen = await app.page.evaluate(() => (window as unknown as { __st48: number }).__st48);
  observe('ST-48', { signedIssuedIn3min: signed.length, forbiddenBefore, reissuedAfterRevoke: reissued, ok206AfterRevoke: okAfter, forbiddenAfterRevoke: forbiddenAfter, failedDisplaySamples: failedSeen });
  expect(signed.length).toBeGreaterThanOrEqual(2 * 3);
  expect(reissued).toBeGreaterThan(0);
  expect(okAfter).toBeGreaterThan(0);
  expect(failedSeen).toBe(0);
});

test('ST-49 同じ原因の失敗の知らせが操作を妨げず、どの操作の失敗かが分かり、回復すると消え、秘密を含まない', async () => {
  test.setTimeout(6 * 60_000);
  const f = await fake();
  const r1 = f.inject({ dataset: 'D1', file: 'octree.bin', action: { type: 'status', status: 503 } });
  const r2 = f.inject({ dataset: 'D2', file: 'octree.bin', action: { type: 'status', status: 503 } });
  app = await stLaunch('ST-49');
  await prepA(app, f);
  await app.openSite('S-A');
  await expect(app.testId('view-failed')).toBeVisible({ timeout: 60_000 });
  const samples: { failedEls: number; dialogs: number; text: string }[] = [];
  const sample = async (): Promise<void> => {
    samples.push({ failedEls: await app!.testId('view-failed').count(), dialogs: await app!.page.locator('[role=dialog]').count(), text: await app!.testId('view-failed').innerText().catch(() => '') });
  };
  const end = Date.now() + 60_000;
  let ops: Record<string, boolean> = {};
  let i = 0;
  while (Date.now() < end) {
    await keepMoving(app, 3_000);
    await sample();
    if (i === 2) {
      await app.testId('point-size').focus();
      await app.page.keyboard.press('ArrowRight');
      // 設定はメインとの往復の後に反映されるので待って読む。
      ops['pointSize'] = await expect.poll(() => app!.testId('point-size-value').innerText(), { timeout: 5_000 }).toBe('3 px').then(() => true, () => false);
      ops['pointSizeText'] = (await app.testId('point-size-value').innerText()) as never;
      await app.testId('view-canvas').click({ position: { x: 5, y: 5 } });
    }
    if (i === 4) {
      await app.closeRightPanel();
      ops['panelClose'] = await expect.poll(() => app!.testId('right-panel').count(), { timeout: 5_000 }).toBe(0).then(() => true, () => false);
      await app.openSection('settings');
      ops['panelOpen'] = await expect.poll(() => app!.testId('right-panel').count(), { timeout: 5_000 }).toBe(1).then(() => true, () => false);
    }
    if (i === 6) {
      await app.testId('view-fit').click();
      await expect.poll(async () => (await counts(app!, { b: S_BLUE })).b, { timeout: 30_000 }).toBeGreaterThan(0).catch(() => undefined);
      ops['blueBeforeOff'] = (await counts(app, { b: S_BLUE })).b > 0;
      await app.openLeftSection('dataset');
      await rowByLabel(app, 'sa-blue').getByTestId('dataset-toggle').click();
      await sleep(500);
      ops['datasetOff'] = (await counts(app, { b: S_BLUE })).b === 0;
      await app.openLeftSection('dataset');
      await rowByLabel(app, 'sa-blue').getByTestId('dataset-toggle').click();
      await expect.poll(async () => (await counts(app!, { b: S_BLUE })).b, { timeout: 30_000 }).toBeGreaterThan(0).catch(() => undefined);
      ops['datasetOn'] = (await counts(app, { b: S_BLUE })).b > 0;
    }
    i++;
  }
  r1.remove();
  r2.remove();
  await app.testId('view-retry').click();
  await expect(app.testId('view-failed')).toHaveCount(0, { timeout: 60_000 });
  const text = await app.page.evaluate(() => document.body.innerText + '\n' + [...document.querySelectorAll('[title],[placeholder],[aria-label]')].map((e) => `${e.getAttribute('title') ?? ''} ${e.getAttribute('placeholder') ?? ''} ${e.getAttribute('aria-label') ?? ''}`).join('\n'));
  const markerHits = f.secrets().filter((s) => text.includes(s)).length;
  const urlCtx = text.match(/.{0,20}(https?:\/\/|127\.0\.0\.1|sig=|_cdn).{0,20}/g) ?? [];
  const urlHits = urlCtx.length;
  const counts2 = samples.map((s) => Number(/\d+/.exec(s.text)?.[0] ?? 0));
  observe('ST-49', { urlCtx: urlCtx.map((u) => u.replace(/STSECRET\w+/g, '<marker>')), samples: samples.length, maxFailedElements: Math.max(...samples.map((s) => s.failedEls)), dialogs: Math.max(...samples.map((s) => s.dialogs)), failedCounts: counts2, ops, markerHits, urlHits });
  expect(samples.every((s) => s.failedEls === 1 && s.dialogs === 0)).toBe(true);
  expect(Object.entries(ops).filter(([k]) => k !== 'pointSizeText').every(([, v]) => v === true)).toBe(true);
  expect(markerHits).toBe(0);
  expect(urlHits).toBe(0);
});
