// 手元の bundle で AI のラベル付けと BIM が動く(詳細設計 §72.10.6・§72.10.7。機能試験 FT-5088・FT-5089)。見本の bundle(e2e/fake-ivion/sample-bundle.ts)を
// 「bundle を開く」で選び、IVION のサイトの ai-label.spec.ts・bim.spec.ts と同じ流れを最後までなぞる。動かしている間は watchTraffic で
// 127.0.0.1 の外・宛先の分からない通信・レンダラの外への要求が 0 件であることを見る(手元の推論の部品への 127.0.0.1 の通信は許す)。
// AI のラベル付けは偽の推論の部品(色で切り出す。見本の部屋の +y の壁は青)、BIM は環境 I(cpu の形で inference/.venv の本物の推論の部品)で流す。
import { mkdirSync } from 'node:fs';
import { type Zippable, zipSync } from 'fflate';
import { expect, test } from '@playwright/test';
import type { AiRunProbe } from '../src/shared/test-probe.ts';
import { RENDERER_AI_RUN_EXPRESSION } from '../src/shared/test-probe.ts';
import { type FakeInstall, writeFakeInstall } from './fake-inference/install.ts';
import { BIM_FLOOR_NAME, bimRoomSite } from './fake-ivion/bim-room.ts';
import { MAP_COLORS } from './fake-ivion/pano-map-site.ts';
import { SAMPLE_DATASET_FOLDER, SAMPLE_SERIAL, makeSampleBundle } from './fake-ivion/sample-bundle.ts';
import { AppHandle, WAIT_MS } from './support/app.ts';
import { approveRows, bimLayer, fitFloor, printSidecarLog, readBimRecord, roomInstall } from './support/bim.ts';
import { type BundleApp, bundleRow, launchWithBundle, pressBundleOpen, waitBundleOpened, watchTraffic } from './support/bundle.ts';

const PROMPT = 'wall';
const LABEL_NAME = '青い壁';

let app: AppHandle | null = null;

test.afterEach(async ({}, info) => {
  if (info.status !== info.expectedStatus) {
    for (const l of app?.consoleLines.filter((x) => /error/i.test(x)).slice(0, 20) ?? []) console.log(`console: ${l.slice(0, 400)}`);
    for (const l of (app?.processOutput.join('') ?? '').split('\n').filter((x) => /error|exception/i.test(x) && !/dbus/.test(x)).slice(0, 20)) console.log(`main: ${l.slice(0, 400)}`);
    if (app !== null) printSidecarLog(app.workDir);
  }
  await app?.cleanup();
  app = null;
});

/** 作業フォルダの下に導入の置き場を作ってから bundle を開いた状態で起こす(launchWithBundle は作業フォルダを消すので、起こす前にもう一度書く)。 */
async function launch(caseId: string, install: (dir: string) => FakeInstall, o: { readonly content?: Buffer } = {}): Promise<BundleApp> {
  const dir = new AppHandle({ caseId }).workDir;
  mkdirSync(dir, { recursive: true });
  const env = install(dir).env;
  const opened = await launchWithBundle({ caseId, extraEnv: env, beforeLaunch: () => install(dir), ...o });
  app = opened.app;
  await opened.app.setLanguage('ja');
  return opened;
}

/** 部屋のサイト(偽 IVION の BIM の部屋。点の間隔 2 cm)を bundle の zip に詰める(sample-bundle.ts と同じ形。階は 1F の 1 つ)。 */
function bimRoomBundle(): Buffer {
  const room = bimRoomSite({ objects: false, spacing: 0.02 });
  const serial = 'sv-bim-room';
  const folder = 'bim-room';
  const dataset = room.site.datasets[0]!;
  const json = (v: unknown): Buffer => Buffer.from(JSON.stringify(v, null, 2), 'utf8');
  const files = new Map<string, Buffer>();
  files.set(`bundle_${serial}.json`, json({ name: room.site.name, serial, datasets: [folder] }));
  files.set(`${folder}/dataset.json`, json({ dataset: { dataset_id: folder, name: dataset.name }, artifacts: { panorama_format: 'equirectangular' } }));
  files.set(`${folder}/alignment.json`, json({ site_transform: { r11: 1, r12: 0, r13: 0, r21: 0, r22: 1, r23: 0, r31: 0, r32: 0, r33: 1, tx: 0, ty: 0, tz: 0 } }));
  files.set(`${folder}/pano/info.list`, Buffer.alloc(0));
  files.set(`${folder}/panorama_visibility.json`, json([]));
  const cloud = dataset.cloud();
  files.set(`${folder}/cloud/metadata.json`, Buffer.from(JSON.stringify(cloud.metadata), 'utf8'));
  for (const file of ['hierarchy.bin', 'octree.bin'] as const) {
    const source = cloud.file('cloud', file)!;
    files.set(`${folder}/cloud/${file}`, Buffer.from(source.read(0, source.size)));
  }
  // 階 1F: 部屋 0〜8 × 0〜6 m(サイト座標は原点を足す)と高さ。
  const [ox, oy, oz] = room.dump.meta.origin;
  const ring = [[ox, oy], [ox + 8, oy], [ox + 8, oy + 6], [ox, oy + 6], [ox, oy]];
  files.set(`bundle_${serial}/site_model.json`, json([{ id: 1401, type: 'BUILDING', name: 'Building', children: [{ id: 1402, type: 'FLOOR', name: BIM_FLOOR_NAME, scs_z_min: oz - 0.1, scs_z_max: oz + 2.9, scs_polygon: { type: 'Polygon', coordinates: [ring] }, geometry_hash: 140011 }] }]));
  const input: Zippable = {};
  for (const [name, bytes] of files) input[name] = [new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength), { level: 6 }];
  return Buffer.from(zipSync(input));
}

/** 同じ bundle の行を開き直して落ち着くのを待つ(起こし直した後)。 */
async function reopen(a: AppHandle): Promise<void> {
  await a.openLeftSection('site');
  await expect(bundleRow(a)).toHaveCount(1);
  await bundleRow(a).getByTestId('instance-open').click();
  await waitBundleOpened(a);
}

async function aiRun(a: AppHandle): Promise<AiRunProbe | null> {
  return a.page.evaluate((expr) => (0, eval)(expr) as AiRunProbe | null, RENDERER_AI_RUN_EXPRESSION);
}

const fakeAi = (dir: string): FakeInstall => writeFakeInstall(dir, { prompts: { [PROMPT]: { rgb: MAP_COLORS.py, tolerance: 40 } }, loadingMs: 200 });

test('FT-5088 bundle で AI のラベル付けを実行してラベルを保存し、起こし直して同じ bundle を開くとラベルが一覧に残っていて、通信は手元だけ', async () => {
  test.setTimeout(8 * 60_000);
  const { app: a } = await launch('FT-5088', fakeAi);
  const before = await watchTraffic(a, []);
  await pressBundleOpen(a);
  await waitBundleOpened(a);
  await a.openSection('aiLabel');
  await expect(a.testId('ai-label-section')).toHaveAttribute('data-state', 'usable', { timeout: WAIT_MS });
  await expect(a.testId('ai-label-list-empty')).toBeVisible();
  // 見本の bundle のパノラマは 3 枚。全部を対象に、語の指示と名前を入れて実行する。
  await expect(a.page.locator('label', { has: a.testId('ai-label-target-all') })).toContainText(/（3 枚）|\(3 枚\)/);
  await a.testId('ai-label-target-all').check();
  await a.testId('ai-label-prompt').fill(PROMPT);
  await a.testId('ai-label-name').fill(LABEL_NAME);
  await expect(a.testId('ai-label-run')).toBeEnabled();
  await a.testId('ai-label-run').click();
  await expect(a.testId('ai-label-result')).toHaveAttribute('data-kind', 'saved');
  const run = await aiRun(a);
  expect(run).not.toBeNull();
  expect(run!.done).toBe(3);
  expect(run!.pointCount!).toBeGreaterThan(0);
  console.log(`FT-5088: 点数 ${run!.pointCount}・パノラマ ${run!.done}/${run!.total}`);
  await expect(a.testId('ai-label-row')).toHaveCount(1);
  await expect(a.testId('ai-label-row-name')).toHaveText(LABEL_NAME);
  await expect(a.testId('ai-label-row-points')).toContainText(run!.pointCount!.toLocaleString('en-US'));
  await a.shot('labeled');
  expect(await before.offenders(), '1 回目の通信').toEqual([]);

  // 起こし直して同じ bundle を開くと、ラベルが一覧に残っている。
  await a.close();
  await a.launch();
  const after = await watchTraffic(a, []);
  await reopen(a);
  await a.openSection('aiLabel');
  await expect(a.testId('ai-label-section')).toHaveAttribute('data-state', 'usable', { timeout: WAIT_MS });
  await expect(a.testId('ai-label-row')).toHaveCount(1);
  await expect(a.testId('ai-label-row-name')).toHaveText(LABEL_NAME);
  await expect(a.testId('ai-label-row-points')).toContainText(run!.pointCount!.toLocaleString('en-US'));
  await a.shot('restored');
  expect(await after.offenders(), '開き直した後の通信').toEqual([]);
});

test('FT-5088 b パノラマの無い bundle で AI のラベル付けの区画を開くと、誤りが出ず空の一覧になる', async () => {
  test.setTimeout(5 * 60_000);
  // 別の serial(記録の鍵が替わる)で、パノラマの .nvr・info.list・位置と向きの info を抜く。
  const sample = await makeSampleBundle({ serial: `${SAMPLE_SERIAL}-nopano` });
  const omit = [...sample.files.keys()].filter((n) => n.startsWith(`${SAMPLE_DATASET_FOLDER}/pano/`) || n.startsWith(`${SAMPLE_DATASET_FOLDER}/info/`));
  expect(omit.length).toBeGreaterThan(3);
  const { app: a } = await launch('FT-5088-nopano', fakeAi, { content: (await makeSampleBundle({ serial: `${SAMPLE_SERIAL}-nopano`, omit })).bytes });
  const watch = await watchTraffic(a, []);
  await pressBundleOpen(a);
  await waitBundleOpened(a);
  await a.openSection('aiLabel');
  await expect(a.testId('ai-label-section')).toBeVisible();
  await expect(a.testId('ai-label-list-empty')).toBeVisible({ timeout: WAIT_MS });
  await expect(a.testId('ai-label-row')).toHaveCount(0);
  await expect(a.testId('ai-label-list-error')).toHaveCount(0);
  await expect(a.testId('ai-label-section')).toHaveAttribute('data-state', 'usable');
  await expect(a.testId('bundle-open-error')).toHaveCount(0);
  await a.shot('no-pano');
  expect(await watch.offenders()).toEqual([]);
});

test('FT-5089 bundle で BIM の当てはめを実行して部材を承認すると一覧と 3D に出て、通信は手元だけ', async () => {
  test.setTimeout(25 * 60_000);
  const { app: a } = await launch('FT-5089', roomInstall, { content: bimRoomBundle() });
  const watch = await watchTraffic(a, []);
  await pressBundleOpen(a);
  await waitBundleOpened(a);
  await a.openSection('bim');
  await expect(a.testId('bim-section')).toBeVisible();
  await expect(a.testId('bim-status')).toHaveText(/CPU/, { timeout: 180_000 });
  await expect(a.testId('bim-unusable')).toHaveCount(0);
  await fitFloor(a);
  await expect(a.testId('bim-result')).toHaveAttribute('data-kind', 'committed');
  // 記録の鍵の下に部材が書かれ、一覧と 3D の重ねに出る。
  const record = await readBimRecord(a, 1);
  expect(record, '部材の記録が書かれない').not.toBeNull();
  const members = record!.members;
  console.log(`FT-5089: 部材 ${members.length}`);
  expect(members.length).toBeGreaterThan(0);
  await expect(a.testId('bim-member-row')).toHaveCount(members.length, { timeout: WAIT_MS });
  await expect.poll(async () => (await bimLayer(a))?.members, { message: '3D の重ねに部材が描かれない' }).toBe(members.length);
  // 1 つ確定して(承認)、記録に残る。
  const one = members[0]!.id;
  await approveRows(a, [one]);
  await expect.poll(async () => (await readBimRecord(a, 1))!.members.find((m) => m.id === one)?.state, { message: '承認が記録に残らない' }).toBe('approved');
  await a.shot('approved');
  expect(await watch.offenders()).toEqual([]);
});
