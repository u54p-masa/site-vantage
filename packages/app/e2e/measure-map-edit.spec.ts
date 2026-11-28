// 2D フロアマップでの計測の編集(機能設計 §12.21、詳細設計 §13.21。試験仕様 test-functional/measure-map-edit.yml の FT-5005〜FT-5007)。
// 偽 IVION の地図棟(カラーの地図・パノラマ 3 つ・階 1F / 2F)。地図の回転は 0(サイトの +x が右、+y が上)で、サイト座標 → 地図の px は口 F の drawn.view と size から求める。
import { expect, test } from '@playwright/test';
import type { FloorMapProbe } from '../src/shared/test-probe.ts';
import type { Vec3 } from './fake-ivion/cloud.ts';
import { MAP_SHIFT, MAP_SITE_ID, MAP_SITE_NAME, mapSiteModel, panoMapSite } from './fake-ivion/pano-map-site.ts';
import { FakeIvion } from './fake-ivion/server.ts';
import { AppHandle } from './support/app.ts';
import { JA_ENV } from './support/ft.ts';

type MapMeasure = NonNullable<FloorMapProbe['drawn']>['measure'];
type Item = { id: string; kind: string; visible: boolean; points: number[][]; value: Record<string, unknown>; color: string | null };
type MeasureProbe = { items: Item[]; selectedId: string | null; tool: { mode: string; kind: string | null; placing: number[][] | null } };
type Probe = { measure(): MeasureProbe; floorMap(): FloorMapProbe | null };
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
const mapMeasure = async (a: AppHandle): Promise<MapMeasure> => (await mapProbe(a))!.drawn!.measure;
const siteAt = (x: number, y: number, z: number): Vec3 => [MAP_SHIFT[0] + x, MAP_SHIFT[1] + y, MAP_SHIFT[2] + z];
type MeasureGizmo = { id: string | null; x: number; y: number; ax: [number, number]; ay: [number, number]; active: string | null; R: number };
/** 口 F の drawn.gizmos の計測のギズモ(原点の px、矢印の掴む点から求めた +X・+Y の画面の単位の向き、円弧の半径、載せている・動かしている部品)。出していなければ null。 */
async function measureGizmo(a: AppHandle): Promise<MeasureGizmo | null> {
  const g = (await mapProbe(a))?.drawn?.gizmos.find((x) => x.target === 'measure');
  if (g === undefined) return null;
  const [x, y] = g.origin;
  const dir = (part: string): [number, number] => {
    const p = g.parts.find((q) => q.part === part)!;
    const l = Math.hypot(p.x - x, p.y - y);
    return [(p.x - x) / l, (p.y - y) / l];
  };
  const rz = g.parts.find((q) => q.part === 'rz')!;
  return { id: g.id, x, y, ax: dir('x'), ay: dir('y'), active: g.drag ?? g.hover, R: Math.hypot(rz.x - x, rz.y - y) };
}

/** 手順 ME(準備): 地図棟を開き、地図が描けるまで待って計測の区画を出す。 */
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
/** 地図の上で左ボタンを押して path の順に動かす(離さない)。 */
async function pressAlong(a: AppHandle, path: readonly Px[]): Promise<void> {
  const b = await canvasBox(a);
  await a.page.mouse.move(b.x + path[0]!.x, b.y + path[0]!.y);
  await a.page.mouse.down();
  for (const p of path.slice(1)) await a.page.mouse.move(b.x + p.x, b.y + p.y, { steps: 4 });
}
async function pickTool(a: AppHandle, kind: string): Promise<void> {
  await a.testId(`measure-kind-${kind}`).click();
  await expect.poll(async () => (await measureProbe(a)).tool.kind).toBe(kind);
}
/** 選んでいる種類のボタンをもう一度押して道具を外す。 */
async function releaseTool(a: AppHandle, kind: string): Promise<void> {
  await a.testId(`measure-kind-${kind}`).click();
  await expect.poll(async () => (await measureProbe(a)).tool.mode).toBe('idle');
}
/** 地図で距離(自由)を 2 点で置く。 */
async function placeDistance(a: AppHandle, s1: Vec3, s2: Vec3): Promise<Item> {
  const n = (await measureProbe(a)).items.length;
  await clickMap(a, await mapPx(a, s1));
  await clickMap(a, await mapPx(a, s2));
  await expect.poll(async () => (await measureProbe(a)).items.length).toBe(n + 1);
  return (await measureProbe(a)).items[n]!;
}
const near2 = (p: readonly number[], q: readonly number[], tol: number): boolean => Math.hypot(p[0]! - q[0]!, p[1]! - q[1]!) <= tol;
const log = (id: string, v: unknown): void => console.log(`${id} ${JSON.stringify(v)}`);

test('FT-5005 地図で計測の点の印をドラッグすると、高さを保ったまま点が動いて 3D 表示と地図が追従し、離すと保存され、Escape で押した時へ戻る', async () => {
  test.setTimeout(6 * 60_000);
  const a = await setup('FT-5005');
  const k = await mpp(a);
  await pickTool(a, 'distanceFree');
  const s1 = siteAt(2, 2, 0);
  const s2 = siteAt(7, 2, 0);
  const item = await placeDistance(a, s1, s2);
  // 1. 道具を選んだまま(armed)、2 点目の印を (7, 5) へドラッグする。途中の地図の印と 3D の写しを読む。
  const p2 = await mapPx(a, s2);
  const t2 = await mapPx(a, siteAt(7, 5, 0));
  await pressAlong(a, [p2, { x: p2.x, y: (p2.y + t2.y) / 2 }, t2]);
  const during = await mapMeasure(a);
  const cursor = await a.testId('floor-map-canvas').evaluate((el) => getComputedStyle(el).cursor);
  const duringItems = (await measureProbe(a)).items;
  await a.page.mouse.up();
  await expect.poll(async () => (await measureProbe(a)).items[0]!.points[1]![1]!).toBeGreaterThan(s2[1] + 2);
  const moved = (await measureProbe(a)).items[0]!;
  const movedDrawn = await mapMeasure(a);
  // 2. 道具を外し(idle)、1 点目の印を (2, 6) へ動かしている途中で Escape を押してから離す。
  await releaseTool(a, 'distanceFree');
  const p1 = await mapPx(a, s1);
  const t1 = await mapPx(a, siteAt(2, 6, 0));
  await pressAlong(a, [p1, { x: p1.x, y: (p1.y + t1.y) / 2 }, t1]);
  const escDuring = (await mapMeasure(a)).markers.find((m) => m.index === 0)!;
  await a.page.keyboard.press('Escape');
  await a.page.mouse.up();
  await a.page.waitForTimeout(300);
  const escaped = (await measureProbe(a)).items[0]!;
  const escDrawn = await mapMeasure(a);
  log('FT-5005', { k, item, during, cursor, duringItems, moved, movedDrawn, escDuring, escaped, escDrawn });
  const dm = during.markers.find((m) => m.index === 1)!;
  expect.soft(near2([dm.x, dm.y], [t2.x, t2.y], 2)).toBe(true);
  expect.soft(cursor).toBe('grabbing');
  // ドラッグ中は保存しない(一覧の点は元のまま)。
  expect.soft(near2(duringItems[0]!.points[1]!, s2, 2 * k)).toBe(true);
  expect.soft(near2(moved.points[1]!, siteAt(7, 5, 0), 2 * k)).toBe(true);
  expect.soft(near2(moved.points[0]!, s1, 2 * k)).toBe(true);
  expect.soft(moved.points.every((p, i) => p[2] === item.points[i]![2])).toBe(true);
  expect.soft(Math.abs((moved.value['total'] as number) - Math.hypot(5, 3))).toBeLessThan(4 * k);
  expect.soft(movedDrawn.markers.some((m) => m.index === 1 && near2([m.x, m.y], [t2.x, t2.y], 2))).toBe(true);
  expect.soft(near2([escDuring.x, escDuring.y], [t1.x, t1.y], 2)).toBe(true);
  expect.soft(escaped.points).toEqual(moved.points);
  expect.soft(escDrawn.markers.some((m) => m.index === 0 && near2([m.x, m.y], [p1.x, p1.y], 2))).toBe(true);
});

test('FT-5006 道具を選んでいない間、選んだ計測の重心に地図のギズモが出て、X・Y の矢印で動き、円弧で回り、Escape で戻り、道具を選ぶと消える', async () => {
  test.setTimeout(6 * 60_000);
  const a = await setup('FT-5006');
  const k = await mpp(a);
  await pickTool(a, 'distanceFree');
  const item = await placeDistance(a, siteAt(2, 2, 0), siteAt(6, 2, 0));
  const armedGizmo = (await measureGizmo(a));
  await releaseTool(a, 'distanceFree');
  await expect.poll(async () => (await measureGizmo(a)) !== null).toBe(true);
  const g = (await measureGizmo(a))!;
  const c = await mapPx(a, siteAt(4, 2, 0));
  const at = (u: number, v: number): Px => ({ x: g.x + g.ax[0] * u + g.ay[0] * v, y: g.y + g.ax[1] * u + g.ay[1] * v });
  // 1. X の矢印を +X へ 30 px。
  await hoverMap(a, at(40, 0));
  await expect.poll(async () => (await measureGizmo(a))?.active ?? null).toBe('x');
  const hoverCursor = await a.testId('floor-map-canvas').evaluate((el) => getComputedStyle(el).cursor);
  await pressAlong(a, [at(40, 0), at(55, 0), at(70, 0)]);
  await a.page.mouse.up();
  await expect.poll(async () => (await measureProbe(a)).items[0]!.points[0]![0]!).toBeGreaterThan(item.points[0]![0]! + 10 * k);
  const afterX = (await measureProbe(a)).items[0]!;
  // 2. Y の矢印を +Y へ 20 px。
  const g2 = (await measureGizmo(a))!;
  const at2 = (u: number, v: number): Px => ({ x: g2.x + g2.ax[0] * u + g2.ay[0] * v, y: g2.y + g2.ax[1] * u + g2.ay[1] * v });
  await pressAlong(a, [at2(0, 40), at2(0, 50), at2(0, 60)]);
  await a.page.mouse.up();
  await expect.poll(async () => (await measureProbe(a)).items[0]!.points[0]![1]!).toBeGreaterThan(afterX.points[0]![1]! + 10 * k);
  const afterY = (await measureProbe(a)).items[0]!;
  // 3. 円弧を 45° から 135° まで(+90°)回す。
  const g3 = (await measureGizmo(a))!;
  const R = g3.R;
  const arc = (deg: number): Px => {
    const r = (deg * Math.PI) / 180;
    return { x: g3.x + (g3.ax[0] * Math.cos(r) + g3.ay[0] * Math.sin(r)) * R, y: g3.y + (g3.ax[1] * Math.cos(r) + g3.ay[1] * Math.sin(r)) * R };
  };
  await pressAlong(a, [arc(45), arc(70), arc(95), arc(120), arc(135)]);
  await a.page.mouse.up();
  await expect.poll(async () => {
    const p = (await measureProbe(a)).items[0]!.points;
    return Math.abs(p[0]![0]! - p[1]![0]!);
  }).toBeLessThan(0.05);
  const afterR = (await measureProbe(a)).items[0]!;
  // 4. X の矢印を動かしている途中で Escape。
  const g4 = (await measureGizmo(a))!;
  const at4 = (u: number, v: number): Px => ({ x: g4.x + g4.ax[0] * u + g4.ay[0] * v, y: g4.y + g4.ax[1] * u + g4.ay[1] * v });
  await pressAlong(a, [at4(40, 0), at4(60, 0), at4(80, 0)]);
  const escDuring = (await measureGizmo(a))!;
  await a.page.keyboard.press('Escape');
  await a.page.mouse.up();
  await a.page.waitForTimeout(300);
  const afterEsc = (await measureProbe(a)).items[0]!;
  const escGizmo = (await measureGizmo(a))!;
  // 5. 道具を選ぶとギズモが消える。
  await pickTool(a, 'distanceFree');
  const toolGizmo = (await measureGizmo(a));
  log('FT-5006', { k, item, armedGizmo, g, c, hoverCursor, afterX, afterY, afterR, escDuring, afterEsc, escGizmo, toolGizmo });
  expect.soft(armedGizmo).toBeNull();
  expect.soft(g.id).toBe(item.id);
  expect.soft(near2([g.x, g.y], [c.x, c.y], 1.5)).toBe(true);
  expect.soft(near2(g.ax, [1, 0], 1e-6) && near2(g.ay, [0, -1], 1e-6)).toBe(true);
  expect.soft(hoverCursor).toBe('grab');
  const dx = afterX.points[0]![0]! - item.points[0]![0]!;
  expect.soft(Math.abs(dx - 30 * k)).toBeLessThan(2 * k);
  expect.soft(afterX.points.every((p, i) => p[1] === item.points[i]![1] && p[2] === item.points[i]![2] && Math.abs(p[0]! - item.points[i]![0]! - dx) < 1e-9)).toBe(true);
  const dy = afterY.points[0]![1]! - afterX.points[0]![1]!;
  expect.soft(Math.abs(dy - 20 * k)).toBeLessThan(2 * k);
  expect.soft(afterY.points.every((p, i) => p[0] === afterX.points[i]![0] && p[2] === afterX.points[i]![2])).toBe(true);
  // 回転は重心のまわりの +90°: 1 点目が重心の真下(−Y)へ来て、長さと高さは変わらない。
  const cy = (afterY.points[0]![1]! + afterY.points[1]![1]!) / 2;
  expect.soft(afterR.points[0]![1]!).toBeLessThan(cy - 1.5);
  expect.soft(Math.abs((afterR.value['total'] as number) - 4)).toBeLessThan(1e-6);
  expect.soft(afterR.points.every((p) => p[2] === item.points[0]![2])).toBe(true);
  expect.soft(escDuring.x).toBeGreaterThan(g4.x + 20);
  expect.soft(afterEsc.points).toEqual(afterR.points);
  expect.soft(near2([escGizmo.x, escGizmo.y], [g4.x, g4.y], 0.5)).toBe(true);
  expect.soft(toolGizmo).toBeNull();
});

test('FT-5007 道具を選んでいない間、地図の計測のラベルの上にホバーの道具が出て、色を変える・非表示・削除(確認の後)が効く', async () => {
  test.setTimeout(6 * 60_000);
  const a = await setup('FT-5007');
  await pickTool(a, 'distanceFree');
  const m0 = await placeDistance(a, siteAt(2, 2, 0), siteAt(6, 2, 0));
  const m1 = await placeDistance(a, siteAt(2, 6, 0), siteAt(6, 6, 0));
  // 道具を選んでいる間はラベルの上でも出さない。
  const l0armed = (await mapMeasure(a)).labels.find((l) => l.id === m0.id)!;
  await hoverMap(a, l0armed);
  await a.page.waitForTimeout(300);
  const armedTools = await a.testId('floor-map-measure-tools').count();
  await releaseTool(a, 'distanceFree');
  const label0 = (await mapMeasure(a)).labels.find((l) => l.id === m0.id)!;
  await hoverMap(a, { x: label0.x + 1, y: label0.y + 4 });
  await expect(a.testId('floor-map-measure-tools')).toBeVisible();
  const toolsId = await a.testId('floor-map-measure-tools').getAttribute('data-id');
  const probeTools = (await mapMeasure(a)).tools;
  await a.testId('floor-map-measure-color').click();
  await expect.poll(async () => (await measureProbe(a)).items.find((x) => x.id === m0.id)!.color).not.toBeNull();
  const colored = (await measureProbe(a)).items.find((x) => x.id === m0.id)!;
  // ボタンを押すと道具は消える(ボタンが消えた後のカーソルがラベルの上に掛かると Chromium の合成の移動で出し直されることがあるので、ラベルから離してから数える)。もう一度ラベルの上から非表示。
  await hoverMap(a, { x: label0.x, y: label0.y + 60 });
  await a.page.waitForTimeout(300);
  const goneAfterColor = await a.testId('floor-map-measure-tools').count();
  await hoverMap(a, { x: label0.x + 3, y: label0.y + 8 });
  await hoverMap(a, { x: label0.x + 1, y: label0.y + 4 });
  await expect(a.testId('floor-map-measure-tools')).toBeVisible();
  await a.testId('floor-map-measure-hide').click();
  await expect.poll(async () => (await measureProbe(a)).items.find((x) => x.id === m0.id)!.visible).toBe(false);
  await expect.poll(async () => (await mapMeasure(a)).ids).toEqual([m1.id]);
  // 2 つ目(選んでいる。ギズモの原点がラベルの中心に重なるので、ラベルの右寄りの、矢印から外れた所に載せる)を削除。
  const label1 = (await mapMeasure(a)).labels.find((l) => l.id === m1.id)!;
  await hoverMap(a, { x: label1.x + 12, y: label1.y + 9 });
  await expect(a.testId('floor-map-measure-tools')).toBeVisible();
  const toolsId1 = await a.testId('floor-map-measure-tools').getAttribute('data-id');
  await a.testId('floor-map-measure-remove').click();
  await expect(a.testId('dialog')).toBeVisible();
  await a.testId('dialog-remove').click();
  await expect.poll(async () => (await measureProbe(a)).items.map((x) => x.id)).toEqual([m0.id]);
  log('FT-5007', { m0: m0.id, m1: m1.id, armedTools, toolsId, probeTools, colored: colored.color, goneAfterColor, toolsId1 });
  expect.soft(armedTools).toBe(0);
  expect.soft(toolsId).toBe(m0.id);
  expect.soft(probeTools).toBe(m0.id);
  expect.soft(colored.color).toMatch(/^#[0-9a-f]{6}$/);
  expect.soft(goneAfterColor).toBe(0);
  expect.soft(toolsId1).toBe(m1.id);
});
