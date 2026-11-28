// 機能試験 FT-424〜FT-426(test-functional/crop.yml。入れたときの箱と 2D フロアマップのクロップの箱。機能設計 §9.4・§9.11、詳細設計 §10.12)。
// 入れたときの箱が今の位置(一人称はカメラの位置、オービットは注視点)を中心に 10 × 10 × 3 m であること、地図の隅の取っ手のドラッグで
// 向かいの隅を保って 2 辺が変わり 3D の箱と保存した箱も変わること、回転の取っ手で yaw が変わり Escape で戻ることを見る。
// 3D の箱は口 C(crop())、地図の箱は口 F の drawn.crop(口 M)、視点は口 D(dollhouse())で読む。
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { FloorMapProbe, ProbeDollhouse } from '../src/shared/test-probe.ts';
import { MAP_SITE_ID, MAP_SITE_NAME, mapSiteModel, panoMapSite } from './fake-ivion/pano-map-site.ts';
import { FakeIvion } from './fake-ivion/server.ts';
import { AppHandle } from './support/app.ts';
import { MAP_SITE_BOX, chooseViewOp, placeSiteCrop, toggleCrop } from './support/crop.ts';
import { JA_ENV, settingsOf, waitStill } from './support/ft.ts';

interface Box {
  readonly center: readonly number[];
  readonly size: readonly number[];
  readonly yaw: number;
}
interface ProbeCrop {
  readonly box: Box | null;
}
type MapCrop = NonNullable<NonNullable<FloorMapProbe['drawn']>['crop']>;
type Probe = { crop(): ProbeCrop | null; dollhouse(): ProbeDollhouse | null; floorMap(): FloorMapProbe | null };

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
const mapCrop = (a: AppHandle): Promise<MapCrop | null> => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.floorMap()?.drawn?.crop ?? null);
const mapView = (a: AppHandle): Promise<{ cx: number; cy: number; height: number } | null> => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.floorMap()?.drawn?.view ?? null);
const near = (a: readonly number[], b: readonly number[], tol: number): boolean => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]!) <= tol);
const hd = (m: MapCrop, id: string): { x: number; y: number } => {
  const h = m.handles.find((x) => x.id === id);
  if (h === undefined) throw new Error(`${id} がありません: ${m.handles.map((x) => x.id).join(',')}`);
  return h;
};
/** 局所の (sx, sy) の隅のサイト座標の x・y。 */
const cornerOf = (b: Box, sx: number, sy: number): [number, number] => {
  const c = Math.cos(b.yaw);
  const s = Math.sin(b.yaw);
  const hx = (sx * b.size[0]!) / 2;
  const hy = (sy * b.size[1]!) / 2;
  return [b.center[0]! + c * hx - s * hy, b.center[1]! + s * hx + c * hy];
};
const cropsOf = (a: AppHandle): { box: Box }[] => (settingsOf(a)?.['crops'] as { box: Box }[] | undefined) ?? [];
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

/** 地図の canvas の上で (from) を押し、(to) まで 10 回に分けて動かす。up が偽なら離さない。before は離す前に呼ぶ。 */
async function mapDrag(a: AppHandle, from: { x: number; y: number }, to: { x: number; y: number }, o: { up?: boolean; before?: () => Promise<void> } = {}): Promise<void> {
  const r = (await a.testId('floor-map-canvas').boundingBox())!;
  await a.page.mouse.move(r.x + from.x, r.y + from.y);
  await a.page.mouse.down();
  for (let i = 1; i <= 10; i++) await a.page.mouse.move(r.x + from.x + ((to.x - from.x) * i) / 10, r.y + from.y + ((to.y - from.y) * i) / 10);
  if (o.before !== undefined) await o.before();
  if (o.up !== false) await a.page.mouse.up();
}

/** 地図の箱を待つ(描き直しは signal の effect なので次の描画まで待つ)。 */
async function waitMapCrop(a: AppHandle, want: boolean): Promise<MapCrop | null> {
  await expect.poll(async () => (await mapCrop(a)) !== null).toBe(want);
  return mapCrop(a);
}

test('FT-424 入れたときの箱は今の位置(一人称はカメラの位置、オービットは注視点)を中心に 10 × 10 × 3 m・角 0 で、入れても画面は動かない', async () => {
  const a = await launch('FT-424', false);
  const p = (await doll(a)).view!.position;
  await toggleCrop(a.page, true);
  await a.testId('view-cropping').waitFor();
  const fp = (await crop(a)).box!;
  const fpView = (await doll(a)).view!.position;
  await a.shot('first-person');
  await toggleCrop(a.page, false);
  await expect(a.testId('view-cropping')).toHaveCount(0);

  // オービットは帯の「視点の操作」のパネルの選択肢(2026-11-07。機能設計 §58.15)。
  await chooseViewOp(a.page, 'view-orbit');
  await waitStill(a);
  const before = await doll(a);
  const t = before.orbit!.target;
  await toggleCrop(a.page, true);
  await a.testId('view-cropping').waitFor();
  const ob = (await crop(a)).box!;
  const obView = (await doll(a)).view!.position;
  await a.shot('orbit');
  log('FT-424', { p, fp, fpView, t, ob, before: before.view?.position, obView });
  expect.soft(near(fp.center, p, 0.01)).toBe(true);
  expect.soft(fp.size).toEqual([10, 10, 3]);
  expect.soft(fp.yaw).toBe(0);
  expect.soft(near(fpView, p, 0.01)).toBe(true);
  expect.soft(near(ob.center, t, 0.01)).toBe(true);
  expect.soft(ob.size).toEqual([10, 10, 3]);
  expect.soft(ob.yaw).toBe(0);
  expect.soft(near(obView, before.view!.position, 0.01)).toBe(true);
});

test('FT-425 2D フロアマップにクロップの箱と 9 個の取っ手が描かれ、隅のドラッグで向かいの隅を保ったまま 2 辺が変わり 3D の箱と保存した箱も変わる', async () => {
  const a = await launch('FT-425', true);
  const off0 = await mapCrop(a);
  await toggleCrop(a.page, true);
  await a.testId('view-cropping').waitFor();
  const m1 = (await waitMapCrop(a, true))!;
  // 手順 CB: サイトの箱を置いて開き直す(2026-11-07 に矩形のリセットを除いた)。
  await placeSiteCrop(a, fake!, fake!.F1, 'inst1', MAP_SITE_ID, MAP_SITE_BOX);
  await a.openSite(MAP_SITE_NAME);
  await a.testId('view-cropping').waitFor();
  await a.waitSettled();
  await waitStill(a);
  await waitMapCrop(a, true);
  const b0 = (await crop(a)).box!;
  await expect.poll(async () => hd((await mapCrop(a))!, 'corner:++')).not.toEqual(hd(m1, 'corner:++'));
  const m0 = (await mapCrop(a))!;
  const ids = m0.handles.map((h) => h.id).sort();
  const yPlus = hd(m0, 'edge:y+');
  const rot = hd(m0, 'rotate');
  const from = hd(m0, 'corner:++');
  const to = { x: from.x - 40, y: from.y + 30 };
  let during: Box | null = null;
  let cropsDuring: { box: Box }[] = [];
  await mapDrag(a, from, to, {
    before: async () => {
      during = (await crop(a)).box;
      cropsDuring = cropsOf(a);
    },
  });
  await waitStill(a);
  const b1 = (await crop(a)).box!;
  const m2 = (await mapCrop(a))!;
  await expect.poll(() => cropsOf(a).length).toBe(1);
  const saved = cropsOf(a)[0]!.box;
  await a.shot('map-crop');
  mkdirSync(a.shotDir, { recursive: true });
  await a.testId('floor-map').screenshot({ path: join(a.shotDir, 'floor-map.png') });
  // 箱の外(地図の左端の中ほど。左上の隅は地図の帯のメニューのボタンに重なる)のドラッグは地図のパン。
  const view0 = await mapView(a);
  const mh = (await a.testId('floor-map-canvas').boundingBox())!.height / 2;
  await mapDrag(a, { x: 15, y: mh }, { x: 65, y: mh });
  await waitStill(a);
  const b2 = (await crop(a)).box!;
  const view1 = await mapView(a);
  await toggleCrop(a.page, false);
  const offEnd = await waitMapCrop(a, false);
  log('FT-425', { off0, ids, yPlus, rot, b0, during, b1, from, to, m2corner: hd(m2, 'corner:++'), saved, view0, view1, b2 });
  expect.soft(off0).toBeNull();
  expect.soft(ids).toEqual(['corner:++', 'corner:+-', 'corner:-+', 'corner:--', 'edge:x+', 'edge:x-', 'edge:y+', 'edge:y-', 'rotate'].sort());
  expect.soft(Math.abs(rot.x - yPlus.x)).toBeLessThanOrEqual(1);
  expect.soft(Math.abs(yPlus.y - rot.y - 30)).toBeLessThanOrEqual(1);
  expect.soft(sameBox(during, b0)).toBe(false);
  expect.soft(sameBox(cropsDuring[0]?.box, b0)).toBe(true);
  expect.soft(Math.abs(b1.yaw - b0.yaw)).toBeLessThanOrEqual(0.001);
  expect.soft(Math.abs(b1.center[2]! - b0.center[2]!)).toBeLessThanOrEqual(0.01);
  expect.soft(Math.abs(b1.size[2]! - b0.size[2]!)).toBeLessThanOrEqual(0.01);
  expect.soft(b1.size[0]!).toBeLessThan(b0.size[0]!);
  expect.soft(b1.size[1]!).toBeLessThan(b0.size[1]!);
  expect.soft(near(cornerOf(b1, -1, -1), cornerOf(b0, -1, -1), 0.01)).toBe(true);
  expect.soft(sameBox(saved, b1)).toBe(true);
  expect.soft(near([hd(m2, 'corner:++').x, hd(m2, 'corner:++').y], [to.x, to.y], 2)).toBe(true);
  expect.soft(sameBox(b2, b1)).toBe(true);
  expect.soft(view1?.cx).not.toBe(view0?.cx);
  expect.soft(offEnd).toBeNull();
});

test('FT-426 2D フロアマップの回転の取っ手で箱が中心の周りに回り、3D の箱の yaw も変わり、Escape で押した時の箱へ戻る', async () => {
  const a = await launch('FT-426', true);
  // 手順 CB: サイトの箱を置いて開き直す(2026-11-07 に矩形のリセットを除いた)。
  await placeSiteCrop(a, fake!, fake!.F1, 'inst1', MAP_SITE_ID, MAP_SITE_BOX);
  await a.openSite(MAP_SITE_NAME);
  await a.testId('view-cropping').waitFor();
  await a.waitSettled();
  await waitStill(a);
  const b0 = (await crop(a)).box!;
  await expect.poll(async () => (await mapCrop(a)) !== null).toBe(true);
  // 置いた箱が描かれるまで待つ(中心の px は隅の平均)。
  await expect.poll(async () => {
    const m = (await mapCrop(a))!;
    const r = hd(m, 'rotate');
    const y = hd(m, 'edge:y+');
    return Math.abs(y.y - r.y - 30) <= 1;
  }).toBe(true);
  const m0 = (await mapCrop(a))!;
  const c = { x: m0.corners.reduce((s, p) => s + p[0], 0) / 4, y: m0.corners.reduce((s, p) => s + p[1], 0) / 4 };
  const rot = hd(m0, 'rotate');
  const r = Math.hypot(rot.x - c.x, rot.y - c.y);
  // 中心から見て上の回転の取っ手を、反時計回りに 90°(中心の左)まで、円弧に沿って動かす。
  const canvas = (await a.testId('floor-map-canvas').boundingBox())!;
  await a.page.mouse.move(canvas.x + rot.x, canvas.y + rot.y);
  await a.page.mouse.down();
  for (let i = 1; i <= 10; i++) {
    const t = (-Math.PI / 2) * (1 - i / 10) + -Math.PI * (i / 10);
    await a.page.mouse.move(canvas.x + c.x + r * Math.cos(t), canvas.y + c.y + r * Math.sin(t));
  }
  await a.page.mouse.up();
  await waitStill(a);
  const b1 = (await crop(a)).box!;
  await expect.poll(() => cropsOf(a)[0]?.box.yaw ?? null).not.toBe(b0.yaw);
  const saved1 = cropsOf(a)[0]!.box;
  const m1 = (await mapCrop(a))!;
  await a.shot('rotated');
  await a.testId('floor-map').screenshot({ path: join(a.shotDir, 'floor-map-rotated.png') });
  // もう一度回転の取っ手を押し、少し回して Escape で取り消す。
  const rot1 = hd(m1, 'rotate');
  let mid: Box | null = null;
  await mapDrag(a, rot1, { x: rot1.x + 20, y: rot1.y + 25 }, {
    up: false,
    before: async () => {
      mid = (await crop(a)).box;
      await a.page.keyboard.press('Escape');
    },
  });
  await a.page.mouse.up();
  await waitStill(a);
  const b2 = (await crop(a)).box!;
  const saved2 = cropsOf(a)[0]!.box;
  log('FT-426', { b0, b1, saved1, rot1, center: c, mid, b2 });
  expect.soft(Math.abs(b1.yaw - (b0.yaw + Math.PI / 2))).toBeLessThanOrEqual(0.05);
  expect.soft(near(b1.center, b0.center, 0.01)).toBe(true);
  expect.soft(near(b1.size, b0.size, 0.01)).toBe(true);
  expect.soft(sameBox(saved1, b1)).toBe(true);
  expect.soft(rot1.x).toBeLessThan(c.x - r * 0.9);
  expect.soft(sameBox(mid, b1)).toBe(false);
  expect.soft(sameBox(b2, b1)).toBe(true);
  expect.soft(sameBox(saved2, b1)).toBe(true);
});
