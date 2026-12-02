// NVD を開く・編集する・書き出す(統合の手順 4e、詳細設計 §75、機能試験仕様 test-functional/nvd.yml の FT-5079〜FT-5083)。
// 見本の NVD(makeSampleNvd。見本の bundle の 1 つ目のデータセットを NVD の形に詰めたもの。詳細設計 §75.1.7)を sample-site.nvd として書き、
// 「bundle を開く」で開く。階も占有地図も無いサイトで地図のペインに上面図(詳細設計 §76)が出てクロップ・パノラマが崩れないこと、占有地図があれば出すこと、
// マスクの区画・数え上げ・重なりの整理が bundle と同じに使えること、入力と同じ形の NVD へ書き出して「この NVD を開く」で開けることを見る。
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { expect, test } from '@playwright/test';
import { unzipSync } from 'fflate';
import type { CloudOverlapProbe, FloorMapProbe, PanoViewProbe } from '../src/shared/test-probe.ts';
import { MAP_PANOS } from './fake-ivion/pano-map-site.ts';
import { SAMPLE_NVD_FOLDER, SAMPLE_NVD_NAME, SAMPLE_NVD_UUID, makeSampleNvd } from './fake-ivion/sample-bundle.ts';
import { type AppHandle, WAIT_MS } from './support/app.ts';
import { type BundleApp, bundleRow, launchWithBundle, pressBundleOpen, waitBundleOpened } from './support/bundle.ts';
import { closeCropSettings, setCropMode, setDollhouse, toggleCrop } from './support/crop.ts';
import { closeDisplaySettings, openDisplaySettings } from './support/display.ts';
import { type MaskBundleApp, addMaskAtCenter, countText, enterPano, launchMaskBundle, maskJsonPath, maskRows, openMaskSection, readMaskJson, runExport } from './support/mask.ts';

let app: AppHandle | null = null;

test.afterEach(async ({}, info) => {
  if (info.status !== info.expectedStatus) {
    for (const l of app?.consoleLines.filter((x) => /error/i.test(x)).slice(0, 20) ?? []) console.log(`console: ${l.slice(0, 400)}`);
    for (const l of (app?.processOutput.join('') ?? '').split('\n').filter((x) => /error|exception/i.test(x) && !/dbus/.test(x)).slice(0, 20)) console.log(`main: ${l.slice(0, 400)}`);
  }
  await app?.cleanup();
  app = null;
});

/** 見本の NVD を置くファイル名(行の名前は最後の拡張子を外した sample-site。詳細設計 §75.1.3)。 */
const NVD_FILE = 'sample-site.nvd';
/** 書き出しの結果の注記(ja.json の mask.export.nvdNote。bundle-editor の export.nvdNote のまま。詳細設計 §75.2.3)。 */
const NVD_NOTE = 'qualitymap.png などの上面の図は元のまま写しました。切り取った物の形が残っていることがあります';

type Probe = { panoView(): PanoViewProbe | null; floorMap(): FloorMapProbe | null };
const mapProbe = (a: AppHandle): Promise<FloorMapProbe> => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.floorMap()!);
const overlapProbe = (a: AppHandle): Promise<CloudOverlapProbe | null> =>
  a.app.evaluate(() => (globalThis as unknown as { __siteVantageTest: { overlap(): Promise<CloudOverlapProbe | null> } }).__siteVantageTest.overlap());
const datasetRows = (a: AppHandle) => a.page.locator('[data-testid=dataset-list] [data-testid=dataset-row]');
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** レンダラのコンソールの error の行と、捕まえられなかった例外(起こした直後から覚える)。 */
function recordErrors(a: AppHandle): string[] {
  const errors: string[] = [];
  a.page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  a.page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}

/** 見本の NVD を sample-site.nvd として書いて起こし、「bundle を開く」で開いて落ち着くまで待つ。 */
async function openNvd(caseId: string, gridmap = false): Promise<BundleApp & { readonly errors: string[] }> {
  const opened = await launchWithBundle({ caseId, content: (await makeSampleNvd(gridmap ? { gridmap: true } : {})).bytes, fileName: NVD_FILE });
  app = opened.app;
  const errors = recordErrors(opened.app);
  await opened.app.setLanguage('ja');
  await pressBundleOpen(opened.app);
  await waitBundleOpened(opened.app);
  return { ...opened, errors };
}

/** 見本の NVD をマスクの起こし方(出力先は out/masked.nvd)で開き、区画「マスク」を出す。 */
async function openNvdWithMask(caseId: string): Promise<MaskBundleApp> {
  const opened = await launchMaskBundle(caseId, { nvd: {} });
  app = opened.app;
  await openMaskSection(opened.app);
  return opened;
}

/** 行の数の文が「写る N 枚」になるまで待ち、N を返す(mask-preview.spec.ts と同じ)。 */
async function waitCounted(a: AppHandle, row = 0): Promise<number> {
  await expect.poll(async () => (await countText(a, row)) ?? '', { message: '「写る N 枚」が出ない', timeout: WAIT_MS }).toMatch(/^写る \d+ 枚/);
  return Number(/^写る (\d+) 枚/.exec((await countText(a, row))!)![1]);
}

test('FT-5079 NVD を「bundle を開く」で開くと、行の名前が sample-site で理由が出ず、データセット 1 つの点群が描かれる。地図のペインは上面図(階 0)で、クロップの吹き出し・ドールハウス・パノラマが例外なく動く', async () => {
  test.setTimeout(6 * 60_000);
  const { app: a, errors } = await openNvd('FT-5079');
  await expect(bundleRow(a)).toContainText('sample-site');
  await expect(bundleRow(a).getByTestId('bundle-path')).toContainText(NVD_FILE);
  await expect(bundleRow(a)).toHaveAttribute('data-state', 'open');
  await expect(a.testId('bundle-open-error')).toHaveCount(0);
  await a.openLeftSection('dataset');
  await expect(datasetRows(a)).toHaveCount(1);
  await expect(datasetRows(a).first()).toContainText(SAMPLE_NVD_NAME);
  await expect(a.testId('dataset-extracting')).toHaveCount(0);
  const drawn = await a.drawnPoints();
  console.log(`FT-5079: 描いた点 ${drawn}`);
  expect(drawn).toBeGreaterThan(0);
  await a.shot('opened');

  // 地図のペイン(中央の下の段。bundle・IVION と同じに出ている)は、階も占有地図も無いので上面図(詳細設計 §76)。上面図は解凍の後にできるので待つ。
  await expect(a.testId('floor-map')).toBeVisible();
  await expect.poll(async () => (await mapProbe(a)).drawn?.maps ?? 0, { message: '上面図が描かれない', timeout: WAIT_MS }).toBe(1);
  const m = await mapProbe(a);
  console.log(`FT-5079: 地図 ${JSON.stringify({ state: m.state, reason: m.reason, floors: m.floors, floor: m.floor, maps: m.drawn?.maps ?? null })}`);
  expect(m).toMatchObject({ state: 'ready', floors: 0, floor: null, reason: null });
  expect(m.drawn!.maps).toBe(1);
  await a.shot('top-view');

  // クロップの吹き出しを開き、階のモードの階の選びが「階なし」で押せず、階の読み込みの失敗が出ない。閉じてクロップを切る。
  await toggleCrop(a.page, true);
  await setCropMode(a.page, 'floor');
  await expect(a.testId('crop-floor')).toBeDisabled();
  await expect(a.testId('crop-floor').locator('option')).toHaveCount(1);
  await expect(a.testId('crop-floor-failed')).toHaveCount(0);
  await a.shot('crop');
  await setCropMode(a.page, 'box');
  await closeCropSettings(a.page);
  await toggleCrop(a.page, false);

  // ドールハウス表示を入れて切る(階の一覧は空)。
  await setDollhouse(a.page, true);
  await a.waitSettled();
  await a.shot('dollhouse');
  await setDollhouse(a.page, false);

  // パノラマへ入る(印は見本の 3 枚)。
  await enterPano(a);
  await a.shot('pano');
  await a.testId('view-kind-cloud').click();
  await a.waitSettled();
  expect(errors, 'コンソールの error の行').toEqual([]);
});

test('FT-5080 占有地図のある NVD では、地図のペインに占有地図が 1 つとパノラマの印 3 つが描かれる', async () => {
  test.setTimeout(6 * 60_000);
  const { app: a, errors } = await openNvd('FT-5080', true);
  await expect(a.testId('floor-map')).toBeVisible();
  await expect.poll(async () => (await mapProbe(a)).drawn?.maps ?? 0, { message: '占有地図が描かれない', timeout: WAIT_MS }).toBe(1);
  await expect.poll(async () => (await mapProbe(a)).drawn?.panos.length ?? 0, { message: 'パノラマの印が描かれない', timeout: WAIT_MS }).toBe(MAP_PANOS.length);
  const m = await mapProbe(a);
  console.log(`FT-5080: 地図 ${JSON.stringify({ state: m.state, reason: m.reason, floors: m.floors, floor: m.floor, maps: m.drawn!.maps, panos: m.drawn!.panos.length })}`);
  expect(m.reason).toBeNull();
  expect(m.drawn!.maps).toBe(1);
  expect(m.drawn!.panos).toHaveLength(MAP_PANOS.length);
  await a.shot('gridmap');
  expect(errors, 'コンソールの error の行').toEqual([]);
});

test('FT-5081 NVD で区画を 1 つ置いて保存すると、隣に sample-site.mask.json ができ(serial は dataset_uuid)、行に「写る N 枚」が出る。開き直すと行が残っている', async () => {
  test.setTimeout(8 * 60_000);
  const { app: a, path } = await openNvdWithMask('FT-5081');
  await addMaskAtCenter(a);
  expect(maskJsonPath(path)).toMatch(/sample-site\.mask\.json$/);
  const file = (await readMaskJson(path)) as { version: number; source: { fileName: string; serial: string }; volumes: { id: string }[] };
  expect(file.source.serial).toBe(SAMPLE_NVD_UUID);
  expect(file.source.fileName).toBe(NVD_FILE);
  const rows = await maskRows(a);
  expect(rows).toHaveLength(1);
  expect(file.volumes.map((v) => v.id)).toEqual([rows[0]!.id]);
  // マスクのヘルパー(mask-service)が NVD でパノラマを数える。
  const n = await waitCounted(a);
  console.log(`FT-5081: 写る ${n} 枚`);
  expect(n).toBeGreaterThanOrEqual(1);
  await a.shot('added');

  await a.close();
  await a.launch();
  await a.openLeftSection('site');
  await bundleRow(a).getByTestId('instance-open').click();
  await waitBundleOpened(a);
  await openMaskSection(a);
  expect(await maskRows(a)).toEqual(rows);
  await a.shot('reopened');
});

test('FT-5082 NVD では、吹き出しの「重なりの整理」が入で、数えずに done・100 % になり、負けの点が無く、.overlap.bin を書かない', async () => {
  test.setTimeout(6 * 60_000);
  const { app: a, path } = await openNvd('FT-5082');
  const pop = await openDisplaySettings(a.page);
  await expect(pop.getByTestId('cloud-overlap')).toBeChecked();
  await expect.poll(async () => { const p = await overlapProbe(a); return p === null ? null : `${p.state}/${p.percent}`; }, { message: '数え終えない', timeout: WAIT_MS }).toBe('done/100');
  const probe = (await overlapProbe(a))!;
  console.log(`FT-5082: ${JSON.stringify(probe)}`);
  expect(probe).toMatchObject({ on: true, state: 'done', percent: 100, dropped: 0 });
  await closeDisplaySettings(a.page);
  await sleep(2000);
  expect(readdirSync(dirname(path)).filter((name) => name.includes('.overlap.'))).toEqual([]);
});

test('FT-5083 NVD を書き出すと masked.nvd ができ(最上位のフォルダは元の 1 つだけ、bundle_ なし)、結果の行に注記と「この NVD を開く」が出て、押すと書き出した NVD が開く', async () => {
  test.setTimeout(8 * 60_000);
  const { app: a, output } = await openNvdWithMask('FT-5083');
  expect(output).toMatch(/[/\\]out[/\\]masked\.nvd$/);
  await addMaskAtCenter(a);
  const [placed] = await maskRows(a);
  await runExport(a, output);
  await expect(a.testId('mask-export-result')).toHaveAttribute('data-kind', 'done');
  await expect(a.testId('mask-export-message')).toContainText('書き出しました: masked.nvd');
  await expect(a.testId('mask-export-nvd-note')).toHaveText(NVD_NOTE);
  await expect(a.testId('mask-export-open')).toHaveText('この NVD を開く');
  await a.shot('done');

  // 出力は入力と同じ NVD の形: 最上位はデータセットのフォルダ 1 つだけで、bundle_ で始まるものが無い。
  expect(existsSync(output)).toBe(true);
  const names = Object.keys(unzipSync(new Uint8Array(readFileSync(output))));
  const tops = [...new Set(names.map((n) => n.split('/')[0]!))];
  console.log(`FT-5083: エントリ ${names.length} 件、最上位 ${JSON.stringify(tops)}`);
  expect(tops).toEqual([SAMPLE_NVD_FOLDER]);
  expect(names.filter((n) => n.split('/').some((s) => s.startsWith('bundle_')))).toEqual([]);
  // レポート(masked.nvd の隣の masked.report.json)の区画は置いた 1 つ。
  const report = JSON.parse(readFileSync(output.replace(/\.nvd$/, '.report.json'), 'utf8')) as { volumes: { id: string }[] };
  expect(report.volumes.map((v) => v.id)).toEqual([placed!.id]);

  // 「この NVD を開く」で、書き出した NVD が入口に足されて開く。
  await a.testId('mask-export-open').click();
  await a.openLeftSection('site');
  await expect(bundleRow(a)).toHaveCount(2, { timeout: WAIT_MS });
  const opened = bundleRow(a).filter({ hasText: 'masked' });
  await expect(opened).toHaveAttribute('data-state', 'open', { timeout: WAIT_MS });
  await expect(opened.getByTestId('bundle-path')).toContainText('masked.nvd');
  await expect(datasetRows(a)).toHaveCount(1, { timeout: WAIT_MS });
  await a.waitSettled();
  expect(await a.drawnPoints()).toBeGreaterThan(0);
  await a.shot('opened');
});
