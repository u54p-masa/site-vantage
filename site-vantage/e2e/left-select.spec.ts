// 左パネルの選択と開く・情報のサブパネルの見本(機能試験 FT-3800〜FT-3805、test-functional/left-select.yml。機能設計 §57)。
// 行のクリックは選択だけで開かない・開くボタンとダブルクリックで開く・開いている行の目立つ見た目(両テーマのコントラスト)・サブパネルの内容を、サイトとインスタンスの両方で見る。サブパネルの開閉と、サイトの情報のキャッシュの行・行の 2 つの大きさのツールチップ(FT-3804・FT-3805)も見る。
import { type Locator, expect, test } from '@playwright/test';
import { FakeIvion } from './fake-ivion/server.ts';
import { type AppHandle, AppHandle as Handle } from './support/app.ts';
import { JA_ENV, parseColor } from './support/ft.ts';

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

/** WCAG の相対輝度のコントラスト比。 */
function contrast(a: [number, number, number], b: [number, number, number]): number {
  const lum = (c: [number, number, number]): number => {
    const [r, g, bl] = c.map((v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    }) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** 行の地の色・名前の文字の色と太さ・コントラスト比。 */
async function look(row: Locator, name: Locator): Promise<{ bg: string; fg: string; weight: string; ratio: number }> {
  const bg = await row.evaluate((el) => getComputedStyle(el).backgroundColor);
  const { fg, weight } = await name.evaluate((el) => ({ fg: getComputedStyle(el).color, weight: getComputedStyle(el).fontWeight }));
  return { bg, fg, weight, ratio: Math.round(contrast(parseColor(bg), parseColor(fg)) * 100) / 100 };
}

const ALPHA = 'Alpha 現場';
const BETA = 'Beta 倉庫';

test('FT-3800〜FT-3802 サイトの行のクリックは選択だけ、開くボタンとダブルクリックで開き、開いている行は目立つ見た目でサブパネルに選んだサイトの情報が出る', async () => {
  const a = await start('left-select-site');
  await a.loginWithMandate(fake!, fake!.F1, 'inst1');
  await a.testId('site-row').first().waitFor();
  await expect(a.testId('site-info-none')).toBeVisible();

  // FT-3800: 行のクリックは選択だけ。点群を読まず、サブパネルは名前・説明・ID と案内。
  await a.pickSite(ALPHA);
  const alpha = a.siteItem(ALPHA);
  const beta = a.siteItem(BETA);
  await expect(alpha).toHaveClass(/selected/);
  await expect(alpha).not.toHaveAttribute('data-state', 'open');
  await expect(a.testId('site-info-name')).toHaveText(ALPHA);
  await expect(a.testId('site-info-id')).toHaveText('101');
  await expect(a.testId('site-info-note')).toBeVisible();
  await expect(a.testId('site-info-datasets')).toHaveCount(0);
  await a.page.waitForTimeout(1500);
  const notOpened = { guide: await a.testId('view-guide').count(), datasets: await a.testId('dataset-row').count(), drawn: await a.testId('view-drawn').count() };
  log('FT-3800', notOpened);
  expect(notOpened).toEqual({ guide: 1, datasets: 0, drawn: 0 });
  expect(await a.siteItem(ALPHA).getByTestId('site-open').getAttribute('title')).toBe('サイトを開く');
  await a.shot('site-picked');

  // FT-3801: 開くボタンで開き、開いている行は選択と別の目立つ見た目と太字。サブパネルにデータセット・総点数・範囲が出る。
  await alpha.getByTestId('site-open').click();
  await a.waitSettled();
  await expect(alpha).toHaveAttribute('data-state', 'open');
  await expect(a.testId('site-info-datasets')).toHaveText('表示 2 / 全 5');
  await expect(a.testId('site-info-points')).toHaveText('18,000');
  await expect(a.testId('site-info-extent')).toContainText('56.0');
  await expect(a.testId('site-info-note')).toHaveCount(0);
  const lightOpen = await look(alpha, alpha.getByTestId('site-row'));
  await a.shot('site-open');

  // FT-3802: 別の行を選んでも開いている行の見た目は残り、サブパネルは選んだ行。ダブルクリックで開く。
  await a.pickSite(BETA);
  await expect(beta).toHaveClass(/selected/);
  await expect(alpha).toHaveAttribute('data-state', 'open');
  await expect(a.testId('site-info-name')).toHaveText(BETA);
  await expect(a.testId('site-info-note')).toBeVisible();
  const lightPicked = await look(beta, beta.getByTestId('site-row'));
  expect(await a.drawnPoints()).toBeGreaterThan(0);
  await a.shot('site-open-other-picked');
  await a.testId('theme').click();
  const darkOpen = await look(alpha, alpha.getByTestId('site-row'));
  const darkPicked = await look(beta, beta.getByTestId('site-row'));
  await a.shot('site-open-other-picked-dark');
  await a.testId('theme').click();
  await beta.getByTestId('site-row').dblclick();
  await expect(beta).toHaveAttribute('data-state', 'open');
  await expect(alpha).not.toHaveAttribute('data-state', 'open');
  await a.waitSettled();
  await expect(a.testId('site-info-name')).toHaveText(BETA);
  await expect(a.testId('site-info-datasets')).toBeVisible();
  log('FT-3801', { lightOpen, lightPicked, darkOpen, darkPicked });
  for (const o of [lightOpen, darkOpen]) {
    expect(Number(o.weight)).toBeGreaterThanOrEqual(700);
    expect(o.ratio).toBeGreaterThanOrEqual(4.5);
  }
  expect(lightOpen.bg).not.toBe(lightPicked.bg);
  expect(darkOpen.bg).not.toBe(darkPicked.bg);
  expect(Number(lightPicked.weight)).toBeLessThan(700);
  // 右ツールバーにサイトの情報の区画は無い。
  await expect(a.testId('right-tool-site')).toHaveCount(0);
  expect(await a.blocked()).toBe(0);
});

test('FT-3803 インスタンスの行のクリックは選択だけ、開くボタンとダブルクリックで接続し、接続している行は目立つ見た目でサブパネルに選んだインスタンスの情報が出る', async () => {
  const a = await start('left-select-instance');
  await a.loginWithMandate(fake!, fake!.F1, 'inst1');
  await a.addInstance(fake!.F2, 'inst2');
  const row = (name: string): Locator => a.testId('instance-row').filter({ hasText: name });
  await expect(row('inst1')).toHaveAttribute('data-state', 'open');
  await expect(a.testId('instance-info-name')).toHaveText('inst1');
  await expect(a.testId('instance-info-connection')).toHaveText('接続中');
  await expect(a.testId('instance-info-auth')).toHaveText('ログイン済み');

  // 行のクリックは選択だけ。inst1 のサイトの一覧とログインの状態はそのまま。
  await a.pickInstance('inst2');
  await expect(row('inst2')).toHaveClass(/selected/);
  await expect(row('inst1')).toHaveAttribute('data-state', 'open');
  await expect(a.testId('instance-info-name')).toHaveText('inst2');
  await expect(a.testId('instance-info-url')).toHaveText(fake!.F2);
  await expect(a.testId('instance-info-connection')).toHaveText('接続していません');
  await expect(a.testId('instance-info-auth')).toHaveText('未ログイン');
  await a.page.waitForTimeout(1000);
  const kept = { sites: await a.testId('site-row').count(), login: await a.testId('login-start').count() };
  log('FT-3803 picked', kept);
  expect(kept.sites).toBeGreaterThan(0);
  expect(kept.login).toBe(0);
  expect(await row('inst2').getByTestId('instance-open').getAttribute('title')).toBe('インスタンスへ接続');
  const open = await look(row('inst1'), row('inst1').locator('.name'));
  const picked = await look(row('inst2'), row('inst2').locator('.name'));
  log('FT-3803 look', { open, picked });
  expect(Number(open.weight)).toBeGreaterThanOrEqual(700);
  expect(open.ratio).toBeGreaterThanOrEqual(4.5);
  expect(open.bg).not.toBe(picked.bg);
  await a.shot('instance-picked');

  // 開くボタンで接続する(未ログインなのでログインの節が出る)。
  await row('inst2').getByTestId('instance-open').click();
  await expect(row('inst2')).toHaveAttribute('data-state', 'open');
  await expect(row('inst1')).not.toHaveAttribute('data-state', 'open');
  await expect(a.testId('login-start')).toBeVisible();
  await expect(a.testId('instance-info-connection')).toHaveText('接続中');
  await a.shot('instance-open');

  // ダブルクリックでも接続する。
  await row('inst1').locator('button.pick').dblclick();
  await expect(row('inst1')).toHaveAttribute('data-state', 'open');
  await expect(a.testId('site-row').first()).toBeVisible();
  await expect(a.testId('instance-info-name')).toHaveText('inst1');
  expect(await a.blocked()).toBe(0);
});

test('FT-3804 インスタンスの情報とサイトの情報は見出しで畳め、左パネルの節を切り替えても畳んだ状態が残る', async () => {
  const a = await start('left-select-collapse');
  await a.loginWithMandate(fake!, fake!.F1, 'inst1');
  await a.testId('site-row').first().waitFor();
  const siteToggle = a.testId('site-info-toggle');
  const instToggle = a.testId('instance-info-toggle');
  await expect(siteToggle).toHaveAttribute('aria-expanded', 'true');
  await expect(instToggle).toHaveAttribute('aria-expanded', 'true');
  await a.openSite(ALPHA);
  await a.waitSettled();
  await expect(a.testId('site-info-name')).toHaveText(ALPHA);

  // 畳むと見出しだけが残る。インスタンスの情報は開いたまま。
  await siteToggle.click();
  await expect(siteToggle).toHaveAttribute('aria-expanded', 'false');
  await expect(a.testId('site-info-name')).toHaveCount(0);
  await expect(a.testId('instance-info-name')).toHaveCount(1);
  const heights = await a.page.locator('sv-site-info').evaluate((el) => ({ host: el.getBoundingClientRect().height, head: el.querySelector('.panel-head')!.getBoundingClientRect().height }));
  log('FT-3804', heights);
  expect(Math.abs(heights.host - heights.head)).toBeLessThanOrEqual(2);
  await a.shot('site-info-collapsed');

  // 節を切り替えて戻っても畳んだまま。
  await a.openLeftSection('dataset');
  await a.openLeftSection('site');
  await expect(siteToggle).toHaveAttribute('aria-expanded', 'false');
  await expect(a.testId('site-info-name')).toHaveCount(0);

  // もう一度押すと開く。インスタンスの情報も同じく畳める。
  await siteToggle.click();
  await expect(siteToggle).toHaveAttribute('aria-expanded', 'true');
  await expect(a.testId('site-info-name')).toHaveText(ALPHA);
  await instToggle.click();
  await expect(instToggle).toHaveAttribute('aria-expanded', 'false');
  await expect(a.testId('instance-info-name')).toHaveCount(0);
  await instToggle.click();
  await expect(a.testId('instance-info-name')).toHaveCount(1);
});

test('FT-3805 サイトの情報にキャッシュの状況が出て、行の 2 つの大きさをツールチップで見分けられる', async () => {
  test.setTimeout(4 * 60_000);
  const a = await start('left-select-cache');
  await a.loginWithMandate(fake!, fake!.F1, 'inst1');
  await a.testId('site-row').first().waitFor();

  // ダウンロードしていないサイト。
  await a.pickSite(BETA);
  await expect(a.testId('site-info-download')).toHaveText('ダウンロードしていません');
  await expect(a.testId('site-info-cache')).toHaveCount(1);
  await expect(a.testId('site-info-downloadSize')).toHaveCount(0);

  // 行のメニューからダウンロードして完了まで待つ。
  const item = a.siteItem(BETA);
  await item.click({ button: 'right' });
  await item.getByTestId('site-download-download').click();
  const badge = item.getByTestId('site-download');
  await expect(badge).toHaveAttribute('data-state', 'done', { timeout: 180_000 });
  await expect(a.testId('site-info-download')).toHaveText('完了');
  const label = (await badge.innerText()).replace('✓', '').trim();
  await expect(a.testId('site-info-downloadSize')).toHaveText(label);
  await expect(a.testId('site-info-cache')).toHaveText(/すべてダウンロード|うちダウンロード/);
  const sizeTitle = await item.getByTestId('site-cache-size').getAttribute('title');
  const badgeTitle = await badge.getAttribute('title');
  log('FT-3805', { label, cache: await a.testId('site-info-cache').innerText(), sizeTitle, badgeTitle, checkedAt: await a.testId('site-info-checkedAt').innerText() });
  expect(badgeTitle?.split('\n')[0]).toMatch(/^ダウンロード /);
  expect(sizeTitle).toMatch(/^キャッシュ全体 /);
  await a.shot('site-info-cache');
});
