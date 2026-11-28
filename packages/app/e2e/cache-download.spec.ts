// サイトごとのダウンロードの主なケース(機能試験 test-functional/cache-download.yml の FT-3100〜FT-3102。詳細設計 §49、機能設計 §49)。
// 見本のサイト(Alpha 現場など)に地図棟(pano-map-site.ts。部屋の x = 7.5 m に仕切り、パノラマ 3 枚、カラーの地図とグリッドマップ、階 2 つ)を足し、地図棟に POI 2 件を置く。
// (1) Alpha 現場を開いたまま、開いていない地図棟を行のメニューからダウンロードし、取得中の表示(行・節の見出しの下・右パネル)と完了の印を見て、解除する(FT-3100・FT-3102)、
// (2) ダウンロードした地図棟を IVION と CDN に届かない状態で開き、全部の表示が出て、届く要求が無いことを見る(FT-3101)、
// (3) 種類のアイコンの参照に インスタンスの直下の既定・data:・別のオリジン・404 を持たせてダウンロードし、取得できず 2 件の理由と詳細なログを見る(FT-3104)。
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { type Locator, expect, test } from '@playwright/test';
import type { FloorMapProbe, PanoViewProbe } from '../src/shared/test-probe.ts';
import { MAP_PANOS, MAP_SHIFT, MAP_SITE_ID, MAP_SITE_NAME, mapSiteModel, panoMapSite } from './fake-ivion/pano-map-site.ts';
import { ALPHA_POIS } from './fake-ivion/poi.ts';
import { FakeIvion } from './fake-ivion/server.ts';
import { type AppHandle, WAIT_MS, launchApp } from './support/app.ts';
import { openCache, openLeft } from './support/display.ts';
import { JA_ENV } from './support/ft.ts';

let fake: FakeIvion;
let app: AppHandle | null = null;

test.afterEach(async ({}, info) => {
  if (info.status !== info.expectedStatus) for (const l of app?.consoleLines.filter((x) => /error/i.test(x)).slice(0, 30) ?? []) console.log(`console: ${l.slice(0, 400)}`);
  await app?.cleanup();
  app = null;
  await fake.stop();
});

type V3 = readonly [number, number, number];
const at = (p: V3): number[] => [p[0] + MAP_SHIFT[0], p[1] + MAP_SHIFT[1], p[2] + MAP_SHIFT[2]];
const poi = (id: number, title: string, type: number, p: V3) => ({ id, scs_location: at(p), titles: { ja: title }, descriptions: {}, poi_type_id: type, icon: null, importance: 0, updated_date: null, visibility_check: false, attributes: {} });

type Probe = { panoView(): PanoViewProbe | null; floorMap(): FloorMapProbe | null; poiMarkers(): { id: number }[] | null; dollhouse(): { floors: number } | null };
const panoProbe = (a: AppHandle): Promise<PanoViewProbe> => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.panoView()!);
const mapProbe = (a: AppHandle): Promise<FloorMapProbe> => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.floorMap()!);
const poiMarkers = (a: AppHandle) => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.poiMarkers() ?? []);
const floors = (a: AppHandle): Promise<number> => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.dollhouse()?.floors ?? -1);

/** viewer:floor-maps のグリッドマップの数(開いているサイトの取り回し番号は試しに呼んで見つける。他の番号は aborted)。 */
const gridmaps = (a: AppHandle): Promise<number> =>
  a.page.evaluate(async () => {
    const bridge = (globalThis as unknown as { siteVantage: { viewerFloorMaps(h: number): Promise<{ ok: boolean; value?: { maps: unknown[] } }> } }).siteVantage;
    for (let h = 1; h <= 40; h++) {
      const r = await bridge.viewerFloorMaps(h);
      if (r.ok) return r.value!.maps.length;
    }
    return -1;
  });

async function start(caseId: string): Promise<AppHandle> {
  fake = await FakeIvion.start({ extraSites: [await panoMapSite({ partitionX: 7.5 })] });
  fake.setSiteModel(MAP_SITE_ID, mapSiteModel());
  fake.setPois(MAP_SITE_ID, { pois: [poi(15101, 'P1 消火器', 601, [3, 2, 1]), poi(15102, 'P2 階段', 603, [5, 5, 1.2])], poi_types: ALPHA_POIS.types, poi_type_groups: ALPHA_POIS.groups });
  const a = await launchApp({ caseId, extraEnv: { ...JA_ENV } });
  app = a;
  await a.loginWithMandate(fake, fake.F1, 'inst1');
  return a;
}

/** サイトの行(li)。 */
const siteItem = (a: AppHandle, name: string): Locator => a.page.locator('li.item', { has: a.page.getByTestId('site-row').filter({ hasText: name }) });

/** 行のメニューの項目の testid(区切りを含む並び)。 */
const menuItems = async (item: Locator): Promise<string[]> => {
  await expect(item.locator('.menu')).toBeVisible();
  return item.locator('.menu > *').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid') ?? (e.classList.contains('sep') ? 'sep' : '?')));
};

test('FT-3100・FT-3102 開いていないサイトを行のメニューからダウンロードすると取得中の表示が出て完了の印になり、解除で印と一覧の行が消える', async () => {
  test.setTimeout(6 * 60_000);
  const a = await start('ft-3100');
  await a.openSite('Alpha 現場');
  await a.waitSettled();
  const hold = fake.inject({ method: 'GET', file: 'pano/2.nvr', action: { type: 'hold' } });

  // FT-3100 手順 1: 右クリックのメニューの先頭が「ダウンロード」、区切りの下に「キャッシュを削除」。
  const item = siteItem(a, MAP_SITE_NAME);
  await item.click({ button: 'right' });
  expect(await menuItems(item)).toEqual(['site-download-download', 'sep', 'site-cache-delete']);
  await expect(a.testId('cache-include-pois')).toHaveCount(0);
  await item.getByTestId('site-download-download').click();

  // 手順 2: 取得中の表示。
  await hold.waitHeld(1, 120_000);
  const badge = item.getByTestId('site-download');
  await expect(badge).toHaveAttribute('data-state', 'fetching');
  await expect(badge).toContainText(/ダウンロード中 \d+%/);
  await expect(badge.locator('.dl-bar')).toHaveCount(1);
  await expect(badge.locator('.dl-icon.spin')).toHaveCount(1);
  const status = a.testId('site-download-status');
  await expect(status).toContainText(new RegExp(`ダウンロード中: ${MAP_SITE_NAME} \\d+%`));
  await expect(status.locator('.dl-icon.spin')).toHaveCount(1);
  await expect(a.page.locator('li.item.selected')).toContainText('Alpha 現場');
  const rowText = `行: ${await badge.innerText()} / 見出しの下: ${await status.innerText()}`;
  await a.shot('ft3100-fetching');
  // PIN の行は左パネルのキャッシュの節(2026-11-07 に右パネルから移した)。見てから接続先とサイトの節へ戻る。
  await openCache(a.page);
  const row = a.testId('pin-row');
  await expect(row.getByTestId('pin-status')).toContainText(/ダウンロード中 \d+%/);
  console.log(`[FT-3100] ${rowText} / キャッシュの節: ${await row.getByTestId('pin-status').innerText()}`);
  await a.shot('ft3100-fetching-cache');
  await openLeft(a.page, 'site');

  // 手順 3: 解放して完了まで。
  hold.release();
  await expect(badge).toHaveAttribute('data-state', 'done', { timeout: 120_000 });
  await expect(badge).toContainText('✓');
  await expect(badge).toContainText(/\d+ MB|<1 MB|\d+\.\d\d GB/);
  await expect(status).toHaveCount(0);
  for (const kind of ['pois', 'poi_types', 'poi_type_groups']) expect(fake.records.some((r) => r.subPath === `/api/site/${MAP_SITE_ID}/${kind}` && r.status === 200), kind).toBe(true);
  expect(fake.records.some((r) => r.subPath.includes('/img/poi_navvis/') && r.method === 'GET' && r.status === 200), 'POI のアイコン').toBe(true);
  await a.shot('ft3100-done');
  await openCache(a.page);
  await expect(row).toContainText('POI あり');
  await expect(row).toHaveAttribute('data-pin-state', 'done');
  await a.shot('ft3100-done-cache');
  await openLeft(a.page, 'site');

  // FT-3102: 「⋮」のメニューに取り直しと解除。解除で印と一覧の行が消え、大きさは残る。
  await item.hover();
  await item.getByTestId('site-menu').click();
  expect(await menuItems(item)).toEqual(['site-download-refresh', 'site-download-unpin', 'sep', 'site-cache-delete']);
  await expect(item.getByTestId('site-download-refresh')).toHaveText('差分を確認して取り直す');
  await expect(item.getByTestId('site-download-unpin')).toHaveText('ダウンロードを解除');
  await item.getByTestId('site-download-unpin').click();
  await expect(badge).toHaveCount(0);
  await expect(item.getByTestId('site-cache-size')).toBeVisible();
  await a.shot('ft3102-unpinned');
  await openCache(a.page);
  await expect(a.testId('pin-row')).toHaveCount(0);
  expect(await a.findLeaks(fake.secrets())).toEqual([]);
});

test('FT-3101 ダウンロードしたサイトは IVION に接続できない間も、点群・印・パノラマと奥行き・2D フロアマップ・POI・階が全部出る', async () => {
  test.setTimeout(8 * 60_000);
  const a = await start('ft-3101');
  await a.openSite(MAP_SITE_NAME);
  await a.waitSettled();
  const drawn = await a.drawnPoints();
  const item = siteItem(a, MAP_SITE_NAME);
  await item.click({ button: 'right' });
  await item.getByTestId('site-download-download').click();
  await expect(item.getByTestId('site-download')).toHaveAttribute('data-state', 'done', { timeout: 180_000 });

  // 手順 1: 届かなくし、同じ user-data で起動し直す(メモリに持った写真・地図を使わず、PIN の記録だけから開く)。
  await a.close();
  fake.setUnreachable('iv', true);
  fake.setCdnUnreachable(true);
  const before = fake.records.length;
  await a.launch();
  await a.selectInstance('inst1');
  await expect(a.testId('offline-badge')).toBeVisible({ timeout: WAIT_MS });
  await expect(a.testId('site-row')).toHaveText([MAP_SITE_NAME]);

  // 手順 2: 開いて、点群・印・階・地図。
  await a.openSite(MAP_SITE_NAME);
  await a.waitSettled();
  expect(await a.drawnPoints()).toBe(drawn);
  await expect.poll(async () => (await panoProbe(a)).panos, { message: 'パノラマの一覧' }).toBe(MAP_PANOS.length);
  await expect.poll(async () => (await panoProbe(a)).shown.length, { message: 'ロケーションマーカー' }).toBe(3);
  await expect.poll(() => floors(a), { message: '階の切り取りの階' }).toBe(2);
  await expect.poll(async () => (await mapProbe(a)).drawn?.tiles ?? 0, { message: 'カラーの地図のタイル' }).toBeGreaterThan(0);
  expect(await gridmaps(a), 'グリッドマップ').toBe(1);
  await a.shot('ft3101-offline-cloud');

  // 手順 3: POI の木・印・アイコン。
  await a.openLeftSection('poi');
  await expect(a.testId('poi-tree-group').first()).toBeVisible({ timeout: WAIT_MS });
  await expect(a.testId('poi-tree-type').first()).toBeVisible();
  await a.showAllPois();
  await expect.poll(async () => (await poiMarkers(a)).length, { message: '3D 表示の POI の印' }).toBe(2);
  await expect.poll(async () => ((await mapProbe(a)).drawn?.pois ?? []).filter((p) => p.icon).length, { message: '地図の POI の絵' }).toBeGreaterThan(0);
  await a.shot('ft3101-offline-poi');

  // 手順 4: 遮蔽を入れてパノラマ 1 に入る。
  // 地図のパノラマ 1(画像 ID の最小。見本のサイトの組み合わせで ID は振り直される)の印のクリックで撮影位置へ動く。
  const canvas = (await a.testId('floor-map-canvas').boundingBox())!;
  await expect.poll(async () => (await mapProbe(a)).drawn?.panos.length ?? 0, { message: '地図の印' }).toBe(3);
  const first = (await mapProbe(a)).drawn!.panos.reduce((x, y) => (y.imageId < x.imageId ? y : x));
  await a.page.mouse.click(canvas.x + first.x, canvas.y + first.y);
  await expect.poll(async () => (await panoProbe(a)).position![2]!, { message: '撮影位置へ動かない' }).toBeLessThan(2);
  // 遮蔽は 3D 表示の帯の pano-markers-occlusion(印のトグル pano-markers-toggle が ON のときだけ押せる。2026-11-07 に右パネルの表示の区画から移した)。
  await expect(a.testId('pano-markers-toggle')).toHaveAttribute('aria-pressed', 'true');
  const occ = a.testId('pano-markers-occlusion');
  await expect(occ).toBeEnabled();
  if ((await occ.getAttribute('aria-pressed')) !== 'true') await occ.click();
  await expect(occ).toHaveAttribute('aria-pressed', 'true');
  await a.testId('view-kind-pano').click();
  await expect.poll(async () => (await panoProbe(a)).currentId).toBe(first.imageId);
  await expect.poll(async () => (await panoProbe(a)).stage, { message: '細かい写真' }).toBe('fine');
  await expect.poll(async () => (await panoProbe(a)).depthImageId, { message: '奥行きの画像' }).toBe(first.imageId);
  await expect.poll(async () => (await panoProbe(a)).depthSphere, { message: '奥行きの球' }).toBe(true);
  await a.shot('ft3101-offline-pano');

  // 手順 5: 届いた要求が無い。
  expect(fake.records.slice(before).filter((r) => !r.dropped)).toEqual([]);
  expect(await a.findLeaks(fake.secrets())).toEqual([]);
});

test('FT-3104 取得できなかったアイコンは件数・種類・理由がツールチップに出て、詳細なログが残り、data: と既定のアイコンは数えない', async () => {
  test.setTimeout(6 * 60_000);
  const a = await start('ft-3104');
  // 種類のアイコン: (1) null = インスタンスの直下の既定のアイコン img/poi_navvis/generic_poi.png(取れる)、(2) data:(取らず数えない)、(3) 別のオリジン、(4) 404。
  const outside = 'https://icons.example.invalid/img/external.png?x_authorization=MARK_FT3104_TOKEN';
  const gone = 'img/poi_custom/gone.png';
  fake.setPoiIconRefs(MAP_SITE_ID, [null, 'data:image/png;base64,iVBORw0KGgo=', outside, gone]);
  fake.removeIcon(gone);
  await a.openLeftSection('site');
  const item = siteItem(a, MAP_SITE_NAME);
  await item.click({ button: 'right' });
  await item.getByTestId('site-download-download').click();
  const badge = item.getByTestId('site-download');
  await expect(badge).toHaveAttribute('data-state', 'done', { timeout: 180_000 });

  // 手順 1: 既定のアイコンは取れ、別のオリジンへは要求を出さない。
  expect(fake.records.some((r) => r.subPath === '/img/poi_navvis/generic_poi.png' && r.method === 'GET' && r.status === 200), '既定のアイコン').toBe(true);
  expect(fake.records.some((r) => r.subPath === `/${gone}` && r.status === 404), '404 のアイコン').toBe(true);

  // 手順 2: 行のツールチップに件数と最初の理由、サイトの情報の「取得できず」に 2 件とその一覧。
  const title = (await badge.getAttribute('title')) ?? '';
  expect(title).toMatch(/取得できず 2 件。最初: アイコン /);
  await a.pickSite(MAP_SITE_NAME);
  const skipped = a.testId('site-info-skipped');
  await expect(skipped).toHaveText('2 件');
  const list = ((await skipped.getAttribute('title')) ?? '').split('\n');
  expect(list.sort()).toEqual([`アイコン ${gone}: IVION に無い(404)`, 'アイコン https://icons.example.invalid/img/external.png: インスタンスの外の参照'].sort());
  console.log(`[FT-3104] 行: ${title.replaceAll('\n', ' / ')} / 情報: ${list.join(' / ')}`);
  await a.shot('ft3104-skipped');

  // 手順 3: メニューに「取得できなかった記録を開く」があり、ログのファイルに 2 件の理由が書かれている。
  await item.click({ button: 'right' });
  expect(await menuItems(item)).toEqual(['site-download-refresh', 'site-download-unpin', 'site-download-log', 'sep', 'site-cache-delete']);
  await a.page.keyboard.press('Escape');
  const root = join(a.userData, 'logs', 'download');
  const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.json'));
  expect(files).toHaveLength(1);
  const log = JSON.parse(readFileSync(join(root, files[0]!), 'utf8')) as { state: string; skipped: number; siteId: number; entries: { kind: string; ref: string; url: string | null; reason: string; status?: number; from?: string[] }[] };
  expect(log).toMatchObject({ state: 'done', skipped: 2, siteId: MAP_SITE_ID });
  const byReason = Object.fromEntries(log.entries.map((e) => [e.reason, e]));
  expect(byReason['notFound']).toMatchObject({ kind: 'icon', ref: gone, status: 404, from: ['poiType'] });
  expect(byReason['notFound']!.url).toContain(`/${gone}`);
  expect(byReason['outside']).toMatchObject({ kind: 'icon', from: ['poiType'] });
  expect(byReason['outside']!.ref).toContain('https://icons.example.invalid/img/external.png');
  expect(JSON.stringify(log)).not.toContain('MARK_FT3104_TOKEN');
  expect(log.entries.some((e) => e.ref.startsWith('data:'))).toBe(false);
  expect(await a.findLeaks([...fake.secrets(), 'MARK_FT3104_TOKEN'])).toEqual([]);
});
