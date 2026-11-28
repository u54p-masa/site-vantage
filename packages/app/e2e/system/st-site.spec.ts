// 総合試験 サイト・データセット・点群の表示(test-system/site-view.yml)。環境 F。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { DENSE_COLORS, denseSite } from '../fake-ivion/catalog.ts';
import type { FakeIvion, RequestRecord } from '../fake-ivion/server.ts';
import { APP_ROOT, type AppHandle } from '../support/app.ts';
import { type Image, type Rect, type Rgb, colorPixels, meanDifference } from '../support/pixels.ts';
import { S_BLUE, S_GREEN, S_LIGHTBLUE, S_MAGENTA, S_ORANGE, S_RED, S_YELLOW, canvasCenter, counts, drag, holdKey, keepMoving, observe, prepA, sleep, startFake, stLaunch, wheel } from './st-support.ts';

const ja = JSON.parse(readFileSync(join(APP_ROOT, 'src/renderer/i18n/ja.json'), 'utf8')) as { sites: Record<string, string>; datasets: { reason: Record<string, string> } };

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

const rowByLabel = (a: AppHandle, label: string) => a.testId('dataset-row').filter({ hasText: label });
const datasetsHead = async (a: AppHandle): Promise<string> => a.page.locator('sv-dataset-list .panel-head').innerText();

async function waitFirstPoint(a: AppHandle, timeout = 120_000): Promise<void> {
  await expect.poll(() => a.drawnPoints(), { timeout }).toBeGreaterThan(0);
}

/** bounds が canvas の端から margin 以上内側にある(状態行の高さは下端から除く)。 */
function inside(b: Rect | null, img: Image, margin = 2, bottom = 30): boolean {
  return b !== null && b.x >= margin && b.y >= margin && b.x + b.width <= img.width - margin && b.y + b.height <= img.height - bottom;
}

function strictCount(img: Image, c: Rgb, tol: number, exclude: readonly Rect[]): number {
  let n = 0;
  for (let y = 0; y < img.height; y++)
    for (let x = 0; x < img.width; x++) {
      const i = (y * img.width + x) * 3;
      if (Math.abs(img.rgb[i]! - c[0]) > tol || Math.abs(img.rgb[i + 1]! - c[1]) > tol || Math.abs(img.rgb[i + 2]! - c[2]) > tol) continue;
      if (exclude.some((r) => x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height)) continue;
      n++;
    }
  return n;
}

const octreeOf = (records: readonly RequestRecord[], ds?: string): RequestRecord[] => records.filter((r) => r.file === 'octree.bin' && r.layer === 'cloud' && (ds === undefined || r.dataset === ds));

test('ST-20 サイトの一覧を名前で絞り込み、読み込み中・0 件・絞り込みで 0 件を見分けられる', async () => {
  const f = await fake();
  f.setSiteList('iv', [
    { id: 201, name: 'Alpha 棟' },
    { id: 202, name: 'alpha 別館' },
    { id: 203, name: 'Beta' },
  ]);
  const delay = f.inject({ path: '/api/sites', delayMs: 5_000, action: { type: 'pass' } });
  app = await stLaunch('ST-20');
  await app.addInstance('https://dummy.example.invalid', 'dummy');
  await app.addInstance(f.F1, 'inst');
  const t = f.issueTokens('iv');
  await app.setTokens(f.F1, { accessToken: t.accessToken, refreshToken: t.refreshToken });
  await app.selectInstance('inst');
  await expect(app.testId('sites-status')).toHaveText(ja.sites['loading']!);
  const loading = await app.testId('sites-status').innerText();
  await expect(app.testId('site-row')).toHaveCount(3, { timeout: 20_000 });
  await app.testId('site-filter').fill('ALPHA');
  await expect(app.testId('site-row')).toHaveText(['Alpha 棟', 'alpha 別館']);
  await app.testId('site-filter').fill('存在しない名前');
  await expect(app.testId('sites-status')).toHaveText(ja.sites['noMatch']!);
  const noMatch = await app.testId('sites-status').innerText();
  await app.testId('site-filter').fill('');
  await expect(app.testId('site-row')).toHaveCount(3);
  delay.remove();
  f.setSiteList('iv', []);
  await app.selectInstance('dummy');
  await app.selectInstance('inst');
  await expect(app.testId('sites-status')).toHaveText(ja.sites['empty']!, { timeout: 20_000 });
  const empty = await app.testId('sites-status').innerText();
  expect(new Set([loading, noMatch, empty]).size).toBe(3);
  observe('ST-20', { loading, noMatch, empty });
});

test('ST-21 別のサイトへ切り替えると、前のサイトの読み込みが止まり、前の点が残らない', async () => {
  const f = await fake();
  f.inject({ path: '/_cdn/201', file: 'octree.bin', delayMs: 3_000, action: { type: 'pass' } });
  app = await stLaunch('ST-21');
  await prepA(app, f);
  await app.openSite('S-A');
  await waitFirstPoint(app);
  await app.openSite('S-B');
  const switched = Date.now();
  await expect(app.testId('dataset-row')).toHaveCount(1);
  await expect(app.testId('dataset-row')).toContainText('sb-yellow');
  await sleep(10_000);
  const c = await counts(app, { r: S_RED, g: S_GREEN, b: S_BLUE, y: S_YELLOW });
  await app.shot('after-10s');
  const newSA = f.records.filter((r) => r.time > switched + 50 && (r.subPath.startsWith('/_cdn/201/') || r.subPath.startsWith('/api/site/201')));
  expect(c.r + c.g + c.b).toBe(0);
  expect(c.y).toBeGreaterThan(0);
  expect(newSA.length).toBe(0);
  observe('ST-21', { pixels: c, newRequestsToSA: newSA.length });
});

test('ST-22 データセットごとに点群を出す・消すを切り替えられ、消した間は描かれず読まれない', async () => {
  const f = await fake();
  app = await stLaunch('ST-22');
  await prepA(app, f);
  await app.openSite('S-A');
  await app.waitSettled();
  const head0 = await datasetsHead(app);
  await app.openLeftSection('dataset');
  const toggles = await app.testId('dataset-toggle').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).checked));
  const c0 = await counts(app, { r: S_RED });
  await app.openLeftSection('dataset');
  await rowByLabel(app, 'sa-red').getByTestId('dataset-toggle').click();
  await sleep(500);
  const head1 = await datasetsHead(app);
  const c1 = await counts(app, { r: S_RED });
  const mark = f.records.length;
  await keepMoving(app, 6_000);
  await sleep(1000);
  const d1While = octreeOf(f.records.slice(mark), 'D1').length;
  await app.openLeftSection('dataset');
  await rowByLabel(app, 'sa-red').getByTestId('dataset-toggle').click();
  await expect.poll(async () => (await counts(app!, { r: S_RED })).r, { timeout: 60_000 }).toBeGreaterThan(0);
  await app.shot('re-shown');
  expect(toggles).toEqual([true, true, true]);
  expect(head0).toContain('3 / 3');
  expect(c0.r).toBeGreaterThan(0);
  expect(c1.r).toBe(0);
  expect(head1).toContain('2 / 3');
  expect(d1While).toBe(0);
  observe('ST-22', { head0, head1, red0: c0.r, redHidden: c1.r, d1RequestsWhileHidden: d1While });
});

test('ST-23 表示の対象でないデータセットは理由とともに出て、切り替えの対象にならない', async () => {
  const f = await fake();
  app = await stLaunch('ST-23');
  await prepA(app, f);
  await app.openSite('S-X');
  await expect(app.testId('dataset-row')).toHaveCount(6);
  await app.waitSettled();
  const texts = await app.testId('dataset-row').allInnerTexts();
  const unavailable = await app.testId('dataset-unavailable').allInnerTexts();
  for (const row of await app.testId('dataset-unavailable').all()) await row.click();
  await sleep(500);
  const retry = await app.testId('dataset-retry').count();
  const toggles = await app.testId('dataset-toggle').count();
  const drawn = await app.drawnPoints();
  const red = (await counts(app, { r: S_RED })).r;
  expect(unavailable.length).toBe(5);
  expect(retry).toBe(0);
  expect(toggles).toBe(1);
  expect(drawn).toBe(9_000);
  // 版 11.9.4。
  const old = await fake();
  old.setVersion('iv', '11.9.4');
  await prepA(app, old, 'old');
  await app.openSite('S-X');
  await expect(app.testId('dataset-unavailable')).toHaveCount(6, { timeout: 60_000 });
  await sleep(2_000);
  const oldTexts = await app.testId('dataset-unavailable').allInnerTexts();
  const oldDrawn = await app.drawnPoints();
  const oldRed = (await counts(app, { r: S_RED })).r;
  expect(oldTexts.every((t) => t.includes(ja.datasets.reason['oldVersion']!))).toBe(true);
  expect(oldDrawn).toBe(0);
  expect(oldRed).toBe(0);
  observe('ST-23', { rows1195: texts, drawn1195: drawn, red1195: red, rows1194: oldTexts, drawn1194: oldDrawn });
});

test('ST-24 全データの読み込みを待たずに点が出始め、途中であることが分かり、色が元のままである', async () => {
  const f = await fake();
  f.inject({ path: '/_cdn/201', file: 'octree.bin', delayMs: 1_000, action: { type: 'pass' } });
  app = await stLaunch('ST-24');
  await prepA(app, f);
  await app.openSite('S-A');
  await app.testId('view-loading').waitFor();
  const samples: { loading: boolean; drawn: number }[] = [];
  let shotWhileLoading: Record<"r" | "g" | "b", number> | null = null;
  for (let i = 0; i < 40; i++) {
    const loading = (await app.testId('view-loading').count()) > 0;
    samples.push({ loading, drawn: await app.drawnPoints() });
    if (loading && shotWhileLoading === null && samples.at(-1)!.drawn > 0) {
      shotWhileLoading = await counts(app, { r: S_RED, g: S_GREEN, b: S_BLUE });
      await app.shot('while-loading');
    }
    if (!loading) break;
    await sleep(500);
  }
  await app.waitSettled(300_000);
  await expect(app.testId('view-loading')).toHaveCount(0);
  const { image, exclude } = await app.canvasShot();
  const colors: Record<string, { loose: number; strict: number }> = {};
  for (const [k, c] of Object.entries({ r: S_RED, g: S_GREEN, b: S_BLUE })) colors[k] = { loose: colorPixels(image, c, exclude).count, strict: strictCount(image, c, 2, exclude) };
  const loadingDrawn = samples.filter((s) => s.loading).map((s) => s.drawn);
  const increasing = loadingDrawn.length >= 2 && loadingDrawn.at(-1)! > loadingDrawn.find((d) => d > 0)!;
  expect(shotWhileLoading).not.toBeNull();
  expect(shotWhileLoading!.r + shotWhileLoading!.g + shotWhileLoading!.b).toBeGreaterThan(0);
  expect(increasing).toBe(true);
  for (const v of Object.values(colors)) {
    expect(v.strict).toBeGreaterThan(0);
    expect(v.strict / v.loose).toBeGreaterThan(0.9);
  }
  observe('ST-24', { loadingDrawnSamples: loadingDrawn.slice(0, 20), shotWhileLoading, colors });
});

test('ST-25 視野の外の点データを読まず、近くは細かく遠くは粗く描き、近づくと点が描き足される', async () => {
  const f = await fake();
  app = await stLaunch('ST-25');
  await prepA(app, f);
  await app.openSite('S-A');
  await app.waitSettled(300_000);
  const mark0 = f.records.length;
  const levels = (rs: RequestRecord[]): Record<string, number> => {
    const out: Record<string, number> = {};
    for (const r of rs) if (r.node !== null) out[`${r.dataset}`] = Math.max(out[`${r.dataset}`] ?? 0, r.node.length - 1);
    return out;
  };
  const levelsAtFit = levels(octreeOf(f.records));
  // その場で 180 度見回し、データの無い方を向く。
  const c = await canvasCenter(app);
  // 慣性があるので 1 回ずつ止まるのを待ち、点が見えなくなるまで回す(最大 8 回)。
  for (let i = 0; i < 8; i++) {
    await drag(app, c.width * 0.2, 0, { steps: 10 });
    await sleep(1500);
    const v = await counts(app, { r: S_RED, g: S_GREEN, b: S_BLUE });
    if (v.r + v.g + v.b === 0) break;
  }
  const mark0b = f.records.length;
  await sleep(1000);
  await app.waitSettled(120_000);
  const away = await counts(app, { r: S_RED, g: S_GREEN, b: S_BLUE });
  await app.shot('facing-away');
  const awayRequests = octreeOf(f.records.slice(mark0b)).length;
  const turningRequests = octreeOf(f.records.slice(mark0, mark0b)).length;
  // 戻して D1 の方へ寄る。
  await app.testId('view-fit').click();
  await app.waitSettled(120_000);
  const before = await counts(app, { r: S_RED });
  const mark1 = f.records.length;
  const box = await canvasCenter(app);
  const shotFit = await app.canvasShot();
  const redBounds = colorPixels(shotFit.image, S_RED, shotFit.exclude).bounds!;
  const target = { x: box.left + redBounds.x + redBounds.width / 2, y: box.top + redBounds.y + redBounds.height / 2 };
  await app.page.mouse.move(target.x, target.y);
  for (let i = 0; i < 12; i++) {
    await app.page.mouse.wheel(0, -120);
    await sleep(80);
  }
  await app.waitSettled(300_000);
  const nearRequests = octreeOf(f.records.slice(mark1));
  const nearLevels = levels(nearRequests);
  const after = await counts(app, { r: S_RED, g: S_GREEN, b: S_BLUE });
  await app.shot('near-D1');
  const allLevels = levels(octreeOf(f.records));
  expect(away.r + away.g + away.b).toBe(0);
  expect(awayRequests).toBe(0);
  expect((nearLevels['D1'] ?? 0)).toBeGreaterThan(levelsAtFit['D1'] ?? 0);
  observe('ST-25', { levelsAtFit, awayPixels: away, awayRequests, turningRequests, nearRequestsByDataset: Object.fromEntries(['D1', 'D2', 'D3'].map((d) => [d, nearRequests.filter((r) => r.dataset === d).length])), nearLevels, allLevels, redBefore: before.r, after });
});

test('ST-26 必要な範囲だけを受信し、範囲の取得に応じない応答は打ち切ってノードの失敗にする', async () => {
  test.setTimeout(10 * 60_000);
  const f = await fake();
  app = await stLaunch('ST-26');
  await prepA(app, f);
  await app.openSite('S-A');
  await waitFirstPoint(app);
  await keepMoving(app, 60_000);
  await app.waitSettled(180_000);
  const oct = octreeOf(f.records);
  const allRanged = oct.every((r) => r.range !== null && r.status === 206);
  const size = f.dataset('D1').cloud().file('cloud', 'octree.bin')!.size;
  const received: Record<string, number> = {};
  for (const r of oct) received[r.dataset!] = (received[r.dataset!] ?? 0) + r.bytesSent;
  expect(oct.length).toBeGreaterThan(0);
  expect(allRanged).toBe(true);
  for (const v of Object.values(received)) expect(v).toBeLessThan(size);
  // 根のノードへの要求に、Range を無視した 200 を遅く流す。
  f.inject({ dataset: 'D1', file: 'octree.bin', node: 'r', count: 1, action: { type: 'full200', apparentBytes: size, bytesPerSecond: 20 * 1024 * 1024 } });
  await app.openSite('S-B');
  await waitFirstPoint(app);
  const mark = f.records.length;
  await app.openSite('S-A');
  await expect.poll(() => f.records.slice(mark).some((r) => r.dataset === 'D1' && r.node === 'r' && r.status === 200), { timeout: 60_000 }).toBe(true);
  const hit = f.records.slice(mark).find((r) => r.dataset === 'D1' && r.node === 'r' && r.status === 200)!;
  await expect.poll(() => hit.aborted, { timeout: 120_000 }).toBe(true);
  await app.waitSettled(180_000);
  await sleep(15_000);
  const failed = await app.testId('view-failed').innerText().catch(() => '');
  const again = f.records.slice(mark).filter((r) => r.dataset === 'D1' && r.node === 'r').length;
  const c = await counts(app, { g: S_GREEN, b: S_BLUE });
  expect(hit.bytesSent).toBeLessThan(size / 10);
  expect(failed).toContain('1');
  expect(again).toBe(1);
  expect(c.g + c.b).toBeGreaterThan(0);
  observe('ST-26', { octreeRequests: oct.length, allRanged, receivedBytes: received, fileSize: size, full200BytesSent: hit.bytesSent, failedText: failed, requestsForNode: again });
});

test('ST-27 データセットの 1 つが遅い・失敗するサイトでも表示が始まり、動かした視点が変わらない', async () => {
  test.setTimeout(10 * 60_000);
  const f = await fake();
  f.inject({ dataset: 'D2', path: '/api/site/201/affine_ref_sys', delayMs: 20_000, action: { type: 'pass' } });
  f.inject({ dataset: 'D3', path: '/api/site/201/storage', action: { type: 'status', status: 500 } });
  app = await stLaunch('ST-27');
  await prepA(app, f);
  const t0 = Date.now();
  await app.openSite('S-A');
  await waitFirstPoint(app);
  const firstMs = Date.now() - t0;
  const s1 = await app.canvasShot();
  const red1 = colorPixels(s1.image, S_RED, s1.exclude);
  await expect.poll(async () => (await counts(app!, { g: S_GREEN })).g, { timeout: 60_000 }).toBeGreaterThan(0);
  await app.waitSettled(180_000);
  const s2 = await app.canvasShot();
  const red2 = colorPixels(s2.image, S_RED, s2.exclude).bounds;
  const green2 = colorPixels(s2.image, S_GREEN, s2.exclude).bounds;
  await app.shot('both');
  await app.openLeftSection('dataset');
  await expect(rowByLabel(app, 'sa-blue').getByTestId('dataset-retry')).toBeVisible();
  // 選び直して動かす。
  await app.openSite('S-B');
  await waitFirstPoint(app);
  await app.openSite('S-A');
  await waitFirstPoint(app);
  await drag(app, 120, 40);
  await sleep(1500);
  const m1 = await app.canvasShot();
  const mRed1 = colorPixels(m1.image, S_RED, m1.exclude).bounds;
  await expect.poll(async () => (await counts(app!, { g: S_GREEN })).g, { timeout: 60_000 }).toBeGreaterThanOrEqual(0);
  await app.openLeftSection('dataset');
  await expect(rowByLabel(app, 'sa-green').getByTestId('dataset-toggle')).toBeVisible({ timeout: 60_000 });
  await expect(rowByLabel(app, 'sa-green')).not.toContainText('準備中', { timeout: 60_000 });
  await sleep(3000);
  const m2 = await app.canvasShot();
  const mRed2 = colorPixels(m2.image, S_RED, m2.exclude).bounds;
  await app.shot('moved-after-D2');
  const d3Failed = await rowByLabel(app, 'sa-blue').getByTestId('dataset-retry').count();
  const same = (a: Rect | null, b: Rect | null): boolean => a !== null && b !== null && Math.abs(a.x - b.x) <= 3 && Math.abs(a.y - b.y) <= 3 && Math.abs(a.width - b.width) <= 6 && Math.abs(a.height - b.height) <= 6;
  expect(firstMs).toBeLessThan(20_000);
  expect(inside(red1.bounds, s1.image)).toBe(true);
  expect(inside(red2, s2.image) && inside(green2, s2.image)).toBe(true);
  expect(same(mRed1, mRed2)).toBe(true);
  expect(d3Failed).toBe(1);
  observe('ST-27', { firstPointMs: firstMs, red1: red1.bounds, red2, green2, movedRedBefore: mRed1, movedRedAfter: mRed2 });
});

/** ST-28 の密なサイト S-D: S-A と同じ並びの D1・D2・D3 を各 100 万点、段 1 までの 9 ノードに置く(D1 は 300 万点、D2・D3 は各 100 万点。D1 に寄ると D1 の全ノードが選ばれる)。 */
function siteD() {
  const at = (x: number) => ({ min: [x, 0, 0] as const, max: [x + 50, 50, 50] as const });
  return denseSite({
    id: 208,
    name: 'S-D',
    datasets: [
      { key: 'DD1', id: 61, name: 'sd-red', box: at(0) as never, color: DENSE_COLORS.red, points: 3_000_000 },
      { key: 'DD2', id: 62, name: 'sd-green', box: at(100) as never, color: DENSE_COLORS.green, points: 1_000_000 },
      { key: 'DD3', id: 63, name: 'sd-blue', box: at(200) as never, color: DENSE_COLORS.blue, points: 1_000_000 },
    ],
  });
}

test('ST-28 描く点の数が上限を超えず、上限の変更が再読み込みの操作なしに効く', async () => {
  test.setTimeout(15 * 60_000);
  const f = await startFake({ extraSites: [siteD()] });
  fakes.push(f);
  app = await stLaunch('ST-28');
  await prepA(app, f);
  // 状態行の表示点数と上限を 100 ms ごとに読む。
  await app.page.evaluate(() => {
    const w = window as unknown as { __st28: [number, number][] };
    w.__st28 = [];
    setInterval(() => {
      const el = document.querySelector('[data-testid=view-drawn]');
      if (el === null) return;
      const nums = (el.textContent ?? '').match(/[\d,]+/g)?.map((s) => Number(s.replaceAll(',', ''))) ?? [];
      if (nums.length >= 2) w.__st28.push([nums[0]!, nums[1]!]);
    }, 100);
  });
  const options = await app.testId('point-budget').locator('option').evaluateAll((os) => os.map((o) => Number((o as HTMLOptionElement).value)));
  const def = Number(await app.testId('point-budget').inputValue());
  await app.openSite('S-D');
  await app.waitSettled(300_000);
  const settled = await app.drawnPoints();
  await app.testId('point-budget').selectOption(String(2_000_000));
  await app.page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const nextFrame = await app.drawnPoints();
  await sleep(5000);
  const after5 = await app.drawnPoints();
  // D1 に寄る。
  const box = await canvasCenter(app);
  const s = await app.canvasShot();
  const rb = colorPixels(s.image, S_RED, s.exclude).bounds!;
  await app.page.mouse.move(box.left + rb.x + rb.width / 2, box.top + rb.y + rb.height / 2);
  await app.testId('point-budget').selectOption(String(16_000_000));
  for (let i = 0; i < 40; i++) {
    await app.page.mouse.wheel(0, -120);
    await sleep(60);
  }
  await app.waitSettled(300_000);
  const at16 = await app.drawnPoints();
  await app.testId('point-budget').selectOption(String(2_000_000));
  await sleep(3000);
  const near2 = await counts(app, { r: S_RED, g: S_GREEN, b: S_BLUE });
  await app.shot('near-2M');
  const pairs = await app.page.evaluate(() => (window as unknown as { __st28: [number, number][] }).__st28);
  const over = pairs.filter(([d, b]) => d > b);
  expect(def).toBe(8_000_000);
  expect(over.length).toBe(0);
  expect(nextFrame).toBeLessThanOrEqual(2_000_000);
  observe('ST-28', { options, default: def, settledAt8M: settled, nextFrameAt2M: nextFrame, after5sAt2M: after5, at16M: at16, near2M: near2, samples: pairs.length, overBudget: over.length });
  expect(near2.r).toBeGreaterThan(0);
  // D1 に寄った状態で 1,600 万点にすると D1 の全点(300 万点)が選ばれ、200 万点へ下げると上限が効く。
  expect(at16).toBeGreaterThanOrEqual(3_000_000);
});

/** 孤立した点の画素の幅の最頻値: 被覆が半分以上(B < 128 かつ R・G > 150)の画素を 8 近傍でつなぎ、8 px 以下の塊の外接の幅を数える。 */
function runMode(img: Image, _c: Rgb, exclude: readonly Rect[]): number {
  const w = img.width;
  const mask = new Uint8Array(w * img.height);
  for (let y = 0; y < img.height; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 3;
      if (img.rgb[i + 2]! < 128 && img.rgb[i]! > 150 && img.rgb[i + 1]! > 150 && !exclude.some((r) => x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height)) mask[y * w + x] = 1;
    }
  const hist = new Map<number, number>();
  const stack: number[] = [];
  for (let start = 0; start < mask.length; start++) {
    if (mask[start] !== 1) continue;
    mask[start] = 2;
    stack.push(start);
    let minX = Infinity, maxX = -1, minY = Infinity, maxY = -1;
    while (stack.length > 0) {
      const q = stack.pop()!;
      const x = q % w, y = Math.floor(q / w);
      minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= w || yy >= img.height) continue;
        const k = yy * w + xx;
        if (mask[k] === 1) { mask[k] = 2; stack.push(k); }
      }
    }
    const bw = maxX - minX + 1, bh = maxY - minY + 1;
    if (bw <= 8 && bh <= 8 && bw === bh) hist.set(bw, (hist.get(bw) ?? 0) + 1);
  }
  return [...hist.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
}

test('ST-29 点の大きさの変更が再読み込みの操作なしに効く', async () => {
  const f = await fake();
  app = await stLaunch('ST-29');
  await prepA(app, f);
  await app.openSite('S-B');
  await app.waitSettled(300_000);
  const def = await app.testId('point-size-value').innerText();
  // 点がまばらになるまで寄る(根の近く)。
  const mark = f.records.length;
  await app.testId('point-size').focus();
  await app.page.keyboard.press('Home');
  const widths: Record<number, number> = {};
  for (let size = 1; size <= 5; size++) {
    if (size > 1) await app.page.keyboard.press('ArrowRight');
    await expect(app.testId('point-size-value')).toHaveText(`${size} px`);
    await sleep(800);
    const { image, exclude } = await app.canvasShot();
    widths[size] = runMode(image, S_YELLOW, exclude);
    await app.shot(`size-${size}`);
  }
  await sleep(1000);
  const added = f.records.length - mark;
  const dpr = await app.page.evaluate(() => window.devicePixelRatio);
  expect(def).toBe('2 px');
  for (let size = 1; size <= 5; size++) expect(widths[size]).toBe(size * dpr);
  expect(added).toBe(0);
  observe('ST-29', { default: def, runLengthMode: widths, dpr, newRequests: added });
});

test('ST-30 IVION で非表示にした点が描かれず、可視性の情報を持たないデータセットは全点が描かれる', async () => {
  const f = await fake();
  app = await stLaunch('ST-30');
  await prepA(app, f);
  await app.openSite('S-V');
  await expect(app.testId('dataset-toggle')).toHaveCount(3, { timeout: 60_000 });
  await app.waitSettled();
  const only = async (label: string): Promise<number> => {
    for (const l of ['v1', 'v2', 'v3']) {
      await app!.openLeftSection('dataset');
      const box = rowByLabel(app!, l).getByTestId('dataset-toggle');
      if ((await box.isChecked()) !== (l === label)) await box.click();
    }
    await app!.waitSettled();
    return app!.drawnPoints();
  };
  const v1 = await only('v1');
  const v2 = await only('v2');
  const mark = f.records.length;
  const v3 = await only('v3');
  await wheel(app, -120, 8);
  await app.waitSettled();
  const v3near = await app.drawnPoints();
  const pix = await counts(app, { m: S_MAGENTA, b: S_BLUE });
  await app.shot('v3-near');
  const r1 = f.records.filter((r) => r.dataset === 'V3' && r.layer === 'cloud' && r.file === 'octree.bin' && r.node === 'r1');
  const r10 = f.records.filter((r) => r.dataset === 'V3' && r.layer === 'cloud' && r.file === 'octree.bin' && r.node === 'r10');
  expect(v1).toBe(9000);
  expect(v2).toBe(9000);
  expect(v3).toBe(2500);
  expect(pix.m).toBe(0);
  expect(r1.length).toBe(0);
  expect(r10.length).toBeGreaterThan(0);
  observe('ST-30', { v1, v2, v3, v3near, pixels: pix, r1Requests: r1.length, r10Requests: r10.length, recordsSince: f.records.length - mark });
});

test('ST-31 可視性の情報を読めなかった部分の点が描かれず、通信の失敗として知らされる', async () => {
  const f = await fake();
  const mask = f.inject({ dataset: 'V3', layer: 'visibility', file: 'octree.bin', node: 'r0', action: { type: 'status', status: 500 } });
  app = await stLaunch('ST-31');
  await prepA(app, f);
  await app.openSite('S-V');
  await expect(app.testId('dataset-toggle')).toHaveCount(3, { timeout: 60_000 });
  for (const l of ['v1', 'v2']) await rowByLabel(app, l).getByTestId('dataset-toggle').click();
  await expect(app.testId('view-failed')).toBeVisible({ timeout: 60_000 });
  await app.waitSettled();
  const drawnFail = await app.drawnPoints();
  const failed = await app.testId('view-failed').innerText();
  const pixFail = await counts(app, { m: S_MAGENTA, b: S_BLUE });
  await app.shot('mask-500');
  mask.remove();
  await app.testId('view-retry').click();
  await expect(app.testId('view-failed')).toHaveCount(0, { timeout: 60_000 });
  await app.waitSettled();
  const drawnOk = await app.drawnPoints();
  const pixOk = await counts(app, { m: S_MAGENTA });
  // metadata.json を 500。
  f.inject({ dataset: 'V3', layer: 'visibility', file: 'metadata.json', action: { type: 'status', status: 500 } });
  await app.openSite('S-A');
  await waitFirstPoint(app);
  await app.openSite('S-V');
  await app.openLeftSection('dataset');
  await expect(rowByLabel(app, 'v3').getByTestId('dataset-retry')).toBeVisible({ timeout: 60_000 });
  await app.waitSettled();
  const blueMeta = (await counts(app, { b: S_BLUE, m: S_MAGENTA }));
  expect(drawnFail).toBe(2000);
  expect(failed).toContain('1');
  expect(pixFail.m).toBe(0);
  expect(drawnOk).toBe(2500);
  expect(pixOk.m).toBe(0);
  expect(blueMeta.b + blueMeta.m).toBe(0);
  observe('ST-31', { drawnWithMaskFail: drawnFail, failedText: failed, pixFail, drawnAfterRetry: drawnOk, metadata500Pixels: blueMeta });
});

/** a の画素のうち、距離 r 以内に b の画素がある割合。 */
function overlap(a: Image, ca: Rgb, b: Image, cb: Rgb, exclude: readonly Rect[], r = 2): number {
  const mask = (img: Image, c: Rgb): Uint8Array => {
    const m = new Uint8Array(img.width * img.height);
    for (let i = 0; i < m.length; i++) if (Math.abs(img.rgb[i * 3]! - c[0]) <= 24 && Math.abs(img.rgb[i * 3 + 1]! - c[1]) <= 24 && Math.abs(img.rgb[i * 3 + 2]! - c[2]) <= 24) m[i] = 1;
    for (const e of exclude) for (let y = e.y; y < e.y + e.height; y++) for (let x = e.x; x < e.x + e.width; x++) if (x >= 0 && y >= 0 && x < img.width && y < img.height) m[y * img.width + x] = 0;
    return m;
  };
  const ma = mask(a, ca);
  const mb = mask(b, cb);
  let total = 0;
  let hit = 0;
  for (let y = 0; y < a.height; y++)
    for (let x = 0; x < a.width; x++) {
      if (ma[y * a.width + x] === 0) continue;
      total++;
      let found = false;
      for (let dy = -r; dy <= r && !found; dy++) for (let dx = -r; dx <= r && !found; dx++) {
        const xx = x + dx;
        const yy = y + dy;
        if (xx >= 0 && yy >= 0 && xx < b.width && yy < b.height && mb[yy * b.width + xx] === 1) found = true;
      }
      if (found) hit++;
    }
  return total === 0 ? 0 : hit / total;
}

test('ST-32 変換の異なるデータセットがサイト座標で同じ位置に重なる', async () => {
  const f = await fake();
  app = await stLaunch('ST-32');
  await prepA(app, f);
  await app.openSite('S-C');
  await app.waitSettled();
  await app.testId('view-fit').click();
  await app.waitSettled();
  // 平面の中心へ寄る。
  await wheel(app, -120, 10);
  await app.waitSettled();
  const toggle = (l: string) => rowByLabel(app!, l).getByTestId('dataset-toggle');
  await toggle('sc-lightblue').click();
  await app.waitSettled();
  const only5a = await app.canvasShot();
  await app.shot('d5-only');
  await sleep(500);
  const only5b = await app.canvasShot();
  await toggle('sc-lightblue').click();
  await toggle('sc-orange').click();
  await app.waitSettled();
  const only6 = await app.canvasShot();
  await app.shot('d6-only');
  const n5 = colorPixels(only5a.image, S_ORANGE, only5a.exclude).count;
  const n6 = colorPixels(only6.image, S_LIGHTBLUE, only6.exclude).count;
  const o56 = overlap(only5a.image, S_ORANGE, only6.image, S_LIGHTBLUE, only5a.exclude);
  const o65 = overlap(only6.image, S_LIGHTBLUE, only5a.image, S_ORANGE, only6.exclude);
  const stable = meanDifference(only5a.image, only5b.image);
  expect(n5).toBeGreaterThan(1000);
  expect(n6).toBeGreaterThan(1000);
  expect(o56).toBeGreaterThan(0.95);
  expect(o65).toBeGreaterThan(0.95);
  expect(stable).toBeLessThanOrEqual(0.5);
  observe('ST-32', { orangePixels: n5, lightbluePixels: n6, overlap5to6: o56, overlap6to5: o65, sameViewMeanDiff: stable });
});

function centroid(img: Image, colors: Rgb[], exclude: readonly Rect[]): { x: number; y: number; n: number } {
  let sx = 0;
  let sy = 0;
  let n = 0;
  for (let y = 0; y < img.height; y++)
    for (let x = 0; x < img.width; x++) {
      if (exclude.some((r) => x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height)) continue;
      const i = (y * img.width + x) * 3;
      if (colors.some((c) => Math.abs(img.rgb[i]! - c[0]) <= 16 && Math.abs(img.rgb[i + 1]! - c[1]) <= 16 && Math.abs(img.rgb[i + 2]! - c[2]) <= 16)) {
        sx += x;
        sy += y;
        n++;
      }
    }
  return { x: n === 0 ? NaN : sx / n, y: n === 0 ? NaN : sy / n, n };
}

test('ST-33 ドラッグ・ホイール・キーで視点を動かせる', async () => {
  test.setTimeout(10 * 60_000);
  const f = await fake();
  app = await stLaunch('ST-33');
  await prepA(app, f);
  await app.openSite('S-A');
  await app.waitSettled(300_000);
  const all = [S_RED, S_GREEN, S_BLUE];
  const measure = async (): Promise<{ x: number; y: number; n: number; img: Image }> => {
    await sleep(400);
    const s = await app!.canvasShot();
    // n は中央の緑の外接の幅(寄ると広がる)。
    return { ...centroid(s.image, all, s.exclude), n: colorPixels(s.image, S_GREEN, s.exclude).bounds?.width ?? 0, img: s.image };
  };
  const reset = async (): Promise<void> => {
    await app!.testId('view-fit').click();
    await sleep(800);
  };
  const res: Record<string, unknown> = {};
  const step = async (name: string, act: () => Promise<void>): Promise<{ dx: number; dy: number; dn: number; diff: number }> => {
    await reset();
    const a = await measure();
    await act();
    const b = await measure();
    const r = { dx: Math.round(b.x - a.x), dy: Math.round(b.y - a.y), dn: b.n - a.n, diff: Number(meanDifference(a.img, b.img).toFixed(2)) };
    res[name] = r;
    return r;
  };
  const look = await step('leftDragRight', () => drag(app!, 100, 0));
  const pan = await step('shiftDragRight', () => drag(app!, 100, 0, { shift: true }));
  const rpan = await step('rightDragRight', () => drag(app!, 100, 0, { button: 'right' }));
  const wf = await step('wheelForward', () => wheel(app!, -120, 3));
  const wb = await step('wheelBack', () => wheel(app!, 120, 3));
  const keys: Record<string, { dx: number; dy: number; dn: number; diff: number }> = {};
  for (const k of ['KeyW', 'KeyS', 'KeyA', 'KeyD', 'KeyQ', 'KeyE']) keys[k] = await step(k, () => holdKey(app!, k, 1000));
  const fastD = await step('Shift+KeyD', () => holdKey(app!, 'KeyD', 1000, true));
  // 真上を越えるまでドラッグ: 上へ大きく引いた後、さらに引いても画が変わらない。
  await reset();
  const c = await canvasCenter(app);
  await drag(app, 0, c.height * 2, { steps: 40 });
  const top1 = await measure();
  await drag(app, 0, c.height * 2, { steps: 40 });
  const top2 = await measure();
  const pole = meanDifference(top1.img, top2.img);
  res['beyondPoleDiff'] = Number(pole.toFixed(2));
  // 入力欄とダイアログでは W が効かない。
  await reset();
  const base = await measure();
  await app.testId('site-filter').focus();
  await holdKey(app, 'KeyW', 1000);
  const inInput = meanDifference(base.img, (await measure()).img);
  await app.testId('site-filter').fill('');
  await app.testId('instance-add').click();
  await app.testId('dialog').waitFor();
  await app.page.locator('body').press('KeyW');
  await app.testId('dialog-url').blur();
  await holdKey(app, 'KeyW', 1000);
  await app.testId('dialog-cancel').click();
  const inDialog = meanDifference(base.img, (await measure()).img);
  res['wInInput'] = Number(inInput.toFixed(2));
  res['wInDialog'] = Number(inDialog.toFixed(2));
  observe('ST-33', res);
  expect(look.diff).toBeGreaterThanOrEqual(2);
  expect(Math.abs(pan.dx)).toBeGreaterThan(5);
  expect(Math.abs(rpan.dx)).toBeGreaterThan(5);
  expect(Math.sign(pan.dx)).toBe(Math.sign(rpan.dx));
  expect(wf.dn).toBeGreaterThan(0);
  expect(wb.dn).toBeLessThan(0);
  expect(keys['KeyW']!.dn).toBeGreaterThan(0);
  expect(keys['KeyS']!.dn).toBeLessThan(0);
  expect(Math.sign(keys['KeyA']!.dx)).toBe(-Math.sign(keys['KeyD']!.dx));
  expect(keys['KeyD']!.dx).toBeLessThan(0);
  expect(keys['KeyQ']!.dy).toBeLessThan(0);
  expect(keys['KeyE']!.dy).toBeGreaterThan(0);
  expect(Math.abs(fastD.dx)).toBeGreaterThan(Math.abs(keys['KeyD']!.dx));
  expect(pole).toBeLessThanOrEqual(0.5);
  expect(inInput).toBeLessThanOrEqual(0.5);
  expect(inDialog).toBeLessThanOrEqual(0.5);
});

test('ST-34 初期視点と全体を表示で、対象のデータセットの全体が画面に収まる', async () => {
  test.setTimeout(10 * 60_000);
  const f = await fake();
  f.inject({ dataset: 'D2', path: '/api/site/201/affine_ref_sys', delayMs: 15_000, action: { type: 'pass' } });
  // アプリの API の時間切れが 30 秒なので、1 本の要求の遅延は 28 秒にする(準備の全体で約 30 秒)。
  f.inject({ dataset: 'D3', path: '/api/site/201/affine_ref_sys', delayMs: 28_000, action: { type: 'pass' } });
  app = await stLaunch('ST-34');
  await prepA(app, f);
  const t0 = Date.now();
  await app.openSite('S-A');
  await waitFirstPoint(app);
  const s = async (name: string) => {
    const shot = await app!.canvasShot();
    await app!.shot(name);
    const b = (c: Rgb) => colorPixels(shot.image, c, shot.exclude).bounds;
    return { r: b(S_RED), g: b(S_GREEN), bl: b(S_BLUE), img: shot.image };
  };
  const first = await s('first');
  await sleep(Math.max(0, t0 + 13_500 - Date.now()));
  const beforeD2 = await s('before-D2');
  await expect.poll(async () => (await counts(app!, { g: S_GREEN })).g, { timeout: 30_000 }).toBeGreaterThan(0);
  await expect(app.testId('view-loading')).toHaveCount(0, { timeout: 120_000 });
  const afterD2 = await s('after-D2');
  await sleep(Math.max(0, t0 + 26_500 - Date.now()));
  const beforeD3 = await s('before-D3');
  await expect.poll(async () => (await counts(app!, { b: S_BLUE })).b, { timeout: 30_000 }).toBeGreaterThan(0);
  await app.waitSettled(180_000);
  const afterD3 = await s('after-D3');
  await drag(app, 200, 80);
  await sleep(800);
  await app.testId('view-fit').click();
  await app.waitSettled();
  const fit = await s('fit');
  await app.openLeftSection('dataset');
  await rowByLabel(app, 'sa-red').getByTestId('dataset-toggle').click();
  await app.testId('view-fit').click();
  await app.waitSettled();
  const fitNoD1 = await s('fit-no-D1');
  const close = (a: Rect | null, b: Rect | null): boolean => a !== null && b !== null && Math.abs(a.x - b.x) <= 3 && Math.abs(a.y - b.y) <= 3 && Math.abs(a.x + a.width - b.x - b.width) <= 3 && Math.abs(a.y + a.height - b.y - b.height) <= 3;
  const res = {
    firstInside: inside(first.r, first.img),
    unchangedUntilD2: close(first.r, beforeD2.r),
    afterD2Inside: inside(afterD2.r, afterD2.img) && inside(afterD2.g, afterD2.img),
    viewWidenedAtD2: afterD2.r !== null && beforeD2.r !== null && afterD2.r.width < beforeD2.r.width,
    afterD3Inside: inside(afterD3.r, afterD3.img) && inside(afterD3.g, afterD3.img) && inside(afterD3.bl, afterD3.img),
    viewWidenedAtD3: afterD3.r !== null && beforeD3.r !== null && afterD3.r.width < beforeD3.r.width,
    fitInside: inside(fit.r, fit.img) && inside(fit.g, fit.img) && inside(fit.bl, fit.img),
    fitNoD1Inside: inside(fitNoD1.g, fitNoD1.img) && inside(fitNoD1.bl, fitNoD1.img),
  };
  observe('ST-34', { ...res, bounds: { first: first.r, beforeD2: beforeD2.r, afterD2: [afterD2.r, afterD2.g], afterD3: [afterD3.r, afterD3.g, afterD3.bl], fit: [fit.r, fit.g, fit.bl], fitNoD1: [fitNoD1.g, fitNoD1.bl] } });
  for (const [k, v] of Object.entries(res)) expect(v, k).toBe(true);
});
