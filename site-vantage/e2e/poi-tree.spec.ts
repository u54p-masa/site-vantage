// POI の表示の木の見本(機能設計 §33、機能試験仕様 test-functional/poi-tree.yml の FT-2000〜FT-2002・FT-2005)。偽 IVION の Alpha 現場の POI で流す。
// Alpha の POI: 501(消火器 601)・502(非常口 602)・503(種類なし)・504(階段 603)。グループ: 701 防災設備(601・602)・702 動線(603)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Page, expect, test } from '@playwright/test';
import { FakeIvion } from './fake-ivion/server.ts';
import { type AppHandle, launchApp } from './support/app.ts';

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

const markerIds = (page: Page): Promise<number[]> =>
  page.evaluate(() => ((globalThis as unknown as { __siteVantageTestRenderer?: { poiMarkers(): { id: number }[] | null } }).__siteVantageTestRenderer?.poiMarkers() ?? []).map((m) => m.id).sort((a, b) => a - b));

const check = (a: AppHandle, key: string) => a.page.locator(`[data-key="${key}"] [data-testid="poi-tree-check"]`);
const selectAll = (a: AppHandle) => a.testId('poi-tree-select-all');
const indeterminate = (a: AppHandle, key: string): Promise<boolean> => check(a, key).evaluate((el) => (el as HTMLInputElement).indeterminate);

async function useJapanese(a: AppHandle): Promise<void> {
  if ((await a.testId('language').innerText()).trim() !== '日本語') await a.testId('language').click();
  await expect(a.testId('language')).toHaveText('日本語');
}

test('FT-2000・FT-2001 POI の節は木を名前の順に件数付きで出し、既定は外れ。チェックで印が出入りし、グループは中間の見た目になる', async () => {
  app = await launchApp({ caseId: 'poi-tree' });
  await useJapanese(app);
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  // FT-2000 の 1: サイトを開く前は押せない。
  await expect(app.testId('left-tool-poi')).toBeDisabled();
  await app.openSite('Alpha 現場');
  await app.waitSettled();
  await app.openLeftSection('poi');
  await expect(app.testId('poi-tree-group').first()).toBeVisible();
  const rows = await app.page.locator('[data-testid="poi-tree-group"], [data-testid="poi-tree-type"]').evaluateAll((els) =>
    els.map((e) => [e.getAttribute('data-key'), e.querySelector('.label')?.textContent?.trim(), e.querySelector('[data-testid="poi-tree-count"]')?.textContent?.trim()]),
  );
  console.log(`[FT-2000] ${JSON.stringify(rows)}`);
  expect(rows).toEqual([
    ['g702', '動線', '1'],
    ['t603', '階段', '1'],
    ['g701', '防災設備', '2'],
    ['t601', '消火器', '1'],
    ['t602', '非常口', '1'],
    ['ungrouped', 'グループなし', '1'],
    ['untyped', '種類なし', '1'],
  ]);
  for (const el of await app.testId('poi-tree-check').all()) {
    await expect(el).not.toBeChecked();
    expect(await el.evaluate((e) => (e as HTMLInputElement).indeterminate)).toBe(false);
  }
  await expect(app.testId('poi-tree-head')).toContainText('表示 0 / 4 件');
  expect(await markerIds(app.page)).toEqual([]);
  await app.shot('tree-default');
  // FT-2000 の 3: POIツールに「POI を表示」は無く、一覧は全件。
  await app.openSection('poi');
  await expect(app.testId('show-pois')).toHaveCount(0);
  await expect(app.testId('poi-tool-row')).toHaveCount(4);

  // FT-2001: 種類 → グループ → グループ → すべて。
  await check(app, 't601').click();
  await expect.poll(() => markerIds(app!.page)).toEqual([501]);
  expect(await indeterminate(app, 'g701')).toBe(true);
  await check(app, 'g701').click();
  await expect.poll(() => markerIds(app!.page)).toEqual([501, 502]);
  await expect(check(app, 'g701')).toBeChecked();
  expect(await indeterminate(app, 'g701')).toBe(false);
  await app.shot('tree-group');
  await check(app, 'g701').click();
  await expect.poll(() => markerIds(app!.page)).toEqual([]);
  await selectAll(app).click();
  await expect.poll(() => markerIds(app!.page)).toEqual([501, 502, 503, 504]);
  await expect(app.testId('poi-tree-head')).toContainText('表示 4 / 4 件');
  await app.shot('tree-all');
  // ダークでも読める(人が見る)。
  await app.testId('theme').click();
  await app.shot('tree-all-dark');
  expect(await app.blocked()).toBe(0);
  expect(await app.findLeaks(fake.secrets())).toEqual([]);
});

test('FT-2002 入切はサイトごとに覚え、起動し直すと同じサイトで同じ入切になる', async () => {
  app = await launchApp({ caseId: 'poi-tree-memory' });
  await useJapanese(app);
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  await app.openSite('Alpha 現場');
  await app.waitSettled();
  await app.openLeftSection('poi');
  await check(app, 't603').click();
  await check(app, 'untyped').click();
  await expect.poll(() => markerIds(app!.page)).toEqual([503, 504]);
  const saved = (): unknown => (JSON.parse(readFileSync(join(app!.userData, 'settings.json'), 'utf8')) as { poiFilters?: { siteId: number; state: unknown }[] }).poiFilters?.map((r) => [r.siteId, r.state]);
  await expect.poll(saved).toEqual([[101, { types: [603], untyped: true }]]);

  // 別のサイトは覚えていない状態(全部外れ)。
  await app.openSite('Beta 倉庫');
  await app.waitSettled();
  await app.openLeftSection('poi');
  await expect(app.testId('poi-tree-all').or(app.testId('poi-tree-message')).first()).toBeVisible();
  for (const el of await app.testId('poi-tree-check').all()) await expect(el).not.toBeChecked();

  // 起動し直して同じサイトを開くと同じ入切。
  await app.close();
  await app.launch();
  await app.selectInstance('inst1');
  await expect(app.testId('login-start').or(app.testId('site-list')).first()).toBeVisible();
  if (await app.testId('login-start').isVisible()) {
    await app.testId('login-start').click();
    let opened: string[] = [];
    await expect.poll(async () => (opened = await app!.takeOpenedUrls()).length).toBe(1);
    fake.authorize(opened[0]!);
  }
  await app.testId('site-list').waitFor();
  await app.openSite('Alpha 現場');
  await app.waitSettled();
  await app.openLeftSection('poi');
  await expect.poll(() => markerIds(app!.page)).toEqual([503, 504]);
  await expect(check(app, 't603')).toBeChecked();
  await expect(check(app, 'untyped')).toBeChecked();
  await expect(check(app, 't601')).not.toBeChecked();
  await expect(check(app, 't602')).not.toBeChecked();
});

test('FT-2005 グループの行の矢印で種類の行を畳み、畳んだままグループのチェックで入切でき、畳みは起動し直しても残る', async () => {
  app = await launchApp({ caseId: 'poi-tree-fold' });
  await useJapanese(app);
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  await app.openSite('Alpha 現場');
  await app.waitSettled();
  await app.openLeftSection('poi');
  const toggle = (a: AppHandle, key: string) => a.page.locator(`[data-testid="poi-tree-group"][data-key="${key}"] [data-testid="poi-tree-toggle"]`);
  const typeKeys = (a: AppHandle): Promise<(string | null)[]> => a.testId('poi-tree-type').evaluateAll((els) => els.map((e) => e.getAttribute('data-key')));
  // 既定は全部開いている。
  await expect(app.testId('poi-tree-toggle')).toHaveCount(3);
  for (const el of await app.testId('poi-tree-toggle').all()) await expect(el).toHaveAttribute('aria-expanded', 'true');
  expect(await typeKeys(app)).toEqual(['t603', 't601', 't602', 'untyped']);
  // 防災設備を畳む。チェックは変わらない。
  await toggle(app, 'g701').click();
  await expect(toggle(app, 'g701')).toHaveAttribute('aria-expanded', 'false');
  await expect(toggle(app, 'g701')).toHaveText('▸');
  expect(await typeKeys(app)).toEqual(['t603', 'untyped']);
  expect(await markerIds(app.page)).toEqual([]);
  await app.shot('tree-folded');
  // 畳んだままグループのチェックで下の種類をまとめて入れる。
  await check(app, 'g701').click();
  await expect.poll(() => markerIds(app!.page)).toEqual([501, 502]);
  await expect(check(app, 'g701')).toBeChecked();
  expect(await typeKeys(app)).toEqual(['t603', 'untyped']);
  const saved = (): unknown => (JSON.parse(readFileSync(join(app!.userData, 'settings.json'), 'utf8')) as { poiFilters?: { siteId: number; state: unknown; collapsed?: unknown }[] }).poiFilters?.map((r) => [r.siteId, r.state, r.collapsed]);
  await expect.poll(saved).toEqual([[101, { types: [601, 602], untyped: false }, ['g701']]]);
  // 見出しの「すべて折り畳む」「すべて展開」(2026-11-05)。入切は変わらない。
  await app.testId('poi-tree-collapse-all').click();
  await expect(app.testId('poi-tree-type')).toHaveCount(0);
  await app.testId('poi-tree-expand-all').click();
  await expect.poll(() => typeKeys(app!)).toEqual(['t603', 't601', 't602', 'untyped']);
  expect(await markerIds(app.page)).toEqual([501, 502]);
  await toggle(app, 'g701').click();
  await expect(toggle(app, 'g701')).toHaveAttribute('aria-expanded', 'false');
  await expect.poll(saved).toEqual([[101, { types: [601, 602], untyped: false }, ['g701']]]);

  // 起動し直して同じサイトを開くと畳んだまま。
  await app.close();
  await app.launch();
  await app.selectInstance('inst1');
  await expect(app.testId('login-start').or(app.testId('site-list')).first()).toBeVisible();
  if (await app.testId('login-start').isVisible()) {
    await app.testId('login-start').click();
    let opened: string[] = [];
    await expect.poll(async () => (opened = await app!.takeOpenedUrls()).length).toBe(1);
    fake.authorize(opened[0]!);
  }
  await app.testId('site-list').waitFor();
  await app.openSite('Alpha 現場');
  await app.waitSettled();
  await app.openLeftSection('poi');
  await expect(toggle(app, 'g701')).toHaveAttribute('aria-expanded', 'false');
  expect(await typeKeys(app)).toEqual(['t603', 'untyped']);
  await expect.poll(() => markerIds(app!.page)).toEqual([501, 502]);
  // 開くと種類の行が戻り、チェックは入ったまま。
  await toggle(app, 'g701').click();
  await expect(toggle(app, 'g701')).toHaveText('▾');
  expect(await typeKeys(app)).toEqual(['t603', 't601', 't602', 'untyped']);
  await expect(check(app, 't601')).toBeChecked();
  await expect(check(app, 't602')).toBeChecked();
  await expect.poll(saved).toEqual([[101, { types: [601, 602], untyped: false }, undefined]]);
  expect(await app.blocked()).toBe(0);
  expect(await app.findLeaks(fake.secrets())).toEqual([]);
});

test('FT-2600 POI が 0 件の種類と icon が null の種類の行にもアイコンの絵が出る', async () => {
  // Alpha 現場(101)の種類に、POI の無い 605(アイコンあり)と 606(icon が null)を足す。
  const bodies = fake.poiBodies(101);
  fake.setPois(101, {
    poi_types: [
      ...(bodies.poi_types as unknown[]),
      { id: 605, name: { ja: 'ホース', en: 'Hose' }, icon: 'img/poi_navvis/hose.png', poi_type_group_id: 701 },
      { id: 606, name: { ja: '予備', en: 'Spare' }, icon: null, poi_type_group_id: 701 },
    ],
  });
  app = await launchApp({ caseId: 'poi-tree-icons' });
  await useJapanese(app);
  await app.loginWithMandate(fake, fake.F1, 'inst1');
  await app.openSite('Alpha 現場');
  await app.waitSettled();
  await app.openLeftSection('poi');
  const keys = ['t601', 't602', 't603', 't605', 't606'];
  const icons = () =>
    app!.page.locator('[data-testid="poi-tree-type"]').evaluateAll((els) =>
      els.map((e) => {
        const img = e.querySelector('img.icon') as HTMLImageElement | null;
        return [e.getAttribute('data-key'), img !== null && img.src.startsWith('blob:') && img.complete && img.naturalWidth > 0 ? 'img' : e.querySelector('.dot') !== null ? 'dot' : 'none', e.querySelector('[data-testid="poi-tree-count"]')?.textContent?.trim()];
      }),
    );
  await expect.poll(async () => (await icons()).filter((r) => keys.includes(r[0]!) && r[1] === 'img').length, { timeout: 30_000 }).toBe(keys.length).catch(async (e: unknown) => {
    console.log(`[FT-2600] ${JSON.stringify(await icons())} ${JSON.stringify(fake.records.filter((r) => r.subPath.startsWith('/img/')).map((r) => [r.subPath, r.status]))}`);
    throw e;
  });
  const rows = await icons();
  console.log(`[FT-2600] ${JSON.stringify(rows)}`);
  expect(rows.filter((r) => keys.includes(r[0]!) && r[1] !== 'img')).toEqual([]);
  // 種類なしの行は絵を持たないので既定の丸のまま。
  expect(rows.find((r) => r[0] === 'untyped')?.[1]).toBe('dot');
  expect(rows.find((r) => r[0] === 't605')?.[2]).toBe('0');
  expect(rows.find((r) => r[0] === 't606')?.[2]).toBe('0');
  await app.shot('tree-icons');
  const iconPaths = new Set(fake.records.filter((r) => r.subPath.startsWith('/img/')).map((r) => r.subPath));
  console.log(`[FT-2600] icons ${JSON.stringify([...iconPaths].sort())}`);
  expect(iconPaths.has('/img/poi_navvis/hose.png')).toBe(true);
  expect(iconPaths.has('/img/poi_navvis/generic_poi.png')).toBe(true);
  expect(await app.blocked()).toBe(0);
  expect(await app.findLeaks(fake.secrets())).toEqual([]);
});
