// 手元の bundle を開く(機能設計 §72、詳細設計 §72)。見本の bundle(e2e/fake-ivion/sample-bundle.ts。偽 IVION の地図棟と同じ部屋)を
// 「bundle を開く」で選び、画面・main・読み取りプロセスがつながって、点群・パノラマ・フロアマップ・階が IVION の地図棟と同じに出ること、
// 計測の記録が serial で引かれて残ること、使えない機能が押せないこと、読めないファイルで落ちないこと、通信に出ないことを見る(FT-5035〜FT-5043)。
// 期待の値と画素の確かめ方は pano-map.spec.ts(偽 IVION の地図棟)と同じ。
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { FloorMapProbe, PanoViewProbe } from '../src/shared/test-probe.ts';
import { writeFakeInstall } from './fake-inference/install.ts';
import { MAP_PANOS, MAP_SHIFT, MAP_TILE_FLOOR, ROOM, mapPanoSite, shade } from './fake-ivion/pano-map-site.ts';
import { SAMPLE_NAME, makeSampleBundle } from './fake-ivion/sample-bundle.ts';
import { FakeIvion } from './fake-ivion/server.ts';
import { APP_ROOT, type AppHandle, type LaunchOptions, REPO_ROOT, WAIT_MS } from './support/app.ts';
import { type BundleApp, bundleRow, launchWithBundle, measureItems, placeDistance, pressBundleOpen, sampleRecordKey, waitBundleOpened } from './support/bundle.ts';
import { decodePng } from './support/pixels.ts';

let app: AppHandle | null = null;
let fake: FakeIvion | null = null;
/** ケースの作業フォルダの外に作ったもの(後片付けで消す)。 */
const extraDirs: string[] = [];

test.afterEach(async ({}, info) => {
  if (info.status !== info.expectedStatus) {
    for (const l of app?.consoleLines.filter((x) => /error/i.test(x)).slice(0, 20) ?? []) console.log(`console: ${l.slice(0, 400)}`);
    for (const l of (app?.processOutput.join('') ?? '').split('\n').filter((x) => /error|exception/i.test(x) && !/dbus/.test(x)).slice(0, 20)) console.log(`main: ${l.slice(0, 400)}`);
  }
  await app?.cleanup();
  app = null;
  await fake?.stop();
  fake = null;
  for (const d of extraDirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** bundle のデータセットの ID(位置 + 1)と画像の ID(データセットの ID × 1,000,000 + パノラマの番号。詳細設計 §72.5.2)。 */
const BUNDLE_DATASET_ID = 1;
const imageIdOf = (number: number): number => BUNDLE_DATASET_ID * 1_000_000 + number;

type Probe = { panoView(): PanoViewProbe | null; floorMap(): FloorMapProbe | null };
const panoProbe = (a: AppHandle): Promise<PanoViewProbe> => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.panoView()!);
const mapProbe = (a: AppHandle): Promise<FloorMapProbe> => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.floorMap()!);

const colorDistance = (a: readonly number[], b: readonly number[]): number => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);

/** 3D 表示の中央の画素の色(canvas の中央 5 × 5 の平均。pano-map.spec.ts と同じ)。 */
async function centerColor(a: AppHandle): Promise<[number, number, number]> {
  const img = decodePng(await a.testId('view-canvas').screenshot());
  const cx = Math.floor(img.width / 2);
  const cy = Math.floor(img.height / 2);
  const sum = [0, 0, 0];
  for (let y = cy - 2; y <= cy + 2; y++) for (let x = cx - 2; x <= cx + 2; x++) for (let k = 0; k < 3; k++) sum[k]! += img.rgb[(y * img.width + x) * 3 + k]!;
  return [sum[0]! / 25, sum[1]! / 25, sum[2]! / 25];
}

/** 撮影位置(データセット座標)から yaw・pitch の向きに見える部屋の色(pano-map.spec.ts と同じ)。 */
function expectedColor(number: number, yaw: number, pitch: number): readonly number[] {
  const camera = MAP_PANOS.find((p) => p.number === number)!.camera;
  const r = Math.PI / 180;
  return shade(camera, [Math.cos(pitch * r) * Math.cos(yaw * r), Math.cos(pitch * r) * Math.sin(yaw * r), Math.sin(pitch * r)]);
}

async function drag(a: AppHandle, dx: number, dy: number): Promise<void> {
  const box = (await a.testId('view-canvas').boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await a.page.mouse.move(x, y);
  await a.page.mouse.down();
  for (let i = 1; i <= 10; i++) await a.page.mouse.move(x + (dx * i) / 10, y + (dy * i) / 10);
  await a.page.mouse.up();
}

/** パノラマの表示で look を yaw・pitch へ近づける(pano-map.spec.ts と同じ)。 */
async function turnTo(a: AppHandle, yaw: number, pitch: number): Promise<void> {
  const box = (await a.testId('view-canvas').boundingBox())!;
  const look = (await panoProbe(a)).look!;
  const k = look.fov / box.height;
  const dyaw = ((yaw - look.yaw + 540) % 360) - 180;
  await drag(a, dyaw / k, (pitch - look.pitch) / k);
}

/** 地図の canvas の、サイト座標 (x, y) の画素の色(地図の口の view で画面へ写す。floor-map-tiles.ts の向きの 0 のとき)。 */
async function mapColorAt(a: AppHandle, site: readonly [number, number]): Promise<[number, number, number]> {
  const canvas = (await a.testId('floor-map-canvas').boundingBox())!;
  const v = (await mapProbe(a)).drawn!.view!;
  const img = decodePng(await a.testId('floor-map-canvas').screenshot());
  const k = canvas.height / v.height;
  const sx = img.width / canvas.width;
  const px = Math.round((canvas.width / 2 + (site[0] - v.cx) * k) * sx);
  const py = Math.round((canvas.height / 2 - (site[1] - v.cy) * k) * sx);
  const at = (py * img.width + px) * 3;
  return [img.rgb[at]!, img.rgb[at + 1]!, img.rgb[at + 2]!];
}

/** 見本の bundle を選んで開き、落ち着くまで待つ。 */
async function openSample(caseId: string, extra: Omit<LaunchOptions, 'caseId'> = {}): Promise<BundleApp> {
  const opened = await launchWithBundle({ caseId, ...extra });
  app = opened.app;
  await opened.app.setLanguage('ja');
  await pressBundleOpen(opened.app);
  await waitBundleOpened(opened.app);
  return opened;
}

test('FT-5035 「bundle を開く」で見本の bundle を選ぶと、サイトの選択を経ずにデータセットの一覧が 1 件出て、点群が描かれる', async () => {
  test.setTimeout(5 * 60_000);
  const { app: a } = await openSample('FT-5035');
  // サイトの一覧の節は出さず、bundle の状態の場所になる(詳細設計 §72.7.2)。行は名前とパス。
  await expect(a.testId('site-list')).toHaveCount(0);
  await expect(bundleRow(a)).toContainText('sample-office');
  await expect(bundleRow(a).getByTestId('bundle-path')).toContainText('sample-office.bundle');
  await expect(a.testId('bundle-open-error')).toHaveCount(0);
  await a.openLeftSection('dataset');
  const rows = a.page.locator('[data-testid=dataset-list] [data-testid=dataset-row]');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('map-room');
  await expect(rows.first().getByTestId('dataset-toggle')).toBeChecked();
  // 解凍が済んで「解凍中」が消え、点群が描かれる。
  await expect(a.testId('dataset-extracting')).toHaveCount(0);
  const drawn = await a.drawnPoints();
  console.log(`FT-5035: 描いた点 ${drawn}`);
  expect(drawn).toBeGreaterThan(0);
  await a.shot('opened');
});

test('FT-5036 パノラマの印が 3 つ出て、印を押すと撮影位置へ動き、パノラマに入ると中央の画素が壁の色', async () => {
  test.setTimeout(6 * 60_000);
  const { app: a } = await openSample('FT-5036');
  await expect.poll(async () => (await panoProbe(a)).panos, { message: 'パノラマの一覧が届かない' }).toBe(MAP_PANOS.length);
  const before = await panoProbe(a);
  expect(before.kind).toBe('cloud');
  expect(before.markers.map((m) => m.imageId).sort()).toEqual(MAP_PANOS.map((p) => imageIdOf(p.number)).sort());

  // 印 2 をクリックすると、点群の表示のまま撮影位置へ動く(位置は偽 IVION の地図棟と同じサイト座標)。
  const box = (await a.testId('view-canvas').boundingBox())!;
  const m2 = before.markers.find((m) => m.imageId === imageIdOf(2))!;
  await a.page.mouse.click(box.x + m2.x, box.y + m2.y);
  await expect.poll(async () => {
    const pos = (await panoProbe(a)).position!;
    return Math.hypot(pos[0]! - mapPanoSite(2)[0], pos[1]! - mapPanoSite(2)[1], pos[2]! - mapPanoSite(2)[2]);
  }, { message: '印のクリックで撮影位置へ動かない' }).toBeLessThan(0.01);

  // 上部の切り替えでパノラマ 2 に入り、細かい写真まで出る。
  await a.testId('view-kind-pano').click();
  await expect.poll(async () => (await panoProbe(a)).kind).toBe('pano');
  expect((await panoProbe(a)).currentId).toBe(imageIdOf(2));
  await expect.poll(async () => (await panoProbe(a)).stage, { message: '細かい写真に替わらない' }).toBe('fine');

  // 写真の向き: +x(赤)・+y(青)・下(床)を向くと中央の色がその面の色(bundle の .nvr と向きが偽 IVION と同じに読めている)。
  for (const [yaw, pitch] of [[0, 0], [90, 0], [180, -60]] as const) {
    await turnTo(a, yaw, pitch);
    const p = await panoProbe(a);
    const want = expectedColor(2, p.look!.yaw, p.look!.pitch);
    console.log(`FT-5036: yaw ${p.look!.yaw.toFixed(1)} pitch ${p.look!.pitch.toFixed(1)} 期待 ${want.join(',')} 中央 ${(await centerColor(a)).map((v) => v.toFixed(0)).join(',')}`);
    await expect.poll(async () => colorDistance(await centerColor(a), want), { message: `yaw ${yaw} pitch ${pitch} の中央の色` }).toBeLessThan(40);
  }
  await a.shot('pano');
});

test('FT-5037 フロアマップにカラーの地図が出て部屋の床の色で、カラーの地図を持たない bundle ではグリッドマップが出る', async () => {
  test.setTimeout(6 * 60_000);
  const { app: a, path } = await openSample('FT-5037');
  await expect(a.testId('floor-map')).toBeVisible();
  await expect.poll(async () => { const d = (await mapProbe(a)).drawn; return d !== null && d.tiles > 0 && d.pending === 0; }, { message: 'カラーの地図のタイルが出そろわない' }).toBe(true);
  let m = await mapProbe(a);
  expect(m.reason).toBeNull();
  expect(m.drawn!.maps).toBe(0);
  expect(m.rotation).toBe(0);
  expect(m.drawn!.panos.map((x) => x.imageId).sort()).toEqual(MAP_PANOS.map((p) => imageIdOf(p.number)).sort());
  // 画素: 部屋の中(印から離した (4.5, 6.5))は床の色、部屋の外(−3, 4)は床の色でない。
  const inside: [number, number] = [MAP_SHIFT[0] + 4.5, MAP_SHIFT[1] + 6.5];
  const outside: [number, number] = [MAP_SHIFT[0] - 3, MAP_SHIFT[1] + 4];
  const cIn = await mapColorAt(a, inside);
  const cOut = await mapColorAt(a, outside);
  console.log(`FT-5037: カラーの地図 中 ${cIn.join(',')} 外 ${cOut.join(',')}`);
  expect(colorDistance(cIn, MAP_TILE_FLOOR)).toBeLessThan(40);
  expect(colorDistance(cOut, MAP_TILE_FLOOR)).toBeGreaterThan(60);
  await a.shot('tiled-map');

  // カラーの地図の info.xml と .nvr を除いた bundle に替えて開き直すと、グリッドマップ(部屋の中が白、壁が黒)に戻る。
  // 選んでいる行の instance-open は接続し直さないので、閉じて起こし直してから行を開く。
  const sample = await makeSampleBundle();
  const omit = [...sample.files.keys()].filter((n) => /\/maps\/building_[^/]+\//.test(n));
  expect(omit.length).toBe(2);
  await a.close();
  writeFileSync(path, (await makeSampleBundle({ omit })).bytes);
  await a.launch();
  await a.openLeftSection('site');
  await bundleRow(a).getByTestId('instance-open').click();
  await waitBundleOpened(a);
  await expect.poll(async () => (await mapProbe(a)).drawn?.maps ?? 0, { message: 'グリッドマップが描かれない' }).toBe(1);
  m = await mapProbe(a);
  expect(m.drawn!.tiles).toBe(0);
  const gIn = await mapColorAt(a, inside);
  const gWall = await mapColorAt(a, [MAP_SHIFT[0] + ROOM.x / 2 + 1, MAP_SHIFT[1]]);
  console.log(`FT-5037: グリッドマップ 中 ${gIn.join(',')} 壁 ${gWall.join(',')}`);
  expect(colorDistance(cIn, gIn), 'グリッドマップに替わっても床の色のまま').toBeGreaterThan(30);
  expect(gIn[0]! + gIn[1]! + gIn[2]!, '部屋の中が壁より明るくない').toBeGreaterThan(gWall[0]! + gWall[1]! + gWall[2]! + 60);
  await a.shot('gridmap');
});

test('FT-5038 フロアマップの階の一覧に見本の階 1F が出る', async () => {
  test.setTimeout(5 * 60_000);
  const { app: a } = await openSample('FT-5038');
  await expect.poll(async () => (await mapProbe(a)).floors, { message: '階が届かない' }).toBe(1);
  const m = await mapProbe(a);
  expect(m.floor).toBe(0);
  expect(m.auto).toBe(true);
  const options = await a.testId('floor-map-floor').locator('option').allTextContents();
  console.log(`FT-5038: 階の一覧 ${JSON.stringify(options)}`);
  expect(options).toHaveLength(2);
  expect(options[1]).toContain('1F');
  await a.shot('floors');
});

test('FT-5039 計測を 1 本置いてアプリを閉じ、起こし直して同じ行を選ぶと、bundle が開いて計測が残っている', async () => {
  test.setTimeout(6 * 60_000);
  const { app: a } = await openSample('FT-5039');
  const placed = await placeDistance(a);
  // 記録は serial から作った鍵(bundle- + SHA-256 の先頭 32 字)とサイトの ID 1 で引く(詳細設計 §72.6.1)。
  const file = join(a.userData, 'measurements', sampleRecordKey(), '1.json');
  await expect.poll(() => (existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as { measurements: unknown[] }).measurements.length : 0), { message: '計測が serial の鍵で保存されない' }).toBe(1);

  await a.close();
  await a.launch();
  await a.openLeftSection('site');
  await expect(bundleRow(a)).toHaveCount(1);
  await bundleRow(a).getByTestId('instance-open').click();
  await waitBundleOpened(a);
  await a.openSection('measure');
  await expect(a.testId('measure-row')).toHaveCount(1);
  const restored = await measureItems(a);
  expect(restored.map((i) => i.id)).toEqual([placed.id]);
  expect(restored[0]!.value).toEqual(placed.value);
  await a.shot('restored');
});

test('FT-5040 bundle を開いている間、右の区画 poi と左の節 poi・cache が押せず、ツールチップに理由が出る。右の区画 models・library・aiLabel・plate・mesh・bim は押せる', async () => {
  test.setTimeout(6 * 60_000);
  // プレートとメッシュ化の区画は推論の部品が導入済みのときだけ出るので、偽の推論の部品を導入済みにする(pano-map.spec.ts のプレートと同じ)。
  const workDir = join(REPO_ROOT, 'temp', 'site-vantage-ft', 'FT-5040-inference');
  rmSync(workDir, { recursive: true, force: true });
  extraDirs.push(workDir);
  const install = writeFakeInstall(workDir, { prompts: {}, log: join(workDir, 'fake-inference-requests.log') });
  const { app: a } = await openSample('FT-5040', { extraEnv: install.env });
  const unsupported = / — bundle では使えません$/;
  const right = ['poi'] as const;
  // 推論の部品の状態が分かるまでプレートとメッシュ化のアイコンは出ない。
  await expect.poll(async () => (await a.testId('right-tool-plate').count()) + (await a.testId('right-tool-mesh').count()), { message: 'プレートとメッシュ化のアイコンが出ない', timeout: WAIT_MS }).toBe(2);
  for (const id of right) {
    const b = a.testId(`right-tool-${id}`);
    await expect(b, id).toBeDisabled();
    await expect(b, id).toHaveAttribute('title', unsupported);
  }
  // AI のラベル付け・プレート・メッシュ・BIM・3D モデルは bundle でも使える(詳細設計 §72.10)。
  for (const id of ['models', 'library', 'aiLabel', 'plate', 'mesh', 'bim', 'measure', 'volume', 'hideVolume', 'viewPreset'] as const) {
    await expect(a.testId(`right-tool-${id}`), id).toBeEnabled();
    expect(await a.testId(`right-tool-${id}`).getAttribute('title'), id).not.toMatch(unsupported);
  }
  // 右パネルは押せる区画(計測)に寄る。
  await expect(a.testId('right-section-poi')).toBeHidden();
  for (const id of ['poi', 'cache'] as const) {
    const b = a.testId(`left-tool-${id}`);
    await expect(b, id).toBeDisabled();
    await expect(b, id).toHaveAttribute('title', unsupported);
  }
  for (const id of ['site', 'dataset', 'project'] as const) await expect(a.testId(`left-tool-${id}`), id).toBeEnabled();
  // 計測の座標系の「地理座標」も押せない。
  await a.openSection('measure');
  await expect(a.testId('measure-coords').locator('option[value=geo]')).toBeDisabled();
  await expect(a.testId('measure-coords')).toHaveAttribute('title', unsupported);
  await a.shot('disabled');
});

test('FT-5041 行を消すと一覧から消え、もう一度同じ bundle を開くと計測が残っている', async () => {
  test.setTimeout(6 * 60_000);
  const { app: a } = await openSample('FT-5041');
  const placed = await placeDistance(a);
  const file = join(a.userData, 'measurements', sampleRecordKey(), '1.json');
  await expect.poll(() => existsSync(file)).toBe(true);
  await a.openLeftSection('site');
  await bundleRow(a).getByTestId('instance-menu').click();
  await a.testId('instance-remove').click();
  await expect(a.testId('dialog')).toContainText('bundle のファイルと、計測などの記録は消えません');
  await a.testId('dialog-remove').click();
  await expect(a.testId('dialog')).toHaveCount(0);
  await expect(bundleRow(a)).toHaveCount(0);
  const settings = JSON.parse(readFileSync(join(a.userData, 'settings.json'), 'utf8')) as { bundles?: unknown[] };
  expect(settings.bundles ?? []).toHaveLength(0);
  // 記録のファイルは消えない。
  expect(existsSync(file)).toBe(true);

  await pressBundleOpen(a);
  await waitBundleOpened(a);
  await a.openSection('measure');
  await expect(a.testId('measure-row')).toHaveCount(1);
  expect((await measureItems(a)).map((i) => i.id)).toEqual([placed.id]);
  await a.shot('reopened');
});

test('FT-5042 zip でないファイルを選ぶと、理由が出て、アプリは落ちず、IVION の入口を選べる', async () => {
  test.setTimeout(6 * 60_000);
  fake = await FakeIvion.start();
  const opened = await launchWithBundle({ caseId: 'FT-5042', content: Buffer.from('this is not a zip file\n'), fileName: 'broken.bundle' });
  const a = (app = opened.app);
  await a.setLanguage('ja');
  await pressBundleOpen(a);
  await expect(a.testId('bundle-open-error')).toContainText('bundle として読めません', { timeout: WAIT_MS });
  await expect(a.testId('bundle-retry')).toBeVisible();
  await expect(a.page.locator('[data-testid=dataset-list] [data-testid=dataset-row]')).toHaveCount(0);
  await a.shot('invalid');
  // 主のプロセスとウィンドウは生きている: IVION のインスタンスを足してログインし、サイトの一覧が出る。
  await a.loginWithMandate(fake, fake.F1, 'inst1');
  await expect(a.testId('site-list')).toBeVisible();
  await expect(a.page.locator('[data-testid=instance-row][data-kind=ivion]')).toHaveAttribute('data-state', 'open');
  await expect(bundleRow(a)).toHaveCount(1);
  await a.shot('ivion-selected');
  expect(a.processOutput.join(''), '主のプロセスの例外').not.toMatch(/Uncaught|unhandled/i);
});

test('FT-5043 bundle を開いている間、127.0.0.1 と外への通信が 1 件も出ない', async () => {
  test.setTimeout(8 * 60_000);
  // IVION のインスタンス(127.0.0.1 の偽 IVION)にログインしておき、ループバックへの要求が通る状態で bundle へ切り替える。
  fake = await FakeIvion.start();
  const opened = await launchWithBundle({ caseId: 'FT-5043' });
  const a = (app = opened.app);
  await a.setLanguage('ja');
  await a.loginWithMandate(fake, fake.F1, 'inst1');

  // 記録の口: 偽 IVION の要求の記録、遮断の数(口 H の blocked)、レンダラの要求、main の Node のソケットと fetch(diagnostics_channel)。
  const rendererUrls: string[] = [];
  const rendererAll: string[] = [];
  a.page.on('request', (r) => {
    const u = r.url();
    rendererAll.push(u);
    if (!/^(app|blob|data|devtools):/.test(u)) rendererUrls.push(u);
  });
  await a.app.evaluate(() => {
    const dc = process.getBuiltinModule('node:diagnostics_channel') as typeof import('node:diagnostics_channel');
    const seen: string[] = [];
    (globalThis as unknown as { __bundleNet: string[] }).__bundleNet = seen;
    dc.subscribe('net.client.socket', () => seen.push('net.client.socket'));
    dc.subscribe('undici:request:create', () => seen.push('undici:request:create'));
    dc.subscribe('http.client.request.start', () => seen.push('http.client.request.start'));
  });
  // 口が数えることを先に確かめる(何も数えない口で 0 件を見ても意味が無い): main から偽 IVION のポートへソケットを 1 本つなぎ、
  // main の通信専用のセッションで登録の無い先へ 1 件要求し(遮断に数える)、レンダラから自分の画面のファイルを 1 件読む(要求の記録に出る)。
  // レンダラから外への要求は CSP が要求の前に断つので、遮断の数には出ない(画面の守りは CSP と遮断の 2 段)。
  expect(fake.records.length, '偽 IVION の記録(ログインの要求)').toBeGreaterThan(0);
  await a.app.evaluate(async (_e, port) => {
    const net = process.getBuiltinModule('node:net') as typeof import('node:net');
    await new Promise<void>((resolve) => {
      const socket = net.connect(port, '127.0.0.1', () => socket.end());
      socket.on('close', () => resolve());
      socket.on('error', () => resolve());
    });
  }, fake.port);
  expect(await a.app.evaluate(() => (globalThis as unknown as { __bundleNet: string[] }).__bundleNet.length), 'main のソケットが記録されない').toBeGreaterThan(0);
  const blockedProbe = await a.blocked();
  await a.app.evaluate(({ session }) => session.fromPartition('ivion').fetch('https://example.invalid/').then(() => undefined, () => undefined));
  await expect.poll(() => a.blocked(), { message: '登録の無い先への要求が遮断に数えられない' }).toBe(blockedProbe + 1);
  await a.page.evaluate(() => fetch(location.href).then(() => undefined, () => undefined));
  await expect.poll(() => rendererAll.length, { message: 'レンダラの要求が記録されない' }).toBeGreaterThan(0);

  // 記録を始める。
  rendererUrls.length = 0;
  rendererAll.length = 0;
  await a.app.evaluate(() => void ((globalThis as unknown as { __bundleNet: string[] }).__bundleNet.length = 0));
  const fakeBefore = fake.records.length;
  const blockedBefore = await a.blocked();

  await pressBundleOpen(a);
  await waitBundleOpened(a);
  // 点群・パノラマ・地図を全部読ませる: パノラマに入って細かい写真まで、地図のタイルが出そろうまで。
  await expect.poll(async () => (await panoProbe(a)).panos).toBe(MAP_PANOS.length);
  await expect.poll(async () => { const d = (await mapProbe(a)).drawn; return d !== null && d.tiles > 0 && d.pending === 0; }).toBe(true);
  const box = (await a.testId('view-canvas').boundingBox())!;
  const m1 = (await panoProbe(a)).markers.find((m) => m.imageId === imageIdOf(1))!;
  await a.page.mouse.click(box.x + m1.x, box.y + m1.y);
  await a.testId('view-kind-pano').click();
  await expect.poll(async () => (await panoProbe(a)).stage).toBe('fine');
  await a.testId('view-kind-cloud').click();
  await a.waitSettled();
  await a.page.waitForTimeout(3_000);

  const mainNet = await a.app.evaluate(() => (globalThis as unknown as { __bundleNet: string[] }).__bundleNet);
  const fakeDuring = fake.records.slice(fakeBefore).map((r) => `${r.method} ${r.path}`);
  const blockedDuring = (await a.blocked()) - blockedBefore;
  console.log(`FT-5043: 偽 IVION ${fakeDuring.length} 件、遮断 ${blockedDuring} 件、レンダラ ${rendererUrls.length} 件、main ${mainNet.length} 件`);
  expect(fakeDuring, '127.0.0.1(偽 IVION)への要求').toEqual([]);
  expect(blockedDuring, '遮断した要求の数').toBe(0);
  expect(rendererUrls, 'レンダラの app: 以外の要求').toEqual([]);
  expect(mainNet, 'main の Node の通信').toEqual([]);

  // 読み取りプロセスの束(dist/main/bundle-reader.mjs)は通信の口を読み込まない(子のプロセスの通信は main から見えないので、束の中身で見る)。
  const reader = readFileSync(join(APP_ROOT, 'dist', 'main', 'bundle-reader.mjs'), 'utf8');
  const modules = [...reader.matchAll(/(?:from\s*|import\(\s*|require\(\s*)["']([^"']+)["']/g)].map((x) => x[1]!);
  console.log(`FT-5043: 読み取りプロセスの束が読むモジュール ${JSON.stringify([...new Set(modules)].sort())}`);
  expect(modules.filter((x) => /^(node:)?(http|https|http2|net|tls|dgram|dns)$/.test(x)), '通信のモジュール').toEqual([]);
  expect(reader).not.toMatch(/\bfetch\(|\bWebSocket\b|\bXMLHttpRequest\b/);
  // bundle を閉じる(IVION へ戻す)まで、bundle の名前は IVION へ送られていない。
  expect(fake.records.some((r) => r.url.includes(encodeURIComponent(SAMPLE_NAME)) || r.url.includes('sample-office'))).toBe(false);
});
