// 機能試験 FT-3700〜FT-3705(test-functional/projection.yml。点群の表示の透視と平行投影の切り替え。詳細設計 §53)。
// 一人称で平行投影を押すと視点が動かずに一人称のまま IVION と同じ初めの縮尺(1/15 m/px)の平行投影になること、ホイールで縮尺が変わり平行投影の間もオービットを入切できること、
// 動かさずに戻すと元の一人称へ戻ること、平行投影の間のクロップと向きのボタン、開き直しても平行投影で始まること・パノラマの表示の間に出ないこと・ja/en の名前、
// 窓の大きさを変えても縮尺(1 px あたりの m)が変わらないことを見る。視点は試験の口 dollhouse() で読む。
// 2026-11-07 から平行投影・オービット・向きは帯の「視点の操作」のパネルの選択肢、クロップは帯の主ボタン view-crop(support/crop.ts)。
import { rmSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import type { FloorMapProbe, PanoViewProbe, ProbeDollhouse } from '../src/shared/test-probe.ts';
import { MAP_SITE_ID, MAP_SITE_NAME, mapPanoSite, mapSiteModel, panoMapSite } from './fake-ivion/pano-map-site.ts';
import { FakeIvion } from './fake-ivion/server.ts';
import { AppHandle } from './support/app.ts';
import { ALPHA_SITE_BOX, chooseViewOp, closeViewMenu, openViewMenu, placeSiteCrop, toggleCrop, viewOpState } from './support/crop.ts';
import { B, JA_ENV, center, waitStill, wheel } from './support/ft.ts';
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
const near = (a: readonly number[], b: readonly number[], tol: number): boolean => a.every((v, i) => Math.abs(v - b[i]!) <= tol);

async function launch(caseId: string, extra: boolean): Promise<AppHandle> {
  fake = extra ? await FakeIvion.start({ catalog: 'none', extraSites: [await panoMapSite()] }) : await FakeIvion.start();
  if (extra) fake.setSiteModel(MAP_SITE_ID, mapSiteModel());
  const a = new AppHandle({ caseId, extraEnv: { ...JA_ENV } });
  rmSync(a.workDir, { recursive: true, force: true });
  app = a;
  await a.launch();
  await a.loginWithMandate(fake, fake.F1, 'inst1');
  await a.openSite(extra ? MAP_SITE_NAME : 'Alpha 現場');
  await a.waitSettled();
  await waitStill(a);
  return a;
}

test('FT-3700 一人称で平行投影を押すと、一人称のまま押した見た目になり、視点が動かず縮尺が 1/15 m/px で始まり、ホイールで縮尺が変わり、オービットを入切できる', async () => {
  const a = await launch('FT-3700', false);
  const before = await doll(a);
  const red0 = await B(a, RED);
  await chooseViewOp(a.page, 'view-projection');
  await waitStill(a);
  const on = await doll(a);
  const red1 = await B(a, RED);
  const pressed = String((await viewOpState(a.page, 'view-projection')).pressed);
  const orbit0 = await viewOpState(a.page, 'view-orbit');
  const orbitEnabled = orbit0.enabled;
  const orbitPressed = String(orbit0.pressed);
  await a.shot('ortho');
  // 機能設計 §53.4 の UI イメージ(projection.png): 視点の操作のパネルを開いた姿を撮って閉じる(判定には使わない)。
  await openViewMenu(a.page);
  await a.shot('ortho-menu');
  await closeViewMenu(a.page);
  await waitStill(a);
  await wheel(a, 1);
  await waitStill(a);
  const wheeled = await doll(a);
  // 平行投影の間もオービットの入切ができ、縮尺は変わらない(2026-11-06)。
  await chooseViewOp(a.page, 'view-orbit');
  await waitStill(a);
  const orbitOn = await doll(a);
  await chooseViewOp(a.page, 'view-orbit');
  await waitStill(a);
  const orbitOff = await doll(a);
  log('FT-3700', { before: before.view, on: on.view, orbit: on.orbit, mpp: on.orthoMpp, red0, red1, pressed, orbitEnabled, orbitPressed, wheeled: { mpp: wheeled.orthoMpp, view: wheeled.view }, orbitOn: { orbit: orbitOn.orbit !== null, mpp: orbitOn.orthoMpp }, orbitOff: { orbit: orbitOff.orbit !== null, mpp: orbitOff.orthoMpp } });
  expect.soft(before.orbit).toBeNull();
  expect.soft(before.projection).toBe('perspective');
  expect.soft(pressed).toBe('true');
  expect.soft(orbitEnabled).toBe(true);
  expect.soft(orbitPressed).toBe('false');
  expect.soft(on.orbit).toBeNull();
  expect.soft(on.camera).toBe('firstPerson');
  expect.soft(on.projection).toBe('ortho');
  // 初めの縮尺は IVION 12.1.6 と同じ 1/15 m/px(オービットの距離 20 m ÷ 300)。
  expect.soft(Math.abs(on.orthoMpp! - 1 / 15)).toBeLessThanOrEqual(1e-9);
  expect.soft(near(on.view!.position, before.view!.position, 0.01)).toBe(true);
  expect.soft(Math.abs(on.view!.yaw - before.view!.yaw)).toBeLessThanOrEqual(0.01);
  expect.soft(Math.abs(on.view!.pitch - before.view!.pitch)).toBeLessThanOrEqual(0.01);
  expect.soft(red0 !== null && red1 !== null).toBe(true);
  // 画面の中央のホイールを奥へ 1 段(deltaY −100): 縮尺が 1.1 ^ (−100 ÷ 40) 倍になり、一人称のまま位置と向きは動かない。
  expect.soft(Math.abs(wheeled.orthoMpp! / on.orthoMpp! - 1.1 ** -2.5)).toBeLessThanOrEqual(0.01);
  expect.soft(wheeled.orbit).toBeNull();
  expect.soft(near(wheeled.view!.position, on.view!.position, 0.01)).toBe(true);
  expect.soft(orbitOn.orbit).not.toBeNull();
  expect.soft(Math.abs(orbitOn.orthoMpp! / wheeled.orthoMpp! - 1)).toBeLessThanOrEqual(0.01);
  expect.soft(orbitOff.orbit).toBeNull();
  expect.soft(Math.abs(orbitOff.orthoMpp! / wheeled.orthoMpp! - 1)).toBeLessThanOrEqual(0.01);
  expect.soft(orbitOff.projection).toBe('ortho');
});

test('FT-3701 平行投影の間に動かさずにもう一度押すと透視へ戻り、切り替える前の一人称の視点に戻る', async () => {
  const a = await launch('FT-3701', false);
  const before = await doll(a);
  await chooseViewOp(a.page, 'view-projection');
  await waitStill(a);
  await chooseViewOp(a.page, 'view-projection');
  await waitStill(a);
  const back = await doll(a);
  const pressed = String((await viewOpState(a.page, 'view-projection')).pressed);
  log('FT-3701', { before: before.view, back: back.view, orbit: back.orbit, projection: back.projection, mpp: back.orthoMpp, pressed });
  expect.soft(pressed).toBe('false');
  expect.soft(back.orbit).toBeNull();
  expect.soft(back.projection).toBe('perspective');
  expect.soft(back.orthoMpp).toBeNull();
  expect.soft(near(back.view!.position, before.view!.position, 0.01)).toBe(true);
  expect.soft(Math.abs(back.view!.yaw - before.view!.yaw)).toBeLessThanOrEqual(0.01);
  expect.soft(Math.abs(back.view!.pitch - before.view!.pitch)).toBeLessThanOrEqual(0.01);
});

test('FT-3702 平行投影の間もクロップを入れて取っ手で箱が変わり、向きのボタンで仰角が替わる', async () => {
  const a = await launch('FT-3702', false);
  await chooseViewOp(a.page, 'view-projection');
  await waitStill(a);
  await toggleCrop(a.page, true);
  await a.testId('view-cropping').waitFor();
  // 手順 CB: サイトの箱を置いて開き直す(面の丸を出すためギズモも入れる。2026-11-07 に矩形のリセットを除いた)。平行投影は設定に残るので平行投影で始まる。
  await placeSiteCrop(a, fake!, fake!.F1, 'inst1', 101, ALPHA_SITE_BOX, { gizmo: true });
  await a.openSite('Alpha 現場');
  await a.testId('view-cropping').waitFor();
  await a.waitSettled();
  await waitStill(a);
  const c0 = await crop(a);
  const d0 = await doll(a);
  const plus = c0.handles.find((h) => h.id === 'face:x+')!;
  const minus = c0.handles.find((h) => h.id === 'face:x-')!;
  const o = (await a.testId('view-canvas').boundingBox())!;
  const to = { x: minus.x + (plus.x - minus.x) * 0.6, y: minus.y + (plus.y - minus.y) * 0.6 };
  await a.page.mouse.move(o.x + plus.x, o.y + plus.y);
  await a.page.mouse.down();
  for (let i = 1; i <= 10; i++) await a.page.mouse.move(o.x + plus.x + ((to.x - plus.x) * i) / 10, o.y + plus.y + ((to.y - plus.y) * i) / 10);
  await a.page.mouse.up();
  await waitStill(a);
  const c1 = await crop(a);
  await a.shot('ortho-cropped');
  await chooseViewOp(a.page, 'view-orient-top');
  await waitStill(a);
  const top = await doll(a);
  log('FT-3702', { projection: d0.projection, orbit: d0.orbit !== null, plus, box0: c0.box, box1: c1.box, top: top.orbit, topProjection: top.projection });
  expect.soft(d0.projection).toBe('ortho');
  // クロップとカメラの種類は独立(2026-11-06): 一人称のままクロップする。
  expect.soft(d0.orbit).toBeNull();
  expect.soft(d0.camera).toBe('firstPerson');
  expect.soft(plus.onScreen).toBe(true);
  expect.soft(Math.abs(c1.box!.size[0]! - c0.box!.size[0]!)).toBeGreaterThan(0.1);
  expect.soft(Math.abs(top.orbit!.pitch + 89.9)).toBeLessThanOrEqual(0.01);
  expect.soft(near(top.orbit!.target, c1.box!.center, 0.01)).toBe(true);
  expect.soft(top.projection).toBe('ortho');
});

test('FT-3703 平行投影を選んで開き直すと平行投影で始まり、パノラマの表示の間はボタンが出ず、名前が ja / en で切り替わる', async () => {
  const a = await launch('FT-3703', true);
  await chooseViewOp(a.page, 'view-projection');
  await waitStill(a);
  await a.close();
  await a.launch();
  await a.selectInstance('inst1');
  if ((await a.testId('site-list').count()) === 0) {
    await a.testId('login-start').click();
    let opened: string[] = [];
    await expect.poll(async () => (opened = await a.takeOpenedUrls()).length).toBe(1);
    fake!.authorize(opened[0]!);
    await a.testId('site-list').waitFor();
  }
  await a.openSite(MAP_SITE_NAME);
  await a.waitSettled();
  await waitStill(a);
  const reopened = await doll(a);
  // 平行投影の選択肢は帯の「視点の操作」のパネルに在る(2026-11-07)。
  const projTexts = async (): Promise<{ title: string | null; aria: string | null }> => {
    await openViewMenu(a.page);
    const t = { title: await a.testId('view-projection').getAttribute('title'), aria: await a.testId('view-projection').getAttribute('aria-label') };
    await closeViewMenu(a.page);
    return t;
  };
  const pressed = String((await viewOpState(a.page, 'view-projection')).pressed);
  const ja = await projTexts();
  await a.testId('view-kind-pano').click();
  await expect.poll(async () => (await pano(a)).kind).toBe('pano');
  const inPano = await a.testId('view-projection').count();
  // パノラマの表示の間は「視点の操作」のボタン・全体を表示を出さない(2026-11-06)。
  const hiddenInPano = { tools: await a.testId('view-cloud-tools').count(), orient: await a.testId('view-ops').count(), fit: await a.testId('view-fit').count(), kind: await a.testId('view-kind-cloud').count() };
  await a.testId('view-kind-cloud').click();
  await expect.poll(async () => (await pano(a)).kind).toBe('cloud');
  await waitStill(a);
  const backFromPano = await doll(a);
  await a.toggleLanguage();
  await expect(a.page.locator('html')).toHaveAttribute('lang', 'en');
  const en = await projTexts();
  log('FT-3703', { projection: reopened.projection, orbit: reopened.orbit !== null, camera: reopened.camera, pressed, inPano, hiddenInPano, backFromPano: backFromPano.projection, ja, en });
  expect.soft(reopened.projection).toBe('ortho');
  // カメラの種類は保存した一人称のまま(平行投影でもオービットにしない。2026-11-06)。
  expect.soft(reopened.orbit).toBeNull();
  expect.soft(reopened.orthoMpp).not.toBeNull();
  expect.soft(pressed).toBe('true');
  expect.soft(inPano).toBe(0);
  // ロケーションマーカーの組 view-cloud-tools はパノラマの表示の間も出す(2026-11-07。機能設計 §20.3.4)。
  expect.soft(hiddenInPano).toEqual({ tools: 1, orient: 0, fit: 0, kind: 1 });
  expect.soft(backFromPano.projection).toBe('ortho');
  expect.soft(backFromPano.orthoMpp).not.toBeNull();
  expect.soft(ja.title).toBe('平行投影(オルソ)。押している間は距離で縮尺が変わらない');
  expect.soft(ja.aria).toBe(ja.title);
  expect.soft(en.title).toBe('Orthographic projection. While pressed, the scale does not change with distance');
  expect.soft(en.aria).toBe(en.title);
});

test('FT-3704 平行投影のオービットで 2D マップのパノラマの印を押すと、注視点が撮影位置へ動き、距離・方位・仰角と縮尺を保つ', async () => {
  const a = await launch('FT-3704', true);
  await expect(a.testId('floor-map-canvas')).toBeVisible();
  await chooseViewOp(a.page, 'view-projection');
  await waitStill(a);
  if ((await doll(a)).orbit === null) await chooseViewOp(a.page, 'view-orbit');
  await waitStill(a);
  const before = await doll(a);
  expect(before.projection).toBe('ortho');
  expect(before.orbit).not.toBeNull();
  const map = (): Promise<FloorMapProbe> => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: { floorMap(): FloorMapProbe | null } }).__siteVantageTestRenderer.floorMap()!);
  await expect.poll(async () => (await map()).drawn?.panos.length ?? 0).toBeGreaterThan(0);
  const p1 = (await map()).drawn!.panos.find((x) => x.imageId === 1)!;
  const canvas = (await a.testId('floor-map-canvas').boundingBox())!;
  await a.page.mouse.click(canvas.x + p1.x, canvas.y + p1.y);
  const site = mapPanoSite(1);
  await expect.poll(async () => {
    const t = (await doll(a)).orbit?.target;
    return t === undefined ? Infinity : Math.hypot(t[0] - site[0], t[1] - site[1], t[2] - site[2]);
  }, { message: '地図の印のクリックで注視点が撮影位置へ動かない' }).toBeLessThan(0.01);
  await waitStill(a);
  const after = await doll(a);
  log('FT-3704', { before: before.orbit, after: after.orbit, m0: before.orthoMpp, m1: after.orthoMpp, site });
  expect(after.projection).toBe('ortho');
  expect(after.orbit!.distance).toBeCloseTo(before.orbit!.distance, 6);
  expect(after.orbit!.yaw).toBeCloseTo(before.orbit!.yaw, 6);
  expect(after.orbit!.pitch).toBeCloseTo(before.orbit!.pitch, 6);
  expect(after.orthoMpp!).toBeCloseTo(before.orthoMpp!, 9);
  expect((await pano(a)).kind).toBe('cloud');
  await a.shot('ortho-map-visited');
});

test('FT-3705 平行投影の間に窓の大きさを変えても縮尺(1 px あたりの m)は変わらず、物の画面の大きさと画面の中央からの px が保たれ、見える範囲だけが変わる', async () => {
  const a = await launch('FT-3705', false);
  await chooseViewOp(a.page, 'view-projection');
  await waitStill(a);
  const canvas = async (): Promise<{ readonly w: number; readonly h: number }> => {
    const b = (await a.testId('view-canvas').boundingBox())!;
    return { w: b.width, h: b.height };
  };
  const on = await doll(a);
  const c0 = await canvas();
  const red0 = await B(a, RED);
  await a.shot('ortho-before-resize');
  // 窓の高さを 1000 → 800 px へ縮める(描く面の高さも同じだけ縮む。幅は変えず、赤の箱が横で切れないようにする)。
  await a.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1600, 800));
  await a.page.waitForFunction(() => window.innerWidth === 1600 && window.innerHeight === 800);
  await waitStill(a);
  const resized = await doll(a);
  const c1 = await canvas();
  const red1 = await B(a, RED);
  await a.shot('ortho-after-resize');
  // 画面の中央からの px(赤の箱の中心)と縦の大きさの px
  const off = (r: { x: number; y: number; width: number; height: number }, c: { w: number; h: number }): { dx: number; dy: number } => ({ dx: center(r).x - c.w / 2, dy: center(r).y - c.h / 2 });
  log('FT-3705', { mpp0: on.orthoMpp, mpp1: resized.orthoMpp, c0, c1, red0, red1, off0: red0 === null ? null : off(red0, c0), off1: red1 === null ? null : off(red1, c1), view0: on.view, view1: resized.view });
  expect.soft(on.projection).toBe('ortho');
  expect.soft(c1.h).toBeLessThan(c0.h - 100);
  expect.soft(resized.orthoMpp).toBe(on.orthoMpp);
  expect.soft(near(resized.view!.position, on.view!.position, 1e-6)).toBe(true);
  expect.soft(red0 !== null && red1 !== null).toBe(true);
  if (red0 !== null && red1 !== null) {
    // 縮尺が同じなので赤の箱の縦の px と、画面の中央からの px は変わらない(見える高さを保つ作りなら縦は 800 ÷ 1000 前後の比で縮む)。
    expect.soft(Math.abs(red1.height - red0.height)).toBeLessThanOrEqual(2);
    const o0 = off(red0, c0);
    const o1 = off(red1, c1);
    expect.soft(Math.abs(o1.dx - o0.dx)).toBeLessThanOrEqual(2);
    expect.soft(Math.abs(o1.dy - o0.dy)).toBeLessThanOrEqual(2);
  }
});
