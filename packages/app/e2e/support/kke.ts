// 実 IVION kke の承認(機能試験仕様 §2.4)。接続先とアカウントは docs/testing/test-environments.json の dev-site-vantage を正とし、
// test-environments.local.json があればキー単位で上書きする。パスワードは passwordEnv の環境変数からだけ読み、出力・保存しない。IVION は読み取りのみ。
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, expect } from '@playwright/test';
import { type AppHandle, REPO_ROOT, WAIT_MS } from './app.ts';

const ENV_ID = 'dev-site-vantage';
const CHROME = '/usr/bin/google-chrome';

export interface KkeAccount {
  /** 正規化したインスタンスの URL(末尾の / なし)。 */
  readonly url: string;
  readonly site: string;
  readonly username: string;
  readonly passwordEnv: string;
}

interface EnvEntry {
  readonly id?: string;
  readonly baseUrl?: string;
  readonly username?: string;
  readonly passwordEnv?: string;
  readonly site?: string;
}

function entries(file: string): EnvEntry[] {
  if (!existsSync(file)) return [];
  const json = JSON.parse(readFileSync(file, 'utf8')) as { environments?: unknown } | unknown[];
  const list = Array.isArray(json) ? json : (json as { environments?: unknown }).environments;
  return Array.isArray(list) ? (list as EnvEntry[]) : [];
}

/** アカウントの情報(パスワードの値は含めない)。パスワードの環境変数が無ければ null。 */
export function kkeAccount(): KkeAccount | null {
  const dir = join(REPO_ROOT, 'docs', 'testing');
  const base = entries(join(dir, 'test-environments.json')).find((e) => e.id === ENV_ID);
  const local = entries(join(dir, 'test-environments.local.json')).find((e) => e.id === ENV_ID);
  const merged: EnvEntry = { ...base, ...local };
  if (merged.baseUrl === undefined || merged.username === undefined || merged.passwordEnv === undefined || merged.site === undefined) return null;
  const password = process.env[merged.passwordEnv];
  if (password === undefined || password === '') return null;
  return { url: merged.baseUrl.replace(/\/+$/, ''), site: merged.site, username: merged.username, passwordEnv: merged.passwordEnv };
}

/** 判定 X に使う秘密(パスワード)。試験の外へ出さない。 */
export function kkeSecrets(account: KkeAccount): string[] {
  return [process.env[account.passwordEnv]!];
}

/** 承認画面を chromium で開き、IVION のアカウントで入って Allow を押す。例外の文からパスワードを消して投げ直す。 */
export async function approveInBrowser(approvalUrl: string, account: KkeAccount): Promise<void> {
  const password = process.env[account.passwordEnv]!;
  const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  try {
    const page = await (await browser.newContext()).newPage();
    page.setDefaultTimeout(WAIT_MS);
    await page.goto(approvalUrl);
    const credentials = page.getByText('Use your NavVis IVION credentials');
    await credentials.waitFor();
    // Cookie の同意のバナーが操作を塞ぐので取り除く。
    await page.evaluate(() => document.querySelector('#usercentrics-root')?.remove());
    await credentials.click();
    const passwordInput = page.locator('input[type=password]');
    await passwordInput.waitFor();
    await page.locator('input:not([type=password]):not([type=hidden]):not([type=checkbox])').first().fill(account.username);
    await passwordInput.fill(password);
    await passwordInput.press('Enter');
    const allow = page.getByRole('button', { name: /^Allow$/i });
    await allow.waitFor();
    // 画面の準備(通信)が落ち着く前に押すと承認が届かないことがある(2026-11-04 に 3 回続けて起きた)。落ち着いてから同意のバナーを除いて押す。
    await page.waitForLoadState('networkidle').catch(() => undefined);
    await page.evaluate(() => document.querySelector('#usercentrics-root')?.remove());
    await allow.click();
    // 承認の要求が終わる前に閉じると承認が届かないので、承認済みの文が出て通信が落ち着くまで待つ。
    await page.getByText(/Request approved|Authorization request approved/i).first().waitFor();
    await page.waitForLoadState('networkidle').catch(() => undefined);
  } catch (error) {
    const text = error instanceof Error ? `${error.name}: ${error.message}` : 'approval failed';
    throw new Error(`kke の承認に失敗しました: ${text.split(password).join('***')}`);
  } finally {
    await browser.close();
  }
}

/** 実 IVION の承認でログインする(手順 A → login-start → 承認 → site-list)。 */
export async function loginKke(app: AppHandle, account: KkeAccount, name = 'kke'): Promise<void> {
  await app.addInstance(account.url, name);
  await app.selectInstance(name);
  await app.testId('login-start').click();
  await app.testId('login-waiting').waitFor();
  let opened: string[] = [];
  await expect.poll(async () => (opened = await app.takeOpenedUrls()).length).toBe(1);
  await approveInBrowser(opened[0]!, account);
  await app.testId('site-list').waitFor();
}
