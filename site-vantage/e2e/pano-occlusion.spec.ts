// ロケーションマーカーの遮蔽の見本(詳細設計 §21.4.16、機能設計 §20.5.12)。地図棟(pano-map-site.ts)の部屋の x = 7.5 m に全面の仕切りを
// 足したサイト(パノラマ 3(x = 9)は仕切りの向こう、パノラマ 2(x = 6)は手前)で、(1) 点群の表示でパノラマ 1 の撮影位置から +x を見ると、
// 遮蔽 ON で 3 の印が隠れ 2 は出て、OFF で 3 も出る(FT-2206)、(2) パノラマの表示でパノラマ 1 に入ると奥行きの画像が届き、ON で印の重ねの
// canvas の 3 の円盤の中心の画素が透明(画素ごとに隠れる)で 2 の中心には色があり、OFF で両方に色がある(FT-2207)、(3) パノラマの表示で POI にカーソルを載せると名札、クリックで選んで名札が残り、仕切りの向こうの visibility_check の POI は
// 描かず当たりにも使わない(FT-2209)、を見る。
import { expect, test } from '@playwright/test';
import type { PanoViewProbe } from '../src/shared/test-probe.ts';
import { MAP_SHIFT, MAP_SITE_ID, MAP_SITE_NAME, mapSiteModel, panoMapSite } from './fake-ivion/pano-map-site.ts';
import type { PoiCatalog } from './fake-ivion/poi.ts';
import { FakeIvion } from './fake-ivion/server.ts';
import { AppHandle } from './support/app.ts';

let fake: FakeIvion;
let app: AppHandle | null = null;

test.afterEach(async ({}, info) => {
  if (info.status !== info.expectedStatus) for (const l of app?.consoleLines.filter((x) => /error/i.test(x)).slice(0, 20) ?? []) console.log(`console: ${l.slice(0, 400)}`);
  await app?.cleanup();
  app = null;
  await fake.stop();
});

type Probe = { panoView(): PanoViewProbe | null; poiMarkers(): { id: number; x: number; y: number }[] | null };
const poiMarkers = (a: AppHandle) => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.poiMarkers() ?? []);
const panoProbe = (a: AppHandle): Promise<PanoViewProbe> => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.panoView()!);

/** パノラマ 1 から見て手前の POI 801(部屋の (5, 5, 1.2))と、仕切りの向こうの POI 802(部屋の (10, 4, 1.2))。どちらも visibility_check が真。 */
const POIS: PoiCatalog = {
  pois: [
    { id: 801, scs_location: [MAP_SHIFT[0] + 5, MAP_SHIFT[1] + 5, 1.2], titles: { ja: '手前の消火器', en: 'Near extinguisher' }, descriptions: {}, poi_type_id: 901, icon: null, importance: 0, updated_date: 1761011520000, visibility_check: true, attributes: {} },
    { id: 802, scs_location: [MAP_SHIFT[0] + 10, MAP_SHIFT[1] + 4, 1.2], titles: { ja: '向こうの消火器', en: 'Far extinguisher' }, descriptions: {}, poi_type_id: 901, icon: null, importance: 0, updated_date: 1761011520000, visibility_check: true, attributes: {} },
  ],
  types: [{ id: 901, name: { ja: '消火器', en: 'Extinguisher' }, icon: 'img/poi_navvis/extinguisher.png', poi_type_group_id: 902 }],
  groups: [{ id: 902, name: { ja: '防災設備', en: 'Safety' } }],
};

async function openPartition(caseId: string, pois?: PoiCatalog): Promise<AppHandle> {
  const site = await panoMapSite({ partitionX: 7.5 });
  fake = await FakeIvion.start({ catalog: 'none', extraSites: [pois === undefined ? site : { ...site, pois }] });
  fake.setSiteModel(MAP_SITE_ID, mapSiteModel());
  const a = new AppHandle({ caseId });
  app = a;
  await a.launch();
  await a.loginWithMandate(fake, fake.F1, 'inst1');
  await a.openSite(MAP_SITE_NAME);
  await a.waitSettled();
  await expect.poll(async () => (await panoProbe(a)).shown.length, { message: '印が出ない' }).toBe(3);
  return a;
}

/** パノラマの表示で look を yaw・pitch へ(ドラッグの量は 画角 / 高さ の度 / px)。 */
async function turnTo(a: AppHandle, yaw: number, pitch: number): Promise<void> {
  const box = (await a.testId('view-canvas').boundingBox())!;
  const look = (await panoProbe(a)).look!;
  const k = look.fov / box.height;
  const dyaw = ((yaw - look.yaw + 540) % 360) - 180;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await a.page.mouse.move(x, y);
  await a.page.mouse.down();
  for (let i = 1; i <= 10; i++) await a.page.mouse.move(x + ((dyaw / k) * i) / 10, y + (((pitch - look.pitch) / k) * i) / 10);
  await a.page.mouse.up();
}

/** 印 1 のクリックで撮影位置へ動き、パノラマ 1 に入って +x のやや下を向く。 */
async function enterPano1(a: AppHandle): Promise<void> {
  const view = (await a.testId('view-canvas').boundingBox())!;
  const m1 = (await panoProbe(a)).markers.find((m) => m.imageId === 1)!;
  await a.page.mouse.click(view.x + m1.x, view.y + m1.y);
  await expect.poll(async () => (await panoProbe(a)).position![2]!, { message: '撮影位置へ動かない' }).toBeLessThan(2);
  await a.testId('view-kind-pano').click();
  await expect.poll(async () => (await panoProbe(a)).currentId).toBe(1);
  await turnTo(a, 0, -15);
}

/** 印の重ねの canvas(mark-canvas)の、CSS の px の位置の画素の不透明度(0〜255)。preserveDrawingBuffer の toDataURL を 2D の canvas で読む。 */
const overlayAlpha = (a: AppHandle, points: readonly { x: number; y: number }[]): Promise<number[]> =>
  a.page.evaluate(async (pts) => {
    const c = document.querySelector<HTMLCanvasElement>('[data-testid="mark-canvas"]')!;
    const img = new Image();
    img.src = c.toDataURL('image/png');
    await img.decode();
    const k = c.width / c.getBoundingClientRect().width;
    const ctx = document.createElement('canvas').getContext('2d')!;
    ctx.canvas.width = c.width;
    ctx.canvas.height = c.height;
    ctx.drawImage(img, 0, 0);
    return pts.map((p) => ctx.getImageData(Math.round(p.x * k), Math.round(p.y * k), 1, 1).data[3]!);
  }, points);

/** 口 V の markers のパノラマ 2 と 3 の円盤の中心の、印の重ねの不透明度 [2, 3]。 */
async function centerAlphas(a: AppHandle): Promise<[number, number]> {
  const m = (await panoProbe(a)).markers;
  const m2 = m.find((x) => x.imageId === 2)!;
  const m3 = m.find((x) => x.imageId === 3)!;
  const [a2, a3] = await overlayAlpha(a, [m2, m3]);
  return [a2!, a3!];
}

const setOcclusion = async (a: AppHandle, on: boolean): Promise<void> => {
  const box = a.testId('marker-occlusion');
  if ((await box.isChecked()) !== on) await box.click();
  await expect(box).toBeChecked({ checked: on });
};

test('FT-2206 点群の表示 遮蔽 ON で仕切りの向こうの印が隠れ、手前の印は出て、OFF で全部出る', async () => {
  test.setTimeout(6 * 60_000);
  const a = await openPartition('ft-2206');
  await enterPano1(a);
  // 点群の表示へ戻ると、撮影位置 1 から同じ向き(+x のやや下)で点群を見る。
  await a.page.keyboard.press('Escape');
  await expect.poll(async () => (await panoProbe(a)).kind).toBe('cloud');
  await a.waitSettled();
  await setOcclusion(a, true);
  await expect.poll(async () => (await panoProbe(a)).occluded, { message: '仕切りの向こうの印 3 が隠れない' }).toEqual([3]);
  let p = await panoProbe(a);
  expect(p.shown).toContain(2);
  expect(p.shown).not.toContain(3);
  expect(p.markers.some((m) => m.imageId === 3), '隠れた印は当たりにも使わない').toBe(false);
  await a.shot('cloud-on');
  await setOcclusion(a, false);
  await expect.poll(async () => (await panoProbe(a)).shown.includes(3)).toBe(true);
  p = await panoProbe(a);
  expect(p.occluded).toEqual([]);
  await a.shot('cloud-off');
});

test('FT-2207 パノラマの表示 奥行きの画像が届き、遮蔽 ON で仕切りの向こうの印の画素だけが描かれず手前の印の画素は描かれ、OFF で両方描かれる', async () => {
  test.setTimeout(6 * 60_000);
  const a = await openPartition('ft-2207');
  await setOcclusion(a, true);
  await enterPano1(a);
  await expect.poll(async () => (await panoProbe(a)).depthImageId, { message: '奥行きの画像が届かない' }).toBe(1);
  await expect.poll(async () => (await panoProbe(a)).depthSphere, { message: '奥行きの球を描かない' }).toBe(true);
  let p = await panoProbe(a);
  // 画素ごとに隠すので、グループは丸ごと除かず当たりにも残す。
  expect(p.occluded).toEqual([]);
  expect(p.shown).toEqual(expect.arrayContaining([1, 2, 3]));
  expect(p.markers.some((m) => m.imageId === 3), '印 3 を当たりから外さない').toBe(true);
  await expect.poll(async () => (await centerAlphas(a))[1], { message: '仕切りの向こうの印 3 の中心の画素が描かれる' }).toBe(0);
  let [a2, a3] = await centerAlphas(a);
  console.log(`FT-2207 ON: 印 2 の中心の不透明度 ${a2}・印 3 ${a3}`);
  expect(a2, '手前の印 2 の中心の画素が描かれない').toBeGreaterThan(0);
  await a.shot('pano-on');
  await setOcclusion(a, false);
  await expect.poll(async () => (await panoProbe(a)).depthSphere).toBe(false);
  await expect.poll(async () => (await centerAlphas(a))[1], { message: 'OFF で印 3 の中心の画素が描かれない' }).toBeGreaterThan(0);
  [a2, a3] = await centerAlphas(a);
  console.log(`FT-2207 OFF: 印 2 の中心の不透明度 ${a2}・印 3 ${a3}`);
  expect(a2).toBeGreaterThan(0);
  p = await panoProbe(a);
  expect(p.occluded).toEqual([]);
  await a.shot('pano-off');
});

test('FT-2209 パノラマの表示 POI にカーソルを載せると名札、クリックで選んで名札が残り、仕切りの向こうの POI は描かず当たりにも使わない', async () => {
  test.setTimeout(6 * 60_000);
  const a = await openPartition('ft-2209', POIS);
  await a.showAllPois();
  await enterPano1(a);
  await expect.poll(async () => (await panoProbe(a)).depthImageId, { message: '奥行きの画像が届かない' }).toBe(1);
  // 仕切りの向こうの 802 は描かない(遮蔽の設定によらない。visibility_check)。手前の 801 は描く。
  await expect.poll(async () => (await poiMarkers(a)).map((m) => m.id), { message: '向こうの POI が隠れない' }).toEqual([801]);
  const view = (await a.testId('view-canvas').boundingBox())!;
  const m = (await poiMarkers(a))[0]!;
  await a.page.mouse.move(view.x + m.x, view.y + m.y);
  const hover = a.page.locator('[data-testid="poi-label"][data-state="hover"]');
  await expect(hover).toContainText(/手前の消火器|Near extinguisher/);
  await a.shot('pano-poi-hover');
  await a.page.mouse.down();
  await a.page.mouse.up();
  await a.page.mouse.move(view.x + 20, view.y + view.height - 20);
  const selected = a.page.locator('[data-testid="poi-label"][data-state="selected"]');
  await expect(selected).toContainText(/手前の消火器|Near extinguisher/);
  await expect(hover).toHaveCount(0);
  expect((await panoProbe(a)).kind).toBe('pano');
  await a.shot('pano-poi-selected');
});
