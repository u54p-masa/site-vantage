// スペースクリアを追加で置く向きを押した面の法線で決める(機能試験仕様 test-functional/hide-volume-7.yml の FT-4915〜FT-4917。共通の手順は §2.20)。
// 偽 IVION のドールハウス棟(ID 150。部屋 x 50〜62・y 60〜68・z 0〜3、−x の壁が緑、+x の壁が赤)で、手順 HR の後に鳥瞰で壁を押す。
import { expect, test } from '@playwright/test';
import type { FakeIvion } from './fake-ivion/server.ts';
import type { Vec3 } from './physics-helpers.ts';
import type { AppHandle } from './support/app.ts';
import { birdView, log, mustSession, op, pagePx, pickNear, rawSession, session, startDollhouse, stepHB, stepHR, topView } from './support/hide-volume.ts';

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

const near = (a: readonly number[], b: readonly number[], tol: number): boolean => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]!) <= tol);
/** 角の差を (−180, 180] に寄せた絶対値。 */
const angleDiff = (a: number, b: number): number => Math.abs(((((a - b) % 360) + 540) % 360) - 180);

/** 壁の点の間隔(0.15 m の格子)で拾えるよう、手順 HA・HB の当たりの許しを 0.3 m にした写し。q を返す。 */
async function placeOnWall(a: AppHandle, p: Vec3, via: 'menu' | 'add', label: string): Promise<Vec3> {
  if (via === 'add') {
    await a.testId('hide-volume-add').click();
    await expect.poll(async () => (await session(a))?.placed ?? null, { timeout: 15_000 }).toBe(false);
  }
  const { at, q } = await pickNear(a, p, label, 0.3);
  const pg = await pagePx(a, at);
  if (via === 'menu') {
    await a.page.mouse.click(pg.x, pg.y, { button: 'right' });
    await a.testId('view-menu-hide-volume').click();
  } else await a.page.mouse.click(pg.x, pg.y);
  await expect.poll(async () => (await session(a))?.placed ?? null, { timeout: 15_000 }).toBe(true);
  await a.page.waitForTimeout(300);
  return q;
}

const GUIDE_BEFORE = '点群をクリックすると、その位置に 2 m × 2 m の矩形のスペースクリアを置きます。押した面の向きに合わせて、床・天井では水平に、壁では垂直に置きます。';
const GUIDE_PLACED = 'ギズモ・数値の欄・形状編集のモードのハンドルで形を整えます。隅に載せると出る取っ手で高さを変え、回せます。向きは「回転」のモードで変えられます。形状編集のモードの「領域をポリゴンにする」で多角形にできます。';

test('FT-4915 右クリックの「スペースクリアを追加」で緑の壁を押すと、押した点を壁に付く面の中心にして鉛直に立て、部屋の内側へ 1 m の厚みで置く', async () => {
  test.setTimeout(5 * 60_000);
  const a = await setup('FT-4915');
  await birdView(a, 'FT-4915');
  const q = await placeOnWall(a, [50, 64, 1.5], 'menu', 'FT-4915');
  // 局所の値(頂点・下・上)を読むので、サイト座標へ写さない口で読む
  const s = (await rawSession(a))!;
  await a.shot('hide-placement-wall-menu');
  log('FT-4915', { q, origin: s.origin, orientationDeg: s.orientationDeg, vertices: s.vertices, bottom: s.bottom, top: s.top, boxCenter: s.boxCenter, mode: s.mode });
  expect.soft(s).toMatchObject({ kind: 'create', placed: true, shape: 'rect', mode: 'shape' });
  expect.soft(near(s.origin, q, 0.001), `${s.origin} ${q}`).toBe(true);
  expect.soft(s.orientationDeg[0]).toBe(90);
  expect.soft(s.orientationDeg[1]).toBe(0);
  expect.soft(angleDiff(s.orientationDeg[2]!, 90)).toBeLessThanOrEqual(3);
  expect.soft(near(s.vertices.flat(), [-1, -1, 1, -1, 1, 1, -1, 1], 1e-9)).toBe(true);
  expect.soft([s.bottom, s.top]).toEqual([0, 1]);
  // 箱の中心は押した点から部屋の内側(+x)へ 0.5 m、高さは押した点のまま
  expect.soft(Math.abs(s.boxCenter[0]! - (q[0] + 0.5))).toBeLessThanOrEqual(0.05);
  expect.soft(Math.abs(s.boxCenter[1]! - q[1])).toBeLessThanOrEqual(0.05);
  expect.soft(Math.abs(s.boxCenter[2]! - q[2])).toBeLessThanOrEqual(0.05);
});

test('FT-4916 「追加」の後に赤の壁を押すと向きの Z が −90 の鉛直の矩形を内側(−x)へ置き、床を押すと今までどおり回転なしで置く', async () => {
  test.setTimeout(5 * 60_000);
  const a = await setup('FT-4916');
  await birdView(a, 'FT-4916');
  // 1. 赤の壁
  const q1 = await placeOnWall(a, [62, 64, 1.5], 'add', 'FT-4916 壁');
  const s1 = await mustSession(a);
  await a.shot('hide-placement-wall-add');
  await op(a, 'hide-volume-cancel').click();
  await expect.poll(async () => await session(a), { timeout: 15_000 }).toBeNull();
  // 2. 床
  await topView(a, 'FT-4916 床');
  const q2 = await stepHB(a, [56, 64, 0], 'FT-4916 床');
  const s2 = await mustSession(a);
  log('FT-4916', { q1, s1: { origin: s1.origin, orientationDeg: s1.orientationDeg, boxCenter: s1.boxCenter }, q2, s2: { origin: s2.origin, orientationDeg: s2.orientationDeg, boxCenter: s2.boxCenter } });
  expect.soft(near(s1.origin, q1, 0.001)).toBe(true);
  expect.soft([s1.orientationDeg[0], s1.orientationDeg[1]]).toEqual([90, 0]);
  expect.soft(angleDiff(s1.orientationDeg[2]!, -90)).toBeLessThanOrEqual(3);
  expect.soft(Math.abs(s1.boxCenter[0]! - (q1[0] - 0.5))).toBeLessThanOrEqual(0.05);
  expect.soft(Math.abs(s1.boxCenter[2]! - q1[2])).toBeLessThanOrEqual(0.05);
  expect.soft(near(s2.origin, q2, 0.001)).toBe(true);
  expect.soft(s2.orientationDeg).toEqual([0, 0, 0]);
  expect.soft(near(s2.boxCenter, [q2[0], q2[1], q2[2] + 0.5] as Vec3, 0.001)).toBe(true);
});

test('FT-4917 操作パネルの案内文は、置く前は押した面の向きに合わせて水平か垂直に置くことを、置いた後は向きを「回転」のモードで変えられることを伝える', async () => {
  test.setTimeout(5 * 60_000);
  const a = await setup('FT-4917');
  await a.testId('hide-volume-add').click();
  await expect.poll(async () => (await session(a))?.placed ?? null, { timeout: 15_000 }).toBe(false);
  const before = (await op(a, 'hide-volume-guide').innerText()).trim();
  const { at } = await pickNear(a, [56, 64, 0], 'FT-4917');
  const pg = await pagePx(a, at);
  await a.page.mouse.click(pg.x, pg.y);
  await expect.poll(async () => (await session(a))?.placed ?? null, { timeout: 15_000 }).toBe(true);
  await a.page.waitForTimeout(300);
  const placed = (await op(a, 'hide-volume-guide').innerText()).trim();
  await a.shot('hide-placement-guide');
  log('FT-4917', { before, placed });
  expect.soft(before).toBe(GUIDE_BEFORE);
  expect.soft(placed).toBe(GUIDE_PLACED);
});
