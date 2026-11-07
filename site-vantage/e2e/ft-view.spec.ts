// 機能試験 FT-52〜FT-69・FT-91 のうち偽 IVION のもの(test-functional/view.yml)。kke の FT-53・70 は ft-kke.spec.ts。
// 3D の見た目は SwiftShader(ソフトウェア描画)のスクリーンショットで判定する。
import { rmSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { DENSE_COLORS, denseSite } from './fake-ivion/catalog.ts';
import { FakeIvion } from './fake-ivion/server.ts';
import { type AppHandle, type LaunchOptions, AppHandle as Handle } from './support/app.ts';
import { closeDisplaySettings, openDisplayDetail, openQualityDetail } from './support/display.ts';
import { B, D, JA_ENV, N, boxCorners8, canvasCenter, center, dragCanvas, fitSpread, hold, inside, runWidthMode, settingsOf, waitStill, wheel } from './support/ft.ts';
import { BLUE, CYAN, GREEN, MAGENTA, RED, YELLOW, colorPixels } from './support/pixels.ts';

let fake: FakeIvion | null = null;
const apps: AppHandle[] = [];

async function start(o: LaunchOptions): Promise<AppHandle> {
  const h = new Handle({ ...o, extraEnv: { ...JA_ENV, ...o.extraEnv } });
  rmSync(h.workDir, { recursive: true, force: true });
  await h.launch();
  apps.push(h);
  return h;
}
async function fresh(id: string): Promise<AppHandle> {
  for (const a of apps.splice(0)) await a.cleanup();
  await fake?.stop();
  fake = await FakeIvion.start();
  const app = await start({ caseId: id });
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  return app;
}
async function opened(id: string, site: string): Promise<AppHandle> {
  const app = await fresh(id);
  await app.openSite(site);
  await app.waitSettled();
  await waitStill(app);
  return app;
}

test.afterEach(async () => {
  for (const a of apps.splice(0)) await a.cleanup();
  await fake?.stop();
  fake = null;
});

const log = (id: string, o: unknown): void => console.log(`[${id}] ${JSON.stringify(o)}`);
/** サイトの情報の範囲。左パネルのサイトの節のサブパネルを開いて読む(機能設計 §57.4。2026-11-07 に右パネルの表示の区画を除いたので、戻す区画は無い)。 */
const extent = async (app: AppHandle): Promise<string> => {
  await app.openLeftSection('site');
  const text = await app.testId('site-info').innerText();
  return /([\d.]+ × [\d.]+ × [\d.]+)/.exec(text)?.[1] ?? '';
};
/**
 * 準備中のデータセットを待たずに、読み込み中のノードが無く表示点数が 2 秒変わらなくなるまで待つ。
 * API の hold を解く前に waitSettled で準備中の行を待つと、30 秒の時間切れで「接続できない」のオフラインになりサイトが閉じる(機能設計 §7.15.1)。
 */
const waitDrawn = async (app: AppHandle, timeoutMs = 20_000): Promise<void> => {
  const deadline = Date.now() + timeoutMs;
  let last = '';
  let since = Date.now();
  for (;;) {
    const loading = await app.testId('view-loading').count();
    const text = (await app.testId('view-drawn').count()) === 0 ? '' : await app.testId('view-drawn').innerText();
    if (loading > 0 || text !== last) {
      last = text;
      since = Date.now();
    } else if (Date.now() - since >= 2_000) return;
    if (Date.now() > deadline) return;
    await app.page.waitForTimeout(100);
  }
};
const fit = async (app: AppHandle): Promise<void> => {
  await app.testId('view-fit').click();
  await waitStill(app);
};

test('FT-52 点群を範囲の取得で読み、元の色で描き、状態行に点数と読み込み中を出す', async () => {
  const app = await fresh('FT-52');
  // 版の確かめの HEAD(キャッシュ。詳細設計 §8.6)には効かせず、ノードの GET だけを遅らせる。
  fake!.inject({ method: 'GET', dataset: 'D1', file: 'octree.bin', count: 1, delayMs: 3_000, action: { type: 'pass' } });
  await app.openSite('Alpha 現場');
  await app.testId('view-loading').waitFor();
  const loadingText = await app.testId('view-loading').innerText();
  await app.waitSettled();
  const r = { loading: await app.testId('view-loading').count(), drawn: await app.testId('view-drawn').innerText(), nRed: await N(app, RED), nGreen: await N(app, GREEN), renderer: await app.webglRenderer() };
  await app.shot('settled');
  const cloud = fake!.records.filter((x) => x.subPath.startsWith('/_cdn/'));
  const bins = cloud.filter((x) => (x.file === 'hierarchy.bin' || x.file === 'octree.bin') && x.method === 'GET');
  const leaks = await app.findLeaks(fake!.secrets());
  log('FT-52', { loadingText, r, bins: bins.length, bad: bins.filter((x) => x.range === null || x.status !== 206).length, auth: cloud.filter((x) => x.hasAuthorization).length, noSig: cloud.filter((x) => !x.url.includes('sig=')).length, bytes: cloud.reduce((s, x) => s + x.bytesSent, 0), leaks });
  expect.soft(loadingText).toMatch(/読み込み中 \d+ ノード/);
  expect.soft(r.loading).toBe(0);
  expect.soft(r.drawn).toContain('18,000');
  expect.soft(r.drawn).toContain('8,000,000');
  expect.soft(r.nRed).toBeGreaterThan(0);
  expect.soft(r.nGreen).toBeGreaterThan(0);
  expect.soft(bins.length).toBeGreaterThan(0);
  expect.soft(bins.every((x) => x.range !== null && x.status === 206)).toBe(true);
  expect.soft(cloud.every((x) => !x.hasAuthorization && x.url.includes('sig='))).toBe(true);
  expect.soft(leaks).toEqual([]);
});

test('FT-54 最初に準備できたデータセットで表示を始め、動かす前は加わった箱へ視点を広げる', async () => {
  const app = await fresh('FT-54');
  const h = fake!.inject({ dataset: 'D2', path: '/api/site/101/affine_ref_sys', action: { type: 'hold' } });
  await app.openSite('Alpha 現場');
  await expect.poll(() => N(app, RED), { timeout: 120_000 }).toBeGreaterThan(0);
  await waitDrawn(app);
  await waitStill(app);
  const { image } = await app.canvasShot();
  const a = { nGreen: await N(app, GREEN), bRed: await B(app, RED), ext: await extent(app), w: image.width, h: image.height };
  await app.shot('hold');
  h.release();
  await app.waitSettled();
  await waitStill(app);
  const b = { bRed: await B(app, RED), bGreen: await B(app, GREEN), ext: await extent(app) };
  await app.shot('released');
  log('FT-54', { a, b });
  expect.soft(a.nGreen).toBe(0);
  expect.soft(a.ext).toBe('16.0 × 16.0 × 16.0');
  expect.soft(inside(a.bRed, a.w, a.h)).toBe(true);
  expect.soft(b.ext).toBe('56.0 × 16.0 × 16.0');
  expect.soft(inside(b.bRed, a.w, a.h)).toBe(true);
  expect.soft(inside(b.bGreen, a.w, a.h)).toBe(true);
  expect.soft(b.bRed!.width).toBeLessThan(a.bRed!.width);
});

test('FT-55 視点を動かした後は、データセットの追加でも失敗でも視点を変えない', async () => {
  let app = await fresh('FT-55');
  const h = fake!.inject({ dataset: 'D2', path: '/api/site/101/affine_ref_sys', action: { type: 'hold' } });
  await app.openSite('Alpha 現場');
  await expect.poll(() => N(app, RED), { timeout: 120_000 }).toBeGreaterThan(0);
  await waitDrawn(app);
  await dragCanvas(app, 100, 0);
  await waitStill(app);
  const b0 = await B(app, RED);
  h.release();
  await app.waitSettled();
  await waitStill(app);
  const b1 = await B(app, RED);
  const ext1 = await extent(app);
  app = await fresh('FT-55-b');
  fake!.inject({ dataset: 'D2', path: '/api/site/101/affine_ref_sys', delayMs: 6000, action: { type: 'status', status: 500 } });
  await app.openSite('Alpha 現場');
  await expect.poll(() => N(app, RED), { timeout: 120_000 }).toBeGreaterThan(0);
  await dragCanvas(app, 100, 0);
  await waitStill(app);
  const c0 = await B(app, RED);
  await app.openLeftSection('dataset');
  await app.testId('dataset-retry').waitFor();
  await app.waitSettled();
  await waitStill(app);
  const c1 = await B(app, RED);
  const r = { ext: await extent(app), failedRow: await app.testId('dataset-row').filter({ has: app.testId('dataset-retry') }).innerText() };
  log('FT-55', { b0, b1, ext1, c0, c1, r });
  const same = (p: typeof b0, q: typeof b0): boolean => p !== null && q !== null && Math.abs(p.x - q.x) <= 2 && Math.abs(p.y - q.y) <= 2 && Math.abs(p.width - q.width) <= 2 && Math.abs(p.height - q.height) <= 2;
  expect.soft(ext1).toBe('56.0 × 16.0 × 16.0');
  expect.soft(same(b0, b1)).toBe(true);
  expect.soft(same(c0, c1)).toBe(true);
  expect.soft(r.ext).toBe('16.0 × 16.0 × 16.0');
  expect.soft(r.failedRow).toContain('green');
});

test('FT-56 データセットをサイトへの変換で重ねる', async () => {
  const app = await opened('FT-56', 'Alpha 現場');
  const a = { ext: await extent(app), r: await B(app, RED), g: await B(app, GREEN) };
  fake!.setTransformResponse('iv', 'D2', { r11: 0, r12: -1, r13: 0, tx: 40, r21: 1, r22: 0, r23: 0, ty: 0, r31: 0, r32: 0, r33: 1, tz: 0 });
  await app.openSite('Beta 倉庫');
  await app.openSite('Alpha 現場');
  await app.waitSettled();
  await waitStill(app);
  const b = { ext: await extent(app) };
  await app.shot('rotated');
  fake!.inject({ dataset: 'D2', path: '/api/site/101/affine_ref_sys', action: { type: 'status', status: 500 } });
  await app.openSite('Beta 倉庫');
  await app.openSite('Alpha 現場');
  await app.openLeftSection('dataset');
  await app.testId('dataset-retry').waitFor();
  await app.waitSettled();
  const c = { row: await app.testId('dataset-row').filter({ has: app.testId('dataset-retry') }).innerText(), nGreen: await N(app, GREEN), ext: await extent(app) };
  log('FT-56', { a, b, c });
  expect.soft(a.ext).toBe('56.0 × 16.0 × 16.0');
  const dist = a.r !== null && a.g !== null ? Math.hypot(center(a.r).x - center(a.g).x, center(a.r).y - center(a.g).y) : 0;
  expect.soft(dist).toBeGreaterThanOrEqual(50);
  expect.soft(b.ext).toBe('40.0 × 16.0 × 16.0');
  expect.soft(c.row).toContain('green');
  expect.soft(c.nGreen).toBe(0);
  expect.soft(c.ext).toBe('16.0 × 16.0 × 16.0');
});

test('FT-57 原点から離れた座標でも原点の近くと同じ画になる', async () => {
  const app = await opened('FT-57', 'Near 基準');
  const n1 = await app.canvasShot();
  const nb1 = await B(app, RED);
  await wheel(app, 3);
  await app.waitSettled();
  await waitStill(app);
  const n2 = await app.canvasShot();
  const nb2 = await B(app, RED);
  await app.shot('near-zoom');
  await app.openSite('遠方 Far');
  await app.waitSettled();
  await waitStill(app);
  const f1 = await app.canvasShot();
  const fb1 = await B(app, RED);
  await wheel(app, 3);
  await app.waitSettled();
  await waitStill(app);
  const f2 = await app.canvasShot();
  const fb2 = await B(app, RED);
  await app.shot('far-zoom');
  const ext = await extent(app);
  const d1 = D(n1.image, f1.image);
  const d2 = D(n2.image, f2.image);
  log('FT-57', { ext, d1, d2, nb1, fb1, nb2, fb2 });
  const same = (p: typeof nb1, q: typeof nb1): boolean => p !== null && q !== null && Math.abs(p.x - q.x) <= 2 && Math.abs(p.y - q.y) <= 2 && Math.abs(p.width - q.width) <= 2 && Math.abs(p.height - q.height) <= 2;
  expect.soft(ext).toBe('16.0 × 16.0 × 16.0');
  expect.soft(d1).toBeLessThanOrEqual(2);
  expect.soft(d2).toBeLessThanOrEqual(2);
  expect.soft(same(nb1, fb1)).toBe(true);
  expect.soft(same(nb2, fb2)).toBe(true);
});

test('FT-58 proxy のノードは選択に当たってから塊を読み、点数に数えない', async () => {
  const app = await opened('FT-58', 'Near 基準');
  const ref = await B(app, RED);
  await app.openSite('Proxy 棟');
  await app.waitSettled();
  await waitStill(app);
  // 読みの要求(GET)だけを見る。キャッシュの版の確かめの HEAD は Range を持たない(機能設計 §7.3)。
  const h = fake!.records.filter((r) => r.dataset === 'D10' && r.file === 'hierarchy.bin' && r.method === 'GET').map((r) => ({ range: r.range, status: r.status }));
  const r = { h, drawn: await app.drawnPoints(), nRed: await N(app, RED), b: await B(app, RED), ref };
  await app.shot('proxy');
  log('FT-58', r);
  expect.soft(h.length).toBeGreaterThanOrEqual(2);
  expect.soft(h.every((x) => x.range !== null && x.status === 206)).toBe(true);
  expect.soft(h[0]!.range).toMatch(/^bytes=0-/);
  expect.soft(r.drawn).toBe(9000);
  expect.soft(r.nRed).toBeGreaterThan(0);
  if (r.b !== null && ref !== null) {
    expect.soft(Math.abs(r.b.width - ref.width) / ref.width).toBeLessThanOrEqual(0.05);
    expect.soft(Math.abs(r.b.height - ref.height) / ref.height).toBeLessThanOrEqual(0.05);
  }
});

test('FT-59 全体を収めた視点では細かなノードを読まず、近づくと見えている範囲だけ読み足す', async () => {
  const app = await opened('FT-59', 'Deep 棟');
  const depths = () => {
    const m = new Map<number, Set<string>>();
    // 読みの要求(GET)だけを数える。キャッシュの版の確かめの HEAD はノードに当たらない。
    for (const r of fake!.records.filter((x) => x.dataset === 'D11' && x.file === 'octree.bin' && x.layer === 'cloud' && x.method === 'GET')) {
      const d = r.node === null ? -1 : r.node.length - 1;
      if (!m.has(d)) m.set(d, new Set());
      m.get(d)!.add(r.node ?? r.range ?? '?');
    }
    return Object.fromEntries([...m.entries()].sort((a, b) => a[0] - b[0]).map(([k, v]) => [k, v.size]));
  };
  const a = { depths: depths(), drawn: await app.drawnPoints() };
  const order = fake!.records.filter((x) => x.dataset === 'D11' && x.file === 'octree.bin' && x.method === 'GET').map((x) => (x.node ?? '?').length - 1);
  let steps = 0;
  for (; steps < 20; steps++) {
    await wheel(app, 1);
    await app.waitSettled();
    if ((depths()[4] ?? 0) > 0) break;
  }
  await waitStill(app);
  const b = { depths: depths(), drawn: await app.drawnPoints(), steps: steps + 1 };
  await app.shot('zoomed');
  const firstDepths = order.slice(0, 9);
  log('FT-59', { a, firstDepths, b });
  expect.soft(a.depths[4] ?? 0).toBe(0);
  expect.soft(a.depths[-1] ?? 0).toBe(0);
  expect.soft(firstDepths[0]).toBe(0);
  expect.soft([...firstDepths].sort((x, y) => x - y)).toEqual(firstDepths);
  expect.soft(b.depths[4] ?? 0).toBeGreaterThan(0);
  expect.soft(b.depths[4] ?? 0).toBeLessThan(4096);
});

test('FT-60 IVION で隠した点を描かず、可視性を持たないデータセットは全点を描く', async () => {
  const app = await opened('FT-60', 'Visibility 棟');
  const { image, exclude } = await app.canvasShot();
  const r = { mag: colorPixels(image, MAGENTA, exclude).count, yel: colorPixels(image, YELLOW, exclude).count, cyan: colorPixels(image, CYAN, exclude).count, drawn: await app.drawnPoints() };
  await app.shot('visibility');
  const d8 = fake!.records.filter((x) => x.dataset === 'D8' && x.file === 'octree.bin');
  const q = { r0Cloud: d8.filter((x) => x.layer === 'cloud' && x.node === 'r0').length, r1Cloud: d8.filter((x) => x.layer === 'cloud' && x.node === 'r1').length, r1Vis: d8.filter((x) => x.layer === 'visibility' && x.node === 'r1').length };
  log('FT-60', { r, q });
  expect.soft(r.mag).toBe(0);
  expect.soft(r.yel).toBeGreaterThan(0);
  expect.soft(r.cyan).toBeGreaterThan(0);
  expect.soft(r.drawn).toBe(2500);
  expect.soft(q.r0Cloud).toBe(0);
  expect.soft(q.r1Cloud).toBeGreaterThan(0);
  expect.soft(q.r1Vis).toBeGreaterThan(0);
});

test('FT-61 可視性の情報を読めなければその部分を描かず失敗にする', async () => {
  let app = await fresh('FT-61');
  const s = fake!.inject({ dataset: 'D8', layer: 'visibility', file: 'octree.bin', node: 'r1', action: { type: 'status', status: 500 } });
  await app.openSite('Visibility 棟');
  await app.testId('view-failed').waitFor();
  await app.waitSettled();
  const a = { mag: await N(app, MAGENTA), drawn: await app.drawnPoints(), failed: await app.testId('view-failed').innerText() };
  s.remove();
  await app.testId('view-retry').click();
  await app.waitSettled();
  const b = { mag: await N(app, MAGENTA), drawn: await app.drawnPoints(), failed: await app.testId('view-failed').count() };
  app = await fresh('FT-61-b');
  fake!.inject({ dataset: 'D8', layer: 'visibility', file: 'metadata.json', action: { type: 'status', status: 500 } });
  await app.openSite('Visibility 棟');
  await app.openLeftSection('dataset');
  await app.testId('dataset-retry').waitFor();
  await app.waitSettled();
  const c = { row: await app.testId('dataset-row').filter({ hasText: 'vis' }).first().innerText(), retry: await app.testId('dataset-row').filter({ hasText: /^.*vis/ }).getByTestId('dataset-retry').count(), mag: await N(app, MAGENTA), cyan: await N(app, CYAN) };
  app = await fresh('FT-61-c');
  const meta = fake!.dataset('D8').cloud().visibilityMetadata as Record<string, unknown>;
  fake!.inject({ dataset: 'D8', layer: 'visibility', file: 'metadata.json', action: { type: 'json', body: { ...meta, encoding: 'DEFAULT' } } });
  await app.openSite('Visibility 棟');
  await app.waitSettled();
  await app.page.waitForTimeout(1000);
  await app.openLeftSection('dataset');
  const rows = await app.testId('dataset-row').evaluateAll((els) => els.map((e) => ({ text: (e as HTMLElement).innerText, cls: e.className, retry: e.querySelector('[data-testid=dataset-retry]') !== null })));
  const d = { rows, mag: await N(app, MAGENTA), cyan: await N(app, CYAN) };
  log('FT-61', { a, b, c, d });
  expect.soft(a.mag).toBe(0);
  expect.soft(a.drawn).toBe(2000);
  expect.soft(a.failed).toContain('1');
  expect.soft(b.drawn).toBe(2500);
  expect.soft(b.failed).toBe(0);
  expect.soft(c.retry).toBeGreaterThan(0);
  expect.soft(c.mag).toBe(0);
  expect.soft(c.cyan).toBeGreaterThan(0);
  const vis = d.rows.find((r) => /(^|\n)vis —/.test(r.text));
  expect.soft(vis?.cls).toContain('unavailable');
  expect.soft(vis?.retry).toBe(false);
  expect.soft(d.mag).toBe(0);
  expect.soft(d.cyan).toBeGreaterThan(0);
});

test('FT-62 点の上限が描く点を抑え、下げるとすぐ効く(密なデータ)', async () => {
  for (const a of apps.splice(0)) await a.cleanup();
  await fake?.stop();
  // Dense 群: 段 1 までの 9 ノードに 300 万点。全体表示で全ノードが選ばれ、200 万点を超える(仕様 §2.3)。
  fake = await FakeIvion.start({ extraSites: [denseSite({ id: 109, name: 'Dense 群', datasets: [{ key: 'D15', id: 15, name: 'dense', box: { min: [0, 0, 0], max: [16, 16, 16] } as never, color: DENSE_COLORS.red, points: 3_000_000 }] })] });
  const h = await start({ caseId: 'FT-62' });
  await h.loginWithMandate(fake, fake.F1, 'inst1');
  await h.openSite('Dense 群');
  // 点の上限は 3D 表示の帯の表示設定の「点群品質の設定」の詳細(2026-11-07 に右パネルの表示の区画から移した。機能設計 §47.2)。点群が出るまでは帯の ▾ が押せないので、サイトを開いてから読む。
  await openQualityDetail(h.page);
  const options = await h.testId('point-budget').locator('option').evaluateAll((os) => os.map((o) => [(o as HTMLOptionElement).value, (o as HTMLOptionElement).text, (o as HTMLOptionElement).selected]));
  let reached = true as boolean;
  await expect.poll(() => h.drawnPoints(), { timeout: 300_000, intervals: [1000] }).toBeGreaterThan(2_000_000).catch(() => { reached = false; });
  const peak = await h.drawnPoints();
  if (!reached) {
    log('FT-62', { options, reached, peak });
    expect.soft(reached, '前提: 表示点数が 2,000,000 を超える').toBe(true);
    return;
  }
  await h.testId('point-budget').selectOption('2000000');
  const samples: number[] = [];
  for (let i = 0; i < 50; i++) {
    samples.push(await h.drawnPoints());
    await h.page.waitForTimeout(100);
  }
  await h.testId('point-budget').selectOption('4000000');
  await closeDisplaySettings(h.page);
  await h.waitSettled(300_000);
  const at4 = await h.drawnPoints();
  const saved = settingsOf(h)?.['pointBudget'];
  log('FT-62', { options, peak, max2: Math.max(...samples), first: samples[0], at4, saved });
  expect.soft(options.map((o) => o[0])).toEqual(['2000000', '4000000', '8000000', '16000000', '24000000', '40000000', '60000000', '100000000']);
  expect.soft(options.find((o) => o[2])?.[0]).toBe('8000000');
  expect.soft(Math.max(...samples)).toBeLessThanOrEqual(2_000_000);
  expect.soft(at4).toBeGreaterThan(Math.max(...samples));
  expect.soft(at4).toBeLessThanOrEqual(4_000_000);
  expect.soft(saved).toBe(4000000);
});

test('FT-63 点の大きさがスライダで 1〜5 px に変わり、すぐ効いて保存される', async () => {
  const app = await opened('FT-63', 'Large 敷地');
  // 既定の方式は減衰(機能設計 §2.5.2)。固定にしてから固定の px を見る。点の大きさは 3D 表示の帯の表示設定の「点群表示の設定」の詳細(機能設計 §47.2)。
  // ポップオーバーは 3D 表示に重なるので、画素を数える前に閉じる。
  await openDisplayDetail(app.page);
  await app.testId('point-size-mode').selectOption('fixed');
  await app.page.waitForTimeout(300);
  const ps = app.testId('point-size');
  const attrs = { min: await ps.getAttribute('min'), max: await ps.getAttribute('max'), step: await ps.getAttribute('step'), value: await ps.inputValue(), label: await app.testId('point-size-value').innerText() };
  const octree = (): number => fake!.records.filter((r) => r.file === 'octree.bin').length;
  await closeDisplaySettings(app.page);
  await app.page.waitForTimeout(300);
  const n2 = await N(app, RED);
  const o0 = octree();
  const setSize = async (v: string): Promise<string> => {
    await openDisplayDetail(app.page);
    await app.testId('point-size').fill(v);
    const label = await app.testId('point-size-value').innerText();
    await closeDisplaySettings(app.page);
    await app.page.waitForTimeout(800);
    return label;
  };
  const l1 = await setSize('1');
  const n1 = await N(app, RED);
  const l5 = await setSize('5');
  const n5 = await N(app, RED);
  const o1 = octree();
  const saved = settingsOf(app)?.['pointSize'];
  const w0 = runWidthMode((await app.canvasShot()).image, RED);
  await app.shot('size5-before');
  await wheel(app, 2);
  await app.waitSettled();
  await waitStill(app);
  const w1 = runWidthMode((await app.canvasShot()).image, RED);
  await app.shot('size5-after');
  log('FT-63', { attrs, n1, n2, n5, l1, l5, o0, o1, saved, w0, w1 });
  expect.soft(attrs).toEqual({ min: '1', max: '5', step: '1', value: '2', label: '2 px' });
  expect.soft([l1, l5]).toEqual(['1 px', '5 px']);
  expect.soft(n1).toBeLessThan(n2);
  expect.soft(n2).toBeLessThan(n5);
  expect.soft(o1).toBe(o0);
  expect.soft(saved).toBe(5);
  expect.soft(Math.abs(w1 - w0)).toBeLessThanOrEqual(1);
});

test('FT-64 左ドラッグでその場で見回し、真上・真下を越えない', async () => {
  const app = await opened('FT-64', 'Beta 倉庫');
  const s0 = await app.canvasShot();
  const b0 = await B(app, BLUE);
  await dragCanvas(app, 100, 0);
  await waitStill(app);
  const s1 = await app.canvasShot();
  const b1 = await B(app, BLUE);
  // 全体を表示は向きを保って寄せる(機能設計 §2.5.1)ので、ここでは押さずに今の位置から回す(5,000px で真上・真下に届く)。
  const twice = async (dy: number) => {
    await dragCanvas(app, 0, dy, { steps: 50 });
    await waitStill(app);
    const x = await app.canvasShot();
    await dragCanvas(app, 0, dy, { steps: 50 });
    await waitStill(app);
    const y = await app.canvasShot();
    return { x, y, n: colorPixels(x.image, BLUE, x.exclude).count };
  };
  const down = await twice(5000);
  await app.shot('down');
  const up = await twice(-5000);
  await app.shot('up');
  const r = { d01: D(s0.image, s1.image), b0, b1, dDown: D(down.x.image, down.y.image), dUp: D(up.x.image, up.y.image), nA: down.n, nC: up.n };
  log('FT-64', r);
  expect.soft(r.d01).toBeGreaterThanOrEqual(2);
  expect.soft(b0 !== null && b1 !== null && Math.abs(center(b1).x - center(b0).x) > 20).toBe(true);
  expect.soft(r.dDown).toBeLessThanOrEqual(0.5);
  expect.soft(r.dUp).toBeLessThanOrEqual(0.5);
  expect.soft(Math.max(r.nA, r.nC)).toBeGreaterThan(0);
});

test('FT-65 Shift + 左ドラッグと右ドラッグで平行に動く', async () => {
  const app = await opened('FT-65', 'Beta 倉庫');
  const b0 = (await B(app, BLUE))!;
  await dragCanvas(app, 100, 0, { shift: true });
  await waitStill(app);
  const b1 = (await B(app, BLUE))!;
  // 全体を表示は箱を画面の端まで寄せる(機能設計 §2.5.1)ので押さず、横へ動かした所から縦へ動かす。
  const b2 = b1;
  await dragCanvas(app, 0, 100, { button: 'right' });
  await waitStill(app);
  const b3 = (await B(app, BLUE))!;
  log('FT-65', { b0, b1, b2, b3 });
  const size = (a: typeof b0, b: typeof b0): number => Math.max(Math.abs(a.width - b.width) / b.width, Math.abs(a.height - b.height) / b.height);
  expect.soft(size(b1, b0)).toBeLessThanOrEqual(0.03);
  expect.soft(Math.abs(center(b1).x - center(b0).x)).toBeGreaterThan(20);
  expect.soft(Math.abs(center(b1).y - center(b0).y)).toBeLessThan(Math.abs(center(b1).x - center(b0).x) / 3);
  expect.soft(size(b3, b2)).toBeLessThanOrEqual(0.03);
  expect.soft(Math.abs(center(b3).y - center(b2).y)).toBeGreaterThan(20);
  expect.soft(Math.abs(center(b3).x - center(b2).x)).toBeLessThan(Math.abs(center(b3).y - center(b2).y) / 3);
});

test('FT-66 ホイールがカーソルの方向へ前後に動き、サイトの外では距離に応じて量を伸ばす', async () => {
  const app = await opened('FT-66', 'Beta 倉庫');
  const b0 = (await B(app, BLUE))!;
  await wheel(app, 3);
  await waitStill(app);
  const b1 = (await B(app, BLUE))!;
  await wheel(app, -3);
  await waitStill(app);
  const b2 = (await B(app, BLUE))!;
  // 全体を表示は箱を画面の端まで寄せ、左上の外の点が画面の外になる(機能設計 §2.5.1)ので押さず、戻した所から回す。
  const c = await canvasCenter(app);
  const bf = b2;
  await wheel(app, 3, { x: c.box.x + bf.x - 40, y: c.box.y + bf.y - 40 });
  await waitStill(app);
  const b3 = (await B(app, BLUE))!;
  await app.openSite('Large 敷地');
  await app.waitSettled();
  await waitStill(app);
  const l0 = (await B(app, RED))!;
  await wheel(app, 3);
  await waitStill(app);
  const l1 = (await B(app, RED))!;
  log('FT-66', { b0, b1, b2, bf, b3, l0, l1 });
  expect.soft(b1.width).toBeGreaterThan(b0.width);
  expect.soft(Math.abs(b2.width - b0.width) / b0.width).toBeLessThanOrEqual(0.03);
  expect.soft(center(b3).x).toBeGreaterThan(center(bf).x);
  expect.soft(center(b3).y).toBeGreaterThan(center(bf).y);
  expect.soft(l1.width / l0.width).toBeGreaterThanOrEqual(1.05);
});

test('FT-67 W/S・A/D・Q/E が視線・右・上の軸で動き、同時押しが足され、Shift で速い', async () => {
  const app = await opened('FT-67', 'Beta 倉庫');
  await app.testId('view-canvas').click();
  const press = async (keys: string[]) => {
    await fit(app);
    await app.testId('view-canvas').focus().catch(() => undefined);
    const b0 = (await B(app, BLUE))!;
    await hold(app, keys, 1000);
    await waitStill(app);
    const b1 = (await B(app, BLUE))!;
    return { w0: b0.width, w1: b1.width, dx: center(b1).x - center(b0).x, dy: center(b1).y - center(b0).y };
  };
  const r: Record<string, Awaited<ReturnType<typeof press>>> = {};
  for (const k of ['w', 's', 'a', 'd', 'q', 'e']) r[k] = await press([k]);
  r['d2'] = await press(['d']);
  r['de'] = await press(['d', 'e']);
  r['shiftD'] = await press(['Shift', 'd']);
  log('FT-67', r);
  expect.soft(r['w']!.w1).toBeGreaterThan(r['w']!.w0);
  expect.soft(r['s']!.w1).toBeLessThan(r['s']!.w0);
  expect.soft(r['d']!.dx).toBeLessThan(-5);
  expect.soft(r['a']!.dx).toBeGreaterThan(5);
  expect.soft(r['e']!.dy).toBeGreaterThan(5);
  expect.soft(r['q']!.dy).toBeLessThan(-5);
  expect.soft(r['de']!.dx).toBeLessThan(-5);
  expect.soft(r['de']!.dy).toBeGreaterThan(5);
  expect.soft(Math.abs(r['shiftD']!.dx)).toBeGreaterThanOrEqual(2 * Math.abs(r['d2']!.dx));
});

test('FT-68 入力欄・選択欄・スライダのフォーカス中とダイアログの間はキーを受けない', async () => {
  const app = await opened('FT-68', 'Beta 倉庫');
  const base = await app.canvasShot();
  const check = async (): Promise<number> => {
    await app.page.waitForTimeout(500);
    return D(base.image, (await app.canvasShot()).image);
  };
  await app.testId('site-filter').focus();
  await hold(app, ['w'], 1000);
  const filterValue = await app.testId('site-filter').inputValue();
  const dFilter = await check();
  await app.testId('site-filter').fill('');
  // 選択欄とスライダは 3D 表示の帯の表示設定のポップオーバーの中(機能設計 §47.2)。ポップオーバーは 3D 表示に重なるので、比べる前に閉じる。
  await openQualityDetail(app.page);
  await app.testId('point-budget').focus();
  await hold(app, ['a'], 1000);
  const budget = await app.testId('point-budget').inputValue();
  await closeDisplaySettings(app.page);
  const dBudget = await check();
  await openDisplayDetail(app.page);
  await app.testId('point-size').focus();
  await hold(app, ['a'], 1000);
  await closeDisplaySettings(app.page);
  const dSize = await check();
  await app.testId('instance-add').click();
  await app.testId('dialog').waitFor();
  await app.testId('dialog').click({ position: { x: 5, y: 5 } });
  await hold(app, ['w'], 1000);
  // 枠の外の暗幕が canvas に重なるので、閉じてから比べる(W で動いていれば閉じた後も画が違う)。
  await app.page.keyboard.press('Escape');
  await expect(app.testId('dialog')).toHaveCount(0);
  const dDialog = await check();
  log('FT-68', { filterValue, dFilter, dBudget, budget, dSize, dDialog });
  expect.soft(filterValue.toLowerCase()).toContain('w');
  for (const d of [dFilter, dBudget, dSize, dDialog]) expect.soft(d).toBeLessThanOrEqual(0.5);
});

/** 口 D の今の視点(位置・方位・仰角)。 */
const viewOf = (app: AppHandle): Promise<{ position: number[]; yaw: number; pitch: number }> =>
  app.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: { dollhouse(): { view: { position: number[]; yaw: number; pitch: number } } } }).__siteVantageTestRenderer.dollhouse().view);
/** サイトの箱(クロップを入れて箱をリセットした箱。入切で視点は動かない。機能設計 §45.2)を読み、クロップを切る。 */
const siteBoxOf = async (app: AppHandle): Promise<{ center: number[]; size: number[]; yaw: number }> => {
  await app.openSection('clip');
  await app.testId('crop-toggle').check();
  await app.testId('view-cropping').waitFor();
  const read = () => app.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: { crop(): { box: { center: number[]; size: number[]; yaw: number } } } }).__siteVantageTestRenderer.crop().box);
  // 入れた直後の箱は今の位置が中心(機能設計 §45.2)。リセットがサイトの箱に替わるまで待ってから読む(押した直後に読むと入れた直後の箱を読む)。
  const entered = JSON.stringify(await read());
  await app.testId('crop-reset').click();
  await expect.poll(async () => JSON.stringify(await read()), { message: 'リセットで箱が替わらない' }).not.toBe(entered);
  const box = await read();
  await app.testId('crop-toggle').uncheck();
  await expect(app.testId('view-cropping')).toHaveCount(0);
  return box;
};

test('FT-69 全体を表示は今の向きのままその時点のサイトの箱を画面にちょうど収める', async () => {
  const app = await opened('FT-69', 'Alpha 現場');
  const base = await app.canvasShot();
  const fitBox = (await app.testId('view-fit').boundingBox())!;
  const cv = (await canvasCenter(app)).box;
  await dragCanvas(app, 120, 30);
  await wheel(app, 2);
  await app.testId('view-canvas').click();
  await hold(app, ['w'], 500);
  await waitStill(app);
  const moved = D(base.image, (await app.canvasShot()).image);
  const v0 = await viewOf(app);
  await fit(app);
  await app.waitSettled();
  await waitStill(app);
  const after = await app.canvasShot();
  const v1 = await viewOf(app);
  const site = await siteBoxOf(app);
  const fitted = await fitSpread(app, boxCorners8(site.center, site.size, site.yaw));
  const r = { dMoved: moved, v0, v1, fitted, red: colorPixels(after.image, RED, after.exclude).bounds, green: colorPixels(after.image, GREEN, after.exclude).bounds };
  await app.openLeftSection('dataset');
  await app.testId('dataset-row').filter({ hasText: 'green' }).getByTestId('dataset-toggle').uncheck();
  await fit(app);
  const red2 = (await B(app, RED))!;
  log('FT-69', { fitBox, cv, r, red2 });
  expect.soft(fitBox.x + fitBox.width).toBeGreaterThan(cv.x + cv.width - 40);
  expect.soft(fitBox.y).toBeLessThan(cv.y + 40);
  expect.soft(r.dMoved).toBeGreaterThanOrEqual(2);
  // 向きは押す前のまま、サイトの箱の 8 頂点が画面の中で、中央からの最大の広がりが 96 % 以上(機能設計 §2.5.1)。
  expect.soft(Math.abs(v1.yaw - v0.yaw)).toBeLessThanOrEqual(1e-6);
  expect.soft(Math.abs(v1.pitch - v0.pitch)).toBeLessThanOrEqual(1e-6);
  expect.soft(fitted.inside).toBe(true);
  expect.soft(fitted.spread).toBeGreaterThanOrEqual(0.96);
  expect.soft(inside(r.red, after.image.width, after.image.height)).toBe(true);
  expect.soft(inside(r.green, after.image.width, after.image.height)).toBe(true);
  expect.soft(Math.abs(red2.width - r.red!.width) / r.red!.width).toBeLessThanOrEqual(0.03);
  expect.soft(Math.abs(red2.height - r.red!.height) / r.red!.height).toBeLessThanOrEqual(0.03);
});

test('FT-91 proxy の塊を読んだ後に、proxy の先のノードも読んで Proxy 棟の全ノードを描く', async () => {
  const app = await opened('FT-91', 'Proxy 棟');
  const d10 = fake!.records.filter((r) => r.dataset === 'D10');
  const r = { h206: d10.filter((x) => x.file === 'hierarchy.bin' && x.status === 206).length, r0: d10.filter((x) => x.file === 'octree.bin' && x.node === 'r0' && x.status === 206).length, failed: await app.testId('view-failed').count(), drawn: await app.drawnPoints(), nRed: await N(app, RED) };
  log('FT-91', r);
  expect.soft(r.h206).toBeGreaterThanOrEqual(2);
  expect.soft(r.r0).toBe(1);
  expect.soft(r.failed).toBe(0);
  expect.soft(r.drawn).toBe(9000);
  expect.soft(r.nRed).toBeGreaterThan(0);
});
