// 2D フロアマップの計測(機能設計 §12.17、詳細設計 §13.17。試験仕様 test-functional/measure-map.yml の FT-4975〜FT-4977)。
// 偽 IVION の地図棟(カラーの地図・パノラマ 3 つ・階 1F / 2F)。地図の回転は 0(サイトの +x が右、+y が上)で、サイト座標 → 地図の px は口 F の drawn.view と size から求める。
import { expect, test } from '@playwright/test';
import type { FloorMapProbe, PanoViewProbe } from '../src/shared/test-probe.ts';
import type { Vec3 } from './fake-ivion/cloud.ts';
import { MAP_SHIFT, MAP_SITE_ID, MAP_SITE_NAME, mapPanoSite, mapSiteModel, panoMapSite } from './fake-ivion/pano-map-site.ts';
import { FakeIvion } from './fake-ivion/server.ts';
import { AppHandle } from './support/app.ts';
import { JA_ENV } from './support/ft.ts';

type MapMeasure = NonNullable<FloorMapProbe['drawn']>['measure'];
type MeasureProbe = { items: { id: string; kind: string; points: number[][]; value: Record<string, unknown>; screen: ({ x: number; y: number } | null)[] }[]; selectedId: string | null; tool: { mode: string; kind: string | null; placing: number[][] | null } };
type Probe = { panoView(): PanoViewProbe | null; measure(): MeasureProbe; floorMap(): FloorMapProbe | null };
type Px = { x: number; y: number };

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
const mapProbe = (a: AppHandle): Promise<FloorMapProbe | null> => probe(a, (p) => p.floorMap());
const panoProbe = (a: AppHandle): Promise<PanoViewProbe> => probe(a, (p) => p.panoView()!);
const mapMeasure = async (a: AppHandle): Promise<MapMeasure> => (await mapProbe(a))!.drawn!.measure;
const siteAt = (x: number, y: number, z: number): Vec3 => [MAP_SHIFT[0] + x, MAP_SHIFT[1] + y, MAP_SHIFT[2] + z];

/** 手順 MM(準備): 地図棟を開き、地図が描けるまで待って計測の区画を出す。 */
async function setup(caseId: string): Promise<AppHandle> {
  fake = await FakeIvion.start({ catalog: 'none', extraSites: [await panoMapSite()] });
  fake.setSiteModel(MAP_SITE_ID, mapSiteModel());
  const a = new AppHandle({ caseId, extraEnv: { ...JA_ENV } });
  const { rmSync } = await import('node:fs');
  rmSync(a.workDir, { recursive: true, force: true });
  app = a;
  await a.launch();
  await a.loginWithMandate(fake, fake.F1, 'inst1');
  await a.setLanguage('ja');
  await a.openSite(MAP_SITE_NAME);
  await a.waitSettled();
  await expect.poll(async () => {
    const m = await mapProbe(a);
    return m != null && m.open && m.rotation === 0 && (m.drawn?.maps ?? 0) + (m.drawn?.tiles ?? 0) >= 1;
  }).toBe(true);
  await a.openSection('measure');
  await expect(a.testId('measure-panel')).toBeVisible();
  return a;
}

/** サイト座標の x・y の地図の canvas の px(回転 0)。 */
async function mapPx(a: AppHandle, p: Vec3): Promise<Px> {
  const d = (await mapProbe(a))!.drawn!;
  const k = d.size[1] / d.view!.height;
  return { x: d.size[0] / 2 + (p[0] - d.view!.cx) * k, y: d.size[1] / 2 - (p[1] - d.view!.cy) * k };
}
async function mpp(a: AppHandle): Promise<number> {
  const d = (await mapProbe(a))!.drawn!;
  return d.view!.height / d.size[1];
}
async function canvasBox(a: AppHandle): Promise<Px> {
  const r = (await a.testId('floor-map-canvas').boundingBox())!;
  return { x: r.x, y: r.y };
}
async function hoverMap(a: AppHandle, p: Px): Promise<void> {
  const b = await canvasBox(a);
  await a.page.mouse.move(b.x + p.x, b.y + p.y);
}
async function clickMap(a: AppHandle, p: Px): Promise<void> {
  const b = await canvasBox(a);
  await a.page.mouse.move(b.x + p.x, b.y + p.y);
  await a.page.mouse.click(b.x + p.x, b.y + p.y);
  // ダブルクリックと見なされないよう、次のクリックまで 400 ms を超えて空ける。
  await a.page.waitForTimeout(500);
}
async function pickTool(a: AppHandle, kind: string): Promise<void> {
  await a.testId(`measure-kind-${kind}`).click();
  await expect.poll(async () => (await measureProbe(a)).tool.kind).toBe(kind);
}
const near2 = (p: readonly number[], q: readonly number[], tol: number): boolean => Math.hypot(p[0]! - q[0]!, p[1]! - q[1]!) <= tol;
const log = (id: string, v: unknown): void => console.log(`${id} ${JSON.stringify(v)}`);

test('FT-4975 点群の表示で、地図に距離(自由)を 2 点のクリックで置くと、地図にも 3D 表示にも線とラベルが出て、点の高さはパノラマの床になる', async () => {
  test.setTimeout(6 * 60_000);
  const a = await setup('FT-4975');
  const k = await mpp(a);
  await pickTool(a, 'distanceFree');
  const s1 = siteAt(2, 2, 0);
  const s2 = siteAt(7, 2, 0);
  const p1 = await mapPx(a, s1);
  const p2 = await mapPx(a, s2);
  await hoverMap(a, p1);
  await expect.poll(async () => (await mapMeasure(a)).candidate !== null).toBe(true);
  const hover = await mapMeasure(a);
  const cursor = await a.testId('floor-map-canvas').evaluate((el) => getComputedStyle(el).cursor);
  await clickMap(a, p1);
  const mid = await measureProbe(a);
  await hoverMap(a, p2);
  await a.page.waitForTimeout(300);
  const placingDrawn = await mapMeasure(a);
  const ring = await a.testId('floor-map-canvas').evaluate((el, at) => {
    const c = el as HTMLCanvasElement;
    const d = window.devicePixelRatio || 1;
    const px = c.getContext('2d')!.getImageData(Math.round((at[0]! + 7) * d), Math.round(at[1]! * d), 1, 1).data;
    return [px[0], px[1], px[2]];
  }, placingDrawn.candidate as number[]);
  // 撮影は撮る間にカーソルが地図を出たと扱われて候補が消えるので、候補の黄の輪は canvas の画素で見る(輪の右端)。
  await clickMap(a, p2);
  await expect.poll(async () => (await measureProbe(a)).items.length).toBe(1);
  const m = await measureProbe(a);
  const item = m.items[0]!;
  await expect.poll(async () => (await mapMeasure(a)).ids).toEqual([item.id]);
  const drawn = await mapMeasure(a);
  await a.testId('floor-map').screenshot({ path: `${a.shotDir}/map-done.png` });
  const labels3d = await a.testId('center-panel').locator('[data-testid="measure-label"]').count();
  log('FT-4975', { k, hover, cursor, mid: mid.tool, placingDrawn, ring, item, drawn, labels3d });
  expect.soft(hover.placeable).toBe(true);
  expect.soft(near2(hover.candidate!, [p1.x, p1.y], 1)).toBe(true);
  expect.soft(cursor).toBe('crosshair');
  expect.soft(mid.tool.mode).toBe('placing');
  expect.soft(mid.tool.placing).toHaveLength(1);
  expect.soft(placingDrawn.ids).toHaveLength(1);
  expect.soft(placingDrawn.candidate !== null && near2(placingDrawn.candidate, [p2.x, p2.y], 1)).toBe(true);
  expect.soft(Math.abs(ring[0]! - 251) + Math.abs(ring[1]! - 192) + Math.abs(ring[2]! - 45)).toBeLessThan(40);
  expect.soft(item.kind).toBe('distanceFree');
  expect.soft(near2(item.points[0]!, s1, 2 * k) && near2(item.points[1]!, s2, 2 * k)).toBe(true);
  expect.soft(item.points.every((p) => Math.abs(p[2]! - MAP_SHIFT[2]) < 1e-9)).toBe(true);
  expect.soft(Math.abs((item.value['total'] as number) - 5)).toBeLessThan(4 * k);
  expect.soft(m.selectedId).toBe(item.id);
  expect.soft(m.tool.mode).toBe('armed');
  expect.soft(drawn.markers.map((x) => x.index)).toEqual([0, 1]);
  expect.soft(near2([drawn.markers[0]!.x, drawn.markers[0]!.y], [p1.x, p1.y], 2) && near2([drawn.markers[1]!.x, drawn.markers[1]!.y], [p2.x, p2.y], 2)).toBe(true);
  expect.soft(drawn.labels).toHaveLength(1);
  expect.soft(near2([drawn.labels[0]!.x, drawn.labels[0]!.y], [(p1.x + p2.x) / 2, (p1.y + p2.y) / 2], 2)).toBe(true);
  expect.soft(drawn.labels[0]!.text).toMatch(/^\d+\.\d{3} m$/);
  expect.soft(labels3d).toBeGreaterThanOrEqual(1);
});

test('FT-4976 地図で多角形(横)を置き、Backspace で最後の点を取り消し、始点のクリックで閉じると高さのそろった 3 点の多角形になり、Escape で置いている途中をやめる', async () => {
  test.setTimeout(6 * 60_000);
  const a = await setup('FT-4976');
  const k = await mpp(a);
  await pickTool(a, 'areaHorizontal');
  const s = [siteAt(2, 1, 0), siteAt(6, 1, 0), siteAt(9, 5, 0), siteAt(2, 6, 0)];
  const p = await Promise.all(s.map((x) => mapPx(a, x)));
  await clickMap(a, p[0]!);
  await clickMap(a, p[1]!);
  await clickMap(a, p[3]!);
  const before = (await measureProbe(a)).tool.placing?.length ?? 0;
  await a.page.keyboard.press('Backspace');
  await expect.poll(async () => (await measureProbe(a)).tool.placing?.length ?? 0).toBe(2);
  await clickMap(a, p[2]!);
  const placingIds = (await mapMeasure(a)).ids;
  await clickMap(a, p[0]!);
  await expect.poll(async () => (await measureProbe(a)).items.length).toBe(1);
  const m = await measureProbe(a);
  const item = m.items[0]!;
  // 2 つ目: 1 点置いて Escape。
  await clickMap(a, p[3]!);
  const pending = await measureProbe(a);
  const pendingDrawn = await mapMeasure(a);
  await a.page.keyboard.press('Escape');
  await expect.poll(async () => (await measureProbe(a)).tool.mode).toBe('idle');
  const after = await measureProbe(a);
  const afterDrawn = await mapMeasure(a);
  log('FT-4976', { k, before, placingIds, item, pending: pending.tool, pendingDrawn, after: { tool: after.tool, n: after.items.length }, afterDrawn });
  expect.soft(before).toBe(3);
  expect.soft(placingIds).toHaveLength(1);
  expect.soft(item.kind).toBe('areaHorizontal');
  expect.soft(item.points).toHaveLength(3);
  expect.soft([0, 1, 2].every((i) => near2(item.points[i]!, s[i]!, 2 * k))).toBe(true);
  expect.soft(item.points.every((q) => q[2] === item.points[0]![2])).toBe(true);
  // 面積は (2,1)・(6,1)・(9,5) の三角形の 8 m²
  expect.soft(Math.abs((item.value['area'] as number) - 8)).toBeLessThan(0.1);
  expect.soft(pending.tool.mode).toBe('placing');
  expect.soft(pendingDrawn.ids).toHaveLength(2);
  expect.soft(after.items).toHaveLength(1);
  expect.soft(afterDrawn.ids).toEqual([item.id]);
  expect.soft(afterDrawn.placeable).toBe(false);
});

test('FT-4977 道具を選んでいる間も地図のパノラマの印のクリックでは移って点を置かず、縦の種類では地図のクリックが視点の移動のまま、道具を外すとラベルのクリックで計測を選べ、別の階では計測を描かない', async () => {
  test.setTimeout(6 * 60_000);
  const a = await setup('FT-4977');
  // 計測を 2 つ作る(2 つ目を選んだ状態になる)。
  await pickTool(a, 'distanceFree');
  for (const [x0, y0, x1, y1] of [[2, 1, 5, 1], [2, 6, 5, 6]] as const) {
    await clickMap(a, await mapPx(a, siteAt(x0, y0, 0)));
    await clickMap(a, await mapPx(a, siteAt(x1, y1, 0)));
  }
  await expect.poll(async () => (await measureProbe(a)).items.length).toBe(2);
  const two = await measureProbe(a);
  // 1. 道具を選んだまま印 2 をクリック
  const m2 = (await mapProbe(a))!.drawn!.panos.find((x) => x.imageId === 2)!;
  await clickMap(a, { x: m2.x, y: m2.y });
  await expect.poll(async () => near2((await panoProbe(a)).position!, mapPanoSite(2), 0.05), { message: '印 2 の撮影位置へ動かない' }).toBe(true);
  const afterMarker = await measureProbe(a);
  // 2. 距離(縦)では地図のクリックで視点が移る
  await pickTool(a, 'distanceVertical');
  const placeableV = (await mapMeasure(a)).placeable;
  const target = siteAt(9, 6.5, 0);
  await clickMap(a, await mapPx(a, target));
  await expect.poll(async () => near2((await panoProbe(a)).position!, target, 0.1), { message: '縦の種類で視点が移らない' }).toBe(true);
  const afterVertical = await measureProbe(a);
  // 3. 道具を外して 1 つ目のラベルをクリック
  await a.testId('measure-kind-distanceVertical').click();
  await expect.poll(async () => (await measureProbe(a)).tool.kind).toBeNull();
  const label = (await mapMeasure(a)).labels.find((l) => l.id === two.items[0]!.id)!;
  await clickMap(a, { x: label.x, y: label.y });
  await expect.poll(async () => (await measureProbe(a)).selectedId).toBe(two.items[0]!.id);
  // 4. 2F を出す
  await a.testId('floor-map-floor').selectOption('1');
  await expect.poll(async () => (await mapProbe(a))!.floor).toBe(1);
  const upper = await mapMeasure(a);
  await a.testId('floor-map-floor').selectOption('auto');
  await expect.poll(async () => (await mapMeasure(a)).ids.length).toBe(2);
  log('FT-4977', { two: two.items.map((i) => i.id), selected: two.selectedId, afterMarker: { n: afterMarker.items.length, tool: afterMarker.tool }, placeableV, afterVertical: { n: afterVertical.items.length, tool: afterVertical.tool }, upper });
  expect.soft(two.selectedId).toBe(two.items[1]!.id);
  expect.soft(afterMarker.items).toHaveLength(2);
  expect.soft(afterMarker.tool.mode).toBe('armed');
  expect.soft(afterMarker.tool.placing).toBeNull();
  expect.soft(placeableV).toBe(false);
  expect.soft(afterVertical.items).toHaveLength(2);
  expect.soft(afterVertical.tool.mode).toBe('armed');
  expect.soft(afterVertical.tool.placing).toBeNull();
  expect.soft(upper.ids).toEqual([]);
  expect.soft(upper.labels).toEqual([]);
});
