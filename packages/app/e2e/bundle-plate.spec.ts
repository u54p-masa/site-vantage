// bundle(手元のファイル)でのプレートの読み取り(詳細設計 §72.10.2・§72.10.7、機能設計 §15.11)。
// 偽 IVION のプレートの見本(plate-pano.ts)の点群とパノラマを bundle の zip に詰め、偽の推論の部品を導入済みの状態で「bundle を開く」から開く。
// FT-5092: グループを選んで読み取りを流し、一覧に筋書きどおりの記録が出て、アプリを起こし直して同じ bundle を開いても残る(置き場が記録の鍵)。偽 IVION・外への通信は 0 件。
// FT-5093: パノラマを抜いた bundle でプレートの区画を開いても誤りが出ず、読み取りの対象は 0 件。
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { type Zippable, zipSync } from 'fflate';
import type { PlateRunProbe, PlatesProbe } from '../src/shared/test-probe.ts';
import { writeFakeInstall } from './fake-inference/install.ts';
import type { ReadTextEntry, Scenario } from './fake-inference/scenario.ts';
import type { Cloud, Vec3 } from './fake-ivion/cloud.ts';
import { PLATE_BOARDS, PLATE_GROUP_COLORS, plateSite } from './fake-ivion/plate-pano.ts';
import { FakeIvion } from './fake-ivion/server.ts';
import { type AppHandle, REPO_ROOT, WAIT_MS } from './support/app.ts';
import { bundleRow, launchWithBundle, pressBundleOpen, sampleRecordKey, waitBundleOpened, watchTraffic } from './support/bundle.ts';

const SERIAL = 'sv-plate-0001';
const FOLDER = 'plate-room';
const GROUPS = ['room-sign', 'equipment-nameplate'] as const;

/** 板ごとの読みの筋書き(plate.spec.ts と同じ)。 */
const READS: Readonly<Record<string, { readonly items: Readonly<Record<string, string>>; readonly ocr: boolean }>> = {
  'sign-a': { items: { location: 'MEETING ROOM A', number: '201' }, ocr: true },
  'sign-b': { items: { location: 'STORAGE', number: 'B105' }, ocr: false },
  'nameplate': { items: { maker: 'ACME', product: 'PUMP', model: 'P-200' }, ocr: true },
};

function scenario(logPath: string): Scenario {
  const readText: ReadTextEntry[] = PLATE_BOARDS.map((b) => ({
    rgb: b.rgb,
    tolerance: 20,
    vlm: { lines: b.lines, items: READS[b.key]!.items },
    ocr: READS[b.key]!.ocr ? b.lines.map((text) => ({ text, score: 0.96 })) : [],
  }));
  return {
    prompts: {},
    loadingMs: 200,
    plates: Object.fromEntries(GROUPS.map((g) => [g, { rgb: PLATE_GROUP_COLORS[g], tolerance: 40, score: 0.9 }])),
    readText,
    laneDelayMs: { gpu: 100, cpu: 100 },
    log: logPath,
  };
}

const json = (value: unknown): Buffer => Buffer.from(JSON.stringify(value), 'utf8');

/** プレートの見本のサイトを bundle の zip に詰める(sample-bundle.ts と同じ形。地図・階は入れない)。withPano が偽ならパノラマを 1 枚も入れない。 */
async function plateBundle(withPano: boolean): Promise<Buffer> {
  const def = await plateSite();
  const dataset = def.datasets[0]!;
  const t = dataset.transform!;
  const toDataset = (p: readonly number[]): Vec3 => [p[0]! - t.tx, p[1]! - t.ty, p[2]! - t.tz];
  const panoramas = withPano ? (def.panoramas ?? []) : [];
  const files = new Map<string, Buffer>();
  files.set(`bundle_${SERIAL}.json`, json({ name: 'プレートの見本の bundle', serial: SERIAL, datasets: [FOLDER] }));
  files.set(`${FOLDER}/dataset.json`, json({ dataset: { dataset_id: FOLDER, name: dataset.name }, artifacts: { panorama_format: 'equirectangular' } }));
  files.set(`${FOLDER}/alignment.json`, json({ site_transform: { r11: t.r11, r12: t.r12, r13: t.r13, r21: t.r21, r22: t.r22, r23: t.r23, r31: t.r31, r32: t.r32, r33: t.r33, tx: t.tx, ty: t.ty, tz: t.tz } }));
  const nameOf = (n: number): string => String(n).padStart(5, '0');
  files.set(`${FOLDER}/pano/info.list`, Buffer.from(panoramas.map((p) => `${nameOf(p.number)}\n`).join(''), 'utf8'));
  for (const p of panoramas) {
    files.set(`${FOLDER}/pano/${nameOf(p.number)}.nvr`, p.bytes);
    files.set(`${FOLDER}/info/${nameOf(p.number)}-info.json`, json({ cam_head: { position: toDataset(p.pose.scs_location), quaternion: [...p.pose.scs_orientation] } }));
  }
  files.set(`${FOLDER}/panorama_visibility.json`, json(panoramas.map((p) => ({ id: p.number, hidden: false }))));
  const cloud: Cloud = dataset.cloud();
  const whole = (file: 'hierarchy.bin' | 'octree.bin'): Buffer => {
    const source = cloud.file('cloud', file)!;
    return Buffer.from(source.read(0, source.size));
  };
  files.set(`${FOLDER}/cloud/metadata.json`, Buffer.from(JSON.stringify(cloud.metadata), 'utf8'));
  files.set(`${FOLDER}/cloud/hierarchy.bin`, whole('hierarchy.bin'));
  files.set(`${FOLDER}/cloud/octree.bin`, whole('octree.bin'));
  const input: Zippable = {};
  for (const [name, bytes] of files) input[name] = [new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength), { level: 6 }];
  return Buffer.from(zipSync(input));
}

let app: AppHandle | null = null;
let fake: FakeIvion | null = null;

test.afterEach(async ({}, info) => {
  if (info.status !== info.expectedStatus) {
    for (const l of app?.consoleLines.filter((x) => /error/i.test(x)).slice(0, 20) ?? []) console.log(`console: ${l.slice(0, 400)}`);
    for (const l of (app?.processOutput.join('') ?? '').split('\n').filter((x) => /error|exception/i.test(x) && !/dbus/.test(x)).slice(0, 20)) console.log(`main: ${l.slice(0, 400)}`);
  }
  await app?.cleanup();
  app = null;
  await fake?.stop();
  fake = null;
});

const mainHook = <T>(a: AppHandle, name: 'plates' | 'plateRun'): Promise<T> =>
  a.app.evaluate((_e, n) => (globalThis as unknown as { __siteVantageTest: Record<string, () => unknown> }).__siteVantageTest[n]!(), name) as Promise<T>;

/** 偽の推論の部品を導入済みの環境(作業フォルダは launchWithBundle が消すので、その外に置く)。 */
function installEnv(caseId: string): Record<string, string> {
  const dir = join(REPO_ROOT, 'temp', 'site-vantage-ft', `${caseId}-install`);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  return writeFakeInstall(dir, scenario(join(dir, 'fake-inference-requests.log'))).env;
}

test('FT-5092 bundle でプレートの読み取りを流すと一覧に記録が出て、起こし直して同じ bundle を開いても残る', async () => {
  test.setTimeout(8 * 60_000);
  const caseId = 'FT-5092';
  // 偽 IVION は立てておき、1 件も要求が来ないことを見る。
  fake = await FakeIvion.start();
  const opened = await launchWithBundle({ caseId, content: await plateBundle(true), extraEnv: installEnv(caseId) });
  const a = (app = opened.app);
  await a.setLanguage('ja');
  const traffic = await watchTraffic(a, [fake.port]);
  const fakeBefore = fake.records.length;

  await pressBundleOpen(a);
  await expect(bundleRow(a)).toHaveAttribute('data-state', 'open', { timeout: WAIT_MS });
  await a.waitSettled();
  await expect(a.testId('plate-section')).toHaveAttribute('data-state', 'usable', { timeout: WAIT_MS });
  await a.openSection('plate');

  const groups = a.testId('plate-group');
  await expect(groups.first()).toBeVisible();
  const ids = await groups.evaluateAll((els) => els.map((e) => e.getAttribute('data-group-id') ?? ''));
  for (const id of [...ids.filter((i) => !GROUPS.includes(i as (typeof GROUPS)[number])), ...GROUPS]) {
    await a.testId(`plate-group-${id}`).setChecked(GROUPS.includes(id as (typeof GROUPS)[number]));
  }
  await a.testId('plate-target-all').check();
  await expect(a.testId('plate-run')).toBeEnabled();
  await a.testId('plate-run').click();
  await expect(a.testId('plate-result')).toHaveAttribute('data-kind', 'saved', { timeout: 4 * 60_000 });

  const run = await mainHook<PlateRunProbe | null>(a, 'plateRun');
  expect(run?.progress.panosDone).toBe(1);
  expect(run?.progress.readFailed).toBe(0);
  const plates = await mainHook<PlatesProbe>(a, 'plates');
  expect(plates.db?.records).toBe(PLATE_BOARDS.length);
  const rows = a.testId('plate-row');
  await expect(rows).toHaveCount(PLATE_BOARDS.length);
  for (const b of PLATE_BOARDS) await expect(rows.filter({ hasText: b.lines[0]! }), b.key).toHaveCount(1);

  // 置き場は記録の鍵の名前のフォルダ。
  const key = sampleRecordKey(SERIAL);
  const dbDir = join(a.userData, 'plates', 'db', key);
  expect(existsSync(dbDir), dbDir).toBe(true);

  // 起こし直す前に、ここまでの通信を見る(見張りは起こしたプロセスの中なので、起こし直すと新しく張る)。
  expect(fake.records.slice(fakeBefore).map((r) => `${r.method} ${r.path}`), '偽 IVION への要求').toEqual([]);
  expect(await traffic.offenders(), '許さない通信').toEqual([]);

  // 起こし直して同じ行を開く。記録が残っている。
  await a.close();
  await a.launch();
  const traffic2 = await watchTraffic(a, [fake.port]);
  await a.openLeftSection('site');
  await bundleRow(a).getByTestId('instance-open').click();
  await waitBundleOpened(a);
  await a.openSection('plate');
  await expect(a.testId('plate-row')).toHaveCount(PLATE_BOARDS.length, { timeout: WAIT_MS });
  await a.shot('reopened');

  expect(fake.records.slice(fakeBefore).map((r) => `${r.method} ${r.path}`), '偽 IVION への要求').toEqual([]);
  expect(await traffic2.offenders(), '許さない通信(起こし直し後)').toEqual([]);
});

test('FT-5093 パノラマの無い bundle でプレートの区画を開いても誤りが出ず、読み取りの対象は 0 件', async () => {
  test.setTimeout(5 * 60_000);
  const caseId = 'FT-5093';
  const opened = await launchWithBundle({ caseId, content: await plateBundle(false), extraEnv: installEnv(caseId) });
  const a = (app = opened.app);
  await a.setLanguage('ja');
  await pressBundleOpen(a);
  await expect(bundleRow(a)).toHaveAttribute('data-state', 'open', { timeout: WAIT_MS });
  await a.waitSettled();
  await expect(a.testId('plate-section')).toHaveAttribute('data-state', 'usable', { timeout: WAIT_MS });
  await a.openSection('plate');
  await a.shot('no-pano');
  await expect(a.testId('plate-row')).toHaveCount(0);
  expect(await mainHook<PlateRunProbe | null>(a, 'plateRun')).toBeNull();
  const errors = a.consoleLines.filter((l) => /error/i.test(l));
  expect(errors, 'レンダラの誤り').toEqual([]);
  expect((await mainHook<PlatesProbe>(a, 'plates')).db?.records ?? 0).toBe(0);
});
