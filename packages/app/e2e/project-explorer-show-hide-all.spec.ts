// プロジェクトエクスプローラーのすべて表示 / すべて非表示と POI のピンの表示(機能試験 FT-4955〜FT-4957、機能設計 §63.3.2・§63.3.4・§63.3.5)。
// 偽 IVION の Alpha 現場に立方体と点の計測を置いて POI を足し、プロジェクトの行のボタンでまとめて切り替え、POI の行の目でピンを隠す。
// Measure 棟ではフォルダの「⋮」のすべて表示 / すべて非表示でスペースクリアの除去を切り替える。
import { expect, test } from '@playwright/test';
import { FakeIvion } from './fake-ivion/server.ts';
import { type AppHandle, launchApp } from './support/app.ts';
import { session, stepHB } from './support/hide-volume.ts';
import { pickAt, placeCube, probe } from './physics-helpers.ts';

type Px = { readonly x: number; readonly y: number };
type Probe = {
  measure(): { items: { id: string; name: string }[]; selectedId: string | null };
  measurePick(x: number, y: number): { point: number[] } | null;
  poiMarkers(): { id: number; x: number; y: number }[] | null;
};

let fake: FakeIvion | null = null;
let app: AppHandle | null = null;

test.afterEach(async () => {
  await app?.cleanup();
  app = null;
  await fake?.stop();
  fake = null;
});

const measureState = (a: AppHandle) => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.measure());
const markerIds = (a: AppHandle) => a.page.evaluate(() => ((globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.poiMarkers() ?? []).map((m) => m.id));
const row = (a: AppHandle, kind: string) => a.page.locator(`[data-testid="project-row"][data-kind="${kind}"]`);

async function nameDialog(a: AppHandle, value?: string): Promise<void> {
  const input = a.testId('project-name-input');
  await expect(input).toBeVisible();
  if (value !== undefined) await input.fill(value);
  await a.testId('project-name-ok').click();
  await expect(a.testId('project-name-dialog')).toHaveCount(0);
}

/** プロジェクト P1 を作る(区画「プロジェクト」を出したまま)。intake が真ならプロジェクトを取り込み先にする。 */
async function project(a: AppHandle, intake: boolean): Promise<void> {
  await a.openLeftSection('project');
  await a.testId('project-add').click();
  await nameDialog(a, 'P1');
  if (!intake) return;
  await a.testId('project-menu').click();
  await a.testId('project-cmd-setIntake').click();
  await expect(a.testId('project-intake-path')).toHaveText('P1');
}

/** アイテムを足すダイアログで POI「非常口」(ID 502)をプロジェクトに入れる。 */
async function addExitPoi(a: AppHandle): Promise<void> {
  await a.testId('project-menu').click();
  await a.testId('project-cmd-addItems').click();
  await a.testId('project-add-tab-poi').click();
  await a.testId('project-add-filter').fill('非常口');
  const r = a.testId('project-add-row');
  await expect(r).toHaveCount(1);
  await r.getByTestId('project-add-check').check();
  await a.testId('project-add-ok').click();
  await expect(a.testId('project-add-dialog')).toHaveCount(0);
  await expect(row(a, 'poi')).toHaveCount(1);
}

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

/** 計測の道具が点を拾える px(9 × 9 の格子を上から)。 */
async function measurePixel(a: AppHandle): Promise<Px> {
  const box = (await a.testId('view-canvas').boundingBox())!;
  for (let gy = 2; gy < 10; gy++) {
    for (let gx = 1; gx < 10; gx++) {
      const at = { x: Math.round((box.width * gx) / 10), y: Math.round((box.height * gy) / 10) };
      const hit = await a.page.evaluate(([x, y]) => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.measurePick(x!, y!), [at.x, at.y]);
      if (hit !== null) return at;
    }
  }
  throw new Error('計測の点を拾える位置が無い');
}

test('FT-4955 プロジェクトの行の「すべて非表示」で下の 3D モデル・計測・POI のピンがまとめて隠れ、「すべて表示」で戻り、終わると知らせが消える', async () => {
  test.setTimeout(5 * 60_000);
  fake = await FakeIvion.start();
  app = await launchApp({ caseId: 'FT-4955' });
  await app.setLanguage('ja');
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  await app.openSite('Alpha 現場');
  await app.waitSettled();
  await app.showAllPois();
  await project(app, true);
  // 3D モデル(取り込み先へ入る)
  await app.openSection('models');
  await app.testId('model3d-list').waitFor();
  const cloud = await cloudPixels(app);
  await placeCube(app, cloud[Math.floor(cloud.length / 2)]!, 'm1', 1);
  if ((await probe(app)).selectedId !== null) await app.testId('model3d-ops-close').click();
  await expect.poll(async () => (await probe(app!)).selectedId).toBeNull();
  const id = (await probe(app)).rows.find((r) => r.title === 'm1')!.id;
  // 点の計測(取り込み先へ入る)
  const at = await measurePixel(app);
  await app.openSection('measure');
  await app.testId('measure-kind-point').click();
  await app.waitSettled();
  const box = (await app.testId('view-canvas').boundingBox())!;
  await expect.poll(async () => {
    if ((await measureState(app!)).items.length === 0) await app!.page.mouse.click(box.x + at.x, box.y + at.y);
    return (await measureState(app!)).items.length;
  }, { intervals: [1000, 2000, 3000] }).toBe(1);
  await app.page.keyboard.press('Escape');
  await app.page.keyboard.press('Escape');
  await expect(row(app, 'model3d')).toHaveCount(1);
  await expect(row(app, 'measure')).toHaveCount(1);
  await addExitPoi(app);
  await expect.poll(async () => await markerIds(app!)).toContain(502);

  // 1. プロジェクトの行: ドロップダウンの右に目と斜線の目、その右に「⋮」。POI の行は目のボタン(出している = aria-pressed 真)。
  const order = await app.page.locator('.proj-row > *').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')));
  expect(order).toEqual(['project-select', 'project-show-all', 'project-hide-all', 'project-menu']);
  await expect(app.testId('project-show-all')).toHaveAttribute('aria-label', 'すべて表示');
  await expect(app.testId('project-hide-all')).toHaveAttribute('aria-label', 'すべて非表示');
  const pin = row(app, 'poi').getByTestId('project-op-pin');
  await expect(pin).toHaveAttribute('aria-pressed', 'true');
  await expect(pin).toHaveAttribute('aria-label', 'ピンを隠す');
  await app.shot('ft4955-before');

  // 2. すべて非表示: モデルが非表示、計測が非表示、POI のピンが隠れる。知らせは終わると消える。
  await app.testId('project-hide-all').click();
  await expect.poll(async () => (await probe(app!)).rows.find((r) => r.id === id)!.visible).toBe(false);
  await expect(row(app, 'model3d').getByTestId('project-op-visible')).toHaveAttribute('aria-pressed', 'false');
  await expect(row(app, 'measure').getByTestId('project-op-visible')).toHaveAttribute('aria-pressed', 'false');
  await expect(app.testId('measure-visible')).not.toBeChecked();
  await expect(pin).toHaveAttribute('aria-pressed', 'false');
  await expect(pin).toHaveAttribute('aria-label', 'ピンを表示');
  await expect.poll(async () => await markerIds(app!)).not.toContain(502);
  await expect(app.testId('project-bulk-notice')).toHaveCount(0);
  await app.shot('ft4955-hidden');

  // 3. すべて表示: 全部戻る(3D モデルは読み込みを待って表示になる)。
  await app.testId('project-show-all').click();
  await expect.poll(async () => (await probe(app!)).rows.find((r) => r.id === id)!.visible).toBe(true);
  await expect(row(app, 'measure').getByTestId('project-op-visible')).toHaveAttribute('aria-pressed', 'true');
  await expect(app.testId('measure-visible')).toBeChecked();
  await expect(pin).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => await markerIds(app!)).toContain(502);
  await expect(app.testId('project-bulk-notice')).toHaveCount(0);
  // 行のボタンの押下は行を選ばない(選んだ行は無いまま)。
  await expect(app.page.locator('[data-testid="project-row"][aria-selected="true"]')).toHaveCount(0);
});

test('FT-4956 POI の行の目でそのピンだけが隠れて行は選ばれず、もう一度で戻り、隠したままツリーから外すとピンが戻る', async () => {
  test.setTimeout(4 * 60_000);
  fake = await FakeIvion.start();
  app = await launchApp({ caseId: 'FT-4956' });
  await app.setLanguage('ja');
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  await app.openSite('Alpha 現場');
  await app.waitSettled();
  await app.showAllPois();
  await project(app, false);
  await addExitPoi(app);
  await expect.poll(async () => await markerIds(app!)).toContain(502);
  await expect.poll(async () => await markerIds(app!)).toContain(501);
  const r = row(app, 'poi');
  const pin = r.getByTestId('project-op-pin');

  // 1. 目を押すと 502 のピンだけが隠れ、行は選ばれない。
  await pin.click();
  await expect(pin).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(async () => await markerIds(app!)).not.toContain(502);
  expect(await markerIds(app)).toContain(501);
  await expect(r).toHaveAttribute('aria-selected', 'false');
  await app.shot('ft4956-hidden');

  // 2. もう一度押すと戻る。
  await pin.click();
  await expect(pin).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => await markerIds(app!)).toContain(502);

  // 3. 隠したまま行を外すと、隠した集合から外れてピンが戻る。
  await pin.click();
  await expect.poll(async () => await markerIds(app!)).not.toContain(502);
  await r.getByTestId('project-row-menu').click();
  await app.testId('project-cmd-unlink').click();
  await expect(row(app, 'poi')).toHaveCount(0);
  await expect.poll(async () => await markerIds(app!)).toContain(502);
});

test('FT-4957 フォルダの「⋮」に絵のある「すべて表示」「すべて非表示」が下へと削除のあいだにあり、押すとそのフォルダの下のスペースクリアの除去がスペースクリアの一覧の行と同じく入切される', async () => {
  test.setTimeout(5 * 60_000);
  fake = await FakeIvion.start({ catalog: 'measure' });
  app = await launchApp({ caseId: 'FT-4957' });
  await app.setLanguage('ja');
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  await app.openSite('Measure 棟');
  await app.waitSettled();
  await project(app, false);
  // フォルダ F を作って取り込み先にする。
  await app.testId('project-menu').click();
  await app.testId('project-cmd-addFolder').click();
  await nameDialog(app, 'F');
  const folder = row(app, 'folder');
  await expect(folder).toHaveCount(1);
  await folder.getByTestId('project-row-menu').click();
  await app.testId('project-cmd-setIntake').click();
  await expect(app.testId('project-intake-path')).toHaveText('P1 / F');
  // スペースクリアを置く(F へ入る)。
  await app.openSection('hideVolume');
  const box = (await app.testId('view-canvas').boundingBox())!;
  let p: Px | null = null;
  for (let r = 0; r <= 200 && p === null; r += 4) {
    const n = Math.max(1, Math.round((2 * Math.PI * r) / 4));
    for (let k = 0; k < n && p === null; k++) {
      const c = { x: Math.round(box.width / 2 + r * Math.cos((2 * Math.PI * k) / n)), y: Math.round(box.height / 2 + r * Math.sin((2 * Math.PI * k) / n)) };
      if ((await pickAt(app, c))?.kind === 'cloud') p = c;
    }
  }
  expect(p).not.toBeNull();
  await stepHB(app, p!);
  await app.page.locator('[data-testid="hide-volume-embed"], [data-testid="hide-volume-floating"]').getByTestId('hide-volume-save').click();
  await expect.poll(async () => await session(app!)).toBeNull();
  const hv = row(app, 'hideVolume');
  await expect(hv).toHaveCount(1);
  await expect(hv.getByTestId('project-op-hide')).toHaveAttribute('aria-pressed', 'false');

  // 1. フォルダの「⋮」の並び: 下へと削除のあいだに すべて表示・すべて非表示。全項目に絵があり、赤は削除だけ。
  await folder.getByTestId('project-row-menu').click();
  const items = await app.testId('project-menu-list').evaluate((menu) =>
    [...menu.querySelectorAll('[role="menuitem"]')].map((b) => ({
      id: (b.getAttribute('data-testid') ?? '').replace('project-cmd-', ''),
      text: (b.textContent ?? '').trim(),
      icon: b.querySelector('svg[aria-hidden="true"]') !== null && Math.round(b.querySelector('svg')!.getBoundingClientRect().width) === 16,
      danger: b.classList.contains('danger'),
    })),
  );
  expect(items.map((i) => i.id)).toEqual(['addFolder', 'addItems', 'addView', 'setIntake', 'rename', 'up', 'down', 'showAll', 'hideAll', 'remove']);
  expect(items.filter((i) => i.id === 'showAll' || i.id === 'hideAll').map((i) => i.text)).toEqual(['すべて表示', 'すべて非表示']);
  expect(items.every((i) => i.icon)).toBe(true);
  expect(items.filter((i) => i.danger).map((i) => i.id)).toEqual(['remove']);
  await app.shot('ft4957-menu');

  // 2. すべて表示: 除去が入り、スペースクリアの一覧の行も入る。
  await app.testId('project-cmd-showAll').click();
  await expect(hv.getByTestId('project-op-hide')).toHaveAttribute('aria-pressed', 'true');
  await expect(app.testId('hide-volume-toggle')).toHaveAttribute('aria-pressed', 'true');
  await expect(app.testId('project-bulk-notice')).toHaveCount(0);

  // 3. すべて非表示: 除去が切れる。形状の表示は変えない。
  await folder.getByTestId('project-row-menu').click();
  await app.testId('project-cmd-hideAll').click();
  await expect(hv.getByTestId('project-op-hide')).toHaveAttribute('aria-pressed', 'false');
  await expect(app.testId('hide-volume-toggle')).toHaveAttribute('aria-pressed', 'false');
  await expect(hv.getByTestId('project-op-outline')).toHaveAttribute('aria-pressed', 'false');
});
