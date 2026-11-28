// 機能試験 FT-1100〜FT-1114(test-functional/mesh.yml。箱の中の点群のメッシュ化)。共通の手順は test-functional.md §2.9(手順 I・MB・MP・MR・SD、口 R・P)。
// 環境 I(inference/.venv の本物の面張り。深度推定・写り込みのマスク・指摘は tests/fakes/run.py の偽)で流す。見本(mesh.spec.ts)と同じく、時間を縮めるため
// Mesh 部屋の点の間隔を 3 cm、ボクセルを 5 cm にする(FT-1110 は既定のボクセル 2 cm を読むだけなので変えない)。重い面張りは 1 本の test で 1 回起こし、
// 同じ結果で見られるケースを束ねる(題の ID が主のケース。束ねたケースは test の前のコメントに書く)。
// GPU(CUDA)の無いホストでは、gpu の形でも推論の部品の調べが機器を返さないので、穴の補完と指摘が noGpu・noSentenceTier で飛ぶ。
// それに依る期待(FT-1100 の飛ばす段階が無い・FT-1104 の補完の面が 0 より多い)は判定できないとして annotation の blocked に残し、確かめない。
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { cropButton, toggleCrop } from './support/crop.ts';
import { D, shotOf, waitStill } from './support/ft.ts';
import { printMeshFailure } from './support/mesh.ts';
import {
  type MeshCase,
  clickCanvas,
  half,
  meshLayer,
  selectablePixels,
  meshRun,
  openConditions,
  openMesh,
  readPly,
  restartMesh,
  resultText,
  runMesh,
  savedDefaults,
  selectedFaces,
  startMeshCase,
  statsNumbers,
  stubSaveDialogCapture,
  waitMeshResult,
} from './support/mesh-ft.ts';
import { decodePng } from './support/pixels.ts';
import { WAIT_MS } from './support/app.ts';

const SPACING = 0.03;
const VOXEL = '0.05';
const RUN_MS = 1_800_000;

let cur: MeshCase | null = null;

test.afterEach(async ({}, info) => {
  if (cur !== null && info.status !== info.expectedStatus) await printMeshFailure(cur.app, cur.workDir);
  await cur?.app.cleanup();
  await cur?.fake.stop();
  cur = null;
});

/** GPU の要る段階が飛ぶか(この環境の推論の部品の調べが機器を返さないとき)。 */
const noGpuPlan = async (c: MeshCase): Promise<boolean> => (await c.app.testId('mesh-plan').innerText()).includes('GPU が無い');
const blocked = (what: string): void => {
  test.info().annotations.push({ type: 'blocked', description: what });
  console.log(`blocked: ${what}`);
};
/** select の選ばれている項目の文字。 */
const selectedLabel = (c: MeshCase, id: string): Promise<string> => c.app.testId(id).evaluate((s: HTMLSelectElement) => s.options[s.selectedIndex]?.text.trim() ?? '');
const optionValues = (c: MeshCase, id: string): Promise<string[]> => c.app.testId(id).evaluate((s: HTMLSelectElement) => [...s.options].map((o) => o.value));

/** 範囲を決めた部屋で、ボクセルを見本の 5 cm にしてから手順 MR。 */
async function prepareAndRun(c: MeshCase): Promise<void> {
  await openMesh(c.app);
  await openConditions(c.app);
  await c.app.testId('mesh-voxel').selectOption(VOXEL);
  await runMesh(c.app, RUN_MS);
}

async function meshDisplay(c: MeshCase): Promise<void> {
  await c.app.testId('mesh-display-mesh').click();
  await expect(c.app.testId('mesh-display-mesh')).toHaveClass(/\bon\b/);
  await c.app.waitSettled();
  await waitStill(c.app);
}

/** 手順 MP の画素を 1 つ選んで Delete で削り、削った数を返す。 */
async function deleteOneRegion(c: MeshCase, at: { x: number; y: number }): Promise<number> {
  if (!(await c.app.testId('mesh-select-mode').evaluate((b) => b.classList.contains('on')))) await c.app.testId('mesh-select-mode').click();
  await clickCanvas(c.app, at);
  await expect.poll(() => selectedFaces(c.app)).toBeGreaterThan(0);
  const n = await selectedFaces(c.app);
  await c.app.page.keyboard.press('Delete');
  await expect(c.app.testId('mesh-selected')).toHaveCount(0);
  return n;
}

async function save(c: MeshCase, name: string): Promise<void> {
  await c.app.testId('mesh-save').click();
  await c.app.testId('mesh-save-name').fill(name);
  await c.app.testId('mesh-save-submit').click();
}

async function waitOp(c: MeshCase): Promise<void> {
  await expect(c.app.testId('mesh-op')).toHaveCount(0, { timeout: WAIT_MS });
}

test('FT-1101 推論の部品を導入していない PC ではメッシュ化の節と見比べが出ない', async () => {
  test.setTimeout(10 * 60_000);
  cur = await startMeshCase('ft-1101', { kind: 'single', spacing: SPACING, variant: null, crop: false });
  const a = cur.app;
  expect(await a.drawnPoints()).toBeGreaterThan(0);
  await toggleCrop(a.page, true);
  await expect(a.testId('view-cropping')).toBeVisible({ timeout: WAIT_MS });
  await a.waitSettled();
  for (const id of ['mesh-section', 'mesh-run', 'mesh-compare', 'mesh-compare-canvas']) expect(await a.testId(id).count(), id).toBe(0);
  await expect(a.testId('view-cropping')).toBeVisible();
  console.log(`drawn (cropped): ${await a.drawnPoints()}`);
  console.log(`renderer: ${await a.webglRenderer()}`);
});

test('FT-1100 節に推論の部品の形と段階の予定が出て、クロップ中だけ「この範囲をメッシュ化」を押せる', async () => {
  test.setTimeout(10 * 60_000);
  cur = await startMeshCase('ft-1100', { kind: 'single', spacing: SPACING, variant: 'gpu', crop: false });
  const a = cur.app;
  await openMesh(a);
  await expect(a.testId('mesh-section')).toHaveAttribute('data-state', 'usable');
  await expect(a.testId('mesh-status')).toContainText('GPU を使う');
  await expect(a.testId('mesh-status')).toContainText('Windows');
  await expect(a.testId('mesh-range-crop')).toHaveText('クロップの箱で範囲を決めます');
  await expect(a.testId('mesh-run')).toBeDisabled();
  await expect(a.testId('mesh-run-block')).not.toHaveText('');
  const plan = (await a.testId('mesh-plan').innerText()).split('\n').map((s) => s.trim()).filter((s) => s !== '');
  console.log(`plan: ${JSON.stringify(plan)}`);
  const stageNames = ['読み取り', '間引き', '面張り', '膜の削除', '穴の補完', '切り落とし', '色付け', '指摘'];
  for (const s of stageNames) await expect(a.testId('mesh-plan')).toContainText(s);
  expect(await a.testId('mesh-plan').locator('[data-testid^="mesh-plan-"]:not([data-testid="mesh-plan-mask"])').count()).toBe(8);
  if (await noGpuPlan(cur)) blocked('FT-1100 の「飛ばす印の付いた段階が無い」: GPU の無いホストで穴の補完・指摘が飛ぶ(→ GPU なし)');
  else expect(await a.testId('mesh-plan').locator('.skip').count()).toBe(0);

  // クロップを入れると、口 C の box の 3 辺が範囲に出て押せる。
  await toggleCrop(a.page, true);
  await expect(a.testId('view-cropping')).toBeVisible({ timeout: WAIT_MS });
  const box = (await a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: { crop(): { box: { size: number[] } | null } | null } }).__siteVantageTestRenderer.crop()))?.box;
  expect(box).toBeTruthy();
  await expect(a.testId('mesh-range')).toHaveText(`${box!.size[0]!.toFixed(2)} × ${box!.size[1]!.toFixed(2)} × ${box!.size[2]!.toFixed(2)} m`);
  await expect(a.testId('mesh-run')).toBeEnabled({ timeout: WAIT_MS });

  // 切ると押せなくなる。
  await toggleCrop(a.page, false);
  await expect(a.testId('mesh-range-crop')).toBeVisible();
  await expect(a.testId('mesh-run')).toBeDisabled();
});

test('FT-1110 条件を変えると保存され、再起動しても引き継がれ、穴の補完を切ると段階の予定に飛ばす旨が出る', async () => {
  test.setTimeout(15 * 60_000);
  cur = await startMeshCase('ft-1110', { kind: 'single', spacing: SPACING, variant: 'gpu', crop: true });
  const c = cur;
  await openMesh(c.app);
  await openConditions(c.app);
  expect([await selectedLabel(c, 'mesh-voxel'), await selectedLabel(c, 'mesh-depth'), await selectedLabel(c, 'mesh-density'), await selectedLabel(c, 'mesh-distance')]).toEqual(['2 cm', '自動', '1 %', '5 cm']);
  await expect(c.app.testId('mesh-hole-fill')).toBeChecked();
  // 選べる値は §16.6 の範囲と刻みの内だけ。
  expect((await optionValues(c, 'mesh-voxel')).map(Number)).toEqual([0.01, 0.02, 0.03, 0.04, 0.05, 0.06, 0.07, 0.08, 0.09, 0.1]);
  expect(await optionValues(c, 'mesh-depth')).toEqual(['auto', '9', '10', '11', '12']);
  expect((await optionValues(c, 'mesh-density')).map(Number)).toEqual(Array.from({ length: 21 }, (_, i) => i * 0.5));
  expect((await optionValues(c, 'mesh-distance')).map(Number)).toEqual(Array.from({ length: 20 }, (_, i) => (i + 1) / 100));

  await c.app.testId('mesh-voxel').selectOption('0.03');
  await c.app.testId('mesh-depth').selectOption('10');
  await c.app.testId('mesh-density').selectOption('2');
  await c.app.testId('mesh-distance').selectOption('0.08');
  await c.app.testId('mesh-hole-fill').uncheck();
  const gpuMissing = await noGpuPlan(c);
  if (gpuMissing) blocked('FT-1110 の「穴の補完を切ると飛ばす理由が条件で切った」: GPU の無いホストでは理由が GPU が無いのまま(→ GPU なし)');
  else await expect(c.app.testId('mesh-plan-holes')).toHaveText(/穴の補完 — 条件で切った/);
  await expect(c.app.testId('mesh-plan-holes')).toHaveClass(/skip/);
  await c.app.page.waitForTimeout(1_000);

  await restartMesh(c, true);
  await openMesh(c.app);
  await openConditions(c.app);
  expect([await selectedLabel(c, 'mesh-voxel'), await selectedLabel(c, 'mesh-depth'), await selectedLabel(c, 'mesh-density'), await selectedLabel(c, 'mesh-distance')]).toEqual(['3 cm', '10', '2 %', '8 cm']);
  await expect(c.app.testId('mesh-hole-fill')).not.toBeChecked();
  if (!gpuMissing) await expect(c.app.testId('mesh-plan-holes')).toHaveText(/穴の補完 — 条件で切った/);
  await expect(c.app.testId('mesh-plan-holes')).toHaveClass(/skip/);
});

// 束ねたケース: FT-1102(実行の進み)・FT-1103(統計と表示の切り替え)・FT-1104(印)・FT-1105(見比べ)。
test('FT-1102 実行すると段階の名前と済んだ段階の数が進み、終わると未保存の結果が出る(FT-1103・FT-1104・FT-1105 を束ねる)', async () => {
  test.setTimeout(RUN_MS + 20 * 60_000);
  cur = await startMeshCase('ft-1102', { kind: 'single', spacing: SPACING, variant: 'gpu', crop: true });
  const c = cur;
  const a = c.app;
  const v0 = (await shotOf(a)).image;
  await openMesh(a);
  await openConditions(a);
  await a.testId('mesh-voxel').selectOption(VOXEL);
  const gpuMissing = await noGpuPlan(c);

  // ---- FT-1102 ----
  await a.testId('mesh-run').click();
  await expect(a.testId('mesh-progress')).toBeVisible({ timeout: WAIT_MS });
  const seen: { text: string; stage: string | null; read: number }[] = [];
  const deadline = Date.now() + RUN_MS;
  let checkedDisabled = false;
  while ((await a.testId('mesh-result').count()) === 0 && (await a.testId('mesh-failure').count()) === 0 && Date.now() < deadline) {
    const text = (await a.testId('mesh-stage').count()) > 0 ? await a.testId('mesh-stage').innerText().catch(() => '') : '';
    const r = await meshRun(a);
    seen.push({ text, stage: r?.stage ?? null, read: r?.readPoints ?? 0 });
    if (!checkedDisabled && (await a.testId('mesh-progress').count()) > 0) {
      expect(await a.testId('mesh-run').count()).toBe(0);
      await expect(a.testId('mesh-cancel')).toBeVisible();
      for (const id of ['mesh-voxel', 'mesh-depth', 'mesh-density', 'mesh-distance', 'mesh-hole-fill']) {
        if ((await a.testId(id).count()) > 0) await expect(a.testId(id), id).toBeDisabled();
      }
      checkedDisabled = true;
    }
    await a.page.waitForTimeout(1_000);
  }
  console.log(`progress: ${JSON.stringify(seen.filter((s, i) => i === 0 || s.text !== seen[i - 1]!.text))}`);
  await waitMeshResult(a, 60_000);
  const run0 = await meshRun(a);
  console.log(`plan: ${JSON.stringify(run0?.plan)}`);
  // 「済んだ段階 / 行う段階の数」(機能設計 §16.10.2。飛ばす段階は数に入れない)。
  const runStages = (run0?.plan ?? []).filter((p) => p.state === 'run').length;
  const parsed = seen.map((s) => /(\d+) \/ (\d+) 段階/.exec(s.text)).filter((m) => m !== null);
  expect(parsed.length).toBeGreaterThan(0);
  for (const m of parsed) expect(Number(m![2])).toBe(runStages);
  const doneCounts = parsed.map((m) => Number(m![1]));
  for (let i = 1; i < doneCounts.length; i++) expect(doneCounts[i]!).toBeGreaterThanOrEqual(doneCounts[i - 1]!);
  expect(seen.some((s) => s.read > 0)).toBe(true);
  await expect(a.testId('mesh-section')).toHaveAttribute('data-state', 'done');
  await expect(a.testId('mesh-result-name')).toHaveText('未保存');
  const run = await meshRun(a);
  expect(run!.state).toBe('done');
  const layer0 = await meshLayer(a);
  expect(layer0!.faces).toBeGreaterThan(0);
  for (const id of ['mesh-voxel', 'mesh-depth', 'mesh-density', 'mesh-distance', 'mesh-hole-fill']) await expect(a.testId(id), id).toBeEnabled();

  // ---- FT-1103 ----
  await expect(a.testId('mesh-display-overlay')).toHaveClass(/\bon\b/);
  expect(await a.testId('mesh-opacity').inputValue()).toBe('0.5');
  const stats = await resultText(a);
  console.log(`stats: ${stats}`);
  expect(stats).toMatch(/使った点 [\d,]+\(代表 [\d,]+\)/);
  expect(statsNumbers(stats).faces).toBe(layer0!.faces);
  expect(stats).toMatch(/削った面 密度 \d+・膜 \d+・人 0\([\d.]+%\)/);
  expect(stats).toMatch(/補った面 \d+\([\d.]+%\)/);
  const depth = /自動\((\d+)\)/.exec(stats);
  expect(depth, '深さの自動').not.toBeNull();
  expect(Number(depth![1])).toBeGreaterThanOrEqual(9);
  expect(Number(depth![1])).toBeLessThanOrEqual(12);
  if (gpuMissing) expect(stats).toContain('飛ばした段階');
  // 統計の「飛ばしたパノラマ」と「条件」(データセットの名前・推論の部品の形・実行した日時。機能設計 §16.8.2)。
  expect(stats).toContain('飛ばしたパノラマ: 膜の判定 ');
  expect(stats).toMatch(/条件: ボクセル \d+ cm・Poisson 法の深さ 自動\(\d+\)・/);
  expect(stats).toContain('データセット: mesh-room');
  expect(stats).toMatch(/実行: \d{4}-\d{2}-\d{2} \d{2}:\d{2}・GPU を使う/);
  await a.waitSettled();
  await waitStill(a);
  const s1 = (await shotOf(a)).image;
  await a.testId('mesh-display-cloud').click();
  await waitStill(a);
  const s2 = (await shotOf(a)).image;
  expect((await meshLayer(a))?.faces).toBe(layer0!.faces);
  await a.testId('mesh-display-mesh').click();
  await waitStill(a);
  const s3 = (await shotOf(a)).image;
  expect((await meshLayer(a))?.faces).toBe(layer0!.faces);
  await a.testId('mesh-display-overlay').click();
  await waitStill(a);
  const s4 = (await shotOf(a)).image;
  await a.testId('mesh-opacity').selectOption('1');
  await waitStill(a);
  const s5 = (await shotOf(a)).image;
  expect((await meshLayer(a))?.faces).toBe(layer0!.faces);
  console.log(`D: s1-s2 ${D(s1, s2).toFixed(2)} s2-s3 ${D(s2, s3).toFixed(2)} s1-s4 ${D(s1, s4).toFixed(2)} s4-s5 ${D(s4, s5).toFixed(2)}`);
  expect(D(s1, s2)).toBeGreaterThanOrEqual(2);
  expect(D(s2, s3)).toBeGreaterThanOrEqual(2);
  expect(D(s1, s4)).toBeLessThanOrEqual(0.5);
  expect(D(s4, s5)).toBeGreaterThan(0);
  await a.testId('mesh-opacity').selectOption('0.5');

  // ---- FT-1104 ----
  await meshDisplay(c);
  const names = { far: '点群から離れた面', filled: '補完で足した面', suspect: '塞いだ疑いが残る面', pointed: '指摘' } as const;
  const layer = (await meshLayer(a))!;
  console.log(`marks: ${JSON.stringify(layer.marks)}`);
  for (const k of ['far', 'filled', 'suspect', 'pointed'] as const) {
    await expect(a.testId(`mesh-mark-${k}`)).toContainText(names[k]);
    await expect(a.testId(`mesh-mark-${k}`).locator('input[type="checkbox"]')).toBeChecked();
    await expect(a.testId(`mesh-mark-count-${k}`)).toHaveText(String(layer.marks[k]));
  }
  if (gpuMissing) blocked('FT-1104 の「filled が 0 より大きい」「指摘の一覧」: GPU の無いホストで穴の補完・指摘が飛ぶ(→ GPU なし)');
  else expect(layer.marks.filled).toBeGreaterThan(0);
  if (layer.marks.pointed > 0) expect(await a.testId('mesh-pointed-list').locator('button').count()).toBeGreaterThan(0);
  // 切って戻す印: 補完の面が無いときは数のある別の印で見る(手順は filled)。
  const kind = layer.marks.filled > 0 ? 'filled' : (['far', 'suspect', 'pointed'] as const).find((k) => layer.marks[k] > 0) ?? null;
  if (kind === null) {
    blocked('FT-1104 の印の入切の画: どの印も 0 個');
  } else {
    if (kind !== 'filled') blocked(`FT-1104 の入切の画は filled が 0 のため ${kind} で見た`);
    const m0 = (await shotOf(a)).image;
    await a.testId(`mesh-mark-${kind}`).locator('input[type="checkbox"]').uncheck();
    await waitStill(a);
    const m1 = (await shotOf(a)).image;
    await expect(a.testId(`mesh-mark-count-${kind}`)).toHaveText(String(layer.marks[kind]));
    expect((await meshLayer(a))!.marks).toEqual(layer.marks);
    await a.testId(`mesh-mark-${kind}`).locator('input[type="checkbox"]').check();
    await waitStill(a);
    const m2 = (await shotOf(a)).image;
    console.log(`marks D: m0-m1 ${D(m0, m1).toFixed(3)} m0-m2 ${D(m0, m2).toFixed(3)}`);
    expect(D(m0, m1)).toBeGreaterThan(0);
    expect(D(m0, m2)).toBeLessThanOrEqual(0.5);
  }

  // ---- FT-1105 ----
  const before = (await shotOf(a)).image;
  const result = a.testId('mesh-result');
  await result.getByTestId('mesh-compare').click();
  await expect(a.testId('mesh-compare-canvas')).toBeVisible({ timeout: WAIT_MS });
  await expect(a.testId('mesh-compare-loading')).toHaveCount(0, { timeout: WAIT_MS });
  // 中央パネルが見比べの画面に替わる(見比べの canvas が 3D 表示の canvas を覆う)。
  const vb = (await a.testId('view-canvas').boundingBox().catch(() => null));
  const mb = (await a.testId('mesh-compare-canvas').boundingBox())!;
  if (vb !== null) expect(mb.width * mb.height, `見比べ ${JSON.stringify(mb)} 3D ${JSON.stringify(vb)}`).toBeGreaterThanOrEqual(vb.width * vb.height * 0.5);
  await expect(a.testId('mesh-compare-index')).toHaveText('1 / 3');
  const cmp = a.testId('mesh-compare-canvas');
  const cshot = async () => decodePng(await cmp.screenshot());
  await a.testId('mesh-compare-side').click();
  await a.page.waitForTimeout(1_000);
  const side0 = await cshot();
  const cb = (await cmp.boundingBox())!;
  await a.page.mouse.move(cb.x + cb.width * 0.25, cb.y + cb.height / 2);
  await a.page.mouse.down();
  await a.page.mouse.move(cb.x + cb.width * 0.25 + 200, cb.y + cb.height / 2, { steps: 10 });
  await a.page.mouse.up();
  await a.page.waitForTimeout(1_000);
  const side1 = await cshot();
  console.log(`compare D: left ${D(half(side0, 'left'), half(side1, 'left')).toFixed(2)} right ${D(half(side0, 'right'), half(side1, 'right')).toFixed(2)}`);
  expect(D(half(side0, 'left'), half(side1, 'left'))).toBeGreaterThanOrEqual(2);
  expect(D(half(side0, 'right'), half(side1, 'right'))).toBeGreaterThanOrEqual(2);
  await a.testId('mesh-compare-overlay').click();
  await expect(a.testId('mesh-compare-ratio')).toHaveValue('50');
  await a.testId('mesh-compare-ratio').fill('0');
  await a.page.waitForTimeout(800);
  const r0 = await cshot();
  await a.testId('mesh-compare-ratio').fill('100');
  await a.page.waitForTimeout(800);
  const r100 = await cshot();
  console.log(`compare D: r0-r100 ${D(r0, r100).toFixed(2)}`);
  expect(D(r0, r100)).toBeGreaterThanOrEqual(2);
  await a.testId('mesh-compare-next').click();
  await expect(a.testId('mesh-compare-index')).toHaveText('2 / 3');
  await expect(a.testId('mesh-compare-loading')).toHaveCount(0, { timeout: WAIT_MS });
  await a.page.waitForTimeout(800);
  expect(D(r100, await cshot())).toBeGreaterThan(0);
  await a.testId('mesh-compare-back').click();
  await expect(a.testId('mesh-compare-canvas')).toHaveCount(0);
  await expect(a.testId('view-canvas')).toBeVisible();
  await a.waitSettled();
  await waitStill(a);
  const v1 = (await shotOf(a)).image;
  console.log(`compare D: back ${D(before, v1).toFixed(3)} (v0 ${D(v0, v1).toFixed(2)})`);
  expect(D(before, v1)).toBeLessThanOrEqual(0.5);
});

// 束ねたケース: FT-1106(面を削る・元に戻す)・FT-1107(保存・再起動・開き直し)・FT-1111(PLY)。
test('FT-1106 3D で面を選んで削ると表示と統計から消え、元に戻すで戻る(FT-1107・FT-1111 を束ねる)', async () => {
  test.setTimeout(RUN_MS + 20 * 60_000);
  cur = await startMeshCase('ft-1106', { kind: 'single', spacing: SPACING, variant: 'gpu', crop: true });
  const c = cur;
  const a = c.app;
  await prepareAndRun(c);
  await meshDisplay(c);
  const f0 = (await meshLayer(a))!.faces;

  // ---- FT-1106 ----
  const px = await selectablePixels(a);
  console.log(`mesh pixels: ${JSON.stringify(px)}`);
  expect(px.length).toBeGreaterThan(1);
  await clickCanvas(a, px[0]!);
  await expect.poll(() => selectedFaces(a)).toBeGreaterThan(0);
  const n1 = await selectedFaces(a);
  await expect(a.testId('mesh-selected')).toHaveText(`選んだ面 ${n1}`);
  // Shift + クリックで増える別の画素(同じ繋がりなら増えないので、増えるまで画素を替える)。
  let n2 = n1;
  for (const q of px.slice(1, 40)) {
    await clickCanvas(a, q, true);
    await a.page.waitForTimeout(200);
    n2 = await selectedFaces(a);
    if (n2 > n1) break;
  }
  console.log(`selected: p ${n1} p+q ${n2}`);
  expect(n2).toBeGreaterThan(n1);
  await a.page.keyboard.press('Escape');
  await expect(a.testId('mesh-selected')).toHaveCount(0);
  await clickCanvas(a, px[0]!);
  await expect.poll(() => selectedFaces(a)).toBeGreaterThan(0);
  const n = await selectedFaces(a);
  await a.page.keyboard.press('Delete');
  await expect.poll(async () => (await meshLayer(a))?.faces).toBe(f0 - n);
  await expect.poll(async () => statsNumbers(await resultText(a))).toEqual({ faces: f0 - n, manual: n });
  await a.testId('mesh-undo').click();
  await expect.poll(async () => (await meshLayer(a))?.faces).toBe(f0);
  await expect.poll(async () => statsNumbers(await resultText(a))).toEqual({ faces: f0, manual: 0 });
  await clickCanvas(a, px[0]!);
  await expect.poll(() => selectedFaces(a)).toBeGreaterThan(0);
  await a.page.keyboard.press('Delete');
  await expect.poll(async () => (await meshLayer(a))?.faces).toBeLessThan(f0);
  await a.page.keyboard.press('Control+z');
  await expect.poll(async () => (await meshLayer(a))?.faces).toBe(f0);

  // ---- FT-1107 ----
  await clickCanvas(a, px[0]!);
  await expect.poll(() => selectedFaces(a)).toBeGreaterThan(0);
  const deleted = await selectedFaces(a);
  await a.page.keyboard.press('Delete');
  await expect.poll(async () => (await meshLayer(a))?.faces).toBe(f0 - deleted);
  const pressedAt = new Date();
  await a.testId('mesh-save').click();
  const suggested = await a.testId('mesh-save-name').inputValue();
  const m = /^メッシュ (\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/.exec(suggested);
  expect(m, suggested).not.toBeNull();
  const at = new Date(Number(m![1]), Number(m![2]) - 1, Number(m![3]), Number(m![4]), Number(m![5]));
  expect(Math.abs(at.getTime() - new Date(pressedAt.getFullYear(), pressedAt.getMonth(), pressedAt.getDate(), pressedAt.getHours(), pressedAt.getMinutes()).getTime())).toBeLessThanOrEqual(60_000);
  await a.testId('mesh-save-name').fill('試験 保存');
  await a.testId('mesh-save-submit').click();
  await waitOp(c);
  await expect(a.testId('mesh-result-name')).toHaveText('試験 保存', { timeout: WAIT_MS });
  await expect(a.testId('mesh-undo')).toBeDisabled();
  const rows = a.testId('mesh-list-row');
  await expect(rows).toHaveCount(1);
  const saved = (await meshLayer(a))!;
  const rowText = await rows.first().innerText();
  console.log(`row: ${rowText}`);
  expect(rowText).toContain('試験 保存');
  expect(rowText).toContain(`${saved.faces.toLocaleString('en-US')} 面`);
  expect(rowText).toMatch(/\d{4}[-/]\d{1,2}[-/]\d{1,2}/);
  const savedStats = statsNumbers(await resultText(a));
  const savedCond = /自動\(\d+\)/.exec(await resultText(a))?.[0];

  // ---- FT-1111(保存した結果で書き出す) ----
  await save(c, '試験 PLY');
  await waitOp(c);
  if ((await a.testId('dialog').count()) > 0) await a.testId('dialog-confirm').click();
  await waitOp(c);
  await expect(a.testId('mesh-result-name')).toHaveText('試験 PLY', { timeout: WAIT_MS });
  const plyPath = join(c.workDir, 'out', 'mesh.ply');
  await stubSaveDialogCapture(a, plyPath);
  await a.testId('mesh-ply').click();
  await expect(a.testId('mesh-op')).toBeVisible().catch(() => undefined);
  await waitOp(c);
  await expect(a.testId('mesh-op-error')).toHaveCount(0);
  const defaults = await savedDefaults(a);
  console.log(`ply defaults: ${JSON.stringify(defaults)}`);
  expect(defaults.length).toBe(1);
  expect(defaults[0]!.split(/[\\/]/).at(-1)).toBe('試験 PLY.ply');
  await expect.poll(() => existsSync(plyPath) && statSync(plyPath).size > 0, { timeout: WAIT_MS }).toBe(true);
  const ply = readPly(plyPath, c.room.crop);
  console.log(`ply: ${JSON.stringify(ply)}`);
  expect(ply.format).toBe('binary_little_endian');
  expect(ply.vertexProps).toEqual(expect.arrayContaining(['double x', 'double y', 'double z']));
  expect(ply.vertexProps.filter((p) => /^(uchar|uint8) (red|green|blue)$/.test(p)).length).toBe(3);
  expect(ply.faces).toBe(saved.faces);
  expect(ply.colors).toBe(ply.vertices);
  // BM の箱(サイト座標、各辺 ±0.1 mm)の内。BM は yaw を持つので箱の局所座標で見る。
  expect(ply.outside!).toBeLessThanOrEqual(1e-4);
  expect((await meshLayer(a))!.faces).toBe(saved.faces);

  // ---- FT-1107(再起動して開き直す。保存の名前は「試験 PLY」へ上書き保存している) ----
  await restartMesh(c, true);
  const rows2 = a.testId('mesh-list-row');
  await openMesh(a);
  await expect(rows2).toHaveCount(2, { timeout: WAIT_MS });
  await expect(rows2.filter({ hasText: '試験 保存' })).toContainText(`${saved.faces.toLocaleString('en-US')} 面`);
  await rows2.filter({ hasText: '試験 保存' }).locator('button.main').click();
  await expect(a.testId('mesh-result-name')).toHaveText('試験 保存', { timeout: WAIT_MS });
  await expect.poll(async () => (await meshLayer(a))?.faces, { timeout: WAIT_MS }).toBe(saved.faces);
  expect((await meshLayer(a))!.marks).toEqual(saved.marks);
  expect(statsNumbers(await resultText(a))).toEqual(savedStats);
  expect(/自動\(\d+\)/.exec(await resultText(a))?.[0]).toBe(savedCond);
});

test('FT-1108 同じ名前の保存は上書きを確かめ、未保存の変更を閉じると捨ててよいかを確かめ、一覧から確かめて削除できる', async () => {
  test.setTimeout(RUN_MS + 15 * 60_000);
  cur = await startMeshCase('ft-1108', { kind: 'single', spacing: SPACING, variant: 'gpu', crop: true });
  const c = cur;
  const a = c.app;
  await prepareAndRun(c);
  await save(c, '試験 上書き');
  await waitOp(c);
  const rows = a.testId('mesh-list-row');
  await expect(rows).toHaveCount(1, { timeout: WAIT_MS });
  const t0 = await rows.first().innerText();
  await a.page.waitForTimeout(61_000); // 日時は分までなので、上書きで変わるのが見えるよう 1 分を超えて待つ。

  await save(c, '試験 上書き');
  await expect(a.testId('dialog')).toBeVisible();
  console.log(`overwrite: ${await a.testId('dialog').innerText()}`);
  await a.testId('dialog-cancel').click();
  await expect(a.testId('dialog')).toHaveCount(0);
  await expect(rows).toHaveCount(1);
  expect(await rows.first().innerText()).toBe(t0);
  if ((await a.testId('mesh-save-form').count()) > 0) await a.testId('mesh-save-form').getByRole('button', { name: 'キャンセル' }).click().catch(() => undefined);

  await save(c, '試験 上書き');
  await expect(a.testId('dialog')).toBeVisible();
  await a.testId('dialog-confirm').click();
  await waitOp(c);
  await expect(rows).toHaveCount(1);
  await expect.poll(() => rows.first().innerText()).not.toBe(t0);

  await meshDisplay(c);
  const px = await selectablePixels(a);
  await deleteOneRegion(c, px[0]!);
  await a.testId('mesh-close').click();
  await expect(a.testId('dialog')).toBeVisible();
  await a.testId('dialog-cancel').click();
  await expect(a.testId('mesh-result')).toBeVisible();
  await a.testId('mesh-close').click();
  await expect(a.testId('dialog')).toBeVisible();
  await a.testId('dialog-confirm').click();
  await expect(a.testId('mesh-result')).toHaveCount(0);
  await expect(a.testId('mesh-run')).toBeVisible();
  await expect.poll(() => meshLayer(a)).toBeNull();

  await rows.first().getByTestId('mesh-list-menu').click();
  await a.testId('mesh-list-delete').click();
  await expect(a.testId('dialog')).toBeVisible();
  const remove = (await a.testId('dialog-remove').count()) > 0 ? a.testId('dialog-remove') : a.testId('dialog-confirm');
  if ((await a.testId('dialog-remove').count()) === 0) console.log('delete: dialog-remove が無く dialog-confirm で確かめた');
  await remove.click();
  await expect(rows).toHaveCount(0, { timeout: WAIT_MS });
});

test('FT-1109 条件を変えてやり直すと、確かめの後に結果の箱で作り直され、密度の割合を上げると面が減るか変わらない', async () => {
  test.setTimeout(2 * RUN_MS + 10 * 60_000);
  cur = await startMeshCase('ft-1109', { kind: 'single', spacing: SPACING, variant: 'gpu', crop: true });
  const c = cur;
  const a = c.app;
  await prepareAndRun(c);
  const f0 = (await meshLayer(a))!.faces;
  await meshDisplay(c);
  await deleteOneRegion(c, (await selectablePixels(a))[0]!);
  await a.testId('mesh-select-mode').click();
  await toggleCrop(a.page, false);
  await expect(cropButton(a.page)).toHaveAttribute('aria-pressed', 'false');
  await openConditions(a);
  await a.testId('mesh-density').selectOption('5');
  await a.testId('mesh-rerun').click();
  await expect(a.testId('dialog')).toBeVisible();
  await a.testId('dialog-confirm').click();
  await expect(a.testId('mesh-progress')).toBeVisible({ timeout: WAIT_MS });
  await waitMeshResult(a, RUN_MS);
  await expect.poll(async () => statsNumbers(await resultText(a)).manual).toBe(0);
  const st = await resultText(a);
  console.log(`rerun stats: ${st}`);
  expect((await meshLayer(a))!.faces).toBeLessThanOrEqual(f0);
  // 条件の削る密度の下位の割合 5% は統計の「条件」に出す決まり(機能設計 §16.8.2)だが今の統計に無いので、欄の値で見る。
  expect.soft(st, '統計に条件の密度 5%(機能設計 §16.8.2 の条件)').toMatch(/5\s*%/);
  expect(await a.testId('mesh-density').inputValue()).toBe('5');
});

test('FT-1112 結果をライブラリへ登録するとアイテムの一覧に出て、別のサイトに配置して表示でき、結果を消してもアイテムが残る', async () => {
  test.setTimeout(RUN_MS + 15 * 60_000);
  cur = await startMeshCase('ft-1112', { kind: 'single', spacing: SPACING, variant: 'gpu', crop: true, catalog: true });
  const c = cur;
  const a = c.app;
  await prepareAndRun(c);
  await save(c, '試験 登録');
  await waitOp(c);
  await a.testId('mesh-register').click();
  await expect(a.testId('item-dialog')).toBeVisible({ timeout: WAIT_MS });
  console.log(`item-file: ${await a.testId('item-file').innerText()}`);
  await expect(a.testId('item-file')).toContainText('試験 登録.glb');
  await expect(a.testId('item-title')).toHaveValue('試験 登録');
  // カテゴリが 1 つも無いライブラリでは新しいカテゴリの名前が要る(model3d.spec.ts の登録と同じ)。
  if ((await a.testId('item-new-category').count()) > 0) await a.testId('item-new-category').fill('試験');
  await expect(a.testId('item-submit')).not.toHaveAttribute('aria-disabled', 'true', { timeout: WAIT_MS });
  await a.testId('item-submit').click();
  await expect(a.testId('item-dialog')).toHaveCount(0, { timeout: WAIT_MS });
  await a.openSection('library');
  await expect(a.testId('library-item').filter({ hasText: '試験 登録' })).toHaveCount(1);

  // Alpha 現場に置く。
  await a.openSite('Alpha 現場');
  await a.waitSettled();
  await a.openSection('library');
  const box = (await a.testId('view-canvas').boundingBox())!;
  let target: { x: number; y: number } | null = null;
  for (let y = box.height / 2; y < box.height && target === null; y += 32) {
    for (let x = box.width / 2; x < box.width; x += 32) {
      if ((await a.page.evaluate(([px, py]) => (globalThis as unknown as { __siteVantageTestRenderer: { pickAt(x: number, y: number): { kind: string } | null } }).__siteVantageTestRenderer.pickAt(px!, py!)?.kind ?? null, [x, y])) === 'cloud') {
        target = { x, y };
        break;
      }
    }
  }
  expect(target).not.toBeNull();
  await a.testId('library-item').filter({ hasText: '試験 登録' }).dragTo(a.testId('view-canvas'), { targetPosition: target! });
  await expect(a.testId('place-dialog')).toBeVisible({ timeout: WAIT_MS });
  await a.testId('place-submit').click();
  await expect(a.testId('place-dialog')).toHaveCount(0, { timeout: WAIT_MS });
  await a.openSection('models');
  const model3d = () => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: { model3d(): { rows: { title: string; loadState: string }[] } | null } }).__siteVantageTestRenderer.model3d());
  await expect.poll(async () => (await model3d())?.rows.map((r) => [r.title, r.loadState]), { timeout: WAIT_MS }).toEqual([['試験 登録', 'loaded']]);

  // 結果を消してもアイテムが残る。
  await openMeshRoomAgain(c);
  await openMesh(a);
  const rows = a.testId('mesh-list-row');
  await expect(rows).toHaveCount(1, { timeout: WAIT_MS });
  await rows.first().getByTestId('mesh-list-menu').click();
  await a.testId('mesh-list-delete').click();
  await expect(a.testId('dialog')).toBeVisible();
  await ((await a.testId('dialog-remove').count()) > 0 ? a.testId('dialog-remove') : a.testId('dialog-confirm')).click();
  await expect(rows).toHaveCount(0, { timeout: WAIT_MS });
  await a.openSection('library');
  await expect(a.testId('library-item').filter({ hasText: '試験 登録' })).toHaveCount(1);
});

async function openMeshRoomAgain(c: MeshCase): Promise<void> {
  await c.app.openSite(c.room.name);
  await c.app.waitSettled();
}

test('FT-1113 CPU のみの形では GPU の要る段階を飛ばす旨が実行の前に出て、実行でき、飛ばした段階が統計に残る', async () => {
  test.setTimeout(RUN_MS + 10 * 60_000);
  cur = await startMeshCase('ft-1113', { kind: 'single', spacing: SPACING, variant: 'cpu', crop: true });
  const c = cur;
  const a = c.app;
  await openMesh(a);
  await expect(a.testId('mesh-status')).toContainText('CPU のみ');
  await expect(a.testId('mesh-plan-holes')).toContainText('—');
  await expect(a.testId('mesh-plan-pointing')).toContainText('—');
  await expect(a.testId('mesh-plan-mask')).toContainText('写り込みを外しません');
  await expect(a.testId('mesh-run')).toBeEnabled();
  await a.openSection('aiLabel');
  const ai = await a.page.locator('[data-testid^="ai-"]').first().innerText().catch(() => '');
  console.log(`aiLabel: ${ai}`);
  await expect(a.page.getByTestId('right-section-aiLabel')).toContainText(/CPU/);
  await openMesh(a);
  await openConditions(a);
  await a.testId('mesh-voxel').selectOption(VOXEL);
  await runMesh(a, RUN_MS);
  const st = await resultText(a);
  console.log(`stats: ${st}`);
  expect((await meshLayer(a))!.faces).toBeGreaterThan(0);
  expect(st).toMatch(/飛ばした段階: .*穴の補完.*指摘/);
  expect(st).toContain('写り込みを外していません');
  await expect(a.testId('mesh-mark-count-filled')).toHaveText('0');
  await expect(a.testId('mesh-mark-count-pointed')).toHaveText('0');
  await expect(a.testId('mesh-result').getByTestId('mesh-compare')).toBeEnabled();
});

test('FT-1114 実行を取り消すと 10 秒以内に実行の前へ戻り、結果が作られない', async () => {
  test.setTimeout(RUN_MS + 10 * 60_000);
  cur = await startMeshCase('ft-1114', { kind: 'single', spacing: SPACING, variant: 'gpu', crop: true });
  const a = cur.app;
  await openMesh(a);
  await openConditions(a);
  await a.testId('mesh-voxel').selectOption(VOXEL);
  await a.testId('mesh-run').click();
  await expect.poll(async () => (await meshRun(a))?.stage ?? '', { timeout: RUN_MS, intervals: [200] }).toMatch(/poisson|normals/);
  const t0 = Date.now();
  await a.testId('mesh-cancel').click();
  await expect(a.testId('mesh-run')).toBeEnabled({ timeout: 30_000 });
  const sec = (Date.now() - t0) / 1000;
  console.log(`cancel: ${sec.toFixed(1)} 秒`);
  expect(sec).toBeLessThanOrEqual(10);
  expect(await a.testId('mesh-result').count()).toBe(0);
  expect(await a.testId('mesh-progress').count()).toBe(0);
  expect(await a.testId('mesh-list-row').count()).toBe(0);
  expect(await meshLayer(a)).toBeNull();
});
