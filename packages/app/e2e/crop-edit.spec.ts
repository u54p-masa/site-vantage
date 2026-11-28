// 機能試験 FT-427・FT-428(test-functional/crop.yml。箱の編集(2026-11-07 から「クロップ領域表示」。クロップの設定のポップオーバーの crop-edit)の入切。機能設計 §9.12・§9.14.3、詳細設計 §10.13)。
// 箱の編集を切ると 3D 表示の取っ手(口 C の handles)が 0 個になり箱と切り取りはそのまま、2D フロアマップは矩形(口 M の corners)を残して
// 取っ手(口 M の handles)が 0 個になり、箱の内側のドラッグが地図のパンになること、入れ直すと取っ手が戻ることを見る。見本は map-crop.spec.ts。
import { expect, test } from '@playwright/test';
import type { FloorMapProbe } from '../src/shared/test-probe.ts';
import { MAP_SITE_ID, MAP_SITE_NAME, mapSiteModel, panoMapSite } from './fake-ivion/pano-map-site.ts';
import { FakeIvion } from './fake-ivion/server.ts';
import { AppHandle } from './support/app.ts';
import { MAP_SITE_BOX, closeCropSettings, openCropSettings, placeSiteCrop, setCropEdit, toggleCrop } from './support/crop.ts';
import { JA_ENV, waitStill } from './support/ft.ts';
import { rmSync } from 'node:fs';

interface Box {
  readonly center: readonly number[];
  readonly size: readonly number[];
  readonly yaw: number;
}
interface ProbeCrop {
  readonly box: Box | null;
  readonly edit: boolean;
  readonly handles: readonly { readonly id: string }[];
}
type MapCrop = NonNullable<NonNullable<FloorMapProbe['drawn']>['crop']>;
type Probe = { crop(): ProbeCrop | null; floorMap(): FloorMapProbe | null };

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
const mapCrop = (a: AppHandle): Promise<MapCrop | null> => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.floorMap()?.drawn?.crop ?? null);
const mapView = (a: AppHandle): Promise<{ cx: number; cy: number; height: number } | null> => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.floorMap()?.drawn?.view ?? null);
const near = (a: readonly number[], b: readonly number[], tol: number): boolean => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]!) <= tol);
const sameBox = (a: Box | null | undefined, b: Box | null | undefined): boolean => a != null && b != null && near(a.center, b.center, 0.01) && near(a.size, b.size, 0.01) && Math.abs(a.yaw - b.yaw) <= 0.001;

async function launch(caseId: string, mapSite: boolean): Promise<AppHandle> {
  fake = mapSite ? await FakeIvion.start({ catalog: 'none', extraSites: [await panoMapSite()] }) : await FakeIvion.start();
  if (mapSite) fake.setSiteModel(MAP_SITE_ID, mapSiteModel());
  const a = new AppHandle({ caseId, extraEnv: { ...JA_ENV } });
  rmSync(a.workDir, { recursive: true, force: true });
  app = a;
  await a.launch();
  await a.loginWithMandate(fake, fake.F1, 'inst1');
  await a.openSite(mapSite ? MAP_SITE_NAME : 'Alpha 現場');
  await a.waitSettled();
  await waitStill(a);
  return a;
}

test('FT-427 箱の編集を切ると 3D 表示の取っ手が消えて箱と切り取りはそのまま、入れ直すと取っ手が戻り、クロップを入れ直すと編集が入っている', async () => {
  const a = await launch('FT-427', false);
  // クロップ領域表示(crop-edit)はクロップの設定のポップオーバーの矩形のモードに在り、ポップオーバーは主ボタンが入っている間だけ開ける(機能設計 §9.14.1)。
  const settingsBtn = a.testId('view-crop-settings');
  const disabledBefore = await settingsBtn.isDisabled();
  await toggleCrop(a.page, true);
  await a.testId('view-cropping').waitFor();
  await waitStill(a);
  await openCropSettings(a.page);
  const checked0 = await a.testId('crop-edit').isChecked();
  await closeCropSettings(a.page);
  const c0 = await crop(a);
  await a.shot('edit-on');
  await setCropEdit(a.page, false);
  await expect.poll(async () => (await crop(a)).handles.length).toBe(0);
  const c1 = await crop(a);
  const cropping = await a.testId('view-cropping').count();
  await a.shot('edit-off');
  await setCropEdit(a.page, true);
  await expect.poll(async () => (await crop(a)).handles.length).toBeGreaterThan(0);
  const c2 = await crop(a);
  await setCropEdit(a.page, false);
  await toggleCrop(a.page, false);
  await expect.poll(() => settingsBtn.isDisabled(), { timeout: 3000 }).toBe(true).catch(() => undefined);
  const disabledOff = (await settingsBtn.isDisabled()) && (await a.testId('crop-popover').count()) === 0;
  await toggleCrop(a.page, true);
  await a.testId('view-cropping').waitFor();
  await openCropSettings(a.page);
  const checked3 = await a.testId('crop-edit').isChecked();
  await closeCropSettings(a.page);
  const c3 = await crop(a);
  log('FT-427', { disabledBefore, checked0, c0: { edit: c0.edit, n: c0.handles.length, box: c0.box }, c1: { edit: c1.edit, n: c1.handles.length, box: c1.box }, cropping, c2: { edit: c2.edit, n: c2.handles.length }, disabledOff, checked3, c3: { edit: c3.edit, n: c3.handles.length } });
  expect.soft(disabledBefore).toBe(true);
  expect.soft(checked0).toBe(true);
  expect.soft(c0.edit).toBe(true);
  expect.soft(c0.handles.length).toBeGreaterThan(0);
  expect.soft(c1.edit).toBe(false);
  expect.soft(c1.handles.length).toBe(0);
  expect.soft(sameBox(c1.box, c0.box)).toBe(true);
  expect.soft(cropping).toBe(1);
  expect.soft(c2.edit).toBe(true);
  expect.soft(c2.handles.length).toBeGreaterThan(0);
  expect.soft(disabledOff).toBe(true);
  expect.soft(checked3).toBe(true);
  expect.soft(c3.edit).toBe(true);
});

test('FT-428 箱の編集を切ると 2D フロアマップに箱の矩形だけが残って取っ手が消え、箱の内側のドラッグで地図が動いて箱は変わらず、入れ直すと 9 個の取っ手が戻る', async () => {
  const a = await launch('FT-428', true);
  // 手順 CB: 地図棟のサイトの箱を置いて開き直す(2026-11-07 に矩形のリセットを除いた。入れたときの箱は今の位置が中心で地図の外に出ることがある)。
  await placeSiteCrop(a, fake!, fake!.F1, 'inst1', MAP_SITE_ID, MAP_SITE_BOX);
  await a.openSite(MAP_SITE_NAME);
  await a.testId('view-cropping').waitFor();
  await a.waitSettled();
  await waitStill(a);
  await expect.poll(async () => (await mapCrop(a))?.handles.length ?? 0).toBe(9);
  const b0 = (await crop(a)).box!;
  await setCropEdit(a.page, false);
  await expect.poll(async () => (await mapCrop(a))?.handles.length ?? -1).toBe(0);
  const m1 = (await mapCrop(a))!;
  await a.shot('map-edit-off');
  const c = { x: m1.corners.reduce((s, p) => s + p[0], 0) / 4, y: m1.corners.reduce((s, p) => s + p[1], 0) / 4 };
  const view0 = await mapView(a);
  const r = (await a.testId('floor-map-canvas').boundingBox())!;
  await a.page.mouse.move(r.x + c.x, r.y + c.y);
  await a.page.mouse.down();
  for (let i = 1; i <= 10; i++) await a.page.mouse.move(r.x + c.x + 5 * i, r.y + c.y);
  await a.page.mouse.up();
  await waitStill(a);
  const b1 = (await crop(a)).box!;
  const view1 = await mapView(a);
  await setCropEdit(a.page, true);
  await expect.poll(async () => (await mapCrop(a))?.handles.length ?? 0).toBe(9);
  const m2 = (await mapCrop(a))!;
  log('FT-428', { b0, m1, c, view0, view1, b1, ids: m2.handles.map((h) => h.id) });
  expect.soft(m1.corners).toHaveLength(4);
  expect.soft(m1.handles).toHaveLength(0);
  expect.soft(sameBox(b1, b0)).toBe(true);
  expect.soft(view1?.cx).not.toBe(view0?.cx);
  expect.soft(m2.handles.map((h) => h.id).sort()).toEqual(['corner:++', 'corner:+-', 'corner:-+', 'corner:--', 'edge:x+', 'edge:x-', 'edge:y+', 'edge:y-', 'rotate'].sort());
});
