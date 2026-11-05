// 機能試験 FT-42〜FT-51・FT-90 のうち偽 IVION のもの(test-functional/site-dataset.yml)。kke の FT-44・FT-50 は ft-kke.spec.ts。
import { rmSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { FakeIvion } from './fake-ivion/server.ts';
import { type AppHandle, type LaunchOptions, AppHandle as Handle } from './support/app.ts';
import { D, JA_ENV, N } from './support/ft.ts';
import { BLUE, GREEN, RED } from './support/pixels.ts';

let fake: FakeIvion | null = null;
const apps: AppHandle[] = [];

async function start(o: LaunchOptions): Promise<AppHandle> {
  const h = new Handle({ ...o, extraEnv: { ...JA_ENV, ...o.extraEnv } });
  rmSync(h.workDir, { recursive: true, force: true });
  await h.launch();
  apps.push(h);
  return h;
}
async function restart(id: string): Promise<{ app: AppHandle; fake: FakeIvion }> {
  for (const a of apps.splice(0)) await a.cleanup();
  await fake?.stop();
  fake = await FakeIvion.start();
  return { app: await start({ caseId: id }), fake };
}

test.afterEach(async () => {
  for (const a of apps.splice(0)) await a.cleanup();
  await fake?.stop();
  fake = null;
});

const log = (id: string, o: unknown): void => console.log(`[${id}] ${JSON.stringify(o)}`);
const ALL = ['Alpha 現場', 'Beta 倉庫', 'Deep 棟', 'Large 敷地', 'Near 基準', 'Proxy 棟', 'Visibility 棟', '遠方 Far'];
const toggleOf = (app: AppHandle, label: string) => app.testId('dataset-row').filter({ hasText: label }).getByTestId('dataset-toggle');

test('FT-42 サイトを名前の昇順に一覧し、部分一致で絞り込む', async () => {
  fake = await FakeIvion.start();
  const app = await start({ caseId: 'FT-42' });
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  await app.testId('site-row').first().waitFor();
  const rows = await app.testId('site-row').allInnerTexts();
  const sites0 = fake.records.filter((r) => r.subPath === '/api/sites').length;
  await app.testId('site-filter').fill('ALP');
  const alp = await app.testId('site-row').allInnerTexts();
  await app.testId('site-filter').fill('棟');
  const mune = await app.testId('site-row').allInnerTexts();
  await app.testId('site-filter').fill('');
  await expect.poll(() => app.testId('site-row').count(), { timeout: 5000 }).toBe(8).catch(() => undefined);
  const back = await app.testId('site-row').allInnerTexts();
  const filterValue = await app.testId('site-filter').inputValue();
  const r = { rows, alp, mune, back, filterValue, sites0, sites1: fake.records.filter((r) => r.subPath === '/api/sites').length, other: fake.records.filter((r) => r.instance !== 'iv').length };
  log('FT-42', r);
  expect.soft(rows).toEqual(ALL);
  expect.soft(alp).toEqual(['Alpha 現場']);
  expect.soft(mune).toEqual(['Deep 棟', 'Proxy 棟', 'Visibility 棟']);
  expect.soft(back).toEqual(ALL);
  expect.soft(r.sites1).toBe(r.sites0);
  expect.soft(r.other).toBe(0);
});

test('FT-43 読み込み中・0 件・絞り込みで 0 件を別の文言で出す', async () => {
  fake = await FakeIvion.start();
  const app = await start({ caseId: 'FT-43' });
  const h = fake.inject({ instance: 'iv', path: '/api/sites', action: { type: 'hold' } });
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  await h.waitHeld();
  await app.testId('sites-status').waitFor();
  const loading = await app.testId('sites-status').innerText();
  h.release();
  await app.testId('site-row').first().waitFor();
  const afterLoad = await app.testId('sites-status').count();
  await app.testId('site-filter').fill('zzz');
  const noMatch = await app.testId('sites-status').innerText();
  await app.injectTokens(fake.FE, 'instE', fake.issueTokens('empty'));
  // 前のインスタンスの絞り込みの文言が残っている間に読まない(切り替えの描き直しを待つ)。
  await expect(app.testId('sites-status')).not.toHaveText(noMatch, { timeout: 10_000 }).catch(() => undefined);
  const empty = await app.testId('sites-status').innerText();
  log('FT-43', { loading, afterLoad, noMatch, empty });
  expect.soft(new Set([loading, noMatch, empty]).size).toBe(3);
  expect.soft([loading, noMatch, empty].every((s) => s.trim() !== '')).toBe(true);
  expect.soft(afterLoad).toBe(0);
});

test('FT-45 別のサイトへ切り替えると前の取得を取り消して点を捨て、遅れて届いた結果を描かない', async () => {
  fake = await FakeIvion.start();
  const app = await start({ caseId: 'FT-45' });
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  const h = fake.inject({ dataset: 'D1', file: 'octree.bin', action: { type: 'hold' } });
  await app.openSite('Alpha 現場');
  await h.waitHeld();
  const held = [...h.held()];
  await app.openSite('Beta 倉庫');
  await expect.soft.poll(() => held.every((r) => r.aborted), { timeout: 10_000 }).toBe(true);
  await app.waitSettled();
  h.release();
  await app.page.waitForTimeout(5000);
  const r = { aborted: held.map((x) => x.aborted), nRed: await N(app, RED), nBlue: await N(app, BLUE), drawn: await app.drawnPoints(), title: await app.testId('top-title').innerText(), sel: await app.page.locator('[data-testid=site-row].selected').innerText(), rows: await app.testId('dataset-row').allInnerTexts() };
  await app.shot('beta');
  log('FT-45', r);
  expect.soft(r.nRed).toBe(0);
  expect.soft(r.nBlue).toBeGreaterThan(0);
  expect.soft(r.drawn).toBe(9000);
  expect.soft(r.title).toBe('SiteVantage — inst1 / Beta 倉庫');
  expect.soft(r.sel).toBe('Beta 倉庫');
  expect.soft(r.rows).toEqual(['blue']);
});

async function alphaRows(app: AppHandle) {
  await app.openLeftSection('dataset');
  const rows = await app.testId('dataset-row').allInnerTexts();
  const checked = await app.testId('dataset-toggle').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).checked));
  const unavailable = await app.testId('dataset-row').evaluateAll((els) => els.filter((e) => e.classList.contains('unavailable')).map((e) => ({ text: (e as HTMLElement).innerText, toggle: e.querySelector('[data-testid=dataset-toggle]') !== null, retry: e.querySelector('[data-testid=dataset-retry]') !== null })));
  const head = await app.testId('dataset-list').locator('xpath=preceding-sibling::div[contains(@class,"panel-head")][1]').innerText();
  return { rows, checked, unavailable, head };
}

test('FT-46 サイトを開くと表示できる全データセットが表示になり、右パネルに情報が出る', async () => {
  fake = await FakeIvion.start();
  const app = await start({ caseId: 'FT-46' });
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  await app.openSite('Alpha 現場');
  await app.waitSettled();
  const a = await alphaRows(app);
  await app.openLeftSection('site');
  const info = await app.testId('site-info').innerText();
  log('FT-46', { ...a, info });
  expect.soft(a.checked).toEqual([true, true]);
  expect.soft(a.rows.filter((r) => r === '赤の棟' || r === 'green').length).toBe(2);
  expect.soft(a.head).toBe('データセット(2 / 5)');
  const by = (n: string) => a.unavailable.find((u) => new RegExp(`(^|\\n)${n} —`).test(u.text));
  expect.soft(by('e57')?.text).toContain('ストリーミング');
  expect.soft(by('noref')?.text).toContain('サイトへの変換');
  expect.soft(by('plain')?.text).toContain('表示できません');
  expect.soft(a.unavailable.length).toBe(3);
  expect.soft(a.unavailable.every((u) => !u.toggle && !u.retry)).toBe(true);
  expect.soft(info).toMatch(/名前\s+Alpha 現場/);
  expect.soft(info).toMatch(/説明\s+試験の現場/);
  expect.soft(info).toMatch(/ID\s+101/);
  expect.soft(info).toMatch(/表示 2 \/ 全 5/);
  expect.soft(info).toMatch(/総点数\s+18,000/);
  expect.soft(info).toContain('56.0 × 16.0 × 16.0');
});

test('FT-47 版の判定(古い版は全部表示できない・11.9.5 は可・読めないときは飛ばす)', async () => {
  let { app, fake: f } = await restart('FT-47-a');
  f.setVersion('iv', '11.9.4');
  await app.loginWithMandate(f, f.F1, 'inst1');
  await app.openSite('Alpha 現場');
  await app.openLeftSection('dataset');
  await app.testId('dataset-row').first().waitFor();
  await app.page.waitForTimeout(3000);
  const old = { ...(await alphaRows(app)), signed: f.records.filter((r) => r.subPath.endsWith('/signed/url')).length };
  ({ app, fake: f } = await restart('FT-47-b'));
  f.setVersion('iv', null);
  await app.loginWithMandate(f, f.F1, 'inst1');
  await app.openSite('Alpha 現場');
  await app.waitSettled();
  const v404 = { ...(await alphaRows(app)), nRed: await N(app, RED), nGreen: await N(app, GREEN), drawn: await app.drawnPoints() };
  ({ app, fake: f } = await restart('FT-47-c'));
  await app.loginWithMandate(f, f.F1, 'inst1');
  await app.openSite('Alpha 現場');
  await app.waitSettled();
  const v595 = { ...(await alphaRows(app)), nRed: await N(app, RED), nGreen: await N(app, GREEN) };
  log('FT-47', { old, v404, v595 });
  expect.soft(old.unavailable.length).toBe(5);
  expect.soft(old.unavailable.every((u) => u.text.includes('版が古い'))).toBe(true);
  expect.soft(old.signed).toBe(0);
  for (const v of [v404, v595]) {
    expect.soft(v.head).toBe('データセット(2 / 5)');
    expect.soft(v.unavailable.length).toBe(3);
    expect.soft(v.checked).toEqual([true, true]);
    expect.soft(v.nRed).toBeGreaterThan(0);
    expect.soft(v.nGreen).toBeGreaterThan(0);
  }
});

test('FT-48 データセットを消すと点を描かず、出し直すと読み直さずに戻る', async () => {
  fake = await FakeIvion.start();
  const app = await start({ caseId: 'FT-48' });
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  await app.openSite('Alpha 現場');
  await app.waitSettled();
  const octree = (): number => fake!.records.filter((r) => r.file === 'octree.bin').length;
  await app.openLeftSection('site');
  const s0 = { nRed: await N(app, RED), nGreen: await N(app, GREEN), oct: octree() };
  await app.openLeftSection('dataset');
  await toggleOf(app, 'green').uncheck();
  await app.waitSettled();
  const read = async () => ({ nGreen: await N(app, GREEN), nRed: await N(app, RED), drawn: await app.drawnPoints(), head: (await alphaRows(app)).head, info: await app.testId('site-info').innerText(), oct: octree() });
  const s1 = await read();
  await app.openLeftSection('dataset');
  await toggleOf(app, 'green').check();
  await app.waitSettled();
  const s2 = await read();
  log('FT-48', { s0, s1, s2 });
  expect.soft(s1.nGreen).toBe(0);
  expect.soft(s1.nRed).toBeGreaterThan(0);
  expect.soft(s1.drawn).toBe(9000);
  expect.soft(s1.head).toBe('データセット(1 / 5)');
  expect.soft(s1.info).toContain('表示 1 / 全 5');
  expect.soft(s2.nGreen).toBeGreaterThan(0);
  expect.soft(s2.drawn).toBe(18000);
  expect.soft(s2.head).toBe('データセット(2 / 5)');
  expect.soft(s2.info).toContain('表示 2 / 全 5');
  expect.soft(s2.oct).toBe(s0.oct);
});

test('FT-49 読み込み中にデータセットを消すと進行中の取得を取り消し、出し直すと選択に戻る', async () => {
  fake = await FakeIvion.start();
  const app = await start({ caseId: 'FT-49' });
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  // 版の確かめの HEAD(キャッシュ。詳細設計 §8.6)は止めず、ノードの GET だけを止める(HEAD を止めるとデータセットを開く手前で止まり、ノードの取得の取り消しを見られない)。
  const h = fake.inject({ method: 'GET', dataset: 'D2', file: 'octree.bin', action: { type: 'hold' } });
  await app.openSite('Alpha 現場');
  await h.waitHeld();
  const held = [...h.held()];
  const d2 = (): number => fake!.records.filter((r) => r.dataset === 'D2' && r.file === 'octree.bin' && r.method === 'GET').length;
  await app.openLeftSection('dataset');
  await toggleOf(app, 'green').uncheck();
  await expect.soft.poll(() => held.every((r) => r.aborted), { timeout: 10_000 }).toBe(true);
  const n0 = d2();
  h.release();
  await app.page.waitForTimeout(3000);
  const s1 = { aborted: held.map((r) => r.aborted), newReq: d2() - n0, nGreen: await N(app, GREEN) };
  await app.openLeftSection('dataset');
  await toggleOf(app, 'green').check();
  await app.waitSettled();
  const s2 = { newReq: d2() - n0, nGreen: await N(app, GREEN), drawn: await app.drawnPoints() };
  log('FT-49', { s1, s2 });
  expect.soft(s1.newReq).toBe(0);
  expect.soft(s1.nGreen).toBe(0);
  expect.soft(s2.newReq).toBeGreaterThan(0);
  expect.soft(s2.nGreen).toBeGreaterThan(0);
  expect.soft(s2.drawn).toBe(18000);
});

test('FT-51 ログアウトと更新の拒否で読み込み途中の結果を捨てる', async () => {
  fake = await FakeIvion.start();
  const app = await start({ caseId: 'FT-51' });
  await app.injectTokens(fake.F1, 'inst1', fake.issueTokens('iv'));
  // hold は 2 本だけ。偽 IVION は API とデータが同じオリジンで、D1 の読み込みを全部 hold にすると Chromium の 1 ホストあたりの接続(6 本)が
  // 埋まり、sites と refresh_access_token の要求が送られずに止まる(2026-11-03 FT-51 の切り分け)。
  // ノードの GET だけを止める(版の確かめの HEAD を止めるとデータセットを開く手前で止まる。FT-49 と同じ)。
  let h = fake.inject({ method: 'GET', dataset: 'D1', file: 'octree.bin', count: 2, action: { type: 'hold' } });
  await app.openSite('Alpha 現場');
  await h.waitHeld(2);
  let held = [...h.held()];
  await app.testId('user-menu').click();
  await app.testId('logout').click();
  await expect.soft.poll(() => held.every((r) => r.aborted), { timeout: 10_000 }).toBe(true);
  h.release();
  await app.page.waitForTimeout(3000);
  const read = async () => ({ aborted: held.map((r) => r.aborted), nRed: await N(app, RED), drawn: await app.testId('view-drawn').count(), failed: await app.testId('view-failed').count(), notice: await app.testId('notice-bar').count(), login: await app.testId('login-section').count(), loginText: await app.testId('login-section').innerText().catch(() => '') });
  const a = await read();
  await app.setTokens(fake.F1, fake.issueTokens('iv'));
  await app.selectInstance('inst1');
  await app.testId('site-row').first().waitFor();
  h = fake.inject({ method: 'GET', dataset: 'D1', file: 'octree.bin', count: 2, action: { type: 'hold' } });
  await app.openSite('Alpha 現場');
  await h.waitHeld(2);
  held = [...h.held()];
  fake.inject({ path: '/api/auth/refresh_access_token', action: { type: 'status', status: 401 } });
  fake.revokeAccessTokens('iv');
  const markB = fake.records.length;
  await app.testId('sites-reload').click();
  await app.testId('login-section').waitFor({ timeout: 20_000 }).catch(() => undefined);
  log('FT-51-b-api', fake.records.slice(markB).filter((r) => r.subPath.startsWith('/api/')).map((r) => `${r.subPath}:${r.status}:${r.dropped ? 'drop' : ''}:${r.aborted ? 'abort' : ''}`));
  await expect.soft.poll(() => held.every((r) => r.aborted), { timeout: 10_000 }).toBe(true);
  h.release();
  await app.page.waitForTimeout(3000);
  const b = await read();
  log('FT-51', { a, b });
  for (const x of [a, b]) {
    expect.soft(x.nRed).toBe(0);
    expect.soft(x.failed).toBe(0);
    expect.soft(x.notice).toBe(0);
    expect.soft(x.login).toBe(1);
    expect.soft(x.loginText).not.toContain('取り消しました');
  }
});

test('FT-90 サイトの一覧の再読み込み', async () => {
  fake = await FakeIvion.start();
  const app = await start({ caseId: 'FT-90' });
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  await app.openSite('Alpha 現場');
  await app.waitSettled();
  const style = (id: string) => app.testId(id).evaluate((e) => { const c = getComputedStyle(e); return { w: c.width, h: c.height, b: c.borderTopWidth + ' ' + c.borderTopStyle + ' ' + c.borderTopColor, r: c.borderRadius, color: c.color, bg: c.backgroundColor }; });
  const attrs = async () => ({ title: await app.testId('sites-reload').getAttribute('title'), aria: await app.testId('sites-reload').getAttribute('aria-label'), text: (await app.testId('sites-reload').innerText()).trim(), svg: await app.testId('sites-reload').locator('svg').count() });
  const ja = await attrs();
  const sReload = await style('sites-reload');
  const sAdd = await style('instance-add');
  await app.testId('language').click();
  await expect.poll(async () => (await attrs()).aria, { timeout: 5000 }).not.toBe(ja.aria).catch(() => undefined);
  await app.page.waitForTimeout(1000);
  const en = await attrs();
  await app.testId('language').click();
  const sites = (): number => fake!.records.filter((r) => r.subPath === '/api/sites').length;
  const datasets = (): number => fake!.records.filter((r) => r.subPath.endsWith('/datasets')).length;
  const h = fake.inject({ instance: 'iv', path: '/api/sites', action: { type: 'hold' } });
  const n0 = sites();
  await app.testId('sites-reload').click();
  await h.waitHeld();
  await expect.poll(() => app.testId('sites-reload').isDisabled(), { timeout: 3000 }).toBe(true).catch(() => undefined);
  const disabled = await app.testId('sites-reload').isDisabled();
  const stateDuringHold = { rows: await app.testId('site-row').count(), status: (await app.testId('sites-status').count()) > 0 ? await app.testId('sites-status').innerText() : null };
  h.release();
  await expect(app.testId('sites-reload')).toBeEnabled();
  const n1 = sites();
  await app.testId('sites-reload').click();
  await expect(app.testId('sites-reload')).toBeEnabled();
  await app.page.waitForTimeout(300);
  const n2 = sites();
  const s5 = fake.inject({ instance: 'iv', path: '/api/sites', action: { type: 'status', status: 500 } });
  const before = await app.canvasShot();
  const ds0 = datasets();
  const rows0 = await app.testId('dataset-row').allInnerTexts();
  await app.testId('sites-reload').click();
  await app.testId('sites-error').waitFor();
  await app.page.waitForTimeout(500);
  const after = await app.canvasShot();
  const e = { err: await app.testId('sites-error').innerText(), retry: await app.testId('sites-retry').count(), rows: await app.testId('site-row').count(), sel: await app.page.locator('[data-testid=site-row].selected').innerText(), title: await app.testId('top-title').innerText(), ds: await app.testId('dataset-row').allInnerTexts(), d: D(before.image, after.image), dsReq: datasets() - ds0 };
  await app.shot('500');
  s5.remove();
  await app.testId('sites-reload').click();
  await expect.soft(app.testId('sites-error')).toHaveCount(0);
  const ok = await app.testId('site-row').count();
  const leaks = await app.findLeaks(fake.secrets());
  log('FT-90', { ja, en, sReload, sAdd, disabled, stateDuringHold, n0, n1, n2, e, ok, leaks });
  expect.soft(ja.title).toBe(ja.aria);
  expect.soft(en.title).toBe(en.aria);
  expect.soft(ja.title).not.toBe(en.title);
  expect.soft(ja.text).toBe('');
  expect.soft(ja.svg).toBe(1);
  expect.soft(sReload).toEqual(sAdd);
  expect.soft(disabled).toBe(true);
  expect.soft([n1 - n0, n2 - n1]).toEqual([1, 1]);
  expect.soft(e.err).toContain('サーバのエラーです');
  expect.soft(e.retry).toBe(1);
  expect.soft(e.rows).toBe(8);
  expect.soft(e.sel).toBe('Alpha 現場');
  expect.soft(e.title).toBe('SiteVantage — inst1 / Alpha 現場');
  expect.soft(e.ds).toEqual(rows0);
  expect.soft(e.d).toBeLessThanOrEqual(0.5);
  expect.soft(e.dsReq).toBe(0);
  expect.soft(ok).toBe(8);
  expect.soft(leaks).toEqual([]);
});
