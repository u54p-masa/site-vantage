// 点群の表示の設定の見本(正常系の基本。機能設計 §47、機能試験仕様 test-functional/cloud-settings.yml の FT-3000〜FT-3003)。
// ドールハウス棟(dollhouse-room.ts。12 × 8 × 3 m の部屋)をオービットで外から見て、表示設定のポップオーバー(3D 表示の帯の「点群」の ▾。2026-11-07 に右パネルの「表示」の区画から移した)の項目を替えると描画が変わり、開き直しても残ることを見る。
// ポップオーバーは 3D 表示の上に重なるので、画面の画素を読む前に閉じる。
// 表示の値はレンダラの試験の口 cloudDisplay(shared/test-probe.ts の CloudDisplayProbe)、画面は 3D 表示の canvas の画素で見る。
import { expect, test } from '@playwright/test';
import type { CloudDisplayProbe } from '../src/shared/test-probe.ts';
import { DOLLHOUSE_SITE_NAME, dollhouseRoomSite } from './fake-ivion/dollhouse-room.ts';
import { FakeIvion } from './fake-ivion/server.ts';
import { type AppHandle, launchApp } from './support/app.ts';
import { chooseViewOp, closeDisplaySettings, displayPopover, openDisplayDetail, openQualityDetail } from './support/display.ts';
import { decodePng, type Image } from './support/pixels.ts';

let fake: FakeIvion;
let app: AppHandle | null = null;

test.beforeEach(async () => {
  fake = await FakeIvion.start({ extraSites: [dollhouseRoomSite()] });
});

test.afterEach(async () => {
  await app?.cleanup();
  app = null;
  await fake.stop();
});

const probe = (a: AppHandle): Promise<CloudDisplayProbe> => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: { cloudDisplay(): CloudDisplayProbe | null } }).__siteVantageTestRenderer.cloudDisplay()!);
const log = (id: string, o: unknown): void => console.log(`[${id}] ${JSON.stringify(o)}`);
const canvasImage = async (a: AppHandle): Promise<Image> => decodePng(await a.testId('view-canvas').screenshot());

/** 点の画素(背景の黒でない画素)の位置。 */
function pointPixels(img: Image): number[] {
  const out: number[] = [];
  for (let i = 0; i < img.width * img.height; i++) if (img.rgb[i * 3]! + img.rgb[i * 3 + 1]! + img.rgb[i * 3 + 2]! > 60) out.push(i);
  return out;
}

/** 2 枚で色が 30 より替わった画素の、a の点の画素に対する割合。 */
function changedRatio(a: Image, b: Image): number {
  const px = pointPixels(a);
  let n = 0;
  for (const i of px) if (Math.abs(a.rgb[i * 3]! - b.rgb[i * 3]!) + Math.abs(a.rgb[i * 3 + 1]! - b.rgb[i * 3 + 1]!) + Math.abs(a.rgb[i * 3 + 2]! - b.rgb[i * 3 + 2]!) > 30) n++;
  return px.length === 0 ? 0 : n / px.length;
}

async function openRoom(a: AppHandle): Promise<void> {
  await a.loginWithMandate(fake, fake.F1, 'inst1');
  await a.openSite(DOLLHOUSE_SITE_NAME);
  await a.waitSettled();
}

/** 表示設定のポップオーバーの部品の data-testid(上から。背景色のプリセットは除く)。 */
const panelIds = (a: AppHandle): Promise<string[]> =>
  displayPopover(a.page).evaluate((el) => [...el.querySelectorAll('[data-testid]')].map((e) => e.getAttribute('data-testid')!).filter((id) => !id.startsWith('background-preset')));

/** 表示クオリティのプリセットのうち押した見た目のもの(カスタムなら空)。 */
const pressedQuality = (a: AppHandle): Promise<string[]> =>
  displayPopover(a.page).locator('[data-testid^="cloud-quality-preset-"][aria-pressed="true"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')!.replace('cloud-quality-preset-', '')));

/** 画面の画素を読む: ポップオーバーを閉じ、描き終わるのを少し待ってから撮る。 */
async function shotClosed(a: AppHandle): Promise<Image> {
  await closeDisplaySettings(a.page);
  await a.page.waitForTimeout(500);
  return canvasImage(a);
}

test('点群の表示の設定の見本 プリセットを主にした項目が決めた並び・既定で出て、替えると描画が変わり、開き直しても残る(FT-3000〜FT-3003)', async () => {
  test.setTimeout(6 * 60_000);
  app = await launchApp({ caseId: 'cloud-settings' });
  const a = app;
  await openRoom(a);

  // FT-3000: 並びと既定。2 つの「詳細設定」を開いて全部の項目を出す。
  await openQualityDetail(a.page);
  await openDisplayDetail(a.page);
  const ids = await panelIds(a);
  log('FT-3000', ids);
  const order = [
    'cloud-quality-presets', 'cloud-quality-more', 'cloud-quality-panel', 'cloud-quality-range', 'cloud-quality-depth', 'cloud-quality-min-node', 'point-budget',
    'display-presets', 'display-more', 'display-detail-panel', 'point-color-mode', 'point-transparency', 'point-size-mode', 'point-size',
    'view-dollhouse-toggle', 'cloud-edl', 'background-color', 'background-reset',
  ];
  expect(ids.filter((id) => order.includes(id))).toEqual(order);
  expect(ids.filter((id) => id.startsWith('cloud-quality-preset-'))).toEqual(['cloud-quality-preset-highPerformance', 'cloud-quality-preset-balanced', 'cloud-quality-preset-highQuality', 'cloud-quality-preset-outdoor']);
  expect(ids.filter((id) => id.startsWith('display-preset-'))).toEqual(['display-preset-color', 'display-preset-dataset', 'display-preset-xray']);
  // 遮蔽はパネルに置かず帯のアイコンボタン(機能設計 §47.2・§20.5.12。ドールハウス棟はパノラマを持たないので帯にも出ない)。
  expect(ids).not.toContain('marker-occlusion');
  expect(ids).not.toContain('pano-markers-occlusion');
  await expect(a.testId('point-color-mode')).toHaveValue('rgb');
  await expect(a.testId('cloud-edl')).not.toBeChecked();
  await expect(a.testId('point-size-mode')).toHaveValue('attenuated');
  await expect(a.testId('point-transparency')).toHaveValue('0');
  expect(await pressedQuality(a)).toEqual(['balanced']);
  await expect(a.testId('cloud-quality-custom')).toHaveCount(0);
  await expect(a.testId('point-budget')).toHaveValue('8000000');
  expect(await probe(a)).toMatchObject({ colorMode: 'rgb', edl: false, opacity: 1, maxDepth: 8, minNodePixels: 50, range: 150 });
  await a.shot('defaults');
  await closeDisplaySettings(a.page);

  // 外から見る(オービット。2026-11-07 から帯の「視点の操作」のパネルの中)。
  await chooseViewOp(a.page, 'view-orbit');
  await a.waitSettled();
  await a.page.waitForTimeout(500);
  const base = await canvasImage(a);
  expect(pointPixels(base).length).toBeGreaterThan(1000);

  // FT-3001: データセットの色。点の画素がどれも #56b4e9 に近い。
  await openDisplayDetail(a.page);
  await a.testId('point-color-mode').selectOption('dataset');
  await expect.poll(async () => (await probe(a)).colorMode).toBe('dataset');
  const ds = await shotClosed(a);
  const px = pointPixels(ds);
  const near = px.filter((i) => Math.abs(ds.rgb[i * 3]! - 0x56) + Math.abs(ds.rgb[i * 3 + 1]! - 0xb4) + Math.abs(ds.rgb[i * 3 + 2]! - 0xe9) < 60).length;
  console.log(`cloud-settings: データセットの色に近い点の画素 ${near} / ${px.length}`);
  // 縁の画素は地の黒と混ざるので、近い画素が 7 割を超え、元の壁の赤(220, 40, 40)に近い画素がほぼ無いことで見る。
  const red = px.filter((i) => Math.abs(ds.rgb[i * 3]! - 220) + Math.abs(ds.rgb[i * 3 + 1]! - 40) + Math.abs(ds.rgb[i * 3 + 2]! - 40) < 60).length;
  const baseRed = pointPixels(base).filter((i) => Math.abs(base.rgb[i * 3]! - 220) + Math.abs(base.rgb[i * 3 + 1]! - 40) + Math.abs(base.rgb[i * 3 + 2]! - 40) < 60).length;
  console.log(`cloud-settings: 赤に近い点の画素 カラー ${baseRed}・データセットの色 ${red}`);
  expect(near / px.length).toBeGreaterThan(0.7);
  expect(baseRed).toBeGreaterThan(100);
  expect(red).toBeLessThan(baseRed * 0.02);
  await expect(a.testId('dataset-color')).toHaveCount(1);
  await a.shot('dataset-color');
  await openDisplayDetail(a.page);
  await a.testId('point-color-mode').selectOption('rgb');
  await expect(a.testId('dataset-color')).toHaveCount(0);

  // エッジの強調。
  await a.testId('cloud-edl').check();
  await expect.poll(async () => (await probe(a)).edl).toBe(true);
  const edl = await shotClosed(a);
  const edlChanged = changedRatio(base, edl);
  console.log(`cloud-settings: エッジの強調で替わった点の画素 ${(edlChanged * 100).toFixed(1)}%`);
  expect(edlChanged).toBeGreaterThan(0.01);
  await a.shot('edl');

  // 点の透明度 50: 掛けている間はエッジの強調を外す。
  await openDisplayDetail(a.page);
  await a.testId('point-transparency-input').fill('50');
  await a.testId('point-transparency-input').press('Tab');
  await expect.poll(async () => (await probe(a)).opacity).toBe(0.5);
  const tp = await probe(a);
  expect(tp.edl).toBe(false);
  expect(tp.translucent).toBeGreaterThan(0);
  const translucent = await shotClosed(a);
  const tChanged = changedRatio(base, translucent);
  console.log(`cloud-settings: 透明度 50 で替わった点の画素 ${(tChanged * 100).toFixed(1)}%`);
  expect(tChanged).toBeGreaterThan(0.05);
  await a.shot('transparency-50');
  await openDisplayDetail(a.page);
  await a.testId('point-transparency-input').fill('0');
  await a.testId('point-transparency-input').press('Tab');
  await expect.poll(async () => (await probe(a)).edl).toBe(true);

  // FT-3002: 表示クオリティ(格子のボタン)。
  await openQualityDetail(a.page);
  await a.testId('cloud-quality-preset-highPerformance').click();
  await expect(a.testId('point-budget')).toHaveValue('4000000');
  await expect.poll(async () => (await probe(a)).maxDepth).toBe(6);
  expect((await probe(a)).range).toBe(75);
  expect(await pressedQuality(a)).toEqual(['highPerformance']);
  await a.testId('cloud-quality-depth-input').fill('2');
  await a.testId('cloud-quality-depth-input').press('Tab');
  await expect(a.testId('cloud-quality-custom')).toBeVisible();
  expect(await pressedQuality(a)).toEqual([]);
  await expect.poll(async () => (await probe(a)).maxDepth).toBe(2);
  await closeDisplaySettings(a.page);
  await a.waitSettled();
  expect((await probe(a)).maxSelectedDepth).toBeLessThanOrEqual(2);
  await a.shot('quality-custom');
  await openQualityDetail(a.page);
  await a.testId('cloud-quality-preset-balanced').click();
  await expect(a.testId('point-budget')).toHaveValue('8000000');
  await expect.poll(async () => (await probe(a)).maxDepth).toBe(8);
  expect((await probe(a)).range).toBe(150);

  // FT-3003: データセットの色・エッジの強調・表示品質優先にして開き直す。
  await a.testId('cloud-quality-preset-highQuality').click();
  await expect(a.testId('point-budget')).toHaveValue('40000000');
  await openDisplayDetail(a.page);
  await a.testId('point-color-mode').selectOption('dataset');
  await expect.poll(async () => (await probe(a)).colorMode).toBe('dataset');
  await closeDisplaySettings(a.page);
  await a.page.waitForTimeout(500);
  await a.close();
  await a.launch();
  await a.selectInstance('inst1');
  await expect(a.testId('site-list').or(a.testId('login-start'))).toBeVisible();
  if ((await a.testId('login-start').count()) > 0) {
    await a.testId('login-start').click();
    let opened: string[] = [];
    await expect.poll(async () => (opened = await a.takeOpenedUrls()).length).toBe(1);
    fake.authorize(opened[0]!);
    await a.testId('site-list').waitFor();
  }
  await a.openSite(DOLLHOUSE_SITE_NAME);
  await a.waitSettled();
  await openQualityDetail(a.page);
  await openDisplayDetail(a.page);
  await expect(a.testId('point-color-mode')).toHaveValue('dataset');
  await expect(a.testId('cloud-edl')).toBeChecked();
  expect(await pressedQuality(a)).toEqual(['highQuality']);
  await expect(a.testId('point-budget')).toHaveValue('40000000');
  expect(await probe(a)).toMatchObject({ colorMode: 'dataset', edl: true, maxDepth: 12, range: 300 });
  await a.shot('restarted');
  await closeDisplaySettings(a.page);
});
