// マスク(機能設計 §73、詳細設計 §73、統合の手順 4 の設計 §5・§6)。見本の bundle(e2e/fake-ivion/sample-bundle.ts)を「bundle を開く」で開き、
// 区画「マスク」で追加・編集・削除・プロジェクトのファイルの読み書き、スペースクリアとの排他、bundle-editor の形の読み書き、別の bundle のプロジェクト、
// 書き出し(本物の CLI を Electron の外の Node で起こす)とその取り消し・アプリの終了・Node が無いときを見る(FT-5044〜FT-5055)。
// 書き出しのケースは、パノラマの段のタイルが 2 倍ずつの見本(panoLevels: 'doubling')を使う(core はそうでない段を断る)。
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname } from 'node:path';
import { type Locator, expect, test } from '@playwright/test';
import { MAP_SITE_NAME, panoMapSite } from './fake-ivion/pano-map-site.ts';
import { SAMPLE_SERIAL } from './fake-ivion/sample-bundle.ts';
import { FakeIvion } from './fake-ivion/server.ts';
import { AppHandle, WAIT_MS } from './support/app.ts';
import { bundleRow, waitBundleOpened } from './support/bundle.ts';
import { op, session, tooltip, mode } from './support/hide-volume.ts';
import { MASK_NODE_ENV, type MaskBundleApp, type MaskBundleOptions, addMaskAtCenter, launchMaskBundle, maskJsonPath, maskProbe, maskRows, openMaskSection, readMaskJson, runExport, saveMaskSession } from './support/mask.ts';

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

/** 見本を開いて区画「マスク」を出す。 */
async function openWithMask(caseId: string, o: MaskBundleOptions = {}): Promise<MaskBundleApp> {
  const opened = await launchMaskBundle(caseId, o);
  app = opened.app;
  await openMaskSection(opened.app);
  return opened;
}

interface FileVolume {
  readonly id: string;
  readonly name: string;
  readonly orientation?: string;
  readonly plane?: unknown;
  readonly shape: unknown;
  readonly zBottom: number;
  readonly zTop: number;
  readonly panorama: { readonly method: string };
  readonly pointCloud: { readonly method: string };
}
interface FileProject {
  readonly version: number;
  readonly source: { readonly fileName: string; readonly size: number; readonly serial: string };
  readonly volumes: readonly FileVolume[];
}
const project = async (bundlePath: string): Promise<FileProject> => (await readMaskJson(bundlePath)) as FileProject;
/** 形の項目(向き・面・形・底と上)。 */
const shapeFields = (v: FileVolume): unknown => ({ orientation: v.orientation ?? 'horizontal', plane: v.plane ?? null, shape: v.shape, zBottom: v.zBottom, zTop: v.zTop });

const ariaDisabled = async (l: Locator): Promise<boolean> => (await l.getAttribute('aria-disabled')) === 'true';

/** 右ツールバーのマスクのボタン(畳まれていれば「⋯」のメニューの項目)。 */
async function maskTool(a: AppHandle): Promise<Locator> {
  const more = a.testId('right-toolbar-more');
  await expect(a.testId('right-tool-mask').or(more).first()).toBeVisible({ timeout: WAIT_MS });
  if ((await a.testId('right-tool-mask').count()) > 0) return a.testId('right-tool-mask');
  await more.click();
  return a.testId('right-toolbar-more-mask');
}

/** 出力先のフォルダの .partial(CLI の書きかけ)。 */
const partials = (output: string): string[] => (existsSync(dirname(output)) ? readdirSync(dirname(output)).filter((n) => n.endsWith('.partial')) : []);
/** 出力のレポート(<出力名>.report.json)。 */
const reportOf = (output: string): string => output.replace(/\.bundle$/, '.report.json');
/** OS の一時フォルダの、書き出しの子の作業フォルダ(core の bundle-editor-<pid>-*。設計 §2.4)の名前。 */
const workDirs = (): Set<string> => new Set(readdirSync(tmpdir()).filter((n) => n.startsWith('bundle-editor-')));
/** before の後に増えた作業フォルダ(ほかのセッションの bundle-editor の物は before に入っているか、後から増えても名前の pid が違う)。 */
const newWorkDirs = (before: ReadonlySet<string>): string[] => [...workDirs()].filter((n) => !before.has(n)).sort();
/** 正規表現の特別な文字を逃がす(pgrep -f の型に出力先のパスをそのまま入れるため)。 */
const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** 出力先を引数に持つ書き出しの子(node … export … -o <output>)の pid。型はこのケースの出力先の完全なパス。 */
function exportChildren(output: string): number[] {
  let out = '';
  try {
    out = execFileSync('pgrep', ['-f', `export.*${escapeRe(output)}`], { encoding: 'utf8' });
  } catch {
    return [];
  }
  return out.split('\n').filter((l) => l.trim() !== '').map(Number).filter((pid) => pid !== process.pid);
}

/** 書き出しを始め、進み具合の行が出るまで待つ(結果は待たない)。 */
async function startExport(a: AppHandle): Promise<void> {
  await expect(a.testId('mask-export')).not.toHaveAttribute('aria-disabled', 'true');
  await a.testId('mask-export').click();
  await expect(a.testId('mask-export-progress')).toBeVisible({ timeout: WAIT_MS });
}

test('FT-5044 bundle を開くと区画「マスク」が押せ、空の一覧が出る。IVION のサイトでは押せず、ツールチップに「bundle を開くと使えます」', async () => {
  test.setTimeout(6 * 60_000);
  const { app: a, path } = await openWithMask('FT-5044');
  await expect(a.testId('right-section-mask')).toBeVisible();
  await expect(a.testId('mask-empty')).toHaveText('マスクはありません');
  await expect(a.testId('mask-row')).toHaveCount(0);
  expect((await maskProbe(a))?.status).toBe('none');
  // 開いただけではファイルを作らない。
  expect(existsSync(maskJsonPath(path))).toBe(false);
  await a.shot('bundle');
  await a.cleanup();
  app = null;

  // IVION のサイト(偽 IVION の地図棟)では押せない。
  fake = await FakeIvion.start({ catalog: 'none', extraSites: [await panoMapSite()] });
  const b = new AppHandle({ caseId: 'FT-5044-ivion' });
  app = b;
  await b.launch();
  await b.loginWithMandate(fake, fake.F1, 'inst1');
  await b.setLanguage('ja');
  await b.openSite(MAP_SITE_NAME);
  await b.waitSettled();
  const tool = await maskTool(b);
  await expect(tool).toBeDisabled();
  await expect(tool).toHaveAttribute('title', 'マスク — bundle を開くと使えます');
  await expect(b.testId('right-section-mask')).toBeHidden();
  // 機能の口が偽のサイトでは、マスクの IPC を 1 つも出さない(設計 §5.2)。
  const log = (await b.app.evaluate(() => (globalThis as unknown as { __siteVantageTest: { ipcLog(): { channel: string }[] } }).__siteVantageTest.ipcLog())) as { channel: string }[];
  expect(log.filter((e) => e.channel.startsWith('mask:')).map((e) => e.channel)).toEqual([]);
  await b.shot('ivion');
});

test('FT-5045 追加 → 点群をクリック → 保存で行が 1 つ増え、bundle の隣に <名前>.mask.json ができる(version 3、volumes 1 件、source.serial が見本の serial)', async () => {
  test.setTimeout(6 * 60_000);
  const { app: a, path } = await openWithMask('FT-5045');
  // 共有の操作パネルの題は客(マスク)の文言(詳細設計 §62.28.2)。置く前のセッションで見て、キャンセルしてから追加の手順を通す。
  await a.testId('mask-add').click();
  await a.testId('mask-add-volume').click();
  await expect(op(a, 'hide-volume-ops-title')).toHaveText('マスクを追加');
  await op(a, 'hide-volume-cancel').click();
  await expect.poll(async () => (await maskProbe(a))?.editing ?? null, { timeout: 15_000 }).toBe(false);
  await addMaskAtCenter(a);
  const rows = await maskRows(a);
  expect(rows).toHaveLength(1);
  expect(rows[0]!.name).toBe('マスク 1');
  expect(rows[0]!.summary).toBe('ぼかす / 切り取り');
  expect(maskJsonPath(path)).toMatch(/sample-office\.mask\.json$/);
  const file = await project(path);
  expect(file.version).toBe(3);
  expect(file.volumes).toHaveLength(1);
  expect(file.volumes[0]!.id).toBe(rows[0]!.id);
  expect(file.volumes[0]!.name).toBe('マスク 1');
  expect(file.source.serial).toBe(SAMPLE_SERIAL);
  expect(file.source.fileName).toBe('sample-office.bundle');
  expect((await maskProbe(a))?.status).toBe('ready');
  await a.shot('added');
});

test('FT-5046 アプリを開き直すと行が残っている。編集で名前を変え、パノラマをモザイク・点群をべた塗りにして保存すると、ファイルの name・panorama.method・pointCloud.method が替わり、形の項目は替わらない', async () => {
  test.setTimeout(8 * 60_000);
  const { app: a, path } = await openWithMask('FT-5046');
  await addMaskAtCenter(a);
  const [added] = await maskRows(a);
  const before = (await project(path)).volumes[0]!;

  await a.close();
  await a.launch();
  await a.openLeftSection('site');
  await bundleRow(a).getByTestId('instance-open').click();
  await waitBundleOpened(a);
  await openMaskSection(a);
  expect(await maskRows(a)).toEqual([added]);

  await a.testId('mask-row').first().getByTestId('mask-edit').click();
  await expect.poll(async () => (await session(a))?.kind ?? null, { timeout: 15_000 }).toBe('edit');
  await expect(op(a, 'hide-volume-ops-title')).toHaveText('マスクを編集');
  await mode(a, 'attributes');
  await op(a, 'hide-volume-name-input').fill('入口のマスク');
  await op(a, 'mask-attr-panorama-mosaic').click();
  await op(a, 'mask-attr-cloud-fill').click();
  await saveMaskSession(a);
  await expect(a.testId('mask-name')).toHaveText('入口のマスク');
  await expect(a.testId('mask-summary')).toHaveText('モザイク / べた塗り');
  const after = (await project(path)).volumes[0]!;
  expect(after.id).toBe(before.id);
  expect(after.name).toBe('入口のマスク');
  expect(after.panorama.method).toBe('mosaic');
  expect(after.pointCloud.method).toBe('fill');
  expect(shapeFields(after)).toEqual(shapeFields(before));
  await a.shot('edited');
});

test('FT-5047 スペースクリアのセッションの間は、マスクの「追加」と編集が押せない。マスクのセッションの間は、スペースクリアの「追加」と編集が押せない', async () => {
  test.setTimeout(8 * 60_000);
  const { app: a } = await openWithMask('FT-5047');
  await addMaskAtCenter(a);
  // スペースクリアの立体を 1 つ置く(行の編集のボタンを確かめるため)。
  await a.openSection('hideVolume');
  await a.testId('hide-volume-add').click();
  await expect.poll(async () => (await session(a))?.placed ?? null, { timeout: 15_000 }).toBe(false);
  // マスクの区画を開いた後でも、スペースクリアのセッションの題はスペースクリアの文言のまま(客の文言が漏れない)。
  await expect(op(a, 'hide-volume-ops-title')).toHaveText('スペースクリアを追加');
  const box = (await a.testId('view-canvas').boundingBox())!;
  await a.page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect.poll(async () => (await session(a))?.placed ?? null, { timeout: 15_000 }).toBe(true);
  await op(a, 'hide-volume-save').click();
  await expect(a.testId('hide-volume-row')).toHaveCount(1, { timeout: WAIT_MS });
  await expect.poll(async () => await session(a), { timeout: 15_000 }).toBeNull();

  // マスクのセッションの間: スペースクリアの「追加」と行の編集が押せない。
  await openMaskSection(a);
  await a.testId('mask-add').click();
  await a.testId('mask-add-volume').click();
  await expect.poll(async () => (await maskProbe(a))?.editing ?? null, { timeout: 15_000 }).toBe(true);
  await a.openSection('hideVolume');
  expect(await ariaDisabled(a.testId('hide-volume-add'))).toBe(true);
  expect(await ariaDisabled(a.testId('hide-volume-row').first().getByTestId('hide-volume-edit'))).toBe(true);
  const hideBefore = await a.testId('hide-volume-row').count();
  await a.testId('hide-volume-add').click({ force: true });
  expect((await session(a))?.kind).toBe('create');
  expect((await maskProbe(a))?.editing).toBe(true);
  expect(await a.testId('hide-volume-row').count()).toBe(hideBefore);
  await a.shot('mask-session');
  await openMaskSection(a);
  await op(a, 'hide-volume-cancel').click();
  await expect.poll(async () => await session(a), { timeout: 15_000 }).toBeNull();

  // スペースクリアのセッションの間: マスクの「追加」と行の編集が押せない。
  await a.openSection('hideVolume');
  await a.testId('hide-volume-add').click();
  await expect.poll(async () => (await session(a))?.placed ?? null, { timeout: 15_000 }).toBe(false);
  await openMaskSection(a);
  expect(await ariaDisabled(a.testId('mask-add'))).toBe(true);
  expect(await ariaDisabled(a.testId('mask-row').first().getByTestId('mask-edit'))).toBe(true);
  await a.testId('mask-add').click({ force: true });
  expect((await maskProbe(a))?.editing).toBe(false);
  await a.shot('hide-session');
});

test('FT-5048 チェックを付けて「削除」→ 確認 → 行が消え、ファイルの volumes が 0 件になる', async () => {
  test.setTimeout(6 * 60_000);
  const { app: a, path } = await openWithMask('FT-5048');
  await addMaskAtCenter(a);
  expect((await project(path)).volumes).toHaveLength(1);
  await a.testId('mask-row').first().getByTestId('mask-row-check').check();
  await a.testId('mask-delete-selected').click();
  await expect(a.testId('dialog')).toContainText('選んだ 1 件のマスクを削除します。');
  await a.testId('dialog-confirm').click();
  await expect(a.testId('dialog')).toHaveCount(0);
  await expect(a.testId('mask-row')).toHaveCount(0);
  await expect(a.testId('mask-empty')).toBeVisible();
  await expect.poll(async () => (await project(path)).volumes.length).toBe(0);
});

/** bundle-editor の形の見本(水平の矩形・垂直・自由の 3 つ)。部屋はサイト座標の x 50〜62・y 60〜68・z 0〜3。 */
const EDITOR_VOLUMES = [
  { id: 'be-h', name: '水平', shape: { type: 'rect', center: [53, 62], width: 1.5, depth: 1, rotationDeg: 0 }, zBottom: 0, zTop: 1, pointCloud: { method: 'cut', strengthCm: 5, fillColor: '#808080' }, panorama: { method: 'gaussian', strengthDeg: 1, fillColor: '#808080' } },
  { id: 'be-v', name: '垂直', orientation: 'vertical', plane: { origin: [56, 68], headingDeg: 0 }, shape: { type: 'rect', center: [0, 1.5], width: 1, depth: 1, rotationDeg: 0 }, zBottom: -0.1, zTop: 0.1, pointCloud: { method: 'cut', strengthCm: 5, fillColor: '#808080' }, panorama: { method: 'mosaic', strengthDeg: 1, fillColor: '#808080' } },
  { id: 'be-f', name: '自由', orientation: 'free', plane: { origin: [60, 62, 1], u: [1, 0, 0], w: [0, -0.6, 0.8] }, shape: { type: 'rect', center: [0, 0], width: 1, depth: 1, rotationDeg: 0 }, zBottom: -0.1, zTop: 0.1, pointCloud: { method: 'blur', strengthCm: 5, fillColor: '#808080' }, panorama: { method: 'fill', strengthDeg: 1, fillColor: '#000000' } },
] as const;

test('FT-5049 bundle-editor の形の見本(水平の矩形・垂直・自由の 3 つ)を隣に置いて開くと、3 行が出て輪郭が描かれる。垂直の区画の名前だけ変えて保存すると、3 つとも形の項目が元のまま', async () => {
  test.setTimeout(6 * 60_000);
  const { app: a, path } = await openWithMask('FT-5049', { project: (source) => ({ version: 3, source, volumes: EDITOR_VOLUMES, masks2d: [], export: {} }) });
  expect((await maskRows(a)).map((r) => r.name)).toEqual(['水平', '垂直', '自由']);
  expect((await maskProbe(a))?.rows.every((r) => r.readable)).toBe(true);
  await a.testId('mask-select-all').click();
  await a.testId('mask-show-outline-selected').click();
  await expect.poll(async () => (await maskProbe(a))?.outlines.map((o) => o.id).sort() ?? [], { message: '輪郭が 3 つ描かれない' }).toEqual(['be-f', 'be-h', 'be-v']);
  for (const o of (await maskProbe(a))!.outlines) expect(o.segments, o.id ?? '').toBeGreaterThan(0);
  await a.shot('outlines');
  // 輪郭を出している行に載せると、その輪郭だけ色が替わる(ホバーはマゼンタ、ほかはマスクの層の色。詳細設計 §62.28.5)。
  const colors = async (): Promise<Record<string, number>> => Object.fromEntries((await maskProbe(a))!.outlines.map((o) => [o.id ?? '', o.color]));
  const normal = await colors();
  expect(new Set(Object.values(normal)).size, '載せる前は 3 つとも同じ色').toBe(1);
  await a.testId('mask-row').nth(0).hover();
  await expect.poll(async () => (await maskProbe(a))?.hoverId ?? null, { timeout: 15_000 }).toBe('be-h');
  await expect.poll(async () => (await colors())['be-h'], { message: '載せた輪郭の色が替わらない', timeout: 15_000 }).not.toBe(normal['be-h']);
  const hovered = await colors();
  expect(hovered['be-v']).toBe(normal['be-v']);
  expect(hovered['be-f']).toBe(normal['be-f']);
  await a.shot('hover');
  await a.testId('mask-panel-head').hover();
  await expect.poll(async () => (await colors())['be-h'], { timeout: 15_000 }).toBe(normal['be-h']);
  const before = (await project(path)).volumes;

  await a.testId('mask-row').nth(1).getByTestId('mask-edit').click();
  await expect.poll(async () => (await session(a))?.kind ?? null, { timeout: 15_000 }).toBe('edit');
  await expect(op(a, 'hide-volume-ops-title')).toHaveText('マスクを編集');
  await mode(a, 'attributes');
  await op(a, 'hide-volume-name-input').fill('垂直の壁');
  await saveMaskSession(a);
  await expect(a.testId('mask-row').nth(1).getByTestId('mask-name')).toHaveText('垂直の壁');
  const after = (await project(path)).volumes;
  expect(after.map((v) => v.name)).toEqual(['水平', '垂直の壁', '自由']);
  for (let i = 0; i < 3; i++) expect(shapeFields(after[i]!), before[i]!.id).toEqual(shapeFields(before[i]!));
  // 触っていない区画は、処理の項目も元のまま。
  expect(after[0]).toEqual(before[0]);
  expect(after[2]).toEqual(before[2]);
});

test('FT-5050 別の serial の .mask.json を隣に置いて開くと、「別の bundle のプロジェクトです」が出て「追加」が押せず、ファイルは元のまま。「新しく始める」→ 確認で空の一覧になり、ファイルの source が見本のものになる', async () => {
  test.setTimeout(6 * 60_000);
  const { app: a, path } = await openWithMask('FT-5050', { project: (source) => ({ version: 3, source: { ...source, serial: 'other-serial-9999' }, volumes: [EDITOR_VOLUMES[0]], masks2d: [], export: {} }) });
  const original = readFileSync(maskJsonPath(path));
  await expect(a.testId('mask-mismatch')).toContainText('別の bundle のプロジェクトです');
  await expect(a.testId('mask-mismatch')).toContainText('serial');
  expect((await maskProbe(a))?.status).toBe('mismatch');
  expect(await ariaDisabled(a.testId('mask-add'))).toBe(true);
  await a.testId('mask-add').click({ force: true });
  expect((await maskProbe(a))?.editing).toBe(false);
  expect(readFileSync(maskJsonPath(path)).equals(original)).toBe(true);
  await a.shot('mismatch');

  await a.testId('mask-reset').click();
  await expect(a.testId('dialog')).toContainText('空のプロジェクトで置き換えます');
  await a.testId('dialog-confirm').click();
  await expect(a.testId('mask-empty')).toBeVisible({ timeout: WAIT_MS });
  await expect(a.testId('mask-mismatch')).toHaveCount(0);
  const file = await project(path);
  expect(file.source.serial).toBe(SAMPLE_SERIAL);
  expect(file.source.fileName).toBe('sample-office.bundle');
  expect(file.volumes).toEqual([]);
  expect(await ariaDisabled(a.testId('mask-add'))).toBe(false);
});

test("FT-5051 書き出し(panoLevels: 'doubling' の見本、区画 1 つ): 進み具合の行が出て、結果の行にファイル名が出る。出力とレポートができ、レポートでその区画が点を除きパノラマに当たっている(注意が無い)。書き出しの間、「追加」が押せない", async () => {
  test.setTimeout(8 * 60_000);
  const { app: a, output } = await openWithMask('FT-5051', { panoLevels: 'doubling' });
  await addMaskAtCenter(a);
  // 点群とパノラマの両方を処理する区画にする(既定のぼかす・切り取り)。
  const [placed] = await maskRows(a);
  expect(placed!.summary).toBe('ぼかす / 切り取り');
  await startExport(a);
  expect(await ariaDisabled(a.testId('mask-add'))).toBe(true);
  expect(await ariaDisabled(a.testId('mask-export'))).toBe(true);
  await a.shot('running');
  await expect(a.page.locator('[data-testid=mask-export-result][data-kind=done], [data-testid=mask-export-result][data-kind=failed]')).toBeVisible({ timeout: WAIT_MS });
  await expect(a.testId('mask-export-result')).toHaveAttribute('data-kind', 'done');
  await expect(a.testId('mask-export-message')).toContainText('書き出しました: masked.bundle');
  expect(existsSync(output)).toBe(true);
  expect(existsSync(reportOf(output))).toBe(true);
  // SiteVantage で置いた区画が書き出しに効いている(ビューアと CLI の座標が合っている): レポートのその区画で、除いた点が 1 つ以上、
  // 当たったパノラマが 1 枚以上(core の ReportVolume)。区画に点が無い・どのパノラマにも見えない注意(VOLUME_NO_POINTS・VOLUME_NOT_VISIBLE)が出ない。
  const report = JSON.parse(readFileSync(reportOf(output), 'utf8')) as { volumes: { id: string; removedPoints: number; panoramas: number }[]; warnings: { code: string }[] };
  expect(report.volumes.map((v) => v.id)).toEqual([placed!.id]);
  expect(report.volumes[0]!.removedPoints, '区画の中の点が除かれない').toBeGreaterThan(0);
  expect(report.volumes[0]!.panoramas, '区画がどのパノラマにも当たらない').toBeGreaterThan(0);
  expect(report.warnings.map((w) => w.code).filter((c) => c === 'VOLUME_NO_POINTS' || c === 'VOLUME_NOT_VISIBLE')).toEqual([]);
  await expect(a.testId('mask-export-warnings')).toHaveCount(0);
  expect(partials(output)).toEqual([]);
  expect(await ariaDisabled(a.testId('mask-add'))).toBe(false);
  await a.shot('done');
});

test('FT-5052 結果の行の「この bundle を開く」で、書き出した bundle が入口に足されて開き、データセットの一覧が出る', async () => {
  test.setTimeout(8 * 60_000);
  const { app: a, output } = await openWithMask('FT-5052', { panoLevels: 'doubling' });
  await addMaskAtCenter(a);
  await runExport(a, output);
  await expect(a.testId('mask-export-result')).toHaveAttribute('data-kind', 'done');
  await a.testId('mask-export-open').click();
  await a.openLeftSection('site');
  await expect(bundleRow(a)).toHaveCount(2, { timeout: WAIT_MS });
  const opened = bundleRow(a).filter({ hasText: 'masked' });
  await expect(opened).toHaveAttribute('data-state', 'open', { timeout: WAIT_MS });
  await expect(opened.getByTestId('bundle-path')).toContainText('masked.bundle');
  await expect(a.page.locator('[data-testid=dataset-list] [data-testid=dataset-row]')).toHaveCount(1, { timeout: WAIT_MS });
  await a.waitSettled();
  expect(await a.drawnPoints()).toBeGreaterThan(0);
  await a.shot('opened');
});

test('FT-5053 書き出しの途中で [取り消し]: 「書き出しを取りやめました」が出て、出力・レポート・出力先のフォルダの .partial・OS の一時フォルダの作業フォルダが残らない', async () => {
  test.setTimeout(8 * 60_000);
  const { app: a, output } = await openWithMask('FT-5053', { panoLevels: 'doubling' });
  await addMaskAtCenter(a);
  const before = workDirs();
  await startExport(a);
  await a.testId('mask-export-abort').click();
  await expect(a.testId('mask-export-result')).toHaveAttribute('data-kind', 'aborted', { timeout: WAIT_MS });
  await expect(a.testId('mask-export-message')).toHaveText('書き出しを取りやめました');
  await expect.poll(() => exportChildren(output), { message: '書き出しの子が残る', timeout: 30_000 }).toEqual([]);
  expect(existsSync(output)).toBe(false);
  expect(existsSync(reportOf(output))).toBe(false);
  expect(partials(output)).toEqual([]);
  // 書き出しの子の作業フォルダ(bundle-editor-<pid>-*。設計 §2.4)が残らない。
  await expect.poll(() => newWorkDirs(before), { message: '作業フォルダが残る', timeout: 30_000 }).toEqual([]);
  expect(await ariaDisabled(a.testId('mask-add'))).toBe(false);
  await a.shot('aborted');
});

test('FT-5054 書き出しの途中でアプリを終える: 出力・.partial・OS の一時フォルダの作業フォルダが残らず、子プロセス(node … export)が残っていない', async () => {
  test.setTimeout(8 * 60_000);
  const { app: a, output } = await openWithMask('FT-5054', { panoLevels: 'doubling' });
  await addMaskAtCenter(a);
  const before = workDirs();
  await startExport(a);
  await expect.poll(() => exportChildren(output).length, { message: '書き出しの子が見つからない', timeout: 30_000 }).toBeGreaterThan(0);
  await a.close();
  // 閉じたので後片付けでは閉じ直さず、作業フォルダだけを消す。
  app = null;
  await expect.poll(() => exportChildren(output), { message: '書き出しの子が残る', timeout: 30_000 }).toEqual([]);
  expect(existsSync(output)).toBe(false);
  expect(partials(output)).toEqual([]);
  await expect.poll(() => newWorkDirs(before), { message: '作業フォルダが残る', timeout: 30_000 }).toEqual([]);
  rmSync(a.workDir, { recursive: true, force: true });
});

test('FT-5055 SITE_VANTAGE_NODE に無いパスを入れて起こす: 「書き出し…」が押せず、ツールチップに理由。追加と保存は使える', async () => {
  test.setTimeout(6 * 60_000);
  const { app: a, path } = await openWithMask('FT-5055', { extraEnv: { [MASK_NODE_ENV]: '/nonexistent/site-vantage-node' } });
  await addMaskAtCenter(a);
  expect((await project(path)).volumes).toHaveLength(1);
  await expect.poll(async () => await ariaDisabled(a.testId('mask-export')), { timeout: WAIT_MS }).toBe(true);
  expect(await tooltip(a.testId('mask-export'))).toBe('書き出しに使う Node が見つかりません');
  await a.testId('mask-export').click({ force: true });
  await expect(a.testId('mask-export-progress')).toHaveCount(0);
  await expect(a.testId('mask-export-result')).toHaveCount(0);
  await a.shot('no-node');
});
