// 機能試験 FT-1400〜FT-1411(test-functional/bim-residual.yml。部材の残りの点群のオブジェクト化)。共通の手順は test-functional.md §2.11(箱つきの部屋 Room+ 棟・環境 I・手順 R / F / V / O・口 R / B・記録・箱 A〜C・保存のダイアログ・IFC / GLB の読み)。
// 環境 I(cpu の形で inference/.venv の本物の推論の部品)で流す。部屋の点の間隔は SPACING(定義は 5 mm。見本 bim-residual.spec.ts は 2 cm)。
// 当てはめとオブジェクト化は 1 本の test で 1 回ずつ起こし、同じ結果で見られるケースを束ねる(題の ID が主のケース。束ねたケースは test の前のコメントに書く)。
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { BIM_FLOOR_NAME } from './fake-ivion/bim-room.ts';
import { WAIT_MS } from './support/app.ts';
import { BIM_RUN_WAIT_MS, approveRows, bimLayer, bimRun, fitFloor, objectifyFloor, openRoom, printSidecarLog, relaunchAndOpen } from './support/bim.ts';
import {
  type BimCase,
  type BoxName,
  type Member,
  BOXES,
  allKinds,
  back,
  boxContains,
  check,
  confirmDialog,
  exportAs,
  globalIds,
  kindChip,
  objectIn,
  ofKind,
  onlyKinds,
  pressRow,
  readGlb,
  readIfc,
  record,
  relOf,
  row,
  setChip,
  startBimCase,
  stubSave,
  wallOf,
} from './support/bim-ft.ts';
import { D, shotOf, waitStill } from './support/ft.ts';

const SPACING = Number(process.env['SV_FT_BIM_SPACING'] ?? '0.02');
const RUN_MS = 40 * 60_000;

let cur: BimCase | null = null;

test.afterEach(async ({}, info) => {
  if (cur !== null && info.status !== info.expectedStatus) {
    for (const l of cur.app.consoleLines.filter((x) => /error/i.test(x)).slice(0, 20)) console.log(`console: ${l.slice(0, 400)}`);
    printSidecarLog(cur.workDir);
  }
  await cur?.app.cleanup();
  await cur?.fake.stop();
  cur = null;
});

async function settle(c: BimCase): Promise<void> {
  await c.app.waitSettled();
  await waitStill(c.app);
}
const objects = async (c: BimCase): Promise<Member[]> => ofKind((await record(c)).members, 'object');
const stateOf = async (c: BimCase, id: string): Promise<string | undefined> => (await record(c)).members.find((m) => m.id === id)?.state;

/** 記録に属するファイルの置き場(user-data/model3d/placements/<インスタンス>/models/<サイト ID>/site-bim/)で file を探す。 */
function bimFile(c: BimCase, file: string): string | null {
  const root = join(c.app.userData, 'model3d', 'placements');
  if (!existsSync(root)) return null;
  for (const inst of readdirSync(root)) {
    const p = join(root, inst, 'models', String(c.siteId), 'site-bim', file);
    if (existsSync(p)) return p;
  }
  return null;
}

/** 手順 R(Room+ 棟)・F・V(・O)。 */
async function prepared(id: string, o: { objectify: boolean }): Promise<BimCase> {
  const c = await startBimCase(id, { objects: true, spacing: SPACING });
  await openRoom(c.app, c.siteName);
  await fitFloor(c.app);
  const ids = (await record(c)).members.map((m) => m.id);
  await approveRows(c.app, ids);
  await expect.poll(async () => (await record(c)).members.every((m) => m.state === 'approved'), { timeout: WAIT_MS }).toBe(true);
  for (const i of ids) await check(c, i, false);
  if (o.objectify) await objectifyFloor(c.app);
  return c;
}

function boxes(c: BimCase, ms: readonly Member[]): Record<BoxName, Member> {
  const out = {} as Record<BoxName, Member>;
  for (const n of ['A', 'B', 'C'] as const) {
    const m = objectIn(c, ms, n);
    expect(m, `箱 ${n} のオブジェクト`).toBeDefined();
    out[n] = m!;
  }
  return out;
}

// 束ねたケース: FT-1400(押せる条件)・FT-1401(オブジェクト化と記録)・FT-1402(3D・一覧・詳細・印)。
test('FT-1400 範囲に部材が無い間は「残りをオブジェクト化」を押せず、当てはめた後に押せる(FT-1401・FT-1402 を束ねる)', async () => {
  test.setTimeout(RUN_MS);
  cur = await startBimCase('ft-1400', { objects: true, spacing: SPACING });
  const c = cur;
  const a = c.app;
  const rel = relOf(c);
  await openRoom(a, c.siteName);

  // ---- FT-1400 ----
  const details = a.testId('bim-objectify');
  if ((await details.getAttribute('open')) === null) await details.locator('summary').click();
  await a.testId('bim-object-range').selectOption('floor:0');
  await expect(a.testId('bim-object-run')).toBeDisabled();
  await expect(a.testId('bim-object-run-block')).toHaveText('範囲に使う部材がありません。先に部材を当てはめてください');
  await expect(a.testId('bim-object-labels')).toHaveText('ラベルなし(名前はオブジェクト n)');
  await fitFloor(a);
  await a.testId('bim-object-range').selectOption('floor:0');
  await expect(a.testId('bim-object-run')).toBeEnabled();
  expect(await a.testId('bim-object-run-block').count()).toBe(0);

  // ---- FT-1401 ----
  const ids = (await record(c)).members.map((m) => m.id);
  await approveRows(a, ids);
  await expect.poll(async () => (await record(c)).members.every((m) => m.state === 'approved'), { timeout: WAIT_MS }).toBe(true);
  for (const i of ids) await check(c, i, false);
  const m0 = (await record(c)).members.map((m) => ({ id: m.id, state: m.state, params: m.params }));
  await settle(c);
  const s0 = (await shotOf(a)).image;
  await a.testId('bim-object-range').selectOption('floor:0');
  await a.testId('bim-object-run').click();
  await confirmDialog(c, 1_000);
  const seen: string[] = [];
  const t0 = Date.now();
  while ((await a.testId('bim-object-result').count()) === 0 && Date.now() - t0 < BIM_RUN_WAIT_MS) {
    if ((await a.testId('bim-object-progress').count()) > 0) {
      const t = (await a.testId('bim-object-progress').innerText().catch(() => '')).split('\n')[0]!.trim();
      if (t !== '') seen.push(t);
    }
    await a.page.waitForTimeout(100);
  }
  await expect.poll(async () => (await bimRun(a))?.state, { timeout: WAIT_MS }).toBe('idle');
  const uniq = seen.filter((s, i) => s !== seen[i - 1]);
  console.log(`objectify ${((Date.now() - t0) / 1000).toFixed(0)} 秒: ${JSON.stringify(uniq)}`);
  const firstOf = (s: string) => uniq.findIndex((x) => x.startsWith(s));
  // 段の名前は手順の 1 秒ごとより細かく(0.1 秒ごと)読む。短い段は見えないことがあるので、見えた段の順と面張りが見えたことを確かめる。
  const order = ['読み取り', '点の除去', '塊の分割', '面張り'].map(firstOf).filter((i) => i >= 0);
  for (const s of ['読み取り', '点の除去', '塊の分割']) if (firstOf(s) < 0) test.info().annotations.push({ type: 'note', description: `FT-1401: ${s}の段が 0.1 秒ごとの読みに現れなかった` });
  expect(firstOf('面張り'), JSON.stringify(uniq)).toBeGreaterThanOrEqual(0);
  for (let i = 1; i < order.length; i++) expect(order[i]!).toBeGreaterThan(order[i - 1]!);
  const clusters = uniq.map((s) => /塊 (\d+) \/ (\d+)/.exec(s)).filter((m) => m !== null).map((m) => [Number(m![1]), Number(m![2])]);
  expect(clusters.length).toBeGreaterThan(0);
  expect.soft(clusters.every(([, t]) => t === 3), `塊の総数 ${JSON.stringify(clusters.at(-1))}`).toBe(true);
  expect(Math.max(...clusters.map(([d]) => d!))).toBeGreaterThanOrEqual(clusters.at(-1)![1]! - 1);
  await expect(a.testId('bim-object-progress')).toHaveCount(0);
  const rec = await record(c);
  const objs = ofKind(rec.members, 'object');
  console.log(`objects: ${JSON.stringify(objs.map((o) => ({ c: o.box!.center.map((v, i) => rel([v], 0) * 0 + (v - c.room.dump.meta.origin[i]!)).map((v) => v.toFixed(2)), s: o.box!.size.map((v) => v.toFixed(2)), t: o.touching, p: o.points })))}`);
  // 箱 A〜C のほかに、壁の開口の脇などの説明されない点からオブジェクトができる(2026-11-08 の環境 I で 2 cm は 6 件)。数は soft で見て、以降は箱 A〜C で判定する。
  expect.soft(objs.length, `kind object の数(期待 3)`).toBe(3);
  const nObj = objs.length;
  expect(objs.every((o) => o.state === 'candidate' && o.name === null && (o as unknown as { nameCandidate: unknown }).nameCandidate === null)).toBe(true);
  expect(new Set(objs.map((o) => o.id)).size).toBe(nObj);
  expect(rec.members.filter((m) => m.kind !== 'object').map((m) => ({ id: m.id, state: m.state, params: m.params }))).toEqual(m0);
  const bx = boxes(c, rec.members);
  for (const n of ['A', 'B', 'C'] as const) {
    const o = bx[n];
    for (let i = 0; i < 3; i++) {
      expect.soft(Math.abs(o.box!.center[i]! - c.room.dump.meta.origin[i]! - BOXES[n].center[i]!), `箱 ${n} の中心 ${i}`).toBeLessThanOrEqual(0.05);
      // 外接箱の角が ±90° に近ければ x と y の辺が入れ替わって同じ箱を表す。
      const swap = Math.abs(Math.sin(o.box!.yaw)) > Math.SQRT1_2 && i < 2;
      expect.soft(Math.abs(o.box!.size[swap ? 1 - i : i]! - BOXES[n].size[i]!), `箱 ${n} の辺 ${i}(角 ${o.box!.yaw.toFixed(3)})`).toBeLessThanOrEqual(0.05);
    }
    expect(o.points!).toBeGreaterThanOrEqual(500);
  }
  const floor = ofKind(rec.members, 'floor')[0]!;
  const west = wallOf(c, rec.members, 'west')!;
  expect(bx.A.touching).toEqual([floor.id]);
  expect(bx.B.touching).toEqual([floor.id]);
  expect(bx.C.touching).toEqual([west.id]);
  const res = await a.testId('bim-object-result').innerText();
  console.log(`result: ${res}`);
  expect.soft(res).toMatch(/^新しい候補 3 件・置き換えた候補 0 件・同じ物で作らなかった 0 件。外した説明済みの点 [1-9][\d,]*・捨てた塊 \d+\([\d,]+ 点\)・飛ばした塊 0$/);
  for (const o of objs) {
    for (const ref of [o.mesh, o.marks] as { file: string; size: number }[]) {
      const p = bimFile(c, ref.file);
      expect(p, ref.file).not.toBeNull();
      expect(statSync(p!).size).toBe(ref.size);
    }
  }
  expect(rec.runs[0].kind).toBe('objects');
  expect(Object.keys(rec.runs[0].conditions).length).toBeGreaterThan(0);
  expect(Object.keys(rec.runs[0].stats).length).toBeGreaterThan(0);

  // ---- FT-1402 ----
  await settle(c);
  const s1 = (await shotOf(a)).image;
  expect(D(s0, s1)).toBeGreaterThan(0);
  const L = (await bimLayer(a))!;
  expect(L.objects).toBe(nObj);
  expect(L.triangles).toBeGreaterThanOrEqual(1);
  expect.soft(L.triangles, '三角形の数(オブジェクト 3 件で 9,000 以下)').toBeLessThanOrEqual(3_000 * nObj);
  await setChip(kindChip(c, 'オブジェクト'), false);
  await expect.poll(async () => (await bimLayer(a))?.objects).toBe(0);
  await setChip(kindChip(c, 'オブジェクト'), true);
  await expect.poll(async () => (await bimLayer(a))?.objects).toBe(nObj);
  await onlyKinds(c, ['オブジェクト']);
  await expect(a.testId('bim-member-row')).toHaveCount(nObj);
  for (const o of objs) {
    const t = (await row(c, o.id).innerText()).replace(/\s+/g, ' ');
    expect(t).toContain(`オブジェクト ${o.seq}`);
    expect(await row(c, o.id).locator('.dims').innerText()).toMatch(/^[\d.]+ m × [\d.]+ m × [\d.]+ m$/);
    expect(await row(c, o.id).locator('.mark').count()).toBe(0);
    expect(t).toContain('候補');
  }
  await pressRow(c, bx.A.id);
  await settle(c);
  const s2 = (await shotOf(a)).image;
  expect(D(s1, s2)).toBeGreaterThan(0);
  await expect(a.testId('bim-object-name')).toHaveValue('');
  await expect(a.testId('bim-object-name')).toHaveAttribute('placeholder', `オブジェクト ${bx.A.seq}`);
  expect(await a.testId('bim-object-candidate').count()).toBe(0);
  const boxText = await a.testId('bim-object-box').innerText();
  expect(boxText).toMatch(/中心 -?[\d.]+\.\d{3}, -?[\d.]+\.\d{3}, -?[\d.]+\.\d{3} m/);
  expect(boxText).toMatch(/3 辺 [\d]+\.\d{3} × [\d]+\.\d{3} × [\d]+\.\d{3} m/);
  expect(boxText).toMatch(/角 -?\d+\.\d°/);
  await expect(a.testId('bim-object-touching')).toHaveCount(1);
  await expect(a.testId('bim-object-touching')).toHaveText(`床 ${floor.seq}`);
  const ev = await a.testId('bim-object-evidence').innerText();
  console.log(`evidence: ${ev}`);
  for (const r of [/確度/, /点/, /名前の候補のラベルの割合 —/, /補った面の割合 \d+ %/, /膜/, /面張りの深さ \d+/, /作った実行/]) expect(ev).toMatch(r);
  expect(await a.testId('bim-residual').count()).toBe(0);
  for (const k of ['far', 'filled', 'suspect']) await expect(a.testId(`bim-object-mark-${k}`).locator('input[type="checkbox"]')).not.toBeChecked();
  expect(await a.page.locator('[data-testid^="bim-object-mark-"]').count()).toBe(3);
  await a.testId('bim-object-mark-filled').locator('input[type="checkbox"]').check();
  await a.page.waitForTimeout(2_000);
  const s3 = (await shotOf(a)).image;
  await a.testId('bim-object-mark-filled').locator('input[type="checkbox"]').uncheck();
  await a.page.waitForTimeout(2_000);
  const s4 = (await shotOf(a)).image;
  console.log(`marks D: s2-s3 ${D(s2, s3).toFixed(3)} s2-s4 ${D(s2, s4).toFixed(3)}`);
  expect(D(s2, s3)).toBeGreaterThan(0);
  expect(D(s2, s4)).toBeLessThanOrEqual(0.5);
  await a.testId('bim-object-touching').click();
  await expect(a.testId('bim-detail')).toHaveAttribute('data-id', floor.id, { timeout: WAIT_MS });
});

// 束ねたケース: FT-1403(名前)・FT-1404(状態・まとめて承認・削除)。
test('FT-1403 オブジェクトの名前を直すと一覧と詳細にすぐ効いて人が直したになり、空にすると名前が無しに戻る(FT-1404 を束ねる)', async () => {
  test.setTimeout(RUN_MS);
  cur = await prepared('ft-1403', { objectify: true });
  const c = cur;
  const a = c.app;
  const bx = boxes(c, (await record(c)).members);
  const i0 = (await objects(c)).map((o) => o.id).sort();

  // ---- FT-1403 ----
  await pressRow(c, bx.A.id);
  await a.testId('bim-object-name').fill('棚');
  await a.testId('bim-object-name').press('Enter');
  await expect(a.testId('bim-object-detail')).toContainText('人が直した');
  await expect.poll(async () => (await record(c)).members.find((m) => m.id === bx.A.id)?.name).toBe('棚');
  const ra = (await record(c)).members.find((m) => m.id === bx.A.id)!;
  expect(ra.state).toBe('edited');
  await back(c);
  await expect(row(c, bx.A.id).locator('.mname')).toHaveText('棚');
  await pressRow(c, bx.A.id);
  await a.testId('bim-object-name').fill('');
  await a.testId('bim-object-name').blur();
  await expect.poll(async () => (await record(c)).members.find((m) => m.id === bx.A.id)?.name).toBeNull();
  await expect(a.testId('bim-object-name')).toHaveAttribute('placeholder', `オブジェクト ${bx.A.seq}`);
  await expect(a.testId('bim-object-name')).toHaveValue('');
  await back(c);
  await expect(row(c, bx.A.id).locator('.mname')).toHaveText(`オブジェクト ${bx.A.seq}`);

  // ---- FT-1404(FT-1403 で箱 A が人が直したになっているので、候補へ戻してから始める) ----
  await pressRow(c, bx.A.id);
  if ((await stateOf(c, bx.A.id)) !== 'candidate') {
    await a.testId('bim-op-revert').click();
    await expect.poll(() => stateOf(c, bx.A.id)).toBe('candidate');
  }
  for (const [op, label, state] of [['approve', '承認', 'approved'], ['revert', '候補', 'candidate'], ['reject', '却下', 'rejected'], ['revert', '候補', 'candidate']] as const) {
    await a.testId(`bim-op-${op}`).click();
    await expect(a.testId('bim-object-detail')).toContainText(label);
    await expect.poll(() => stateOf(c, bx.A.id)).toBe(state);
  }
  await back(c);
  await check(c, bx.B.id);
  await check(c, bx.C.id);
  await a.testId('bim-bulk').getByRole('button', { name: '承認', exact: true }).click();
  await expect.poll(async () => [await stateOf(c, bx.B.id), await stateOf(c, bx.C.id)]).toEqual(['approved', 'approved']);
  expect((await objects(c)).map((o) => o.id).sort()).toEqual(i0);
  await check(c, bx.B.id, false);
  await check(c, bx.C.id, false);
  const cRef = (await record(c)).members.find((m) => m.id === bx.C.id)! as unknown as { mesh: { file: string }; marks: { file: string } };
  await pressRow(c, bx.C.id);
  await a.testId('bim-op-delete').click();
  const body = await confirmDialog(c);
  console.log(`delete: ${body}`);
  // 詳細の「消す」は確かめを出さない(機能設計 §17.10.4 で確かめるのは「選んだ部材を消す」「全部材を消す」)。
  await expect.poll(async () => (await record(c)).members.some((m) => m.id === bx.C.id)).toBe(false);
  expect((await objects(c)).map((o) => o.id).sort()).toEqual(i0.filter((id) => id !== bx.C.id));
  expect(bimFile(c, cRef.mesh.file)).toBeNull();
  expect(bimFile(c, cRef.marks.file)).toBeNull();
});

// 束ねたケース: FT-1405(つなぐ)・FT-1406(分ける)。
test('FT-1405 2 つのオブジェクトをつなぐと、先にチェックしたほうの ID で 1 つになりメッシュが張り直されて人が直したになる(FT-1406 を束ねる)', async () => {
  test.setTimeout(RUN_MS);
  cur = await prepared('ft-1405', { objectify: true });
  const c = cur;
  const a = c.app;
  const bx = boxes(c, (await record(c)).members);
  const oa = bx.A as unknown as Member & { mesh: { file: string } };
  const ob = bx.B as unknown as Member & { mesh: { file: string } };
  const oc = JSON.stringify(bx.C);
  const n0 = (await objects(c)).length;

  // ---- FT-1405 ----
  await onlyKinds(c, ['オブジェクト']);
  await check(c, oa.id);
  await check(c, ob.id);
  await expect(a.testId('bim-join')).toBeEnabled();
  await a.testId('bim-join').click();
  const seen: string[] = [];
  const t0 = Date.now();
  await a.page.waitForTimeout(200);
  while (Date.now() - t0 < BIM_RUN_WAIT_MS) {
    if ((await a.testId('bim-object-progress').count()) > 0) seen.push(await a.testId('bim-object-progress').innerText().catch(() => ''));
    const r = await bimRun(a);
    if (r?.state === 'idle' && Date.now() - t0 > 2_000) break;
    await a.page.waitForTimeout(300);
  }
  console.log(`join progress: ${JSON.stringify([...new Set(seen)])}`);
  expect(seen.some((s) => s.includes('張り直しています'))).toBe(true);
  const objs = await objects(c);
  expect(objs.length).toBe(n0 - 1);
  expect(objs.some((o) => o.id === ob.id)).toBe(false);
  const oj = objs.find((o) => o.id === oa.id)!;
  expect(oj.seq).toBe(oa.seq);
  expect(oj.state).toBe('edited');
  expect(boxContains(c, oj, 'A') && boxContains(c, oj, 'B')).toBe(true);
  expect((oj as unknown as { mesh: { file: string } }).mesh.file).not.toBe(oa.mesh.file);
  expect(bimFile(c, oa.mesh.file)).toBeNull();
  expect(bimFile(c, ob.mesh.file)).toBeNull();
  await expect.poll(async () => (await bimLayer(a))?.objects).toBe(n0 - 1);
  expect(JSON.stringify(objs.find((o) => o.id === bx.C.id))).toBe(oc);

  // ---- FT-1406 ----
  for (const id of [oa.id]) await check(c, id, false);
  await pressRow(c, oj.id);
  await settle(c);
  const s0 = (await shotOf(a)).image;
  await a.testId('bim-op-split').click();
  await settle(c);
  const s1 = (await shotOf(a)).image;
  expect(D(s0, s1)).toBeGreaterThan(0);
  const orient = await a.testId('bim-split-orientation').evaluate((s: HTMLSelectElement) => s.options[s.selectedIndex]!.text.trim());
  expect(orient).toBe('縦(長い辺に直交)');
  const sides = /表 (\d+) 頂点・裏 (\d+) 頂点/.exec(await a.testId('bim-split-sides').innerText());
  expect(Number(sides![1])).toBeGreaterThanOrEqual(1);
  expect(Number(sides![2])).toBeGreaterThanOrEqual(1);
  await a.testId('bim-split-cancel').click();
  await settle(c);
  const s2 = (await shotOf(a)).image;
  expect(D(s0, s2)).toBeLessThanOrEqual(0.5);
  await a.testId('bim-op-split').click();
  await expect(a.testId('bim-split-run')).toBeEnabled();
  await a.testId('bim-split-run').click();
  await a.page.waitForTimeout(2_000);
  await expect.poll(async () => (await bimRun(a))?.state, { timeout: BIM_RUN_WAIT_MS }).toBe('idle');
  await expect.poll(async () => (await objects(c)).length, { timeout: WAIT_MS }).toBe(n0);
  const after = await objects(c);
  const keep = after.find((o) => o.id === oj.id)!;
  const before = new Set(objs.map((o) => o.id));
  const other = after.find((o) => !before.has(o.id))!;
  expect(other.name).toBeNull();
  expect([keep.state, other.state]).toEqual(['edited', 'edited']);
  expect(keep.points!).toBeGreaterThanOrEqual(other.points!);
  const aIn = [boxContains(c, keep, 'A'), boxContains(c, other, 'A')];
  const bIn = [boxContains(c, keep, 'B'), boxContains(c, other, 'B')];
  expect(aIn.filter(Boolean).length).toBe(1);
  expect(bIn.filter(Boolean).length).toBe(1);
  expect(aIn[0]).not.toBe(bIn[0]);
  await expect.poll(async () => (await bimLayer(a))?.objects).toBe(n0);
});

test('FT-1407 IFC と GLB の書き出しに、承認と人が直したオブジェクトがメッシュの形で部材と一緒に出る', async () => {
  test.setTimeout(RUN_MS);
  cur = await prepared('ft-1407', { objectify: true });
  const c = cur;
  const a = c.app;
  const bx = boxes(c, (await record(c)).members);
  await stubSave(c);
  await check(c, bx.A.id);
  await check(c, bx.C.id);
  await a.testId('bim-bulk').getByRole('button', { name: '承認', exact: true }).click();
  await expect.poll(async () => [await stateOf(c, bx.A.id), await stateOf(c, bx.C.id), await stateOf(c, bx.B.id)]).toEqual(['approved', 'approved', 'candidate']);
  await check(c, bx.A.id, false);
  await check(c, bx.C.id, false);
  await stubSave(c, 'first.ifc');
  const res = await exportAs(c, 'ifc');
  console.log(`export: ${res}`);
  const ifc = readIfc(join(c.workDir, 'out', 'first.ifc'));
  console.log(`ifc: ${JSON.stringify({ errors: ifc.errors, samples: ifc.errorSamples, counts: ifc.counts })}`);
  expect(ifc.errors).toBe(0);
  const proxies = ifc.elements.filter((e) => e.type === 'IfcBuildingElementProxy');
  expect(proxies.length).toBe(2);
  const rec = await record(c);
  const gids = globalIds([bx.A.id, bx.C.id]);
  for (const [i, o] of [bx.A, bx.C].entries()) {
    const e = proxies.find((p) => p.pset['MemberId'] === o.id)!;
    expect(e, `箱 ${['A', 'C'][i]}`).toBeDefined();
    expect(e.name).toBe(`オブジェクト ${o.seq}`);
    expect(e.rep.filter(([t]) => t === 'Tessellation').flatMap(([, items]) => items)).toEqual(['IfcTriangulatedFaceSet']);
    expect(e.storey).toBe(BIM_FLOOR_NAME);
    expect(e.guid).toBe(gids[i]);
    const touching = rec.members.find((m) => m.id === o.id)!.touching!;
    console.log(`pset: ${JSON.stringify(e.pset)}`);
    const tval = Object.entries(e.pset).find(([k]) => /touch|接/i.test(k))?.[1];
    expect(String(tval ?? '').split(/[,;\s]+/).filter((x) => x !== '').sort()).toEqual([...touching].sort());
  }
  expect(proxies.some((p) => p.pset['MemberId'] === bx.B.id)).toBe(false);
  expect(ifc.elements.some((e) => e.type === 'IfcWall')).toBe(true);
  await stubSave(c, 'second.ifc');
  await exportAs(c, 'ifc');
  const ifc2 = readIfc(join(c.workDir, 'out', 'second.ifc'));
  expect(new Set(ifc2.elements.map((e) => e.guid))).toEqual(new Set(ifc.elements.map((e) => e.guid)));
  await stubSave(c, 'room.glb');
  await exportAs(c, 'glb');
  const glb = readGlb(join(c.workDir, 'out', 'room.glb'));
  const nodes = glb.nodes.filter((n) => n.extras?.['memberId'] !== undefined);
  const objNodes = nodes.filter((n) => n.extras!['kind'] === 'object');
  expect(new Set(objNodes.map((n) => n.extras!['memberId']))).toEqual(new Set([bx.A.id, bx.C.id]));
  for (const n of objNodes) expect(glb.meshes[n.mesh!]!.primitives.every((p) => p.attributes['COLOR_0'] !== undefined)).toBe(true);
  expect(nodes.some((n) => n.extras!['kind'] !== 'object')).toBe(true);
});

test('FT-1408 オブジェクトは再起動後も名前・状態・接している部材・メッシュとともに戻る', async () => {
  test.setTimeout(RUN_MS);
  cur = await prepared('ft-1408', { objectify: true });
  const c = cur;
  const a = c.app;
  const ms = (await record(c)).members;
  const bx = boxes(c, ms);
  await pressRow(c, bx.A.id);
  await a.testId('bim-object-name').fill('棚');
  await a.testId('bim-object-name').press('Enter');
  await expect.poll(async () => (await record(c)).members.find((m) => m.id === bx.A.id)?.name).toBe('棚');
  await back(c);
  await check(c, bx.B.id);
  await a.testId('bim-bulk').getByRole('button', { name: '承認', exact: true }).click();
  await expect.poll(() => stateOf(c, bx.B.id)).toBe('approved');
  await check(c, bx.B.id, false);
  const pick = (m: Member) => ({ id: m.id, seq: m.seq, name: m.name, state: m.state, box: m.box, touching: m.touching, mesh: m.mesh });
  const r0 = (await objects(c)).map(pick);
  await settle(c);
  const p0 = (await bimLayer(a))!;
  await relaunchAndOpen(a, c.fake, c.siteName);
  await settle(c);
  expect((await objects(c)).map(pick)).toEqual(r0);
  await expect.poll(async () => { const l = await bimLayer(a); return l === null ? null : [l.objects, l.triangles]; }, { timeout: WAIT_MS }).toEqual([p0.objects, p0.triangles]);
  expect(await a.testId('bim-object-unreadable').count()).toBe(0);
  await expect(row(c, bx.A.id).locator('.mname')).toHaveText('棚');
  await expect(row(c, bx.A.id)).toContainText('人が直した');
  await expect(row(c, bx.B.id)).toContainText('承認');
  await expect(row(c, bx.C.id)).toContainText('候補');
  const west = wallOf(c, ms, 'west')!;
  await pressRow(c, bx.C.id);
  await expect(a.testId('bim-object-touching')).toHaveText(`壁 ${west.seq}`);
});

test('FT-1409 オブジェクト化の再実行は候補のオブジェクトだけを置き換え、部材の当てはめの再実行はオブジェクトを変えない', async () => {
  test.setTimeout(RUN_MS);
  cur = await prepared('ft-1409', { objectify: true });
  const c = cur;
  const a = c.app;
  const bx = boxes(c, (await record(c)).members);
  await pressRow(c, bx.A.id);
  await a.testId('bim-op-approve').click();
  await back(c);
  await pressRow(c, bx.B.id);
  await a.testId('bim-op-reject').click();
  await back(c);
  await expect.poll(async () => [await stateOf(c, bx.A.id), await stateOf(c, bx.B.id)]).toEqual(['approved', 'rejected']);
  const pick = (m: Member) => ({ id: m.id, state: m.state, mesh: m.mesh });
  const r0 = await objects(c);
  await a.testId('bim-object-range').selectOption('floor:0');
  await a.testId('bim-object-run').click();
  const body = await confirmDialog(c);
  console.log(`confirm: ${body}`);
  expect(body).toContain('承認・人が直した・却下のオブジェクト 2 件は変えず、範囲の候補のオブジェクトを置き換えます');
  // 確かめは 1 回のはず。2 回目(部材の当てはめの文)が出たら記録して了承する。
  const second = await confirmDialog(c, 2_000);
  console.log(`second confirm: ${second}`);
  expect.soft(second, 'オブジェクト化の再実行の確かめが 2 回出る').toBeNull();
  await expect(a.testId('bim-object-result')).toHaveAttribute('data-kind', 'committed', { timeout: BIM_RUN_WAIT_MS });
  await expect.poll(async () => (await bimRun(a))?.state, { timeout: WAIT_MS }).toBe('idle');
  const res = await a.testId('bim-object-result').innerText();
  console.log(`result: ${res}`);
  const r1 = await objects(c);
  for (const id of [bx.A.id, bx.B.id]) expect(pick(r1.find((o) => o.id === id)!)).toEqual(pick(r0.find((o) => o.id === id)!));
  expect(r1.some((o) => o.id === bx.C.id)).toBe(false);
  expect(objectIn(c, r1, 'C')).toBeDefined();
  expect(r1.length).toBe(r0.length);
  expect.soft(res, '新しい候補 1・置き換えた候補 1・作らなかった 2(箱 A〜C だけのとき)').toMatch(/^新しい候補 1 件・置き換えた候補 1 件・同じ物で作らなかった 2 件/);
  await a.testId('bim-range').selectOption('floor:0');
  await a.testId('bim-run').click();
  await confirmDialog(c);
  await expect(a.testId('bim-result')).toHaveAttribute('data-kind', 'committed', { timeout: BIM_RUN_WAIT_MS });
  await expect.poll(async () => (await bimRun(a))?.state, { timeout: WAIT_MS }).toBe('idle');
  expect(await objects(c)).toEqual(r1);
});

test('FT-1410 オブジェクト化の条件を設定で変えると再起動後も残り、次の実行に使われて実行の記録に残る', async () => {
  test.setTimeout(RUN_MS);
  cur = await startBimCase('ft-1410', { objects: true, spacing: SPACING });
  const c = cur;
  const a = c.app;
  await a.openSection('bim');
  const input = a.testId('bim-object-minClusterPoints');
  await input.scrollIntoViewIfNeeded();
  await input.fill('100000');
  await input.dispatchEvent('change');
  await expect(a.testId('bim-settings-range')).toHaveCount(0);
  await a.page.waitForTimeout(1_000);
  await a.close();
  await a.launch();
  await a.selectInstance('inst1');
  if ((await a.testId('site-list').count()) === 0) {
    await a.testId('login-start').click();
    let opened: string[] = [];
    await expect.poll(async () => (opened = await a.takeOpenedUrls()).length).toBe(1);
    c.fake.authorize(opened[0]!);
    await a.testId('site-list').waitFor();
  }
  await a.openSection('bim');
  await expect(a.testId('bim-object-minClusterPoints')).toHaveValue('100000');
  await openRoom(a, c.siteName);
  await fitFloor(a);
  const ids = (await record(c)).members.map((m) => m.id);
  await approveRows(a, ids);
  await expect.poll(async () => (await record(c)).members.every((m) => m.state === 'approved'), { timeout: WAIT_MS }).toBe(true);
  for (const i of ids) await check(c, i, false);
  await objectifyFloor(a);
  const rec = await record(c);
  const run = rec.runs.find((r) => r.kind === 'objects');
  expect(run, `オブジェクト化の実行の記録が無い: ${await a.testId('bim-object-result').innerText()}`).toBeDefined();
  console.log(`conditions: ${JSON.stringify(run.conditions)} result: ${await a.testId('bim-object-result').innerText()}`);
  expect(run.conditions['minClusterPoints']).toBe(100000);
  const objs = ofKind(rec.members, 'object');
  expect(objs.every((o) => o.points! >= 100000)).toBe(true);
  expect(objectIn(c, objs, 'C')).toBeUndefined();
  expect(await a.testId('bim-object-result').innerText()).toMatch(/捨てた塊 [1-9]/);
});

test('FT-1411 推論の部品の無い PC ではオブジェクト化・つなぐ・分けるを押せず、保存済みのオブジェクトの閲覧・名前の直し・承認・削除は使える', async () => {
  test.setTimeout(RUN_MS);
  cur = await prepared('ft-1411', { objectify: true });
  const c = cur;
  const a = c.app;
  const bx = boxes(c, (await record(c)).members);
  const n0 = (await objects(c)).length;
  await a.close();
  const h = a as unknown as { options: { extraEnv?: Record<string, string> } };
  const keep = { ...(h.options.extraEnv ?? {}) };
  for (const k of Object.keys(c.env)) delete keep[k];
  h.options.extraEnv = keep;
  await a.launch();
  await a.selectInstance('inst1');
  if ((await a.testId('site-list').count()) === 0) {
    await a.testId('login-start').click();
    let opened: string[] = [];
    await expect.poll(async () => (opened = await a.takeOpenedUrls()).length).toBe(1);
    c.fake.authorize(opened[0]!);
    await a.testId('site-list').waitFor();
  }
  await a.openSite(c.siteName);
  await a.waitSettled();
  await a.openSection('bim');
  const details = a.testId('bim-objectify');
  if ((await details.getAttribute('open')) === null) await details.locator('summary').click();
  await a.testId('bim-object-range').selectOption('floor:0');
  await expect(a.testId('bim-object-run')).toBeDisabled({ timeout: WAIT_MS });
  await expect(a.testId('bim-object-run-block')).toHaveText('推論の部品が使えません');
  await check(c, bx.A.id);
  await check(c, bx.B.id);
  await expect(a.testId('bim-join')).toBeDisabled();
  await check(c, bx.A.id, false);
  await check(c, bx.B.id, false);
  await expect.poll(async () => (await bimLayer(a))?.objects, { timeout: WAIT_MS }).toBe(n0);
  await pressRow(c, bx.A.id);
  await expect(a.testId('bim-op-split')).toBeDisabled();
  await a.testId('bim-object-name').fill('棚');
  await a.testId('bim-object-name').press('Enter');
  await expect(a.testId('bim-object-detail')).toContainText('人が直した');
  expect(await a.testId('bim-op-approve').count()).toBe(0);
  await back(c);
  await pressRow(c, bx.B.id);
  await a.testId('bim-op-approve').click();
  await back(c);
  await pressRow(c, bx.C.id);
  await a.testId('bim-op-delete').click();
  await confirmDialog(c);
  await expect.poll(async () => (await record(c)).members.some((m) => m.id === bx.C.id)).toBe(false);
  const rec = await record(c);
  const ra = rec.members.find((m) => m.id === bx.A.id)!;
  expect([ra.name, ra.state]).toEqual(['棚', 'edited']);
  expect(rec.members.find((m) => m.id === bx.B.id)!.state).toBe('approved');
  await allKinds(c);
});
