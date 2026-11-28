// 計測の座標系(機能設計 §12.22。試験仕様 test-functional/measure-coords.yml の FT-5025〜FT-5028)。
// 偽 IVION の計測の棟は affine_ref_sys の一覧に地理基準(サイトの行 → EPSG:6677 の根)を持つ(catalog.ts の MEASURE_GEO_ROWS)。応答の形は IVION の SDK から読んだもの。
// 期待の経度・緯度は、行の係数を手で当てた投影の座標を proj4 で EPSG:4326 へ写して求める(製品の geo-convert.ts を通さない)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import proj4 from 'proj4';
import { MEASURE_POINTS, MEASURE_SHIFT, PROJ4_DEFS } from './fake-ivion/catalog.ts';
import { FakeIvion } from './fake-ivion/server.ts';
import { AppHandle, launchApp } from './support/app.ts';
import { openCache } from './support/display.ts';

type Vec3 = readonly [number, number, number];
type PointName = keyof typeof MEASURE_POINTS;
type MeasureProbe = { items: { id: string; kind: string; points: number[][] }[]; tool: { kind: string | null } };

const MEASURE_SITE_ID = 109;
const NO_GEO_ROWS = [{ id: 10901, name: 'Measure 棟', parent_id: null, type: 'SITE', rx: 1, ry: 0, tx: 0, ty: 0, tz: 0 }];

let fake: FakeIvion | null = null;
let app: AppHandle | null = null;

test.afterEach(async ({}, info) => {
  if (info.status !== info.expectedStatus) for (const l of app?.consoleLines.filter((x) => /error/i.test(x)).slice(0, 20) ?? []) console.log(`console: ${l.slice(0, 400)}`);
  await app?.cleanup();
  app = null;
  await fake?.stop();
  fake = null;
});

const measureProbe = (a: AppHandle): Promise<MeasureProbe> => a.page.evaluate('globalThis.__siteVantageTestRenderer.measure()') as Promise<MeasureProbe>;
const site = (name: PointName): Vec3 => {
  const p = MEASURE_POINTS[name];
  return [p[0] + MEASURE_SHIFT[0], p[1] + MEASURE_SHIFT[1], p[2] + MEASURE_SHIFT[2]];
};
/** 行の係数(30° 回し、(−5000, −35000) へ移し、高さ +40)を手で当て、proj4 で経度・緯度へ。 */
const geoOf = (p: Vec3): Vec3 => {
  const c = Math.cos(Math.PI / 6);
  const s = Math.sin(Math.PI / 6);
  const [lon, lat] = proj4(PROJ4_DEFS[6677]!, 'EPSG:4326', [c * p[0] - s * p[1] - 5000, s * p[0] + c * p[1] - 35000]);
  return [lon!, lat!, p[2] + 40];
};
const geoText = (p: Vec3): string => {
  const g = geoOf(p);
  return `${g[0].toFixed(8)}°, ${g[1].toFixed(8)}°, ${g[2].toFixed(3)}`;
};
const siteText = (p: Vec3): string => p.map((c) => c.toFixed(3)).join(', ');
const settingsFile = (a: AppHandle): Record<string, unknown> => JSON.parse(readFileSync(join(a.userData, 'settings.json'), 'utf8')) as Record<string, unknown>;

/** 点 A の画面の位置(口 measurePick で画面を走査して当たった px の重心。見本 measure-units.spec.ts と同じ)。 */
async function locateA(a: AppHandle): Promise<{ x: number; y: number }> {
  const target = site('A');
  const box = (await a.testId('view-canvas').boundingBox())!;
  const found = await a.page.evaluate(
    ({ target, width, height }) => {
      const probe = (globalThis as unknown as { __siteVantageTestRenderer: { measurePick(x: number, y: number): { point: number[] } | null } }).__siteVantageTestRenderer;
      let sx = 0;
      let sy = 0;
      let n = 0;
      for (let y = 2; y < height; y += 2) {
        for (let x = 2; x < width; x += 2) {
          const hit = probe.measurePick(x, y);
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
  expect(found, '点 A が画面に見つからない').not.toBeNull();
  return { x: box.x + found!.x, y: box.y + found!.y };
}

/** 手順 MC(準備): 計測の棟を開き、計測の区画を出してポイントを点 A に 1 つ置く。 */
async function pointAtA(a: AppHandle): Promise<void> {
  await a.loginWithMandate(fake!, fake!.F1, 'inst1');
  await a.setLanguage('ja');
  await a.openSite('Measure 棟');
  await a.waitSettled();
  await a.openSection('measure');
  await expect(a.testId('measure-panel')).toBeVisible();
  const at = await locateA(a);
  await a.testId('measure-kind-point').click();
  await expect.poll(async () => (await measureProbe(a)).tool.kind).toBe('point');
  await a.page.mouse.click(at.x, at.y);
  await a.page.keyboard.press('Escape');
  await expect.poll(async () => (await measureProbe(a)).items.length).toBe(1);
  await expect(a.testId('measure-value')).toHaveText([siteText(site('A'))]);
}

test('FT-5025 地理基準を持つサイトで座標系を地理座標にすると、一覧・ラベル・詳細が WGS 84 の経度・緯度になって設定に残り、サイト座標へ戻せる', async () => {
  fake = await FakeIvion.start({ catalog: 'measure' });
  app = await launchApp({ caseId: 'measure-coords-geo' });
  const a = app;
  await pointAtA(a);
  await expect(a.testId('measure-coords')).toHaveValue('site');
  await expect(a.testId('measure-coords').locator('option')).toHaveText(['サイト座標', '地理座標(WGS 84)']);
  await expect(a.testId('measure-coords').locator('option[value="geo"]')).toBeEnabled();
  expect(fake.records.some((r) => r.subPath === `/api/site/${MEASURE_SITE_ID}/affine_ref_sys` && r.status === 200)).toBe(true);
  expect(fake.records.some((r) => r.subPath === '/api/transform/proj4' && r.status === 200)).toBe(true);
  await a.testId('measure-coords').selectOption('geo');
  const text = geoText(site('A'));
  await expect(a.testId('measure-value')).toHaveText([text]);
  await expect(a.page.getByTestId('measure-label').filter({ hasText: text })).toHaveCount(1);
  const [lon, lat, z] = text.split(', ');
  await expect(a.testId('measure-detail').locator('dt')).toHaveText(['経度', '緯度', 'Z']);
  await expect(a.testId('measure-detail').locator('dd')).toHaveText([lon!, lat!, z!]);
  await expect.poll(() => settingsFile(a)['measureCoords']).toBe('geo');
  await a.shot('geo');
  await a.testId('measure-coords').selectOption('site');
  await expect(a.testId('measure-value')).toHaveText([siteText(site('A'))]);
  await expect.poll(() => settingsFile(a)['measureCoords']).toBe('site');
});

test('FT-5026 地理基準を持たないサイトでは地理座標の選択肢が選べず、サイト座標で出る', async () => {
  fake = await FakeIvion.start({ catalog: 'measure' });
  fake.setGeoRef(MEASURE_SITE_ID, NO_GEO_ROWS);
  app = await launchApp({ caseId: 'measure-coords-none' });
  const a = app;
  await pointAtA(a);
  await expect(a.testId('measure-coords')).toHaveValue('site');
  await expect(a.testId('measure-coords').locator('option[value="geo"]')).toBeDisabled();
  await expect(a.testId('measure-coords')).toHaveAttribute('title', 'このサイトは地理基準を持たないため、サイト座標で出します');
  expect(fake.records.some((r) => r.subPath === '/api/transform/proj4')).toBe(false);
  await expect(a.testId('measure-value')).toHaveText([siteText(site('A'))]);
});

test('FT-5027 地理座標で CSV に書き出すと座標の欄が lon・lat・z になり、経度・緯度は小数 8 桁で書かれる', async () => {
  fake = await FakeIvion.start({ catalog: 'measure' });
  app = await launchApp({ caseId: 'measure-coords-csv' });
  const a = app;
  await pointAtA(a);
  await a.testId('measure-coords').selectOption('geo');
  await expect(a.testId('measure-value')).toHaveText([geoText(site('A'))]);
  await a.app.evaluate(({ dialog }, dir) => {
    (dialog as unknown as Record<string, unknown>)['showSaveDialog'] = async () => ({ canceled: false, filePath: `${dir}/coords-0` });
  }, a.workDir);
  await a.testId('measure-export').click();
  await a.testId('measure-export-csv').click();
  await expect(a.testId('measure-export-status')).toHaveText('書き出しました: coords-0.csv');
  const lines = readFileSync(join(a.workDir, 'coords-0.csv'), 'utf8').replace(/^﻿/, '').split('\r\n');
  expect(lines[0]).toBe('name,kind,value,unit,point,lon,lat,z,color,folder,note');
  const g = geoOf(site('A'));
  expect(lines[1]!.split(',').slice(4, 8)).toEqual(['1', g[0].toFixed(8), g[1].toFixed(8), g[2].toFixed(4)]);
});

test('FT-5028 PIN したサイトはキャッシュから開いても地理座標で出せ、地理基準の口へ要求を出さない', async () => {
  fake = await FakeIvion.start({ catalog: 'measure', extraSites: [{ id: 110, name: 'Empty 棟', datasets: [] }] });
  app = await launchApp({ caseId: 'measure-coords-offline' });
  const a = app;
  await pointAtA(a);
  await openCache(a.page);
  await a.testId('cache-pin').click();
  await expect(a.testId('pin-row')).toHaveCount(1);
  await expect(a.testId('pin-row')).toHaveAttribute('data-pin-state', 'done', { timeout: 60_000 });
  await a.openSite('Empty 棟');
  fake.setUnreachable('iv', true);
  fake.setCdnUnreachable(true);
  await a.testId('sites-reload').click();
  await expect(a.testId('offline-badge')).toBeVisible();
  await expect(a.testId('site-row')).toHaveText(['Measure 棟']);
  const before = fake.records.length;
  await a.openSite('Measure 棟');
  await a.waitSettled();
  await a.openSection('measure');
  await expect(a.testId('measure-coords').locator('option[value="geo"]')).toBeEnabled();
  await a.testId('measure-coords').selectOption('geo');
  await expect(a.testId('measure-value')).toHaveText([geoText(site('A'))]);
  expect(fake.records.slice(before).filter((r) => !r.dropped)).toEqual([]);
});
