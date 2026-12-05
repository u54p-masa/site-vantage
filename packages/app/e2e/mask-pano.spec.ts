// パノラマの 2D マスク(機能設計 §73.12〜、詳細設計 §73.18〜§73.25、統合の手順 4 の設計 §5.11)。見本の bundle(makeSampleBundle({ panoLevels: 'doubling' }))
// を「bundle を開く」で開き、パノラマの表示で区画「マスク」の「追加 ▾」→「パノラマに描く」から矩形・多角形を置いて保存し、開き直し・行のダブルクリック・
// 書き出しのレポート・置いている途中のパノラマの移り・スペースクリアとの排他・点群の表示で押せないことを見る(FT-5065〜FT-5071)。
// 統合の残りの直しで、隅のドラッグ(整える操作)・置いた後の away と「そのパノラマへ戻る」・計測の道具でセッションが閉じることを足した(FT-5150)。
// 写真の上の位置は、レンダラの口 maskPanoScreen(今のパノラマの緯度・経度 → 描く面の px。§73.25)で読む。画素の色の推測はしない。
// 置いている間のクリックは印の上でもマスクの点になる(§73.23.2)ので、パノラマを移るのは口 panoOpen(PanoViewService.open)で行う。
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { SAMPLE_DATASET_FOLDER } from './fake-ivion/sample-bundle.ts';
import { AppHandle, WAIT_MS } from './support/app.ts';
import { bundleRow, waitBundleOpened } from './support/bundle.ts';
import { op, session, tooltip } from './support/hide-volume.ts';
import {
  type MaskBundleApp,
  type MaskBundleOptions,
  clickView,
  enterPano,
  launchMaskBundle,
  maskPano,
  maskPanoRows,
  openMaskSection,
  openPanoById,
  panoMode,
  panoScreen,
  panoView,
  pickAddMenu,
  readMaskJson,
  runExport,
  savePanoMask,
  startPanoMask,
  turnTo,
} from './support/mask.ts';

let app: AppHandle | null = null;

test.afterEach(async ({}, info) => {
  if (info.status !== info.expectedStatus) {
    for (const l of app?.consoleLines.filter((x) => /error/i.test(x)).slice(0, 20) ?? []) console.log(`console: ${l.slice(0, 400)}`);
    for (const l of (app?.processOutput.join('') ?? '').split('\n').filter((x) => /error|exception/i.test(x) && !/dbus/.test(x)).slice(0, 20)) console.log(`main: ${l.slice(0, 400)}`);
  }
  await app?.cleanup();
  app = null;
});

/** 見本('doubling')を開いて区画「マスク」を出す。 */
async function openWithMask(caseId: string, o: MaskBundleOptions = {}): Promise<MaskBundleApp> {
  const opened = await launchMaskBundle(caseId, { panoLevels: 'doubling', ...o });
  app = opened.app;
  await openMaskSection(opened.app);
  return opened;
}

/** パノラマの表示に入り、水平の向き(yaw 0・pitch 0)を見る(極から遠い所に描く)。 */
async function enterLevel(a: AppHandle): Promise<number> {
  await enterPano(a);
  await turnTo(a, 0, 0);
  await expect.poll(async () => (await panoView(a)).loading, { timeout: WAIT_MS }).toBe(false);
  return (await panoView(a)).currentId!;
}

type Rect = { readonly type: 'rect'; readonly latMin: number; readonly latMax: number; readonly lonMin: number; readonly lonMax: number };
type Polygon = { readonly type: 'polygon'; readonly points: readonly (readonly [number, number])[] };
interface FileMask2d {
  readonly id: string;
  readonly name?: string;
  readonly target: { readonly dataset: string; readonly index: number };
  readonly shape: Rect | Polygon;
  readonly panorama: { readonly method: string };
}
const masks2dOf = async (path: string): Promise<readonly FileMask2d[]> => ((await readMaskJson(path)) as { masks2d: FileMask2d[] }).masks2d;

/** 描く面の px の 2 点の距離。 */
const dist = (p: readonly [number, number] | null, q: { readonly x: number; readonly y: number }): number => (p === null ? Infinity : Math.hypot(p[0] - q.x, p[1] - q.y));

/** 矩形の 4 隅の画面の位置のうち、q に最も近いものまでの距離。 */
async function nearestCorner(a: AppHandle, r: Rect, q: { readonly x: number; readonly y: number }): Promise<number> {
  const corners = [[r.latMin, r.lonMin], [r.latMin, r.lonMax], [r.latMax, r.lonMin], [r.latMax, r.lonMax]] as const;
  let best = Infinity;
  for (const [lat, lon] of corners) best = Math.min(best, dist(await panoScreen(a, lat, lon), q));
  return best;
}

/** 矩形を 2 回のクリックで置く(中央の左上 → 右下)。押した 2 点を返す。 */
async function placeRect(a: AppHandle): Promise<readonly [{ readonly x: number; readonly y: number }, { readonly x: number; readonly y: number }]> {
  await startPanoMask(a, 'rect');
  const p1 = await clickView(a, -90, -60);
  await expect.poll(async () => (await maskPano(a)).session?.points ?? null, { message: '1 つ目の隅が置かれない', timeout: 10_000 }).toBe(1);
  const p2 = await clickView(a, 70, 50);
  await expect.poll(async () => (await maskPano(a)).session?.shape ?? null, { message: '2 回目のクリックで矩形が置かれない', timeout: 10_000 }).toMatchObject({ type: 'rect' });
  return [p1, p2] as const;
}

test('FT-5065 パノラマの表示で「追加 ▾」→「パノラマに描く(矩形)」→ 2 回クリックで矩形が置かれ、名前を替えて保存すると「パノラマのマスク」の行が出て、隣の .mask.json の masks2d に載る。アプリを開き直しても行が残る', async () => {
  test.setTimeout(8 * 60_000);
  const { app: a, path } = await openWithMask('FT-5065');
  const imageId = await enterLevel(a);
  const [p1, p2] = await placeRect(a);
  // 置いた隅は押した位置(画面の px)に写る。
  const placed = (await maskPano(a)).session!;
  expect(placed).toMatchObject({ kind: 'create', tool: 'rect', imageId, mode: 'shape', notice: null, away: false, saveBlock: null });
  const shape = placed.shape as Rect;
  expect(await nearestCorner(a, shape, p1), '1 つ目の隅が押した位置に写らない').toBeLessThan(3);
  expect(await nearestCorner(a, shape, p2), '2 つ目の隅が押した位置に写らない').toBeLessThan(3);
  await expect(op(a, 'mask-pano-name-input')).toHaveCount(0);
  await a.shot('placed');
  // 属性編集で名前を替える(既定の名前は「パノラマのマスク 1」)。
  await panoMode(a, 'attributes');
  await expect(op(a, 'mask-pano-name-input')).toHaveValue('パノラマのマスク 1');
  await op(a, 'mask-pano-name-input').fill('窓の矩形');
  await savePanoMask(a);
  await expect(a.testId('mask-pano-heading')).toHaveText('パノラマのマスク');
  const rows = await maskPanoRows(a);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ name: '窓の矩形', summary: 'ぼかす 1.0°' });
  expect(rows[0]!.place).toMatch(/ #\d+$/);
  // ファイル: masks2d に 1 件(名前・描いたパノラマ・形・処理)。区画(3D)は 0 件のまま。
  const file = (await readMaskJson(path)) as { volumes: unknown[]; masks2d: FileMask2d[] };
  expect(file.volumes).toHaveLength(0);
  expect(file.masks2d).toHaveLength(1);
  const saved = file.masks2d[0]!;
  expect(saved).toMatchObject({ id: rows[0]!.id, name: '窓の矩形', target: { dataset: SAMPLE_DATASET_FOLDER }, panorama: { method: 'gaussian' } });
  expect(saved.shape).toEqual(shape);
  expect((await maskPano(a)).masks).toEqual([{ id: rows[0]!.id, name: '窓の矩形', imageId, shape }]);
  await a.shot('saved');

  // 開き直しても行が残り、描いたパノラマ・形も同じ。
  await a.close();
  await a.launch();
  await a.openLeftSection('site');
  await bundleRow(a).getByTestId('instance-open').click();
  await waitBundleOpened(a);
  await openMaskSection(a);
  expect(await maskPanoRows(a)).toEqual(rows);
  expect((await maskPano(a)).masks).toEqual([{ id: rows[0]!.id, name: '窓の矩形', imageId, shape }]);
  expect(await masks2dOf(path)).toEqual(file.masks2d);
  await a.shot('reopened');
});

test('FT-5066 「パノラマに描く(多角形)」で 4 点を置いて Enter で閉じ、保存すると、masks2d に 4 頂点の多角形が載る。各頂点は押した位置に写る', async () => {
  test.setTimeout(8 * 60_000);
  const { app: a, path } = await openWithMask('FT-5066');
  const imageId = await enterLevel(a);
  await startPanoMask(a, 'polygon');
  const clicks = [];
  for (const [dx, dy] of [[-80, -60], [80, -60], [90, 60], [-70, 60]] as const) {
    clicks.push(await clickView(a, dx, dy));
    await expect.poll(async () => (await maskPano(a)).session?.points ?? null, { timeout: 10_000 }).toBe(clicks.length);
  }
  // 4 点では置き終えない(閉じるのは Enter・ダブルクリック・最初の点)。
  expect((await maskPano(a)).session!.shape).toBeNull();
  await a.shot('placing');
  await a.page.keyboard.press('Enter');
  await expect.poll(async () => (await maskPano(a)).session?.shape ?? null, { message: 'Enter で多角形が閉じない', timeout: 10_000 }).toMatchObject({ type: 'polygon' });
  const shape = (await maskPano(a)).session!.shape as Polygon;
  expect(shape.points).toHaveLength(4);
  for (let i = 0; i < 4; i++) expect(dist(await panoScreen(a, shape.points[i]![0], shape.points[i]![1]), clicks[i]!), `頂点 ${i} が押した位置に写らない`).toBeLessThan(3);
  await a.shot('closed');
  await savePanoMask(a);
  const rows = await maskPanoRows(a);
  expect(rows).toHaveLength(1);
  expect(rows[0]!.name).toBe('パノラマのマスク 1');
  const masks = await masks2dOf(path);
  expect(masks).toHaveLength(1);
  expect(masks[0]).toMatchObject({ id: rows[0]!.id, name: 'パノラマのマスク 1', target: { dataset: SAMPLE_DATASET_FOLDER }, shape: { type: 'polygon' } });
  expect(masks[0]!.shape).toEqual(shape);
  expect((await maskPano(a)).masks[0]!.imageId).toBe(imageId);
});

test('FT-5067 別のパノラマにいるとき、パノラマのマスクの行をダブルクリックすると、描いたパノラマへ移って形の中心を向く。視野角は替わらない', async () => {
  test.setTimeout(8 * 60_000);
  const { app: a } = await openWithMask('FT-5067');
  const imageId = await enterLevel(a);
  await placeRect(a);
  await savePanoMask(a);
  const shape = (await maskPano(a)).masks[0]!.shape as Rect;
  // 別のパノラマへ移り、形と違う向きを見る。
  const other = (await maskPano(a)).panos.find((n) => n !== imageId)!;
  await openPanoById(a, other);
  await turnTo(a, 150, 20);
  const before = (await panoView(a)).look!;
  await a.shot('other');
  await a.testId('mask-pano-row').first().getByTestId('mask-pano-name').dblclick();
  await expect.poll(async () => { const p = await panoView(a); return p.kind === 'pano' && !p.loading ? p.currentId : null; }, { message: '描いたパノラマへ移らない', timeout: WAIT_MS }).toBe(imageId);
  // 形の中心(緯度・経度の中点)が画面の中央に写る。視野角は移る前のまま。
  const box = (await a.testId('view-canvas').boundingBox())!;
  const centerLon = shape.lonMin <= shape.lonMax ? (shape.lonMin + shape.lonMax) / 2 : (((shape.lonMin + shape.lonMax + 360) / 2 + 180) % 360) - 180;
  await expect.poll(async () => dist(await panoScreen(a, (shape.latMin + shape.latMax) / 2, centerLon), { x: box.width / 2, y: box.height / 2 }), { message: '形の中心を向かない', timeout: 15_000 }).toBeLessThan(4);
  expect((await panoView(a)).look!.fov).toBeCloseTo(before.fov, 1);
  // 輪郭は出ている行の目のまま(セッションは始めない)。
  expect((await maskPano(a)).session).toBeNull();
  await a.shot('back');
});

test('FT-5068 パノラマのマスクを 2 つ(矩形と多角形)置いて書き出すと、レポートの masks2d に 2 件が載り、どちらも panoramas が 1', async () => {
  test.setTimeout(8 * 60_000);
  const { app: a, output } = await openWithMask('FT-5068');
  await enterLevel(a);
  await placeRect(a);
  await savePanoMask(a);
  await startPanoMask(a, 'polygon');
  for (const [dx, dy] of [[-60, 70], [60, 70], [0, 130]] as const) await clickView(a, dx, dy);
  await a.page.keyboard.press('Enter');
  await expect.poll(async () => (await maskPano(a)).session?.shape ?? null, { timeout: 10_000 }).toMatchObject({ type: 'polygon' });
  await savePanoMask(a);
  const rows = await maskPanoRows(a);
  expect(rows.map((r) => r.name)).toEqual(['パノラマのマスク 1', 'パノラマのマスク 2']);
  await runExport(a, output);
  await expect(a.testId('mask-export-result')).toHaveAttribute('data-kind', 'done');
  await a.shot('exported');
  const report = JSON.parse(readFileSync(output.replace(/\.bundle$/, '.report.json'), 'utf8')) as { volumes: unknown[]; masks2d: { id: string; name?: string; panoramas: number }[] };
  console.log(`[FT-5068] ${JSON.stringify(report.masks2d)}`);
  expect(report.volumes).toHaveLength(0);
  expect(report.masks2d.map((m) => m.id)).toEqual(rows.map((r) => r.id));
  expect(report.masks2d.map((m) => m.panoramas)).toEqual([1, 1]);
});

test('FT-5069 置いている途中に別のパノラマへ移ると、置いた点が捨てられ「パノラマを移ったので、置いた点を捨てました」が出る。セッションは続き、移った先で置ける', async () => {
  test.setTimeout(8 * 60_000);
  const { app: a } = await openWithMask('FT-5069');
  const imageId = await enterLevel(a);
  await startPanoMask(a, 'polygon');
  await clickView(a, -60, -40);
  await clickView(a, 60, -40);
  await expect.poll(async () => (await maskPano(a)).session, { timeout: 10_000 }).toMatchObject({ points: 2, imageId });
  const other = (await maskPano(a)).panos.find((n) => n !== imageId)!;
  await openPanoById(a, other);
  await expect.poll(async () => (await maskPano(a)).session, { message: '置いた点が捨てられない', timeout: 10_000 }).toMatchObject({ kind: 'create', points: 0, imageId: null, shape: null, notice: 'panoChanged' });
  await expect(op(a, 'mask-pano-notice')).toHaveText('パノラマを移ったので、置いた点を捨てました');
  await a.shot('dropped');
  // 移った先で置き直せる(知らせは次の点で消える)。描く先は移った先のパノラマ。向きは移る前のまま(見回しのドラッグは、動きが 3 px 以内だと点になるので、ここでは回さない)。
  await clickView(a, -60, -40);
  await expect.poll(async () => (await maskPano(a)).session, { timeout: 10_000 }).toMatchObject({ points: 1, imageId: other, notice: null });
  await expect(op(a, 'mask-pano-notice')).toHaveCount(0);
  // キャンセルで何も残さずに終わる。
  await op(a, 'mask-pano-cancel').click();
  await expect.poll(async () => (await maskPano(a)).session).toBeNull();
  expect((await maskPano(a)).masks).toEqual([]);
});

test('FT-5070 パノラマのマスクのセッションの間、スペースクリアの「追加」とマスクの「追加」が押せない。キャンセルすると押せる。スペースクリアのセッションの間は「パノラマに描く」が始まらない', async () => {
  test.setTimeout(8 * 60_000);
  const { app: a } = await openWithMask('FT-5070');
  await enterLevel(a);
  await startPanoMask(a, 'rect');
  await expect(a.testId('mask-add')).toHaveAttribute('aria-disabled', 'true');
  await a.openSection('hideVolume');
  await expect(a.testId('hide-volume-add')).toHaveAttribute('aria-disabled', 'true');
  // 押しても始まらない。
  await a.testId('hide-volume-add').click({ force: true });
  await a.page.waitForTimeout(800);
  expect(await session(a)).toBeNull();
  expect((await maskPano(a)).session).not.toBeNull();
  await a.shot('blocked');
  // マスクの区画に戻ってキャンセルすると、どちらの「追加」も押せる。
  await openMaskSection(a);
  await op(a, 'mask-pano-cancel').click();
  await expect.poll(async () => (await maskPano(a)).session).toBeNull();
  await expect(a.testId('mask-add')).not.toHaveAttribute('aria-disabled', 'true');
  await a.openSection('hideVolume');
  await expect(a.testId('hide-volume-add')).not.toHaveAttribute('aria-disabled', 'true');
  // 逆: スペースクリアのセッションの間は、マスクの「追加」が押せず、メニューも開かない。
  await a.testId('hide-volume-add').click();
  await expect.poll(async () => (await session(a))?.placed ?? null, { timeout: 15_000 }).toBe(false);
  await openMaskSection(a);
  await expect(a.testId('mask-add')).toHaveAttribute('aria-disabled', 'true');
  await a.testId('mask-add').click({ force: true });
  await expect(a.testId('mask-add-menu')).toHaveCount(0);
  expect((await maskPano(a)).session).toBeNull();
});

test('FT-5071 点群の表示では「パノラマに描く」の 2 つが押せず、ツールチップに「パノラマの表示で使えます」。押しても始まらない。パノラマの表示に入ると押せる', async () => {
  test.setTimeout(8 * 60_000);
  const { app: a } = await openWithMask('FT-5071');
  expect((await panoView(a)).kind).toBe('cloud');
  await a.testId('mask-add').click();
  await expect(a.testId('mask-add-menu')).toBeVisible();
  await expect(a.testId('mask-add-volume')).not.toHaveAttribute('aria-disabled', 'true');
  for (const id of ['mask-add-pano-rect', 'mask-add-pano-polygon']) await expect(a.testId(id)).toHaveAttribute('aria-disabled', 'true');
  expect(await tooltip(a.testId('mask-add-pano-rect'))).toBe('パノラマの表示で使えます');
  await a.shot('cloud-menu');
  // 押せない項目の押下は捨て、メニューは開いたまま。
  await a.testId('mask-add-pano-rect').click({ force: true });
  await a.page.waitForTimeout(500);
  expect((await maskPano(a)).session).toBeNull();
  await expect(a.testId('mask-add-menu')).toBeVisible();
  await a.page.keyboard.press('Escape');
  await expect(a.testId('mask-add-menu')).toHaveCount(0);
  // パノラマの表示に入ると押せる。
  await enterLevel(a);
  await pickAddMenu(a, 'mask-add-pano-rect');
  await expect.poll(async () => (await maskPano(a)).session, { timeout: 15_000 }).toMatchObject({ kind: 'create', tool: 'rect' });
});

test('FT-5150 置いた矩形の隅をドラッグすると形が替わり、隅が離した位置に写る。別のパノラマへ移ると「このマスクは別のパノラマにあります」が出て[そのパノラマへ戻る]で戻る。計測の道具を選ぶとセッションが保存せずに閉じる', async () => {
  test.setTimeout(8 * 60_000);
  const { app: a } = await openWithMask('FT-5150');
  const imageId = await enterLevel(a);
  const [, p2] = await placeRect(a);
  const before = (await maskPano(a)).session!.shape as Rect;
  // 2 回目に押した位置に最も近い隅を、右下へ 40 px・30 px ドラッグする(形状編集のまま)。
  const corners = [[before.latMin, before.lonMin], [before.latMin, before.lonMax], [before.latMax, before.lonMin], [before.latMax, before.lonMax]] as const;
  let grip: readonly [number, number] | null = null;
  for (const [lat, lon] of corners) {
    const at = await panoScreen(a, lat, lon);
    if (at !== null && (grip === null || dist(at, p2) < dist(grip, p2))) grip = at;
  }
  expect(dist(grip, p2), '隅が押した位置に写らない').toBeLessThan(3);
  const box = (await a.testId('view-canvas').boundingBox())!;
  const drop = { x: grip![0] + 40, y: grip![1] + 30 };
  await a.page.mouse.move(box.x + grip![0], box.y + grip![1]);
  await a.page.mouse.down();
  for (let i = 1; i <= 8; i++) await a.page.mouse.move(box.x + grip![0] + (40 * i) / 8, box.y + grip![1] + (30 * i) / 8);
  await a.page.mouse.up();
  await expect.poll(async () => JSON.stringify((await maskPano(a)).session?.shape ?? null), { message: 'ドラッグで形が替わらない', timeout: 10_000 }).not.toBe(JSON.stringify(before));
  const after = (await maskPano(a)).session!;
  expect(after).toMatchObject({ mode: 'shape', notice: null, away: false, imageId });
  expect(await nearestCorner(a, after.shape as Rect, drop), '隅が離した位置に写らない').toBeLessThan(3);
  await a.shot('dragged');
  // 別のパノラマへ移ると away が立ち、形は残る。[そのパノラマへ戻る]で描く先へ戻る。
  const other = (await maskPano(a)).panos.find((n) => n !== imageId)!;
  await openPanoById(a, other);
  await expect.poll(async () => (await maskPano(a)).session?.away ?? null, { timeout: 10_000 }).toBe(true);
  await expect(op(a, 'mask-pano-away')).toHaveText('このマスクは別のパノラマにあります');
  expect((await maskPano(a)).session!.shape).toEqual(after.shape);
  await a.shot('away');
  await op(a, 'mask-pano-away-back').click();
  await expect.poll(async () => { const p = await panoView(a); return p.kind === 'pano' && !p.loading ? p.currentId : null; }, { message: '描いたパノラマへ戻らない', timeout: WAIT_MS }).toBe(imageId);
  await expect.poll(async () => (await maskPano(a)).session?.away ?? null, { timeout: 10_000 }).toBe(false);
  await expect(op(a, 'mask-pano-away')).toHaveCount(0);
  // 計測の道具を選ぶと、セッションは保存せずに閉じる(app.config.ts の排他の effect)。
  await a.openSection('measure');
  // 区画を替えただけではセッションは続く(閉じたのは道具を選んだから)。
  expect((await maskPano(a)).session).not.toBeNull();
  await a.testId('measure-kind-point').click();
  await expect.poll(async () => (await maskPano(a)).session, { message: '計測の道具でセッションが閉じない', timeout: 10_000 }).toBeNull();
  expect((await maskPano(a)).masks).toEqual([]);
});
