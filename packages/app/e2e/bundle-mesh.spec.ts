// bundle でメッシュ化・タイル化メッシュを最後まで流す(統合の手順 6。FT-5090・FT-5091)。見本は IVION の見本(mesh.spec.ts・mesh-tiled.spec.ts)と同じ
// 合成の部屋(fake-ivion/mesh-room.ts)を bundle の形に詰めたもの(点群・パノラマ・階。偽 IVION は起こさない)。定義のクロップの箱は、bundle の記録の鍵で
// settings.json の crops へ起こす前に置く。推論の部品は本物の面張り(inference/.venv)で、流している間 watchTraffic が外・偽 IVION への通信が 0 件であることを見る。
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { MeshLayerProbe, MeshRunProbe, MeshTiledLayerProbe, MeshTiledRunProbe } from '../src/shared/test-probe.ts';
import { writeFakeInstall } from './fake-inference/install.ts';
import { type MeshRoomKind, type MeshRoomSite, meshRoomSite } from './fake-ivion/mesh-room.ts';
import { siteBundle } from './fake-ivion/sample-bundle.ts';
import { type AppHandle, REPO_ROOT, WAIT_MS, mainHook } from './support/app.ts';
import { launchWithBundle, pressBundleOpen, waitBundleOpened, watchTraffic } from './support/bundle.ts';
import { printMeshFailure } from './support/mesh.ts';

const FOLDER = 'mesh-room';
const SAVE_NAME = '見本の部屋';

let app: AppHandle | null = null;
let room: MeshRoomSite | null = null;
const rooms: string[] = [];

test.afterEach(async ({}, info) => {
  if (info.status !== info.expectedStatus) await printMeshFailure(app, app?.workDir ?? '');
  await app?.cleanup();
  app = null;
  for (const d of rooms.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** 合成の部屋を bundle の zip に詰める(点群・パノラマ・階 1F。地図のカラータイルは入れない)。mesh-room の siteModel は 1 階の床の矩形と高さ。 */
function roomBundle(site: MeshRoomSite, serial: string): Buffer {
  const floor = (site.siteModel as { children: { id: number; name: string; scs_z_min: number; scs_z_max: number; scs_polygon: number[][] }[] }[])[0]!.children[0]!;
  return siteBundle({
    serial,
    name: site.name,
    folder: FOLDER,
    dataset: site.site.datasets[0]!,
    panoramas: site.site.panoramas ?? [],
    floors: [{ id: floor.id, name: floor.name, zMin: floor.scs_z_min, zMax: floor.scs_z_max, ring: floor.scs_polygon }],
  });
}

/** 部屋を作り、bundle を書いて、クロップの箱を bundle の記録の鍵で settings.json に置き、本物の面張りの導入を置いて起こす。 */
async function launchRoom(caseId: string, kind: MeshRoomKind, spacing: number) {
  const roomDir = join(REPO_ROOT, 'temp', 'site-vantage-ft', `${caseId}-room`);
  rmSync(roomDir, { recursive: true, force: true });
  rooms.push(roomDir);
  room = await meshRoomSite(kind, roomDir, { spacing });
  const serial = `sv-${caseId.toLowerCase()}`;
  const opened = await launchWithBundle({
    caseId,
    content: roomBundle(room, serial),
    fileName: `${caseId}.bundle`,
    install: (dir) => writeFakeInstall(dir, { prompts: {} }, { inference: 'mesh' }),
    crop: room.crop,
    cropSerial: serial,
  });
  return { ...opened, serial };
}

test('FT-5090 bundle のメッシュ化を最後まで流し、保存した結果が開き直しても残り、通信が出ない', async () => {
  test.setTimeout(1_800_000 + 10 * 60_000);
  const { app: a } = await launchRoom('FT-5090', 'single', 0.03);
  app = a;
  const watch = await watchTraffic(a, []);
  await pressBundleOpen(a);
  await waitBundleOpened(a);
  await expect(a.testId('view-cropping')).toBeVisible();
  await a.openSection('mesh');
  await expect(a.testId('mesh-section')).toHaveAttribute('data-state', 'usable', { timeout: WAIT_MS });
  await expect(a.testId('mesh-range')).toBeVisible();
  await a.testId('mesh-conditions').locator('summary').click();
  await a.testId('mesh-voxel').selectOption('0.05');
  await expect(a.testId('mesh-run')).toBeEnabled();
  await a.testId('mesh-run').click();
  await expect(a.testId('mesh-progress')).toBeVisible();
  await expect(a.testId('mesh-result').or(a.testId('mesh-failure'))).toBeVisible({ timeout: 1_800_000 });
  expect(await a.testId('mesh-failure').count(), await a.testId('mesh-section').innerText()).toBe(0);
  const run = (await mainHook<MeshRunProbe | null>(a, 'meshRun'))!;
  expect(run.state).toBe('done');
  expect(run.readPoints).toBeGreaterThan(0);
  const layer = (await mainHook<MeshLayerProbe | null>(a, 'meshLayer'))!;
  expect(layer.faces).toBeGreaterThan(0);

  await a.testId('mesh-save').click();
  await a.testId('mesh-save-name').fill(SAVE_NAME);
  await a.testId('mesh-save-submit').click();
  await expect(a.testId('mesh-result-name')).toHaveText(SAVE_NAME, { timeout: WAIT_MS });
  await expect(a.testId('mesh-op-error')).toHaveCount(0);
  await expect(a.testId('mesh-list-row')).toHaveCount(1);
  const savedFaces = (await mainHook<MeshLayerProbe | null>(a, 'meshLayer'))!.faces;

  // 起こし直すと見張りの記録も消えるので、ここまでの分を先に確かめ、起こし直した後は見張りを張り直す。
  expect(await watch.offenders(), '流している間の通信').toEqual([]);
  await watch.stop();
  // 起こし直して同じ bundle を開くと、一覧に残っていて、開くと同じ面の数で戻る。
  await a.close();
  await a.launch();
  const reopenWatch = await watchTraffic(a, []);
  await pressBundleOpen(a);
  await waitBundleOpened(a);
  await a.openSection('mesh');
  const rows = a.testId('mesh-list-row');
  await expect(rows).toHaveCount(1, { timeout: WAIT_MS });
  await expect(rows.first()).toContainText(SAVE_NAME);
  await rows.first().locator('button.main').click();
  await expect(a.testId('mesh-result-name')).toHaveText(SAVE_NAME, { timeout: WAIT_MS });
  await expect.poll(async () => (await mainHook<MeshLayerProbe | null>(a, 'meshLayer'))?.faces ?? 0, { timeout: WAIT_MS }).toBe(savedFaces);
  expect(await reopenWatch.offenders(), '開き直す間の通信').toEqual([]);
  await reopenWatch.stop();
});

const allTilesDrawn = (l: MeshTiledLayerProbe | null): boolean => l !== null && l.tiles.length === 4 && l.tiles.every((t) => t.level !== null && t.faces > 0);

test('FT-5091 bundle のタイル化メッシュを 2 × 2 で最後まで流し、出来上がり、通信が出ない', async () => {
  test.setTimeout(3_600_000 + 15 * 60_000);
  const { app: a } = await launchRoom('FT-5091', 'tiled', 0.05);
  app = a;
  const watch = await watchTraffic(a, []);
  await pressBundleOpen(a);
  await waitBundleOpened(a);
  await expect(a.testId('view-cropping')).toBeVisible();
  await expect(a.testId('mesh-section')).toHaveAttribute('data-state', 'usable', { timeout: WAIT_MS });
  await a.openSection('mesh');
  await expect(a.testId('mesh-tiled-range-box')).toHaveClass(/\bon\b/);
  await a.testId('mesh-conditions').locator('summary').click();
  await a.testId('mesh-voxel').selectOption('0.05');
  await expect(a.testId('mesh-tiled-split')).toBeVisible();
  await a.testId('mesh-tiled-run').click();
  await expect(a.testId('mesh-tiled-confirm')).toBeVisible({ timeout: WAIT_MS });
  await expect(a.testId('mesh-tiled-confirm-run')).toHaveText('4');
  await a.testId('mesh-tiled-confirm-start').click();
  await expect(a.testId('mesh-tiled-progress')).toBeVisible();
  await expect.poll(async () => {
    const r = await mainHook<MeshTiledRunProbe | null>(a, 'meshTiledRun');
    if (r === null) return 'running';
    const settled = r.state === 'done' || r.state === 'paused' || r.counts.failed > 0 || r.counts.skipped > 0;
    return settled ? `${r.state}:${r.counts.done}/${r.counts.failed}/${r.counts.skipped}` : 'running';
  }, { timeout: 3_600_000, intervals: [2_000] }).not.toBe('running');
  const finished = (await mainHook<MeshTiledRunProbe | null>(a, 'meshTiledRun'))!;
  expect(`${finished.state}:${finished.counts.done}/${finished.counts.failed}/${finished.counts.skipped}`, await a.testId('mesh-tiled-progress').innerText()).toBe('done:4/0/0');
  await expect.poll(async () => allTilesDrawn(await mainHook<MeshTiledLayerProbe | null>(a, 'meshTiledLayer')), { timeout: WAIT_MS }).toBe(true);
  expect(await watch.offenders()).toEqual([]);
  await watch.stop();
});
