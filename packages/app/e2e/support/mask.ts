// マスクの機能試験の共通の手順(機能試験仕様 mask.yml、詳細設計 §73)。見本は e2e/mask.spec.ts(FT-5044〜FT-5055)。
// 区画の編集はスペースクリアのセッションを客として借りるので、操作パネルの data-testid はスペースクリアと同じ hide-volume-*(§62.28)。
// 書き出しの出力先は、保存のダイアログの代わりに SITE_VANTAGE_TEST_MASK_OUTPUT のパスを使う(main が起動のときに読むので、起動の前に決める)。
import { mkdirSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { expect } from '@playwright/test';
import type { MaskProbe } from '../../src/shared/test-probe.ts';
import { makeSampleBundle } from '../fake-ivion/sample-bundle.ts';
import { pickAt } from '../physics-helpers.ts';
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

/** bundle の隣のプロジェクトのファイル(<bundle 名>.mask.json。core の defaultProjectPath と同じ式)。 */
export function maskJsonPath(bundlePath: string): string {
  return join(dirname(bundlePath), `${basename(bundlePath).replace(/\.bundle$/i, '')}.mask.json`);
}

/** 隣の .mask.json を読む(無ければ reject)。 */
export async function readMaskJson(bundlePath: string): Promise<unknown> {
  return JSON.parse(await readFile(maskJsonPath(bundlePath), 'utf8')) as unknown;
}

export interface MaskBundleOptions extends Omit<LaunchOptions, 'caseId'> {
  /** 書き出しの出力先(SITE_VANTAGE_TEST_MASK_OUTPUT)。省けば作業フォルダの out/masked.bundle。 */
  readonly output?: string;
  /** 見本のパノラマの段の形(makeSampleBundle の panoLevels)。 */
  readonly panoLevels?: 'doubling';
  /** bundle の隣に置く .mask.json の中身(起こす前に書く)。引数は見本の bundle の識別(core の ProjectSource と同じ形)。 */
  readonly project?: (source: { readonly fileName: string; readonly size: number; readonly serial: string }) => unknown;
}

export interface MaskBundleApp extends BundleApp {
  /** 書き出しの出力先(起動のときに main へ渡したパス)。 */
  readonly output: string;
}

/**
 * 見本の bundle を書いて起こし、日本語にして「bundle を開く」で開く(落ち着くまで待つ)。出力先は試験の口で決めておく。
 * project を渡せば、起こす前に bundle の隣へ .mask.json を書く。
 */
export async function launchMaskBundle(caseId: string, o: MaskBundleOptions = {}): Promise<MaskBundleApp> {
  const { output: outputOpt, panoLevels, project, ...launch } = o;
  const sample = await makeSampleBundle(panoLevels === undefined ? {} : { panoLevels });
  const content = sample.bytes;
  const output = outputOpt ?? join(new AppHandle({ caseId }).workDir, 'out', 'masked.bundle');
  const extraEnv = { ...launch.extraEnv, [TEST_MASK_OUTPUT_ENV]: output };
  // 作業フォルダは launchWithBundle が消して作り直すので、出力先のフォルダと .mask.json は bundle を書いた後(起こす前)に作る。
  const beforeLaunch = (path: string): void => {
    mkdirSync(dirname(output), { recursive: true });
    if (project !== undefined) writeFileSync(maskJsonPath(path), JSON.stringify(project({ fileName: basename(path), size: content.byteLength, serial: sample.serial }), null, 2), 'utf8');
  };
  const opened = await launchWithBundle({ caseId, ...launch, extraEnv, content, beforeLaunch });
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
  await a.testId('mask-add').click();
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
