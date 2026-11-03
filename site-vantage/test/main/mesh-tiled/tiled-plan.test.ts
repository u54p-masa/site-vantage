// main/mesh-tiled/tiled-plan.ts(詳細設計 §19.4.2・§19.2.3・§19.9、機能設計 §18.2・§18.3.3・§18.3.4)。値を直接渡し、期待値は手で計算した値。
import { describe, expect, it, vi } from 'vitest';
import { RunLock } from '../../../src/main/ai/run-lock.ts';
import { estimateDiskBytes, estimateMemoryBytes, type PlanImage } from '../../../src/main/mesh/mesh-plan.ts';
import {
  type PlanDisk,
  planConcurrency,
  planDisk,
  planExpired,
  planSeconds,
  planTiled,
  remainingSeconds,
  replanTiled,
  type ReplanContext,
  selectRangePanoramas,
  selectRunTiles,
  TILED_PLAN,
  TILED_TIME,
  type TiledPlan,
  type TiledPlanContext,
  type TiledPlanResult,
  tileSeconds,
  toPlannedDto,
} from '../../../src/main/mesh-tiled/tiled-plan.ts';
import type { FloorView } from '../../../src/shared/bridge-api.ts';
import type { CropBox } from '../../../src/shared/crop.ts';
import { type AiMeshStatus, DEFAULT_MESH_CONDITIONS, MESH_LIMITS } from '../../../src/shared/mesh-api.ts';
import { DEFAULT_TILED_CONDITIONS, type MeshTiledConditions, type MeshTiledPlanRequest, type TiledManifest } from '../../../src/shared/mesh-tiled-api.ts';
import type { Vec3 } from '../../../src/shared/node-box.ts';
import { err, ok } from '../../../src/shared/result.ts';
import { tileToSite } from '../../../src/shared/tile-grid.ts';
import { doneFiles, tiledManifest } from '../../shared/tiled-fixture.ts';

const GIB = 1024 ** 3;
const JUDGE: AiMeshStatus = { variant: 'gpu', meshing: { usable: true }, holes: { usable: true }, mask: { usable: true }, pointing: { usable: true }, reasons: [], notices: [] };
const BIG_DISK: PlanDisk = { work: { drive: 'C', free: 1e15 }, temp: { drive: 'D', free: 1e15 } };

/** 中心 (0, 0, H/2)・yaw 0 の箱(R = サイト座標)。 */
const boxOf = (w: number, d: number, h = 3, center: Vec3 = [0, 0, h / 2], yaw = 0): CropBox => ({ center, size: [w, d, h], yaw });
const img = (imageId: number, position: Vec3, datasetId = 5, hidden = false): PlanImage => ({ imageId, datasetId, position, hidden });

let ids = 0;
function ctx(over: Partial<TiledPlanContext> & { images?: PlanImage[] } = {}): TiledPlanContext {
  const { images = [img(1, [0, 0, 1.5])], ...rest } = over;
  return {
    judge: JUDGE,
    lockOwner: null,
    savedCrop: null,
    readFloors: async () => ok([]),
    datasets: [{ id: 5, name: 'DS', streamable: true, version: null }],
    readImages: async () => ok(images),
    cores: 8,
    freeMemory: 64 * GIB,
    disk: BIG_DISK,
    now: 1000,
    uuid: () => `plan-${++ids}`,
    ...rest,
  };
}

function req(range: MeshTiledPlanRequest['range'], cells: number, tiled: Partial<MeshTiledConditions> = {}, estimate = { range: 100_000, core: 10_000 }): MeshTiledPlanRequest {
  return { handle: 1, range, datasets: [5], conditions: { ...DEFAULT_MESH_CONDITIONS }, tiled: { ...DEFAULT_TILED_CONDITIONS, ...tiled }, estimates: Array.from({ length: cells }, () => ({ ...estimate })) };
}

/** 箱の範囲の計画(保存したクロップの箱を同じ箱にする)。 */
async function planBox(box: CropBox, cells: number, over: Partial<TiledPlanContext> & { images?: PlanImage[] } = {}, tiled: Partial<MeshTiledConditions> = {}, estimates?: MeshTiledPlanRequest['estimates']): Promise<TiledPlanResult> {
  const r = req({ kind: 'box', box }, cells, tiled);
  return planTiled(estimates === undefined ? r : { ...r, estimates }, ctx({ savedCrop: box, ...over }));
}

const planOf = (r: TiledPlanResult): TiledPlan => {
  if (!r.ok) throw new Error(`plan refused: ${JSON.stringify(r.error)}`);
  return r.plan;
};
const reasonOf = (r: TiledPlanResult): unknown => (r.ok ? 'ok' : r.error.reason);
const tileOf = (p: TiledPlan, name: string) => p.tiles.find((t) => t.name === name)!;

describe('UT-2419 どちらの辺も閾値以下なら belowThreshold、どちらかが超えればタイル化する', () => {
  it('a〜c 箱の範囲', async () => {
    expect(reasonOf(await planBox(boxOf(15, 15), 4))).toBe('belowThreshold');
    const b = planOf(await planBox(boxOf(15.01, 5), 2));
    expect([b.grid.cols, b.grid.rows]).toEqual([2, 1]);
    const c = planOf(await planBox(boxOf(5, 15.01), 2));
    expect([c.grid.cols, c.grid.rows]).toEqual([1, 2]);
  });
  it('d 階の範囲 14 × 10', async () => {
    const floors: FloorView[] = [{ name: '1F', building: null, floor: 0, top: 3, id: 'f1', region: { xMin: 0, yMin: 0, xMax: 14, yMax: 10 } }];
    expect(reasonOf(await planTiled(req({ kind: 'floor', floorId: 'f1' }, 4), ctx({ readFloors: async () => ok(floors) })))).toBe('belowThreshold');
  });
});

describe('UT-2420 タイルの数が 400 を超える計画は tooManyTiles', () => {
  it('a. 100 × 100(20 × 20) b. 100 × 100.5(20 × 21)', async () => {
    const a = planOf(await planBox(boxOf(100, 100), 400, {}, { tileSize: 5, threshold: 10 }));
    expect(a.tiles).toHaveLength(400);
    expect(reasonOf(await planBox(boxOf(100, 100.5), 420, {}, { tileSize: 5, threshold: 10 }))).toBe('tooManyTiles');
  });
});

const FLOOR_F2: FloorView = { name: '2F', building: 'B', floor: 3, top: 7, id: 'f2', region: { xMin: 0, yMin: 0, xMax: 30, yMax: 20 } };

describe('UT-2421 階の範囲は区画の矩形と床から上端までで、c は底面の中心、yaw は 0', () => {
  it('readSiteModel を 1 回呼ぶ', async () => {
    const readFloors = vi.fn(async () => ok([FLOOR_F2]));
    const p = planOf(await planTiled(req({ kind: 'floor', floorId: 'f2' }, 6), ctx({ readFloors, images: [img(1, [15, 10, 4.5])] })));
    expect(p.range).toEqual({ kind: 'floor', floorId: 'f2', floorName: '2F', center: [15, 10, 3], yaw: 0, size: [30, 20, 4] });
    expect(readFloors).toHaveBeenCalledTimes(1);
  });
});

describe('UT-2422 サイトのモデルに無い階・区画の無い階・上端が床 + 0.5 m より高くない階は floorUnusable、階の無いサイトは noFloors', () => {
  const run = (floors: FloorView[], floorId = 'f2') => planTiled(req({ kind: 'floor', floorId }, 6), ctx({ readFloors: async () => ok(floors), images: [img(1, [15, 10, 4])] }));
  it('a〜f', async () => {
    expect(reasonOf(await run([{ ...FLOOR_F2, region: null }]))).toBe('floorUnusable');
    expect(reasonOf(await run([{ ...FLOOR_F2, top: null }]))).toBe('floorUnusable');
    expect(reasonOf(await run([{ ...FLOOR_F2, top: 3.5 }]))).toBe('floorUnusable');
    expect(reasonOf(await run([{ ...FLOOR_F2, top: 3.51 }]))).toBe('ok');
    expect(reasonOf(await run([]))).toBe('noFloors');
    expect(reasonOf(await run([FLOOR_F2], 'f9'))).toBe('floorUnusable');
  });
});

describe('UT-2423 箱の範囲は箱の底面の中心と箱の角で R を決め、格子が箱の辺の向きにそろう', () => {
  const yaw = Math.PI / 6;
  const box = boxOf(30, 12, 4, [50, 20, 4], yaw);
  it('a. c・yaw・W・D・H と A1 の芯の角', async () => {
    const p = planOf(await planBox(box, 6, { images: [img(1, [50, 20, 3])] }));
    expect(p.range).toEqual({ kind: 'box', center: [50, 20, 2], yaw, size: [30, 12, 4] });
    expect([p.grid.cols, p.grid.rows]).toEqual([3, 2]);
    const a1 = tileOf(p, 'A1');
    expect([a1.core.min[0], a1.core.min[1]]).toEqual([-15, -6]);
    // 箱の角(手で計算): c + Rz(30°)·(−15, −6)。
    const corner = [50 + Math.cos(yaw) * -15 - Math.sin(yaw) * -6, 20 + Math.sin(yaw) * -15 + Math.cos(yaw) * -6];
    expect(corner[0]).toBeCloseTo(40.0096189, 6);
    const got = tileToSite(a1.core.min, p.frame);
    expect(Math.abs(got[0] - corner[0]!)).toBeLessThanOrEqual(1e-9);
    expect(Math.abs(got[1] - corner[1]!)).toBeLessThanOrEqual(1e-9);
    expect(got[2]).toBeCloseTo(2, 12);
  });
  it('b. 保存したクロップの箱と食い違う箱', async () => {
    const r = await planTiled(req({ kind: 'box', box }, 6), ctx({ savedCrop: { ...box, yaw: yaw + 1e-6 } }));
    expect(r).toEqual({ ok: false, error: { kind: 'mesh', reason: 'rangeMismatch' } });
    expect(reasonOf(await planTiled(req({ kind: 'box', box }, 6), ctx({ savedCrop: null })))).toBe('rangeMismatch');
  });
});

describe('UT-2424 範囲全体の使うパノラマは水平に w、上下に 1 m 広げた箱の中のもので、1 枚も無ければ noPanoramas', () => {
  const frame = { center: [0, 0, 0] as Vec3, yaw: 0 };
  it('a〜e', () => {
    const imgs = [img(1, [13.5, 0, 1.5]), img(2, [13.51, 0, 1.5]), img(3, [0, 0, 4]), img(4, [0, 0, 4.01]), img(5, [0, 0, -1])];
    const r = selectRangePanoramas(imgs, new Set([5]), frame, [25, 15, 3], 1);
    expect(r.ok && r.value.map((p) => p.imageId)).toEqual([1, 3, 5]);
  });
  it('f. b と d だけ', async () => {
    expect(selectRangePanoramas([img(2, [13.51, 0, 1.5]), img(4, [0, 0, 4.01])], new Set([5]), frame, [25, 15, 3], 1)).toEqual(err('mesh', { reason: 'noPanoramas' }));
    expect(reasonOf(await planBox(boxOf(25, 15), 6, { images: [img(2, [13.51, 0, 1.5]), img(4, [0, 0, 4.01])] }))).toBe('noPanoramas');
  });
});

describe('UT-2425 タイルごとの使うパノラマは広げた範囲の中のものを芯の中心に近い順に 200 枚まで取り、0 枚のタイルは skipped', () => {
  it('a. 重なりの中のパノラマは A1 と B1 の両方', async () => {
    const p = planOf(await planBox(boxOf(25, 15), 6, { images: [img(1, [-2, 0, 1.5])] }));
    expect(tileOf(p, 'A1').panoramas).toEqual([0]);
    expect(tileOf(p, 'B1').panoramas).toEqual([0]);
  });
  it('b. A1 の芯に 201 枚 c. C2 に 1 枚も無い', async () => {
    // A1 の芯の中心 (−7.5, −2.5, 1.5) から x に 0.02 m ずつ離れる 201 枚と、C2 以外の芯の中心に 1 枚ずつ。
    const a1 = Array.from({ length: 201 }, (_, k) => img(100 + k, [-7.5 - 0.02 * k, -2.5, 1.5]));
    const others = [img(1, [2.5, -2.5, 1.5]), img(2, [10, -2.5, 1.5]), img(3, [-7.5, 5, 1.5]), img(4, [2.5, 5, 1.5])];
    const p = planOf(await planBox(boxOf(25, 15), 6, { images: [...others, ...a1] }));
    const list = tileOf(p, 'A1').panoramas.map((i) => p.panoramas[i]!.imageId);
    expect(list).toEqual(Array.from({ length: 200 }, (_, k) => 100 + k));
    expect(tileOf(p, 'C2')).toMatchObject({ state: 'skipped', reason: 'noPanoramas' });
    for (const n of ['A1', 'B1', 'C1', 'A2', 'B2']) expect(tileOf(p, n).state).toBe('wait');
    expect(p.runTiles).toEqual(['A1', 'B1', 'C1', 'B2', 'A2']);
  });
});

describe('UT-2426 芯の点の見積もりが下限に満たないタイルは見込み fewPoints を付けて wait に置き、5,000 万を超える広げた範囲は計画で弾かない', () => {
  const L = MESH_LIMITS.boxPointsMin;
  const est = (a1Core: number) => [{ range: 100_000, core: a1Core }, { range: 50_000_001, core: 10_000 }, ...Array.from({ length: 4 }, () => ({ range: 100_000, core: 10_000 }))];
  const images = [img(1, [-7.5, -2.5, 1.5]), img(2, [2.5, -2.5, 1.5])];
  it('a. L − 1 b. L c. 50,000,001', async () => {
    const a = planOf(await planBox(boxOf(25, 15), 6, { images }, {}, est(L - 1)));
    expect(tileOf(a, 'A1')).toMatchObject({ state: 'wait', fewPoints: true });
    const b = planOf(await planBox(boxOf(25, 15), 6, { images }, {}, est(L)));
    expect(tileOf(b, 'A1').fewPoints).toBeUndefined();
    expect(tileOf(b, 'B1').state).toBe('wait');
  });
});

describe('UT-2427 N は設定の値を論理コアの数 − 1 と空きのメモリで抑え、スレッドの数は論理コアの数 ÷ N', () => {
  const M = 4 * GIB;
  const nOf = (setting: MeshTiledConditions['concurrency'], cores: number, free = 64 * GIB) => planConcurrency(setting, cores, free, M);
  it('a〜h', () => {
    expect(nOf('auto', 8)).toEqual(ok({ concurrency: { n: 4 }, threads: 2 }));
    expect(nOf('auto', 1)).toEqual(ok({ concurrency: { n: 1 }, threads: 1 }));
    expect(nOf(16, 8)).toEqual(ok({ concurrency: { n: 7, reduced: 'cores' }, threads: 1 }));
    expect(nOf('auto', 16, 16 * GIB)).toEqual(ok({ concurrency: { n: 3, reduced: 'memory' }, threads: 5 }));
    expect(nOf(3, 8)).toEqual(ok({ concurrency: { n: 3 }, threads: 2 }));
    expect(nOf('auto', 8, 8 * GIB - 1)).toEqual(err('mesh', { reason: 'memory', detail: M + 4 * GIB }));
    expect(nOf(7, 8)).toEqual(ok({ concurrency: { n: 7 }, threads: 1 }));
    expect(nOf(1, 1)).toEqual(ok({ concurrency: { n: 1 }, threads: 1 }));
  });
});

describe('UT-2428 時間の見積もりは max(準備の和, 面張りの和 ÷ N) で、実行の間は実際の時間の比の中央値で残りを出し直す', () => {
  const { a, b, c, d, e } = TILED_TIME;
  const raw = [
    { points: 1_000_000, panos: 3, reps: 200_000, depth: 10 },
    { points: 2_000_000, panos: 5, reps: 100_000, depth: 11 },
    { points: 500_000, panos: 1, reps: 50_000, depth: 9 },
  ];
  const tiles = raw.map((t) => tileSeconds(t.points, t.panos, t.reps, t.depth));
  const prep = raw.reduce((s, t) => s + a * t.points + b * t.panos, 0);
  const build = raw.reduce((s, t) => s + c * t.reps + d * 4 ** t.depth + e * t.panos, 0);
  it('a. N 1 b. N 3', () => {
    expect(planSeconds(tiles, 1)).toBeCloseTo(Math.max(prep, build), 9);
    expect(planSeconds(tiles, 3)).toBeCloseTo(Math.max(prep, build / 3), 9);
  });
  it('c. 比 1・2・4 のときの残りは見積もりの 2 倍', () => {
    expect(remainingSeconds(tiles, [1, 2, 4], 1)).toBeCloseTo(2 * Math.max(prep, build), 9);
  });
});

describe('UT-2429 ディスクの見積もりは結果の置き場と一時の置き場をドライブごとに比べ、同じドライブなら足す', () => {
  const work = 150 * 1000 * 1000 * 10 + 2 * GIB;
  const temp = 3 * 10 * GIB;
  const run = (disk: PlanDisk) => planDisk(10, 2, 12 * GIB, disk);
  it('a〜d', () => {
    expect(run({ work: { drive: 'C', free: work }, temp: { drive: 'D', free: temp } })).toEqual({ ok: true, need: 0, disk: [{ role: 'work', need: work, free: work }, { role: 'temp', need: temp, free: temp }] });
    expect(run({ work: { drive: 'C', free: work - 1 }, temp: { drive: 'D', free: temp } })).toEqual({ ok: false, need: work, disk: [{ role: 'work', need: work, free: work - 1 }, { role: 'temp', need: temp, free: temp }] });
    expect(run({ work: { drive: 'C', free: work + temp }, temp: { drive: 'C', free: work + temp } })).toEqual({ ok: true, need: 0, disk: [{ role: 'both', need: work + temp, free: work + temp }] });
    expect(run({ work: { drive: 'C', free: work + temp - 1 }, temp: { drive: 'C', free: work + temp - 1 } })).toEqual({ ok: false, need: work + temp, disk: [{ role: 'both', need: work + temp, free: work + temp - 1 }] });
  });
});

describe('UT-2430 計画の拒否は可否・錠・範囲の順に見て、錠は取らない', () => {
  it('a〜c', async () => {
    const lock = new RunLock();
    const held = lock.acquire('label');
    expect(held.ok).toBe(true);
    const off: AiMeshStatus = { ...JUDGE, meshing: { usable: false, reason: 'notInstalled' } };
    expect(await planBox(boxOf(25, 15), 6, { judge: off, lockOwner: lock.owner() })).toEqual({ ok: false, error: { kind: 'mesh', reason: 'notInstalled' } });
    expect(await planBox(boxOf(10, 10), 1, { lockOwner: lock.owner() })).toEqual({ ok: false, error: { kind: 'mesh', reason: 'busy', owner: 'label' } });
    if (held.ok) held.release();
    expect((await planBox(boxOf(25, 15), 6, { lockOwner: lock.owner() })).ok).toBe(true);
    expect(lock.owner()).toBeNull();
  });
});

/** 2 × 2 の目録の状態を差し替える(失敗・飛ばしたはファイルを持たない)。 */
function withStates(states: TiledManifest['tiles'][number]['state'][], over: Partial<TiledManifest> = {}): TiledManifest {
  const base = tiledManifest(over);
  return {
    ...base,
    tiles: base.tiles.map((t, i) => {
      const { levels: _l, marks: _m, reason: _r, ...rest } = t;
      const st = states[i]!;
      return st === 'done' || st === 'wait' ? { ...rest, state: st, ...doneFiles(t.name, t.gen) } : { ...rest, state: st, ...(st === 'failed' ? { reason: 'buildFailed' as const } : { reason: 'noPanoramas' as const }) };
    }),
  };
}

const HEX = 'a'.repeat(64);
const V1 = { metadataSha256: HEX, hierarchySha256: HEX, octreeLength: 10 };
function rctx(over: Partial<ReplanContext> = {}): ReplanContext {
  return { judge: JUDGE, datasets: [{ id: 5, name: 'DS', streamable: true, version: V1 }], cores: 8, freeMemory: 64 * GIB, disk: BIG_DISK, now: 0, uuid: () => 'replan', ...over };
}

describe('UT-2431 再開とやり直しは目録の格子と使うパノラマで計画を組み立て直し、データセット・点群の版・推論の部品を確かめる', () => {
  const m0 = tiledManifest();
  const manifest = tiledManifest({ datasets: [{ id: 5, name: 'DS', version: V1 }], conditions: { ...m0.conditions, threads: 2 } });
  it('a. 格子と使うパノラマは目録のまま e. スレッドは目録の 2 のまま', () => {
    const p = planOf(replanTiled(manifest, rctx({ cores: 16 })));
    expect(p.grid).toEqual(manifest.grid);
    expect(p.range).toEqual(manifest.range);
    expect(p.panoramas).toEqual(manifest.panoramas.map(({ uses: _u, ...rest }) => rest));
    expect(p.runTiles).toEqual(['A2']);
    // 目録のパノラマは R の (0, 0, 1.5)(4 つの芯の角)で、どのタイルの広げた範囲にも入る。
    for (const t of p.tiles) expect(t.panoramas).toEqual([0]);
    expect(p.threads).toBe(2);
    expect(p.plan).toEqual(manifest.conditions.plan);
  });
  it('b. データセットが無い c. 点群の版が違う d. 推論の部品が使えない', () => {
    expect(reasonOf(replanTiled(manifest, rctx({ datasets: [] })))).toBe('datasetMissing');
    expect(reasonOf(replanTiled(manifest, rctx({ datasets: [{ id: 5, name: 'DS', streamable: true, version: { ...V1, octreeLength: 11 } }] })))).toBe('cloudVersion');
    expect(reasonOf(replanTiled(manifest, rctx({ datasets: [{ id: 5, name: 'DS', streamable: true, version: null }] })))).toBe('cloudVersion');
    expect(reasonOf(replanTiled(manifest, rctx({ judge: { ...JUDGE, meshing: { usable: false, reason: 'notInstalled' } } })))).toBe('inferenceUnavailable');
  });
});

describe('UT-2433 再開とやり直しの組み立て直しで流すタイルが残っていなければ noTilesToRun', () => {
  it('a〜d', () => {
    expect(replanTiled(withStates(['done', 'done', 'done', 'skipped']), rctx())).toEqual({ ok: false, error: { kind: 'mesh', reason: 'noTilesToRun' } });
    expect(planOf(replanTiled(withStates(['done', 'done', 'failed', 'skipped']), rctx())).runTiles).toEqual(['A2']);
    expect(planOf(replanTiled(withStates(['done', 'done', 'done', 'wait']), rctx())).runTiles).toEqual(['B2']);
    expect(reasonOf(replanTiled(withStates(['skipped', 'skipped', 'skipped', 'skipped']), rctx()))).toBe('noTilesToRun');
  });
});

describe('UT-W1303 tiled-plan.ts の拒否と見積もりの分岐', () => {
  it('拒否の理由の全部と、拒否のときに計画を返さない', async () => {
    const box = boxOf(25, 15);
    const cases: [string, TiledPlanResult][] = [
      ['belowThreshold', await planBox(boxOf(10, 10), 1)],
      ['floorUnusable', await planTiled(req({ kind: 'floor', floorId: 'x' }, 6), ctx({ readFloors: async () => ok([FLOOR_F2]) }))],
      ['noFloors', await planTiled(req({ kind: 'floor', floorId: 'f2' }, 6), ctx())],
      ['tooManyTiles', await planBox(boxOf(1000, 1000), 0)],
      ['noTilesToRun', replanTiled(withStates(['done', 'done', 'done', 'done']), rctx())],
      ['noPanoramas', await planBox(box, 6, { images: [] })],
      ['disk', await planBox(box, 6, { disk: { work: { drive: 'C', free: 0 }, temp: { drive: 'C', free: 0 } } })],
      ['memory', await planBox(box, 6, { freeMemory: 4 * GIB })],
      ['busy', await planBox(box, 6, { lockOwner: 'mesh' })],
      ['datasetNotReady', await planBox(box, 6, { datasets: [{ id: 5, name: 'DS', streamable: false, version: null }] })],
    ];
    for (const [reason, r] of cases) {
      expect(r.ok, reason).toBe(false);
      expect(reasonOf(r), reason).toBe(reason);
      expect('plan' in r).toBe(false);
    }
    const disk = await planBox(box, 6, { disk: { work: { drive: 'C', free: 0 }, temp: { drive: 'D', free: 1e15 } } });
    expect(!disk.ok && disk.disk?.map((d) => d.role)).toEqual(['work', 'temp']);
    // 既定のパノラマ (0, 0, 1.5) は B1 の広げた範囲にだけ入るので、流すタイルは 1 つ。
    expect(!disk.ok && disk.error.detail).toBe(150 * 1000 * 1000 * 1 + 2 * GIB);
    // 見積もりの長さの食い違い・階とパノラマの読み込みの失敗はそのまま返す。
    expect(await planBox(box, 5)).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(await planTiled(req({ kind: 'floor', floorId: 'f2' }, 6), ctx({ readFloors: async () => err('offline') }))).toEqual({ ok: false, error: { kind: 'offline' } });
    expect(await planBox(box, 6, { readImages: async () => err('network') })).toEqual({ ok: false, error: { kind: 'network' } });
    expect(await planBox(box, 6, { judge: { ...JUDGE, meshing: { usable: false } } })).toEqual({ ok: false, error: { kind: 'mesh', reason: 'meshUnsupported' } });
  });
  it('N の 3 つの抑え(設定・論理コア・メモリ)が計画に出る', async () => {
    const box = boxOf(25, 15);
    expect(planOf(await planBox(box, 6, {}, { concurrency: 2 })).concurrency).toEqual({ n: 2 });
    expect(planOf(await planBox(box, 6, { cores: 4 }, { concurrency: 8 })).concurrency).toEqual({ n: 3, reduced: 'cores' });
    const one = planOf(await planBox(box, 6, { images: [img(1, [-7.5, -2.5, 1.5])] }));
    const m = one.estimate.memoryMax;
    expect(m).toBe(Math.max(...one.tiles.filter((t) => t.state === 'wait').map((t) => t.memoryBytes)));
    expect(planOf(await planBox(box, 6, { freeMemory: 4 * GIB + m }, { concurrency: 3 })).concurrency).toEqual({ n: 1, reduced: 'memory' });
  });
  it('タイルの見積もりの中身・DTO・寿命・オフラインの階(PIN の記録から読んだ列)', async () => {
    const box = boxOf(25, 15);
    const p = planOf(await planBox(box, 6, { images: [img(1, [-7.5, -2.5, 1.5])] }));
    const a1 = tileOf(p, 'A1');
    expect(a1.memoryBytes).toBe(estimateMemoryBytes(a1.representatives, a1.depth.value));
    expect(a1.tempBytes).toBe(estimateDiskBytes(1, a1.representatives));
    expect(p.estimate.disk).toEqual([{ role: 'work', need: 150 * 1000 * 1000 * p.runTiles.length + 2 * GIB, free: 1e15 }, { role: 'temp', need: (p.concurrency.n + 1) * Math.min(a1.tempBytes, 10 * GIB), free: 1e15 }]);
    const dto = toPlannedDto(p);
    expect(Object.keys(dto).sort()).toEqual(['concurrency', 'estimate', 'grid', 'mask', 'panoramas', 'plan', 'planId', 'range', 'threads', 'tiles']);
    expect(Object.keys(dto.tiles.find((t) => t.name === 'C2')!).sort()).toEqual(['col', 'core', 'estimate', 'name', 'panoramas', 'range', 'reason', 'row', 'state']);
    expect(JSON.stringify(dto)).not.toContain('memoryBytes');
    expect(planExpired(p, p.createdAt + TILED_PLAN.lifetimeMs - 1)).toBe(false);
    expect(planExpired(p, p.createdAt + TILED_PLAN.lifetimeMs)).toBe(true);
    const fewTile = planOf(await planBox(box, 6, { images: [img(1, [-7.5, -2.5, 1.5])] }, {}, Array.from({ length: 6 }, () => ({ range: 10, core: 1 }))));
    expect(toPlannedDto(fewTile).tiles[0]!.fewPoints).toBe(true);
    // オフラインでは PIN の記録から読んだ階の列が readFloors から渡る(計画は同じ規則で解く)。
    const pinned = planOf(await planTiled(req({ kind: 'floor', floorId: 'f2' }, 6), ctx({ readFloors: async () => ok([FLOOR_F2]), images: [img(1, [15, 10, 4])] })));
    expect(pinned.range.floorId).toBe('f2');
    // 比の無い残りは見積もりのまま、偶数個の比は中央の 2 つの平均。
    const t = [{ prepSec: 10, buildSec: 30 }];
    expect(remainingSeconds(t, [], 1)).toBe(30);
    expect(remainingSeconds(t, [1, 3, NaN, -1], 1)).toBe(60);
    expect(planSeconds([], 0)).toBe(0);
    // メモリの見積もりが 0(流すタイルの M が無い)ならメモリで抑えない。同じ距離のパノラマは列の順。
    expect(planConcurrency('auto', 8, 0, 0)).toEqual(ok({ concurrency: { n: 4 }, threads: 2 }));
    const tie = planOf(await planBox(box, 6, { images: [img(2, [-7.5, -1.5, 1.5]), img(1, [-7.5, -3.5, 1.5])] }));
    expect(tileOf(tie, 'A1').panoramas).toEqual([0, 1]);
  });
  it('やり直しは選んだタイルを流し、条件を今の値にする', () => {
    const p = planOf(replanTiled(tiledManifest(), rctx({ datasets: [{ id: 5, name: 'DS', streamable: true, version: null }] }), { tiles: ['B1', 'B2'], conditions: { ...DEFAULT_MESH_CONDITIONS, voxelSize: 0.05 } }));
    expect(p.runTiles).toEqual(['B1', 'B2']);
    expect(p.conditions.voxelSize).toBe(0.05);
    expect(tileOf(p, 'A1')).toMatchObject({ state: 'skipped' });
    expect(tileOf(p, 'A2')).toMatchObject({ state: 'skipped', reason: 'buildFailed' });
    expect(reasonOf(replanTiled(tiledManifest(), rctx(), { tiles: ['Z9'] }))).toBe('noTilesToRun');
    expect(reasonOf(replanTiled(tiledManifest(), rctx({ freeMemory: 0 })))).toBe('memory');
  });
});

describe('UT-W1304 tiled-plan.ts の流すタイルの判定は、飛ばす判定の後に wait のタイルが無ければ noTilesToRun', () => {
  it('a〜c', () => {
    const noRun = err('mesh', { reason: 'noTilesToRun' });
    expect(selectRunTiles(['A1', 'B1'].map((name) => ({ name, state: 'skipped' as const })))).toEqual(noRun);
    expect(selectRunTiles([{ name: 'A1', state: 'skipped' }, { name: 'B1', state: 'skipped' }, { name: 'C1', state: 'skipped' }, { name: 'C2', state: 'wait' }])).toEqual(ok(['C2']));
    expect(selectRunTiles([])).toEqual(noRun);
  });
});
