// 右パネルの POIツールの見本(機能設計 §26、機能試験仕様 test-functional/poi-tools.yml の FT-1900〜FT-1910)。偽 IVION の Alpha 現場の POI で流す。
// 書き込み(作成・更新・削除)は偽 IVION だけで試す(本物の IVION は読み取りだけ)。ファイルの画面は electron の dialog を差し替える。
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Page, expect, test } from '@playwright/test';
import * as XLSX from 'xlsx';
import { FakeIvion } from './fake-ivion/server.ts';
import { ALPHA_POIS } from './fake-ivion/poi.ts';
import { type AppHandle, AppHandle as Handle } from './support/app.ts';
import { JA_ENV } from './support/ft.ts';

let fake: FakeIvion | null = null;
let app: AppHandle | null = null;

test.beforeEach(async () => {
  fake = await FakeIvion.start();
});

test.afterEach(async () => {
  await app?.cleanup();
  app = null;
  await fake?.stop();
  fake = null;
});

const SITE = 101;
/** Alpha 現場の POI に、内部の POI(505)と位置未登録の POI(506)を足す。 */
const EXTRA = [
  { id: 505, scs_location: [2, 2, 2], titles: { ja: '内部' }, descriptions: {}, poi_type_id: null, icon: null, importance: 0, updated_date: null, visibility_check: false, attributes: { RvcPoiModel: 'mmviewProject' } },
  { id: 506, scs_location: [0, 0, -3776], titles: { ja: '未配置の消火器' }, descriptions: {}, poi_type_id: 601, icon: null, importance: 0, updated_date: null, visibility_check: false, attributes: { code: 'U-1' }, security: { group_read: 0, group_write: 900, can_write: true } },
];

async function start(caseId: string, extra: readonly Record<string, unknown>[] = EXTRA): Promise<AppHandle> {
  const h = new Handle({ caseId, extraEnv: { ...JA_ENV } });
  app = h;
  await h.launch();
  fake!.setPois(SITE, { pois: [...ALPHA_POIS.pois, ...extra] });
  await h.loginWithMandate(fake!, fake!.F1, 'inst1');
  await h.openSite('Alpha 現場');
  await h.waitSettled();
  // 印は既定で出さない(機能設計 §33.6)。印を使うケースのために全部入れる。
  await h.showAllPois();
  await h.openSection('poi');
  await expect(h.testId('poi-tool-row').first()).toBeVisible();
  return h;
}

const rowIds = async (a: AppHandle): Promise<number[]> => (await a.testId('poi-tool-row').evaluateAll((els) => els.map((e) => Number(e.getAttribute('data-poi-id')))));
const row = (a: AppHandle, id: number) => a.page.locator(`[data-testid="poi-tool-row"][data-poi-id="${id}"]`);

/** 開く・保存の画面を差し替える(次の 1 回だけでなく、置き換えるまで同じ値を返す)。 */
async function stubDialogs(a: AppHandle, files: { open?: string; save?: string }): Promise<void> {
  await a.app.evaluate(({ dialog }, f) => {
    const d = dialog as unknown as Record<string, unknown>;
    if (f.open !== undefined) d['showOpenDialog'] = async () => ({ canceled: false, filePaths: [f.open] });
    if (f.save !== undefined) d['showSaveDialog'] = async () => ({ canceled: false, filePath: f.save });
  }, files);
}

function writeBook(path: string, rows: unknown[][]): void {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'Sheet1');
  writeFileSync(path, new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer));
}

interface Marker {
  readonly id: number;
  readonly x: number;
  readonly y: number;
}
const markers = (page: Page): Promise<Marker[]> => page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer?: { poiMarkers(): Marker[] | null } }).__siteVantageTestRenderer?.poiMarkers() ?? []);

test('POIツール(見本) 区画・一覧の並び・絞り込み・並べ替え・詳細と視点の移動・言語とテーマ(FT-1900〜FT-1903・FT-1910)', async () => {
  const a = await start('poi-tools-list');
  // FT-1900: 区画の名前と、POI を表示の置き場所。
  await expect(a.testId('right-tool-poi')).toHaveAttribute('title', 'POIツール');
  // 「POI を表示」は除いた(機能設計 §33)。
  await expect(a.testId('right-section-poi').getByTestId('show-pois')).toHaveCount(0);
  await expect(a.testId('right-section-settings')).toHaveCount(0);
  // FT-1901: 元の並び(グループ名 → 種別名 → タイトル → ID)。内部の POI と位置未登録の POI は出ない。
  await expect(a.testId('poi-tools-head')).toContainText('POIツール(4)');
  expect(await rowIds(a)).toEqual([504, 501, 502, 503]);
  await expect(row(a, 502)).toContainText('防災設備>非常口');
  await expect(row(a, 503)).toContainText('㊙>㊙');
  await a.shot('list');
  // FT-1902: 検索語と位置未登録。
  await a.testId('poi-search').fill('消火');
  await expect(a.testId('poi-tools-head')).toContainText('POIツール(1 / 4)');
  expect(await rowIds(a)).toEqual([501]);
  await a.testId('poi-search').fill('');
  await a.testId('poi-unregistered').check();
  await expect.poll(() => rowIds(a)).toEqual([506]);
  await a.testId('poi-unregistered').uncheck();
  // FT-1903: 並べ替え。
  const titles = { 501: '消火器 1F-01', 502: '非常口', 503: '(タイトルなし)', 504: 'Treppe Nord' } as Record<number, string>;
  const collator = new Intl.Collator('ja', { numeric: true });
  const asc = [501, 502, 503, 504].sort((x, y) => collator.compare(titles[x]!, titles[y]!));
  await a.testId('poi-sort').click();
  await expect(a.testId('poi-sort')).toHaveAttribute('data-sort', 'asc');
  await expect.poll(() => rowIds(a)).toEqual(asc);
  await a.testId('poi-sort').click();
  await expect(a.testId('poi-sort')).toHaveAttribute('data-sort', 'desc');
  await expect.poll(() => rowIds(a)).toEqual([...asc].reverse());
  await a.testId('poi-sort').click();
  await expect(a.testId('poi-sort')).toHaveAttribute('data-sort', 'original');
  await expect.poll(() => rowIds(a)).toEqual([504, 501, 502, 503]);
  // 行のクリックで詳細、ダブルクリックで視点の移動。
  await row(a, 501).click();
  await expect(a.testId('poi-detail-title')).toHaveText('消火器 1F-01');
  await row(a, 502).dblclick();
  await expect(a.testId('poi-detail-title')).toHaveText('非常口');
  const box = (await a.testId('view-canvas').boundingBox())!;
  await expect
    .poll(async () => {
      const m = (await markers(a.page)).find((x) => x.id === 502);
      return m === undefined ? Infinity : Math.hypot(m.x - box.width / 2, m.y - box.height / 2);
    })
    .toBeLessThan(40);
  await a.shot('detail');
  // FT-1910: 言語とテーマ。
  const bgBefore = await a.testId('poi-tools-head').evaluate((e) => getComputedStyle(e).backgroundColor);
  await a.testId('language').click();
  await expect(a.testId('poi-tools-head')).toContainText('POI tools (4)');
  await expect(a.testId('poi-import')).toHaveText('Import');
  await a.testId('theme').click();
  await expect.poll(() => a.testId('poi-tools-head').evaluate((e) => getComputedStyle(e).backgroundColor)).not.toBe(bgBefore);
  await a.shot('en-theme');
});

test('POIツール(見本) 削除・エクスポート・POIリンク書出し(FT-1904〜FT-1906)', async () => {
  const a = await start('poi-tools-files');
  const dir = join(a.workDir, 'files');
  mkdirSync(dir, { recursive: true });
  // FT-1904: 削除。
  await row(a, 503).getByTestId('poi-tool-check').check();
  await a.testId('poi-delete').click();
  await expect(a.testId('dialog-body')).toContainText('1 件');
  await a.testId('dialog-confirm').click();
  await expect.poll(() => rowIds(a)).toEqual([504, 501, 502]);
  expect(fake!.poiWrites.filter((w) => w.method === 'DELETE').map((w) => w.poiId)).toEqual([503]);
  await expect(a.testId('poi-tools-message')).toContainText('1 件の POI を削除しました');
  // FT-1905: エクスポート(xlsx)。
  const exported = join(dir, 'exported-pois.xlsx');
  await stubDialogs(a, { save: exported });
  await a.testId('poi-export').click();
  await a.testId('poi-format-xlsx').click();
  await expect(a.testId('poi-tools-message')).toContainText('エクスポートしました(3 件');
  const wb = XLSX.read(readFileSync(exported), { type: 'buffer' });
  expect(wb.SheetNames).toEqual(['ExportedPOIs']);
  const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets['ExportedPOIs']!, { header: 1 });
  expect((rows[0] as string[]).slice(0, 11)).toEqual(['id', 'title', 'type_id', 'type_name', 'x', 'y', 'z', 'entity_id', 'entity_name', 'url', 'content']);
  expect(rows.slice(1).map((r) => r[0])).toEqual([504, 501, 502]);
  const url = String((rows[1] as unknown[])[9]);
  expect(url).toMatch(/\/\?site=101&poi=504$/);
  expect((wb.Sheets['ExportedPOIs']!['J2'] as XLSX.CellObject).l?.Target).toBe(url);
  // FT-1906: POIリンク書出し。501 は属性 inspection = yearly を持つ。
  const source = join(dir, 'links.xlsx');
  writeBook(source, [['name', 'inspection', 'link'], ['a', 'yearly', ''], ['b', 'none', '']]);
  const out = join(dir, 'out.xlsx');
  await stubDialogs(a, { open: source, save: out });
  await a.testId('poi-writeback').click();
  await a.testId('poi-file-pick').click();
  await expect(a.testId('poi-file-name')).toHaveText('links.xlsx');
  await expect(a.testId('poi-sheet-preview')).toBeVisible();
  await a.testId('poi-id-cols').fill('1');
  await a.testId('poi-url-col').fill('2');
  await a.shot('writeback');
  await a.testId('poi-writeback-run').click();
  await a.testId('poi-format-xlsx').click();
  await expect(a.testId('poi-dialog-result')).toHaveText('書出し完了(書込み 1 件・対象外 1 件)');
  const book = XLSX.read(readFileSync(out), { type: 'buffer' });
  const ws = book.Sheets['Sheet1']!;
  expect(String(ws['C2']!.v)).toMatch(/\/\?site=101&poi=501$/);
  expect(ws['C3']?.v ?? '').toBe('');
  expect(ws['A2']!.v).toBe('a');
  await a.testId('poi-dialog-close').click();
  await expect(a.testId('poi-writeback-dialog')).toHaveCount(0);
});

test('POIツール(見本) インポートと位置登録モード(FT-1907・FT-1908)', async () => {
  const pois = ALPHA_POIS.pois.map((p) => (p['id'] === 501 ? { ...p, attributes: { code: 'E-1' } } : p));
  const h = new Handle({ caseId: 'poi-tools-import', extraEnv: { ...JA_ENV } });
  app = h;
  await h.launch();
  fake!.setPois(SITE, { pois });
  await h.loginWithMandate(fake!, fake!.F1, 'inst1');
  await h.openSite('Alpha 現場');
  await h.waitSettled();
  await h.openSection('poi');
  await expect(h.testId('poi-tool-row')).toHaveCount(4);
  const a = h;
  const dir = join(a.workDir, 'files');
  mkdirSync(dir, { recursive: true });
  // FT-1908: インポート。E-1 は 501 の更新、N-1・N-2 は追加。
  const source = join(dir, 'import.xlsx');
  writeBook(source, [['code', 'cat', 'memo'], ['E-1', '消火器', 'm1'], ['N-1', '非常口', 'm2'], ['N-2', '消火器', 'https://doc.example/2']]);
  await stubDialogs(a, { open: source });
  await a.testId('poi-import').click();
  await a.testId('poi-file-pick').click();
  await expect(a.testId('poi-file-name')).toHaveText('import.xlsx');
  await a.testId('poi-import-cols').fill('2');
  await a.testId('poi-title-format').fill('{{C0}} {{C2}}');
  await a.testId('poi-category-group').selectOption({ label: '防災設備' });
  await a.shot('import');
  await a.testId('poi-import-run').click();
  await expect(a.testId('dialog-body')).toHaveText('追加する POI 数: 2、更新する POI 数: 1');
  await a.testId('dialog-confirm').click();
  await expect(a.testId('poi-import-dialog')).toHaveCount(0);
  await expect(a.testId('poi-tools-message')).toContainText('追加 2 件・更新 1 件');
  const post = fake!.poiWrites.find((w) => w.method === 'POST')!;
  expect((post.body as Record<string, unknown>[]).map((p) => [p['titles'], p['scs_location'], p['poi_type_id'], p['attributes']])).toEqual([
    [{ ja: 'N-1 m2' }, [0, 0, -3776], 602, { code: 'N-1', memo: 'm2' }],
    [{ ja: 'N-2 https://doc.example/2' }, [0, 0, -3776], 601, { code: 'N-2', memo: 'https://doc.example/2' }],
  ]);
  const put = fake!.poiWrites.find((w) => w.method === 'PUT')!;
  expect((put.body as Record<string, unknown>[]).map((p) => [p['id'], p['titles'], p['scs_location']])).toEqual([[501, { ja: 'E-1 m1' }, [4, 4, 4]]]);
  await expect(row(a, 501)).toContainText('E-1 m1');
  // FT-1907: 位置登録モード。点のある画面の位置を探して Ctrl+クリックする。
  await a.testId('poi-unregistered').check();
  await expect.poll(() => rowIds(a)).toHaveLength(2);
  const created = (await rowIds(a))[0]!;
  await a.testId('poi-locate').check();
  await expect(a.testId('poi-locate-hint')).toBeVisible();
  const box = (await a.testId('view-canvas').boundingBox())!;
  let at: { x: number; y: number; point: { x: number; y: number; z: number } } | null = null;
  for (let gy = 0.3; gy <= 0.7 && at === null; gy += 0.1) {
    for (let gx = 0.3; gx <= 0.7 && at === null; gx += 0.1) {
      const [x, y] = [box.width * gx, box.height * gy];
      const hit = (await a.page.evaluate(([px, py]) => (globalThis as unknown as { __siteVantageTestRenderer: { pickAt(x: number, y: number): unknown } }).__siteVantageTestRenderer.pickAt(px!, py!), [x, y])) as { point: { x: number; y: number; z: number } } | null;
      if (hit !== null && (await markers(a.page)).every((m) => Math.hypot(m.x - x, m.y - y) > 30)) at = { x, y, point: hit.point };
    }
  }
  expect(at).not.toBeNull();
  await a.page.keyboard.down('Control');
  await a.page.mouse.click(box.x + at!.x, box.y + at!.y);
  await a.page.keyboard.up('Control');
  await expect(a.testId('poi-locate-marker')).toBeVisible();
  await expect(a.testId('poi-place').first()).toBeVisible();
  await a.shot('locate');
  await row(a, created).getByTestId('poi-place').click();
  await expect(a.testId('poi-tools-message')).toContainText('POI の位置を登録しました');
  await expect(a.testId('poi-locate-marker')).toHaveCount(0);
  const placed = fake!.poiWrites.filter((w) => w.method === 'PUT').at(-1)!;
  const body = (placed.body as Record<string, unknown>[])[0]!;
  expect(body['id']).toBe(created);
  const loc = body['scs_location'] as number[];
  expect(Math.hypot(loc[0]! - at!.point.x, loc[1]! - at!.point.y, loc[2]! - at!.point.z)).toBeLessThan(0.05);
  await expect.poll(() => rowIds(a)).toHaveLength(1);
});

test('POIツール(見本) 一括編集でカテゴリと閲覧権限を付け替える(FT-1909)', async () => {
  const a = await start('poi-tools-batch');
  await a.testId('poi-batch-edit').click();
  await expect(a.testId('poi-batch-row')).toHaveCount(4);
  // 権限の選択肢は公開とサイトのグループの木(他のサイトのグループは出ない)。
  await expect(a.testId('poi-batch-bulk-view').locator('option')).toHaveText(['変更しない', '公開', 'Admin', '-Editor', '- -Viewer']);
  const batchRow = (id: number) => a.page.locator(`[data-testid="poi-batch-row"][data-poi-id="${id}"]`);
  await batchRow(501).getByTestId('poi-batch-check').check();
  await batchRow(502).getByTestId('poi-batch-check').check();
  await expect(a.testId('poi-batch-count')).toHaveText('選択行: 2 件');
  await a.testId('poi-batch-bulk-category').selectOption({ label: '動線>階段' });
  await a.testId('poi-batch-bulk-view').selectOption({ label: '-Editor' });
  await a.testId('poi-batch-apply').click();
  await a.shot('batch');
  await a.testId('poi-batch-save').click();
  await expect(a.testId('poi-batch-dialog')).toHaveCount(0);
  await expect(a.testId('poi-tools-message')).toContainText('2 件の POI を更新しました');
  const put = fake!.poiWrites.find((w) => w.method === 'PUT')!;
  const body = (put.body as Record<string, unknown>[]).map((p) => [p['id'], p['poi_type_id'], (p['security'] as Record<string, unknown>)['group_read']]);
  expect(body.sort((x, y) => Number(x[0]) - Number(y[0]))).toEqual([
    [501, 603, 901],
    [502, 603, 901],
  ]);
});
