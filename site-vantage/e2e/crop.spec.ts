// 点群のクロップ表示の見本(機能設計 §9、詳細設計 §10)。偽 IVION の Alpha 現場(赤の D1 が x 0〜16、緑の D2 が x 40〜56)で
// クロップを入れ、+x の面の丸をドラッグして箱を赤の側だけへ縮め、緑の点が消えて読み込みも減ること、再起動の後に箱が戻ることを見る。
// ケース全部の実装と結果の記録は試験実行者の担当。箱と取っ手の位置はレンダラの試験の口(shared/test-probe.ts の crop)で読む。
import { expect, test } from '@playwright/test';
import { FakeIvion } from './fake-ivion/server.ts';
import { type AppHandle, launchApp } from './support/app.ts';
import { GREEN, RED, colorPixels } from './support/pixels.ts';

interface ProbeCrop {
  readonly box: { readonly center: readonly number[]; readonly size: readonly number[]; readonly yaw: number } | null;
  readonly handles: readonly { readonly kind: string; readonly id: string; readonly x: number; readonly y: number }[];
}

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

function probeCrop(a: AppHandle): Promise<ProbeCrop | null> {
  return a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer?: { crop(): ProbeCrop | null } }).__siteVantageTestRenderer?.crop() ?? null);
}

/** 取っ手を canvas の上でドラッグする(試験の口の px は canvas の左上から)。 */
async function dragHandle(a: AppHandle, from: { x: number; y: number }, to: { x: number; y: number }): Promise<void> {
  const origin = (await a.testId('view-canvas').boundingBox())!;
  await a.page.mouse.move(origin.x + from.x, origin.y + from.y);
  await a.page.mouse.down();
  for (let i = 1; i <= 10; i++) await a.page.mouse.move(origin.x + from.x + ((to.x - from.x) * i) / 10, origin.y + from.y + ((to.y - from.y) * i) / 10);
  await a.page.mouse.up();
}

/** D2(緑)の octree.bin の要求の数(since 以後の記録)。 */
const greenNodeReads = (since: number): number => fake.records.slice(since).filter((r) => r.dataset === 'D2' && r.file === 'octree.bin' && r.method === 'GET').length;

test('クロップ(見本) 取っ手で箱を縮めると箱の外の点が消えて読み込みも減り、再起動の後に箱が戻る', async () => {
  app = await launchApp({ caseId: 'crop-sample' });
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  // クロップのスイッチは断面の区画に在る(機能設計 §21.11)。区画は設定に残るので、再起動の後も同じ区画が出る。
  await app.openSection('clip');
  await expect(app.testId('crop-toggle')).toBeDisabled();
  await app.openSite('Alpha 現場');
  await app.waitSettled();
  const before = await app.drawnPoints();
  expect(before).toBe(18_000);
  expect(greenNodeReads(0)).toBeGreaterThan(0);

  // 入れる。
  await expect(app.testId('crop-toggle')).toBeEnabled();
  await app.testId('crop-toggle').check();
  await expect(app.testId('view-cropping')).toBeVisible();
  await expect(app.testId('crop-reset')).toBeEnabled();
  // 入れたときの箱は今の位置を中心にした 10 × 10 × 3 m(2026-11-06)。サイトの箱にしてから縮める。
  await app.testId('crop-reset').click();
  let crop = (await probeCrop(app))!;
  expect(crop.box).not.toBeNull();
  expect(crop.box!.center[0]! + crop.box!.size[0]! / 2).toBeGreaterThan(55);

  // +x の面の丸を −x の面の丸の方へ、3 割の所まで引く(箱の x の上端が緑の手前に来る)。
  const plus = crop.handles.find((h) => h.id === 'face:x+')!;
  const minus = crop.handles.find((h) => h.id === 'face:x-')!;
  await dragHandle(app, plus, { x: minus.x + (plus.x - minus.x) * 0.3, y: minus.y + (plus.y - minus.y) * 0.3 });
  crop = (await probeCrop(app))!;
  const maxX = crop.box!.center[0]! + crop.box!.size[0]! / 2;
  expect(maxX).toBeLessThan(40);
  expect(maxX).toBeGreaterThan(16);
  await app.waitSettled();

  // 箱の外(緑)は描かず、表示点数は箱と交わるノードの点だけ。
  expect(await app.drawnPoints()).toBe(9_000);
  const { image, exclude } = await app.canvasShot();
  expect(colorPixels(image, GREEN, exclude).count).toBe(0);
  expect(colorPixels(image, RED, exclude).count).toBeGreaterThan(0);
  await app.shot('cropped');
  const saved = crop.box;

  // 再起動: 同じ user-data で開き直し、同じサイトを開くと箱が戻り、緑のノードを読まない。
  await app.close();
  await app.launch();
  const since = fake.records.length;
  await app.selectInstance('inst1');
  await expect(app.testId('site-list').or(app.testId('login-start'))).toBeVisible();
  if ((await app.testId('login-start').count()) > 0) {
    await app.testId('login-start').click();
    let opened: string[] = [];
    await expect.poll(async () => (opened = await app!.takeOpenedUrls()).length).toBe(1);
    fake.authorize(opened[0]!);
    await app.testId('site-list').waitFor();
  }
  await app.openSite('Alpha 現場');
  await expect(app.testId('crop-toggle')).toBeChecked();
  await expect(app.testId('view-cropping')).toBeVisible();
  await app.waitSettled();
  expect((await probeCrop(app))!.box).toEqual(saved);
  expect(await app.drawnPoints()).toBe(9_000);
  expect(greenNodeReads(since)).toBe(0);
  expect(fake.records.slice(since).filter((r) => r.dataset === 'D1' && r.file === 'octree.bin').length).toBeGreaterThan(0);

  // 切ると箱を消し、緑を読み直して描く。
  await app.testId('crop-toggle').uncheck();
  await expect(app.testId('view-cropping')).toHaveCount(0);
  await app.waitSettled();
  expect(await app.drawnPoints()).toBe(18_000);
  expect(await app.findLeaks(fake.secrets())).toEqual([]);
});
