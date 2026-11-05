// POI のダブルクリックで見えるパノラマへ移る見本(正常系の基本。詳細設計 §39.6、機能試験仕様 test-functional/poi-jump.yml の FT-2500〜FT-2502)。
// 地図棟(pano-map-site.ts。12 m × 8 m × 3 m の部屋と 3 枚のパノラマ)に POI を 3 件置く: A は部屋の中でパノラマ 1 が最も近く、C は部屋の中でパノラマ 3 が最も近く、
// B は +x の壁の外でどのパノラマからも壁が遮る。
import { expect, test } from '@playwright/test';
import type { PanoViewProbe } from '../src/shared/test-probe.ts';
import { MAP_PANOS, MAP_SHIFT, MAP_SITE_ID, MAP_SITE_NAME, mapPanoSite, mapSiteModel, panoMapSite } from './fake-ivion/pano-map-site.ts';
import { FakeIvion } from './fake-ivion/server.ts';
import { AppHandle } from './support/app.ts';
import { JA_ENV } from './support/ft.ts';

let fake: FakeIvion;
let app: AppHandle | null = null;

test.afterEach(async ({}, info) => {
  if (info.status !== info.expectedStatus) for (const l of app?.consoleLines.filter((x) => /error/i.test(x)).slice(0, 20) ?? []) console.log(`console: ${l.slice(0, 400)}`);
  await app?.cleanup();
  app = null;
  await fake.stop();
});

type V3 = readonly [number, number, number];
const site = (p: V3): V3 => [p[0] + MAP_SHIFT[0], p[1] + MAP_SHIFT[1], p[2] + MAP_SHIFT[2]];
const POIS = { A: { id: 14101, at: site([4.2, 2, 1.0]) }, C: { id: 14103, at: site([8.5, 6, 1.0]) }, B: { id: 14102, at: site([13.5, 4, 1.5]) } } as const;
const row = (id: number, title: string, at: V3) => ({ id, scs_location: [...at], titles: { ja: title }, descriptions: {}, poi_type_id: null, icon: null, importance: 0, updated_date: null, visibility_check: false, attributes: {}, security: { group_read: 0, group_write: 0, can_write: true } });

type Probe = { panoView(): PanoViewProbe | null; poiMarkers(): { id: number; x: number; y: number }[] | null };
const panoProbe = (a: AppHandle): Promise<PanoViewProbe> => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.panoView()!);
const markers = (a: AppHandle): Promise<{ id: number; x: number; y: number }[]> => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.poiMarkers() ?? []);

/** 撮影位置から target への yaw・pitch(度)。 */
function toward(from: V3, target: V3): { yaw: number; pitch: number } {
  const dx = target[0] - from[0];
  const dy = target[1] - from[1];
  const dz = target[2] - from[2];
  const yaw = (Math.atan2(dy, dx) * 180) / Math.PI;
  return { yaw: (yaw + 360) % 360, pitch: (Math.atan2(dz, Math.hypot(dx, dy)) * 180) / Math.PI };
}
const yawDiff = (a: number, b: number): number => Math.abs(((a - b + 540) % 360) - 180);

async function expectLooking(a: AppHandle, imageId: number, target: V3): Promise<void> {
  await expect.poll(async () => (await panoProbe(a)).currentId, { message: `パノラマ ${imageId} へ移らない` }).toBe(imageId);
  const p = await panoProbe(a);
  expect(p.kind).toBe('pano');
  const want = toward(mapPanoSite(imageId), target);
  expect(yawDiff(p.look!.yaw, want.yaw), 'yaw').toBeLessThan(1);
  expect(Math.abs(p.look!.pitch - want.pitch), 'pitch').toBeLessThan(1);
}

/** 3D 表示の POI の印をダブルクリックする(画面の中に出ていること)。 */
async function dblMarker(a: AppHandle, id: number): Promise<void> {
  const box = (await a.testId('view-canvas').boundingBox())!;
  let m: { x: number; y: number } | undefined;
  await expect.poll(async () => {
    m = (await markers(a)).find((x) => x.id === id && x.x > 10 && x.y > 10 && x.x < box.width - 10 && x.y < box.height - 10);
    return m !== undefined;
  }, { message: `POI ${id} の印が画面に出ない` }).toBe(true);
  await a.page.mouse.dblclick(box.x + m!.x, box.y + m!.y);
}

/** パノラマの表示で look を yaw・pitch へ近づける(ドラッグの量は 画角 / 高さ の度 / px)。 */
async function turnTo(a: AppHandle, yaw: number, pitch: number): Promise<void> {
  const box = (await a.testId('view-canvas').boundingBox())!;
  const look = (await panoProbe(a)).look!;
  const k = look.fov / box.height;
  const dx = (((yaw - look.yaw + 540) % 360) - 180) / k;
  const dy = (pitch - look.pitch) / k;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await a.page.mouse.move(x, y);
  await a.page.mouse.down();
  for (let i = 1; i <= 10; i++) await a.page.mouse.move(x + (dx * i) / 10, y + (dy * i) / 10);
  await a.page.mouse.up();
}

test('POI のダブルクリックで見えるパノラマへ移る見本 印(点群・パノラマ)と一覧の行、壁が遮る POI は視点を寄せて知らせる(FT-2500〜FT-2502)', async () => {
  test.setTimeout(5 * 60_000);
  fake = await FakeIvion.start({ catalog: 'none', extraSites: [await panoMapSite()] });
  fake.setSiteModel(MAP_SITE_ID, mapSiteModel());
  fake.setPois(MAP_SITE_ID, { pois: [row(POIS.A.id, 'A', POIS.A.at), row(POIS.B.id, 'B 壁の外', POIS.B.at), row(POIS.C.id, 'C', POIS.C.at)] });
  const a = new AppHandle({ caseId: 'poi-jump', extraEnv: { ...JA_ENV } });
  app = a;
  await a.launch();
  await a.loginWithMandate(fake, fake.F1, 'inst1');
  await a.openSite(MAP_SITE_NAME);
  await a.waitSettled();
  // POI は既定で全部非表示(POI ツリー §33)なので、印を出してから試す。
  await a.showAllPois();
  await expect.poll(async () => (await panoProbe(a)).panos).toBe(MAP_PANOS.length);
  await a.shot('cloud');

  // FT-2500: 点群の表示で A の印をダブルクリック → パノラマ 1 で A を向く。
  await dblMarker(a, POIS.A.id);
  await expectLooking(a, 1, POIS.A.at);
  await a.shot('ft2500-pano1');

  // FT-2501: パノラマの表示で C の方を向き、C の印をダブルクリック → パノラマ 3 で C を向く。
  const c = toward(mapPanoSite(1), POIS.C.at);
  await turnTo(a, c.yaw, c.pitch);
  await dblMarker(a, POIS.C.id);
  await expectLooking(a, 3, POIS.C.at);
  await a.shot('ft2501-pano3');

  // FT-2502: 一覧の行。B は壁が遮るので点群の表示へ戻り、視点が B へ寄り、知らせが出る。A の行でパノラマ 1 へ入り、知らせが消える。
  await a.openSection('poi');
  const rowOf = (id: number) => a.page.locator(`[data-testid="poi-tool-row"][data-poi-id="${id}"]`);
  await rowOf(POIS.B.id).dblclick();
  await expect.poll(async () => (await panoProbe(a)).kind).toBe('cloud');
  await expect(a.testId('notice-bar')).toContainText('見えるパノラマが見つからない');
  await expect.poll(async () => {
    const pos = (await panoProbe(a)).position!;
    return Math.hypot(pos[0]! - POIS.B.at[0], pos[1]! - POIS.B.at[1], pos[2]! - POIS.B.at[2]);
  }, { message: '視点が B へ寄らない' }).toBeLessThan(8.5);
  await a.shot('ft2502-blocked');
  await rowOf(POIS.A.id).dblclick();
  await expectLooking(a, 1, POIS.A.at);
  await expect(a.testId('notice-bar').filter({ hasText: '見えるパノラマが見つからない' })).toHaveCount(0);
  await a.shot('ft2502-row-a');
});
