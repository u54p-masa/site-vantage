// 機能試験 FT-400〜FT-421・FT-423(test-functional/crop.yml。点群のクロップ表示)。FT-422 は POI の表示が無いので流さない。
// 3D の見た目は SwiftShader(ソフトウェア描画)のスクリーンショットで判定する。共通の手順は test-functional.md §2.7。
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { FakeIvion } from './fake-ivion/server.ts';
import { nodeBox } from './fake-ivion/cloud.ts';
import { type AppHandle, type LaunchOptions, AppHandle as Handle } from './support/app.ts';
import { B, CJK, D, JA_ENV, N, center, dragCanvas, hold, loginExisting, settingsOf, waitStill, wheel } from './support/ft.ts';
import { GREEN, RED, type Image } from './support/pixels.ts';

interface Box3 {
  readonly center: readonly number[];
  readonly size: readonly number[];
  readonly yaw: number;
}
interface H {
  readonly kind: string;
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly onScreen: boolean;
}
interface ProbeCrop {
  readonly box: Box3 | null;
  readonly handles: readonly H[];
}
interface P {
  x: number;
  y: number;
}

let fake: FakeIvion | null = null;
const apps: AppHandle[] = [];

async function start(o: LaunchOptions): Promise<AppHandle> {
  const h = new Handle({ ...o, extraEnv: { ...JA_ENV, ...o.extraEnv } });
  rmSync(h.workDir, { recursive: true, force: true });
  await h.launch();
  // クロップのスイッチは断面の区画に在る(機能設計 §21.11)。区画は設定に残るので、起動し直しても断面の区画が出る。
  await h.openSection('clip');
  apps.push(h);
  return h;
}
async function fresh(id: string): Promise<AppHandle> {
  for (const a of apps.splice(0)) await a.cleanup();
  await fake?.stop();
  fake = await FakeIvion.start();
  const app = await start({ caseId: id });
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  return app;
}
async function opened(app: AppHandle, site: string): Promise<void> {
  await app.openSite(site);
  await app.waitSettled();
  await waitStill(app);
}
/** 手順 C。B0 を返す。 */
async function stepC(app: AppHandle): Promise<Box3> {
  await app.testId('crop-toggle').check();
  await app.testId('view-cropping').waitFor();
  await waitStill(app);
  return (await probe(app))!.box!;
}
/** 再起動の後: インスタンスを選び、要ればログインする。 */
async function reselect(app: AppHandle, name = 'inst1'): Promise<void> {
  await app.selectInstance(name);
  await expect(app.testId('site-list').or(app.testId('login-start'))).toBeVisible();
  if ((await app.testId('site-list').count()) === 0) {
    await app.testId('login-start').click();
    let urls: string[] = [];
    await expect.poll(async () => (urls = await app.takeOpenedUrls()).length).toBe(1);
    fake!.authorize(urls[0]!);
    await app.testId('site-list').waitFor();
  }
}

test.afterEach(async () => {
  for (const a of apps.splice(0)) await a.cleanup();
  await fake?.stop();
  fake = null;
});

const log = (id: string, o: unknown): void => console.log(`[${id}] ${JSON.stringify(o)}`);
const probe = (a: AppHandle): Promise<ProbeCrop | null> => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer?: { crop(): ProbeCrop | null } }).__siteVantageTestRenderer?.crop() ?? null);
const hd = (c: ProbeCrop, id: string): H => {
  const h = c.handles.find((x) => x.id === id);
  if (h === undefined) throw new Error(`handle ${id} がありません: ${c.handles.map((x) => x.id).join(',')}`);
  return h;
};
const lo = (b: Box3, a: number): number => b.center[a]! - b.size[a]! / 2;
const hi = (b: Box3, a: number): number => b.center[a]! + b.size[a]! / 2;
const same = (a: Box3 | null | undefined, b: Box3 | null | undefined): boolean =>
  a != null && b != null && [0, 1, 2].every((i) => Math.abs(a.center[i]! - b.center[i]!) <= 0.01 && Math.abs(a.size[i]! - b.size[i]!) <= 0.01) && Math.abs(a.yaw - b.yaw) <= 0.001;
const r3 = (b: Box3 | null | undefined): unknown => (b == null ? b : { c: b.center.map((v) => +v.toFixed(4)), s: b.size.map((v) => +v.toFixed(4)), yaw: +b.yaw.toFixed(5) });

async function origin(app: AppHandle): Promise<P> {
  const b = (await app.testId('view-canvas').boundingBox())!;
  return { x: b.x, y: b.y };
}
/** D: 取っ手の位置(canvas の px)で押し、先まで 10 回に分けて動かして離す。up=false なら離さない。 */
async function drag(app: AppHandle, from: P, to: P, up = true): Promise<void> {
  const o = await origin(app);
  await app.page.mouse.move(o.x + from.x, o.y + from.y);
  await app.page.mouse.down();
  for (let i = 1; i <= 10; i++) await app.page.mouse.move(o.x + from.x + ((to.x - from.x) * i) / 10, o.y + from.y + ((to.y - from.y) * i) / 10);
  if (up) await app.page.mouse.up();
}
/** face:<axis>+ を n 割の所まで D の先。 */
function fracTarget(c: ProbeCrop, axis: 'x' | 'y' | 'z', n: number): P {
  const plus = hd(c, `face:${axis}+`);
  const minus = hd(c, `face:${axis}-`);
  return { x: minus.x + (plus.x - minus.x) * n, y: minus.y + (plus.y - minus.y) * n };
}
async function dragFrac(app: AppHandle, axis: 'x' | 'y' | 'z', n: number, up = true): Promise<void> {
  const c = (await probe(app))!;
  await drag(app, hd(c, `face:${axis}+`), fracTarget(c, axis, n), up);
}
/** どの取っ手からも最も離れた canvas の点(canvas の px)。状態行と全体を表示は避ける。 */
async function freePoint(app: AppHandle): Promise<P & { dist: number }> {
  const c = (await probe(app)) ?? { box: null, handles: [] };
  const box = (await app.testId('view-canvas').boundingBox())!;
  let best = { x: box.width / 2, y: box.height / 2, dist: -1 };
  for (let y = 60; y <= box.height - 60; y += 20) {
    for (let x = 40; x <= box.width - 40; x += 20) {
      const dist = c.handles.length === 0 ? 1e9 : Math.min(...c.handles.map((h) => Math.hypot(h.x - x, h.y - y)));
      if (dist > best.dist) best = { x, y, dist };
    }
  }
  return best;
}
const toPage = async (app: AppHandle, p: P): Promise<P> => {
  const o = await origin(app);
  return { x: o.x + p.x, y: o.y + p.y };
};
const cropsOf = (app: AppHandle): any[] => settingsOf(app)?.['crops'] ?? [];
const idOf = (app: AppHandle, url: string): string | undefined => (settingsOf(app)?.['instances'] as any[] | undefined)?.find((i) => i.url === url)?.id;
const greenReads = (since: number): number => fake!.records.slice(since).filter((r) => r.dataset === 'D2' && r.file === 'octree.bin' && r.method === 'GET').length;
/** 口 C(キャッシュ。test-functional.md §2.7)の cloud の数。 */
const cloudStats = (app: AppHandle): Promise<{ hits: number; fetches: number; writes: number }> =>
  app.app.evaluate(() => (globalThis as unknown as { __siteVantageTest: { cacheStats(): { cloud: { hits: number; fetches: number; writes: number } } } }).__siteVantageTest.cacheStats().cloud);
/** サイトの情報の文。サイトの情報の区画を開いて読み、断面の区画へ戻す(機能設計 §21.3・§21.11)。 */
const siteInfoText = async (app: AppHandle): Promise<string> => {
  await app.openLeftSection('site');
  const text = await app.testId('site-info').innerText();
  await app.openSection('clip');
  return text;
};
const extent = async (app: AppHandle): Promise<string> => /([\d.]+ × [\d.]+ × [\d.]+)/.exec(await siteInfoText(app))?.[1] ?? '';
const fit = async (app: AppHandle): Promise<void> => {
  await app.testId('view-fit').click();
  await app.waitSettled();
  await waitStill(app);
};
/** 中心 n×n の平均色。 */
function avg(img: Image, x: number, y: number, n: number): number[] {
  const s: [number, number, number] = [0, 0, 0];
  let k = 0;
  const h = Math.floor(n / 2);
  for (let dy = -h; dy <= h; dy++)
    for (let dx = -h; dx <= h; dx++) {
      const px = Math.round(x) + dx;
      const py = Math.round(y) + dy;
      if (px < 0 || py < 0 || px >= img.width || py >= img.height) continue;
      const i = (py * img.width + px) * 3;
      s[0] += img.rgb[i]!;
      s[1] += img.rgb[i + 1]!;
      s[2] += img.rgb[i + 2]!;
      k++;
    }
  return s.map((v) => Math.round(v / k));
}
const cursorOf = (app: AppHandle): Promise<string> => app.testId('view-canvas').evaluate((el) => getComputedStyle(el).cursor);

test('FT-400 クロップを入れるとサイトの箱が出て状態行に「クロップ中」、切ると戻る', async () => {
  const app = await fresh('FT-400');
  await opened(app, 'Alpha 現場');
  const renderer = await app.webglRenderer();
  const before = { toggleEnabled: await app.testId('crop-toggle').isEnabled(), checked: await app.testId('crop-toggle').isChecked(), resetEnabled: await app.testId('crop-reset').isEnabled(), cropping: await app.testId('view-cropping').count() };
  await app.testId('crop-toggle').check();
  await app.testId('view-cropping').waitFor();
  const text = await app.testId('view-cropping').innerText();
  const drawnBox = (await app.testId('view-drawn').boundingBox())!;
  const cropBox = (await app.testId('view-cropping').boundingBox())!;
  const c = (await probe(app))!;
  const counts = { corner: c.handles.filter((h) => h.kind === 'corner').length, face: c.handles.filter((h) => h.kind === 'face').length, axis: c.handles.filter((h) => h.kind === 'axis').length, arc: c.handles.filter((h) => h.kind === 'arc').length };
  const crops1 = cropsOf(app);
  const f1 = idOf(app, fake!.F1);
  await app.waitSettled();
  await waitStill(app);
  const on = { drawn: await app.drawnPoints(), red: await N(app, RED), green: await N(app, GREEN), reset: await app.testId('crop-reset').isEnabled() };
  await app.shot('on');
  await app.testId('crop-toggle').uncheck();
  await app.waitSettled();
  await waitStill(app);
  const off = { cropping: await app.testId('view-cropping').count(), box: (await probe(app))?.box, reset: await app.testId('crop-reset').isEnabled(), crops: cropsOf(app), green: await N(app, GREEN), checked: await app.testId('crop-toggle').isChecked() };
  await app.shot('off');
  log('FT-400', { renderer, before, text, order: [drawnBox.x, cropBox.x], box: r3(c.box), counts, crops1: crops1.map((r) => ({ ...r, box: r3(r.box), f1: r.instanceId === f1 })), on, off });
  expect.soft(before).toEqual({ toggleEnabled: true, checked: false, resetEnabled: false, cropping: 0 });
  expect.soft(same(c.box, { center: [28, 8, 8], size: [56, 16, 16], yaw: 0 })).toBe(true);
  expect.soft(counts).toMatchObject({ corner: 8, face: 6, axis: 3 });
  expect.soft(text).toBe('クロップ中');
  expect.soft(cropBox.x).toBeGreaterThan(drawnBox.x + drawnBox.width - 1);
  expect.soft(on.drawn).toBe(18_000);
  expect.soft(on.reset).toBe(true);
  expect.soft(on.red).toBeGreaterThan(0);
  expect.soft(on.green).toBeGreaterThan(0);
  expect.soft(crops1.length).toBe(1);
  expect.soft(crops1[0]?.instanceId).toBe(f1);
  expect.soft(crops1[0]?.siteId).toBe(101);
  expect.soft(same(crops1[0]?.box, c.box)).toBe(true);
  expect.soft(off.cropping).toBe(0);
  expect.soft(off.box ?? null).toBeNull();
  expect.soft(off.reset).toBe(false);
  expect.soft(off.crops.length).toBe(0);
  expect.soft(off.green).toBeGreaterThan(0);
});

test('FT-401 入れたときの箱は見ている範囲を囲み、サイトが見えない視点ではサイトの箱', async () => {
  const app = await fresh('FT-401');
  await opened(app, 'Alpha 現場');
  const br = (await B(app, RED))!;
  const o = await origin(app);
  const at = { x: o.x + br.x + br.width / 2, y: o.y + br.y + br.height / 2 };
  let steps = 0;
  for (; steps < 30; steps++) {
    if ((await N(app, GREEN)) === 0) break;
    await wheel(app, 1, at);
    await waitStill(app, 5_000);
  }
  await app.waitSettled();
  await waitStill(app);
  const greenAfter = await N(app, GREEN);
  await app.shot('near');
  await app.testId('crop-toggle').check();
  await app.testId('view-cropping').waitFor();
  const near = (await probe(app))!.box!;
  await app.shot('near-crop');
  await app.testId('crop-toggle').uncheck();
  await fit(app);
  const fp = await toPage(app, await freePoint(app));
  await dragCanvas(app, 0, 5_000, { from: fp });
  await waitStill(app);
  let r = { red: await N(app, RED), green: await N(app, GREEN), dir: 'down' };
  if (r.red > 0 || r.green > 0) {
    await dragCanvas(app, 0, -10_000, { from: fp });
    await waitStill(app);
    r = { red: await N(app, RED), green: await N(app, GREEN), dir: 'up' };
  }
  await app.shot('away');
  await app.testId('crop-toggle').check();
  await app.testId('view-cropping').waitFor();
  const away = (await probe(app))!.box!;
  await app.shot('away-crop');
  const inside = [0, 1, 2].every((a) => lo(near, a) >= -0.001 && hi(near, a) <= [56, 16, 16][a]! + 0.001);
  log('FT-401', { steps, greenAfter, near: r3(near), inside, xHi: hi(near, 0), r, away: r3(away) });
  expect.soft(greenAfter).toBe(0);
  expect.soft(inside).toBe(true);
  expect.soft(hi(near, 0)).toBeLessThan(56);
  expect.soft(near.yaw).toBe(0);
  expect.soft(Math.min(...near.size)).toBeGreaterThanOrEqual(0.1);
  expect.soft(r.red + r.green).toBe(0);
  expect.soft(same(away, { center: [28, 8, 8], size: [56, 16, 16], yaw: 0 })).toBe(true);
});

test('FT-402 サイトを開いていない間とサイトの箱が無い間はクロップを入れられない', async () => {
  const app = await fresh('FT-402');
  const h1 = fake!.inject({ dataset: 'D1', path: '/api/site/101/affine_ref_sys', action: { type: 'hold' } });
  const h2 = fake!.inject({ dataset: 'D2', path: '/api/site/101/affine_ref_sys', action: { type: 'hold' } });
  const s0 = { toggleDisabled: await app.testId('crop-toggle').isDisabled(), resetDisabled: await app.testId('crop-reset').isDisabled() };
  await app.testId('crop-toggle').click({ force: true });
  await app.page.waitForTimeout(500);
  const s0b = { checked: await app.testId('crop-toggle').isChecked(), cropping: await app.testId('view-cropping').count() };
  await app.openSite('Alpha 現場');
  await h1.waitHeld(1);
  await h2.waitHeld(1);
  await app.page.waitForTimeout(1_000);
  const s1 = { extent: await extent(app), info: (await siteInfoText(app)).replace(/\n/g, ' | '), toggleDisabled: await app.testId('crop-toggle').isDisabled(), resetDisabled: await app.testId('crop-reset').isDisabled() };
  await app.testId('crop-toggle').click({ force: true });
  await app.page.waitForTimeout(500);
  const s1b = { checked: await app.testId('crop-toggle').isChecked(), cropping: await app.testId('view-cropping').count() };
  await app.shot('held');
  h1.release();
  await expect.poll(() => extent(app)).not.toBe('');
  const s2 = { extent: await extent(app), toggleEnabled: await app.testId('crop-toggle').isEnabled(), resetDisabled: await app.testId('crop-reset').isDisabled(), crops: cropsOf(app) };
  await app.shot('d1');
  h2.release();
  log('FT-402', { s0, s0b, s1, s1b, s2 });
  expect.soft(s0).toEqual({ toggleDisabled: true, resetDisabled: true });
  expect.soft(s0b).toEqual({ checked: false, cropping: 0 });
  expect.soft(s1.extent).toBe('');
  expect.soft(s1.toggleDisabled).toBe(true);
  expect.soft(s1.resetDisabled).toBe(true);
  expect.soft(s1b).toEqual({ checked: false, cropping: 0 });
  expect.soft(s2.toggleEnabled).toBe(true);
  expect.soft(s2.resetDisabled).toBe(true);
  expect.soft(s2.crops).toEqual([]);
});

test('FT-403 面の丸のドラッグでその面だけが動き、ドラッグ中から箱の外を描かず、離した時に保存する', async () => {
  const app = await fresh('FT-403');
  await opened(app, 'Alpha 現場');
  const b0 = await stepC(app);
  await dragFrac(app, 'x', 0.3, false);
  await app.page.waitForTimeout(500);
  const mid = { box: (await probe(app))!.box!, green: await N(app, GREEN), crops: cropsOf(app) };
  await app.shot('dragging');
  await app.page.mouse.up();
  await app.waitSettled();
  await waitStill(app);
  const b1 = (await probe(app))!.box!;
  const after = { crops: cropsOf(app), drawn: await app.drawnPoints(), red: await N(app, RED), green: await N(app, GREEN) };
  await app.shot('released');
  await dragFrac(app, 'z', 0.5);
  const b2 = (await probe(app))!.box!;
  await app.shot('z');
  log('FT-403', { b0: r3(b0), mid: { box: r3(mid.box), xHi: hi(mid.box, 0), green: mid.green, crops: mid.crops.map((r: any) => r3(r.box)) }, b1: r3(b1), after: { ...after, crops: after.crops.map((r: any) => r3(r.box)) }, b2: r3(b2) });
  expect.soft(hi(mid.box, 0)).toBeGreaterThan(16);
  expect.soft(hi(mid.box, 0)).toBeLessThan(40);
  expect.soft(mid.green).toBe(0);
  expect.soft(same(mid.crops[0]?.box, b0)).toBe(true);
  expect.soft(Math.abs(lo(b1, 0) - lo(b0, 0))).toBeLessThanOrEqual(0.01);
  expect.soft(hi(b1, 0)).toBeLessThan(hi(b0, 0) - 0.01);
  for (const a of [1, 2]) {
    expect.soft(Math.abs(b1.center[a]! - b0.center[a]!)).toBeLessThanOrEqual(0.01);
    expect.soft(Math.abs(b1.size[a]! - b0.size[a]!)).toBeLessThanOrEqual(0.01);
  }
  expect.soft(Math.abs(b1.yaw - b0.yaw)).toBeLessThanOrEqual(0.001);
  expect.soft(same(after.crops[0]?.box, b1)).toBe(true);
  expect.soft(after.drawn).toBe(9_000);
  expect.soft(after.red).toBeGreaterThan(0);
  expect.soft(after.green).toBe(0);
  expect.soft(hi(b2, 2)).toBeLessThan(hi(b1, 2) - 0.01);
  expect.soft(Math.abs(lo(b2, 2) - lo(b1, 2))).toBeLessThanOrEqual(0.01);
  for (const a of [0, 1]) expect.soft(Math.abs(b2.center[a]! - b1.center[a]!) + Math.abs(b2.size[a]! - b1.size[a]!)).toBeLessThanOrEqual(0.02);
  expect.soft(Math.abs(b2.yaw - b1.yaw)).toBeLessThanOrEqual(0.001);
});

test('FT-404 面を向かいの面の先まで引いても辺は下限 0.1 m で止まる', async () => {
  const app = await fresh('FT-404');
  await opened(app, 'Alpha 現場');
  const b0 = await stepC(app);
  let c = (await probe(app))!;
  let plus = hd(c, 'face:x+');
  let minus = hd(c, 'face:x-');
  await drag(app, plus, { x: minus.x + (minus.x - plus.x), y: minus.y + (minus.y - plus.y) });
  const b1 = (await probe(app))!.box!;
  const crops1 = cropsOf(app);
  c = (await probe(app))!;
  plus = hd(c, 'face:z+');
  minus = hd(c, 'face:z-');
  await drag(app, plus, { x: minus.x + (minus.x - plus.x), y: minus.y + (minus.y - plus.y) });
  await app.page.waitForTimeout(500);
  const b2 = (await probe(app))!.box!;
  const crops2 = cropsOf(app);
  const s = { cropping: await app.testId('view-cropping').count(), notice: await app.testId('notice-bar').count() };
  await app.shot('min');
  log('FT-404', { b0: r3(b0), b1: r3(b1), crops1: crops1.map((r: any) => r3(r.box)), b2: r3(b2), crops2: crops2.map((r: any) => r3(r.box)), s });
  expect.soft(Math.abs(b1.size[0]! - 0.1)).toBeLessThanOrEqual(0.001);
  expect.soft(Math.abs(lo(b1, 0) - lo(b0, 0))).toBeLessThanOrEqual(0.01);
  for (const a of [1, 2]) expect.soft(Math.abs(b1.center[a]! - b0.center[a]!) + Math.abs(b1.size[a]! - b0.size[a]!)).toBeLessThanOrEqual(0.02);
  expect.soft(Math.abs(b1.yaw - b0.yaw)).toBeLessThanOrEqual(0.001);
  expect.soft(same(crops1[0]?.box, b1)).toBe(true);
  expect.soft(Math.abs(b2.size[2]! - 0.1)).toBeLessThanOrEqual(0.001);
  expect.soft(Math.abs(lo(b2, 2) - lo(b1, 2))).toBeLessThanOrEqual(0.01);
  expect.soft(same(crops2[0]?.box, b2)).toBe(true);
  expect.soft(Math.min(...(crops2[0]?.box.size ?? [0]))).toBeGreaterThanOrEqual(0.1);
  expect.soft(s).toEqual({ cropping: 1, notice: 0 });
});

test('FT-405 角の四角のドラッグで水平の 2 辺が同時に変わり、高さと対角の鉛直の辺は動かない', async () => {
  const app = await fresh('FT-405');
  await opened(app, 'Alpha 現場');
  const b0 = await stepC(app);
  const c = (await probe(app))!;
  const corners = c.handles.filter((h) => h.kind === 'corner' && h.id.endsWith('+'));
  const h = corners.sort((a, b) => b.x + b.y - (a.x + a.y))[0]!;
  await drag(app, h, { x: h.x - 80, y: h.y - 40 });
  const b1 = (await probe(app))!.box!;
  const crops = cropsOf(app);
  await app.shot('corner');
  const sx = h.id[7] === '+' ? 1 : -1;
  const sy = h.id[8] === '+' ? 1 : -1;
  const opp = (b: Box3): number[] => {
    const lx = (-sx * b.size[0]!) / 2;
    const ly = (-sy * b.size[1]!) / 2;
    return [b.center[0]! + lx * Math.cos(b.yaw) - ly * Math.sin(b.yaw), b.center[1]! + lx * Math.sin(b.yaw) + ly * Math.cos(b.yaw)];
  };
  const o0 = opp(b0);
  const o1 = opp(b1);
  log('FT-405', { h, corners: corners.map((x) => x.id), b0: r3(b0), b1: r3(b1), o0, o1, crops: crops.map((r: any) => r3(r.box)) });
  expect.soft(Math.abs(b1.size[0]! - b0.size[0]!)).toBeGreaterThanOrEqual(0.05);
  expect.soft(Math.abs(b1.size[1]! - b0.size[1]!)).toBeGreaterThanOrEqual(0.05);
  expect.soft(Math.abs(b1.size[2]! - b0.size[2]!)).toBeLessThanOrEqual(0.01);
  expect.soft(Math.abs(b1.center[2]! - b0.center[2]!)).toBeLessThanOrEqual(0.01);
  expect.soft(Math.abs(b1.yaw - b0.yaw)).toBeLessThanOrEqual(0.001);
  expect.soft(Math.abs(o1[0]! - o0[0]!)).toBeLessThanOrEqual(0.01);
  expect.soft(Math.abs(o1[1]! - o0[1]!)).toBeLessThanOrEqual(0.01);
  expect.soft(same(crops[0]?.box, b1)).toBe(true);
});

test('FT-406 軸の線のドラッグで箱がその軸に沿って平行に動く', async () => {
  const app = await fresh('FT-406');
  await opened(app, 'Alpha 現場');
  const b0 = await stepC(app);
  let c = (await probe(app))!;
  const ax = hd(c, 'axis:x');
  const fx = hd(c, 'face:x+');
  const len = Math.hypot(fx.x - ax.x, fx.y - ax.y);
  await drag(app, ax, { x: ax.x + ((fx.x - ax.x) / len) * 60, y: ax.y + ((fx.y - ax.y) / len) * 60 });
  const b1 = (await probe(app))!.box!;
  c = (await probe(app))!;
  const az = hd(c, 'axis:z');
  await drag(app, az, { x: az.x, y: az.y - 60 });
  const b2 = (await probe(app))!.box!;
  const crops = cropsOf(app);
  await app.shot('axis');
  log('FT-406', { ax, fx, az, b0: r3(b0), b1: r3(b1), b2: r3(b2), crops: crops.map((r: any) => r3(r.box)) });
  expect.soft(Math.abs(b1.center[0]! - b0.center[0]!)).toBeGreaterThan(0.01);
  expect.soft(Math.abs(b1.center[1]! - b0.center[1]!) + Math.abs(b1.center[2]! - b0.center[2]!)).toBeLessThanOrEqual(0.02);
  expect.soft(same({ ...b1, center: b0.center }, b0)).toBe(true);
  expect.soft(Math.abs(b2.center[2]! - b1.center[2]!)).toBeGreaterThan(0.01);
  expect.soft(Math.abs(b2.center[0]! - b1.center[0]!) + Math.abs(b2.center[1]! - b1.center[1]!)).toBeLessThanOrEqual(0.02);
  expect.soft(same({ ...b2, center: b1.center }, b1)).toBe(true);
  expect.soft(same(crops[0]?.box, b2)).toBe(true);
});

/** FT-407 の手順の arc を探して回す。 */
async function rotateArc(app: AppHandle): Promise<{ arcs: number; tries: number }> {
  let c = (await probe(app))!;
  let tries = 0;
  while (c.handles.filter((h) => h.kind === 'arc').length === 0 && tries < 3) {
    const fp = await toPage(app, await freePoint(app));
    await dragCanvas(app, 0, 100, { from: fp });
    await waitStill(app);
    c = (await probe(app))!;
    tries++;
  }
  const arcs = c.handles.filter((h) => h.kind === 'arc');
  if (arcs.length > 0) await drag(app, arcs[0]!, { x: arcs[0]!.x + 80, y: arcs[0]!.y });
  return { arcs: arcs.length, tries };
}

test('FT-407 回転の円弧のドラッグで箱が鉛直の軸の周りに回り、回した後の軸の線は箱の軸に沿って動かす', async () => {
  const app = await fresh('FT-407');
  await opened(app, 'Alpha 現場');
  const b0 = await stepC(app);
  const r = await rotateArc(app);
  const b1 = (await probe(app))!.box!;
  const crops = cropsOf(app);
  await app.shot('rotated');
  const c = (await probe(app))!;
  const ax = hd(c, 'axis:x');
  const fx = hd(c, 'face:x+');
  const len = Math.hypot(fx.x - ax.x, fx.y - ax.y);
  await drag(app, ax, { x: ax.x + ((fx.x - ax.x) / len) * 60, y: ax.y + ((fx.y - ax.y) / len) * 60 });
  const b2 = (await probe(app))!.box!;
  await app.shot('moved');
  const dx = b2.center[0]! - b1.center[0]!;
  const dy = b2.center[1]! - b1.center[1]!;
  const dz = b2.center[2]! - b1.center[2]!;
  const along = dx * Math.cos(b1.yaw) + dy * Math.sin(b1.yaw);
  const ortho = Math.hypot(-dx * Math.sin(b1.yaw) + dy * Math.cos(b1.yaw), dz);
  log('FT-407', { r, b0: r3(b0), b1: r3(b1), crops: crops.map((x: any) => r3(x.box)), b2: r3(b2), along, ortho });
  expect.soft(r.arcs).toBe(1);
  expect.soft(Math.abs(b1.yaw - b0.yaw)).toBeGreaterThanOrEqual(0.05);
  expect.soft(b1.yaw > -Math.PI && b1.yaw <= Math.PI).toBe(true);
  expect.soft(same({ ...b1, yaw: b0.yaw }, b0)).toBe(true);
  expect.soft(Math.abs((crops[0]?.box.yaw ?? 99) - b1.yaw)).toBeLessThanOrEqual(0.001);
  expect.soft(Math.abs(along)).toBeGreaterThan(0.01);
  expect.soft(ortho).toBeLessThanOrEqual(Math.abs(along) * 0.01);
});

test('FT-408 取っ手の外の左ドラッグ、Shift + 左・右ドラッグ、ホイール、移動のキーは視点を動かし箱を変えない', async () => {
  const app = await fresh('FT-408');
  await opened(app, 'Alpha 現場');
  const b0 = await stepC(app);
  const results: { op: string; d: number; same: boolean; crops: boolean; dist?: number; onScreen?: boolean }[] = [];
  const check = async (op: string, act: () => Promise<void>, dist?: number, onScreen?: boolean): Promise<void> => {
    const before = (await app.canvasShot()).image;
    await act();
    await waitStill(app);
    const after = (await app.canvasShot()).image;
    results.push({ op, d: +D(before, after).toFixed(2), same: same((await probe(app))!.box, b0), crops: same(cropsOf(app)[0]?.box, b0), ...(dist === undefined ? {} : { dist }), ...(onScreen === undefined ? {} : { onScreen }) });
  };
  const fp = await freePoint(app);
  await check('left', async () => dragCanvas(app, 100, 0, { from: await toPage(app, fp) }), fp.dist);
  // 手順 2・3: face:x+ の onScreen が偽なら全体を表示で戻す(箱は変えない)。
  const visibleFace = async (): Promise<H & { refit: boolean }> => {
    const f = hd((await probe(app))!, 'face:x+');
    if (f.onScreen) return { ...f, refit: false };
    await fit(app);
    return { ...hd((await probe(app))!, 'face:x+'), refit: true };
  };
  let fx = await visibleFace();
  await check('shift-left' + (fx.refit ? '(fit)' : ''), async () => dragCanvas(app, 100, 0, { from: await toPage(app, fx), shift: true }), undefined, fx.onScreen);
  fx = await visibleFace();
  await check('right' + (fx.refit ? '(fit)' : ''), async () => dragCanvas(app, 0, 100, { from: await toPage(app, fx), button: 'right' }), undefined, fx.onScreen);
  await check('wheel', async () => wheel(app, 2));
  const fp2 = await freePoint(app);
  await check('W', async () => {
    const p = await toPage(app, fp2);
    await app.page.mouse.click(p.x, p.y);
    await hold(app, ['w'], 1_000);
  });
  await app.shot('after');
  log('FT-408', { b0: r3(b0), results });
  for (const r of results) {
    if (r.onScreen !== undefined) expect.soft(r.onScreen, `${r.op} onScreen`).toBe(true);
    expect.soft(r.same, r.op).toBe(true);
    expect.soft(r.crops, r.op).toBe(true);
    // クロップ中はクロップのオービットで移動のキーを受けない(機能設計 §45.2)。
    if (r.op === 'W') expect.soft(r.d, r.op).toBeLessThanOrEqual(0.5);
    else expect.soft(r.d, r.op).toBeGreaterThanOrEqual(2);
  }
});

test('FT-409 ドラッグ中の Escape で押した時の箱へ戻り、保存しない', async () => {
  const app = await fresh('FT-409');
  await opened(app, 'Alpha 現場');
  const b0 = await stepC(app);
  const c = (await probe(app))!;
  const to = fracTarget(c, 'x', 0.5);
  await drag(app, hd(c, 'face:x+'), to, false);
  const mid = (await probe(app))!.box!;
  await app.page.keyboard.press('Escape');
  await app.page.waitForTimeout(300);
  const esc = (await probe(app))!.box!;
  const o = await origin(app);
  for (let i = 1; i <= 5; i++) await app.page.mouse.move(o.x + to.x - i * 10, o.y + to.y);
  await app.page.mouse.up();
  await app.page.waitForTimeout(500);
  const end = (await probe(app))!.box!;
  const crops = cropsOf(app);
  await app.shot('end');
  log('FT-409', { b0: r3(b0), mid: r3(mid), esc: r3(esc), end: r3(end), crops: crops.map((r: any) => r3(r.box)) });
  expect.soft(hi(mid, 0)).toBeLessThan(hi(b0, 0) - 0.01);
  expect.soft(same(esc, b0)).toBe(true);
  expect.soft(same(end, b0)).toBe(true);
  expect.soft(same(crops[0]?.box, b0)).toBe(true);
});

test('FT-410 箱と取っ手の色・ホバーの黄と掴む形のカーソル、ライト・ダークで同じ色', async () => {
  const app = await fresh('FT-410');
  await opened(app, 'Alpha 現場');
  await stepC(app);
  await app.shot('light-full');
  const read = async (): Promise<Record<string, unknown>> => {
    const c = (await probe(app))!;
    const corner = c.handles.filter((h) => h.kind === 'corner').sort((a, b) => b.x + b.y - (a.x + a.y))[0]!;
    const fp = await freePoint(app);
    let p = await toPage(app, fp);
    await app.page.mouse.move(p.x, p.y);
    await app.page.waitForTimeout(300);
    const img = (await app.canvasShot()).image;
    const base = { fx: avg(img, hd(c, 'face:x+').x, hd(c, 'face:x+').y, 5), fy: avg(img, hd(c, 'face:y+').x, hd(c, 'face:y+').y, 5), fz: avg(img, hd(c, 'face:z+').x, hd(c, 'face:z+').y, 5), h: avg(img, corner.x, corner.y, 3), cursor: await cursorOf(app) };
    p = await toPage(app, corner);
    await app.page.mouse.move(p.x, p.y);
    await app.page.waitForTimeout(300);
    const img2 = (await app.canvasShot()).image;
    const hover = { h: avg(img2, corner.x, corner.y, 3), cursor: await cursorOf(app) };
    await app.shot(`hover-${(await app.page.evaluate(() => document.documentElement.classList.contains('dark'))) ? 'dark' : 'light'}`);
    p = await toPage(app, fp);
    await app.page.mouse.move(p.x, p.y);
    await app.page.waitForTimeout(300);
    const img3 = (await app.canvasShot()).image;
    const out = { h: avg(img3, corner.x, corner.y, 3), cursor: await cursorOf(app) };
    return { corner: corner.id, base, hover, out };
  };
  const light = (await read()) as any;
  await app.testId('theme').click();
  await app.page.waitForTimeout(500);
  await waitStill(app);
  await app.shot('dark-full');
  const dark = (await read()) as any;
  log('FT-410', { light, dark });
  for (const [name, v] of [['light', light], ['dark', dark]] as const) {
    const { fx, fy, fz, h } = v.base;
    expect.soft(fx[0] - Math.max(fx[1], fx[2]), `${name} fx`).toBeGreaterThanOrEqual(80);
    expect.soft(fy[1] - Math.max(fy[0], fy[2]), `${name} fy`).toBeGreaterThanOrEqual(80);
    expect.soft(fz[2] - Math.max(fz[0], fz[1]), `${name} fz`).toBeGreaterThanOrEqual(80);
    expect.soft(Math.min(...h), `${name} h`).toBeGreaterThanOrEqual(200);
    // ホバーの黄 (242, 201, 76)(機能設計 §9.5)から各成分 ±16。
    [242, 201, 76].forEach((c, i) => expect.soft(Math.abs(v.hover.h[i] - c), `${name} hover ${'RGB'[i]}`).toBeLessThanOrEqual(16));
    expect.soft(v.hover.cursor, `${name} cursor`).toBe('grab');
    expect.soft(v.out.cursor, `${name} out cursor`).not.toBe('grab');
    expect.soft(Math.abs(v.out.h[2] - h[2]), `${name} out`).toBeLessThanOrEqual(16);
  }
  for (const k of ['fx', 'fy', 'fz', 'h'])
    for (let i = 0; i < 3; i++) expect.soft(Math.abs(light.base[k][i] - dark.base[k][i]), `light/dark ${k}`).toBeLessThanOrEqual(16);
});

test('FT-411 クロップ中は箱と交わらないデータセットのノードを、視点を動かしても読まない', async () => {
  const app = await fresh('FT-411');
  await opened(app, 'Alpha 現場');
  await stepC(app);
  await dragFrac(app, 'x', 0.3);
  await app.waitSettled();
  await waitStill(app);
  const r0 = fake!.records.length;
  const br = (await B(app, RED))!;
  await wheel(app, 5, await toPage(app, center(br)));
  await app.waitSettled();
  await waitStill(app);
  await dragCanvas(app, 200, 0, { from: await toPage(app, await freePoint(app)) });
  await app.waitSettled();
  await waitStill(app);
  await fit(app);
  const s = { green: greenReads(r0), drawn: await app.drawnPoints(), nGreen: await N(app, GREEN) };
  await app.shot('moved');
  await app.testId('crop-reset').click();
  await app.waitSettled();
  await waitStill(app);
  const t = { drawn: await app.drawnPoints(), nGreen: await N(app, GREEN) };
  await app.shot('reset');
  log('FT-411', { s, t });
  expect.soft(s).toEqual({ green: 0, drawn: 9_000, nGreen: 0 });
  expect.soft(t.drawn).toBe(18_000);
  expect.soft(t.nGreen).toBeGreaterThan(0);
});

test('FT-412 深い八分木でも箱の外のノードを読まず、近づくと箱の中だけ読み足す', async () => {
  const app = await fresh('FT-412');
  await opened(app, 'Deep 棟');
  await stepC(app);
  await dragFrac(app, 'x', 0.3);
  let b = (await probe(app))!.box!;
  if (hi(b, 0) >= 8) {
    await stepRedo(app);
    b = (await probe(app))!.box!;
  }
  await app.waitSettled();
  await waitStill(app);
  const r0 = fake!.records.length;
  const root = fake!.dataset('D11').box;
  let n = 0;
  const deepReads = (): { node: string; minX: number }[] =>
    fake!.records
      .slice(r0)
      .filter((r) => r.dataset === 'D11' && r.file === 'octree.bin' && r.node !== null)
      .map((r) => ({ node: r.node!, minX: nodeBox(root, r.node!).min[0]! }));
  const box = (await app.testId('view-canvas').boundingBox())!;
  for (; n < 20; n++) {
    if (deepReads().some((r) => r.node.length >= 4)) break;
    await wheel(app, 1, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
    await app.waitSettled();
  }
  await app.waitSettled();
  await waitStill(app);
  await app.shot('near');
  const reads = deepReads();
  const all = fake!.records.slice(r0).filter((r) => r.dataset === 'D11' && r.file === 'octree.bin');
  log('FT-412', { box: r3(b), xHi: hi(b, 0), notches: n, root, reads: reads.length, nullNode: all.length - reads.length, deep: reads.filter((r) => r.node.length >= 4).length, outside: reads.filter((r) => r.minX >= 8).map((r) => r.node), sample: reads.slice(0, 20).map((r) => r.node) });
  expect.soft(hi(b, 0)).toBeLessThan(8);
  expect.soft(reads.filter((r) => r.minX >= 8)).toEqual([]);
  expect.soft(reads.filter((r) => r.node.length >= 4).length).toBeGreaterThanOrEqual(1);
  expect.soft(reads.filter((r) => r.node.length >= 4).every((r) => r.minX < 8)).toBe(true);
  async function stepRedo(a: AppHandle): Promise<void> {
    // 「2 割の所まで D し直す」: 今の face:x- から face:x+ の線の 2 割へ。
    await dragFrac(a, 'x', 0.2);
  }
});

test('FT-413 再起動の後に同じサイトを開くと保存した箱で始まり、サイトの箱を待たずに箱の外を読まない', async () => {
  const app = await fresh('FT-413');
  await opened(app, 'Alpha 現場');
  await stepC(app);
  await dragFrac(app, 'x', 0.3);
  await app.waitSettled();
  const b1 = (await probe(app))!.box!;
  // 1 回目の起動で読んだ octree.bin の GET の数(どれもディスクのキャッシュに書かれる)。
  const gets = (ds: string): number => fake!.records.filter((r) => r.dataset === ds && r.file === 'octree.bin' && r.method === 'GET').length;
  const first = { red: gets('D1'), green: gets('D2') };
  await app.close();
  const h = fake!.inject({ dataset: 'D1', path: '/api/site/101/affine_ref_sys', action: { type: 'hold' } });
  const r0 = fake!.records.length;
  await app.launch();
  await reselect(app);
  await app.openSite('Alpha 現場');
  await h.waitHeld(1);
  await app.page.waitForTimeout(1_500);
  const held = { checked: await app.testId('crop-toggle').isChecked(), cropping: await app.testId('view-cropping').count(), extent: await extent(app), probe: await probe(app) };
  await app.shot('held');
  h.release();
  await expect.poll(() => extent(app)).not.toBe('');
  await app.waitSettled();
  await waitStill(app);
  const s = { green: greenReads(r0), red: fake!.records.slice(r0).filter((r) => r.dataset === 'D1' && r.file === 'octree.bin' && r.method === 'GET').length, hits: (await cloudStats(app)).hits, drawn: await app.drawnPoints(), nGreen: await N(app, GREEN), box: (await probe(app))?.box };
  await app.shot('released');
  await app.testId('crop-reset').click();
  await app.waitSettled();
  await waitStill(app);
  const t = { green: greenReads(r0), hits: (await cloudStats(app)).hits, drawn: await app.drawnPoints(), nGreen: await N(app, GREEN) };
  log('FT-413', { b1: r3(b1), first, held: { ...held, probe: held.probe === null ? null : r3(held.probe.box) }, s: { ...s, box: r3(s.box) }, t });
  expect.soft(held.checked).toBe(true);
  expect.soft(held.cropping).toBe(1);
  expect.soft(same(held.probe?.box, b1)).toBe(true);
  expect.soft(s.green).toBe(0);
  // 口 C の当たりはデータセットを分けないので、解いた後の当たりが 1 回目の D1 の GET の数以下なら、D2 の当たりは 0。
  expect.soft(s.hits).toBeLessThanOrEqual(first.red);
  expect.soft(s.drawn).toBe(9_000);
  expect.soft(s.nGreen).toBe(0);
  expect.soft(t.drawn).toBe(18_000);
  expect.soft(t.nGreen).toBeGreaterThan(0);
  // 緑の読み = D2 の octree.bin の GET か、キャッシュの当たり(キャッシュの機能が入ってからは、1 回目に読んだノードは記録から返る)。
  expect.soft(t.green + (t.hits - s.hits)).toBeGreaterThanOrEqual(1);
});

test('FT-414 サイトを切り替えると切替先の保存した箱に替わり、箱の無いサイトではクロップが切れる', async () => {
  const app = await fresh('FT-414');
  await opened(app, 'Alpha 現場');
  await stepC(app);
  await dragFrac(app, 'x', 0.3);
  await app.waitSettled();
  const b1 = (await probe(app))!.box!;
  await opened(app, 'Beta 倉庫');
  const beta = { checked: await app.testId('crop-toggle').isChecked(), cropping: await app.testId('view-cropping').count(), box: (await probe(app))?.box ?? null, drawn: await app.drawnPoints() };
  const b2 = await stepC(app);
  const r0 = fake!.records.length;
  await opened(app, 'Alpha 現場');
  const alpha = { checked: await app.testId('crop-toggle').isChecked(), box: (await probe(app))?.box, drawn: await app.drawnPoints(), green: greenReads(r0) };
  await app.shot('alpha');
  await app.testId('crop-toggle').uncheck();
  await opened(app, 'Beta 倉庫');
  const beta2 = (await probe(app))?.box;
  await opened(app, 'Alpha 現場');
  const alpha2 = await app.testId('crop-toggle').isChecked();
  const crops = cropsOf(app);
  log('FT-414', { b1: r3(b1), beta: { ...beta, box: r3(beta.box) }, b2: r3(b2), alpha: { ...alpha, box: r3(alpha.box) }, beta2: r3(beta2), alpha2, crops: crops.map((r: any) => ({ siteId: r.siteId, box: r3(r.box) })) });
  expect.soft(beta).toEqual({ checked: false, cropping: 0, box: null, drawn: 9_000 });
  expect.soft(alpha.checked).toBe(true);
  expect.soft(same(alpha.box, b1)).toBe(true);
  expect.soft(alpha.drawn).toBe(9_000);
  expect.soft(alpha.green).toBe(0);
  expect.soft(same(beta2, b2)).toBe(true);
  expect.soft(alpha2).toBe(false);
  expect.soft(crops.map((r: any) => r.siteId)).toEqual([102]);
});

test('FT-415 リセットでその時点のサイトの箱に戻り、サイトの箱が後から広がってもクロップの箱は変わらない', async () => {
  const app = await fresh('FT-415');
  const h = fake!.inject({ dataset: 'D2', path: '/api/site/101/affine_ref_sys', action: { type: 'hold' } });
  await app.openSite('Alpha 現場');
  await expect.poll(() => N(app, RED), { timeout: 120_000 }).toBeGreaterThan(0);
  await app.testId('crop-toggle').check();
  await app.testId('view-cropping').waitFor();
  const b1 = (await probe(app))!.box!;
  const ext1 = await extent(app);
  h.release();
  await expect.poll(() => extent(app)).toBe('56.0 × 16.0 × 16.0');
  await app.waitSettled();
  const bAfter = (await probe(app))!.box!;
  await app.shot('widened');
  const r = await rotateArc(app);
  await dragFrac(app, 'y', 0.5);
  const bEdited = (await probe(app))!.box!;
  await app.testId('crop-reset').click();
  await app.page.waitForTimeout(500);
  const bReset = (await probe(app))!.box!;
  const crops = cropsOf(app);
  await app.close();
  await app.launch();
  await reselect(app);
  await opened(app, 'Alpha 現場');
  const bRestart = (await probe(app))?.box;
  log('FT-415', { b1: r3(b1), ext1, bAfter: r3(bAfter), r, bEdited: r3(bEdited), bReset: r3(bReset), crops: crops.map((x: any) => r3(x.box)), bRestart: r3(bRestart) });
  const site = { center: [28, 8, 8], size: [56, 16, 16], yaw: 0 };
  expect.soft(hi(b1, 0)).toBeLessThanOrEqual(16);
  expect.soft(same(bAfter, b1)).toBe(true);
  expect.soft(same(bReset, site)).toBe(true);
  expect.soft(same(crops[0]?.box, site)).toBe(true);
  expect.soft(same(bRestart, site)).toBe(true);
});

test('FT-416 インスタンスの切り替えとログアウトでクロップを閉じても箱は残り、インスタンスの削除で消える', async () => {
  const app = await fresh('FT-416');
  await app.addInstance(fake!.F2, 'inst2');
  await opened(app, 'Alpha 現場');
  await stepC(app);
  await dragFrac(app, 'x', 0.3);
  await app.waitSettled();
  const b1 = (await probe(app))!.box!;
  const f1 = idOf(app, fake!.F1);
  await app.selectInstance('inst2');
  await app.page.waitForTimeout(1_000);
  const p2 = await probe(app);
  const sw = { cropping: await app.testId('view-cropping').count(), probe: p2 === null ? null : r3(p2.box), f1Row: cropsOf(app).some((r) => r.instanceId === f1) };
  await reselect(app, 'inst1');
  await opened(app, 'Alpha 現場');
  const back = (await probe(app))?.box;
  await app.testId('user-menu').click();
  await app.testId('logout').click();
  await app.page.waitForTimeout(1_000);
  const lo1 = { cropping: await app.testId('view-cropping').count(), f1Row: cropsOf(app).some((r) => r.instanceId === f1) };
  await app.shot('logout');
  if ((await app.testId('login-start').count()) === 0) await app.selectInstance('inst1');
  await app.testId('login-start').click();
  await app.testId('login-waiting').waitFor();
  let urls: string[] = [];
  await expect.poll(async () => (urls = await app.takeOpenedUrls()).length).toBe(1);
  fake!.authorize(urls[0]!);
  await app.testId('site-list').waitFor();
  await opened(app, 'Alpha 現場');
  const relog = (await probe(app))?.box;
  await app.testId('instance-row').filter({ hasText: 'inst1' }).getByTestId('instance-menu').click();
  await app.testId('instance-remove').click();
  await app.testId('dialog-remove').click();
  await expect(app.testId('instance-row')).toHaveCount(1);
  await app.page.waitForTimeout(500);
  const crops = cropsOf(app);
  log('FT-416', { b1: r3(b1), sw, back: r3(back), lo1, relog: r3(relog), crops: crops.map((r) => ({ f1: r.instanceId === f1, siteId: r.siteId })) });
  expect.soft(sw.cropping).toBe(0);
  expect.soft(p2 === null || p2.box === null).toBe(true);
  expect.soft(sw.f1Row).toBe(true);
  expect.soft(same(back, b1)).toBe(true);
  expect.soft(lo1).toEqual({ cropping: 0, f1Row: true });
  expect.soft(same(relog, b1)).toBe(true);
  expect.soft(crops.filter((r) => r.instanceId === f1)).toEqual([]);
});

/** 手順 W。 */
function breakSettings(app: AppHandle): string {
  const p = join(app.userData, 'settings.json');
  rmSync(p, { force: true });
  mkdirSync(p);
  return p;
}

test('FT-417 箱の保存に失敗すると閉じられる知らせを出し、表示中の箱でクロップを続け、次の書き込みで書き直す', async () => {
  const app = await fresh('FT-417');
  await opened(app, 'Alpha 現場');
  await stepC(app);
  const b0 = (await probe(app))!.box!;
  const w = breakSettings(app);
  await dragFrac(app, 'x', 0.3);
  await app.waitSettled();
  await waitStill(app);
  const bar = app.testId('notice-bar');
  const s1 = { notices: await bar.count(), text: (await bar.count()) > 0 ? await bar.first().innerText() : '', closeBtn: await bar.locator('button').count(), cropping: await app.testId('view-cropping').count(), drawn: await app.drawnPoints(), box: (await probe(app))!.box!, dialog: await app.testId('dialog').count() };
  await app.shot('notice');
  // モーダルでない: 3D を見回せて、右パネルの要素に当たる。
  const before = (await app.canvasShot()).image;
  await dragCanvas(app, 60, 0, { from: await toPage(app, await freePoint(app)) });
  await waitStill(app);
  const dView = D(before, (await app.canvasShot()).image);
  const rb = (await app.testId('crop-reset').boundingBox())!;
  const hit = await app.page.evaluate((p) => document.elementFromPoint(p.x, p.y)?.getAttribute('data-testid') ?? null, { x: rb.x + rb.width / 2, y: rb.y + rb.height / 2 });
  await bar.first().locator('button').click();
  // 帯が消えると 3D 表示が帯の高さだけ上へ広がる。消えるのと描き直しを待ってから取っ手の位置を読む。
  await expect(bar).toHaveCount(0, { timeout: 5_000 }).catch(() => undefined);
  const afterClose = await bar.count();
  await waitStill(app);
  await dragFrac(app, 'z', 0.9);
  await app.page.waitForTimeout(1_000);
  const again = await bar.count();
  rmSync(w, { recursive: true, force: true });
  const c = (await probe(app))!;
  const ax = hd(c, 'axis:x');
  const fx = hd(c, 'face:x+');
  const len = Math.hypot(fx.x - ax.x, fx.y - ax.y);
  await drag(app, ax, { x: ax.x + ((fx.x - ax.x) / len) * 40, y: ax.y + ((fx.y - ax.y) / len) * 40 });
  await app.page.waitForTimeout(1_000);
  const box3 = (await probe(app))!.box!;
  const crops = cropsOf(app);
  log('FT-417', { b0: r3(b0), s1: { ...s1, box: r3(s1.box) }, dView, hit, afterClose, again, box3: r3(box3), crops: crops.map((r: any) => r3(r.box)), noticeEnd: await bar.count() });
  expect.soft(s1.notices).toBe(1);
  expect.soft(s1.closeBtn).toBe(1);
  expect.soft(s1.dialog).toBe(0);
  expect.soft(s1.cropping).toBe(1);
  expect.soft(s1.drawn).toBe(9_000);
  expect.soft(hi(s1.box, 0)).toBeLessThan(hi(b0, 0) - 0.01);
  expect.soft(dView).toBeGreaterThanOrEqual(2);
  expect.soft(hit).toBe('crop-reset');
  expect.soft(afterClose).toBe(0);
  expect.soft(again).toBe(1);
  expect.soft(crops.length).toBe(1);
  expect.soft(same(crops[0]?.box, box3)).toBe(true);
});

test('FT-418 範囲の外の箱と一覧に無いインスタンスの箱は知らせずに捨て、そのサイトはクロップなしで開く', async () => {
  const app = await fresh('FT-418');
  const f1 = idOf(app, fake!.F1)!;
  await app.close();
  const path = join(app.userData, 'settings.json');
  const s = settingsOf(app)!;
  const beta = { center: [8, 8, 8], size: [8, 8, 8], yaw: 0 };
  s['crops'] = [
    { instanceId: f1, siteId: 101, box: { center: [28, 8, 8], size: [0.01, 16, 16], yaw: 0 } },
    { instanceId: f1, siteId: 102, box: beta },
    { instanceId: 'unregistered-instance-id', siteId: 103, box: beta },
  ];
  writeFileSync(path, JSON.stringify(s, null, 2));
  await app.launch();
  await app.page.waitForTimeout(1_000);
  const notice = await app.testId('notice-bar').count();
  await reselect(app);
  await opened(app, 'Alpha 現場');
  const alpha = { checked: await app.testId('crop-toggle').isChecked(), cropping: await app.testId('view-cropping').count(), drawn: await app.drawnPoints() };
  await opened(app, 'Beta 倉庫');
  const b = { checked: await app.testId('crop-toggle').isChecked(), box: (await probe(app))?.box };
  await app.shot('beta');
  await app.testId('theme').click();
  await app.page.waitForTimeout(1_000);
  const crops = cropsOf(app);
  log('FT-418', { notice, alpha, b: { ...b, box: r3(b.box) }, crops: crops.map((r: any) => ({ f1: r.instanceId === f1, siteId: r.siteId, box: r3(r.box) })) });
  expect.soft(notice).toBe(0);
  expect.soft(alpha).toEqual({ checked: false, cropping: 0, drawn: 18_000 });
  expect.soft(b.checked).toBe(true);
  expect.soft(same(b.box, beta)).toBe(true);
  expect.soft(crops.map((r: any) => [r.instanceId === f1, r.siteId])).toEqual([[true, 102]]);
});

test('FT-419 クロップ中も全体を表示はサイトの箱へ当て、GPU のコンテキストを失って戻っても同じ箱で切る', async () => {
  const app = await fresh('FT-419');
  await opened(app, 'Alpha 現場');
  await stepC(app);
  const br0 = await B(app, RED);
  await dragFrac(app, 'x', 0.3);
  await app.waitSettled();
  const shrunk = (await probe(app))!.box!;
  await wheel(app, 3);
  await waitStill(app);
  await dragCanvas(app, 100, 0, { from: await toPage(app, await freePoint(app)) });
  await waitStill(app);
  await fit(app);
  const br1 = await B(app, RED);
  await app.shot('fit');
  await app.testId('view-canvas').evaluate(async (el) => {
    const gl = (el as HTMLCanvasElement).getContext('webgl2')!;
    const ext = gl.getExtension('WEBGL_lose_context')!;
    ext.loseContext();
    await new Promise((r) => setTimeout(r, 1_000));
    ext.restoreContext();
  });
  await app.page.waitForTimeout(1_000);
  await app.waitSettled();
  await waitStill(app);
  const s = { box: (await probe(app))?.box, cropping: await app.testId('view-cropping').count(), red: await N(app, RED), green: await N(app, GREEN), lost: await app.testId('view-canvas').evaluate((el) => (el as HTMLCanvasElement).getContext('webgl2')?.isContextLost() ?? null) };
  await app.shot('restored');
  log('FT-419', { br0, br1, shrunk: r3(shrunk), s: { ...s, box: r3(s.box) } });
  for (const k of ['x', 'y', 'width', 'height'] as const) expect.soft(Math.abs((br1?.[k] ?? 1e9) - (br0?.[k] ?? -1e9)), k).toBeLessThanOrEqual(2);
  expect.soft(same(s.box, shrunk)).toBe(true);
  expect.soft(s.cropping).toBe(1);
  expect.soft(s.red).toBeGreaterThan(0);
  expect.soft(s.green).toBe(0);
});

test('FT-420 クロップの文言が ja/en で切り替わり、切り替えでクロップの状態が変わらない', async () => {
  const app = await fresh('FT-420');
  await opened(app, 'Alpha 現場');
  await stepC(app);
  const read = async (): Promise<Record<string, unknown>> => ({
    name: await app.testId('crop-toggle').locator('xpath=ancestor::label[1]').locator('.name').innerText(),
    reset: await app.testId('crop-reset').innerText(),
    cropping: await app.testId('view-cropping').innerText(),
    attrs: [await app.testId('crop-toggle').getAttribute('title'), await app.testId('crop-toggle').getAttribute('aria-label'), await app.testId('crop-reset').getAttribute('title'), await app.testId('crop-reset').getAttribute('aria-label')],
  });
  const ja = await read();
  const box0 = (await probe(app))!.box!;
  await app.testId('language').click();
  await app.page.waitForTimeout(500);
  const en = await read();
  const box1 = (await probe(app))!.box!;
  await app.shot('en');
  breakSettings(app);
  await dragFrac(app, 'x', 0.3);
  await app.page.waitForTimeout(1_000);
  const bar = app.testId('notice-bar');
  const noticeEn = (await bar.count()) > 0 ? await bar.allInnerTexts() : [];
  const box2 = (await probe(app))!.box!;
  await app.testId('language').click();
  await app.page.waitForTimeout(500);
  const noticeJa = (await bar.count()) > 0 ? await bar.allInnerTexts() : [];
  const box3 = (await probe(app))!.box!;
  const cropping = await app.testId('view-cropping').count();
  await app.shot('ja-notice');
  log('FT-420', { ja, en, noticeEn, noticeJa, box0: r3(box0), box1: r3(box1), box2: r3(box2), box3: r3(box3), cropping });
  expect.soft(ja).toMatchObject({ name: 'クロップ', reset: '箱をリセット', cropping: 'クロップ中' });
  for (const k of ['name', 'reset', 'cropping'] as const) {
    expect.soft((en[k] as string).trim().length, k).toBeGreaterThan(0);
    expect.soft(CJK.test(en[k] as string), k).toBe(false);
  }
  const jaAttrs = ja['attrs'] as (string | null)[];
  const enAttrs = en['attrs'] as (string | null)[];
  for (const [lang, attrs] of [['ja', jaAttrs], ['en', enAttrs]] as const) {
    attrs.forEach((a, i) => expect.soft((a ?? '').trim().length, `${lang} attr ${i}`).toBeGreaterThan(0));
    expect.soft(attrs[0], `${lang} toggle title = aria-label`).toBe(attrs[1]);
    expect.soft(attrs[2], `${lang} reset title = aria-label`).toBe(attrs[3]);
  }
  jaAttrs.forEach((a, i) => expect.soft(CJK.test(a ?? ''), `ja attr ${i} CJK`).toBe(true));
  enAttrs.forEach((a, i) => expect.soft(a, `en attr ${i} differs`).not.toBe(jaAttrs[i]));
  expect.soft(enAttrs.some((a) => a !== null && CJK.test(a))).toBe(false);
  expect.soft(noticeEn.length).toBeGreaterThan(0);
  expect.soft(noticeEn.some((t) => CJK.test(t))).toBe(false);
  expect.soft(noticeJa.length).toBeGreaterThan(0);
  expect.soft(noticeJa.every((t) => CJK.test(t))).toBe(true);
  expect.soft(same(box0, box1)).toBe(true);
  expect.soft(same(box2, box3)).toBe(true);
  expect.soft(cropping).toBe(1);
});

test('FT-421 箱の中に点が無いときは何も描かず、「クロップ中」と表示点数で分かる', async () => {
  const app = await fresh('FT-421');
  await opened(app, 'Alpha 現場');
  await stepC(app);
  let n = 0;
  for (; n < 10; n++) {
    const c = (await probe(app))!;
    if (lo(c.box!, 2) > 16) break;
    const az = hd(c, 'axis:z');
    await drag(app, az, { x: az.x, y: az.y - 80 });
  }
  await app.waitSettled();
  await waitStill(app);
  const box = (await probe(app))!.box!;
  const s = { red: await N(app, RED), green: await N(app, GREEN), cropping: await app.testId('view-cropping').count(), drawn: await app.drawnPoints(), drawnText: await app.testId('view-drawn').innerText(), failed: await app.testId('view-failed').count(), notice: await app.testId('notice-bar').count() };
  await app.shot('empty');
  log('FT-421', { n, box: r3(box), zLo: lo(box, 2), s });
  expect.soft(lo(box, 2)).toBeGreaterThan(16);
  expect.soft(s).toMatchObject({ red: 0, green: 0, cropping: 1, drawn: 0, failed: 0, notice: 0 });
});

test('FT-421b(参考) 縮退しない視点で axis:z を動かしたときの空の箱の表示', async () => {
  const app = await fresh('FT-421b');
  await opened(app, 'Alpha 現場');
  await stepC(app);
  await dragCanvas(app, 100, 0, { from: await toPage(app, await freePoint(app)) });
  await waitStill(app);
  let n = 0;
  const trail: unknown[] = [];
  for (; n < 10; n++) {
    const c = (await probe(app))!;
    if (lo(c.box!, 2) > 16) break;
    const az = hd(c, 'axis:z');
    await drag(app, az, { x: az.x, y: az.y - 80 });
    trail.push(r3((await probe(app))!.box));
  }
  await app.waitSettled();
  await waitStill(app);
  const box = (await probe(app))!.box!;
  const s = { red: await N(app, RED), green: await N(app, GREEN), cropping: await app.testId('view-cropping').count(), drawn: await app.drawnPoints(), failed: await app.testId('view-failed').count(), notice: await app.testId('notice-bar').count() };
  await app.shot('empty');
  log('FT-421b', { n, trail, box: r3(box), zLo: lo(box, 2), s });
  expect.soft(lo(box, 2)).toBeGreaterThan(16);
  expect.soft(s).toMatchObject({ red: 0, green: 0, cropping: 1, drawn: 0, failed: 0, notice: 0 });
});

test('FT-423 3D 表示の右上の「クロップ」のボタンで入切でき、右パネルのスイッチと同じ状態を示す', async () => {
  const app = await fresh('FT-423');
  await opened(app, 'Alpha 現場');
  const btn = app.testId('view-crop');
  const read = async () => ({ enabled: await btn.isEnabled(), pressed: await btn.getAttribute('aria-pressed'), cropping: await app.testId('view-cropping').count(), toggle: await app.testId('crop-toggle').isChecked() });
  const before = await read();
  await btn.click();
  await app.testId('view-cropping').waitFor();
  const on = await read();
  await app.shot('on');
  await btn.click();
  await app.waitSettled();
  const off = await read();
  log('FT-423', { before, on, off });
  expect.soft(before).toEqual({ enabled: true, pressed: 'false', cropping: 0, toggle: false });
  expect.soft(on).toEqual({ enabled: true, pressed: 'true', cropping: 1, toggle: true });
  expect.soft(off).toEqual({ enabled: true, pressed: 'false', cropping: 0, toggle: false });
});
