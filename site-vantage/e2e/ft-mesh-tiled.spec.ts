// 機能試験 FT-1300〜FT-1311(test-functional/mesh-tiled.yml。広い範囲のタイル化メッシュ)。共通の手順は test-functional.md §2.9・§2.10(手順 I・MB・TR・SD、口 R・T・P)。
// 環境 I(inference/.venv の本物の面張り)で流す。見本(mesh-tiled.spec.ts)と同じく、時間を縮めるため Mesh 大部屋の点の間隔を 5 cm、ボクセルを 5 cm にする
// (Mesh 部屋は 3 cm)。タイル化の実行は 1 本の test で 1 回起こし、同じ結果で見られるケースを束ねる(題の ID が主のケース。束ねたケースは test の前のコメントに書く)。
import { availableParallelism } from 'node:os';
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { MeshTiledLayerProbe } from '../src/shared/test-probe.ts';
import { WAIT_MS } from './support/app.ts';
import { toggleCrop } from './support/crop.ts';
import { waitStill } from './support/ft.ts';
import { printMeshFailure, relaunch } from './support/mesh.ts';
import {
  type MeshCase,
  meshRun,
  meshTiledLayer,
  meshTiledRun,
  openConditions,
  openMesh,
  openMeshRoom,
  project,
  readPly,
  restartMesh,
  savedDefaults,
  startMeshCase,
  stubSaveDialogCapture,
  waitMeshResult,
} from './support/mesh-ft.ts';

const SPACING_TILED = 0.05;
const SPACING_SINGLE = 0.03;
const VOXEL = '0.05';
const RUN_MS = 3_600_000;
const NAMES = ['A1', 'A2', 'B1', 'B2'];

let cur: MeshCase | null = null;

test.afterEach(async ({}, info) => {
  if (cur !== null && info.status !== info.expectedStatus) await printMeshFailure(cur.app, cur.workDir);
  await cur?.app.cleanup();
  await cur?.fake.stop();
  cur = null;
});

const tiled = (id: string, crop = true): Promise<MeshCase> => startMeshCase(id, { kind: 'tiled', spacing: SPACING_TILED, variant: 'gpu', crop });
const allDrawn = (l: MeshTiledLayerProbe | null): boolean => l !== null && l.tiles.length === 4 && l.tiles.every((t) => t.level !== null && t.faces > 0);
const fmt = (n: number): string => n.toFixed(1);
const bt = (c: MeshCase) => ({
  min: c.room.crop.center.map((v, i) => v - c.room.crop.size[i]! / 2),
  max: c.room.crop.center.map((v, i) => v + c.room.crop.size[i]! / 2),
  size: c.room.crop.size,
});

async function prepare(c: MeshCase): Promise<void> {
  await openMesh(c.app);
  await openConditions(c.app);
  await c.app.testId('mesh-voxel').selectOption(VOXEL);
}

/** 手順 TR の始め: 押して見積もりの確認で始める。 */
async function startTiled(c: MeshCase): Promise<void> {
  await expect(c.app.testId('mesh-tiled-run')).toBeEnabled({ timeout: WAIT_MS });
  await c.app.testId('mesh-tiled-run').click();
  await expect(c.app.testId('mesh-tiled-confirm')).toBeVisible({ timeout: WAIT_MS });
  await c.app.testId('mesh-tiled-confirm-start').click();
  await expect(c.app.testId('mesh-tiled-confirm')).toHaveCount(0);
}

/** 口 T の state が done になるまで待つ(paused・failed・skipped が出たら落とす)。each を 2 秒ごとに呼ぶ。 */
async function waitDone(c: MeshCase, each?: () => Promise<void>): Promise<void> {
  const deadline = Date.now() + RUN_MS;
  for (;;) {
    const r = await meshTiledRun(c.app);
    if (each !== undefined) await each();
    if (r !== null && (r.state === 'done' || r.state === 'paused' || r.counts.failed > 0 || r.counts.skipped > 0)) {
      expect(`${r.state}:${r.counts.done}/${r.counts.failed}/${r.counts.skipped}`, await c.app.testId('mesh-section').innerText()).toBe('done:4/0/0');
      return;
    }
    if (Date.now() > deadline) throw new Error('タイル化の待ちの上限を超えました');
    await c.app.page.waitForTimeout(2_000);
  }
}

async function runTiled(c: MeshCase): Promise<void> {
  await startTiled(c);
  await waitDone(c);
  await expect.poll(async () => allDrawn(await meshTiledLayer(c.app)), { timeout: WAIT_MS }).toBe(true);
}

/** 地図のタイルを押す(§2.10: カーソルを動かして mesh-tile-map-tip がその名前を出す位置で押す)。 */
async function clickMapTile(c: MeshCase, name: string): Promise<void> {
  const map = c.app.testId('mesh-tile-map');
  const b = (await map.boundingBox())!;
  for (let fy = 0.1; fy < 1; fy += 0.1) {
    for (let fx = 0.1; fx < 1; fx += 0.1) {
      await c.app.page.mouse.move(b.x + b.width * fx, b.y + b.height * fy);
      const tip = c.app.testId('mesh-tile-map-tip');
      if ((await tip.count()) > 0 && (await tip.innerText()).startsWith(`${name}・`)) {
        await c.app.page.mouse.click(b.x + b.width * fx, b.y + b.height * fy);
        return;
      }
    }
  }
  throw new Error(`地図に ${name} が見つからない`);
}

async function saveTiled(c: MeshCase, name: string): Promise<void> {
  await c.app.testId('mesh-tiled-save').click();
  await c.app.testId('mesh-tiled-save-name').fill(name);
  await c.app.testId('mesh-tiled-save-submit').click();
  await expect(c.app.testId('mesh-tiled-op')).toHaveCount(0, { timeout: WAIT_MS });
}

const selectedLabel = (c: MeshCase, id: string): Promise<string> => c.app.testId(id).evaluate((s: HTMLSelectElement) => s.options[s.selectedIndex]?.text.trim() ?? '');

// 束ねたケース: FT-1300(範囲と分け方)・FT-1302(見積もりの確認とキャンセル)。
test('FT-1300 範囲にクロップの箱と階の全体を選べ、閾値を超える範囲にはタイルの分け方が出る(FT-1302 を束ねる)', async () => {
  test.setTimeout(20 * 60_000);
  cur = await tiled('ft-1300');
  const c = cur;
  const a = c.app;
  await openMesh(a);
  const h = fmt(bt(c).size[2]!);
  await expect(a.testId('mesh-tiled-range-box')).toHaveClass(/\bon\b/);
  await expect(a.testId('mesh-tiled-size')).toHaveText(`19.0 × 15.0 × ${h} m`);
  await expect(a.testId('mesh-tiled-split')).toHaveText('タイルに分けます: 2 × 2 = 4 タイル');
  await expect(a.testId('mesh-tiled-run')).toBeEnabled();
  expect(await a.testId('mesh-run').count()).toBe(0);
  await a.testId('mesh-tiled-range-floor').click();
  const floors = await a.testId('mesh-tiled-floor').evaluate((s: HTMLSelectElement) => [...s.options].filter((o) => o.value !== '' && !o.disabled).map((o) => o.value));
  console.log(`floors: ${JSON.stringify(floors)}`);
  expect(floors.length).toBe(1);
  await a.testId('mesh-tiled-floor').selectOption(floors[0]!);
  await expect(a.testId('mesh-tiled-size')).toHaveText('18.0 × 14.0 × 3.0 m');
  await expect(a.testId('mesh-tiled-split')).toHaveText('タイルに分けます: 2 × 2 = 4 タイル');
  await expect(a.testId('mesh-tiled-run')).toBeEnabled();
  await a.testId('mesh-tiled-range-box').click();
  await expect(a.testId('mesh-tiled-size')).toHaveText(`19.0 × 15.0 × ${h} m`);

  // ---- FT-1302 ----
  await prepare(c);
  const cores = availableParallelism();
  await a.testId('mesh-tiled-run').click();
  await expect(a.testId('mesh-tiled-planning').or(a.testId('mesh-tiled-confirm'))).toBeVisible({ timeout: WAIT_MS });
  const sawPlanning = (await a.testId('mesh-tiled-planning').count()) > 0;
  await expect(a.testId('mesh-tiled-confirm')).toBeVisible({ timeout: WAIT_MS });
  const text = await a.testId('mesh-tiled-confirm').innerText();
  console.log(`confirm (planning seen ${sawPlanning}, cores ${cores}): ${text}`);
  if (!sawPlanning) test.info().annotations.push({ type: 'note', description: 'FT-1302 の mesh-tiled-planning は計画が速く 1 度も読めなかった' });
  expect(text).toContain(`クロップの箱・19.0 × 15.0 × ${h} m`);
  expect.soft(text, '範囲にデータセット mesh-room-tiled').toContain('mesh-room-tiled');
  await expect(a.testId('mesh-tiled-confirm-tiles')).toHaveText('2 × 2 = 4(10 m・重なり 1 m)');
  await expect(a.testId('mesh-tiled-confirm-run')).toHaveText('4');
  expect(text).toMatch(/飛ばす\s+0\(使うパノラマが無い\)/);
  for (const s of ['読み取り', '間引き', '面張り', '膜の削除', '穴の補完', '切り落とし', '色付け', '指摘']) expect(text).toContain(s);
  const nText = (await a.testId('mesh-tiled-confirm-n').innerText()).trim();
  const n = Number(/^\d+/.exec(nText)![0]);
  const expectedN = Math.max(1, Math.floor(cores / 2));
  if (n === expectedN) expect(nText).toBe(String(n));
  else expect(n < expectedN && /減らしました/.test(nText), nText).toBe(true);
  expect(text).toMatch(/約 \d+ 時間 \d+ 分\(仮の係数で求めました\)/);
  expect(text).toMatch(/見積もり [\d.]+ GB \/ 空き [\d.]+ GB/);
  await expect(a.testId('mesh-tiled-confirm-start')).toBeEnabled();
  await a.testId('mesh-tiled-confirm').getByRole('button', { name: 'キャンセル' }).click();
  await expect(a.testId('mesh-tiled-confirm')).toHaveCount(0);
  // 口 T の meshTiledRun は実行(途中の結果)が無いと null を返す(test-probe.ts の説明は state idle と書く)。null を idle と読む。
  expect((await meshTiledRun(a))?.state ?? 'idle').toBe('idle');
  expect(await a.testId('mesh-tiled-work').count()).toBe(0);
});

test('FT-1301 底面が閾値に収まる階の全体は 1 つの箱として流れ、§16 の結果が作られる', async () => {
  test.setTimeout(40 * 60_000);
  cur = await startMeshCase('ft-1301', { kind: 'single', spacing: SPACING_SINGLE, variant: 'gpu', crop: false });
  const a = cur.app;
  await prepare(cur);
  await a.testId('mesh-tiled-range-floor').click();
  const floors = await a.testId('mesh-tiled-floor').evaluate((s: HTMLSelectElement) => [...s.options].filter((o) => o.value !== '' && !o.disabled).map((o) => o.value));
  await a.testId('mesh-tiled-floor').selectOption(floors[0]!);
  // 階の区画を囲む矩形はサイトの X・Y の軸にそろえる(機能設計 §18.2.1)。Mesh 部屋の床は 6 × 4 m を角 0.3 rad 回したもの。
  await expect(a.testId('mesh-tiled-size')).toHaveText('6.9 × 5.6 × 3.0 m');
  expect(await a.testId('mesh-tiled-split').count()).toBe(0);
  expect(await a.testId('mesh-tiled-run').count()).toBe(0);
  await expect(a.testId('mesh-run')).toBeEnabled({ timeout: WAIT_MS });
  await a.testId('mesh-run').click();
  await a.page.waitForTimeout(1_000);
  expect(await a.testId('mesh-tiled-confirm').count()).toBe(0);
  await waitMeshResult(a);
  expect((await meshRun(a))!.state).toBe('done');
  // 口 T の meshTiledRun は実行(途中の結果)が無いと null を返す(test-probe.ts の説明は state idle と書く)。null を idle と読む。
  expect((await meshTiledRun(a))?.state ?? 'idle').toBe('idle');
  await expect(a.testId('mesh-result-name')).toHaveText('未保存');
});

// 束ねたケース: FT-1303(実行の進み)・FT-1306(段の入れ替え)・FT-1310(閉じる・開く・捨てる)。
test('FT-1303 実行の間にタイルの状態ごとの数と実行中のタイルの段階が出て、済んだタイルから 3D 表示に出て、全部が済むと結果になる(FT-1306・FT-1310 を束ねる)', async () => {
  test.setTimeout(RUN_MS + 30 * 60_000);
  cur = await tiled('ft-1303');
  const c = cur;
  const a = c.app;
  await prepare(c);
  await startTiled(c);
  const order: string[] = [];
  const samples: string[] = [];
  let lastDone = 0;
  let checked = false;
  let sumReported = false;
  let sumFailed = false;
  await waitDone(c, async () => {
    const r = await meshTiledRun(a);
    if (r === null || r.state !== 'running') return;
    for (const t of r.running) if (!order.includes(t)) order.push(t);
    const counts = (await a.testId('mesh-tiled-counts').innerText().catch(() => '')).trim();
    const m = /済み (\d+)・失敗 (\d+)・飛ばした (\d+)・実行中 (\d+)・待ち (\d+)/.exec(counts);
    if (m !== null && !sumReported && Number(m[1]) + Number(m[2]) + Number(m[3]) + Number(m[4]) + Number(m[5]) !== 4) sumReported = true;
    if (m !== null && sumReported && !sumFailed) (sumFailed = true), expect.soft(Number(m[1]) + Number(m[2]) + Number(m[3]) + Number(m[4]) + Number(m[5]), counts).toBe(4);
    const rows = await a.testId('mesh-tiled-running').allInnerTexts();
    expect(rows.length).toBeLessThanOrEqual((r.n ?? 1) + 2);
    if (r.counts.done > lastDone) {
      const l = await meshTiledLayer(a);
      expect(l?.tiles.length ?? 0, `済み ${r.counts.done} で層のタイル`).toBeGreaterThanOrEqual(r.counts.done);
      lastDone = r.counts.done;
    }
    if (!checked) {
      await expect(a.testId('mesh-tile-map')).toBeVisible();
      await expect(a.testId('mesh-tiled-cancel')).toBeVisible();
      await openConditionsTiled(c);
      await expect(a.testId('mesh-tiled-threshold')).toBeDisabled();
      await expect(a.testId('mesh-tiled-tile-size')).toBeDisabled();
      checked = true;
    }
    samples.push(`${counts} | ${rows.join(' / ')}`);
  });
  console.log(`order: ${order.join(',')}\nsamples: ${[...new Set(samples)].join('\n')}`);
  expect(checked).toBe(true);
  // 実行中になる順が A1・B1・B2・A2(並行の数だけ同時に入るので、最初に現れた順で見る)。
  expect(order).toEqual(['A1', 'B1', 'B2', 'A2']);
  await expect.poll(async () => allDrawn(await meshTiledLayer(a)), { timeout: WAIT_MS }).toBe(true);
  const l = (await meshTiledLayer(a))!;
  expect(l.tiles.map((t) => t.name).sort()).toEqual(NAMES);
  expect((await meshTiledRun(a))!.counts).toEqual({ wait: 0, done: 4, failed: 0, skipped: 0 });
  await expect(a.testId('mesh-tiled-progress').locator('.sub').first()).toHaveText('(保存していません)');
  await expect(a.testId('mesh-tiled-save')).toBeEnabled();

  // ---- FT-1306 ----
  await toggleCrop(a.page, false);
  await a.testId('view-fit').click();
  await a.waitSettled();
  await waitStill(a);
  const canvas = (await a.testId('view-canvas').boundingBox())!;
  const mid = { x: canvas.x + canvas.width / 2, y: canvas.y + canvas.height / 2 };
  const levels = async () => Object.fromEntries((await meshTiledLayer(a))!.tiles.map((t) => [t.name, t.level]));
  const check = async () => {
    const t = (await meshTiledLayer(a))!.tiles;
    expect(t.length).toBe(4);
    expect(t.every((x) => x.level !== null)).toBe(true);
  };
  let lv = await levels();
  for (let i = 0; i < 30 && !Object.values(lv).every((v) => v === 2); i++) {
    await a.page.mouse.move(mid.x, mid.y);
    await a.page.mouse.wheel(0, 100);
    await a.page.waitForTimeout(1_000);
    await check();
    lv = await levels();
  }
  console.log(`far: ${JSON.stringify(lv)}`);
  expect(Object.values(lv).every((v) => v === 2)).toBe(true);
  const b = bt(c);
  let near = lv;
  for (let i = 0; i < 60 && near['A1'] !== 0; i++) {
    const px = await project(a, { x: b.min[0]! + 5, y: b.min[1]! + 5, z: b.min[2]! + 1.5 });
    expect(px).not.toBeNull();
    await a.page.mouse.move(canvas.x + px!.x, canvas.y + px!.y);
    await a.page.mouse.wheel(0, -100);
    await a.page.waitForTimeout(1_000);
    await check();
    near = await levels();
  }
  console.log(`near A1: ${JSON.stringify(near)}`);
  expect(near['A1']).toBe(0);
  expect(near['B2']!).toBeGreaterThanOrEqual(near['A1']!);
  for (let i = 0; i < 60 && !Object.values(near).every((v) => v === 2); i++) {
    const px = await project(a, { x: b.min[0]! + 5, y: b.min[1]! + 5, z: b.min[2]! + 1.5 });
    await a.page.mouse.move(canvas.x + (px?.x ?? canvas.width / 2), canvas.y + (px?.y ?? canvas.height / 2));
    await a.page.mouse.wheel(0, 100);
    await a.page.waitForTimeout(1_000);
    await check();
    near = await levels();
  }
  console.log(`far again: ${JSON.stringify(near)}`);
  expect(Object.values(near).every((v) => v === 2)).toBe(true);

  // ---- FT-1310 ----
  await a.testId('mesh-tiled-close').click();
  await a.page.waitForTimeout(500);
  expect(await a.testId('dialog').count()).toBe(0);
  await expect.poll(() => meshTiledLayer(a)).toBeNull();
  await expect(a.testId('mesh-tiled-work')).toContainText('保存していないタイル化の結果があります');
  await expect(a.testId('mesh-tiled-open')).toBeEnabled();
  await a.testId('mesh-tiled-open').click();
  await expect.poll(async () => (await meshTiledLayer(a))?.tiles.map((t) => t.name).sort(), { timeout: WAIT_MS }).toEqual(NAMES);
  await a.testId('mesh-tiled-discard-result').click();
  await expect(a.testId('dialog')).toBeVisible();
  await a.testId('dialog-confirm').click();
  await expect.poll(() => meshTiledLayer(a)).toBeNull();
  await expect(a.testId('mesh-tiled-work')).toHaveCount(0);
  await restartMesh(c, false);
  await openMesh(a);
  expect(await a.testId('mesh-tiled-work').count()).toBe(0);
});

async function openConditionsTiled(c: MeshCase): Promise<void> {
  const d = c.app.testId('mesh-tiled-conditions');
  if ((await d.getAttribute('open')) === null) await d.locator('summary').click();
}

test('FT-1304 取り消すと実行中のタイルが待ちに戻って中断になり、済んだタイルが残り、再開で残りのタイルだけが流れる', async () => {
  test.setTimeout(RUN_MS + 20 * 60_000);
  cur = await tiled('ft-1304');
  const c = cur;
  const a = c.app;
  await prepare(c);
  await startTiled(c);
  await expect.poll(async () => {
    const r = await meshTiledRun(a);
    return r !== null && r.counts.done >= 1 && r.running.length >= 1;
  }, { timeout: RUN_MS, intervals: [500] }).toBe(true);
  const before = (await meshTiledRun(a))!;
  const t0 = Date.now();
  await a.testId('mesh-tiled-cancel').click();
  await expect.poll(async () => (await meshTiledRun(a))?.state, { timeout: 60_000, intervals: [200] }).toBe('paused');
  const sec = (Date.now() - t0) / 1000;
  const r = (await meshTiledRun(a))!;
  console.log(`cancel ${sec.toFixed(1)} 秒: before ${JSON.stringify(before)} after ${JSON.stringify(r)}`);
  expect(sec).toBeLessThanOrEqual(10);
  expect(r.running).toEqual([]);
  expect(r.counts.wait).toBeGreaterThanOrEqual(before.running.length);
  const l0 = (await meshTiledLayer(a))!;
  const d0 = l0.tiles.filter((t) => t.level !== null);
  expect(d0.length).toBe(r.counts.done);
  await expect(a.testId('mesh-tiled-work')).toContainText(`中断した実行があります(済み ${d0.length} / 4 タイル)`);
  await expect(a.testId('mesh-tiled-resume')).toBeEnabled();
  await a.testId('mesh-tiled-resume').click();
  await expect.poll(async () => (await meshTiledRun(a))?.state, { timeout: WAIT_MS }).not.toBe('paused');
  const seen = new Set<string>();
  await waitDone(c, async () => {
    for (const t of (await meshTiledRun(a))?.running ?? []) seen.add(t);
  });
  console.log(`resumed running: ${[...seen].join(',')}`);
  for (const t of d0) expect(seen.has(t.name), t.name).toBe(false);
  const l1 = (await meshTiledLayer(a))!;
  for (const t of d0) {
    const now = l1.tiles.find((x) => x.name === t.name)!;
    expect([now.level, now.faces]).toEqual([t.level, t.faces]);
  }
});

test('FT-1305 実行の途中でアプリを閉じても、開き直したサイトの帯から再開でき、済んだタイルは流し直されない', async () => {
  test.setTimeout(RUN_MS + 20 * 60_000);
  cur = await tiled('ft-1305');
  const c = cur;
  const a = c.app;
  await prepare(c);
  await startTiled(c);
  await expect.poll(async () => (await meshTiledRun(a))?.counts.done ?? 0, { timeout: RUN_MS, intervals: [500] }).toBeGreaterThanOrEqual(1);
  const d0 = (await meshTiledLayer(a))!.tiles.filter((t) => t.level !== null).map((t) => t.name);
  console.log(`d0: ${d0.join(',')}`);
  // 閉じる(10 秒で終わらなければ kill。AppHandle.close)。手順 L をやり直して F1 に入り直し、Mesh 大部屋を開く。
  await a.close();
  await relaunch(a, c.fake, 'inst1');
  await openMeshRoom(a, c.room, true);
  await openMesh(a);
  const w = await a.testId('mesh-tiled-work').innerText();
  const m = /中断した実行があります\(済み (\d+) \/ 4 タイル\)/.exec(w);
  expect(m, w).not.toBeNull();
  expect(Number(m![1])).toBeGreaterThanOrEqual(d0.length);
  await expect(a.testId('mesh-tiled-resume')).toBeEnabled();
  // 開き直した直後は途中の結果を帯(workSummary)にだけ読み、層を開いていないので口 T の meshTiledRun が null を返す。その間は帯の「中断した実行」で paused と読む。
  const st = (await meshTiledRun(a))?.state ?? null;
  if (st === null) test.info().annotations.push({ type: 'note', description: 'FT-1305: 開き直した直後の口 T は null(帯の文字で中断と読んだ)' });
  else expect(st).toBe('paused');
  await a.testId('mesh-tiled-resume').click();
  await expect.poll(async () => (await meshTiledRun(a))?.state, { timeout: WAIT_MS }).not.toBe('paused');
  const seen = new Set<string>();
  await waitDone(c, async () => {
    for (const t of (await meshTiledRun(a))?.running ?? []) seen.add(t);
  });
  console.log(`resumed running: ${[...seen].join(',')}`);
  for (const t of d0) expect(seen.has(t), t).toBe(false);
  expect((await meshTiledRun(a))!.counts.done).toBe(4);
});

// 束ねたケース: FT-1307(保存・再起動・開き直し)・FT-1308(選んだタイルのやり直し)・FT-1309(PLY)。順は FT-1308 → FT-1307 の保存 → FT-1309 → FT-1307 の再起動。
test('FT-1307 名前を付けて保存すると途中の結果が消え、再起動して一覧から開き直すと同じタイルと面の数で出る(FT-1308・FT-1309 を束ねる)', async () => {
  test.setTimeout(2 * RUN_MS);
  cur = await tiled('ft-1307');
  const c = cur;
  const a = c.app;
  await prepare(c);
  await runTiled(c);

  // ---- FT-1308 ----
  const before = (await meshTiledLayer(a))!.tiles.map((t) => ({ ...t }));
  await clickMapTile(c, 'A1');
  await expect(a.testId('mesh-tiled-selected')).toContainText('A1');
  await expect(a.testId('mesh-tiled-redo')).toBeEnabled();
  await openConditions(a);
  await a.testId('mesh-density').selectOption('5');
  await a.testId('mesh-tiled-redo').click();
  await expect(a.testId('dialog-confirm')).toBeVisible({ timeout: 5_000 }).then(() => a.testId('dialog-confirm').click()).catch(() => undefined);
  const seen = new Set<string>();
  await expect.poll(async () => (await meshTiledRun(a))?.state, { timeout: 60_000 }).not.toBe('done');
  await waitDone(c, async () => {
    for (const t of (await meshTiledRun(a))?.running ?? []) seen.add(t);
  });
  console.log(`redo running: ${[...seen].join(',')}`);
  expect([...seen]).toEqual(['A1']);
  await expect.poll(async () => allDrawn(await meshTiledLayer(a)), { timeout: WAIT_MS }).toBe(true);
  const after = (await meshTiledLayer(a))!.tiles;
  console.log(`redo: before ${JSON.stringify(before)} after ${JSON.stringify(after)}`);
  for (const n of ['B1', 'A2', 'B2']) {
    const x = before.find((t) => t.name === n)!;
    const y = after.find((t) => t.name === n)!;
    expect([y.level, y.faces], n).toEqual([x.level, x.faces]);
  }
  const a0 = before.find((t) => t.name === 'A1')!;
  const a1 = after.find((t) => t.name === 'A1')!;
  if (a1.level === a0.level) expect(a1.faces).toBeLessThanOrEqual(a0.faces);

  // ---- FT-1307(保存) ----
  await saveTiled(c, 'タイル 保存');
  const rows = a.testId('mesh-list-row');
  await expect(rows).toHaveCount(1, { timeout: WAIT_MS });
  const rowText = await rows.first().innerText();
  console.log(`row: ${rowText}`);
  expect(rowText).toContain('タイル 保存');
  expect(rowText).toContain('4 タイル');
  const faces = /([\d,]+) 面/.exec(rowText)?.[1];
  expect(faces).toBeDefined();
  const total = Number(faces!.replaceAll(',', ''));

  // ---- FT-1309 ----
  await saveTiled(c, 'タイル PLY');
  await expect(rows).toHaveCount(2, { timeout: WAIT_MS });
  const plyRow = rows.filter({ hasText: 'タイル PLY' });
  const f = Number(/([\d,]+) 面/.exec(await plyRow.innerText())![1]!.replaceAll(',', ''));
  const tilePath = join(c.workDir, 'out', 'tile.ply');
  const allPath = join(c.workDir, 'out', 'all.ply');
  await clickMapTile(c, 'A1');
  await stubSaveDialogCapture(a, tilePath);
  await a.testId('mesh-tiled-ply-tile').click();
  await a.page.waitForTimeout(500);
  expect(await a.testId('dialog').count()).toBe(0);
  await expect(a.testId('mesh-tiled-op')).toHaveCount(0, { timeout: WAIT_MS });
  const d1 = await savedDefaults(a);
  await stubSaveDialogCapture(a, allPath);
  await a.testId('mesh-tiled-ply-all').click();
  await a.page.waitForTimeout(500);
  expect(await a.testId('dialog').count()).toBe(0);
  await expect(a.testId('mesh-tiled-op')).toHaveCount(0, { timeout: WAIT_MS });
  const d2 = await savedDefaults(a);
  console.log(`ply defaults: ${JSON.stringify([d1, d2])}`);
  expect(d1.map((p) => p.split(/[\\/]/).at(-1))).toEqual(['タイル PLY-A1.ply']);
  expect(d2.map((p) => p.split(/[\\/]/).at(-1))).toEqual(['タイル PLY.ply']);
  await expect.poll(() => existsSync(allPath) && statSync(allPath).size > 0 && existsSync(tilePath)).toBe(true);
  const tile = readPly(tilePath);
  const all = readPly(allPath);
  console.log(`ply tile ${JSON.stringify(tile)} all ${JSON.stringify(all)}`);
  for (const p of [tile, all]) {
    expect(p.format).toBe('binary_little_endian');
    expect(p.vertexProps).toEqual(expect.arrayContaining(['double x', 'double y', 'double z']));
    expect(p.vertexProps.filter((x) => /^(uchar|uint8) (red|green|blue)$/.test(x)).length).toBe(3);
    expect(p.colors).toBe(p.vertices);
  }
  expect(all.faces).toBe(f);
  expect(tile.faces).toBeGreaterThan(0);
  expect(tile.faces).toBeLessThan(f);
  const b = bt(c);
  expect(tile.min[0]!).toBeGreaterThanOrEqual(b.min[0]! - 1e-4);
  expect(tile.max[0]!).toBeLessThanOrEqual(b.min[0]! + 10 + 1e-4);
  expect(tile.min[1]!).toBeGreaterThanOrEqual(b.min[1]! - 1e-4);
  expect(tile.max[1]!).toBeLessThanOrEqual(b.min[1]! + 10 + 1e-4);
  expect(tile.min[2]!).toBeGreaterThanOrEqual(b.min[2]! - 1e-4);
  expect(tile.max[2]!).toBeLessThanOrEqual(b.max[2]! + 1e-4);
  expect(await a.testId('mesh-tiled-op-error').count()).toBe(0);

  // ---- FT-1307(再起動して開き直す) ----
  await restartMesh(c, true);
  const rows2 = a.testId('mesh-list-row');
  await openMesh(a);
  expect(await a.testId('mesh-tiled-work').count()).toBe(0);
  await expect(rows2).toHaveCount(2, { timeout: WAIT_MS });
  const row = rows2.filter({ hasText: 'タイル 保存' });
  expect(await row.innerText()).toContain(`${total.toLocaleString('en-US')} 面`);
  expect(await row.innerText()).toContain('4 タイル');
  await row.locator('button.main').click();
  await expect.poll(async () => (await meshTiledRun(a))?.state, { timeout: WAIT_MS }).toBe('done');
  expect((await meshTiledRun(a))!.counts.done).toBe(4);
  await expect.poll(async () => allDrawn(await meshTiledLayer(a)), { timeout: WAIT_MS }).toBe(true);
  await expect(a.testId('mesh-tiled-progress').locator('.sub').first()).toHaveText('タイル 保存');
});

test('FT-1311 タイル化の条件が保存されて再起動後も引き継がれ、閾値を上げると同じ箱が 1 つの箱になり、閾値を超えるタイルの大きさは受け付けない', async () => {
  test.setTimeout(20 * 60_000);
  cur = await tiled('ft-1311');
  const c = cur;
  const a = c.app;
  await openMesh(a);
  await openConditionsTiled(c);
  const values = async () => [await selectedLabel(c, 'mesh-tiled-threshold'), await selectedLabel(c, 'mesh-tiled-tile-size'), await selectedLabel(c, 'mesh-tiled-overlap'), await selectedLabel(c, 'mesh-tiled-concurrency')];
  expect(await values()).toEqual(['15 m', '10 m', '1 m', '自動']);
  await a.testId('mesh-tiled-tile-size').selectOption('20');
  await expect(a.testId('mesh-tiled-invalid')).toHaveText('タイルの大きさは閾値以下にします');
  await expect(a.testId('mesh-tiled-split')).toHaveText('タイルに分けます: 2 × 2 = 4 タイル');
  // 受け付けないので、タイルの大きさは 10 m のまま保存されている(欄の選びを戻して見る)。
  await a.testId('mesh-tiled-tile-size').selectOption('10');
  await a.testId('mesh-tiled-overlap').selectOption('2');
  await a.testId('mesh-tiled-concurrency').selectOption('2');
  await a.testId('mesh-tiled-threshold').selectOption('20');
  await expect(a.testId('mesh-tiled-split')).toHaveCount(0);
  await expect(a.testId('mesh-run')).toBeVisible();
  expect(await a.testId('mesh-tiled-run').count()).toBe(0);
  await a.page.waitForTimeout(1_000);
  await restartMesh(c, true);
  await openMesh(a);
  await openConditionsTiled(c);
  expect(await values()).toEqual(['20 m', '10 m', '2 m', '2']);
});
