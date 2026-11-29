// マスクのプレビューと数え上げ(機能設計 §73.8〜§73.11、詳細設計 §73.12〜§73.17、統合の手順 4 の設計 §5.7)。見本の bundle
// (makeSampleBundle({ panoLevels: 'doubling' }))を「bundle を開く」で開き、main が起こすマスクのヘルパー(本物の CLI の mask-service を
// Electron の外の Node で起こす)で、行の数・当たるパノラマの一覧・パノラマのプレビュー・重ね表示・点群のプレビュー・ヘルパーの起こし直しと
// あきらめ・子の後片付け・Node が無いとき・書き出しとの兼ね合いを見る(FT-5056〜FT-5064)。
// 画素は、単色の壁にぼかしを当てても色が変わらないので、べた塗りの色で見る。点が消えたことは、描いた点の数でなく画素の数で見る。
// プレビューと数え上げは区画「マスク」を開いている間だけ動く(§73.13.2)ので、画素を見る間は区画を開いたままにする。
import { readFileSync, rmSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { AppHandle, WAIT_MS } from './support/app.ts';
import { bundleRow } from './support/bundle.ts';
import { ariaDisabled, mode, op, session, tooltip } from './support/hide-volume.ts';
import { CYAN, type Image, type Rgb } from './support/pixels.ts';
import {
  MASK_NODE_ENV,
  type MaskBundleApp,
  type MaskBundleOptions,
  addMaskAtCenter,
  centerColor,
  changedPixels,
  colorDistance,
  countPixels,
  countText,
  countTextTimes,
  countTexts,
  enterPano,
  helperChildren,
  launchMaskBundle,
  maskProbe,
  maskService,
  maskServiceKill,
  openMaskSection,
  panoView,
  projectOf,
  readMaskJson,
  recordCountTexts,
  runExport,
  saveMaskSession,
  setToggle,
  turnTo,
  viewImage,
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

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** 部屋の +x の壁(赤、サイトの x = 62)の、撮影の高さの一部を包む区画。パノラマはべた塗りの緑(3 つの地点のどれからも見える)。 */
const PANO_WALL = { id: 'pano-wall', name: '赤い壁の一部', shape: { type: 'rect', center: [61.75, 64], width: 1.5, depth: 2, rotationDeg: 0 }, zBottom: 0.5, zTop: 2.5, pointCloud: { method: 'cut' }, panorama: { method: 'fill', strengthDeg: 1, fillColor: '#00ff00' } };
/** 赤い壁(サイトの x = 62、y 60〜68、z 0〜3)を丸ごと包む区画(パノラマは処理なし)。 */
const CLOUD_WALL = { id: 'cloud-wall', name: '赤い壁', shape: { type: 'rect', center: [62, 64], width: 1, depth: 8.6, rotationDeg: 0 }, zBottom: -0.3, zTop: 3.3, pointCloud: { method: 'cut' }, panorama: { method: 'none' } };

/** 見本のパノラマの +x の壁の色(pano-map-site.ts の MAP_COLORS.px)と、べた塗りの色。 */
const WALL_RED: Rgb = [220, 40, 40];
const FILL_GREEN: Rgb = [0, 255, 0];
const red = (r: number, g: number, b: number): boolean => r > 180 && g < 90 && b < 90;
const cyan = (r: number, g: number, b: number): boolean => Math.abs(r - CYAN[0]) < 60 && g > 200 && b > 200;

/** 行の数の文が「写る N 枚」になるまで待ち、N を返す。 */
async function waitFound(a: AppHandle, row = 0): Promise<number> {
  await expect.poll(async () => (await countText(a, row)) ?? '', { message: '「写る N 枚」が出ない', timeout: WAIT_MS }).toMatch(/^写る \d+ 枚/);
  return Number(/^写る (\d+) 枚/.exec((await countText(a, row))!)![1]);
}

/** 中央の色が want から 60 以内になるまで待つ。 */
async function waitCenter(a: AppHandle, want: Rgb, message: string): Promise<void> {
  await expect.poll(async () => colorDistance(await centerColor(a), want), { message, timeout: WAIT_MS, intervals: [250] }).toBeLessThan(60);
}

/** 画面が落ち着くまで、2 枚の写しの差が無くなるのを待ってから写す(描き直しの途中を拾わない)。 */
async function stableImage(a: AppHandle): Promise<Image> {
  let last = await viewImage(a);
  for (let i = 0; i < 20; i++) {
    await sleep(500);
    const next = await viewImage(a);
    if (changedPixels(last, next).count === 0) return next;
    last = next;
  }
  return last;
}

test('FT-5056 区画「マスク」を開くと、置いてある区画の行に「数え中」の後「写る N 枚」が出る。N は、同じ区画で書き出したレポートの volumes[0].panoramas と同じ', async () => {
  test.setTimeout(8 * 60_000);
  const { app: a, output } = await launchMaskBundle('FT-5056', { panoLevels: 'doubling', project: projectOf(PANO_WALL) });
  app = a;
  // 区画を開くまでは数えない(ヘルパーを起こさない)。
  await sleep(2000);
  expect((await maskService(a))?.pid ?? null).toBeNull();
  await recordCountTexts(a);
  await openMaskSection(a);
  const n = await waitFound(a);
  const seen = await countTexts(a);
  console.log(`[FT-5056] ${JSON.stringify({ seen, times: await countTextTimes(a), n })}`);
  // 開いてから数え終えるまでに「数え中…」か「数え中 k / M」が出ている。
  expect(seen.some((t) => t.startsWith('数え中')), `数え中が出ない: ${JSON.stringify(seen)}`).toBe(true);
  expect(seen.findIndex((t) => t.startsWith('数え中'))).toBeLessThan(seen.findIndex((t) => t.startsWith('写る')));
  expect(n).toBeGreaterThan(0);
  const probe = (await maskProbe(a))!;
  expect(probe.counts).toHaveLength(1);
  expect(probe.counts[0]).toMatchObject({ kind: 'done', unreadable: 0 });
  expect(probe.counts[0]!.found).toHaveLength(n);
  await a.shot('counted');
  // 同じ区画で書き出したレポートの、その区画の当たったパノラマの数と同じ。
  await runExport(a, output);
  await expect(a.testId('mask-export-result')).toHaveAttribute('data-kind', 'done');
  const report = JSON.parse(readFileSync(output.replace(/\.bundle$/, '.report.json'), 'utf8')) as { volumes: { id: string; panoramas: number }[] };
  expect(report.volumes.map((v) => v.id)).toEqual([probe.rows[0]!.id]);
  expect(report.volumes[0]!.panoramas).toBe(n);
});

test('FT-5057 編集の属性のモードに当たるパノラマの一覧が出て、行を押すとそのパノラマへ移る。データセットを隠すと、行が移れない姿になる', async () => {
  test.setTimeout(8 * 60_000);
  const { app: a } = await openWithMask('FT-5057', { project: projectOf(PANO_WALL) });
  const n = await waitFound(a);
  await a.testId('mask-row').first().getByTestId('mask-edit').click();
  await expect.poll(async () => (await session(a))?.kind ?? null, { timeout: 15_000 }).toBe('edit');
  await mode(a, 'attributes');
  const hits = op(a, 'mask-attr-pano');
  await expect(hits).toHaveCount(n, { timeout: WAIT_MS });
  await expect(op(a, 'mask-attr-panos-count')).toHaveText(`写る ${n} 枚`);
  const found = (await maskProbe(a))!.counts[0]!.found;
  const ids = await hits.evaluateAll((els) => els.map((e) => Number(e.getAttribute('data-image-id'))));
  // 一覧は数え上げの順(probe の found と同じ)。どの行も移れる。
  expect(ids).toEqual([...found]);
  for (let i = 0; i < n; i++) expect(await ariaDisabled(hits.nth(i)), `${ids[i]}`).toBe(false);
  await expect(hits.first()).toHaveText(/#\d+$/);
  await a.shot('hits');
  // 最後の行を押すと、そのパノラマへ移る。
  const target = ids[ids.length - 1]!;
  await hits.last().click();
  await expect.poll(async () => { const p = await panoView(a); return p.kind === 'pano' ? p.currentId : null; }, { message: '押したパノラマへ移らない', timeout: WAIT_MS }).toBe(target);
  expect((await session(a))?.kind).toBe('edit');
  await a.shot('moved');
  // 見本のデータセット(1 つ)を隠すと、どの行も移れない姿になり、理由をツールチップに出す。押しても移らない。
  await a.openLeftSection('dataset');
  const toggle = a.testId('dataset-row').first().getByTestId('dataset-toggle');
  await toggle.uncheck();
  await expect(toggle).not.toBeChecked();
  for (let i = 0; i < n; i++) await expect(hits.nth(i)).toHaveAttribute('aria-disabled', 'true', { timeout: WAIT_MS });
  expect(await tooltip(hits.first())).toBe('表示していないパノラマのため移れません');
  const before = await panoView(a);
  await hits.first().click({ force: true });
  await sleep(1000);
  const after = await panoView(a);
  expect(after.kind === 'pano' ? after.currentId : null).toBe(before.kind === 'pano' ? before.currentId : null);
  await a.shot('hidden');
  // 表示に戻すと押せる。
  await toggle.check();
  for (let i = 0; i < n; i++) await expect(hits.nth(i)).not.toHaveAttribute('aria-disabled', 'true', { timeout: WAIT_MS });
});

test('FT-5058 パノラマの方式を「べた塗り」にした区画が当たる地点に入ると、区画の所の画素が塗りの色になる。プレビューを切にすると元の色に戻り、入れ直すとまた変わる', async () => {
  test.setTimeout(8 * 60_000);
  const { app: a } = await openWithMask('FT-5058', { project: projectOf(PANO_WALL) });
  // 既定は入(設定 panels.mask。§73.13.1)。
  await expect(a.testId('mask-toggle-pano-preview')).toHaveAttribute('aria-pressed', 'true');
  await enterPano(a);
  await turnTo(a, 0, 0);
  await waitCenter(a, FILL_GREEN, '区画の所が塗りの色にならない');
  const probe = (await maskProbe(a))!.panoPreview;
  expect(probe).toMatchObject({ on: true, busy: false, imageId: (await panoView(a)).currentId });
  expect(probe.changed).toBeGreaterThan(0);
  await a.shot('preview-on');
  // 区画の外(背の +y の壁。青)は変わらない。
  await turnTo(a, 90, 0);
  await sleep(1500);
  expect(colorDistance(await centerColor(a), [40, 80, 220]), '区画の外の色が変わった').toBeLessThan(60);
  await turnTo(a, 0, 0);
  await waitCenter(a, FILL_GREEN, '向きを戻すと塗りの色でない');
  // 切にすると元の色に戻る。
  await setToggle(a, 'mask-toggle-pano-preview', false);
  await waitCenter(a, WALL_RED, '切にしても元の色に戻らない');
  expect((await maskProbe(a))!.panoPreview).toMatchObject({ on: false, imageId: null, changed: null });
  await a.shot('preview-off');
  // 入れ直すとまた塗りの色。
  await setToggle(a, 'mask-toggle-pano-preview', true);
  await waitCenter(a, FILL_GREEN, '入れ直しても塗りの色にならない');
  // 区画「マスク」を閉じる(右パネルの別の区画を開く)と、入切は入のまま元の色に戻り、開き直すとまたプレビューが出る(§73.13.2)。
  await a.openSection('hideVolume');
  await waitCenter(a, WALL_RED, '区画を閉じても元の色に戻らない');
  await a.shot('section-closed');
  await openMaskSection(a);
  await expect(a.testId('mask-toggle-pano-preview')).toHaveAttribute('aria-pressed', 'true');
  await waitCenter(a, FILL_GREEN, '区画を開き直してもプレビューが出ない');
});

test('FT-5059 重ね表示を入れると、区画の当たる所に色が乗る。切にすると消える', async () => {
  test.setTimeout(8 * 60_000);
  const { app: a } = await openWithMask('FT-5059', { project: projectOf(PANO_WALL) });
  // 色が混ざらないよう、パノラマのプレビューを切に。重ね表示の既定は切。
  await setToggle(a, 'mask-toggle-pano-preview', false);
  await expect(a.testId('mask-toggle-overlay')).toHaveAttribute('aria-pressed', 'false');
  await enterPano(a);
  await turnTo(a, 0, 0);
  await waitCenter(a, WALL_RED, '赤い壁が見えない');
  const base = await stableImage(a);
  await setToggle(a, 'mask-toggle-overlay', true);
  await expect.poll(async () => (await maskProbe(a))?.overlay, { message: '重ね表示が届かない', timeout: WAIT_MS }).toMatchObject({ on: true, imageId: (await panoView(a)).currentId, coarse: false, volumes: 1, failed: false });
  const on = await stableImage(a);
  const changed = changedPixels(on, base);
  console.log(`[FT-5059] ${JSON.stringify({ changed, size: [base.width, base.height] })}`);
  // 色の乗った所は区画のある画面の中央を含む(区画は壁の y 63〜65・z 0.5〜2.5、撮影の高さ 1.5)。
  expect(changed.count, '色が乗らない').toBeGreaterThan(100);
  const b = changed.bounds!;
  expect(b.x <= base.width / 2 && base.width / 2 <= b.x + b.width && b.y <= base.height / 2 && base.height / 2 <= b.y + b.height, `色の乗った所が中央を含まない: ${JSON.stringify(b)}`).toBe(true);
  expect(colorDistance(await centerColor(a), WALL_RED), '中央の色が替わらない').toBeGreaterThan(20);
  await a.shot('overlay-on');
  // 切にすると消える(元の画素に戻る)。
  await setToggle(a, 'mask-toggle-overlay', false);
  await expect.poll(async () => (await maskProbe(a))?.overlay).toEqual({ on: false, imageId: null, coarse: null, volumes: 0, failed: false });
  const off = await stableImage(a);
  const left = changedPixels(off, base);
  console.log(`[FT-5059] ${JSON.stringify({ left })}`);
  expect(left.count, '切にしても色が残る').toBeLessThan(changed.count * 0.02);
  await a.shot('overlay-off');
});

test('FT-5060 点群のプレビューを入れると、切り取りの区画の中の点が描かれなくなる。切にすると戻る。点群の方式をべた塗りにすると、中の点がその色になる', async () => {
  test.setTimeout(8 * 60_000);
  const { app: a, path } = await openWithMask('FT-5060', { project: projectOf(CLOUD_WALL) });
  await setToggle(a, 'mask-toggle-pano-preview', false);
  await expect(a.testId('mask-toggle-cloud-preview')).toHaveAttribute('aria-pressed', 'false');
  await a.waitSettled();
  const base = await stableImage(a);
  const redOff = countPixels(base, red);
  expect(redOff, '赤い壁の点が見えない').toBeGreaterThan(200);
  await setToggle(a, 'mask-toggle-cloud-preview', true);
  await expect.poll(async () => (await maskProbe(a))?.cloudPreview, { message: '点群のプレビューが置かれない', timeout: WAIT_MS }).toEqual({ on: true, busy: false, failed: false, applied: true });
  const on = await stableImage(a);
  const redOn = countPixels(on, red);
  console.log(`[FT-5060] ${JSON.stringify({ redOff, redOn })}`);
  expect(redOn, '切り取りの区画の中の点が消えない').toBeLessThan(redOff * 0.1);
  await a.shot('cut-on');
  // 切にすると戻る。
  await setToggle(a, 'mask-toggle-cloud-preview', false);
  await expect.poll(async () => (await maskProbe(a))?.cloudPreview).toEqual({ on: false, busy: false, failed: false, applied: false });
  const back = countPixels(await stableImage(a), red);
  expect(back, '切にしても点が戻らない').toBeGreaterThan(redOff * 0.9);
  // 点群の方式をべた塗り(水色)にして保存すると、入れた点群のプレビューで中の点がその色になる。
  await a.testId('mask-row').first().getByTestId('mask-edit').click();
  await expect.poll(async () => (await session(a))?.kind ?? null, { timeout: 15_000 }).toBe('edit');
  await mode(a, 'attributes');
  await op(a, 'mask-attr-cloud-fill').click();
  await op(a, 'mask-attr-cloud-color-other').fill('#00ffff');
  await saveMaskSession(a);
  expect(((await readMaskJson(path)) as { volumes: { pointCloud: { method: string; fillColor: string } }[] }).volumes[0]!.pointCloud).toMatchObject({ method: 'fill', fillColor: '#00ffff' });
  await setToggle(a, 'mask-toggle-cloud-preview', true);
  await expect.poll(async () => (await maskProbe(a))?.cloudPreview, { timeout: WAIT_MS }).toEqual({ on: true, busy: false, failed: false, applied: true });
  await expect.poll(async () => countPixels(await viewImage(a), cyan), { message: '中の点が塗りの色にならない', timeout: WAIT_MS }).toBeGreaterThan(redOff * 0.5);
  const filled = await stableImage(a);
  console.log(`[FT-5060] ${JSON.stringify({ cyan: countPixels(filled, cyan), red: countPixels(filled, red) })}`);
  expect(countPixels(filled, red)).toBeLessThan(redOff * 0.1);
  await a.shot('fill-on');
});

test('FT-5061 数え上げの途中でヘルパーを止めても(試験の口)、起こし直して数え終わる。続けて 2 回止めると知らせが出て、「もう一度試す」で戻る', async () => {
  test.setTimeout(8 * 60_000);
  const { app: a, path } = await launchMaskBundle('FT-5061', { panoLevels: 'doubling', project: projectOf(PANO_WALL) });
  app = a;
  // 区画を開くと数え上げを頼み、ヘルパーの子が起きる。応える前(数え終える前)に止める。
  await openMaskSection(a);
  await expect.poll(async () => (await maskService(a))?.pid ?? null, { message: 'ヘルパーが起きない', timeout: WAIT_MS, intervals: [20] }).not.toBeNull();
  const first = (await maskService(a))!.pid!;
  expect((await maskProbe(a))!.counts.map((c) => c.kind), '止める前に数え終えていた').not.toContain('done');
  expect(await maskServiceKill(a)).toBe(true);
  // 起こし直して(別の子)、数え終える。起こし直した子には、まだ数える地点が残っている(数えている途中で止めた。行は「数え中 k / M」で k < M)。
  await expect.poll(async () => (await maskService(a))?.pid ?? null, { message: '起こし直さない', timeout: WAIT_MS, intervals: [20] }).not.toBe(first);
  const restarted = (await maskProbe(a))!.counts;
  expect(restarted.length, '起こし直した時に数え上げの行が無い').toBeGreaterThan(0);
  expect(restarted.every((c) => c.kind === 'counting' && c.done < c.total), `起こし直した時に数え終えていた: ${JSON.stringify(restarted)}`).toBe(true);
  const rowText = ((await a.testId('mask-count').first().textContent()) ?? '').trim();
  const progress = /^数え中 (\d+) \/ (\d+)$/.exec(rowText);
  expect(progress, `起こし直した時の行: ${rowText}`).not.toBeNull();
  expect(Number(progress![1])).toBeLessThan(Number(progress![2]));
  const n = await waitFound(a);
  expect(n).toBeGreaterThan(0);
  await expect(a.testId('mask-service-notice')).toHaveCount(0);
  await expect.poll(async () => (await maskService(a))?.state, { timeout: WAIT_MS }).toBe('ready');
  // 続けて 2 回止める: 今の子を止め、起こし直した子が何も応えないうちにまた止める(数えるものが無いので、新しい子へ送る頼みは無い)。
  const second = (await maskService(a))!.pid!;
  expect(await maskServiceKill(a)).toBe(true);
  await expect.poll(async () => (await maskService(a))?.pid ?? null, { message: '1 回目の後に起こし直さない', timeout: WAIT_MS, intervals: [20] }).not.toBe(second);
  const third = (await maskService(a))!;
  expect(third.pid).not.toBeNull();
  expect(third.state).toBe('starting');
  expect(await maskServiceKill(a)).toBe(true);
  await expect.poll(async () => (await maskService(a))?.state, { message: 'あきらめない', timeout: WAIT_MS }).toBe('stopped');
  expect((await maskService(a))!.pid).toBeNull();
  await expect(a.testId('mask-service-notice')).toContainText('マスクのヘルパーが続けて止まったため、数え上げとプレビューを使えません。', { timeout: WAIT_MS });
  await expect(a.testId('mask-service-retry')).toHaveText('もう一度試す');
  expect((await maskProbe(a))!.service).toBe('stopped');
  expect(await countText(a)).toBe('—');
  for (const id of ['mask-toggle-pano-preview', 'mask-toggle-overlay', 'mask-toggle-cloud-preview']) await expect(a.testId(id), id).toHaveAttribute('aria-disabled', 'true');
  expect(helperChildren(path)).toEqual([]);
  // 編集・保存は使える。
  await expect(a.testId('mask-add')).not.toHaveAttribute('aria-disabled', 'true');
  await a.shot('stopped');
  // 「もう一度試す」で戻る: 知らせが消え、行に数が戻り、新しく置いた区画も数える(ヘルパーを起こし直す)。
  await a.testId('mask-service-retry').click();
  await expect(a.testId('mask-service-notice')).toHaveCount(0, { timeout: WAIT_MS });
  expect(await waitFound(a)).toBe(n);
  await addMaskAtCenter(a);
  await expect.poll(async () => (await countText(a, 1)) ?? '', { message: '新しい区画を数えない', timeout: WAIT_MS }).toMatch(/^(写る \d+ 枚|写らない)/);
  await expect.poll(async () => (await maskService(a))?.state, { timeout: WAIT_MS }).toBe('ready');
  await a.shot('retried');
});

test('FT-5062 bundle を閉じる・アプリを終えると、ヘルパーの子プロセスが残らない', async () => {
  test.setTimeout(8 * 60_000);
  const { app: a, path } = await openWithMask('FT-5062', { project: projectOf(PANO_WALL) });
  await waitFound(a);
  await expect.poll(() => helperChildren(path).length, { message: 'ヘルパーの子が見つからない', timeout: WAIT_MS }).toBe(1);
  // bundle を閉じる(入口の行を外す)。
  await a.openLeftSection('site');
  await bundleRow(a).getByTestId('instance-menu').click();
  await a.testId('instance-remove').click();
  await a.testId('dialog-remove').click();
  await expect(bundleRow(a)).toHaveCount(0);
  await expect.poll(() => helperChildren(path), { message: 'bundle を閉じてもヘルパーの子が残る', timeout: 30_000 }).toEqual([]);
  expect(await maskService(a)).toEqual({ state: 'idle', pid: null });
  await a.cleanup();
  app = null;

  // アプリを終える。
  const { app: b, path: path2 } = await openWithMask('FT-5062-quit', { project: projectOf(PANO_WALL) });
  await waitFound(b);
  await expect.poll(() => helperChildren(path2).length, { message: 'ヘルパーの子が見つからない', timeout: WAIT_MS }).toBe(1);
  await b.close();
  app = null;
  await expect.poll(() => helperChildren(path2), { message: 'アプリを終えてもヘルパーの子が残る', timeout: 30_000 }).toEqual([]);
  // 閉じたので後片付けでは閉じ直さず、作業フォルダだけを消す。
  rmSync(b.workDir, { recursive: true, force: true });
});

test('FT-5063 SITE_VANTAGE_NODE に無いパスを入れて起こすと、行の数が「—」で、3 つの入切が押せず理由が出る。追加と保存は使える。mask: の数え上げ・プレビューの IPC が出ない', async () => {
  test.setTimeout(6 * 60_000);
  const { app: a, path } = await openWithMask('FT-5063', { extraEnv: { [MASK_NODE_ENV]: '/nonexistent/site-vantage-node' } });
  await addMaskAtCenter(a);
  expect(((await readMaskJson(path)) as { volumes: unknown[] }).volumes).toHaveLength(1);
  await expect.poll(async () => await countText(a), { timeout: WAIT_MS }).toBe('—');
  expect(await tooltip(a.testId('mask-count'))).toBe('マスクのヘルパーに使う Node が見つからないため、数えられません');
  for (const id of ['mask-toggle-pano-preview', 'mask-toggle-overlay', 'mask-toggle-cloud-preview']) {
    await expect(a.testId(id), id).toHaveAttribute('aria-disabled', 'true');
    expect(await tooltip(a.testId(id)), id).toBe('マスクのヘルパーに使う Node が見つからないため、プレビューを出せません');
  }
  // 押しても入切は替わらない。
  const pressed = await a.testId('mask-toggle-overlay').getAttribute('aria-pressed');
  await a.testId('mask-toggle-overlay').click({ force: true });
  await expect(a.testId('mask-toggle-overlay')).toHaveAttribute('aria-pressed', pressed!);
  // パノラマの表示に入っても、数え上げ・プレビューの IPC を出さず、ヘルパーを起こさない。
  await enterPano(a);
  await sleep(2000);
  const log = (await a.app.evaluate(() => (globalThis as unknown as { __siteVantageTest: { ipcLog(): { channel: string }[] } }).__siteVantageTest.ipcLog())) as { channel: string }[];
  const service = ['mask:count', 'mask:count-cancel', 'mask:service-retry', 'mask:preview', 'mask:preview-clear', 'mask:overlay', 'mask:cloud-preview'];
  expect(log.filter((e) => service.includes(e.channel)).map((e) => e.channel)).toEqual([]);
  // 道具の確かめ・保存は流れている(ログが働いている)。
  expect(log.map((e) => e.channel)).toEqual(expect.arrayContaining(['mask:tools', 'mask:save']));
  expect(helperChildren(path)).toEqual([]);
  expect((await maskService(a))?.pid ?? null).toBeNull();
  await a.shot('no-node');
});

test('FT-5064 書き出しの間は数え上げが止まり、終わると続きから数える', async () => {
  test.setTimeout(8 * 60_000);
  const { app: a, output } = await launchMaskBundle('FT-5064', { panoLevels: 'doubling', project: projectOf(PANO_WALL) });
  app = a;
  await recordCountTexts(a);
  // 1 地点を数え終えた(行が「数え中 1 / M」になった)ところで書き出しを始める。見本は 3 地点で、1 地点を数えるのは 0.2 秒ほどなので、
  // Playwright から待って押すと間に合わないことがある。ページの中で行の文の替わりを見て、同じ時に「書き出し…」を押す。
  await a.page.evaluate(() => {
    const observer = new MutationObserver(() => {
      const t = document.querySelector('[data-testid=mask-count]')?.textContent?.trim() ?? '';
      if (!/^数え中 [1-9]\d* \//.test(t)) return;
      observer.disconnect();
      (document.querySelector('[data-testid=mask-export]') as HTMLElement).click();
    });
    observer.observe(document.body, { subtree: true, childList: true, characterData: true });
  });
  await openMaskSection(a);
  await expect(a.testId('mask-export-progress').or(a.testId('mask-export-result'))).toBeVisible({ timeout: WAIT_MS });
  const atStart = (await maskProbe(a))!.counts[0]!;
  expect(atStart.kind, '書き出しを始める前に数え終えた').toBe('counting');
  expect(atStart.done).toBeGreaterThanOrEqual(1);
  // 書き出しの間は数え終えず、数えた地点の数も進まない(取り消しの前に届いた 1 地点ぶんまで)。
  const during: number[] = [];
  while ((await a.testId('mask-export-progress').count()) > 0) {
    const c = (await maskProbe(a))!.counts[0]!;
    if ((await a.testId('mask-export-progress').count()) === 0) break;
    expect(c.kind, '書き出しの間に数え終えた').toBe('counting');
    if (c.kind === 'counting' && during[during.length - 1] !== c.done) during.push(c.done);
    await sleep(100);
  }
  await expect(a.testId('mask-export-result')).toHaveAttribute('data-kind', 'done', { timeout: WAIT_MS });
  const total = atStart.kind === 'counting' ? atStart.total : 0;
  // 標本が 1 つも無いと上の確かめは素通りになる。どの標本も、始めの数 + 1(取り消しの前に届いた 1 地点ぶん)を越えない。
  expect(during.length, '書き出しの間に数え上げの姿を 1 度も見ていない').toBeGreaterThan(0);
  for (const done of during) expect(done, JSON.stringify(during)).toBeLessThanOrEqual(Math.min(atStart.done + 1, total - 1));
  // 終わると続きから数え、書き出したレポートと同じ数になる。
  const n = await waitFound(a);
  const seen = await countTexts(a);
  console.log(`[FT-5064] ${JSON.stringify({ atStart, during, seen, times: await countTextTimes(a), n })}`);
  const report = JSON.parse(readFileSync(output.replace(/\.bundle$/, '.report.json'), 'utf8')) as { volumes: { panoramas: number }[] };
  expect(report.volumes[0]!.panoramas).toBe(n);
  // 続きから: 数え中の k は前より小さくならない(書き出しの前に数えた地点を数え直さない)。
  const ks = seen.map((t) => /^数え中 (\d+) \/ \d+/.exec(t)).filter((m) => m !== null).map((m) => Number(m![1]));
  for (let i = 1; i < ks.length; i++) expect(ks[i]!, JSON.stringify(seen)).toBeGreaterThanOrEqual(ks[i - 1]!);
  expect(ks).toContain(atStart.done);
  await a.shot('resumed');
});
