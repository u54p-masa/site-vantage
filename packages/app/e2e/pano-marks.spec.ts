// パノラマの印(mmview2 の高さ別表示の出し方)とホバーの遅れの見本(詳細設計 §21.4.13・§21.4.14、機能設計 §20.5.9・§20.5.10)。
// (1) 地図棟(pano-map-site.ts)のパノラマ 2 の真上と真下に高・低のパノラマを足したサイトで、点群の表示のグループの印・ホバーのサブマーカーと
// 撮影位置の球とアイコン・サブマーカーのクリックの移動を見る(FT-2200)。(2) 同じサイトでパノラマの表示に入り、印が写真に重なりホバーで広がり、
// サブマーカーのクリックでそのパノラマへ移る(FT-2201)。(3) 部屋を覆う大きい点群を足したサイトで、読み込み中と読み終えた後のホバーの遅れを測る(FT-2202)。
import { expect, test } from '@playwright/test';
import type { PanoViewProbe } from '../src/shared/test-probe.ts';
import { translate } from './fake-ivion/catalog.ts';
import { ProceduralCloud } from './fake-ivion/cloud.ts';
import { MAP_SHIFT, MAP_SITE_ID, MAP_SITE_NAME, MAP_PANOS, ROOM, mapPanoSite, mapSiteModel, panoMapSite } from './fake-ivion/pano-map-site.ts';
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

type Probe = { panoView(): PanoViewProbe | null };
const panoProbe = (a: AppHandle): Promise<PanoViewProbe> => a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: Probe }).__siteVantageTestRenderer.panoView()!);

/** 地図棟に、部屋を覆う大きい点群(既定 800 万点)のデータセットを足す。 */
async function heavySite(points: number) {
  const base = await panoMapSite();
  const box = { min: [0, 0, 0] as [number, number, number], max: [ROOM.x, ROOM.y, ROOM.z] as [number, number, number] };
  const cloud = new ProceduralCloud({ name: 'heavy', box, seed: 'heavy', points, maxLevel: 3, color: [40000, 40000, 40000], rgbMax: [65280, 65280, 65280] });
  return { ...base, datasets: [...base.datasets, { key: 'HEAVY', id: 82, name: 'heavy', box, transform: translate(MAP_SHIFT[0], MAP_SHIFT[1], MAP_SHIFT[2]), cloud: () => cloud }] };
}

/** パノラマ 2 と同じ平面位置(x を 0.05 m ずらす)に、低(撮影の高さ 1.2 m)のパノラマ 4 と高(2.1 m)のパノラマ 5 を足す。 */
async function groupedSite() {
  const base = await panoMapSite();
  const two = base.panoramas!.find((p) => p.number === 2)!;
  const at = (number: number, h: number) => {
    const s = mapPanoSite(2);
    return { ...two, number, pose: { ...two.pose, scs_location: [s[0] + 0.05, s[1], MAP_SHIFT[2] + h] as [number, number, number], scs_floor_location: [s[0] + 0.05, s[1], MAP_SHIFT[2]] as [number, number, number] } };
  };
  return { ...base, panoramas: [...base.panoramas!, at(4, 1.2), at(5, 2.1)] };
}

async function openSite(site: Awaited<ReturnType<typeof panoMapSite>>, caseId: string, settle = true): Promise<AppHandle> {
  fake = await FakeIvion.start({ catalog: 'none', extraSites: [site] });
  fake.setSiteModel(MAP_SITE_ID, mapSiteModel());
  const a = new AppHandle({ caseId });
  app = a;
  await a.launch();
  await a.loginWithMandate(fake, fake.F1, 'inst1');
  await a.openSite(MAP_SITE_NAME);
  if (settle) await a.waitSettled();
  await expect.poll(async () => (await panoProbe(a)).markers.length, { message: '印が出ない' }).toBeGreaterThan(0);
  return a;
}

/** 印のグループ(base が 2)の上へカーソルを載せ、サブマーカー 3 つと飾りが出るのを待って口 V を返す。 */
async function expandGroup(a: AppHandle): Promise<PanoViewProbe> {
  const view = (await a.testId('view-canvas').boundingBox())!;
  const g = (await panoProbe(a)).markers.find((m) => m.imageId === 2)!;
  await a.page.mouse.move(view.x + g.x, view.y + g.y + g.r * 0.2);
  await expect.poll(async () => (await panoProbe(a)).subs.length, { message: 'サブマーカーが広がらない' }).toBe(3);
  const p = await panoProbe(a);
  expect(p.hover).toBe(2);
  expect(p.decor).toBe(true);
  return p;
}

/** 飾りの球とアイコンが撮影位置に重なり、帯の色であること。 */
function expectDecors(p: PanoViewProbe): void {
  const want: Record<number, { z: number; color: string }> = { 2: { z: 1.5, color: '#c8dcc8' }, 4: { z: 1.2, color: '#aabedc' }, 5: { z: 2.1, color: '#dcbeaa' } };
  expect(p.decors.map((d) => d.imageId).sort()).toEqual([2, 4, 5]);
  for (const d of p.decors) {
    expect(d.icon, `アイコン ${d.imageId} が球と同じ位置`).toEqual(d.sphere);
    expect(d.sphere[2]!).toBeCloseTo(MAP_SHIFT[2] + want[d.imageId]!.z, 6);
    expect(d.color).toBe(want[d.imageId]!.color);
  }
  // サブマーカーの並びは 高 → 中 → 低(左から右へではなく、角度の小さい順 = 右から)。
  expect(p.subs.map((s) => s.imageId)).toEqual([5, 2, 4]);
}

test('FT-2200 点群の表示 同じ平面位置の低・中・高が 1 つのグループの印になり、ホバーでサブマーカーと撮影位置の球・アイコン・垂線が出て、サブマーカーのクリックでそのパノラマの撮影位置へ動く', async () => {
  test.setTimeout(6 * 60_000);
  const a = await openSite(await groupedSite(), 'ft-2200');
  const p0 = await panoProbe(a);
  expect(p0.panos).toBe(5);
  expect(p0.markers.map((m) => m.imageId).sort()).toEqual([1, 2, 3]);
  const p = await expandGroup(a);
  expectDecors(p);
  await a.shot('cloud-group-hover');
  // 低のサブマーカーへ載せると強調し、クリックで点群のまま低の撮影位置へ動く。
  const view = (await a.testId('view-canvas').boundingBox())!;
  const low = p.subs.find((s) => s.imageId === 4)!;
  await a.page.mouse.move(view.x + low.x, view.y + low.y);
  await expect.poll(async () => (await panoProbe(a)).hoverSub).toBe(4);
  await a.shot('cloud-sub-hover');
  await a.page.mouse.down();
  await a.page.mouse.up();
  await expect.poll(async () => {
    const pos = (await panoProbe(a)).position!;
    return Math.abs(pos[2]! - (MAP_SHIFT[2] + 1.2));
  }, { message: '低の撮影位置へ動かない' }).toBeLessThan(0.01);
  expect((await panoProbe(a)).kind).toBe('cloud');
});

test('FT-2201 パノラマの表示 写真に印が重なって出て、ホバーでサブマーカーと球・アイコンが出て、サブマーカーのクリックでそのパノラマへ移る', async () => {
  test.setTimeout(6 * 60_000);
  const a = await openSite(await groupedSite(), 'ft-2201');
  // 印 1 のクリックでパノラマ 1 の撮影位置へ動いてから入り、+x(3 m 先のグループ 2)の下を向く。
  const view = (await a.testId('view-canvas').boundingBox())!;
  const m1 = (await panoProbe(a)).markers.find((m) => m.imageId === 1)!;
  await a.page.mouse.click(view.x + m1.x, view.y + m1.y);
  await expect.poll(async () => Math.abs((await panoProbe(a)).position![0]! - mapPanoSite(1)[0])).toBeLessThan(0.01);
  await a.testId('view-kind-pano').click();
  await expect.poll(async () => (await panoProbe(a)).currentId).toBe(1);
  const cur = 1;
  let p = await panoProbe(a);
  const look = p.look!;
  const k = look.fov / view.height;
  const dyaw = ((0 - look.yaw + 540) % 360) - 180;
  const sx = view.x + view.width / 2;
  const sy = view.y + view.height / 2;
  await a.page.mouse.move(sx, sy);
  await a.page.mouse.down();
  for (let i = 1; i <= 10; i++) await a.page.mouse.move(sx + (dyaw / k) * (i / 10), sy + ((-27 - look.pitch) / k) * (i / 10));
  await a.page.mouse.up();
  p = await panoProbe(a);
  expect(p.markers.length, 'パノラマの表示に印が出る').toBeGreaterThanOrEqual(2);
  expect(p.markers.some((m) => m.imageId === 2), 'グループ 2 が画面に無い').toBe(true);
  await a.shot('pano-marks');
  const q = await expandGroup(a);
  expectDecors(q);
  await a.shot('pano-group-hover');
  const target = q.subs.find((s) => s.imageId !== cur)!;
  await a.page.mouse.move(view.x + target.x, view.y + target.y);
  await expect.poll(async () => (await panoProbe(a)).hoverSub).toBe(target.imageId);
  await a.page.mouse.down();
  await a.page.mouse.up();
  await expect.poll(async () => (await panoProbe(a)).currentId, { message: 'サブマーカーのパノラマへ移らない' }).toBe(target.imageId);
  expect((await panoProbe(a)).kind).toBe('pano');
  await a.shot('pano-moved');
});
const stats = (xs: readonly number[]): string => {
  if (xs.length === 0) return 'n=0';
  const s = [...xs].sort((a, b) => a - b);
  const q = (p: number): number => s[Math.min(s.length - 1, Math.floor(p * s.length))]!;
  return `n=${s.length} 中央 ${q(0.5).toFixed(0)} ms・90% ${q(0.9).toFixed(0)} ms・最大 ${s[s.length - 1]!.toFixed(0)} ms`;
};

/** 印 id の上へ載せて外すのを n 回。ホバーの遅れ(入力 → 次のフレーム)と描く時間を返す。 */
async function hoverRounds(a: AppHandle, id: number, n: number): Promise<{ hover: number[]; render: number[] }> {
  const view = (await a.testId('view-canvas').boundingBox())!;
  const before = (await panoProbe(a)).hoverTimes.length;
  const r0 = (await panoProbe(a)).renderTimes.length;
  for (let i = 0; i < n; i++) {
    const m = (await panoProbe(a)).markers.find((x) => x.imageId === id);
    if (m === undefined) throw new Error('印が無い');
    await a.page.mouse.move(view.x + m.x, view.y + m.y);
    await expect.poll(async () => (await panoProbe(a)).hover, { intervals: [20] }).toBe(id);
    await a.page.mouse.move(view.x + 10, view.y + 10);
    await expect.poll(async () => (await panoProbe(a)).hover, { intervals: [20] }).toBe(null);
  }
  await a.page.waitForTimeout(500);
  const p = await panoProbe(a);
  const rows = p.hoverTimes.slice(before);
  console.log(`perf: 判定 ${stats(rows.map((t) => t[0]))} / 描き終わり ${stats(rows.map((t) => t[1]))} / 次のフレーム ${stats(rows.map((t) => t[2]))} / フレームの間隔 ${stats((await a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: { frameTimes(): number[] } }).__siteVantageTestRenderer.frameTimes())).slice(-60))}`);
  return { hover: rows.map((t) => t[2]), render: p.renderTimes.slice(r0) };
}

test('FT-2202 ホバーの遅れの計測 読み込み中と読み終えた後(読み終えた後のホバーは点群を描き直さない)', async () => {
  test.setTimeout(10 * 60_000);
  const points = Number(process.env['SV_PERF_POINTS'] ?? 1_000_000);
  const a = await openSite(await heavySite(points), 'ft-2202', false);
  const loading = await hoverRounds(a, MAP_PANOS[1]!.number, 10);
  console.log(`perf: 読み込み中 ホバー ${stats(loading.hover)} / 描く ${stats(loading.render)}`);
  await a.waitSettled();
  const r0 = (await panoProbe(a)).renderTimes.length;
  const settled = await hoverRounds(a, MAP_PANOS[1]!.number, 10);
  console.log(`perf: 読み終えた後 ホバー ${stats(settled.hover)} / 描く ${stats(settled.render)}`);
  // 読み終えた後のホバーで 3D 表示(点群)を描き直さない(描く時間の記録の件数が増えない。400 件で頭打ちになる前の範囲で見る)。
  if (r0 < 380) expect((await panoProbe(a)).renderTimes.length - r0, 'ホバーで点群を描き直した').toBe(0);
  await a.shot('perf-settled');
});
