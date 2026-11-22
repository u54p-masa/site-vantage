// プロジェクトエクスプローラーの画面から拾う(機能試験 FT-4865・FT-4866、機能設計 §63.6.1)。偽 IVION の Alpha 現場に立方体のモデルと点の計測を置き、
// 拾うモードで 3D モデルの形・POI の印・計測のラベルをクリックすると、選ばずに取り込み先へ入ること、すでに入っているものの知らせ、終了と Esc で抜けることを見る。
import { expect, test } from '@playwright/test';
import { FakeIvion } from './fake-ivion/server.ts';
import { type AppHandle, launchApp } from './support/app.ts';
import { pickAt, placeCube, probe } from './physics-helpers.ts';

type Px = { readonly x: number; readonly y: number };
type Probe = {
  measure(): { items: { id: string; name: string }[]; selectedId: string | null };
  measurePick(x: number, y: number): { point: number[] } | null;
  poiMarkers(): { id: number; x: number; y: number }[] | null;
};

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

const measureState = (a: AppHandle) => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.measure());
const markers = (a: AppHandle) => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.poiMarkers() ?? []);
const row = (a: AppHandle, kind: string) => a.page.locator(`[data-testid="project-row"][data-kind="${kind}"]`);

/** view-canvas の左上からの px のうち、点群に当たるもの(9 × 9 の格子を上から)。 */
async function cloudPixels(a: AppHandle): Promise<Px[]> {
  const box = (await a.testId('view-canvas').boundingBox())!;
  const out: Px[] = [];
  for (let gy = 1; gy < 10; gy++) {
    for (let gx = 1; gx < 10; gx++) {
      const at = { x: Math.round((box.width * gx) / 10), y: Math.round((box.height * gy) / 10) };
      if ((await pickAt(a, at))?.kind === 'cloud') out.push(at);
    }
  }
  expect(out.length, '点群に当たる位置が無い').toBeGreaterThan(1);
  return out;
}

/** 計測の道具が点を拾える px(9 × 9 の格子を上から。避ける px から 60 px より離れたもの)。 */
async function measurePixel(a: AppHandle, avoid: Px, marks: readonly Px[]): Promise<Px> {
  const box = (await a.testId('view-canvas').boundingBox())!;
  for (let gy = 2; gy < 10; gy++) {
    for (let gx = 1; gx < 10; gx++) {
      const at = { x: Math.round((box.width * gx) / 10), y: Math.round((box.height * gy) / 10) };
      if (Math.hypot(at.x - avoid.x, at.y - avoid.y) <= 60 || marks.some((m) => Math.hypot(m.x - at.x, m.y - at.y) <= 40)) continue;
      const hit = await a.page.evaluate(([x, y]) => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.measurePick(x!, y!), [at.x, at.y]);
      if (hit !== null) return at;
    }
  }
  throw new Error('計測の点を拾える位置が無い');
}

async function clickCanvas(a: AppHandle, at: Px): Promise<void> {
  const box = (await a.testId('view-canvas').boundingBox())!;
  await a.page.mouse.click(box.x + at.x, box.y + at.y);
}

async function nameDialog(a: AppHandle, value?: string): Promise<void> {
  const input = a.testId('project-name-input');
  await expect(input).toBeVisible();
  if (value !== undefined) await input.fill(value);
  await a.testId('project-name-ok').click();
  await expect(a.testId('project-name-dialog')).toHaveCount(0);
}

/** 手順 PK(準備): Alpha 現場に立方体 m1 を置き、POI を全部出し、プロジェクト P1 とフォルダ「フォルダ 1」を作ってフォルダを取り込み先にする。m1 の原点の px を返す。 */
async function prepare(a: AppHandle, o: { measure: boolean }): Promise<{ model: Px; measureId: string | null }> {
  await a.setLanguage('ja');
  await a.loginWithMandate(fake, fake.F1, 'inst1');
  await a.openSite('Alpha 現場');
  await a.waitSettled();
  await a.openSection('models');
  await a.testId('model3d-list').waitFor();
  // POI を先に出し、立方体と計測は印から 40 px より離れた点群の px に置く(印のクリックは POI を採るため)。
  await a.showAllPois();
  await a.waitSettled();
  const marks = await markers(a);
  const cloud = (await cloudPixels(a)).filter((c) => marks.every((m) => Math.hypot(m.x - c.x, m.y - c.y) > 40));
  expect(cloud.length, '印から離れた点群の px が無い').toBeGreaterThan(0);
  const cubeAt = cloud[Math.floor(cloud.length / 2)]!;
  await placeCube(a, cubeAt, 'm1', 1);
  // 置いたモデルは選んだままでギズモが原点に出るので、操作パネルの × で選択を外す。
  if ((await probe(a)).selectedId !== null) await a.testId('model3d-ops-close').click();
  await expect.poll(async () => (await probe(a)).selectedId).toBeNull();
  let measureId: string | null = null;
  if (o.measure) {
    // 点の計測を立方体から離れた px に置き、道具を外す(取り込み先を作る前なので自動では入らない)。
    const at = await measurePixel(a, cubeAt, marks);
    await a.openSection('measure');
    await a.testId('measure-kind-point').click();
    await a.waitSettled();
    // 点群の読み込みの描き直しと重なると 1 回のクリックが点にならないことがあるので、0 件の間だけ押し直す。
    await expect.poll(async () => {
      if ((await measureState(a)).items.length === 0) await clickCanvas(a, at);
      return (await measureState(a)).items.length;
    }, { intervals: [1000, 2000, 3000] }).toBe(1);
    measureId = (await measureState(a)).items[0]!.id;
    await a.page.keyboard.press('Escape');
    await a.page.keyboard.press('Escape');
    await expect(a.testId('measure-label')).toHaveCount(1);
  }
  await a.openLeftSection('project');
  await a.testId('project-add').click();
  await nameDialog(a, 'P1');
  await a.testId('project-menu').click();
  await a.testId('project-cmd-addFolder').click();
  await nameDialog(a);
  await row(a, 'folder').first().getByTestId('project-row-menu').click();
  await a.testId('project-cmd-setIntake').click();
  await expect(a.testId('project-intake-path')).toHaveText('P1 / フォルダ 1');
  await a.waitSettled();
  const m1 = (await probe(a)).rows.find((r) => r.title === 'm1')!;
  expect(m1.originPx, 'm1 の原点が画面に無い').not.toBeNull();
  await expect.poll(async () => (await pickAt(a, m1.originPx!))?.kind).toBe('mesh');
  return { model: m1.originPx!, measureId };
}

test('FT-4865 拾うモードで 3D モデルの形をクリックするとモデルは選ばれずに取り込み先へ入り、もう一度は「すでに入っています」になり、終了で抜けると形のクリックでモデルが選ばれる', async () => {
  test.setTimeout(4 * 60_000);
  app = await launchApp({ caseId: 'FT-4865' });
  const { model } = await prepare(app, { measure: false });
  await expect(app.testId('project-pick-banner')).toHaveCount(0);
  await expect(app.testId('project-pick')).toHaveAttribute('aria-pressed', 'false');

  // 1. 画面から拾うで入る: ボタンを押した見た目、3D 表示の上の案内。
  await app.testId('project-pick').click();
  await expect(app.testId('project-pick')).toHaveAttribute('aria-pressed', 'true');
  await expect(app.testId('project-pick-banner')).toContainText('画面から拾っています — 取り込み先: P1 / フォルダ 1。POI・3D モデル・計測をクリックすると入れます');
  await expect(app.testId('project-pick-end')).toHaveText('終了(Esc)');
  await expect(app.testId('project-add-dialog')).toHaveCount(0);
  await app.shot('ft4865-picking');

  // 2. 形のクリック: モデルの行が取り込み先に入り、モデルは選ばれない。
  await clickCanvas(app, model);
  await expect(row(app, 'model3d')).toHaveCount(1);
  await expect(row(app, 'model3d').getByTestId('project-row-name')).toHaveText('m1');
  await expect(app.testId('project-intaken')).toContainText('m1');
  expect((await probe(app)).selectedId).toBeNull();
  await expect(app.testId('project-pick-banner')).toBeVisible();
  await app.shot('ft4865-picked');

  // 3. もう一度: 入れずに入っている場所を示す。
  await clickCanvas(app, model);
  await expect(app.testId('project-already')).toContainText('「m1」はすでに「P1 / フォルダ 1」に入っています');
  await expect(row(app, 'model3d')).toHaveCount(1);
  expect((await probe(app)).selectedId).toBeNull();

  // 4. 終了で抜けると案内が消え、形のクリックでモデルが選ばれる。
  await app.testId('project-pick-end').click();
  await expect(app.testId('project-pick-banner')).toHaveCount(0);
  await expect(app.testId('project-pick')).toHaveAttribute('aria-pressed', 'false');
  await clickCanvas(app, model);
  await expect.poll(async () => (await probe(app!)).selectedId).not.toBeNull();
  await expect(row(app, 'model3d')).toHaveCount(1);
});

test('FT-4866 拾うモードで POI の印と計測のラベルをクリックすると選ばれずに取り込み先へ入り、Esc で抜けると印のクリックで POI が選ばれる', async () => {
  test.setTimeout(4 * 60_000);
  app = await launchApp({ caseId: 'FT-4866' });
  const { model, measureId } = await prepare(app, { measure: true });
  const box = (await app.testId('view-canvas').boundingBox())!;
  // 立方体と計測のラベルから 40 px より離れた、画面の中の印を選ぶ。
  const label = (await app.testId('measure-label').boundingBox())!;
  const labelAt = { x: label.x - box.x + label.width / 2, y: label.y - box.y + label.height / 2 };
  const far = (p: Px, q: Px) => Math.hypot(p.x - q.x, p.y - q.y) > 40;
  let marker: { id: number; x: number; y: number } | undefined;
  await expect.poll(async () => {
    marker = (await markers(app!)).find((m) => m.x > 20 && m.y > 60 && m.x < box.width - 20 && m.y < box.height - 20 && far(m, model) && far(m, labelAt));
    return marker !== undefined;
  }, { message: '画面の中に POI の印が無い' }).toBe(true);

  await app.testId('project-pick').click();
  await expect(app.testId('project-pick-banner')).toBeVisible();

  // 1. POI の印: POI が入り、選ばれない(選んだ印の名札が出ない)。
  await clickCanvas(app, marker!);
  await expect(row(app, 'poi')).toHaveCount(1);
  await expect(app.page.locator('[data-testid="poi-label"][data-state="selected"]')).toHaveCount(0);

  // 2. 計測のラベル: 計測が入り、選ばれない。
  await clickCanvas(app, labelAt);
  await expect(row(app, 'measure')).toHaveCount(1);
  expect((await measureState(app)).selectedId).toBeNull();
  expect(measureId).not.toBeNull();
  await app.shot('ft4866-picked');

  // 3. Esc で抜けると案内が消え、印のクリックで POI が選ばれる(入っているアイテムは 2 件のまま)。
  await app.page.keyboard.press('Escape');
  await expect(app.testId('project-pick-banner')).toHaveCount(0);
  await clickCanvas(app, marker!);
  await expect(app.page.locator(`[data-testid="poi-label"][data-state="selected"][data-poi-id="${marker!.id}"]`)).toHaveCount(1);
  await expect(row(app, 'poi')).toHaveCount(1);
  await expect(row(app, 'measure')).toHaveCount(1);
});
