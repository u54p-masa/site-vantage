// 計測の単位系(機能設計 §12.19。試験仕様 test-functional/measure-units.yml の FT-4985〜FT-4987)。
// FT-4985・FT-4986 は偽 IVION の計測の棟でポリライン A→B(10 m)と多角形(自由)A→B→C→D(80 m²)を測り、単位系を切り替えて一覧・ラベル・詳細・桁の選択肢・設定のファイル・CSV・DXF を見る。
// FT-4987 は地図棟で地図に距離(自由)を置き、地図と 3D 表示のラベルを見る。点の位置の決め方は見本 measure-export.spec.ts・measure-map.spec.ts と同じ。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { FloorMapProbe } from '../src/shared/test-probe.ts';
import type { Vec3 as CloudVec3 } from './fake-ivion/cloud.ts';
import { MEASURE_POINTS, MEASURE_SHIFT } from './fake-ivion/catalog.ts';
import { MAP_SHIFT, MAP_SITE_ID, MAP_SITE_NAME, mapSiteModel, panoMapSite } from './fake-ivion/pano-map-site.ts';
import { FakeIvion } from './fake-ivion/server.ts';
import { AppHandle, launchApp } from './support/app.ts';
import { JA_ENV } from './support/ft.ts';

type Vec3 = readonly [number, number, number];
type PointName = keyof typeof MEASURE_POINTS;
type MeasureProbe = { items: { id: string; kind: string; points: number[][]; value: Record<string, unknown> }[]; tool: { kind: string | null } };
type Probe = { measure(): MeasureProbe; floorMap(): FloorMapProbe | null };

const POLY = 'ポリライン';
const AREA = '多角形(自由)';
const FT = 0.3048;
const dxfEscape = (text: string): string => [...text].map((c) => (c.charCodeAt(0) < 0x80 ? c : `\\U+${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}`)).join('');

let fake: FakeIvion | null = null;
let app: AppHandle | null = null;

test.afterEach(async ({}, info) => {
  if (info.status !== info.expectedStatus) for (const l of app?.consoleLines.filter((x) => /error/i.test(x)).slice(0, 20) ?? []) console.log(`console: ${l.slice(0, 400)}`);
  await app?.cleanup();
  app = null;
  await fake?.stop();
  fake = null;
});

const probe = <T>(a: AppHandle, f: (p: Probe) => T): Promise<T> => a.page.evaluate(`(${f.toString()})(globalThis.__siteVantageTestRenderer)`) as Promise<T>;
const measureProbe = (a: AppHandle): Promise<MeasureProbe> => probe(a, (p) => p.measure());
const site = (name: PointName): Vec3 => {
  const p = MEASURE_POINTS[name];
  return [p[0] + MEASURE_SHIFT[0], p[1] + MEASURE_SHIFT[1], p[2] + MEASURE_SHIFT[2]];
};
const f4 = (v: number): string => v.toFixed(4);
const settingsFile = (a: AppHandle): Record<string, unknown> => JSON.parse(readFileSync(join(a.userData, 'settings.json'), 'utf8')) as Record<string, unknown>;

async function pickTool(a: AppHandle, kind: string): Promise<void> {
  await a.testId(`measure-kind-${kind}`).click();
  await expect.poll(async () => (await measureProbe(a)).tool.kind).toBe(kind);
}

/** 既知の点ごとに、口のピックで画面を走査して当たった px の重心を求める(見本 measure-export.spec.ts と同じ)。 */
async function locate(a: AppHandle): Promise<Record<PointName, { x: number; y: number }>> {
  const targets = Object.fromEntries((Object.keys(MEASURE_POINTS) as PointName[]).map((n) => [n, site(n)]));
  const box = (await a.testId('view-canvas').boundingBox())!;
  const found = await a.page.evaluate(
    ({ targets, width, height }) => {
      const probe = (globalThis as unknown as { __siteVantageTestRenderer: { measurePick(x: number, y: number): { point: number[] } | null } }).__siteVantageTestRenderer;
      const sums: Record<string, { x: number; y: number; n: number }> = {};
      for (let y = 2; y < height; y += 2) {
        for (let x = 2; x < width; x += 2) {
          const hit = probe.measurePick(x, y);
          if (hit === null) continue;
          for (const [name, p] of Object.entries(targets)) {
            if (Math.hypot(hit.point[0]! - p[0]!, hit.point[1]! - p[1]!, hit.point[2]! - p[2]!) > 1e-6) continue;
            const s = (sums[name] ??= { x: 0, y: 0, n: 0 });
            s.x += x;
            s.y += y;
            s.n++;
          }
        }
      }
      return Object.fromEntries(Object.entries(sums).map(([k, s]) => [k, { x: s.x / s.n, y: s.y / s.n }]));
    },
    { targets, width: Math.floor(box.width), height: Math.floor(box.height) },
  );
  for (const n of Object.keys(MEASURE_POINTS)) expect(found[n], `点 ${n} が画面に見つからない`).toBeDefined();
  return found as Record<PointName, { x: number; y: number }>;
}

/** 手順 MU(準備): 計測の棟でポリライン A→B と多角形(自由)A→B→C→D を測る。 */
async function measureTwo(a: AppHandle): Promise<void> {
  await a.loginWithMandate(fake!, fake!.F1, 'inst1');
  await a.setLanguage('ja');
  await a.openSite('Measure 棟');
  await a.waitSettled();
  await a.openSection('measure');
  await expect(a.testId('measure-panel')).toBeVisible();
  const at = await locate(a);
  const box = (await a.testId('view-canvas').boundingBox())!;
  const click = (n: PointName) => a.page.mouse.click(box.x + at[n].x, box.y + at[n].y);
  await pickTool(a, 'polyline');
  await click('A');
  await click('B');
  await a.page.keyboard.press('Enter');
  await pickTool(a, 'areaFree');
  for (const n of ['A', 'B', 'C', 'D'] as const) await click(n);
  await a.page.keyboard.press('Enter');
  await a.page.keyboard.press('Escape');
  await expect.poll(async () => (await measureProbe(a)).items.length).toBe(2);
}

test('FT-4985 単位系をヤード・ポンド法にすると一覧・ラベル・詳細・桁の選択肢が ft・ft² になって設定に残り、メートル法へ戻すと m に戻る', async () => {
  fake = await FakeIvion.start({ catalog: 'measure' });
  app = await launchApp({ caseId: 'measure-units-panel' });
  const a = app;
  await measureTwo(a);
  await expect(a.testId('measure-units')).toHaveValue('metric');
  await expect(a.testId('measure-units').locator('option')).toHaveText(['メートル法(m)', 'ヤード・ポンド法(ft)']);
  await expect(a.testId('measure-value')).toHaveText(['10.000 m', '80.00 m²']);
  await a.testId('measure-units').selectOption('imperial');
  await expect(a.testId('measure-value')).toHaveText(['32.808 ft', '861.11 ft²']);
  await expect(a.page.getByTestId('measure-label').filter({ hasText: '861.11 ft²' })).toHaveCount(1);
  await expect(a.page.getByTestId('measure-label').filter({ hasText: /\d m(²)?$/ })).toHaveCount(0);
  await expect(a.testId('measure-detail')).toContainText('861.11 ft²');
  await expect(a.testId('measure-digits-length').locator('option:checked')).toHaveText('長さ 0.001 ft');
  await expect(a.testId('measure-digits-area').locator('option:checked')).toHaveText('面積 0.01 ft²');
  await expect(a.testId('measure-digits-angle').locator('option:checked')).toHaveText('角度 0.1°');
  await expect.poll(() => settingsFile(a)['measureUnits']).toBe('imperial');
  await a.shot('imperial');
  await a.testId('measure-units').selectOption('metric');
  await expect(a.testId('measure-value')).toHaveText(['10.000 m', '80.00 m²']);
  await expect(a.page.getByTestId('measure-label').filter({ hasText: '80.00 m²' })).toHaveCount(1);
  await expect.poll(() => settingsFile(a)['measureUnits']).toBe('metric');
});

test('FT-4986 ヤード・ポンド法で書き出すと CSV の値と単位が ft・ft2、座標は m のまま、DXF の文字は ft・ft² になる', async () => {
  fake = await FakeIvion.start({ catalog: 'measure' });
  app = await launchApp({ caseId: 'measure-units-export' });
  const a = app;
  await measureTwo(a);
  await a.testId('measure-units').selectOption('imperial');
  await expect(a.testId('measure-value').first()).toHaveText('32.808 ft');
  await a.app.evaluate(({ dialog }, dir) => {
    let n = 0;
    (dialog as unknown as Record<string, unknown>)['showSaveDialog'] = async () => ({ canceled: false, filePath: `${dir}/units-${n++}` });
  }, a.workDir);
  const exportAs = async (format: 'csv' | 'dxf', file: string): Promise<void> => {
    await a.testId('measure-export').click();
    await a.testId(`measure-export-${format}`).click();
    await expect(a.testId('measure-export-status')).toHaveText(`書き出しました: ${file}`);
  };
  await exportAs('csv', 'units-0.csv');
  const lines = readFileSync(join(a.workDir, 'units-0.csv')).subarray(3).toString('utf8').split('\r\n');
  const p = (n: PointName): string => site(n).map(f4).join(',');
  expect(lines.slice(0, -1)).toEqual([
    'name,kind,value,unit,point,x,y,z,color,folder,note',
    `${POLY} 1,polyline,${f4(10 / FT)},ft,1,${p('A')},#f57c00,,`,
    `${POLY} 1,polyline,${f4(10 / FT)},ft,2,${p('B')},#f57c00,,`,
    `${AREA} 1,areaFree,${f4(80 / (FT * FT))},ft2,1,${p('A')},#f57c00,,`,
    `${AREA} 1,areaFree,${f4(80 / (FT * FT))},ft2,2,${p('B')},#f57c00,,`,
    `${AREA} 1,areaFree,${f4(80 / (FT * FT))},ft2,3,${p('C')},#f57c00,,`,
    `${AREA} 1,areaFree,${f4(80 / (FT * FT))},ft2,4,${p('D')},#f57c00,,`,
  ]);
  await exportAs('dxf', 'units-1.dxf');
  const dxf = readFileSync(join(a.workDir, 'units-1.dxf'), 'latin1');
  expect(dxf).toContain(`  1\r\n${dxfEscape(POLY)} 1 32.808 ft\r\n`);
  expect(dxf).toContain(`  1\r\n${dxfEscape(AREA)} 1 861.11 ft\\U+00B2\r\n`);
  // 図形の座標はサイト座標(m)のまま。
  const s = site('A');
  expect(dxf).toContain(`  8\r\nSV_POLYLINE\r\n 10\r\n${s[0].toFixed(6)}\r\n 20\r\n${s[1].toFixed(6)}\r\n 30\r\n${s[2].toFixed(6)}\r\n`);
});

test('FT-4987 ヤード・ポンド法では地図と 3D 表示の計測のラベルが ft で出る', async () => {
  test.setTimeout(6 * 60_000);
  fake = await FakeIvion.start({ catalog: 'none', extraSites: [await panoMapSite()] });
  fake.setSiteModel(MAP_SITE_ID, mapSiteModel());
  const a = new AppHandle({ caseId: 'FT-4987', extraEnv: { ...JA_ENV } });
  const { rmSync } = await import('node:fs');
  rmSync(a.workDir, { recursive: true, force: true });
  app = a;
  await a.launch();
  await a.loginWithMandate(fake, fake.F1, 'inst1');
  await a.setLanguage('ja');
  await a.openSite(MAP_SITE_NAME);
  await a.waitSettled();
  const mapProbe = (): Promise<FloorMapProbe | null> => probe(a, (p) => p.floorMap());
  await expect.poll(async () => {
    const m = await mapProbe();
    return m != null && m.open && m.rotation === 0 && (m.drawn?.maps ?? 0) + (m.drawn?.tiles ?? 0) >= 1;
  }).toBe(true);
  await a.openSection('measure');
  await expect(a.testId('measure-panel')).toBeVisible();
  await a.testId('measure-units').selectOption('imperial');
  const d = (await mapProbe())!.drawn!;
  const k = d.size[1] / d.view!.height;
  const px = (q: CloudVec3) => ({ x: d.size[0] / 2 + (q[0] - d.view!.cx) * k, y: d.size[1] / 2 - (q[1] - d.view!.cy) * k });
  const box = (await a.testId('floor-map-canvas').boundingBox())!;
  await pickTool(a, 'distanceFree');
  for (const q of [[MAP_SHIFT[0] + 2, MAP_SHIFT[1] + 2, 0], [MAP_SHIFT[0] + 7, MAP_SHIFT[1] + 2, 0]] as CloudVec3[]) {
    const p = px(q);
    await a.page.mouse.move(box.x + p.x, box.y + p.y);
    await a.page.mouse.click(box.x + p.x, box.y + p.y);
    await a.page.waitForTimeout(500);
  }
  await expect.poll(async () => (await measureProbe(a)).items.length).toBe(1);
  const item = (await measureProbe(a)).items[0]!;
  const text = `${((item.value['total'] as number) / FT).toFixed(3)} ft`;
  await expect.poll(async () => (await mapProbe())!.drawn!.measure.labels.map((l) => l.text)).toEqual([text]);
  await expect(a.testId('center-panel').locator('[data-testid="measure-label"]').filter({ hasText: text })).toHaveCount(1);
  await expect(a.testId('measure-value')).toHaveText([text]);
  console.log(`FT-4987 ${JSON.stringify({ item, text })}`);
  await a.testId('floor-map').screenshot({ path: `${a.shotDir}/map-imperial.png` });
});
