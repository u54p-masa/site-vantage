// 3D 表示に出す印の選び方と 2D 地図の間引きの見本(詳細設計 §21.4.15、機能設計 §20.5.11・§20.5.6)。
// 地図棟(pano-map-site.ts)の 1F の部屋に 0.8 m 間隔で 70 枚、2F(z 5.2 m、1F の印と平面で 0.3 m より離す)に 5 枚のパノラマを足したサイト(1F は 73 のグループ)で、
// (1) パノラマの表示で同じ階・近い順に 50 個だけ出る(FT-2203)、(2) 点群の表示で全体の視点(区画の外)は階を問わず近い 50 個、印のクリックで
// 1F の区画の中へ動くと 1F の 50 個になる(FT-2204)、(3) 2D 地図は 1F の 73 枚の全部を対象に、縮めると間引きが増え拡大すると減る(FT-2205)、を見る。
import { expect, test } from '@playwright/test';
import type { FloorMapProbe, PanoViewProbe } from '../src/shared/test-probe.ts';
import { MAP_SHIFT, MAP_SITE_ID, MAP_SITE_NAME, mapSiteModel, panoMapSite } from './fake-ivion/pano-map-site.ts';
import { FakeIvion } from './fake-ivion/server.ts';
import { AppHandle } from './support/app.ts';

let fake: FakeIvion;
let app: AppHandle | null = null;

test.afterEach(async ({}, info) => {
  if (info.status !== info.expectedStatus) for (const l of app?.consoleLines.filter((x) => /error/i.test(x)).slice(0, 20) ?? []) console.log(`console: ${l.slice(0, 400)}`);
  await app?.cleanup();
  app = null;
  await fake.stop();
});

type Probe = { panoView(): PanoViewProbe | null; floorMap(): FloorMapProbe | null };
const panoProbe = (a: AppHandle): Promise<PanoViewProbe> => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.panoView()!);
const mapProbe = (a: AppHandle): Promise<FloorMapProbe> => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.floorMap()!);

/** 足したパノラマの撮影位置(サイト座標)。番号 → 位置(偽 IVION の画像 ID は panoramas の並びの順に 1 から振られるので、元の 3 枚の後の 4〜78)。 */
const EXTRA = new Map<number, [number, number, number]>();
for (let i = 0; i < 70; i++) {
  const col = i % 14;
  const row = Math.floor(i / 14);
  EXTRA.set(100 + i, [MAP_SHIFT[0] + 0.6 + col * 0.8, MAP_SHIFT[1] + 1.2 + row * 1.4, MAP_SHIFT[2] + 1.5]);
}
for (let i = 0; i < 5; i++) EXTRA.set(200 + i, [MAP_SHIFT[0] + 2 + i * 2, MAP_SHIFT[1] + 4.7, MAP_SHIFT[2] + 5.2]);

async function manySite() {
  const base = await panoMapSite();
  const two = base.panoramas!.find((p) => p.number === 2)!;
  const extra = [...EXTRA].map(([number, at]) => ({ ...two, number, pose: { ...two.pose, scs_location: at, scs_floor_location: [at[0], at[1], at[2] > 3.5 ? MAP_SHIFT[2] + 3.6 : MAP_SHIFT[2]] as [number, number, number] } }));
  return { ...base, panoramas: [...base.panoramas!, ...extra] };
}

async function openMany(caseId: string): Promise<AppHandle> {
  fake = await FakeIvion.start({ catalog: 'none', extraSites: [await manySite()] });
  fake.setSiteModel(MAP_SITE_ID, mapSiteModel());
  const a = new AppHandle({ caseId });
  app = a;
  await a.launch();
  await a.loginWithMandate(fake, fake.F1, 'inst1');
  await a.openSite(MAP_SITE_NAME);
  await a.waitSettled();
  await expect.poll(async () => (await panoProbe(a)).panos, { message: 'パノラマの一覧が届かない' }).toBe(78);
  await expect.poll(async () => (await panoProbe(a)).shown.length, { message: '印が出ない' }).toBeGreaterThan(0);
  return a;
}

/** 全部のパノラマの撮影位置(元の 3 枚 + 足した 75 枚)。 */
function positions(): Map<number, readonly number[]> {
  const m = new Map<number, readonly number[]>();
  for (const [n, x] of [[1, 3], [2, 6], [3, 9]] as const) m.set(n, [MAP_SHIFT[0] + x, MAP_SHIFT[1] + 4, MAP_SHIFT[2] + 1.5]);
  [...EXTRA.values()].forEach((at, i) => m.set(4 + i, at));
  return m;
}

/** 2F の印か。 */
const on2F = (id: number): boolean => positions().get(id)![2]! > MAP_SHIFT[2] + 3.5;

const dist = (a: readonly number[], b: readonly number[]): number => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);

/** 出ている組が、候補(pred)のうち基準から近い順の 50 個と同じこと(距離の等しいものの入れ替わりは許す)。 */
function expectNearest(shown: readonly number[], from: readonly number[], pred: (id: number, at: readonly number[]) => boolean): void {
  const all = [...positions()].filter(([id, at]) => pred(id, at) && dist(at, from) <= 100);
  const ds = all.map(([, at]) => dist(at, from)).sort((x, y) => x - y);
  const limit = ds[Math.min(50, ds.length) - 1]!;
  expect(shown.length).toBe(Math.min(50, all.length));
  for (const id of shown) {
    const at = positions().get(id)!;
    expect(pred(id, at), `印 ${id} は候補でない`).toBe(true);
    expect(dist(at, from)).toBeLessThanOrEqual(limit + 1e-6);
  }
}

/** 視点が止まって(1 秒あけて読んだ位置が同じ)印を選び直した後の口 V。 */
async function still(a: AppHandle): Promise<PanoViewProbe> {
  let prev = await panoProbe(a);
  for (let i = 0; i < 20; i++) {
    await a.page.waitForTimeout(1000);
    const p = await panoProbe(a);
    if (dist(p.position!, prev.position!) < 1e-6 && p.shown.join(',') === prev.shown.join(',')) return p;
    prev = p;
  }
  return prev;
}

const on1F = (_: number, at: readonly number[]): boolean => at[2]! < MAP_SHIFT[2] + 3.5;

test('FT-2203 パノラマの表示 今のパノラマと同じ階・100 m 以内・近い順に 50 個だけ印が出る', async () => {
  test.setTimeout(6 * 60_000);
  const a = await openMany('ft-2203');
  await a.testId('view-kind-pano').click();
  await expect.poll(async () => (await panoProbe(a)).kind).toBe('pano');
  const p = await panoProbe(a);
  console.log(`pano-marks2: 今のパノラマ ${p.currentId}・出ている ${p.shown.length}`);
  expectNearest(p.shown, p.position!, on1F);
  expect(p.shown.some(on2F), '2F の印が出ている').toBe(false);
  await a.shot('pano-50');
});

test('FT-2204 点群の表示 区画の外の全体の視点は階を問わず近い 50 個、印のクリックで 1F の区画の中へ動くと 1F の近い 50 個', async () => {
  test.setTimeout(6 * 60_000);
  const a = await openMany('ft-2204');
  let p = await still(a);
  console.log(`pano-marks2: 全体の視点 ${p.position!.map((v) => v.toFixed(1)).join(',')}・出ている ${p.shown.length}`);
  // 全体の視点は建物の上(2F の上端 7 m より上)なので区画の外。
  expect(p.position![2]!).toBeGreaterThan(MAP_SHIFT[2] + 7);
  expectNearest(p.shown, p.position!, () => true);
  await a.shot('cloud-outside');
  // 印 2 をクリックして 1F の撮影位置へ動く。
  const view = (await a.testId('view-canvas').boundingBox())!;
  const m = p.markers.find((x) => x.imageId === 2) ?? p.markers[0]!;
  await a.page.mouse.click(view.x + m.x, view.y + m.y);
  await expect.poll(async () => (await panoProbe(a)).position![2]!, { message: '撮影位置へ動かない' }).toBeLessThan(MAP_SHIFT[2] + 3.5);
  await expect.poll(async () => (await panoProbe(a)).shown.some(on2F), { message: '1F の区画の中で 2F の印が出る' }).toBe(false);
  p = await still(a);
  expectNearest(p.shown, p.position!, on1F);
  await a.shot('cloud-inside');
});

test('FT-2205 2D 地図 出している階の 73 枚の全部を対象に、縮めると間引きが増え、拡大すると減る', async () => {
  test.setTimeout(6 * 60_000);
  const a = await openMany('ft-2205');
  await expect.poll(async () => (await mapProbe(a)).drawn?.panos.length ?? 0).toBeGreaterThan(0);
  const count = async (): Promise<{ drawn: number; hidden: number }> => {
    const d = (await mapProbe(a)).drawn!;
    return { drawn: d.panos.length, hidden: d.hidden };
  };
  const c0 = await count();
  console.log(`pano-marks2: 地図 既定 ${JSON.stringify(c0)}`);
  expect(c0.drawn + c0.hidden, '1F のパノラマの全部(3 + 70)').toBe(73);
  const box = (await a.testId('floor-map-canvas').boundingBox())!;
  await a.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let i = 0; i < 6; i++) await a.page.mouse.wheel(0, 300);
  await expect.poll(async () => (await count()).hidden, { message: '縮めても間引きが増えない' }).toBeGreaterThan(c0.hidden);
  const out = await count();
  await a.shot('map-out');
  for (let i = 0; i < 14; i++) await a.page.mouse.wheel(0, -300);
  await expect.poll(async () => (await count()).hidden, { message: '拡大しても間引きが減らない' }).toBeLessThan(out.hidden);
  const inn = await count();
  console.log(`pano-marks2: 地図 縮めた ${JSON.stringify(out)}・拡大した ${JSON.stringify(inn)}`);
  expect(out.drawn + out.hidden).toBe(73);
  await a.shot('map-in');
});
