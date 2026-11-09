// スペースクリアを 3D 表示で置いて整える操作(機能試験仕様 test-functional/hide-volume-2.yml の FT-4410〜FT-4428。共通の手順は §2.20)。
// 偽 IVION のドールハウス棟(ID 150。部屋 x 50〜62・y 60〜68・z 0〜3)で、手順 HR の後に置く・整える・保存する。
import { expect, test } from '@playwright/test';
import type { FakeIvion } from './fake-ivion/server.ts';
import { drag, pickAt, project, type Vec3 } from './physics-helpers.ts';
import type { AppHandle } from './support/app.ts';
import { waitStill } from './support/ft.ts';
import {
  CORNER, HEIGHT, ariaDisabled, birdView, centerOf, ctrlClick, dollhouseVolumes, dragRingZ, handlesOf, hfColors, hv, isQRect, judgeHW, log, mode, mustSession, nearXY, op, pagePx, pickNear,
  pressed, pressN, qRect, rectOf, reopen, rowPart, rowVertexCount, session, setRowToggle, setStep, signedArea, startDollhouse, stepHA, stepHD, stepHM, stepHR, tap, tooltip, topView, viewOf,
} from './support/hide-volume.ts';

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

const MODES = ['move', 'rotate', 'relocate', 'shape', 'attributes'] as const;
const NOT_PLACED = '形を置くと選べます';
const CYAN = 0x00e5ff;
const MAGENTA = 0xff00ff;
const xyOf = (pts: readonly (readonly number[])[], n = 4): [number, number][] => pts.slice(0, n).map((p) => [p[0]!, p[1]!]);
const rotAbout = (v: readonly (readonly number[])[], c: readonly number[], deg: number): [number, number][] => {
  const r = (deg * Math.PI) / 180;
  return v.map((p) => [c[0]! + (p[0]! - c[0]!) * Math.cos(r) - (p[1]! - c[1]!) * Math.sin(r), c[1]! + (p[0]! - c[0]!) * Math.sin(r) + (p[1]! - c[1]!) * Math.cos(r)]);
};
const menuOrder = async (a: AppHandle): Promise<string[]> => a.page.locator('[data-testid="view-menu"] [data-testid^="view-menu-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid') ?? ''));
const rightClick = async (a: AppHandle, p: Vec3): Promise<void> => {
  const at = (await project(a, p))!;
  const pg = await pagePx(a, at);
  await a.page.mouse.click(pg.x, pg.y, { button: 'right' });
  await a.page.waitForTimeout(500);
};
const closeMenu = async (a: AppHandle): Promise<void> => {
  await a.page.keyboard.press('Escape');
  await a.page.waitForTimeout(300);
};
/** 埋め込みが区画の一覧(行が無ければ空の文)の下にあるか。 */
async function embedBelowList(a: AppHandle): Promise<boolean> {
  const sec = a.testId('right-section-hideVolume');
  const embed = sec.getByTestId('hide-volume-embed');
  if ((await embed.count()) !== 1) return false;
  const list = (await sec.getByTestId('hide-volume-list').count()) > 0 ? sec.getByTestId('hide-volume-list') : sec.getByTestId('hide-volume-empty');
  const lb = await list.boundingBox();
  const eb = await embed.boundingBox();
  return lb !== null && eb !== null && eb.y >= lb.y + lb.height - 1;
}

test('FT-4410 点群の右クリックの「スペースクリアを追加」で、押した点を中心に 2 m × 2 m・高さ 1 m の矩形が置かれ、形状編集のモードの操作パネルが出る', async () => {
  test.setTimeout(5 * 60_000);
  const a = await setup('FT-4410');
  // 1. 四隅から 40 px 内側の点のうち当たらない px を右クリック。
  const box = (await a.testId('view-canvas').boundingBox())!;
  let empty: { x: number; y: number } | null = null;
  for (const c of [{ x: 40, y: 40 }, { x: box.width - 40, y: 40 }, { x: 40, y: box.height - 40 }, { x: box.width - 40, y: box.height - 40 }]) if ((await pickAt(a, c)) === null) { empty = c; break; }
  expect(empty, '当たらない隅').not.toBeNull();
  await a.page.mouse.click(box.x + empty!.x, box.y + empty!.y, { button: 'right' });
  await a.page.waitForTimeout(500);
  const item1 = await a.testId('view-menu-hide-volume').count();
  await closeMenu(a);
  // 2. (56, 64, 0) を右クリックして並びを読み、手順 HA の残り。
  const { at, q } = await pickNear(a, [56, 64, 0], 'FT-4410');
  const pg = await pagePx(a, at);
  await a.page.mouse.click(pg.x, pg.y, { button: 'right' });
  await a.testId('view-menu').waitFor();
  const order = await menuOrder(a);
  await a.testId('view-menu-hide-volume').click();
  await expect.poll(async () => (await session(a))?.placed ?? null, { timeout: 15_000 }).toBe(true);
  await a.page.waitForTimeout(300);
  const p2 = await hv(a);
  const title = await op(a, 'hide-volume-ops-title').innerText();
  const shapePressed = await op(a, 'hide-volume-mode-shape').getAttribute('aria-pressed');
  const below = await embedBelowList(a);
  await a.shot('placed');
  // 3. 置いた後の右クリック。
  await rightClick(a, [58, 65, 0]);
  const item3 = await a.testId('view-menu-hide-volume').count();
  await closeMenu(a);
  const s3 = await mustSession(a);
  log('FT-4410', { renderer: await a.webglRenderer(), empty, item1, order, q, session: p2.session, title, shapePressed, panel: p2.panel, below, preview: p2.preview, item3, v3: s3.vertices });
  expect.soft(item1).toBe(0);
  const iRect = order.indexOf('view-menu-draw-rect');
  expect.soft(iRect >= 0 && order[iRect + 1] === 'view-menu-hide-volume', JSON.stringify(order)).toBe(true);
  expect.soft(p2.session).toMatchObject({ kind: 'create', placed: true, mode: 'shape', name: 'スペースクリア 1' });
  expect.soft(isQRect(p2.session, q)).toBe(true);
  expect.soft(title.trim()).toBe('スペースクリアを追加');
  expect.soft(shapePressed).toBe('true');
  expect.soft(p2.panel.shown).toBe('embed');
  expect.soft(below).toBe(true);
  expect.soft(nearXY(xyOf(p2.preview?.points ?? []), qRect(q), 0.01)).toBe(true);
  expect.soft(item3).toBe(0);
  expect.soft(nearXY(s3.vertices, p2.session!.vertices, 1e-6)).toBe(true);
});

test('FT-4411 区画の「追加」の後に点群をクリックするとその点を中心に矩形が置かれ、置く前の左ドラッグは視点を動かし、置いた後のクリックでは矩形が動かない', async () => {
  test.setTimeout(5 * 60_000);
  const a = await setup('FT-4411');
  await a.testId('hide-volume-add').click();
  await expect.poll(async () => (await session(a))?.placed ?? null, { timeout: 15_000 }).toBe(false);
  const s1 = await mustSession(a);
  const guide = (await op(a, 'hide-volume-guide').innerText()).trim();
  const modes: { m: string; disabled: boolean; tip: string }[] = [];
  for (const m of MODES) modes.push({ m, disabled: await ariaDisabled(op(a, `hide-volume-mode-${m}`)), tip: await tooltip(op(a, `hide-volume-mode-${m}`)) });
  const addDisabled = await ariaDisabled(a.testId('hide-volume-add'));
  // 2. 中央から左ドラッグ 200 px。
  const v0 = await viewOf(a);
  const box = (await a.testId('view-canvas').boundingBox())!;
  await a.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await a.page.mouse.down();
  for (let i = 1; i <= 10; i++) await a.page.mouse.move(box.x + box.width / 2 + 20 * i, box.y + box.height / 2);
  await a.page.mouse.up();
  await a.waitSettled();
  const v2 = await viewOf(a);
  const s2 = await mustSession(a);
  await topView(a, 'FT-4411 手順 2');
  // 3. (55, 64, 0) を左クリック。
  const { at, q } = await pickNear(a, [55, 64, 0], 'FT-4411');
  const pg = await pagePx(a, at);
  await a.page.mouse.click(pg.x, pg.y);
  await expect.poll(async () => (await session(a))?.placed ?? null, { timeout: 15_000 }).toBe(true);
  await a.page.waitForTimeout(300);
  const p3 = await hv(a);
  // 4. (58, 65, 0) を左クリック。
  const at4 = (await project(a, [58, 65, 0]))!;
  const pg4 = await pagePx(a, at4);
  await a.page.mouse.click(pg4.x, pg4.y);
  await a.page.waitForTimeout(500);
  const s4 = await mustSession(a);
  log('FT-4411', { s1, guide, modes, addDisabled, v0, v2, s2placed: s2.placed, q, s3: p3.session, preview: p3.preview, v4: s4.vertices });
  expect.soft(s1).toMatchObject({ kind: 'create', placed: false, shortcutsEnabled: false });
  expect.soft(guide.length).toBeGreaterThan(0);
  for (const m of modes) {
    expect.soft(m.disabled, m.m).toBe(true);
    expect.soft(m.tip, m.m).toBe(NOT_PLACED);
  }
  expect.soft(addDisabled).toBe(true);
  expect.soft(JSON.stringify(v2) !== JSON.stringify(v0)).toBe(true);
  expect.soft(s2.placed).toBe(false);
  expect.soft(p3.session?.placed).toBe(true);
  expect.soft(isQRect(p3.session, q)).toBe(true);
  expect.soft(nearXY(xyOf(p3.preview?.points ?? []), qRect(q), 0.01)).toBe(true);
  expect.soft(nearXY(s4.vertices, p3.session!.vertices, 0.001)).toBe(true);
});

test('FT-4412 矩形の角のドラッグで対角を固定して大きさが変わり、0.05 m で止まり、Esc で戻り、形状編集ではギズモが出ず点群のクリックで形が変わらない', async () => {
  test.setTimeout(5 * 60_000);
  const a = await setup('FT-4412');
  const q = await stepHA(a, [56, 64, 0]);
  const p1 = await hv(a);
  const corners = p1.handles.filter((h) => h.kind === 'corner').length;
  await tap(a, (await project(a, [58, 66, 0]))!);
  const v1 = (await mustSession(a)).vertices;
  await stepHD(a, CORNER.pp, [q[0] + 2, q[1] + 1.5, q[2]]);
  const v2 = (await mustSession(a)).vertices;
  await stepHD(a, CORNER.pp, [q[0] - 3, q[1] - 3, q[2]]);
  const v3 = (await mustSession(a)).vertices;
  await stepHD(a, CORNER.mm, [q[0] - 2, q[1] - 2, q[2]], { beforeUp: () => a.page.keyboard.press('Escape') });
  const s4 = await mustSession(a);
  log('FT-4412', { q, corners, gizmo: p1.gizmoHandles, v1, v2, v3, v4: s4.vertices, mode: s4.mode });
  expect.soft(corners).toBe(4);
  expect.soft(p1.gizmoHandles).toHaveLength(0);
  expect.soft(nearXY(v1, qRect(q), 0.01)).toBe(true);
  expect.soft(nearXY([v2[0]!], [[q[0] - 1, q[1] - 1]], 0.01)).toBe(true);
  expect.soft(nearXY([v2[2]!], [[q[0] + 2, q[1] + 1.5]], 0.05)).toBe(true);
  expect.soft(Math.abs(v2[0]![1] - v2[1]![1]) < 1e-3 && Math.abs(v2[1]![0] - v2[2]![0]) < 1e-3).toBe(true);
  expect.soft(nearXY([v3[0]!], [v2[0]!], 0.001)).toBe(true);
  const r3 = rectOf(v3);
  expect.soft(Math.abs(r3.w - 0.05)).toBeLessThanOrEqual(0.001);
  expect.soft(Math.abs(r3.d - 0.05)).toBeLessThanOrEqual(0.001);
  expect.soft(nearXY(s4.vertices, v3, 1e-6)).toBe(true);
  expect.soft(s4.mode).toBe('shape');
});

test('FT-4413 「領域をポリゴンにする」で矩形の 4 隅を頂点にした多角形に変わり、向き・大きさ・位置・高さ・名前を引き継ぎ、矩形には戻せない', async () => {
  test.setTimeout(5 * 60_000);
  const a = await setup('FT-4413');
  const q = await stepHA(a, [56, 64, 0]);
  await mode(a, 'rotate');
  await pressN(a, 'hide-volume-rotate-z-plus', 2);
  const s1 = await mustSession(a);
  const V1 = s1.vertices;
  await mode(a, 'shape');
  const tip = await tooltip(op(a, 'hide-volume-convert-polygon'));
  await op(a, 'hide-volume-convert-polygon').click();
  await a.page.waitForTimeout(300);
  const dialogs = await a.testId('dialog').count();
  const p2 = await hv(a);
  const counts = (k: string): number => p2.handles.filter((h) => h.kind === k).length;
  const per: { m: string; convert: number; site: number; object: number; space: string }[] = [];
  let moveDelta: number[] = [];
  for (const m of ['move', 'rotate', 'relocate', 'attributes', 'shape'] as const) {
    await mode(a, m);
    per.push({ m, convert: await op(a, 'hide-volume-convert-polygon').count(), site: await op(a, 'hide-volume-space-site').count(), object: await op(a, 'hide-volume-space-object').count(), space: (await mustSession(a)).space });
    if (m === 'move') {
      // 口 HS の space は保った値(詳細設計 hide-volume-session.md「多角形の移動・回転は space によらずサイト座標で当てる(値は保つ)」)なので、サイト座標で動くかを ±X の欄で見る(30° 回した形で +X が (+0.01, 0))。
      const c0 = await centerOf(a);
      await op(a, 'hide-volume-move-x-plus').click();
      await a.page.waitForTimeout(300);
      const c1 = await centerOf(a);
      moveDelta = [c1[0] - c0[0], c1[1] - c0[1]];
      await op(a, 'hide-volume-move-x-minus').click();
      await a.page.waitForTimeout(300);
    }
  }
  log('FT-4413', { q, V1, tip, dialogs, s2: p2.session, handles: p2.handles.map((h) => h.kind), per, moveDelta });
  expect.soft(nearXY(V1, rotAbout(qRect(q), [q[0], q[1]], 30), 0.01)).toBe(true);
  expect.soft(tip).toBe('矩形には戻せません');
  expect.soft(dialogs).toBe(0);
  expect.soft(p2.session?.shape).toBe('polygon');
  expect.soft(nearXY(p2.session?.vertices ?? [], V1, 0.001)).toBe(true);
  expect.soft(signedArea(p2.session?.vertices ?? [])).toBeGreaterThan(0);
  expect.soft(p2.session).toMatchObject({ bottom: s1.bottom, top: s1.top, name: s1.name, mode: 'shape' });
  expect.soft([counts('vertex'), counts('mid'), counts('height'), counts('corner')]).toEqual([4, 4, 1, 0]);
  for (const r of per) {
    expect.soft(r.convert, r.m).toBe(0);
    expect.soft(r.site + r.object, r.m).toBe(0);
  }
  expect.soft(Math.abs(moveDelta[0]! - 0.01) + Math.abs(moveDelta[1]!)).toBeLessThanOrEqual(0.001);
});

test('FT-4414 多角形の頂点を押すと選ばれてドラッグで動き、辺の中点のドラッグで頂点が足され(押して離すだけでは足されない)、その形のまま保存できる', async () => {
  test.setTimeout(5 * 60_000);
  const a = await setup('FT-4414');
  const q = await stepHA(a, [56, 64, 0]);
  await op(a, 'hide-volume-convert-polygon').click();
  await expect.poll(async () => (await session(a))?.shape).toBe('polygon');
  await expect.poll(async () => (await handlesOf(a, 'vertex')).length).toBeGreaterThan(0);
  const v0 = (await mustSession(a)).vertices;
  // 1.
  await tap(a, { x: (await handlesOf(a, 'vertex'))[0]!.x, y: (await handlesOf(a, 'vertex'))[0]!.y });
  const sel1 = (await mustSession(a)).selected;
  const h1 = (await handlesOf(a, 'vertex')).find((h) => h.index === 0)?.selected;
  // 2.
  await stepHD(a, { kind: 'vertex', index: 2 }, [q[0] + 1.5, q[1] + 1.5, q[2]]);
  const s2 = await mustSession(a);
  // 3.
  const mid0 = (await handlesOf(a, 'mid')).find((h) => h.index === 0)!;
  await tap(a, { x: mid0.x, y: mid0.y });
  const n3 = (await mustSession(a)).vertices.length;
  // 4.
  let nDuring = -1;
  await stepHD(a, { kind: 'mid', index: 0 }, [q[0], q[1] - 1.5, q[2]], { beforeUp: async () => { nDuring = (await mustSession(a)).vertices.length; } });
  const p4 = await hv(a);
  const s4 = p4.session!;
  // 5.
  await op(a, 'hide-volume-save').click();
  await expect.poll(async () => await session(a)).toBeNull();
  const rowN = await rowVertexCount(a.testId('hide-volume-row').first());
  const saved = dollhouseVolumes(a)?.[0];
  log('FT-4414', { q, v0, sel1, h1, s2: { v: s2.vertices, sel: s2.selected }, n3, nDuring, s4: { v: s4.vertices, sel: s4.selected }, preview: p4.preview?.points, rowN, saved });
  expect.soft(sel1).toBe(0);
  expect.soft(h1).toBe(true);
  expect.soft(nearXY([s2.vertices[2]!], [[q[0] + 1.5, q[1] + 1.5]], 0.05)).toBe(true);
  expect.soft(nearXY([s2.vertices[0]!, s2.vertices[1]!, s2.vertices[3]!], [v0[0]!, v0[1]!, v0[3]!], 1e-6)).toBe(true);
  expect.soft(s2.selected).toBe(2);
  expect.soft(n3).toBe(4);
  expect.soft(nDuring).toBe(5);
  expect.soft(s4.vertices).toHaveLength(5);
  expect.soft(nearXY([s4.vertices[1]!], [[q[0], q[1] - 1.5]], 0.05)).toBe(true);
  expect.soft(s4.selected).toBe(1);
  expect.soft(nearXY(xyOf(p4.preview?.points ?? [], 5), s4.vertices, 1e-6)).toBe(true);
  expect.soft(rowN).toBe(5);
  expect.soft(saved?.shape).toBe('polygon');
  expect.soft(nearXY(saved?.vertices ?? [], s4.vertices, 0.001)).toBe(true);
});

test('FT-4415 選んだ頂点を Delete と「選んだ点を削除」で消すと前の頂点が選ばれ、頂点を選んでいないときと 3 個のときは押せない', async () => {
  test.setTimeout(5 * 60_000);
  const a = await setup('FT-4415');
  const q = await stepHA(a, [56, 64, 0]);
  await op(a, 'hide-volume-convert-polygon').click();
  await expect.poll(async () => (await session(a))?.shape).toBe('polygon');
  await expect.poll(async () => (await handlesOf(a, 'vertex')).length).toBeGreaterThan(0);
  const sel0 = (await mustSession(a)).selected;
  const dis1 = await ariaDisabled(op(a, 'hide-volume-delete-point'));
  const tip1 = await tooltip(op(a, 'hide-volume-delete-point'));
  await stepHD(a, { kind: 'mid', index: 0 }, [q[0], q[1] - 1.5, q[2]]);
  const s2 = await mustSession(a);
  const V2 = s2.vertices;
  await a.page.keyboard.press('Delete');
  await a.page.waitForTimeout(300);
  const s2d = await mustSession(a);
  await op(a, 'hide-volume-delete-point').click();
  await a.page.waitForTimeout(300);
  const s3 = await mustSession(a);
  const dis3 = await ariaDisabled(op(a, 'hide-volume-delete-point'));
  const tip3 = await tooltip(op(a, 'hide-volume-delete-point'));
  await a.page.keyboard.press('Backspace');
  await a.page.waitForTimeout(300);
  const n4 = (await mustSession(a)).vertices.length;
  await op(a, 'hide-volume-save').click();
  await expect.poll(async () => await session(a)).toBeNull();
  const saved = dollhouseVolumes(a)?.[0];
  log('FT-4415', { q, sel0, dis1, tip1, V2, sel2: s2.selected, s2d: { v: s2d.vertices, sel: s2d.selected }, s3: { v: s3.vertices, sel: s3.selected }, dis3, tip3, n4, saved });
  expect.soft(sel0).toBeNull();
  expect.soft(dis1).toBe(true);
  expect.soft(tip1).toBe('点を選んでください');
  expect.soft(V2).toHaveLength(5);
  expect.soft(s2.selected).toBe(1);
  expect.soft(nearXY(s2d.vertices, V2.filter((_, i) => i !== 1), 1e-6)).toBe(true);
  expect.soft(s2d.selected).toBe(0);
  expect.soft(nearXY(s3.vertices, [V2[2]!, V2[3]!, V2[4]!], 1e-6)).toBe(true);
  expect.soft(s3.selected).toBe(0);
  expect.soft(dis3).toBe(true);
  expect.soft(tip3).toBe('頂点は 3 個より少なくできません');
  expect.soft(n4).toBe(3);
  expect.soft(nearXY(saved?.vertices ?? [], s3.vertices, 0.001)).toBe(true);
});

test('FT-4416 多角形の頂点を自己交差する位置へドラッグすると、頂点は最後に受け付けた位置で止まって離す前に知らせが出て、受け付けられる位置へ戻すと追い、離しても形は戻らない', async () => {
  test.setTimeout(5 * 60_000);
  const a = await setup('FT-4416');
  const q = await stepHA(a, [56, 64, 0]);
  await op(a, 'hide-volume-convert-polygon').click();
  await expect.poll(async () => (await session(a))?.shape).toBe('polygon');
  await expect.poll(async () => (await handlesOf(a, 'vertex')).length).toBeGreaterThan(0);
  const V3 = (await mustSession(a)).vertices;
  const target: [number, number] = [q[0] + 2, q[1] + 0.5];
  const back: [number, number] = [q[0] + 0.5, q[1] - 0.5];
  let s1: Awaited<ReturnType<typeof mustSession>> | null = null;
  let notice1 = '';
  let s2: Awaited<ReturnType<typeof mustSession>> | null = null;
  await stepHD(a, { kind: 'vertex', index: 0 }, [target[0], target[1], q[2]], {
    beforeUp: async () => {
      await a.page.waitForTimeout(300);
      s1 = await mustSession(a);
      const n = op(a, 'hide-volume-ops-notice');
      notice1 = (await n.count()) === 0 ? '' : (await n.innerText()).trim();
      await a.shot('intersect-during');
      // 2. 離さずに back の px まで 5 回に分けて動かす。
      const from = (await project(a, [target[0], target[1], q[2]]))!;
      const to = (await project(a, [back[0], back[1], q[2]]))!;
      for (let i = 1; i <= 5; i++) {
        const pg = await pagePx(a, { x: from.x + ((to.x - from.x) * i) / 5, y: from.y + ((to.y - from.y) * i) / 5 });
        await a.page.mouse.move(pg.x, pg.y);
        await a.page.waitForTimeout(50);
      }
      await a.page.waitForTimeout(300);
      s2 = await mustSession(a);
    },
  });
  const s3 = await mustSession(a);
  const t1 = s1!;
  const t2 = s2!;
  // V3 の頂点 0 から目標への線分までの距離。
  const p0 = V3[0]!;
  const segDist = (p: readonly number[]): number => {
    const vx = target[0] - p0[0], vy = target[1] - p0[1];
    const t = Math.max(0, Math.min(1, ((p[0]! - p0[0]) * vx + (p[1]! - p0[1]) * vy) / (vx * vx + vy * vy)));
    return Math.hypot(p[0]! - (p0[0] + t * vx), p[1]! - (p0[1] + t * vy));
  };
  log('FT-4416', { q, V3, s1: { v: t1.vertices, notice: t1.notice, dragging: t1.dragging }, notice1, s2: { v0: t2.vertices[0], notice: t2.notice }, s3: { v: s3.vertices, notice: s3.notice }, segDist: segDist(t1.vertices[0]!) });
  const v10 = t1.vertices[0]!;
  expect.soft(Math.hypot(v10[0] - target[0], v10[1] - target[1])).toBeGreaterThan(0.05);
  expect.soft(segDist(v10)).toBeLessThanOrEqual(0.05);
  expect.soft(v10[0]).toBeLessThan(q[0] + 1);
  expect.soft(nearXY(t1.vertices.slice(1), V3.slice(1), 1e-6)).toBe(true);
  expect.soft(t1.notice).toBe('intersect');
  expect.soft(t1.dragging).toBe('vertex');
  expect.soft(notice1).toBe('辺が交差するため、その操作はできません。');
  expect.soft(nearXY([t2.vertices[0]!], [back], 0.05)).toBe(true);
  expect.soft(t2.notice).toBeNull();
  expect.soft(nearXY([s3.vertices[0]!], [t2.vertices[0]!], 1e-6)).toBe(true);
  expect.soft(nearXY([s3.vertices[0]!], [V3[0]!], 0.01)).toBe(false);
  expect.soft(s3.notice).toBeNull();
});

test('FT-4417 高さのハンドルを上下にドラッグすると上面だけが動き、ドラッグ中は上面が塗られ、Esc で戻り、高さは 0.01 m で止まる', async () => {
  test.setTimeout(5 * 60_000);
  const a = await setup('FT-4417');
  const q = await stepHA(a, [56, 64, 0]);
  await birdView(a, 'FT-4417 前提');
  const fill0 = (await mustSession(a)).topFill;
  let d1: { bottom: number | null; top: number | null; topFill: boolean; dragging: string | null } | null = null;
  await stepHD(a, HEIGHT, [q[0], q[1], q[2] + 2.5], { beforeUp: async () => { const s = await mustSession(a); d1 = { bottom: s.bottom, top: s.top, topFill: s.topFill, dragging: s.dragging }; } });
  const s1 = await mustSession(a);
  const h1 = (await handlesOf(a, 'height'))[0];
  let d2: { top: number | null; topFill: boolean; mode: string } | null = null;
  await stepHD(a, HEIGHT, [q[0], q[1], q[2] + 0.5], { beforeUp: async () => { await a.page.keyboard.press('Escape'); await a.page.waitForTimeout(200); const s = await mustSession(a); d2 = { top: s.top, topFill: s.topFill, mode: s.mode }; } });
  const s2 = await mustSession(a);
  // Esc で戻した後、高さのハンドルの画面位置は次の描画で描き直される。戻った位置(Esc 前の s1 のときの位置)に揃うまで待ってから次を掴む。
  await a.page.mouse.move(5, 5);
  await expect.poll(async () => { const h = (await handlesOf(a, 'height'))[0]; return Math.hypot(h!.x - h1!.x, h!.y - h1!.y); }, { timeout: 5_000 }).toBeLessThanOrEqual(2);
  await stepHD(a, HEIGHT, [q[0], q[1], q[2] - 1]);
  const s3 = await mustSession(a);
  log('FT-4417', { q, fill0, d1, s1: { b: s1.bottom, t: s1.top, f: s1.topFill }, d2, s2: { b: s2.bottom, t: s2.top }, s3: { b: s3.bottom, t: s3.top } });
  expect.soft(fill0).toBe(false);
  expect.soft(Math.abs(d1!.top! - (q[2] + 2.5))).toBeLessThanOrEqual(0.05);
  expect.soft(Math.abs(d1!.bottom! - q[2])).toBeLessThanOrEqual(0.001);
  expect.soft(d1!.topFill).toBe(true);
  expect.soft(d1!.dragging).toBe('height');
  expect.soft(s1.topFill).toBe(false);
  expect.soft(Math.abs(s1.top! * 1000 - Math.round(s1.top! * 1000))).toBeLessThan(1e-6);
  expect.soft(d2!.top).toBe(s1.top);
  expect.soft(d2!.topFill).toBe(false);
  expect.soft(d2!.mode).toBe('shape');
  expect.soft(s2.top).toBe(s1.top);
  expect.soft(s2.bottom).toBe(s1.bottom);
  expect.soft(Math.abs(s3.top! - s3.bottom! - 0.01)).toBeLessThanOrEqual(0.0005);
  expect.soft(Math.abs(s3.bottom! - q[2])).toBeLessThanOrEqual(0.001);
});

test('FT-4418 移動のモードのギズモと欄で立体が動き、Z では底面と上面が一緒に動き、OBJECT とサイトの座標系で動く向きが変わり、多角形ではラジオが出ない', async () => {
  test.setTimeout(5 * 60_000);
  const a = await setup('FT-4418');
  const q = await stepHA(a, [56, 64, 0]);
  await mode(a, 'move');
  await a.page.waitForTimeout(500);
  const p1 = await hv(a);
  const radios = { site: await op(a, 'hide-volume-space-site').count(), object: await op(a, 'hide-volume-space-object').count(), objectChecked: await op(a, 'hide-volume-space-object').getAttribute('aria-checked') };
  await stepHD(a, { gizmo: 'x' }, [q[0] + 2, q[1], q[2]]);
  const s2 = await mustSession(a);
  await setStep(a, 'hide-volume-move-step', 100);
  await op(a, 'hide-volume-move-z-plus').click();
  await a.page.waitForTimeout(300);
  const s3 = await mustSession(a);
  await mode(a, 'rotate');
  await pressN(a, 'hide-volume-rotate-z-plus', 3);
  await mode(a, 'move');
  const c4a = await centerOf(a);
  await op(a, 'hide-volume-move-x-plus').click();
  await a.page.waitForTimeout(300);
  const c4b = await centerOf(a);
  await op(a, 'hide-volume-space-site').click();
  await op(a, 'hide-volume-move-x-plus').click();
  await a.page.waitForTimeout(300);
  const c4c = await centerOf(a);
  await mode(a, 'shape');
  await op(a, 'hide-volume-convert-polygon').click();
  await mode(a, 'move');
  const r5 = (await op(a, 'hide-volume-space-site').count()) + (await op(a, 'hide-volume-space-object').count());
  const s5 = await mustSession(a);
  // 水平面: 口は面の取っ手を返さないので、model-physics.spec.ts の xyHandle と同じ近似(中央 + 軸の先までの 6 割ずつ)を掴んで X・Y の両方が動くかで見る。
  const g = (await hv(a)).gizmoHandles;
  const gc = g.find((h) => h.name === 'center')!;
  const gx = g.find((h) => h.name === 'x')!;
  const gy = g.find((h) => h.name === 'y')!;
  const xy = { x: gc.x + (gx.x - gc.x) * 0.6 + (gy.x - gc.x) * 0.6, y: gc.y + (gx.y - gc.y) * 0.6 + (gy.y - gc.y) * 0.6 };
  const c6a = await centerOf(a);
  await drag(a, xy, { x: xy.x + 30, y: xy.y - 30 }, 10);
  await a.page.waitForTimeout(300);
  const c6b = await centerOf(a);
  log('FT-4418', { q, gizmo: p1.gizmoHandles.map((h) => h.name), handles: p1.handles.length, radios, space1: p1.session?.space, s2: rectOf(s2.vertices), s2bt: [s2.bottom, s2.top], s3bt: [s3.bottom, s3.top], c4a, c4b, c4c, r5, space5: s5.space, c6a, c6b });
  const names = p1.gizmoHandles.map((h) => h.name);
  expect.soft(['x', 'y', 'z'].every((n) => names.includes(n))).toBe(true);
  expect.soft(p1.handles).toHaveLength(0);
  expect.soft(radios.site + radios.object).toBe(2);
  expect.soft(radios.objectChecked).toBe('true');
  expect.soft(p1.session?.space).toBe('object');
  const r2 = rectOf(s2.vertices);
  expect.soft(Math.abs(r2.cx - (q[0] + 2))).toBeLessThanOrEqual(0.05);
  expect.soft(Math.abs(r2.cy - q[1])).toBeLessThanOrEqual(0.05);
  expect.soft(Math.abs(r2.w - 2) + Math.abs(r2.d - 2)).toBeLessThanOrEqual(0.002);
  expect.soft(Math.abs(s2.bottom! - q[2]) + Math.abs(s2.top! - q[2] - 1)).toBeLessThanOrEqual(0.002);
  expect.soft(Math.abs(s3.bottom! - s2.bottom! - 0.1)).toBeLessThanOrEqual(0.001);
  expect.soft(Math.abs(s3.top! - s2.top! - 0.1)).toBeLessThanOrEqual(0.001);
  expect.soft(Math.abs(c4b[0] - c4a[0] - 0.0707)).toBeLessThanOrEqual(0.001);
  expect.soft(Math.abs(c4b[1] - c4a[1] - 0.0707)).toBeLessThanOrEqual(0.001);
  expect.soft(Math.abs(c4c[0] - c4b[0] - 0.1)).toBeLessThanOrEqual(0.001);
  expect.soft(Math.abs(c4c[1] - c4b[1])).toBeLessThanOrEqual(0.001);
  expect.soft(r5).toBe(0);
  expect.soft(s5.space).toBe('site');
  expect.soft(Math.abs(c6b[0] - c6a[0]) > 0.05 && Math.abs(c6b[1] - c6a[1]) > 0.05).toBe(true);
});

test('FT-4419 回転のモードでは Z 軸まわりの輪だけが出てそれと ±Z で水平に回り、ほかの軸の回転は押せず、ドラッグ中の Esc で戻る', async () => {
  test.setTimeout(5 * 60_000);
  const a = await setup('FT-4419');
  const q = await stepHA(a, [56, 64, 0]);
  await mode(a, 'rotate');
  await a.page.waitForTimeout(500);
  const g1 = (await hv(a)).gizmoHandles.map((h) => h.name);
  const btn: { id: string; disabled: boolean; tip: string }[] = [];
  for (const ax of ['x', 'y', 'z']) for (const s of ['plus', 'minus']) { const id = `hide-volume-rotate-${ax}-${s}`; btn.push({ id, disabled: await ariaDisabled(op(a, id)), tip: await tooltip(op(a, id)) }); }
  const s0 = await mustSession(a);
  await op(a, 'hide-volume-rotate-z-plus').click();
  await a.page.waitForTimeout(300);
  const s2 = await mustSession(a);
  await dragRingZ(a, 30);
  const s3 = await mustSession(a);
  let thDuring = NaN;
  await dragRingZ(a, 30, { beforeUp: async () => { await a.page.keyboard.press('Escape'); await a.page.waitForTimeout(200); thDuring = rectOf((await mustSession(a)).vertices).theta; } });
  const s4 = await mustSession(a);
  const r0 = rectOf(s0.vertices);
  const r2 = rectOf(s2.vertices);
  const r3 = rectOf(s3.vertices);
  const r4 = rectOf(s4.vertices);
  log('FT-4419', { q, g1, btn, r0, r2, r3, thDuring, r4, bt: [s0.bottom, s0.top, s2.bottom, s2.top] });
  expect.soft(g1.includes('rz')).toBe(true);
  expect.soft(g1.includes('rx') || g1.includes('ry')).toBe(false);
  for (const b of btn) {
    if (b.id.includes('-z-')) expect.soft(b.disabled, b.id).toBe(false);
    else {
      expect.soft(b.disabled, b.id).toBe(true);
      expect.soft(b.tip, b.id).toBe('水平の回転だけができます');
    }
  }
  expect.soft(Math.abs(r2.theta - 15)).toBeLessThanOrEqual(0.1);
  expect.soft(Math.abs(r2.cx - r0.cx) + Math.abs(r2.cy - r0.cy)).toBeLessThanOrEqual(0.002);
  expect.soft(s2.bottom).toBe(s0.bottom);
  expect.soft(s2.top).toBe(s0.top);
  expect.soft(Math.abs(r3.theta - 45)).toBeLessThanOrEqual(2);
  // 0.1° の倍数: 頂点は 0.001 m に丸めて返るので、辺 2 m の角は ±0.03° ほど揺れる。その幅で見る。
  expect.soft(Math.abs(r3.theta * 10 - Math.round(r3.theta * 10))).toBeLessThanOrEqual(0.3);
  expect.soft(Math.abs(r3.cx - r0.cx) + Math.abs(r3.cy - r0.cy)).toBeLessThanOrEqual(0.02);
  expect.soft(Math.abs(thDuring - r3.theta)).toBeLessThanOrEqual(0.01);
  expect.soft(Math.abs(r4.theta - r3.theta)).toBeLessThanOrEqual(0.01);
});

test('FT-4420 再配置のモードで点を Ctrl + クリックすると、選んだ移動制限と基準点のとおりに立体が移り、基準点が面のときは基準面の板が出る', async () => {
  test.setTimeout(5 * 60_000);
  const a = await setup('FT-4420');
  const q = await stepHA(a, [56, 64, 0]);
  await mode(a, 'relocate');
  await a.page.waitForTimeout(500);
  const p1 = await hv(a);
  await a.shot('relocate-axes-top');
  const radios = (await op(a, 'hide-volume-space-site').count()) + (await op(a, 'hide-volume-space-object').count());
  const vert = await op(a, 'hide-volume-reloc-limit-vertical').getAttribute('aria-pressed');
  const horiz = await op(a, 'hide-volume-reloc-limit-horizontal').getAttribute('aria-pressed');
  const levelDis = await ariaDisabled(op(a, 'hide-volume-reloc-level'));
  const levelTip = await tooltip(op(a, 'hide-volume-reloc-level'));
  const pivot = (p: string) => a.page.locator(`[data-testid="hide-volume-embed"] [data-testid="hide-volume-reloc-pivot"][data-pivot="${p}"], [data-testid="hide-volume-floating"] [data-testid="hide-volume-reloc-pivot"][data-pivot="${p}"]`);
  await op(a, 'hide-volume-reloc-limit-horizontal').click();
  await pivot('origin').click();
  const { at: atR, q: r } = await pickNear(a, [59, 66, 0], 'FT-4420 r');
  await ctrlClick(a, atR);
  const s2 = await mustSession(a);
  const c2 = await centerOf(a);
  await mode(a, 'move');
  await setStep(a, 'hide-volume-move-step', 100);
  await pressN(a, 'hide-volume-move-z-plus', 5);
  await mode(a, 'relocate');
  await op(a, 'hide-volume-reloc-limit-vertical').click();
  await pivot('bottom').click();
  const { at: atR2, q: r2 } = await pickNear(a, [57, 63, 0], 'FT-4420 r2');
  const sBefore = await mustSession(a);
  await ctrlClick(a, atR2);
  const s3 = await mustSession(a);
  const c3 = await centerOf(a);
  // 基準点の選択肢は移動制限で変わり(3D モデルの再配置と同じ visiblePivots。垂直は 原点・上面・下面、水平は 原点・±X・±Y)、垂直のままでは pos-x が無いので水平にしてから選ぶ。
  await op(a, 'hide-volume-reloc-limit-horizontal').click();
  await pivot('pos-x').click();
  await a.page.waitForTimeout(300);
  const pivotPressed = await pivot('pos-x').first().getAttribute('aria-pressed');
  // 板の口は描く前の同期(prepareFrame)で決まるので、最大 5 秒まで待つ。出なければ 3D 表示の上でポインタを動かして描き直しを促し、その後の値も控える(診断)。
  const plateX = await expect.poll(async () => (await hv(a)).plate, { timeout: 5_000 }).toBe(true).then(() => true, () => false);
  let plateAfterMove: boolean | null = null;
  if (!plateX) {
    const cb = (await a.testId('view-canvas').boundingBox())!;
    await a.page.mouse.move(cb.x + 50, cb.y + 50);
    await a.page.mouse.move(cb.x + 60, cb.y + 60);
    await a.page.waitForTimeout(500);
    plateAfterMove = (await hv(a)).plate;
  }
  await a.shot('relocate-pivot-pos-x');
  await pivot('origin').click();
  await a.page.waitForTimeout(300);
  const plateO = (await hv(a)).plate;
  // 観察(判定なし): 再配置の XYZ 軸の見え方を鳥瞰で撮る。
  await birdView(a, 'FT-4420 観察');
  await a.shot('relocate-axes-bird');
  const axesBird = (await hv(a)).axes;
  log('FT-4420', { pivotPressed, plateAfterMove, axes: p1.axes, axesBird, q, gizmo: p1.gizmoHandles, handles: p1.handles.length, radios, vert, horiz, levelDis, levelTip, r, c2, b2: s2.bottom, sBefore: [sBefore.bottom, sBefore.top], r2, c3, b3: [s3.bottom, s3.top], plateX, plateO });
  expect.soft(p1.gizmoHandles).toHaveLength(0);
  expect.soft(p1.handles).toHaveLength(0);
  expect.soft(p1.axes).toBe(true);
  expect.soft(radios).toBe(0);
  expect.soft(vert).toBe('true');
  expect.soft(levelDis).toBe(true);
  expect.soft(levelTip).toBe('スペースクリアはいつも水平です');
  expect.soft(Math.abs(c2[0] - r[0]) + Math.abs(c2[1] - r[1])).toBeLessThanOrEqual(0.02);
  expect.soft(Math.abs(s2.bottom! - q[2])).toBeLessThanOrEqual(0.001);
  expect.soft(Math.abs(c3[0] - c2[0]) + Math.abs(c3[1] - c2[1])).toBeLessThanOrEqual(0.02);
  expect.soft(Math.abs(s3.bottom! - r2[2])).toBeLessThanOrEqual(0.01);
  expect.soft(Math.abs(s3.top! - r2[2] - 1)).toBeLessThanOrEqual(0.01);
  expect.soft(plateX).toBe(true);
  expect.soft(plateO).toBe(false);
});

test('FT-4421 属性編集のモードで名前を変えて[保存]を押すと、ダイアログなしで保存され、一覧の末尾にその名前の行が除去 OFF・形状 非表示で足される', async () => {
  test.setTimeout(5 * 60_000);
  const a = await setup('FT-4421');
  await stepHA(a, [53, 64, 0]);
  await op(a, 'hide-volume-save').click();
  await expect.poll(async () => await session(a)).toBeNull();
  const q = await stepHA(a, [59, 64, 0]);
  await mode(a, 'attributes');
  const name1 = await op(a, 'hide-volume-name-input').inputValue();
  const p1 = await hv(a);
  await op(a, 'hide-volume-name-input').fill('柱の周り');
  await op(a, 'hide-volume-save').click();
  await a.page.waitForTimeout(500);
  const dialogs = await a.testId('dialog').count();
  const s2 = await session(a);
  const names = await a.testId('hide-volume-name').allInnerTexts();
  const t2 = await a.testId('hide-volume-row').nth(1).getByTestId('hide-volume-toggle').getAttribute('aria-pressed');
  const o2 = await a.testId('hide-volume-row').nth(1).getByTestId('hide-volume-outline-toggle').getAttribute('aria-pressed');
  const ho = await hv(a);
  const vols = dollhouseVolumes(a) ?? [];
  log('FT-4421', { q, name1, gizmo: p1.gizmoHandles.length, handles: p1.handles.length, dialogs, s2, names, t2, o2, outlines: ho.outlines, preview: ho.preview, vols });
  expect.soft(name1).toBe('スペースクリア 2');
  expect.soft(p1.gizmoHandles).toHaveLength(0);
  expect.soft(p1.handles).toHaveLength(0);
  expect.soft(dialogs).toBe(0);
  expect.soft(s2).toBeNull();
  expect.soft(names.map((n) => n.trim())).toEqual(['スペースクリア 1', '柱の周り']);
  expect.soft(t2).toBe('false');
  expect.soft(o2).toBe('false');
  expect.soft(ho.outlines).toHaveLength(0);
  expect.soft(ho.preview).toBeNull();
  expect.soft(vols[1]?.name).toBe('柱の周り');
  expect.soft(vols[1]?.enabled).toBe(false);
  expect.soft(nearXY(vols[1]?.vertices ?? [], qRect(q), 0.01)).toBe(true);
  expect.soft(Math.abs((vols[1]?.bottom ?? NaN) - q[2]) + Math.abs((vols[1]?.top ?? NaN) - q[2] - 1)).toBeLessThanOrEqual(0.02);
});

test('FT-4422 行の「編集」で操作パネル「スペースクリアを編集」が出て、形を直して保存すると同じ行が新しい形で置き換わり、入切が直す前のまま', async () => {
  test.setTimeout(6 * 60_000);
  const a = await setup('FT-4422');
  const { v0 } = await stepHM(a);
  await expect(a.testId('hide-volume-toggle')).toHaveAttribute('aria-pressed', 'false');
  const id = (await a.testId('hide-volume-row').getAttribute('data-id'))!;
  await a.testId('hide-volume-edit').click();
  await expect.poll(async () => (await session(a))?.placed ?? null).toBe(true);
  await a.page.waitForTimeout(300);
  const p1 = await hv(a);
  const title = (await op(a, 'hide-volume-ops-title').innerText()).trim();
  const addDis = await ariaDisabled(a.testId('hide-volume-add'));
  const pp = v0.vertices[2]!;
  await stepHD(a, CORNER.pp, [pp[0] + 1, pp[1], v0.bottom]);
  await op(a, 'hide-volume-save').click();
  await expect.poll(async () => await session(a)).toBeNull();
  const rows = await a.testId('hide-volume-row').count();
  const tog = await a.testId('hide-volume-toggle').getAttribute('aria-pressed');
  const vol = dollhouseVolumes(a)?.[0];
  const c = await hfColors(a);
  log('FT-4422', { v0, id, s1: p1.session, title, addDis, outlines: p1.outlines.map((o) => o.id), preview: p1.preview?.id, rows, tog, vol, c });
  expect.soft(p1.session).toMatchObject({ kind: 'edit', targetId: id, placed: true, mode: 'shape' });
  expect.soft(nearXY(p1.session?.vertices ?? [], v0.vertices, 0.01)).toBe(true);
  expect.soft(title).toBe('スペースクリアを編集');
  expect.soft(addDis).toBe(true);
  expect.soft(p1.outlines.some((o) => o.id === id)).toBe(false);
  expect.soft(p1.preview?.id).toBe(id);
  expect.soft(rows).toBe(1);
  expect.soft(tog).toBe('false');
  expect.soft(vol?.id).toBe(id);
  const want = v0.vertices.map((v, i) => (i === 1 || i === 2 ? [v[0] + 1, v[1]] : v));
  expect.soft(nearXY(vol?.vertices ?? [], want, 0.05)).toBe(true);
  expect.soft(vol?.enabled).toBe(false);
  expect.soft(c.green).toBeGreaterThan(0);
});

test('FT-4423 追加の途中で[キャンセル]を押すと何も保存されず、編集の途中で × を押すと立体が直す前の形のまま残る', async () => {
  test.setTimeout(5 * 60_000);
  const a = await setup('FT-4423');
  const q = await stepHA(a, [56, 64, 0]);
  await stepHD(a, CORNER.pp, [q[0] + 2, q[1] + 2, q[2]]);
  await op(a, 'hide-volume-cancel').click();
  await a.page.waitForTimeout(500);
  const d1 = await a.testId('dialog').count();
  const p1 = await hv(a);
  const rows1 = await a.testId('hide-volume-row').count();
  const vols1 = dollhouseVolumes(a);
  const q2 = await stepHA(a, [56, 64, 0]);
  await op(a, 'hide-volume-save').click();
  await expect.poll(async () => await session(a)).toBeNull();
  await setRowToggle(a, 0, 'hide-volume-outline-toggle', true);
  const V1 = dollhouseVolumes(a)![0]!;
  await a.testId('hide-volume-edit').click();
  await expect.poll(async () => (await session(a))?.placed ?? null).toBe(true);
  await op(a, 'hide-volume-convert-polygon').click();
  await expect.poll(async () => (await session(a))?.shape).toBe('polygon');
  await expect.poll(async () => (await handlesOf(a, 'vertex')).length).toBeGreaterThan(0);
  await stepHD(a, { kind: 'vertex', index: 2 }, [q2[0] + 2, q2[1] + 2, q2[2]]);
  await op(a, 'hide-volume-ops-close').click();
  await a.page.waitForTimeout(500);
  const d2 = await a.testId('dialog').count();
  const p2 = await hv(a);
  const rowN = await rowVertexCount(a.testId('hide-volume-row').first());
  const tog = await a.testId('hide-volume-toggle').getAttribute('aria-pressed');
  const vol2 = dollhouseVolumes(a)?.[0];
  log('FT-4423', { q, d1, p1: { s: p1.session, preview: p1.preview, outlines: p1.outlines.length }, rows1, vols1, q2, V1, d2, s2: p2.session, rowN, tog, outlines2: p2.outlines, vol2 });
  expect.soft(d1).toBe(0);
  expect.soft(p1.session).toBeNull();
  expect.soft(rows1).toBe(0);
  expect.soft(p1.preview).toBeNull();
  expect.soft(p1.outlines).toHaveLength(0);
  expect.soft(vols1).toBeNull();
  expect.soft(d2).toBe(0);
  expect.soft(p2.session).toBeNull();
  expect.soft(rowN).toBe(4);
  expect.soft(tog).toBe('false');
  expect.soft(nearXY(xyOf(p2.outlines[0]?.points ?? []), V1.vertices, 0.001)).toBe(true);
  expect.soft(nearXY(vol2?.vertices ?? [], V1.vertices, 1e-6)).toBe(true);
  expect.soft(vol2?.shape ?? 'polygon').toBe(V1.shape ?? 'polygon');
  expect.soft(V1.shape).toBe('rect');
});

test('FT-4424 行の名前のダブルクリックで、立体の箱の中心を仰角 45° で同じ水平の向きから見る視点へ移り、行は選ばれず、チェックボックスとボタンの上のダブルクリックでは視点が動かない', async () => {
  test.setTimeout(5 * 60_000);
  const a = await setup('FT-4424');
  await stepHA(a, [56, 64, 0]);
  await op(a, 'hide-volume-save').click();
  await expect.poll(async () => await session(a)).toBeNull();
  await birdView(a);
  const box = (await a.testId('view-canvas').boundingBox())!;
  await a.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let i = 0; i < 10; i++) { await a.page.mouse.wheel(0, 100); await a.page.waitForTimeout(50); }
  await a.waitSettled();
  await waitStill(a);
  const v0 = (await viewOf(a))!;
  await a.testId('hide-volume-row-check').dblclick();
  await a.page.waitForTimeout(800);
  const v1 = (await viewOf(a))!;
  if (await a.testId('hide-volume-row-check').isChecked()) await a.testId('hide-volume-row-check').uncheck();
  await a.testId('hide-volume-edit').dblclick();
  await a.page.waitForTimeout(800);
  const v2 = (await viewOf(a))!;
  const started = (await session(a)) !== null;
  if (started) { await op(a, 'hide-volume-cancel').click(); await expect.poll(async () => await session(a)).toBeNull(); }
  // 2.
  const vb = (await viewOf(a))!;
  await a.testId('hide-volume-name').dblclick();
  await a.page.waitForTimeout(1500);
  await a.waitSettled();
  await waitStill(a);
  const vol = dollhouseVolumes(a)![0]!;
  const hw = await judgeHW(a, vol, vb);
  const check = await a.testId('hide-volume-row-check').isChecked();
  const tog = await pressed(rowPart(a, 0, 'hide-volume-toggle'));
  const otog = await pressed(rowPart(a, 0, 'hide-volume-outline-toggle'));
  const s2 = await session(a);
  await a.shot('viewpoint');
  log('FT-4424', { v0, v1, v2, started, vb, hw, check, tog, otog, s2 });
  const same = (x: typeof v0, y: typeof v0): boolean => x.position.every((p, i) => Math.abs(p - y.position[i]!) <= 0.01) && Math.abs(x.yaw - y.yaw) <= 0.1 && Math.abs(x.pitch - y.pitch) <= 0.1;
  expect.soft(same(v1, v0)).toBe(true);
  expect.soft(same(v2, v0)).toBe(true);
  expect.soft(hw.ok, JSON.stringify(hw.detail)).toBe(true);
  expect.soft(check).toBe(false);
  expect.soft(tog).toBe(false);
  expect.soft(otog).toBe(false);
  expect.soft(s2).toBeNull();
});

test('FT-4425 行にマウスを載せている間だけその立体の枠線がマゼンタになり、直している立体の行では変わらない', async () => {
  test.setTimeout(5 * 60_000);
  const a = await setup('FT-4425');
  for (const p of [[53, 64, 0], [59, 64, 0]] as const) {
    await stepHA(a, p);
    await op(a, 'hide-volume-save').click();
    await expect.poll(async () => await session(a)).toBeNull();
  }
  await expect(a.testId('hide-volume-row')).toHaveCount(2);
  await setRowToggle(a, 1, 'hide-volume-outline-toggle', true);
  const ids = await a.testId('hide-volume-row').evaluateAll((els) => els.map((e) => e.getAttribute('data-id')));
  await a.testId('hide-volume-name').first().hover();
  await a.page.waitForTimeout(500);
  const p1 = await hv(a);
  const box = (await a.testId('view-canvas').boundingBox())!;
  await a.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await a.page.waitForTimeout(500);
  const p2 = await hv(a);
  await a.testId('hide-volume-edit').first().click();
  await expect.poll(async () => (await session(a))?.placed ?? null).toBe(true);
  await a.testId('hide-volume-name').first().hover();
  await a.page.waitForTimeout(500);
  const p3 = await hv(a);
  await op(a, 'hide-volume-cancel').click();
  const brief = (p: typeof p1) => p.outlines.map((o) => ({ id: o.id, color: o.color, widthPx: o.widthPx }));
  log('FT-4425', { ids, o1: brief(p1), hover1: p1.hoverId, o2: brief(p2), hover2: p2.hoverId, o3: brief(p3), preview3: p3.preview?.id, hover3: p3.hoverId });
  expect.soft(brief(p1)).toEqual([{ id: ids[1], color: CYAN, widthPx: 1.5 }, { id: ids[0], color: MAGENTA, widthPx: 1.5 }]);
  expect.soft(p1.hoverId).toBe(ids[0]);
  expect.soft(brief(p2)).toEqual([{ id: ids[1], color: CYAN, widthPx: 1.5 }]);
  expect.soft(p2.hoverId).toBeNull();
  expect.soft(p3.outlines.some((o) => o.color === MAGENTA)).toBe(false);
  expect.soft(p3.preview?.id).toBe(ids[0]);
  expect.soft(p3.hoverId).toBe(ids[0]);
});

test('FT-4426 操作パネルを埋め込みとフローティングの間で切り替えられ、窓は 3D 表示の左上から (12, 12) px に出て見出しのドラッグで動き、区画を替えてもセッションが続く', async () => {
  test.setTimeout(5 * 60_000);
  const a = await setup('FT-4426');
  await stepHA(a, [56, 64, 0]);
  const shown1 = (await hv(a)).panel.shown;
  const below = await embedBelowList(a);
  await a.openSection('poi');
  await a.page.waitForTimeout(500);
  const pPoi = await hv(a);
  await a.openSection('hideVolume');
  await a.page.waitForTimeout(500);
  const title = (await op(a, 'hide-volume-ops-title').innerText()).trim();
  const mode1 = (await mustSession(a)).mode;
  const embedBack = await a.testId('right-section-hideVolume').getByTestId('hide-volume-embed').count();
  await op(a, 'hide-volume-panel-float').click();
  await a.testId('hide-volume-floating').waitFor();
  const fl = a.testId('hide-volume-floating');
  const shown2 = (await hv(a)).panel.shown;
  const xy2 = [await fl.getAttribute('data-x'), await fl.getAttribute('data-y')];
  const hb = (await a.testId('hide-volume-floating-head').boundingBox())!;
  const sx = hb.x + Math.min(20, hb.width / 2);
  const sy = hb.y + hb.height / 2;
  await a.page.mouse.move(sx, sy);
  await a.page.mouse.down();
  for (let i = 1; i <= 10; i++) await a.page.mouse.move(sx + 20 * i, sy + 12 * i);
  await a.page.mouse.up();
  await a.page.waitForTimeout(300);
  const xy2b = [await fl.getAttribute('data-x'), await fl.getAttribute('data-y')];
  await op(a, 'hide-volume-cancel').click();
  await expect.poll(async () => await session(a)).toBeNull();
  await stepHA(a, [56, 64, 0]);
  const shown3 = (await hv(a)).panel.shown;
  const xy3 = (await fl.count()) === 0 ? null : [await fl.getAttribute('data-x'), await fl.getAttribute('data-y')];
  await op(a, 'hide-volume-panel-dock').click();
  await a.page.waitForTimeout(500);
  const shown4 = (await hv(a)).panel.shown;
  const fl4 = await fl.count();
  const em4 = await a.testId('hide-volume-embed').count();
  log('FT-4426', { shown1, below, poi: { s: pPoi.session !== null, preview: pPoi.preview !== null, shown: pPoi.panel.shown }, title, mode1, embedBack, shown2, xy2, xy2b, shown3, xy3, shown4, fl4, em4 });
  expect.soft(shown1).toBe('embed');
  expect.soft(below).toBe(true);
  expect.soft(pPoi.panel.shown).toBeNull();
  expect.soft(pPoi.session).not.toBeNull();
  expect.soft(pPoi.preview).not.toBeNull();
  expect.soft(title).toBe('スペースクリアを追加');
  expect.soft(mode1).toBe('shape');
  expect.soft(embedBack).toBe(1);
  expect.soft(shown2).toBe('float');
  expect.soft(xy2.map(Number)).toEqual([12, 12]);
  expect.soft(xy2b.map(Number)).toEqual([212, 132]);
  expect.soft(shown3).toBe('float');
  expect.soft(xy3?.map(Number)).toEqual([212, 132]);
  expect.soft(shown4).toBe('embed');
  expect.soft(fl4).toBe(0);
  expect.soft(em4).toBe(1);
});

test('FT-4427 体積の計測を始めるとスペースクリアのセッションが保存せずに終わり、体積の計測の間は「追加」を押せない', async () => {
  test.setTimeout(5 * 60_000);
  const a = await setup('FT-4427');
  const q = await stepHA(a, [56, 64, 0]);
  await stepHD(a, CORNER.pp, [q[0] + 2, q[1] + 2, q[2]]);
  await a.openSection('volume');
  await a.testId('volume-start').click();
  await a.page.waitForTimeout(800);
  const p1 = await hv(a);
  const vols = dollhouseVolumes(a);
  await a.openSection('hideVolume');
  const rows = await a.testId('hide-volume-row').count();
  const addDis = await ariaDisabled(a.testId('hide-volume-add'));
  log('FT-4427', { q, s: p1.session, preview: p1.preview, vols, rows, addDis });
  expect.soft(p1.session).toBeNull();
  expect.soft(p1.preview).toBeNull();
  expect.soft(vols).toBeNull();
  expect.soft(rows).toBe(0);
  expect.soft(addDis).toBe(true);
});

test('FT-4428 操作パネルの姿と窓の位置はアプリを開き直しても前のまま戻る', async () => {
  test.setTimeout(8 * 60_000);
  const a = await setup('FT-4428');
  await stepHA(a, [56, 64, 0]);
  await op(a, 'hide-volume-panel-float').click();
  await a.testId('hide-volume-floating').waitFor();
  const hb = (await a.testId('hide-volume-floating-head').boundingBox())!;
  const sx = hb.x + Math.min(20, hb.width / 2);
  const sy = hb.y + hb.height / 2;
  await a.page.mouse.move(sx, sy);
  await a.page.mouse.down();
  for (let i = 1; i <= 10; i++) await a.page.mouse.move(sx + 20 * i, sy + 12 * i);
  await a.page.mouse.up();
  await a.page.waitForTimeout(300);
  const before = [await a.testId('hide-volume-floating').getAttribute('data-x'), await a.testId('hide-volume-floating').getAttribute('data-y')];
  await op(a, 'hide-volume-cancel').click();
  await expect.poll(async () => await session(a)).toBeNull();
  await a.page.waitForTimeout(1500);
  await reopen(a, fake!);
  await stepHA(a, [56, 64, 0]);
  const shown1 = (await hv(a)).panel.shown;
  const fl = a.testId('hide-volume-floating');
  const xy1 = (await fl.count()) === 0 ? null : [await fl.getAttribute('data-x'), await fl.getAttribute('data-y')];
  await op(a, 'hide-volume-panel-dock').click();
  await a.page.waitForTimeout(300);
  await op(a, 'hide-volume-cancel').click();
  await expect.poll(async () => await session(a)).toBeNull();
  await a.page.waitForTimeout(1500);
  await reopen(a, fake!);
  await stepHA(a, [56, 64, 0]);
  const shown2 = (await hv(a)).panel.shown;
  log('FT-4428', { before, shown1, xy1, shown2 });
  expect.soft(before.map(Number)).toEqual([212, 132]);
  expect.soft(shown1).toBe('float');
  expect.soft(xy1?.map(Number)).toEqual([212, 132]);
  expect.soft(shown2).toBe('embed');
});
