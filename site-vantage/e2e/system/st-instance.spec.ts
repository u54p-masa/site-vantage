// 総合試験 接続先とログイン(test-system/instance-login.yml)のうち環境 F で暗号化を要さないもの。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { FakeIvion } from '../fake-ivion/server.ts';
import { APP_ROOT, type AppHandle } from '../support/app.ts';
import { S_RED, S_YELLOW, counts, filesContaining, keepMoving, observe, prepA, sleep, startFake, stLaunch, wheel } from './st-support.ts';

const ja = JSON.parse(readFileSync(join(APP_ROOT, 'src/renderer/i18n/ja.json'), 'utf8')) as { login: { reason: Record<string, string> }; errors: Record<string, string> };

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

const passwordInputs = (a: AppHandle): Promise<number> => a.page.locator('input[type=password]').count();

test('ST-7 インスタンスを追加し、不正な URL は理由が出て追加されず、再起動後も一覧に残る', async () => {
  app = await stLaunch('ST-7');
  await app.addInstance('https://a.example.invalid/iv/', '拠点A');
  await app.addInstance('https://b.example.invalid');
  await expect(app.page.locator('[data-testid=instance-row] .name')).toHaveText(['拠点A', 'b.example.invalid']);
  const reasons: string[] = [];
  for (const url of ['not a url', 'http://c.example.invalid', 'https://A.EXAMPLE.INVALID/iv']) {
    await app.testId('instance-add').click();
    await app.testId('dialog-url').fill(url);
    await app.testId('dialog-add').click();
    await app.testId('dialog-error').waitFor();
    reasons.push(await app.testId('dialog-error').innerText());
    await expect(app.testId('dialog')).toBeVisible();
    await app.testId('dialog-cancel').click();
    await expect(app.testId('instance-row')).toHaveCount(2);
  }
  expect(reasons).toEqual([ja.errors['invalidUrl'], ja.errors['notHttps'], ja.errors['duplicate']]);
  await app.close();
  await app.launch();
  const names = await app.page.locator('[data-testid=instance-row] .name').allInnerTexts();
  expect(names).toEqual(['拠点A', 'b.example.invalid']);
  observe('ST-7', { reasons, namesAfterRestart: names });
});

test('ST-8 インスタンスを切り替えると表示が閉じ、切替先のログインの状態に応じた画面が出る', async () => {
  const a = await fake();
  const b = await fake();
  const c = await fake();
  a.setSiteList('iv', [{ id: 201, name: 'S-A' }]);
  c.setSiteList('iv', [{ id: 202, name: 'S-B' }]);
  app = await stLaunch('ST-8');
  await prepA(app, a, 'A');
  await app.addInstance(b.F1, 'B');
  await app.addInstance(c.F1, 'C');
  const tc = c.issueTokens('iv');
  await app.setTokens(c.F1, { accessToken: tc.accessToken, refreshToken: tc.refreshToken });
  await app.selectInstance('A');
  await app.openSite('S-A');
  await expect.poll(async () => (await counts(app!, { r: S_RED })).r, { timeout: 120_000 }).toBeGreaterThan(0);
  await app.selectInstance('B');
  await expect(app.testId('login-start')).toBeVisible();
  await expect(app.testId('site-list')).toHaveCount(0);
  await expect(app.testId('view-guide')).toBeVisible();
  const afterB = await counts(app, { r: S_RED });
  expect(afterB.r).toBe(0);
  await app.selectInstance('A');
  await app.testId('site-row').first().waitFor();
  await expect(app.testId('login-start')).toHaveCount(0);
  await expect(app.page.locator('[data-testid=site-row].selected')).toHaveCount(0);
  await expect(app.testId('view-guide')).toBeVisible();
  expect((await counts(app, { r: S_RED })).r).toBe(0);
  await app.openSite('S-A');
  await expect.poll(async () => (await counts(app!, { r: S_RED })).r, { timeout: 120_000 }).toBeGreaterThan(0);
  await app.selectInstance('C');
  await expect(app.testId('site-row')).toHaveText(['S-B']);
  await sleep(1000);
  const afterC = await counts(app, { r: S_RED, y: S_YELLOW });
  expect(afterC.r).toBe(0);
  await app.shot('after-C');
  observe('ST-8', { afterB, afterC });
});

test('ST-10 偽 IVION で承認してログインし、サイトの一覧が出る', async () => {
  const f = await fake();
  app = await stLaunch('ST-10');
  await app.addInstance(f.F1, 'inst');
  await app.selectInstance('inst');
  const pw: number[] = [];
  await app.testId('login-start').waitFor();
  pw.push(await passwordInputs(app));
  await app.testId('login-start').click();
  await app.testId('login-waiting').waitFor();
  pw.push(await passwordInputs(app));
  let opened: string[] = [];
  await expect.poll(async () => (opened = await app!.takeOpenedUrls()).length).toBe(1);
  const shapeOk = new RegExp(`^${f.F1.replace(/[.]/g, '\\.')}\\?mandate=[^&]+&supplicant=SiteVantage$`).test(opened[0]!);
  expect(shapeOk).toBe(true);
  f.authorize(opened[0]!);
  await app.testId('site-row').first().waitFor();
  await expect(app.testId('user-menu')).toContainText('user01');
  pw.push(await passwordInputs(app));
  expect(pw).toEqual([0, 0, 0]);
  observe('ST-10', { passwordInputs: pw, urlShapeOk: shapeOk });
});

test('ST-11 承認を待つ間も表示と取り消しが出て、他の操作が止まらない', async () => {
  const a = await fake();
  const b = await fake();
  app = await stLaunch('ST-11');
  await app.addInstance(a.F1, 'A');
  await prepA(app, b, 'B');
  await app.selectInstance('A');
  await app.testId('login-start').click();
  await app.testId('login-waiting').waitFor();
  for (const id of ['login-remaining', 'login-reopen', 'login-cancel']) await expect(app.testId(id)).toBeVisible();
  let first: string[] = [];
  await expect.poll(async () => (first = await app!.takeOpenedUrls()).length).toBe(1);
  await app.testId('login-reopen').click();
  let again: string[] = [];
  await expect.poll(async () => (again = await app!.takeOpenedUrls()).length).toBe(1);
  expect(again[0]).toBe(first[0]);
  const v503 = a.inject({ path: '/api/auth/mandate/validate', action: { type: 'status', status: 503 } });
  await app.testId('login-confirm-failing').waitFor({ timeout: 20_000 });
  await expect(app.testId('login-waiting')).toBeVisible();
  v503.remove();
  await expect(app.testId('login-confirm-failing')).toHaveCount(0, { timeout: 20_000 });
  // 承認待ちのまま他の操作。
  const langBefore = await app.testId('language').innerText();
  await app.testId('language').click();
  await expect(app.testId('language')).not.toHaveText(langBefore);
  const darkBefore = await app.page.evaluate(() => document.documentElement.classList.contains('dark'));
  await app.testId('theme').click();
  expect(await app.page.evaluate(() => document.documentElement.classList.contains('dark'))).toBe(!darkBefore);
  await app.addInstance('https://extra.example.invalid', 'X');
  await app.selectInstance('B');
  await app.openSite('S-A');
  await expect.poll(async () => (await counts(app!, { r: S_RED })).r, { timeout: 120_000 }).toBeGreaterThan(0);
  a.authorize(first[0]!);
  await expect.poll(() => a.records.filter((r) => r.subPath === '/api/auth/mandate/exchange' && r.status === 200).length, { timeout: 30_000 }).toBe(1);
  await sleep(1500);
  await expect(app.page.locator('[data-testid=instance-row].selected .name')).toHaveText('B');
  await expect(app.testId('top-title')).toContainText('S-A');
  expect((await counts(app, { r: S_RED })).r).toBeGreaterThan(0);
  await app.selectInstance('A');
  await app.testId('site-row').first().waitFor();
  await expect(app.testId('login-start')).toHaveCount(0);
  observe('ST-11', { reopenSameUrl: again[0] === first[0], confirmFailingShown: true });
});

test('ST-12 承認の取り消しと期限切れで、理由が出て未ログインへ戻り、やり直せる', async () => {
  test.setTimeout(5 * 60_000);
  const f = await fake();
  f.setMandateTtl('iv', 15);
  app = await stLaunch('ST-12');
  await app.addInstance(f.F1, 'inst');
  await app.selectInstance('inst');
  // 取り消し。
  await app.testId('login-start').click();
  await app.testId('login-waiting').waitFor();
  await app.takeOpenedUrls();
  await sleep(3500);
  await app.testId('login-cancel').click();
  await expect(app.testId('login-reason')).toHaveText(ja.login.reason['cancelled']!);
  const v0 = f.records.filter((r) => r.subPath === '/api/auth/mandate/validate').length;
  await sleep(7000);
  const v1 = f.records.filter((r) => r.subPath === '/api/auth/mandate/validate').length;
  expect(v1).toBe(v0);
  // 期限まで待つ。
  await app.testId('login-start').click();
  await app.testId('login-waiting').waitFor();
  await app.takeOpenedUrls();
  const t0 = Date.now();
  await expect(app.testId('login-reason')).toHaveText(ja.login.reason['expired']!, { timeout: 40_000 });
  const waited = Date.now() - t0;
  expect(waited).toBeGreaterThan(12_000);
  // validate が expired を返す。
  await app.testId('login-start').click();
  await app.testId('login-waiting').waitFor();
  await app.takeOpenedUrls();
  f.setValidateResponse('iv', { expired: true });
  const t1 = Date.now();
  await expect(app.testId('login-reason')).toHaveText(ja.login.reason['expired']!, { timeout: 20_000 });
  const viaFlag = Date.now() - t1;
  f.setValidateResponse('iv', null);
  // 承認。
  await app.testId('login-start').click();
  await app.testId('login-waiting').waitFor();
  let opened: string[] = [];
  await expect.poll(async () => (opened = await app!.takeOpenedUrls()).length).toBe(1);
  f.authorize(opened[0]!);
  await app.testId('site-row').first().waitFor();
  observe('ST-12', { validateAfterCancel: v1 - v0, expiredWaitMs: waited, expiredFlagMs: viaFlag });
});

test('ST-13 拒否の応答は拒否として、拒否の値が無ければ期限切れとして知らされる', async () => {
  test.setTimeout(5 * 60_000);
  const f = await fake();
  f.setMandateTtl('iv', 15);
  app = await stLaunch('ST-13');
  await app.addInstance(f.F1, 'inst');
  await app.selectInstance('inst');
  await app.testId('login-start').click();
  await app.testId('login-waiting').waitFor();
  await app.takeOpenedUrls();
  f.setValidateResponse('iv', { denied: true });
  const t0 = Date.now();
  await expect(app.testId('login-reason')).toHaveText(ja.login.reason['denied']!, { timeout: 10_000 });
  const deniedMs = Date.now() - t0;
  expect(deniedMs).toBeLessThan(10_000);
  f.setValidateResponse('iv', null);
  await expect(app.testId('login-start')).toBeVisible();
  await app.testId('login-start').click();
  await app.testId('login-waiting').waitFor();
  await app.takeOpenedUrls();
  const t1 = Date.now();
  await expect(app.testId('login-waiting')).toBeVisible();
  await sleep(10_000);
  await expect(app.testId('login-waiting')).toBeVisible();
  await expect(app.testId('login-reason')).toHaveText(ja.login.reason['expired']!, { timeout: 30_000 });
  const expiredMs = Date.now() - t1;
  await expect(app.testId('login-start')).toBeVisible();
  expect(ja.login.reason['denied']).not.toBe(ja.login.reason['expired']);
  observe('ST-13', { deniedMs, expiredMs });
});

test('ST-14 アクセストークンの期限をまたいでも操作なしにサイトの一覧と点群の読み込みが続く', async () => {
  test.setTimeout(10 * 60_000);
  const f = await fake();
  f.setTokenPolicy('iv', { accessTtlSec: 90 });
  app = await stLaunch('ST-14');
  await prepA(app, f, 'inst', 'iv', 90);
  await app.addInstance('https://other.example.invalid', 'other');
  await app.openSite('S-A');
  await expect.poll(async () => (await counts(app!, { r: S_RED })).r, { timeout: 120_000 }).toBeGreaterThan(0);
  const loginSeen: boolean[] = [];
  const end = Date.now() + 180_000;
  while (Date.now() < end) {
    await keepMoving(app, 5_000);
    loginSeen.push((await app.testId('login-section').count()) > 0 || (await app.testId('refresh-stalled').count()) > 0);
  }
  const refreshes = f.records.filter((r) => r.subPath === '/api/auth/refresh_access_token').length;
  expect(refreshes).toBeGreaterThanOrEqual(2);
  const cdnBefore = f.records.filter((r) => r.subPath.startsWith('/_cdn/')).length;
  f.revokeAccessTokens('iv');
  const mark = f.records.length;
  await app.openSite('S-B');
  await app.testId('dataset-row').first().waitFor();
  await expect.poll(async () => (await counts(app!, { y: S_YELLOW })).y, { timeout: 120_000 }).toBeGreaterThan(0);
  const after = f.records.slice(mark);
  const unauthorized = after.filter((r) => r.status === 401 && r.subPath.startsWith('/api/') && !r.subPath.startsWith('/api/auth/'));
  const firstFail = unauthorized[0];
  const retried = firstFail === undefined ? 0 : after.filter((r) => r.subPath === firstFail.subPath && r.time >= firstFail.time && r !== firstFail).length;
  const refreshAfter = after.filter((r) => r.subPath === '/api/auth/refresh_access_token').length;
  await app.selectInstance('other');
  await app.selectInstance('inst');
  await app.testId('site-row').first().waitFor();
  await expect(app.testId('login-section')).toHaveCount(0);
  const cdnAfter = f.records.filter((r) => r.subPath.startsWith('/_cdn/')).length;
  expect(loginSeen.every((s) => !s)).toBe(true);
  expect(unauthorized.length).toBe(1);
  expect(retried).toBe(1);
  observe('ST-14', { refreshes, unauthorizedAfterRevoke: unauthorized.length, retriedSamePath: retried, refreshAfterRevoke: refreshAfter, cdnBefore, cdnAfter, loginOrStalledSeen: loginSeen.filter(Boolean).length });
});

test('ST-16 更新を拒否されると、ログインし直しが必要なことが出て未ログインへ戻る', async () => {
  test.setTimeout(5 * 60_000);
  const f = await fake();
  app = await stLaunch('ST-16');
  await prepA(app, f, 'inst', 'iv', 75);
  await app.openSite('S-A');
  await expect.poll(async () => (await counts(app!, { r: S_RED })).r, { timeout: 120_000 }).toBeGreaterThan(0);
  f.inject({ path: '/api/auth/refresh_access_token', action: { type: 'status', status: 401 } });
  await expect(app.testId('login-reason')).toHaveText(ja.login.reason['refreshRejected']!, { timeout: 90_000 });
  await expect(app.testId('login-start')).toBeVisible();
  await expect(app.testId('view-guide')).toBeVisible();
  expect((await counts(app, { r: S_RED })).r).toBe(0);
  await expect(app.page.locator('[data-testid=instance-row] .name')).toHaveText(['inst']);
  await app.testId('login-start').click();
  await app.testId('login-waiting').waitFor();
  observe('ST-16', { reason: ja.login.reason['refreshRejected'] });
});

test('ST-17 通信の失敗で更新できないときは未ログインへ戻らず、再試行で回復する', async () => {
  test.setTimeout(8 * 60_000);
  const f = await fake();
  f.setTokenPolicy('iv', { accessTtlSec: 75 });
  app = await stLaunch('ST-17');
  await prepA(app, f, 'inst', 'iv', 75);
  await app.openSite('S-A');
  await expect.poll(async () => (await counts(app!, { r: S_RED })).r, { timeout: 120_000 }).toBeGreaterThan(0);
  const results: Record<string, unknown> = {};
  for (const mode of ['drop', 503] as const) {
    const rule = f.inject({ path: '/api/auth/refresh_access_token', action: mode === 'drop' ? { type: 'drop' } : { type: 'status', status: 503 } });
    await app.testId('refresh-stalled').waitFor({ timeout: 120_000 });
    await expect(app.testId('login-section')).toHaveCount(0);
    await expect(app.testId('site-row').first()).toBeVisible();
    await expect(app.page.locator('[data-testid=site-row].selected')).toHaveText('S-A');
    const red = (await counts(app, { r: S_RED })).r;
    await keepMoving(app, 3_000);
    rule.remove();
    const cdn0 = f.records.filter((r) => r.subPath.startsWith('/_cdn/')).length;
    await app.testId('refresh-retry').click();
    await expect(app.testId('refresh-stalled')).toHaveCount(0, { timeout: 30_000 });
    // 未読の範囲を読ませるために寄る(根の近くは読み終えているため)。
    await app.testId('view-fit').click();
    await sleep(500);
    await wheel(app, -120, mode === 'drop' ? 6 : 16);
    await sleep(6_000);
    const cdn1 = f.records.filter((r) => r.subPath.startsWith('/_cdn/')).length;
    expect(red).toBeGreaterThan(0);
    expect(cdn1 - cdn0).toBeGreaterThan(0);
    expect(await app.testId('view-failed').count()).toBe(0);
    results[String(mode)] = { redKept: red, cdnAfterRetry: cdn1 - cdn0 };
    // 次の回のために、期限の近いトークンへ戻す(更新は 75 秒の期限で発行され、60 秒前に走る)。
    f.setTokenPolicy('iv', { accessTtlSec: 75 });
  }
  observe('ST-17', results);
});

test('ST-18 暗号化して保存できない環境では、トークンをファイルに書かず、起動のたびにログインが要ることが出る', async () => {
  const f = await fake();
  app = await stLaunch('ST-18', { noEncryption: true });
  const { mkdirSync, writeFileSync, existsSync } = await import('node:fs');
  await app.close();
  mkdirSync(app.userData, { recursive: true });
  writeFileSync(join(app.userData, 'tokens.json'), '{"dummy":"created-by-ST-18"}');
  await app.launch();
  await app.addInstance(f.F1, 'inst');
  await app.selectInstance('inst');
  await expect(app.testId('login-memory-only')).toBeVisible();
  await app.testId('login-start').click();
  let opened: string[] = [];
  await expect.poll(async () => (opened = await app!.takeOpenedUrls()).length).toBe(1);
  f.authorize(opened[0]!);
  await app.testId('site-row').first().waitFor();
  await sleep(1500);
  const tokensFile = existsSync(join(app.userData, 'tokens.json'));
  const leaks = filesContaining(app.userData, [f.marker]);
  await app.close();
  await app.launch();
  await app.selectInstance('inst');
  await expect(app.testId('login-start')).toBeVisible();
  await expect(app.testId('login-memory-only')).toBeVisible();
  expect(tokensFile).toBe(false);
  expect(leaks).toEqual([]);
  observe('ST-18', { tokensJsonExistsAfterLogin: tokensFile, markerFiles: leaks.length });
});
