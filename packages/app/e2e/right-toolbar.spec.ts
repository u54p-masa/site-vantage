// 右パネルの右ツールバーの見本(機能試験 FT-1700〜FT-1706、test-functional/right-toolbar.yml。機能設計 §21)。
// アイコンで区画が開くこと、同じアイコンで閉じること、別のアイコンで切り替わること、再起動の後も開いていた区画が戻ることを見る。
import { expect, test } from '@playwright/test';
import { FakeIvion } from './fake-ivion/server.ts';
import { type AppHandle, AppHandle as Handle } from './support/app.ts';
import { closeDisplaySettings, openDisplayDetail, openQualityDetail } from './support/display.ts';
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

  // 既定の区画は POIツール(2026-11-07 に表示の区画を除いた。機能設計 §21.6)。そのアイコンを押すと閉じる(FT-1700 の前提)。
  await expect(a.testId('right-section-poi')).toBeVisible();
  expect(await pressed(a)).toEqual(['poi']);
  await a.testId('right-tool-poi').click();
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
  await a.testId('right-tool-measure').click();
  await expect(a.testId('right-section-measure')).toBeVisible();
  await expect(a.testId('right-section-volume')).toBeHidden();
  expect(await pressed(a)).toEqual(['measure']);
  await a.shot('measure');
  await a.testId('right-tool-measure').click();
  await expect(a.testId('right-panel')).toHaveCount(0);
  await expect(a.testId('right-toolbar')).toBeVisible();
  expect(await pressed(a)).toEqual([]);

  // FT-1702: 並び・区切り・題。推論の部品が無いのでプレート・メッシュ化は出ない(AI のラベル付けは入口を持つので出る)。トップバーに右パネルの開閉は無い。
  const order = await toolbarOrder(a);
  const titles = async (): Promise<Record<string, [string | null, string | null]>> => {
    const out: Record<string, [string | null, string | null]> = {};
    for (const id of order.filter((x) => x !== '|')) out[id] = [await a.testId(`right-tool-${id}`).getAttribute('title'), await a.testId(`right-tool-${id}`).getAttribute('aria-label')];
    return out;
  };
  const ja = await titles();
  await a.toggleLanguage();
  await expect.poll(() => a.languageLabel()).toBe('English');
  const en = await titles();
  log('FT-1702', { order, ja, en });
  // 表示(display)・断面(clip)は 2026-11-07 に中央パネルの帯へ移し、キャッシュ(cache)は左ツールバーへ移したので、上段の 4 つのまとまりだけで下段は無い(right-toolbar-layout.ts の RIGHT_TOOLBAR_GROUPS・RIGHT_TOOLBAR_BOTTOM)。
  expect(order).toEqual(['poi', '|', 'measure', 'volume', '|', 'models', 'library', 'hideVolume', '|', 'aiLabel', 'bim']);
  expect(ja).toEqual({
    poi: ['POIツール', 'POIツール'], measure: ['計測', '計測'], volume: ['体積の計測', '体積の計測'],
    models: ['3D モデル', '3D モデル'], library: ['ライブラリ', 'ライブラリ'], hideVolume: ['スペースクリア', 'スペースクリア'], aiLabel: ['AI のラベル付け', 'AI のラベル付け'], bim: ['部材の当てはめ', '部材の当てはめ'],
  });
  // サイトの情報の区画は左パネルのサイトの節のサブパネルへ移して除いた(機能設計 §57.4)。
  expect(en['site']).toBeUndefined();
  expect(en['poi']).toEqual(['POI tools', 'POI tools']);
  // 設定の区画は「POI を表示」を POIツールへ移して除いた(機能設計 §21.11)。
  expect(en['settings']).toBeUndefined();
  expect(en['hideVolume']).toEqual(['Clear Space', 'Clear Space']);
  for (const id of ['display', 'clip', 'cache']) expect(en[id], id).toBeUndefined();
  await expect(a.testId('toggle-right')).toHaveCount(0);
  // 下段は空なので描かない。
  await expect(a.page.locator('[data-testid=right-toolbar] .bottom')).toHaveCount(0);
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
  // 印は既定で出さない(機能設計 §33.6)。表示の木で全部入れる。
  await a.showAllPois();
  // POI の区画は POIツール(詳細設計 §26.6)。POI を選んでいない間は詳細を出さない。
  await a.openSection('poi');
  await expect(a.testId('poi-tools')).toBeVisible();
  await expect(a.testId('poi-detail')).toHaveCount(0);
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

/** 区画の中の testId(隠れた区画も DOM には在る)。 */
const idsIn = (a: AppHandle, section: string): Promise<string[]> =>
  a.page.evaluate((s) => [...document.querySelectorAll(`[data-testid=right-section-${s}] [data-testid]`)].map((el) => el.getAttribute('data-testid')!), section);

test('区画の振り分けの見本 推論の部品が無くても AI のラベル付けの区画から推論の部品の画面を開ける', async () => {
  const a = await start('right-split-ai');
  // FT-1705: 推論の部品が無い(節の状態は hidden)。アイコンは出て、区画には案内と入口だけが出る。
  await a.openSection('aiLabel');
  await expect(a.testId('ai-label-install-none')).toBeVisible();
  await expect(a.testId('inference-open')).toBeVisible();
  await expect(a.testId('ai-label-section')).toHaveCount(0);
  await a.shot('ai-label-none');
  await a.testId('inference-open').click();
  await expect(a.testId('inference-dialog')).toBeVisible();
  await a.shot('inference-dialog');
});

test('区画の振り分けの見本 初めの起動で POIツールの区画が出て、操作が機能ごとの区画と帯の設定に分かれている', async () => {
  const a = await start('right-split-sections');
  await a.loginWithMandate(fake!, fake!.F1, 'inst1');
  await a.openSite('Alpha 現場');
  await a.waitSettled();
  // FT-1706 の 1: 何も覚えていない作業フォルダでは既定の区画 POIツールが出る(2026-11-07 に表示の区画を除いた。機能設計 §21.6)。
  await expect(a.testId('right-section-poi')).toBeVisible();
  expect(await pressed(a)).toEqual(['poi']);
  await a.shot('poi');
  // FT-1706 の 2: 区画ごとの中身。表示・断面・キャッシュの区画は無い。
  for (const id of ['display', 'clip', 'cache', 'settings']) await expect(a.testId(`right-section-${id}`), id).toHaveCount(0);
  const panelIds = await a.page.evaluate(() => [...document.querySelectorAll('[data-testid=right-panel] [data-testid]')].map((el) => el.getAttribute('data-testid')!));
  const ids = { poi: await idsIn(a, 'poi'), bim: await idsIn(a, 'bim'), aiLabel: await idsIn(a, 'aiLabel') };
  log('FT-1706', { ...ids, panel: panelIds.length });
  for (const id of ['point-budget', 'point-size-mode', 'point-size', 'background-color', 'marker-occlusion', 'crop-toggle', 'floor-cut-toggle', 'show-pois']) expect(panelIds, id).not.toContain(id);
  expect(ids.poi).not.toContain('show-pois');
  expect(ids.bim).toEqual(expect.arrayContaining(['bim-wall-thickness', 'bim-slab-thickness', 'bim-objects-settings']));
  expect(ids.aiLabel).toContain('inference-open');
  // FT-1706 の 3: 点の上限・点の大きさ・背景色は 3D 表示の帯の「点群」の ▾ の表示設定にある(機能設計 §47.2)。
  await openQualityDetail(a.page);
  await expect(a.testId('point-budget')).toBeVisible();
  const detail = await openDisplayDetail(a.page);
  for (const id of ['point-size-mode', 'point-size']) await expect(detail.getByTestId(id), id).toBeVisible();
  await expect(a.testId('background-color')).toBeVisible();
  await a.shot('display-popover');
  await closeDisplaySettings(a.page);
  // クロップは帯の独立したボタン(機能設計 §9.14)。
  await expect(a.testId('view-crop')).toBeVisible();
  // FT-1706 の 4: 部材の当てはめの区画を開くと、その操作が見える。
  await a.openSection('bim');
  await expect(a.testId('bim-wall-thickness')).toBeVisible();
  await a.shot('bim');
});
