// スペースクリアの効き目・入切・保存・枠線(機能設計 §62、試験仕様 test-functional/hide-volume.yml の FT-4400〜FT-4406。共通の手順は §2.20)。
// FT-4400・FT-4401・FT-4402・FT-4405 はドールハウス棟で、前のケースの状態を引き継ぐので 1 つの起動を直列に使う。FT-4403・FT-4406 はドールハウス棟の別の起動。
// 2026-11-09 に FT-4404(2D フロアマップの立体)を撤去し(後継は hide-volume-4.spec.ts の FT-4446)、FT-4406 を形状の表示のトグルの枠線へ書き直した(タスク 20261109-site-vantage-hide-volume-mmview2-parity)。
// 2026-11-08 に、置き方を平面図の多角形の描画から 3D 表示の矩形と操作パネル(手順 HA / HD / HM)へ書き直した(タスク 20261108-site-vantage-hide-volume-mmview2-ops)。
import { expect, test } from '@playwright/test';
import type { PickProbe } from '../src/shared/test-probe.ts';
import type { FakeIvion } from './fake-ivion/server.ts';
import { pickAt, project } from './physics-helpers.ts';
import type { AppHandle } from './support/app.ts';
import { waitStill } from './support/ft.ts';
import {
  CORNER, ariaDisabled, dollhouseVolumes, hfAll, hfColors, hv, log, mode, mustSession, nearXY, op, pagePx, pickNear, pressed, rectOf, reopen, rowPart, rowVertexCount, session, setRowToggle,
  startDollhouse, stepHD, stepHM, stepHR, tooltip, topView,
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

  test('FT-4400 3D 表示で矩形を置き、角と上面の垂直変形の取っ手で緑の壁を囲んで保存すると、緑の点が描かれず赤は残り、描いている点の数は変わらない', async () => {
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
    const t0 = { remove: await pressed(rowPart(a, 0, 'hide-volume-toggle')), outline: await pressed(rowPart(a, 0, 'hide-volume-outline-toggle')) };
    await setRowToggle(a, 0, 'hide-volume-toggle', true);
    const c3 = await hfAll(a);
    await a.shot('hidden');
    log('FT-4400', { c1, hm, rows, name, s3, t0, c3 });
    expect.soft(c1.green).toBeGreaterThan(0);
    expect.soft(c1.red).toBeGreaterThan(0);
    expect.soft(hm.name).toBe(NAME1);
    expect.soft(hm.shape).toBe('rect');
    expect.soft(rows).toBe(1);
    expect.soft(name).toBe(NAME1);
    expect.soft(s3).toBeNull();
    expect.soft(t0, '保存した行は除去・形状の表示とも切り(手順 HM)').toEqual({ remove: false, outline: false });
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
    expect.soft(tip4).toBe('形が条件を満たしていません');
    expect.soft(s5.saveBlock).toBe('invalidShape');
    expect.soft(tip5).toBe('形が条件を満たしていません');
    expect.soft(rows).toBe(0);
  });
});

// ---- FT-4406(ドールハウス棟の別の起動)----
test.describe('枠線', () => {
  let fake: FakeIvion | null = null;
  let app: AppHandle | null = null;
  test.afterEach(async () => {
    await app?.cleanup();
    app = null;
    await fake?.stop();
    fake = null;
  });

  const outlines = async (a: AppHandle) => (await hv(a)).outlines;
  async function moveToCanvas(a: AppHandle): Promise<void> {
    const b = (await a.testId('view-canvas').boundingBox())!;
    await a.page.mouse.move(b.x + b.width - 30, b.y + 30);
    await a.page.waitForTimeout(500);
  }

  test('FT-4406 形状の表示を入れた立体の枠線が水色の 1.5 px で描かれ、除去の入切では変わらず、編集で形を直すと付いて動き、形状の表示を切る・削除すると消える', async () => {
    test.setTimeout(6 * 60_000);
    const s = await startDollhouse('FT-4406');
    fake = s.fake;
    app = s.app;
    const a = app;
    await stepHR(a, fake);
    // 1.
    const o0 = await outlines(a);
    const { q, v0 } = await stepHM(a);
    const o1a = await outlines(a);
    await setRowToggle(a, 0, 'hide-volume-outline-toggle', true);
    await moveToCanvas(a);
    const o1 = await outlines(a);
    // 2.
    await a.testId('view-fit').click();
    await a.waitSettled();
    await waitStill(a);
    await a.shot('outline');
    const px = await project(a, [q[0] + 1, 66, q[2]]);
    const hit: PickProbe | null = px === null ? null : await pickAt(a, px);
    await topView(a, 'FT-4406 手順 2');
    // 3.
    await setRowToggle(a, 0, 'hide-volume-toggle', true);
    await moveToCanvas(a);
    const o3a = await outlines(a);
    await setRowToggle(a, 0, 'hide-volume-toggle', false);
    await moveToCanvas(a);
    const o3b = await outlines(a);
    // 4.
    await a.testId('hide-volume-edit').click();
    await expect.poll(async () => (await session(a))?.placed ?? null).toBe(true);
    // 編集に入った直後はハンドルの画面位置が次の描画まで決まらない(口 hideVolume の handles が空)。出るまで待つ(結果ファイルの common_causes[19])。
    await expect.poll(async () => (await hv(a)).handles.length, { timeout: 10_000 }).toBeGreaterThan(0);
    await stepHD(a, CORNER.pp, [q[0] + 2, 68.5, q[2]]);
    await op(a, 'hide-volume-save').click();
    await expect.poll(async () => await session(a)).toBeNull();
    await moveToCanvas(a);
    const o4 = await outlines(a);
    // 5.
    await setRowToggle(a, 0, 'hide-volume-outline-toggle', false);
    await moveToCanvas(a);
    const o5a = await outlines(a);
    await setRowToggle(a, 0, 'hide-volume-outline-toggle', true);
    await a.testId('hide-volume-row-check').check();
    await a.testId('hide-volume-delete-selected').click();
    await a.testId('dialog-confirm').click();
    await expect(a.testId('hide-volume-row')).toHaveCount(0);
    await a.page.waitForTimeout(300);
    const o5b = await outlines(a);
    log('FT-4406', { o0, v0, o1a, o1, px, hit, o3a, o3b, o4, o5a, o5b });
    const want = [...v0.vertices.map(([x, y]) => [x, y, v0.bottom]), ...v0.vertices.map(([x, y]) => [x, y, v0.top])];
    const near3 = (got: readonly (readonly number[])[], tol: number, dxOf: (i: number) => number = () => 0): boolean =>
      got.length === want.length && got.every((p, i) => Math.abs(p[0]! - (want[i]![0]! + dxOf(i))) <= tol && Math.abs(p[1]! - want[i]![1]!) <= tol && Math.abs(p[2]! - want[i]![2]!) <= 0.01);
    const CYAN = 0x00e5ff;
    expect.soft(o0).toHaveLength(0);
    expect.soft(o1a).toHaveLength(0);
    expect.soft(o1).toHaveLength(1);
    expect.soft(o1[0]).toMatchObject({ segments: 12, color: CYAN, widthPx: 1.5 });
    expect.soft(near3(o1[0]?.points ?? [], 0.01)).toBe(true);
    expect.soft(hit?.kind).toBe('cloud');
    for (const o of [o3a, o3b]) {
      expect.soft(o).toHaveLength(1);
      expect.soft(o[0]).toMatchObject({ segments: 12, color: CYAN, widthPx: 1.5 });
      expect.soft(JSON.stringify(o[0]?.points)).toBe(JSON.stringify(o1[0]?.points));
    }
    expect.soft(o4).toHaveLength(1);
    expect.soft(o4[0]?.color).toBe(CYAN);
    // x の大きい側(頂点 1・2 と上面の 5・6)が +1 m。
    expect.soft(near3(o4[0]?.points ?? [], 0.05, (i) => ([1, 2, 5, 6].includes(i) ? 1 : 0))).toBe(true);
    expect.soft(o5a).toHaveLength(0);
    expect.soft(o5b).toHaveLength(0);
  });
});
