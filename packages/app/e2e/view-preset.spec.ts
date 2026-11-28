// 機能試験 FT-4875〜FT-4878(test-functional/view-preset.yml。ビュープリセット。機能設計 §70、詳細設計 §70)。偽 IVION だけを使う。
// 右パネル「ビュープリセット」で現在のビューを保存(埋め込みの保存パネル・既定の名前・内訳・サムネイル)し、視点とクロップを動かしてから行のクリックで再現すること、
// 編集パネルの「現在のビューで再設定」とフローティングへの切り替え、パノラマの表示の右クリックからの保存と再現、プロジェクトエクスプローラーの「今の視点を足す」と削除を見る。
// 視点は試験の口 dollhouse()、クロップは crop()、パノラマは panoView() で読み、保存のファイルは userData の view-presets/<インスタンス>/<サイト>.json を読む。
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { PanoViewProbe, ProbeDollhouse } from '../src/shared/test-probe.ts';
import { MAP_SITE_ID, MAP_SITE_NAME, mapSiteModel, panoMapSite } from './fake-ivion/pano-map-site.ts';
import { FakeIvion } from './fake-ivion/server.ts';
import { AppHandle, WAIT_MS } from './support/app.ts';
import { toggleCrop } from './support/crop.ts';
import { JA_ENV, canvasCenter, dragCanvas, waitStill } from './support/ft.ts';

interface ProbeCrop {
  readonly box: { readonly center: readonly number[]; readonly size: readonly number[]; readonly yaw: number } | null;
}
type Probe = { crop(): ProbeCrop | null; dollhouse(): ProbeDollhouse | null; panoView(): PanoViewProbe | null };

let fake: FakeIvion | null = null;
let app: AppHandle | null = null;

test.afterEach(async () => {
  await app?.cleanup();
  app = null;
  await fake?.stop();
  fake = null;
});

const log = (id: string, o: unknown): void => console.log(`[${id}] ${JSON.stringify(o)}`);
const doll = (a: AppHandle): Promise<ProbeDollhouse> => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.dollhouse()!);
const crop = (a: AppHandle): Promise<ProbeCrop> => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.crop()!);
const pano = (a: AppHandle): Promise<PanoViewProbe> => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.panoView()!);
/** 視点の差(位置の各成分・方位・仰角の差の最大)。 */
const viewDiff = (x: ProbeDollhouse['view'], y: ProbeDollhouse['view']): number => {
  const a = x!;
  const b = y!;
  return Math.max(...a.position.map((c, i) => Math.abs(c - b.position[i]!)), Math.abs(a.yaw - b.yaw), Math.abs(a.pitch - b.pitch));
};
const rows = (a: AppHandle) => a.testId('view-preset-row');
/** 偽 IVION の Alpha 現場のサイト ID(e2e/fake-ivion/catalog.ts)。 */
const ALPHA_SITE_ID = 101;

async function launch(caseId: string, map: boolean): Promise<AppHandle> {
  fake = map ? await FakeIvion.start({ catalog: 'none', extraSites: [await panoMapSite()] }) : await FakeIvion.start();
  if (map) fake.setSiteModel(MAP_SITE_ID, mapSiteModel());
  const a = new AppHandle({ caseId, extraEnv: { ...JA_ENV } });
  rmSync(a.workDir, { recursive: true, force: true });
  app = a;
  await a.launch();
  await a.setLanguage('ja');
  await a.loginWithMandate(fake, fake.F1, 'inst1');
  await a.openSite(map ? MAP_SITE_NAME : 'Alpha 現場');
  await a.waitSettled();
  await waitStill(a);
  return a;
}

/** 保存のファイル(無ければ null)。 */
function presetFile(a: AppHandle, siteId: number): { version: number; presets: { id: string; name: string; memo: string; thumb: string | null; state: Record<string, unknown> }[] } | null {
  const settings = JSON.parse(readFileSync(join(a.userData, 'settings.json'), 'utf8')) as { instances: { id: string }[] };
  const file = join(a.userData, 'view-presets', settings.instances[0]!.id, `${siteId}.json`);
  return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as ReturnType<typeof presetFile>) : null;
}

test('FT-4875 FT-4876 現在のビューを保存すると埋め込みの保存パネルが既定の名前・内訳・サムネイルで開き、保存した行にサムネイルとメモが出てファイルに残り、視点とクロップを動かしてから行を押すと両方が戻って行に印が付く', async () => {
  const a = await launch('FT-4875', false);
  // FT-4875: 区画を出すと空。クロップを入れてから「現在のビューを保存」。
  await a.openSection('viewPreset');
  await expect(a.testId('view-preset-empty')).toHaveText('ビュープリセットはありません');
  await toggleCrop(a.page, true);
  await waitStill(a);
  const savedBox = (await crop(a)).box;
  expect(savedBox).not.toBeNull();
  const saved = (await doll(a)).view;
  await a.testId('view-preset-add').click();
  await expect(a.testId('view-preset-embed')).toBeVisible();
  await expect(a.testId('view-preset-embed-title')).toHaveText('ビュープリセットを保存');
  await expect(a.testId('view-preset-floating')).toHaveCount(0);
  const name = a.testId('view-preset-name');
  await expect(name).toHaveValue(/^ビュー \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  const summary = await a.testId('view-preset-summary').innerText();
  log('FT-4875', { summary });
  expect(summary).toContain('点群');
  expect(summary).toMatch(/あり\([\d.]+ × [\d.]+ × [\d.]+ m\)/);
  await expect(a.testId('view-preset-save-crop')).toBeChecked();
  await expect(a.testId('view-preset-save-thumb')).toBeChecked();
  await expect(a.testId('view-preset-preview')).toHaveAttribute('src', /^data:image\/jpeg;base64,/);
  await name.fill('本館 2F 東');
  await a.testId('view-preset-memo').fill('空調機の点検口');
  await a.shot('save-panel');
  await a.testId('view-preset-save').click();
  await expect(a.testId('view-preset-embed')).toHaveCount(0);
  await expect(rows(a)).toHaveCount(1);
  await expect(a.testId('view-preset-row-name')).toHaveText('本館 2F 東');
  await expect(a.testId('view-preset-row-memo')).toHaveText('空調機の点検口');
  await expect(a.testId('view-preset-thumb')).toHaveAttribute('src', /^data:image\/jpeg;base64,/);
  const box = await a.testId('view-preset-thumb').boundingBox();
  expect(Math.round(box!.width)).toBe(32);
  // 保存のファイル(版 1・1 件・名前・メモ・クロップの箱・JPEG のサムネイル)。
  await expect.poll(() => presetFile(a, ALPHA_SITE_ID)?.presets.length ?? 0, { timeout: WAIT_MS }).toBe(1);
  const file = presetFile(a, ALPHA_SITE_ID)!;
  expect(file.version).toBe(1);
  expect(file.presets[0]).toMatchObject({ name: '本館 2F 東', memo: '空調機の点検口', state: { display: 'cloud', crop: savedBox } });
  expect(file.presets[0]!.thumb).toMatch(/^data:image\/jpeg;base64,/);
  await a.shot('saved');

  // FT-4876: 視点とクロップを動かしてから行を押す。
  await toggleCrop(a.page, false);
  await dragCanvas(a, -160, 70);
  await waitStill(a);
  const moved = (await doll(a)).view;
  expect(viewDiff(moved, saved)).toBeGreaterThan(1);
  expect((await crop(a)).box).toBeNull();
  await rows(a).first().click({ position: { x: 120, y: 12 } });
  await expect.poll(async () => viewDiff((await doll(a)).view, saved), { timeout: WAIT_MS }).toBeLessThan(0.01);
  await expect.poll(async () => JSON.stringify((await crop(a)).box), { timeout: WAIT_MS }).toBe(JSON.stringify(savedBox));
  await expect(rows(a).first()).toHaveClass(/restored/);
  await a.shot('restored');
});

test('FT-4877 編集パネルで名前を変えて「現在のビューで再設定」して保存すると行の名前と再現する視点が替わり、元に戻すで内訳が戻り、フローティングへ移すと浮いた窓に同じ中身が出て、削除は確認の後に行を消す', async () => {
  const a = await launch('FT-4877', false);
  await a.openSection('viewPreset');
  const first = (await doll(a)).view;
  await a.testId('view-preset-add').click();
  await a.testId('view-preset-name').fill('A');
  await a.testId('view-preset-save').click();
  await expect(rows(a)).toHaveCount(1);
  await dragCanvas(a, 150, -40);
  await waitStill(a);
  const second = (await doll(a)).view;
  expect(viewDiff(first, second)).toBeGreaterThan(1);
  await a.testId('view-preset-edit').click();
  await expect(a.testId('view-preset-embed-title')).toHaveText('ビュープリセットを編集');
  await expect(a.testId('view-preset-name')).toHaveValue('A');
  const before = await a.testId('view-preset-summary').innerText();
  await a.testId('view-preset-reset').click();
  await expect(a.testId('view-preset-reset-note')).toBeVisible();
  const after = await a.testId('view-preset-summary').innerText();
  expect(after).not.toBe(before);
  await a.testId('view-preset-undo-reset').click();
  await expect.poll(() => a.testId('view-preset-summary').innerText()).toBe(before);
  await a.testId('view-preset-reset').click();
  // フローティングへ移しても同じ中身(再設定を選んだまま)。
  await a.testId('view-preset-panel-float').click();
  await expect(a.testId('view-preset-embed')).toHaveCount(0);
  await expect(a.testId('view-preset-floating')).toBeVisible();
  await expect(a.testId('view-preset-floating').getByTestId('view-preset-reset-note')).toBeVisible();
  await a.testId('view-preset-floating').getByTestId('view-preset-name').fill('B');
  await a.shot('edit-floating');
  await a.testId('view-preset-floating').getByTestId('view-preset-save').click();
  await expect(a.testId('view-preset-floating')).toHaveCount(0);
  await expect(a.testId('view-preset-row-name')).toHaveText('B');
  await dragCanvas(a, -120, 30);
  await waitStill(a);
  await rows(a).first().click({ position: { x: 120, y: 12 } });
  await expect.poll(async () => viewDiff((await doll(a)).view, second), { timeout: WAIT_MS }).toBeLessThan(0.01);
  // 埋め込みへ戻す(浮いた窓の「右パネルへ埋め込む」)。
  await a.testId('view-preset-edit').click();
  await expect(a.testId('view-preset-floating')).toBeVisible();
  await a.testId('view-preset-panel-dock').click();
  await expect(a.testId('view-preset-embed')).toBeVisible();
  await a.testId('view-preset-embed-close').click();
  await expect(a.testId('view-preset-embed')).toHaveCount(0);
  // 削除: 行を選んでコマンドバーの削除、確認の後に消える。
  await a.testId('view-preset-row-check').check();
  await a.testId('view-preset-delete-selected').click();
  await expect(a.testId('dialog-body')).toContainText('選んだ 1 件のビュープリセットを削除します。');
  await a.testId('dialog-confirm').click();
  await expect(rows(a)).toHaveCount(0);
  await expect(a.testId('view-preset-empty')).toBeVisible();
});

test('FT-4878 パノラマの表示で右クリックの「現在のビューを保存」で保存すると内訳がパノラマで、点群の表示へ戻ってから行を押すとそのパノラマが同じ向きで開き、プロジェクトの「今の視点を足す」でビュープリセットのアイテムが入って開くと再現する', async () => {
  const a = await launch('FT-4878', true);
  await a.testId('view-kind-pano').click();
  await expect.poll(async () => (await pano(a)).kind, { timeout: WAIT_MS }).toBe('pano');
  await waitStill(a);
  const p0 = await pano(a);
  const c = await canvasCenter(a);
  await a.page.mouse.click(c.x, c.y, { button: 'right' });
  await expect(a.testId('view-menu-save-preset')).toBeVisible();
  await a.testId('view-menu-save-preset').click();
  // 姿が埋め込み(既定)なので右パネルのビュープリセットの区画が開く。
  await expect(a.testId('right-section-viewPreset')).toBeVisible();
  await expect(a.testId('view-preset-summary')).toContainText('パノラマ');
  await expect(a.testId('view-preset-summary').locator('[data-row="crop"]')).toHaveCount(0);
  await a.testId('view-preset-name').fill('パノラマ 1');
  await a.testId('view-preset-save').click();
  await expect(rows(a)).toHaveCount(1);
  await expect(rows(a).first()).toContainText('パノラマ');
  await a.testId('view-kind-cloud').click();
  await expect.poll(async () => (await pano(a)).kind, { timeout: WAIT_MS }).toBe('cloud');
  await rows(a).first().click({ position: { x: 120, y: 12 } });
  await expect.poll(async () => (await pano(a)).currentId, { timeout: WAIT_MS }).toBe(p0.currentId);
  const p1 = await pano(a);
  log('FT-4878', { p0: p0.look, p1: p1.look });
  expect(Math.abs(p1.look!.yaw - p0.look!.yaw) + Math.abs(p1.look!.pitch - p0.look!.pitch) + Math.abs(p1.look!.fov - p0.look!.fov)).toBeLessThan(0.01);
  await expect(rows(a).first()).toHaveClass(/restored/);
  await a.shot('pano-restored');

  // プロジェクトの「今の視点を足す」: 点群の表示へ戻して、ビュープリセットとして保存してアイテムを足す。
  await a.testId('view-kind-cloud').click();
  await expect.poll(async () => (await pano(a)).kind, { timeout: WAIT_MS }).toBe('cloud');
  await waitStill(a);
  const v0 = (await doll(a)).view;
  await a.openLeftSection('project');
  await a.testId('project-add').click();
  await a.testId('project-name-ok').click();
  await a.testId('project-menu').click();
  await a.testId('project-cmd-addView').click();
  const item = a.page.locator('[data-testid="project-row"][data-kind="viewPreset"]');
  await expect(item).toHaveCount(1);
  await expect(item.getByTestId('project-row-name')).toHaveText(/^ビュー \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  await expect(rows(a)).toHaveCount(2);
  await dragCanvas(a, -150, 60);
  await waitStill(a);
  expect(viewDiff((await doll(a)).view, v0)).toBeGreaterThan(1);
  await item.dblclick();
  await expect.poll(async () => viewDiff((await doll(a)).view, v0), { timeout: WAIT_MS }).toBeLessThan(0.01);
  await a.shot('project-item');
  expect(presetFile(a, MAP_SITE_ID)?.presets.map((x) => x.state['display'])).toEqual(['pano', 'cloud']);
});
