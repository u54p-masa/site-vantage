// 移動のギズモに添える水平の回転(機能試験仕様 test-functional/model3d-gizmo-rotate.yml の FT-4853・FT-4854。機能設計 §13.19.5・§62.4.5)。
// 3D モデルは偽 IVION の Alpha 現場の原点に立方体を置き、スペースクリアはドールハウス棟(ID 150)で手順 HR・HA の後に鳥瞰で操作する。
import { type Locator, expect, test } from '@playwright/test';
import { RENDERER_MODEL3D_EXPRESSION, type Model3dProbe, type PickProbe } from '../src/shared/test-probe.ts';
import { FakeIvion } from './fake-ivion/server.ts';
import { cubeGlb, project, zAngleDeg, type Px } from './physics-helpers.ts';
import { type AppHandle, launchApp } from './support/app.ts';
import { chooseViewOp } from './support/crop.ts';
import { setPlacePosition } from './support/misc.ts';
import { birdView, dragRingZ, hv, log, mode, mustSession, op, pagePx, startDollhouse, stepHA, stepHR } from './support/hide-volume.ts';

let fake: FakeIvion | null = null;
let app: AppHandle | null = null;

test.afterEach(async () => {
  await app?.cleanup();
  app = null;
  await fake?.stop();
  fake = null;
});

async function probe(a: AppHandle): Promise<Model3dProbe> {
  const p = (await a.page.evaluate(RENDERER_MODEL3D_EXPRESSION)) as Model3dProbe | null;
  if (p === null) throw new Error('3D モデルの試験の口がありません');
  return p;
}

/** 点群に当たる canvas の点(px)を格子で探す。 */
async function findCloudPixel(a: AppHandle): Promise<Px> {
  const box = (await a.testId('view-canvas').boundingBox())!;
  for (let gy = 1; gy < 10; gy++) {
    for (let gx = 1; gx < 10; gx++) {
      const x = Math.round((box.width * gx) / 10);
      const y = Math.round((box.height * gy) / 10);
      const hit = (await a.page.evaluate(([px, py]) => (globalThis as unknown as { __siteVantageTestRenderer: { pickAt(x: number, y: number): unknown } }).__siteVantageTestRenderer.pickAt(px!, py!), [x, y])) as PickProbe | null;
      if (hit?.kind === 'cloud') return { x, y };
    }
  }
  throw new Error('点群に当たる位置が見つかりません');
}

async function chooseFile(a: AppHandle, open: () => Promise<void>, input: Locator, file: { name: string; buffer: Buffer }): Promise<void> {
  const chooser = a.page.waitForEvent('filechooser', { timeout: 10_000 }).catch(() => null);
  await open();
  const c = await chooser;
  const payload = { name: file.name, mimeType: 'application/octet-stream', buffer: file.buffer };
  if (c !== null) await c.setFiles(payload);
  else await input.setInputFiles(payload);
}

/** Alpha 現場の原点に辺 1 m の立方体を置き、ロックを外して移動のモードにする。 */
async function placeCube(a: AppHandle, f: FakeIvion): Promise<string> {
  await a.loginWithMandate(f, f.F1, 'inst1');
  await a.openSite('Alpha 現場');
  await a.waitSettled();
  await a.openSection('models');
  await a.testId('model3d-list').waitFor();
  const at = await findCloudPixel(a);
  const box = (await a.testId('view-canvas').boundingBox())!;
  await a.page.mouse.click(box.x + at.x, box.y + at.y, { button: 'right' });
  await a.testId('view-menu').waitFor();
  await chooseFile(a, () => a.testId('view-menu-load').click(), a.testId('view-model-file'), { name: 'cube.glb', buffer: cubeGlb(1) });
  await a.testId('place-dialog').waitFor();
  await setPlacePosition(a, { x: 0, y: 0, z: 0 });
  await expect(a.testId('place-validation')).toContainText(/成功|succeeded/);
  await a.testId('place-submit').click();
  await expect(a.testId('place-dialog')).toHaveCount(0);
  await expect.poll(async () => (await probe(a)).rows.find((r) => r.title === 'cube')?.loadState).toBe('loaded');
  const id = (await probe(a)).rows.find((r) => r.title === 'cube')!.id;
  await a.page.locator(`[data-testid="model3d-row"][data-id="${id}"]`).getByTestId('model3d-row-lock').click();
  await expect.poll(async () => (await probe(a)).rows[0]!.locked).toBe(false);
  await expect(a.testId('model3d-mode-move')).toHaveAttribute('aria-pressed', 'true');
  await chooseViewOp(a.page, 'view-orient-bird');
  await a.waitSettled();
  await a.page.waitForTimeout(500);
  return id;
}

/** 3D モデルのギズモの口の点(無ければ undefined)。 */
const gizmoPoint = async (a: AppHandle, name: string): Promise<Px | undefined> => {
  const g = (await probe(a)).gizmoHandles.find((h) => h.name === name);
  return g === undefined ? undefined : { x: g.x, y: g.y };
};

/** 中心 c の水平面の上で、掴む点 from を c のまわりに上から見て反時計回りに deg 度回した点へドラッグする(dragRingZ と同じ写し方)。 */
async function dragArcAround(a: AppHandle, c: readonly [number, number, number], from: Px, deg: number, steps = 20): Promise<void> {
  const cs = (await project(a, c))!;
  const xs = (await project(a, [c[0] + 1, c[1], c[2]]))!;
  const ys = (await project(a, [c[0], c[1] + 1, c[2]]))!;
  const ex = { x: xs.x - cs.x, y: xs.y - cs.y };
  const ey = { x: ys.x - cs.x, y: ys.y - cs.y };
  const det = ex.x * ey.y - ey.x * ex.y;
  const u = ((from.x - cs.x) * ey.y - ey.x * (from.y - cs.y)) / det;
  const v = (ex.x * (from.y - cs.y) - (from.x - cs.x) * ex.y) / det;
  const at = (phi: number): Px => {
    const r = (phi * Math.PI) / 180;
    const uu = u * Math.cos(r) - v * Math.sin(r);
    const vv = u * Math.sin(r) + v * Math.cos(r);
    return { x: cs.x + ex.x * uu + ey.x * vv, y: cs.y + ex.y * uu + ey.y * vv };
  };
  const p0 = await pagePx(a, from);
  await a.page.mouse.move(p0.x, p0.y);
  await a.page.mouse.down();
  for (let i = 1; i <= steps; i++) {
    const p = await pagePx(a, at((deg * i) / steps));
    await a.page.mouse.move(p.x, p.y);
    await a.page.waitForTimeout(30);
  }
  await a.page.mouse.up();
  await a.page.waitForTimeout(300);
}

/** 上から見た Z 軸まわりの符号つきの角(度)。 */
const signedZDeg = (q: { x: number; y: number; z: number; w: number }): number => (2 * Math.atan2(q.z * Math.sign(q.w || 1), Math.abs(q.w)) * 180) / Math.PI;

test('FT-4853 3D モデルの移動のギズモに水平の回転の円弧と「水平の回転」の入力が既定で出て、円弧のドラッグと +Z で Z 軸まわりに回り、設定を外すと今まで通りに戻る', async () => {
  test.setTimeout(5 * 60_000);
  fake = await FakeIvion.start();
  app = await launchApp({ caseId: 'FT-4853' });
  const a = app;
  await placeCube(a, fake);
  // 1. 既定(ON)の移動のモード: 口に xy と arc、移動の欄の下に「水平の回転」と +Z / −Z だけ。
  const p1 = await probe(a);
  const names1 = p1.gizmoHandles.map((h) => h.name);
  await expect(a.testId('model3d-horizontal-rotate')).toBeVisible();
  const block = a.page.locator('.horizontal-rotate-block');
  const buttons = await block.locator('.axis-btn').allTextContents();
  await a.shot('m3d-move-rotate-on');
  // 2. 円弧を反時計回りに 30° ドラッグ: 位置は変わらず Z 軸まわりに回り、移動のモードのまま。
  const arc = (await gizmoPoint(a, 'arc'))!;
  await dragArcAround(a, [0, 0, 0], arc, 30);
  const p2 = await probe(a);
  const r2 = p2.rows[0]!;
  const deg2 = signedZDeg(r2.quaternion);
  // 3. 「水平の回転」の回転量は回転の欄と同じ 15 で、+Z を 1 回押すと 15° 増える。
  const step = await a.testId('model3d-hrotate-step').inputValue();
  await a.testId('model3d-hrotate-z-plus').click();
  await expect.poll(async () => signedZDeg((await probe(a)).rows[0]!.quaternion)).toBeCloseTo(deg2 + 15, 1);
  // 4. 設定の窓で外すと、円弧と入力が消え、口は今まで通り(center・x・y・z)。
  await a.testId('model3d-settings-open').click();
  const box = a.testId('model3d-settings-gizmo-move-rotate');
  const checked = await box.isChecked();
  await box.uncheck();
  await a.page.keyboard.press('Escape');
  await expect.poll(async () => (await probe(a)).gizmoHandles.map((h) => h.name)).toEqual(['center', 'x', 'y', 'z']);
  await expect(a.testId('model3d-horizontal-rotate')).toHaveCount(0);
  await a.shot('m3d-move-rotate-off');
  log('FT-4853', { names1, buttons, step, position: r2.position, deg2, zAngle: zAngleDeg(r2.quaternion), checked, mode: p2.mode, unsaved: r2.unsaved });
  expect.soft(names1).toEqual(['center', 'x', 'y', 'z', 'xy', 'arc']);
  expect.soft(buttons.map((t) => t.trim())).toEqual(['+Z', '-Z']);
  expect.soft(r2.position.x).toBeCloseTo(0, 6);
  expect.soft(r2.position.y).toBeCloseTo(0, 6);
  expect.soft(r2.position.z).toBeCloseTo(0, 6);
  expect.soft(Math.abs(r2.quaternion.x)).toBeLessThan(1e-6);
  expect.soft(Math.abs(r2.quaternion.y)).toBeLessThan(1e-6);
  expect.soft(deg2).toBeGreaterThan(20);
  expect.soft(deg2).toBeLessThan(40);
  expect.soft(p2.mode).toBe('move');
  expect.soft(r2.unsaved).toBe(true);
  expect.soft(step).toBe('15');
  expect.soft(checked).toBe(true);
});

test('FT-4854 スペースクリアの移動のモードのギズモに円弧と「水平の回転」の入力が出て、円弧のドラッグと +Z で箱の中心を変えずに Z 軸まわりに回り、モードは移動のまま', async () => {
  test.setTimeout(5 * 60_000);
  const s = await startDollhouse('FT-4854');
  fake = s.fake;
  app = s.app;
  const a = app;
  await stepHR(a, fake);
  await stepHA(a, [56, 64, 0]);
  await birdView(a, 'FT-4854');
  await mode(a, 'move');
  // 1. 移動のモード: 口に xy と arc、移動の欄の下に「水平の回転」と +Z / −Z だけ。
  const names1 = (await hv(a)).gizmoHandles.map((h) => h.name);
  await expect(op(a, 'hide-volume-horizontal-rotate')).toBeVisible();
  const buttons = await a.page.locator('.horizontal-rotate-block .axis-btn').allTextContents();
  const s0 = await mustSession(a);
  await a.shot('hide-move-rotate');
  // 2. 円弧を反時計回りに 30° ドラッグ。
  await dragRingZ(a, 30, { handle: 'arc' });
  const s1 = await mustSession(a);
  // 3. +Z を 1 回押すと回転量 15° だけ回る。
  const step = await op(a, 'hide-volume-hrotate-step').inputValue();
  await op(a, 'hide-volume-hrotate-z-plus').click();
  await expect.poll(async () => (await mustSession(a)).orientationDeg?.[2] ?? null).toBeCloseTo((s1.orientationDeg?.[2] ?? 0) + 15, 1);
  const s2 = await mustSession(a);
  log('FT-4854', { names1, buttons, step, o0: s0.orientationDeg, o1: s1.orientationDeg, o2: s2.orientationDeg, c0: s0.boxCenter, c1: s1.boxCenter, mode: s1.mode });
  expect.soft(names1).toEqual(['center', 'x', 'y', 'z', 'xy', 'arc']);
  expect.soft(buttons.map((t) => t.trim())).toEqual(['+Z', '-Z']);
  expect.soft(s0.orientationDeg).toEqual([0, 0, 0]);
  expect.soft(s1.orientationDeg![0]).toBe(0);
  expect.soft(s1.orientationDeg![1]).toBe(0);
  expect.soft(s1.orientationDeg![2]).toBeGreaterThan(20);
  expect.soft(s1.orientationDeg![2]).toBeLessThan(40);
  for (let i = 0; i < 3; i++) expect.soft(Math.abs(s1.boxCenter![i]! - s0.boxCenter![i]!)).toBeLessThan(1e-3);
  expect.soft(s1.mode).toBe('move');
  expect.soft(step).toBe('15');
  expect.soft(Math.abs(s2.orientationDeg![2] - s1.orientationDeg![2] - 15)).toBeLessThan(0.05);
});
