// パノラマの速い移動と、写真と地図のタイルのキャッシュの主なケース(機能試験 test-functional/pano-fast.yml の FT-2800〜FT-2803。詳細設計 §43.8、機能設計 §43)。
// 偽 IVION の地図棟の .nvr を kke と同じ段の形(段 0〜2 が一辺 128・256・512 px)にし、.nvr の要求に 120 ms の遅れを足す。
// 押してからの時間は、押下(mousedown。パノラマの表示は pointerdown を止めるため)から口 V の値が替わったフレームまでを、renderer の中の rAF の記録で測る。
// 本物の kke のケース(FT-2803)は、パスワードの環境変数が無ければ skip する。読み取りだけ。
import { expect, test } from '@playwright/test';
import type { PanoViewProbe, ViewerStats } from '../src/shared/test-probe.ts';
import { MAP_PANOS, MAP_SITE_ID, MAP_SITE_NAME, mapSiteModel, panoMapSite } from './fake-ivion/pano-map-site.ts';
import { dollhouseRoomSite } from './fake-ivion/dollhouse-room.ts';
import { FakeIvion } from './fake-ivion/server.ts';
import { AppHandle, launchApp } from './support/app.ts';
import { kkeAccount, kkeSecrets, loginKke } from './support/kke.ts';

let fake: FakeIvion | null = null;
let app: AppHandle | null = null;

test.afterEach(async ({}, info) => {
  if (info.status !== info.expectedStatus) for (const l of app?.consoleLines.filter((x) => /error/i.test(x)).slice(0, 20) ?? []) console.log(`console: ${l.slice(0, 400)}`);
  await app?.cleanup();
  app = null;
  await fake?.stop();
  fake = null;
});

type Probe = { panoView(): PanoViewProbe | null; setPanoWipeMs(ms: number): void; setPanoPrefetchCount(count: number): void };
type Event = { readonly t: number; readonly ev: string };
const probe = (a: AppHandle): Promise<PanoViewProbe> => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.panoView()!);
const setPrefetch = (a: AppHandle, n: number): Promise<void> => a.page.evaluate((v) => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.setPanoPrefetchCount(v), n);
const viewerStats = (a: AppHandle): Promise<ViewerStats> => a.app.evaluate(() => (globalThis as unknown as { __siteVantageTest: { viewerStats(): ViewerStats } }).__siteVantageTest.viewerStats());
const cacheStats = (a: AppHandle): Promise<{ cloud: { hits: number }; pano: { hits: number } }> => a.app.evaluate(() => (globalThis as unknown as { __siteVantageTest: { cacheStats(): never } }).__siteVantageTest.cacheStats());

async function drag(a: AppHandle, dx: number, dy: number): Promise<void> {
  const box = (await a.testId('view-canvas').boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await a.page.mouse.move(x, y);
  await a.page.mouse.down();
  for (let i = 1; i <= 10; i++) await a.page.mouse.move(x + (dx * i) / 10, y + (dy * i) / 10);
  await a.page.mouse.up();
}

async function turnTo(a: AppHandle, yaw: number, pitch: number): Promise<void> {
  const box = (await a.testId('view-canvas').boundingBox())!;
  const look = (await probe(a)).look!;
  const k = look.fov / box.height;
  await drag(a, (((yaw - look.yaw + 540) % 360) - 180) / k, (pitch - look.pitch) / k);
}

/** renderer の中で、押下と口 V の値(kind|currentId|stage|演出中か)の替わりを rAF ごとに記録する。 */
async function installTimeline(a: AppHandle): Promise<void> {
  await a.page.evaluate(() => {
    const g = globalThis as unknown as { __pf?: { t: number; ev: string }[]; __siteVantageTestRenderer: Probe };
    if (g.__pf !== undefined) return;
    const log: { t: number; ev: string }[] = [];
    g.__pf = log;
    window.addEventListener('mousedown', () => log.push({ t: performance.now(), ev: 'down' }), true);
    let last = '';
    const tick = (): void => {
      const p = g.__siteVantageTestRenderer.panoView();
      const s = p === null ? 'null' : `${p.kind}|${p.currentId}|${p.stage}|${p.wipe === null ? 'n' : 'w'}`;
      if (s !== last) {
        last = s;
        log.push({ t: performance.now(), ev: s });
      }
      requestAnimationFrame(tick);
    };
    tick();
  });
}
const takeTimeline = (a: AppHandle): Promise<Event[]> => a.page.evaluate(() => (globalThis as unknown as { __pf: { t: number; ev: string }[] }).__pf.splice(0));

/** 記録の中の最後の押下からの時間(ms)。match に合う最初の値の時刻。 */
function since(tl: readonly Event[], match: (ev: string) => boolean): { readonly text: string; readonly at: (m: (ev: string) => boolean) => number | null } {
  const downs = tl.filter((e) => e.ev === 'down');
  const t0 = downs.at(-1)?.t ?? tl[0]?.t ?? 0;
  const after = tl.filter((e) => e.t >= t0 && e.ev !== 'down');
  return {
    text: after.filter((e) => match(e.ev)).map((e) => `${(e.t - t0).toFixed(0)}:${e.ev}`).join('  '),
    at: (m) => {
      const e = after.find((x) => m(x.ev));
      return e === undefined ? null : e.t - t0;
    },
  };
}

/** 画面の中の隣の印(今のパノラマ以外)。無ければ向きを替えて探す。 */
async function visibleMarker(a: AppHandle, want?: number): Promise<{ imageId: number; x: number; y: number }> {
  const cv = (await a.testId('view-canvas').boundingBox())!;
  const pick = async () => {
    const p = await probe(a);
    return p.markers.filter((m) => m.imageId !== p.currentId && (want === undefined || m.imageId === want) && m.x > 20 && m.y > 20 && m.x < cv.width - 20 && m.y < cv.height - 20).sort((x, y) => y.r - x.r)[0];
  };
  let m = await pick();
  for (const yaw of [0, 180, 90, 270]) {
    if (m !== undefined) break;
    await turnTo(a, yaw, -30);
    m = await pick();
  }
  expect(m, '隣の印が画面に無い').toBeDefined();
  return m!;
}

async function clickMarker(a: AppHandle, m: { x: number; y: number }): Promise<void> {
  const cv = (await a.testId('view-canvas').boundingBox())!;
  await a.page.mouse.click(cv.x + m.x, cv.y + m.y);
}

const panoGets = (records: FakeIvion['records'], number: number) => records.filter((r) => r.file === `pano/${number}.nvr` && r.method === 'GET');

test('パノラマの速い移動の見本 段を範囲で読んでプログレッシブに替わり、先読みした隣は待たずに移り、開き直すと本文を IVION から読まない', async () => {
  test.setTimeout(8 * 60_000);
  // 開き直しのために別のサイトを 1 つ足す(開いているサイトの開くボタンでは開き直さない。機能設計 §左パネルの選択 / left-select)。
  const other = dollhouseRoomSite();
  const f = await FakeIvion.start({ catalog: 'none', extraSites: [await panoMapSite({ levels: true }), other] });
  fake = f;
  f.setSiteModel(MAP_SITE_ID, mapSiteModel());
  f.inject({ dataset: 'MAP1', file: 'pano/', delayMs: 120, action: { type: 'pass' } });
  const a = new AppHandle({ caseId: 'pano-fast-sample' });
  app = a;
  await a.launch();
  await a.loginWithMandate(f, f.F1, 'inst1');
  await a.openSite(MAP_SITE_NAME);
  await a.waitSettled();
  await expect.poll(async () => (await probe(a)).panos, { message: 'パノラマの一覧が届かない' }).toBe(MAP_PANOS.length);
  await installTimeline(a);

  // FT-2800: 先に読んでいない隣の印を押す。先読みを止めて入り、隣へ移る。
  await setPrefetch(a, 0);
  await a.testId('view-kind-pano').click();
  await expect.poll(async () => (await probe(a)).stage).toBe('fine');
  const from = (await probe(a)).currentId!;
  const m0 = await visibleMarker(a);
  await a.page.waitForTimeout(1500);
  await takeTimeline(a);
  const before0 = f.records.length;
  await clickMarker(a, m0);
  await expect.poll(async () => {
    const q = await probe(a);
    return q.currentId !== from && q.stage === 'fine' && q.wipe === null;
  }, { intervals: [50] }).toBe(true);
  const to0 = (await probe(a)).currentId!;
  const tl0 = since(await takeTimeline(a), () => true);
  console.log(`pano-fast FT-2800: ${from} → ${to0}  ${tl0.text}`);
  const start0 = tl0.at((e) => e.endsWith('|w'))!;
  const medium0 = tl0.at((e) => e.includes('|medium|'));
  const fine0 = tl0.at((e) => e.includes('|fine|'))!;
  expect(start0, '演出が始まらない').not.toBeNull();
  expect(start0).toBeLessThan(1500);
  expect(medium0, '中くらいの段に替わらない').not.toBeNull();
  expect(medium0!).toBeGreaterThanOrEqual(start0);
  expect(fine0).toBeGreaterThanOrEqual(medium0!);
  // 地図棟の画像 ID は .nvr の番号と同じ。
  const gets0 = panoGets(f.records.slice(before0), to0);
  console.log(`  GET ${gets0.map((r) => r.range).join(', ')}  計 ${gets0.reduce((s, r) => s + r.bytesSent, 0)} B`);
  expect(gets0.length).toBeGreaterThan(0);
  expect(gets0.every((r) => r.range !== null && !/^bytes=0-$/.test(r.range))).toBe(true);
  const total0 = gets0.reduce((s, r) => s + r.bytesSent, 0);
  // 全長は末尾の目次の範囲の終わり + 1。
  const whole = Math.max(...gets0.map((r) => Number(/-(\d+)$/.exec(r.range!)?.[1] ?? 0) + 1));
  expect(total0).toBeLessThan(whole);

  // FT-2801: 先読みを戻すと、細かい段の後に近くのパノラマの粗い段が棚に入る。その印を押すと 0.1 秒以内に演出が始まり、その移動で目次と段 0 を読まない。
  await setPrefetch(a, 6);
  await turnTo(a, (await probe(a)).look!.yaw, -30);
  const here = (await probe(a)).currentId!;
  // 今のパノラマで細かい段まで読み直すために、いったん戻って入り直す(先読みは細かい段の後に始まる)。
  await a.page.keyboard.press('Escape');
  await expect.poll(async () => (await probe(a)).kind).toBe('cloud');
  await a.testId('view-kind-pano').click();
  await expect.poll(async () => (await probe(a)).currentId).toBe(here);
  await expect.poll(async () => (await probe(a)).stage).toBe('fine');
  await expect.poll(async () => (await probe(a)).prefetched.length, { message: '先読みが棚に入らない' }).toBeGreaterThanOrEqual(MAP_PANOS.length - 1);
  const m1 = await visibleMarker(a);
  expect((await probe(a)).prefetched).toContain(m1.imageId);
  await a.page.waitForTimeout(1000);
  await takeTimeline(a);
  const before1 = f.records.length;
  await clickMarker(a, m1);
  await expect.poll(async () => {
    const q = await probe(a);
    return q.currentId !== here && q.stage === 'fine' && q.wipe === null;
  }, { intervals: [50] }).toBe(true);
  const to1 = (await probe(a)).currentId!;
  const tl1 = since(await takeTimeline(a), () => true);
  console.log(`pano-fast FT-2801: ${here} → ${to1}  ${tl1.text}  (先読み ${JSON.stringify((await probe(a)).prefetched)})`);
  expect(tl1.at((e) => e.endsWith('|w'))!).toBeLessThan(100);
  const gets1 = panoGets(f.records.slice(before1), to1);
  console.log(`  GET ${gets1.map((r) => r.range).join(', ')}`);
  expect(gets1.filter((r) => /^bytes=0-/.test(r.range ?? '')), '段 0 を読み直した').toEqual([]);

  // FT-2802: 開き直して同じパノラマへ入ると、写真・地図のタイル・グリッドマップ・点群のノードの本文を IVION から読まない(大きさの確かめだけ)。
  await a.page.keyboard.press('Escape');
  await expect.poll(async () => (await probe(a)).kind).toBe('cloud');
  const hits = await cacheStats(a);
  const vs = await viewerStats(a);
  // 開いているサイトの開くボタンは何もしないので、別のサイトを開いてから戻る。
  await a.openSite(other.name);
  await a.waitSettled();
  const before2 = f.records.length;
  await a.openSite(MAP_SITE_NAME);
  await a.waitSettled();
  await expect.poll(async () => (await probe(a)).panos).toBe(MAP_PANOS.length);
  await a.testId('view-kind-pano').click();
  await expect.poll(async () => (await probe(a)).stage).toBe('fine');
  await a.page.waitForTimeout(3000);
  const after = f.records.slice(before2);
  const bodies = after.filter((r) => r.method === 'GET' && r.file !== null && (r.file.startsWith('pano/') || r.file.startsWith('maps/') || r.file.endsWith('.nvr') || r.file === 'octree.bin'));
  const vs2 = await viewerStats(a);
  console.log(`pano-fast FT-2802: 開き直しの GET ${bodies.map((r) => `${r.file} ${r.range}`).join(', ') || 'なし'}、HEAD ${after.filter((r) => r.method === 'HEAD').length} 本、viewerStats の差 pano disk ${vs2.pano.disk - vs.pano.disk}・map disk ${vs2.map.disk - vs.map.disk}`);
  expect(bodies).toEqual([]);
  expect(after.some((r) => r.method === 'HEAD' && r.file?.startsWith('pano/') === true)).toBe(true);
  const hits2 = await cacheStats(a);
  expect(hits2.pano.hits).toBeGreaterThan(hits.pano.hits);
  expect(hits2.cloud.hits).toBeGreaterThan(hits.cloud.hits);
  expect(await a.findLeaks(f.secrets())).toEqual([]);
});

// FT-2803: 本物の kke で、隣の印を 5 回押して、押して → 演出の始まり・→ 細かい段の時間と、通信と引き当ての数を記録する。開き直して同じパノラマへ入り、本文の通信が増えないことを見る。
test('パノラマの速い移動 実 IVION の kke で押してから演出が始まるまでと細かい段までを測る', async () => {
  test.setTimeout(15 * 60_000);
  const account = kkeAccount();
  test.skip(account === null, 'dev-site-vantage のパスワードの環境変数がありません');
  const a = await launchApp({ caseId: 'kke-pano-fast', loopback: false });
  app = a;
  await loginKke(a, account!);
  await a.openSite(account!.site);
  await expect.poll(() => a.drawnPoints(), { timeout: 300_000 }).toBeGreaterThan(0);
  await expect.poll(async () => (await probe(a)).panos, { timeout: 120_000 }).toBeGreaterThan(0);
  await installTimeline(a);
  await a.testId('view-kind-pano').click();
  await expect.poll(async () => (await probe(a)).stage, { timeout: 180_000 }).toBe('fine');
  const enter = since(await takeTimeline(a), () => true);
  console.log(`kke 入る: ${enter.text}`);
  const starts: { prefetched: boolean; start: number; fine: number }[] = [];
  for (let round = 0; round < 5; round++) {
    await a.page.waitForTimeout(4000);
    const p = await probe(a);
    const m = await visibleMarker(a);
    const prefetched = (await probe(a)).prefetched.includes(m.imageId);
    await a.page.waitForTimeout(1000);
    await takeTimeline(a);
    await clickMarker(a, m);
    await expect.poll(async () => {
      const q = await probe(a);
      return q.currentId !== p.currentId && q.stage === 'fine' && q.wipe === null;
    }, { timeout: 120_000, intervals: [50] }).toBe(true);
    const tl = since(await takeTimeline(a), () => true);
    const start = tl.at((e) => e.endsWith('|w')) ?? Number.NaN;
    const fine = tl.at((e) => e.includes('|fine|')) ?? Number.NaN;
    starts.push({ prefetched, start, fine });
    console.log(`kke 移る ${round}(先読み ${prefetched ? 'あり' : 'なし'}): ${tl.text}`);
  }
  const first = await viewerStats(a);
  console.log(`kke viewerStats ${JSON.stringify(first)}`);
  console.log(`kke cacheStats ${JSON.stringify(await cacheStats(a))}`);
  const cold = starts.filter((s) => !s.prefetched);
  const warm = starts.filter((s) => s.prefetched);
  console.log(`kke 押して → 演出: 先読みなし ${cold.map((s) => s.start.toFixed(0)).join('・')} ms、先読みあり ${warm.map((s) => s.start.toFixed(0)).join('・')} ms、→ 細かい ${starts.map((s) => s.fine.toFixed(0)).join('・')} ms`);
  for (const s of warm) expect(s.start).toBeLessThan(100);
  // 今の作り(2026-11-05 の計測で 400〜670 ms)の半分以下。
  for (const s of cold) expect(s.start).toBeLessThan(335);

  // 開き直して入ると、写真の本文はディスクキャッシュから引く(大きさの確かめの HEAD だけ)。
  await a.page.keyboard.press('Escape');
  await expect.poll(async () => (await probe(a)).kind).toBe('cloud');
  const before = await viewerStats(a);
  // 開いているサイトの開く操作は何もしないので、別のサイト(RVCテストサイト。FT-1514 と同じ)を開いてから戻る(偽 IVION の FT-2802 と同じ手順)。
  await a.openSite('RVCテストサイト');
  await a.waitSettled();
  await a.openSite(account!.site);
  await expect.poll(() => a.drawnPoints(), { timeout: 300_000 }).toBeGreaterThan(0);
  await expect.poll(async () => (await probe(a)).panos, { timeout: 120_000 }).toBeGreaterThan(0);
  await a.testId('view-kind-pano').click();
  await expect.poll(async () => (await probe(a)).stage, { timeout: 180_000 }).toBe('fine');
  await a.page.waitForTimeout(5000);
  const after = await viewerStats(a);
  console.log(`kke 開き直し: pano 要求 ${after.pano.requests - before.pano.requests} 本・本文 ${after.pano.bytes - before.pano.bytes} B・ディスク ${after.pano.disk - before.pano.disk}、map 要求 ${after.map.requests - before.map.requests} 本・本文 ${after.map.bytes - before.map.bytes} B・ディスク ${after.map.disk - before.map.disk}`);
  console.log(`kke 開き直しの cacheStats ${JSON.stringify(await cacheStats(a))}`);
  console.log(`kke main の cache のログ: ${a.processOutput.join('').split('\n').filter((l) => /cache/i.test(l)).join(' | ') || 'なし'}`);
  expect(after.pano.disk).toBeGreaterThan(before.pano.disk);
  expect(await a.findLeaks(kkeSecrets(account!))).toEqual([]);
});
