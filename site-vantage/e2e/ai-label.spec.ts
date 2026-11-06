// AI のラベル付けの見本(正常系 1 本。詳細設計 §15.11、機能設計 §14.5)。導入の記録と manifest を試験の置き場に置き、
// 偽の推論の部品(e2e/fake-inference/。色で切り出す)を Windows で直接の形として起動させ、偽 IVION の見本のサイト(ai-pano.ts。点群と同じ色の物を描いた
// 正距円筒)で、パノラマを選ぶ → 語の指示で実行 → 点群にラベルの色が付く → 保存 → 開き直しで戻る、を見る。ケース全部の実装と結果の記録は試験実行者の担当。
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { type AiRunProbe, RENDERER_AI_RUN_EXPRESSION } from '../src/shared/test-probe.ts';
import { writeFakeInstall } from './fake-inference/install.ts';
import { AI_COLORS, AI_OBJECT_POINTS, AI_POSE, AI_SITE_NAME, aiLabelSite } from './fake-ivion/ai-pano.ts';
import { FakeIvion } from './fake-ivion/server.ts';
import { AppHandle, REPO_ROOT } from './support/app.ts';
import { type Image, type Rect, type Rgb } from './support/pixels.ts';

/** ラベルの色の並びの先頭(src/renderer/ai/label-colors.ts の LABEL_COLORS[0] = #e53935)。最初のラベルはこの色になる。 */
const FIRST_LABEL_COLOR: Rgb = [0xe5, 0x39, 0x35];
const PROMPT = 'box';
const LABEL_NAME = 'Box ラベル';
const CASE_ID = 'ai-label-sample';

let fake: FakeIvion;
let app: AppHandle | null = null;

test.beforeEach(async () => {
  fake = await FakeIvion.start({ catalog: 'none', extraSites: [await aiLabelSite()] });
});

test.afterEach(async () => {
  await app?.cleanup();
  app = null;
  await fake.stop();
});

async function aiRun(a: AppHandle): Promise<AiRunProbe | null> {
  return a.page.evaluate((expr) => (0, eval)(expr) as AiRunProbe | null, RENDERER_AI_RUN_EXPRESSION);
}

/** 色 c から各チャネル tol の内の画素の数(数えない領域を除く)。 */
function countNear(image: Image, c: Rgb, tol: number, exclude: readonly Rect[]): number {
  let n = 0;
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      if (exclude.some((r) => x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height)) continue;
      const i = (y * image.width + x) * 3;
      if (Math.abs(image.rgb[i]! - c[0]) <= tol && Math.abs(image.rgb[i + 1]! - c[1]) <= tol && Math.abs(image.rgb[i + 2]! - c[2]) <= tol) n++;
    }
  }
  return n;
}

async function pixelsOf(a: AppHandle, c: Rgb): Promise<number> {
  const { image, exclude } = await a.canvasShot();
  return countNear(image, c, 24, exclude);
}

async function login(a: AppHandle): Promise<void> {
  await a.testId('login-start').click();
  let opened: string[] = [];
  await expect.poll(async () => (opened = await a.takeOpenedUrls()).length).toBe(1);
  fake.authorize(opened[0]!);
  await a.testId('site-list').waitFor();
}

/** サイトを開いて落ち着くのを待ち、AI の節が「使える」になるのを待つ。 */
async function openAiSite(a: AppHandle): Promise<void> {
  await a.openSite(AI_SITE_NAME);
  await a.waitSettled();
  await expect(a.testId('ai-label-section')).toHaveAttribute('data-state', 'usable');
  await a.openSection('aiLabel');
}

test('AI のラベル付けの見本 パノラマを選んで語の指示で実行し、物の点にラベルの色が付き、保存して開き直すと戻る', async () => {
  // 導入の置き場と筋書きは作業フォルダの下に置く(後片付けで作業フォルダごと消える。launchApp は作業フォルダを消すので使わない)。
  const workDir = join(REPO_ROOT, 'temp', 'site-vantage-ft', CASE_ID);
  rmSync(workDir, { recursive: true, force: true });
  mkdirSync(workDir, { recursive: true });
  const install = writeFakeInstall(workDir, { prompts: { [PROMPT]: { rgb: AI_COLORS.object, tolerance: 40 } }, loadingMs: 200 });
  const launched = new AppHandle({ caseId: CASE_ID, extraEnv: install.env });
  expect(launched.workDir).toBe(workDir);
  app = launched;
  await launched.launch();
  await launched.loginWithMandate(fake, fake.F1, 'inst1');
  await openAiSite(launched);
  await expect(launched.testId('ai-label-list-empty')).toBeVisible();
  // 中央パネルの上下の分割を解除して地図を隠し(機能設計 §58.4)、3D 表示を中央パネルの全部の高さにして色の画素を数える(分割の解除は設定に残る)。
  await launched.testId('pane-menu-top-left').click();
  await launched.testId('pane-menu-unsplit-center').click();
  await launched.waitSettled();
  await launched.shot('opened');
  // 物の点は元の色(緑)で、ラベルの色はまだ無い。
  const before = await pixelsOf(launched, FIRST_LABEL_COLOR);
  expect(await pixelsOf(launched, AI_COLORS.object), '物の点が画面に見えない').toBeGreaterThan(50);

  // パノラマの印(1 枚)を押して選ぶ。印の位置は試験の口の project で画面へ写す。
  await expect(launched.page.locator('label', { has: launched.testId('ai-label-target-all') })).toContainText(/（1 枚）|\(1\)/);
  const at = await launched.page.evaluate((p) => (globalThis as unknown as { __siteVantageTestRenderer: { project(p: unknown): { x: number; y: number } | null } }).__siteVantageTestRenderer.project(p), { x: AI_POSE.scs_location[0], y: AI_POSE.scs_location[1], z: AI_POSE.scs_location[2] });
  expect(at, 'パノラマの印が画面の外').not.toBeNull();
  const box = (await launched.testId('view-canvas').boundingBox())!;
  await launched.page.mouse.click(box.x + at!.x, box.y + at!.y);
  await expect(launched.page.locator('label', { has: launched.testId('ai-label-target-selected') })).toContainText(/（1 枚）|\(1\)/);

  // 語の指示と名前を入れて実行する。
  await launched.testId('ai-label-prompt').fill(PROMPT);
  await launched.testId('ai-label-name').fill(LABEL_NAME);
  await expect(launched.testId('ai-label-run')).toBeEnabled();
  await launched.testId('ai-label-run').click();
  await expect(launched.testId('ai-label-result')).toHaveAttribute('data-kind', 'saved');
  const run = await aiRun(launched);
  expect(run).not.toBeNull();
  expect(run!.done).toBe(1);
  expect(run!.total).toBe(1);
  expect(Object.values(run!.skipped).reduce((a, b) => a + b, 0)).toBe(0);
  // 物の点の大半にラベルが付き、物の外(壁)の点には付かない(縁の点は不明として外れる)。
  expect(run!.pointCount!).toBeGreaterThan(AI_OBJECT_POINTS * 0.6);
  expect(run!.pointCount!).toBeLessThanOrEqual(AI_OBJECT_POINTS);
  console.log(`ai-label: 点数 ${run!.pointCount} / 物の点 ${AI_OBJECT_POINTS}・候補 ${run!.candidates}`);
  expect(run!.pointsSha256).toMatch(/^[0-9a-f]{64}$/);

  // 一覧に 1 行、点群にラベルの色が付く。
  await expect(launched.testId('ai-label-row')).toHaveCount(1);
  await expect(launched.testId('ai-label-row-name')).toHaveText(LABEL_NAME);
  await expect(launched.testId('ai-label-row-points')).toContainText(run!.pointCount!.toLocaleString('en-US'));
  await launched.waitSettled();
  await expect.poll(() => pixelsOf(launched, FIRST_LABEL_COLOR), { message: 'ラベルの色が点群に付かない' }).toBeGreaterThan(before + 50);
  await launched.shot('labeled');

  // 開き直し: 同じ user-data で起こし直して同じサイトを開くと、ラベルが一覧と点群の色に戻る。
  await launched.close();
  await launched.launch();
  await launched.selectInstance('inst1');
  if ((await launched.testId('site-list').count()) === 0) await login(launched);
  await openAiSite(launched);
  await expect(launched.testId('ai-label-row')).toHaveCount(1);
  await expect(launched.testId('ai-label-row-name')).toHaveText(LABEL_NAME);
  await expect(launched.testId('ai-label-row-points')).toContainText(run!.pointCount!.toLocaleString('en-US'));
  await expect(launched.testId('ai-label-row-toggle')).toBeChecked();
  await expect.poll(() => pixelsOf(launched, FIRST_LABEL_COLOR), { message: '開き直した後にラベルの色が戻らない' }).toBeGreaterThan(before + 50);
  await launched.shot('restored');
});
