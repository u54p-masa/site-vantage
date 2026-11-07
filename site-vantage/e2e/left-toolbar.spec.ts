// 左パネルの左ツールバーの見本(機能試験 FT-1800〜FT-1804、test-functional/left-toolbar.yml。機能設計 §23)。
// アイコンで節が開くこと、同じアイコンで閉じること、別のアイコンで切り替わること、押せない節、再起動の後も開いていた節が戻ることを見る。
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

/** aria-pressed が true のボタンの節の ID。 */
const pressed = (a: AppHandle): Promise<string[]> =>
  a.page.evaluate(() => [...document.querySelectorAll('[data-testid^="left-tool-"][aria-pressed="true"]')].map((el) => el.getAttribute('data-testid')!.replace('left-tool-', '')));

test('左ツールバーの見本 押せない節、節の中身、アイコンで開き・替わり・閉じる、題とトップバー', async () => {
  const a = await start('left-toolbar-press');

  // FT-1802 の 1: インスタンスが無い間は接続先とサイトの節だけで、データセットは押せない。
  await expect(a.testId('left-section-site')).toBeVisible();
  await expect(a.testId('instance-add')).toBeVisible();
  await expect(a.testId('left-tool-dataset')).toBeDisabled();
  expect(await pressed(a)).toEqual(['site']);
  await a.shot('empty');

  // FT-1802 の 2: 足して選び、ログインの前。
  await a.addInstance(fake!.F1, 'inst1');
  await a.selectInstance('inst1');
  await expect(a.testId('login-start')).toBeVisible();
  await expect(a.testId('instance-row')).toBeVisible();
  await expect(a.testId('site-row')).toHaveCount(0);
  await expect(a.testId('left-tool-dataset')).toBeDisabled();
  await a.shot('login');

  // FT-1802 の 3: ログインの後。左パネルに POI の一覧は無い。
  await a.testId('login-start').click();
  await a.testId('login-waiting').waitFor();
  let opened: string[] = [];
  await expect.poll(async () => (opened = await a.takeOpenedUrls()).length).toBe(1);
  fake!.authorize(opened[0]!);
  await expect(a.testId('site-row').first()).toBeVisible();
  await expect(a.testId('instance-row')).toBeVisible();
  await expect(a.testId('login-start')).toHaveCount(0);
  await expect(a.testId('left-tool-dataset')).toBeEnabled();
  for (const id of ['poi-row', 'poi-head', 'poi-filter']) await expect(a.testId(id)).toHaveCount(0);
  await a.openSite('Alpha 現場');
  await a.waitSettled();

  // FT-1800 の前提: 接続先とサイトのアイコンで閉じる。
  await a.testId('left-tool-site').click();
  await expect(a.testId('left-panel')).toHaveCount(0);
  // FT-1800: 閉じていても左端に左ツールバーが出て、データセットのアイコンで開く。
  await expect(a.testId('left-toolbar')).toBeVisible();
  expect((await a.testId('left-toolbar').boundingBox())!.x).toBe(0);
  await a.shot('closed');
  await a.testId('left-tool-dataset').click();
  await expect(a.testId('left-panel')).toHaveCount(1);
  await expect(a.testId('left-section-dataset')).toBeVisible();
  await expect(a.testId('dataset-row').first()).toBeVisible();
  expect(await pressed(a)).toEqual(['dataset']);
  await a.shot('dataset');

  // FT-1801: 別のアイコンで替わり、同じアイコンで閉じて左ツールバーが残る。トップバーに左パネルの開閉は無い。
  await a.testId('left-tool-site').click();
  await expect(a.testId('left-section-site')).toBeVisible();
  await expect(a.testId('left-section-dataset')).toBeHidden();
  expect(await pressed(a)).toEqual(['site']);
  await a.testId('left-tool-site').click();
  await expect(a.testId('left-panel')).toHaveCount(0);
  await expect(a.testId('left-toolbar')).toBeVisible();
  expect(await pressed(a)).toEqual([]);
  await expect(a.testId('toggle-left')).toHaveCount(0);

  // FT-1803: 並びと題。言語を切り替えると替わる。
  const order = await a.page.evaluate(() => [...document.querySelectorAll('[data-testid=left-toolbar] [data-testid^="left-tool-"]')].map((el) => el.getAttribute('data-testid')!.replace('left-tool-', '')));
  const titles = async (): Promise<Record<string, [string | null, string | null]>> => {
    const out: Record<string, [string | null, string | null]> = {};
    for (const id of order) out[id] = [await a.testId(`left-tool-${id}`).getAttribute('title'), await a.testId(`left-tool-${id}`).getAttribute('aria-label')];
    return out;
  };
  const ja = await titles();
  await a.toggleLanguage();
  await expect.poll(() => a.languageLabel()).toBe('English');
  const en = await titles();
  log('FT-1803', { order, ja, en });
  // 2026-11-07 にキャッシュの節を右パネルから移したので 5 つ(src/shared/left-sections.ts の LEFT_SECTIONS)。
  expect(order).toEqual(['site', 'dataset', 'poi', 'project', 'cache']);
  expect(ja).toEqual({ site: ['接続先とサイト', '接続先とサイト'], dataset: ['データセット', 'データセット'], poi: ['POIタイプ', 'POIタイプ'], project: ['プロジェクト', 'プロジェクト'], cache: ['キャッシュ', 'キャッシュ'] });
  expect(en).toEqual({ site: ['Connections and sites', 'Connections and sites'], dataset: ['Datasets', 'Datasets'], poi: ['POI types', 'POI types'], project: ['Projects', 'Projects'], cache: ['Cache', 'Cache'] });
});

test('左ツールバーの見本 開いていた節と幅が再起動の後も戻り、閉じたままなら閉じて起動する', async () => {
  const a = await start('left-toolbar-memory');
  await a.loginWithMandate(fake!, fake!.F1, 'inst1');
  // FT-1804 の 1: データセットを開いて起動し直す。
  await a.openLeftSection('dataset');
  const before = await width(a, 'left-panel');
  await a.close();
  await a.launch();
  // インスタンスを選んでログインするまではデータセットが押せないので既定の節を出し、押せるようになると覚えた節に戻る(機能設計 §23.6)。
  await expect(a.testId('left-tool-dataset')).toBeDisabled();
  expect(await pressed(a)).toEqual(['site']);
  await a.shot('fallback');
  await a.selectInstance('inst1');
  await expect(a.testId('login-start').or(a.testId('left-section-dataset')).first()).toBeVisible();
  if (await a.testId('login-start').isVisible()) {
    await a.testId('login-start').click();
    let opened: string[] = [];
    await expect.poll(async () => (opened = await a.takeOpenedUrls()).length).toBe(1);
    fake!.authorize(opened[0]!);
  }
  await expect(a.testId('left-section-dataset')).toBeVisible();
  expect(await pressed(a)).toEqual(['dataset']);
  expect(await width(a, 'left-panel')).toBe(before);
  expect(settingsOf(a)!['panels']['left']['section']).toBe('dataset');
  await a.shot('dataset-restored');

  // FT-1804 の 2: 同じアイコンで閉じて起動し直すと閉じたまま。節は覚えている。
  await a.testId('left-tool-dataset').click();
  await expect(a.testId('left-panel')).toHaveCount(0);
  await expect.poll(() => settingsOf(a)!['panels']['left']['open']).toBe(false);
  await a.close();
  await a.launch();
  await expect(a.testId('left-toolbar')).toBeVisible();
  await expect(a.testId('left-panel')).toHaveCount(0);
  expect(await pressed(a)).toEqual([]);
  expect(settingsOf(a)!['panels']['left']).toMatchObject({ open: false, section: 'dataset' });
});
