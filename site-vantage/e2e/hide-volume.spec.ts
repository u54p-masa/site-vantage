// スペースクリアの見本(機能設計 §62、試験仕様 test-functional/hide-volume.yml の FT-4400〜FT-4403・FT-4405)。偽 IVION の Alpha 現場(赤の D1 が x 0〜16、緑の D2 が x 40〜56)で、
// 平面図で緑を囲む多角形を描いて保存すると緑が描かれず(読み込んだ点の数は同じ)、入切で戻り、再起動の後も残ることを見る。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { FakeIvion } from './fake-ivion/server.ts';
import { type AppHandle, launchApp } from './support/app.ts';
import { GREEN, RED, colorPixels } from './support/pixels.ts';

let fake: FakeIvion;
let app: AppHandle | null = null;

test.beforeEach(async () => {
  fake = await FakeIvion.start();
});

test.afterEach(async () => {
  await app?.cleanup();
  app = null;
  await fake.stop();
});

/** 既定の名前(試験の起動は OS の言語なので ja / en のどちらか)。 */
const NAME1 = /^(スペースクリア|Space clear) 1$/;

const GREEN_BOX: readonly (readonly [number, number])[] = [
  [36, -4],
  [60, -4],
  [60, 20],
  [36, 20],
];

/** 平面図のサイト座標の点をクリックする(体積の計測と同じ試験の口で画面の位置へ写す)。 */
async function clickSite(a: AppHandle, p: readonly [number, number]): Promise<void> {
  const at = await a.page.evaluate(([x, y]) => (globalThis as unknown as { __siteVantageTestRenderer: { planToScreen(x: number, y: number): [number, number] | null } }).__siteVantageTestRenderer.planToScreen(x, y), p);
  expect(at).not.toBeNull();
  const box = (await a.testId('view-canvas').boundingBox())!;
  await a.page.mouse.click(box.x + at![0], box.y + at![1]);
  // 続けてのクリックをダブルクリックと見なさない(plan-input.ts の DOUBLE_CLICK_MS)。
  await a.page.waitForTimeout(550);
}

/** 緑と赤の画素の数。 */
async function colors(a: AppHandle): Promise<{ green: number; red: number }> {
  await a.waitSettled();
  const { image, exclude } = await a.canvasShot();
  return { green: colorPixels(image, GREEN, exclude).count, red: colorPixels(image, RED, exclude).count };
}

function savedVolumes(a: AppHandle): { vertices: [number, number][]; enabled: boolean; name: string }[] {
  const s = JSON.parse(readFileSync(join(a.userData, 'settings.json'), 'utf8')) as { hideVolumes: { volumes: { vertices: [number, number][]; enabled: boolean; name: string }[] }[] };
  return s.hideVolumes.flatMap((r) => r.volumes);
}

async function reopen(a: AppHandle): Promise<void> {
  await a.close();
  await a.launch();
  await a.selectInstance('inst1');
  await expect(a.testId('site-list').or(a.testId('login-start'))).toBeVisible();
  if ((await a.testId('login-start').count()) > 0) {
    await a.testId('login-start').click();
    let opened: string[] = [];
    await expect.poll(async () => (opened = await a.takeOpenedUrls()).length).toBe(1);
    fake.authorize(opened[0]!);
    await a.testId('site-list').waitFor();
  }
  await a.openSite('Alpha 現場');
  await a.waitSettled();
  await a.openSection('clip');
}

test('スペースクリア(見本) 緑を囲む立体で緑が描かれず、入切で戻り、再起動の後も残る', async () => {
  app = await launchApp({ caseId: 'hide-volume' });
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  await app.openSection('clip');
  await expect(app.testId('hide-volume-new-polygon')).toBeDisabled();
  await app.openSite('Alpha 現場');
  await app.waitSettled();
  const points = await app.drawnPoints();
  const before = await colors(app);
  expect(before.green).toBeGreaterThan(0);
  expect(before.red).toBeGreaterThan(0);

  // FT-4400: 平面図で緑を囲んで保存する。
  await expect(app.testId('hide-volume-empty')).toBeVisible();
  await app.testId('hide-volume-new-polygon').click();
  await expect(app.testId('hide-volume-draft')).toBeVisible();
  await app.testId('view-fit').click();
  const canvas = (await app.testId('view-canvas').boundingBox())!;
  await app.page.mouse.move(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2);
  await app.page.mouse.wheel(0, 400);
  for (const p of GREEN_BOX) await clickSite(app, p);
  await clickSite(app, GREEN_BOX[0]!);
  await expect(app.testId('hide-volume-draft-vertices')).toContainText('4');
  await expect(app.testId('hide-volume-draft-name')).toHaveValue(NAME1);
  expect(Number(await app.testId('hide-volume-bottom').inputValue())).toBeCloseTo(0, 1);
  expect(Number(await app.testId('hide-volume-top').inputValue())).toBeCloseTo(16, 1);
  await app.shot('draft');
  await app.testId('hide-volume-save').click();
  await expect(app.testId('hide-volume-row')).toHaveCount(1);
  await expect(app.testId('hide-volume-name')).toHaveText(NAME1);
  const hidden = await colors(app);
  expect(hidden.green).toBe(0);
  expect(hidden.red).toBeGreaterThan(0);
  expect(await app.drawnPoints()).toBe(points);
  await app.shot('hidden');

  // FT-4401: 行のスイッチと「すべて」。
  await app.testId('hide-volume-toggle').uncheck();
  expect((await colors(app)).green).toBeGreaterThan(0);
  await expect(app.testId('hide-volume-all')).not.toBeChecked();
  await app.testId('hide-volume-toggle').check();
  expect((await colors(app)).green).toBe(0);
  await expect(app.testId('hide-volume-all')).toBeChecked();
  await app.testId('hide-volume-all').click();
  await expect(app.testId('hide-volume-toggle')).not.toBeChecked();
  expect((await colors(app)).green).toBeGreaterThan(0);
  await app.testId('hide-volume-all').click();
  await expect(app.testId('hide-volume-toggle')).toBeChecked();
  expect((await colors(app)).green).toBe(0);

  // FT-4402: 再起動の後も同じ立体が入りで戻る。
  await reopen(app);
  await expect(app.testId('hide-volume-row')).toHaveCount(1);
  await expect(app.testId('hide-volume-name')).toHaveText(NAME1);
  await expect(app.testId('hide-volume-toggle')).toBeChecked();
  const restored = await colors(app);
  expect(restored.green).toBe(0);
  expect(restored.red).toBeGreaterThan(0);
  const saved = savedVolumes(app);
  expect(saved).toHaveLength(1);
  expect(saved[0]!.enabled).toBe(true);
  saved[0]!.vertices.forEach((v, i) => {
    expect(Math.abs(v[0] - GREEN_BOX[i]![0])).toBeLessThan(0.5);
    expect(Math.abs(v[1] - GREEN_BOX[i]![1])).toBeLessThan(0.5);
  });

  // FT-4405: 直している間は中の点が見え、やめると戻り、削除で行が消えて点が戻る。
  await app.testId('hide-volume-edit').click();
  await expect(app.testId('hide-volume-draft')).toBeVisible();
  // 平面図でサイトの全体を収めて見る(直している立体は除去から外れる)。下書きの薄い塗りが重なるので、緑みの強い画素で数える。
  await app.testId('view-fit').click();
  await app.waitSettled();
  const editing = await app.canvasShot();
  let greenish = 0;
  for (let i = 0; i < editing.image.rgb.length; i += 3) if (editing.image.rgb[i + 1]! > 150 && editing.image.rgb[i]! < 120 && editing.image.rgb[i + 2]! < 120) greenish++;
  expect(greenish).toBeGreaterThan(0);
  await app.shot('editing');
  await app.testId('hide-volume-cancel').click();
  await expect(app.testId('hide-volume-row')).toHaveCount(1);
  expect((await colors(app)).green).toBe(0);
  await app.testId('hide-volume-delete').click();
  await app.testId('dialog-confirm').click();
  await expect(app.testId('hide-volume-row')).toHaveCount(0);
  await expect(app.testId('hide-volume-empty')).toBeVisible();
  expect((await colors(app)).green).toBeGreaterThan(0);
  expect(await app.findLeaks(fake.secrets())).toEqual([]);
});

test('スペースクリア(見本) 矩形を置くと 4 頂点の閉じた形が出て、上面が底面以下なら保存できない', async () => {
  app = await launchApp({ caseId: 'hide-volume-rect' });
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  await app.openSite('Alpha 現場');
  await app.waitSettled();
  await app.openSection('clip');
  await app.testId('hide-volume-new-rect').click();
  await expect(app.testId('hide-volume-draft-vertices')).toContainText('4');
  await expect(app.testId('hide-volume-save')).toBeEnabled();
  const bottom = await app.testId('hide-volume-bottom').inputValue();
  await app.testId('hide-volume-top').fill(bottom);
  await expect(app.testId('hide-volume-save')).toBeDisabled();
  await expect(app.testId('hide-volume-height-invalid')).toBeVisible();
  await app.testId('hide-volume-top').fill('3');
  await app.testId('hide-volume-save').click();
  await expect(app.testId('hide-volume-row')).toHaveCount(1);
  await expect(app.testId('hide-volume-row')).toContainText('4');
});
