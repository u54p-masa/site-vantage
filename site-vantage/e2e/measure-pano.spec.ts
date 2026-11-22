// パノラマの表示での計測(機能設計 §12.15、詳細設計 §13.15。FT-4905〜FT-4908)。仕切りの無い地図棟(pano-map-site.ts)の点群を部屋の x ≥ 6 の床だけにしたサイト
// (pano-library-drop.spec.ts の FT-2240 と同じ形)で、パノラマ 1 に入って点群の無い写真の床を測る。点を置く位置は口 project で床の点を画面へ写して決める。
import { expect, test } from '@playwright/test';
import type { PanoViewProbe } from '../src/shared/test-probe.ts';
import type { SiteDef } from './fake-ivion/catalog.ts';
import { MaterializedCloud, type Vec3 } from './fake-ivion/cloud.ts';
import { MAP_COLORS, MAP_SHIFT, MAP_SITE_ID, MAP_SITE_NAME, ROOM, mapSiteModel, panoMapSite } from './fake-ivion/pano-map-site.ts';
import { FakeIvion } from './fake-ivion/server.ts';
import { project } from './physics-helpers.ts';
import { AppHandle } from './support/app.ts';

let fake: FakeIvion;
let app: AppHandle | null = null;

test.afterEach(async ({}, info) => {
  if (info.status !== info.expectedStatus) for (const l of app?.consoleLines.filter((x) => /error/i.test(x)).slice(0, 20) ?? []) console.log(`console: ${l.slice(0, 400)}`);
  await app?.cleanup();
  app = null;
  await fake.stop();
});

type MeasureProbe = { items: { id: string; kind: string; points: number[][]; value: Record<string, unknown>; screen: ({ x: number; y: number } | null)[] }[]; selectedId: string | null; tool: { mode: string; kind: string | null; placing: number[][] | null } };
type Probe = { panoView(): PanoViewProbe | null; measure(): MeasureProbe; measurePick(x: number, y: number): { point: number[] } | null };
const panoProbe = (a: AppHandle): Promise<PanoViewProbe> => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.panoView()!);
const measureProbe = (a: AppHandle): Promise<MeasureProbe> => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.measure());
const siteAt = (x: number, y: number, z: number): Vec3 => [MAP_SHIFT[0] + x, MAP_SHIFT[1] + y, MAP_SHIFT[2] + z];
const dist = (p: readonly number[], q: readonly number[]): number => Math.hypot(p[0]! - q[0]!, p[1]! - q[1]!, p[2]! - q[2]!);

/** 地図棟の点群を、部屋の x ≥ 6 の床(0.1 m の格子)だけにしたサイト(パノラマの写真と奥行きの画像は地図棟のまま。FT-2240 と同じ)。 */
async function halfCloudSite(): Promise<SiteDef> {
  const base = await panoMapSite({});
  const points: Vec3[] = [];
  for (let i = 60; i <= ROOM.x * 10; i++) for (let j = 0; j <= ROOM.y * 10; j++) points.push([i / 10, j / 10, 0]);
  const gray = MAP_COLORS.floor.map((c) => c * 256) as [number, number, number];
  const box = { min: [0, 0, 0] as Vec3, max: [ROOM.x, ROOM.y, ROOM.z] as Vec3 };
  const cloud = new MaterializedCloud({ name: 'half-floor', box, seed: 'half-floor', rgbMax: [65280, 65280, 65280], nodes: [{ name: 'r', count: points.length, color: () => gray, position: (i) => points[i]! }] });
  return { ...base, datasets: [{ ...base.datasets[0]!, cloud: () => cloud }] };
}

/** パノラマの表示で look を yaw・pitch へ(pano-library-drop.spec.ts と同じ)。 */
async function turnTo(a: AppHandle, yaw: number, pitch: number): Promise<void> {
  const box = (await a.testId('view-canvas').boundingBox())!;
  const look = (await panoProbe(a)).look!;
  const k = look.fov / box.height;
  const dyaw = ((yaw - look.yaw + 540) % 360) - 180;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await a.page.mouse.move(x, y);
  await a.page.mouse.down();
  for (let i = 1; i <= 10; i++) await a.page.mouse.move(x + ((dyaw / k) * i) / 10, y + (((pitch - look.pitch) / k) * i) / 10);
  await a.page.mouse.up();
}

/** 起動して地図棟を開き、計測の区画を出し、印 1 のクリックで撮影位置へ動く(点群の表示のまま)。 */
async function openAtPano1(caseId: string): Promise<AppHandle> {
  fake = await FakeIvion.start({ catalog: 'none', extraSites: [await halfCloudSite()] });
  fake.setSiteModel(MAP_SITE_ID, mapSiteModel());
  const a = new AppHandle({ caseId });
  app = a;
  await a.launch();
  await a.loginWithMandate(fake, fake.F1, 'inst1');
  await a.setLanguage('ja');
  await a.openSite(MAP_SITE_NAME);
  await a.waitSettled();
  await a.openSection('measure');
  await expect(a.testId('measure-panel')).toBeVisible();
  await expect.poll(async () => (await panoProbe(a)).shown.length, { message: '印が出ない' }).toBe(3);
  const view = (await a.testId('view-canvas').boundingBox())!;
  const m1 = (await panoProbe(a)).markers.find((m) => m.imageId === 1)!;
  await a.page.mouse.click(view.x + m1.x, view.y + m1.y);
  await expect.poll(async () => (await panoProbe(a)).position![2]!, { message: '撮影位置へ動かない' }).toBeLessThan(2);
  return a;
}

async function enterPano(a: AppHandle, yaw: number, pitch: number): Promise<void> {
  await a.testId('view-kind-pano').click();
  await expect.poll(async () => (await panoProbe(a)).currentId).toBe(1);
  await turnTo(a, yaw, pitch);
  await expect.poll(async () => (await panoProbe(a)).depthImageId, { message: '奥行きの画像が届かない' }).toBe(1);
}

async function pickTool(a: AppHandle, kind: string): Promise<void> {
  await a.testId(`measure-kind-${kind}`).click();
  await expect.poll(async () => (await measureProbe(a)).tool.kind).toBe(kind);
}

/** サイト座標の点の画面の位置(ページの座標)。画面の内側にあることを確かめる。 */
async function screenOf(a: AppHandle, p: Vec3): Promise<{ x: number; y: number }> {
  const view = (await a.testId('view-canvas').boundingBox())!;
  const t = await project(a, p);
  expect(t !== null && t.x > 10 && t.x < view.width - 10 && t.y > 10 && t.y < view.height - 10, `点 ${JSON.stringify(p)} が画面の外`).toBe(true);
  return { x: view.x + t!.x, y: view.y + t!.y };
}

async function clickAt(a: AppHandle, p: Vec3): Promise<void> {
  const s = await screenOf(a, p);
  await a.page.mouse.move(s.x, s.y);
  await a.page.mouse.click(s.x, s.y);
}

test('FT-4905 パノラマの表示で点群の無い写真の床に距離を置き、点のドラッグで直し、点群の表示へ戻っても同じ計測が見える', async () => {
  test.setTimeout(6 * 60_000);
  const a = await openAtPano1('ft-4905');
  // −x の下を向く(点群は x ≥ 6 だけなので、見ている床に点群は無い)。
  await enterPano(a, 180, -30);
  await pickTool(a, 'distance');
  const f1 = siteAt(1, 3.5, 0);
  const f2 = siteAt(1, 5, 0);
  await clickAt(a, f1);
  await clickAt(a, f2);
  await a.page.keyboard.press('Enter');
  await expect.poll(async () => (await measureProbe(a)).items.length, { message: '計測ができない' }).toBe(1);
  let m = (await measureProbe(a)).items[0]!;
  console.log(`FT-4905: points=${JSON.stringify(m.points)} value=${JSON.stringify(m.value)}`);
  expect(m.kind).toBe('distance');
  expect(dist(m.points[0]!, f1), '1 点目が床の点から離れる').toBeLessThan(0.1);
  expect(dist(m.points[1]!, f2), '2 点目が床の点から離れる').toBeLessThan(0.1);
  expect((await panoProbe(a)).kind).toBe('pano');
  expect((await panoProbe(a)).currentId).toBe(1);
  await a.shot('pano-distance');
  // 選んだ計測の 2 点目を床の別の点へドラッグする(見回さない)。
  const look0 = (await panoProbe(a)).look!;
  const from = await screenOf(a, m.points[1] as unknown as Vec3);
  const f3 = siteAt(1.5, 5.5, 0);
  const to = await screenOf(a, f3);
  await a.page.mouse.move(from.x, from.y);
  await a.page.mouse.down();
  for (let i = 1; i <= 10; i++) await a.page.mouse.move(from.x + ((to.x - from.x) * i) / 10, from.y + ((to.y - from.y) * i) / 10);
  await a.page.mouse.up();
  await expect.poll(async () => dist((await measureProbe(a)).items[0]!.points[1]!, f3), { message: '点がドラッグで動かない' }).toBeLessThan(0.1);
  const look1 = (await panoProbe(a)).look!;
  expect(look1.yaw).toBeCloseTo(look0.yaw, 6);
  expect(look1.pitch).toBeCloseTo(look0.pitch, 6);
  m = (await measureProbe(a)).items[0]!;
  expect(dist(m.points[0]!, f1)).toBeLessThan(0.1);
  // Escape で道具を外し、もう一度で点群の表示へ戻る。戻っても同じ計測が画面に写る。
  await a.page.keyboard.press('Escape');
  await expect.poll(async () => (await measureProbe(a)).tool.kind).toBeNull();
  expect((await panoProbe(a)).kind).toBe('pano');
  await a.page.keyboard.press('Escape');
  await expect.poll(async () => (await panoProbe(a)).kind).toBe('cloud');
  const back = (await measureProbe(a)).items;
  expect(back).toHaveLength(1);
  expect(back[0]!.points).toEqual(m.points);
  expect(back[0]!.screen.every((s) => s !== null)).toBe(true);
  await a.shot('cloud-distance');
});

test('FT-4906 パノラマの表示で道具を選んでいる間は印のクリックで移らず点が置かれ、ダブルクリックで終わり、Escape は計測をやめる・道具を外す・点群へ戻るの順', async () => {
  test.setTimeout(6 * 60_000);
  const a = await openAtPano1('ft-4906');
  // +x の下を向き、パノラマ 2 の印を見る。
  await enterPano(a, 0, -30);
  await pickTool(a, 'distance');
  const view = (await a.testId('view-canvas').boundingBox())!;
  const m2 = (await panoProbe(a)).markers.find((m) => m.imageId === 2);
  expect(m2, 'パノラマ 2 の印が見えない').toBeDefined();
  await a.page.mouse.move(view.x + m2!.x, view.y + m2!.y);
  await a.page.mouse.click(view.x + m2!.x, view.y + m2!.y);
  await expect.poll(async () => (await measureProbe(a)).tool.placing?.length ?? 0, { message: '印の上のクリックで点が置かれない' }).toBe(1);
  expect((await panoProbe(a)).currentId).toBe(1);
  // ダブルクリックで 2 点目を置いて終える。
  const f = await screenOf(a, siteAt(4.5, 3, 0));
  await a.page.mouse.move(f.x, f.y);
  await a.page.mouse.dblclick(f.x, f.y);
  await expect.poll(async () => (await measureProbe(a)).items.length, { message: 'ダブルクリックで終わらない' }).toBe(1);
  expect((await measureProbe(a)).items[0]!.points).toHaveLength(2);
  expect((await measureProbe(a)).tool.mode).toBe('armed');
  expect((await panoProbe(a)).currentId).toBe(1);
  // 置き始めて Escape → 置いている計測が消える(道具は残る)。
  const g = await screenOf(a, siteAt(4.5, 5, 0));
  await a.page.mouse.move(g.x, g.y);
  await a.page.mouse.click(g.x, g.y);
  await expect.poll(async () => (await measureProbe(a)).tool.mode).toBe('placing');
  await a.page.keyboard.press('Escape');
  await expect.poll(async () => (await measureProbe(a)).tool.mode).toBe('armed');
  expect((await measureProbe(a)).items).toHaveLength(1);
  expect((await panoProbe(a)).kind).toBe('pano');
  await a.page.keyboard.press('Escape');
  await expect.poll(async () => (await measureProbe(a)).tool.kind).toBeNull();
  expect((await panoProbe(a)).kind).toBe('pano');
  await a.page.keyboard.press('Escape');
  await expect.poll(async () => (await panoProbe(a)).kind).toBe('cloud');
});

test('FT-4907 点群の表示で距離を置いている途中にパノラマの表示へ入っても道具と点が残り、パノラマの表示で点を足して終えられる', async () => {
  test.setTimeout(6 * 60_000);
  const a = await openAtPano1('ft-4907');
  // パノラマの表示で +x の下を向いてから点群の表示へ戻り、撮影位置から点群(x ≥ 6 の床)を見る。
  await enterPano(a, 0, -30);
  await a.page.keyboard.press('Escape');
  await expect.poll(async () => (await panoProbe(a)).kind).toBe('cloud');
  await a.waitSettled();
  await pickTool(a, 'distance');
  // 点群の表示で、画面の点群を拾える px を上から探してクリックする。
  const view = (await a.testId('view-canvas').boundingBox())!;
  const hitPx = await a.page.evaluate(
    ({ width, height }) => {
      const probe = (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer;
      for (let y = 10; y < height - 10; y += 4) for (let x = 10; x < width - 10; x += 4) if (probe.measurePick(x, y) !== null) return { x, y, point: probe.measurePick(x, y)!.point };
      return null;
    },
    { width: Math.floor(view.width), height: Math.floor(view.height) },
  );
  expect(hitPx, '点群の点が画面に見つからない').not.toBeNull();
  await a.page.mouse.move(view.x + hitPx!.x, view.y + hitPx!.y);
  await a.page.mouse.click(view.x + hitPx!.x, view.y + hitPx!.y);
  await expect.poll(async () => (await measureProbe(a)).tool.placing?.length ?? 0).toBe(1);
  const first = (await measureProbe(a)).tool.placing![0]!;
  // パノラマの表示へ入っても、道具と置いた点が残る。
  await enterPano(a, 180, -30);
  const t = (await measureProbe(a)).tool;
  expect(t.kind).toBe('distance');
  expect(t.mode).toBe('placing');
  expect(t.placing).toEqual([first]);
  // パノラマの表示で写真の床に 2 点目を置いて Enter で終える。
  const f2 = siteAt(1, 4, 0);
  await clickAt(a, f2);
  await a.page.keyboard.press('Enter');
  await expect.poll(async () => (await measureProbe(a)).items.length).toBe(1);
  const m = (await measureProbe(a)).items[0]!;
  expect(m.points[0]).toEqual(first);
  expect(dist(m.points[1]!, f2)).toBeLessThan(0.1);
});

test('FT-4908 パノラマの表示で道具を選んでいる間はカーソルの右上に中央の赤い拡大鏡が出て、右上の隅では左下へ回り、道具を外すと消える', async () => {
  test.setTimeout(6 * 60_000);
  const a = await openAtPano1('ft-4908');
  await enterPano(a, 180, -30);
  const view = (await a.testId('view-canvas').boundingBox())!;
  // 道具を選ぶ前は出ない。
  await a.page.mouse.move(view.x + view.width / 2, view.y + view.height / 2);
  await a.page.mouse.move(view.x + view.width / 2 + 5, view.y + view.height / 2);
  expect((await panoProbe(a)).magnifier).toBeNull();
  await pickTool(a, 'point');
  const cx = view.width / 2;
  const cy = view.height / 2;
  await a.page.mouse.move(view.x + cx, view.y + cy);
  await a.page.mouse.move(view.x + cx + 2, view.y + cy);
  await expect.poll(async () => (await panoProbe(a)).magnifier, { message: '拡大鏡が出ない' }).toEqual({ x: cx + 2 + 100, y: cy - 100 });
  await expect(a.testId('pano-magnifier')).toBeVisible();
  // 中央の画素が赤(#f80945)。
  const center = await a.page.evaluate(() => {
    const c = document.querySelector('[data-testid="pano-magnifier"]') as HTMLCanvasElement;
    const d = c.getContext('2d')!.getImageData(Math.floor(c.width / 2), Math.floor(c.height / 2), 1, 1).data;
    return [d[0], d[1], d[2]];
  });
  console.log(`FT-4908: center=${JSON.stringify(center)}`);
  expect(center[0]!).toBeGreaterThan(200);
  expect(center[1]!).toBeLessThan(60);
  await a.shot('pano-magnifier');
  // 右上の隅では左下へ回り、3D 表示の内側に収まる。
  // (上端の帯の道具の下の、canvas が受ける所を選ぶ。)
  const ex = view.width - 30;
  const ey = 60;
  const target = await a.page.evaluate(([x, y]) => (document.elementFromPoint(x!, y!) as HTMLElement | null)?.dataset['testid'] ?? null, [view.x + ex, view.y + ey]);
  expect(target, '右上の隅が canvas でない').toBe('view-canvas');
  await a.page.mouse.move(view.x + ex, view.y + ey);
  await expect.poll(async () => (await panoProbe(a)).magnifier).toEqual({ x: ex - 100, y: ey + 100 });
  const box = (await a.testId('pano-magnifier').boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(view.x);
  expect(box.y).toBeGreaterThanOrEqual(view.y);
  expect(box.x + box.width).toBeLessThanOrEqual(view.x + view.width);
  // 道具を外すと消える。
  await a.testId('measure-kind-point').click();
  await expect.poll(async () => (await measureProbe(a)).tool.kind).toBeNull();
  await a.page.mouse.move(view.x + cx, view.y + cy);
  await expect.poll(async () => (await panoProbe(a)).magnifier).toBeNull();
  await expect(a.testId('pano-magnifier')).toBeHidden();
});
