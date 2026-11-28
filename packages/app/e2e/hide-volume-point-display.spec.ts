// スペースクリアの作成・編集中の点群の見せ方(機能試験仕様 test-functional/hide-volume-6.yml の FT-4850〜FT-4852。共通の手順は §2.20)。
// FT-4850・FT-4851 は偽 IVION のドールハウス棟(ID 150。部屋 x 50〜62・y 60〜68・z 0〜3、−x の壁が緑・+x の壁が赤)で手順 HE(緑の壁を囲んで止める)の後に数える。
// FT-4852 はパノラマを持つ地図棟(ID 140)で、追加の置く前のセッションのままパノラマの表示へ入る。
import { expect, test } from '@playwright/test';
import { MAP_SITE_ID, MAP_SITE_NAME, mapSiteModel, panoMapSite } from './fake-ivion/pano-map-site.ts';
import { FakeIvion } from './fake-ivion/server.ts';
import { AppHandle } from './support/app.ts';
import { JA_ENV, waitStill } from './support/ft.ts';
import { ariaDisabled, hv, log, op, pointsProbe, reopen, savedPointDisplay, session, startDollhouse, stepHA, stepHE, stepHR, tooltip, topView, wallAndMagenta } from './support/hide-volume.ts';

let fake: FakeIvion | null = null;
let app: AppHandle | null = null;

test.afterEach(async () => {
  await app?.cleanup();
  app = null;
  await fake?.stop();
  fake = null;
});

/** 手順 HF と同じく view-fit で数え、視点の向きを鳥瞰のまま戻さずに数えた値を返す(セッションの間の見え方の比較は同じ視点で行う)。 */
async function countAtFit(a: AppHandle): Promise<{ green: number; red: number; magenta: number }> {
  await a.testId('view-fit').click();
  await a.waitSettled();
  await waitStill(a);
  return wallAndMagenta(a);
}

/** チェックを押して、口 HN の値が want になるまで待つ。 */
async function check(a: AppHandle, id: 'hide-volume-points-inside-only' | 'hide-volume-points-highlight', key: 'insideOnly' | 'highlight', want: boolean): Promise<void> {
  await op(a, id).click();
  await expect.poll(async () => (await pointsProbe(a))[key], { timeout: 10_000 }).toBe(want);
  await a.page.waitForTimeout(300);
}

test('FT-4850 区画「点群の表示」の 2 つのチェックで、作成中の立体の外の点を描かず・中の点をマゼンタにでき、ほかは変えず、押した値を設定に覚える', async () => {
  test.setTimeout(8 * 60_000);
  const s = await startDollhouse('FT-4850');
  fake = s.fake;
  app = s.app;
  const a = app;
  await stepHR(a, fake);
  await stepHE(a);
  const box = op(a, 'hide-volume-point-display');
  await expect(box).toBeVisible();
  const text = (await box.innerText()).split('\n').map((t) => t.trim()).filter((t) => t !== '');
  const inside = op(a, 'hide-volume-points-inside-only');
  const highlight = op(a, 'hide-volume-points-highlight');
  const initial = { checked: [await inside.isChecked(), await highlight.isChecked()], disabled: [await ariaDisabled(inside), await ariaDisabled(highlight)], probe: await pointsProbe(a), saved: savedPointDisplay(a) };
  // 区画は保存の行の上にある(DOM の順)。
  const order = await a.page.evaluate(() => {
    const host = document.querySelector('[data-testid="hide-volume-embed"], [data-testid="hide-volume-floating"]');
    const pd = host?.querySelector('[data-testid="hide-volume-point-display"]');
    const save = host?.querySelector('[data-testid="hide-volume-save"]');
    return pd !== null && pd !== undefined && save !== null && save !== undefined ? Boolean(pd.compareDocumentPosition(save) & Node.DOCUMENT_POSITION_FOLLOWING) : null;
  });
  const c0 = await countAtFit(a);
  await a.shot('off-off');
  await check(a, 'hide-volume-points-highlight', 'highlight', true);
  const p1 = await pointsProbe(a);
  const c1 = await countAtFit(a);
  await a.shot('off-on');
  const preview1 = (await hv(a)).preview !== null;
  await check(a, 'hide-volume-points-inside-only', 'insideOnly', true);
  const p2 = await pointsProbe(a);
  const c2 = await countAtFit(a);
  await a.shot('on-on');
  await check(a, 'hide-volume-points-highlight', 'highlight', false);
  const p3 = await pointsProbe(a);
  const c3 = await countAtFit(a);
  await a.shot('on-off');
  const saved3 = savedPointDisplay(a);
  await check(a, 'hide-volume-points-inside-only', 'insideOnly', false);
  const c4 = await countAtFit(a);
  const saved4 = savedPointDisplay(a);
  const s4 = await session(a);
  log('FT-4850', { text, initial, order, c0, p1, c1, preview1, p2, c2, p3, c3, saved3, c4, saved4, placed: s4?.placed });
  // 1 区画と初めの値
  expect.soft(text).toEqual(['点群の表示', 'クリア領域内の点群のみ描画', 'クリア領域の点群をハイライト表示']);
  expect.soft(order).toBe(true);
  expect.soft(initial.checked).toEqual([false, false]);
  expect.soft(initial.disabled).toEqual([false, false]);
  expect.soft(initial.probe).toEqual({ insideOnly: false, highlight: false, blocked: null, applied: { insideOnly: false, highlight: false } });
  expect.soft(c0.green).toBeGreaterThan(1000);
  expect.soft(c0.red).toBeGreaterThan(1000);
  expect.soft(c0.magenta).toBeLessThan(50);
  // 2 ハイライト: 中の緑の壁がマゼンタになり、外の赤は残る
  expect.soft(p1.applied).toEqual({ insideOnly: false, highlight: true });
  expect.soft(c1.magenta).toBeGreaterThan(c0.green * 0.5);
  expect.soft(c1.green).toBeLessThan(c0.green * 0.05);
  expect.soft(c1.red).toBeGreaterThan(c0.red * 0.8);
  expect.soft(preview1).toBe(true);
  // 3 2 つとも: 外の赤が描かれず、中はマゼンタのまま
  expect.soft(p2.applied).toEqual({ insideOnly: true, highlight: true });
  expect.soft(c2.red).toBeLessThan(c0.red * 0.01);
  expect.soft(c2.magenta).toBeGreaterThan(c0.green * 0.5);
  // 4 領域内のみ: 中の緑が元の色で戻り、外の赤は描かれない
  expect.soft(p3.applied).toEqual({ insideOnly: true, highlight: false });
  expect.soft(c3.green).toBeGreaterThan(c0.green * 0.5);
  expect.soft(c3.red).toBeLessThan(c0.red * 0.01);
  expect.soft(c3.magenta).toBeLessThan(50);
  expect.soft(saved3).toEqual({ pointsInsideOnly: true, pointsHighlight: false });
  // 5 2 つとも外すと元の見え方。押した値は設定に残り、セッションは続く
  expect.soft(c4.red).toBeGreaterThan(c0.red * 0.8);
  expect.soft(c4.green).toBeGreaterThan(c0.green * 0.5);
  expect.soft(saved4).toEqual({ pointsInsideOnly: false, pointsHighlight: false });
  expect.soft(s4?.placed).toBe(true);
});

test('FT-4851 入れた見せ方はキャンセルで元の表示に戻るが値は残り、アプリを開き直して始めたセッションで置いた時点から効く', async () => {
  test.setTimeout(8 * 60_000);
  const s = await startDollhouse('FT-4851');
  fake = s.fake;
  app = s.app;
  const a = app;
  await stepHR(a, fake);
  await stepHE(a);
  await check(a, 'hide-volume-points-highlight', 'highlight', true);
  await check(a, 'hide-volume-points-inside-only', 'insideOnly', true);
  const c1 = await countAtFit(a);
  await op(a, 'hide-volume-cancel').click();
  await expect.poll(async () => await session(a), { timeout: 15_000 }).toBeNull();
  const p2 = await pointsProbe(a);
  const c2 = await countAtFit(a);
  const saved2 = savedPointDisplay(a);
  await a.shot('after-cancel');
  await reopen(a, fake);
  await a.testId('hide-volume-add').click();
  await expect.poll(async () => (await session(a))?.placed ?? null, { timeout: 15_000 }).toBe(false);
  const before = { checked: [await op(a, 'hide-volume-points-inside-only').isChecked(), await op(a, 'hide-volume-points-highlight').isChecked()], probe: await pointsProbe(a) };
  await op(a, 'hide-volume-cancel').click();
  await expect.poll(async () => await session(a), { timeout: 15_000 }).toBeNull();
  await topView(a, 'FT-4851');
  await stepHA(a, [50.5, 64, 0], 'FT-4851');
  const p3 = await pointsProbe(a);
  const c3 = await countAtFit(a);
  await a.shot('reopened-placed');
  log('FT-4851', { c1, p2, c2, saved2, before, p3, c3 });
  expect.soft(c1.red).toBeLessThan(50);
  expect.soft(p2).toEqual({ insideOnly: true, highlight: true, blocked: null, applied: { insideOnly: false, highlight: false } });
  expect.soft(c2.red).toBeGreaterThan(1000);
  expect.soft(c2.green).toBeGreaterThan(1000);
  expect.soft(c2.magenta).toBeLessThan(50);
  expect.soft(saved2).toEqual({ pointsInsideOnly: true, pointsHighlight: true });
  expect.soft(before.checked).toEqual([true, true]);
  expect.soft(before.probe.applied).toEqual({ insideOnly: false, highlight: false });
  expect.soft(p3.applied).toEqual({ insideOnly: true, highlight: true });
  expect.soft(c3.red).toBeLessThan(50);
  expect.soft(c3.magenta).toBeGreaterThan(50);
});

test('FT-4852 パノラマの表示の間は 2 つのチェックが押せず理由がツールチップに出て、押しても値が変わらず、点群の表示へ戻ると押せる', async () => {
  test.setTimeout(6 * 60_000);
  fake = await FakeIvion.start({ catalog: 'none', extraSites: [await panoMapSite()] });
  fake.setSiteModel(MAP_SITE_ID, mapSiteModel());
  const a = new AppHandle({ caseId: 'FT-4852', extraEnv: { ...JA_ENV } });
  const { rmSync } = await import('node:fs');
  rmSync(a.workDir, { recursive: true, force: true });
  app = a;
  await a.launch();
  await a.loginWithMandate(fake, fake.F1, 'inst1');
  await a.setLanguage('ja');
  await a.openSite(MAP_SITE_NAME);
  await a.waitSettled();
  await waitStill(a);
  await a.openSection('hideVolume');
  await a.testId('hide-volume-add').click();
  await expect.poll(async () => (await session(a))?.placed ?? null, { timeout: 15_000 }).toBe(false);
  const inside = op(a, 'hide-volume-points-inside-only');
  const highlight = op(a, 'hide-volume-points-highlight');
  const cloud = { disabled: [await ariaDisabled(inside), await ariaDisabled(highlight)], tip: await tooltip(op(a, 'hide-volume-point-display-checks')), probe: await pointsProbe(a) };
  await a.testId('view-kind-pano').click();
  await expect.poll(async () => (await pointsProbe(a)).blocked, { timeout: 15_000 }).toBe('panorama');
  await expect.poll(async () => await ariaDisabled(highlight), { timeout: 5_000 }).toBe(true).catch(() => undefined);
  const pano = { disabled: [await ariaDisabled(inside), await ariaDisabled(highlight)], tip: await tooltip(op(a, 'hide-volume-point-display-checks')), described: await inside.getAttribute('aria-describedby') };
  await highlight.click({ force: true });
  await a.page.waitForTimeout(500);
  const afterClick = { probe: await pointsProbe(a), checked: await highlight.isChecked(), saved: savedPointDisplay(a) };
  await a.shot('pano');
  await a.testId('view-kind-cloud').click();
  await expect.poll(async () => (await pointsProbe(a)).blocked, { timeout: 15_000 }).toBeNull();
  // 口は signal を直に読むので、画面の描き直しを待ってから読む。
  await expect.poll(async () => await ariaDisabled(highlight), { timeout: 5_000 }).toBe(false).catch(() => undefined);
  const back = { disabled: [await ariaDisabled(inside), await ariaDisabled(highlight)] };
  await highlight.click();
  await expect.poll(async () => (await pointsProbe(a)).highlight, { timeout: 10_000 }).toBe(true);
  const placed = (await session(a))?.placed ?? null;
  log('FT-4852', { cloud, pano, afterClick, back, placed });
  expect.soft(cloud.disabled).toEqual([false, false]);
  expect.soft(cloud.tip).toBe('');
  expect.soft(cloud.probe).toEqual({ insideOnly: false, highlight: false, blocked: null, applied: { insideOnly: false, highlight: false } });
  expect.soft(pano.disabled).toEqual([true, true]);
  expect.soft(pano.tip).toBe('パノラマ表示では点群が描かれないため選べません');
  expect.soft(pano.described).not.toBeNull();
  expect.soft(afterClick.probe.highlight).toBe(false);
  expect.soft(afterClick.checked).toBe(false);
  expect.soft(afterClick.saved.pointsHighlight ?? false).toBe(false);
  expect.soft(back.disabled).toEqual([false, false]);
  // 置く前に押しても値は覚え、見せ方は当てない。
  expect.soft(placed).toBe(false);
  expect.soft((await pointsProbe(a)).applied).toEqual({ insideOnly: false, highlight: false });
});
