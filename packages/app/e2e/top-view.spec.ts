// 上面図(統合の手順 4f、詳細設計 §76、機能試験仕様 test-functional/top-view.yml の FT-5084〜FT-5087)。
// 占有地図の無いデータセット(見本の NVD、占有地図を外した見本の bundle)で、読み取りプロセスが開いた後に作った上面図が
// 占有地図と同じ道で地図のペインに出ること、占有地図・カラーの地図のあるときは今のまま出ること、待っている間に閉じても崩れないことを見る。
// 上面図は点群の解凍の後にできるので、地図は expect.poll で待つ。地図の画像の範囲と解像度は地図の口に無いので、画素の濃さと
// main の口 viewerStats の地図のバイト数で見る(レンダラは変えない。段 4f の事前の確かめ F4)。
import { writeFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import type { FloorMapProbe, ViewerStats } from '../src/shared/test-probe.ts';
import { MAP_PANOS, MAP_SHIFT } from './fake-ivion/pano-map-site.ts';
import { SAMPLE_DATASET_FOLDER, SAMPLE_NVD_FOLDER, type SampleBundle, makeSampleBundle, makeSampleNvd } from './fake-ivion/sample-bundle.ts';
import { type AppHandle, WAIT_MS } from './support/app.ts';
import { bundleRow, launchWithBundle, pressBundleOpen, waitBundleOpened } from './support/bundle.ts';
import { decodePng } from './support/pixels.ts';

let app: AppHandle | null = null;

test.afterEach(async ({}, info) => {
  if (info.status !== info.expectedStatus) {
    for (const l of app?.consoleLines.filter((x) => /error/i.test(x)).slice(0, 20) ?? []) console.log(`console: ${l.slice(0, 400)}`);
    for (const l of (app?.processOutput.join('') ?? '').split('\n').filter((x) => /error|exception|topView/i.test(x) && !/dbus/.test(x)).slice(0, 20)) console.log(`main: ${l.slice(0, 400)}`);
  }
  await app?.cleanup();
  app = null;
});

/** 見本の NVD を置くファイル名(nvd.spec.ts と同じ)。 */
const NVD_FILE = 'sample-site.nvd';
/** 見本の部屋の中で印から離した所と、点群の外の所(データセット座標。bundle-open.spec.ts の FT-5037 と同じ所)。 */
const INSIDE: readonly [number, number] = [4.5, 6.5];
const OUTSIDE: readonly [number, number] = [-3, 4];

type Probe = { floorMap(): FloorMapProbe | null };
const mapProbe = (a: AppHandle): Promise<FloorMapProbe> => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.floorMap()!);
const viewerStats = (a: AppHandle): Promise<ViewerStats> => a.app.evaluate(() => (globalThis as unknown as { __siteVantageTest: { viewerStats(): ViewerStats } }).__siteVantageTest.viewerStats());
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const brightness = (c: readonly number[]): number => c[0]! + c[1]! + c[2]!;

/** レンダラのコンソールの error の行と、捕まえられなかった例外(起こした直後から覚える)。 */
function recordErrors(a: AppHandle): string[] {
  const errors: string[] = [];
  a.page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  a.page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}

/** main の記録の topViewFailed の行(詳細設計 §76.2.4)。 */
const topViewFailures = (a: AppHandle): string[] => a.processOutput.join('').split('\n').filter((l) => l.includes('topViewFailed'));

/** 見本の占有地図の 2 つのファイルのバイト数の和(地図の置き方の解像度は map.2cm.yaml のもの)。 */
const gridmapBytes = (sample: SampleBundle, folder: string): number =>
  sample.files.get(`${folder}/maps/map.2cm.png`)!.byteLength + sample.files.get(`${folder}/maps/map.2cm.yaml`)!.byteLength;

/** 地図の canvas の、サイト座標 (x, y) の画素の色(bundle-open.spec.ts と同じ写し方。外れたら null)。 */
async function mapColorAt(a: AppHandle, site: readonly [number, number]): Promise<[number, number, number] | null> {
  const canvas = (await a.testId('floor-map-canvas').boundingBox())!;
  const v = (await mapProbe(a)).drawn!.view!;
  const img = decodePng(await a.testId('floor-map-canvas').screenshot());
  const k = canvas.height / v.height;
  const sx = img.width / canvas.width;
  const px = Math.round((canvas.width / 2 + (site[0] - v.cx) * k) * sx);
  const py = Math.round((canvas.height / 2 - (site[1] - v.cy) * k) * sx);
  if (px < 0 || py < 0 || px >= img.width || py >= img.height) return null;
  const at = (py * img.width + px) * 3;
  return [img.rgb[at]!, img.rgb[at + 1]!, img.rgb[at + 2]!];
}

/** 部屋の中(印から離した所)が点群の外より暗い(上面図の墨が部屋の中にある)。shift はデータセット座標 → サイト座標。 */
async function expectRoomInked(a: AppHandle, caseId: string, shift: readonly [number, number] = [0, 0]): Promise<void> {
  const cIn = await mapColorAt(a, [INSIDE[0] + shift[0], INSIDE[1] + shift[1]]);
  const cOut = await mapColorAt(a, [OUTSIDE[0] + shift[0], OUTSIDE[1] + shift[1]]);
  console.log(`${caseId}: 上面図 中 ${cIn?.join(',')} 外 ${cOut?.join(',')}`);
  expect(cIn, '部屋の中が地図の canvas の中に無い').not.toBeNull();
  expect(cOut, '点群の外が地図の canvas の中に無い').not.toBeNull();
  expect(brightness(cIn!), '部屋の中が点群の外より暗くない').toBeLessThan(brightness(cOut!) - 60);
}

/** 地図のペインにグリッドマップ(占有地図か上面図)が 1 つ描かれるまで待つ。 */
async function waitMapDrawn(a: AppHandle, message: string): Promise<FloorMapProbe> {
  await expect.poll(async () => (await mapProbe(a)).drawn?.maps ?? 0, { message, timeout: WAIT_MS }).toBe(1);
  return mapProbe(a);
}

/** content を書いて起こし、「bundle を開く」で開いて落ち着くまで待つ。 */
async function openContent(caseId: string, content: Buffer, fileName: string): Promise<{ readonly a: AppHandle; readonly path: string; readonly errors: string[] }> {
  const opened = await launchWithBundle({ caseId, content, fileName });
  app = opened.app;
  const errors = recordErrors(opened.app);
  await opened.app.setLanguage('ja');
  await pressBundleOpen(opened.app);
  await waitBundleOpened(opened.app);
  return { a: opened.app, path: opened.path, errors };
}

/** 入口の行を消して bundle を閉じる(bundle-open.spec.ts の FT-5041 と同じ)。 */
async function removeBundle(a: AppHandle): Promise<void> {
  await a.openLeftSection('site');
  await bundleRow(a).getByTestId('instance-menu').click();
  await a.testId('instance-remove').click();
  await a.testId('dialog-remove').click();
  await expect(bundleRow(a)).toHaveCount(0);
}

test('FT-5084 占有地図の無い NVD を開くと、地図のペインに上面図が 1 つとパノラマの印 3 つが描かれ、部屋の中が点群の外より暗い', async () => {
  test.setTimeout(6 * 60_000);
  const { a, errors } = await openContent('FT-5084', (await makeSampleNvd()).bytes, NVD_FILE);
  await expect(a.testId('floor-map')).toBeVisible();
  const m = await waitMapDrawn(a, '上面図が描かれない');
  await expect.poll(async () => (await mapProbe(a)).drawn?.panos.length ?? 0, { message: 'パノラマの印が描かれない', timeout: WAIT_MS }).toBe(MAP_PANOS.length);
  console.log(`FT-5084: 地図 ${JSON.stringify({ state: m.state, reason: m.reason, floors: m.floors, floor: m.floor, maps: m.drawn!.maps, tiles: m.drawn!.tiles, view: m.drawn!.view })}`);
  expect(m.state).toBe('ready');
  expect(m.reason).toBeNull();
  expect(m.drawn!.maps).toBe(1);
  expect(m.drawn!.tiles).toBe(0);
  await expectRoomInked(a, 'FT-5084');
  const stats = await viewerStats(a);
  console.log(`FT-5084: viewerStats.map ${JSON.stringify(stats.map)}`);
  expect(stats.map.bytes).toBeGreaterThan(0);
  await a.shot('top-view');
  expect(errors, 'コンソールの error の行').toEqual([]);
  expect(topViewFailures(a), 'main の記録の topViewFailed').toEqual([]);
});

test('FT-5085 占有地図のある NVD では、地図は今のまま占有地図(地図のバイト数が見本の map.2cm.png と map.2cm.yaml の和)で、上面図と同時に出ない', async () => {
  test.setTimeout(6 * 60_000);
  const sample = await makeSampleNvd({ gridmap: true });
  const { a, errors } = await openContent('FT-5085', sample.bytes, NVD_FILE);
  await waitMapDrawn(a, '占有地図が描かれない');
  await expect.poll(async () => (await mapProbe(a)).drawn?.panos.length ?? 0, { message: 'パノラマの印が描かれない', timeout: WAIT_MS }).toBe(MAP_PANOS.length);
  // 上面図が後から重なって出ないこと(作る条件が偽なので作らない)を、しばらく置いてから見る。
  await sleep(3000);
  const m = await mapProbe(a);
  const stats = await viewerStats(a);
  const want = gridmapBytes(sample, SAMPLE_NVD_FOLDER);
  console.log(`FT-5085: 地図 ${JSON.stringify({ reason: m.reason, maps: m.drawn!.maps, tiles: m.drawn!.tiles })}、viewerStats.map ${JSON.stringify(stats.map)}、見本の占有地図 ${want} バイト`);
  expect(m.reason).toBeNull();
  expect(m.drawn!.maps).toBe(1);
  expect(stats.map.bytes).toBe(want);
  await a.shot('gridmap');
  expect(errors, 'コンソールの error の行').toEqual([]);
});

test('FT-5086 占有地図を外した bundle では、カラーの地図のある 1F に上面図が描かれず、カラーの地図も外すと上面図が描かれる', async () => {
  test.setTimeout(8 * 60_000);
  const gridmap = [`${SAMPLE_DATASET_FOLDER}/maps/map.2cm.png`, `${SAMPLE_DATASET_FOLDER}/maps/map.2cm.yaml`];
  const { a, path, errors } = await openContent('FT-5086', (await makeSampleBundle({ omit: gridmap })).bytes, 'sample-office.bundle');
  await expect(a.testId('floor-map')).toBeVisible();
  await expect.poll(async () => { const d = (await mapProbe(a)).drawn; return d !== null && d.tiles > 0 && d.pending === 0; }, { message: 'カラーの地図のタイルが出そろわない', timeout: WAIT_MS }).toBe(true);
  // 上面図は解凍の後にできるので、出来上がるだけの間を置いてもカラーの地図だけのまま。
  await sleep(8000);
  let m = await mapProbe(a);
  console.log(`FT-5086: カラーの地図のある 1F ${JSON.stringify({ reason: m.reason, floor: m.floor, maps: m.drawn!.maps, tiles: m.drawn!.tiles })}`);
  expect(m.reason).toBeNull();
  expect(m.drawn!.maps).toBe(0);
  expect(m.drawn!.tiles).toBeGreaterThan(0);
  await a.shot('tiled-only');

  // カラーの地図の info.xml と .nvr も外した bundle に替えて開き直す(FT-5037 と同じ手順)。
  const sample = await makeSampleBundle();
  const tiled = [...sample.files.keys()].filter((n) => /\/maps\/building_[^/]+\//.test(n));
  expect(tiled.length).toBe(2);
  await a.close();
  writeFileSync(path, (await makeSampleBundle({ omit: [...gridmap, ...tiled] })).bytes);
  await a.launch();
  const errors2 = recordErrors(a);
  await a.openLeftSection('site');
  await bundleRow(a).getByTestId('instance-open').click();
  await waitBundleOpened(a);
  m = await waitMapDrawn(a, '上面図が描かれない');
  console.log(`FT-5086: カラーの地図も無い ${JSON.stringify({ reason: m.reason, floor: m.floor, maps: m.drawn!.maps, tiles: m.drawn!.tiles })}`);
  expect(m.reason).toBeNull();
  expect(m.drawn!.tiles).toBe(0);
  await expectRoomInked(a, 'FT-5086', [MAP_SHIFT[0], MAP_SHIFT[1]]);
  await a.shot('top-view');
  expect([...errors, ...errors2], 'コンソールの error の行').toEqual([]);
  expect(topViewFailures(a), 'main の記録の topViewFailed').toEqual([]);
});

test('FT-5087 地図を待っている間に bundle を閉じ、別の見本を開くと、例外なく次の地図が出て、前の上面図が混じらない', async () => {
  test.setTimeout(6 * 60_000);
  const opened = await launchWithBundle({ caseId: 'FT-5087', content: (await makeSampleNvd()).bytes, fileName: NVD_FILE });
  const a = opened.app;
  app = a;
  const errors = recordErrors(a);
  await a.setLanguage('ja');
  // 開いた直後(上面図は解凍の後にできるので、まだ地図を待っている)に閉じる。
  await pressBundleOpen(a);
  await expect(bundleRow(a)).toHaveAttribute('data-state', 'open', { timeout: WAIT_MS });
  const waiting = await mapProbe(a);
  console.log(`FT-5087: 閉じる前の地図 ${JSON.stringify({ state: waiting.state, reason: waiting.reason, maps: waiting.drawn?.maps ?? null })}`);
  await removeBundle(a);
  await sleep(3000);
  const before = await viewerStats(a);

  // 別の見本(占有地図のある NVD)を同じパスに書いて開く。次の地図は見本の占有地図だけ。
  const next = await makeSampleNvd({ gridmap: true });
  writeFileSync(opened.path, next.bytes);
  await pressBundleOpen(a);
  await waitBundleOpened(a);
  const m = await waitMapDrawn(a, '次の地図が描かれない');
  await sleep(3000);
  const after = await viewerStats(a);
  const want = gridmapBytes(next, SAMPLE_NVD_FOLDER);
  console.log(`FT-5087: 次の地図 ${JSON.stringify({ reason: m.reason, maps: m.drawn!.maps })}、地図のバイト数の差 ${after.map.bytes - before.map.bytes}(見本の占有地図 ${want})`);
  expect(m.reason).toBeNull();
  expect((await mapProbe(a)).drawn!.maps).toBe(1);
  expect(after.map.bytes - before.map.bytes, '開き直した後の地図のバイト数が占有地図のものでない').toBe(want);
  await a.shot('next-map');
  expect(errors, 'コンソールの error の行').toEqual([]);
  expect(topViewFailures(a), 'main の記録の topViewFailed(打ち切りの誤り)').toEqual([]);
});
