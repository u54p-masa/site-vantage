// bundle で 3D モデルの配置と簡易物理が動く(機能設計 §72、詳細設計 §72。詳細設計 §72.10.5〜§72.10.7。FT-5094・FT-5095・FT-5097)。
// 見本の bundle(e2e/fake-ivion/sample-bundle.ts。偽 IVION の地図棟と同じ部屋: x 50〜62・y 60〜68・床 z = 0)を開き、辺 1 m の立方体を床へ置く。
// 3D モデルの置き場所は記録の鍵(bundle-<serial の hash>)とサイトの ID 1 で引くので、同じ bundle を別のパスから開いても置いたモデルが残り、IVION のサイトには出ない。
import { copyFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, test } from '@playwright/test';
import { FakeIvion } from './fake-ivion/server.ts';
import { AppHandle, WAIT_MS } from './support/app.ts';
import { type BundleApp, TEST_BUNDLE_PICK_ENV, bundleRow, launchWithBundle, pressBundleOpen, reopenBundle, sampleRecordKey, waitBundleOpened, watchTraffic, writeBundleCrop } from './support/bundle.ts';
import { MAP_SITE_BOX, toggleCrop } from './support/crop.ts';
import { floorAt, topView, openPhysicsSection, placeCube, pressMove, probe, readyCount, readyGizmo, relocate, row, setMoveStep, statusOf, waitReady } from './physics-helpers.ts';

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
  writeBundleCrop(a.userData, MAP_SITE_BOX);
  await a.launch();
  await a.setLanguage('ja');
}

/** 見本の bundle の簡易物理の索引のファイル(<userData>/model-physics/<記録の鍵>/*.bin。詳細設計 §65.5.2)の名前 → 更新の時刻と大きさ。 */
function physicsFiles(a: AppHandle): Record<string, { readonly mtimeMs: number; readonly size: number }> {
  const dir = join(a.userData, 'model-physics', sampleRecordKey());
  if (!existsSync(dir)) return {};
  return Object.fromEntries(readdirSync(dir).filter((n) => n.endsWith('.bin')).map((n) => {
    const st = statSync(join(dir, n));
    return [n, { mtimeMs: st.mtimeMs, size: st.size }];
  }));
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
  await traffic.stop();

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
  await traffic2.stop();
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

  // 簡易物理を入れる(索引は記録の鍵の置き場に残る。起こし直した後に読まれることは FT-5097 で見る)。
  await openPhysicsSection(app);
  await expect(app.testId('model-physics-toggle')).not.toBeChecked();
  await app.testId('model-physics-toggle').check();
  const n = await waitReady(app, 60_000);
  console.log(`FT-5095: 索引 ${n} 点 ${(await statusOf(app)).text}`);
  expect(n).toBeGreaterThanOrEqual(1);

  // 床を指して置いた立方体は床 + クリアランス(0.02)に接地する。
  await topView(app);
  const { at } = await floorAt(app, [54, 62, 0], 'FT-5095 second');
  await placeCube(app, at, 'box-b');
  const b = row(await probe(app), 'box-b').position;
  console.log(`FT-5095: box-b ${JSON.stringify(b)}`);
  expect(Math.abs(b.z - 0.5 - 0.02)).toBeLessThanOrEqual(0.005);

  // 移動の + Z で 1.5 m 持ち上げてから、水平の制限で床の別の点(狙いは (58, 62))へ再配置すると、指した点の xy で床まで落ち、床 + クリアランスで止まる。
  await readyGizmo(app, 'box-b');
  await setMoveStep(app, 100);
  await pressMove(app, 'z', 15);
  const lifted = row(await probe(app), 'box-b').position;
  console.log(`FT-5095: 持ち上げた box-b ${JSON.stringify(lifted)}`);
  expect(lifted.z - b.z).toBeGreaterThanOrEqual(1.5 - 0.005);
  const target = await floorAt(app, [58, 62, 0], 'FT-5095 relocate');
  await relocate(app, 'box-b', 'horizontal', 'origin', target.at);
  const fell = row(await probe(app), 'box-b').position;
  console.log(`FT-5095: 落ちた box-b ${JSON.stringify(fell)}`);
  // xy は再配置で指した床の点(点群の点に当たるので狙いの (58, 62) から点の間隔ほどずれる)。
  expect(Math.abs(fell.x - target.hit.point.x)).toBeLessThanOrEqual(0.05);
  expect(Math.abs(fell.y - target.hit.point.y)).toBeLessThanOrEqual(0.05);
  expect(Math.abs(fell.z - 0.5 - 0.02)).toBeLessThanOrEqual(0.005);
  // 止まったあとは動かない。
  await app.page.waitForTimeout(500);
  const still = row(await probe(app), 'box-b').position;
  for (const k of ['x', 'y', 'z'] as const) expect(Math.abs(still[k] - fell[k]), k).toBeLessThanOrEqual(1e-4);
  await app.shot('physics');
});

test('FT-5097 bundle で簡易物理の索引を作り、起こし直して同じ bundle を開くと、作り直さずにディスクの索引を読む', async () => {
  test.setTimeout(8 * 60_000);
  // クロップの箱は起こす前に置く(記録の鍵・サイト 1)。
  const opened = await launchWithBundle({ caseId: 'FT-5097', crop: MAP_SITE_BOX });
  const a = (app = opened.app);
  await a.setLanguage('ja');
  const traffic = await watchTraffic(a, []);
  await pressBundleOpen(a);
  await waitBundleOpened(a);
  await toggleCrop(a.page, true);
  await expect(a.testId('view-cropping')).toBeVisible();
  await openModels(a);
  await openPhysicsSection(a);
  await expect(a.testId('model-physics-toggle')).not.toBeChecked();
  expect(physicsFiles(a), '索引を作る前のファイル').toEqual({});
  await a.testId('model-physics-toggle').check();
  const n0 = await waitReady(a, 60_000);
  console.log(`FT-5097: 索引 ${n0} 点`);
  expect(n0).toBeGreaterThanOrEqual(1);
  // 索引は記録の鍵の置き場に 1 つ書かれる(書き終えるのを待つ)。
  await expect.poll(() => Object.keys(physicsFiles(a)).length, { message: '索引のファイルが書かれない' }).toBe(1);
  const written = physicsFiles(a);
  console.log(`FT-5097: ファイル ${JSON.stringify(written)}`);
  expect(await traffic.offenders(), '索引を作る間の通信').toEqual([]);
  await traffic.stop();

  // 起こし直して同じ bundle を開く。索引の状態は作る(building)を経ずに同じ点の数の構築済みになり、ファイルは書き直されない(FT-4701 と同じ見方)。
  // ディスクから読む間(loading)も状態行の文は「構築中 0%」になるので、作り直しは文でなく状態行の data-state で見る。
  // 見本の索引は数秒で作れて building を見逃しうるので、作り直すと書き直される索引のファイルの時刻と大きさが同じことでも見る。
  await a.close();
  await a.launch();
  await a.setLanguage('ja');
  const traffic2 = await watchTraffic(a, []);
  await reopenBundle(a);
  await openModels(a);
  if (!(await a.testId('view-cropping').isVisible())) await toggleCrop(a.page, true);
  await expect(a.testId('view-cropping')).toBeVisible();
  await openPhysicsSection(a);
  await expect(a.testId('model-physics-toggle')).toBeChecked();
  const seen = new Set<string>();
  const deadline = Date.now() + 30_000;
  let st = { state: null as string | null, points: 0, text: '' };
  for (;;) {
    st = await statusOf(a);
    seen.add(`${st.state}: ${st.text}`);
    if (st.state === 'ready' || Date.now() > deadline) break;
    await a.page.waitForTimeout(100);
  }
  console.log(`FT-5097 seen=${JSON.stringify([...seen])}`);
  expect([...seen].filter((t) => t.startsWith('building:')), '索引を作り直した').toEqual([]);
  expect(st.state).toBe('ready');
  expect(readyCount(st.text)).toBe(n0);
  expect(physicsFiles(a), '索引のファイルが書き直された').toEqual(written);
  expect(await traffic2.offenders(), '開き直す間の通信').toEqual([]);
  await traffic2.stop();
  await a.shot('reopened');
});
