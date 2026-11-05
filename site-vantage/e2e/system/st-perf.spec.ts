// 総合試験 性能のうち環境 F で測れるもの(ST-P4・ST-P5 のメモリ)と、ST-P3 の参考値(ソフトウェア描画なので判定には使わない)。
import { expect, test } from '@playwright/test';
import type { SiteDef } from '../fake-ivion/catalog.ts';
import { ProceduralCloud } from '../fake-ivion/cloud.ts';
import { POINT_BYTES } from '../fake-ivion/potree-encode.ts';
import type { FakeIvion } from '../fake-ivion/server.ts';
import type { AppHandle } from '../support/app.ts';
import { canvasCenter, drag, holdKey, memoryBudget, observe, prepA, sleep, startFake, stLaunch, wheel } from './st-support.ts';

const GiB = 2 ** 30;
let fakes: FakeIvion[] = [];
let app: AppHandle | null = null;

test.afterEach(async () => {
  await app?.cleanup();
  app = null;
  for (const f of fakes) await f.stop();
  fakes = [];
});

async function workingSet(a: AppHandle): Promise<number> {
  return a.app.evaluate(({ app: e }) => e.getAppMetrics().reduce((s, m) => s + m.memory.workingSetSize, 0) * 1024);
}

type Budget = Record<string, number | null>;

/** 1 秒ごとに memoryBudget を読む。 */
function sampler(a: AppHandle): { samples: (Budget & { t: number })[]; stop: () => void } {
  const samples: (Budget & { t: number })[] = [];
  let busy = false;
  const id = setInterval(() => {
    if (busy) return;
    busy = true;
    memoryBudget(a)
      .then((b) => samples.push({ ...b, t: Date.now() }))
      .catch(() => undefined)
      .finally(() => {
        busy = false;
      });
  }, 1000);
  return { samples, stop: () => clearInterval(id) };
}

const maxOf = (xs: readonly (number | null)[]): number => xs.reduce<number>((m, v) => Math.max(m, v ?? 0), 0);

test('ST-P4 点の上限を最大にしても保持する点データが 4 GiB を超えず、古いものから解放する', async () => {
  test.setTimeout(40 * 60_000);
  const f = await startFake();
  fakes.push(f);
  app = await stLaunch('ST-P4');
  await prepA(app, f);
  await app.testId('point-budget').selectOption(String(100_000_000));
  await sleep(2000);
  const m0 = await workingSet(app);
  const s = sampler(app);
  const ws: { t: number; bytes: number }[] = [];
  const wsId = setInterval(() => {
    workingSet(app!)
      .then((bytes) => ws.push({ t: Date.now(), bytes }))
      .catch(() => undefined);
  }, 5000);
  const t0 = Date.now();
  await app.openSite('S-L');
  await expect.poll(() => app!.drawnPoints(), { timeout: 120_000 }).toBeGreaterThan(0);
  await sleep(3000);
  const firstRanges = new Set(f.records.filter((r) => r.file === 'octree.bin' && r.status === 206 && r.range !== null).map((r) => r.range!));
  const c = await canvasCenter(app);
  await wheel(app, -120, 20);
  let evictionSeenAt: number | null = null;
  let reached35At: number | null = null;
  let i = 0;
  while (Date.now() - t0 < 30 * 60_000) {
    await holdKey(app, 'KeyW', 2500, true);
    await drag(app, c.width * 0.12, i % 5 === 0 ? 20 : -5, { steps: 6 });
    await holdKey(app, i % 3 === 0 ? 'KeyQ' : 'KeyE', 300, true);
    i++;
    const last = s.samples.at(-1);
    if (last === undefined) continue;
    if (reached35At === null && (last['retainedBytes'] ?? 0) >= 3.5 * GiB) reached35At = Date.now();
    if (reached35At !== null && evictionSeenAt === null && (last['evictedNodes'] ?? 0) > 0) evictionSeenAt = Date.now();
    // 解放が始まってから 2 分は読み続けて上限を見る。
    if (evictionSeenAt !== null && Date.now() - evictionSeenAt > 120_000) break;
  }
  // 最初の視点へ戻る。
  const mark = f.records.length;
  await app.testId('view-fit').click();
  await sleep(20_000);
  const reRequested = f.records.slice(mark).filter((r) => r.file === 'octree.bin' && r.range !== null && firstRanges.has(r.range)).length;
  s.stop();
  clearInterval(wsId);
  const retainedMax = maxOf(s.samples.map((x) => x['retainedBytes'] ?? null));
  const afterEviction = evictionSeenAt === null ? [] : s.samples.filter((x) => x.t >= evictionSeenAt!);
  const retainedMaxAfterEviction = maxOf(afterEviction.map((x) => x['retainedBytes'] ?? null));
  const completedDuringAfter = afterEviction.length < 2 ? 0 : (afterEviction.at(-1)!['completedRequests'] ?? 0) - (afterEviction[0]!['completedRequests'] ?? 0);
  const wsMax = Math.max(...ws.map((w) => w.bytes));
  const measured = {
    durationMin: Number(((Date.now() - t0) / 60000).toFixed(1)),
    retainedMaxGiB: Number((retainedMax / GiB).toFixed(3)),
    reached35: reached35At !== null,
    evictedNodesMax: maxOf(s.samples.map((x) => x['evictedNodes'] ?? null)),
    retainedMaxAfterEvictionGiB: Number((retainedMaxAfterEviction / GiB).toFixed(3)),
    completedAfterEviction: completedDuringAfter,
    firstRanges: firstRanges.size,
    reRequestedAfterReturn: reRequested,
    m0GiB: Number((m0 / GiB).toFixed(3)),
    workingSetMaxGiB: Number((wsMax / GiB).toFixed(3)),
    workingSetOverM0GiB: Number(((wsMax - m0) / GiB).toFixed(3)),
    inFlightMaxGiB: Number((maxOf(s.samples.map((x) => x['inFlightBytes'] ?? null)) / GiB).toFixed(3)),
    samples: s.samples.length,
  };
  observe('ST-P4', { measured, series: s.samples.filter((_, k) => k % 30 === 0).map((x) => ({ t: Math.round((x.t - t0) / 1000), r: x['retainedBytes'], e: x['evictedNodes'], c: x['completedRequests'] })) });
  expect(measured.reached35, 'retainedBytes が 3.5 GiB に届かない(blocked)').toBe(true);
  expect(retainedMax).toBeLessThanOrEqual(4 * GiB);
  expect(measured.evictedNodesMax).toBeGreaterThan(0);
  expect(completedDuringAfter).toBeGreaterThan(0);
  expect(reRequested).toBeGreaterThan(0);
  expect(wsMax - m0).toBeLessThanOrEqual(5 * GiB);
});

/** 1 ノード 約 60 MiB(圧縮。偽 IVION は無圧縮の Brotli なので解凍後もほぼ同じ)の S-L の形のサイト。 */
function bigNodeSite(): SiteDef {
  const box = { min: [0, 0, 0] as const, max: [4000, 4000, 4000] as const };
  // 1 点は 24 バイト(position 16・rgb 8)。18 で割ると 1 ノードが 80 MiB になり、1 要求の上限 64 MiB(MAX_READ_BYTES)を超えて
  // 読み込みが口の検証で拒まれ、octree の要求が 1 本も出なかった(2026-11-03 ST-P5 の切り分け)。
  const perNode = Math.floor((60 * 2 ** 20) / POINT_BYTES);
  const nodes = (8 ** 3 - 1) / 7;
  return { id: 207, name: 'S-P5', datasets: [{ key: 'P5', id: 57, name: 'p5', box: box as never, cloud: (() => {
    let made: ProceduralCloud | null = null;
    return () => (made ??= new ProceduralCloud({ name: 'p5', box: box as never, seed: 'p5', points: perNode * nodes, maxLevel: 2, color: [65280, 0, 0], rgbMax: [65280, 0, 0] }));
  })() }] };
}

test('ST-P5 読み込み途中のデータが 1 GiB を超えず、超える読み込みが控えられる', async () => {
  test.setTimeout(15 * 60_000);
  const f = await startFake({ extraSites: [bigNodeSite()] });
  fakes.push(f);
  f.inject({ path: '/_cdn/207', file: 'octree.bin', delayMs: 5_000, action: { type: 'pass' } });
  app = await stLaunch('ST-P5');
  await prepA(app, f);
  await app.testId('point-budget').selectOption(String(100_000_000));
  const s = sampler(app);
  const open: { t: number; n: number }[] = [];
  const openId = setInterval(() => open.push({ t: Date.now(), n: f.records.filter((r) => r.file === 'octree.bin' && !r.finished && !r.aborted).length }), 1000);
  const t0 = Date.now();
  await app.openSite('S-P5');
  const c = await canvasCenter(app);
  while (Date.now() - t0 < 5 * 60_000) {
    await wheel(app, -120, 3);
    await drag(app, c.width * 0.1, 0, { steps: 5 });
    await holdKey(app, 'KeyW', 1500, true);
    await sleep(1000);
  }
  s.stop();
  clearInterval(openId);
  const inFlight = s.samples.map((x) => x['inFlightBytes'] ?? null);
  const highIdx = s.samples.map((x, k) => ((x['inFlightBytes'] ?? 0) >= 0.7 * GiB ? k : -1)).filter((k) => k >= 0);
  const openDuringHigh = highIdx.map((k) => open.reduce((best, o) => (Math.abs(o.t - s.samples[k]!.t) < Math.abs(best.t - s.samples[k]!.t) ? o : best), open[0]!).n);
  const completed = s.samples.map((x) => x['completedRequests'] ?? 0);
  const deferred = s.samples.map((x) => x['deferredRequests'] ?? 0);
  const measured = {
    inFlightMaxGiB: Number((maxOf(inFlight) / GiB).toFixed(3)),
    mainQueuedMaxGiB: Number((maxOf(s.samples.map((x) => x['mainQueuedBytes'] ?? null)) / GiB).toFixed(3)),
    secondsAtOrAbove07GiB: highIdx.length,
    openRequestsMaxWhileHigh: openDuringHigh.length === 0 ? null : Math.max(...openDuringHigh),
    openRequestsMax: Math.max(0, ...open.map((o) => o.n)),
    deferredFirst: deferred[0] ?? 0,
    deferredLast: deferred.at(-1) ?? 0,
    completedFirst: completed[0] ?? 0,
    completedLast: completed.at(-1) ?? 0,
    completedMonotonic: completed.every((v, k) => k === 0 || v >= completed[k - 1]!),
    octreeRequests: f.records.filter((r) => r.file === 'octree.bin').length,
  };
  observe('ST-P5', { measured, series: s.samples.filter((_, k) => k % 10 === 0).map((x) => ({ t: Math.round((x.t - t0) / 1000), i: x['inFlightBytes'], q: x['mainQueuedBytes'], d: x['deferredRequests'], c: x['completedRequests'] })) });
  expect(measured.inFlightMaxGiB, 'inFlightBytes が 0.7 GiB に届かない(blocked)').toBeGreaterThanOrEqual(0.7);
  expect(maxOf(inFlight)).toBeLessThanOrEqual(GiB);
  expect(measured.mainQueuedMaxGiB).toBeLessThanOrEqual(1);
  expect(measured.openRequestsMaxWhileHigh ?? 0).toBeLessThan(32);
  expect(measured.deferredLast).toBeGreaterThan(measured.deferredFirst);
  expect(measured.completedLast).toBeGreaterThan(measured.completedFirst);
});

test('ST-P3 参考値: 読み込みの間の操作の反映(ソフトウェア描画・偽 IVION。判定に使わない)', async () => {
  test.setTimeout(5 * 60_000);
  const f = await startFake();
  fakes.push(f);
  app = await stLaunch('ST-P3-ref');
  await prepA(app, f);
  await app.testId('point-budget').selectOption(String(16_000_000));
  const s = sampler(app);
  const t0 = Date.now();
  await app.openSite('S-A');
  const c = await canvasCenter(app);
  const latency: { op: string; ms: number }[] = [];
  const reflect = async (op: string, act: () => Promise<void>, check: () => Promise<boolean>): Promise<void> => {
    const start = Date.now();
    await act();
    while (!(await check()) && Date.now() - start < 5000) await sleep(10);
    latency.push({ op, ms: Date.now() - start });
  };
  for (let k = 0; k < 5; k++) {
    await wheel(app, -120, 3);
    await drag(app, c.width * 0.05, 0, { steps: 5 });
    await app.openLeftSection('dataset');
    const box = app.testId('dataset-row').filter({ hasText: 'sa-blue' }).getByTestId('dataset-toggle');
    const was = await box.isChecked();
    await reflect('dataset', () => box.click(), async () => (await box.isChecked()) !== was);
    const dark = await app.page.evaluate(() => document.documentElement.classList.contains('dark'));
    await reflect('theme', () => app!.testId('theme').click(), async () => (await app!.page.evaluate(() => document.documentElement.classList.contains('dark'))) !== dark);
  }
  while (Date.now() - t0 < 30_000) await drag(app, c.width * 0.05, 0, { steps: 5 });
  s.stop();
  const windows: { c: number; d: number }[] = [];
  for (let k = 5; k < s.samples.length; k += 5) windows.push({ c: (s.samples[k]!['completedRequests'] ?? 0) - (s.samples[k - 5]!['completedRequests'] ?? 0), d: (s.samples[k]!['decompressedCount'] ?? 0) - (s.samples[k - 5]!['decompressedCount'] ?? 0) });
  observe('ST-P3', { reference: true, renderer: await app.webglRenderer(), latencyMs: latency, latencyMax: Math.max(...latency.map((l) => l.ms)), progressPer5s: windows });
});
