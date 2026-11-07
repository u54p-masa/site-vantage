// 機能試験 FT-1〜FT-16・FT-4200(test-functional/shell.yml)。FT-5 は mmview2 の比較(手順 M)なので別に扱う。
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { FakeIvion } from './fake-ivion/server.ts';
import { type AppHandle, type LaunchOptions, AppHandle as Handle } from './support/app.ts';
import { B, CJK, JA_ENV, N, dragSplitter, loginExisting, near, parseColor, pixelAt, rootVars, setContentSize, settingsOf, width } from './support/ft.ts';
import { BLUE } from './support/pixels.ts';
import { closeDisplaySettings, openDisplayDetail, openQualityDetail } from './support/display.ts';
import { rmSync } from 'node:fs';

let fake: FakeIvion | null = null;
const apps: AppHandle[] = [];

async function start(o: LaunchOptions & { prepare?: (userData: string) => void }): Promise<AppHandle> {
  const h = new Handle({ ...o, extraEnv: { ...JA_ENV, ...o.extraEnv } });
  rmSync(h.workDir, { recursive: true, force: true });
  if (o.prepare !== undefined) {
    mkdirSync(h.userData, { recursive: true });
    o.prepare(h.userData);
  }
  await h.launch();
  apps.push(h);
  return h;
}

test.afterEach(async () => {
  for (const a of apps.splice(0)) await a.cleanup();
  await fake?.stop();
  fake = null;
});

const log = (id: string, o: unknown): void => console.log(`[${id}] ${JSON.stringify(o)}`);

test('FT-1 初回の起動でトップバーと 3 パネルが並び、未選択の案内が出る', async () => {
  const app = await start({ caseId: 'FT-1' });
  const r = await app.page.evaluate(() => {
    const q = (s: string): DOMRect | null => document.querySelector(s)?.getBoundingClientRect() ?? null;
    const bar = document.querySelector('sv-top-bar')!;
    const cs = getComputedStyle(bar);
    const canvas = document.querySelector('[data-testid=view-canvas]')!;
    return {
      bar: q('sv-top-bar'), barH: cs.height, barBg: cs.backgroundColor, barFont: cs.fontSize,
      surface: getComputedStyle(document.documentElement).getPropertyValue('--surface').trim(),
      lt: q('[data-testid=left-toolbar]'), left: q('[data-testid=left-panel]'), ls: q('[data-testid=left-splitter]'), center: canvas.parentElement!.getBoundingClientRect(),
      rs: q('[data-testid=right-splitter]'), right: q('[data-testid=right-panel]'), href: location.href,
    };
  });
  const win = await app.app.evaluate(({ BrowserWindow }) => ({ min: BrowserWindow.getAllWindows()[0]!.getMinimumSize(), n: BrowserWindow.getAllWindows().length }));
  log('FT-1', { ...r, win });
  expect.soft(r.bar!.top).toBe(0);
  expect.soft(r.barH).toBe('26px');
  expect.soft(parseColor(r.barBg)).toEqual(parseColor(r.surface));
  expect.soft(r.barFont).toBe('12px');
  // 左端に左ツールバー(機能設計 §23.2)。
  expect.soft(r.lt!.x).toBe(0);
  expect.soft(r.lt!.width).toBe(40);
  const xs = [r.lt!.x, r.left!.x, r.ls!.x, r.center.x, r.rs!.x, r.right!.x];
  expect.soft([...xs].sort((a, b) => a - b)).toEqual(xs);
  expect.soft(r.left!.top).toBeGreaterThanOrEqual(r.bar!.bottom - 0.5);
  expect.soft(r.ls!.width).toBe(5);
  expect.soft(r.rs!.width).toBe(5);
  expect.soft(r.left!.width).toBe(280);
  expect.soft(r.right!.width).toBe(360);
  expect.soft(win.min).toEqual([960, 640]);
  expect.soft(win.n).toBe(1);
  expect.soft(r.href.startsWith('app://site-vantage/')).toBe(true);
  await expect.soft(app.testId('top-title')).toHaveText('SiteVantage');
  await expect.soft(app.testId('user-menu')).toHaveCount(0);
  await expect.soft(app.testId('view-guide')).toBeVisible();
  // サイトの情報は左パネルのサイトの節の下部のサブパネル(機能設計 §57.4)。インスタンスが無い間はサブパネルを置かず、右ツールバーにサイトの情報の区画は無い。
  await expect.soft(app.testId('site-info')).toHaveCount(0);
  await expect.soft(app.testId('instance-info')).toHaveCount(0);
  await expect.soft(app.testId('right-tool-site')).toHaveCount(0);
  await app.shot('initial');
});

test('FT-2 トップバーの要素の順とタイトル', async () => {
  fake = await FakeIvion.start();
  const app = await start({ caseId: 'FT-2' });
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  const order = await app.page.evaluate(() => ['.app-icon', '[data-testid=top-title]', '[data-testid=user-menu]'].map((s) => document.querySelector(s)?.getBoundingClientRect().left ?? null));
  log('FT-2', { order });
  expect.soft(order.every((v) => v !== null)).toBe(true);
  expect.soft([...order].sort((a, b) => a! - b!)).toEqual(order);
  // 左右のパネルの開閉はトップバーに置かない(機能設計 §21.5・§23.7)。
  await expect.soft(app.testId('toggle-right')).toHaveCount(0);
  await expect.soft(app.testId('toggle-left')).toHaveCount(0);
  // ログイン済みの間は言語とテーマをユーザーメニューで選ぶので、トップバーのボタンは出さない(機能設計 §59.5)。
  await expect.soft(app.testId('language')).toHaveCount(0);
  await expect.soft(app.testId('theme')).toHaveCount(0);
  await expect.soft.poll(() => app.languageLabel()).toBe('日本語');
  // ポインタをアイコンに置いてから読む(行のホバーで出る「⋮」が読みの前後で替わらないように)。
  await app.page.locator('.app-icon').hover({ force: true });
  const before = await app.page.evaluate(() => document.body.innerText);
  await app.page.locator('.app-icon').click({ force: true });
  expect.soft(await app.page.evaluate(() => document.body.innerText)).toBe(before);
  await expect.soft(app.testId('top-title')).toHaveText('SiteVantage — inst1');
  await app.openSite('Alpha 現場');
  await expect.soft(app.testId('top-title')).toHaveText('SiteVantage — inst1 / Alpha 現場');
  const diff = await app.page.evaluate(() => {
    const el = document.querySelector('[data-testid=top-title]')!;
    const range = document.createRange();
    range.selectNodeContents(el);
    const r = range.getBoundingClientRect();
    return Math.abs(r.left + r.width / 2 - window.innerWidth / 2);
  });
  log('FT-2', { centerDiff: diff });
  expect.soft(diff).toBeLessThanOrEqual(80);
  await app.shot('title');
});

test('FT-4200 起動直後のロゴが案内の上に出て、サイトを開くと消える', async () => {
  fake = await FakeIvion.start();
  const app = await start({ caseId: 'FT-4200' });
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  await expect(app.testId('app-logo')).toBeVisible();
  const r = await app.page.evaluate(async () => {
    await document.fonts.ready;
    const q = (s: string): DOMRect => document.querySelector(s)!.getBoundingClientRect();
    const face = [...document.fonts].find((f) => f.family.replace(/["']/g, '') === 'SV Logo Anton');
    return {
      n: document.querySelectorAll('[data-testid=app-logo]').length,
      logo: q('[data-testid=app-logo]'), guide: q('[data-testid=view-guide]'),
      pane: document.querySelector('[data-testid=view-canvas]')!.parentElement!.getBoundingClientRect(),
      font: face?.status ?? null,
    };
  });
  log('FT-4200', { n: r.n, logoW: r.logo.width, paneW: r.pane.width, logoBottom: r.logo.bottom, guideTop: r.guide.top, font: r.font });
  expect.soft(r.n).toBe(1);
  expect.soft(r.logo.width / r.pane.width).toBeGreaterThanOrEqual(0.4);
  expect.soft(r.logo.width / r.pane.width).toBeLessThanOrEqual(0.6);
  expect.soft(r.logo.width).toBeLessThanOrEqual(520);
  expect.soft(r.logo.bottom).toBeLessThan(r.guide.top);
  expect.soft(r.font).toBe('loaded');
  mkdirSync(app.shotDir, { recursive: true });
  await app.testId('app-logo').screenshot({ path: join(app.shotDir, 'logo.png') });
  await app.shot('splash');
  await app.openSite('Alpha 現場');
  await expect.soft(app.testId('app-logo')).toHaveCount(0);
  await expect.soft(app.testId('view-guide')).toHaveCount(0);
});

test('FT-3 ユーザー名のメニュー', async () => {
  fake = await FakeIvion.start();
  const app = await start({ caseId: 'FT-3' });
  await app.addInstance(fake.F1, 'inst1');
  await app.selectInstance('inst1');
  await expect.soft(app.testId('user-menu')).toHaveCount(0);
  await app.testId('login-start').click();
  let opened: string[] = [];
  await expect.poll(async () => (opened = await app.takeOpenedUrls()).length).toBe(1);
  fake.authorize(opened[0]!);
  await app.testId('site-list').waitFor();
  await expect.soft(app.testId('user-menu')).toContainText('user01');
  await app.testId('user-menu').click();
  await expect.soft(app.testId('logout')).toBeVisible();
  await app.page.mouse.click(800, 500);
  await expect.soft(app.testId('logout')).toHaveCount(0);
  await app.testId('user-menu').click();
  await expect.soft(app.testId('logout')).toBeVisible();
  await app.page.keyboard.press('Escape');
  await expect.soft(app.testId('logout')).toHaveCount(0);
  // 表示名は /api/user から決める(機能設計 §59.3)。F2 の利用者を user02 にして、手順 T の後に F2 の名前へ替わることを見る。
  fake.setUser('other', { username: 'user02', first_name: null, last_name: null, email: null });
  await app.injectTokens(fake.F2, 'inst2', fake.issueTokens('other'));
  await expect.soft(app.testId('user-menu')).toContainText('user02');
  log('FT-3', { menu: await app.testId('user-menu').innerText() });
});

test('FT-4 メイン画面が ui/main-window.png と一致する(ライト・ダーク)', async () => {
  fake = await FakeIvion.start();
  const app = await start({ caseId: 'FT-4' });
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  await app.openSite('Alpha 現場');
  await app.waitSettled();
  const names = ['--app-bg', '--surface', '--panel-bg', '--app-fg'];
  const first = await rootVars(app, names);
  await app.shot(first.dark ? 'dark-1' : 'light-1');
  // 2026-11-08: 点の上限・大きさ(point-budget・point-size)は帯の ▾(view-kind-cloud-settings)で開くポップオーバーへ、データセットの一覧は左ツールバーの別の節へ移ったので、
  // 開いた直後に見える帯の点群のトグルと ▾・左ツールバーのデータセットの節のボタンを見る。
  const layout = async (): Promise<Record<string, number | null>> =>
    app.page.evaluate(() => Object.fromEntries(['top-title', 'user-menu', 'left-toolbar', 'right-toolbar', 'left-tool-site', 'left-tool-dataset', 'instance-add', 'instance-row', 'site-filter', 'site-row', 'view-canvas', 'view-kind-cloud', 'view-kind-cloud-settings', 'view-fit', 'view-drawn', 'site-info', 'left-splitter', 'right-splitter'].map((id) => {
      const r = document.querySelector(`[data-testid=${id}]`)?.getBoundingClientRect();
      return [id, r === undefined ? null : Math.round(r.left) * 10000 + Math.round(r.top)];
    })));
  const l1 = await layout();
  await app.toggleTheme();
  const second = await rootVars(app, names);
  await app.page.waitForTimeout(500);
  await app.shot(second.dark ? 'dark-2' : 'light-2');
  const l2 = await layout();
  log('FT-4', { first, second, l1, same: JSON.stringify(l1) === JSON.stringify(l2) });
  expect.soft(Object.values(l1).every((v) => v !== null)).toBe(true);
  expect.soft(l2).toEqual(l1);
  expect.soft(first.dark).not.toBe(second.dark);
  const tokens = readFileSync(join(app.workDir, '../../../ng-apps/projects/lib/styles/_tokens.scss'), 'utf8');
  const block = (sel: RegExp): Record<string, string> => {
    const m = sel.exec(tokens)!;
    const body = tokens.slice(m.index, tokens.indexOf('\n}', m.index));
    return Object.fromEntries(names.map((n) => [n, new RegExp(`${n}:\\s*([^;]+);`).exec(body)![1]!.trim()]));
  };
  const light = block(/^:root \{/m);
  const dark = block(/^:root\.dark \{/m);
  for (const s of [first, second]) {
    const want = s.dark ? dark : light;
    for (const n of names) expect.soft(parseColor(s.vars[n]!), `${s.dark ? 'dark' : 'light'} ${n}`).toEqual(parseColor(want[n]!));
  }
});

test('FT-6 左右のパネルの開閉で畳まれ、開くと前の幅に戻り、3D が歪まない', async () => {
  fake = await FakeIvion.start();
  const app = await start({ caseId: 'FT-6' });
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  await app.openSite('Beta 倉庫');
  await app.waitSettled();
  await dragSplitter(app, 'left-splitter', 20);
  await expect.soft.poll(() => width(app, 'left-panel')).toBe(300);
  await app.page.waitForTimeout(500);
  const read = async () => {
    const c = await app.testId('view-canvas').evaluate((el) => {
      const cv = el as HTMLCanvasElement;
      return { cw: cv.clientWidth, ch: cv.clientHeight, w: cv.width, h: cv.height, center: cv.parentElement!.getBoundingClientRect().width };
    });
    const b = await B(app, BLUE);
    return { ...c, b, lp: await app.testId('left-panel').count(), ls: await app.testId('left-splitter').count(), rp: await app.testId('right-panel').count(), rs: await app.testId('right-splitter').count() };
  };
  const s0 = await read();
  await app.closeLeftPanel();
  await app.page.waitForTimeout(1000);
  const s1 = await read();
  await app.closeRightPanel();
  await app.page.waitForTimeout(1000);
  const s2 = await read();
  await app.shot('both-closed');
  log('FT-6', { s0, s1, s2 });
  expect.soft([s1.lp, s1.ls]).toEqual([0, 0]);
  expect.soft([s2.rp, s2.rs]).toEqual([0, 0]);
  expect.soft(s1.center - s0.center).toBeCloseTo(305, 0);
  expect.soft(s2.center - s1.center).toBeCloseTo(365, 0);
  for (const s of [s0, s1, s2]) {
    expect.soft(Math.abs(s.w / s.h - s.cw / s.ch) / (s.cw / s.ch)).toBeLessThanOrEqual(0.01);
    expect.soft(s.b).not.toBeNull();
    if (s.b !== null && s0.b !== null) expect.soft(Math.abs(s.b.width / s.b.height - s0.b.width / s0.b.height) / (s0.b.width / s0.b.height)).toBeLessThanOrEqual(0.05);
  }
  await app.openLeftSection('site');
  // 右パネルの既定の区画 POIツールで開く(2026-11-07 に表示の区画を除いた)。
  await app.openSection('poi');
  await expect.soft.poll(() => width(app, 'left-panel')).toBe(300);
  await expect.soft.poll(() => width(app, 'right-panel')).toBe(360);
  // トップバーのパネルの入切(機能設計 §58.14.1。2026-11-06): 押した見た目が表示中で、押すと閉じ、もう一度押すと前の幅で開く。
  for (const [btn, panel, w] of [['toggle-left-panel', 'left-panel', 300], ['toggle-right-panel', 'right-panel', 360]] as const) {
    await expect.soft(app.testId(btn)).toHaveAttribute('aria-pressed', 'true');
    await app.testId(btn).click();
    await expect.soft(app.testId(btn)).toHaveAttribute('aria-pressed', 'false');
    await expect.soft(app.testId(panel)).toHaveCount(0);
    await app.testId(btn).click();
    await expect.soft.poll(() => width(app, panel)).toBe(w);
  }
  await expect.soft(app.testId('toggle-bottom-pane')).toHaveAttribute('aria-pressed', 'true');
});

test('FT-7 スライドグリッドのドラッグの下限・上限と保存の時点', async () => {
  const app = await start({ caseId: 'FT-7' });
  let during: unknown = 'unread';
  let widthDuring = 0;
  const before = settingsOf(app)?.['panels'] ?? null;
  await dragSplitter(app, 'left-splitter', -300, async () => {
    during = settingsOf(app)?.['panels'] ?? null;
    widthDuring = await width(app, 'left-panel');
  });
  await app.page.waitForTimeout(300);
  const after = settingsOf(app)?.['panels']?.left?.width;
  await dragSplitter(app, 'left-splitter', 600);
  await app.page.waitForTimeout(300);
  const leftMax = await width(app, 'left-panel');
  const savedMax = settingsOf(app)?.['panels']?.left?.width;
  await dragSplitter(app, 'right-splitter', 300);
  const rightMin = await width(app, 'right-panel');
  await dragSplitter(app, 'right-splitter', -600);
  const rightMax = await width(app, 'right-panel');
  log('FT-7', { before, during, widthDuring, after, leftMax, savedMax, rightMin, rightMax });
  expect.soft(widthDuring).toBe(220);
  expect.soft(JSON.stringify(during)).toBe(JSON.stringify(before));
  expect.soft(after).toBe(220);
  expect.soft(leftMax).toBe(480);
  expect.soft(savedMax).toBe(480);
  expect.soft(rightMin).toBe(280);
  expect.soft(rightMax).toBe(560);
});

test('FT-8 窓が狭いと中央 320px を保ち、保存した幅を変えない', async () => {
  const app = await start({ caseId: 'FT-8' });
  await dragSplitter(app, 'left-splitter', 300);
  await dragSplitter(app, 'right-splitter', -300);
  await expect.poll(() => width(app, 'left-panel')).toBe(480);
  await expect.poll(() => width(app, 'right-panel')).toBe(560);
  await setContentSize(app, 960, 640);
  await app.page.waitForTimeout(500);
  const small = await app.page.evaluate(() => ({ center: document.querySelector('[data-testid=view-canvas]')!.parentElement!.getBoundingClientRect().width, left: document.querySelector('[data-testid=left-panel]')!.getBoundingClientRect().width, right: document.querySelector('[data-testid=right-panel]')!.getBoundingClientRect().width, sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
  await app.shot('small');
  const saved = settingsOf(app)?.['panels'];
  await setContentSize(app, 1600, 1000);
  await app.page.waitForTimeout(500);
  const big = { left: await width(app, 'left-panel'), right: await width(app, 'right-panel') };
  log('FT-8', { small, saved, big });
  expect.soft(small.center).toBeGreaterThanOrEqual(320);
  expect.soft(small.sw).toBeLessThanOrEqual(small.cw);
  expect.soft([saved?.left?.width, saved?.right?.width]).toEqual([480, 560]);
  expect.soft(big).toEqual({ left: 480, right: 560 });
});

test('FT-9 言語を再起動なしで切り替え、IVION の名前は翻訳しない', async () => {
  fake = await FakeIvion.start();
  const app = await start({ caseId: 'FT-9' });
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  await app.openSite('Alpha 現場');
  await app.waitSettled();
  await app.page.evaluate(() => ((window as unknown as { __ft9: number }).__ft9 = 1));
  const lang1 = await app.languageLabel();
  await app.openLeftSection('dataset');
  const text1 = await app.page.evaluate(() => document.body.innerText);
  await app.toggleLanguage();
  await expect.poll(() => app.languageLabel()).not.toBe(lang1);
  const lang2 = await app.languageLabel();
  const text2 = await app.page.evaluate(() => document.body.innerText);
  const attrs = await app.page.evaluate(() => [...document.querySelectorAll('*')].flatMap((e) => ['title', 'placeholder', 'aria-label'].map((a) => e.getAttribute(a)).filter((v): v is string => v !== null)).join('\n'));
  await app.shot('en');
  // IVION から届く名前(サイト名・データセット名・POI の説明)を除く。仕様は Alpha 現場・赤の棟と POI の説明を挙げるが、一覧の他のサイト名も IVION の名前。
  // 「北側の扉」は偽 IVION の POI 502 の説明(ja しか無いので英語でも ja の値を出す。POI の説明は IVION が言語ごとに返す本文で、アプリは訳さない)。
  const ivionNames = ['Alpha 現場', '赤の棟', 'Beta 倉庫', 'Deep 棟', 'Large 敷地', 'Near 基準', 'Proxy 棟', 'Visibility 棟', '遠方 Far', '試験の現場', '北側の扉'];
  const strip = (s: string): string => ivionNames.reduce((t, n) => t.split(n).join(''), s);
  const stripOnly2 = (s: string): string => ['Alpha 現場', '赤の棟'].reduce((t, n) => t.split(n).join(''), s);
  const leftover = [...strip(text2 + '\n' + attrs)].filter((c) => CJK.test(c));
  const strictLeft = [...new Set([...stripOnly2(text2 + '\n' + attrs)].filter((c) => CJK.test(c)))].join('');
  log('FT-9', { lang1, lang2, leftover: leftover.join(''), strictLeft });
  expect.soft(lang1).toBe('日本語');
  expect.soft(lang2).toBe('English');
  expect.soft(leftover.join('')).toBe('');
  expect.soft(text2).toContain('Alpha 現場');
  expect.soft(text2).toContain('赤の棟');
  await app.toggleLanguage();
  await expect.poll(() => app.languageLabel()).toBe('日本語');
  const text3 = await app.page.evaluate(() => document.body.innerText);
  const noPts = (s: string): string => s.replace(/[\d,]+ \/ [\d,]+ 点/g, '#');
  expect.soft(noPts(text3)).toBe(noPts(text1));
  expect.soft(await app.page.evaluate(() => (window as unknown as { __ft9?: number }).__ft9)).toBe(1);
});

/** 左パネルの文字。インスタンスの情報のサブパネル(利用者が入れた URL を出す。機能設計 §57.4)は知らせではないので除く。 */
const noticeText = (app: AppHandle): Promise<string> =>
  app.testId('left-panel').evaluate((el) => {
    const copy = el.cloneNode(true) as HTMLElement;
    copy.querySelectorAll('sv-instance-info').forEach((n) => n.remove());
    document.body.appendChild(copy);
    const text = copy.innerText;
    copy.remove();
    return text;
  });

test('FT-10 知らせ・ダイアログ・確認の文言も切り替わる', async () => {
  fake = await FakeIvion.start();
  const app = await start({ caseId: 'FT-10' });
  await app.toggleLanguage();
  await expect.poll(() => app.languageLabel()).toBe('English');
  await app.addInstance(fake.F1, 'inst1');
  const texts: Record<string, string> = {};
  await app.testId('instance-add').click();
  await app.testId('dialog-url').fill('http://a.example');
  await app.testId('dialog-add').click();
  await app.testId('dialog-error').waitFor();
  texts['addDialog'] = await app.testId('dialog').innerText();
  await app.page.keyboard.press('Escape');
  await app.testId('instance-row').filter({ hasText: 'inst1' }).getByTestId('instance-menu').click();
  await app.testId('instance-remove').click();
  texts['removeDialog'] = await app.testId('dialog').innerText();
  await app.testId('dialog-cancel').click();
  const req = fake.inject({ path: '/api/auth/mandate/request', action: { type: 'status', status: 500 } });
  await app.selectInstance('inst1');
  await app.testId('login-start').click();
  await app.testId('login-action-error').waitFor();
  texts['loginFail'] = await noticeText(app);
  req.remove();
  fake.inject({ instance: 'iv', path: '/api/sites', action: { type: 'status', status: 500 } });
  await app.testId('login-start').click();
  let opened: string[] = [];
  await expect.poll(async () => (opened = await app.takeOpenedUrls()).length).toBe(1);
  fake.authorize(opened[0]!);
  await app.testId('sites-error').waitFor();
  texts['sitesError'] = await noticeText(app);
  const errEn = await app.testId('sites-error').innerText();
  await app.toggleLanguage();
  await expect.poll(() => app.languageLabel()).toBe('日本語');
  const errJa = await app.testId('sites-error').innerText();
  texts['sitesErrorJa'] = await noticeText(app);
  log('FT-10', texts);
  for (const k of ['addDialog', 'removeDialog', 'loginFail', 'sitesError']) {
    expect.soft([...texts[k]!].filter((c) => CJK.test(c)).join(''), k).toBe('');
  }
  expect.soft(errJa).not.toBe(errEn);
  expect.soft(errJa).toContain('サイトの一覧を読めません');
  for (const v of Object.values(texts)) {
    expect.soft(v).not.toMatch(/https?:\/\/|SVSECRET/);
  }
});

test('FT-11 初回の言語が OS の言語に従い、切り替えるまで保存しない', async () => {
  const seen: Record<string, unknown> = {};
  for (const [lang, LANG] of [['ja', 'ja_JP.UTF-8'], ['en', 'en_US.UTF-8'], ['fr', 'fr_FR.UTF-8']] as const) {
    const app = await start({ caseId: `FT-11-${lang}`, extraEnv: { LANGUAGE: lang, LANG, LC_ALL: LANG } });
    const pref = await app.app.evaluate(({ app: a }) => a.getPreferredSystemLanguages());
    const shown = await app.languageLabel();
    seen[lang] = { pref, shown };
    if (lang === 'en') {
      seen['enBefore'] = settingsOf(app)?.['language'] ?? 'absent';
      await app.toggleLanguage();
      await app.page.waitForTimeout(500);
      seen['enAfter'] = settingsOf(app)?.['language'];
    }
    await app.cleanup();
    apps.splice(apps.indexOf(app), 1);
  }
  log('FT-11', seen);
  const s = seen as Record<string, { pref: string[]; shown: string }>;
  expect.soft(s['ja']!.pref[0]?.startsWith('ja')).toBe(true);
  expect.soft(s['ja']!.shown).toBe('日本語');
  expect.soft(s['en']!.shown).toBe('English');
  expect.soft(s['fr']!.shown).toBe('English');
  expect.soft([null, 'absent']).toContain(seen['enBefore']);
  expect.soft(seen['enAfter']).toBe('ja');
});

test('FT-12 テーマの切り替えが画面全体へ効き、3D の背景は背景色の設定(既定は黒)のまま変わらない', async () => {
  fake = await FakeIvion.start();
  const app = await start({ caseId: 'FT-12' });
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  await app.openSite('Beta 倉庫');
  await app.waitSettled();
  const octree = (): number => fake!.records.filter((r) => r.file === 'octree.bin').length;
  const read = async () => {
    await app.page.waitForTimeout(800);
    const root = await rootVars(app, ['--app-bg']);
    const { image, exclude } = await app.canvasShot();
    const { colorPixels } = await import('./support/pixels.ts');
    return { dark: root.dark, bg: root.vars['--app-bg']!, corner: pixelAt(image, 0, 0), leftMid: pixelAt(image, 0, Math.floor(image.height / 2)), nBlue: colorPixels(image, BLUE, exclude).count, octree: octree() };
  };
  const s = [await read()];
  await app.toggleTheme();
  s.push(await read());
  await app.shot('toggled');
  await app.toggleTheme();
  s.push(await read());
  log('FT-12', s);
  expect.soft(s[0]!.dark).not.toBe(s[1]!.dark);
  expect.soft(s[2]!.dark).toBe(s[0]!.dark);
  for (const x of s) {
    // 3D の背景はテーマから切り離した背景色(既定は黒。機能設計 §2.5.2)。
    expect.soft(near(x.corner, [0, 0, 0], 2), `corner ${x.dark}`).toBe(true);
    expect.soft(near(x.leftMid, [0, 0, 0], 2), `leftMid ${x.dark}`).toBe(true);
    expect.soft(x.nBlue).toBeGreaterThan(0);
    expect.soft(x.octree).toBe(s[0]!.octree);
  }
});

test('FT-13 OS のテーマに追従し、切り替え後は固定、窓の地の色が起動時のテーマと同じ', async () => {
  const app = await start({ caseId: 'FT-13' });
  // Playwright は prefers-color-scheme を light に固定するので外し、nativeTheme の値がレンダラへ届くようにする。
  await app.page.emulateMedia({ colorScheme: 'no-override' as never });
  const setSource = (v: 'dark' | 'light') => app.app.evaluate(({ nativeTheme }, x) => { nativeTheme.themeSource = x; }, v);
  const isDark = () => app.page.evaluate(() => document.documentElement.classList.contains('dark'));
  await setSource('dark');
  await expect.soft.poll(isDark).toBe(true);
  await setSource('light');
  await expect.soft.poll(isDark).toBe(false);
  const before = settingsOf(app)?.['theme'] ?? 'absent';
  await app.toggleTheme();
  await app.page.waitForTimeout(500);
  const saved = settingsOf(app)?.['theme'];
  const pressed = await isDark();
  await setSource(pressed ? 'light' : 'dark');
  await app.page.waitForTimeout(800);
  const after = await isDark();
  await app.close();
  await app.launch();
  await app.page.emulateMedia({ colorScheme: 'no-override' as never });
  const root = await rootVars(app, ['--app-bg']);
  const bg = await app.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getBackgroundColor());
  log('FT-13', { before, saved, pressed, after, root, bg });
  expect.soft([null, 'absent']).toContain(before);
  expect.soft(saved).toBe(pressed ? 'dark' : 'light');
  expect.soft(after).toBe(pressed);
  expect.soft(root.dark).toBe(pressed);
  expect.soft(parseColor(bg)).toEqual(parseColor(root.vars['--app-bg']!));
});

test('FT-14 保存する設定が再起動後に引き継がれ、選択は引き継がれない', async () => {
  fake = await FakeIvion.start();
  const app = await start({ caseId: 'FT-14' });
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  await app.openSite('Alpha 現場');
  await app.waitSettled();
  await app.toggleLanguage();
  await expect.poll(() => app.languageLabel()).toBe('English');
  await app.toggleTheme();
  const dark = await app.page.evaluate(() => document.documentElement.classList.contains('dark'));
  await dragSplitter(app, 'left-splitter', 20);
  // 点の上限・点の大きさは 3D 表示の帯の表示設定のポップオーバー(2026-11-07 に右パネルの表示の区画から移した。機能設計 §47.2)。
  await openQualityDetail(app.page);
  await app.testId('point-budget').selectOption('4000000');
  await openDisplayDetail(app.page);
  await app.testId('point-size-mode').selectOption('fixed');
  await app.testId('point-size').fill('4');
  await closeDisplaySettings(app.page);
  await app.openLeftSection('dataset');
  await app.testId('dataset-row').filter({ hasText: 'green' }).getByTestId('dataset-toggle').uncheck();
  await app.closeRightPanel();
  await app.page.waitForTimeout(500);
  const saved = settingsOf(app)!;
  const raw = readFileSync(join(app.userData, 'settings.json'), 'utf8');
  await app.close();
  await app.launch();
  const r = {
    lang: await app.languageLabel(), dark: await app.page.evaluate(() => document.documentElement.classList.contains('dark')),
    left: await width(app, 'left-panel'), rp: await app.testId('right-panel').count(),
  };
  await app.openSection('poi');
  const r2 = {
    right: await width(app, 'right-panel'),
    rows: await app.testId('instance-row').count(), selected: await app.page.locator('[data-testid=instance-row].selected').count(), sites: await app.testId('site-row').count(), title: await app.testId('top-title').innerText(),
  };
  log('FT-14', { saved, dark, r, r2 });
  expect.soft(r).toEqual({ lang: 'English', dark, left: 300, rp: 0 });
  expect.soft(r2).toEqual({ right: 360, rows: 1, selected: 0, sites: 0, title: 'SiteVantage' });
  await expect.soft(app.testId('dataset-list')).toHaveCount(0);
  expect.soft(raw).not.toMatch(/SVSECRET|sig=|selected|token/i);
  await loginExisting(app, fake, 'inst1');
  await app.openSite('Alpha 現場');
  await app.waitSettled();
  await app.openLeftSection('dataset');
  await expect.soft(app.testId('dataset-row').filter({ hasText: 'green' }).getByTestId('dataset-toggle')).toBeChecked();
  // 表示設定のポップオーバーは点群の表示の間だけ開けるので、サイトを開いてから上限と点の大きさを読む。
  await openQualityDetail(app.page);
  await openDisplayDetail(app.page);
  const r3 = { budget: await app.testId('point-budget').inputValue(), size: await app.testId('point-size-value').innerText() };
  await closeDisplaySettings(app.page);
  log('FT-14', { r3 });
  expect.soft(r3).toEqual({ budget: '4000000', size: '4 px' });
});

test('FT-15 読めない設定のファイルは別名で残し、既定で起動して閉じられる知らせを出す', async () => {
  const broken = '{"version":1, "panels": {"left": {"width": 300} BROKEN';
  const app = await start({ caseId: 'FT-15', prepare: (dir) => writeFileSync(join(dir, 'settings.json'), broken) });
  await expect.soft(app.testId('notice-bar')).toHaveCount(1);
  const files = readdirSync(app.userData);
  const keep = files.filter((f) => f.startsWith('settings') && f !== 'settings.json').map((f) => readFileSync(join(app.userData, f), 'utf8'));
  // 点の上限・点の大きさは 2026-11-07 から 3D 表示の帯の表示設定(サイトを開いている間だけ開ける。機能設計 §47.2)なので、画面では読めない。
  // 既定で起動したことは、テーマを替えて書き直された settings.json の値で見る(下の after)。
  const st = { left: await width(app, 'left-panel'), right: await width(app, 'right-panel'), rows: await app.testId('instance-row').count() };
  // 非モーダル: 知らせが出ている間に操作できる。
  await app.testId('instance-add').click();
  // 押した後の描き直しを待ってから数える(押した直後に数えると描く前を読みうる)。
  await expect(app.testId('dialog')).toHaveCount(1, { timeout: 2_000 }).catch(() => undefined);
  const dialogOpened = await app.testId('dialog').count();
  await app.page.keyboard.press('Escape');
  await app.shot('notice');
  await app.testId('notice-bar').getByRole('button').click();
  await expect.soft(app.testId('notice-bar')).toHaveCount(0);
  await app.toggleTheme();
  await app.page.waitForTimeout(500);
  const after = settingsOf(app);
  log('FT-15', { files, st, dialogOpened, keepMatches: keep.includes(broken), after });
  expect.soft(st).toEqual({ left: 280, right: 360, rows: 0 });
  // 点の大きさの既定は減衰の方式で 0.7(既定の方式が減衰になった)。
  expect.soft(after).toMatchObject({ pointBudget: 8000000, pointSizeMode: 'attenuated', attenuatedPointSize: 0.7 });
  expect.soft(dialogOpened).toBe(1);
  expect.soft(keep).toContain(broken);
  expect.soft(after).not.toBeNull();
});

test('FT-16 値だけが範囲の外の項目はその項目を既定にして知らせない', async () => {
  const app = await start({ caseId: 'FT-16', prepare: (dir) => writeFileSync(join(dir, 'settings.json'), JSON.stringify({ version: 1, language: 'en', theme: null, panels: { left: { open: true, width: 9999 }, right: { open: true, width: 360 } }, pointBudget: 123, pointSize: 99, pointSizeMode: 'fixed', instances: [] })) });
  // 点の上限・点の大きさは 2026-11-07 から 3D 表示の帯の表示設定(サイトを開いている間だけ開ける。機能設計 §47.2)なので、
  // 既定へ戻したことは、テーマを替えて書き直された settings.json の値で見る。
  const r = { notice: await app.testId('notice-bar').count(), left: await width(app, 'left-panel'), lang: await app.languageLabel() };
  await app.toggleTheme();
  await expect.poll(() => settingsOf(app)?.['theme'] ?? null).not.toBeNull();
  const after = settingsOf(app);
  log('FT-16', { r, after: { pointBudget: after?.['pointBudget'], pointSize: after?.['pointSize'], pointSizeMode: after?.['pointSizeMode'] } });
  expect.soft(r).toEqual({ notice: 0, left: 280, lang: 'English' });
  expect.soft(after).toMatchObject({ pointBudget: 8000000, pointSize: 2, pointSizeMode: 'fixed' });
});
