// 機能試験 FT-71〜FT-88(test-functional/failure-guard.yml)。FT-80 は環境 K なので ft-envk.spec.ts、FT-89 はパッケージで別に流す。FT-88 は窓を管理するものが要るので run-ft.sh --wm で流す(環境 W)。
import { spawn } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { FakeIvion } from './fake-ivion/server.ts';
import { APP_ROOT, type AppHandle, type LaunchOptions, AppHandle as Handle } from './support/app.ts';
import { JA_ENV, N, settingsOf, waitStill, wheel } from './support/ft.ts';
import { BLUE, GREEN, RED } from './support/pixels.ts';
import { closeDisplaySettings, openDisplayDetail, openQualityDetail } from './support/display.ts';

let fake: FakeIvion | null = null;
const extra: FakeIvion[] = [];
const apps: AppHandle[] = [];

async function start(o: LaunchOptions): Promise<AppHandle> {
  const h = new Handle({ ...o, extraEnv: { ...JA_ENV, ...o.extraEnv } });
  rmSync(h.workDir, { recursive: true, force: true });
  await h.launch();
  apps.push(h);
  return h;
}
async function fresh(id: string, login = true): Promise<AppHandle> {
  for (const a of apps.splice(0)) await a.cleanup();
  await fake?.stop();
  fake = await FakeIvion.start();
  const app = await start({ caseId: id });
  if (login) await app.loginWithMandate(fake, fake.F1, 'inst1');
  return app;
}

test.afterEach(async () => {
  for (const a of apps.splice(0)) await a.cleanup();
  await fake?.stop();
  fake = null;
  for (const f of extra.splice(0)) await f.stop();
});

const log = (id: string, o: unknown): void => console.log(`[${id}] ${JSON.stringify(o)}`);
const head = (app: AppHandle) => app.testId('dataset-list').locator('xpath=preceding-sibling::div[contains(@class,"panel-head")][1]').innerText();

test('FT-71 サイトの一覧の失敗が種別で見分けられ、再試行で回復する', async () => {
  const app = await fresh('FT-71', false);
  await app.injectTokens(fake!.F1, 'inst1', fake!.issueTokens('iv'));
  await app.injectTokens(fake!.F2, 'inst2', fake!.issueTokens('other'));
  const out: Record<string, { text: string; retry: number; reqs: number }> = {};
  let rule: { remove(): void } | null = null;
  // 接続そのものの失敗(drop)は sites-error でなくオフライン(機能設計 §7.15.1)。先に見て、残りは応答のある失敗として順に見る。
  rule = fake!.inject({ instance: 'other', path: '/api/sites', action: { type: 'drop' } });
  await app.selectInstance('inst1');
  await app.testId('site-row').first().waitFor();
  await app.selectInstance('inst2');
  await app.testId('sites-offline').waitFor();
  const offline = { badge: await app.testId('offline-badge').count(), error: await app.testId('sites-error').count(), rows: await app.testId('site-row').count() };
  rule.remove();
  rule = null;
  // サイトを開いていないので状態行の「再接続を試す」は無い。サイトの再読み込みでも更新を試して戻る(機能設計 §7.15.1)。
  await app.testId('sites-reload').click();
  await expect.soft(app.testId('sites-offline')).toHaveCount(0);
  const cases: [string, Parameters<FakeIvion['inject']>[0]['action']][] = [['403', { type: 'status', status: 403 }], ['404', { type: 'status', status: 404 }], ['500', { type: 'status', status: 500 }], ['429', { type: 'status', status: 429 }], ['json', { type: 'corruptJson' }]];
  for (const [k, action] of cases) {
    rule?.remove();
    rule = fake!.inject({ instance: 'other', path: '/api/sites', action });
    await app.selectInstance('inst1');
    await app.testId('site-row').first().waitFor();
    const n0 = fake!.records.filter((r) => r.instance === 'other' && r.subPath === '/api/sites').length;
    await app.selectInstance('inst2');
    await app.testId('sites-error').waitFor();
    await app.page.waitForTimeout(1500);
    const rs = fake!.records.filter((r) => r.instance === 'other' && r.subPath === '/api/sites').slice(n0);
    out[k] = { text: await app.testId('sites-error').innerText(), retry: await app.testId('sites-retry').count(), reqs: rs.length, gapsMs: rs.slice(1).map((r, i) => r.time - rs[i]!.time), dropped: rs.map((r) => r.dropped), socketIdx: rs.map((r) => r.socketRequestIndex) } as never;
  }
  rule?.remove();
  await app.testId('sites-retry').click();
  await expect.soft(app.testId('sites-error')).toHaveCount(0);
  const rows = await app.testId('site-row').count();
  const leaks = await app.findLeaks(fake!.secrets());
  log('FT-71', { offline, out, rows, leaks });
  expect.soft(offline).toEqual({ badge: 1, error: 0, rows: 0 });
  const t = (k: string): string => out[k]!.text;
  expect.soft(new Set(['403', '404', '500', 'json'].map(t)).size).toBe(4);
  expect.soft(t('429')).toBe(t('500'));
  for (const v of Object.values(out)) {
    expect.soft(v.retry).toBe(1);
    expect.soft(v.reqs).toBe(1);
    expect.soft(v.text).not.toMatch(/https?:|SVSECRET/);
  }
  expect.soft(rows).toBe(8);
  expect.soft(leaks).toEqual([]);
});

test('FT-72 証明書の検証に失敗する接続先は接続せずに証明書の失敗として知らせる', async () => {
  const tls = await FakeIvion.start({ tls: true });
  extra.push(tls);
  const app = await fresh('FT-72', false);
  const url = `${tls.origin}/iv`;
  await app.addInstance(url, 'tls');
  await app.selectInstance('tls');
  await app.testId('login-start').click();
  await app.testId('login-action-error').waitFor();
  const a = await app.testId('login-action-error').innerText();
  const recA = tls.records.length;
  const b = await fresh('FT-72-b', false);
  await b.addInstance(url, 'tls');
  await b.setTokens(url, tls.issueTokens('iv'));
  await b.selectInstance('tls');
  await b.testId('sites-error').waitFor();
  const e1 = await b.testId('sites-error').innerText();
  await b.testId('sites-retry').click();
  await b.page.waitForTimeout(3000);
  const e2 = await b.testId('sites-error').innerText();
  log('FT-72', { a, recA, e1, e2, rec: tls.records.length });
  expect.soft(a).toContain('証明書');
  expect.soft(a).not.toContain('通信できません');
  expect.soft(e1).toContain('証明書');
  expect.soft(e2).toBe(e1);
  expect.soft(tls.records.length).toBe(0);
});

test('FT-73 データセットの一覧の失敗でサイトの選択を保ち、再試行で回復する', async () => {
  const app = await fresh('FT-73');
  const s = fake!.inject({ path: '/api/site/101/datasets', action: { type: 'status', status: 500 } });
  await app.openSite('Alpha 現場');
  await app.openLeftSection('dataset');
  await app.testId('datasets-error').waitFor();
  const a = { err: await app.testId('datasets-error').innerText(), retry: await app.testId('datasets-retry').count(), sel: await app.page.locator('[data-testid=site-row].selected').innerText(), title: await app.testId('top-title').innerText() };
  s.remove();
  await app.testId('datasets-retry').click();
  await app.testId('dataset-toggle').first().waitFor();
  await app.waitSettled();
  const b = { err: await app.testId('datasets-error').count(), nRed: await N(app, RED), nGreen: await N(app, GREEN) };
  log('FT-73', { a, b });
  expect.soft(a.retry).toBe(1);
  expect.soft(a.sel).toBe('Alpha 現場');
  expect.soft(a.title).toBe('SiteVantage — inst1 / Alpha 現場');
  expect.soft(b.err).toBe(0);
  expect.soft(b.nRed).toBeGreaterThan(0);
  expect.soft(b.nGreen).toBeGreaterThan(0);
});

test('FT-74 署名付き URL・metadata・階層の根の失敗はその行だけに出て、他のデータセットを描き続ける', async () => {
  const variants: [string, Parameters<FakeIvion['inject']>[0]][] = [
    ['signed', { dataset: 'D2', path: '/api/site/101/storage', action: { type: 'status', status: 500 } }],
    ['metadata', { dataset: 'D2', layer: 'cloud', file: 'metadata.json', action: { type: 'status', status: 404 } }],
    ['hierarchy', { dataset: 'D2', layer: 'cloud', file: 'hierarchy.bin', action: { type: 'status', status: 500 } }],
  ];
  const out: Record<string, unknown> = {};
  for (const [k, rule] of variants) {
    const app = await fresh(`FT-74-${k}`);
    const s = fake!.inject(rule);
    await app.openSite('Alpha 現場');
    await app.openLeftSection('dataset');
    await app.testId('dataset-retry').waitFor();
    await app.waitSettled();
    const a = { row: await app.testId('dataset-row').filter({ has: app.testId('dataset-retry') }).innerText(), retries: await app.testId('dataset-retry').count(), nRed: await N(app, RED), nGreen: await N(app, GREEN), head: await head(app), signed: fake!.records.filter((r) => r.dataset === 'D2' && r.subPath.endsWith('/signed/url')).length, hier: fake!.records.filter((r) => r.dataset === 'D2' && r.file === 'hierarchy.bin').length };
    s.remove();
    await app.testId('dataset-retry').click();
    await expect(app.testId('dataset-retry')).toHaveCount(0);
    await app.waitSettled();
    const b = { nGreen: await N(app, GREEN), head: await head(app) };
    out[k] = { a, b };
    expect.soft(a.row, k).toContain('green');
    expect.soft(a.retries, k).toBe(1);
    expect.soft(a.nRed, k).toBeGreaterThan(0);
    expect.soft(a.nGreen, k).toBe(0);
    expect.soft(a.head, k).toBe('データセット(1 / 5)');
    expect.soft(b.nGreen, k).toBeGreaterThan(0);
    expect.soft(b.head, k).toBe('データセット(2 / 5)');
    if (k === 'signed') expect.soft(a.signed).toBe(1);
    if (k === 'hierarchy') expect.soft(a.hier).toBe(4);
  }
  log('FT-74', out);
});

test('FT-75 ノードの失敗を自動で再試行の後に状態行へ数え、読めた点を描き続け、再試行で消える', async () => {
  const app = await fresh('FT-75');
  let s = fake!.inject({ dataset: 'D1', file: 'octree.bin', node: 'r0', action: { type: 'status', status: 503 } });
  await app.openSite('Alpha 現場');
  await app.testId('view-failed').waitFor();
  await app.waitSettled();
  const a = { failed: await app.testId('view-failed').innerText(), retry: await app.testId('view-retry').count(), drawn: await app.drawnPoints(), nRed: await N(app, RED), nGreen: await N(app, GREEN), dialog: await app.testId('dialog').count(), status: await app.testId('view-drawn').locator('xpath=..').innerText() };
  await app.shot('failed');
  const r0 = () => fake!.records.filter((r) => r.dataset === 'D1' && r.node === 'r0' && r.layer === 'cloud');
  const t1 = r0().map((r) => r.time);
  s.remove();
  s = fake!.inject({ dataset: 'D1', file: 'octree.bin', node: 'r0', action: { type: 'drop' } });
  await app.testId('view-retry').click();
  await expect.poll(() => r0().length, { timeout: 60_000 }).toBeGreaterThanOrEqual(t1.length + 4);
  await app.page.waitForTimeout(2000);
  await app.testId('view-failed').waitFor();
  const t2 = r0().map((r) => r.time).slice(t1.length);
  s.remove();
  await app.testId('view-retry').click();
  await app.waitSettled();
  const c = { drawn: await app.drawnPoints(), failed: await app.testId('view-failed').count(), retry: await app.testId('view-retry').count() };
  const gaps = (t: number[]) => t.slice(1).map((x, i) => x - t[i]!);
  log('FT-75', { a, t1: gaps(t1), t2: gaps(t2), n1: t1.length, n2: t2.length, socketIdx2: r0().slice(t1.length).map((r) => r.socketRequestIndex), c });
  expect.soft(a.failed).toContain('1');
  expect.soft(a.retry).toBe(1);
  expect.soft(a.drawn).toBe(17000);
  expect.soft(a.nRed).toBeGreaterThan(0);
  expect.soft(a.nGreen).toBeGreaterThan(0);
  expect.soft(a.dialog).toBe(0);
  expect.soft(t1.length).toBe(4);
  const g1 = gaps(t1);
  expect.soft(g1.every((g, i) => i === 0 || g > g1[i - 1]!)).toBe(true);
  expect.soft(t2.length).toBe(4);
  expect.soft(c).toEqual({ drawn: 18000, failed: 0, retry: 0 });
});

test('FT-76 Range の契約違反は受信を打ち切ってノードの失敗にし、再試行しない', async () => {
  const out: Record<string, unknown> = {};
  const apparentBytes = 2 ** 30;
  const variants: [string, Parameters<FakeIvion['inject']>[0]['action']][] = [['full200', { type: 'full200', apparentBytes }], ['shift', { type: 'shiftContentRange' }], ['short', { type: 'shortBody' }], ['long', { type: 'longBody' }], ['brotli', { type: 'corruptBrotli' }], ['wrongLen', { type: 'wrongDecompressedLength' }]];
  for (const [k, action] of variants) {
    const app = await fresh(`FT-76-${k}`);
    fake!.inject({ dataset: 'D1', file: 'octree.bin', node: 'r0', action });
    await app.openSite('Alpha 現場');
    await app.testId('view-failed').waitFor();
    await app.waitSettled();
    await app.page.waitForTimeout(2000);
    const hit = fake!.records.filter((r) => r.dataset === 'D1' && r.node === 'r0' && r.layer === 'cloud');
    const r = { failed: await app.testId('view-failed').innerText(), reqs: hit.length, aborted: hit[0]?.aborted, sent: hit[0]?.bytesSent, drawn: await app.drawnPoints(), nRed: await N(app, RED), nGreen: await N(app, GREEN) };
    out[k] = r;
    expect.soft(r.failed, k).toContain('1');
    expect.soft(r.reqs, k).toBe(1);
    expect.soft(r.nRed + r.nGreen, k).toBeGreaterThan(0);
    if (k === 'full200') {
      expect.soft(r.aborted).toBe(true);
      expect.soft(r.sent!).toBeLessThan(apparentBytes);
    }
  }
  const app = await fresh('FT-76-hier');
  fake!.inject({ dataset: 'D1', file: 'hierarchy.bin', action: { type: 'full200' } });
  await app.openSite('Alpha 現場');
  await app.openLeftSection('dataset');
  await app.testId('dataset-retry').waitFor();
  await app.waitSettled();
  const h = { row: await app.testId('dataset-row').filter({ has: app.testId('dataset-retry') }).innerText(), hier: fake!.records.filter((r) => r.dataset === 'D1' && r.file === 'hierarchy.bin').length, nGreen: await N(app, GREEN), nRed: await N(app, RED) };
  log('FT-76', { ...out, h });
  expect.soft(h.row).toContain('赤の棟');
  expect.soft(h.hier).toBe(1);
  expect.soft(h.nGreen).toBeGreaterThan(0);
  expect.soft(h.nRed).toBe(0);
});

test('FT-77 署名付き URL の 403 と期限切れは見せずに取り直し、それでも 403 なら権限の失敗にする', async () => {
  let app = await fresh('FT-77');
  const signedD1 = () => fake!.records.filter((r) => r.dataset === 'D1' && r.subPath.endsWith('/signed/url'));
  // キャッシュは本文の GET の前に ETag の HEAD を送る(機能設計 §7.3)。1 回だけの 403 を HEAD に使わせず、本文の GET に当てる。
  fake!.inject({ dataset: 'D1', file: 'octree.bin', method: 'GET', count: 1, action: { type: 'status', status: 403 } });
  await app.openSite('Alpha 現場');
  await app.waitSettled();
  const oct = fake!.records.filter((r) => r.dataset === 'D1' && r.file === 'octree.bin');
  const first403 = oct.find((r) => r.status === 403);
  const sigOf = (u: string) => new URL(u, 'http://x').searchParams.get('sig');
  const retried = first403 === undefined ? [] : oct.filter((r) => r.range === first403.range && r.status === 206);
  const a = { signed: signedD1().length, newSig: retried.length > 0 && sigOf(retried[0]!.url) !== sigOf(first403!.url), reread: retried.length, failed: await app.testId('view-failed').count(), notice: await app.testId('notice-bar').count() };
  app = await fresh('FT-77-b');
  // Alpha の D1 は全体表示で全ノード(9)を読み終えるので読み足しが起きない。読み足しが起きる Deep 棟(D11)で同じことを見る。
  fake!.setSignedUrlTtl('iv', 70_000);
  const signedD11 = () => fake!.records.filter((r) => r.dataset === 'D11' && r.subPath.endsWith('/signed/url'));
  await app.openSite('Deep 棟');
  await app.waitSettled();
  await waitStill(app);
  const s0 = signedD11().length;
  // 有効な長さ 70 秒の URL は受け取ってから半分の 35 秒を過ぎると取り直す(詳細設計 §5.3)。最初の発行から 40 秒まで待ってから読み足す。
  await app.page.waitForTimeout(Math.max(0, signedD11()[s0 - 1]!.time + 40_000 - Date.now()));
  const m0 = fake!.records.length;
  for (let i = 0; i < 6; i++) { await wheel(app, 1); await app.waitSettled(); }
  const s1 = signedD11();
  const newReads = fake!.records.slice(m0).filter((r) => r.dataset === 'D11' && r.file === 'octree.bin').length;
  const times = s1.slice(s0).map((r) => r.time);
  const b = { s0, s1: s1.length, newReads, times: times.map((t) => t - (times[0] ?? 0)), issued: s1.map((r) => [r.time - s1[0]!.time, r.layer ?? null, r.url.replace(/^https?:\/\/[^/]+/, '').slice(0, 90)]), failed: await app.testId('view-failed').count(), notice: await app.testId('notice-bar').count(), d403: fake!.records.filter((r) => r.status === 403).length };
  app = await fresh('FT-77-c');
  fake!.inject({ dataset: 'D1', file: 'octree.bin', node: 'r0', action: { type: 'status', status: 403 } });
  await app.openSite('Alpha 現場');
  await app.testId('view-failed').waitFor();
  await app.waitSettled();
  await app.page.waitForTimeout(2000);
  const c = { failed: await app.testId('view-failed').innerText(), r0: fake!.records.filter((r) => r.dataset === 'D1' && r.node === 'r0' && r.layer === 'cloud').length, signed: signedD1().length };
  log('FT-77', { a, b, c });
  expect.soft(a.signed).toBe(2);
  expect.soft(a.newSig).toBe(true);
  expect.soft(a.reread).toBe(1);
  expect.soft(a.failed + a.notice).toBe(0);
  expect.soft(b.newReads).toBeGreaterThan(0);
  expect.soft(b.s1).toBe(b.s0 + 1);
  expect.soft(b.notice).toBe(0);
  expect.soft(b.failed).toBe(0);
  expect.soft(b.d403).toBe(0);
  expect.soft(c.failed).toContain('1');
  expect.soft(c.r0).toBe(2);
  expect.soft(c.signed).toBe(2);
});

test('FT-78 許されない署名付き URL の先は通信せずに拒み、そのデータセットを応答が不正の失敗にする', async () => {
  const cdn = await FakeIvion.start({ catalog: 'none' });
  extra.push(cdn);
  const out: Record<string, unknown> = {};
  for (const [k, url] of [['http-ip', `http://127.0.0.1:${cdn.port}/`], ['https-ip', `https://127.0.0.1:${cdn.port}/`], ['https-localhost', `https://localhost:${cdn.port}/`]] as const) {
    const app = await fresh(`FT-78-${k}`);
    fake!.setSignedUrlResponse('iv', 'D2', { url });
    await app.openSite('Alpha 現場');
    await app.openLeftSection('dataset');
    await app.testId('dataset-retry').waitFor();
    await app.waitSettled();
    out[k] = { row: await app.testId('dataset-row').filter({ has: app.testId('dataset-retry') }).innerText(), title: await app.testId('dataset-row').filter({ has: app.testId('dataset-retry') }).locator('.label').getAttribute('title'), cdn: cdn.records.length, blocked: await app.blocked(), nRed: await N(app, RED) };
  }
  let app = await fresh('FT-78-redirect');
  const b0 = await app.blocked();
  fake!.inject({ dataset: 'D2', layer: 'cloud', file: 'metadata.json', action: { type: 'redirect', location: `http://127.0.0.1:${cdn.port}/x` } });
  await app.openSite('Alpha 現場');
  await app.openLeftSection('dataset');
  await app.testId('dataset-retry').waitFor();
  await app.waitSettled();
  out['redirect'] = { row: await app.testId('dataset-row').filter({ has: app.testId('dataset-retry') }).innerText(), cdn: cdn.records.length, blocked: (await app.blocked()) - b0, nRed: await N(app, RED) };
  app = await fresh('FT-78-relative');
  fake!.setSignedUrlResponse('iv', 'D2', { relative: true });
  await app.openSite('Alpha 現場');
  await app.waitSettled();
  out['relative'] = { retry: await app.testId('dataset-retry').count(), nGreen: await N(app, GREEN), drawn: await app.drawnPoints() };
  log('FT-78', out);
  for (const k of ['http-ip', 'https-ip', 'https-localhost', 'redirect']) {
    const v = out[k] as { row: string; cdn: number; nRed: number };
    expect.soft(v.row, k).toContain('green');
    expect.soft(v.cdn, k).toBe(0);
    expect.soft(v.nRed, k).toBeGreaterThan(0);
  }
  expect.soft((out['redirect'] as { blocked: number }).blocked).toBeGreaterThan(0);
  expect.soft(out['relative']).toEqual({ retry: 0, nGreen: expect.any(Number), drawn: 18000 });
  expect.soft((out['relative'] as { nGreen: number }).nGreen).toBeGreaterThan(0);
});

test('FT-79 同じ失敗を 1 つにまとめて件数だけ更新し、操作を妨げず、対象を閉じると消える', async () => {
  const app = await fresh('FT-79');
  for (const node of ['r0', 'r1', 'r2', 'r3']) fake!.inject({ dataset: 'D1', file: 'octree.bin', node, action: { type: 'status', status: 503 } });
  await app.openSite('Alpha 現場');
  const seen = new Set<string>();
  let maxItems = 0;
  let dialogs = 0;
  const deadline = Date.now() + 120_000;
  for (;;) {
    const n = await app.testId('view-failed').count();
    maxItems = Math.max(maxItems, n);
    dialogs += await app.testId('dialog').count();
    if (n > 0) seen.add(await app.testId('view-failed').innerText().catch(() => ''));
    if ([...seen].some((s) => s.includes('4'))) break;
    if (Date.now() > deadline) break;
    await app.page.waitForTimeout(150);
  }
  const dark0 = await app.page.evaluate(() => document.documentElement.classList.contains('dark'));
  await app.toggleTheme();
  // 点の大きさは 3D 表示の帯の表示設定のポップオーバー(2026-11-07 に右パネルの表示の区画から移した。機能設計 §47.2)。替えたら閉じてから次の操作へ移る。
  await openDisplayDetail(app.page);
  await app.testId('point-size-mode').selectOption('fixed');
  await app.testId('point-size').fill('4');
  const size = await app.testId('point-size-value').innerText();
  await closeDisplaySettings(app.page);
  await app.openLeftSection('dataset');
  await app.testId('dataset-row').filter({ hasText: 'green' }).getByTestId('dataset-toggle').uncheck();
  const g0 = await N(app, GREEN);
  await wheel(app, 2);
  const ops = { dark: (await app.page.evaluate(() => document.documentElement.classList.contains('dark'))) !== dark0, size, nGreen: g0, items: await app.testId('view-failed').count() };
  await app.openSite('Beta 倉庫');
  await app.waitSettled();
  const after = await app.testId('view-failed').count();
  log('FT-79', { seen: [...seen], maxItems, dialogs, ops, after });
  expect.soft(maxItems).toBe(1);
  expect.soft(dialogs).toBe(0);
  expect.soft([...seen].some((s) => s.includes('4'))).toBe(true);
  expect.soft(ops).toEqual({ dark: true, size: '4 px', nGreen: 0, items: 1 });
  expect.soft(after).toBe(0);
});

const loseContext = (app: AppHandle, restoreAfterMs: number | null) =>
  app.testId('view-canvas').evaluate(async (el, ms) => {
    const gl = (el as HTMLCanvasElement).getContext('webgl2')!;
    const ext = gl.getExtension('WEBGL_lose_context')!;
    ext.loseContext();
    if (ms !== null) {
      await new Promise((r) => setTimeout(r, ms));
      ext.restoreContext();
    }
  }, restoreAfterMs);

test('FT-81 GPU のメモリ不足で点の上限を 1 段下げて描き直し、保存して閉じられる知らせを出す', async () => {
  const app = await fresh('FT-81');
  await app.openSite('Beta 倉庫');
  await app.waitSettled();
  // 点の上限は 3D 表示の帯の表示設定の「点群品質の設定」の詳細(機能設計 §47.2)。読んだら閉じる(3D 表示に重なるため)。
  const budgetNow = async (): Promise<string> => {
    await openQualityDetail(app.page);
    const v = await app.testId('point-budget').inputValue();
    await closeDisplaySettings(app.page);
    return v;
  };
  const before = await budgetNow();
  await loseContext(app, 1000);
  await app.testId('notice-bar').waitFor();
  await app.waitSettled();
  await app.page.waitForTimeout(1000);
  const r = { before, budget: await budgetNow(), saved: settingsOf(app)?.['pointBudget'], notice: await app.testId('notice-bar').count(), text: await app.testId('notice-bar').innerText(), nBlue: await N(app, BLUE), drawn: await app.testId('view-drawn').innerText(), dialog: await app.testId('dialog').count() };
  await app.shot('lowered');
  await app.testId('notice-bar').getByRole('button').click();
  await app.page.waitForTimeout(500);
  const closed = await app.testId('notice-bar').count();
  const left = closed === 0 ? '' : await app.testId('notice-bar').allInnerTexts();
  log('FT-81', { r, closed, left });
  expect.soft(r.before).toBe('8000000');
  expect.soft(r.budget).toBe('4000000');
  expect.soft(r.saved).toBe(4000000);
  expect.soft(r.notice).toBe(1);
  expect.soft(r.nBlue).toBeGreaterThan(0);
  expect.soft(r.drawn).toContain('4,000,000');
  expect.soft(r.dialog).toBe(0);
  expect.soft(closed).toBe(0);
});

test('FT-82 最小の段でも復帰できないときは再初期化できない旨を中央に出す', async () => {
  const app = await fresh('FT-82');
  // 点の上限は 3D 表示の帯の表示設定のポップオーバー(点群の表示の間だけ開ける。機能設計 §47.2)なので、サイトを開いてから最小の段にする。
  await app.openSite('Beta 倉庫');
  await app.waitSettled();
  await openQualityDetail(app.page);
  await app.testId('point-budget').selectOption('2000000');
  await closeDisplaySettings(app.page);
  await app.waitSettled();
  // 2026-11-07 から上限はペインごとで、メモリ不足ではプライマリと 3D 表示の副ペイン(レイアウトの設定にある全部)の上限をそれぞれ 1 段下げ、
  // どれも下げられないときだけ再初期化できない旨を出す(詳細設計 §47.3)。戻るメモリ不足を繰り返して副ペインの上限も最小の段にしてから、戻らないメモリ不足にする。
  const budgets = (): number[] => {
    const st = settingsOf(app)!;
    // プライマリ(上の左)の値は settings の pointBudget が正で、レイアウトの上の左は使わない(shared/center-layout.ts の isPrimary)。
    const c = st['center'];
    const sides = [c['top']['right'], c['bottom']['left'], c['bottom']['right']].filter((p) => p?.['kind'] === 'view3d').map((p) => p['view']['display']['pointBudget'] as number);
    return [st['pointBudget'], ...sides];
  };
  for (let i = 0; i < 6 && budgets().some((b) => b > 2_000_000); i++) {
    await loseContext(app, 1000);
    await app.page.waitForTimeout(1500);
    await app.waitSettled();
  }
  log('FT-82', { budgets: budgets() });
  await expect.poll(() => budgets().every((b) => b === 2_000_000)).toBe(true);
  await app.testId('notice-bar').getByRole('button').click().catch(() => undefined);
  await loseContext(app, null);
  await app.testId('view-fatal').waitFor();
  const fatal = await app.testId('view-fatal').innerText();
  const inCenter = await app.page.evaluate(() => {
    const f = document.querySelector('[data-testid=view-fatal]')!.getBoundingClientRect();
    const c = document.querySelector('[data-testid=view-canvas]')!.parentElement!.getBoundingClientRect();
    return f.left >= c.left && f.right <= c.right && f.top >= c.top && f.bottom <= c.bottom;
  });
  await app.shot('fatal');
  const dark0 = await app.page.evaluate(() => document.documentElement.classList.contains('dark'));
  await app.toggleTheme();
  const themed = (await app.page.evaluate(() => document.documentElement.classList.contains('dark'))) !== dark0;
  await app.testId('instance-add').click();
  await app.testId('dialog').waitFor();
  const dialog = await app.testId('dialog').count();
  await app.page.keyboard.press('Escape');
  await openQualityDetail(app.page);
  const budget = await app.testId('point-budget').inputValue();
  await closeDisplaySettings(app.page);
  log('FT-82', { fatal, inCenter, themed, dialog, budget });
  expect.soft(fatal.trim()).not.toBe('');
  expect.soft(inCenter).toBe(true);
  expect.soft(themed).toBe(true);
  expect.soft(dialog).toBe(1);
  expect.soft(budget).toBe('2000000');
});

test('FT-83 レンダラから Node.js に触れず、ウィンドウの守りが有効で、開発者ツールを開かない', async () => {
  const app = await fresh('FT-83', false);
  const renderer = await app.page.evaluate(() => [typeof (globalThis as Record<string, unknown>)['require'], typeof (globalThis as Record<string, unknown>)['process'], typeof (globalThis as Record<string, unknown>)['module'], typeof (globalThis as Record<string, unknown>)['Buffer']]);
  const worker = await app.page.evaluate(async () => {
    const src = "postMessage([typeof require, typeof process, typeof module, typeof Buffer])";
    try {
      const w = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
      return await new Promise((res) => { w.onmessage = (e) => res(e.data); w.onerror = (e) => res(`error:${e.message}`); setTimeout(() => res('timeout'), 5000); });
    } catch (e) {
      return `throw:${String(e)}`;
    }
  });
  const prefs = await app.app.evaluate(({ BrowserWindow }) => {
    const p = (BrowserWindow.getAllWindows()[0]!.webContents as unknown as { getLastWebPreferences(): Record<string, unknown> }).getLastWebPreferences();
    return { sandbox: p['sandbox'], contextIsolation: p['contextIsolation'], nodeIntegration: p['nodeIntegration'], nodeIntegrationInWorker: p['nodeIntegrationInWorker'], webviewTag: p['webviewTag'] };
  });
  const dev = await app.app.evaluate(async ({ BrowserWindow }) => {
    const wc = BrowserWindow.getAllWindows()[0]!.webContents;
    const a = wc.isDevToolsOpened();
    wc.openDevTools();
    await new Promise((r) => setTimeout(r, 1500));
    return [a, wc.isDevToolsOpened()];
  });
  log('FT-83', { renderer, worker, prefs, dev });
  expect.soft(renderer).toEqual(['undefined', 'undefined', 'undefined', 'undefined']);
  expect.soft(worker).toEqual(['undefined', 'undefined', 'undefined', 'undefined']);
  expect.soft(prefs).toEqual({ sandbox: true, contextIsolation: true, nodeIntegration: false, nodeIntegrationInWorker: false, webviewTag: false });
  expect.soft(dev).toEqual([false, false]);
});

test('FT-84 画面からの移動・新しいウィンドウ・webview・権限の要求を拒む', async () => {
  const app = await fresh('FT-84', false);
  const F1 = fake!.F1;
  const opened = await app.page.evaluate((u) => window.open(u) === null, F1);
  await app.page.evaluate((u) => {
    const a = document.createElement('a');
    a.href = u;
    a.target = '_blank';
    a.textContent = 'x';
    a.id = 'ft84';
    document.body.appendChild(a);
  }, F1);
  await app.page.evaluate(() => (document.getElementById('ft84') as HTMLAnchorElement).click());
  await app.page.waitForTimeout(1500);
  const wins = await app.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
  const takes = (await app.takeOpenedUrls()).length;
  const recOpen = fake!.records.length;
  const attached = await app.page.evaluate(async (u) => {
    const w = document.createElement('webview') as HTMLElement & { addEventListener: HTMLElement['addEventListener'] };
    let did = false;
    w.addEventListener('did-attach', () => (did = true));
    w.setAttribute('src', u);
    document.body.appendChild(w);
    await new Promise((r) => setTimeout(r, 2000));
    return did;
  }, F1);
  const recWebview = fake!.records.length;
  const perms = await app.page.evaluate(async () => {
    const n = await Notification.requestPermission().catch((e: unknown) => `err:${String(e)}`);
    const m = await navigator.mediaDevices.getUserMedia({ video: true }).then(() => 'granted', (e: unknown) => `denied:${(e as Error).name}`);
    const g = await new Promise<string>((res) => navigator.geolocation.getCurrentPosition(() => res('granted'), (e) => res(`denied:${e.code}`), { timeout: 5000 }));
    return { n, m, g };
  });
  await app.page.evaluate((u) => { location.href = u; }, F1).catch(() => undefined);
  await app.page.waitForTimeout(2000);
  const loc = await app.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.webContents.getURL());
  const recNav = fake!.records.length - recWebview;
  log('FT-84', { loc, recNav, opened, wins, takes, recOpen, attached, recWebview, perms });
  expect.soft(loc.startsWith('app://site-vantage/')).toBe(true);
  expect.soft(recNav).toBe(0);
  expect.soft(opened).toBe(true);
  expect.soft(wins).toBe(1);
  expect.soft(takes).toBe(0);
  expect.soft(recOpen).toBe(0);
  expect.soft(attached).toBe(false);
  expect.soft(recWebview).toBe(0);
  expect.soft(perms.n).toBe('denied');
  expect.soft(perms.m).toMatch(/^denied/);
  expect.soft(perms.g).toMatch(/^denied/);
});

test('FT-85 全応答に CSP が付き、アプリ外のスクリプトが動かず、配信は host とパスを絞る', async () => {
  const app = await fresh('FT-85', false);
  const want = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; worker-src 'self' blob:; connect-src 'self' blob:";
  const csp = await app.page.evaluate(async () => {
    const js = [...document.scripts].map((s) => s.src).find((s) => s.endsWith('.js'))!;
    const json = performance.getEntriesByType('resource').map((e) => e.name).find((n) => n.endsWith('.json')) ?? 'app://site-vantage/i18n/ja.json';
    const out: Record<string, string | null> = {};
    for (const [k, u] of [['html', 'app://site-vantage/index.html'], ['js', js], ['json', json]] as const) {
      const r = await fetch(u);
      out[k] = `${r.status} ${u.split('/').pop()} ${r.headers.get('content-security-policy')}`;
    }
    return out;
  });
  fake!.records.length = 0;
  const exec = await app.page.evaluate(async (f1) => {
    const w = window as unknown as Record<string, unknown>;
    const s1 = document.createElement('script');
    s1.textContent = 'window.__ft85inline = 1';
    document.head.appendChild(s1);
    // Runtime.evaluate は既定で CSP の eval の制限を外すので、ページのタイマーから呼ぶ。
    setTimeout(() => {
      try {
        // eslint-disable-next-line no-eval
        eval('window.__ft85eval = 1');
        w['__ft85r'] = 'yes';
      } catch (e) {
        w['__ft85r'] = `blocked:${(e as Error).name}`;
      }
    }, 0);
    await new Promise((r) => setTimeout(r, 300));
    const evalRan = w['__ft85r'] ?? 'no';
    const s2 = document.createElement('script');
    s2.src = `${f1}/x.js`;
    document.head.appendChild(s2);
    await new Promise((r) => setTimeout(r, 1500));
    return { inline: w['__ft85inline'] ?? null, evalRan, evalFlag: w['__ft85eval'] ?? null };
  }, fake!.F1);
  const paths = await app.page.evaluate(async () => {
    const st = async (u: string) => fetch(u).then((r) => r.status, (e: unknown) => `fail:${String(e)}`);
    return { escape: await st('app://site-vantage/%2e%2e/%2e%2e/package.json'), none: await st('app://site-vantage/none.js') };
  });
  const other = await app.app.evaluate(async ({ session }) => session.defaultSession.fetch('app://other/index.html').then((r) => r.status, (e: unknown) => `fail:${String(e)}`));
  log('FT-85', { csp, exec, recs: fake!.records.length, paths, other });
  for (const v of Object.values(csp)) expect.soft(v).toContain(want);
  expect.soft(exec).toEqual({ inline: null, evalRan: expect.stringMatching(/^blocked/), evalFlag: null });
  expect.soft(fake!.records.length).toBe(0);
  expect.soft(paths).toEqual({ escape: 404, none: 404 });
  expect.soft(other === 404 || String(other).startsWith('fail')).toBe(true);
});

test('FT-86 レンダラから外へ通信できず、遮断が数えられる', async () => {
  const app = await fresh('FT-86', false);
  await app.addInstance(fake!.F1, 'inst1');
  const b0 = await app.blocked();
  const r = await app.page.evaluate(async ({ f1, port }) => {
    const fetchRes = await fetch(`${f1}/api/sites`).then((x) => `ok:${x.status}`, (e: unknown) => `fail:${(e as Error).name}`);
    let ws = 'none';
    try {
      const s = new WebSocket(`ws://127.0.0.1:${port}/iv`);
      ws = await new Promise((res) => { s.onopen = () => res('open'); s.onerror = () => res('error'); setTimeout(() => res('timeout'), 3000); });
    } catch (e) {
      ws = `throw:${(e as Error).name}`;
    }
    let beacon: unknown;
    try {
      beacon = navigator.sendBeacon(f1, 'x');
    } catch (e) {
      beacon = `throw:${(e as Error).name}`;
    }
    const img = await new Promise((res) => { const i = new Image(); i.onload = () => res('load'); i.onerror = () => res('error'); i.src = `${f1}/a.png`; setTimeout(() => res('timeout'), 3000); });
    // 1 画素の PNG。blob: と data: は CSP の img-src が許す(fetch は connect-src 'self' が止めるので見ない。機能設計 §1.4)。
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const loadImg = (src: string): Promise<string> => new Promise((res) => { const i = new Image(); i.onload = () => res('load'); i.onerror = () => res('error'); i.src = src; setTimeout(() => res('timeout'), 3000); });
    const bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0));
    const blob = await loadImg(URL.createObjectURL(new Blob([bytes], { type: 'image/png' })));
    const data = await loadImg(`data:image/png;base64,${png}`);
    return { fetchRes, ws, beacon, img, blob, data };
  }, { f1: fake!.F1, port: fake!.port });
  await app.page.waitForTimeout(1500);
  const b1 = await app.blocked();
  const csp = app.consoleLines.filter((l) => /Refused|Content Security Policy/i.test(l)).map((l) => l.replace(/https?:\/\/[^ '"]+/g, '<url>').slice(0, 140));
  log('FT-86', { r, b0, b1, recs: fake!.records.length, csp });
  expect.soft(r.fetchRes).toMatch(/^fail/);
  expect.soft(r.img).toBe('error');
  expect.soft(r.ws).not.toBe('open');
  expect.soft(fake!.records.length).toBe(0);
  expect.soft(r.blob).toBe('load');
  expect.soft(r.data).toBe('load');
});

test('FT-87 レンダラに決まった操作だけを公開し、範囲外の引数と閉じたサイトの番号を拒む', async () => {
  const app = await fresh('FT-87');
  const MiB = 1024 * 1024;
  const keys = await app.page.evaluate(() => ({ keys: Object.keys((window as unknown as { siteVantage: object }).siteVantage).sort(), ipc: typeof (window as unknown as Record<string, unknown>)['ipcRenderer'] }));
  const call = (body: string) => app.page.evaluate(async (b) => {
    const sv = (window as unknown as { siteVantage: Record<string, (...a: unknown[]) => Promise<unknown>> }).siteVantage;
    try {
      return JSON.stringify(await new Function('sv', `return (async () => { ${b} })()`)(sv));
    } catch (e) {
      return `throw:${String(e)}`;
    }
  }, body);
  const opened = JSON.parse(await call('return await sv.siteOpen(101);')) as { ok: boolean; value: { handle: number; datasets: { id: number; name: string }[] } };
  const handle = opened.value.handle;
  const d1 = opened.value.datasets.find((d) => d.name === 'red' || d.id === 1)!.id;
  const d3 = opened.value.datasets.find((d) => d.name === 'e57')?.id ?? 3;
  await call(`return await sv.datasetOpen(${handle}, ${d1});`);
  const settingsBefore = settingsOf(app)?.['pointSize'];
  const n0 = fake!.records.length;
  const bad: Record<string, string> = {};
  bad['instancesRemove'] = await call("return await sv.instancesRemove('no-such-id');");
  bad['siteOpenUnknown'] = await call('return await sv.siteOpen(999999);');
  bad['settingsUpdate'] = await call('return await sv.settingsUpdate({ pointSize: 99 });');
  bad['size64+1'] = await call(`return await sv.cloudReadNode({ handle: ${handle}, datasetId: ${d1}, layer: 'cloud', offset: 0, size: ${64 * MiB + 1}, requestId: 9001, expectedBytes: 100 });`);
  bad['expected256+1'] = await call(`return await sv.cloudReadNode({ handle: ${handle}, datasetId: ${d1}, layer: 'cloud', offset: 0, size: 100, requestId: 9002, expectedBytes: ${256 * MiB + 1} });`);
  bad['negOffset'] = await call(`return await sv.cloudReadHierarchy({ handle: ${handle}, datasetId: ${d1}, layer: 'cloud', offset: -1, size: 100, requestId: 9003 });`);
  bad['d3'] = await call(`return await sv.cloudReadNode({ handle: ${handle}, datasetId: ${d3}, layer: 'cloud', offset: 0, size: 100, requestId: 9004, expectedBytes: 100 });`);
  const n1 = fake!.records.length;
  const settingsAfter = settingsOf(app)?.['pointSize'];
  const h = fake!.inject({ dataset: 'D1', file: 'hierarchy.bin', action: { type: 'hold' } });
  const dup = await app.page.evaluate(async ({ handle: hd, d }) => {
    const sv = (window as unknown as { siteVantage: Record<string, (...a: unknown[]) => Promise<unknown>> }).siteVantage;
    const first = sv['cloudReadHierarchy']!({ handle: hd, datasetId: d, layer: 'cloud', offset: 0, size: 22, requestId: 9100 });
    await new Promise((r) => setTimeout(r, 500));
    const second = await sv['cloudReadHierarchy']!({ handle: hd, datasetId: d, layer: 'cloud', offset: 0, size: 22, requestId: 9100 });
    (window as unknown as { __ft87first: Promise<unknown> }).__ft87first = first;
    return JSON.stringify(second);
  }, { handle, d: d1 });
  h.release();
  await app.page.evaluate(() => (window as unknown as { __ft87first: Promise<unknown> }).__ft87first);
  await call('return await sv.siteOpen(102);');
  const n2 = fake!.records.length;
  const stale = await call(`return await sv.cloudReadNode({ handle: ${handle}, datasetId: ${d1}, layer: 'cloud', offset: 0, size: 100, requestId: 9200, expectedBytes: 100 });`);
  const n3 = fake!.records.length;
  const alive = await app.page.evaluate(() => 1);
  log('FT-87', { keys, bad, n0, n1, settingsBefore, settingsAfter, dup, stale, n2, n3, alive });
  expect.soft(keys.ipc).toBe('undefined');
  // 公開の口は preload の bridge のキーと完全一致(集合の正は UT-182。数は口を足すたびに変わるので原文から数える)。
  const preload = readFileSync(join(APP_ROOT, 'src', 'preload', 'preload.ts'), 'utf8');
  const declared = [...preload.slice(preload.indexOf('const bridge'), preload.indexOf('contextBridge.exposeInMainWorld')).matchAll(/^  (\w+):/gm)].map((m) => m[1]!).sort();
  expect.soft(declared.length).toBeGreaterThan(100);
  expect.soft(keys.keys).toEqual(declared);
  expect.soft(keys.keys).not.toContain('ipcRenderer');
  for (const [k, v] of Object.entries(bad)) expect.soft(v, k).toMatch(/"ok":false/);
  expect.soft(n1).toBe(n0);
  expect.soft(settingsAfter).toBe(settingsBefore);
  expect.soft(dup).toMatch(/"ok":false/);
  expect.soft(stale).toMatch(/"ok":false.*aborted/);
  expect.soft(n3).toBe(n2);
  expect.soft(alive).toBe(1);
});

test('FT-88 多重起動を 1 つに絞り、2 つ目の起動は既存のウィンドウを前へ出す', async () => {
  const app = await fresh('FT-88', false);
  await app.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.minimize());
  await app.page.waitForTimeout(800);
  const minimized = await app.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isMinimized());
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && k !== 'ELECTRON_RUN_AS_NODE' && !k.startsWith('RVC_TEST_PASSWORD')) env[k] = v;
  Object.assign(env, JA_ENV, { SITE_VANTAGE_TEST_HOOKS: '1', SITE_VANTAGE_TEST_USER_DATA: app.userData, SITE_VANTAGE_TEST_ALLOW_LOOPBACK_HTTP: '1' });
  const electronPath = (await import('electron')).default as unknown as string;
  const t0 = Date.now();
  const code = await new Promise<number | string>((res) => {
    const c = spawn(electronPath, [APP_ROOT, '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader', '--disable-dev-shm-usage', '--no-sandbox'], { env, stdio: 'ignore' });
    const timer = setTimeout(() => { c.kill('SIGKILL'); res('timeout'); }, 15_000);
    c.on('exit', (x) => { clearTimeout(timer); res(x ?? -1); });
  });
  const took = Date.now() - t0;
  await app.page.waitForTimeout(1000);
  const st = await app.app.evaluate(({ BrowserWindow }) => ({ n: BrowserWindow.getAllWindows().length, min: BrowserWindow.getAllWindows()[0]!.isMinimized(), vis: BrowserWindow.getAllWindows()[0]!.isVisible() }));
  log('FT-88', { minimized, code, took, st });
  expect.soft(minimized).toBe(true);
  expect.soft(code).not.toBe('timeout');
  expect.soft(took).toBeLessThan(10_000);
  expect.soft(st).toEqual({ n: 1, min: false, vis: true });
});
