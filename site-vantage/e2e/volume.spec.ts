// 体積の計測の見本(機能設計 §10・詳細設計 §11.13)。偽 IVION の既知の形のサイトで、平面図にポリゴンを置いて計算し、
// 結果が要件 §4.5 の許容に収まること、保存と開き直しを確かめる。ケース全部の実装と結果の記録は試験実行者の担当。
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { FakeIvion } from './fake-ivion/server.ts';
import { BOX_VOLUME, CONE_VOLUME, boxScene, coneScene, type Vec2 } from './fake-ivion/shapes.ts';
import { type AppHandle, launchApp } from './support/app.ts';

let fake: FakeIvion;
let app: AppHandle | null = null;

test.beforeEach(async () => {
  fake = await FakeIvion.start({ catalog: 'volume' });
});

test.afterEach(async () => {
  await app?.cleanup();
  app = null;
  await fake.stop();
});

interface Probe {
  readonly state: string;
  readonly vertices: number;
  readonly result: { readonly fill: number; readonly cut: number; readonly area: number; readonly maxHeight: number; readonly points: number; readonly filledRatio: number } | null;
  readonly failure: string | null;
}

/** 口 H の volumeResult(丸める前の結果と状態)。 */
const volumeResult = (a: AppHandle): Promise<Probe | null> => a.app.evaluate(() => (globalThis as unknown as { __siteVantageTest: { volumeResult(): Promise<Probe | null> } }).__siteVantageTest.volumeResult());

/** 平面図のサイト座標の点をクリックする(レンダラの試験の口で画面の位置へ写す)。 */
async function clickSite(a: AppHandle, p: Vec2): Promise<void> {
  const at = await a.page.evaluate(([x, y]) => (globalThis as unknown as { __siteVantageTestRenderer: { planToScreen(x: number, y: number): [number, number] | null } }).__siteVantageTestRenderer.planToScreen(x, y), p);
  expect(at).not.toBeNull();
  const box = (await a.testId('view-canvas').boundingBox())!;
  await a.page.mouse.click(box.x + at![0], box.y + at![1]);
}

/** 計測を始め、全体を表示してから頂点を置き、始点のクリックで閉じる。 */
async function drawPolygon(a: AppHandle, polygon: readonly Vec2[]): Promise<void> {
  await a.testId('volume-start').click();
  await expect(a.testId('view-plan')).toHaveAttribute('aria-pressed', 'true');
  await a.testId('view-fit').click();
  // 右上の切り替えのボタンに頂点が重ならないよう、画面の中央で縮小する。
  const box = (await a.testId('view-canvas').boundingBox())!;
  await a.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await a.page.mouse.wheel(0, 400);
  for (const p of polygon) await clickSite(a, p);
  await clickSite(a, polygon[0]!);
  await expect.poll(async () => (await volumeResult(a))?.state).toBe('edit');
  await expect(a.testId('volume-summary')).toContainText(`${polygon.length}`);
}

/** 計算して結果を待つ。 */
async function compute(a: AppHandle): Promise<Probe> {
  await expect(a.testId('volume-compute')).not.toHaveAttribute('aria-disabled', 'true');
  await a.testId('volume-compute').click();
  await expect.poll(async () => (await volumeResult(a))?.state, { timeout: 300_000 }).toBe('done');
  return (await volumeResult(a))!;
}

const within = (v: number, truth: number): void => {
  expect(v).toBeGreaterThanOrEqual(truth * 0.98);
  expect(v).toBeLessThanOrEqual(truth * 1.02);
};

test('体積(見本) 箱を平面図で囲んで求めると 800 m³ の ±2% に収まり、保存して開き直せる', async () => {
  app = await launchApp({ caseId: 'volume-box' });
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  await app.openSite('Volume 箱');
  await app.waitSettled();
  await app.openSection('volume');

  const scene = boxScene(0);
  await drawPolygon(app, scene.polygon);
  const r = await compute(app);
  within(r.result!.fill, BOX_VOLUME);
  expect(r.result!.cut).toBeLessThanOrEqual(0.01);
  await expect(app.testId('volume-fill')).toContainText('m³');
  await expect(app.testId('volume-legend')).toBeVisible();
  await app.testId('view-3d').click();
  await expect(app.testId('view-3d')).toHaveAttribute('aria-pressed', 'true');
  await app.shot('result-3d');

  // 保存(名前を付ける)。
  await app.testId('volume-save').click();
  await app.testId('volume-save-name').fill('箱の見本');
  await app.testId('volume-save-ok').click();
  await expect(app.testId('volume-record')).toHaveCount(1);
  await expect(app.testId('volume-record')).toContainText('箱の見本');
  const volumes = join(app.userData, 'volumes');
  expect(existsSync(volumes)).toBe(true);
  expect(readdirSync(volumes)).toHaveLength(1);

  // 終えて、サイトを開き直して記録を開く。
  await app.testId('volume-finish').click();
  await expect.poll(async () => (await volumeResult(app!))?.state).toBe('idle');
  await app.openSite('Volume 円錐');
  await app.waitSettled();
  await expect(app.testId('volume-record')).toHaveCount(0);
  await app.openSite('Volume 箱');
  await app.waitSettled();
  await expect(app.testId('volume-record')).toHaveCount(1);
  await app.testId('volume-record').locator('button.pick').click();
  await expect.poll(async () => (await volumeResult(app!))?.state).toBe('done');
  const reopened = (await volumeResult(app))!;
  expect(reopened.result!.fill).toBe(r.result!.fill);
  expect(reopened.vertices).toBe(4);
  await app.shot('reopened');
  expect(await app.findLeaks(fake.secrets())).toEqual([]);
});

test('体積(見本) 円錐を求めると 314.16 m³ の ±2% に収まる', async () => {
  app = await launchApp({ caseId: 'volume-cone' });
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  await app.openSite('Volume 円錐');
  await app.waitSettled();
  await app.openSection('volume');

  const scene = coneScene(1);
  await drawPolygon(app, scene.polygon);
  const r = await compute(app);
  within(r.result!.fill, CONE_VOLUME);
  expect(r.result!.maxHeight).toBeLessThanOrEqual(3 + 1e-4);
  await app.shot('cone');
});
