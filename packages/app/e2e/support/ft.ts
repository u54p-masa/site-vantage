// 機能試験の実行者の共通の補助(機能試験仕様 §2)。足場(app.ts)の上に、ケースで繰り返す読み取りだけを足す。
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect } from '@playwright/test';
import { type AppHandle } from './app.ts';
import { type Image, type Rect, type Rgb, colorPixels, meanDifference } from './pixels.ts';

/** 環境 K の中で走っているか(run-ft.sh が dbus と gnome-keyring を立てたとき)。 */
export const ENV_K = process.env['SV_FT_ENV_K'] === '1';
/** 環境 K の Electron の引数。 */
// Playwright の loader が --password-store=basic を足すので、default_app の -r で読み込みの前に戻す(support/password-store.cjs)。
export const ENV_K_ARGS = ['--password-store=gnome-libsecret'] as const;
export const ENV_K_PRE_ARGS = ['-r', join(dirname(fileURLToPath(import.meta.url)), 'password-store.cjs')] as const;

export function readJson(path: string): Record<string, unknown> | null {
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
}

export const settingsOf = (app: AppHandle): Record<string, any> | null => readJson(join(app.userData, 'settings.json'));
export const tokensOf = (app: AppHandle): Record<string, any> | null => readJson(join(app.userData, 'tokens.json'));

/** user-data 全体をバイト列で走査して needle を含むファイルを返す。 */
export function scanDir(dir: string, needles: readonly string[]): string[] {
  const hits: string[] = [];
  const walk = (d: string): void => {
    if (!existsSync(d)) return;
    for (const name of readdirSync(d)) {
      const full = join(d, name);
      const st = statSync(full, { throwIfNoEntry: false });
      if (st === undefined) continue;
      if (st.isDirectory()) walk(full);
      else if (st.isFile()) {
        const buf = readFileSync(full);
        if (needles.some((n) => buf.includes(Buffer.from(n, 'utf8')))) hits.push(full.slice(dir.length + 1));
      }
    }
  };
  walk(dir);
  return hits;
}

/** 環境 K の確認(仕様 §2.1): safeStorage が暗号化でき basic_text でない。 */
export async function encryptionBackend(app: AppHandle): Promise<{ available: boolean; backend: string }> {
  return app.app.evaluate(({ safeStorage }) => ({ available: safeStorage.isEncryptionAvailable(), backend: (safeStorage as unknown as { getSelectedStorageBackend?: () => string }).getSelectedStorageBackend?.() ?? 'n/a' }));
}

export async function N(app: AppHandle, color: Rgb): Promise<number> {
  const { image, exclude } = await app.canvasShot();
  return colorPixels(image, color, exclude).count;
}

export async function B(app: AppHandle, color: Rgb): Promise<Rect | null> {
  const { image, exclude } = await app.canvasShot();
  return colorPixels(image, color, exclude).bounds;
}

export async function shotOf(app: AppHandle): Promise<{ image: Image; exclude: readonly Rect[] }> {
  return app.canvasShot();
}

export const D = (a: Image, b: Image): number => meanDifference(a, b);

export const center = (r: Rect): { x: number; y: number } => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });

export async function rect(app: AppHandle, testId: string): Promise<{ x: number; y: number; width: number; height: number } | null> {
  if ((await app.testId(testId).count()) === 0) return null;
  return app.testId(testId).first().boundingBox();
}

/** CJK の文字(ひらがな・カタカナ・漢字・全角記号)。 */
export const CJK = /[　-〿぀-ヿ㐀-鿿＀-￯]/;

/** 窓の内側の大きさを変える。 */
export async function setContentSize(app: AppHandle, width: number, height: number): Promise<void> {
  await app.app.evaluate(({ BrowserWindow }, s) => BrowserWindow.getAllWindows()[0]?.setContentSize(s.width, s.height), { width, height });
  await app.page.waitForFunction((s) => window.innerWidth === s.width && window.innerHeight === s.height, { width, height });
}

/** スプリッタを dx だけドラッグする(離す前に cb を呼べる)。 */
export async function dragSplitter(app: AppHandle, id: 'left-splitter' | 'right-splitter', dx: number, beforeUp?: () => Promise<void>): Promise<void> {
  const box = (await app.testId(id).boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await app.page.mouse.move(x, y);
  await app.page.mouse.down();
  const steps = 10;
  for (let i = 1; i <= steps; i++) await app.page.mouse.move(x + (dx * i) / steps, y);
  if (beforeUp !== undefined) await beforeUp();
  await app.page.mouse.up();
}

export async function width(app: AppHandle, id: string): Promise<number> {
  return (await app.testId(id).boundingBox())!.width;
}

/** 日本語の OS として起動する環境変数(ケースが言語を指定しないときの既定。文言の照合を決めるため)。 */
export const JA_ENV = { LANGUAGE: 'ja', LANG: 'ja_JP.UTF-8', LC_ALL: 'ja_JP.UTF-8' } as const;

/**
 * 足してあるインスタンスで手順 G を行う(選択 → login-start → 承認 → site-list)。
 * 再起動前に「データセット」の節を覚えていると、ログインが済んだ時点で左パネルがその節へ戻り site-list が隠れる
 * (機能設計 §23.6)。site-list が出来たのを待ってから「接続先とサイト」の節を開き直し、見えるのを待つ。
 */
export async function loginExisting(app: AppHandle, fake: { authorize(u: string): void }, name: string): Promise<void> {
  await app.selectInstance(name);
  await app.testId('login-start').click();
  await app.testId('login-waiting').waitFor();
  let opened: string[] = [];
  await expect.poll(async () => (opened = await app.takeOpenedUrls()).length).toBe(1);
  fake.authorize(opened[0]!);
  await app.testId('site-list').waitFor({ state: 'attached' });
  await app.openLeftSection('site');
  await app.testId('site-list').waitFor();
}

/** :root の class と CSS 変数。 */
export async function rootVars(app: AppHandle, names: readonly string[]): Promise<{ dark: boolean; vars: Record<string, string> }> {
  return app.page.evaluate((ns) => {
    const cs = getComputedStyle(document.documentElement);
    return { dark: document.documentElement.classList.contains('dark'), vars: Object.fromEntries(ns.map((n) => [n, cs.getPropertyValue(n).trim()])) };
  }, names);
}

/** #rgb / #rrggbb / rgb() を [r,g,b] に。 */
export function parseColor(c: string): [number, number, number] {
  const s = c.trim().toLowerCase();
  let m = /^#([0-9a-f]{3})$/.exec(s);
  if (m) return [0, 1, 2].map((i) => parseInt(m![1]![i]! + m![1]![i]!, 16)) as [number, number, number];
  m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/.exec(s);
  if (m) return [0, 2, 4].map((i) => parseInt(m![1]!.slice(i, i + 2), 16)) as [number, number, number];
  const r = /rgba?\((\d+)[, ]+(\d+)[, ]+(\d+)/.exec(s);
  if (r) return [Number(r[1]), Number(r[2]), Number(r[3])];
  throw new Error(`color? ${c}`);
}

export function pixelAt(image: Image, x: number, y: number): [number, number, number] {
  const i = (y * image.width + x) * 3;
  return [image.rgb[i]!, image.rgb[i + 1]!, image.rgb[i + 2]!];
}

export const near = (a: readonly number[], b: readonly number[], tol: number): boolean => a.every((v, i) => Math.abs(v - b[i]!) <= tol);

/** 画が止まるまで待つ(慣性を含む): 300 ms ごとの 2 枚の D が 0.05 以下になるまで。 */
export async function waitStill(app: AppHandle, timeoutMs = 20_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let prev = (await app.canvasShot()).image;
  for (;;) {
    await app.page.waitForTimeout(300);
    const cur = (await app.canvasShot()).image;
    if (meanDifference(prev, cur) <= 0.05) return;
    if (Date.now() > deadline) return;
    prev = cur;
  }
}

/** canvas の中心(ページ座標)。 */
export async function canvasCenter(app: AppHandle): Promise<{ x: number; y: number; box: { x: number; y: number; width: number; height: number } }> {
  const box = (await app.testId('view-canvas').boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2, box };
}

/** canvas の上でドラッグする。button は left / right、shift で Shift を押したまま。 */
export async function dragCanvas(app: AppHandle, dx: number, dy: number, o: { button?: 'left' | 'right'; shift?: boolean; from?: { x: number; y: number }; steps?: number } = {}): Promise<void> {
  const c = o.from ?? (await canvasCenter(app));
  const steps = o.steps ?? 20;
  if (o.shift === true) await app.page.keyboard.down('Shift');
  await app.page.mouse.move(c.x, c.y);
  await app.page.mouse.down({ button: o.button ?? 'left' });
  for (let i = 1; i <= steps; i++) await app.page.mouse.move(c.x + (dx * i) / steps, c.y + (dy * i) / steps);
  await app.page.mouse.up({ button: o.button ?? 'left' });
  if (o.shift === true) await app.page.keyboard.up('Shift');
}

/** ホイールを n 段(前は負の deltaY)。 */
export async function wheel(app: AppHandle, notches: number, at?: { x: number; y: number }): Promise<void> {
  const c = at ?? (await canvasCenter(app));
  await app.page.mouse.move(c.x, c.y);
  for (let i = 0; i < Math.abs(notches); i++) {
    await app.page.mouse.wheel(0, notches > 0 ? -100 : 100);
    await app.page.waitForTimeout(120);
  }
}

/** キーを ms だけ押して離す。 */
export async function hold(app: AppHandle, keys: readonly string[], ms: number): Promise<void> {
  for (const k of keys) await app.page.keyboard.down(k);
  await app.page.waitForTimeout(ms);
  for (const k of [...keys].reverse()) await app.page.keyboard.up(k);
}

/** 色の画素の横の連なりの長さの最頻値(孤立した 1 点の幅の目安)。 */
export function runWidthMode(image: Image, color: Rgb): number {
  const hist = new Map<number, number>();
  for (let y = 0; y < image.height; y++) {
    let run = 0;
    for (let x = 0; x <= image.width; x++) {
      const i = (y * image.width + x) * 3;
      const hit = x < image.width && Math.abs(image.rgb[i]! - color[0]) <= 16 && Math.abs(image.rgb[i + 1]! - color[1]) <= 16 && Math.abs(image.rgb[i + 2]! - color[2]) <= 16;
      if (hit) run++;
      else if (run > 0) {
        hist.set(run, (hist.get(run) ?? 0) + 1);
        run = 0;
      }
    }
  }
  return [...hist.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
}

export const inside = (r: Rect | null, w: number, h: number): boolean => r !== null && r.x > 0 && r.y > 0 && r.x + r.width < w && r.y + r.height < h;

/** 有向の箱(中心・x・y・z の辺・鉛直の軸の周りの角 yaw ラジアン)の 8 頂点。軸に沿う箱は yaw 0。 */
export function boxCorners8(center: readonly number[], size: readonly number[], yaw = 0): [number, number, number][] {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const out: [number, number, number][] = [];
  for (let k = 0; k < 8; k++) {
    const hx = ((k & 4 ? 1 : -1) * size[0]!) / 2;
    const hy = ((k & 2 ? 1 : -1) * size[1]!) / 2;
    const hz = ((k & 1 ? 1 : -1) * size[2]!) / 2;
    out.push([center[0]! + c * hx - s * hy, center[1]! + s * hx + c * hy, center[2]! + hz]);
  }
  return out;
}

/**
 * 頂点を口 project(サイト座標 → canvas の px)で写し、全部が canvas の中にあるかと、canvas の中央からの最大の広がり
 * (|x − 幅/2| ÷ (幅/2) と |y − 高さ/2| ÷ (高さ/2) の最大。「全体を表示」でちょうど収めると 0.98。詳細設計 §5.6.1)を返す。写せない頂点があれば inside は偽。
 */
export async function fitSpread(app: AppHandle, corners: readonly (readonly number[])[]): Promise<{ inside: boolean; spread: number; points: ({ x: number; y: number } | null)[] }> {
  const box = (await app.testId('view-canvas').boundingBox())!;
  const points = await app.page.evaluate(
    (qs) => qs.map((q) => (globalThis as unknown as { __siteVantageTestRenderer: { project(p: { x: number; y: number; z: number }): { x: number; y: number } | null } }).__siteVantageTestRenderer.project({ x: q[0]!, y: q[1]!, z: q[2]! })),
    corners.map((c) => [...c]),
  );
  const hw = box.width / 2;
  const hh = box.height / 2;
  let spread = 0;
  let inside = true;
  for (const p of points) {
    if (p === null) {
      inside = false;
      continue;
    }
    if (p.x < 0 || p.y < 0 || p.x > box.width || p.y > box.height) inside = false;
    spread = Math.max(spread, Math.abs(p.x - hw) / hw, Math.abs(p.y - hh) / hh);
  }
  return { inside, spread, points: points.map((p) => (p === null ? null : { x: +p.x.toFixed(1), y: +p.y.toFixed(1) })) };
}
