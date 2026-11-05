// POI の表示の見本(詳細設計 §9・§31.8、機能設計 §8・§31)。偽 IVION の Alpha 現場の POI で、表示・ホバーの名札・クリック・詳細からの視点の移動を流す。表示の入切は e2e/poi-tree.spec.ts。
// 左パネルの POI の一覧は除いた(機能設計 §8.4.5)。一覧・絞り込みは右パネルの POI ツール(別のタスク)の試験で見る。
// ケース全部の実装と結果の記録は試験実行者の担当。
import { type Page, expect, test } from '@playwright/test';
import { FakeIvion } from './fake-ivion/server.ts';
import { ALPHA_POIS } from './fake-ivion/poi.ts';
import { type AppHandle, launchApp } from './support/app.ts';

let fake: FakeIvion;
let app: AppHandle | null = null;

test.beforeEach(async () => {
  fake = await FakeIvion.start();
});

test.afterEach(async () => {
  await app?.cleanup();
  app = null;
  await fake.stop();
});

interface Marker {
  readonly id: number;
  readonly x: number;
  readonly y: number;
}

/** 文言を日本語で確かめる(既定は OS の言語)。 */
async function useJapanese(a: AppHandle): Promise<void> {
  if ((await a.testId('language').innerText()).trim() !== '日本語') await a.testId('language').click();
  await expect(a.testId('language')).toHaveText('日本語');
}

/** 試験の口(レンダラ)の描いている印。canvas の CSS px。 */
async function markers(page: Page): Promise<Marker[]> {
  return page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer?: { poiMarkers(): Marker[] | null } }).__siteVantageTestRenderer?.poiMarkers() ?? []);
}

/** 印の位置(ページの座標)。 */
async function markerAt(a: AppHandle, id: number): Promise<{ x: number; y: number }> {
  let found: Marker | undefined;
  await expect.poll(async () => (found = (await markers(a.page)).find((m) => m.id === id)) !== undefined).toBe(true);
  const box = (await a.testId('view-canvas').boundingBox())!;
  return { x: box.x + found!.x, y: box.y + found!.y };
}

test('POI(見本)・FT-2004 印・ホバーの名札・クリック・詳細から視点の移動', async () => {
  // 501 は visibility_check が真で、D1 の点の箱の中にあり点群に隠れる(機能設計 §31.7)。この見本は印の操作を見るので隠れない形にする。
  fake.setPois(101, { pois: ALPHA_POIS.pois.map((p) => ({ ...p, visibility_check: false })) });
  app = await launchApp({ caseId: 'poi-sample' });
  await useJapanese(app);
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  await app.openSite('Alpha 現場');
  await app.waitSettled();
  // 印は既定で出さない(機能設計 §31.6)。表示の木で全部入れる。
  await app.showAllPois();

  // 3D の印: 視点が決まった後に 4 件。
  await expect.poll(async () => (await markers(app!.page)).length).toBe(4);

  // アイコンはインスタンスから X-Authorization で取り、x_authorization を送らない。別オリジンの参照は取りに行かない。
  // POI 502 の自分のアイコンと 3 つの種別のアイコン。
  await expect.poll(() => fake.records.filter((r) => r.subPath.startsWith('/img/') && r.status === 200).length).toBe(4);
  const icons = fake.records.filter((r) => r.subPath.startsWith('/img/'));
  expect(icons.every((r) => r.hasAuthorization && !/x_authorization/i.test(r.url))).toBe(true);
  expect(fake.records.some((r) => r.url.includes('elsewhere.png'))).toBe(false);
  expect(new Set(icons.map((r) => r.subPath)).size).toBe(icons.length);

  // ホバー: IVION と同じく印の右に題名だけの名札、カーソルは矢印のまま(機能設計 §20.2・§31.8)。
  const exit = await markerAt(app, 502);
  await app.page.mouse.move(exit.x, exit.y);
  await expect(app.page.locator('[data-testid="poi-label"][data-state="hover"]')).toHaveText('非常口');
  const label = (await app.page.locator('[data-testid="poi-label"][data-state="hover"]').boundingBox())!;
  expect(label.x).toBeGreaterThan(exit.x);
  expect(Math.abs(label.y + label.height / 2 - exit.y)).toBeLessThan(3);
  await expect(app.testId('view-canvas')).toHaveCSS('cursor', 'auto');

  // クリック: 右パネルの最上部に詳細。説明は HTML を除いた文で、スクリプトは動かない。
  await app.page.mouse.click(exit.x, exit.y);
  await expect(app.testId('poi-detail-title')).toHaveText('非常口');
  await expect(app.testId('poi-detail-type')).toHaveText('非常口');
  await expect(app.testId('poi-detail-group')).toHaveText('防災設備');
  await expect(app.testId('poi-detail-description')).toHaveText('北側の扉');
  // 選んだ印の名札はマウスを離しても残る。
  await app.page.mouse.move(5, 5);
  await expect(app.page.locator('[data-testid="poi-label"][data-poi-id="502"]')).toHaveAttribute('data-state', 'selected');
  expect(await app.page.evaluate(() => (globalThis as { __poiXss?: unknown }).__poiXss)).toBeUndefined();
  await app.shot('selected');

  // 印の無いところのクリックで選択を外す。
  const box = (await app.testId('view-canvas').boundingBox())!;
  await app.page.mouse.click(box.x + 5, box.y + box.height / 2);
  await expect(app.testId('poi-detail')).toHaveCount(0);

  // 印で選んで詳細の「視点を移す」を押すと、その POI が画面の中央へ来る。
  const ext = await markerAt(app, 501);
  await app.page.mouse.click(ext.x, ext.y);
  await expect(app.testId('poi-detail-title')).toHaveText('消火器 1F-01');
  await app.testId('poi-focus').click();
  await expect
    .poll(async () => {
      const m = (await markers(app!.page)).find((p) => p.id === 501);
      return m === undefined ? Number.POSITIVE_INFINITY : Math.hypot(m.x - box.width / 2, m.y - box.height / 2);
    })
    .toBeLessThan(2);
  await app.shot('focused');

  expect(await app.blocked()).toBe(0);
  expect(await app.findLeaks(fake.secrets())).toEqual([]);
});
