// 機能試験 FT-2900〜FT-2904(test-functional/crop-view.yml。クロップ中の視点と向きのボタン。詳細設計 §45)。
// クロップを入れても画面が動かずクロップのオービットになること、箱の外のロケーションマーカーを出さないこと、4 つの向きのボタンの仰角と距離、
// クロップしていない一人称での向きのボタンとパノラマの表示の間の無効・ja/en の名前を見る。視点は試験の口 dollhouse() の orbit と view で読む。
import { rmSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import type { FloorMapProbe, PanoViewProbe, ProbeDollhouse } from '../src/shared/test-probe.ts';
import { MAP_SITE_ID, MAP_SITE_NAME, mapPanoSite, mapSiteModel, panoMapSite } from './fake-ivion/pano-map-site.ts';
import { FakeIvion } from './fake-ivion/server.ts';
import { AppHandle } from './support/app.ts';
import { B, D, JA_ENV, center, dragCanvas, hold, waitStill } from './support/ft.ts';
import { RED } from './support/pixels.ts';

interface ProbeCrop {
  readonly box: { readonly center: readonly number[]; readonly size: readonly number[]; readonly yaw: number } | null;
  readonly handles: readonly { readonly kind: string; readonly id: string; readonly x: number; readonly y: number; readonly onScreen: boolean }[];
}
type Probe = { crop(): ProbeCrop | null; dollhouse(): ProbeDollhouse | null; panoView(): PanoViewProbe | null };

let fake: FakeIvion | null = null;
let app: AppHandle | null = null;

test.afterEach(async () => {
  await app?.cleanup();
  app = null;
  await fake?.stop();
  fake = null;
});

const log = (id: string, o: unknown): void => console.log(`[${id}] ${JSON.stringify(o)}`);
const crop = (a: AppHandle): Promise<ProbeCrop> => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.crop()!);
const doll = (a: AppHandle): Promise<ProbeDollhouse> => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.dollhouse()!);
const pano = (a: AppHandle): Promise<PanoViewProbe> => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.panoView()!);
const dist = (a: readonly number[], b: readonly number[]): number => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);
const near = (a: readonly number[], b: readonly number[], tol: number): boolean => a.every((v, i) => Math.abs(v - b[i]!) <= tol);

async function launch(caseId: string, extra: boolean): Promise<AppHandle> {
  fake = extra ? await FakeIvion.start({ catalog: 'none', extraSites: [await panoMapSite()] }) : await FakeIvion.start();
  if (extra) fake.setSiteModel(MAP_SITE_ID, mapSiteModel());
  const a = new AppHandle({ caseId, extraEnv: { ...JA_ENV } });
  rmSync(a.workDir, { recursive: true, force: true });
  app = a;
  await a.launch();
  await a.openSection('clip');
  await a.loginWithMandate(fake, fake.F1, 'inst1');
  await a.openSite(extra ? MAP_SITE_NAME : 'Alpha 現場');
  await a.waitSettled();
  await waitStill(a);
  return a;
}

/** 手順 C(クロップを入れ、箱をリセットしてサイトの箱にする。test-functional.md §2.8。2026-11-06 から入れたときの箱は今の位置を中心にした 10 × 10 × 3 m)。 */
async function stepC(a: AppHandle): Promise<ProbeCrop> {
  await a.testId('crop-toggle').check();
  await a.testId('view-cropping').waitFor();
  await a.testId('crop-reset').click();
  await a.waitSettled();
  await waitStill(a);
  return crop(a);
}

/** どの取っ手からも最も離れた canvas の点(page の座標)。 */
async function freePoint(a: AppHandle): Promise<{ x: number; y: number; dist: number }> {
  const c = await crop(a);
  const box = (await a.testId('view-canvas').boundingBox())!;
  let best = { x: box.width / 2, y: box.height / 2, dist: -1 };
  for (let y = 60; y <= box.height - 60; y += 20) {
    for (let x = 40; x <= box.width - 40; x += 20) {
      const d = c.handles.length === 0 ? 1e9 : Math.min(...c.handles.map((h) => Math.hypot(h.x - x, h.y - y)));
      if (d > best.dist) best = { x, y, dist: d };
    }
  }
  return { x: box.x + best.x, y: box.y + best.y, dist: best.dist };
}

test('FT-2900 一人称でクロップを入れても画面は動かず一人称のままで W で動き、オービットのボタンを押すとクロップのオービットになって取っ手の外の左ドラッグで回り、切ってもオービットのまま', async () => {
  const a = await launch('FT-2900', false);
  const before = await doll(a);
  const red0 = await B(a, RED);
  const c0 = await stepC(a);
  const on = await doll(a);
  const red1 = await B(a, RED);
  const orbitEnabled = await a.testId('view-orbit').isEnabled();
  const orbitPressed0 = await a.testId('view-orbit').getAttribute('aria-pressed');
  await a.shot('cropped');
  const fp = await freePoint(a);
  await a.page.mouse.click(fp.x, fp.y);
  const fw0 = await doll(a);
  await hold(a, ['w'], 1_000);
  await waitStill(a);
  const fw1 = await doll(a);
  await a.testId('view-orbit').click();
  await waitStill(a);
  const orbitOn = await doll(a);
  const fp2 = await freePoint(a);
  await dragCanvas(a, 100, 0, { from: fp2 });
  await waitStill(a);
  const dragged = await doll(a);
  const c1 = await crop(a);
  const w0 = await doll(a);
  await a.page.mouse.click(fp2.x, fp2.y);
  await hold(a, ['w'], 1_000);
  await waitStill(a);
  const w1 = await doll(a);
  await a.testId('crop-toggle').uncheck();
  await waitStill(a);
  const off = await doll(a);
  const orbitPressed1 = await a.testId('view-orbit').getAttribute('aria-pressed');
  log('FT-2900', { before: before.view, beforeOrbit: before.orbit, on: on.view, onOrbit: on.orbit, red0, red1, orbitEnabled, orbitPressed0, fw0: fw0.view?.position, fw1: fw1.view?.position, orbitOn: orbitOn.orbit, dragged: dragged.orbit, w0: w0.view?.position, w1: w1.view?.position, off: off.orbit, orbitPressed1 });
  expect.soft(before.orbit).toBeNull();
  expect.soft(on.orbit).toBeNull();
  expect.soft(on.camera).toBe('firstPerson');
  expect.soft(near(on.view!.position, before.view!.position, 0.01)).toBe(true);
  expect.soft(Math.abs(on.view!.yaw - before.view!.yaw)).toBeLessThanOrEqual(0.01);
  expect.soft(Math.abs(on.view!.pitch - before.view!.pitch)).toBeLessThanOrEqual(0.01);
  expect.soft(red0 !== null && red1 !== null && Math.abs(center(red0).x - center(red1).x) <= 2 && Math.abs(center(red0).y - center(red1).y) <= 2).toBe(true);
  expect.soft(orbitEnabled).toBe(true);
  expect.soft(orbitPressed0).toBe('false');
  expect.soft(near(fw1.view!.position, fw0.view!.position, 0.01)).toBe(false);
  expect.soft(orbitOn.orbit).not.toBeNull();
  expect.soft(near(dragged.orbit!.target, orbitOn.orbit!.target, 0.01)).toBe(true);
  expect.soft(Math.abs(dragged.orbit!.yaw - orbitOn.orbit!.yaw)).toBeGreaterThan(1);
  expect.soft(Math.abs(dist(dragged.view!.position, dragged.orbit!.target) - orbitOn.orbit!.distance)).toBeLessThanOrEqual(0.01);
  expect.soft(JSON.stringify(c1.box)).toBe(JSON.stringify(c0.box));
  expect.soft(near(w1.view!.position, w0.view!.position, 0.01)).toBe(true);
  expect.soft(off.orbit).not.toBeNull();
  expect.soft(orbitPressed1).toBe('true');
});

test('FT-2901 クロップ中は箱の外のロケーションマーカーを 3D 表示に出さず、箱を広げると出る', async () => {
  const a = await launch('FT-2901', true);
  await expect.poll(async () => (await pano(a)).shown.length, { message: '印が出ない' }).toBeGreaterThanOrEqual(3);
  const shown0 = [...(await pano(a)).shown].sort();
  const c = await stepC(a);
  const plus = c.handles.find((h) => h.id === 'face:x+')!;
  const minus = c.handles.find((h) => h.id === 'face:x-')!;
  const o = (await a.testId('view-canvas').boundingBox())!;
  const to = { x: minus.x + (plus.x - minus.x) * 0.6, y: minus.y + (plus.y - minus.y) * 0.6 };
  await a.page.mouse.move(o.x + plus.x, o.y + plus.y);
  await a.page.mouse.down();
  for (let i = 1; i <= 10; i++) await a.page.mouse.move(o.x + plus.x + ((to.x - plus.x) * i) / 10, o.y + plus.y + ((to.y - plus.y) * i) / 10);
  await a.page.mouse.up();
  await waitStill(a);
  const box = (await crop(a)).box!;
  const maxX = box.center[0]! + box.size[0]! / 2;
  await expect.poll(async () => (await pano(a)).shown.includes(3)).toBe(false);
  const shown1 = [...(await pano(a)).shown].sort();
  await a.shot('cropped-markers');
  await a.testId('crop-reset').click();
  await expect.poll(async () => (await pano(a)).shown.length).toBe(shown0.length);
  const shown2 = [...(await pano(a)).shown].sort();
  log('FT-2901', { shown0, maxX: +maxX.toFixed(3), shown1, shown2 });
  expect.soft(shown0).toEqual([1, 2, 3]);
  expect.soft(maxX).toBeLessThan(59);
  expect.soft(maxX).toBeGreaterThan(56);
  expect.soft(shown1).toEqual([1, 2]);
  expect.soft(shown2).toEqual([1, 2, 3]);
});

test('FT-2902 クロップ中にトップ・ボトム・サイド・バードを押すと、箱の中心を向いて仰角が替わり距離を保つ', async () => {
  const a = await launch('FT-2902', false);
  const c = await stepC(a);
  const center = c.box!.center;
  const d0 = dist((await doll(a)).view!.position, center);
  let prev = (await a.canvasShot()).image;
  const rows: unknown[] = [];
  for (const [b, pitch] of [['top', -89.9], ['bottom', 89.9], ['side', 0], ['bird', -45]] as const) {
    await a.testId(`view-orient-${b}`).click();
    await waitStill(a);
    const p = await doll(a);
    const img = (await a.canvasShot()).image;
    await a.shot(`orient-${b}`);
    const row = { b, pitch: p.view!.pitch, target: p.orbit?.target, d: dist(p.view!.position, center), diff: +D(prev, img).toFixed(2) };
    rows.push(row);
    prev = img;
    expect.soft(Math.abs(p.view!.pitch - pitch), b).toBeLessThanOrEqual(0.01);
    expect.soft(p.orbit !== null && near(p.orbit.target, center, 0.01), b).toBe(true);
    expect.soft(Math.abs(row.d - d0), b).toBeLessThanOrEqual(0.01);
    expect.soft(row.diff, b).toBeGreaterThanOrEqual(2);
  }
  log('FT-2902', { center, d0, rows });
});

test('FT-2903 クロップしていない一人称でも向きのボタンが効き、パノラマの表示の間は出ず、名前が ja/en で替わる', async () => {
  const a = await launch('FT-2903', true);
  const ids = ['top', 'bottom', 'side', 'bird'].map((b) => `view-orient-${b}`);
  const names = async (): Promise<{ enabled: boolean; title: string | null; aria: string | null }[]> =>
    Promise.all(ids.map(async (id) => ({ enabled: await a.testId(id).isEnabled(), title: await a.testId(id).getAttribute('title'), aria: await a.testId(id).getAttribute('aria-label') })));
  const ja = await names();
  await a.testId('view-orient-bird').click();
  await waitStill(a);
  const bird = await doll(a);
  await a.testId('view-kind-pano').click();
  await expect.poll(async () => (await pano(a)).kind).toBe('pano');
  const inPano = await Promise.all(ids.map((id) => a.testId(id).count()));
  await a.testId('view-kind-cloud').click();
  await expect.poll(async () => (await pano(a)).kind).toBe('cloud');
  await a.toggleLanguage();
  await expect(a.testId('view-orient-top')).toHaveAttribute('title', 'Top view');
  const en = await names();
  log('FT-2903', { ja, bird: { orbit: bird.orbit, pitch: bird.view?.pitch }, inPano, en });
  expect.soft(ja.every((n) => n.enabled && n.title === n.aria)).toBe(true);
  expect.soft(ja.map((n) => n.title)).toEqual(['トップビュー', 'ボトムビュー', 'サイドビュー', 'バードビュー(45°)']);
  expect.soft(bird.orbit).toBeNull();
  expect.soft(Math.abs(bird.view!.pitch + 45)).toBeLessThanOrEqual(0.01);
  expect.soft(inPano).toEqual([0, 0, 0, 0]);
  expect.soft(en.map((n) => n.title)).toEqual(['Top view', 'Bottom view', 'Side view', "Bird's-eye view (45°)"]);
  expect.soft(en.every((n) => n.title === n.aria)).toBe(true);
});

// FT-2904(2026-11-06 ユーザー指示「クロップ中にマーカーで移動してもクロップが外れないように」)。地図の印・3D 表示の印・取っ手に重なる地図の印・パノラマの表示の地図の印で移り、
// そのたびに口 C の箱が手順の前と同じで、状態行の「クロップ中」と crop-toggle が残ることを見る。印の位置は口 F(drawn.panos・drawn.crop)と口 V(markers)で読む。
type MapProbe = { floorMap(): FloorMapProbe | null };
const mapDrawn = async (a: AppHandle): Promise<NonNullable<FloorMapProbe['drawn']>> => (await a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: MapProbe }).__siteVantageTestRenderer.floorMap()?.drawn ?? null))!;
const sameBox = (p: ProbeCrop['box'], q: ProbeCrop['box']): boolean => p !== null && q !== null && near(p.center, q.center, 1e-6) && near(p.size, q.size, 1e-6) && Math.abs(p.yaw - q.yaw) <= 1e-9;

test('FT-2904 クロップ中に 2D マップと 3D 表示のロケーションマーカーで移動しても、クロップの箱と入切が変わらない', async () => {
  const a = await launch('FT-2904', true);
  // パノラマ 2 の撮影位置へ動いてから入れる(入れたときの箱が撮影位置の高さを含む)。
  await a.testId('view-kind-pano').click();
  await expect.poll(async () => (await pano(a)).kind).toBe('pano');
  await a.testId('view-kind-cloud').click();
  await expect.poll(async () => (await pano(a)).kind).toBe('cloud');
  await a.testId('crop-toggle').check();
  await a.testId('view-cropping').waitFor();
  await waitStill(a);
  const box0 = (await crop(a)).box;
  const kept = async (step: string): Promise<void> => {
    expect.soft(sameBox((await crop(a)).box, box0), `${step}: 箱が同じ`).toBe(true);
    await expect.soft(a.testId('view-cropping'), `${step}: クロップ中`).toHaveCount(1);
    await expect.soft(a.testId('crop-toggle'), `${step}: スイッチ`).toBeChecked();
  };
  const arrive = async (n: number): Promise<number[]> => {
    const want = mapPanoSite(n);
    await expect.poll(async () => { const p = (await doll(a)).view!.position; return Math.hypot(p[0]! - want[0], p[1]! - want[1]) < 0.05; }, { message: `パノラマ ${n} の撮影位置へ動かない` }).toBe(true);
    await waitStill(a);
    return [...(await doll(a)).view!.position];
  };
  const mapRect = (await a.testId('floor-map-canvas').boundingBox())!;
  const mapClick = async (imageId: number): Promise<void> => {
    const m = (await mapDrawn(a)).panos.find((p) => p.imageId === imageId)!;
    await a.page.mouse.click(mapRect.x + m.x, mapRect.y + m.y);
  };

  // 1. 点群の表示で 2D マップの印 3 を押す。
  await mapClick(3);
  const at3 = await arrive(3);
  await kept('地図の印 3');
  await a.shot('map-marker-cloud');

  // 2. 3D 表示の印 2 を押す(サイドビューで箱の中心の下の印 2 を画面に入れる。トップ・バードは視点が 2F の高さへ上がり 1F の印を選ばない)。
  await a.testId('view-orient-side').click();
  await waitStill(a);
  await expect.poll(async () => (await pano(a)).markers.some((m) => m.imageId === 2), { message: '3D 表示に印 2 が出ない' }).toBe(true);
  const view = (await a.testId('view-canvas').boundingBox())!;
  const m2 = (await pano(a)).markers.find((m) => m.imageId === 2)!;
  await a.page.mouse.click(view.x + m2.x, view.y + m2.y);
  const at2 = await arrive(2);
  await kept('3D 表示の印 2');
  await a.shot('view-marker-cloud');

  // 3. 地図を縮めて、取っ手の当たりに重なった印 1 を押す(取っ手を動かさずに離すと印のクリック)。
  let overlap: { x: number; y: number } | null = null;
  for (let i = 0; i < 12 && overlap === null; i++) {
    await a.page.mouse.move(mapRect.x + mapRect.width / 2, mapRect.y + mapRect.height / 2);
    await a.page.mouse.wheel(0, 200);
    await waitStill(a);
    const d = await mapDrawn(a);
    const m1 = d.panos.find((p) => p.imageId === 1);
    if (m1 !== undefined && (d.crop?.handles ?? []).some((h) => Math.hypot(h.x - m1.x, h.y - m1.y) <= 9)) overlap = { x: m1.x, y: m1.y };
  }
  expect(overlap, '地図の印 1 が取っ手に重ならない').not.toBeNull();
  await a.page.mouse.click(mapRect.x + overlap!.x, mapRect.y + overlap!.y);
  const at1 = await arrive(1);
  await kept('取っ手に重なる地図の印 1');

  // 4. パノラマの表示で地図の印 3 を押し、点群の表示へ戻る。
  await a.testId('view-kind-pano').click();
  await expect.poll(async () => (await pano(a)).kind).toBe('pano');
  await mapClick(3);
  await expect.poll(async () => (await pano(a)).currentId, { message: 'パノラマ 3 へ移らない' }).toBe(3);
  await kept('パノラマの表示の地図の印 3');
  await a.shot('map-marker-pano');
  await a.testId('view-kind-cloud').click();
  await expect.poll(async () => (await pano(a)).kind).toBe('cloud');
  await waitStill(a);
  await kept('点群の表示へ戻った後');
  await a.shot('back-to-cloud');
  log('FT-2904', { box0, at3, at2, at1, overlap });
});
