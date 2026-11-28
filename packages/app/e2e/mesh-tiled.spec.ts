// タイル化メッシュの見本(正常系 1 本。機能試験仕様 §2.10、詳細設計 §19.8・§19.11、機能設計 §18)。推論の部品は本物の面張り(inference/.venv の Python で
// inference/tests/fakes/run.py を起こす)を導入済みの状態で起動し、偽 IVION の Mesh 大部屋(fake-ivion/mesh-room.ts。mesh-room-tiled.json の部屋。
// 見本は時間を縮めるため点の間隔を 5 cm にする)で、定義のクロップの箱 BT(19 m × 15 m)を置き(手順 MB)、既定の条件(閾値 15 m・タイル 10 m・重なり 1 m)で
// 2 × 2 に分けて計画 → 見積もりの確認 → 始める → 4 タイルが済む(口 T の meshTiledRun)→ 4 タイルの層が段を描く(口 T の meshTiledLayer)→
// 名前を付けて保存(.svtiles)→ 閉じて一覧から開き直すと 4 タイルが戻る、を見る。ケース全部の実装と結果の記録は試験実行者の担当。
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { MeshTiledLayerProbe, MeshTiledRunProbe } from '../src/shared/test-probe.ts';
import { writeFakeInstall } from './fake-inference/install.ts';
import { type MeshRoomSite, meshRoomSite } from './fake-ivion/mesh-room.ts';
import { FakeIvion } from './fake-ivion/server.ts';
import { AppHandle, REPO_ROOT, WAIT_MS } from './support/app.ts';
import { mainHook, placeCropBox, printMeshFailure } from './support/mesh.ts';

const CASE_ID = 'mesh-tiled-sample';
/** タイル化の実行の待ちの上限(機能試験仕様 §2.10 の手順 TR)。 */
const RUN_MS = 3_600_000;
/** 見本の点の間隔(定義は 1 cm)。 */
const SPACING = 0.05;
const TILES = 4;
const SAVE_NAME = '見本のフロア';

let fake: FakeIvion;
let room: MeshRoomSite;
let app: AppHandle | null = null;
const workDir = join(REPO_ROOT, 'temp', 'site-vantage-ft', CASE_ID);

test.beforeEach(async () => {
  rmSync(workDir, { recursive: true, force: true });
  mkdirSync(workDir, { recursive: true });
  room = await meshRoomSite('tiled', join(workDir, 'room'), { spacing: SPACING });
  fake = await FakeIvion.start({ catalog: 'none', extraSites: [room.site] });
  fake.setSiteModel(room.id, room.siteModel);
});

test.afterEach(async ({}, info) => {
  if (info.status !== info.expectedStatus) await printMeshFailure(app, workDir);
  await app?.cleanup();
  app = null;
  await fake.stop();
});

/** 4 タイルとも段を描き、面がある。 */
const allTilesDrawn = (l: MeshTiledLayerProbe | null): boolean => l !== null && l.tiles.length === TILES && l.tiles.every((t) => t.level !== null && t.faces > 0);

test('タイル化メッシュの見本 閾値を超える箱 BT を 2 × 2 のタイルで流して全部済み、層が出て、保存した .svtiles を一覧から開き直せる', async () => {
  test.setTimeout(RUN_MS + 15 * 60_000);
  const install = writeFakeInstall(workDir, { prompts: {} }, { inference: 'mesh' });
  const launched = new AppHandle({ caseId: CASE_ID, extraEnv: install.env });
  expect(launched.workDir).toBe(workDir);
  app = launched;
  await launched.launch();
  await launched.loginWithMandate(fake, fake.F1, 'inst1');
  // 手順 MB: 定義のクロップの箱 BT を置いて開き直す。
  await placeCropBox(launched, fake, fake.F1, 'inst1', room.id, room.crop);
  await launched.openSite(room.name);
  await expect(launched.testId('view-cropping')).toBeVisible();
  await launched.waitSettled();

  await expect(launched.testId('mesh-section')).toHaveAttribute('data-state', 'usable', { timeout: WAIT_MS });
  await launched.openSection('mesh');
  await expect(launched.testId('mesh-tiled-range-box')).toHaveClass(/\bon\b/);

  // 条件: 間引きを 5 cm にする。タイル化の条件は既定(閾値 15 m・タイル 10 m・重なり 1 m)のままで、箱(横 19 m)が閾値を超えて 2 × 2 に分かれる。
  await launched.testId('mesh-conditions').locator('summary').click();
  await launched.testId('mesh-voxel').selectOption('0.05');
  await expect(launched.testId('mesh-tiled-split')).toBeVisible();
  await expect(launched.testId('mesh-run')).toHaveCount(0);
  await launched.shot('ready');

  // 手順 TR: 計画 → 見積もりの確認(2 × 2 の 4 タイルを流す)→ 始める → 済むまで待つ。
  await expect(launched.testId('mesh-tiled-run')).toBeEnabled();
  await launched.testId('mesh-tiled-run').click();
  await expect(launched.testId('mesh-tiled-confirm')).toBeVisible({ timeout: WAIT_MS });
  await expect(launched.testId('mesh-tiled-confirm-run')).toHaveText(String(TILES));
  await launched.shot('confirm');
  await launched.testId('mesh-tiled-confirm-start').click();
  await expect(launched.testId('mesh-tiled-confirm')).toHaveCount(0);
  await expect(launched.testId('mesh-tiled-progress')).toBeVisible();

  // 4 タイルが済むまで待つ(失敗・飛ばしのタイルが出るか、止まったら待たずに落とす)。
  await expect.poll(async () => {
    const r = await mainHook<MeshTiledRunProbe | null>(launched, 'meshTiledRun');
    if (r === null) return 'running';
    const settled = r.state === 'done' || r.state === 'paused' || r.counts.failed > 0 || r.counts.skipped > 0;
    return settled ? `${r.state}:${r.counts.done}/${r.counts.failed}/${r.counts.skipped}` : 'running';
  }, { timeout: RUN_MS, intervals: [2_000] }).not.toBe('running');
  const finished = (await mainHook<MeshTiledRunProbe | null>(launched, 'meshTiledRun'))!;
  expect(`${finished.state}:${finished.counts.done}/${finished.counts.failed}/${finished.counts.skipped}`, await launched.testId('mesh-tiled-progress').innerText()).toBe(`done:${TILES}/0/0`);
  await launched.shot('done');

  // 層: 4 タイルとも段を描き、面がある。
  await expect.poll(async () => allTilesDrawn(await mainHook<MeshTiledLayerProbe | null>(launched, 'meshTiledLayer')), { timeout: WAIT_MS }).toBe(true);
  const layer = (await mainHook<MeshTiledLayerProbe | null>(launched, 'meshTiledLayer'))!;
  console.log(`meshTiledLayer: ${JSON.stringify(layer)}`);
  expect(layer.faces).toBeGreaterThan(0);
  expect(layer.tiles.map((t) => t.name).sort()).toEqual(['A1', 'A2', 'B1', 'B2']);

  // 保存: 名前を付けて保存すると、一覧に .svtiles の行(タイルの数つき)が出る。
  await expect(launched.testId('mesh-tiled-save')).toBeEnabled();
  await launched.testId('mesh-tiled-save').click();
  await launched.testId('mesh-tiled-save-name').fill(SAVE_NAME);
  await launched.testId('mesh-tiled-save-submit').click();
  const rows = launched.testId('mesh-list-row');
  await expect(rows).toHaveCount(1, { timeout: WAIT_MS });
  await expect(rows.first()).toContainText(SAVE_NAME);
  await expect(launched.testId('mesh-tiled-op-error')).toHaveCount(0);
  await launched.shot('saved');

  // 閉じて、一覧の行から開き直すと 4 タイルの層が戻る。
  await launched.testId('mesh-tiled-close').click();
  await expect(launched.testId('mesh-tiled-progress')).toHaveCount(0);
  await expect.poll(() => mainHook<MeshTiledLayerProbe | null>(launched, 'meshTiledLayer')).toBeNull();
  await rows.first().locator('button.main').click();
  await expect(launched.testId('mesh-tiled-progress')).toBeVisible({ timeout: WAIT_MS });
  await expect.poll(async () => allTilesDrawn(await mainHook<MeshTiledLayerProbe | null>(launched, 'meshTiledLayer')), { timeout: WAIT_MS }).toBe(true);
  await launched.shot('reopened');
});
