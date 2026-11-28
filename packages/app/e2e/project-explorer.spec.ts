// プロジェクトエクスプローラーの正常系(機能試験 FT-4500〜FT-4505、機能設計 §63・§62.13)。偽 IVION の計測の棟で、
// プロジェクトとフォルダを作り、取り込み先にして計測を置くとツリーに入り、ダブルクリックで計測が選ばれ、再起動後も残ること、視点のアイテムと削除を見る。
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { MEASURE_POINTS, MEASURE_SHIFT } from './fake-ivion/catalog.ts';
import { FakeIvion } from './fake-ivion/server.ts';
import { type AppHandle, launchApp } from './support/app.ts';
import { dragCanvas, waitStill } from './support/ft.ts';
import { hideRows, judgeHW, op, session, stepHB, viewOf } from './support/hide-volume.ts';
import { pickAt } from './physics-helpers.ts';

type Vec3 = readonly [number, number, number];
type Probe = {
  measure(): { items: { id: string; name: string }[]; selectedId: string | null };
  measurePick(x: number, y: number): { point: number[] } | null;
  dollhouse(): { view: { position: number[]; yaw: number; pitch: number } } | null;
};

let fake: FakeIvion;
let app: AppHandle | null = null;

test.beforeEach(async () => {
  fake = await FakeIvion.start({ catalog: 'measure' });
});

test.afterEach(async () => {
  await app?.cleanup();
  app = null;
  await fake.stop();
});

const measureState = (a: AppHandle) => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.measure());
const view = (a: AppHandle) => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.dollhouse()!.view);

const site = (name: keyof typeof MEASURE_POINTS): Vec3 => {
  const p = MEASURE_POINTS[name];
  return [p[0] + MEASURE_SHIFT[0], p[1] + MEASURE_SHIFT[1], p[2] + MEASURE_SHIFT[2]];
};

/** 既知の点を、口のピックで画面を走査して探す(e2e/measure.spec.ts と同じ)。 */
async function locate(a: AppHandle, name: keyof typeof MEASURE_POINTS): Promise<{ x: number; y: number }> {
  const target = site(name);
  const box = (await a.testId('view-canvas').boundingBox())!;
  const found = await a.page.evaluate(
    ({ target, width, height }) => {
      const p = (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer;
      let sx = 0;
      let sy = 0;
      let n = 0;
      for (let y = 2; y < height; y += 2) {
        for (let x = 2; x < width; x += 2) {
          const hit = p.measurePick(x, y);
          if (hit === null || Math.hypot(hit.point[0]! - target[0]!, hit.point[1]! - target[1]!, hit.point[2]! - target[2]!) > 1e-6) continue;
          sx += x;
          sy += y;
          n++;
        }
      }
      return n === 0 ? null : { x: sx / n, y: sy / n };
    },
    { target, width: Math.floor(box.width), height: Math.floor(box.height) },
  );
  expect(found, `点 ${name} が画面に見つからない`).not.toBeNull();
  return { x: box.x + found!.x, y: box.y + found!.y };
}

/** settings.json の hideVolumes の全行の立体(このケースは Measure 棟の 1 行だけ)。 */
const hideVolumesOf = (a: AppHandle) => hideRows(a).flatMap((r) => r.volumes);
const row = (a: AppHandle, kind: string) => a.page.locator(`[data-testid="project-row"][data-kind="${kind}"]`);

async function nameDialog(a: AppHandle, value?: string): Promise<string> {
  const input = a.testId('project-name-input');
  await expect(input).toBeVisible();
  const before = await input.inputValue();
  if (value !== undefined) await input.fill(value);
  await a.testId('project-name-ok').click();
  await expect(a.testId('project-name-dialog')).toHaveCount(0);
  return before;
}

async function rowMenu(a: AppHandle, kind: string, cmd: string): Promise<void> {
  await row(a, kind).first().getByTestId('project-row-menu').click();
  await a.testId(`project-cmd-${cmd}`).click();
}

test('プロジェクトエクスプローラー 作る・取り込み先・開く・再起動後に残る・視点・削除(FT-4500〜FT-4504)', async () => {
  app = await launchApp({ caseId: 'project-explorer' });
  await app.setLanguage('ja');
  await app.loginWithMandate(fake, fake.F1, 'inst1');

  // FT-4500: サイトを開くまでは押せない。
  await expect(app.testId('left-tool-project')).toBeDisabled();
  await app.openSite('Measure 棟');
  await app.waitSettled();
  await expect(app.testId('left-tool-project')).toBeEnabled();
  await app.openLeftSection('project');
  await expect(app.testId('project-empty')).toHaveText('プロジェクトがありません。＋ で作ります。');
  await app.testId('project-add').click();
  await nameDialog(app, '本館 空調改修');
  await expect(app.testId('project-select').locator('option:checked')).toHaveText('本館 空調改修');
  await app.testId('project-menu').click();
  await app.testId('project-cmd-addFolder').click();
  expect(await nameDialog(app)).toBe('フォルダ 1');
  await expect(row(app, 'folder')).toHaveCount(1);
  await expect(row(app, 'folder').getByTestId('project-row-name')).toHaveText('フォルダ 1');
  await rowMenu(app, 'folder', 'rename');
  await nameDialog(app, '2F 機械室');
  await expect(row(app, 'folder').getByTestId('project-row-name')).toHaveText('2F 機械室');
  await app.shot('created');

  // FT-4501: 取り込み先にして点の計測を 1 つ置く。
  await rowMenu(app, 'folder', 'setIntake');
  await expect(app.testId('project-intake-path')).toHaveText('本館 空調改修 / 2F 機械室');
  await app.openSection('measure');
  await app.testId('measure-kind-point').click();
  const a = await locate(app, 'A');
  await app.page.mouse.click(a.x, a.y);
  await expect.poll(async () => (await measureState(app!)).items.length).toBe(1);
  const first = (await measureState(app)).items[0]!;
  await expect(row(app, 'measure')).toHaveCount(1);
  await expect(row(app, 'measure').getByTestId('project-row-name')).toHaveText(first.name);
  // 字下げは行の先頭の空き要素の幅 8 + 深さ × 16 px(詳細設計 §63.7.1。深さ 1 で 24 px)。
  await expect(row(app, 'measure').locator('.indent')).toHaveAttribute('style', /width: 24px/);
  await expect(app.testId('project-intaken')).toContainText(first.name);
  // 2 件目(ポリライン)は取り消す(計測は残る)。点の位置は視点を動かす前に決める。
  await app.testId('measure-kind-polyline').click();
  const b = await locate(app, 'B');
  await app.page.mouse.click(a.x, a.y);
  await app.page.mouse.click(b.x, b.y);
  await app.page.keyboard.press('Enter');
  await expect.poll(async () => (await measureState(app!)).items.length).toBe(2);
  await expect(row(app, 'measure')).toHaveCount(2);
  await app.testId('project-intake-undo').click();
  await expect(row(app, 'measure')).toHaveCount(1);
  expect((await measureState(app)).items).toHaveLength(2);
  await app.page.keyboard.press('Escape');
  // ダブルクリックで開く: 計測が選ばれ、右パネルに計測の区画が出る。
  // 別の区画(POIツール。2026-11-07 に表示の区画を除いた)を出しておく。
  await app.openSection('poi');
  await expect(app.testId('measure-panel')).toBeHidden();
  await row(app, 'measure').dblclick();
  await expect.poll(async () => (await measureState(app!)).selectedId).toBe(first.id);
  await expect(app.testId('measure-panel')).toBeVisible();
  await app.shot('intake');

  // FT-4502: 保存のファイルと再起動後の復元。
  const settings = JSON.parse(readFileSync(join(app.userData, 'settings.json'), 'utf8')) as { instances: { id: string }[] };
  const file = join(app.userData, 'projects', settings.instances[0]!.id, '109.json');
  await expect.poll(() => existsSync(file)).toBe(true);
  await expect.poll(() => {
    const d = JSON.parse(readFileSync(file, 'utf8')) as { version: number; nodes: unknown[]; items: unknown[]; intakeId: string };
    return [d.version, d.nodes.length, d.items.length, d.intakeId !== null];
  }).toEqual([1, 2, 1, true]);
  await app.close();
  await app.launch();
  await app.selectInstance('inst1');
  if ((await app.testId('site-list').count()) === 0) {
    await app.testId('login-start').click();
    let opened: string[] = [];
    await expect.poll(async () => (opened = await app!.takeOpenedUrls()).length).toBe(1);
    fake.authorize(opened[0]!);
    await app.testId('site-list').waitFor();
  }
  await app.openSite('Measure 棟');
  await app.waitSettled();
  await app.openLeftSection('project');
  await expect(app.testId('project-select').locator('option:checked')).toHaveText('本館 空調改修');
  await expect(row(app, 'folder').getByTestId('project-row-name')).toHaveText('2F 機械室');
  await expect(row(app, 'measure')).toHaveCount(1);
  await expect(app.testId('project-intake-path')).toHaveText('本館 空調改修 / 2F 機械室');
  await app.shot('restored');

  // FT-4503: 視点のアイテム。
  await waitStill(app);
  const saved = await view(app);
  // 今の視点を足すは、今のビューをビュープリセットとして保存し、そのアイテムを足す(機能設計 §63.3.2)。
  await rowMenu(app, 'folder', 'addView');
  await expect(row(app, 'viewPreset')).toHaveCount(1);
  await expect(row(app, 'viewPreset').getByTestId('project-row-name')).toHaveText(/^ビュー \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  await dragCanvas(app, -150, 60);
  await waitStill(app);
  const moved = await view(app);
  expect(Math.abs(moved.yaw - saved.yaw) + Math.abs(moved.pitch - saved.pitch)).toBeGreaterThan(1);
  await row(app, 'viewPreset').dblclick();
  await expect.poll(async () => {
    const v = await view(app!);
    return Math.max(...v.position.map((c, i) => Math.abs(c - saved.position[i]!)), Math.abs(v.yaw - saved.yaw), Math.abs(v.pitch - saved.pitch));
  }).toBeLessThan(0.01);

  // FT-4504: 入っている計測はチェックできない。フォルダを消すと外れ、計測は残る。
  await app.testId('project-menu').click();
  await app.testId('project-cmd-addItems').click();
  await app.testId('project-add-tab-measure').click();
  await app.testId('project-add-unassigned').uncheck();
  const rows = app.testId('project-add-row');
  await expect(rows).toHaveCount(2);
  const taken = rows.filter({ has: app.page.getByTestId('project-add-place') });
  await expect(taken).toHaveCount(1);
  await expect(taken.getByTestId('project-add-place')).toContainText('2F 機械室');
  await expect(taken.getByTestId('project-add-check')).toBeDisabled();
  await expect(rows.filter({ hasNot: app.page.getByTestId('project-add-place') }).getByTestId('project-add-check')).toBeEnabled();
  await app.shot('add-dialog');
  await app.testId('project-add-cancel').click();
  const count = (await measureState(app)).items.length;
  await rowMenu(app, 'folder', 'remove');
  await expect(app.testId('dialog-body')).toContainText('アイテムの実体は消しません');
  await app.testId('dialog-confirm').click();
  await expect(app.testId('project-row')).toHaveCount(0);
  await expect(app.testId('project-intake')).toContainText('取り込み先: なし');
  expect((await measureState(app)).items).toHaveLength(count);
});

test('FT-4505 取り込み先があるあいだに矩形のスペースクリアを置くとツリーの取り込み先に領域削除のアイテムが入り、ダブルクリックで右パネルのスペースクリアの区画が出てその立体の除去が入り、その立体を見る視点へ移る', async () => {
  test.setTimeout(5 * 60_000);
  app = await launchApp({ caseId: 'project-explorer-hide' });
  await app.setLanguage('ja');
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  await app.openSite('Measure 棟');
  await app.waitSettled();
  await app.openLeftSection('project');
  await app.testId('project-add').click();
  await nameDialog(app, '本館 空調改修');
  await app.testId('project-menu').click();
  await app.testId('project-cmd-setIntake').click();
  await expect(app.testId('project-intake-path')).toHaveText('本館 空調改修');

  // 矩形のスペースクリアを置いて保存すると、取り込み先に領域削除のアイテムが入る。
  // 手順 HB(p): p は view-canvas の中央の px で pickAt が kind cloud になる点(機能試験仕様 §2.20)。
  await app.openSection('hideVolume');
  const box = (await app.testId('view-canvas').boundingBox())!;
  // 仕様は「中央の px で pickAt が kind cloud になる点」だが、Measure 棟は中央の px に点が無いので、中央から外へ 4 px 刻みで渦を巻いて最初に cloud に当たる px を p にする。
  let p: { x: number; y: number } | null = null;
  for (let r = 0; r <= 200 && p === null; r += 4) {
    for (let k = 0; k < Math.max(1, Math.round((2 * Math.PI * r) / 4)) && p === null; k++) {
      const t = (2 * Math.PI * k) / Math.max(1, Math.round((2 * Math.PI * r) / 4));
      const c = { x: Math.round(box.width / 2 + r * Math.cos(t)), y: Math.round(box.height / 2 + r * Math.sin(t)) };
      if ((await pickAt(app, c))?.kind === 'cloud') p = c;
    }
  }
  console.log(`FT-4505 p=${JSON.stringify(p)} 中央=${JSON.stringify({ x: box.width / 2, y: box.height / 2 })}`);
  expect(p).not.toBeNull();
  await stepHB(app, p!);
  await expect(app.testId('hide-volume-embed')).toBeVisible();
  await op(app, 'hide-volume-save').click();
  await expect.poll(async () => await session(app!)).toBeNull();
  await expect(app.testId('hide-volume-row')).toHaveCount(1);
  const name = (await app.testId('hide-volume-name').textContent())!.trim();
  await expect(row(app, 'hideVolume')).toHaveCount(1);
  await expect(row(app, 'hideVolume').getByTestId('project-row-name')).toHaveText(name);
  await expect(app.testId('project-intaken')).toContainText(name);
  await expect(app.testId('hide-volume-toggle')).toHaveAttribute('aria-pressed', 'false');
  await app.shot('hide-intake');

  // 別の区画にしてからダブルクリックで開くと、スペースクリアの区画が出てその立体の除去が入り、その立体を見る視点へ移る。編集は始まらない。
  await app.openSection('poi');
  await expect(app.testId('right-section-hideVolume')).toBeHidden();
  const vb = (await viewOf(app))!;
  await row(app, 'hideVolume').dblclick();
  await expect(app.testId('right-section-hideVolume')).toBeVisible();
  await app.page.waitForTimeout(1500);
  await app.waitSettled();
  await waitStill(app);
  await expect(app.testId('hide-volume-row-check')).not.toBeChecked();
  await expect(app.testId('hide-volume-toggle')).toHaveAttribute('aria-pressed', 'true');
  await expect(app.testId('hide-volume-outline-toggle')).toHaveAttribute('aria-pressed', 'false');
  await expect(app.testId('hide-volume-embed')).toHaveCount(0);
  expect(await session(app)).toBeNull();
  const saved = hideVolumesOf(app);
  expect(saved).toHaveLength(1);
  const hw = await judgeHW(app, saved[0]!, vb);
  console.log(`FT-4505 vb=${JSON.stringify(vb)} hw=${JSON.stringify(hw)}`);
  expect.soft(hw.ok, JSON.stringify(hw.detail)).toBe(true);
  await app.shot('hide-open');
});

