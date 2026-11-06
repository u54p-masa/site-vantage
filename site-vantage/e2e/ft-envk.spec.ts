// 機能試験のうち環境 K(暗号化できる環境)を要するもの: FT-20・33・36・38・39・40・41・80。
// bash e2e/run-ft.sh --env-k e2e/ft-envk.spec.ts で流す(dbus + gnome-keyring の secrets)。
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { FakeIvion } from './fake-ivion/server.ts';
import { type AppHandle, type LaunchOptions, AppHandle as Handle } from './support/app.ts';
import { ENV_K, ENV_K_ARGS, ENV_K_PRE_ARGS, JA_ENV, N, encryptionBackend, loginExisting, scanDir, settingsOf, tokensOf } from './support/ft.ts';
import { RED } from './support/pixels.ts';

let fake: FakeIvion | null = null;
const apps: AppHandle[] = [];

test.beforeAll(() => {
  if (!ENV_K) throw new Error('環境 K の下で流してください(run-ft.sh --env-k)');
});

async function start(o: LaunchOptions): Promise<AppHandle> {
  const h = new Handle({ preArgs: ENV_K_PRE_ARGS, extraArgs: ENV_K_ARGS, ...o, extraEnv: { ...JA_ENV, ...o.extraEnv } });
  rmSync(h.workDir, { recursive: true, force: true });
  await h.launch();
  apps.push(h);
  const enc = await encryptionBackend(h);
  if (o.noEncryption !== true) expect(enc, '環境 K').toEqual({ available: true, backend: 'gnome_libsecret' });
  return h;
}

test.afterEach(async () => {
  // 閉じ済みのハンドルは close で投げるので、作業フォルダだけ消す。
  for (const a of apps.splice(0)) await a.cleanup().catch(() => rmSync(a.workDir, { recursive: true, force: true }));
  await fake?.stop();
  fake = null;
});

const log = (id: string, o: unknown): void => console.log(`[${id}] ${JSON.stringify(o)}`);
const count = (path: string): number => fake!.records.filter((r) => r.subPath === path).length;
const idOf = (app: AppHandle, url: string): string | undefined => (settingsOf(app)?.['instances'] as { id: string; url: string }[] | undefined)?.find((i) => i.url === url)?.id;
const tokenKeys = (app: AppHandle): string[] => Object.keys((tokensOf(app)?.['refreshTokens'] as Record<string, string> | undefined) ?? {});

test('FT-20 選択していないインスタンスを削除すると一覧とファイルから消え、選択は変わらない', async () => {
  fake = await FakeIvion.start();
  const app = await start({ caseId: 'FT-20' });
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  await app.injectTokens(fake.F2, 'inst2', { ...fake.issueTokens('other'), persist: true });
  await app.selectInstance('inst1');
  await app.testId('site-row').first().waitFor();
  const id1 = idOf(app, fake.F1)!;
  const id2 = idOf(app, fake.F2)!;
  const tokensBefore = tokenKeys(app);
  await app.testId('instance-row').filter({ hasText: 'inst2' }).getByTestId('instance-menu').click();
  await app.testId('instance-remove').click();
  await app.testId('dialog-remove').click();
  await app.page.waitForTimeout(500);
  const r = { rows: await app.testId('instance-row').allInnerTexts(), sel: await app.page.locator('[data-testid=instance-row].selected').innerText(), sites: await app.testId('site-row').count() };
  const settingsRaw = readFileSync(join(app.userData, 'settings.json'), 'utf8');
  const tokensAfter = tokenKeys(app);
  await app.close();
  await app.launch();
  const rows2 = await app.testId('instance-row').allInnerTexts();
  log('FT-20', { tokensBefore: tokensBefore.map((k) => (k === id1 ? 'F1' : k === id2 ? 'F2' : '?')), r, tokensAfter: tokensAfter.map((k) => (k === id1 ? 'F1' : k === id2 ? 'F2' : '?')), rows2 });
  expect.soft(tokensBefore).toContain(id2);
  expect.soft(r.rows.length).toBe(1);
  expect.soft(r.sel).toContain('inst1');
  expect.soft(r.sites).toBe(8);
  expect.soft(settingsRaw).not.toContain(fake.F2);
  expect.soft(tokensAfter).not.toContain(id2);
  expect.soft(tokensAfter).toContain(id1);
  expect.soft(rows2.length).toBe(1);
  expect.soft(rows2[0]).toContain('inst1');
});

test('FT-33 ログアウトでトークンを消してサイトを閉じ、一覧にはインスタンスを残す', async () => {
  fake = await FakeIvion.start();
  const app = await start({ caseId: 'FT-33' });
  await app.injectTokens(fake.F1, 'inst1', { ...fake.issueTokens('iv'), persist: true });
  await app.openSite('Alpha 現場');
  await app.waitSettled();
  const id1 = idOf(app, fake.F1)!;
  const before = tokenKeys(app).includes(id1);
  await app.testId('user-menu').click();
  await app.testId('logout').click();
  await app.testId('login-section').waitFor();
  await app.page.waitForTimeout(500);
  const r = { rows: await app.testId('instance-row').count(), title: await app.testId('top-title').innerText(), guide: await app.testId('view-guide').count(), user: await app.testId('user-menu').count(), siteInfo: await app.testId('site-info').count(), nRed: await N(app, RED), tokens: tokenKeys(app).includes(id1) };
  const n0 = fake.records.length;
  await app.page.waitForTimeout(5000);
  const n1 = fake.records.length;
  await app.close();
  await app.launch();
  await app.selectInstance('inst1');
  await app.page.waitForTimeout(1000);
  const after = { start: await app.testId('login-start').count(), sites: await app.testId('site-list').count() };
  log('FT-33', { before, r, n0, n1, after });
  expect.soft(before).toBe(true);
  expect.soft(r).toEqual({ rows: 1, title: 'SiteVantage — inst1', guide: 1, user: 0, siteInfo: 0, nRed: 0, tokens: false });
  expect.soft(n1).toBe(n0);
  expect.soft(after).toEqual({ start: 1, sites: 0 });
});

for (const status of [401, 400, 403]) {
  test(`FT-36 トークンの更新を拒否されると未ログインへ戻してサイトを閉じる(${status})`, async () => {
    fake = await FakeIvion.start();
    const app = await start({ caseId: `FT-36-${status}` });
    // 注入したトークンは起動の約 5 秒後(期限の 60 秒前)に更新される。更新後のトークンも 65 秒の期限にして、拒否を仕込んだ後の 120 秒の間に次の更新が来るようにする(FT-37・FT-38 と同じ)。
    fake.setTokenPolicy('iv', { accessTtlSec: 65 });
    await app.injectTokens(fake.F1, 'inst1', { ...fake.issueTokens('iv', { accessTtlSec: 65 }), persist: true });
    await app.openSite('Alpha 現場');
    await app.waitSettled();
    const id1 = idOf(app, fake.F1)!;
    const before = tokenKeys(app).includes(id1);
    fake.inject({ path: '/api/auth/refresh_access_token', action: { type: 'status', status } });
    await app.testId('login-reason').waitFor({ timeout: 120_000 });
    const r = { reason: await app.testId('login-reason').innerText(), title: await app.testId('top-title').innerText(), guide: await app.testId('view-guide').count(), nRed: await N(app, RED), tokens: tokenKeys(app).includes(id1) };
    await app.shot('rejected');
    log(`FT-36-${status}`, { before, r });
    expect.soft(before).toBe(true);
    expect.soft(r.reason).toContain('ログインし直してください');
    expect.soft(r.guide).toBe(1);
    expect.soft(r.nRed).toBe(0);
    expect.soft(r.tokens).toBe(false);
  });
}

test('FT-38 refresh token は残りが半分以下で更新し、拒否されたら今のトークンで使い続ける', async () => {
  test.setTimeout(8 * 60_000);
  const DAY = 86400;
  fake = await FakeIvion.start();
  fake.setTokenPolicy('iv', { accessTtlSec: 65 });
  const app = await start({ caseId: 'FT-38' });
  const id = async (): Promise<string> => idOf(app, fake!.F1)!;
  await app.injectTokens(fake.F1, 'inst1', { ...fake.issueTokens('iv', { accessTtlSec: 65, refreshTtlSec: 10 * DAY, refreshIatAgoSec: 20 * DAY }), persist: true });
  const enc0 = (tokensOf(app)?.['refreshTokens'] as Record<string, string>)[await id()];
  await expect.poll(() => count('/api/auth/update_refresh_token'), { timeout: 60_000 }).toBe(1);
  await app.page.waitForTimeout(1000);
  const enc1 = (tokensOf(app)?.['refreshTokens'] as Record<string, string>)[await id()];
  const refreshAt1 = count('/api/auth/refresh_access_token');
  await expect.poll(() => count('/api/auth/refresh_access_token'), { timeout: 90_000 }).toBeGreaterThan(refreshAt1);
  await app.page.waitForTimeout(1500);
  const upd2 = count('/api/auth/update_refresh_token');
  log('FT-38-a', { changed: enc0 !== enc1, refreshAt1, upd2 });
  expect.soft(enc1).toBeDefined();
  expect.soft(enc1).not.toBe(enc0);
  expect.soft(upd2).toBe(1);
  await app.cleanup();
  apps.splice(apps.indexOf(app), 1);
  await fake.stop();

  fake = await FakeIvion.start();
  fake.setTokenPolicy('iv', { accessTtlSec: 65 });
  const b = await start({ caseId: 'FT-38-b' });
  fake.inject({ path: '/api/auth/update_refresh_token', action: { type: 'status', status: 403 } });
  await b.injectTokens(fake.F1, 'inst1', { ...fake.issueTokens('iv', { accessTtlSec: 65, refreshTtlSec: 10 * DAY, refreshIatAgoSec: 20 * DAY }), persist: true });
  await expect.poll(() => fake!.records.filter((r) => r.subPath === '/api/auth/refresh_access_token' && r.status === 200).length, { timeout: 200_000 }).toBeGreaterThanOrEqual(2);
  await b.page.waitForTimeout(1500);
  const r = { upd: fake.records.filter((x) => x.subPath === '/api/auth/update_refresh_token').map((x) => x.status), refresh: fake.records.filter((x) => x.subPath === '/api/auth/refresh_access_token').map((x) => x.status), notice: await b.testId('notice-bar').count(), stalled: await b.testId('refresh-stalled').count(), login: await b.testId('login-section').count() };
  log('FT-38-b', r);
  expect.soft(r.upd).toEqual([403]);
  expect.soft(r.refresh.every((s) => s === 200)).toBe(true);
  expect.soft(r.notice + r.stalled + r.login).toBe(0);
});

test('FT-39 保存したトークンで再起動後にログインし直さず入り、平文を残さない', async () => {
  fake = await FakeIvion.start();
  const app = await start({ caseId: 'FT-39' });
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  await app.close();
  const hits = scanDir(app.userData, [fake.marker, ...fake.secrets()]);
  const hasTokens = tokensOf(app) !== null;
  fake.inject({ path: '/api/auth/refresh_access_token', delayMs: 1000, action: { type: 'pass' } });
  const mark = fake.records.length;
  await app.launch();
  await app.page.waitForTimeout(1500);
  const beforeSelect = fake.records.slice(mark).filter((r) => r.subPath === '/api/auth/refresh_access_token').length;
  await app.selectInstance('inst1');
  await app.testId('login-progress').waitFor();
  const progress = { text: await app.testId('login-progress').innerText(), start: await app.testId('login-start').count() };
  await app.testId('site-list').waitFor();
  const after = { start: await app.testId('login-start').count(), mandate: fake.records.slice(mark).filter((r) => r.subPath === '/api/auth/mandate/request').length, opened: (await app.takeOpenedUrls()).length };
  log('FT-39', { hits, hasTokens, beforeSelect, progress, after });
  expect.soft(hits).toEqual([]);
  expect.soft(hasTokens).toBe(true);
  expect.soft(beforeSelect).toBe(0);
  expect.soft(progress.start).toBe(0);
  expect.soft(after).toEqual({ start: 0, mandate: 0, opened: 0 });
});

test('FT-40 復元の拒否と復号の失敗は未ログインへ、通信の失敗は更新待ちで入る', async () => {
  fake = await FakeIvion.start();
  const app = await start({ caseId: 'FT-40' });
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  await app.close();
  const tokensPath = join(app.userData, 'tokens.json');
  const saved = readFileSync(tokensPath, 'utf8');
  const id1 = idOf(app, fake.F1)!;
  // 401
  const s1 = fake.inject({ path: '/api/auth/refresh_access_token', action: { type: 'status', status: 401 } });
  await app.launch();
  await app.selectInstance('inst1');
  await app.testId('login-section').waitFor();
  await app.testId('login-reason').waitFor();
  const a = { reason: await app.testId('login-reason').innerText(), tokens: tokenKeys(app).includes(id1) };
  await app.close();
  s1.remove();
  // drop
  writeFileSync(tokensPath, saved);
  const s2 = fake.inject({ path: '/api/auth/refresh_access_token', action: { type: 'drop' } });
  await app.launch();
  await app.selectInstance('inst1');
  // 起動時の復元で接続できないときは「更新待ち」で入り、同時にオフラインにする(機能設計 §7.15.1)。オフラインの間は refresh-stalled の知らせを出さず、トップバーの印で示す。
  await app.testId('offline-badge').waitFor();
  const b = { offline: await app.testId('offline-badge').count(), stalled: await app.testId('refresh-stalled').count(), siteList: await app.testId('site-list').count(), login: await app.testId('login-section').count(), user: await app.testId('user-menu').count() };
  await app.shot('drop');
  await app.close();
  s2.remove();
  // 1 バイト壊す
  const json = JSON.parse(saved) as { refreshTokens: Record<string, string> };
  const buf = Buffer.from(json.refreshTokens[id1]!, 'base64');
  buf[buf.length - 1] = buf[buf.length - 1]! ^ 0xff;
  json.refreshTokens[id1] = buf.toString('base64');
  writeFileSync(tokensPath, JSON.stringify(json));
  await app.launch();
  await app.selectInstance('inst1');
  await app.testId('login-section').waitFor();
  await app.page.waitForTimeout(1000);
  const c = { login: await app.testId('login-section').count(), start: await app.testId('login-start').count(), dialog: await app.testId('dialog').count(), tokens: tokenKeys(app).includes(id1), alive: await app.page.evaluate(() => 1) };
  log('FT-40', { a, b, c });
  expect.soft(a.reason).toContain('ログインし直してください');
  expect.soft(a.tokens).toBe(false);
  expect.soft(b).toEqual({ offline: 1, stalled: 0, siteList: 1, login: 0, user: 1 });
  expect.soft(c).toEqual({ login: 1, start: 1, dialog: 0, tokens: false, alive: 1 });
});

test('FT-41 暗号化できない環境では保存せず、起動のたびにログインが必要と常に示す', async () => {
  fake = await FakeIvion.start();
  const app = await start({ caseId: 'FT-41' });
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  const hadTokens = tokenKeys(app).length;
  await app.close();
  const ne = new Handle({ caseId: 'FT-41', preArgs: ENV_K_PRE_ARGS, extraArgs: ENV_K_ARGS, noEncryption: true, extraEnv: { ...JA_ENV } });
  await ne.launch();
  apps.push(ne);
  await ne.selectInstance('inst1');
  await ne.testId('login-memory-only').waitFor();
  const tokens1 = tokensOf(ne);
  await loginExisting(ne, fake, 'inst1');
  const tokens2 = tokensOf(ne);
  const hits = scanDir(ne.userData, fake.secrets());
  await ne.close();
  await ne.launch();
  await ne.selectInstance('inst1');
  await ne.page.waitForTimeout(1000);
  const after = { start: await ne.testId('login-start').count(), memory: await ne.testId('login-memory-only').count() };
  log('FT-41', { hadTokens, tokens1, tokens2, hits, after });
  expect.soft(hadTokens).toBe(1);
  expect.soft(tokens1 === null || Object.keys(tokens1['refreshTokens'] ?? {}).length === 0).toBe(true);
  expect.soft(tokens2 === null || Object.keys(tokens2['refreshTokens'] ?? {}).length === 0).toBe(true);
  expect.soft(hits).toEqual([]);
  expect.soft(after).toEqual({ start: 1, memory: 1 });
});

test('FT-80 主要な流れと失敗を通してトークン・署名付き URL・ヘッダが画面とログに出ない', async () => {
  fake = await FakeIvion.start();
  // アクセストークンは 62 秒(2 秒ごとに更新)、refresh token は 60 秒(半分の 30 秒を過ぎた更新で update_refresh_token が飛ぶ)。
  fake.setTokenPolicy('iv', { accessTtlSec: 62, refreshTtlSec: 60 });
  const app = await start({ caseId: 'FT-80' });
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  await app.openSite('Alpha 現場');
  await app.waitSettled();
  const s1 = fake.inject({ dataset: 'D2', path: '/api/site/101/storage', action: { type: 'status', status: 500 } });
  await app.openSite('Beta 倉庫');
  await app.openSite('Alpha 現場');
  await app.openLeftSection('dataset');
  await app.testId('dataset-retry').waitFor();
  s1.remove();
  // D1 は最初に開いたときにキャッシュへ入り、開き直しでは版が同じなら IVION へ読みに行かない(機能設計 §7)。版を進めて r0 を読み直させる。
  fake.bumpDataset('D1');
  const s2 = fake.inject({ dataset: 'D1', file: 'octree.bin', node: 'r0', action: { type: 'status', status: 503 } });
  await app.openSite('Beta 倉庫');
  await app.openSite('Alpha 現場');
  await app.testId('view-failed').waitFor();
  s2.remove();
  fake.inject({ path: '/api/auth/update_refresh_token', action: { type: 'status', status: 403 } });
  await expect.poll(() => fake!.records.filter((r) => r.subPath === '/api/auth/update_refresh_token' && r.status === 403).length, { timeout: 60_000 }).toBeGreaterThan(0);
  const ret = await app.page.evaluate(async () => {
    const sv = (window as unknown as { siteVantage: Record<string, (...a: unknown[]) => Promise<unknown>> }).siteVantage;
    const out: Record<string, unknown> = {};
    out['settingsGet'] = await sv['settingsGet']!();
    out['instancesList'] = await sv['instancesList']!();
    out['sitesList'] = await sv['sitesList']!();
    const open = (await sv['siteOpen']!(101)) as { ok: boolean; value?: { handle: number; datasets: { id: number }[] } };
    out['siteOpen'] = open;
    if (open.ok) for (const d of open.value!.datasets) out[`datasetOpen-${d.id}`] = await sv['datasetOpen']!(open.value!.handle, d.id);
    return JSON.stringify(out);
  });
  const leaksLive = await app.findLeaks(fake.secrets());
  await app.testId('user-menu').click();
  await app.testId('logout').click();
  await app.page.waitForTimeout(500);
  const leaksLogout = await app.findLeaks(fake.secrets());
  await app.close();
  const leaks = await (async () => {
    // 閉じた後は outerHTML を読めないので、コンソール・標準出力・ログを照合する。
    const all = [app.consoleLines.join('\n'), app.processOutput.join('')];
    return fake!.secrets().filter((s) => all.some((t) => t.includes(s))).length;
  })();
  const hits = scanDir(app.userData, fake.secrets());
  // Playwright の --inspect=0 が出す Node の inspector の案内(Debugger listening on ws://… / For help, see: https://nodejs.org/…)はアプリのログでないので除く。
  const logText = [app.consoleLines.join('\n'), app.processOutput.join('')].join('\n').split('\n').filter((l) => !/Debugger listening on ws:|For help, see: https:\/\/nodejs\.org/.test(l)).join('\n');
  log('FT-80', { leaksLive, leaksLogout, retHasSecret: ret.includes('SVSECRET'), retSig: ret.includes('sig='), retAuth: /X-Authorization/i.test(ret), leaks, hits, logAuth: /Authorization|sig=/.test(logText), logUrls: [...new Set(logText.match(/[a-z]+:\/\/[^\s"']{0,60}/g) ?? [])], logSrc: { console: /https?:\/\//.test(app.consoleLines.join('\n')), proc: /https?:\/\//.test(app.processOutput.join('')) }, retPreview: ret.slice(0, 300) });
  expect.soft(ret).not.toContain('SVSECRET');
  expect.soft(ret).not.toContain('sig=');
  expect.soft(ret).not.toMatch(/X-Authorization/i);
  expect.soft(leaksLive).toEqual([]);
  expect.soft(leaksLogout).toEqual([]);
  expect.soft(leaks).toBe(0);
  expect.soft(hits).toEqual([]);
  expect.soft(logText).not.toMatch(/Authorization|sig=/);
  expect.soft(logText).not.toMatch(/https?:\/\//);
});
