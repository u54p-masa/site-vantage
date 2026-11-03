// 総合試験 暗号化あり(§2.2)のケース。dbus-run-session と gnome-keyring の下で、--password-store=gnome-libsecret を付けて起こす。
// 流し方は機能試験の環境 K と同じ `bash e2e/run-ft.sh --env-k e2e/system/st-encrypted.spec.ts`。Playwright の loader が足す
// --password-store=basic を、support/password-store.cjs(-r)でアプリの読み込みの前に gnome-libsecret へ戻す(ENV_K_PRE_ARGS)。
// settings:get の暗号化の可否が偽なら判定しない(blocked)。
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { FakeIvion } from '../fake-ivion/server.ts';
import type { AppHandle } from '../support/app.ts';
import { ENV_K_PRE_ARGS } from '../support/ft.ts';
import { S_RED, allFiles, counts, filesContaining, keepMoving, observe, prepA, sleep, startFake, stLaunch } from './st-support.ts';

const ARGS = ['--lang=ja', '--password-store=gnome-libsecret'];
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

async function encryptionAvailable(a: AppHandle): Promise<boolean> {
  const r = await a.page.evaluate(() => (window as unknown as { siteVantage: { settingsGet(): Promise<{ ok: boolean; value?: { encryptionAvailable: boolean } }> } }).siteVantage.settingsGet());
  return r.ok && r.value?.encryptionAvailable === true;
}

async function login(a: AppHandle, f: FakeIvion, name: string): Promise<void> {
  await a.loginWithMandate(f, f.F1, name);
}

test('ST-9 確認のうえインスタンスを削除すると、接続先とトークンがこの PC から消える', async () => {
  const a = await fake();
  const b = await fake();
  app = await stLaunch('ST-9', { preArgs: ENV_K_PRE_ARGS, extraArgs: ARGS });
  const enc = await encryptionAvailable(app);
  observe('ST-9', { encryptionAvailable: enc });
  test.skip(!enc, 'encryption unavailable');
  const ta = a.issueTokens('iv');
  const tb = b.issueTokens('iv');
  await app.addInstance(b.F1, 'B-拠点');
  await app.setTokens(b.F1, { accessToken: tb.accessToken, refreshToken: tb.refreshToken, persist: true });
  await app.addInstance(a.F1, 'A-拠点');
  await app.setTokens(a.F1, { accessToken: ta.accessToken, refreshToken: ta.refreshToken, persist: true });
  await app.selectInstance('A-拠点');
  await app.testId('site-row').first().waitFor();
  await app.openSite('S-A');
  await expect.poll(async () => (await counts(app!, { r: S_RED })).r, { timeout: 120_000 }).toBeGreaterThan(0);
  await sleep(1000);
  const tokensBefore = existsSync(join(app.userData, 'tokens.json'));
  const rowA = app.testId('instance-row').filter({ hasText: 'A-拠点' });
  await rowA.getByTestId('instance-menu').click();
  await app.testId('instance-remove').click();
  const confirmText = await app.testId('dialog').innerText();
  await app.testId('dialog-cancel').click();
  const afterCancel = { rows: await app.testId('instance-row').count(), red: (await counts(app, { r: S_RED })).r };
  await app.testId('instance-row').filter({ hasText: 'B-拠点' }).getByTestId('instance-menu').click();
  await app.testId('instance-remove').click();
  await app.testId('dialog-remove').click();
  await expect(app.testId('instance-row')).toHaveCount(1);
  await rowA.getByTestId('instance-menu').click();
  await app.testId('instance-remove').click();
  await app.testId('dialog-remove').click();
  await expect(app.testId('instance-row')).toHaveCount(0);
  const afterRemove = { guide: await app.testId('view-guide').count(), red: (await counts(app, { r: S_RED })).r, selected: await app.page.locator('[data-testid=instance-row].selected').count() };
  await app.close();
  await app.launch();
  const rowsAfter = await app.testId('instance-row').count();
  await app.close();
  const needles = [a.F1, b.F1, 'A-拠点', 'B-拠点', ta.refreshToken, tb.refreshToken, a.marker, b.marker, new URL(a.F1).host];
  const leaks = filesContaining(app.userData, needles);
  const tokensJson = existsSync(join(app.userData, 'tokens.json')) ? readFileSync(join(app.userData, 'tokens.json'), 'utf8') : null;
  observe('ST-9', { tokensBefore, confirmHasName: confirmText.includes('A-拠点'), confirmMentionsLogin: confirmText.includes('ログインの情報も消えます'), afterCancel, afterRemove, rowsAfter, leakFiles: leaks, tokensJsonLength: tokensJson?.length ?? null });
  await app.launch();
  expect(tokensBefore).toBe(true);
  expect(confirmText).toContain('A-拠点');
  expect(confirmText).toContain('ログインの情報も消えます');
  expect(afterCancel.rows).toBe(2);
  expect(afterCancel.red).toBeGreaterThan(0);
  expect(afterRemove).toEqual({ guide: 1, red: 0, selected: 0 });
  expect(rowsAfter).toBe(0);
  expect(leaks).toEqual([]);
});

test('ST-15 暗号化して保存できる環境で、再起動後にログインし直さずにサイトの一覧が出る', async () => {
  const f = await fake();
  app = await stLaunch('ST-15', { preArgs: ENV_K_PRE_ARGS, extraArgs: ARGS });
  const enc = await encryptionAvailable(app);
  observe('ST-15', { encryptionAvailable: enc });
  test.skip(!enc, 'encryption unavailable');
  await login(app, f, 'inst');
  await sleep(1000);
  await app.close();
  const mandates = f.records.filter((r) => r.subPath === '/api/auth/mandate/request').length;
  const refreshes = f.records.filter((r) => r.subPath === '/api/auth/refresh_access_token').length;
  await app.launch();
  await app.selectInstance('inst');
  const sawProgress = await app.testId('login-progress').isVisible().catch(() => false);
  await app.testId('site-row').first().waitFor({ timeout: 60_000 });
  const loginStart = await app.testId('login-start').count();
  const mandates2 = f.records.filter((r) => r.subPath === '/api/auth/mandate/request').length;
  const refreshes2 = f.records.filter((r) => r.subPath === '/api/auth/refresh_access_token').length;
  observe('ST-15', { sawRestoring: sawProgress, loginStart, mandatesBefore: mandates, mandatesAfter: mandates2, refreshBefore: refreshes, refreshAfter: refreshes2 });
  expect(loginStart).toBe(0);
  expect(mandates2).toBe(mandates);
  expect(refreshes2).toBeGreaterThan(refreshes);
});

test('ST-19 ログアウトするとトークンが消え、表示が閉じて、一覧にはインスタンスが残る', async () => {
  const f = await fake();
  app = await stLaunch('ST-19', { preArgs: ENV_K_PRE_ARGS, extraArgs: ARGS });
  const enc = await encryptionAvailable(app);
  observe('ST-19', { encryptionAvailable: enc });
  test.skip(!enc, 'encryption unavailable');
  await login(app, f, 'inst');
  await app.openSite('S-A');
  await expect.poll(async () => (await counts(app!, { r: S_RED })).r, { timeout: 120_000 }).toBeGreaterThan(0);
  const tokensWhileIn = existsSync(join(app.userData, 'tokens.json')) ? JSON.parse(readFileSync(join(app.userData, 'tokens.json'), 'utf8')) as unknown : null;
  await app.testId('user-menu').click();
  await app.testId('logout').click();
  await app.testId('login-start').waitFor();
  const closed = { guide: await app.testId('view-guide').count(), red: (await counts(app, { r: S_RED })).r, userMenu: await app.testId('user-menu').count(), rows: await app.page.locator('[data-testid=instance-row] .name').allInnerTexts() };
  await sleep(500);
  const tokensText = existsSync(join(app.userData, 'tokens.json')) ? readFileSync(join(app.userData, 'tokens.json'), 'utf8') : '';
  const instanceId = await app.page.evaluate(async () => ((await (window as unknown as { siteVantage: { instancesList(): Promise<{ value: { instances: { id: string }[] } }> } }).siteVantage.instancesList()).value.instances[0]!.id));
  const refreshBefore = f.records.filter((r) => r.subPath === '/api/auth/refresh_access_token').length;
  await app.close();
  await app.launch();
  await app.selectInstance('inst');
  await sleep(3000);
  const loggedOutAfter = await app.testId('login-start').count();
  const refreshAfter = f.records.filter((r) => r.subPath === '/api/auth/refresh_access_token').length;
  observe('ST-19', { hadTokenEntry: tokensWhileIn !== null && JSON.stringify(tokensWhileIn).length > 0, closed, tokensHasInstance: tokensText.includes(instanceId), tokensHasMarker: tokensText.includes(f.marker), loggedOutAfter, refreshBefore, refreshAfter });
  expect(closed).toEqual({ guide: 1, red: 0, userMenu: 0, rows: ['inst'] });
  expect(tokensText.includes(instanceId)).toBe(false);
  expect(loggedOutAfter).toBe(1);
  expect(refreshAfter).toBe(refreshBefore);
});

test('ST-S3 保存先に refresh token の平文が現れず、アクセストークンと署名付き URL が書かれない', async () => {
  const f = await fake();
  f.setTokenPolicy('iv', { accessTtlSec: 75 });
  app = await stLaunch('ST-S3', { preArgs: ENV_K_PRE_ARGS, extraArgs: ARGS });
  const enc = await encryptionAvailable(app);
  observe('ST-S3', { encryptionAvailable: enc });
  test.skip(!enc, 'encryption unavailable');
  await login(app, f, 'inst');
  await app.openSite('S-A');
  await expect.poll(async () => (await counts(app!, { r: S_RED })).r, { timeout: 120_000 }).toBeGreaterThan(0);
  await expect.poll(() => f.records.filter((r) => r.subPath === '/api/auth/refresh_access_token' && r.status === 200).length, { timeout: 120_000 }).toBeGreaterThan(0);
  await keepMoving(app, 3000);
  await app.close();
  const needles = [f.marker, ...f.secrets()];
  const leaks = filesContaining(app.userData, needles);
  const settings = JSON.parse(readFileSync(join(app.userData, 'settings.json'), 'utf8')) as Record<string, unknown>;
  const settingsKeys = JSON.stringify(settings).match(/"[a-zA-Z]*([Tt]oken|refresh|access)[a-zA-Z]*"/g) ?? [];
  const tokens = JSON.parse(readFileSync(join(app.userData, 'tokens.json'), 'utf8')) as unknown;
  const strings: string[] = [];
  const walk = (v: unknown, k = ''): void => {
    if (typeof v === 'string') strings.push(`${k}:${v.length}`);
    else if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${k}[${i}]`));
    else if (typeof v === 'object' && v !== null) for (const [kk, x] of Object.entries(v)) walk(x, `${k}.${kk}`);
  };
  walk(tokens);
  observe('ST-S3', { files: allFiles(app.userData).length, leakFiles: leaks, settingsTokenKeys: settingsKeys, tokensJsonShape: strings });
  await app.launch();
  expect(leaks).toEqual([]);
  expect(settingsKeys).toEqual([]);
});
