// 2D フロアマップのギズモ(機能試験仕様 test-functional/map-gizmo.yml の FT-5015〜FT-5017。機能設計 §71)。
// 偽 IVION の地図棟(カラーの地図とパノラマのある棟)で、3D モデルは (56, 64, 0) に辺 1 m の立方体を置き、スペースクリアは手順 HA で矩形を置いて、地図の口 F の drawn.gizmos の px で操作する。
// 地図の回転は 0(サイトの +x が右、+y が上)なので、サイト座標の差は px の差 × 1 px の m(y は符号を反す)。
import { type Locator, expect, test } from '@playwright/test';
import { RENDERER_MODEL3D_EXPRESSION, type FloorMapProbe, type Model3dProbe, type PickProbe } from '../src/shared/test-probe.ts';
import { MAP_SITE_ID, MAP_SITE_NAME, mapSiteModel, panoMapSite } from './fake-ivion/pano-map-site.ts';
import { FakeIvion } from './fake-ivion/server.ts';
import { cubeGlb } from './physics-helpers.ts';
import { AppHandle } from './support/app.ts';
import { JA_ENV } from './support/ft.ts';
import { R, afterOpen, log, mode, mustSession, stepHA } from './support/hide-volume.ts';
import { setPlacePosition } from './support/misc.ts';

type Gizmo = NonNullable<FloorMapProbe['drawn']>['gizmos'][number];
type Px = { x: number; y: number };

let fake: FakeIvion | null = null;
let app: AppHandle | null = null;

test.afterEach(async () => {
  await app?.cleanup();
  app = null;
  await fake?.stop();
  fake = null;
});

/** 地図棟を開き、地図が描けるまで待つ。 */
async function openMapSite(caseId: string): Promise<AppHandle> {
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
    return m != null && m.open && (m.drawn?.maps ?? 0) + (m.drawn?.tiles ?? 0) >= 1;
  }).toBe(true);
  return a;
}

const mapProbe = (a: AppHandle): Promise<FloorMapProbe | null> => a.page.evaluate(`${R}.floorMap()`) as Promise<FloorMapProbe | null>;
async function gizmos(a: AppHandle): Promise<readonly Gizmo[]> {
  return (await mapProbe(a))?.drawn?.gizmos ?? [];
}
async function mustGizmo(a: AppHandle, target: 'model3d' | 'hide'): Promise<Gizmo> {
  await expect.poll(async () => (await gizmos(a)).some((g) => g.target === target)).toBe(true);
  return (await gizmos(a)).find((g) => g.target === target)!;
}
const partOf = (g: Gizmo, part: 'x' | 'y' | 'rz'): Px => {
  const p = g.parts.find((q) => q.part === part)!;
  return { x: p.x, y: p.y };
};
async function mpp(a: AppHandle): Promise<number> {
  const d = (await mapProbe(a))!.drawn!;
  return d.view!.height / d.size[1];
}
async function canvasBox(a: AppHandle): Promise<{ x: number; y: number }> {
  const r = (await a.testId('floor-map-canvas').boundingBox())!;
  return { x: r.x, y: r.y };
}
/** 地図の canvas の px の点の列をたどってドラッグする(beforeUp は離す前に呼ぶ)。 */
async function mapPath(a: AppHandle, pts: readonly Px[], o: { beforeUp?: () => Promise<void> } = {}): Promise<void> {
  const b = await canvasBox(a);
  await a.page.mouse.move(b.x + pts[0]!.x, b.y + pts[0]!.y);
  await a.page.mouse.down();
  for (const p of pts.slice(1)) {
    await a.page.mouse.move(b.x + p.x, b.y + p.y);
    await a.page.waitForTimeout(20);
  }
  await a.page.waitForTimeout(200);
  if (o.beforeUp !== undefined) await o.beforeUp();
  await a.page.mouse.up();
  await a.page.waitForTimeout(300);
}
const line = (from: Px, to: Px, steps = 10): Px[] => Array.from({ length: steps + 1 }, (_, i) => ({ x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps }));
/** 原点 o のまわりの半径 r の円弧(サイトで反時計回りの角 deg0 → deg1。画面は y が下向きなので sin の符号を反す)。 */
const arcPath = (o: readonly [number, number], r: number, deg0: number, deg1: number, steps = 20): Px[] =>
  Array.from({ length: steps + 1 }, (_, i) => {
    const t = ((deg0 + ((deg1 - deg0) * i) / steps) * Math.PI) / 180;
    return { x: o[0] + r * Math.cos(t), y: o[1] - r * Math.sin(t) };
  });
const near = (a: number, b: number, tol: number): boolean => Math.abs(a - b) <= tol;
/** 上から見た Z 軸まわりの符号つきの角(度)。 */
const signedZDeg = (q: { x: number; y: number; z: number; w: number }): number => (2 * Math.atan2(q.z * Math.sign(q.w || 1), Math.abs(q.w)) * 180) / Math.PI;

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

/** 手順 MG3(準備): 地図棟の (56, 64, 0) に辺 1 m の立方体を置き、ロックを外して移動のモードにする。 */
async function placeCube(a: AppHandle): Promise<string> {
  await a.openSection('models');
  await a.testId('model3d-list').waitFor();
  await a.testId('view-fit').click();
  await a.waitSettled();
  const at = await findCloudPixel(a);
  const box = (await a.testId('view-canvas').boundingBox())!;
  await a.page.mouse.click(box.x + at.x, box.y + at.y, { button: 'right' });
  await a.testId('view-menu').waitFor();
  await chooseFile(a, () => a.testId('view-menu-load').click(), a.testId('view-model-file'), { name: 'cube.glb', buffer: cubeGlb(1) });
  await a.testId('place-dialog').waitFor();
  await setPlacePosition(a, { x: 56, y: 64, z: 0 });
  await expect(a.testId('place-validation')).toContainText(/成功|succeeded/);
  await a.testId('place-submit').click();
  await expect(a.testId('place-dialog')).toHaveCount(0);
  await expect.poll(async () => (await probe(a)).rows.find((r) => r.title === 'cube')?.loadState).toBe('loaded');
  const id = (await probe(a)).rows.find((r) => r.title === 'cube')!.id;
  await a.page.locator(`[data-testid="model3d-row"][data-id="${id}"]`).getByTestId('model3d-row-lock').click();
  await expect.poll(async () => (await probe(a)).rows[0]!.locked).toBe(false);
  await expect(a.testId('model3d-mode-move')).toHaveAttribute('aria-pressed', 'true');
  return id;
}

/** 3D モデルの操作のモードを選ぶ(ショートカットが畳まれていれば広げる)。 */
async function modelMode(a: AppHandle, m: 'move' | 'rotate' | 'scale'): Promise<void> {
  const b = a.testId(`model3d-mode-${m}`);
  if ((await b.count()) === 0 || !(await b.isVisible())) await a.testId('model3d-mode-expand').click();
  await b.click();
  await expect.poll(async () => (await probe(a)).mode).toBe(m);
  await a.page.waitForTimeout(300);
}

test('FT-5015 移動のモードの 3D モデルは地図に X・Y の矢印と第一象限の円弧のギズモが出て、矢印でその軸の向きだけ、円弧で位置を変えずに Z 軸まわりに動き、Esc でドラッグ前に戻る', async () => {
  test.setTimeout(8 * 60_000);
  const a = await openMapSite('FT-5015');
  const id = await placeCube(a);
  const g0 = await mustGizmo(a, 'model3d');
  const k = await mpp(a);
  const d0 = (await mapProbe(a))!.drawn!;
  // 原点の px の期待(地図の回転 0): 画面の中心 + (サイトの差 ÷ k)、y は反す。
  const ex = d0.size[0] / 2 + (56 - d0.view!.cx) / k;
  const ey = d0.size[1] / 2 - (64 - d0.view!.cy) / k;
  await a.testId('floor-map').screenshot({ path: `${a.shotDir}/map-gizmo-model.png` });
  const p0 = (await probe(a)).rows[0]!;
  // 1. X の矢印を右へ 60 px、下へ 20 px(軸に沿わない成分は効かない)
  const x0 = partOf(g0, 'x');
  await mapPath(a, line(x0, { x: x0.x + 60, y: x0.y + 20 }), {
    beforeUp: async () => {
      expect.soft((await gizmos(a)).find((g) => g.target === 'model3d')?.drag).toBe('x');
    },
  });
  const p1 = (await probe(a)).rows[0]!;
  // 2. Y の矢印を上へ 40 px
  const g1 = await mustGizmo(a, 'model3d');
  const y1 = partOf(g1, 'y');
  await mapPath(a, line(y1, { x: y1.x, y: y1.y - 40 }));
  const p2 = (await probe(a)).rows[0]!;
  // 3. 円弧を真ん中(45°)から 75° へ(サイトで反時計回り 30°)
  const g2 = await mustGizmo(a, 'model3d');
  const rz = partOf(g2, 'rz');
  const r = Math.hypot(rz.x - g2.origin[0], rz.y - g2.origin[1]);
  await mapPath(a, arcPath(g2.origin, r, 45, 75));
  const p3 = (await probe(a)).rows[0]!;
  // 4. X の矢印のドラッグの途中で Esc
  const g3 = await mustGizmo(a, 'model3d');
  const x3 = partOf(g3, 'x');
  let mid4: unknown = null;
  await mapPath(a, line(x3, { x: x3.x + 50, y: x3.y }), {
    beforeUp: async () => {
      mid4 = (await probe(a)).rows[0]!.position;
      await a.page.keyboard.press('Escape');
      await a.page.waitForTimeout(200);
    },
  });
  const p4 = (await probe(a)).rows[0]!;
  log('FT-5015', { id, g0, k, ex, ey, p0: p0.position, p1: p1.position, p2: p2.position, p3: { position: p3.position, deg: signedZDeg(p3.quaternion) }, mid4, p4: p4.position });
  expect.soft(g0.id).toBe(id);
  expect.soft(g0.parts.map((p) => p.part)).toEqual(['x', 'y', 'rz']);
  expect.soft(near(g0.origin[0], ex, 1) && near(g0.origin[1], ey, 1)).toBe(true);
  // 矢印は右(X)と上(Y)、円弧の真ん中は右上(第一象限)
  expect.soft(partOf(g0, 'x').x - g0.origin[0]).toBeGreaterThan(20);
  expect.soft(Math.abs(partOf(g0, 'x').y - g0.origin[1])).toBeLessThan(1);
  expect.soft(g0.origin[1] - partOf(g0, 'y').y).toBeGreaterThan(20);
  expect.soft(partOf(g0, 'rz').x > g0.origin[0] && partOf(g0, 'rz').y < g0.origin[1]).toBe(true);
  expect.soft(near(p1.position.x - p0.position.x, 60 * k, 2 * k)).toBe(true);
  expect.soft(near(p1.position.y, p0.position.y, 1e-6)).toBe(true);
  expect.soft(near(p1.position.z, p0.position.z, 1e-6)).toBe(true);
  expect.soft(p1.unsaved).toBe(true);
  expect.soft(near(p2.position.y - p1.position.y, 40 * k, 2 * k)).toBe(true);
  expect.soft(near(p2.position.x, p1.position.x, 1e-6)).toBe(true);
  expect.soft(near(signedZDeg(p3.quaternion), 30, 2)).toBe(true);
  expect.soft(near(p3.position.x, p2.position.x, 1e-6) && near(p3.position.y, p2.position.y, 1e-6)).toBe(true);
  expect.soft(JSON.stringify(mid4)).not.toBe(JSON.stringify(p3.position));
  expect.soft(JSON.stringify(p4.position)).toBe(JSON.stringify(p3.position));
});

test('FT-5016 3D モデルの地図のギズモは回転のモードでは円弧だけ、スケールのモードと設定を外した移動のモードの円弧は出ない', async () => {
  test.setTimeout(8 * 60_000);
  const a = await openMapSite('FT-5016');
  await placeCube(a);
  await mustGizmo(a, 'model3d');
  await modelMode(a, 'rotate');
  const rot = await mustGizmo(a, 'model3d');
  const p0 = (await probe(a)).rows[0]!;
  const rz = partOf(rot, 'rz');
  const r = Math.hypot(rz.x - rot.origin[0], rz.y - rot.origin[1]);
  // 円弧を 45° から 15° へ(サイトで時計回り 30°)
  await mapPath(a, arcPath(rot.origin, r, 45, 15));
  const p1 = (await probe(a)).rows[0]!;
  await modelMode(a, 'scale');
  await expect.poll(async () => (await gizmos(a)).filter((g) => g.target === 'model3d').length).toBe(0);
  const scale = await gizmos(a);
  await modelMode(a, 'move');
  await a.testId('model3d-settings-open').click();
  await a.testId('model3d-settings-gizmo-move-rotate').uncheck();
  await a.page.keyboard.press('Escape');
  await expect.poll(async () => (await mustGizmo(a, 'model3d')).parts.map((p) => p.part)).toEqual(['x', 'y']);
  const off = await mustGizmo(a, 'model3d');
  log('FT-5016', { rot, p0: p0.quaternion, p1: { position: p1.position, deg: signedZDeg(p1.quaternion) }, scale, off });
  expect.soft(rot.parts.map((p) => p.part)).toEqual(['rz']);
  expect.soft(near(signedZDeg(p1.quaternion), -30, 2)).toBe(true);
  expect.soft(near(p1.position.x, p0.position.x, 1e-6) && near(p1.position.y, p0.position.y, 1e-6) && near(p1.position.z, p0.position.z, 1e-6)).toBe(true);
  expect.soft(scale.filter((g) => g.target === 'model3d')).toHaveLength(0);
  expect.soft(off.parts.map((p) => p.part)).toEqual(['x', 'y']);
});

test('FT-5017 移動・回転のモードのスペースクリアは地図にギズモが出て、矢印で水平に動き、円弧で箱の中心を変えずに回り、ギズモの外のドラッグは地図のパンのまま', async () => {
  test.setTimeout(8 * 60_000);
  const a = await openMapSite('FT-5017');
  await afterOpen(a);
  await stepHA(a, [56, 64, 0]);
  await expect.poll(async () => (await gizmos(a)).length).toBe(0);
  const shapeMode = await gizmos(a);
  await mode(a, 'move');
  const g0 = await mustGizmo(a, 'hide');
  const k = await mpp(a);
  await a.testId('floor-map').screenshot({ path: `${a.shotDir}/map-gizmo-hide.png` });
  const s0 = await mustSession(a);
  // 1. X の矢印を右へ 40 px
  const x0 = partOf(g0, 'x');
  await mapPath(a, line(x0, { x: x0.x + 40, y: x0.y }), {
    beforeUp: async () => {
      expect.soft((await mapProbe(a))?.drawn?.hide?.drag).toBe('gizmo');
    },
  });
  const s1 = await mustSession(a);
  // 2. ギズモの外(原点の左下 35 px)を右へ 40 px: 地図が動き、形は変わらない
  const g1 = await mustGizmo(a, 'hide');
  const view1 = (await mapProbe(a))!.drawn!.view;
  const outside = { x: g1.origin[0] - 25, y: g1.origin[1] + 25 };
  await mapPath(a, line(outside, { x: outside.x + 40, y: outside.y }));
  const s2 = await mustSession(a);
  const view2 = (await mapProbe(a))!.drawn!.view;
  // 3. 回転のモード: 円弧だけで、45° から 75° へ(反時計回り 30°)
  await mode(a, 'rotate');
  const g3 = await mustGizmo(a, 'hide');
  const rz = partOf(g3, 'rz');
  const r = Math.hypot(rz.x - g3.origin[0], rz.y - g3.origin[1]);
  await mapPath(a, arcPath(g3.origin, r, 45, 75));
  const s3 = await mustSession(a);
  log('FT-5017', { shapeMode, g0, k, s0: s0.origin, s1: s1.origin, s2: s2.origin, view1, view2, g3, s3: { o: s3.orientationDeg, c: s3.boxCenter }, c2: s2.boxCenter });
  expect.soft(shapeMode).toHaveLength(0);
  expect.soft(g0.parts.map((p) => p.part)).toEqual(['x', 'y', 'rz']);
  expect.soft(near(s1.origin![0]! - s0.origin![0]!, 40 * k, 2 * k)).toBe(true);
  expect.soft(near(s1.origin![1]!, s0.origin![1]!, 0.002)).toBe(true);
  expect.soft(s1.origin![2]).toBe(s0.origin![2]);
  expect.soft(JSON.stringify(s2.origin)).toBe(JSON.stringify(s1.origin));
  expect.soft(view2!.cx).not.toBe(view1!.cx);
  expect.soft(g3.parts.map((p) => p.part)).toEqual(['rz']);
  expect.soft(near(s3.orientationDeg![2]!, 30, 2)).toBe(true);
  expect.soft([s3.orientationDeg![0], s3.orientationDeg![1]]).toEqual([0, 0]);
  for (let i = 0; i < 3; i++) expect.soft(Math.abs(s3.boxCenter![i]! - s2.boxCenter![i]!)).toBeLessThan(2e-3);
  expect.soft(s3.mode).toBe('rotate');
});
