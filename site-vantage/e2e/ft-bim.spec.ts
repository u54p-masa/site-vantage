// 機能試験 FT-1200〜FT-1215(test-functional/bim.yml。部材の当てはめによるモデル化)。共通の手順は test-functional.md §2.11(部屋のサイト・環境 I・手順 R / F / V・口 R / B・記録・呼び名・保存のダイアログ・IFC / GLB の読み)。
// 環境 I(cpu の形で inference/.venv の本物の推論の部品)で流す。部屋の点の間隔は SPACING(定義は 5 mm。時間を抑えるため粗くする。見本 bim.spec.ts は 2 cm)。
// 当てはめは 1 本の test で 1 回起こし、同じ結果で見られるケースを束ねる(題の ID が主のケース。束ねたケースは test の前のコメントに書く)。
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { BIM_FLOOR_NAME } from './fake-ivion/bim-room.ts';
import { WAIT_MS } from './support/app.ts';
import { bimLayer, bimRun, fitFloor, openRoom, printSidecarLog, relaunchAndOpen } from './support/bim.ts';
import {
  type BimCase,
  type Member,
  allKinds,
  back,
  check,
  columnAt,
  confirmDialog,
  exportAs,
  globalIds,
  kindChip,
  ofKind,
  onlyKinds,
  openMenu,
  pressRow,
  readGlb,
  readIfc,
  record,
  relOf,
  row,
  saveDefaults,
  setChip,
  startBimCase,
  stateChip,
  stubSave,
  wallOf,
} from './support/bim-ft.ts';
import { placeSiteCrop, toggleCrop } from './support/crop.ts';
import { D, shotOf, waitStill } from './support/ft.ts';

/** 部屋の点の間隔(m)。 */
const SPACING = Number(process.env['SV_FT_BIM_SPACING'] ?? '0.01');
/**
 * FT-1201 の点の間隔(m。null は定義の 5 mm)。壁の上端の期待は定義の間隔を前提とする(配管の陰の上に残る高さ 4 cm の帯が
 * 1 cm では面の塊にならず、北の壁の上端が陰の下端で切れる。機能設計 §17.14.1)。
 */
const SPACING_1201 = process.env['SV_FT_BIM_1201_SPACING'] === undefined ? null : Number(process.env['SV_FT_BIM_1201_SPACING']);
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

const near = (a: number, b: number, tol: number): boolean => Math.abs(a - b) <= tol;
const stateOf = async (c: BimCase, id: string): Promise<string | undefined> => (await record(c)).members.find((m) => m.id === id)?.state;
async function settle(c: BimCase): Promise<void> {
  await c.app.waitSettled();
  await waitStill(c.app);
}
async function fitted(id: string, o: { objects?: boolean; catalog?: boolean } = {}): Promise<BimCase> {
  const c = await startBimCase(id, { objects: o.objects ?? false, spacing: SPACING, ...(o.catalog === true ? { catalog: true } : {}) });
  await openRoom(c.app, c.siteName);
  await fitFloor(c.app);
  return c;
}
/** 詳細の数値の欄。 */
const field = (c: BimCase, key: string) => c.app.testId('bim-detail').locator('..').locator(`input.num[data-key="${key}"]`);

test('FT-1200 部材の当てはめの節は CPU のみの形で使えて、範囲を選ぶまで実行を押せず、クロップを入れるまでクロップの箱を選べない', async () => {
  test.setTimeout(20 * 60_000);
  cur = await startBimCase('ft-1200', { objects: false, spacing: SPACING });
  const c = cur;
  const a = c.app;
  await openRoom(a, c.siteName);
  await expect(a.testId('bim-status')).toHaveText(/^推論の部品 .+・CPU で動きます$/);
  expect(await a.testId('bim-unusable').count()).toBe(0);
  await expect(a.testId('bim-no-labels')).toHaveText('ラベルなし(形だけで決めます)');
  const opts = () => a.testId('bim-range').evaluate((s: HTMLSelectElement) => [...s.options].map((o) => [o.value, o.text.trim(), o.disabled]));
  console.log(`range: ${JSON.stringify(await opts())}`);
  expect((await opts()).find((o) => o[0] === 'crop')![2]).toBe(true);
  await expect(a.testId('bim-range-no-crop')).toBeVisible();
  const floor = (await opts()).find((o) => String(o[1]).includes(BIM_FLOOR_NAME))!;
  expect(floor[2]).toBe(false);
  expect(await a.testId('bim-range-no-floor').count()).toBe(0);
  await expect(a.testId('bim-run')).toBeDisabled();
  await expect(a.testId('bim-run-block')).toHaveText('範囲を選んでください');
  await settle(c);
  const s0 = (await shotOf(a)).image;
  await a.testId('bim-range').selectOption(String(floor[0]));
  await settle(c);
  const s1 = (await shotOf(a)).image;
  await expect(a.testId('bim-run')).toBeEnabled();
  console.log(`D s0-s1 ${D(s0, s1).toFixed(2)}`);
  expect(D(s0, s1)).toBeGreaterThan(0);
  await a.testId('bim-range').selectOption('');
  await toggleCrop(a.page, true);
  await expect(a.testId('view-cropping')).toBeVisible({ timeout: WAIT_MS });
  expect((await opts()).find((o) => o[0] === 'crop')![2]).toBe(false);
  await expect(a.testId('bim-range-no-crop')).toHaveCount(0);
});

// 束ねたケース: FT-1201(当てはめの進捗と記録)・FT-1204(一覧)・FT-1205(詳細と前・次・3D の選択)・FT-1208(残差の色分け)・FT-1203(重ねの入切。状態を変えるので最後)。
test('FT-1201 階を範囲に当てはめると、段の進捗が出て、部屋の壁・開口・床・天井・柱・配管が候補として記録に残る(FT-1203・FT-1204・FT-1205・FT-1208 を束ねる)', async () => {
  test.setTimeout(RUN_MS);
  cur = await startBimCase('ft-1201', { objects: false, spacing: SPACING_1201 });
  const c = cur;
  const a = c.app;
  const rel = relOf(c);
  await openRoom(a, c.siteName);
  await settle(c);
  const s0 = (await shotOf(a)).image;

  // ---- FT-1201 ----
  await a.testId('bim-range').selectOption('floor:0');
  await a.testId('bim-run').click();
  await confirmDialog(c, 1_000);
  const seen: { stage: string; points: number; cancel: boolean }[] = [];
  const t0 = Date.now();
  while ((await a.testId('bim-result').count()) === 0 && Date.now() - t0 < RUN_MS) {
    if ((await a.testId('bim-progress').count()) > 0) {
      const text = await a.testId('bim-progress').innerText().catch(() => '');
      const stage = text.split('\n')[0]!.trim();
      const pts = /送った点 ([\d,]+)/.exec(text);
      if (stage !== '') seen.push({ stage, points: pts === null ? 0 : Number(pts[1]!.replaceAll(',', '')), cancel: (await a.testId('bim-cancel').count()) > 0 });
    }
    await a.page.waitForTimeout(100);
  }
  await expect(a.testId('bim-result')).toBeVisible();
  await expect.poll(async () => (await bimRun(a))?.state, { timeout: WAIT_MS }).toBe('idle');
  console.log(`fit ${((Date.now() - t0) / 1000).toFixed(0)} 秒; progress: ${JSON.stringify(seen.filter((s, i) => i === 0 || s.stage !== seen[i - 1]!.stage))}`);
  const stages = [...new Set(seen.map((s) => s.stage))];
  // 段の名前は手順の 1 秒ごとより細かく(0.1 秒ごと)読む。読み取りは短いので見えないことがあり、見えた段の順だけを確かめる。
  const order = ['読み取り', '分割', '当てはめ'].map((s) => stages.indexOf(s)).filter((i) => i >= 0);
  if (!stages.includes('読み取り')) test.info().annotations.push({ type: 'note', description: `FT-1201: 読み取りの段が 0.1 秒ごとの読みに現れなかった ${JSON.stringify(stages)}` });
  expect(stages.includes('分割') && stages.includes('当てはめ'), JSON.stringify(stages)).toBe(true);
  for (let i = 1; i < order.length; i++) expect(order[i]!).toBeGreaterThan(order[i - 1]!);
  for (let i = 1; i < seen.length; i++) expect(seen[i]!.points).toBeGreaterThanOrEqual(seen[i - 1]!.points);
  for (const s of seen.filter((x) => x.stage === '保存しています')) expect(s.cancel).toBe(false);
  await expect(a.testId('bim-progress')).toHaveCount(0);
  const rec = await record(c);
  const ms = rec.members;
  const kinds = Object.fromEntries(['wall', 'floor', 'ceiling', 'column', 'pipe'].map((k) => [k, ofKind(ms, k).length]));
  console.log(`members: ${JSON.stringify(kinds)}`);
  console.log(`walls: ${JSON.stringify(ofKind(ms, 'wall').map((w) => ({ s: [rel(w.params.start, 0), rel(w.params.start, 1)].map((v) => v.toFixed(2)), e: [rel(w.params.end, 0), rel(w.params.end, 1)].map((v) => v.toFixed(2)), t: w.params.thickness, d: w.defaultThickness, b: w.params.bottom, top: w.params.top, o: w.params.openings })))}`);
  console.log(`columns: ${JSON.stringify(ofKind(ms, 'column').map((m) => ({ p: [rel(m.params.position, 0), rel(m.params.position, 1)].map((v) => v.toFixed(2)), s: m.params.section })))}`);
  console.log(`pipes: ${JSON.stringify(ofKind(ms, 'pipe').map((m) => ({ axis: m.params.axis.map((p: number[]) => [rel(p, 0), rel(p, 1), rel(p, 2)].map((v) => v.toFixed(2))), d: m.params.diameters })))}`);
  expect(ms.every((m) => m.state === 'candidate')).toBe(true);
  expect(new Set(ms.map((m) => m.id)).size).toBe(ms.length);
  const resText = await a.testId('bim-result').innerText();
  expect(resText).toBe(`新しい候補 ${ms.length} 件・置き換えた候補 0 件・重なりで作らなかった 0 件`);
  // 壁 4 件が部屋の 4 辺に沿う。
  expect.soft(kinds['wall'], '壁 4 件').toBe(4);
  const oz = c.room.dump.meta.origin[2]!;
  for (const side of ['south', 'north', 'west', 'east'] as const) {
    const w = wallOf(c, ms, side);
    expect(w, `${side} の壁`).toBeDefined();
    expect.soft(near(w!.params.bottom - oz, 0, 0.05) && near(w!.params.top - oz, 2.8, 0.05), `${side} の下端・上端 ${w!.params.bottom - oz} ${w!.params.top - oz}`).toBe(true);
    if (side === 'east') {
      expect.soft(w!.defaultThickness, 'east defaultThickness').toBe(false);
      expect.soft(near(w!.params.thickness * 1000, 120, 10), `east 厚み ${w!.params.thickness}`).toBe(true);
    } else {
      expect.soft(w!.defaultThickness, `${side} defaultThickness`).toBe(true);
      expect.soft(w!.params.thickness, `${side} 厚み`).toBeCloseTo(0.15, 6);
    }
  }
  const south = wallOf(c, ms, 'south')!;
  const north = wallOf(c, ms, 'north')!;
  const openingCenterX = (w: Member, o: { u: number; width: number }) => {
    const sx = rel(w.params.start, 0);
    const ex = rel(w.params.end, 0);
    const dir = ex >= sx ? 1 : -1;
    return sx + dir * (o.u + o.width / 2);
  };
  expect(south.params.openings.length).toBe(1);
  const so = south.params.openings[0];
  expect.soft(so.kind).toBe('opening');
  expect.soft(near(so.width, 0.9, 0.05) && near(so.height, 2.1, 0.05) && near(openingCenterX(south, so), 1.65, 0.05), `南の開口 ${JSON.stringify(so)} 中心 ${openingCenterX(south, so)}`).toBe(true);
  expect(north.params.openings.length).toBe(1);
  const no = north.params.openings[0];
  expect.soft(near(no.width, 1.2, 0.05) && near(no.height, 1.0, 0.05) && near(no.v, 0.9, 0.05) && near(openingCenterX(north, no), 3.6, 0.05), `北の開口 ${JSON.stringify(no)} 中心 ${openingCenterX(north, no)}`).toBe(true);
  const floor = ofKind(ms, 'floor');
  const ceiling = ofKind(ms, 'ceiling');
  expect(floor.length).toBe(1);
  expect(ceiling.length).toBe(1);
  expect.soft(near(floor[0]!.params.height - oz, 0, 0.05), '床の高さ').toBe(true);
  expect.soft(near(ceiling[0]!.params.height - oz, 2.8, 0.05), '天井の高さ').toBe(true);
  expect(floor[0]!.params.outline.length).toBeGreaterThanOrEqual(3);
  expect(floor[0]!.params.thickness).toBeGreaterThan(0);
  const rectCol = columnAt(c, ms, 2.0, 2.0, 0.02);
  const circCol = columnAt(c, ms, 6.0, 4.0, 0.02);
  expect.soft(rectCol?.params.section.shape === 'rect' && near(rectCol.params.section.width, 0.4, 0.02) && near(rectCol.params.section.depth, 0.4, 0.02), '角柱 (2.0, 2.0)').toBe(true);
  expect.soft(circCol?.params.section.shape === 'circle' && near(circCol.params.section.diameter, 0.35, 0.02), '丸柱 (6.0, 4.0)').toBe(true);
  const others = ofKind(ms, 'column').filter((m) => m !== rectCol && m !== circCol);
  expect.soft(others.length <= 1 && others.every((m) => m.params.section.shape === 'rect' && near(m.params.section.width, 0.3, 0.02) && near(rel(m.params.position, 0), 4.0, 0.05) && near(rel(m.params.position, 1), 1.5, 0.05)), '他の柱').toBe(true);
  const pipes = ofKind(ms, 'pipe');
  expect.soft(pipes.length, '配管 2 件').toBe(2);
  const horiz = pipes.find((p) => p.params.axis.every((q: number[]) => near(rel(q, 2), 2.5, 0.1)));
  const vert = pipes.find((p) => p.params.axis.every((q: number[]) => near(rel(q, 0), 7.7, 0.1) && near(rel(q, 1), 0.3, 0.1)));
  expect.soft(horiz !== undefined && horiz.params.diameters.every((d: number) => near(d * 1000, 100, 5)), '水平の配管').toBe(true);
  expect.soft(vert !== undefined && vert.params.diameters.every((d: number) => near(d * 1000, 50, 5)), '鉛直の配管').toBe(true);
  for (const p of pipes) expect(p.params.diameters.length).toBe(p.params.axis.length - 1);
  const run0 = rec.runs[0];
  console.log(`run: ${JSON.stringify({ range: run0.range, labels: run0.labels, conditions: run0.conditions, inference: run0.inference })}`);
  expect(rec.runs.length).toBe(1);
  expect(run0.range.kind).toBe('floor');
  expect(run0.range.name).toBe(BIM_FLOOR_NAME);
  expect(run0.labels).toEqual([]);
  expect(Object.values(run0.conditions)).toContain(0.15);
  expect(run0.inference.version).not.toBeNull();

  // ---- FT-1204 ----
  await expect(a.testId('bim-count')).toHaveText(`${ms.length} 件中 ${ms.length} 件`);
  const rows = a.testId('bim-member-row');
  await expect(rows).toHaveCount(ms.length);
  const sortLabel = await a.testId('bim-sort').evaluate((s: HTMLSelectElement) => s.options[s.selectedIndex]!.text.trim());
  expect(sortLabel).toBe('確度の低い順');
  const confOf = (id: string) => ms.find((m) => m.id === id)!.evidence.confidence as number;
  const ids = async () => (await rows.evaluateAll((els) => els.map((e) => e.getAttribute('data-id')!)));
  const asc = await ids();
  for (let i = 1; i < asc.length; i++) expect(confOf(asc[i]!)).toBeGreaterThanOrEqual(confOf(asc[i - 1]!));
  for (const m of ms) {
    const t = (await row(c, m.id).innerText()).replace(/\s+/g, ' ');
    const kindName = { wall: '壁', floor: '床', ceiling: '天井', column: '柱', pipe: '配管' }[m.kind as 'wall'];
    expect(t).toContain(`${kindName} ${m.seq}`);
    expect(t).toContain('候補');
    const dims = await row(c, m.id).locator('.dims').innerText();
    if (m.kind === 'wall') expect(dims).toMatch(/^[\d.]+ m × \d+ mm$/);
    else if (m.kind === 'floor' || m.kind === 'ceiling') expect(dims).toMatch(/^[\d.]+ m²$/);
    else if (m.kind === 'pipe') expect(dims).toMatch(/^\d+ mm × [\d.]+ m$/);
    else expect(dims).not.toBe('');
    expect(await row(c, m.id).locator('.mark').count(), `${m.kind} ${m.seq} の既定値の印`).toBe(m.kind !== 'object' && m.defaultThickness === true ? 1 : 0);
  }
  await onlyKinds(c, ['柱']);
  const columns = ofKind(ms, 'column').length;
  await expect(a.testId('bim-count')).toHaveText(`${ms.length} 件中 ${columns} 件`);
  expect((await ids()).every((id) => ms.find((m) => m.id === id)!.kind === 'column')).toBe(true);
  await allKinds(c);
  await a.testId('bim-filter-confidence').selectOption('high');
  const high = ms.filter((m) => m.evidence.confidence >= 0.8).length;
  await expect(a.testId('bim-count')).toHaveText(`${ms.length} 件中 ${high} 件`);
  for (const id of await ids()) expect(confOf(id)).toBeGreaterThanOrEqual(0.8);
  await a.testId('bim-filter-confidence').selectOption('all');
  await a.testId('bim-sort').selectOption('confidenceDesc');
  const desc = await ids();
  for (let i = 1; i < desc.length; i++) expect(confOf(desc[i]!)).toBeLessThanOrEqual(confOf(desc[i - 1]!));
  await a.testId('bim-sort').selectOption('kind');
  const order2 = ['wall', 'floor', 'ceiling', 'column', 'pipe'];
  const byKind = (await ids()).map((id) => order2.indexOf(ms.find((m) => m.id === id)!.kind));
  for (let i = 1; i < byKind.length; i++) expect(byKind[i]!).toBeGreaterThanOrEqual(byKind[i - 1]!);
  await a.testId('bim-sort').selectOption('confidenceAsc');

  // ---- FT-1205 ----
  await settle(c);
  const d0 = (await shotOf(a)).image;
  const ceil = ceiling[0]!;
  await pressRow(c, ceil.id);
  await settle(c);
  const d1 = (await shotOf(a)).image;
  expect(D(d0, d1)).toBeGreaterThan(0);
  const head = await a.testId('bim-detail').innerText();
  expect(head).toContain(`天井 ${ceil.seq}`);
  expect(head).toContain('候補');
  for (const op of ['approve', 'reject']) await expect(a.testId(`bim-op-${op}`)).toBeVisible();
  await expect(a.testId('bim-op-delete')).toBeVisible();
  const keys = await a.page.locator('input.num').evaluateAll((els) => els.map((e) => [e.getAttribute('data-key'), (e as HTMLInputElement).value]));
  console.log(`ceiling fields: ${JSON.stringify(keys)}`);
  expect(keys.some(([k]) => /^outline\.\d+\.0$/.test(k!))).toBe(true);
  expect(keys.find(([k]) => k === 'height')![1]).toMatch(/^-?\d+\.\d{3}$/);
  expect(keys.find(([k]) => k === 'thickness')![1]).toMatch(/^\d+$/);
  const ev = await a.testId('bim-evidence').innerText();
  expect(ev).toMatch(/確度 . [\d.]+・点 [\d,]+/);
  expect(ev).toMatch(/残差 RMS [\d.]+ mm・95 % [\d.]+ mm/);
  expect(ev).toMatch(/被覆 \d+ %・ラベルの一致 —/);
  const panos = await a.testId('bim-panorama').count();
  if (panos === 0) await expect(a.testId('bim-no-panoramas')).toHaveText('部材が写るパノラマがありません');
  else expect(panos).toBeLessThanOrEqual(5);
  const listOrder = asc;
  const idx = listOrder.indexOf(ceil.id);
  await a.testId('bim-next').click();
  if (idx < listOrder.length - 1) await expect(a.testId('bim-detail')).toHaveAttribute('data-id', listOrder[idx + 1]!);
  await a.testId('bim-prev').click();
  await expect(a.testId('bim-detail')).toHaveAttribute('data-id', ceil.id);
  await back(c);
  await onlyKinds(c, ['天井']);
  await settle(c);
  const cv = (await a.testId('view-canvas').boundingBox())!;
  await a.page.mouse.click(cv.x + cv.width / 2, cv.y + cv.height / 2);
  await expect(a.testId('bim-detail')).toHaveAttribute('data-id', ceil.id, { timeout: WAIT_MS });
  await back(c);
  await allKinds(c);

  // ---- FT-1208 ----
  await pressRow(c, north.id);
  await settle(c);
  await expect(a.testId('bim-residual')).not.toBeChecked();
  const r0 = (await shotOf(a)).image;
  expect(await a.testId('bim-legend').count()).toBe(0);
  await a.testId('bim-residual').check();
  await a.page.waitForTimeout(2_000);
  const r1 = (await shotOf(a)).image;
  await expect(a.testId('bim-legend')).toBeVisible();
  const legend = await a.testId('bim-legend').innerText();
  console.log(`legend: ${legend.replace(/\n/g, ' ')} D ${D(r0, r1).toFixed(2)}`);
  expect(legend).toMatch(/[−-]2/); expect(legend).toContain('+2'); expect(legend).toContain('0');
  expect(legend).toContain('cm');
  const lb = (await a.testId('bim-legend').boundingBox())!;
  expect(lb.x + lb.width).toBeGreaterThan(cv.x + cv.width * 0.6);
  expect(lb.y + lb.height).toBeGreaterThan(cv.y + cv.height * 0.6);
  expect(D(r0, r1)).toBeGreaterThan(0);
  await a.testId('bim-residual').uncheck();
  await a.page.waitForTimeout(2_000);
  const r2 = (await shotOf(a)).image;
  expect(await a.testId('bim-legend').count()).toBe(0);
  expect(D(r0, r2)).toBeLessThanOrEqual(0.5);
  await back(c);

  // ---- FT-1203 ----
  await settle(c);
  const g1 = (await shotOf(a)).image;
  const L1 = (await bimLayer(a))!;
  expect(D(s0, g1)).toBeGreaterThan(0);
  expect(L1.members).toBe(ms.length);
  await setChip(kindChip(c, '壁'), false);
  await expect.poll(async () => (await bimLayer(a))?.members).toBe(ms.length - ofKind(ms, 'wall').length);
  await settle(c);
  const g2 = (await shotOf(a)).image;
  expect(D(g1, g2)).toBeGreaterThan(0);
  await setChip(kindChip(c, '壁'), true);
  await expect.poll(async () => (await bimLayer(a))?.members).toBe(ms.length);
  await settle(c);
  const g3 = (await shotOf(a)).image;
  expect(D(g1, g3)).toBeLessThanOrEqual(0.5);
  const walls = ofKind(ms, 'wall');
  await pressRow(c, walls[0]!.id);
  await a.testId('bim-op-approve').click();
  await expect(a.testId('bim-detail')).toContainText('承認');
  await back(c);
  await expect.poll(async () => (await bimLayer(a))?.groups).toBe(L1.groups + 1);
  expect((await bimLayer(a))!.members).toBe(ms.length);
  await setChip(stateChip(c, '承認'), false);
  await expect.poll(async () => (await bimLayer(a))?.members).toBe(ms.length - 1);
  await setChip(stateChip(c, '承認'), true);
  await pressRow(c, walls[1]!.id);
  await a.testId('bim-op-reject').click();
  await back(c);
  await expect.poll(async () => (await bimLayer(a))?.members).toBe(ms.length - 1);
  await setChip(stateChip(c, '却下'), true);
  await expect.poll(async () => (await bimLayer(a))?.members).toBe(ms.length);
});

// 束ねたケース: FT-1206(状態の変更)・FT-1207(数値の欄)・FT-1214(削除)。
test('FT-1206 部材を承認・却下・候補へ戻すと記録の状態が変わり、まとめての承認は 1 回の保存で、ID は変わらない(FT-1207・FT-1214 を束ねる)', async () => {
  test.setTimeout(RUN_MS);
  cur = await fitted('ft-1206');
  const c = cur;
  const a = c.app;
  const rec0 = await record(c);
  const i0 = rec0.members.map((m) => m.id).sort();
  const south = wallOf(c, rec0.members, 'south')!;

  // ---- FT-1206 ----
  await pressRow(c, south.id);
  await a.testId('bim-op-approve').click();
  await expect(a.testId('bim-detail')).toContainText('承認');
  const shownOps = await a.testId('bim-detail').locator('[data-testid^="bim-op-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')));
  expect(shownOps.sort()).toEqual(['bim-op-delete', 'bim-op-revert']);
  await expect.poll(() => stateOf(c, south.id)).toBe('approved');
  await a.testId('bim-op-revert').click();
  await expect(a.testId('bim-detail')).toContainText('候補');
  await expect.poll(() => stateOf(c, south.id)).toBe('candidate');
  await a.testId('bim-op-reject').click();
  await expect(a.testId('bim-detail')).toContainText('却下');
  await expect.poll(() => stateOf(c, south.id)).toBe('rejected');
  await back(c);
  await expect(row(c, south.id)).toHaveCount(0);
  await setChip(stateChip(c, '却下'), true);
  await expect(row(c, south.id)).toContainText('却下');
  await pressRow(c, south.id);
  await a.testId('bim-op-revert').click();
  await expect.poll(() => stateOf(c, south.id)).toBe('candidate');
  await back(c);
  await setChip(stateChip(c, '却下'), false);
  const ipc = () => a.app.evaluate(() => ((globalThis as unknown as { __siteVantageTest: { ipcLog(): { channel: string }[] } }).__siteVantageTest.ipcLog?.() ?? []) as { channel: string }[]);
  const before = (await ipc().catch(() => [])).length;
  const bulkIds = [...ofKind(rec0.members, 'column'), ...ofKind(rec0.members, 'pipe')].slice(0, 4).map((m) => m.id);
  expect(bulkIds.length).toBe(4);
  for (const id of bulkIds) await check(c, id);
  await a.testId('bim-bulk').getByRole('button', { name: '承認', exact: true }).click();
  await expect.poll(async () => (await record(c)).members.filter((m) => bulkIds.includes(m.id)).every((m) => m.state === 'approved')).toBe(true);
  const rec1 = await record(c);
  expect(rec1.members.filter((m) => !bulkIds.includes(m.id)).every((m) => m.state === 'candidate')).toBe(true);
  const log = (await ipc().catch(() => [])).slice(before);
  console.log(`ipc after bulk: ${JSON.stringify(log.map((l) => l.channel))}`);
  expect(log.filter((l) => l.channel === 'bim:update').length).toBe(1);
  expect(rec1.members.map((m) => m.id).sort()).toEqual(i0);
  for (const m of rec1.members) expect(m.external).toEqual({ plateRecordId: null, equipmentKey: null, poiId: null });

  // ---- FT-1207 ----
  const w0 = (await record(c)).members.find((m) => m.id === south.id)!;
  await pressRow(c, south.id);
  await settle(c);
  const s0 = (await shotOf(a)).image;
  await field(c, 'thickness').fill('200');
  await field(c, 'thickness').press('Enter');
  await expect(a.testId('bim-detail')).toContainText('人が直した');
  await settle(c);
  const s1 = (await shotOf(a)).image;
  expect(D(s0, s1)).toBeGreaterThan(0);
  await expect(field(c, 'thickness').locator('..')).toContainText('当て 150');
  let w = (await record(c)).members.find((m) => m.id === south.id)!;
  expect(w.state).toBe('edited');
  expect(w.params.thickness).toBeCloseTo(0.2, 6);
  expect(w.fitted).toEqual(w0.params);
  expect(w.id).toBe(w0.id);
  for (const k of ['start.1', 'end.1']) {
    const v = Number(await field(c, k).inputValue());
    await field(c, k).fill((v + 0.3).toFixed(3));
    await field(c, k).press('Enter');
  }
  await expect.poll(async () => (await record(c)).members.find((m) => m.id === south.id)!.params.end[1]).toBeCloseTo(w0.params.end[1] + 0.3, 2);
  w = (await record(c)).members.find((m) => m.id === south.id)!;
  expect(near(w.params.start[1], w0.params.start[1] + 0.3, 0.001) && near(w.params.end[1], w0.params.end[1] + 0.3, 0.001)).toBe(true);
  expect(w.params.start[0]).toBeCloseTo(w0.params.start[0], 6);
  expect(w.params.end[0]).toBeCloseTo(w0.params.end[0], 6);
  console.log(`after y: thickness ${w.params.thickness} field ${await field(c, 'thickness').inputValue()}`);
  expect.soft(w.params.thickness, '始点・終点の y を直した後も厚みは 0.2 のまま').toBeCloseTo(0.2, 6);
  await field(c, 'thickness').fill('5');
  await field(c, 'thickness').blur();
  await expect(a.testId('bim-field-error')).toBeVisible();
  await c.app.page.waitForTimeout(1_000);
  console.log(`after 5: field ${await field(c, 'thickness').inputValue()} record ${(await record(c)).members.find((m) => m.id === south.id)!.params.thickness}`);
  expect.soft(await field(c, 'thickness').inputValue(), '受け付けない値の後に欄が直前の値 200 に戻る').toBe('200');
  expect((await record(c)).members.find((m) => m.id === south.id)!.params.thickness).toBeCloseTo(0.2, 6);
  const openingKind = a.page.locator('[data-testid="bim-detail"] ~ .fields select:not([data-testid])').first();
  await openingKind.selectOption('door');
  await expect.poll(async () => (await record(c)).members.find((m) => m.id === south.id)!.params.openings[0].kind).toBe('door');
  expect(await stateOf(c, south.id)).toBe('edited');
  await a.testId('bim-op-revert').click();
  await expect(a.testId('bim-detail')).toContainText('候補');
  await expect.poll(() => stateOf(c, south.id)).toBe('candidate');
  expect((await record(c)).members.find((m) => m.id === south.id)!.params).toEqual(w0.params);
  await back(c);

  // ---- FT-1214 ----
  for (const id of bulkIds) await check(c, id, false);
  const recN = await record(c);
  const n = recN.members.length;
  const pipes = ofKind(recN.members, 'pipe');
  for (const p of pipes) await check(c, p.id);
  await openMenu(c);
  await a.testId('bim-delete-selected').click();
  const body1 = await confirmDialog(c);
  console.log(`delete: ${body1}`);
  expect(body1).toContain(`${pipes.length} 件`);
  await expect.poll(async () => (await record(c)).members.length).toBe(n - pipes.length);
  const left = (await record(c)).members.map((m) => m.id).sort();
  expect(left).toEqual(recN.members.filter((m) => m.kind !== 'pipe').map((m) => m.id).sort());
  await openMenu(c);
  await a.testId('bim-delete-all').click();
  const body2 = await confirmDialog(c);
  console.log(`delete all: ${body2}`);
  expect(body2).toContain(`${n - pipes.length} 件`);
  await expect.poll(async () => (await record(c)).members.length).toBe(0);
  expect((await record(c)).runs.length).toBeGreaterThan(0);
  await expect(a.testId('bim-count')).toHaveText('0 件中 0 件');
  await expect.poll(async () => (await bimLayer(a))?.members ?? 0).toBe(0);
});

// 束ねたケース: FT-1209(再起動して戻る)・FT-1213(同じ範囲の再実行)・FT-1215(推論の部品なしの起動)。
test('FT-1209 部材の記録は再起動後も同じ ID・状態・値で戻り、サイトごとに分かれている(FT-1213・FT-1215 を束ねる)', async () => {
  test.setTimeout(RUN_MS * 2);
  cur = await fitted('ft-1209', { catalog: true });
  const c = cur;
  const a = c.app;
  const ms = (await record(c)).members;
  const south = wallOf(c, ms, 'south')!;
  const north = wallOf(c, ms, 'north')!;
  const circ = columnAt(c, ms, 6.0, 4.0, 0.2)!;
  expect(circ).toBeDefined();
  await pressRow(c, south.id);
  await a.testId('bim-op-approve').click();
  await back(c);
  await pressRow(c, north.id);
  await field(c, 'thickness').fill('200');
  await field(c, 'thickness').press('Enter');
  await expect(a.testId('bim-detail')).toContainText('人が直した');
  await back(c);
  await pressRow(c, circ.id);
  await a.testId('bim-op-reject').click();
  await back(c);
  await expect.poll(() => stateOf(c, circ.id)).toBe('rejected');
  const pick = (m: Member) => ({ id: m.id, seq: m.seq, state: m.state, params: m.params, fitted: m.fitted });
  const r0 = (await record(c)).members.map(pick);

  // ---- FT-1209 ----
  await relaunchAndOpen(a, c.fake, c.siteName);
  expect((await record(c)).members.map(pick)).toEqual(r0);
  await expect(a.testId('bim-count')).toHaveText(`${r0.length} 件中 ${r0.length - 1} 件`);
  await expect(row(c, south.id)).toContainText('承認');
  await expect(row(c, north.id)).toContainText('人が直した');
  await expect(row(c, circ.id)).toHaveCount(0);
  await expect.poll(async () => (await bimLayer(a))?.members).toBe(r0.length - 1);
  await pressRow(c, north.id);
  await expect(field(c, 'thickness')).toHaveValue('200');
  await back(c);
  await a.openSite('Alpha 現場');
  await a.waitSettled();
  await a.openSection('bim');
  await expect(a.testId('bim-count')).toHaveText('0 件中 0 件');

  // ---- FT-1213 ----
  await openRoom(a, c.siteName);
  const candidates0 = r0.filter((m) => m.state === 'candidate').map((m) => m.id);
  await a.testId('bim-range').selectOption('floor:0');
  await a.testId('bim-run').click();
  const body = await confirmDialog(c);
  console.log(`rerun confirm: ${body}`);
  expect(body).toContain('承認・人が直した・却下の部材 3 件は変えず、範囲の候補を置き換えます');
  await expect(a.testId('bim-result')).toHaveAttribute('data-kind', 'committed', { timeout: RUN_MS });
  await expect.poll(async () => (await bimRun(a))?.state, { timeout: WAIT_MS }).toBe('idle');
  const rec2 = await record(c);
  const res = await a.testId('bim-result').innerText();
  console.log(`rerun result: ${res}`);
  for (const id of [south.id, north.id, circ.id]) expect(pick(rec2.members.find((m) => m.id === id)!)).toEqual(r0.find((m) => m.id === id));
  const left = rec2.members.filter((m) => candidates0.includes(m.id));
  console.log(`rerun left candidates: ${JSON.stringify(left.map((m) => ({ kind: m.kind, seq: m.seq, params: m.params })))}`);
  expect.soft(left.length, '再実行の後に R0 の候補が残っていない').toBe(0);
  expect.soft(ofKind(rec2.members, 'wall').length, '壁は 4 件のまま').toBe(4);
  expect(rec2.members.filter((m) => m.kind === 'column' && columnAt(c, [m], 6.0, 4.0, 0.2) !== undefined).length).toBe(1);
  expect(res).toMatch(new RegExp(`置き換えた候補 ${candidates0.length} 件・重なりで作らなかった 3 件`));
  expect(rec2.runs.length).toBe(2);

  // ---- FT-1215(推論の部品なしで起こし直す) ----
  const total = rec2.members.length;
  await a.close();
  const env = a as unknown as { options: { extraEnv?: Record<string, string> } };
  const keep = { ...(env.options.extraEnv ?? {}) };
  for (const k of Object.keys(c.env)) delete keep[k];
  env.options.extraEnv = keep;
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
  await expect(a.testId('bim-unusable')).toContainText('推論の部品を導入していません', { timeout: WAIT_MS });
  await expect(a.testId('bim-open-setup')).toBeVisible();
  await expect(a.testId('bim-run')).toBeDisabled();
  await openMenu(c);
  await expect(a.testId('bim-export-ifc')).toBeDisabled();
  await expect(a.testId('bim-export-glb')).toBeDisabled();
  await expect(a.testId('bim-count')).toHaveText(`${total} 件中 ${total - 1} 件`);
  // 南の壁は承認のままなので、厚みを直すと人が直したになる。
  await pressRow(c, south.id);
  await field(c, 'thickness').fill('200');
  await field(c, 'thickness').press('Enter');
  await expect(a.testId('bim-detail')).toContainText('人が直した');
  expect(await a.testId('bim-op-approve').count()).toBe(0);
  await back(c);
  // 北の壁は人が直したなので、承認は出ない(FT-1215 の「北の壁を承認する」は北の壁が候補の前提。ここは新しい候補の壁で承認を見る)。
  const rec3 = await record(c);
  const candWall = ofKind(rec3.members, 'wall').find((m) => m.state === 'candidate')!;
  await pressRow(c, candWall.id);
  await a.testId('bim-op-approve').click();
  await back(c);
  const circ2 = rec3.members.find((m) => m.kind === 'column' && m.state === 'candidate' && columnAt(c, [m], 6.0, 4.0, 0.2) !== undefined);
  const delId = circ2?.id ?? ofKind(rec3.members, 'column').find((m) => m.state === 'candidate')!.id;
  await check(c, delId);
  await openMenu(c);
  await a.testId('bim-delete-selected').click();
  await confirmDialog(c);
  await expect.poll(async () => (await record(c)).members.some((m) => m.id === delId)).toBe(false);
  const rec4 = await record(c);
  const s4 = rec4.members.find((m) => m.id === south.id)!;
  expect(s4.state).toBe('edited');
  expect(s4.params.thickness).toBeCloseTo(0.2, 6);
  expect(rec4.members.find((m) => m.id === candWall.id)!.state).toBe('approved');
});

// 束ねたケース: FT-1210(IFC)・FT-1211(GLB)。
test('FT-1210 IFC の書き出しは承認と人が直した部材だけを IFC4 の要素で階の下に書き、2 回書いても GlobalId が同じ(FT-1211 を束ねる)', async () => {
  test.setTimeout(RUN_MS);
  cur = await fitted('ft-1210');
  const c = cur;
  const a = c.app;
  await stubSave(c);
  const empty = await exportAs(c, 'ifc');
  console.log(`empty export: ${empty}`);
  expect((await saveDefaults(c)).length).toBe(0);
  expect(empty).not.toMatch(/件の部材を書き出しました/);
  const ms = (await record(c)).members;
  for (const m of ms) await check(c, m.id);
  await a.testId('bim-bulk').getByRole('button', { name: '承認', exact: true }).click();
  await expect.poll(async () => (await record(c)).members.every((m) => m.state === 'approved')).toBe(true);
  for (const m of ms) await check(c, m.id, false);
  const east = wallOf(c, ms, 'east')!;
  const south = wallOf(c, ms, 'south')!;
  const circ = columnAt(c, ms, 6.0, 4.0, 0.2)!;
  await pressRow(c, east.id);
  await a.testId('bim-op-revert').click();
  await back(c);
  await pressRow(c, circ.id);
  await a.testId('bim-op-revert').click();
  await a.testId('bim-op-reject').click();
  await back(c);
  await pressRow(c, south.id);
  await a.page.locator('[data-testid="bim-detail"] ~ .fields select:not([data-testid])').first().selectOption('door');
  await expect.poll(() => stateOf(c, south.id)).toBe('edited');
  await back(c);
  const res = await exportAs(c, 'ifc');
  const rec = await record(c);
  const out = rec.members.filter((m) => m.state === 'approved' || m.state === 'edited');
  console.log(`export: ${res} defaults ${JSON.stringify(await saveDefaults(c))}`);
  expect(res).toBe(`${out.length} 件の部材を書き出しました`);
  const def = (await saveDefaults(c)).at(-1)!.split(/[\\/]/).at(-1)!;
  expect(def).toMatch(/^Room 棟_\d{8}-\d{4}\.ifc$/);
  const ifc = readIfc(join(c.workDir, 'out', def));
  console.log(`ifc: ${JSON.stringify({ schema: ifc.schema, errors: ifc.errors, samples: ifc.errorSamples, counts: ifc.counts })}`);
  expect(ifc.schema).toBe('IFC4');
  expect(ifc.errors).toBe(0);
  const of = (t: string) => ifc.elements.filter((e) => e.type === t);
  expect.soft(of('IfcWall').length, 'IfcWall').toBe(ofKind(out, 'wall').length);
  expect(of('IfcWall').every((e) => e.predefined === 'STANDARD')).toBe(true);
  expect(of('IfcSlab').length).toBe(1);
  expect(of('IfcSlab')[0]!.predefined).toBe('FLOOR');
  expect(of('IfcCovering').length).toBe(1);
  expect(of('IfcCovering')[0]!.predefined).toBe('CEILING');
  expect(of('IfcColumn').length).toBe(ofKind(out, 'column').length);
  expect(of('IfcPipeSegment').length).toBe(ofKind(out, 'pipe').length);
  expect(of('IfcPipeSegment').every((e) => e.predefined === 'RIGIDSEGMENT')).toBe(true);
  expect(of('IfcOpeningElement').length).toBe(2);
  expect(of('IfcDoor').length).toBe(1);
  expect(of('IfcWindow').length).toBe(0);
  expect(ifc.voids.length).toBe(2);
  expect(ifc.fills.length).toBe(1);
  const psetIds = ifc.elements.map((e) => e.pset['MemberId']).filter((x) => x !== undefined);
  expect(psetIds).not.toContain(east.id);
  expect(psetIds).not.toContain(circ.id);
  const members = ifc.elements.filter((e) => e.pset['MemberId'] !== undefined);
  expect(members.every((e) => e.storey === BIM_FLOOR_NAME)).toBe(true);
  const memberIds = out.map((m) => m.id);
  expect(new Set(psetIds)).toEqual(new Set(memberIds));
  for (const e of members) for (const [k, v] of Object.entries(e.pset)) if (/外部|external|Plate|Equipment|Poi/i.test(k)) expect(v, k).toBe('');
  const solid = out.filter((m) => m.kind !== 'pipe');
  const gids = globalIds(solid.map((m) => m.id));
  const byId = new Map(members.map((e) => [e.pset['MemberId'], e.guid]));
  solid.forEach((m, i) => expect(byId.get(m.id), `${m.kind} ${m.seq}`).toBe(gids[i]));
  expect(readdirSync(join(c.workDir, 'out')).filter((f) => !f.endsWith('.ifc'))).toEqual([]);
  await stubSave(c, 'second.ifc');
  await exportAs(c, 'ifc');
  const ifc2 = readIfc(join(c.workDir, 'out', 'second.ifc'));
  expect(new Set(ifc2.elements.map((e) => e.guid))).toEqual(new Set(ifc.elements.map((e) => e.guid)));

  // ---- FT-1211(手順 V の後に東の壁だけを候補へ戻した状態。ここでは丸柱の却下・南の壁の直しも残る) ----
  await stubSave(c);
  await exportAs(c, 'glb');
  const g = (await saveDefaults(c)).at(-1)!.split(/[\\/]/).at(-1)!;
  expect(g).toMatch(/^Room 棟_\d{8}-\d{4}\.glb$/);
  const glb = readGlb(join(c.workDir, 'out', g));
  const nodes = glb.nodes.filter((n) => n.extras?.['memberId'] !== undefined);
  console.log(`glb nodes: ${JSON.stringify(nodes.map((n) => [n.name, n.extras]))}`);
  expect(new Set(nodes.map((n) => n.extras!['memberId']))).toEqual(new Set(memberIds));
  const names = { wall: '壁', floor: '床', ceiling: '天井', column: '柱', pipe: '配管' } as Record<string, string>;
  for (const n of nodes) {
    const m = out.find((x) => x.id === n.extras!['memberId'])!;
    expect(n.extras!['kind']).toBe(m.kind);
    expect(n.name).toBe(`${names[m.kind]} ${m.seq}`);
  }
  const colors: Record<string, string> = { wall: '#4c8bf5', floor: '#7cb342', ceiling: '#ab47bc', column: '#fb8c00', pipe: '#00acc1' };
  const hex = (f: number[]) => `#${f.slice(0, 3).map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('')}`;
  const toSrgb = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
  for (const n of nodes) {
    const m = out.find((x) => x.id === n.extras!['memberId'])!;
    const mat = glb.materials[glb.meshes[n.mesh!]!.primitives[0]!.material!]!;
    const f = mat.pbrMetallicRoughness!.baseColorFactor!;
    const got = [hex(f), hex(f.slice(0, 3).map(toSrgb))];
    expect(got, `${m.kind} の色 ${JSON.stringify(f)}`).toContain(colors[m.kind]);
    expect(f[3]).toBe(1);
  }
});

test('FT-1212 設定で壁の既定の厚みを変えると再起動後も残り、次の当てはめの既定値の壁に使われる', async () => {
  test.setTimeout(RUN_MS);
  cur = await startBimCase('ft-1212', { objects: false, spacing: SPACING });
  const c = cur;
  const a = c.app;
  await openRoom(a, c.siteName);
  await a.testId('bim-wall-thickness').selectOption({ label: '200 mm' }).catch(async () => a.testId('bim-wall-thickness').selectOption('0.2'));
  await a.page.waitForTimeout(1_000);
  await relaunchAndOpen(a, c.fake, c.siteName);
  const shown = await a.testId('bim-wall-thickness').evaluate((s: HTMLSelectElement) => s.options[s.selectedIndex]!.text.trim());
  expect(shown).toMatch(/^200/);
  await fitFloor(a);
  const rec = await record(c);
  const walls = ofKind(rec.members, 'wall');
  for (const w of walls.filter((x) => x.defaultThickness)) expect(w.params.thickness).toBeCloseTo(0.2, 6);
  const east = wallOf(c, rec.members, 'east')!;
  expect.soft(east.defaultThickness, '東の壁 defaultThickness').toBe(false);
  expect.soft(near(east.params.thickness * 1000, 120, 10), `東の壁 ${east.params.thickness}`).toBe(true);
  expect(Object.values(rec.runs[0].conditions)).toContain(0.2);
  const south = wallOf(c, rec.members, 'south')!;
  await pressRow(c, south.id);
  await expect(field(c, 'thickness')).toHaveValue('200');
  await expect(field(c, 'thickness').locator('..')).toContainText('既定値');
});

test('FT-1202 クロップの箱を範囲にすると、箱の外から部材が作られない', async () => {
  test.setTimeout(RUN_MS);
  cur = await startBimCase('ft-1202', { objects: false, spacing: SPACING });
  const c = cur;
  const a = c.app;
  const o = c.room.dump.meta.origin;
  // 手順 C の後に face:x+ を 4 割の所まで D した箱(データセットの箱 −1〜11 m の x の上端を −1 + 0.4 × 12 = 3.8 m へ)を、手順 CB で置く。
  const box = { center: [o[0]! + 1.4, o[1]! + 5, o[2]! + 5], size: [4.8, 12, 12], yaw: 0 };
  await placeSiteCrop(a, c.fake, c.fake.F1, 'inst1', c.siteId, box as never);
  await openRoom(a, c.siteName);
  await expect(a.testId('view-cropping')).toBeVisible();
  const b1 = (await a.page.evaluate(() => (globalThis as unknown as { __siteVantageTestRenderer: { crop(): { box: { center: number[]; size: number[]; yaw: number } | null } | null } }).__siteVantageTestRenderer.crop()))!.box!;
  await a.testId('bim-range').selectOption('crop');
  await a.testId('bim-run').click();
  await confirmDialog(c, 1_000);
  await expect(a.testId('bim-result')).toBeVisible({ timeout: RUN_MS });
  await expect.poll(async () => (await bimRun(a))?.state, { timeout: WAIT_MS }).toBe('idle');
  const rec = await record(c);
  const xmax = b1.center[0]! + b1.size[0]! / 2 + 0.05;
  const xs = (m: Member): number[] => {
    if (m.kind === 'wall') return [m.params.start[0], m.params.end[0]];
    if (m.kind === 'floor' || m.kind === 'ceiling') return m.params.outline.map((p: number[]) => p[0]);
    if (m.kind === 'column') return [m.params.position[0]];
    return m.params.axis.map((p: number[]) => p[0]);
  };
  for (const m of rec.members) expect(Math.max(...xs(m)), `${m.kind} ${m.seq}`).toBeLessThanOrEqual(xmax);
  expect(wallOf(c, rec.members, 'west')).toBeDefined();
  expect(columnAt(c, rec.members, 2.0, 2.0)).toBeDefined();
  expect(columnAt(c, rec.members, 6.0, 4.0)).toBeUndefined();
  expect(wallOf(c, rec.members, 'east')).toBeUndefined();
  const rel = relOf(c);
  expect(rec.members.some((m) => m.kind === 'pipe' && m.params.axis.every((q: number[]) => near(rel(q, 0), 7.7, 0.2)))).toBe(false);
  expect(rec.runs[0].range.kind).toBe('crop');
  for (let i = 0; i < 3; i++) {
    expect(rec.runs[0].range.box.center[i]).toBeCloseTo(b1.center[i]!, 2);
    expect(rec.runs[0].range.box.size[i]).toBeCloseTo(b1.size[i]!, 2);
  }
  expect(existsSync(c.workDir)).toBe(true);
});
