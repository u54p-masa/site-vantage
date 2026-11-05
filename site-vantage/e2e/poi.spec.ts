// POI の表示の見本(詳細設計 §9、機能設計 §8)。偽 IVION の Alpha 現場の POI で、表示・ホバー・クリック・一覧から移動・表示の切り替えを流す。
// ケース全部の実装と結果の記録は試験実行者の担当。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Page, expect, test } from '@playwright/test';
import { FakeIvion } from './fake-ivion/server.ts';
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

test('POI(見本) 印・ホバー・クリック・一覧から視点の移動', async () => {
  app = await launchApp({ caseId: 'poi-sample' });
  await useJapanese(app);
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  await app.openSite('Alpha 現場');
  await app.waitSettled();

  // 一覧: 4 件、タイトルの昇順。タイトルの無い POI は「(タイトルなし)」、ja が無ければ de の値。
  await expect(app.testId('poi-head')).toHaveText('POI(4)');
  await expect(app.testId('poi-row-title')).toHaveCount(4);
  expect((await app.testId('poi-row-title').allInnerTexts()).sort()).toEqual(['(タイトルなし)', 'Treppe Nord', '消火器 1F-01', '非常口'].sort());

  // 3D の印: 視点が決まった後に 4 件。
  await expect.poll(async () => (await markers(app!.page)).length).toBe(4);

  // アイコンはインスタンスから X-Authorization で取り、x_authorization を送らない。別オリジンの参照は取りに行かない。
  // POI 502 の自分のアイコンと 3 つの種別のアイコン。
  await expect.poll(() => fake.records.filter((r) => r.subPath.startsWith('/img/') && r.status === 200).length).toBe(4);
  const icons = fake.records.filter((r) => r.subPath.startsWith('/img/'));
  expect(icons.every((r) => r.hasAuthorization && !/x_authorization/i.test(r.url))).toBe(true);
  expect(fake.records.some((r) => r.url.includes('elsewhere.png'))).toBe(false);
  expect(new Set(icons.map((r) => r.subPath)).size).toBe(icons.length);

  // ホバー: 吹き出しにタイトルと種別名、カーソルは矢印のまま(機能設計 §20.2)。
  const exit = await markerAt(app, 502);
  await app.page.mouse.move(exit.x, exit.y);
  await expect(app.testId('poi-tooltip')).toHaveText(/非常口\s*非常口/);
  await expect(app.testId('view-canvas')).toHaveCSS('cursor', 'auto');

  // クリック: 右パネルの最上部に詳細。説明は HTML を除いた文で、スクリプトは動かない。
  await app.page.mouse.click(exit.x, exit.y);
  await expect(app.testId('poi-detail-title')).toHaveText('非常口');
  await expect(app.testId('poi-detail-type')).toHaveText('非常口');
  await expect(app.testId('poi-detail-group')).toHaveText('防災設備');
  await expect(app.testId('poi-detail-description')).toHaveText('北側の扉');
  expect(await app.page.evaluate(() => (globalThis as { __poiXss?: unknown }).__poiXss)).toBeUndefined();
  await expect(app.testId('poi-row').filter({ hasText: '非常口' })).toHaveClass(/selected/);
  await app.shot('selected');

  // 印の無いところのクリックで選択を外す。
  const box = (await app.testId('view-canvas').boundingBox())!;
  await app.page.mouse.click(box.x + 5, box.y + box.height / 2);
  await expect(app.testId('poi-detail')).toHaveCount(0);

  // 一覧から選ぶと、その POI が画面の中央へ来る。
  await app.testId('poi-row').filter({ hasText: '消火器 1F-01' }).click();
  await expect(app.testId('poi-detail-title')).toHaveText('消火器 1F-01');
  await expect
    .poll(async () => {
      const m = (await markers(app!.page)).find((p) => p.id === 501);
      return m === undefined ? Number.POSITIVE_INFINITY : Math.hypot(m.x - box.width / 2, m.y - box.height / 2);
    })
    .toBeLessThan(2);
  await app.shot('focused');

  // 絞り込みは一覧だけに効き、3D の印は減らさない。
  await app.testId('poi-filter').fill('消火');
  await expect(app.testId('poi-head')).toHaveText('POI(1 / 4)');
  expect(await markers(app.page)).toHaveLength(4);

  expect(await app.blocked()).toBe(0);
  expect(await app.findLeaks(fake.secrets())).toEqual([]);
});

test('POI(見本) 表示を切ると読み込まず印と一覧を消し、入れ直すと読み直す。設定を保存する', async () => {
  app = await launchApp({ caseId: 'poi-toggle' });
  await useJapanese(app);
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  await app.openSite('Alpha 現場');
  await expect.poll(async () => (await markers(app!.page)).length).toBe(4);
  const lists = (): number => fake.records.filter((r) => r.subPath === '/api/site/101/pois').length;
  const before = lists();

  // 「POI を表示」は設定の区画に在る(機能設計 §21.11)。
  await app.openSection('settings');
  await app.testId('show-pois').uncheck();
  await expect(app.testId('pois-status')).toContainText('POI を表示していません');
  await expect(app.testId('poi-row')).toHaveCount(0);
  await expect.poll(async () => (await markers(app!.page)).length).toBe(0);
  // 点群の表示は続く。
  expect(await app.drawnPoints()).toBeGreaterThan(0);
  expect(lists()).toBe(before);

  // 次の起動へ残す(settings.json)。
  await expect.poll(() => (JSON.parse(readFileSync(join(app!.userData, 'settings.json'), 'utf8')) as { showPois?: unknown }).showPois).toBe(false);

  // 開き直しても読み込まない。
  await app.openSite('Beta 倉庫');
  await app.openSite('Alpha 現場');
  await app.waitSettled();
  await expect(app.testId('pois-status')).toContainText('POI を表示していません');
  expect(lists()).toBe(before);

  await app.testId('show-pois').check();
  await expect(app.testId('poi-row')).toHaveCount(4);
  await expect.poll(async () => (await markers(app!.page)).length).toBe(4);
  expect(lists()).toBe(before + 1);
});
