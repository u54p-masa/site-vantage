// パノラマの表示でライブラリのアイテムを 3D 表示へドロップして置く(機能設計 §13.11.2・§20.3.5、詳細設計 §14.6.3・§21.4.4)。仕切りの無い地図棟(pano-map-site.ts)の点群を、部屋の +x の半分(x ≥ 6)の床だけにしたサイトで
// (パノラマの表示は点群を選び直さないので、隠した点群は入る前に読んだ所しか持たない。大きいサイトで見回し・移った先の点群が無いのと同じ形)、パノラマ 1 に入って −x を向き、点群の無い写真の床の点へドロップすると、
// その点(今のパノラマの奥行きの画像の面)を初期位置に配置ダイアログが開き、置くとパノラマの表示のままその点にモデルが載る(FT-2240)、を見る。
import { expect, test } from '@playwright/test';
import type { PanoViewProbe } from '../src/shared/test-probe.ts';
import type { SiteDef } from './fake-ivion/catalog.ts';
import { MaterializedCloud, type Vec3 } from './fake-ivion/cloud.ts';
import { MAP_COLORS, MAP_SHIFT, MAP_SITE_ID, MAP_SITE_NAME, ROOM, mapSiteModel, panoMapSite } from './fake-ivion/pano-map-site.ts';
import { FakeIvion } from './fake-ivion/server.ts';
import { cubeGlb, probe as model3dProbe, project, registerLibraryItem } from './physics-helpers.ts';
import { AppHandle } from './support/app.ts';

let fake: FakeIvion;
let app: AppHandle | null = null;

test.afterEach(async ({}, info) => {
  if (info.status !== info.expectedStatus) for (const l of app?.consoleLines.filter((x) => /error/i.test(x)).slice(0, 20) ?? []) console.log(`console: ${l.slice(0, 400)}`);
  await app?.cleanup();
  app = null;
  await fake.stop();
});

type Probe = { panoView(): PanoViewProbe | null };
const panoProbe = (a: AppHandle): Promise<PanoViewProbe> => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.panoView()!);
const siteAt = (x: number, y: number, z: number): [number, number, number] => [MAP_SHIFT[0] + x, MAP_SHIFT[1] + y, MAP_SHIFT[2] + z];

/** 地図棟の点群を、部屋の x ≥ 6 の床(0.1 m の格子)だけにしたサイト(パノラマの写真と奥行きの画像は地図棟のまま)。 */
async function halfCloudSite(): Promise<SiteDef> {
  const base = await panoMapSite({});
  const points: Vec3[] = [];
  for (let i = 60; i <= ROOM.x * 10; i++) for (let j = 0; j <= ROOM.y * 10; j++) points.push([i / 10, j / 10, 0]);
  const gray = MAP_COLORS.floor.map((c) => c * 256) as [number, number, number];
  const box = { min: [0, 0, 0] as Vec3, max: [ROOM.x, ROOM.y, ROOM.z] as Vec3 };
  const cloud = new MaterializedCloud({ name: 'half-floor', box, seed: 'half-floor', rgbMax: [65280, 65280, 65280], nodes: [{ name: 'r', count: points.length, color: () => gray, position: (i) => points[i]! }] });
  return { ...base, datasets: [{ ...base.datasets[0]!, cloud: () => cloud }] };
}

/** パノラマの表示で look を yaw・pitch へ(ドラッグの量は 画角 / 高さ の度 / px。pano-occlusion.spec.ts と同じ)。 */
async function turnTo(a: AppHandle, yaw: number, pitch: number): Promise<void> {
  const box = (await a.testId('view-canvas').boundingBox())!;
  const look = (await panoProbe(a)).look!;
  const k = look.fov / box.height;
  const dyaw = ((yaw - look.yaw + 540) % 360) - 180;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await a.page.mouse.move(x, y);
  await a.page.mouse.down();
  for (let i = 1; i <= 10; i++) await a.page.mouse.move(x + ((dyaw / k) * i) / 10, y + (((pitch - look.pitch) / k) * i) / 10);
  await a.page.mouse.up();
}

test('FT-2240 パノラマの表示 ライブラリのアイテムを点群の無い写真の床へドロップすると、その床の点を初期位置に配置ダイアログが開き、置くとパノラマの表示のままその点にモデルが載る', async () => {
  test.setTimeout(6 * 60_000);
  fake = await FakeIvion.start({ catalog: 'none', extraSites: [await halfCloudSite()] });
  fake.setSiteModel(MAP_SITE_ID, mapSiteModel());
  const a = new AppHandle({ caseId: 'ft-2240' });
  app = a;
  await a.launch();
  await a.loginWithMandate(fake, fake.F1, 'inst1');
  await a.openSite(MAP_SITE_NAME);
  await a.waitSettled();
  await expect.poll(async () => (await panoProbe(a)).shown.length, { message: '印が出ない' }).toBe(3);
  const itemId = await registerLibraryItem(a, { name: 'valve.glb', buffer: cubeGlb(0.5) }, '設備');
  // 印 1 のクリックで撮影位置へ動き、パノラマ 1 に入って −x の下を向く(点群は x ≥ 6 だけ)。
  const view = (await a.testId('view-canvas').boundingBox())!;
  const m1 = (await panoProbe(a)).markers.find((m) => m.imageId === 1)!;
  await a.page.mouse.click(view.x + m1.x, view.y + m1.y);
  await expect.poll(async () => (await panoProbe(a)).position![2]!, { message: '撮影位置へ動かない' }).toBeLessThan(2);
  await a.testId('view-kind-pano').click();
  await expect.poll(async () => (await panoProbe(a)).currentId).toBe(1);
  await turnTo(a, 180, -30);
  await expect.poll(async () => (await panoProbe(a)).depthImageId, { message: '奥行きの画像が届かない' }).toBe(1);
  const look0 = (await panoProbe(a)).look!;
  // 点群の無い写真の床の点 (1.5, 4.5, 0) へライブラリのアイテムをドラッグ&ドロップする(dragstart・dragover・drop。model3d.spec.ts と同じ)。
  const floor = siteAt(1.5, 4.5, 0);
  const t = await project(a, floor);
  console.log(`FT-2240: t=${JSON.stringify(t)} view=${view.width}x${view.height}`);
  expect(t !== null && t.x > 10 && t.x < view.width - 10 && t.y > 10 && t.y < view.height - 10, '床の点が画面の外').toBe(true);
  await expect(a.testId('library-item')).toHaveAttribute('data-id', itemId);
  const dataTransfer = await a.page.evaluateHandle(() => new DataTransfer());
  await a.testId('library-item').dispatchEvent('dragstart', { dataTransfer });
  const point = { clientX: view.x + t!.x, clientY: view.y + t!.y };
  await a.testId('view-canvas').dispatchEvent('dragover', { dataTransfer, ...point });
  await a.testId('view-canvas').dispatchEvent('drop', { dataTransfer, ...point });
  await a.page.waitForTimeout(500);
  await a.shot('pano-drop-dialog');
  console.log(`FT-2240: notice=${JSON.stringify(await a.testId('notice-bar').textContent().catch(() => null))}`);
  await expect(a.testId('place-dialog'), 'パノラマの表示のドロップで配置ダイアログが開かない').toBeVisible({ timeout: 5_000 });
  await expect(a.testId('place-title')).toHaveValue('valve');
  const pos = await Promise.all(['x', 'y', 'z'].map(async (k) => Number(await a.testId(`place-pos-${k}`).inputValue())));
  console.log(`FT-2240: dialog=${JSON.stringify(pos)} floor=${JSON.stringify(floor)}`);
  // 初期位置は写真の奥行きの面の床の点(奥行きの画像の量子化の分だけずれる)。
  expect(Math.hypot(pos[0]! - floor[0], pos[1]! - floor[1]), '初期位置の xy が床の点から離れる').toBeLessThan(0.1);
  expect(Math.abs(pos[2]! - floor[2]), '初期位置の z が床から離れる').toBeLessThan(0.1);
  await expect(a.testId('place-submit')).toBeEnabled();
  await a.testId('place-submit').click();
  await expect(a.testId('place-dialog')).toHaveCount(0);
  await expect.poll(async () => (await model3dProbe(a)).rows.find((r) => r.title === 'valve')?.loadState).toBe('loaded');
  const row = (await model3dProbe(a)).rows.find((r) => r.title === 'valve')!;
  expect(row.position.x).toBeCloseTo(pos[0]!, 6);
  expect(row.position.y).toBeCloseTo(pos[1]!, 6);
  expect(row.position.z).toBeCloseTo(pos[2]!, 6);
  expect(row.unsaved).toBe(false);
  const p = await panoProbe(a);
  expect(p.kind).toBe('pano');
  expect(p.currentId).toBe(1);
  expect(p.look!.yaw).toBeCloseTo(look0.yaw, 6);
  expect(p.look!.pitch).toBeCloseTo(look0.pitch, 6);
  await a.shot('pano-drop-placed');
  expect(await a.findLeaks(fake.secrets())).toEqual([]);
});
