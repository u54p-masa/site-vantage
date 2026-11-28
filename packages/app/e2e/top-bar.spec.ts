// トップバーの利用者名とユーザーメニューの見本(機能試験 FT-4000・FT-4001、test-functional/top-bar.yml。機能設計 §59)。
// 偽 IVION の /api/user の利用者を入れ替えて表示名の順(ja は姓 名・en は名 姓 → メール → ユーザー名)と略しを見る。メニューの並び、言語とテーマの選択で画面と設定が替わること、ログインしていない間だけのボタンも見る。
import { expect, test } from '@playwright/test';
import { FakeIvion } from './fake-ivion/server.ts';
import { type AppHandle, AppHandle as Handle } from './support/app.ts';
import { JA_ENV, settingsOf } from './support/ft.ts';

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

/** ログアウトして、同じインスタンスにもう一度ログインする(手順 G のやり直し)。 */
async function relogin(a: AppHandle): Promise<void> {
  await a.testId('user-menu').click();
  await a.testId('logout').click();
  await a.testId('login-start').click();
  await a.testId('login-waiting').waitFor();
  let opened: string[] = [];
  await expect.poll(async () => (opened = await a.takeOpenedUrls()).length).toBe(1);
  fake!.authorize(opened[0]!);
  await a.testId('site-list').waitFor();
}

const userName = (a: AppHandle) => a.testId('user-menu').locator('.user-name');

test('FT-4000 名前のボタンに利用者の情報から決めた名前が出て、言語で並びが替わり、メール・ユーザー名へ退き、長い名前は略して title に全文', async () => {
  fake!.setUser('iv', { username: 'umeda', first_name: '正', last_name: '梅田', email: 'umeda@example.jp' });
  const a = await start('top-bar-name');
  await a.loginWithMandate(fake!, fake!.F1, 'inst1');
  await expect(userName(a)).toHaveText('梅田 正');
  const r: Record<string, unknown> = { ja: await userName(a).innerText(), title: await a.testId('user-menu').getAttribute('title') };
  await a.testId('user-menu').click();
  r['identity'] = await a.testId('user-menu-identity').innerText();
  await a.page.keyboard.press('Escape');
  await expect(a.testId('user-menu-panel')).toHaveCount(0);
  await a.setLanguage('en');
  await expect(userName(a)).toHaveText('正 梅田');
  r['en'] = await userName(a).innerText();
  await a.setLanguage('ja');

  fake!.setUser('iv', { username: 'umeda', first_name: null, last_name: null, email: 'umeda@example.jp' });
  await relogin(a);
  await expect(userName(a)).toHaveText('umeda@example.jp');
  r['email'] = await userName(a).innerText();

  fake!.setUser('iv', { username: 'umeda', first_name: null, last_name: null, email: null });
  await relogin(a);
  await expect(userName(a)).toHaveText('umeda');
  r['username'] = await userName(a).innerText();

  const long = 'とても長い名前'.repeat(8) + 'おわり';
  fake!.setUser('iv', { username: 'umeda', first_name: long, last_name: null, email: null });
  await relogin(a);
  await expect(a.testId('user-menu')).toHaveAttribute('title', long);
  r['long'] = await userName(a).evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth, overflow: getComputedStyle(el).textOverflow }));
  r['longTitle'] = await a.testId('user-menu').getAttribute('title');
  await a.shot('long-name');
  log('FT-4000', r);
  expect(r['ja']).toBe('梅田 正');
  expect(r['title']).toBe('梅田 正');
  expect(r['identity']).toContain('梅田 正');
  expect(r['identity']).toContain('umeda@example.jp');
  expect(r['en']).toBe('正 梅田');
  expect(r['email']).toBe('umeda@example.jp');
  expect(r['username']).toBe('umeda');
  const l = r['long'] as { scroll: number; client: number; overflow: string };
  expect(l.scroll).toBeGreaterThan(l.client);
  expect(l.overflow).toBe('ellipsis');
  expect(r['longTitle']).toBe(long);
});

test('FT-4001 ユーザーメニューの並びと、言語・テーマの選択で画面と設定が替わる。言語・テーマのボタンはログインしていない間だけ', async () => {
  const a = await start('top-bar-menu');
  await a.addInstance(fake!.F1, 'inst1');
  await a.selectInstance('inst1');
  const before = { language: await a.testId('language').count(), theme: await a.testId('theme').count(), user: await a.testId('user-menu').count() };
  await a.testId('language').click();
  await expect(a.page.locator('html')).toHaveAttribute('lang', 'en');
  await a.testId('language').click();
  await expect(a.page.locator('html')).toHaveAttribute('lang', 'ja');
  await a.setTheme('light');

  await a.testId('login-start').click();
  await a.testId('login-waiting').waitFor();
  let opened: string[] = [];
  await expect.poll(async () => (opened = await a.takeOpenedUrls()).length).toBe(1);
  fake!.authorize(opened[0]!);
  await a.testId('site-list').waitFor();
  await expect(a.testId('user-menu')).toBeVisible();
  const after = { language: await a.testId('language').count(), theme: await a.testId('theme').count() };
  await a.testId('user-menu').click();
  const order = await a.testId('user-menu-panel').evaluate((el) => [...el.querySelectorAll('[data-testid]')].map((e) => e.getAttribute('data-testid')));
  await a.testId('user-menu-language').click();
  const jaChecked = await a.testId('user-menu-language-ja').getAttribute('aria-checked');
  await a.shot('menu-language');
  await a.testId('user-menu-language-en').click();
  await expect(a.page.locator('html')).toHaveAttribute('lang', 'en');
  // 選ぶと閉じる(機能設計 §59.4)。html の lang は setLanguage が DOM へ直に書き、パネルを消すのは次の変更検知なので、数える前に待つ(2026-11-08 の全件で 1 を数えた競り合い)。
  await expect(a.testId('user-menu-panel')).toHaveCount(0, { timeout: 5_000 });
  const closed = await a.testId('user-menu-panel').count();
  await expect.poll(() => settingsOf(a)?.['language']).toBe('en');
  await a.testId('user-menu').click();
  await a.testId('user-menu-theme').click();
  await a.testId('user-menu-theme-dark').click();
  await expect.poll(() => a.themeName()).toBe('dark');
  await expect.poll(() => settingsOf(a)?.['theme']).toBe('dark');
  await a.shot('after-dark');
  log('FT-4001', { before, after, order, jaChecked, closed });
  expect(before).toEqual({ language: 1, theme: 1, user: 0 });
  expect(after).toEqual({ language: 0, theme: 0 });
  expect(order).toEqual(['user-menu-identity', 'user-menu-divider', 'user-menu-language', 'user-menu-theme', 'user-menu-divider', 'logout']);
  expect(jaChecked).toBe('true');
  expect(closed).toBe(0);
});
