// ロケーションマーカーの遮蔽の見本(詳細設計 §21.4.16、機能設計 §20.5.12)。地図棟(pano-map-site.ts)の部屋の x = 7.5 m に全面の仕切りを
// 足したサイト(パノラマ 3(x = 9)は仕切りの向こう、パノラマ 2(x = 6)は手前)で、(1) 点群の表示でパノラマ 1 の撮影位置から +x を見ると、
// 遮蔽 ON で 3 の円盤の内側の仕切りの点の画素が点群の深度で印より手前に出て(仕切りの色のまま)2 は床の点に隠れず、OFF で 3 も仕切りの点の上に描かれる(FT-2206)、(2) パノラマの表示でパノラマ 1 に入ると奥行きの画像が届き、ON で印の重ねの
// canvas の 3 の円盤の中心の画素が透明(画素ごとに隠れる)で 2 の中心には色があり、OFF で両方に色がある(FT-2207)、(3) パノラマの表示で POI にカーソルを載せると名札、クリックで選んで名札が残り、仕切りの向こうの visibility_check の POI は
// 描かず当たりにも使わない(FT-2209)、(4) 仕切りの無いサイトで印 2 の円盤へ半分かかる箱を置くと、遮蔽 ON で箱の面の上の円盤の画素は寄せ無しで隠れ当たらず、床の上は描かれる(FT-2210)、(5) パノラマの表示で選んだ 3D モデルのギズモをドラッグするとモデルが動き見回さない(FT-2211。2026-11-09 の不具合)、(6) パノラマの表示で写真の手前の 3D モデルをクリックで選び、仕切りの向こうのモデルは選ばない(FT-2212)、(7) パノラマの表示の再配置のモードでダブルクリック・Ctrl + 左クリックした床へモデルが移る(FT-2213)、(8) 再配置のモードのままパノラマの表示へ入れ、モードと印を当たりにしない扱いが入る前後で続く(FT-2214)、(9) パノラマの表示で置いたスペースクリアの、移動・回転のギズモのドラッグ(FT-2215)・再配置のモードの Ctrl + 左クリックとダブルクリック(FT-2216)・形状編集の角・高さ・中点のハンドルのドラッグと Delete による頂点の削除(FT-2217)が点群の表示と同じく効き、その間は見回さない(2026-11-10 の不具合)、を見る。
import { expect, test } from '@playwright/test';
import type { PanoViewProbe } from '../src/shared/test-probe.ts';
import { MAP_COLORS, MAP_SHIFT, MAP_SITE_ID, MAP_SITE_NAME, mapSiteModel, panoMapSite } from './fake-ivion/pano-map-site.ts';
import type { PoiCatalog } from './fake-ivion/poi.ts';
import { FakeIvion } from './fake-ivion/server.ts';
import { boxGlb, chooseFile, drag, probe as model3dProbe, project, readyGizmo } from './physics-helpers.ts';
import { CORNER, HEIGHT, centerOf as hideCenter, ctrlClick, dragRingZ, handlePx, hv, mode as hideMode, mustSession, op, rectOf, session as hideSession } from './support/hide-volume.ts';
import { AppHandle } from './support/app.ts';
import { findCloudPixel, setPlacePosition } from './support/misc.ts';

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

async function openPartition(caseId: string, pois?: PoiCatalog, partitionX: number | undefined = 7.5): Promise<AppHandle> {
  const site = await panoMapSite(partitionX === undefined ? {} : { partitionX });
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

/** 円盤(CSS の px の中心・半径)の外接の四角の画素の、3D 表示の canvas の上に印の重ねの canvas を重ねた見えている色と、重ねの不透明度。 */
type DiscPixels = { rgb: number[][]; overlay: number[]; x0: number; y0: number; w: number; k: number };
const snapDisc = (a: AppHandle, d: { x: number; y: number; r: number }): Promise<DiscPixels> =>
  a.page.evaluate(async (d) => {
    const read = async (id: string) => {
      const c = document.querySelector<HTMLCanvasElement>(`[data-testid="${id}"]`)!;
      const img = new Image();
      img.src = c.toDataURL('image/png');
      await img.decode();
      const ctx = document.createElement('canvas').getContext('2d')!;
      ctx.canvas.width = c.width;
      ctx.canvas.height = c.height;
      ctx.drawImage(img, 0, 0);
      return { data: ctx.getImageData(0, 0, c.width, c.height).data, w: c.width, k: c.width / c.getBoundingClientRect().width };
    };
    const main = await read('view-canvas');
    const over = await read('mark-canvas');
    const k = main.k;
    const x0 = Math.floor((d.x - d.r) * k);
    const y0 = Math.floor((d.y - d.r) * k);
    const x1 = Math.floor((d.x + d.r) * k);
    const out = { rgb: [] as number[][], overlay: [] as number[], x0, y0, w: x1 - x0 + 1, k };
    for (let y = y0; y <= (d.y + d.r) * k; y++)
      for (let x = x0; x <= x1; x++) {
        const i = (y * main.w + x) * 4;
        const al = over.data[i + 3]! / 255;
        out.rgb.push([0, 1, 2].map((j) => over.data[i + j]! * al + main.data[i + j]! * (1 - al)));
        out.overlay.push(over.data[i + 3]!);
      }
    return out;
  }, d);

/** px の中で pred が真の画素のうち、上下左右も真のもの(点の内側)の CSS の px の位置(無ければ null)。 */
function interiorPixel(px: DiscPixels, pred: (i: number) => boolean): { x: number; y: number } | null {
  for (let i = 0; i < px.rgb.length; i++) {
    const cx = i % px.w;
    if (cx === 0 || cx === px.w - 1) continue;
    if (![i, i - 1, i + 1, i - px.w, i + px.w].every((j) => j >= 0 && j < px.rgb.length && pred(j))) continue;
    return { x: (px.x0 + cx + 0.5) / px.k, y: (px.y0 + Math.floor(i / px.w) + 0.5) / px.k };
  }
  return null;
}

/** mask(遮蔽 OFF で重ねに円盤が描かれた画素)の中で、色 rgb(±tol)の画素の数。 */
const countMasked = (px: DiscPixels, mask: DiscPixels, rgb: readonly number[], tol: number): number =>
  px.rgb.filter((c, i) => mask.overlay[i]! > 0 && c.every((v, j) => Math.abs(v - rgb[j]!) <= tol)).length;

/** 口 V の markers のパノラマ 2 と 3 の円盤の中心の、印の重ねの不透明度 [2, 3]。 */
async function centerAlphas(a: AppHandle): Promise<[number, number]> {
  const m = (await panoProbe(a)).markers;
  const m2 = m.find((x) => x.imageId === 2)!;
  const m3 = m.find((x) => x.imageId === 3)!;
  const [a2, a3] = await overlayAlpha(a, [m2, m3]);
  return [a2!, a3!];
}

/** 遮蔽は 3D 表示の帯の pano-markers-occlusion(印のトグル pano-markers-toggle が ON のときだけ押せる。状態は aria-pressed。2026-11-07 に右パネルの表示の区画から移した)。 */
const setOcclusion = async (a: AppHandle, on: boolean): Promise<void> => {
  await expect(a.testId('pano-markers-toggle')).toHaveAttribute('aria-pressed', 'true');
  const button = a.testId('pano-markers-occlusion');
  await expect(button).toBeEnabled();
  if (((await button.getAttribute('aria-pressed')) === 'true') !== on) await button.click();
  await expect(button).toHaveAttribute('aria-pressed', String(on));
};

/** 遮蔽 ON で、隠れた印 3 の中心はホバーが null でクリックしても state() が変わらず、手前の印 2 の中心はホバーが 2(詳細設計 §21.4.17)。 */
async function expectHiddenNotHit(a: AppHandle, m2: { x: number; y: number }, m3: { x: number; y: number }, state: () => Promise<string>): Promise<void> {
  const view = (await a.testId('view-canvas').boundingBox())!;
  await a.page.mouse.move(view.x + 5, view.y + view.height - 5);
  await a.page.mouse.move(view.x + m3.x, view.y + m3.y, { steps: 3 });
  await a.page.waitForTimeout(500);
  expect((await panoProbe(a)).hover, '隠れた印 3 にホバーが当たる').toBeNull();
  const before = await state();
  await a.page.mouse.down();
  await a.page.mouse.up();
  await a.page.waitForTimeout(1_500);
  expect(await state(), '隠れた印 3 のクリックで移る').toBe(before);
  await a.page.mouse.move(view.x + m2.x, view.y + m2.y, { steps: 3 });
  await expect.poll(async () => (await panoProbe(a)).hover, { message: '見えている印 2 にホバーが当たらない' }).toBe(2);
  await a.page.mouse.move(view.x + 5, view.y + view.height - 5, { steps: 3 });
  await expect.poll(async () => (await panoProbe(a)).hover).toBeNull();
}

test('FT-2206 点群の表示 遮蔽 ON で仕切りの向こうの印の画素だけが点群の深度で描かれず手前の印は描かれ、OFF で両方描かれる', async () => {
  test.setTimeout(6 * 60_000);
  const a = await openPartition('ft-2206');
  await enterPano1(a);
  // 点群の表示へ戻ると、撮影位置 1 から同じ向き(+x のやや下)で点群を見る。
  await a.page.keyboard.press('Escape');
  await expect.poll(async () => (await panoProbe(a)).kind).toBe('cloud');
  await a.waitSettled();
  await setOcclusion(a, true);
  await expect.poll(async () => (await panoProbe(a)).cloudDepth, { message: '点群の深度で隠さない' }).toBe(true);
  await a.waitSettled();
  let p = await panoProbe(a);
  expect(p.occluded).toEqual([]);
  expect(p.shown).toEqual(expect.arrayContaining([2, 3]));
  expect(p.markers.some((m) => m.imageId === 3), '印 3 を当たりから外さない').toBe(true);
  // 印 3 の円盤の画素のうち仕切りの点の色がそのまま見える画素(点群の深度で印より手前)と、印 2 の円盤の画素のうち床の点に白の円盤(0.5)が
  // 重なった色の画素(床の点は寄せ 0.3 m で印を隠さない)を、遮蔽 OFF の重ねに円盤が描かれた画素の中で数える。
  const FLOOR_UNDER_DISC = [192, 192, 192] as const;
  const m2 = p.markers.find((x) => x.imageId === 2)!;
  const m3 = p.markers.find((x) => x.imageId === 3)!;
  const on2 = await snapDisc(a, m2);
  const on3 = await snapDisc(a, m3);
  expect([...on2.overlay, ...on3.overlay].filter((v) => v > 0), '合成の間は重ねの canvas は透明').toEqual([]);
  await a.shot('cloud-on');
  await setOcclusion(a, false);
  await expect.poll(async () => (await panoProbe(a)).cloudDepth).toBe(false);
  await expect.poll(async () => (await snapDisc(a, m3)).overlay.filter((v) => v > 0).length, { message: 'OFF で印 3 を重ねに描かない' }).toBeGreaterThan(0);
  const off2 = await snapDisc(a, m2);
  const off3 = await snapDisc(a, m3);
  const disc3 = off3.overlay.filter((v) => v > 0).length;
  const r = {
    on3: countMasked(on3, off3, MAP_COLORS.partition, 6),
    off3: countMasked(off3, off3, MAP_COLORS.partition, 6),
    on2: countMasked(on2, off2, FLOOR_UNDER_DISC, 6),
    off2: countMasked(off2, off2, FLOOR_UNDER_DISC, 6),
    disc3,
  };
  console.log(`FT-2206: ${JSON.stringify(r)}`);
  expect(r.on3, '遮蔽 ON で仕切りの向こうの印 3 が仕切りの点で隠れない').toBeGreaterThan(disc3 * 0.03);
  expect(r.off3, 'OFF で印 3 が仕切りの点に隠れる').toBe(0);
  expect(r.off2, '床の点の上に印 2 が重なった画素が無い').toBeGreaterThan(0);
  expect(r.on2, '遮蔽 ON で手前の印 2 が床の点に隠れる').toBeGreaterThanOrEqual(r.off2 * 0.9);
  // 当たり: 印 3 の円盤の中で仕切りの点が手前に出ている画素(遮蔽 ON の見た目で仕切りの色)は当たらず、点の隙間(円盤が見えている)は 3 に当たる。
  const isPart = (c: number[]) => c.every((v, j) => Math.abs(v - MAP_COLORS.partition[j]!) <= 6);
  const hidden3 = interiorPixel(on3, (i) => off3.overlay[i]! > 0 && isPart(on3.rgb[i]!));
  const shown3 = interiorPixel(on3, (i) => off3.overlay[i]! > 0 && !isPart(on3.rgb[i]!) && !isPart(off3.rgb[i]!));
  expect(hidden3, '仕切りの点に隠れた画素が無い').not.toBeNull();
  expect(shown3, '印 3 の見えている画素が無い').not.toBeNull();
  await setOcclusion(a, true);
  await expect.poll(async () => (await panoProbe(a)).cloudDepth).toBe(true);
  await a.waitSettled();
  await expectHiddenNotHit(a, m2, hidden3!, async () => JSON.stringify((await panoProbe(a)).position));
  const view = (await a.testId('view-canvas').boundingBox())!;
  await a.page.mouse.move(view.x + shown3!.x, view.y + shown3!.y, { steps: 3 });
  await expect.poll(async () => (await panoProbe(a)).hover, { message: '印 3 の見えている画素に当たらない' }).toBe(3);
  await a.page.mouse.move(view.x + 5, view.y + view.height - 5, { steps: 3 });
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
  {
    const m = (await panoProbe(a)).markers;
    await expectHiddenNotHit(a, m.find((x) => x.imageId === 2)!, m.find((x) => x.imageId === 3)!, async () => String((await panoProbe(a)).currentId));
  }
  await setOcclusion(a, false);
  await expect.poll(async () => (await panoProbe(a)).depthSphere).toBe(false);
  await expect.poll(async () => (await centerAlphas(a))[1], { message: 'OFF で印 3 の中心の画素が描かれない' }).toBeGreaterThan(0);
  [a2, a3] = await centerAlphas(a);
  console.log(`FT-2207 OFF: 印 2 の中心の不透明度 ${a2}・印 3 ${a3}`);
  expect(a2).toBeGreaterThan(0);
  {
    // 遮蔽 OFF は今までどおり印 3 にも当たる。
    const view = (await a.testId('view-canvas').boundingBox())!;
    const m3 = (await panoProbe(a)).markers.find((x) => x.imageId === 3)!;
    await a.page.mouse.move(view.x + m3.x, view.y + m3.y, { steps: 3 });
    await expect.poll(async () => (await panoProbe(a)).hover, { message: 'OFF で印 3 にホバーが当たらない' }).toBe(3);
  }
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

/** 橙の箱(辺 2 m、baseColorFactor (1, 0.4, 0.05)・metallicFactor 0・roughnessFactor 1。FT-3505 と同じ材質)を、底面が床の高さで中心が部屋の (cx, cy) の位置に置く。 */
async function placeOrangeBox(a: AppHandle, title: string, cx: number, cy: number): Promise<void> {
  const at = await findCloudPixel(a);
  const view = (await a.testId('view-canvas').boundingBox())!;
  await a.page.mouse.click(view.x + at.x, view.y + at.y, { button: 'right' });
  await a.testId('view-menu').waitFor();
  const glb = boxGlb([-1, -1, -1], [1, 1, 1], { baseColorFactor: [1, 0.4, 0.05, 1], metallicFactor: 0, roughnessFactor: 1 });
  await chooseFile(a, () => a.testId('view-menu-load').click(), a.testId('view-model-file'), { name: `${title}.glb`, buffer: glb });
  await a.testId('place-dialog').waitFor();
  await setPlacePosition(a, { x: MAP_SHIFT[0] + cx, y: MAP_SHIFT[1] + cy, z: MAP_SHIFT[2] + 1 });
  await expect(a.testId('place-validation')).toContainText(/成功|succeeded/);
  await a.testId('place-submit').click();
  await expect(a.testId('place-dialog')).toHaveCount(0);
  await expect.poll(async () => (await model3dProbe(a)).rows.find((r) => r.title === title)?.loadState).toBe('loaded');
}

test('FT-2210 点群の表示 遮蔽 ON で、置いた箱へ半分入った印の箱の面の上の画素は描かれず床の上の画素は描かれ、OFF で両方描かれる', async () => {
  test.setTimeout(6 * 60_000);
  const a = await openPartition('ft-2210', undefined, undefined);
  // 印 2(部屋の (6, 4))の円盤(半径 0.4 m)の +x の半分へ、手前の面が x = 6 の橙の箱を置く(パノラマ 1 から +x を見ると、箱の面が円盤の奥の半分を覆う)。
  await placeOrangeBox(a, 'box2', 7, 4);
  await enterPano1(a);
  await a.page.keyboard.press('Escape');
  await expect.poll(async () => (await panoProbe(a)).kind).toBe('cloud');
  await a.waitSettled();
  await setOcclusion(a, true);
  await expect.poll(async () => (await panoProbe(a)).cloudDepth).toBe(true);
  await a.waitSettled();
  const m2 = (await panoProbe(a)).markers.find((x) => x.imageId === 2)!;
  const on = await snapDisc(a, m2);
  await a.shot('box-on');
  await setOcclusion(a, false);
  await expect.poll(async () => (await panoProbe(a)).cloudDepth).toBe(false);
  await expect.poll(async () => (await snapDisc(a, m2)).overlay.filter((v) => v > 0).length, { message: 'OFF で印 2 を重ねに描かない' }).toBeGreaterThan(0);
  const off = await snapDisc(a, m2);
  await a.shot('box-off');
  // 印を切った画(円盤の無い地)。
  await a.testId('pano-markers-toggle').click();
  await expect(a.testId('pano-markers-toggle')).toHaveAttribute('aria-pressed', 'false');
  await a.waitSettled();
  await expect.poll(async () => (await snapDisc(a, m2)).overlay.filter((v) => v > 0).length).toBe(0);
  const base = await snapDisc(a, m2);
  await a.shot('box-base');
  const same = (c: number[], d: number[]) => c.every((v, j) => Math.abs(v - d[j]!) <= 6);
  const isBox = (c: number[]) => c[0]! > c[2]! + 25 && c[0]! > c[1]! && c[1]! >= c[2]!;
  const isFloor = (c: number[]) => same(c, [...MAP_COLORS.floor]);
  const disc = off.overlay.map((v) => v > 0);
  const boxIdx = disc.flatMap((d, i) => (d && isBox(base.rgb[i]!) ? [i] : []));
  const floorIdx = disc.flatMap((d, i) => (d && isFloor(base.rgb[i]!) ? [i] : []));
  const r = {
    disc: disc.filter(Boolean).length,
    box: boxIdx.length,
    floor: floorIdx.length,
    boxHiddenOn: boxIdx.filter((i) => same(on.rgb[i]!, base.rgb[i]!)).length,
    boxHiddenOff: boxIdx.filter((i) => same(off.rgb[i]!, base.rgb[i]!)).length,
    floorDrawnOn: floorIdx.filter((i) => !same(on.rgb[i]!, base.rgb[i]!)).length,
    sampleBox: boxIdx.slice(0, 3).map((i) => ({ base: base.rgb[i]!.map(Math.round), on: on.rgb[i]!.map(Math.round), off: off.rgb[i]!.map(Math.round) })),
  };
  console.log(`FT-2210: ${JSON.stringify(r)}`);
  expect(r.box, '円盤の画素の中に箱の面の画素が無い').toBeGreaterThan(r.disc * 0.2);
  expect(r.floor, '円盤の画素の中に床の画素が無い').toBeGreaterThan(r.disc * 0.03);
  // 円盤は床の 0.01 m 上にあるので、箱の面の下端のすぐ上の細い帯には円盤の手前の半分(箱の外)が見える(隠れないのが正しい)。その分を見込んで 0.8。
  expect(r.boxHiddenOn, '遮蔽 ON で箱の面の上に円盤が描かれる').toBeGreaterThanOrEqual(r.box * 0.8);
  expect(r.boxHiddenOff, 'OFF で箱の面の上に円盤が描かれない').toBe(0);
  expect(r.floorDrawnOn, '遮蔽 ON で床の上の円盤が床の点に隠れる').toBeGreaterThanOrEqual(r.floor * 0.9);
  // 当たりも同じ深度: 箱の面に隠れた画素は当たらず、箱の外で円盤が描かれた画素は 2 に当たる。
  const hiddenAt = interiorPixel(on, (i) => disc[i]! && isBox(base.rgb[i]!) && same(on.rgb[i]!, base.rgb[i]!));
  const shownAt = interiorPixel(on, (i) => disc[i]! && !isBox(base.rgb[i]!) && !same(on.rgb[i]!, base.rgb[i]!));
  expect(hiddenAt, '箱の面に隠れた画素が無い').not.toBeNull();
  expect(shownAt, '円盤の描かれた画素が無い').not.toBeNull();
  await a.testId('pano-markers-toggle').click();
  await setOcclusion(a, true);
  await expect.poll(async () => (await panoProbe(a)).cloudDepth).toBe(true);
  await a.waitSettled();
  const view = (await a.testId('view-canvas').boundingBox())!;
  await a.page.mouse.move(view.x + 5, view.y + view.height - 5);
  await a.page.mouse.move(view.x + hiddenAt!.x, view.y + hiddenAt!.y, { steps: 3 });
  await a.page.waitForTimeout(500);
  expect((await panoProbe(a)).hover, '箱の面に隠れた画素にホバーが当たる').toBeNull();
  await a.page.mouse.move(view.x + shownAt!.x, view.y + shownAt!.y, { steps: 3 });
  await expect.poll(async () => (await panoProbe(a)).hover, { message: '円盤の描かれた画素にホバーが当たらない' }).toBe(2);
});

test('FT-2211 パノラマの表示 選んだ 3D モデルのギズモの Z のハンドルを上へドラッグするとモデルが +z へ動き、その間は見回さず、ハンドルの外のドラッグは今までどおり見回す', async () => {
  test.setTimeout(6 * 60_000);
  const a = await openPartition('ft-2211', undefined, undefined);
  await placeOrangeBox(a, 'box2', 7, 4);
  await a.openSection('models');
  await a.testId('model3d-list').waitFor();
  await readyGizmo(a, 'box2');
  await enterPano1(a);
  await expect.poll(async () => (await panoProbe(a)).kind).toBe('pano');
  const view = (await a.testId('view-canvas').boundingBox())!;
  // パノラマの表示でもギズモを描き、Z のハンドルが画面の中にある。
  await expect.poll(async () => (await model3dProbe(a)).gizmoHandles.length, { message: 'パノラマの表示でギズモを描かない' }).toBeGreaterThan(0);
  const z = (await model3dProbe(a)).gizmoHandles.find((h) => h.name === 'z')!;
  expect(z.x > 0 && z.x < view.width && z.y > 0 && z.y < view.height, 'Z のハンドルが画面の外').toBe(true);
  const z0 = (await model3dProbe(a)).rows.find((r) => r.title === 'box2')!.position.z;
  const look0 = (await panoProbe(a)).look!;
  await a.shot('pano-gizmo-before');
  // Z のハンドルを押して上へ 40 px 動かして離す。
  await a.page.mouse.move(view.x + z.x, view.y + z.y);
  await a.page.mouse.down();
  for (let i = 1; i <= 8; i++) await a.page.mouse.move(view.x + z.x, view.y + z.y - 5 * i);
  const look1 = (await panoProbe(a)).look!;
  await a.page.mouse.up();
  await expect.poll(async () => (await model3dProbe(a)).rows.find((r) => r.title === 'box2')!.position.z, { message: 'ギズモのドラッグでモデルが動かない' }).toBeGreaterThan(z0 + 0.05);
  const p = await panoProbe(a);
  console.log(`FT-2211: z0=${z0} z1=${(await model3dProbe(a)).rows.find((r) => r.title === 'box2')!.position.z} look0=${JSON.stringify(look0)} look1=${JSON.stringify(look1)} after=${JSON.stringify(p.look)}`);
  expect(p.kind).toBe('pano');
  expect(p.currentId).toBe(1);
  // ドラッグの間に見回さない。
  expect(look1.yaw).toBeCloseTo(look0.yaw, 6);
  expect(look1.pitch).toBeCloseTo(look0.pitch, 6);
  expect(p.look!.yaw).toBeCloseTo(look0.yaw, 6);
  await a.shot('pano-gizmo-after');
  // ハンドルの外(左下の隅の近く)のドラッグは見回す。
  const x = view.x + 30;
  const y = view.y + view.height - 30;
  await a.page.mouse.move(x, y);
  await a.page.mouse.down();
  for (let i = 1; i <= 5; i++) await a.page.mouse.move(x + 10 * i, y);
  await a.page.mouse.up();
  await expect.poll(async () => Math.abs((await panoProbe(a)).look!.yaw - look0.yaw), { message: 'ハンドルの外のドラッグで見回さない' }).toBeGreaterThan(1);
});

/** 3D 表示の canvas の中の点か(縁から 10 px 以上内側)。 */
const inside = (p: { x: number; y: number } | null, view: { width: number; height: number }): p is { x: number; y: number } => p !== null && p.x > 10 && p.x < view.width - 10 && p.y > 10 && p.y < view.height - 10;
const siteAt = (x: number, y: number, z: number): [number, number, number] => [MAP_SHIFT[0] + x, MAP_SHIFT[1] + y, MAP_SHIFT[2] + z];

/** 3D 表示の canvas の、CSS の px の点を中心にした (2 × half + 1) 四方の画素の色(preserveDrawingBuffer の toDataURL を 2D の canvas で読む)。 */
const viewRgb = (a: AppHandle, p: { x: number; y: number }, half: number): Promise<number[][]> =>
  a.page.evaluate(
    async ({ p, half }) => {
      const c = document.querySelector<HTMLCanvasElement>('[data-testid="view-canvas"]')!;
      const img = new Image();
      img.src = c.toDataURL('image/png');
      await img.decode();
      const k = c.width / c.getBoundingClientRect().width;
      const ctx = document.createElement('canvas').getContext('2d')!;
      ctx.canvas.width = c.width;
      ctx.canvas.height = c.height;
      ctx.drawImage(img, 0, 0);
      const d = ctx.getImageData(Math.round(p.x * k) - half, Math.round(p.y * k) - half, 2 * half + 1, 2 * half + 1).data;
      const out: number[][] = [];
      for (let i = 0; i < d.length; i += 4) out.push([d[i]!, d[i + 1]!, d[i + 2]!]);
      return out;
    },
    { p, half },
  );
/** 橙の箱の面の色か(箱は赤 > 緑 > 青で緑と青の差が大きい。写真の赤い目印(緑 ≒ 青)と分ける)。 */
const isOrange = (c: readonly number[]): boolean => c[0]! > 120 && c[0]! > c[1]! + 50 && c[1]! > c[2]! + 30;

test('FT-2212 パノラマの表示 写真の手前の 3D モデルは描かれて左クリックで選ばれ操作パネルとギズモが出て向きが変わらず、仕切りの向こうのモデルは描かれずクリックでも選ばれず、何も無い所のクリックでは選択が変わらない', async () => {
  test.setTimeout(6 * 60_000);
  // 仕切り(x = 7.5)の手前に front、向こうに back を置く。
  const a = await openPartition('ft-2212');
  await placeOrangeBox(a, 'front', 6, 2.5);
  await placeOrangeBox(a, 'back', 9.5, 6);
  await a.openSection('models');
  await a.testId('model3d-list').waitFor();
  // front のロックを外して移動のモードにし(選べばギズモが出る)、back を一覧で選んでおく。
  await readyGizmo(a, 'front');
  const rows = (await model3dProbe(a)).rows;
  const frontId = rows.find((r) => r.title === 'front')!.id;
  const backId = rows.find((r) => r.title === 'back')!.id;
  await a.page.locator(`[data-testid="model3d-row"][data-id="${backId}"]`).getByTestId('model3d-row-title').click();
  await expect.poll(async () => (await model3dProbe(a)).selectedId).toBe(backId);
  await enterPano1(a);
  await turnTo(a, -10, -10);
  await expect.poll(async () => (await panoProbe(a)).depthImageId, { message: '奥行きの画像が届かない' }).toBe(1);
  const view = (await a.testId('view-canvas').boundingBox())!;
  const frontAt = await project(a, siteAt(5, 2.5, 1.2));
  const backAt = await project(a, siteAt(8.5, 6, 1.2));
  const emptyAt = await project(a, siteAt(7.5, 4.5, 2.6));
  console.log(`FT-2212: front=${JSON.stringify(frontAt)} back=${JSON.stringify(backAt)} empty=${JSON.stringify(emptyAt)} view=${view.width}x${view.height}`);
  expect(inside(frontAt, view), 'front の面が画面の外').toBe(true);
  expect(inside(backAt, view), 'back の面が画面の外').toBe(true);
  expect(inside(emptyAt, view), '仕切りの上の方が画面の外').toBe(true);
  // 仕切りの向こうの back は奥行きの画像に隠れて描かれず(写真のまま)、手前の front は描かれる(2026-11-10。機能設計 §20.3.5)。
  await expect.poll(async () => (await panoProbe(a)).modelDepth, { message: '3D モデルを奥行きで隠さない' }).toBe(true);
  await a.waitSettled();
  const frontPx = await viewRgb(a, frontAt!, 3);
  const backPx = await viewRgb(a, backAt!, 3);
  const drawn = { front: frontPx.filter(isOrange).length, back: backPx.filter(isOrange).length, of: frontPx.length, sampleFront: frontPx.slice(0, 2), sampleBack: backPx.slice(0, 2) };
  console.log(`FT-2212: drawn=${JSON.stringify(drawn)}`);
  expect(drawn.front, '手前の front が描かれない').toBe(drawn.of);
  expect(drawn.back, '仕切りの向こうの back が写真の上に描かれる').toBe(0);
  const look0 = (await panoProbe(a)).look!;
  await a.shot('pano-select-before');
  const click = async (p: { x: number; y: number }): Promise<void> => {
    await a.page.mouse.click(view.x + p.x, view.y + p.y);
    await a.page.waitForTimeout(600);
  };
  // front の面 → 仕切りの向こうの back の面(描かれていない)→ 何も無い所の順にクリックする。
  await click(frontAt!);
  await expect.poll(async () => (await model3dProbe(a)).selectedId, { message: '手前のモデルのクリックで選ばない' }).toBe(frontId);
  await expect(a.testId('model3d-ops-title')).toContainText('front');
  await expect.poll(async () => (await model3dProbe(a)).gizmoHandles.length, { message: '選んだモデルのギズモが出ない' }).toBeGreaterThan(0);
  const p1 = await panoProbe(a);
  expect(p1.kind).toBe('pano');
  expect(p1.currentId).toBe(1);
  expect(p1.look!.yaw).toBeCloseTo(look0.yaw, 6);
  expect(p1.look!.pitch).toBeCloseTo(look0.pitch, 6);
  await a.shot('pano-select-front');
  await click(backAt!);
  expect((await model3dProbe(a)).selectedId, '仕切りの向こうのモデルを選んだ').toBe(frontId);
  await click(emptyAt!);
  expect((await model3dProbe(a)).selectedId, '何も無い所のクリックで選択が変わった').toBe(frontId);
  const p2 = await panoProbe(a);
  expect(p2.kind).toBe('pano');
  expect(p2.look!.yaw).toBeCloseTo(look0.yaw, 6);
  await a.shot('pano-select-after');
});

test('FT-2213 パノラマの表示 再配置のモードで写真の床をダブルクリック・Ctrl + 左クリックすると選んだモデルがその位置へ移り、向きが変わらない', async () => {
  test.setTimeout(6 * 60_000);
  const a = await openPartition('ft-2213', undefined, undefined);
  await placeOrangeBox(a, 'box2', 7, 4);
  await a.openSection('models');
  await a.testId('model3d-list').waitFor();
  await readyGizmo(a, 'box2');
  // パノラマの表示へ入ってから再配置のモードにする(再配置のモードのまま入る形は FT-2214)。
  await enterPano1(a);
  await a.testId('model3d-mode-relocate').click();
  await expect.poll(async () => (await model3dProbe(a)).mode).toBe('relocate');
  // 移動制限は水平のみ(指した床の xy へ動かす)。
  await a.testId('model3d-reloc-limit-horizontal').click();
  await expect(a.testId('model3d-reloc-limit-horizontal')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => (await panoProbe(a)).depthImageId, { message: '奥行きの画像が届かない' }).toBe(1);
  const view = (await a.testId('view-canvas').boundingBox())!;
  const pos = async () => (await model3dProbe(a)).rows.find((r) => r.title === 'box2')!.position;
  const look0 = (await panoProbe(a)).look!;
  // a. 床の (5.5, 3) をダブルクリックする。
  const t1 = await project(a, siteAt(5.5, 3, 0));
  const t2 = await project(a, siteAt(5, 5.5, 0));
  console.log(`FT-2213: t1=${JSON.stringify(t1)} t2=${JSON.stringify(t2)} p0=${JSON.stringify(await pos())}`);
  expect(inside(t1, view), '床の点 1 が画面の外').toBe(true);
  expect(inside(t2, view), '床の点 2 が画面の外').toBe(true);
  await a.shot('pano-relocate-before');
  await a.page.mouse.dblclick(view.x + t1!.x, view.y + t1!.y);
  await expect.poll(async () => Math.hypot((await pos()).x - (MAP_SHIFT[0] + 5.5), (await pos()).y - (MAP_SHIFT[1] + 3)), { message: 'ダブルクリックで床の位置へ移らない' }).toBeLessThan(0.1);
  let p = await panoProbe(a);
  expect(p.kind).toBe('pano');
  expect(p.currentId).toBe(1);
  expect(p.look!.yaw).toBeCloseTo(look0.yaw, 6);
  expect(p.look!.pitch).toBeCloseTo(look0.pitch, 6);
  await a.shot('pano-relocate-double');
  // b. 床の (5, 5.5) を Ctrl + 左クリックする(押して離すまで見回さない)。
  await a.page.keyboard.down('Control');
  await a.page.mouse.click(view.x + t2!.x, view.y + t2!.y);
  await a.page.keyboard.up('Control');
  await expect.poll(async () => Math.hypot((await pos()).x - (MAP_SHIFT[0] + 5), (await pos()).y - (MAP_SHIFT[1] + 5.5)), { message: 'Ctrl + 左クリックで床の位置へ移らない' }).toBeLessThan(0.1);
  p = await panoProbe(a);
  console.log(`FT-2213: p2=${JSON.stringify(await pos())} look=${JSON.stringify(p.look)}`);
  expect(p.kind).toBe('pano');
  expect(p.currentId).toBe(1);
  expect(p.look!.yaw).toBeCloseTo(look0.yaw, 6);
  expect(p.look!.pitch).toBeCloseTo(look0.pitch, 6);
  expect((await model3dProbe(a)).rows.find((r) => r.title === 'box2')!.unsaved).toBe(true);
  await a.shot('pano-relocate-ctrl');
});

test('FT-2214 再配置のモードのままパノラマの表示へ入れ、パノラマの表示でも点群の表示へ戻っても再配置のモードが続き、印はホバー・クリックの当たりにならず、ダブルクリックで床へ移る', async () => {
  test.setTimeout(6 * 60_000);
  const a = await openPartition('ft-2214', undefined, undefined);
  await placeOrangeBox(a, 'box2', 7, 4);
  await a.openSection('models');
  await a.testId('model3d-list').waitFor();
  await readyGizmo(a, 'box2');
  // 点群の表示で印 1 の撮影位置へ動き、再配置のモードにする。
  const view = (await a.testId('view-canvas').boundingBox())!;
  const m1 = (await panoProbe(a)).markers.find((m) => m.imageId === 1)!;
  await a.page.mouse.click(view.x + m1.x, view.y + m1.y);
  await expect.poll(async () => (await panoProbe(a)).position![2]!, { message: '撮影位置へ動かない' }).toBeLessThan(2);
  await a.testId('model3d-mode-relocate').click();
  await expect.poll(async () => (await model3dProbe(a)).mode).toBe('relocate');
  await a.testId('model3d-reloc-limit-horizontal').click();
  await expect(a.testId('model3d-reloc-limit-horizontal')).toHaveAttribute('aria-pressed', 'true');
  // a. 再配置のモードのまま、上部の切り替えでパノラマの表示へ入れる。
  const toggle = a.testId('view-kind-pano');
  await expect(toggle, '再配置のモードの間にパノラマへ入れない').toBeEnabled();
  await toggle.click();
  await expect.poll(async () => (await panoProbe(a)).currentId).toBe(1);
  expect((await model3dProbe(a)).mode, 'パノラマの表示へ入ると再配置のモードが外れる').toBe('relocate');
  await turnTo(a, 0, -15);
  await expect.poll(async () => (await panoProbe(a)).depthImageId, { message: '奥行きの画像が届かない' }).toBe(1);
  await a.shot('relocate-enter-pano');
  // b. パノラマの表示の印 2 はホバーの当たりにならない。
  const m2 = (await panoProbe(a)).markers.find((m) => m.imageId === 2);
  expect(m2, '印 2 が画面に無い').toBeDefined();
  await a.page.mouse.move(view.x + 5, view.y + view.height - 5);
  await a.page.mouse.move(view.x + m2!.x, view.y + m2!.y, { steps: 3 });
  await a.page.waitForTimeout(500);
  expect((await panoProbe(a)).hover, '再配置のモードの間にパノラマの印にホバーが当たる').toBeNull();
  // c. 床の (5.5, 3) をダブルクリックすると box2 が移り、パノラマ 1 のまま。
  const pos = async () => (await model3dProbe(a)).rows.find((r) => r.title === 'box2')!.position;
  const t1 = await project(a, siteAt(5.5, 3, 0));
  expect(inside(t1, view), '床の点が画面の外').toBe(true);
  await a.page.mouse.dblclick(view.x + t1!.x, view.y + t1!.y);
  await expect.poll(async () => Math.hypot((await pos()).x - (MAP_SHIFT[0] + 5.5), (await pos()).y - (MAP_SHIFT[1] + 3)), { message: 'ダブルクリックで床の位置へ移らない' }).toBeLessThan(0.1);
  let p = await panoProbe(a);
  expect(p.kind).toBe('pano');
  expect(p.currentId).toBe(1);
  await a.shot('relocate-in-pano');
  // d. Escape で点群の表示へ戻っても再配置のモードが続き、点群の表示の印 2 のクリックで視点が動かない。
  await a.page.mouse.move(view.x + 5, view.y + view.height - 5);
  await a.page.keyboard.press('Escape');
  await expect.poll(async () => (await panoProbe(a)).kind).toBe('cloud');
  expect((await model3dProbe(a)).mode, '点群の表示へ戻ると再配置のモードが外れる').toBe('relocate');
  await a.waitSettled();
  const before = (await panoProbe(a)).position!;
  const c2 = (await panoProbe(a)).markers.find((m) => m.imageId === 2);
  expect(c2, '点群の表示の印 2 が画面に無い').toBeDefined();
  await a.page.mouse.click(view.x + c2!.x, view.y + c2!.y);
  await a.page.waitForTimeout(1_500);
  p = await panoProbe(a);
  expect(p.kind).toBe('cloud');
  expect(Math.hypot(p.position![0]! - before[0]!, p.position![1]! - before[1]!), '再配置のモードの間に点群の表示の印のクリックで動く').toBeLessThan(0.01);
  expect((await model3dProbe(a)).mode).toBe('relocate');
  await a.shot('relocate-back-cloud');
});

/**
 * パノラマの表示で床の点 p を右クリックし、「スペースクリアを追加」で置く(奥行きの画像の面の点。機能設計 §20.3.9)。置いた底面の中心を返す。
 * 置いた直後は形状編集のモード。
 */
async function addClearInPano(a: AppHandle, p: [number, number, number]): Promise<readonly [number, number, number]> {
  const view = (await a.testId('view-canvas').boundingBox())!;
  const at = await project(a, siteAt(...p));
  expect(inside(at, view), `床の点 ${JSON.stringify(p)} が画面の外`).toBe(true);
  await a.page.mouse.click(view.x + at!.x, view.y + at!.y, { button: 'right' });
  await a.testId('view-menu-hide-volume').click();
  await expect.poll(async () => (await hideSession(a))?.placed ?? null, { timeout: 15_000, message: 'パノラマの表示で置けない' }).toBe(true);
  await a.page.waitForTimeout(300);
  return hideCenter(a);
}

/** パノラマ 1 に入り、+x のやや下を向いて奥行きの画像が届くまで待つ(仕切りの無い地図棟)。 */
async function openPanoForClear(caseId: string): Promise<AppHandle> {
  const a = await openPartition(caseId, undefined, undefined);
  await enterPano1(a);
  await expect.poll(async () => (await panoProbe(a)).depthImageId, { message: '奥行きの画像が届かない' }).toBe(1);
  return a;
}

/** パノラマの表示のまま 1 枚目のパノラマで向きが変わっていないこと。 */
async function stillPano(a: AppHandle, look0: { yaw: number; pitch: number }, label: string): Promise<void> {
  const p = await panoProbe(a);
  expect(p.kind, `${label}: パノラマの表示を出た`).toBe('pano');
  expect(p.currentId, `${label}: 別のパノラマへ移った`).toBe(1);
  expect(p.look!.yaw, `${label}: 見回した(yaw)`).toBeCloseTo(look0.yaw, 6);
  expect(p.look!.pitch, `${label}: 見回した(pitch)`).toBeCloseTo(look0.pitch, 6);
}

test('FT-2215 パノラマの表示 スペースクリアの移動のモードのギズモの Z・Y のハンドルのドラッグで立体が動き、回転のモードの輪のドラッグで回り、その間は見回さない', async () => {
  test.setTimeout(6 * 60_000);
  const a = await openPanoForClear('ft-2215');
  await addClearInPano(a, [5.5, 4, 0]);
  await hideMode(a, 'move');
  await op(a, 'hide-volume-space-site').click();
  await expect.poll(async () => (await hv(a)).gizmoHandles.length, { message: 'パノラマの表示でギズモの口が空' }).toBeGreaterThan(0);
  const view = (await a.testId('view-canvas').boundingBox())!;
  const look0 = (await panoProbe(a)).look!;
  const s0 = await mustSession(a);
  const g0 = (await hv(a)).gizmoHandles;
  console.log(`FT-2215: gizmo=${JSON.stringify(g0)} s0=${JSON.stringify(s0)} look0=${JSON.stringify(look0)}`);
  const z = g0.find((h) => h.name === 'z')!;
  expect(inside(z, view), 'Z のハンドルが画面の外').toBe(true);
  await a.shot('pano-clear-gizmo-before');
  // a. Z のハンドルを上へ 40 px。
  await drag(a, z, { x: z.x, y: z.y - 40 }, 8);
  await expect.poll(async () => (await mustSession(a)).bottom!, { message: 'Z のハンドルのドラッグで立体が上がらない' }).toBeGreaterThan(s0.bottom! + 0.05);
  const s1 = await mustSession(a);
  expect(s1.top! - s1.bottom!, '高さが変わった').toBeCloseTo(s0.top! - s0.bottom!, 3);
  // 40 px の上へのドラッグで立体が飛ばない(底面の上がりは 1 m 未満で、xy は動かない)。
  expect(s1.bottom! - s0.bottom!, 'Z のハンドルのドラッグで立体が飛んだ').toBeLessThan(1);
  expect(Math.hypot(s1.vertices[0]![0]! - s0.vertices[0]![0]!, s1.vertices[0]![1]! - s0.vertices[0]![1]!), 'Z のハンドルのドラッグで xy が動いた').toBeLessThan(0.01);
  await stillPano(a, look0, 'Z');
  // b. Y のハンドル(+x を向いているので画面の左右に出る)を Y 軸の画面の向きへ 40 px。視線に沿う X 軸は画面でほとんど縮むので使わない。
  const c1 = await hideCenter(a);
  const g1 = (await hv(a)).gizmoHandles;
  const yh = g1.find((h) => h.name === 'y')!;
  const yc = g1.find((h) => h.name === 'center') ?? (await project(a, c1))!;
  const len = Math.hypot(yh.x - yc.x, yh.y - yc.y);
  expect(len, 'Y のハンドルが画面で中心に重なる').toBeGreaterThan(20);
  await drag(a, yh, { x: yh.x + ((yh.x - yc.x) / len) * 40, y: yh.y + ((yh.y - yc.y) / len) * 40 }, 8);
  await expect.poll(async () => (await hideCenter(a))[1] - c1[1], { message: 'Y のハンドルのドラッグで +y へ動かない' }).toBeGreaterThan(0.05);
  const c2 = await hideCenter(a);
  expect(Math.abs(c2[0] - c1[0]), 'Y のハンドルのドラッグで x が動いた').toBeLessThan(0.01);
  expect(c2[1] - c1[1], 'Y のハンドルのドラッグで立体が飛んだ').toBeLessThan(1.5);
  await stillPano(a, look0, 'Y');
  await a.shot('pano-clear-gizmo-moved');
  // c. 回転のモードで輪を 30° 分ドラッグする。
  await hideMode(a, 'rotate');
  await expect.poll(async () => (await hv(a)).gizmoHandles.some((h) => h.name === 'rz'), { message: '回転の輪の口が無い' }).toBe(true);
  const t0 = rectOf((await mustSession(a)).vertices).theta;
  await dragRingZ(a, 30);
  const t1 = rectOf((await mustSession(a)).vertices).theta;
  console.log(`FT-2215: s1=${JSON.stringify(s1)} c1=${JSON.stringify(c1)} c2=${JSON.stringify(c2)} c3=${JSON.stringify(await hideCenter(a))} theta ${t0} → ${t1}`);
  expect(Math.abs(((t1 - t0 + 540) % 360) - 180), '輪のドラッグで回らない').toBeGreaterThan(10);
  await stillPano(a, look0, 'rz');
  await a.shot('pano-clear-gizmo-rotated');
});

test('FT-2216 パノラマの表示 スペースクリアの再配置のモードで写真の床を Ctrl + 左クリック・ダブルクリックすると立体がその位置へ移り、見回さない', async () => {
  test.setTimeout(6 * 60_000);
  const a = await openPanoForClear('ft-2216');
  await addClearInPano(a, [5.5, 4, 0]);
  await hideMode(a, 'relocate');
  await op(a, 'hide-volume-reloc-limit-horizontal').click();
  await expect(op(a, 'hide-volume-reloc-limit-horizontal')).toHaveAttribute('aria-pressed', 'true');
  const view = (await a.testId('view-canvas').boundingBox())!;
  const look0 = (await panoProbe(a)).look!;
  const t1 = await project(a, siteAt(5, 5.5, 0));
  const t2 = await project(a, siteAt(5.5, 3, 0));
  console.log(`FT-2216: t1=${JSON.stringify(t1)} t2=${JSON.stringify(t2)} c0=${JSON.stringify(await hideCenter(a))}`);
  expect(inside(t1, view), '床の点 1 が画面の外').toBe(true);
  expect(inside(t2, view), '床の点 2 が画面の外').toBe(true);
  await a.shot('pano-clear-relocate-before');
  // a. 床の (5, 5.5) を Ctrl + 左クリックする。
  await ctrlClick(a, t1!);
  await expect.poll(async () => Math.hypot((await hideCenter(a))[0] - (MAP_SHIFT[0] + 5), (await hideCenter(a))[1] - (MAP_SHIFT[1] + 5.5)), { message: 'Ctrl + 左クリックで床の位置へ移らない' }).toBeLessThan(0.1);
  await stillPano(a, look0, 'Ctrl');
  await a.shot('pano-clear-relocate-ctrl');
  // b. 床の (5.5, 3) をダブルクリックする。
  await a.page.mouse.dblclick(view.x + t2!.x, view.y + t2!.y);
  await expect.poll(async () => Math.hypot((await hideCenter(a))[0] - (MAP_SHIFT[0] + 5.5), (await hideCenter(a))[1] - (MAP_SHIFT[1] + 3)), { message: 'ダブルクリックで床の位置へ移らない' }).toBeLessThan(0.1);
  await stillPano(a, look0, 'dblclick');
  console.log(`FT-2216: c2=${JSON.stringify(await hideCenter(a))}`);
  await a.shot('pano-clear-relocate-double');
});

test('FT-2217 パノラマの表示 スペースクリアの形状編集で角・辺の中点のハンドルと上面の垂直変形の取っ手をドラッグして形が変わり、選んだ頂点を Delete で消せ、その間は見回さない', async () => {
  test.setTimeout(6 * 60_000);
  const a = await openPanoForClear('ft-2217');
  const q = await addClearInPano(a, [5.5, 4, 0]);
  expect((await mustSession(a)).mode).toBe('shape');
  await expect.poll(async () => (await hv(a)).handles.length, { message: 'パノラマの表示でハンドルの口が空' }).toBeGreaterThan(0);
  const view = (await a.testId('view-canvas').boundingBox())!;
  const look0 = (await panoProbe(a)).look!;
  console.log(`FT-2217: q=${JSON.stringify(q)} handles=${JSON.stringify((await hv(a)).handles)}`);
  await a.shot('pano-clear-shape-before');
  // a. 角 (+,+) を (q.x + 1.5, q.y + 1.4) の床へ。
  const corner = await handlePx(a, CORNER.pp);
  const to = await project(a, [q[0] + 1.5, q[1] + 1.4, q[2]]);
  expect(inside(to, view), '角の目標が画面の外').toBe(true);
  await drag(a, corner, to!, 10);
  await a.page.waitForTimeout(300);
  const v1 = (await mustSession(a)).vertices;
  console.log(`FT-2217: v1=${JSON.stringify(v1)}`);
  expect(Math.hypot(v1[2]![0]! - (q[0] + 1.5), v1[2]![1]! - (q[1] + 1.4)), '角のドラッグで角が目標へ動かない').toBeLessThan(0.05);
  expect(Math.hypot(v1[0]![0]! - (q[0] - 1), v1[0]![1]! - (q[1] - 1)), '対角の角が動いた').toBeLessThan(0.01);
  await stillPano(a, look0, '角');
  // b. 上面の隅 0 に載せて出した垂直変形の取っ手を上へ 30 px。
  const top0 = (await mustSession(a)).top!;
  const h = await handlePx(a, HEIGHT);
  await drag(a, h, { x: h.x, y: h.y - 30 }, 8);
  await expect.poll(async () => (await mustSession(a)).top!, { message: '垂直変形の取っ手のドラッグで上面が上がらない' }).toBeGreaterThan(top0 + 0.05);
  const sh = await mustSession(a);
  // 30 px の上へのドラッグで立体が飛ばない(上面の上がりは 1 m 未満で、底面と頂点は動かない)。
  expect(sh.top! - top0, '垂直変形の取っ手のドラッグで上面が飛んだ').toBeLessThan(1);
  expect(sh.bottom, '垂直変形の取っ手のドラッグで底面が動いた').toBeCloseTo(q[2], 6);
  expect(sh.vertices, '垂直変形の取っ手のドラッグで頂点が動いた').toEqual(v1);
  await stillPano(a, look0, '高さ');
  await a.shot('pano-clear-shape-rect');
  // c. 多角形にして辺の中点 0 を外へドラッグすると頂点が 5 個になり、その頂点を選んだまま Delete で 4 個に戻る。
  await op(a, 'hide-volume-convert-polygon').click();
  await expect.poll(async () => (await mustSession(a)).shape).toBe('polygon');
  await expect.poll(async () => (await hv(a)).handles.filter((x) => x.kind === 'mid').length, { message: '中点のハンドルの口が空' }).toBeGreaterThan(0);
  const mid = await handlePx(a, { kind: 'mid', index: 0 });
  const s2 = await mustSession(a);
  const out = await project(a, [(s2.vertices[0]![0]! + s2.vertices[1]![0]!) / 2, (s2.vertices[0]![1]! + s2.vertices[1]![1]!) / 2 - 0.5, q[2]]);
  expect(inside(out, view), '中点の目標が画面の外').toBe(true);
  await drag(a, mid, out!, 10);
  await expect.poll(async () => (await mustSession(a)).vertices.length, { message: '中点のドラッグで頂点が増えない' }).toBe(5);
  const s3 = await mustSession(a);
  expect(s3.selected, '足した頂点が選ばれない').not.toBeNull();
  await stillPano(a, look0, '中点');
  await a.shot('pano-clear-shape-mid');
  await a.page.keyboard.press('Delete');
  await expect.poll(async () => (await mustSession(a)).vertices.length, { message: 'Delete で選んだ頂点が消えない' }).toBe(4);
  const p = await panoProbe(a);
  console.log(`FT-2217: s3=${JSON.stringify(s3)} s4=${JSON.stringify(await mustSession(a))} active=${await a.page.evaluate(() => document.activeElement?.tagName ?? null)}`);
  expect(p.kind, 'Delete でパノラマの表示を出た').toBe('pano');
  await a.shot('pano-clear-shape-delete');
});
