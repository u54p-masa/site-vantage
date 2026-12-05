// アプリの起動と共通の手順(機能試験仕様 §2.1・§2.2・§2.6)。
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type ElectronApplication, type Locator, type Page, _electron as electron, expect } from '@playwright/test';
import { type FakeIvion } from '../fake-ivion/server.ts';
import { type Image, type Rect, decodePng } from './pixels.ts';

export const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const REPO_ROOT = resolve(APP_ROOT, '..', '..');
/** 画面の状態を待つ上限(仕様 §2.1)。 */
export const WAIT_MS = 120_000;

/** メインの試験の口(__siteVantageTest の名前のもの)を引数なしで呼ぶ。 */
export const mainHook = <T>(a: AppHandle, name: string): Promise<T> =>
  a.app.evaluate((_e, n) => (globalThis as unknown as { __siteVantageTest: Record<string, () => unknown> }).__siteVantageTest[n]!(), name) as Promise<T>;
const CLOSE_TIMEOUT_MS = 10_000;

const CHROMIUM_ARGS = ['--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader', '--disable-dev-shm-usage', '--no-sandbox'];

export interface LaunchOptions {
  /** ケース ID(作業フォルダの名前)。 */
  readonly caseId: string;
  /** ft は temp/site-vantage-ft/<ID>/user-data、st は temp/site-vantage-st/<ID>/userData。 */
  readonly suite?: 'ft' | 'st';
  /** 偽 IVION のケース(SITE_VANTAGE_TEST_ALLOW_LOOPBACK_HTTP=1)。既定は真。 */
  readonly loopback?: boolean;
  readonly noEncryption?: boolean;
  readonly extraArgs?: readonly string[];
  /** アプリのパスの前に置く引数(環境 K の -r など)。 */
  readonly preArgs?: readonly string[];
  readonly extraEnv?: Readonly<Record<string, string>>;
  /** 窓の内側の大きさ。 */
  readonly size?: { readonly width: number; readonly height: number };
}

/** 試験の環境変数(パスワードなど)を子へ渡さない。 */
function childEnv(o: LaunchOptions, userData: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) if (value !== undefined && key !== 'ELECTRON_RUN_AS_NODE' && !key.startsWith('SV_E2E_') && !key.startsWith('RVC_TEST_PASSWORD') && key !== 'SITE_VANTAGE_DEVTOOLS') env[key] = value;
  env['SITE_VANTAGE_TEST_HOOKS'] = '1';
  env['SITE_VANTAGE_TEST_USER_DATA'] = userData;
  if (o.loopback !== false) env['SITE_VANTAGE_TEST_ALLOW_LOOPBACK_HTTP'] = '1';
  if (o.noEncryption === true) env['SITE_VANTAGE_TEST_NO_ENCRYPTION'] = '1';
  // 中央パネルの既定は旧来の並び(上に 3D・下に地図だけ)。分割の試験は extraEnv で default に替える(詳細設計 §58.12)。
  env['SITE_VANTAGE_TEST_CENTER_LAYOUT'] = 'legacy';
  return { ...env, ...o.extraEnv };
}

export class AppHandle {
  readonly options: LaunchOptions;
  readonly workDir: string;
  readonly userData: string;
  readonly shotDir: string;
  /** レンダラのコンソール(判定 X に使う。起動をまたいで貯める)。 */
  readonly consoleLines: string[] = [];
  /** レンダラのコンソールの error の行と、捕まえられなかった例外(起こしている途中から覚える。起動をまたいで貯める)。 */
  readonly consoleErrors: string[] = [];
  /** Electron の標準出力と標準エラー。 */
  readonly processOutput: string[] = [];
  app!: ElectronApplication;
  page!: Page;

  constructor(options: LaunchOptions) {
    this.options = options;
    const suite = options.suite ?? 'ft';
    this.workDir = join(REPO_ROOT, 'temp', `site-vantage-${suite}`, options.caseId);
    this.userData = join(this.workDir, suite === 'ft' ? 'user-data' : 'userData');
    this.shotDir = join(REPO_ROOT, 'temp', `site-vantage-${suite}-shots`, options.caseId);
  }

  /** 手順 L。 */
  async launch(): Promise<void> {
    if (!existsSync(join(APP_ROOT, 'dist/main/main.mjs'))) throw new Error('dist がありません。node scripts/build.ts --production --test-hooks でビルドしてください');
    mkdirSync(this.userData, { recursive: true });
    this.app = await electron.launch({
      args: [...(this.options.preArgs ?? []), APP_ROOT, ...CHROMIUM_ARGS, ...(this.options.extraArgs ?? [])],
      cwd: APP_ROOT,
      env: childEnv(this.options, this.userData),
      timeout: WAIT_MS,
    });
    const child = this.app.process();
    child.stdout?.on('data', (d: Buffer) => this.processOutput.push(d.toString('utf8')));
    child.stderr?.on('data', (d: Buffer) => this.processOutput.push(d.toString('utf8')));
    this.page = await this.app.firstWindow({ timeout: WAIT_MS });
    this.page.on('console', (m) => {
      this.consoleLines.push(m.text());
      if (m.type() === 'error') this.consoleErrors.push(m.text());
    });
    this.page.on('pageerror', (e) => {
      this.consoleLines.push(String(e));
      this.consoleErrors.push(String(e));
    });
    this.page.setDefaultTimeout(WAIT_MS);
    const hooked = await this.app.evaluate(() => typeof (globalThis as { __siteVantageTest?: unknown }).__siteVantageTest);
    if (hooked !== 'object') throw new Error('試験の口がありません。--test-hooks でビルドしてください');
    const size = this.options.size ?? { width: 1600, height: 1000 };
    await this.app.evaluate(({ BrowserWindow }, s) => BrowserWindow.getAllWindows()[0]?.setContentSize(s.width, s.height), size);
    await this.page.waitForFunction((s) => window.innerWidth === s.width && window.innerHeight === s.height, size);
    // 左パネルの節や開閉は設定に残るので、どの状態でも出る左ツールバーで起動を待つ(機能設計 §23.2)。
    await this.testId('left-toolbar').waitFor();
  }

  /** 閉じる(10 秒で終わらなければ kill)。同じ user-data で launch をやり直せる。 */
  async close(): Promise<void> {
    const child = this.app.process();
    const timer = setTimeout(() => child.kill('SIGKILL'), CLOSE_TIMEOUT_MS);
    await this.app.close().catch(() => undefined);
    clearTimeout(timer);
  }

  /** 後片付け(仕様 §2.6): 閉じて作業フォルダを消す。証跡のフォルダは残す。 */
  async cleanup(): Promise<void> {
    if (this.app !== undefined) await this.close();
    rmSync(this.workDir, { recursive: true, force: true });
  }

  testId(id: string): Locator {
    return this.page.getByTestId(id);
  }

  /** 今の言語(<html lang>)。 */
  async language(): Promise<'ja' | 'en'> {
    return (await this.page.locator('html').getAttribute('lang')) === 'en' ? 'en' : 'ja';
  }

  /** 今の言語名(これまでの language のボタンの文字と同じ)。 */
  async languageLabel(): Promise<string> {
    return (await this.language()) === 'en' ? 'English' : '日本語';
  }

  /** 言語を選ぶ(詳細設計 §59.6)。ログイン済みはユーザーメニュー、それ以外は language のボタン。替わるまで待つ。 */
  async setLanguage(lang: 'ja' | 'en'): Promise<void> {
    if ((await this.language()) === lang) return;
    if ((await this.testId('user-menu').count()) > 0) {
      await this.#openUserMenu();
      await this.testId('user-menu-language').click();
      await this.testId(`user-menu-language-${lang}`).click();
    } else {
      await this.testId('language').click();
    }
    await expect(this.page.locator('html')).toHaveAttribute('lang', lang);
  }

  /** 言語をもう一方へ切り替える。 */
  async toggleLanguage(): Promise<void> {
    await this.setLanguage((await this.language()) === 'ja' ? 'en' : 'ja');
  }

  /** 今のテーマ(:root.dark の有無)。 */
  async themeName(): Promise<'light' | 'dark'> {
    return (await this.page.evaluate(() => document.documentElement.classList.contains('dark'))) ? 'dark' : 'light';
  }

  /** テーマを選ぶ(詳細設計 §59.6)。ログイン済みはユーザーメニュー、それ以外は theme のボタン。替わるまで待つ。 */
  async setTheme(theme: 'light' | 'dark'): Promise<void> {
    if ((await this.themeName()) === theme) return;
    if ((await this.testId('user-menu').count()) > 0) {
      await this.#openUserMenu();
      await this.testId('user-menu-theme').click();
      await this.testId(`user-menu-theme-${theme}`).click();
    } else {
      await this.testId('theme').click();
    }
    await expect.poll(() => this.themeName()).toBe(theme);
  }

  /** テーマをもう一方へ切り替える。 */
  async toggleTheme(): Promise<void> {
    await this.setTheme((await this.themeName()) === 'dark' ? 'light' : 'dark');
  }

  async #openUserMenu(): Promise<void> {
    if ((await this.testId('user-menu-panel').count()) === 0) await this.testId('user-menu').click();
    await this.testId('user-menu-panel').waitFor();
  }

  /** 手順 RT: 右パネルの区画を開く(機能試験仕様 §2.13)。 */
  openSection(id: RightSectionName): Promise<void> {
    return openSection(this.page, id);
  }

  /** 右パネルを閉じる(選択中の区画のアイコンをもう一度押す)。 */
  closeRightPanel(): Promise<void> {
    return closeRightPanel(this.page);
  }

  /** 手順 LT: 左パネルの節を開く(機能試験仕様 §2.15)。 */
  openLeftSection(id: LeftSectionName): Promise<void> {
    return openLeftSection(this.page, id);
  }

  /** 左パネルを閉じる(選択中の節のアイコンをもう一度押す)。 */
  closeLeftPanel(): Promise<void> {
    return closeLeftPanel(this.page);
  }

  /**
   * POI の印を全部出す(機能試験仕様 §2.16。既定は全部非表示)。サイトを開いた後に呼ぶ。表示の木の節で「すべて」を入れ、元の節へ戻す。
   * 表示の木が出るまで(POI の読み込みが済むまで)待つ。すでに全部入っていれば何もしない。
   */
  async showAllPois(): Promise<void> {
    const pressed = this.page.locator('[data-testid^="left-tool-"][aria-pressed="true"]');
    const before = (await pressed.count()) === 0 ? null : ((await pressed.first().getAttribute('data-testid')) ?? '').replace('left-tool-', '');
    await this.openLeftSection('poi');
    const all = this.testId('poi-tree-select-all');
    await expect(all).toBeVisible({ timeout: WAIT_MS });
    await all.click();
    // 見出しの「表示 n / m 件」が n = m になるまで待つ。
    await expect.poll(async () => {
      const m = (await this.testId('poi-tree-head').innerText()).match(/(\d[\d,]*) \/ (\d[\d,]*)/);
      return m !== null && m[1] === m[2];
    }, { timeout: WAIT_MS }).toBe(true);
    if (before === null) await this.closeLeftPanel();
    else if (before !== 'poi') await this.openLeftSection(before as LeftSectionName);
  }

  /** 手順 A。インスタンスの一覧は接続先とサイトの節にあるので、先にその節を出す。 */
  async addInstance(url: string, name?: string): Promise<void> {
    await this.openLeftSection('site');
    const before = await this.testId('instance-row').count();
    await this.testId('instance-add').click();
    await this.testId('dialog-url').fill(url);
    if (name !== undefined) await this.testId('dialog-name').fill(name);
    await this.testId('dialog-add').click();
    await expect(this.testId('instance-row')).toHaveCount(before + 1);
  }

  /** インスタンスへ接続する(行の開くボタンを押す。行のクリックは選択だけ。機能設計 §57.2)。名前は 2026-11-06 まで行のクリックで接続していた名残。 */
  async selectInstance(name: string): Promise<void> {
    await this.openLeftSection('site');
    await this.testId('instance-row').filter({ hasText: name }).getByTestId('instance-open').click();
  }

  /** インスタンスの行を押して選ぶだけ(接続しない)。 */
  async pickInstance(name: string): Promise<void> {
    await this.openLeftSection('site');
    await this.testId('instance-row').filter({ hasText: name }).locator('button.pick').click();
  }

  /** 口 H の takeOpenedUrls。 */
  takeOpenedUrls(): Promise<string[]> {
    return this.app.evaluate(() => (globalThis as unknown as { __siteVantageTest: { takeOpenedUrls(): string[] } }).__siteVantageTest.takeOpenedUrls());
  }

  /** 口 H の blocked。 */
  blocked(): Promise<number> {
    return this.app.evaluate(() => (globalThis as unknown as { __siteVantageTest: { blocked(): number } }).__siteVantageTest.blocked());
  }

  /** 口 H の setTokens。値は evaluate の引数だけで渡す(trace は設定で切ってある)。 */
  async setTokens(url: string, tokens: { accessToken?: string; refreshToken?: string; persist?: boolean }): Promise<void> {
    await this.app.evaluate((_electron, arg) => (globalThis as unknown as { __siteVantageTest: { setTokens(u: string, t: unknown): void } }).__siteVantageTest.setTokens(arg.url, arg.tokens), { url, tokens });
  }

  /** 手順 G(ログイン): 足して行を押し、ログインを始め、承認を立ててサイトの一覧を待つ。 */
  async loginWithMandate(fake: FakeIvion, url: string, name: string): Promise<void> {
    await this.addInstance(url, name);
    await this.selectInstance(name);
    await this.testId('login-start').click();
    await this.testId('login-waiting').waitFor();
    let opened: string[] = [];
    await expect.poll(async () => (opened = await this.takeOpenedUrls()).length).toBe(1);
    // 承認画面の代わりに偽 IVION の承認を立てる。
    fake.authorize(opened[0]!);
    await this.testId('site-list').waitFor();
  }

  /** 手順 T(トークンの注入)。 */
  async injectTokens(url: string, name: string, tokens: { accessToken?: string; refreshToken?: string; persist?: boolean }): Promise<void> {
    await this.addInstance(url, name);
    await this.setTokens(url, tokens);
    await this.selectInstance(name);
    await this.testId('site-list').waitFor();
  }

  /** サイトを開く(行の開くボタンを押す。行のクリックは選択だけ。機能設計 §57.2)。 */
  async openSite(name: string): Promise<void> {
    await this.openLeftSection('site');
    await this.siteItem(name).getByTestId('site-open').click();
  }

  /** サイトの行を押して選ぶだけ(開かない)。 */
  async pickSite(name: string): Promise<void> {
    await this.openLeftSection('site');
    await this.testId('site-row').filter({ hasText: name }).click();
  }

  /** サイトの一覧の行(li。名前のボタン・開くボタン・「⋮」を含む)。 */
  siteItem(name: string): Locator {
    return this.page.locator('[data-testid=site-list] > li', { has: this.page.getByTestId('site-row').filter({ hasText: name }) });
  }

  /**
   * 落ち着くのを待つ: view-loading が無く、データセットの一覧を読み込み中・準備中のものが無く、view-drawn の文字が 2 秒変わらない。
   * データセットの準備(dataset:open と階層の根)の間は view-loading が出ず表示点数も 0 のままなので、準備中を見ないと
   * 重い環境では準備の途中で「落ち着いた」と判断してしまう(UT-364 の回帰の見本が 0 点で落ちた。2026-11-03)。
   */
  async waitSettled(timeoutMs = WAIT_MS): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    let last = '';
    let since = Date.now();
    for (;;) {
      const preparing = (await this.page.locator('[data-testid="dataset-list"] .progress').count()) + (await this.testId('datasets-status').filter({ hasText: /…$/ }).count());
      const loading = (await this.testId('view-loading').count()) + preparing;
      const text = (await this.testId('view-drawn').count()) === 0 ? '' : await this.testId('view-drawn').innerText();
      if (loading > 0 || text !== last) {
        last = text;
        since = Date.now();
      } else if (Date.now() - since >= 2_000) {
        return;
      }
      if (Date.now() > deadline) throw new Error('落ち着くのを待つ上限を超えました');
      await this.page.waitForTimeout(100);
    }
  }

  /** 表示点数(view-drawn の最初の数)。 */
  async drawnPoints(): Promise<number> {
    const m = /[\d,]+/.exec(await this.testId('view-drawn').innerText());
    return m === null ? 0 : Number(m[0].replaceAll(',', ''));
  }

  /** WebGL の確認(仕様 §2.1)。実効のレンダラを返す。 */
  async webglRenderer(): Promise<string> {
    return this.testId('view-canvas').evaluate((el) => {
      const canvas = el instanceof HTMLCanvasElement ? el : el.querySelector('canvas');
      const gl = canvas?.getContext('webgl2') ?? null;
      if (gl === null) throw new Error('webgl2 が null');
      if (gl.isContextLost()) throw new Error('コンテキストが失われた');
      const info = gl.getExtension('WEBGL_debug_renderer_info');
      return String(gl.getParameter(info === null ? gl.RENDERER : info.UNMASKED_RENDERER_WEBGL));
    });
  }

  /** view-canvas の要素スクリーンショットと、数えない領域(状態行と「全体を表示」)。 */
  async canvasShot(): Promise<{ readonly image: Image; readonly exclude: readonly Rect[] }> {
    const canvas = this.testId('view-canvas');
    const image = decodePng(await canvas.screenshot());
    const origin = await canvas.boundingBox();
    const exclude: Rect[] = [];
    for (const id of ['view-status', 'view-fit']) {
      const box = (await this.testId(id).count()) === 0 ? null : await this.testId(id).boundingBox();
      if (box !== null && origin !== null) exclude.push({ x: Math.floor(box.x - origin.x), y: Math.floor(box.y - origin.y), width: Math.ceil(box.width) + 1, height: Math.ceil(box.height) + 1 });
    }
    return { image, exclude };
  }

  /** 証跡のスクリーンショット。 */
  async shot(name: string): Promise<void> {
    mkdirSync(this.shotDir, { recursive: true });
    await this.page.screenshot({ path: join(this.shotDir, `${name}.png`) });
  }

  /** 判定 X: secrets のどれかが画面・コンソール・標準出力・user-data のログに現れたら、その場所の名前を返す(値は返さない)。 */
  async findLeaks(secrets: readonly string[]): Promise<string[]> {
    const html = await this.page.evaluate(() => document.documentElement.outerHTML);
    const titles = await this.page.evaluate(() => [...document.querySelectorAll('[title]')].map((e) => e.getAttribute('title')).join('\n'));
    const places: [string, string][] = [
      ['outerHTML', html],
      ['title', titles],
      ['console', this.consoleLines.join('\n')],
      ['process-output', this.processOutput.join('')],
      ...logFiles(this.userData).map((f): [string, string] => [`log:${f.slice(this.userData.length + 1)}`, readFileSync(f, 'latin1')]),
    ];
    return places.filter(([, text]) => secrets.some((s) => text.includes(s))).map(([name]) => name);
  }
}

function logFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const stat = statSync(full, { throwIfNoEntry: false });
    if (stat === undefined) continue;
    if (stat.isDirectory()) out.push(...logFiles(full));
    else if (/\.log$|^LOG(\.old)?$/.test(name)) out.push(full);
    // ダウンロードで取得できなかったときの詳細なログ(詳細設計 §49.10)も判定 X の対象にする。
    else if (name.endsWith('.json') && /[\\/]logs[\\/]download[\\/]/.test(full)) out.push(full);
  }
  return out;
}

/** 左パネルの節の ID(src/shared/left-sections.ts の LEFT_SECTIONS。機能設計 §23.3)。 */
export type LeftSectionName = 'site' | 'dataset' | 'poi' | 'project';

/** 手順 LT: 左ツールバーで節を開く(機能試験仕様 §2.15、詳細設計 §24.7)。すでに出ていれば何もしない。節の中身が見えるまで待つ。 */
export async function openLeftSection(page: Page, id: LeftSectionName): Promise<void> {
  const button = page.getByTestId(`left-tool-${id}`);
  await expect(button).toBeVisible({ timeout: WAIT_MS });
  const pressed = (await button.getAttribute('aria-pressed')) === 'true';
  if (!pressed || (await page.getByTestId('left-panel').count()) === 0) {
    // データセットの節はサイトの節を出すまで押せない(機能設計 §23.5)。
    await expect(button).toBeEnabled({ timeout: WAIT_MS });
    await button.click();
  }
  await expect(page.getByTestId(`left-section-${id}`)).toBeVisible({ timeout: WAIT_MS });
}

/** 左パネルを閉じる(選択中の節のアイコンをもう一度押す)。閉じていれば何もしない。 */
export async function closeLeftPanel(page: Page): Promise<void> {
  if ((await page.getByTestId('left-panel').count()) === 0) return;
  await page.locator('[data-testid^="left-tool-"][aria-pressed="true"]').first().click();
  await expect(page.getByTestId('left-panel')).toHaveCount(0, { timeout: WAIT_MS });
}

/** 右パネルの区画の ID(src/shared/right-sections.ts の RIGHT_SECTIONS。機能設計 §21.3)。 */
export type RightSectionName = 'poi' | 'display' | 'clip' | 'measure' | 'volume' | 'models' | 'library' | 'hideVolume' | 'mask' | 'viewPreset' | 'aiLabel' | 'plate' | 'mesh' | 'bim' | 'cache';

/**
 * 手順 RT: 右ツールバーで区画を開く(機能試験仕様 §2.13、詳細設計 §22.7)。すでに出ていれば何もしない。
 * アイコンが「⋯」へ畳まれていればメニューから選ぶ。区画の中身が見えるまで待つ。
 */
export async function openSection(page: Page, id: RightSectionName): Promise<void> {
  const button = page.getByTestId(`right-tool-${id}`);
  const more = page.getByTestId('right-toolbar-more');
  // AI のラベル付け・プレート・メッシュ化のアイコンは推論の部品の状態が分かるまで出ないので、アイコンか「⋯」が出るまで待つ(機能設計 §21.7)。
  await expect(button.or(more).first()).toBeVisible({ timeout: WAIT_MS });
  const pressed = (await button.count()) > 0 && (await button.getAttribute('aria-pressed')) === 'true';
  if (!pressed || (await page.getByTestId('right-panel').count()) === 0) {
    if ((await button.count()) > 0) await button.click();
    else {
      await more.click();
      await page.getByTestId(`right-toolbar-more-${id}`).click();
    }
  }
  await expect(page.getByTestId(`right-section-${id}`)).toBeVisible({ timeout: WAIT_MS });
}

/** 右パネルを閉じる(選択中の区画のアイコンをもう一度押す)。閉じていれば何もしない。 */
export async function closeRightPanel(page: Page): Promise<void> {
  if ((await page.getByTestId('right-panel').count()) === 0) return;
  const selected = page.locator('[data-testid^="right-tool-"][aria-pressed="true"]');
  if ((await selected.count()) > 0) await selected.first().click();
  else {
    // 畳まれた区画を出している: 「⋯」のメニューから同じ区画を選ぶと閉じる。
    await page.getByTestId('right-toolbar-more').click();
    await page.locator('[data-testid^="right-toolbar-more-"].selected').first().click();
  }
  await expect(page.getByTestId('right-panel')).toHaveCount(0, { timeout: WAIT_MS });
}

/** 手順 L まで行ったアプリを返す。作業フォルダは前回の残りを消して作る。 */
export async function launchApp(options: LaunchOptions): Promise<AppHandle> {
  const handle = new AppHandle(options);
  rmSync(handle.workDir, { recursive: true, force: true });
  await handle.launch();
  return handle;
}
