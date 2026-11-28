// 機能試験のうち実 IVION kke のもの: FT-44・50・53・62・70(機能試験仕様 §2.4)。承認がぶつかるので 1 本ずつ流す(workers 1)。
// 読み取りのみ。パスワードは環境変数からだけ読み、出力・保存しない。3D の見た目は SwiftShader のスクリーンショットで判定する。
import { readFileSync, rmSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { type AppHandle, AppHandle as Handle } from './support/app.ts';
import { type KkeAccount, approveInBrowser, kkeAccount, kkeSecrets } from './support/kke.ts';
import { D, JA_ENV, dragCanvas, hold, waitStill, wheel } from './support/ft.ts';
import { type Image, type Rect } from './support/pixels.ts';

let app: AppHandle | null = null;
let account: KkeAccount | null = null;

test.beforeEach(() => {
  account = kkeAccount();
  test.skip(account === null, 'dev-site-vantage のパスワードの環境変数がありません');
});
test.afterEach(async () => {
  await app?.cleanup();
  app = null;
});

const log = (id: string, o: unknown): void => console.log(`[${id}] ${JSON.stringify(o)}`);

async function login(id: string): Promise<AppHandle> {
  const h = new Handle({ caseId: id, loopback: false, extraEnv: { ...JA_ENV } });
  rmSync(h.workDir, { recursive: true, force: true });
  await h.launch();
  app = h;
  // 手順 K。kke 側で承認が届かない回があるので、取り消して新しい承認で最大 3 回やり直す(読み取りのみ)。
  await h.addInstance(account!.url, 'kke');
  await h.selectInstance('kke');
  for (let attempt = 1; ; attempt++) {
    await h.testId('login-start').click();
    await h.testId('login-waiting').waitFor();
    let opened: string[] = [];
    await expect.poll(async () => (opened = await h.takeOpenedUrls()).length).toBe(1);
    await approveInBrowser(opened[0]!, account!);
    const ok = await h.testId('site-list').waitFor({ timeout: 60_000 }).then(() => true, () => false);
    console.log(`[${id}] login attempt ${attempt}: ${ok ? 'ok' : 'not approved'}`);
    if (ok) break;
    if (attempt >= 3) throw new Error('kke の承認が 3 回とも届かない');
    await h.testId('login-cancel').click();
    await h.testId('login-start').waitFor();
  }
  return h;
}
async function openRvc(h: AppHandle, minPoints = 0): Promise<void> {
  await h.openSite(account!.site);
  await expect.poll(() => h.drawnPoints(), { timeout: 300_000, intervals: [1000] }).toBeGreaterThan(minPoints);
}
const settle = (h: AppHandle, ms = 120_000) => h.waitSettled(ms).catch(() => undefined);

function stdev(img: Image): number {
  let s = 0;
  let s2 = 0;
  const n = img.rgb.length;
  for (let i = 0; i < n; i++) {
    s += img.rgb[i]!;
    s2 += img.rgb[i]! * img.rgb[i]!;
  }
  const m = s / n;
  return Math.sqrt(s2 / n - m * m);
}

/** 画の中で最も多い色(背景の色として使う)。 */
function dominantColor(img: Image): number[] {
  const counts = new Map<number, number>();
  for (let i = 0; i < img.width * img.height * 3; i += 3) {
    const key = (img.rgb[i]! << 16) | (img.rgb[i + 1]! << 8) | img.rgb[i + 2]!;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  let best = 0, n = -1;
  for (const [k, c] of counts) if (c > n) [best, n] = [k, c];
  return [(best >> 16) & 255, (best >> 8) & 255, best & 255];
}

/** 背景の色(±16)でない画素の外接矩形(状態行と「全体を表示」を除く)。 */
function nonBackground(img: Image, bg: readonly number[], exclude: readonly Rect[]): Rect | null {
  let minX = Infinity, minY = Infinity, maxX = -1, maxY = -1;
  for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
    const i = (y * img.width + x) * 3;
    if (Math.abs(img.rgb[i]! - bg[0]!) <= 16 && Math.abs(img.rgb[i + 1]! - bg[1]!) <= 16 && Math.abs(img.rgb[i + 2]! - bg[2]!) <= 16) continue;
    if (exclude.some((r) => x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height)) continue;
    minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
  }
  return maxX < 0 ? null : { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
}

/** 判定 X(kke): パスワードが現れないことと、secretProbe の一致が 0 件。 */
async function judgeX(h: AppHandle): Promise<{ leaks: string[]; probe: unknown; matches: number; issued: number }> {
  const leaks = await h.findLeaks(kkeSecrets(account!));
  const html = await h.page.evaluate(() => document.documentElement.outerHTML + '\n' + [...document.querySelectorAll('[title]')].map((e) => e.getAttribute('title')).join('\n'));
  const text = [html, h.consoleLines.join('\n'), h.processOutput.join('')].join('\n');
  const probe = (await h.app.evaluate((_e, input) => (globalThis as unknown as { __siteVantageTest: { secretProbe(i: string): Record<string, { issued: number; matches: number }> } }).__siteVantageTest.secretProbe(input), text)) as Record<string, { issued: number; matches: number }>;
  return { leaks, probe, matches: Object.values(probe).reduce((s, v) => s + v.matches, 0), issued: Object.values(probe).reduce((s, v) => s + v.issued, 0) };
}

test('FT-44 実 IVION でサイトの一覧に RVCテスト２が出て絞り込める', async () => {
  const h = await login('FT-44');
  await h.testId('site-row').first().waitFor();
  const rows = await h.testId('site-row').allInnerTexts();
  await h.testId('site-filter').fill('rvc');
  const filtered = await h.testId('site-row').allInnerTexts();
  log('FT-44', { count: rows.length, hasSite: rows.includes(account!.site), filtered });
  expect.soft(rows).toContain(account!.site);
  // 並びはアプリの照合(JA_ENV で起こすので ja。漢字は JIS の順)で比べる。試験の側は C.utf8 なので localeCompare の既定ではコードポイントの順になり合わない。
  const collator = new Intl.Collator('ja');
  expect.soft(rows).toEqual([...rows].sort((a, b) => collator.compare(a, b)));
  expect.soft(filtered.length).toBeGreaterThan(0);
  expect.soft(filtered.every((r) => r.toLowerCase().includes('rvc'))).toBe(true);
  expect.soft(filtered).toContain(account!.site);
});

test('FT-53 実 IVION のサイト RVCテスト２の点群が描かれる', async () => {
  const h = await login('FT-53');
  const empty = (await h.canvasShot()).image;
  await h.openSite(account!.site);
  await expect.poll(() => h.drawnPoints(), { timeout: 300_000, intervals: [1000] }).toBeGreaterThan(0);
  await h.page.waitForTimeout(60_000);
  const shot = await h.canvasShot();
  await h.openLeftSection('site');
  await h.shot('drawn');
  const r = { drawn: await h.drawnPoints(), status: await h.testId('view-drawn').locator('xpath=..').innerText(), failed: (await h.testId('view-failed').count()) > 0 ? await h.testId('view-failed').innerText() : null, rows: await h.testId('dataset-row').allInnerTexts(), info: await h.testId('site-info').innerText(), sd: stdev(shot.image), d: D(empty, shot.image), blocked: await h.blocked(), renderer: await h.webglRenderer() };
  const x = await judgeX(h);
  log('FT-53', { ...r, x });
  expect.soft(r.drawn).toBeGreaterThan(0);
  expect.soft(r.drawn).toBeLessThanOrEqual(8_000_000);
  expect.soft(r.sd).toBeGreaterThanOrEqual(5);
  expect.soft(r.d).toBeGreaterThanOrEqual(2);
  expect.soft(r.info).toContain(account!.site);
  expect.soft(r.info).toMatch(/総点数\s+[\d,]+/);
  expect.soft(r.info).toMatch(/範囲\s+[\d.]+ × [\d.]+ × [\d.]+ m/);
  expect.soft(r.blocked).toBe(0);
  expect.soft(x.leaks).toEqual([]);
  expect.soft(x.matches).toBe(0);
  expect.soft(x.issued).toBeGreaterThan(0);
});

test('FT-50 実 IVION でデータセットの一覧と切り替えが効く', async () => {
  const h = await login('FT-50');
  await openRvc(h);
  await settle(h);
  await waitStill(h);
  const headOf = () => h.testId('dataset-list').locator('xpath=preceding-sibling::div[contains(@class,"panel-head")][1]').innerText();
  await h.openLeftSection('site');
  // site-info はサイトの節を開いているあいだに読む(左の節は 1 つしか開かず、閉じた節の innerText は改行の無い連結になる)。
  const info = await h.testId('site-info').innerText();
  await h.openLeftSection('dataset');
  const before = { rows: await h.testId('dataset-row').allInnerTexts(), head: await headOf(), info, drawn: await h.drawnPoints() };
  const shot0 = (await h.canvasShot()).image;
  const toggle = h.testId('dataset-toggle').first();
  const toggledLabel = await toggle.locator('xpath=..').innerText();
  await toggle.uncheck();
  await settle(h);
  await waitStill(h);
  const after = { head: await headOf(), drawn: await h.drawnPoints() };
  const shot1 = (await h.canvasShot()).image;
  await h.shot('toggled-off');
  await toggle.check();
  const hm = /\((\d+) \/ (\d+)\)/.exec(before.head);
  const im = /表示 (\d+) \/ 全 (\d+)/.exec(before.info);
  const am = /\((\d+) \/ (\d+)\)/.exec(after.head);
  log('FT-50', { before, toggledLabel, after, d: D(shot0, shot1) });
  expect.soft(before.rows.length).toBeGreaterThan(0);
  expect.soft(hm?.slice(1)).toEqual(im?.slice(1));
  expect.soft(before.info).toMatch(/名前\s+\S/);
  expect.soft(before.info).toMatch(/ID\s+\d+/);
  expect.soft(before.info).toMatch(/総点数\s+[\d,]+/);
  expect.soft(before.info).toMatch(/範囲\s+[\d.]+ × /);
  expect.soft(Number(am?.[1])).toBe(Number(hm?.[1]) - 1);
  // 点数の減少が必須、画の差は補助(外したデータセットが全体表示で小さく隠れることがあるので大きさを問わない)。
  expect.soft(after.drawn).toBeLessThan(before.drawn);
  expect.soft(D(shot0, shot1)).toBeGreaterThan(0);
});

// FT-62 は密なデータを偽 IVION で作る形にしたので ft-view.spec.ts へ移した(2026-11-03)。

test('FT-70 実データで視点の操作が効き、読み足しで点数が変わる', async () => {
  const h = await login('FT-70');
  await openRvc(h);
  await settle(h);
  await waitStill(h);
  const s0 = (await h.canvasShot()).image;
  await wheel(h, 5);
  await h.page.waitForTimeout(60_000);
  const s1 = (await h.canvasShot()).image;
  const drawn1 = await h.drawnPoints();
  await dragCanvas(h, 200, 0);
  await h.testId('view-canvas').click();
  await hold(h, ['w'], 2000);
  await waitStill(h);
  const s2 = (await h.canvasShot()).image;
  const drawn2 = await h.drawnPoints();
  await h.testId('view-fit').click();
  await settle(h);
  await waitStill(h);
  const s3 = await h.canvasShot();
  await h.shot('fit');
  // 3D の背景は表示の設定の背景(既定は黒)でテーマの --app-bg ではないので、全体を表示した画の最も多い色を背景とする。帯は canvas に重なるので、帯のボタン(view-kind-cloud・view-crop)の高さの帯状の範囲を幅いっぱいで除く。
  const bg = dominantColor(s3.image);
  const origin = (await h.testId('view-canvas').boundingBox())!;
  const exclude = [...s3.exclude];
  for (const id of ['view-kind-cloud', 'view-crop']) {
    const b = await h.testId(id).boundingBox();
    if (b !== null) exclude.push({ x: 0, y: Math.floor(b.y - origin.y) - 4, width: s3.image.width, height: Math.ceil(b.height) + 9 });
  }
  const box = nonBackground(s3.image, bg, exclude);
  const r = { d01: D(s0, s1), d12: D(s1, s2), d23: D(s2, s3.image), drawn1, drawn2, drawn3: await h.drawnPoints(), box, w: s3.image.width, h: s3.image.height };
  log('FT-70', r);
  expect.soft(r.d01).toBeGreaterThanOrEqual(2);
  expect.soft(r.d12).toBeGreaterThanOrEqual(2);
  expect.soft(r.d23).toBeGreaterThanOrEqual(2);
  for (const d of [drawn1, drawn2, r.drawn3]) {
    expect.soft(d).toBeGreaterThan(0);
    expect.soft(d).toBeLessThanOrEqual(8_000_000);
  }
  expect.soft(box !== null && box.x > 0 && box.y > 0 && box.x + box.width < r.w && box.y + box.height < r.h).toBe(true);
});
void readFileSync;
