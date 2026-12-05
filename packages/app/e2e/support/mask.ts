// マスクの機能試験の共通の手順(機能試験仕様 mask.yml、詳細設計 §73)。見本は e2e/mask.spec.ts(FT-5044〜FT-5055)。
// 区画の編集はスペースクリアのセッションを客として借りるので、操作パネルの data-testid はスペースクリアと同じ hide-volume-*(§62.28)。
// 書き出しの出力先は、保存のダイアログの代わりに SITE_VANTAGE_TEST_MASK_OUTPUT のパスを使う(main が起動のときに読むので、起動の前に決める)。
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { type Locator, expect } from '@playwright/test';
import type { MaskPanoProbe, MaskProbe, PanoViewProbe } from '../../src/shared/test-probe.ts';
import { makeSampleBundle, makeSampleNvd } from '../fake-ivion/sample-bundle.ts';
import { pickAt } from '../physics-helpers.ts';
import { type Image, type Rect, type Rgb, decodePng } from './pixels.ts';
import { AppHandle, type LaunchOptions, WAIT_MS } from './app.ts';
import { type BundleApp, launchWithBundle, pressBundleOpen, waitBundleOpened } from './bundle.ts';
import { op, session } from './hide-volume.ts';

/** src/main/test-hooks.ts の TEST_MASK_OUTPUT_ENV と同じ名前(E2E は製品のコードを読み込まない)。 */
export const TEST_MASK_OUTPUT_ENV = 'SITE_VANTAGE_TEST_MASK_OUTPUT';
/** src/main/mask/mask-tools.ts の MASK_NODE_ENV と同じ名前。 */
export const MASK_NODE_ENV = 'SITE_VANTAGE_NODE';

/** 口 mask()(main の試験の口が parseMaskProbe で確かめた値)。読めなければ null。 */
export function maskProbe(a: AppHandle): Promise<MaskProbe | null> {
  return a.app.evaluate(() => (globalThis as unknown as { __siteVantageTest: { mask(): Promise<MaskProbe | null> } }).__siteVantageTest.mask());
}

/** bundle・NVD の隣のプロジェクトのファイル(<名前>.mask.json。core の defaultProjectPath と同じ式で .bundle・.nvd を外す。詳細設計 §75.1.6)。 */
export function maskJsonPath(bundlePath: string): string {
  return join(dirname(bundlePath), `${basename(bundlePath).replace(/\.(?:bundle|nvd)$/i, '')}.mask.json`);
}

/** 隣の .mask.json を読む(無ければ reject)。 */
export async function readMaskJson(bundlePath: string): Promise<unknown> {
  return JSON.parse(await readFile(maskJsonPath(bundlePath), 'utf8')) as unknown;
}

export interface MaskBundleOptions extends Omit<LaunchOptions, 'caseId'> {
  /** 書き出しの出力先(SITE_VANTAGE_TEST_MASK_OUTPUT)。省けば作業フォルダの out/masked.bundle(nvd のときは out/masked.nvd)。 */
  readonly output?: string;
  /** 見本のパノラマの段の形(makeSampleBundle の panoLevels)。nvd と一緒には渡せない(見本の NVD は常に 'doubling'。黙って捨てずに投げる)。 */
  readonly panoLevels?: 'doubling';
  /** 渡せば見本の bundle の代わりに見本の NVD(makeSampleNvd。gridmap はその引数)を sample-site.nvd として書く(詳細設計 §75.3)。 */
  readonly nvd?: { readonly gridmap?: boolean };
  /** bundle の隣に置く .mask.json の中身(起こす前に書く)。引数は見本の bundle の識別(core の ProjectSource と同じ形)。 */
  readonly project?: (source: { readonly fileName: string; readonly size: number; readonly serial: string }) => unknown;
}

export interface MaskBundleApp extends BundleApp {
  /** 書き出しの出力先(起動のときに main へ渡したパス)。 */
  readonly output: string;
}

/**
 * 見本の bundle(nvd を渡せば見本の NVD)を書いて起こし、日本語にして「bundle を開く」で開く(落ち着くまで待つ)。出力先は試験の口で決めておく。
 * project を渡せば、起こす前に bundle の隣へ .mask.json を書く。
 */
export async function launchMaskBundle(caseId: string, o: MaskBundleOptions = {}): Promise<MaskBundleApp> {
  const { output: outputOpt, panoLevels, project, nvd, ...launch } = o;
  if (nvd !== undefined && panoLevels !== undefined) throw new Error('launchMaskBundle: nvd と panoLevels は一緒に渡せません(見本の NVD の段の形は決まっている)');
  const sample = nvd !== undefined ? await makeSampleNvd(nvd) : await makeSampleBundle(panoLevels === undefined ? {} : { panoLevels });
  const content = sample.bytes;
  const output = outputOpt ?? join(new AppHandle({ caseId }).workDir, 'out', nvd !== undefined ? 'masked.nvd' : 'masked.bundle');
  const extraEnv = { ...launch.extraEnv, [TEST_MASK_OUTPUT_ENV]: output };
  // 作業フォルダは launchWithBundle が消して作り直すので、出力先のフォルダと .mask.json は bundle を書いた後(起こす前)に作る。
  const beforeLaunch = (path: string): void => {
    mkdirSync(dirname(output), { recursive: true });
    if (project !== undefined) writeFileSync(maskJsonPath(path), JSON.stringify(project({ fileName: basename(path), size: content.byteLength, serial: sample.serial }), null, 2), 'utf8');
  };
  const opened = await launchWithBundle({ caseId, ...launch, extraEnv, content, beforeLaunch, ...(nvd !== undefined ? { fileName: 'sample-site.nvd' } : {}) });
  await opened.app.setLanguage('ja');
  await pressBundleOpen(opened.app);
  await waitBundleOpened(opened.app);
  return { ...opened, output };
}

/** 右パネルの区画「マスク」を開き、プロジェクトのファイルを読み終える(状態が loading でなくなる)まで待つ。 */
export async function openMaskSection(a: AppHandle): Promise<void> {
  await a.openSection('mask');
  await expect(a.testId('mask-panel-head')).toBeVisible();
  await expect.poll(async () => (await maskProbe(a))?.status ?? 'off', { message: 'マスクのプロジェクトを読み終えない', timeout: WAIT_MS }).not.toMatch(/^(off|loading)$/);
}

/**
 * 「追加」→ 3D ビューの中央をクリック → 保存。中央が点群に当たらなければ、中央から外へ格子に探して最初に当たる点を押す。
 * 保存の後、一覧の行が 1 つ増え、客のセッションが終わるまで待つ。
 */
export async function addMaskAtCenter(a: AppHandle): Promise<void> {
  const before = await a.testId('mask-row').count();
  await expect(a.testId('mask-add')).not.toHaveAttribute('aria-disabled', 'true');
  // 「追加 ▾」のメニューの「区画(3D)」(詳細設計 §73.24.2)。
  await a.testId('mask-add').click();
  await a.testId('mask-add-volume').click();
  await expect.poll(async () => (await session(a))?.placed ?? null, { message: '置く前のセッションが始まらない', timeout: 15_000 }).toBe(false);
  const box = (await a.testId('view-canvas').boundingBox())!;
  const w = Math.floor(box.width);
  const h = Math.floor(box.height);
  let at: { x: number; y: number } | null = null;
  for (let r = 0; r <= 6 && at === null; r++) {
    for (let gy = -r; gy <= r && at === null; gy++) for (let gx = -r; gx <= r && at === null; gx++) {
      if (Math.max(Math.abs(gx), Math.abs(gy)) !== r) continue;
      const p = { x: Math.round(w / 2 + (gx * w) / 20), y: Math.round(h / 2 + (gy * h) / 20) };
      if ((await pickAt(a, p))?.kind === 'cloud') at = p;
    }
  }
  expect(at, '3D ビューの中央の近くに点群が無い').not.toBeNull();
  await a.page.mouse.click(box.x + at!.x, box.y + at!.y);
  await expect.poll(async () => (await session(a))?.placed ?? null, { message: 'クリックで区画が置かれない', timeout: 15_000 }).toBe(true);
  await saveMaskSession(a);
  await expect(a.testId('mask-row')).toHaveCount(before + 1, { timeout: WAIT_MS });
}

/** 操作パネルの保存を押し、客のセッションが終わるまで待つ。 */
export async function saveMaskSession(a: AppHandle): Promise<void> {
  await op(a, 'hide-volume-save').click();
  await expect.poll(async () => (await maskProbe(a))?.editing ?? null, { message: '保存でセッションが終わらない', timeout: WAIT_MS }).toBe(false);
}

/** 一覧の行(画面の並び順)。 */
export async function maskRows(a: AppHandle): Promise<{ readonly id: string; readonly name: string; readonly summary: string }[]> {
  const rows = a.testId('mask-row');
  const out: { id: string; name: string; summary: string }[] = [];
  for (let i = 0; i < (await rows.count()); i++) {
    const row = rows.nth(i);
    out.push({ id: (await row.getAttribute('data-id')) ?? '', name: (await row.getByTestId('mask-name').innerText()).trim(), summary: (await row.getByTestId('mask-summary').innerText()).trim() });
  }
  return out;
}

/**
 * 「書き出し…」を押し、結果の行(done か failed)が出るまで待つ。出力先は起動のときに SITE_VANTAGE_TEST_MASK_OUTPUT で渡したパスで、
 * output がそれと違えば(起こし直さないと替えられないので)落とす。
 */
export async function runExport(a: AppHandle, output: string): Promise<void> {
  expect(a.options.extraEnv?.[TEST_MASK_OUTPUT_ENV], '出力先は起動のときに SITE_VANTAGE_TEST_MASK_OUTPUT で渡す').toBe(output);
  const button = a.testId('mask-export');
  await expect(button).not.toHaveAttribute('aria-disabled', 'true');
  await button.click();
  await expect(a.page.locator('[data-testid=mask-export-result][data-kind=done], [data-testid=mask-export-result][data-kind=failed]')).toBeVisible({ timeout: WAIT_MS });
}

// ---- 段 4b: マスクのヘルパー・数え上げ・プレビュー(機能試験仕様 mask-preview.yml、詳細設計 §73.12〜§73.17) ----

/** main の試験の口 maskService()(ヘルパーの状態と子の pid。詳細設計 §73.12.6)。bundle を開いていなければ null。 */
export function maskService(a: AppHandle): Promise<{ readonly state: string; readonly pid: number | null } | null> {
  return a.app.evaluate(() => (globalThis as unknown as { __siteVantageTest: { maskService(): { state: string; pid: number | null } | null } }).__siteVantageTest.maskService());
}

/** main の試験の口 maskServiceKill()(今のヘルパーの子を SIGKILL で止める。子が無ければ偽)。 */
export function maskServiceKill(a: AppHandle): Promise<boolean> {
  return a.app.evaluate(() => (globalThis as unknown as { __siteVantageTest: { maskServiceKill(): boolean } }).__siteVantageTest.maskServiceKill());
}

/** 正規表現の特別な文字を逃がす(pgrep -f の型にパスをそのまま入れるため)。 */
export const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** bundle のパスを引数に持つマスクのヘルパーの子(node <CLI> mask-service <bundle>)の pid。型はこのケースの bundle の完全なパス(Linux の pgrep)。 */
export function helperChildren(bundlePath: string): number[] {
  let out = '';
  try {
    out = execFileSync('pgrep', ['-f', `mask-service.*${escapeRe(bundlePath)}`], { encoding: 'utf8' });
  } catch {
    return [];
  }
  return out.split('\n').filter((l) => l.trim() !== '').map(Number).filter((pid) => pid !== process.pid);
}

/** 区画 1 つの .mask.json(版 3)を書く project の関数を作る(launchMaskBundle の project に渡す)。 */
export const projectOf = (...volumes: readonly unknown[]) => (source: { readonly fileName: string; readonly size: number; readonly serial: string }): unknown => ({ version: 3, source, volumes, masks2d: [], export: {} });

/** 行の数の文(mask-count)。行が無ければ null。 */
export async function countText(a: AppHandle, row = 0): Promise<string | null> {
  const l = a.testId('mask-row').nth(row).getByTestId('mask-count');
  return (await l.count()) === 0 ? null : (await l.innerText()).trim();
}

/**
 * 行の数の文(mask-count)が替わるたびに覚える(MutationObserver)。「数え中」が短い間しか出ないので、ポーリングでなく DOM の替わりで拾う。
 * countTexts で覚えた文を古い順に読む(同じ文が続くときは 1 つ)。
 */
export async function recordCountTexts(a: AppHandle): Promise<void> {
  await a.page.evaluate(() => {
    const w = window as unknown as { __maskCountTexts?: string[]; __maskCountTimes?: number[] };
    w.__maskCountTexts = [];
    w.__maskCountTimes = [];
    const read = (): void => {
      const text = [...document.querySelectorAll('[data-testid=mask-count]')].map((e) => (e.textContent ?? '').trim()).join(' | ');
      const list = w.__maskCountTexts!;
      if (text !== '' && list[list.length - 1] !== text) {
        list.push(text);
        w.__maskCountTimes!.push(Date.now());
      }
    };
    new MutationObserver(read).observe(document.body, { subtree: true, childList: true, characterData: true });
    read();
  });
}

export function countTexts(a: AppHandle): Promise<string[]> {
  return a.page.evaluate(() => [...((window as unknown as { __maskCountTexts?: string[] }).__maskCountTexts ?? [])]);
}

/** countTexts の各文が出た時刻(ms。最初の文からの経過)。 */
export function countTextTimes(a: AppHandle): Promise<number[]> {
  return a.page.evaluate(() => {
    const t = (window as unknown as { __maskCountTimes?: number[] }).__maskCountTimes ?? [];
    return t.map((v) => v - (t[0] ?? v));
  });
}

/** レンダラのパノラマの表示の口(panoView。詳細設計 §43)。 */
export function panoView(a: AppHandle): Promise<PanoViewProbe> {
  return a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: { panoView(): PanoViewProbe | null } }).__siteVantageTestRenderer.panoView()!);
}

/** 上部の切り替えで、今の視点に近いパノラマへ入る(入り終えるまで待つ)。 */
export async function enterPano(a: AppHandle): Promise<void> {
  await expect.poll(async () => (await panoView(a)).panos, { message: 'パノラマが載らない', timeout: WAIT_MS }).toBeGreaterThan(0);
  await a.testId('view-kind-pano').click();
  await expect.poll(async () => (await panoView(a)).kind, { message: 'パノラマの表示に入らない', timeout: WAIT_MS }).toBe('pano');
}

/** パノラマの表示で、ドラッグで向きを yaw・pitch(度)へ変える(見ている向きの probe の値から、画面の縦の画角で割り戻す)。 */
export async function turnTo(a: AppHandle, yaw: number, pitch: number): Promise<void> {
  const box = (await a.testId('view-canvas').boundingBox())!;
  const look = (await panoView(a)).look!;
  const k = look.fov / box.height;
  const dyaw = ((yaw - look.yaw + 540) % 360) - 180;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await a.page.mouse.move(x, y);
  await a.page.mouse.down();
  for (let i = 1; i <= 10; i++) await a.page.mouse.move(x + (dyaw / k) * (i / 10), y + ((pitch - look.pitch) / k) * (i / 10));
  await a.page.mouse.up();
}

/** 3D ビューの画面の写し。 */
export async function viewImage(a: AppHandle): Promise<Image> {
  return decodePng(await a.testId('view-canvas').screenshot());
}

/** 画面の中央 5 × 5 画素の平均の色。 */
export async function centerColor(a: AppHandle): Promise<Rgb> {
  const img = await viewImage(a);
  const cx = Math.floor(img.width / 2);
  const cy = Math.floor(img.height / 2);
  const sum = [0, 0, 0];
  for (let y = cy - 2; y <= cy + 2; y++) for (let x = cx - 2; x <= cx + 2; x++) for (let k = 0; k < 3; k++) sum[k]! += img.rgb[(y * img.width + x) * 3 + k]!;
  return [sum[0]! / 25, sum[1]! / 25, sum[2]! / 25];
}

/** 2 色の RGB の距離。 */
export const colorDistance = (a: Rgb, b: Rgb): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** 条件に合う画素の数。 */
export function countPixels(img: Image, pick: (r: number, g: number, b: number) => boolean): number {
  let n = 0;
  for (let i = 0; i < img.rgb.length; i += 3) if (pick(img.rgb[i]!, img.rgb[i + 1]!, img.rgb[i + 2]!)) n++;
  return n;
}

/** 2 枚の写しで、RGB の差の和が threshold を越える画素の数と外接矩形。 */
export function changedPixels(a: Image, b: Image, threshold = 40): { readonly count: number; readonly bounds: Rect | null } {
  let count = 0;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < a.height; y++)
    for (let x = 0; x < a.width; x++) {
      const i = (y * a.width + x) * 3;
      if (Math.abs(a.rgb[i]! - b.rgb[i]!) + Math.abs(a.rgb[i + 1]! - b.rgb[i + 1]!) + Math.abs(a.rgb[i + 2]! - b.rgb[i + 2]!) <= threshold) continue;
      count++;
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
  return { count, bounds: count === 0 ? null : { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 } };
}

/** プレビューの入切の aria-pressed を on にそろえる(違えば押す)。 */
export async function setToggle(a: AppHandle, id: 'mask-toggle-pano-preview' | 'mask-toggle-overlay' | 'mask-toggle-cloud-preview', on: boolean): Promise<void> {
  const t = a.testId(id);
  if (((await t.getAttribute('aria-pressed')) === 'true') !== on) await t.click();
  await expect(t).toHaveAttribute('aria-pressed', String(on));
}

// ---- 段 4c: パノラマの 2D マスク(機能試験仕様 mask-pano.yml、詳細設計 §73.18〜§73.25) ----

/** レンダラのパノラマの 2D マスクの口(maskPano。§73.25)。 */
export function maskPano(a: AppHandle): Promise<MaskPanoProbe> {
  return a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: { maskPano(): MaskPanoProbe | null } }).__siteVantageTestRenderer.maskPano()!);
}

/** 今のパノラマの緯度・経度が写る、描く面の CSS px(口 maskPanoScreen。写らなければ null)。 */
export function panoScreen(a: AppHandle, lat: number, lon: number): Promise<readonly [number, number] | null> {
  return a.page.evaluate(([la, lo]) => (globalThis as unknown as { __siteVantageTestRenderer: { maskPanoScreen(lat: number, lon: number): readonly [number, number] | null } }).__siteVantageTestRenderer.maskPanoScreen(la!, lo!), [lat, lon]);
}

/**
 * パノラマの表示のまま、そのパノラマを開く(口 panoOpen。PanoViewService.open)。置いている間のクリックは印の上でもマスクの点になる(§73.23.2)ので、
 * パノラマを移るのに印を押せない。移り終えるまで待つ。
 */
export async function openPanoById(a: AppHandle, imageId: number): Promise<void> {
  const ok = await a.page.evaluate((id) => (globalThis as unknown as { __siteVantageTestRenderer: { panoOpen(id: number): Promise<boolean> } }).__siteVantageTestRenderer.panoOpen(id), imageId);
  expect(ok, `パノラマ ${imageId} を開けない`).toBe(true);
  await expect.poll(async () => { const p = await panoView(a); return p.kind === 'pano' && !p.loading ? p.currentId : null; }, { message: 'パノラマを移らない', timeout: WAIT_MS }).toBe(imageId);
}

/** 区画「マスク」の「追加 ▾」→ 項目を押す(メニューを開いて押す)。 */
export async function pickAddMenu(a: AppHandle, item: 'mask-add-volume' | 'mask-add-pano-rect' | 'mask-add-pano-polygon'): Promise<Locator> {
  await a.testId('mask-add').click();
  await expect(a.testId('mask-add-menu')).toBeVisible();
  const l = a.testId(item);
  await l.click();
  return l;
}

/** 「パノラマに描く(矩形・多角形)」でセッションを始める(置く前のセッションが出るまで待つ)。 */
export async function startPanoMask(a: AppHandle, tool: 'rect' | 'polygon'): Promise<void> {
  await expect(a.testId('mask-add')).not.toHaveAttribute('aria-disabled', 'true');
  await pickAddMenu(a, tool === 'rect' ? 'mask-add-pano-rect' : 'mask-add-pano-polygon');
  await expect.poll(async () => (await maskPano(a)).session, { message: 'パノラマのマスクのセッションが始まらない', timeout: 15_000 }).toMatchObject({ kind: 'create', tool, points: 0, shape: null });
  await expect(op(a, 'mask-pano-guide')).toBeVisible({ timeout: 15_000 });
}

/** 描く面の中央からのずれ(px)の位置をクリックする。続くクリックがダブルクリックにならないよう、押した後に少し待つ。 */
export async function clickView(a: AppHandle, dx: number, dy: number): Promise<{ readonly x: number; readonly y: number }> {
  const box = (await a.testId('view-canvas').boundingBox())!;
  const x = Math.round(box.width / 2 + dx);
  const y = Math.round(box.height / 2 + dy);
  await a.page.mouse.click(box.x + x, box.y + y);
  await a.page.waitForTimeout(500);
  return { x, y };
}

/** パノラマのマスクの操作パネルのモードを替える(押せる所まで「すべて表示」を開く)。 */
export async function panoMode(a: AppHandle, m: 'move' | 'shape' | 'attributes'): Promise<void> {
  const b = op(a, `mask-pano-mode-${m}`);
  if ((await b.count()) === 0 || !(await b.isVisible())) await op(a, 'mask-pano-mode-expand').click();
  await b.click();
  await expect.poll(async () => (await maskPano(a)).session?.mode ?? null, { timeout: 10_000 }).toBe(m);
}

/** 操作パネルの[保存]を押し、パノラマのマスクのセッションが終わるまで待つ。 */
export async function savePanoMask(a: AppHandle): Promise<void> {
  await expect(op(a, 'mask-pano-save')).not.toHaveAttribute('aria-disabled', 'true');
  await op(a, 'mask-pano-save').click();
  await expect.poll(async () => (await maskPano(a)).session, { message: '保存でセッションが終わらない', timeout: WAIT_MS }).toBeNull();
}

/** パノラマのマスクの行(画面の並び順)。 */
export async function maskPanoRows(a: AppHandle): Promise<{ readonly id: string; readonly name: string; readonly summary: string; readonly place: string }[]> {
  const rows = a.testId('mask-pano-row');
  const out: { id: string; name: string; summary: string; place: string }[] = [];
  for (let i = 0; i < (await rows.count()); i++) {
    const row = rows.nth(i);
    out.push({
      id: (await row.getAttribute('data-id')) ?? '',
      name: (await row.getByTestId('mask-pano-name').innerText()).trim(),
      summary: (await row.getByTestId('mask-pano-summary').innerText()).trim(),
      place: (await row.getByTestId('mask-pano-place').innerText()).trim(),
    });
  }
  return out;
}
