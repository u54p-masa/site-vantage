// パノラマ → パノラマの切り替わりの演出の基本(機能試験 test-functional/pano-wipe.yml の FT-2100〜FT-2103。詳細設計 §31.5、機能設計 §31)。
// 地図棟(pano-map-site.ts)で、(1) 点群の表示から入るときは演出しない (2) 隣の印を押すと約 1 秒の演出の後に次のパノラマになる
// (3) 所要を 8 秒に延ばして途中の画を撮ると、円の内側が次のパノラマ・外側が前のパノラマ (4) 途中で別の印を押すと今の演出を終わらせて次の演出を始め、
// 所要 0 なら演出せずに切り替わる、を見る。
import { expect, test } from '@playwright/test';
import type { PanoViewProbe } from '../src/shared/test-probe.ts';
import { PANO_WIPE_FEATHER_PX, easeInOutCubic } from '../src/renderer/view/pano-wipe.ts';
import { MAP_PANOS, MAP_SITE_ID, MAP_SITE_NAME, mapSiteModel, panoMapSite } from './fake-ivion/pano-map-site.ts';
import { FakeIvion } from './fake-ivion/server.ts';
import { AppHandle } from './support/app.ts';
import { type Image, decodePng } from './support/pixels.ts';

let fake: FakeIvion;
let app: AppHandle | null = null;

test.afterEach(async ({}, info) => {
  if (info.status !== info.expectedStatus) for (const l of app?.consoleLines.filter((x) => /error/i.test(x)).slice(0, 20) ?? []) console.log(`console: ${l.slice(0, 400)}`);
  await app?.cleanup();
  app = null;
  await fake.stop();
});

type Probe = { panoView(): PanoViewProbe | null; setPanoWipeMs(ms: number): void };
const probe = (a: AppHandle): Promise<PanoViewProbe> => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.panoView()!);
const setWipeMs = (a: AppHandle, ms: number): Promise<void> => a.page.evaluate((v) => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.setPanoWipeMs(v), ms);

async function drag(a: AppHandle, dx: number, dy: number): Promise<void> {
  const box = (await a.testId('view-canvas').boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await a.page.mouse.move(x, y);
  await a.page.mouse.down();
  for (let i = 1; i <= 10; i++) await a.page.mouse.move(x + (dx * i) / 10, y + (dy * i) / 10);
  await a.page.mouse.up();
}

/** パノラマの表示で look を yaw・pitch へ近づける。 */
async function turnTo(a: AppHandle, yaw: number, pitch: number): Promise<void> {
  const box = (await a.testId('view-canvas').boundingBox())!;
  const look = (await probe(a)).look!;
  const k = look.fov / box.height;
  await drag(a, (((yaw - look.yaw + 540) % 360) - 180) / k, (pitch - look.pitch) / k);
}

/** 隣の印 id を押す(画面に無ければ失敗)。 */
async function clickMarker(a: AppHandle, id: number): Promise<void> {
  const box = (await a.testId('view-canvas').boundingBox())!;
  const m = (await probe(a)).markers.find((x) => x.imageId === id);
  expect(m, `隣の印 ${id} が画面に無い`).toBeDefined();
  await a.page.mouse.click(box.x + m!.x, box.y + m!.y);
}

const shot = async (a: AppHandle): Promise<Image> => decodePng(await a.testId('view-canvas').screenshot());
const px = (img: Image, x: number, y: number): readonly number[] => [img.rgb[(y * img.width + x) * 3]!, img.rgb[(y * img.width + x) * 3 + 1]!, img.rgb[(y * img.width + x) * 3 + 2]!];
const dist = (p: readonly number[], q: readonly number[]): number => Math.hypot(p[0]! - q[0]!, p[1]! - q[1]!, p[2]! - q[2]!);

test('パノラマの切り替わりの見本 点群から入るときは演出せず、隣の印で約 1 秒の円の演出の後に次のパノラマになり、途中の画は円の内側が次・外側が前、途中の押下と所要 0 で破綻しない', async () => {
  test.setTimeout(6 * 60_000);
  fake = await FakeIvion.start({ catalog: 'none', extraSites: [await panoMapSite()] });
  fake.setSiteModel(MAP_SITE_ID, mapSiteModel());
  const a = new AppHandle({ caseId: 'pano-wipe-sample' });
  app = a;
  await a.launch();
  await a.loginWithMandate(fake, fake.F1, 'inst1');
  await a.openSite(MAP_SITE_NAME);
  await a.waitSettled();
  await expect.poll(async () => (await probe(a)).panos, { message: 'パノラマの一覧が届かない' }).toBe(MAP_PANOS.length);

  // FT-2100: 点群の表示から入るときは演出しない。所要の既定は 1,000 ms。
  await a.testId('view-kind-pano').click();
  await expect.poll(async () => (await probe(a)).kind).toBe('pano');
  let p = await probe(a);
  expect(p.wipe).toBeNull();
  expect(p.wipeMs).toBe(1000);
  await expect.poll(async () => (await probe(a)).stage).toBe('fine');
  const first = p.currentId!;
  // パノラマ 2 から始める(入ったのが 2 でなければ印で 2 へ移る)。
  if (first !== 2) {
    await setWipeMs(a, 0);
    await turnTo(a, first === 1 ? 0 : 180, -30);
    await clickMarker(a, 2);
    await expect.poll(async () => (await probe(a)).currentId).toBe(2);
    await setWipeMs(a, 1000);
  }

  // FT-2101: 隣の印 3 を押すと、演出が始まり(割合が 0〜1)、約 1 秒で終わって次のパノラマ(3)になる。
  await turnTo(a, 0, -30);
  await expect.poll(async () => (await probe(a)).stage).toBe('fine');
  await clickMarker(a, 3);
  const t0 = Date.now();
  await expect.poll(async () => (await probe(a)).wipe, { message: '演出が始まらない', intervals: [20] }).not.toBeNull();
  p = await probe(a);
  expect(p.currentId).toBe(3);
  await a.shot('wipe-default-mid');
  await expect.poll(async () => (await probe(a)).wipe, { message: '演出が終わらない', intervals: [20], timeout: 5000 }).toBeNull();
  const took = Date.now() - t0;
  console.log(`pano-wipe: 印の押下から演出の終わりまで ${took} ms`);
  expect(took).toBeGreaterThan(700);
  expect(took).toBeLessThan(2500);
  await expect.poll(async () => (await probe(a)).stage).toBe('fine');
  await a.shot('wipe-default-end');

  // FT-2102: 所要を 8 秒に延ばし、3 → 2 の途中の画を撮る。前(3)と後(2)で色の違う画素のうち、円の内側は後、外側は前の色。
  await setWipeMs(a, 8000);
  await turnTo(a, 180, -30);
  await a.waitSettled();
  const before = await shot(a);
  await clickMarker(a, 2);
  await expect.poll(async () => (await probe(a)).wipe ?? 0, { intervals: [20] }).toBeGreaterThan(0.45);
  const w0 = (await probe(a)).wipe!;
  const mid = await shot(a);
  const w1 = (await probe(a)).wipe ?? 1;
  await a.shot('wipe-mid');
  await expect.poll(async () => (await probe(a)).wipe, { intervals: [50], timeout: 12000 }).toBeNull();
  await expect.poll(async () => (await probe(a)).stage).toBe('fine');
  await a.waitSettled();
  await setWipeMs(a, 4000);
  const after = await shot(a);
  await a.shot('wipe-after');
  expect(mid.width).toBe(after.width);
  const half = Math.hypot(mid.width, mid.height) / 2 + PANO_WIPE_FEATHER_PX;
  const rIn = easeInOutCubic(w0) * half - PANO_WIPE_FEATHER_PX - 4;
  const rOut = easeInOutCubic(w1) * half + 4;
  let inN = 0;
  let inOk = 0;
  let outN = 0;
  let outOk = 0;
  for (let y = 0; y < mid.height; y += 2)
    for (let x = 0; x < mid.width; x += 2) {
      const b = px(before, x, y);
      const f = px(after, x, y);
      if (dist(b, f) < 80) continue;
      const r = Math.hypot(x - mid.width / 2, y - mid.height / 2);
      const m = px(mid, x, y);
      if (r < rIn) {
        inN++;
        if (dist(m, f) < dist(m, b)) inOk++;
      } else if (r > rOut) {
        outN++;
        if (dist(m, b) < dist(m, f)) outOk++;
      }
    }
  console.log(`pano-wipe: 割合 ${w0.toFixed(2)}〜${w1.toFixed(2)}、内側 ${inOk}/${inN}、外側 ${outOk}/${outN}`);
  expect(inN, '円の内側に前後で色の違う画素が無い').toBeGreaterThan(50);
  expect(outN, '円の外側に前後で色の違う画素が無い').toBeGreaterThan(50);
  expect(inOk / inN).toBeGreaterThan(0.85);
  expect(outOk / outN).toBeGreaterThan(0.85);

  // FT-2103: 途中で別の印を押すと、今の演出を終わらせて次の演出を始め、最後は後に押したパノラマになる。所要 0 なら演出しない。
  await turnTo(a, 0, -30);
  await clickMarker(a, 3);
  await expect.poll(async () => (await probe(a)).wipe ?? 0, { intervals: [20] }).toBeGreaterThan(0.2);
  expect((await probe(a)).currentId).toBe(3);
  await turnTo(a, 180, -30);
  await clickMarker(a, 2);
  await expect.poll(async () => (await probe(a)).currentId, { intervals: [20] }).toBe(2);
  p = await probe(a);
  expect(p.wipe, '次の演出が始まり直していない').not.toBeNull();
  expect(p.wipe!).toBeLessThan(0.2);
  await expect.poll(async () => (await probe(a)).wipe, { intervals: [50], timeout: 8000 }).toBeNull();
  expect((await probe(a)).currentId).toBe(2);
  await setWipeMs(a, 0);
  await turnTo(a, 0, -30);
  await clickMarker(a, 3);
  const seen: (number | null)[] = [];
  await expect.poll(async () => {
    const q = await probe(a);
    seen.push(q.wipe);
    return q.currentId;
  }, { intervals: [10] }).toBe(3);
  expect(seen.every((v) => v === null), '所要 0 で演出した').toBe(true);
  expect((await probe(a)).wipe).toBeNull();
  await a.page.keyboard.press('Escape');
  await expect.poll(async () => (await probe(a)).kind).toBe('cloud');
});
