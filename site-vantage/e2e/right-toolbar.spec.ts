// 右パネルの右ツールバーの見本(機能試験 FT-1700〜FT-1704、test-functional/right-toolbar.yml。機能設計 §21)。
// アイコンで区画が開くこと、同じアイコンで閉じること、別のアイコンで切り替わること、再起動の後も開いていた区画が戻ることを見る。
import { expect, test } from '@playwright/test';
import { FakeIvion } from './fake-ivion/server.ts';
import { type AppHandle, AppHandle as Handle } from './support/app.ts';
import { JA_ENV, settingsOf, width } from './support/ft.ts';

let fake: FakeIvion | null = null;
let app: AppHandle | null = null;

test.beforeEach(async () => {
  fake = await FakeIvion.start();
});

test.afterEach(async () => {
  await app?.cleanup();
  app = null;
  await fake?.stop();
  fake = null;
});

const log = (id: string, o: unknown): void => console.log(`[${id}] ${JSON.stringify(o)}`);

async function start(caseId: string): Promise<AppHandle> {
  const h = new Handle({ caseId, extraEnv: { ...JA_ENV } });
  app = h;
  await h.launch();
  return h;
}

/** 右ツールバーのボタンと区切りを上から順に、ボタンは区画の ID で返す。 */
const toolbarOrder = (a: AppHandle): Promise<string[]> =>
  a.page.evaluate(() =>
    [...document.querySelectorAll('[data-testid=right-toolbar] [data-testid^="right-tool-"], [data-testid=right-toolbar] [data-testid=right-toolbar-divider]')].map((el) => {
      const id = el.getAttribute('data-testid')!;
      return id === 'right-toolbar-divider' ? '|' : id.replace('right-tool-', '');
    }),
  );

/** aria-pressed が true のボタンの区画の ID。 */
const pressed = (a: AppHandle): Promise<string[]> =>
  a.page.evaluate(() => [...document.querySelectorAll('[data-testid^="right-tool-"][aria-pressed="true"]')].map((el) => el.getAttribute('data-testid')!.replace('right-tool-', '')));

test('右ツールバーの見本 アイコンで開き、別のアイコンで替わり、同じアイコンで閉じる。並びと題とトップバー', async () => {
  const a = await start('right-toolbar-press');
  await a.loginWithMandate(fake!, fake!.F1, 'inst1');
  await a.openSite('Alpha 現場');
  await a.waitSettled();

  // 既定の区画は表示の設定。表示の設定のアイコンを押すと閉じる(FT-1700 の前提)。
  await expect(a.testId('right-section-settings')).toBeVisible();
  expect(await pressed(a)).toEqual(['settings']);
  await a.testId('right-tool-settings').click();
  await expect(a.testId('right-panel')).toHaveCount(0);
  await expect(a.testId('right-toolbar')).toBeVisible();
  await expect(a.testId('right-tool-volume')).toBeVisible();
  await a.shot('closed');

  // FT-1700: 閉じているときにアイコンを押すと開いてその区画が出る。
  await a.testId('right-tool-volume').click();
  await expect(a.testId('right-panel')).toHaveCount(1);
  await expect(a.testId('right-section-volume')).toBeVisible();
  await expect(a.testId('volume-panel')).toBeVisible();
  expect(await pressed(a)).toEqual(['volume']);

  // FT-1701: 別のアイコンで替わり、同じアイコンで閉じて右ツールバーが残る。
  await a.testId('right-tool-site').click();
  await expect(a.testId('right-section-site')).toBeVisible();
  await expect(a.testId('right-section-volume')).toBeHidden();
  await expect(a.testId('site-info')).toBeVisible();
  expect(await pressed(a)).toEqual(['site']);
  await a.shot('site');
  await a.testId('right-tool-site').click();
  await expect(a.testId('right-panel')).toHaveCount(0);
  await expect(a.testId('right-toolbar')).toBeVisible();
  expect(await pressed(a)).toEqual([]);

  // FT-1702: 並び・区切り・題。推論の部品が無いので AI のラベル付け・プレート・メッシュ化は出ない。トップバーに右パネルの開閉は無い。
  const order = await toolbarOrder(a);
  const titles = async (): Promise<Record<string, [string | null, string | null]>> => {
    const out: Record<string, [string | null, string | null]> = {};
    for (const id of order.filter((x) => x !== '|')) out[id] = [await a.testId(`right-tool-${id}`).getAttribute('title'), await a.testId(`right-tool-${id}`).getAttribute('aria-label')];
    return out;
  };
  const ja = await titles();
  await a.testId('language').click();
  await expect(a.testId('language')).toHaveText('English');
  const en = await titles();
  log('FT-1702', { order, ja, en });
  expect(order).toEqual(['site', 'poi', '|', 'measure', 'volume', '|', 'models', 'library', '|', 'bim', 'settings', 'cache']);
  expect(ja).toEqual({
    site: ['サイトの情報', 'サイトの情報'], poi: ['POI の詳細', 'POI の詳細'], measure: ['計測', '計測'], volume: ['体積の計測', '体積の計測'],
    models: ['3D モデル', '3D モデル'], library: ['ライブラリ', 'ライブラリ'], bim: ['部材の当てはめ', '部材の当てはめ'], settings: ['表示の設定', '表示の設定'], cache: ['キャッシュ', 'キャッシュ'],
  });
  expect(en['site']).toEqual(['Site information', 'Site information']);
  expect(en['settings']).toEqual(['Display settings', 'Display settings']);
  await expect(a.testId('toggle-right')).toHaveCount(0);
  // 下段(表示の設定・キャッシュ)は下端に寄る。
  const bottom = await a.page.evaluate(() => {
    const bar = document.querySelector('[data-testid=right-toolbar]')!.getBoundingClientRect();
    const cache = document.querySelector('[data-testid=right-tool-cache]')!.getBoundingClientRect();
    return Math.round(bar.bottom - cache.bottom);
  });
  expect(bottom).toBe(0);
});

test('右ツールバーの見本 開いていた区画と幅が再起動の後も戻り、閉じたままなら閉じて起動する', async () => {
  const a = await start('right-toolbar-memory');
  // FT-1703 の 1: ライブラリを開いて起動し直す。
  await a.openSection('library');
  const before = await width(a, 'right-panel');
  await a.close();
  await a.launch();
  await expect(a.testId('right-section-library')).toBeVisible();
  expect(await pressed(a)).toEqual(['library']);
  expect(await width(a, 'right-panel')).toBe(before);
  expect(settingsOf(a)!['panels']['right']['section']).toBe('library');
  await a.shot('library-restored');

  // FT-1703 の 2: 同じアイコンで閉じて起動し直すと閉じたまま。区画は覚えている。
  await a.testId('right-tool-library').click();
  await expect(a.testId('right-panel')).toHaveCount(0);
  await expect.poll(() => settingsOf(a)!['panels']['right']['open']).toBe(false);
  await a.close();
  await a.launch();
  await expect(a.testId('right-toolbar')).toBeVisible();
  await expect(a.testId('right-panel')).toHaveCount(0);
  expect(await pressed(a)).toEqual([]);
  expect(settingsOf(a)!['panels']['right']).toMatchObject({ open: false, section: 'library' });
});

test('右ツールバーの見本 POI を選ぶと、右パネルが閉じていても開いて POI の詳細の区画が出る', async () => {
  const a = await start('right-toolbar-poi');
  await a.loginWithMandate(fake!, fake!.F1, 'inst1');
  await a.openSite('Alpha 現場');
  await a.waitSettled();
  // POI を選んでいない間の POI の詳細の区画には案内が出る。
  await a.openSection('poi');
  await expect(a.testId('right-poi-none')).toBeVisible();
  await a.closeRightPanel();

  // FT-1704: 3D 表示の POI の印(非常口、ID 502)を押す。左パネルの POI の一覧は除いた(機能設計 §8.4.5)。
  let marker: { id: number; x: number; y: number } | undefined;
  await expect
    .poll(async () => {
      const all = await a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer?: { poiMarkers(): { id: number; x: number; y: number }[] | null } }).__siteVantageTestRenderer?.poiMarkers() ?? []);
      return (marker = all.find((m) => m.id === 502)) !== undefined;
    })
    .toBe(true);
  const box = (await a.testId('view-canvas').boundingBox())!;
  await a.page.mouse.click(box.x + marker!.x, box.y + marker!.y);
  await expect(a.testId('right-panel')).toHaveCount(1);
  await expect(a.testId('right-section-poi')).toBeVisible();
  await expect(a.testId('poi-detail')).toBeVisible();
  expect(await pressed(a)).toEqual(['poi']);
  await a.shot('poi');
});
