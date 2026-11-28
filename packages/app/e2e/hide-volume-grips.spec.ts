// スペースクリアの形状編集の上面のハンドルと、隅に載せると出る垂直変形・回転の取っ手(機能試験仕様 test-functional/hide-volume-6.yml の FT-4844〜FT-4846。共通の手順は §2.20)。
// 偽 IVION のドールハウス棟(ID 150。部屋 x 50〜62・y 60〜68・z 0〜3)で、手順 HR の後に手順 HA で矩形を置き、鳥瞰で操作する。
import { expect, test } from '@playwright/test';
import type { FakeIvion } from './fake-ivion/server.ts';
import { drag, project, type Px, type Vec3 } from './physics-helpers.ts';
import type { AppHandle } from './support/app.ts';
import { birdView, cornerSite, handlePx, hv, log, mustSession, pagePx, planePoint, rawSession, showGrip, startDollhouse, stepHA, stepHD, stepHR } from './support/hide-volume.ts';

let fake: FakeIvion | null = null;
let app: AppHandle | null = null;

test.afterEach(async () => {
  await app?.cleanup();
  app = null;
  await fake?.stop();
  fake = null;
});

async function setup(caseId: string): Promise<AppHandle> {
  const s = await startDollhouse(caseId);
  fake = s.fake;
  app = s.app;
  await stepHR(app, fake);
  return app;
}

const dist = (p: Px, q: Px): number => Math.hypot(p.x - q.x, p.y - q.y);
/** canvas の px へマウスを動かす。 */
async function moveTo(a: AppHandle, at: Px): Promise<void> {
  const pg = await pagePx(a, at);
  await a.page.mouse.move(pg.x, pg.y);
}

test('FT-4844 矩形の形状編集では底面と上面の隅の 8 つに丸のハンドルが出て、上面の隅に載せると垂直変形と回転の取っ手が外側へ 30 px・58 px に出て、外して 1 秒で消える', async () => {
  test.setTimeout(5 * 60_000);
  const a = await setup('FT-4844');
  await stepHA(a, [56, 64, 0]);
  await birdView(a, 'FT-4844');
  await moveTo(a, { x: 20, y: 20 });
  await a.page.waitForTimeout(1500);
  const p1 = await hv(a);
  const faces = { bottom: p1.handles.filter((h) => h.kind === 'corner' && h.face === 'bottom').length, top: p1.handles.filter((h) => h.kind === 'corner' && h.face === 'top').length, other: p1.handles.filter((h) => h.kind !== 'corner').length };
  // 1. 上面の隅 2 に載せる
  const c2 = await handlePx(a, { kind: 'corner', face: 'top', index: 2 });
  const g = await showGrip(a, 'top', 2);
  const center = (await project(a, (await mustSession(a)).boxCenter as [number, number, number]))!;
  const out = { x: (c2.x - center.x) / dist(c2, center), y: (c2.y - center.y) / dist(c2, center) };
  const along = (p: Px): number => (p.x - c2.x) * out.x + (p.y - c2.y) * out.y;
  await a.page.waitForTimeout(300);
  await a.shot('hide-grips-shown');
  // 2. 外して 0.4 秒は出たまま、回転の取っ手へ載せ直すと載せている取っ手になる
  await moveTo(a, { x: 20, y: 20 });
  await a.page.waitForTimeout(400);
  const g2 = (await hv(a)).grip;
  await moveTo(a, g.rotate);
  await a.page.waitForTimeout(200);
  const g3 = (await hv(a)).grip;
  // 3. 外して 1.5 秒で消える
  await moveTo(a, { x: 20, y: 20 });
  await a.page.waitForTimeout(1500);
  const g4 = (await hv(a)).grip;
  log('FT-4844', { faces, c2, center, g, g2, g3, g4, along: [along(g.vertical), along(g.rotate)] });
  expect.soft(p1.grip).toBeNull();
  expect.soft(faces).toEqual({ bottom: 4, top: 4, other: 0 });
  expect.soft(g).toMatchObject({ face: 'top', index: 2, hovered: null });
  expect.soft(Math.abs(dist(g.vertical, c2) - 30)).toBeLessThanOrEqual(1);
  expect.soft(Math.abs(dist(g.rotate, c2) - 58)).toBeLessThanOrEqual(1);
  expect.soft(along(g.vertical)).toBeGreaterThan(29);
  expect.soft(along(g.rotate)).toBeGreaterThan(57);
  expect.soft(g2).toMatchObject({ face: 'top', index: 2 });
  expect.soft(g3).toMatchObject({ face: 'top', index: 2, hovered: 'rotate' });
  expect.soft(g4).toBeNull();
});

test('FT-4845 回転の取っ手のドラッグで立体が局所 Z 軸のまわりに回り、形・高さ・箱の中心は変わらず、ドラッグ中の Esc で押す前の向きへ戻り取っ手は残る', async () => {
  test.setTimeout(5 * 60_000);
  const a = await setup('FT-4845');
  await stepHA(a, [56, 64, 0]);
  await birdView(a, 'FT-4845');
  const s0 = (await rawSession(a))!;
  // 1. 回転の取っ手の px の上面の平面の点 A を、箱の中心の鉛直線のまわりに 30° 回した点の px へ動かす
  const g = await showGrip(a, 'top', 2);
  const c = s0.boxCenter!;
  const p = await cornerSite(a, 'top', 2);
  const A = await planePoint(a, g.rotate, p[2], p);
  const r = (30 * Math.PI) / 180;
  const A30: Vec3 = [c[0] + (A[0] - c[0]) * Math.cos(r) - (A[1] - c[1]) * Math.sin(r), c[1] + (A[0] - c[0]) * Math.sin(r) + (A[1] - c[1]) * Math.cos(r), p[2]];
  const to = (await project(a, A30))!;
  let during: string | null = null;
  await drag(a, g.rotate, to, 12, async () => { during = (await mustSession(a)).dragging; });
  await a.page.waitForTimeout(300);
  const s1 = (await rawSession(a))!;
  // 2. もう一度つかんで動かし、離す前に Esc
  const gb = await showGrip(a, 'top', 2);
  let esc: readonly number[] | null = null;
  await drag(a, gb.rotate, { x: gb.rotate.x + 60, y: gb.rotate.y + 20 }, 8, async () => {
    await a.page.keyboard.press('Escape');
    await a.page.waitForTimeout(200);
    esc = (await rawSession(a))!.orientationDeg;
  });
  await a.page.waitForTimeout(300);
  const s2 = (await rawSession(a))!;
  const grip2 = (await hv(a)).grip;
  log('FT-4845', { s0: { o: s0.orientationDeg, c: s0.boxCenter }, A, A30, to, during, s1: { o: s1.orientationDeg, c: s1.boxCenter, v: s1.vertices, b: s1.bottom, t: s1.top }, esc, s2: s2.orientationDeg, grip2 });
  await a.shot('hide-grips-rotated');
  expect.soft(during).toBe('rotate');
  expect.soft(s1.orientationDeg![0]).toBe(0);
  expect.soft(s1.orientationDeg![1]).toBe(0);
  expect.soft(Math.abs(s1.orientationDeg![2] - 30)).toBeLessThanOrEqual(2);
  expect.soft(Math.abs(s1.orientationDeg![2] * 10 - Math.round(s1.orientationDeg![2] * 10))).toBeLessThan(1e-6);
  expect.soft(s1.vertices).toEqual(s0.vertices);
  expect.soft([s1.bottom, s1.top]).toEqual([s0.bottom, s0.top]);
  expect.soft(s1.boxCenter!.every((v, i) => Math.abs(v - c[i]!) <= 0.001)).toBe(true);
  expect.soft(esc).toEqual(s1.orientationDeg);
  expect.soft(s2.orientationDeg).toEqual(s1.orientationDeg);
  expect.soft(grip2).toMatchObject({ face: 'top', index: 2 });
});

test('FT-4846 底面の隅の垂直変形の取っ手で底面だけが動き、上面の隅のドラッグは上面の平面の上で形を変えて底面の同じ隅も動く', async () => {
  test.setTimeout(5 * 60_000);
  const a = await setup('FT-4846');
  const q = await stepHA(a, [56, 64, 0]);
  await birdView(a, 'FT-4846');
  // 1. 底面の隅 2 の垂直変形の取っ手で底面を qz − 0.5 へ
  let d1: { bottom: number | null; top: number | null; topFill: boolean; dragging: string | null } | null = null;
  await stepHD(a, { grip: 'vertical', face: 'bottom', index: 2 }, [q[0], q[1], q[2] - 0.5], { beforeUp: async () => { const s = await mustSession(a); d1 = { bottom: s.bottom, top: s.top, topFill: s.topFill, dragging: s.dragging }; } });
  const s1 = await mustSession(a);
  // 2. 上面の隅 2 を (qx + 1.5, qy + 1.4) の上面の高さへ
  await stepHD(a, { kind: 'corner', face: 'top', index: 2 }, [q[0] + 1.5, q[1] + 1.4, s1.top!]);
  const s2 = await mustSession(a);
  log('FT-4846', { q, d1, s1: { v: s1.vertices, b: s1.bottom, t: s1.top }, s2: { v: s2.vertices, b: s2.bottom, t: s2.top } });
  await a.shot('hide-grips-bottom-top');
  expect.soft(d1!.dragging).toBe('vertical');
  expect.soft(d1!.topFill).toBe(false);
  expect.soft(Math.abs(s1.bottom! - (q[2] - 0.5))).toBeLessThanOrEqual(0.05);
  expect.soft(Math.abs(s1.top! - (q[2] + 1))).toBeLessThanOrEqual(0.001);
  expect.soft(Math.abs(s2.vertices[2]![0] - (q[0] + 1.5)) + Math.abs(s2.vertices[2]![1] - (q[1] + 1.4))).toBeLessThanOrEqual(0.1);
  expect.soft(Math.abs(s2.vertices[0]![0] - (q[0] - 1)) + Math.abs(s2.vertices[0]![1] - (q[1] - 1))).toBeLessThanOrEqual(0.002);
  expect.soft([s2.bottom, s2.top]).toEqual([s1.bottom, s1.top]);
});
