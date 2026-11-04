// メッシュ化の見本(正常系 1 本。機能試験仕様 §2.9、詳細設計 §17.8、機能設計 §16)。推論の部品は本物の面張り(inference/.venv の Python で
// inference/tests/fakes/run.py を起こし、深度推定・指摘・写り込みのマスクだけを色で決める偽にする)を導入済みの状態で起動し、偽 IVION の Mesh 部屋
// (fake-ivion/mesh-room.ts。推論の部品の試験と同じ合成の部屋を mesh_room.py の dump で書き出したもの。見本は時間を縮めるため点の間隔を 3 cm にする)で、
// 定義のクロップの箱 BM を置いて(手順 MB)実行 → 済み → 3D にメッシュの層が出る(口 R の meshLayer)→ 1 枚目のパノラマで見比べを開いて戻る →
// 名前を付けて保存 → 閉じて一覧から開き直すと同じ面の数で戻る、を見る。ケース全部の実装と結果の記録は試験実行者の担当。
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { MeshLayerProbe, MeshRunProbe } from '../src/shared/test-probe.ts';
import { writeFakeInstall } from './fake-inference/install.ts';
import { type MeshRoomSite, meshRoomSite } from './fake-ivion/mesh-room.ts';
import { FakeIvion } from './fake-ivion/server.ts';
import { AppHandle, REPO_ROOT, WAIT_MS } from './support/app.ts';
import { mainHook, placeCropBox, printMeshFailure } from './support/mesh.ts';

const CASE_ID = 'mesh-sample';
/** 面張りの待ちの上限(機能試験仕様 §2.9 の手順 MR)。 */
const RUN_MS = 1_800_000;
/** 見本の点の間隔(定義は 5 mm)。 */
const SPACING = 0.03;
/** ボクセル(間引きの大きさ)。見本の時間を縮めるため 5 cm にする。 */
const VOXEL = '0.05';
const SAVE_NAME = '見本の部屋';

let fake: FakeIvion;
let room: MeshRoomSite;
let app: AppHandle | null = null;
const workDir = join(REPO_ROOT, 'temp', 'site-vantage-ft', CASE_ID);

test.beforeEach(async () => {
  rmSync(workDir, { recursive: true, force: true });
  mkdirSync(workDir, { recursive: true });
  room = await meshRoomSite('single', join(workDir, 'room'), { spacing: SPACING });
  fake = await FakeIvion.start({ catalog: 'none', extraSites: [room.site] });
  fake.setSiteModel(room.id, room.siteModel);
});

test.afterEach(async ({}, info) => {
  if (info.status !== info.expectedStatus) await printMeshFailure(app, workDir);
  await app?.cleanup();
  app = null;
  await fake.stop();
});

test('メッシュ化の見本 クロップの箱を実行して済みになり、メッシュの層・見比べが出て、保存した結果を一覧から開き直せる', async () => {
  test.setTimeout(RUN_MS + 10 * 60_000);
  const install = writeFakeInstall(workDir, { prompts: {} }, { inference: 'mesh' });
  const launched = new AppHandle({ caseId: CASE_ID, extraEnv: install.env });
  expect(launched.workDir).toBe(workDir);
  app = launched;
  await launched.launch();
  await launched.loginWithMandate(fake, fake.F1, 'inst1');
  // 手順 MB: 定義のクロップの箱 BM を置いて開き直す。
  await placeCropBox(launched, fake, fake.F1, 'inst1', room.id, room.crop);
  await launched.openSite(room.name);
  await expect(launched.testId('view-cropping')).toBeVisible();
  await launched.waitSettled();

  // 推論の部品の調べが通ると、メッシュ化の節が「使える」になり、箱が範囲になる。
  await expect(launched.testId('mesh-section')).toHaveAttribute('data-state', 'usable', { timeout: WAIT_MS });
  await launched.openSection('mesh');
  await expect(launched.testId('mesh-range')).toBeVisible();
  await launched.testId('mesh-conditions').locator('summary').click();
  await launched.testId('mesh-voxel').selectOption(VOXEL);
  await launched.shot('ready');

  // 手順 MR。
  await expect(launched.testId('mesh-run')).toBeEnabled();
  await launched.testId('mesh-run').click();
  await expect(launched.testId('mesh-progress')).toBeVisible();
  // 結果か失敗のどちらかが出るまで待つ(失敗なら文言を出して落とす)。
  await expect(launched.testId('mesh-result').or(launched.testId('mesh-failure'))).toBeVisible({ timeout: RUN_MS });
  expect(await launched.testId('mesh-failure').count(), await launched.testId('mesh-section').innerText()).toBe(0);
  await launched.shot('done');

  // 口 R: 済み、点を読み、代表の点を作り、メッシュの層が面を描いている。
  const run = await mainHook<MeshRunProbe | null>(launched, 'meshRun');
  console.log(`meshRun: ${JSON.stringify(run)}`);
  expect(run).not.toBeNull();
  expect(run!.state).toBe('done');
  expect(run!.readPoints).toBeGreaterThan(0);
  expect(run!.representatives).toBeGreaterThan(0);
  expect(run!.representatives).toBeLessThanOrEqual(run!.readPoints);
  const layer = await mainHook<MeshLayerProbe | null>(launched, 'meshLayer');
  console.log(`meshLayer: ${JSON.stringify(layer)}`);
  expect(layer).not.toBeNull();
  expect(layer!.faces).toBeGreaterThan(0);
  await launched.testId('mesh-display-mesh').click();
  await expect(launched.testId('mesh-display-mesh')).toHaveClass(/\bon\b/);

  // 見比べ: 節の「見比べ」で 1 枚目のパノラマの写真と描画が出て、戻れる。
  const result = launched.testId('mesh-result');
  await expect(result.getByTestId('mesh-compare')).toBeEnabled();
  await result.getByTestId('mesh-compare').click();
  await expect(launched.testId('mesh-compare-canvas')).toBeVisible();
  await expect(launched.testId('mesh-compare-index')).toContainText('1');
  await expect(launched.testId('mesh-compare-loading')).toHaveCount(0, { timeout: WAIT_MS });
  await expect(launched.testId('mesh-compare-photo-failed')).toHaveCount(0);
  await launched.shot('compare');
  await launched.testId('mesh-compare-back').click();
  await expect(launched.testId('mesh-compare-canvas')).toHaveCount(0);

  // 保存: 名前を付けて保存すると、結果の名前と一覧の行になる。
  await expect(launched.testId('mesh-save')).toBeEnabled();
  await launched.testId('mesh-save').click();
  await launched.testId('mesh-save-name').fill(SAVE_NAME);
  await launched.testId('mesh-save-submit').click();
  await expect(launched.testId('mesh-result-name')).toHaveText(SAVE_NAME, { timeout: WAIT_MS });
  await expect(launched.testId('mesh-op-error')).toHaveCount(0);
  const rows = launched.testId('mesh-list-row');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText(SAVE_NAME);
  const savedFaces = (await mainHook<MeshLayerProbe | null>(launched, 'meshLayer'))!.faces;
  await launched.shot('saved');

  // 閉じて、一覧の行から開き直すと同じ結果が戻る。
  await launched.testId('mesh-close').click();
  await expect(launched.testId('mesh-result')).toHaveCount(0);
  await expect.poll(() => mainHook<MeshLayerProbe | null>(launched, 'meshLayer')).toBeNull();
  await rows.first().locator('button.main').click();
  await expect(launched.testId('mesh-result-name')).toHaveText(SAVE_NAME, { timeout: WAIT_MS });
  await expect.poll(async () => (await mainHook<MeshLayerProbe | null>(launched, 'meshLayer'))?.faces ?? 0, { timeout: WAIT_MS }).toBe(savedFaces);
  await launched.shot('reopened');
});
