// 2D フロアマップの POI の見本(正常系の基本。詳細設計 §41、機能試験仕様 test-functional/map-poi.yml の FT-2700〜FT-2702)。
// 地図棟(pano-map-site.ts。1F は z −0.5〜3.5 m、2F は 3.5〜7 m)に POI を 3 件置く: P1 は 1F の消火器(601)、P2 は 1F の階段(603)、P3 は 2F の消火器(601)。
// 種類とグループは偽 IVION の Alpha 現場と同じ本文(絵は単色の PNG。消火器は赤)。
import { expect, test } from '@playwright/test';
import type { FloorMapProbe, PanoViewProbe } from '../src/shared/test-probe.ts';
import { MAP_SHIFT, MAP_SITE_ID, MAP_SITE_NAME, mapSiteModel, panoMapSite } from './fake-ivion/pano-map-site.ts';
import { ALPHA_POIS } from './fake-ivion/poi.ts';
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
const P = { P1: { id: 15101, type: 601, at: site([3, 2, 1.0]) }, P2: { id: 15102, type: 603, at: site([9, 6, 1.0]) }, P3: { id: 15103, type: 601, at: site([6, 4, 5.0]) } } as const;
const row = (id: number, title: string, type: number, at: V3) => ({ id, scs_location: [...at], titles: { ja: title }, descriptions: {}, poi_type_id: type, icon: null, importance: 0, updated_date: null, visibility_check: false, attributes: {}, security: { group_read: 0, group_write: 0, can_write: true } });

type Probe = { panoView(): PanoViewProbe | null; floorMap(): FloorMapProbe | null };
const panoProbe = (a: AppHandle): Promise<PanoViewProbe> => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.panoView()!);
const mapProbe = (a: AppHandle): Promise<FloorMapProbe> => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.floorMap()!);
const mapPois = async (a: AppHandle) => (await mapProbe(a)).drawn?.pois ?? [];
const mapIds = async (a: AppHandle): Promise<number[]> => (await mapPois(a)).map((p) => p.id).sort((x, y) => x - y);
const check = (a: AppHandle, key: string) => a.page.locator(`[data-key="${key}"] [data-testid="poi-tree-check"]`);

/** 地図の canvas の (x, y)(CSS px)の画素の RGB。 */
const pixel = (a: AppHandle, x: number, y: number): Promise<number[]> =>
  a.testId('floor-map-canvas').evaluate((c, [px, py]) => {
    const canvas = c as HTMLCanvasElement;
    const k = canvas.width / canvas.clientWidth;
    return [...canvas.getContext('2d')!.getImageData(Math.round(px! * k), Math.round(py! * k), 1, 1).data.slice(0, 3)];
  }, [x, y]);

/** 地図の POI の印の画面の位置(ページの座標)。 */
async function onMap(a: AppHandle, id: number): Promise<{ x: number; y: number }> {
  const box = (await a.testId('floor-map-canvas').boundingBox())!;
  let p: { x: number; y: number } | undefined;
  await expect.poll(async () => (p = (await mapPois(a)).find((m) => m.id === id)) !== undefined, { message: `地図に POI ${id} が出ない` }).toBe(true);
  return { x: box.x + p!.x, y: box.y + p!.y };
}

test('2D フロアマップの POI の見本 木で入れた種類の出している階の POI だけが出て、階・入切で替わり、ホバー・クリック・ダブルクリックを受ける(FT-2700〜FT-2702)', async () => {
  test.setTimeout(5 * 60_000);
  fake = await FakeIvion.start({ catalog: 'none', extraSites: [await panoMapSite()] });
  fake.setSiteModel(MAP_SITE_ID, mapSiteModel());
  fake.setPois(MAP_SITE_ID, { pois: [row(P.P1.id, 'P1 消火器', P.P1.type, P.P1.at), row(P.P2.id, 'P2 階段', P.P2.type, P.P2.at), row(P.P3.id, 'P3 2F の消火器', P.P3.type, P.P3.at)], poi_types: ALPHA_POIS.types, poi_type_groups: ALPHA_POIS.groups });
  const a = new AppHandle({ caseId: 'map-poi', extraEnv: { ...JA_ENV } });
  app = a;
  await a.launch();
  await a.loginWithMandate(fake, fake.F1, 'inst1');
  await a.openSite(MAP_SITE_NAME);
  await a.waitSettled();
  await expect.poll(async () => (await mapProbe(a)).floor, { message: '地図の階が 1F にならない' }).toBe(0);

  // FT-2700: 初めは無い。消火器を入れると 1F の P1 だけ、絵で 32 px。階段も入れると P1・P2。
  expect(await mapIds(a)).toEqual([]);
  await a.openLeftSection('poi');
  await check(a, 't601').click();
  await expect.poll(() => mapIds(a), { message: '消火器を入れても地図が P1 だけにならない' }).toEqual([P.P1.id]);
  await expect.poll(async () => (await mapPois(a))[0]?.icon, { message: '消火器の絵で描かれない' }).toBe(true);
  const p1 = (await mapPois(a))[0]!;
  expect(p1.size).toBe(32);
  const rgb = await pixel(a, p1.x, p1.y);
  console.log(`[FT-2700] P1 の画素 ${rgb.join(',')}`);
  expect(Math.abs(rgb[0]! - 220) + Math.abs(rgb[1]! - 40) + Math.abs(rgb[2]! - 40)).toBeLessThan(30);
  await check(a, 't603').click();
  await expect.poll(() => mapIds(a)).toEqual([P.P1.id, P.P2.id]);
  await a.shot('ft2700-1f');

  // FT-2701: 2F を選ぶと P3 だけ、自動に戻すと P1・P2。
  await a.testId('floor-map-floor').selectOption({ label: '2F' });
  await expect.poll(() => mapIds(a), { message: '2F で P3 だけにならない' }).toEqual([P.P3.id]);
  await a.shot('ft2701-2f');
  await a.testId('floor-map-floor').selectOption('auto');
  await expect.poll(() => mapIds(a)).toEqual([P.P1.id, P.P2.id]);

  // FT-2702: ホバーで名札、クリックで選択(視点は動かない)、消火器を外すと P1 が消え、ダブルクリックでパノラマへ。
  const p2 = await onMap(a, P.P2.id);
  await a.page.mouse.move(p2.x, p2.y);
  const label = a.testId('floor-map-poi-label');
  await expect(label).toHaveCount(1);
  await expect(label).toHaveAttribute('data-poi-id', String(P.P2.id));
  await expect(label).toHaveAttribute('data-state', 'hover');
  await expect(label).toHaveText('P2 階段');
  await a.shot('ft2702-hover');
  await a.page.mouse.click(p2.x, p2.y);
  await a.page.mouse.move(p2.x + 200, p2.y + 200);
  await expect(label).toHaveCount(1);
  await expect(label).toHaveAttribute('data-state', 'selected');
  expect((await panoProbe(a)).kind).toBe('cloud');
  await check(a, 't601').click();
  await expect.poll(() => mapIds(a), { message: '消火器を外しても P1 が消えない' }).toEqual([P.P2.id]);
  await a.shot('ft2702-selected');
  const again = await onMap(a, P.P2.id);
  await a.page.mouse.dblclick(again.x, again.y);
  await expect.poll(async () => (await panoProbe(a)).kind, { message: 'ダブルクリックでパノラマへ移らない' }).toBe('pano');
  await a.shot('ft2702-pano');
});
