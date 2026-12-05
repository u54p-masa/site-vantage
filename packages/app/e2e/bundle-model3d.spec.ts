// bundle で 3D モデルの配置と簡易物理が動く(機能設計 §72、詳細設計 §72。詳細設計 §72.10.6・§72.10.7。FT-5094・FT-5095)。
// 見本の bundle(e2e/fake-ivion/sample-bundle.ts。偽 IVION の地図棟と同じ部屋: x 50〜62・y 60〜68・床 z = 0)を開き、辺 1 m の立方体を床へ置く。
// 3D モデルの置き場所は記録の鍵(bundle-<serial の hash>)とサイトの ID 1 で引くので、同じ bundle を別のパスから開いても置いたモデルが残り、IVION のサイトには出ない。
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, test } from '@playwright/test';
import { FakeIvion } from './fake-ivion/server.ts';
import { AppHandle, WAIT_MS } from './support/app.ts';
import { type BundleApp, TEST_BUNDLE_PICK_ENV, bundleRow, launchWithBundle, pressBundleOpen, sampleRecordKey, waitBundleOpened, watchTraffic } from './support/bundle.ts';
import { MAP_SITE_BOX, toggleCrop } from './support/crop.ts';
import { floorAt, topView, openPhysicsSection, placeCube, probe, row, statusOf, waitReady } from './physics-helpers.ts';

let app: AppHandle | null = null;
let fake: FakeIvion | null = null;

test.afterEach(async () => {
  await app?.cleanup();
  app = null;
  await fake?.stop();
  fake = null;
});

/** 見本の bundle の床の中央(サイト座標)。 */
const FLOOR: readonly [number, number, number] = [56, 64, 0];

/** 3D モデルの区画を開いて一覧が出るまで待つ。 */
async function openModels(a: AppHandle): Promise<void> {
  await a.openSection('models');
  await a.testId('model3d-list').waitFor();
}

/** 床へ立方体を 1 つ置く(右クリックのメニューの「3D モデル読込」)。置いた行を返す。 */
async function placeOnFloor(a: AppHandle, title: string) {
  await a.waitSettled();
  const { at } = await floorAt(a, FLOOR, `place ${title}`);
  await placeCube(a, at, title);
  return row(await probe(a), title);
}

/** 閉じて、settings.json の crops に bundle の記録の鍵・サイト 1 の箱を置いて起こし直す(IVION の手順 CB と同じ。簡易物理はクロップが要る)。 */
async function putBundleCrop(a: AppHandle): Promise<void> {
  await a.close();
  const path = join(a.userData, 'settings.json');
  const settings = JSON.parse(readFileSync(path, 'utf8')) as { crops?: { instanceId: string; siteId: number }[] };
  const instanceId = sampleRecordKey();
  settings.crops = [...(settings.crops ?? []).filter((r) => !(r.instanceId === instanceId && r.siteId === 1)), { instanceId, siteId: 1, box: MAP_SITE_BOX } as never];
  writeFileSync(path, JSON.stringify(settings, null, 2));
  await a.launch();
  await a.setLanguage('ja');
}

test('FT-5094 bundle に 3D モデルを置くと、同じ bundle を別のパスから開き直しても残り、通信に出ない', async () => {
  test.setTimeout(8 * 60_000);
  fake = await FakeIvion.start();
  const opened: BundleApp = await launchWithBundle({ caseId: 'FT-5094' });
  app = opened.app;
  await app.setLanguage('ja');
  const traffic = await watchTraffic(app, [fake.port]);
  await pressBundleOpen(app);
  await waitBundleOpened(app);
  await openModels(app);
  await expect(app.testId('model3d-row')).toHaveCount(0);
  const placed = await placeOnFloor(app, 'box-a');
  console.log(`FT-5094: 置いた ${JSON.stringify(placed.position)}`);
  expect(Math.abs(placed.position.x - FLOOR[0])).toBeLessThan(0.5);
  expect(Math.abs(placed.position.y - FLOOR[1])).toBeLessThan(0.5);
  // 置いた行の id は UUID(記録の鍵ではない)。
  expect(placed.id).toMatch(/^[0-9a-f-]{36}$/i);
  expect(await traffic.offenders()).toEqual([]);

  // 同じ中身を別の名前で書いた写しから開き直す(記録の鍵は serial から決まるので変わらない)。
  const copy = join(dirname(opened.path), 'moved-copy.bundle');
  await app.close();
  copyFileSync(opened.path, copy);
  const reopened = new AppHandle({ caseId: 'FT-5094', extraEnv: { [TEST_BUNDLE_PICK_ENV]: copy } });
  app = reopened;
  await reopened.launch();
  await reopened.setLanguage('ja');
  const traffic2 = await watchTraffic(reopened, [fake.port]);
  await pressBundleOpen(reopened);
  // 行はパスごとに出るので、写しの行(元のパスの行は残る)を開く。記録の鍵は同じ。
  const copyRow = reopened.page.locator('[data-testid=instance-row][data-kind=bundle]').filter({ hasText: 'moved-copy.bundle' });
  await expect(copyRow).toHaveCount(1);
  await copyRow.getByTestId('instance-open').click();
  await expect(copyRow).toHaveAttribute('data-state', 'open', { timeout: WAIT_MS });
  await reopened.waitSettled();
  await openModels(reopened);
  await expect.poll(async () => (await probe(reopened)).rows.map((r) => r.title)).toEqual(['box-a']);
  // 開き直した行は非表示・ロックで始まる(IVION と同じ)。表示にすると読み込まれる。
  await reopened.testId('model3d-row-visible').click();
  await expect.poll(async () => row(await probe(reopened), 'box-a').loadState).toBe('loaded');
  const again = row(await probe(reopened), 'box-a');
  expect(again.id).toBe(placed.id);
  for (const k of ['x', 'y', 'z'] as const) expect(Math.abs(again.position[k] - placed.position[k])).toBeLessThan(1e-6);
  expect(await traffic2.offenders()).toEqual([]);
  await reopened.shot('reopened');
});

test('FT-5095 bundle の 3D モデルは IVION のサイトに出ず、bundle へ戻すと出る。簡易物理を入れると置いたモデルが床で止まる', async () => {
  test.setTimeout(10 * 60_000);
  fake = await FakeIvion.start();
  const opened = await launchWithBundle({ caseId: 'FT-5095' });
  app = opened.app;
  await app.setLanguage('ja');
  await pressBundleOpen(app);
  await waitBundleOpened(app);
  await putBundleCrop(app);
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  await app.openLeftSection('site');
  await bundleRow(app).getByTestId('instance-open').click();
  await waitBundleOpened(app);
  await toggleCrop(app.page, true);
  await expect(app.testId('view-cropping')).toBeVisible();
  await openModels(app);
  await expect(app.testId('model3d-row')).toHaveCount(0);
  const placed = await placeOnFloor(app, 'box-a');

  // IVION のサイトを開くと、bundle のモデルは出ない。
  await app.selectInstance('inst1');
  await app.openSite('Alpha 現場');
  await app.waitSettled();
  await openModels(app);
  await expect(app.testId('model3d-row')).toHaveCount(0);
  expect((await probe(app)).rows).toEqual([]);

  // bundle へ戻すと同じモデルが出る。
  await app.openLeftSection('site');
  await bundleRow(app).getByTestId('instance-open').click();
  await waitBundleOpened(app);
  await openModels(app);
  await expect.poll(async () => (await probe(app!)).rows.map((r) => r.title)).toEqual(['box-a']);
  expect(row(await probe(app), 'box-a').id).toBe(placed.id);

  // 簡易物理を入れる(点群の版が無い bundle では索引をディスクへ残さず、メモリで作る)。
  await openPhysicsSection(app);
  await expect(app.testId('model-physics-toggle')).not.toBeChecked();
  await app.testId('model-physics-toggle').check();
  const n = await waitReady(app, 60_000);
  console.log(`FT-5095: 索引 ${n} 点 ${(await statusOf(app)).text}`);
  expect(n).toBeGreaterThanOrEqual(1);

  // 床を指して置いた立方体は床 + クリアランス(0.02)に接地し、落ちて止まったあとも動かない。
  await topView(app);
  const { at } = await floorAt(app, [54, 62, 0], 'FT-5095 second');
  await placeCube(app, at, 'box-b');
  const b = row(await probe(app), 'box-b').position;
  console.log(`FT-5095: box-b ${JSON.stringify(b)}`);
  expect(Math.abs(b.z - 0.5 - 0.02)).toBeLessThanOrEqual(0.005);
  await app.page.waitForTimeout(500);
  expect(Math.abs(row(await probe(app), 'box-b').position.z - b.z)).toBeLessThanOrEqual(1e-4);
  await app.shot('physics');
});
