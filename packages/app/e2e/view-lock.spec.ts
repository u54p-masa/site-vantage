// 機能試験 FT-4100〜FT-4104(test-functional/view-lock.yml。ビューの固定。機能設計 §60、詳細設計 §60)。
// トップに固定してドラッグで視点が水平に動き方位・仰角が変わらないこと、クロップ中にサイドに固定して横ドラッグで方位だけが変わり注視点が箱の中心であること、
// 固定先の切り替えと解除で元の操作に戻ること、鍵が字の無い同じ錠前でパノラマの表示で解けてフローティングの全部が押せない見た目になること・ja/en の名前を見る。視点は試験の口 dollhouse() で読む。
// 2026-11-21 から「視点の操作」のパネルは向きのボタン + 鍵の 4 組(機能設計 §58.15.2・§60.3)。プライマリは手順 VO でフローティング view-ops-floating を出したままにして、その中で押す・読む。
// ドールハウスは表示設定のポップオーバー、クロップは帯の主ボタン view-crop(support/crop.ts)。
import { rmSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import type { FloorMapProbe, PanoViewProbe, ProbeDollhouse } from '../src/shared/test-probe.ts';
import { MAP_SITE_ID, MAP_SITE_NAME, mapSiteModel, panoMapSite } from './fake-ivion/pano-map-site.ts';
import { FakeIvion } from './fake-ivion/server.ts';
import { AppHandle, WAIT_MS } from './support/app.ts';
import { MAP_SITE_BOX, closeDisplaySettings, cropButton, dollhouseSwitch, placeSiteCrop, toggleCrop } from './support/crop.ts';
import { JA_ENV, dragCanvas, near, waitStill, wheel } from './support/ft.ts';

interface ProbeCrop {
  readonly box: { readonly center: readonly number[]; readonly size: readonly number[]; readonly yaw: number } | null;
}
type Probe = { crop(): ProbeCrop | null; dollhouse(): ProbeDollhouse | null; panoView(): PanoViewProbe | null; floorMap(): FloorMapProbe | null };
type MapCrop = NonNullable<NonNullable<FloorMapProbe['drawn']>['crop']>;

let fake: FakeIvion | null = null;
let app: AppHandle | null = null;

test.afterEach(async () => {
  await app?.cleanup();
  app = null;
  await fake?.stop();
  fake = null;
});

const LOCKS = ['top', 'bottom', 'side', 'bird'] as const;
const log = (id: string, o: unknown): void => console.log(`[${id}] ${JSON.stringify(o)}`);
const doll = (a: AppHandle): Promise<ProbeDollhouse> => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.dollhouse()!);
const crop = (a: AppHandle): Promise<ProbeCrop> => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.crop()!);
const pano = (a: AppHandle): Promise<PanoViewProbe> => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.panoView()!);
const mapCrop = (a: AppHandle): Promise<MapCrop | null> => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.floorMap()?.drawn?.crop ?? null);

/** 手順 VO: 帯の view-ops でフローティングを出す(出ていれば押さない)。 */
async function vo(a: AppHandle): Promise<void> {
  const b = a.testId('view-ops');
  await expect(b).toBeVisible({ timeout: WAIT_MS });
  if ((await b.getAttribute('aria-pressed')) !== 'true') await b.click();
  await expect(a.testId('view-ops-floating')).toBeVisible({ timeout: WAIT_MS });
}
/** フローティングの中の選択肢を押す(フローティングは出したまま)。 */
async function pick(a: AppHandle, id: string): Promise<void> {
  await vo(a);
  const item = a.testId('view-ops-floating').getByTestId(id);
  await expect(item).toBeEnabled({ timeout: WAIT_MS });
  await item.click();
}
/** 押した見た目(view-crop は帯の主ボタン、ほかはフローティングの選択肢)。 */
const pressed = async (a: AppHandle, id: string): Promise<string | null> => {
  if (id === 'view-crop') return cropButton(a.page).getAttribute('aria-pressed');
  await vo(a);
  return a.testId('view-ops-floating').getByTestId(id).getAttribute('aria-pressed');
};
/** 押せるか(view-crop・view-fit は帯、view-dollhouse-toggle は表示設定のポップオーバー、ほかはフローティング)。 */
const enabledOf = async (a: AppHandle, id: string): Promise<boolean> => {
  if (id === 'view-crop') return cropButton(a.page).isEnabled();
  if (id === 'view-fit') return a.testId('view-fit').isEnabled();
  if (id === 'view-dollhouse-toggle') {
    const sw = await dollhouseSwitch(a.page);
    const e = await sw.isEnabled();
    await closeDisplaySettings(a.page);
    return e;
  }
  await vo(a);
  return a.testId('view-ops-floating').getByTestId(id).isEnabled();
};
const enabledAll = async (a: AppHandle, ids: readonly string[]): Promise<Record<string, boolean>> => {
  const out: Record<string, boolean> = {};
  for (const id of ids) out[id] = await enabledOf(a, id);
  return out;
};

async function launch(caseId: string, extra: boolean, extraEnv: Record<string, string> = {}): Promise<AppHandle> {
  fake = extra ? await FakeIvion.start({ catalog: 'none', extraSites: [await panoMapSite()] }) : await FakeIvion.start();
  if (extra) fake.setSiteModel(MAP_SITE_ID, mapSiteModel());
  const a = new AppHandle({ caseId, extraEnv: { ...JA_ENV, ...extraEnv } });
  rmSync(a.workDir, { recursive: true, force: true });
  app = a;
  await a.launch();
  await a.loginWithMandate(fake, fake.F1, 'inst1');
  await a.openSite(extra ? MAP_SITE_NAME : 'Alpha 現場');
  await a.waitSettled();
  await waitStill(a);
  return a;
}

test('FT-4100 トップに固定すると真下を向いて方位と高さを保ち、ドラッグで水平に動いて方位・仰角が変わらず、ホイールで高さ(平行投影は縮尺)が変わり、向き・ドールハウス・オービットが押せない', async () => {
  const a = await launch('FT-4100', false);
  await vo(a);
  const before = await doll(a);
  await pick(a, 'view-lock-top');
  await waitStill(a);
  const on = await doll(a);
  const top = await pressed(a, 'view-lock-top');
  const enabled = await enabledAll(a, ['view-orient-top', 'view-orient-bird', 'view-orbit', 'view-projection', ...LOCKS.map((l) => `view-lock-${l}`), 'view-dollhouse-toggle', 'view-crop', 'view-fit']);
  await a.shot('top');
  await dragCanvas(a, 120, 60);
  await waitStill(a);
  const dragged = await doll(a);
  await dragCanvas(a, -80, 40, { button: 'right' });
  await waitStill(a);
  const right = await doll(a);
  await wheel(a, 2);
  await waitStill(a);
  const wheeled = await doll(a);
  await pick(a, 'view-projection');
  await waitStill(a);
  const ortho = await doll(a);
  await wheel(a, 1);
  await waitStill(a);
  const orthoWheeled = await doll(a);
  log('FT-4100', { before: before.view, on: on.view, lock: on.viewLock, top, enabled, dragged: dragged.view, right: right.view, wheeled: wheeled.view, ortho: { lock: ortho.viewLock, view: ortho.view, h: ortho.orthoMpp }, orthoWheeled: { view: orthoWheeled.view, h: orthoWheeled.orthoMpp } });
  expect.soft(on.viewLock).toBe('top');
  expect.soft(top).toBe('true');
  expect.soft(Math.abs(on.view!.pitch + 89.9)).toBeLessThanOrEqual(0.01);
  expect.soft(Math.abs(on.view!.yaw - before.view!.yaw)).toBeLessThanOrEqual(0.01);
  expect.soft(Math.abs(on.view!.position[2] - before.view!.position[2])).toBeLessThanOrEqual(0.01);
  expect.soft(on.orbit).toBeNull();
  // 向き・ドールハウス・オービットは押せず、4 つの鍵・平行投影・クロップ・全体を表示は押せる。
  expect.soft(enabled).toEqual({
    'view-orient-top': false,
    'view-orient-bird': false,
    'view-orbit': false,
    'view-projection': true,
    'view-lock-top': true,
    'view-lock-bottom': true,
    'view-lock-side': true,
    'view-lock-bird': true,
    'view-dollhouse-toggle': false,
    'view-crop': true,
    'view-fit': true,
  });
  for (const v of [dragged, right]) {
    expect.soft(Math.abs(v.view!.yaw - on.view!.yaw)).toBeLessThanOrEqual(0.01);
    expect.soft(Math.abs(v.view!.pitch - on.view!.pitch)).toBeLessThanOrEqual(0.01);
    expect.soft(Math.abs(v.view!.position[2] - on.view!.position[2])).toBeLessThanOrEqual(0.01);
  }
  expect.soft(Math.hypot(dragged.view!.position[0] - on.view!.position[0], dragged.view!.position[1] - on.view!.position[1])).toBeGreaterThan(0.1);
  expect.soft(Math.hypot(right.view!.position[0] - dragged.view!.position[0], right.view!.position[1] - dragged.view!.position[1])).toBeGreaterThan(0.1);
  // 透視のホイールは鉛直だけ(奥へ 2 段で下がる)。
  expect.soft(near(wheeled.view!.position.slice(0, 2), right.view!.position.slice(0, 2), 0.01)).toBe(true);
  expect.soft(wheeled.view!.position[2]).toBeLessThan(right.view!.position[2] - 0.1);
  expect.soft(Math.abs(wheeled.view!.pitch + 89.9)).toBeLessThanOrEqual(0.01);
  // 平行投影でも固定を保ち、ホイールで縮尺が 1.1 ^ (−100 ÷ 40) 倍になり、高さは変わらない。
  expect.soft(ortho.viewLock).toBe('top');
  expect.soft(ortho.projection).toBe('ortho');
  expect.soft(Math.abs(ortho.view!.pitch + 89.9)).toBeLessThanOrEqual(0.01);
  expect.soft(Math.abs(orthoWheeled.orthoMpp! / ortho.orthoMpp! - 1.1 ** -2.5)).toBeLessThanOrEqual(0.01);
  expect.soft(Math.abs(orthoWheeled.view!.position[2] - ortho.view!.position[2])).toBeLessThanOrEqual(0.01);
});

test('FT-4101 クロップ中にサイドに固定すると箱の中心を注視点に仰角 0° になり、横のドラッグで方位だけが変わり、縦のドラッグでは動かず、ホイールで距離が変わり、箱を動かし終えると新しい中心へ移り、クロップを切っても中心は変わらない', async () => {
  // 偽 IVION の Alpha 現場には 2D マップが無い(地図のペインは「表示しているデータセットとサイトに 2D マップがありません」)ので、手順 4 の地図のドラッグのために地図棟で流す(箱はそのサイトの箱 (56, 64, 1.5))。
  const a = await launch('FT-4101', true);
  // 手順 C: 帯の view-crop で入れ、手順 CB でサイトの箱 BS を置いて開き直し、同じサイトを開く。
  await toggleCrop(a.page, true);
  await a.testId('view-cropping').waitFor();
  await placeSiteCrop(a, fake!, fake!.F1, 'inst1', MAP_SITE_ID, MAP_SITE_BOX);
  await a.openSite(MAP_SITE_NAME);
  await a.testId('view-cropping').waitFor();
  await a.waitSettled();
  await waitStill(a);
  const b0 = (await crop(a)).box!;
  await vo(a);
  const before = await doll(a);
  await pick(a, 'view-lock-side');
  await waitStill(a);
  const on = await doll(a);
  const sidePressed = await pressed(a, 'view-lock-side');
  await dragCanvas(a, 150, 80);
  await waitStill(a);
  const dragged = await doll(a);
  await dragCanvas(a, 0, 100);
  await waitStill(a);
  const vertical = await doll(a);
  await wheel(a, 1);
  await waitStill(a);
  const wheeled = await doll(a);
  // 2D フロアマップで箱を右へ 40 px 動かして離す(口 M の corners の重心から)。
  const fm = await a.page.evaluate(() => {
    const f = (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.floorMap();
    return f === null ? null : { view: f.drawn?.view ?? null, maps: f.drawn?.maps ?? null, crop: f.drawn?.crop ?? null };
  });
  log('FT-4101 map', { canvases: await a.testId('floor-map-canvas').count(), fm });
  await expect.poll(async () => (await mapCrop(a)) !== null, { message: '地図に箱が描かれない' }).toBe(true);
  const m0 = (await mapCrop(a))!;
  const c = { x: m0.corners.reduce((s, p) => s + p[0], 0) / 4, y: m0.corners.reduce((s, p) => s + p[1], 0) / 4 };
  const r = (await a.testId('floor-map-canvas').boundingBox())!;
  await a.page.mouse.move(r.x + c.x, r.y + c.y);
  await a.page.mouse.down();
  for (let i = 1; i <= 10; i++) await a.page.mouse.move(r.x + c.x + (40 * i) / 10, r.y + c.y);
  await a.page.mouse.up();
  await waitStill(a);
  const box1 = (await crop(a)).box!;
  const moved = await doll(a);
  await toggleCrop(a.page, false);
  await waitStill(a);
  const off = await doll(a);
  log('FT-4101', { b0, before: before.view, on: { lock: on.viewLock, orbit: on.orbit, view: on.view }, sidePressed, dragged: dragged.orbit, vertical: { orbit: vertical.orbit, view: vertical.view }, wheeled: wheeled.orbit, mapCenter: c, box1, moved: moved.orbit, off: { lock: off.viewLock, orbit: off.orbit } });
  expect.soft(near(b0.center, MAP_SITE_BOX.center, 0.01)).toBe(true);
  expect.soft(on.viewLock).toBe('side');
  expect.soft(sidePressed).toBe('true');
  expect.soft(on.orbit).not.toBeNull();
  expect.soft(near(on.orbit!.target, MAP_SITE_BOX.center, 0.01)).toBe(true);
  expect.soft(Math.abs(on.orbit!.pitch)).toBeLessThanOrEqual(0.01);
  expect.soft(Math.abs(on.view!.pitch)).toBeLessThanOrEqual(0.01);
  expect.soft(Math.abs(on.orbit!.yaw - before.view!.yaw)).toBeLessThanOrEqual(0.01);
  // 斜めのドラッグで方位だけが変わる。
  expect.soft(Math.abs(dragged.orbit!.yaw - on.orbit!.yaw)).toBeGreaterThan(1);
  expect.soft(Math.abs(dragged.orbit!.pitch)).toBeLessThanOrEqual(0.01);
  expect.soft(near(dragged.orbit!.target, on.orbit!.target, 0.01)).toBe(true);
  expect.soft(Math.abs(dragged.orbit!.distance - on.orbit!.distance)).toBeLessThanOrEqual(0.01);
  // 縦のドラッグでは view が変わらない。
  expect.soft(near(vertical.view!.position, dragged.view!.position, 0.001)).toBe(true);
  expect.soft(Math.abs(vertical.view!.yaw - dragged.view!.yaw)).toBeLessThanOrEqual(0.001);
  expect.soft(Math.abs(vertical.view!.pitch - dragged.view!.pitch)).toBeLessThanOrEqual(0.001);
  expect.soft(Math.abs(wheeled.orbit!.distance / vertical.orbit!.distance - 0.9)).toBeLessThanOrEqual(0.01);
  // 箱を動かし終えると新しい中心へ移り、距離・方位・仰角は変わらない。
  expect.soft(Math.hypot(box1.center[0]! - b0.center[0]!, box1.center[1]! - b0.center[1]!)).toBeGreaterThan(0.1);
  expect.soft(moved.viewLock).toBe('side');
  expect.soft(near(moved.orbit!.target, box1.center, 0.01)).toBe(true);
  expect.soft(Math.abs(moved.orbit!.distance - wheeled.orbit!.distance)).toBeLessThanOrEqual(0.01);
  expect.soft(Math.abs(moved.orbit!.yaw - wheeled.orbit!.yaw)).toBeLessThanOrEqual(0.01);
  expect.soft(Math.abs(moved.orbit!.pitch)).toBeLessThanOrEqual(0.01);
  // クロップを切っても固定のまま、中心は変わらない。
  expect.soft(off.viewLock).toBe('side');
  expect.soft(near(off.orbit!.target, moved.orbit!.target, 0.01)).toBe(true);
});

test('FT-4102 固定の間に別の向きの鍵を押すと固定先が替わり、押している鍵をもう一度押すと解け、視点が動かず、ドラッグで向きが変わる元の操作に戻る', async () => {
  const a = await launch('FT-4102', false);
  await vo(a);
  await pick(a, 'view-lock-top');
  await waitStill(a);
  const sideEnabledInTop = await enabledOf(a, 'view-lock-side');
  await pick(a, 'view-lock-side');
  await waitStill(a);
  const side = await doll(a);
  const topAfterSide = await pressed(a, 'view-lock-top');
  const sideAfterSide = await pressed(a, 'view-lock-side');
  await pick(a, 'view-lock-side');
  await waitStill(a);
  const off = await doll(a);
  const sideOff = await pressed(a, 'view-lock-side');
  const enabled = await enabledAll(a, ['view-orient-top', 'view-orbit', 'view-dollhouse-toggle']);
  await dragCanvas(a, 100, 60);
  await waitStill(a);
  const dragged = await doll(a);
  log('FT-4102', { sideEnabledInTop, side: { lock: side.viewLock, view: side.view }, topAfterSide, sideAfterSide, off: { lock: off.viewLock, view: off.view, orbit: off.orbit, camera: off.camera }, sideOff, enabled, dragged: dragged.view });
  expect.soft(sideEnabledInTop).toBe(true);
  expect.soft(side.viewLock).toBe('side');
  expect.soft(sideAfterSide).toBe('true');
  expect.soft(topAfterSide).toBe('false');
  expect.soft(off.viewLock).toBe('none');
  expect.soft(sideOff).toBe('false');
  expect.soft(enabled).toEqual({ 'view-orient-top': true, 'view-orbit': true, 'view-dollhouse-toggle': true });
  expect.soft(near(off.view!.position, side.view!.position, 0.01)).toBe(true);
  expect.soft(Math.abs(off.view!.yaw - side.view!.yaw)).toBeLessThanOrEqual(0.01);
  expect.soft(Math.abs(off.view!.pitch - side.view!.pitch)).toBeLessThanOrEqual(0.01);
  expect.soft(off.orbit).toBeNull();
  expect.soft(off.camera).toBe('firstPerson');
  // 一人称の見回し: 位置は変わらず向きが変わる。
  expect.soft(near(dragged.view!.position, off.view!.position, 0.01)).toBe(true);
  expect.soft(Math.abs(dragged.view!.yaw - off.view!.yaw) + Math.abs(dragged.view!.pitch - off.view!.pitch)).toBeGreaterThan(1);
});

test('FT-4103 固定の鍵は字の無い同じ錠前のアイコンで、題と aria-label の固定の名前が ja/en で替わり、パネルに段の題が無く、パノラマの表示へ入ると固定が解けて、フローティングは出たまま全部の選択肢と鍵が押せない見た目になる', async () => {
  const a = await launch('FT-4103', true);
  await vo(a);
  const panelOf = () => a.testId('view-ops-floating').locator('sv-view-ops-panel');
  const read = async (): Promise<{ keys: { title: string | null; aria: string | null; text: string; svgs: number; svg: string }[]; panel: string[]; panelTestIds: number }> => {
    const keys = [];
    for (const l of LOCKS) {
      const k = a.testId('view-ops-floating').getByTestId(`view-lock-${l}`);
      keys.push({
        title: await k.getAttribute('title'),
        aria: await k.getAttribute('aria-label'),
        text: (await k.innerText()).replace(/\s+/g, ''),
        svgs: await k.locator('svg').count(),
        svg: await k.evaluate((e) => e.querySelector('svg')?.innerHTML ?? ''),
      });
    }
    // 窓の中のパネルは view-ops-panel(詳細設計 center-layout §58.17)。テスト ID が無いときも中身の判定を続けるため、窓の中の sv-view-ops-panel で読む(テスト ID の有無は別に判定する)。
    const panelTestIds = await a.testId('view-ops-panel').count();
    const panel = (await panelOf().innerText()).split(/\s+/).filter((s) => s !== '');
    return { keys, panel, panelTestIds };
  };
  /** フローティングの中の選択肢・向きのボタン・鍵(パネルの button)が押せるか(disabled か aria-disabled が真なら押せない)。 */
  const panelEnabled = (): Promise<Record<string, boolean>> =>
    panelOf().evaluate((p) => Object.fromEntries([...p.querySelectorAll('button')].map((b) => [b.getAttribute('data-testid') ?? '?', !(b as HTMLButtonElement).disabled && b.getAttribute('aria-disabled') !== 'true'])));
  const ja = await read();
  await pick(a, 'view-lock-bottom');
  await waitStill(a);
  const locked = (await doll(a)).viewLock;
  await a.testId('view-kind-pano').click();
  await expect.poll(async () => (await pano(a)).kind).toBe('pano');
  const panoLock = (await doll(a)).viewLock;
  const counts = { ops: await a.testId('view-ops').count(), floating: await a.testId('view-ops-floating').count() };
  const inPano = await panelEnabled();
  await a.shot('pano');
  await a.testId('view-kind-cloud').click();
  await expect.poll(async () => (await pano(a)).kind).toBe('cloud');
  await waitStill(a);
  const back = (await doll(a)).viewLock;
  const backPressed = await pressed(a, 'view-lock-bottom');
  const inCloud = await panelEnabled();
  await a.toggleLanguage();
  await expect(a.page.locator('html')).toHaveAttribute('lang', 'en');
  const en = await read();
  log('FT-4103', { ja, locked, panoLock, counts, inPano, back, backPressed, inCloud, en });
  expect.soft(ja.keys.map((n) => n.title)).toEqual(['トップビューに固定', 'ボトムビューに固定', 'サイドビューに固定(Z 軸の周りに回る)', 'バードビューに固定(Z 軸の周りに回る)']);
  expect.soft(ja.keys.every((n) => n.title === n.aria)).toBe(true);
  expect.soft(ja.keys.map((n) => n.text)).toEqual(['', '', '', '']);
  expect.soft(ja.keys.map((n) => n.svgs)).toEqual([1, 1, 1, 1]);
  expect.soft(ja.keys[0]!.svg).not.toBe('');
  expect.soft(ja.keys.every((n) => n.svg === ja.keys[0]!.svg)).toBe(true);
  expect.soft(ja.panelTestIds, '窓の中の view-ops-panel').toBe(1);
  expect.soft(ja.panel).toEqual(['オービット', '平行投影', 'トップ', 'ボトム', 'サイド', 'バード']);
  expect.soft(locked).toBe('bottom');
  expect.soft(panoLock).toBe('none');
  expect.soft(counts).toEqual({ ops: 1, floating: 1 });
  expect.soft(Object.keys(inPano).length).toBe(10);
  expect.soft(Object.values(inPano).every((e) => !e)).toBe(true);
  expect.soft(back).toBe('none');
  expect.soft(backPressed).toBe('false');
  expect.soft(Object.values(inCloud).every((e) => e)).toBe(true);
  expect.soft(en.keys.map((n) => n.title)).toEqual(['Lock to top view', 'Lock to bottom view', 'Lock to side view (orbit around Z)', "Lock to bird's-eye view (orbit around Z)"]);
  expect.soft(en.keys.every((n) => n.title === n.aria)).toBe(true);
  expect.soft(en.keys.map((n) => n.text)).toEqual(['', '', '', '']);
  expect.soft(en.keys.map((n) => n.svg)).toEqual(ja.keys.map((n) => n.svg));
  expect.soft(en.panel).toEqual(['Orbit', 'Ortho', 'Top', 'Bottom', 'Side', 'Bird']);
});

test('FT-4104 透視・平行投影 × 一人称・オービット × クロップの有無でサイド・トップの固定を解いても、視点と見える高さ・オービットの距離が変わらない', async () => {
  test.setTimeout(10 * 60_000);
  const a = await launch('FT-4104', false);
  await vo(a);
  const rows: { combo: string; locked: string; before: ProbeDollhouse; after: ProbeDollhouse }[] = [];
  const setToggle = async (id: string, on: boolean): Promise<void> => {
    if (id === 'view-crop') await toggleCrop(a.page, on);
    else if (((await pressed(a, id)) === 'true') !== on) await pick(a, id);
  };
  for (const ortho of [false, true]) {
    for (const orbit of [false, true]) {
      for (const cropOn of [false, true]) {
        for (const lock of ['side', 'top'] as const) {
          await setToggle('view-crop', false);
          await setToggle('view-orbit', orbit);
          await setToggle('view-projection', ortho);
          await a.testId('view-fit').click();
          await waitStill(a);
          if (cropOn) await setToggle('view-crop', true);
          await pick(a, `view-lock-${lock}`);
          await waitStill(a);
          // 固定の間に少し回す・動かしてから解く(固定の中の値で解いても変わらないこと)。
          const cb = (await a.testId('view-canvas').boundingBox())!;
          await dragCanvas(a, 80, 0, { from: { x: cb.x + 40, y: cb.y + 40 } });
          await waitStill(a);
          const before = await doll(a);
          await pick(a, `view-lock-${lock}`);
          await waitStill(a);
          const after = await doll(a);
          rows.push({ combo: `${ortho ? 'ortho' : 'persp'}/${orbit ? 'orbit' : 'fp'}/${cropOn ? 'crop' : 'nocrop'}/${lock}`, locked: before.viewLock, before, after });
        }
      }
    }
  }
  expect.soft(rows.length).toBe(16);
  for (const r of rows) {
    const { before: b, after: f } = r;
    log('FT-4104', { combo: r.combo, before: { view: b.view, h: b.orthoMpp, d: b.orbit?.distance ?? null, lock: b.viewLock }, after: { view: f.view, h: f.orthoMpp, d: f.orbit?.distance ?? null, lock: f.viewLock } });
    expect.soft(r.locked, `${r.combo} lock`).toBe(r.combo.endsWith('/side') ? 'side' : 'top');
    expect.soft(f.viewLock, r.combo).toBe('none');
    expect.soft(near(f.view!.position, b.view!.position, 0.01), `${r.combo} position`).toBe(true);
    expect.soft(Math.abs(f.view!.yaw - b.view!.yaw), `${r.combo} yaw`).toBeLessThanOrEqual(0.01);
    expect.soft(Math.abs(f.view!.pitch - b.view!.pitch), `${r.combo} pitch`).toBeLessThanOrEqual(0.01);
    if (b.orthoMpp !== null) expect.soft(Math.abs(f.orthoMpp! / b.orthoMpp - 1), `${r.combo} orthoMpp`).toBeLessThanOrEqual(0.001);
    else expect.soft(f.orthoMpp, `${r.combo} orthoMpp`).toBeNull();
    // オービットのまま戻るときは、固定の間の注視点までの距離を保つ(サイドの固定の距離)。
    if (b.orbit !== null && f.orbit !== null && r.combo.includes('/side')) expect.soft(Math.abs(f.orbit.distance - b.orbit.distance), `${r.combo} distance`).toBeLessThanOrEqual(0.01);
  }
});
