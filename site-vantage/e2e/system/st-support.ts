// 総合試験(test-system.md §2)の共通の手順。足場(support/app.ts・fake-ivion)をそのまま使い、作業フォルダは temp/site-vantage-st/<ID>/ に置く。
// 観測は temp/site-vantage-st-results/<ID>.json に残す(値は件数・文字の照合結果だけで、トークンや署名付き URL の値は書かない)。
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { FakeIvion, type InstanceName } from '../fake-ivion/server.ts';
import { type AppHandle, type LaunchOptions, REPO_ROOT, launchApp } from '../support/app.ts';
import { type Image, type Rgb, colorPixels } from '../support/pixels.ts';

export const RESULTS_DIR = join(REPO_ROOT, 'temp', 'site-vantage-st-results');

/** ケースの観測を JSON で残す(上書き)。 */
export function observe(caseId: string, data: Record<string, unknown>): void {
  mkdirSync(RESULTS_DIR, { recursive: true });
  const file = join(RESULTS_DIR, `${caseId}.json`);
  let prev: Record<string, unknown> = {};
  try {
    prev = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
  } catch {
    prev = {};
  }
  writeFileSync(file, JSON.stringify({ ...prev, ...data, at: new Date().toISOString() }, null, 2));
}

export function stLaunch(caseId: string, options: Omit<LaunchOptions, 'caseId' | 'suite'> = {}): Promise<AppHandle> {
  // 既定は日本語の OS として起こす(ST-39 は自分で言語を指定する)。
  const ja = { LANGUAGE: 'ja_JP:ja', LANG: 'ja_JP.UTF-8', LC_ALL: 'ja_JP.UTF-8' };
  return launchApp({ caseId, suite: 'st', ...options, extraArgs: options.extraArgs ?? ['--lang=ja'], extraEnv: { ...ja, ...options.extraEnv } });
}

export function startFake(options: Parameters<typeof FakeIvion.start>[0] = {}): Promise<FakeIvion> {
  return FakeIvion.start({ catalog: 'system', ...options });
}

/** 用意 A: トークンを入れてインスタンスを選び、サイトの一覧を待つ。 */
export async function prepA(app: AppHandle, fake: FakeIvion, name = 'inst', instance: InstanceName = 'iv', ttl?: number | null): Promise<void> {
  const tokens = fake.issueTokens(instance, ttl === undefined ? {} : { accessTtlSec: ttl });
  await app.injectTokens(fake.url(instance), name, { accessToken: tokens.accessToken, refreshToken: tokens.refreshToken });
}

export const S_RED: Rgb = [255, 0, 0];
export const S_GREEN: Rgb = [0, 255, 0];
export const S_BLUE: Rgb = [0, 0, 255];
export const S_YELLOW: Rgb = [255, 255, 0];
export const S_MAGENTA: Rgb = [255, 0, 255];
export const S_ORANGE: Rgb = [255, 128, 0];
export const S_LIGHTBLUE: Rgb = [128, 208, 255];
export const S_WHITE: Rgb = [255, 255, 255];

export async function counts<K extends string>(app: AppHandle, colors: Record<K, Rgb>): Promise<Record<K, number>> {
  const { image, exclude } = await app.canvasShot();
  return Object.fromEntries(Object.entries<Rgb>(colors).map(([k, c]) => [k, colorPixels(image, c, exclude).count])) as Record<K, number>;
}

export async function shotImage(app: AppHandle): Promise<{ image: Image; exclude: readonly { x: number; y: number; width: number; height: number }[] }> {
  return app.canvasShot();
}

/** 3D 表示の中心(ページの座標)。 */
export async function canvasCenter(app: AppHandle): Promise<{ x: number; y: number; width: number; height: number; left: number; top: number }> {
  const box = (await app.testId('view-canvas').boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2, width: box.width, height: box.height, left: box.x, top: box.y };
}

/** 画面の座標への入力でドラッグする。 */
export async function drag(app: AppHandle, dx: number, dy: number, opts: { button?: 'left' | 'right'; shift?: boolean; steps?: number; from?: { x: number; y: number } } = {}): Promise<void> {
  const c = opts.from ?? (await canvasCenter(app));
  const m = app.page.mouse;
  if (opts.shift === true) await app.page.keyboard.down('Shift');
  await m.move(c.x, c.y);
  await m.down({ button: opts.button ?? 'left' });
  const steps = opts.steps ?? 20;
  for (let i = 1; i <= steps; i++) await m.move(c.x + (dx * i) / steps, c.y + (dy * i) / steps);
  await m.up({ button: opts.button ?? 'left' });
  if (opts.shift === true) await app.page.keyboard.up('Shift');
}

export async function wheel(app: AppHandle, deltaY: number, times = 1): Promise<void> {
  const c = await canvasCenter(app);
  await app.page.mouse.move(c.x, c.y);
  for (let i = 0; i < times; i++) {
    await app.page.mouse.wheel(0, deltaY);
    await app.page.waitForTimeout(50);
  }
}

/** キーを ms だけ押し続ける。 */
export async function holdKey(app: AppHandle, key: string, ms: number, shift = false): Promise<void> {
  if (shift) await app.page.keyboard.down('Shift');
  await app.page.keyboard.down(key);
  await app.page.waitForTimeout(ms);
  await app.page.keyboard.up(key);
  if (shift) await app.page.keyboard.up('Shift');
}

/** 視点を動かし続ける(ドラッグとキーを交互)。 */
export async function keepMoving(app: AppHandle, ms: number): Promise<void> {
  const end = Date.now() + ms;
  let i = 0;
  while (Date.now() < end) {
    const k = i % 4;
    if (k === 0) await drag(app, 80, 0, { steps: 8 });
    else if (k === 1) await holdKey(app, 'KeyW', 400);
    else if (k === 2) await drag(app, -80, 0, { steps: 8 });
    else await holdKey(app, 'KeyS', 400);
    i++;
  }
}

export function memoryBudget(app: AppHandle): Promise<Record<string, number | null>> {
  return app.app.evaluate(() => (globalThis as unknown as { __siteVantageTest: { memoryBudget(): Promise<Record<string, number | null>> } }).__siteVantageTest.memoryBudget());
}

export function ipcLog(app: AppHandle): Promise<{ seq: number; direction: string; channel: string; args: unknown; result?: unknown; rejected?: true }[]> {
  return app.app.evaluate(() => (globalThis as unknown as { __siteVantageTest: { ipcLog(): never } }).__siteVantageTest.ipcLog());
}

export function allowlist(app: AppHandle): Promise<string[]> {
  return app.app.evaluate(() => (globalThis as unknown as { __siteVantageTest: { allowlist(): string[] } }).__siteVantageTest.allowlist());
}

export function secretProbe(app: AppHandle, input: string): Promise<Record<string, { issued: number; matches: number }>> {
  return app.app.evaluate((_e, s) => (globalThis as unknown as { __siteVantageTest: { secretProbe(i: string): never } }).__siteVantageTest.secretProbe(s), input);
}

/** userData の全ファイル(名前とバイト列)。 */
export function allFiles(dir: string): { name: string; bytes: Buffer }[] {
  const out: { name: string; bytes: Buffer }[] = [];
  const walk = (d: string): void => {
    let names: string[];
    try {
      names = readdirSync(d);
    } catch {
      return;
    }
    for (const n of names) {
      const full = join(d, n);
      const st = statSync(full, { throwIfNoEntry: false });
      if (st === undefined) continue;
      if (st.isDirectory()) walk(full);
      else if (st.isFile()) {
        try {
          out.push({ name: full.slice(dir.length + 1), bytes: readFileSync(full) });
        } catch {
          /* 読めないもの(ロック中)は飛ばす */
        }
      }
    }
  };
  walk(dir);
  return out;
}

/** 文字列のどれかを含むファイルの名前(平文と base64 の両方)。 */
export function filesContaining(dir: string, needles: readonly string[]): string[] {
  const forms = needles.flatMap((n) => [n, Buffer.from(n).toString('base64'), Buffer.from(n).toString('base64url')]).filter((s) => s.length >= 6);
  return allFiles(dir)
    .filter((f) => forms.some((s) => f.bytes.includes(Buffer.from(s, 'utf8')) || f.bytes.includes(Buffer.from(s, 'utf16le'))))
    .map((f) => f.name);
}

/** 落ち着くまで待ち、view-failed などの状態を返す。 */
export async function statusText(app: AppHandle): Promise<string> {
  return (await app.testId('view-status').count()) === 0 ? '' : app.testId('view-status').innerText();
}

export async function failedCount(app: AppHandle): Promise<number> {
  if ((await app.testId('view-failed').count()) === 0) return 0;
  const m = /\d+/.exec(await app.testId('view-failed').innerText());
  return m === null ? 0 : Number(m[0]);
}

export async function pollUntil(fn: () => Promise<boolean> | boolean, timeoutMs = 120_000, stepMs = 200): Promise<void> {
  await expect.poll(fn, { timeout: timeoutMs, intervals: [stepMs] }).toBe(true);
}

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
