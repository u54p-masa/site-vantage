// 機能試験 FT-4100〜FT-4103(test-functional/view-lock.yml。ビューの固定。詳細設計 §60)。
// トップに固定してドラッグで視点が水平に動き方位・仰角が変わらないこと、サイドに固定して横ドラッグで方位だけが変わり注視点が箱の中心であること、
// 解除で元の操作に戻ること、パノラマの表示で解けて組が出ないこと・ja/en の名前を見る。視点は試験の口 dollhouse() で読む。
// 2026-11-07 から固定・向き・オービット・平行投影は帯の「視点の操作」のパネルの選択肢、ドールハウスは表示設定のポップオーバー、クロップは帯の主ボタン view-crop(support/crop.ts)。
import { rmSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import type { PanoViewProbe, ProbeDollhouse } from '../src/shared/test-probe.ts';
import { MAP_SITE_ID, MAP_SITE_NAME, mapSiteModel, panoMapSite } from './fake-ivion/pano-map-site.ts';
import { FakeIvion } from './fake-ivion/server.ts';
import { AppHandle } from './support/app.ts';
import { chooseViewOp, closeDisplaySettings, closeViewMenu, cropButton, dollhouseSwitch, openViewMenu, toggleCrop, viewOpState } from './support/crop.ts';
import { JA_ENV, dragCanvas, near, waitStill, wheel } from './support/ft.ts';

interface ProbeCrop {
  readonly box: { readonly center: readonly number[]; readonly size: readonly number[]; readonly yaw: number } | null;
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
const doll = (a: AppHandle): Promise<ProbeDollhouse> => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.dollhouse()!);
const crop = (a: AppHandle): Promise<ProbeCrop> => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.crop()!);
const pano = (a: AppHandle): Promise<PanoViewProbe> => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.panoView()!);
/** 押した見た目(view-crop は帯の主ボタン、ほかは「視点の操作」のパネルの選択肢)。 */
const pressed = async (a: AppHandle, id: string): Promise<string | null> => (id === 'view-crop' ? cropButton(a.page).getAttribute('aria-pressed') : String((await viewOpState(a.page, id)).pressed));
/** 押せるか(view-crop は帯、view-dollhouse-toggle は表示設定のポップオーバー、ほかは「視点の操作」のパネル)。 */
const enabledOf = async (a: AppHandle, id: string): Promise<boolean> => {
  if (id === 'view-crop') return cropButton(a.page).isEnabled();
  if (id === 'view-dollhouse-toggle') {
    const sw = await dollhouseSwitch(a.page);
    const e = await sw.isEnabled();
    await closeDisplaySettings(a.page);
    return e;
  }
  return (await viewOpState(a.page, id)).enabled;
};
const enabledAll = async (a: AppHandle, ids: readonly string[]): Promise<boolean[]> => {
  const out: boolean[] = [];
  for (const id of ids) out.push(await enabledOf(a, id));
  return out;
};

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

test('FT-4100 トップに固定すると真下を向いて方位と高さを保ち、ドラッグで水平に動いて方位・仰角が変わらず、ホイールで高さ(平行投影は見える高さ)が変わり、向き・ドールハウス・オービットが押せない', async () => {
  const a = await launch('FT-4100', false);
  const before = await doll(a);
  await chooseViewOp(a.page, 'view-lock-top');
  await waitStill(a);
  const on = await doll(a);
  const top = await pressed(a, 'view-lock-top');
  const enabled = await enabledAll(a, ['view-orient-top', 'view-orient-bird', 'view-dollhouse-toggle', 'view-orbit', 'view-projection', 'view-crop']);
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
  await chooseViewOp(a.page, 'view-projection');
  await waitStill(a);
  const ortho = await doll(a);
  await wheel(a, 1);
  await waitStill(a);
  const orthoWheeled = await doll(a);
  log('FT-4100', { before: before.view, on: on.view, lock: on.viewLock, top, enabled, dragged: dragged.view, right: right.view, wheeled: wheeled.view, ortho: { lock: ortho.viewLock, view: ortho.view, h: ortho.orthoHeight }, orthoWheeled: { view: orthoWheeled.view, h: orthoWheeled.orthoHeight } });
  expect.soft(on.viewLock).toBe('top');
  expect.soft(top).toBe('true');
  expect.soft(Math.abs(on.view!.pitch + 89.9)).toBeLessThanOrEqual(0.01);
  expect.soft(Math.abs(on.view!.yaw - before.view!.yaw)).toBeLessThanOrEqual(0.01);
  expect.soft(Math.abs(on.view!.position[2] - before.view!.position[2])).toBeLessThanOrEqual(0.01);
  expect.soft(on.orbit).toBeNull();
  // 向き(2 つを代表に)・ドールハウス・オービットは押せず、平行投影とクロップは押せる。
  expect.soft(enabled).toEqual([false, false, false, false, true, true]);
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
  // 平行投影でも固定を保ち、ホイールで見える高さが 0.9 倍になり、高さは変わらない。
  expect.soft(ortho.viewLock).toBe('top');
  expect.soft(ortho.projection).toBe('ortho');
  expect.soft(Math.abs(ortho.view!.pitch + 89.9)).toBeLessThanOrEqual(0.01);
  expect.soft(Math.abs(orthoWheeled.orthoHeight! / ortho.orthoHeight! - 0.9)).toBeLessThanOrEqual(0.01);
  expect.soft(Math.abs(orthoWheeled.view!.position[2] - ortho.view!.position[2])).toBeLessThanOrEqual(0.01);
});

test('FT-4101 サイドに固定すると注視点が表示している箱の中心で仰角 0° になり、横・縦のドラッグで方位だけが変わり、ホイールで距離が変わり、クロップ中は箱の中心を注視点にする', async () => {
  const a = await launch('FT-4101', false);
  // 見せる範囲の中心(オービットの全体を表示の注視点)を基準にする。データセットを隠さず階の切り取りも無いので、表示している箱の中心と同じ。
  await chooseViewOp(a.page, 'view-orbit');
  await a.testId('view-fit').click();
  await waitStill(a);
  const center = (await doll(a)).orbit!.target;
  await chooseViewOp(a.page, 'view-orbit');
  await waitStill(a);
  const before = await doll(a);
  await chooseViewOp(a.page, 'view-lock-side');
  await waitStill(a);
  const on = await doll(a);
  await dragCanvas(a, 150, 80);
  await waitStill(a);
  const dragged = await doll(a);
  await dragCanvas(a, 0, 100);
  await waitStill(a);
  const vertical = await doll(a);
  await wheel(a, 1);
  await waitStill(a);
  const wheeled = await doll(a);
  await toggleCrop(a.page, true);
  await waitStill(a);
  const cropped = await doll(a);
  const box = (await crop(a)).box;
  log('FT-4101', { center, before: before.view, on: { lock: on.viewLock, orbit: on.orbit }, dragged: dragged.orbit, vertical: vertical.orbit, wheeled: wheeled.orbit, cropped: cropped.orbit, box: box?.center });
  expect.soft(on.viewLock).toBe('side');
  expect.soft(await pressed(a, 'view-lock-side')).toBe('true');
  expect.soft(on.orbit).not.toBeNull();
  expect.soft(near(on.orbit!.target, center, 0.01)).toBe(true);
  expect.soft(Math.abs(on.orbit!.pitch)).toBeLessThanOrEqual(0.01);
  expect.soft(Math.abs(on.orbit!.yaw - before.view!.yaw)).toBeLessThanOrEqual(0.01);
  expect.soft(Math.abs(dragged.orbit!.yaw - on.orbit!.yaw)).toBeGreaterThan(1);
  expect.soft(Math.abs(dragged.orbit!.pitch)).toBeLessThanOrEqual(0.01);
  expect.soft(near(dragged.orbit!.target, center, 0.01)).toBe(true);
  expect.soft(Math.abs(dragged.orbit!.distance - on.orbit!.distance)).toBeLessThanOrEqual(0.01);
  // 縦のドラッグは受けない。
  expect.soft(Math.abs(vertical.orbit!.yaw - dragged.orbit!.yaw)).toBeLessThanOrEqual(0.01);
  expect.soft(Math.abs(vertical.orbit!.pitch)).toBeLessThanOrEqual(0.01);
  expect.soft(Math.abs(wheeled.orbit!.distance / vertical.orbit!.distance - 0.9)).toBeLessThanOrEqual(0.01);
  // クロップを入れても固定のまま、注視点がクロップの箱の中心へ移る。
  expect.soft(cropped.viewLock).toBe('side');
  expect.soft(box).not.toBeNull();
  if (box !== null) expect.soft(near(cropped.orbit!.target, box.center, 0.01)).toBe(true);
  expect.soft(Math.abs(cropped.orbit!.pitch)).toBeLessThanOrEqual(0.01);
});

test('FT-4102 押している固定のボタンをもう一度押すと解け、視点が動かず、ドラッグで向きが変わる元の操作に戻る', async () => {
  const a = await launch('FT-4102', false);
  await chooseViewOp(a.page, 'view-lock-top');
  await waitStill(a);
  await chooseViewOp(a.page, 'view-lock-side');
  await waitStill(a);
  const side = await doll(a);
  const topAfterSide = await pressed(a, 'view-lock-top');
  await chooseViewOp(a.page, 'view-lock-side');
  await waitStill(a);
  const off = await doll(a);
  const sideOff = await pressed(a, 'view-lock-side');
  const enabled = await enabledAll(a, ['view-orient-top', 'view-dollhouse-toggle', 'view-orbit']);
  await dragCanvas(a, 100, 60);
  await waitStill(a);
  const dragged = await doll(a);
  log('FT-4102', { side: { lock: side.viewLock, view: side.view }, topAfterSide, off: { lock: off.viewLock, view: off.view, orbit: off.orbit, camera: off.camera }, sideOff, enabled, dragged: dragged.view });
  expect.soft(side.viewLock).toBe('side');
  expect.soft(topAfterSide).toBe('false');
  expect.soft(off.viewLock).toBe('none');
  expect.soft(sideOff).toBe('false');
  expect.soft(enabled).toEqual([true, true, true]);
  expect.soft(near(off.view!.position, side.view!.position, 0.01)).toBe(true);
  expect.soft(Math.abs(off.view!.yaw - side.view!.yaw)).toBeLessThanOrEqual(0.01);
  expect.soft(Math.abs(off.view!.pitch - side.view!.pitch)).toBeLessThanOrEqual(0.01);
  expect.soft(off.orbit).toBeNull();
  expect.soft(off.camera).toBe('firstPerson');
  // 一人称の見回し: 位置は変わらず向きが変わる。
  expect.soft(near(dragged.view!.position, off.view!.position, 0.01)).toBe(true);
  expect.soft(Math.abs(dragged.view!.yaw - off.view!.yaw) + Math.abs(dragged.view!.pitch - off.view!.pitch)).toBeGreaterThan(1);
});

test('FT-4103 パノラマの表示へ入ると固定が解け、パノラマの表示の間は固定のボタンの組が出ず、名前が ja/en で替わる', async () => {
  const a = await launch('FT-4103', true);
  const ids = ['top', 'bottom', 'side'].map((b) => `view-lock-${b}`);
  // 固定の選択肢は帯の「視点の操作」のパネルの固定の段(2026-11-07。機能設計 §60.3・§58.15)。パネルを開いて読み、閉じる。
  const names = async (): Promise<{ title: string | null; aria: string | null }[]> => {
    await openViewMenu(a.page);
    const out = await Promise.all(ids.map(async (id) => ({ title: await a.testId(id).getAttribute('title'), aria: await a.testId(id).getAttribute('aria-label') })));
    await closeViewMenu(a.page);
    return out;
  };
  const ja = await names();
  await openViewMenu(a.page);
  const group = await a.testId('view-lock-top').locator('xpath=..').getAttribute('aria-label');
  await closeViewMenu(a.page);
  await chooseViewOp(a.page, 'view-lock-bottom');
  await waitStill(a);
  const locked = (await doll(a)).viewLock;
  await a.testId('view-kind-pano').click();
  await expect.poll(async () => (await pano(a)).kind).toBe('pano');
  const inPano = [...(await Promise.all(ids.map((id) => a.testId(id).count()))), await a.testId('view-ops').count()];
  const panoLock = (await doll(a)).viewLock;
  await a.testId('view-kind-cloud').click();
  await expect.poll(async () => (await pano(a)).kind).toBe('cloud');
  const back = (await doll(a)).viewLock;
  const backPressed = await pressed(a, 'view-lock-bottom');
  await a.toggleLanguage();
  await expect(a.page.locator('html')).toHaveAttribute('lang', 'en');
  const en = await names();
  log('FT-4103', { ja, group, locked, inPano, panoLock, back, backPressed, en });
  expect.soft(group).toBe('ビューの固定');
  expect.soft(ja.map((n) => n.title)).toEqual(['トップビューに固定', 'ボトムビューに固定', 'サイドビューに固定(Z 軸の周りに回る)']);
  expect.soft(ja.every((n) => n.title === n.aria)).toBe(true);
  expect.soft(locked).toBe('bottom');
  expect.soft(inPano).toEqual([0, 0, 0, 0]);
  expect.soft(panoLock).toBe('none');
  expect.soft(back).toBe('none');
  expect.soft(backPressed).toBe('false');
  expect.soft(en.map((n) => n.title)).toEqual(['Lock to top view', 'Lock to bottom view', 'Lock to side view (orbit around Z)']);
  expect.soft(en.every((n) => n.title === n.aria)).toBe(true);
});

test('FT-4104 透視・平行投影 × 一人称・オービット × クロップの有無でサイド・トップの固定を解いても、視点と見える高さ・オービットの距離が変わらない', async () => {
  const a = await launch('FT-4104', false);
  const rows: { combo: string; before: ProbeDollhouse; after: ProbeDollhouse }[] = [];
  const setToggle = async (id: string, on: boolean): Promise<void> => {
    if (id === 'view-crop') await toggleCrop(a.page, on);
    else if (((await pressed(a, id)) === 'true') !== on) await chooseViewOp(a.page, id);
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
          await chooseViewOp(a.page, `view-lock-${lock}`);
          await waitStill(a);
          // 固定の間に少し回す・動かしてから解く(固定の中の値で解いても変わらないこと)。
          await dragCanvas(a, 80, 0, { from: { x: (await a.testId('view-canvas').boundingBox())!.x + 40, y: (await a.testId('view-canvas').boundingBox())!.y + 40 } });
          await waitStill(a);
          const before = await doll(a);
          await chooseViewOp(a.page, `view-lock-${lock}`);
          await waitStill(a);
          const after = await doll(a);
          rows.push({ combo: `${ortho ? 'ortho' : 'persp'}/${orbit ? 'orbit' : 'fp'}/${cropOn ? 'crop' : 'nocrop'}/${lock}`, before, after });
        }
      }
    }
  }
  for (const r of rows) {
    const { before: b, after: f } = r;
    log('FT-4104', { combo: r.combo, before: { view: b.view, h: b.orthoHeight, d: b.orbit?.distance ?? null, lock: b.viewLock }, after: { view: f.view, h: f.orthoHeight, d: f.orbit?.distance ?? null, lock: f.viewLock } });
    expect.soft(f.viewLock, r.combo).toBe('none');
    expect.soft(near(f.view!.position, b.view!.position, 0.01), `${r.combo} position`).toBe(true);
    expect.soft(Math.abs(f.view!.yaw - b.view!.yaw), `${r.combo} yaw`).toBeLessThanOrEqual(0.01);
    expect.soft(Math.abs(f.view!.pitch - b.view!.pitch), `${r.combo} pitch`).toBeLessThanOrEqual(0.01);
    if (b.orthoHeight !== null) expect.soft(Math.abs(f.orthoHeight! / b.orthoHeight - 1), `${r.combo} orthoHeight`).toBeLessThanOrEqual(0.001);
    else expect.soft(f.orthoHeight, `${r.combo} orthoHeight`).toBeNull();
    // オービットのまま戻るときは、固定の間の注視点までの距離を保つ(サイドの固定の距離)。
    if (b.orbit !== null && f.orbit !== null && r.combo.includes('/side')) expect.soft(Math.abs(f.orbit.distance - b.orbit.distance), `${r.combo} distance`).toBeLessThanOrEqual(0.01);
  }
});
