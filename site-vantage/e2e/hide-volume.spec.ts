// スペースクリアの効き目・入切・保存・2D フロアマップ・枠線(機能設計 §62、試験仕様 test-functional/hide-volume.yml の FT-4400〜FT-4406。共通の手順は §2.20)。
// FT-4400・FT-4401・FT-4402・FT-4405 はドールハウス棟で、前のケースの状態を引き継ぐので 1 つの起動を直列に使う。FT-4403 はドールハウス棟の別の起動、FT-4404・FT-4406 は地図棟。
// 2026-11-08 に、置き方を平面図の多角形の描画から 3D 表示の矩形と操作パネル(手順 HA / HD / HM)へ書き直した(タスク 20261108-site-vantage-hide-volume-mmview2-ops)。
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { FloorMapProbe, PickProbe } from '../src/shared/test-probe.ts';
import { MAP_SITE_ID, MAP_SITE_NAME, mapSiteModel, panoMapSite } from './fake-ivion/pano-map-site.ts';
import { FakeIvion } from './fake-ivion/server.ts';
import { pickAt, project } from './physics-helpers.ts';
import { AppHandle } from './support/app.ts';
import { JA_ENV, waitStill } from './support/ft.ts';
import {
  CORNER, R, afterOpen, ariaDisabled, dollhouseVolumes, hfAll, hfColors, hv, log, mode, mustSession, nearXY, op, pagePx, pickNear, rectOf, reopen, rowVertexCount, session, startDollhouse,
  stepHD, stepHM, stepHR, tooltip,
} from './support/hide-volume.ts';

const NAME1 = 'スペースクリア 1';

// ---- ドールハウス棟の直列(FT-4400 → FT-4401 → FT-4402 → FT-4405)----
test.describe.serial('ドールハウス棟の直列', () => {
  let fake: FakeIvion | null = null;
  let app: AppHandle | null = null;
  let V0: { vertices: [number, number][]; bottom: number; top: number } | null = null;

  test.afterAll(async () => {
    await app?.cleanup();
    app = null;
    await fake?.stop();
    fake = null;
  });

  test('FT-4400 3D 表示で矩形を置き、角と高さのハンドルで緑の壁を囲んで保存すると、緑の点が描かれず赤は残り、描いている点の数は変わらない', async () => {
    test.setTimeout(6 * 60_000);
    const s = await startDollhouse('FT-4400');
    fake = s.fake;
    app = s.app;
    const a = app;
    await stepHR(a, fake);
    const c1 = await hfAll(a);
    await a.shot('before');
    const hm = await stepHM(a);
    V0 = hm.v0;
    await a.waitSettled();
    const rows = await a.testId('hide-volume-row').count();
    const name = (await a.testId('hide-volume-name').first().innerText()).trim();
    const s3 = await session(a);
    const c3 = await hfAll(a);
    await a.shot('hidden');
    log('FT-4400', { c1, hm, rows, name, s3, c3 });
    expect.soft(c1.green).toBeGreaterThan(0);
    expect.soft(c1.red).toBeGreaterThan(0);
    expect.soft(hm.name).toBe(NAME1);
    expect.soft(hm.shape).toBe('rect');
    expect.soft(rows).toBe(1);
    expect.soft(name).toBe(NAME1);
    expect.soft(s3).toBeNull();
    expect.soft(c3.points).toBe(c1.points);
    expect.soft(c3.green).toBe(0);
    expect.soft(c3.red).toBeGreaterThan(0);
  });

  test('FT-4401 行の除去のボタンを切ると緑の点が戻り、入れ直すと消え、すべて選択の後の「選択した除去を OFF / ON」で全部の行がまとめて切り替わる', async () => {
    test.setTimeout(5 * 60_000);
    const a = app!;
    await a.testId('hide-volume-toggle').click();
    await expect(a.testId('hide-volume-toggle')).toHaveAttribute('aria-pressed', 'false');
    const g1 = (await hfColors(a)).green;
    await a.testId('hide-volume-toggle').click();
    await expect(a.testId('hide-volume-toggle')).toHaveAttribute('aria-pressed', 'true');
    const g2 = (await hfColors(a)).green;
    await a.testId('hide-volume-select-all').click();
    await a.testId('hide-volume-unhide-selected').click();
    await a.page.waitForTimeout(300);
    const g3 = (await hfColors(a)).green;
    const t3 = await a.testId('hide-volume-toggle').getAttribute('aria-pressed');
    await a.testId('hide-volume-hide-selected').click();
    await a.page.waitForTimeout(300);
    const g4 = (await hfColors(a)).green;
    const t4 = await a.testId('hide-volume-toggle').getAttribute('aria-pressed');
    log('FT-4401', { g1, g2, g3, t3, g4, t4 });
    expect.soft(g1).toBeGreaterThan(0);
    expect.soft(g2).toBe(0);
    expect.soft(g3).toBeGreaterThan(0);
    expect.soft(t3).toBe('false');
    expect.soft(g4).toBe(0);
    expect.soft(t4).toBe('true');
  });

  test('FT-4402 アプリを開き直して同じサイトを開くと、同じ立体が同じ形と入切で戻り、緑の点が描かれない', async () => {
    test.setTimeout(5 * 60_000);
    const a = app!;
    await a.page.waitForTimeout(1500);
    await reopen(a, fake!);
    const rows = await a.testId('hide-volume-row').count();
    const name = (await a.testId('hide-volume-name').first().innerText()).trim();
    const n = await rowVertexCount(a.testId('hide-volume-row').first());
    const tog = await a.testId('hide-volume-toggle').getAttribute('aria-pressed');
    const c = await hfColors(a);
    const vols = dollhouseVolumes(a);
    log('FT-4402', { rows, name, n, tog, c, vols, V0 });
    expect.soft(rows).toBe(1);
    expect.soft(name).toBe(NAME1);
    expect.soft(n).toBe(4);
    expect.soft(tog).toBe('true');
    expect.soft(c.green).toBe(0);
    expect.soft(c.red).toBeGreaterThan(0);
    expect.soft(vols).toHaveLength(1);
    expect.soft(vols?.[0]?.shape).toBe('rect');
    expect.soft(nearXY(vols?.[0]?.vertices ?? [], V0!.vertices, 0.01)).toBe(true);
    expect.soft(Math.abs((vols?.[0]?.bottom ?? NaN) - V0!.bottom)).toBeLessThanOrEqual(0.01);
    expect.soft(Math.abs((vols?.[0]?.top ?? NaN) - V0!.top)).toBeLessThanOrEqual(0.01);
    expect.soft(vols?.[0]?.enabled).toBe(true);
  });

  test('FT-4405 行の編集で直している間は中の点が見え、キャンセルすると元の形と入切に戻り、チェックした行の削除は確認の後に行が消えて点が戻る', async () => {
    test.setTimeout(5 * 60_000);
    const a = app!;
    const id = (await a.testId('hide-volume-row').getAttribute('data-id'))!;
    await a.testId('hide-volume-edit').click();
    await expect.poll(async () => (await session(a))?.placed ?? null).toBe(true);
    const s1 = await mustSession(a);
    const title = (await op(a, 'hide-volume-ops-title').innerText()).trim();
    const editing = await a.testId('hide-volume-editing').isVisible();
    const togDis = await ariaDisabled(a.testId('hide-volume-toggle'));
    const editDis = await ariaDisabled(a.testId('hide-volume-edit'));
    const g1 = (await hfColors(a)).green;
    await a.shot('editing');
    await op(a, 'hide-volume-cancel').click();
    await expect.poll(async () => await session(a)).toBeNull();
    const g2 = (await hfColors(a)).green;
    const tog2 = await a.testId('hide-volume-toggle').getAttribute('aria-pressed');
    const v2 = dollhouseVolumes(a)?.[0]?.vertices ?? [];
    await a.testId('hide-volume-row-check').check();
    await a.testId('hide-volume-delete-selected').click();
    await a.testId('dialog').waitFor();
    const dTitle = (await a.testId('dialog').locator('.modal-title').innerText()).trim();
    const dBody = (await a.testId('dialog-body').innerText()).trim();
    await a.testId('dialog-confirm').click();
    await expect(a.testId('hide-volume-row')).toHaveCount(0);
    const emptyText = (await a.testId('hide-volume-empty').innerText()).trim();
    const g3 = (await hfColors(a)).green;
    log('FT-4405', { id, s1, title, editing, togDis, editDis, g1, g2, tog2, v2, dTitle, dBody, emptyText, g3 });
    expect.soft(s1.kind).toBe('edit');
    expect.soft(s1.targetId).toBe(id);
    expect.soft(nearXY(s1.vertices, V0!.vertices, 0.01)).toBe(true);
    expect.soft(title).toBe('スペースクリアを編集');
    expect.soft(editing).toBe(true);
    expect.soft(togDis).toBe(true);
    expect.soft(editDis).toBe(true);
    expect.soft(g1).toBeGreaterThan(0);
    expect.soft(g2).toBe(0);
    expect.soft(tog2).toBe('true');
    expect.soft(nearXY(v2, V0!.vertices, 0.01)).toBe(true);
    expect.soft(dTitle).toBe('スペースクリアを削除');
    expect.soft(dBody).toBe('選んだ 1 件のスペースクリアを削除します。よろしいですか?');
    expect.soft(emptyText).toBe('スペースクリアはありません');
    expect.soft(g3).toBeGreaterThan(0);
  });
});

// ---- FT-4403(ドールハウス棟の別の起動)----
test.describe('ドールハウス棟の単独', () => {
  let fake: FakeIvion | null = null;
  let app: AppHandle | null = null;
  test.afterEach(async () => {
    await app?.cleanup();
    app = null;
    await fake?.stop();
    fake = null;
  });

  test('FT-4403 置く前・面積が 0.01 ㎡ 未満・名前が空か 100 文字超のときは[保存]を押せず、上から最初に当たった理由がツールチップに出る', async () => {
    test.setTimeout(5 * 60_000);
    const s = await startDollhouse('FT-4403');
    fake = s.fake;
    app = s.app;
    const a = app;
    await stepHR(a, fake);
    // 1.
    await a.testId('hide-volume-add').click();
    await expect.poll(async () => (await session(a))?.placed ?? null).toBe(false);
    const st1 = { saveDis: await ariaDisabled(op(a, 'hide-volume-save')), saveTip: await tooltip(op(a, 'hide-volume-save')), moveDis: await ariaDisabled(op(a, 'hide-volume-mode-move')), moveTip: await tooltip(op(a, 'hide-volume-mode-move')) };
    const s1 = await mustSession(a);
    // 2.
    const { at, q } = await pickNear(a, [56, 64, 0], 'FT-4403');
    const pg = await pagePx(a, at);
    await a.page.mouse.click(pg.x, pg.y);
    await expect.poll(async () => (await session(a))?.placed ?? null).toBe(true);
    await expect(op(a, 'hide-volume-save')).not.toHaveAttribute('aria-disabled', 'true', { timeout: 5_000 }).catch(() => undefined);
    const st2 = { saveDis: await ariaDisabled(op(a, 'hide-volume-save')), block: (await mustSession(a)).saveBlock };
    // 3.
    await mode(a, 'attributes');
    const read = async (): Promise<{ tip: string; err: string; block: string | null; dis: boolean }> => ({
      tip: await tooltip(op(a, 'hide-volume-save')),
      err: (await op(a, 'hide-volume-name-error').count()) === 0 ? '' : (await op(a, 'hide-volume-name-error').innerText()).trim(),
      block: (await mustSession(a)).saveBlock,
      dis: await ariaDisabled(op(a, 'hide-volume-save')),
    });
    await op(a, 'hide-volume-name-input').fill('');
    await a.page.waitForTimeout(500);
    const e1 = await read();
    await op(a, 'hide-volume-name-input').fill('あ'.repeat(101));
    await a.page.waitForTimeout(500);
    const e2 = await read();
    await op(a, 'hide-volume-name-input').fill('HV-A');
    await a.page.waitForTimeout(500);
    const e3 = await read();
    // 4.
    await mode(a, 'shape');
    await stepHD(a, CORNER.pp, [q[0] - 0.99, q[1] - 0.99, q[2]]);
    const s4 = await mustSession(a);
    const tip4 = await tooltip(op(a, 'hide-volume-save'));
    // 5.
    await mode(a, 'attributes');
    await op(a, 'hide-volume-name-input').fill('');
    await a.page.waitForTimeout(500);
    const s5 = await mustSession(a);
    const tip5 = await tooltip(op(a, 'hide-volume-save'));
    await op(a, 'hide-volume-cancel').click();
    await expect.poll(async () => await session(a)).toBeNull();
    const rows = await a.testId('hide-volume-row').count();
    log('FT-4403', { st1, s1: { block: s1.saveBlock, sc: s1.shortcutsEnabled }, q, st2, e1, e2, e3, v4: s4.vertices, block4: s4.saveBlock, tip4, block5: s5.saveBlock, tip5, rows });
    expect.soft(st1).toEqual({ saveDis: true, saveTip: '形を置くと選べます', moveDis: true, moveTip: '形を置くと選べます' });
    expect.soft(s1.saveBlock).toBe('notPlaced');
    expect.soft(s1.shortcutsEnabled).toBe(false);
    expect.soft(st2).toEqual({ saveDis: false, block: null });
    expect.soft(e1).toMatchObject({ tip: '名前を入力してください。', err: '名前を入力してください。', block: 'nameEmpty' });
    expect.soft(e2).toMatchObject({ tip: '名前は 100 文字までです。', err: '名前は 100 文字までです。', block: 'nameTooLong' });
    expect.soft(e3.dis).toBe(false);
    const r4 = rectOf(s4.vertices);
    expect.soft(Math.abs(r4.w - 0.05)).toBeLessThanOrEqual(0.001);
    expect.soft(Math.abs(r4.d - 0.05)).toBeLessThanOrEqual(0.001);
    expect.soft(s4.saveBlock).toBe('invalidShape');
    expect.soft(tip4).toBe('形の条件を満たしていません');
    expect.soft(s5.saveBlock).toBe('invalidShape');
    expect.soft(tip5).toBe('形の条件を満たしていません');
    expect.soft(rows).toBe(0);
  });
});

// ---- 地図棟(2D フロアマップを持つ偽のサイト。pano-map-site.ts。FT-4404・FT-4406)----
// 部屋はサイト座標の x 50〜62・y 60〜68・z 0〜3。地図の位置は口 F の drawn.hides(手順 MW)、3D の枠線は口 HO で読む。
test.describe('地図棟', () => {
  type MapHide = NonNullable<FloorMapProbe['drawn']>['hides'][number];
  let fake: FakeIvion | null = null;
  let app: AppHandle | null = null;
  test.afterEach(async () => {
    await app?.cleanup();
    app = null;
    await fake?.stop();
    fake = null;
  });

  const mapProbe = (a: AppHandle): Promise<FloorMapProbe | null> => a.page.evaluate(`${R}.floorMap()`) as Promise<FloorMapProbe | null>;
  const mapHides = async (a: AppHandle): Promise<readonly MapHide[]> => (await mapProbe(a))?.drawn?.hides ?? [];
  const outlines = async (a: AppHandle) => (await hv(a)).outlines;
  const verticesOf = (a: AppHandle): [number, number][] => dollhouseVolumes(a, MAP_SITE_ID)?.[0]?.vertices ?? [];
  const shifted = (v: readonly (readonly number[])[], dx: number): [number, number][] => v.map((p) => [p[0]! + dx, p[1]!]);

  async function launchMapSite(caseId: string): Promise<AppHandle> {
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
    await afterOpen(a);
    return a;
  }

  /** 地図の立体(1 個目)の中心の px と、1 m あたりの px。 */
  async function mapShape(a: AppHandle, widthM: number): Promise<{ cx: number; cy: number; pxPerM: number }> {
    let hides: readonly MapHide[] = [];
    await expect.poll(async () => (hides = await mapHides(a)).length).toBe(1);
    const h = hides[0]!;
    const xs = h.points.map((p) => p[0]);
    return { cx: xs.reduce((s, v) => s + v, 0) / xs.length, cy: h.points.reduce((s, p) => s + p[1], 0) / h.points.length, pxPerM: (Math.max(...xs) - Math.min(...xs)) / widthM };
  }

  async function mapDrag(a: AppHandle, from: { x: number; y: number }, to: { x: number; y: number }, before?: () => Promise<void>): Promise<void> {
    const r = (await a.testId('floor-map-canvas').boundingBox())!;
    await a.page.mouse.move(r.x + from.x, r.y + from.y);
    await a.page.mouse.down();
    for (let i = 1; i <= 10; i++) await a.page.mouse.move(r.x + from.x + ((to.x - from.x) * i) / 10, r.y + from.y + ((to.y - from.y) * i) / 10);
    if (before !== undefined) await before();
    await a.page.mouse.up();
  }

  async function moveToCanvas(a: AppHandle): Promise<void> {
    const b = (await a.testId('view-canvas').boundingBox())!;
    await a.page.mouse.move(b.x + b.width - 30, b.y + 30);
    await a.page.waitForTimeout(500);
  }

  async function mapClick(a: AppHandle, x: number, y: number): Promise<void> {
    const r = (await a.testId('floor-map-canvas').boundingBox())!;
    await a.page.mouse.click(r.x + x, r.y + y);
  }

  test('FT-4404 2D フロアマップに立体の断面が描かれ、内側のクリックで選ばれ、ドラッグで動かすと 3D 表示の消える範囲も動く', async () => {
    test.setTimeout(6 * 60_000);
    const a = await launchMapSite('FT-4404');
    const pre = await hfColors(a);
    const { v0 } = await stepHM(a);
    const W = rectOf(v0.vertices).w;
    // 1.
    const c1 = await hfColors(a);
    const s0 = await mapShape(a, W);
    await mapClick(a, s0.cx, s0.cy);
    await a.page.waitForTimeout(500);
    const cls1 = (await a.testId('hide-volume-row').getAttribute('class')) ?? '';
    await a.shot('selected');
    // 2〜3.
    let during: [number, number][] = [];
    await mapDrag(a, { x: s0.cx, y: s0.cy }, { x: s0.cx + 11 * s0.pxPerM, y: s0.cy }, async () => { during = verticesOf(a); });
    await expect.poll(() => nearXY(verticesOf(a), shifted(v0.vertices, 11), 0.5), { timeout: 15_000 }).toBe(true);
    const moved = verticesOf(a);
    const c3 = await hfColors(a);
    await a.shot('moved');
    await a.testId('floor-map').screenshot({ path: join(a.shotDir, 'floor-map-moved.png') });
    // 4.
    const s1 = await mapShape(a, W);
    await mapDrag(a, { x: s1.cx, y: s1.cy }, { x: s1.cx - 5 * s1.pxPerM, y: s1.cy }, async () => { await a.page.keyboard.press('Escape'); });
    await a.waitSettled();
    await a.page.waitForTimeout(500);
    const escaped = verticesOf(a);
    const c4 = await hfColors(a);
    log('FT-4404', { pre, v0, c1, cls1, during, moved, c3, escaped, c4, pxPerM: s0.pxPerM });
    expect.soft(pre.green).toBeGreaterThan(0);
    expect.soft(pre.red).toBeGreaterThan(0);
    expect.soft(c1.green).toBe(0);
    expect.soft(c1.red).toBeGreaterThan(0);
    expect.soft(cls1).toMatch(/current/);
    expect.soft(nearXY(during, v0.vertices, 0.01)).toBe(true);
    expect.soft(nearXY(moved, shifted(v0.vertices, 11), 0.5)).toBe(true);
    expect.soft(c3.green).toBeGreaterThan(0);
    expect.soft(c3.red).toBe(0);
    expect.soft(nearXY(escaped, moved, 0.01)).toBe(true);
    expect.soft(c4.green).toBeGreaterThan(0);
    expect.soft(c4.red).toBe(0);
  });

  test('FT-4406 3D 表示に立体の枠線が点群の上に常時描かれ、入切と選択で見た目が変わり、2D フロアマップで動かすと枠線も付いて動き、削除で消える', async () => {
    test.setTimeout(6 * 60_000);
    const a = await launchMapSite('FT-4406');
    const o0 = await outlines(a);
    const { q, v0 } = await stepHM(a);
    const W = rectOf(v0.vertices).w;
    // 選択を外す: 地図の立体の外でパノラマの印から離れた所(立体の右下)。
    const s0 = await mapShape(a, W);
    await mapClick(a, s0.cx + 13 * s0.pxPerM, s0.cy + 5 * s0.pxPerM);
    await expect(a.testId('hide-volume-row')).not.toHaveClass(/current/);
    await expect.poll(async () => (await outlines(a))[0]?.halo ?? null).toBe(false);
    const o1 = await outlines(a);
    // 2.
    await a.testId('view-fit').click();
    await a.waitSettled();
    await waitStill(a);
    await a.shot('outline');
    const px = await project(a, [q[0] + 1, 66, q[2]]);
    const hit: PickProbe | null = px === null ? null : await pickAt(a, px);
    // 3.
    await a.testId('hide-volume-toggle').click();
    // 押した後もマウスが行の上に残ると、行のホバーで枠線がマゼンタになる(FT-4425 の振る舞い)。読む前に 3D 表示の上へ外す。
    await moveToCanvas(a);
    await expect.poll(async () => (await outlines(a))[0]?.dashed ?? null).toBe(true);
    const o3 = await outlines(a);
    // 4.
    await a.testId('hide-volume-toggle').click();
    await a.testId('hide-volume-name').dblclick();
    await moveToCanvas(a);
    await expect.poll(async () => (await outlines(a))[0]?.halo ?? null).toBe(true);
    const o4 = await outlines(a);
    await expect.poll(async () => (await mapHides(a))[0]?.selected ?? null).toBe(true);
    // 5.
    const s1 = await mapShape(a, W);
    await mapDrag(a, { x: s1.cx, y: s1.cy }, { x: s1.cx + 11 * s1.pxPerM, y: s1.cy });
    await expect.poll(() => nearXY(verticesOf(a), shifted(v0.vertices, 11), 0.5), { timeout: 15_000 }).toBe(true);
    await a.waitSettled();
    const o5 = await outlines(a);
    await a.shot('moved');
    // 6.
    await a.testId('hide-volume-row-check').check();
    await a.testId('hide-volume-delete-selected').click();
    await a.testId('dialog-confirm').click();
    await expect(a.testId('hide-volume-row')).toHaveCount(0);
    await expect.poll(async () => (await outlines(a)).length).toBe(0);
    const o6 = await outlines(a);
    log('FT-4406', { o0, v0, o1, px, hit, o3, o4, o5, o6 });
    const want = [...v0.vertices.map(([x, y]) => [x, y, v0.bottom]), ...v0.vertices.map(([x, y]) => [x, y, v0.top])];
    const near3 = (got: readonly (readonly number[])[], dx: number, tol: number): boolean => got.length === want.length && got.every((p, i) => Math.abs(p[0]! - (want[i]![0]! + dx)) <= tol && Math.abs(p[1]! - want[i]![1]!) <= tol && Math.abs(p[2]! - want[i]![2]!) <= 0.01);
    expect.soft(o0).toHaveLength(0);
    expect.soft(o1).toHaveLength(1);
    expect.soft(o1[0]).toMatchObject({ segments: 12, color: 0xe5534b, widthPx: 2, dashed: false, halo: false });
    expect.soft(near3(o1[0]?.points ?? [], 0, 0.01)).toBe(true);
    expect.soft(hit?.kind).toBe('cloud');
    expect.soft(o3).toHaveLength(1);
    expect.soft(o3[0]).toMatchObject({ segments: 12, color: 0xe5534b, widthPx: 1.5, dashed: true, halo: false });
    expect.soft(o4[0]).toMatchObject({ widthPx: 3, dashed: false, halo: true });
    expect.soft(o5[0]?.segments).toBe(12);
    expect.soft(near3(o5[0]?.points ?? [], 11, 0.5)).toBe(true);
    expect.soft(o6).toHaveLength(0);
  });
});
