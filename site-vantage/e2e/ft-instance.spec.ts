// 機能試験 FT-17〜FT-41 のうち環境 K を要さないもの(test-functional/instance-login.yml)。環境 K のケースは ft-envk.spec.ts。
import { rmSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { FakeIvion } from './fake-ivion/server.ts';
import { type AppHandle, type LaunchOptions, AppHandle as Handle } from './support/app.ts';
import { JA_ENV, N, settingsOf } from './support/ft.ts';
import { RED } from './support/pixels.ts';

let fake: FakeIvion | null = null;
const apps: AppHandle[] = [];

async function start(o: LaunchOptions): Promise<AppHandle> {
  const h = new Handle({ ...o, extraEnv: { ...JA_ENV, ...o.extraEnv } });
  rmSync(h.workDir, { recursive: true, force: true });
  await h.launch();
  apps.push(h);
  return h;
}

test.afterEach(async () => {
  for (const a of apps.splice(0)) await a.cleanup();
  await fake?.stop();
  fake = null;
});

const log = (id: string, o: unknown): void => console.log(`[${id}] ${JSON.stringify(o)}`);
const count = (path: string, instance?: string): number => fake!.records.filter((r) => r.subPath === path && (instance === undefined || r.instance === instance)).length;
const opened1 = async (app: AppHandle): Promise<string> => {
  let opened: string[] = [];
  await expect.poll(async () => (opened = await app.takeOpenedUrls()).length).toBe(1);
  return opened[0]!;
};
async function removeInstance(app: AppHandle, name: string): Promise<void> {
  await app.testId('instance-row').filter({ hasText: name }).getByTestId('instance-menu').click();
  await app.testId('instance-remove').click();
  await app.testId('dialog-remove').click();
  await expect(app.testId('dialog')).toHaveCount(0);
}

test('FT-17 URL を正規化して追加し、接続を試さず、再起動後も残る', async () => {
  fake = await FakeIvion.start();
  const app = await start({ caseId: 'FT-17' });
  await app.addInstance('https://KKE.Example.com/iv/');
  await app.addInstance(fake.F1, 'inst1');
  const rows = await app.testId('instance-row').allInnerTexts();
  const inst = settingsOf(app)?.['instances'];
  const reqs = fake.records.length;
  await app.close();
  await app.launch();
  const rows2 = await app.testId('instance-row').allInnerTexts();
  const sel = await app.page.locator('[data-testid=instance-row].selected').count();
  log('FT-17', { rows, inst, reqs, rows2, sel });
  expect.soft(inst?.[0]?.url).toBe('https://kke.example.com/iv');
  expect.soft(inst?.[0]?.name).toBe('kke.example.com');
  expect.soft(inst?.[1]?.name).toBe('inst1');
  expect.soft(reqs).toBe(0);
  expect.soft(rows2.length).toBe(2);
  expect.soft(sel).toBe(0);
});

test('FT-18 形の誤り・https でない・重複の URL は理由を出して追加しない', async () => {
  const app = await start({ caseId: 'FT-18', loopback: false });
  await app.addInstance('https://a.example/iv');
  await app.testId('instance-add').click();
  const out: { url: string; error: string; dialog: number; below: boolean }[] = [];
  for (const url of ['not a url', 'https://u:p@b.example', 'https://b.example?x=1', 'https://b.example#f', 'http://b.example', 'https://A.example/iv/']) {
    await app.testId('dialog-url').fill(url);
    await app.testId('dialog-add').click();
    await app.testId('dialog-error').waitFor();
    await app.page.waitForTimeout(200);
    const below = await app.page.evaluate(() => document.querySelector('[data-testid=dialog-error]')!.getBoundingClientRect().top >= document.querySelector('[data-testid=dialog-url]')!.getBoundingClientRect().bottom);
    out.push({ url, error: await app.testId('dialog-error').innerText(), dialog: await app.testId('dialog').count(), below });
  }
  await app.page.keyboard.press('Escape');
  const rows = await app.testId('instance-row').count();
  log('FT-18', { out, rows, inst: settingsOf(app)?.['instances'] });
  expect.soft(out.every((o) => o.dialog === 1 && o.below && o.error !== '')).toBe(true);
  const shape = out.slice(0, 4).map((o) => o.error);
  expect.soft(new Set(shape).size).toBe(1);
  expect.soft(out[4]!.error).not.toBe(shape[0]);
  expect.soft(out[5]!.error).not.toBe(shape[0]);
  expect.soft(out[5]!.error).not.toBe(out[4]!.error);
  expect.soft(rows).toBe(1);
  expect.soft((settingsOf(app)?.['instances'] as unknown[]).length).toBe(1);
});

test('FT-19 追加と削除のダイアログの要素と閉じ方', async () => {
  const app = await start({ caseId: 'FT-19', loopback: false });
  await app.addInstance('https://a.example/iv', 'aaa');
  const backdrop = async (): Promise<void> => {
    await app.testId('dialog').waitFor();
    await app.page.mouse.click(5, 500);
  };
  const closedCount = async (): Promise<number> => {
    await expect(app.testId('dialog')).toHaveCount(0, { timeout: 3000 }).catch(() => undefined);
    return app.testId('dialog').count();
  };
  await app.testId('instance-add').click();
  await app.shot('add-dialog');
  const cls = await app.page.evaluate(() => ['.modal-title', '.form-field', '.btn'].map((s) => document.querySelectorAll(`[data-testid=dialog] ${s}`).length));
  const addText = await app.testId('dialog').innerText();
  const rowBlocked = await app.page.evaluate(() => {
    const row = document.querySelector('[data-testid=instance-row]')!.getBoundingClientRect();
    const hit = document.elementFromPoint(row.left + row.width / 3, row.top + row.height / 2);
    return !document.querySelector('[data-testid=instance-row]')!.contains(hit);
  });
  await app.page.keyboard.press('Escape');
  const closes: number[] = [await closedCount()];
  await app.testId('instance-add').click();
  await backdrop();
  closes.push(await closedCount());
  await app.testId('instance-add').click();
  await app.testId('dialog-cancel').click();
  closes.push(await closedCount());
  const openRemove = async (): Promise<void> => {
    await app.testId('instance-row').getByTestId('instance-menu').click();
    await app.testId('instance-remove').click();
    await app.testId('dialog').waitFor();
  };
  await openRemove();
  const removeText = await app.testId('dialog').innerText();
  await app.shot('remove-dialog');
  await app.page.keyboard.press('Escape');
  closes.push(await closedCount());
  await openRemove();
  await backdrop();
  closes.push(await closedCount());
  await openRemove();
  await app.testId('dialog-cancel').click();
  closes.push(await closedCount());
  const rows = await app.testId('instance-row').count();
  log('FT-19', { cls, addText, removeText, closes, rows, rowBlocked });
  expect.soft(cls.every((n) => n > 0)).toBe(true);
  expect.soft(addText).toMatch(/URL[\s\S]*表示名[\s\S]*キャンセル[\s\S]*追加/);
  expect.soft(removeText).toContain('aaa');
  // 計測・体積の計測の取り込みで消える記録が増え、3D モデルの取り込みで残る記録の注記が足された(機能設計 §2.8・§13.15)。
  expect.soft(removeText).toMatch(/ログインの情報[^。]*も消えます/);
  expect.soft(removeText).toContain('3D モデルの記録とファイルはこの PC に残り');
  expect.soft(closes).toEqual([0, 0, 0, 0, 0, 0]);
  expect.soft(rows).toBe(1);
  expect.soft(rowBlocked).toBe(true);
});

test('FT-21 選択中のインスタンスの削除はサイトを閉じて未選択へ戻す', async () => {
  fake = await FakeIvion.start();
  const app = await start({ caseId: 'FT-21' });
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  await app.openSite('Alpha 現場');
  await app.waitSettled();
  await removeInstance(app, 'inst1');
  await app.page.waitForTimeout(500);
  const n0 = fake.records.length;
  const r = { rows: await app.testId('instance-row').count(), title: await app.testId('top-title').innerText(), guide: await app.testId('view-guide').count(), drawn: await app.testId('view-drawn').count(), ...Object.fromEntries(await Promise.all(['site-list', 'dataset-list', 'site-info', 'user-menu'].map(async (id) => [id, await app.testId(id).count()]))) };
  await app.page.waitForTimeout(2000);
  const n1 = fake.records.length;
  log('FT-21', { r, n0, n1 });
  expect.soft(r).toEqual({ rows: 0, title: 'SiteVantage', guide: 1, drawn: 0, 'site-list': 0, 'dataset-list': 0, 'site-info': 0, 'user-menu': 0 });
  expect.soft(n1).toBe(n0);
});

test('FT-22 承認待ちのインスタンスの削除は待ちをやめる', async () => {
  fake = await FakeIvion.start();
  const app = await start({ caseId: 'FT-22' });
  await app.addInstance(fake.F1, 'inst1');
  await app.selectInstance('inst1');
  await app.testId('login-start').click();
  await app.testId('login-waiting').waitFor();
  await app.page.waitForTimeout(3500);
  await removeInstance(app, 'inst1');
  const v0 = count('/api/auth/mandate/validate');
  await app.page.waitForTimeout(7000);
  const v1 = count('/api/auth/mandate/validate');
  const r = { rows: await app.testId('instance-row').count(), sel: await app.page.locator('[data-testid=instance-row].selected').count(), exchange: count('/api/auth/mandate/exchange') };
  log('FT-22', { v0, v1, r });
  expect.soft(v0).toBeGreaterThan(0);
  expect.soft(v1).toBe(v0);
  expect.soft(r).toEqual({ rows: 0, sel: 0, exchange: 0 });
});

test('FT-23 インスタンスの切り替えで表示を閉じ、切り替え先の状態の節を出す', async () => {
  fake = await FakeIvion.start();
  const app = await start({ caseId: 'FT-23' });
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  await app.injectTokens(fake.F2, 'inst2', fake.issueTokens('other'));
  await app.addInstance(fake.FE, 'instE');
  await app.addInstance('https://127.0.0.1:1/none', 'none');
  await app.selectInstance('inst1');
  await app.openSite('Alpha 現場');
  await app.waitSettled();
  const nRed0 = await N(app, RED);
  await app.selectInstance('inst2');
  await app.testId('site-row').first().waitFor();
  await app.page.waitForTimeout(800);
  const a = { title: await app.testId('top-title').innerText(), selRow: await app.page.locator('[data-testid=site-row].selected').count(), drawn: await app.testId('view-drawn').count(), guide: await app.testId('view-guide').count(), nRed: await N(app, RED), sites: await app.testId('site-row').count() };
  await app.selectInstance('inst1');
  await app.openSite('Alpha 現場');
  await app.selectInstance('none');
  await app.page.waitForTimeout(500);
  const b = { login: await app.testId('login-section').count(), siteList: await app.testId('site-list').count(), datasetList: await app.testId('dataset-list').count() };
  await app.selectInstance('inst1');
  await app.testId('site-list').waitFor();
  await app.page.waitForTimeout(800);
  const c = { loginStart: await app.testId('login-start').count(), sites: await app.testId('site-row').count(), selRow: await app.page.locator('[data-testid=site-row].selected').count(), datasetRows: await app.testId('dataset-row').count() };
  log('FT-23', { nRed0, a, b, c });
  expect.soft(nRed0).toBeGreaterThan(0);
  expect.soft(a).toEqual({ title: 'SiteVantage — inst2', selRow: 0, drawn: 0, guide: 1, nRed: 0, sites: 8 });
  expect.soft(b).toEqual({ login: 1, siteList: 0, datasetList: 0 });
  expect.soft(c).toEqual({ loginStart: 0, sites: 8, selRow: 0, datasetRows: 0 });
});

test('FT-24 通信できない状態でも起動でき、設定の変更と接続先の管理ができる', async () => {
  const app = await start({ caseId: 'FT-24' });
  await app.addInstance('http://127.0.0.1:1/iv', 'dead');
  await app.selectInstance('dead');
  await app.testId('theme').click();
  await app.testId('language').click();
  await app.testId('point-size-mode').selectOption('fixed');
  await app.testId('point-size').fill('3');
  await app.page.waitForTimeout(300);
  const s = settingsOf(app);
  await app.testId('instance-row').getByTestId('instance-menu').click();
  await app.testId('instance-remove').click();
  await app.testId('dialog-remove').click();
  // 削除はメインへの通信の後に一覧から消える(押した直後に数えない)。
  await expect(app.testId('instance-row')).toHaveCount(0, { timeout: 10_000 }).catch(() => undefined);
  const rows0 = await app.testId('instance-row').count();
  await app.addInstance('http://127.0.0.1:1/iv', 'dead');
  await app.selectInstance('dead');
  await app.testId('login-start').click();
  await app.testId('login-action-error').waitFor();
  await app.page.waitForTimeout(500);
  const login = await app.testId('login-section').innerText();
  const color = await app.testId('login-action-error').evaluate((e) => getComputedStyle(e).color + '|' + getComputedStyle(e).backgroundColor + '|' + getComputedStyle(e).borderColor);
  await app.shot('network');
  const startEnabled = await app.testId('login-start').isEnabled();
  log('FT-24', { s: { theme: s?.['theme'], language: s?.['language'], pointSize: s?.['pointSize'] }, rows0, login, color, startEnabled });
  expect.soft([s?.['theme'] !== null, s?.['language'], s?.['pointSize']]).toEqual([true, 'en', 3]);
  expect.soft(rows0).toBe(0);
  expect.soft(login).toMatch(/connect|network|通信/i);
  expect.soft(startEnabled).toBe(true);
  await expect.soft(app.testId('user-menu')).toHaveCount(0);
});

test('FT-25 ブラウザの承認でログインし、サイトの一覧が出る', async () => {
  fake = await FakeIvion.start();
  const app = await start({ caseId: 'FT-25' });
  const exchange = fake.inject({ path: '/api/auth/mandate/exchange', action: { type: 'hold' } });
  await app.addInstance(fake.F1, 'inst1');
  await app.selectInstance('inst1');
  await expect.soft(app.testId('login-start')).toBeVisible();
  await expect.soft(app.page.locator('input[type=password]')).toHaveCount(0);
  await app.testId('login-start').click();
  await app.testId('login-waiting').waitFor();
  for (const id of ['login-remaining', 'login-reopen', 'login-cancel']) await expect.soft(app.testId(id)).toBeVisible();
  await app.shot('waiting');
  const url = await opened1(app);
  expect.soft(url).toMatch(new RegExp(`^${fake.F1}\\?mandate=[^&]+&supplicant=SiteVantage$`));
  await app.testId('login-reopen').click();
  expect.soft(await opened1(app)).toBe(url);
  expect.soft(count('/api/auth/mandate/request')).toBe(1);
  const rem1 = await app.testId('login-remaining').innerText();
  await app.page.waitForTimeout(4000);
  const rem2 = await app.testId('login-remaining').innerText();
  const secs = (t: string): number => { const m = /(\d+):(\d\d)/.exec(t)!; return Number(m[1]) * 60 + Number(m[2]); };
  expect.soft(secs(rem2)).toBeLessThan(secs(rem1));
  await expect.poll(() => count('/api/auth/mandate/validate'), { timeout: 30_000 }).toBeGreaterThanOrEqual(4);
  const vt = fake.records.filter((r) => r.subPath === '/api/auth/mandate/validate').map((r) => r.time);
  const gaps = vt.slice(1).map((t, i) => t - vt[i]!);
  expect.soft(gaps.length).toBeGreaterThan(0);
  expect.soft(gaps.every((g) => g >= 2000 && g <= 4000)).toBe(true);
  fake.authorize(url);
  await exchange.waitHeld();
  await app.testId('login-progress').waitFor();
  const onlyProgress = { start: await app.testId('login-start').count(), waiting: await app.testId('login-waiting').count() };
  exchange.release();
  await app.testId('site-row').first().waitFor();
  await expect.soft(app.testId('user-menu')).toContainText('user01');
  for (const path of ['/api/auth/mandate/request', '/api/auth/mandate/validate', '/api/auth/mandate/exchange']) {
    expect.soft(fake.records.filter((r) => r.subPath === path).every((r) => !r.hasAuthorization), path).toBe(true);
  }
  expect.soft(fake.records.filter((r) => r.subPath === '/api/sites').every((r) => r.hasAuthorization)).toBe(true);
  const leaks = await app.findLeaks(fake.secrets());
  log('FT-25', { rem1, rem2, gaps, onlyProgress, leaks });
  expect.soft(onlyProgress).toEqual({ start: 0, waiting: 0 });
  expect.soft(leaks).toEqual([]);
});

test('FT-26 承認待ちを取り消すと確認を止めて未ログインへ戻り、やり直せる', async () => {
  fake = await FakeIvion.start();
  const app = await start({ caseId: 'FT-26' });
  await app.addInstance(fake.F1, 'inst1');
  await app.selectInstance('inst1');
  await app.testId('login-start').click();
  await opened1(app);
  await app.page.waitForTimeout(3500);
  await app.testId('login-cancel').click();
  await app.testId('login-start').waitFor();
  const reason = (await app.testId('login-reason').count()) > 0 ? await app.testId('login-reason').innerText() : null;
  await app.page.waitForTimeout(500);
  const v0 = count('/api/auth/mandate/validate');
  await app.page.waitForTimeout(7000);
  const v1 = count('/api/auth/mandate/validate');
  await app.testId('login-start').click();
  const url = await opened1(app);
  fake.authorize(url);
  await app.testId('site-list').waitFor();
  const req = count('/api/auth/mandate/request');
  log('FT-26', { reason, v0, v1, req });
  expect.soft(v1).toBe(v0);
  expect.soft(req).toBe(2);
});

test('FT-27 承認の期限切れで理由を出して未ログインへ戻る', async () => {
  fake = await FakeIvion.start();
  const app = await start({ caseId: 'FT-27' });
  await app.addInstance(fake.F1, 'inst1');
  fake.setMandateTtl('iv', 8);
  await app.selectInstance('inst1');
  const t0 = Date.now();
  await app.testId('login-start').click();
  await opened1(app);
  await app.testId('login-reason').waitFor();
  const elapsed = Date.now() - t0;
  const r1 = await app.testId('login-reason').innerText();
  fake.setMandateTtl('iv', 600);
  fake.setValidateResponse('iv', { expired: true });
  await app.testId('login-start').click();
  await expect(app.testId('login-waiting')).toHaveCount(0, { timeout: 30_000 });
  await app.testId('login-reason').waitFor();
  const r2 = await app.testId('login-reason').innerText();
  fake.setValidateResponse('iv', null);
  fake.inject({ path: '/api/auth/mandate/validate', action: { type: 'status', status: 410 } });
  await app.testId('login-start').click();
  await expect(app.testId('login-waiting')).toHaveCount(0, { timeout: 30_000 });
  await app.testId('login-reason').waitFor();
  const r3 = await app.testId('login-reason').innerText();
  const startVisible = await app.testId('login-start').isVisible();
  log('FT-27', { elapsed, r1, r2, r3, startVisible });
  expect.soft(elapsed).toBeGreaterThanOrEqual(8000);
  expect.soft(r2).toBe(r1);
  expect.soft(r3).toBe(r1);
  expect.soft(startVisible).toBe(true);
});

test('FT-28 承認の拒否を応答で区別できるときは拒否として知らせる', async () => {
  fake = await FakeIvion.start();
  const app = await start({ caseId: 'FT-28' });
  await app.addInstance(fake.F1, 'inst1');
  await app.selectInstance('inst1');
  const run = async (v: Record<string, unknown>): Promise<string> => {
    fake!.setValidateResponse('iv', v);
    await app.testId('login-start').click();
    await expect(app.testId('login-waiting')).toHaveCount(0, { timeout: 30_000 });
    await app.testId('login-reason').waitFor();
    return app.testId('login-reason').innerText();
  };
  const denied = await run({ denied: true });
  const rejected = await run({ rejected: true });
  const expired = await run({ expired: true });
  log('FT-28', { denied, rejected, expired, exchange: count('/api/auth/mandate/exchange') });
  expect.soft(denied).toContain('拒否');
  expect.soft(rejected).toBe(denied);
  expect.soft(expired).not.toBe(denied);
  expect.soft(count('/api/auth/mandate/exchange')).toBe(0);
});

test('FT-29 開始・交換の失敗と不正な確認の応答はログインの節へ知らせて未ログインへ戻す', async () => {
  fake = await FakeIvion.start();
  const app = await start({ caseId: 'FT-29' });
  await app.addInstance(fake.F1, 'inst1');
  await app.selectInstance('inst1');
  const read = async () => ({ text: await app.testId('left-panel').innerText(), start: await app.testId('login-start').isVisible(), notice: (await app.testId('login-action-error').count()) + (await app.testId('login-reason').count()) });
  const s1 = fake.inject({ path: '/api/auth/mandate/request', action: { type: 'status', status: 500 } });
  await app.testId('login-start').click();
  await app.testId('login-action-error').waitFor();
  const r1 = await read();
  const op1 = (await app.takeOpenedUrls()).length;
  s1.remove();
  const s2 = fake.inject({ path: '/api/auth/mandate/exchange', action: { type: 'status', status: 500 } });
  await app.testId('login-start').click();
  // 待ちの表示を見てから承認する(押した直後の描き直しの前に「ブラウザでログイン」を読んで先へ進まないため)。
  await app.testId('login-waiting').waitFor();
  fake.authorize(await opened1(app));
  await expect(app.testId('login-start')).toBeVisible({ timeout: 30_000 });
  await app.page.waitForTimeout(500);
  const r2 = await read();
  s2.remove();
  const ex0 = count('/api/auth/mandate/exchange');
  fake.setValidateResponse('iv', { exchanged: true });
  await app.testId('login-start').click();
  await opened1(app);
  await expect(app.testId('login-waiting')).toHaveCount(0, { timeout: 30_000 });
  await app.page.waitForTimeout(500);
  const r3 = await read();
  const ex1 = count('/api/auth/mandate/exchange');
  await app.shot('after');
  const leaks = await app.findLeaks(fake.secrets());
  log('FT-29', { r1, op1, r2, r3, ex0, ex1, leaks });
  for (const r of [r1, r2, r3]) {
    expect.soft(r.start).toBe(true);
    expect.soft(r.notice).toBeGreaterThan(0);
  }
  expect.soft(op1).toBe(0);
  expect.soft(ex1).toBe(ex0);
  expect.soft(leaks).toEqual([]);
});

test('FT-30 承認の確認が通信で失敗している間はその旨を出して確認を続ける', async () => {
  fake = await FakeIvion.start();
  const app = await start({ caseId: 'FT-30' });
  await app.addInstance(fake.F1, 'inst1');
  await app.selectInstance('inst1');
  await app.testId('login-start').click();
  const url = await opened1(app);
  const s = fake.inject({ path: '/api/auth/mandate/validate', action: { type: 'status', status: 503 } });
  await app.testId('login-confirm-failing').waitFor();
  const w503 = await app.testId('login-waiting').count();
  s.remove();
  const d = fake.inject({ path: '/api/auth/mandate/validate', action: { type: 'drop' } });
  const v0 = count('/api/auth/mandate/validate');
  await app.page.waitForTimeout(7000);
  const r = { waiting: await app.testId('login-waiting').count(), failing: await app.testId('login-confirm-failing').count(), v0, v1: count('/api/auth/mandate/validate') };
  d.remove();
  fake.authorize(url);
  await app.testId('site-list').waitFor();
  log('FT-30', { w503, r });
  expect.soft(w503).toBe(1);
  expect.soft(r.waiting).toBe(1);
  expect.soft(r.failing).toBe(1);
  expect.soft(r.v1).toBeGreaterThan(r.v0);
  await expect.soft(app.testId('login-confirm-failing')).toHaveCount(0);
});

test('FT-31 承認待ちの間も他の操作ができ、別のインスタンスを見ている間の承認で選択を動かさない', async () => {
  fake = await FakeIvion.start();
  const app = await start({ caseId: 'FT-31' });
  await app.injectTokens(fake.F2, 'inst2', fake.issueTokens('other'));
  await app.addInstance(fake.F1, 'inst1');
  await app.selectInstance('inst1');
  await app.testId('login-start').click();
  const url = await opened1(app);
  const dark0 = await app.page.evaluate(() => document.documentElement.classList.contains('dark'));
  await app.testId('theme').click();
  await app.testId('point-size-mode').selectOption('fixed');
  // 固定の方式のスライダ(1〜5 px)に描き替わるのを待ってから動かし、値が写しに届くのを待って読む(描き替えは次の変更検知の後)。
  await expect(app.testId('point-size')).toHaveAttribute('max', '5');
  await app.testId('point-size').fill('4');
  await expect(app.testId('point-size-value')).toHaveText('4 px', { timeout: 5_000 }).catch(() => undefined);
  const ops = { darkChanged: (await app.page.evaluate(() => document.documentElement.classList.contains('dark'))) !== dark0, size: await app.testId('point-size-value').innerText() };
  await app.selectInstance('inst2');
  await app.testId('site-row').first().waitFor();
  const sites2 = await app.testId('site-row').count();
  fake.authorize(url);
  await app.page.waitForTimeout(6000);
  const r = { sel: await app.page.locator('[data-testid=instance-row].selected').innerText(), title: await app.testId('top-title').innerText(), sites: await app.testId('site-row').count(), exchange: count('/api/auth/mandate/exchange') };
  await app.selectInstance('inst1');
  await app.testId('site-list').waitFor();
  // 利用者の名前は一覧の後に届く(読みが早いと仮の「ログイン中」を読む)。
  await expect(app.testId('user-menu')).toContainText('user01', { timeout: 5_000 }).catch(() => undefined);
  const r2 = { sites: await app.testId('site-row').count(), user: await app.testId('user-menu').innerText(), start: await app.testId('login-start').count() };
  log('FT-31', { ops, sites2, r, r2 });
  expect.soft(ops).toEqual({ darkChanged: true, size: '4 px' });
  expect.soft(r).toEqual({ sel: expect.stringContaining('inst2'), title: 'SiteVantage — inst2', sites: sites2, exchange: 1 });
  expect.soft(r2.sites).toBeGreaterThan(0);
  expect.soft(r2.user).toContain('user01');
  expect.soft(r2.start).toBe(0);
});

test('FT-32 未ログインへ戻った理由の知らせは次の開始か別の選択で消える', async () => {
  fake = await FakeIvion.start();
  const app = await start({ caseId: 'FT-32' });
  await app.addInstance(fake.F1, 'inst1');
  await app.selectInstance('inst1');
  const expire = async (): Promise<void> => {
    fake!.setValidateResponse('iv', { expired: true });
    await app.testId('login-start').click();
    await app.testId('login-reason').waitFor({ timeout: 30_000 });
    await app.takeOpenedUrls();
  };
  await expire();
  await app.addInstance(fake.F2, 'inst2');
  fake.setValidateResponse('iv', null);
  await app.testId('login-start').click();
  await app.testId('login-waiting').waitFor();
  const during = await app.testId('login-reason').count();
  await app.testId('login-cancel').click();
  await expire();
  await app.selectInstance('inst2');
  await app.selectInstance('inst1');
  await app.page.waitForTimeout(500);
  const afterSwitch = await app.testId('login-reason').count();
  log('FT-32', { during, afterSwitch });
  expect.soft(during).toBe(0);
  expect.soft(afterSwitch).toBe(0);
});

test('FT-34 アクセストークンの期限の前に自動で更新し、利用者の操作なしに続く', async () => {
  fake = await FakeIvion.start();
  const app = await start({ caseId: 'FT-34' });
  const tokens = fake.issueTokens('iv', { accessTtlSec: 70 });
  await app.injectTokens(fake.F1, 'inst1', tokens);
  const firstVersion = fake.records.find((r) => r.subPath === '/api/sites')?.tokenVersion ?? null;
  await app.openSite('Alpha 現場');
  await app.page.waitForTimeout(30_000);
  const refreshes = fake.records.filter((r) => r.subPath === '/api/auth/refresh_access_token');
  const mark = fake.records.length;
  await app.openSite('Beta 倉庫');
  await app.openSite('Alpha 現場');
  await app.waitSettled();
  const later = fake.records.slice(mark).filter((r) => r.subPath.startsWith('/api/site'));
  const r = { refreshes: refreshes.length, refreshStatus: refreshes.map((x) => x.status), login: await app.testId('login-section').count(), notice: await app.testId('notice-bar').count(), stalled: await app.testId('refresh-stalled').count(), firstVersion, laterVersions: [...new Set(later.map((x) => x.tokenVersion))] };
  log('FT-34', r);
  expect.soft(r.refreshes).toBe(1);
  expect.soft(r.login + r.notice + r.stalled).toBe(0);
  expect.soft(later.length).toBeGreaterThan(0);
  expect.soft(r.laterVersions.length).toBe(1);
  expect.soft(r.laterVersions[0]).toBeGreaterThan(firstVersion ?? Infinity);
});

test('FT-35 401 は更新の後に 1 回だけやり直し、更新は同時に 1 本にまとめる', async () => {
  fake = await FakeIvion.start();
  const app = await start({ caseId: 'FT-35' });
  await app.injectTokens(fake.F1, 'inst1', fake.issueTokens('iv', { accessTtlSec: null }));
  await app.testId('site-row').first().waitFor();
  fake.inject({ path: '/api/auth/refresh_access_token', delayMs: 1000, action: { type: 'pass' } });
  fake.revokeAccessTokens('iv');
  const mark = fake.records.length;
  // 同じ間に複数の要求を出す: 一覧の再読み込みとサイトを開く。
  await app.testId('sites-reload').click();
  await app.openSite('Alpha 現場');
  await app.openLeftSection('dataset');
  await app.testId('dataset-row').first().waitFor();
  await app.page.waitForTimeout(1500);
  const rec = fake.records.slice(mark).map((r) => `${r.subPath.replace(/\/api\/site\/\d+\//, '/api/site/N/')}:${r.status}`).filter((s) => s.startsWith('/api/'));
  const refresh1 = fake.records.slice(mark).filter((r) => r.subPath === '/api/auth/refresh_access_token').length;
  const opened = await app.testId('dataset-row').count();
  fake.setRejectAllAccess('other', true);
  const mark2 = fake.records.length;
  await app.injectTokens(fake.F2, 'inst2', fake.issueTokens('other')).catch(() => undefined);
  await app.testId('sites-error').waitFor();
  await app.page.waitForTimeout(1500);
  const sites2 = fake.records.slice(mark2).filter((r) => r.subPath === '/api/sites').map((r) => r.status);
  const err = await app.testId('sites-error').innerText();
  log('FT-35', { rec, refresh1, sites2, err });
  expect.soft(refresh1).toBe(1);
  const s401 = rec.filter((s) => s.endsWith(':401'));
  expect.soft(s401.length).toBeGreaterThan(0);
  for (const s of s401) {
    const path = s.slice(0, -4);
    expect.soft(rec.filter((x) => x === `${path}:200`).length, path).toBeGreaterThanOrEqual(1);
    expect.soft(rec.filter((x) => x === `${path}:401`).length, path).toBe(1);
  }
  expect.soft(opened).toBeGreaterThan(0);
  expect.soft(err).toContain('権限がありません');
  expect.soft(sites2).toEqual([401, 401]);
});

test('FT-37 更新の通信の失敗ではログインの状態を保ち、再試行できる', async () => {
  fake = await FakeIvion.start();
  const app = await start({ caseId: 'FT-37' });
  // 更新は期限の 60 秒前に飛ぶ。期限を 90 秒にして、サイトを開いて落ち着いてから(約 30 秒の時点の)更新を失敗させる
  // (65 秒では更新が起動の約 5 秒後に飛び、キャッシュの版の確かめで開くのが遅いと差し替えの前に更新が済んで、次の更新が試験の間に来ない)。
  await app.injectTokens(fake.F1, 'inst1', fake.issueTokens('iv', { accessTtlSec: 90 }));
  await app.openSite('Alpha 現場');
  await app.waitSettled();
  // 接続そのものの失敗(drop)はオフライン(接続できない)になり refresh-stalled を出さない(機能設計 §7.15.1。cache-offline の FT で見る)。
  // ここは応答のある失敗(503)で更新が止まる場合を見る。
  const s = fake.inject({ path: '/api/auth/refresh_access_token', action: { type: 'status', status: 503 } });
  await app.testId('refresh-stalled').waitFor({ timeout: 120_000 });
  const r1 = { inSites: await app.testId('site-list').locator('xpath=..').getByTestId('refresh-stalled').count(), siteRows: await app.testId('site-row').count(), nRed: await N(app, RED), user: await app.testId('user-menu').count(), login: await app.testId('login-section').count() };
  await app.shot('stalled');
  await app.testId('refresh-retry').click();
  await app.page.waitForTimeout(3000);
  const r2 = { stalled: await app.testId('refresh-stalled').count(), login: await app.testId('login-section').count(), nRed: await N(app, RED) };
  s.remove();
  await app.testId('refresh-retry').click();
  await expect.soft(app.testId('refresh-stalled')).toHaveCount(0, { timeout: 30_000 });
  const mark = fake.records.length;
  await app.testId('sites-reload').click();
  await app.page.waitForTimeout(1500);
  const after = fake.records.slice(mark).filter((r) => r.subPath === '/api/sites').map((r) => r.status);
  log('FT-37', { r1, r2, after });
  expect.soft(r1.inSites).toBe(1);
  expect.soft(r1.siteRows).toBeGreaterThan(0);
  expect.soft(r1.nRed).toBeGreaterThan(0);
  expect.soft([r1.user, r1.login]).toEqual([1, 0]);
  expect.soft(r2.stalled).toBe(1);
  expect.soft(r2.login).toBe(0);
  expect.soft(r2.nRed).toBeGreaterThan(0);
  expect.soft(after).toEqual([200]);
});
