// 総合試験 画面・言語・テーマ・設定(test-system/ui.yml)。環境 F。ST-36 は環境 K、ST-43 は st-offline.spec.ts。
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { FakeIvion } from '../fake-ivion/server.ts';
import { APP_ROOT, type AppHandle, REPO_ROOT } from '../support/app.ts';
import { type Image, type Rgb, colorPixels } from '../support/pixels.ts';
import { S_LIGHTBLUE, S_ORANGE, S_YELLOW, counts, observe, prepA, sleep, startFake, stLaunch } from './st-support.ts';

const dict = (lang: string): Record<string, Record<string, unknown>> => JSON.parse(readFileSync(join(APP_ROOT, `src/renderer/i18n/${lang}.json`), 'utf8')) as never;
const ja = dict('ja') as { notice: Record<string, string>; login: { reason: Record<string, string> } };

let fakes: FakeIvion[] = [];
let app: AppHandle | null = null;

test.afterEach(async () => {
  await app?.cleanup();
  app = null;
  for (const f of fakes) await f.stop();
  fakes = [];
});

async function fake(): Promise<FakeIvion> {
  const f = await startFake();
  fakes.push(f);
  return f;
}

/** _tokens.scss の :root と :root.dark の変数。 */
function tokens(): { light: Record<string, string>; dark: Record<string, string> } {
  const text = readFileSync(join(REPO_ROOT, 'ng-apps/projects/lib/styles/_tokens.scss'), 'utf8');
  const block = (sel: RegExp): Record<string, string> => {
    const m = sel.exec(text);
    const out: Record<string, string> = {};
    if (m === null) return out;
    const body = text.slice(m.index + m[0].length, text.indexOf('\n}', m.index));
    for (const v of body.matchAll(/(--[\w-]+):\s*([^;]+);/g)) out[v[1]!] = v[2]!.trim();
    return out;
  };
  return { light: block(/^:root \{/m), dark: block(/^:root\.dark \{/m) };
}

/** 色を rgb(a) の正規形にする(ブラウザに解かせる)。 */
async function normalize(a: AppHandle, color: string): Promise<string> {
  return a.page.evaluate((c) => {
    const el = document.createElement('div');
    el.style.color = c;
    document.body.appendChild(el);
    const v = getComputedStyle(el).color;
    el.remove();
    return v;
  }, color);
}

const isDark = (a: AppHandle): Promise<boolean> => a.page.evaluate(() => document.documentElement.classList.contains('dark'));

async function setTheme(a: AppHandle, dark: boolean): Promise<void> {
  if ((await isDark(a)) !== dark) await a.testId('theme').click();
  expect(await isDark(a)).toBe(dark);
}

test('ST-35 トップバーと 3 つのパネルが要件の内容で並び、共有トークンを使い、帯が 26px である', async () => {
  const f = await fake();
  app = await stLaunch('ST-35');
  await prepA(app, f);
  await app.openSite('S-A');
  await expect.poll(() => app!.drawnPoints(), { timeout: 120_000 }).toBeGreaterThan(0);
  const tk = tokens();
  const result: Record<string, unknown> = {};
  const mismatches: string[] = [];
  for (const theme of ['light', 'dark'] as const) {
    await setTheme(app, theme === 'dark');
    await sleep(500);
    await app.shot(`whole-${theme}`);
    const css = await app.page.evaluate(() => {
      const cs = (sel: string) => {
        const el = document.querySelector(sel);
        if (el === null) return null;
        const s = getComputedStyle(el);
        return { bg: s.backgroundColor, fg: s.color, fontSize: s.fontSize, height: el.getBoundingClientRect().height };
      };
      return { top: cs('sv-top-bar'), left: cs('[data-testid=left-panel]'), right: cs('[data-testid=right-panel]'), center: cs('sv-viewport'), head: cs('.panel-head'), btn: cs('[data-testid=view-fit]'), row: cs('[data-testid=site-row]') };
    });
    const t = tk[theme];
    const want = async (name: string, actual: string | undefined, token: string): Promise<void> => {
      const exp = await normalize(app!, t[token] ?? 'missing');
      if (actual !== exp) mismatches.push(`${theme}:${name}=${actual} want ${token}=${exp}`);
    };
    await want('top.bg', css.top?.bg, '--surface');
    await want('top.fg', css.top?.fg, '--app-fg');
    await want('left.bg', css.left?.bg, '--panel-bg');
    await want('right.bg', css.right?.bg, '--panel-bg');
    await want('center.bg', css.center?.bg, '--app-bg');
    await want('head.fg', css.head?.fg, '--app-fg');
    await want('row.fg', css.row?.fg, '--app-fg');
    result[theme] = css;
  }
  // 内容。
  const topTitle = await app.testId('top-title').innerText();
  await app.testId('user-menu').click();
  const logoutInMenu = await app.testId('logout').isVisible();
  await app.testId('user-menu').click();
  const leftHeads = await app.testId('left-panel').locator('.panel-head').allInnerTexts();
  const rightHeads = await app.testId('right-panel').locator('.panel-head').allInnerTexts();
  const rightControls = { budget: await app.testId('point-budget').count(), size: await app.testId('point-size').count(), info: await app.testId('site-info').count() };
  const iconButtonsUnlabeled = await app.page.locator('button.icon-btn, button.cmd-btn').evaluateAll((bs) => bs.filter((b) => !(b.getAttribute('aria-label') ?? b.getAttribute('title'))).length);
  const topHeight = (result['light'] as { top: { height: number } }).top.height;
  observe('ST-35', { topTitle, logoutInMenu, leftHeads, rightHeads, rightControls, topHeight, iconButtonsUnlabeled, mismatches, css: result });
  expect(topHeight).toBe(26);
  expect(topTitle).toContain('SiteVantage');
  expect(topTitle).toContain('inst');
  expect(topTitle).toContain('S-A');
  await expect(app.testId('language')).toBeVisible();
  await expect(app.testId('theme')).toBeVisible();
  expect(logoutInMenu).toBe(true);
  expect(leftHeads.map((h) => h.split('\n')[0]!.trim())).toEqual(['インスタンス', 'サイト', 'データセット(3 / 3)']);
  expect(rightHeads.map((h) => h.trim())).toEqual(['表示の設定', 'サイトの情報']);
  expect(rightControls).toEqual({ budget: 1, size: 1, info: 1 });
  expect(iconButtonsUnlabeled).toBe(0);
  expect(mismatches).toEqual([]);
});

/** 格子の外接の縦横の比(橙)。 */
function latticeRatio(img: Image, exclude: readonly { x: number; y: number; width: number; height: number }[]): number {
  const b = colorPixels(img, S_ORANGE as Rgb, exclude).bounds;
  return b === null ? NaN : b.width / b.height;
}

test('ST-37 左右のパネルを開閉し、下限と上限の間で幅を変えられ、3D 表示が歪まない', async () => {
  const f = await fake();
  app = await stLaunch('ST-37');
  await prepA(app, f);
  await app.openSite('S-C');
  await app.waitSettled();
  // 橙だけにする(格子が 2 枚重なるため)。
  await app.openLeftSection('dataset');
  await app.testId('dataset-row').filter({ hasText: 'sc-lightblue' }).getByTestId('dataset-toggle').click();
  await app.testId('view-fit').click();
  await app.waitSettled();
  // 全体を表示で当て直すと距離が変わり透視の形も変わるので、当て直さずに比べる(縦の画角が同じなら縦横の比は変わらない)。
  const ratio = async (label: string): Promise<number> => {
    await sleep(600);
    await app!.waitSettled();
    const s = await app!.canvasShot();
    await app!.shot(label);
    return latticeRatio(s.image, s.exclude);
  };
  const base = await ratio('base');
  const width = async (id: string): Promise<number> => (await app!.testId(id).boundingBox())!.width;
  const dragSplitter = async (id: string, dx: number): Promise<void> => {
    const b = (await app!.testId(id).boundingBox())!;
    await app!.page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await app!.page.mouse.down();
    for (let i = 1; i <= 20; i++) await app!.page.mouse.move(b.x + b.width / 2 + (dx * i) / 20, b.y + b.height / 2);
    await app!.page.mouse.up();
    await sleep(300);
  };
  const r: Record<string, number> = {};
  await dragSplitter('left-splitter', -800);
  r['leftMin'] = await width('left-panel');
  r['ratioLeftMin'] = await ratio('left-min');
  await dragSplitter('left-splitter', 800);
  r['leftMax'] = await width('left-panel');
  r['ratioLeftMax'] = await ratio('left-max');
  await dragSplitter('right-splitter', 800);
  r['rightMin'] = await width('right-panel');
  r['ratioRightMin'] = await ratio('right-min');
  await dragSplitter('right-splitter', -800);
  r['rightMax'] = await width('right-panel');
  r['ratioRightMax'] = await ratio('right-max');
  await dragSplitter('left-splitter', -100);
  const leftBefore = await width('left-panel');
  const rightBefore = await width('right-panel');
  await app.closeLeftPanel();
  await app.closeRightPanel();
  r['ratioClosed'] = await ratio('closed');
  await app.openLeftSection('site');
  await app.openSection('settings');
  await sleep(300);
  r['leftReopened'] = await width('left-panel');
  r['rightReopened'] = await width('right-panel');
  r['leftBefore'] = leftBefore;
  r['rightBefore'] = rightBefore;
  r['ratioReopened'] = await ratio('reopened');
  // 小さくする。
  await app.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(960, 640));
  await sleep(800);
  const at960 = await app.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getContentSize());
  await app.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(700, 400));
  await sleep(800);
  const smaller = await app.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getSize());
  const contentSmaller = await app.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getContentSize());
  r['centerAtMin'] = await width('view-canvas');
  r['ratioSmall'] = await ratio('small');
  const ratios = Object.entries(r).filter(([k]) => k.startsWith('ratio')).map(([k, v]) => [k, v / base] as const);
  observe('ST-37', { base, ...r, at960, smaller, contentSmaller, relRatios: Object.fromEntries(ratios) });
  expect(r['leftMin']).toBe(220);
  expect(r['leftMax']).toBe(480);
  expect(r['rightMin']).toBe(280);
  expect(r['rightMax']).toBe(560);
  expect(r['leftReopened']).toBe(leftBefore);
  expect(r['rightReopened']).toBe(rightBefore);
  for (const [k, v] of ratios) expect(Math.abs(v - 1), k).toBeLessThanOrEqual(0.02);
  expect(smaller[0]).toBeGreaterThanOrEqual(960);
  expect(smaller[1]).toBeGreaterThanOrEqual(640);
  expect(r['centerAtMin']).toBeGreaterThanOrEqual(320);
});

const JA_CHARS = /[぀-ヿ㐀-鿿＀-￯]/;
const KEY_RE = /\b(app|top|instance|login|sites|datasets|view|settings|siteInfo|dialog|notice|errors)\.[a-zA-Z]+(\.[a-zA-Z]+)?\b/;
const ALLOWED_EN = ['SiteVantage', 'IVION', 'URL', 'https', 'px', 'ID', 'English', 'GPU', 'PC', '3D', 'S-A', 'S-B', 'S-C', 'S-L', 'S-V', 'S-X', 'inst', 'dummy', 'x1', 'x2', 'x3', 'x4', 'x5', 'x6', 'sa-red', 'sa-green', 'sa-blue', 'm'];

/** 画面の文字と title・placeholder・aria-label。 */
async function screenText(a: AppHandle): Promise<string> {
  return a.page.evaluate(() => document.body.innerText + '\n' + [...document.querySelectorAll('[title],[placeholder],[aria-label]')].map((e) => [e.getAttribute('title'), e.getAttribute('placeholder'), e.getAttribute('aria-label')].filter((v) => v !== null).join('\n')).join('\n') + '\n' + [...document.querySelectorAll('option')].map((o) => o.textContent).join('\n'));
}

test('ST-38 日本語と英語を再起動なしで切り替えられ、切り替わらない文言が残らない', async () => {
  test.setTimeout(10 * 60_000);
  const f = await fake();
  f.setSiteList('iv', [
    { id: 201, name: '現場ア' },
    { id: 205, name: 'S-X' },
  ]);
  app = await stLaunch('ST-38');
  await app.close();
  mkdirSync(app.userData, { recursive: true });
  writeFileSync(join(app.userData, 'settings.json'), '{broken');
  await app.launch();
  const problems: string[] = [];
  const seen: string[] = [];
  const check = async (state: string, langs: readonly ('ja' | 'en')[] = ['ja', 'en']): Promise<void> => {
    for (const lang of langs) {
      const current = (await app!.testId('language').innerText()).trim() === '日本語' ? 'ja' : 'en';
      if (current !== lang) await app!.testId('language').click();
      await sleep(150);
      const text = await screenText(app!);
      if (KEY_RE.test(text)) problems.push(`${state}/${lang}: key ${KEY_RE.exec(text)![0]}`);
      if (lang === 'en') {
        const bad = text.split('\n').filter((l) => JA_CHARS.test(l.replaceAll('現場ア', '').replaceAll('日本語', '')));
        if (bad.length > 0) problems.push(`${state}/en: ${bad.slice(0, 3).join(' | ')}`);
      } else {
        const words = text.split('\n').filter((l) => {
          const stripped = ALLOWED_EN.reduce((s, w) => s.replaceAll(w, ' '), l).replace(/https?:\/\/\S+|[\w.-]+\.example\.invalid|\d[\d,.]*/g, ' ');
          return /[A-Za-z]{2,}\s+[A-Za-z]{2,}/.test(stripped);
        });
        if (words.length > 0) problems.push(`${state}/ja: ${words.slice(0, 3).join(' | ')}`);
      }
    }
    seen.push(state);
    if ((await app!.testId('language').innerText()).trim() !== '日本語' && langs.length > 1) await app!.testId('language').click();
  };
  const setLang = async (lang: 'ja' | 'en'): Promise<void> => {
    const current = (await app!.testId('language').innerText()).trim() === '日本語' ? 'ja' : 'en';
    if (current !== lang) await app!.testId('language').click();
  };
  /** モーダルの間は言語を切り替えられないので、言語ごとに開き直して読む。 */
  const checkModal = async (state: string, open: () => Promise<void>, close: () => Promise<void>): Promise<void> => {
    for (const lang of ['ja', 'en'] as const) {
      await setLang(lang);
      await open();
      await check(state, [lang]);
      await close();
    }
  };
  await expect(app.testId('notice-bar')).toBeVisible();
  await check('unselected+settingsNotice');
  await checkModal('addDialog', () => app!.testId('instance-add').click(), () => app!.testId('dialog-cancel').click());
  await app.addInstance(f.F1, 'inst');
  for (const url of ['not a url', 'http://c.example.invalid', f.F1]) {
    await checkModal(`addError:${url === f.F1 ? 'duplicate' : url}`, async () => {
      await app!.testId('instance-add').click();
      await app!.testId('dialog-url').fill(url);
      await app!.testId('dialog-add').click();
      await app!.testId('dialog-error').waitFor();
    }, () => app!.testId('dialog-cancel').click());
  }
  await checkModal('removeConfirm', async () => {
    await app!.testId('instance-menu').click();
    await app!.testId('instance-remove').click();
  }, () => app!.testId('dialog-cancel').click());
  await setLang('ja');
  await app.selectInstance('inst');
  await check('loggedOut');
  await app.testId('login-start').click();
  await app.testId('login-waiting').waitFor();
  await check('awaiting');
  await app.testId('login-cancel').click();
  await check('reason:cancelled');
  await app.testId('login-start').click();
  await app.testId('login-waiting').waitFor();
  f.setValidateResponse('iv', { denied: true });
  await app.testId('login-reason').waitFor({ timeout: 10_000 });
  await check('reason:denied');
  f.setValidateResponse('iv', { expired: true });
  await app.testId('login-start').click();
  await expect(app.testId('login-reason')).toHaveText(ja.login.reason['expired']!, { timeout: 10_000 });
  await check('reason:expired');
  f.setValidateResponse('iv', null);
  await app.takeOpenedUrls();
  // ログイン済み。一覧の読み込み中と失敗。
  const t = f.issueTokens('iv');
  const slow = f.inject({ path: '/api/sites', count: 1, delayMs: 4_000, action: { type: 'pass' } });
  await app.addInstance('https://dummy.example.invalid', 'dummy');
  await app.selectInstance('dummy');
  await app.setTokens(f.F1, { accessToken: t.accessToken, refreshToken: t.refreshToken });
  await app.selectInstance('inst');
  await app.testId('sites-status').waitFor();
  await check('sitesLoading');
  slow.remove();
  await app.testId('site-row').first().waitFor();
  await app.testId('site-filter').fill('zzz');
  await check('sitesNoMatch');
  await app.testId('site-filter').fill('');
  for (const [name, action] of [['network', { type: 'drop' }], ['forbidden', { type: 'status', status: 403 }], ['server', { type: 'status', status: 500 }]] as const) {
    const rule = f.inject({ path: '/api/sites', action });
    await app.testId('sites-reload').click();
    await app.testId('sites-error').waitFor();
    await check(`sitesError:${name}`);
    rule.remove();
    await app.testId('sites-retry').click();
    await expect(app.testId('sites-error')).toHaveCount(0);
  }
  await app.openSite('S-X');
  await expect(app.testId('dataset-unavailable')).toHaveCount(5, { timeout: 60_000 });
  await check('S-X');
  const fail = f.inject({ dataset: 'D1', file: 'octree.bin', action: { type: 'status', status: 404 } });
  await app.openSite('現場ア');
  await app.testId('view-failed').waitFor({ timeout: 60_000 });
  await check('viewFailed');
  fail.remove();
  await app.testId('user-menu').click();
  await check('userMenu');
  await app.testId('user-menu').click();
  f.setSiteList('iv', []);
  await app.testId('sites-reload').click();
  await expect(app.testId('sites-status')).toBeVisible();
  await check('sitesEmpty');
  // 状態を保ったまま切り替わり、現場アは翻訳されない(上の各 check で ja→en を切り替えている)。
  const titleJa = await app.testId('top-title').innerText();
  observe('ST-38', { states: seen, problems, titleAfter: titleJa });
  expect(problems).toEqual([]);
});

test('ST-39 初回の起動の言語が OS の言語に従う', async () => {
  const out: Record<string, string> = {};
  for (const [lang, env] of [
    ['ja', { LANGUAGE: 'ja_JP:ja', LANG: 'ja_JP.UTF-8', LC_ALL: 'ja_JP.UTF-8' }],
    ['en', { LANGUAGE: 'en_US:en', LANG: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8' }],
    ['de', { LANGUAGE: 'de_DE:de', LANG: 'de_DE.UTF-8', LC_ALL: 'de_DE.UTF-8' }],
  ] as const) {
    const a = await stLaunch(`ST-39-${lang}`, { extraArgs: [`--lang=${lang}`], extraEnv: env });
    out[lang] = (await a.testId('language').innerText()).trim();
    await a.cleanup();
  }
  observe('ST-39', out);
  expect(out).toEqual({ ja: '日本語', en: 'English', de: 'English' });
});

/** canvas の端の 1 画素と、左パネルの空いた所の 1 画素。 */
async function backgroundPixels(a: AppHandle): Promise<{ canvas: string; panel: string }> {
  const shot = await a.page.screenshot();
  const { decodePng } = await import('../support/pixels.ts');
  const img = decodePng(shot);
  const at = (x: number, y: number): string => {
    const i = (Math.round(y) * img.width + Math.round(x)) * 3;
    return `rgb(${img.rgb[i]}, ${img.rgb[i + 1]}, ${img.rgb[i + 2]})`;
  };
  const c = (await a.testId('view-canvas').boundingBox())!;
  const p = (await a.testId('left-panel').boundingBox())!;
  return { canvas: at(c.x + 10, c.y + 60), panel: at(p.x + p.width / 2, p.y + p.height - 10) };
}

test('ST-40 ライトとダークを再起動なしで切り替えられ、初回の起動は OS の設定に従う', async () => {
  const f = await fake();
  app = await stLaunch('ST-40', { extraArgs: ['--lang=ja', '--force-dark-mode'], extraEnv: { GTK_THEME: 'Adwaita:dark' } });
  const osDarkAtStart = await app.app.evaluate(({ nativeTheme }) => nativeTheme.shouldUseDarkColors);
  const windowBgAtStart = await app.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getBackgroundColor());
  // Playwright はページの prefers-color-scheme を light に模擬しているので、模擬を外して OS(nativeTheme)の値を通す。
  await app.page.emulateMedia({ colorScheme: null });
  await sleep(800);
  const r: Record<string, unknown> = {};
  r['initialDark'] = await isDark(app);
  r['osDarkAtStart'] = osDarkAtStart;
  r['windowBgAtStart'] = windowBgAtStart;
  await app.shot('initial');
  await app.app.evaluate(({ nativeTheme }) => {
    nativeTheme.themeSource = 'light';
  });
  await sleep(800);
  r['afterOsLight'] = await isDark(app);
  await app.shot('os-light');
  await prepA(app, f);
  await app.openSite('S-B');
  await expect.poll(async () => (await counts(app!, { y: S_YELLOW })).y, { timeout: 120_000 }).toBeGreaterThan(0);
  const tk = tokens();
  await app.testId('theme').click();
  await sleep(800);
  r['buttonDark'] = await isDark(app);
  r['pixelsDark'] = await backgroundPixels(app);
  r['wantDark'] = await normalize(app, tk.dark['--app-bg']!);
  r['wantPanelDark'] = await normalize(app, tk.dark['--panel-bg']!);
  await app.shot('button-dark');
  await app.testId('theme').click();
  await sleep(800);
  r['buttonLight'] = await isDark(app);
  r['pixelsLight'] = await backgroundPixels(app);
  r['wantLight'] = await normalize(app, tk.light['--app-bg']!);
  r['wantPanelLight'] = await normalize(app, tk.light['--panel-bg']!);
  await app.app.evaluate(({ nativeTheme }) => {
    nativeTheme.themeSource = 'dark';
  });
  await sleep(800);
  r['afterOsDarkFixed'] = await isDark(app);
  await app.shot('os-dark-after-button');
  observe('ST-40', r);
  expect(r['initialDark']).toBe(true);
  expect(r['afterOsLight']).toBe(false);
  expect(r['buttonDark']).toBe(true);
  expect((r['pixelsDark'] as { canvas: string }).canvas).toBe(r['wantDark']);
  expect((r['pixelsDark'] as { panel: string }).panel).toBe(r['wantPanelDark']);
  expect(r['buttonLight']).toBe(false);
  expect((r['pixelsLight'] as { canvas: string }).canvas).toBe(r['wantLight']);
  expect(r['afterOsDarkFixed']).toBe(false);
});

test('ST-41 保存するものは再起動後に引き継がれ、選択と表示の切り替えは引き継がれない', async () => {
  const f = await fake();
  app = await stLaunch('ST-41');
  await prepA(app, f);
  await app.testId('language').click();
  await expect(app.testId('language')).toHaveText('English');
  const darkWanted = !(await isDark(app));
  await app.testId('theme').click();
  const sp = (await app.testId('left-splitter').boundingBox())!;
  const lw = (await app.testId('left-panel').boundingBox())!.width;
  await app.page.mouse.move(sp.x + sp.width / 2, sp.y + 200);
  await app.page.mouse.down();
  await app.page.mouse.move(sp.x + sp.width / 2 + (300 - lw) / 2, sp.y + 200);
  await app.page.mouse.move(sp.x + sp.width / 2 + (300 - lw), sp.y + 200);
  await app.page.mouse.up();
  await expect.poll(async () => (await app!.testId('left-panel').boundingBox())!.width).toBe(300);
  await app.testId('point-budget').selectOption(String(4_000_000));
  await app.testId('point-size').focus();
  await app.page.keyboard.press('ArrowRight');
  await app.page.keyboard.press('ArrowRight');
  await expect(app.testId('point-size-value')).toHaveText('4 px');
  await app.closeRightPanel();
  await expect(app.testId('right-panel')).toHaveCount(0);
  await app.openSite('S-A');
  await app.openLeftSection('dataset');
  await app.testId('dataset-row').filter({ hasText: 'sa-red' }).getByTestId('dataset-toggle').click();
  await sleep(1000);
  await app.close();
  await app.launch();
  const after = {
    instances: await app.page.locator('[data-testid=instance-row] .name').allInnerTexts(),
    language: (await app.testId('language').innerText()).trim(),
    dark: await isDark(app),
    leftWidth: (await app.testId('left-panel').boundingBox())!.width,
    rightPanel: await app.testId('right-panel').count(),
    selectedInstance: await app.page.locator('[data-testid=instance-row].selected').count(),
    guide: await app.testId('view-guide').count(),
  };
  await app.openSection('settings');
  const budget = await app.testId('point-budget').inputValue();
  const size = await app.testId('point-size-value').innerText();
  await app.closeRightPanel();
  const t = f.issueTokens('iv');
  await app.setTokens(f.F1, { accessToken: t.accessToken, refreshToken: t.refreshToken });
  await app.selectInstance('inst');
  await app.testId('site-row').first().waitFor();
  const siteSelected = await app.page.locator('[data-testid=site-row].selected').count();
  await app.openSite('S-A');
  await expect(app.testId('dataset-toggle')).toHaveCount(3, { timeout: 60_000 });
  await app.openLeftSection('dataset');
  const toggles = await app.testId('dataset-toggle').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).checked));
  observe('ST-41', { after, budget, size, siteSelectedAfterSelect: siteSelected, toggles, darkWanted });
  expect(after).toEqual({ instances: ['inst'], language: 'English', dark: darkWanted, leftWidth: 300, rightPanel: 0, selectedInstance: 0, guide: 1 });
  expect(budget).toBe('4000000');
  expect(size).toBe('4 px');
  expect(siteSelected).toBe(0);
  expect(toggles).toEqual([true, true, true]);
});

test('ST-42 保存した設定が読めないときに、既定の設定で起動して知らせが出る', async () => {
  app = await stLaunch('ST-42');
  await app.close();
  mkdirSync(app.userData, { recursive: true });
  writeFileSync(join(app.userData, 'settings.json'), 'this is not json {');
  await app.launch();
  await expect(app.testId('notice-bar')).toBeVisible();
  const notice = (await app.testId('notice-bar').innerText()).trim();
  const modal = await app.page.locator('[role=dialog], .modal-backdrop').count();
  const r = {
    budget: await app.testId('point-budget').inputValue(),
    size: (await app.testId('point-size-value').innerText()).trim(),
    left: (await app.testId('left-panel').boundingBox())!.width,
    right: (await app.testId('right-panel').boundingBox())!.width,
    instances: await app.testId('instance-row').count(),
  };
  // 知らせが出ている間も操作できる。
  await app.testId('notice-bar').getByRole('button').click();
  await expect(app.testId('notice-bar')).toHaveCount(0);
  const darkWanted = !(await isDark(app));
  await app.testId('theme').click();
  await sleep(500);
  await app.close();
  await app.launch();
  await sleep(1000);
  const after = { dark: await isDark(app), notice: await app.testId('notice-bar').count() };
  observe('ST-42', { notice, modal, defaults: r, after, darkWanted });
  expect(notice).toContain(ja.notice['settingsReset']!);
  expect(modal).toBe(0);
  expect(r).toEqual({ budget: '8000000', size: '2 px', left: 280, right: 360, instances: 0 });
  expect(after).toEqual({ dark: darkWanted, notice: 0 });
});
