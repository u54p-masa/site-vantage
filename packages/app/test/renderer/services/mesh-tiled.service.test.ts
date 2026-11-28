// mesh-tiled.service.ts(詳細設計 §19.5.1・§19.5.5、機能設計 §18.8)。偽の bridge(MeshTiledServiceBridge の型から)と偽の TiledRun(TiledRunPort の型から)で状態の移りを見る。
import { signal } from '@angular/core';
import { describe, expect, it, vi } from 'vitest';
import type { AiStatus } from '../../../src/shared/ai-api.ts';
import { DEFAULT_SETTINGS, type AppSettings, type FloorView, type SettingsPatch } from '../../../src/shared/bridge-api.ts';
import type { CropBox } from '../../../src/shared/crop.ts';
import type { MeshTiledChanged, MeshTiledPlanned, MeshTiledWorkSummary, TiledManifest, TiledStats, TiledTile } from '../../../src/shared/mesh-tiled-api.ts';
import { err, ok } from '../../../src/shared/result.ts';
import type { TiledPlanOutcome, TiledRunOutcome } from '../../../src/renderer/mesh-tiled/tiled-run.ts';
import { boxGeometry, floorGeometry, MeshTiledService, progressCounts, TILED_CAPACITY_WARN_BYTES, type MeshTiledServiceBridge, type MeshTiledServiceDeps, type TiledRunPort, type TiledViewPort } from '../../../src/renderer/services/mesh-tiled.service.ts';
import { mergeSettings } from '../../../src/renderer/services/settings.service.ts';
import { doneFiles, TILE_STATS, tiledManifest } from '../../shared/tiled-fixture.ts';
import { aiStatus, meshHarness, meshStatus } from './mesh-fakes.ts';

const WORK = '33333333-3333-4333-8333-333333333333';
const RUN = '44444444-4444-4444-8444-444444444444';
const PLAN = '55555555-5555-4555-8555-555555555555';
const GIB = 1024 ** 3;
const flush = async (): Promise<void> => {
  for (let i = 0; i < 8; i++) await Promise.resolve();
};

const STATS: TiledStats = tiledManifest().stats;

/** 30 m × 10 m × 3 m の箱(yaw 0、c = (0, 0, 0))を s 10 で 3 × 1 に分けた目録。芯 A [−15, −5)・B [−5, 5)・C [5, 15]。 */
function manifest3x1(states: Readonly<Record<'A1' | 'B1' | 'C1', TiledTile['state']>>): TiledManifest {
  const core = (x0: number, x1: number) => ({ min: [x0, -5, 0] as const, max: [x1, 5, 3] as const });
  const tile = (name: 'A1' | 'B1' | 'C1', col: number, x0: number, x1: number): TiledTile =>
    states[name] === 'done' ? { name, col, row: 0, core: core(x0, x1), state: 'done', gen: 1, stats: TILE_STATS, ...doneFiles(name) } : { name, col, row: 0, core: core(x0, x1), state: states[name], ...(states[name] === 'failed' ? { reason: 'buildFailed' as const } : {}), gen: 1 };
  return tiledManifest({
    range: { kind: 'box', center: [0, 0, 0], yaw: 0, size: [30, 10, 3] },
    grid: { tileSize: 10, overlap: 1, threshold: 15, cols: 3, rows: 1 },
    tiles: [tile('A1', 0, -15, -5), tile('B1', 1, -5, 5), tile('C1', 2, 5, 15)],
    panoramas: [
      { imageId: 1, datasetId: 5, position: [0, 1, 1.5], uses: {} },
      { imageId: 2, datasetId: 5, position: [-5, 0, 1.5], uses: {} },
      { imageId: 3, datasetId: 5, position: [10, 0, 1.5], uses: {} },
    ],
  });
}

class FakeTiledRun implements TiledRunPort {
  planOutcome: TiledPlanOutcome = { kind: 'cancelled' };
  readonly changes: MeshTiledChanged[] = [];
  #resolve: ((o: TiledRunOutcome) => void) | null = null;
  readonly plan = vi.fn(async (_input: Parameters<TiledRunPort['plan']>[0]) => this.planOutcome);
  readonly start = vi.fn((_runId: string, _sources: Parameters<TiledRunPort['start']>[1]) => new Promise<TiledRunOutcome>((r) => (this.#resolve = r)));
  readonly cancel = vi.fn(async () => this.#resolve?.({ kind: 'cancelled' }));
  onChanged(c: MeshTiledChanged): void {
    this.changes.push(c);
  }
  current(): ReturnType<TiledRunPort['current']> {
    return null;
  }
  end(o: TiledRunOutcome = { kind: 'ended' }): void {
    this.#resolve?.(o);
  }
}

function plannedValue(): MeshTiledPlanned {
  const m = manifest3x1({ A1: 'wait', B1: 'wait', C1: 'wait' });
  return {
    planId: PLAN,
    range: m.range,
    grid: m.grid,
    tiles: m.tiles.map((t) => ({ name: t.name, col: t.col, row: t.row, core: t.core, range: t.core, state: 'wait' as const, estimate: { range: 1, core: 1 }, panoramas: [0] })),
    panoramas: m.panoramas,
    plan: [],
    mask: { state: 'run' },
    concurrency: { n: 2 },
    threads: 4,
    estimate: { seconds: 60, disk: [], memoryMax: 1 },
  };
}

function harness(over: { status?: AiStatus; meshBusy?: () => boolean; work?: MeshTiledWorkSummary | null; plan?: TiledPlanOutcome; handle?: () => number | null; floors?: readonly FloorView[] } = {}) {
  const settings = signal<AppSettings>(DEFAULT_SETTINGS);
  const patch = vi.fn(async (p: SettingsPatch) => {
    settings.set(mergeSettings(settings(), p));
    return true;
  });
  let changed: ((c: MeshTiledChanged) => void) | null = null;
  const crop = signal<CropBox | null>({ center: [0, 0, 1.5], size: [30, 10, 3], yaw: 0 });
  const bridge = {
    meshTiledStart: vi.fn<MeshTiledServiceBridge['meshTiledStart']>(async () => ok({ runId: RUN })),
    meshTiledCancel: vi.fn<MeshTiledServiceBridge['meshTiledCancel']>(async () => ok(undefined)),
    meshTiledWork: vi.fn<MeshTiledServiceBridge['meshTiledWork']>(async () => ok(over.work === undefined ? null : over.work)),
    meshTiledResume: vi.fn<MeshTiledServiceBridge['meshTiledResume']>(async () => ok({ runId: RUN })),
    meshTiledOpenWork: vi.fn<MeshTiledServiceBridge['meshTiledOpenWork']>(async () => ok({ workId: WORK, manifest: manifest3x1({ A1: 'done', B1: 'done', C1: 'failed' }) })),
    meshTiledLoad: vi.fn<MeshTiledServiceBridge['meshTiledLoad']>(async () => ok({ workId: WORK, manifest: manifest3x1({ A1: 'done', B1: 'done', C1: 'done' }) })),
    meshTiledRedo: vi.fn<MeshTiledServiceBridge['meshTiledRedo']>(async () => ok({ runId: RUN })),
    meshTiledTileGlb: vi.fn<MeshTiledServiceBridge['meshTiledTileGlb']>(async () => ok({ glb: new Uint8Array([1]), marks: new Uint8Array(12), distances: new Float32Array(12), deleted: [] })),
    meshTiledDeleteFaces: vi.fn<MeshTiledServiceBridge['meshTiledDeleteFaces']>(async () => ok(undefined)),
    meshTiledSave: vi.fn<MeshTiledServiceBridge['meshTiledSave']>(async () => ok({ state: 'saved', resultId: 'res-1', version: 'v1', manifest: manifest3x1({ A1: 'done', B1: 'done', C1: 'done' }) })),
    meshTiledLibraryPrepare: vi.fn<MeshTiledServiceBridge['meshTiledLibraryPrepare']>(async () => ok({ fileName: 'a.svtiles', files: ['A1-g1-l0.glb'], bytes: 10 })),
    meshTiledExportPly: vi.fn<MeshTiledServiceBridge['meshTiledExportPly']>(async () => ok({ written: true })),
    meshTiledDiscard: vi.fn<MeshTiledServiceBridge['meshTiledDiscard']>(async () => ok(undefined)),
    onMeshTiledChanged: vi.fn<MeshTiledServiceBridge['onMeshTiledChanged']>((l) => {
      changed = l;
      return () => undefined;
    }),
    meshPanoImage: vi.fn<MeshTiledServiceBridge['meshPanoImage']>(async () => ok(new Uint8Array([9]))),
  } satisfies MeshTiledServiceBridge;
  const runs: FakeTiledRun[] = [];
  const confirmDiscard = vi.fn(async () => true);
  const putSaved = vi.fn<MeshTiledServiceDeps['putSaved']>();
  const service = new MeshTiledService({
    bridge,
    status: () => over.status ?? aiStatus(),
    settings: { settings, patch },
    site: { handle: over.handle ?? (() => 1), datasets: () => [{ id: 5, visible: true, label: 'mesh-room-tiled' }, { id: 6, visible: false, label: '隠したもの' }], volumeSources: () => [{ id: 5 } as never] },
    crop: () => crop(),
    floors: () => over.floors ?? null,
    meshBusy: over.meshBusy ?? (() => false),
    putSaved,
    createRun: () => {
      const r = new FakeTiledRun();
      r.planOutcome = over.plan ?? { kind: 'planned', result: ok(plannedValue()) };
      runs.push(r);
      return r;
    },
    confirmDiscard,
    confirmOverwrite: vi.fn(async () => true),
    defaultName: () => 'タイル 2026-11-03',
    now: () => new Date('2026-11-03T10:00:00Z'),
  });
  const view: TiledViewPort = { show: vi.fn(), update: vi.fn(), clear: vi.fn() };
  service.attachView(view);
  const send = (c: MeshTiledChanged): void => changed?.(c);
  return { service, bridge, runs, view, send, patch, confirmDiscard, crop, putSaved };
}

const changedOf = (workId: string, tiles: MeshTiledChanged['tiles'], state: MeshTiledChanged['state'] = 'running'): MeshTiledChanged => ({
  workId,
  state,
  tiles,
  stats: STATS,
  running: [],
  remainingSec: null,
  concurrency: { n: 2 },
});

const startRun = async (h: ReturnType<typeof harness>): Promise<void> => {
  await h.service.plan();
  void h.service.start();
  await flush();
};

describe('mesh-tiled.service', () => {
  it('UT-2542 mesh-tiled.service は changed で状態を直し、§16 の結果か実行があるときは開始を押せなくし、その逆も同じ', async () => {
    // a. 実行中に A1 done・B1 failed の知らせ。
    const a = harness();
    await startRun(a);
    expect(a.service.phase()).toBe('running');
    expect(a.service.work()?.workId).toBe(RUN);
    a.send(changedOf(RUN, [{ name: 'A1', state: 'done', gen: 1 }, { name: 'B1', state: 'failed', reason: 'buildFailed', gen: 1 }]));
    expect(a.service.tileStates()).toEqual({ A1: 'done', B1: 'failed', C1: 'wait' });
    expect(a.runs[0]!.changes).toHaveLength(1);
    a.send({ ...changedOf(RUN, []), running: [{ name: 'C1', step: 'build', stage: 'poisson', ratio: 0.5 }, { name: 'A1', step: 'prepare', stage: null, ratio: 0 }] });
    expect(a.service.probe()).toEqual({ state: 'running', counts: { wait: 1, done: 1, failed: 1, skipped: 0 }, n: 2, running: ['A1', 'C1'] });
    // d. 古い作業 ID の知らせは状態を変えない。
    a.send(changedOf(WORK, [{ name: 'A1', state: 'wait', gen: 1 }]));
    expect(a.service.tileStates()).toEqual({ A1: 'done', B1: 'failed', C1: 'wait' });
    expect(a.runs[0]!.changes).toHaveLength(2);
    // 実行の終わりの知らせで節が戻る。
    a.send(changedOf(RUN, [{ name: 'C1', state: 'done', gen: 1 }], 'done'));
    expect(a.service.phase()).toBe('idle');
    expect(a.service.runState()).toBe('done');
    // b. §17 に結果がある: タイル化の開始を押せない。
    const b = harness({ meshBusy: () => true });
    expect(b.service.startBlock()).toBe('mesh');
    expect(b.service.canStart()).toBe(false);
    await b.service.plan();
    expect(b.runs).toHaveLength(0);
    // c. タイル化に実行がある: §17 の「この範囲をメッシュ化」を押せない。
    const c = harness();
    const mesh = meshHarness({ tiledActive: () => c.service.active() });
    expect(mesh.service.canRun()).toBe(true);
    await startRun(c);
    expect(mesh.service.runBlock()).toBe('tiled');
    expect(mesh.service.canRun()).toBe(false);
  });

  it('UT-2558 閾値以下の階の全体とクロップの箱は §16 の 1 つの箱で流し(角 0 の箱と階の ID)、閾値を超える範囲と階を選んでいない階の全体はタイル化で流す', () => {
    const small: FloorView = { name: '1F', building: null, floor: 0, top: 3, id: 'f-1', region: { xMin: -3.45, yMin: -2.8, xMax: 3.45, yMax: 2.8 } };
    const large: FloorView = { name: '2F', building: null, floor: 3, top: 6, id: 'f-2', region: { xMin: 0, yMin: 0, xMax: 18, yMax: 14 } };
    const h = harness({ floors: [small, large] });
    // a. 閾値(15 m)を超えるクロップの箱(30 × 10)はタイル化。
    expect(h.service.useTiled()).toBe(true);
    expect(h.service.singleRange()).toBeNull();
    // b. 閾値以下のクロップの箱は §16 で、箱のまま。
    const box: CropBox = { center: [1, 2, 1.5], size: [4, 3, 3], yaw: 0.3 };
    h.crop.set(box);
    expect(h.service.useTiled()).toBe(false);
    expect(h.service.singleRange()).toEqual({ box });
    // c. 階の全体で階を選んでいない: タイル化の欄(範囲が無い)。
    h.service.setRangeKind('floor');
    expect(h.service.useTiled()).toBe(true);
    expect(h.service.singleRange()).toBeNull();
    // d. 閾値以下の階(6.9 × 5.6): §16 で、区画を囲む角 0 の箱(床から上端)と階の ID。
    h.service.setFloor('f-1');
    expect(h.service.useTiled()).toBe(false);
    expect(h.service.singleRange()).toEqual({ box: { center: [0, 0, 1.5], size: [6.9, 5.6, 3], yaw: 0 }, floorId: 'f-1' });
    // e. 閾値を超える階(18 × 14): タイル化。
    h.service.setFloor('f-2');
    expect(h.service.useTiled()).toBe(true);
    expect(h.service.singleRange()).toBeNull();
  });

  it('UT-2543 面を削る・元に戻すたびに、そのタイルの今の全体を mesh-tiled:delete-faces で送る', async () => {
    const h = harness();
    expect(await h.service.openWork()).toBe(true);
    h.service.deleteFaces('A1', [3]);
    h.service.deleteFaces('A1', [1, 7]);
    h.service.undo();
    h.service.deleteFaces('B1', [2]);
    expect(h.bridge.meshTiledDeleteFaces.mock.calls.map((c) => [c[0].tile, c[0].deleted])).toEqual([
      ['A1', [3]],
      ['A1', [1, 3, 7]],
      ['A1', [3]],
      ['B1', [2]],
    ]);
    expect(h.bridge.meshTiledDeleteFaces.mock.calls.every((c) => c[0].workId === WORK)).toBe(true);
    expect(h.service.history()).toHaveLength(2);
    h.service.close();
    expect(h.service.history()).toEqual([]);
    expect(h.service.deleted().size).toBe(0);
  });

  it('UT-2544 見比べは撮影位置を tileAt で当てたタイルだけの段 0 の面で開き、対象が done でなければ写真だけを出す(§6.18.3)', async () => {
    // a. B1 の芯の中(A1・B1 とも done)。
    const a = harness();
    a.bridge.meshTiledOpenWork.mockResolvedValueOnce(ok({ workId: WORK, manifest: manifest3x1({ A1: 'done', B1: 'done', C1: 'failed' }) }));
    await a.service.openWork();
    await a.service.openCompare(1);
    expect(a.bridge.meshTiledTileGlb.mock.calls.map((c) => c[0])).toEqual([{ workId: WORK, tile: 'B1', level: 0 }]);
    expect(a.service.comparing()).toMatchObject({ imageId: 1, tile: 'B1', tileState: 'done' });
    expect(a.service.comparing()?.glb).not.toBeNull();
    // b. A1 と B1 の境の上(x = −5)は B1。
    expect(a.service.tileOfPosition([-5, 0, 1.5])).toBe('B1');
    await a.service.openCompare(2);
    expect(a.bridge.meshTiledTileGlb.mock.calls.at(-1)?.[0].tile).toBe('B1');
    // c. C1 の芯の中で C1 が failed: tile-glb を呼ばず写真だけ。
    a.bridge.meshTiledTileGlb.mockClear();
    a.bridge.meshPanoImage.mockClear();
    await a.service.openCompare(3);
    expect(a.bridge.meshTiledTileGlb).not.toHaveBeenCalled();
    expect(a.bridge.meshPanoImage).toHaveBeenCalledWith(WORK, 3, 'C1');
    expect(a.service.comparing()).toMatchObject({ imageId: 3, tile: 'C1', tileState: 'failed', glb: null });
    expect(a.service.comparing()?.photo).toEqual(new Uint8Array([9]));
  });

  it('UT-2545 途中の結果の置き場の大きさが 20 GiB を超えると容量の警告を出す', async () => {
    const summary = (bytes: number): MeshTiledWorkSummary => ({ state: 'paused', counts: { wait: 1, done: 1, failed: 0, skipped: 0 }, bytes, resumable: true });
    const a = harness({ work: summary(20 * GIB) });
    await a.service.siteChanged(1);
    expect(a.service.workSummary()?.bytes).toBe(TILED_CAPACITY_WARN_BYTES);
    expect(a.service.capacityWarning()).toBe(false);
    const b = harness({ work: summary(20 * GIB + 1) });
    await b.service.siteChanged(1);
    expect(b.service.capacityWarning()).toBe(true);
  });

  it('UT-2546 保存が成り立つと「保存した結果」の一覧へタイル化の行を足し、途中の結果の要約を読み直す(帯を消す)', async () => {
    const h = harness({ work: { state: 'done', counts: { wait: 0, done: 2, failed: 1, skipped: 0 }, bytes: 10, resumable: false } });
    await h.service.siteChanged(1);
    await h.service.openWork();
    expect(h.service.workSummary()).not.toBeNull();
    h.bridge.meshTiledWork.mockResolvedValue(ok(null));
    expect(await h.service.save('部屋 A')).toBe(true);
    await flush();
    expect(h.putSaved).toHaveBeenCalledTimes(1);
    expect(h.putSaved).toHaveBeenCalledWith({ id: 'res-1', name: '部屋 A', faces: 36, savedAt: '2026-11-03T10:00:00.000Z', readable: true, kind: 'meshTiled', tiles: 3 });
    expect(h.service.workSummary()).toBeNull();
    // 失敗したときは足さない。
    const refuse = harness();
    await refuse.service.openWork();
    refuse.bridge.meshTiledSave.mockResolvedValueOnce(err('noSpace'));
    expect(await refuse.service.save('部屋 B')).toBe(false);
    expect(refuse.putSaved).not.toHaveBeenCalled();
  });

  it('UT-2555 見積もりの確認の範囲には、計画を作ったときに送った表示中のデータセットの名前を出す', async () => {
    const h = harness();
    expect(h.service.planDatasets()).toEqual([]);
    await h.service.plan();
    expect(h.service.phase()).toBe('confirm');
    expect(h.service.planDatasets()).toEqual(['mesh-room-tiled']);
  });

  it('UT-2556 進捗の状態ごとの数は、実行中のタイルを待ちから除いて数え、和がタイルの数になる', async () => {
    const tiles = [{ name: 'A1', state: 'done' }, { name: 'B1', state: 'wait' }, { name: 'B2', state: 'wait' }, { name: 'A2', state: 'skipped' }] as const;
    expect(progressCounts(tiles, ['B1'])).toEqual({ done: 1, failed: 0, skipped: 1, running: 1, wait: 1 });
    expect(progressCounts(tiles, [])).toEqual({ done: 1, failed: 0, skipped: 1, running: 0, wait: 2 });
    // 実行中の名前が待ちのタイルでない(済んだ知らせが先に届いた)ときは数えない。
    expect(progressCounts(tiles, ['A1', 'B1', 'B2'])).toEqual({ done: 1, failed: 0, skipped: 1, running: 2, wait: 0 });
    const h = harness();
    await startRun(h);
    h.send({ ...changedOf(RUN, []), running: [{ name: 'A1', step: 'prepare', stage: null, ratio: 0 }] });
    const p = h.service.progress();
    expect(p).toEqual({ done: 0, failed: 0, skipped: 0, running: 1, wait: 2 });
    expect(p.done + p.failed + p.skipped + p.running + p.wait).toBe(3);
  });

  it('UT-2557 試験の口の renderer の側は、作業を開いていなければ途中の結果の要約の状態と数を、要約も無ければ idle と 0 を返す(null を返さない)', async () => {
    const none = harness();
    await none.service.siteChanged(1);
    expect(none.service.probe()).toEqual({ state: 'idle', counts: { wait: 0, done: 0, failed: 0, skipped: 0 }, n: null, running: [] });
    const paused = harness({ work: { state: 'paused', counts: { wait: 2, done: 1, failed: 0, skipped: 0 }, bytes: 10, resumable: true } });
    await paused.service.siteChanged(1);
    expect(paused.service.probe()).toEqual({ state: 'paused', counts: { wait: 2, done: 1, failed: 0, skipped: 0 }, n: null, running: [] });
    // 開いた後は作業の状態と目録の数。
    await paused.service.openWork();
    expect(paused.service.probe()).toMatchObject({ state: 'paused', counts: { wait: 0, done: 2, failed: 1, skipped: 0 } });
  });

  it('UT-W1343 mesh-tiled.service の分岐(計画の拒否・取りやめ・取り消し・再開・失敗・保存・PLY・やり直し・範囲)', async () => {
    // 計画の拒否の理由の全部は failure にそのまま出る。
    for (const reason of ['belowThreshold', 'floorUnusable', 'noFloors', 'tooManyTiles', 'noTilesToRun', 'noPanoramas', 'disk', 'memory', 'busy'] as const) {
      const h = harness({ plan: { kind: 'planned', result: err('mesh', { reason }) } });
      await h.service.plan();
      expect(h.service.phase()).toBe('failed');
      expect(h.service.failure()).toEqual({ kind: 'mesh', reason });
    }
    const readFail = harness({ plan: { kind: 'failed', error: { kind: 'mesh', reason: 'cloudUnreadable' } } });
    await readFail.service.plan();
    expect(readFail.service.failure()?.reason).toBe('cloudUnreadable');
    const planCancelled = harness({ plan: { kind: 'cancelled' } });
    await planCancelled.service.plan();
    expect(planCancelled.service.phase()).toBe('idle');
    // 計画の失敗・取りやめ。
    const planFail = harness();
    await planFail.service.plan();
    expect(planFail.service.phase()).toBe('confirm');
    planFail.service.cancelPlan();
    expect(planFail.service.phase()).toBe('idle');
    expect(planFail.service.planned()).toBeNull();
    // 取り消し: TiledRun の取り消しで idle に戻り、要約を読み直す。
    const cancel = harness();
    await startRun(cancel);
    cancel.bridge.meshTiledWork.mockClear();
    await cancel.service.cancel();
    expect(cancel.runs[0]!.cancel).toHaveBeenCalledTimes(1);
    expect(cancel.service.phase()).toBe('idle');
    expect(cancel.bridge.meshTiledWork).toHaveBeenCalledTimes(1);
    // 実行の失敗(準備が実行を止めた)は failure に出す。
    const failed = harness();
    await startRun(failed);
    failed.runs[0]!.end({ kind: 'failed', error: { kind: 'mesh', reason: 'inferenceDown' } });
    await flush();
    expect(failed.service.failure()).toEqual({ kind: 'mesh', reason: 'inferenceDown' });
    failed.send(changedOf(RUN, [], 'paused'));
    expect(failed.service.phase()).toBe('idle');
    // start の拒否。
    const rejected = harness();
    rejected.bridge.meshTiledStart.mockResolvedValueOnce(err('mesh', { reason: 'busy' }));
    await rejected.service.plan();
    await rejected.service.start();
    expect(rejected.service.phase()).toBe('failed');
    // 再開: 途中の結果を開いてから流し、作業 ID を実行 ID に替える。
    const resume = harness();
    void resume.service.resume();
    await flush();
    expect(resume.bridge.meshTiledOpenWork).toHaveBeenCalledTimes(1);
    expect(resume.bridge.meshTiledResume).toHaveBeenCalledWith(1);
    expect(resume.service.work()?.workId).toBe(RUN);
    expect(resume.service.phase()).toBe('running');
    // 再開の拒否。
    const noResume = harness();
    noResume.bridge.meshTiledResume.mockResolvedValueOnce(err('mesh', { reason: 'noTilesToRun' }));
    await noResume.service.resume();
    expect(noResume.service.opError()).toEqual({ kind: 'mesh', reason: 'noTilesToRun' });
    // やり直し: 削った面のあるタイルは確かめ、選んだタイルの削った面を捨てる。
    const redo = harness();
    await redo.service.openWork();
    redo.service.deleteFaces('A1', [1]);
    redo.service.selectTiles(['A1']);
    void redo.service.redo();
    await flush();
    expect(redo.confirmDiscard).toHaveBeenCalledTimes(1);
    expect(redo.bridge.meshTiledRedo.mock.calls[0]![0]).toMatchObject({ workId: WORK, tiles: ['A1'], discardEdits: true });
    expect(redo.service.deleted().size).toBe(0);
    // 保存: 同じ名前は上書きを確かめ、成功で削った面と履歴を空にする。
    const save = harness();
    await save.service.openWork();
    save.service.deleteFaces('A1', [1]);
    save.bridge.meshTiledSave.mockResolvedValueOnce(ok({ state: 'nameTaken' }));
    expect(await save.service.save('部屋')).toBe(true);
    expect(save.bridge.meshTiledSave.mock.calls.map((c) => c[0].overwrite)).toEqual([false, true]);
    expect(save.service.history()).toEqual([]);
    expect(save.service.work()?.resultId).toBe('res-1');
    save.bridge.meshTiledSave.mockResolvedValueOnce(err('noSpace'));
    expect(await save.service.save('部屋')).toBe(false);
    expect(save.service.opError()?.kind).toBe('noSpace');
    // PLY: 全体は面の数の警告を確かめてから書く。タイルは 1 つ選んだときだけ。
    save.bridge.meshTiledExportPly.mockResolvedValueOnce(ok({ warn: { faces: 30_000_000 } }));
    const confirmFaces = vi.fn(async () => true);
    expect(await save.service.exportPly(null, confirmFaces)).toBe(true);
    expect(confirmFaces).toHaveBeenCalledWith(30_000_000);
    expect(await save.service.exportPly('A1', confirmFaces)).toBe(false);
    save.service.selectTiles(['A1']);
    expect(await save.service.exportPly('A1', confirmFaces)).toBe(true);
    // 登録の準備。
    expect(await save.service.register('66666666-6666-4666-8666-666666666666')).toBe(true);
    expect(save.service.libraryPrepared()?.fileName).toBe('a.svtiles');
    // 捨てる。
    await save.service.discard();
    expect(save.bridge.meshTiledDiscard).toHaveBeenCalledWith(WORK);
    expect(save.service.work()).toBeNull();
    // 範囲: 箱と階の幾何、条件の検証。
    expect(boxGeometry({ center: [1, 2, 3], size: [20, 10, 4], yaw: 0.5 })).toEqual({ request: { kind: 'box', box: { center: [1, 2, 3], size: [20, 10, 4], yaw: 0.5 } }, frame: { center: [1, 2, 1], yaw: 0.5 }, size: [20, 10, 4] });
    const floor = { name: '1F', building: null, floor: 0, top: 4, id: 'f1', region: { xMin: 0, yMin: 0, xMax: 40, yMax: 20 } };
    expect(floorGeometry(floor)?.size).toEqual([40, 20, 4]);
    expect(floorGeometry({ ...floor, top: 0.4 })).toBeNull();
    expect(floorGeometry({ ...floor, id: null })).toBeNull();
    const cond = harness();
    expect(cond.service.exceeds()).toBe(true);
    expect(cond.service.gridPreview()).toEqual({ cols: 3, rows: 1, count: 3 });
    expect(cond.service.setTiledConditions({ tileSize: 16 })).toBe('tileSize');
    expect(cond.service.setTiledConditions({ overlap: 2 })).toBeNull();
    expect(cond.patch).toHaveBeenCalledWith({ meshTiled: { overlap: 2 } });
    cond.service.setRangeKind('floor');
    expect(cond.service.geometry()).toBeNull();
    expect(cond.service.startBlock()).toBe('noRange');
    // 推論の部品が使えない。
    const unusable = harness({ status: aiStatus(meshStatus({ meshing: { usable: false, reason: 'notInstalled' }, reasons: ['notInstalled'] })) });
    expect(unusable.service.canStart()).toBe(false);
  });

  it('UT-W1343 mesh-tiled.service の分岐(開く・読み込み・見比べ・面の削除・登録と書き出しの失敗・サイトとログイン)', async () => {
    // 開けない・読めない。
    const h = harness({ work: { state: 'paused', counts: { wait: 1, done: 0, failed: 0, skipped: 0 }, bytes: 1, resumable: true } });
    h.bridge.meshTiledOpenWork.mockResolvedValueOnce(err('mesh', { reason: 'datasetMissing' }));
    expect(await h.service.openWork()).toBe(false);
    expect(h.service.opError()?.reason).toBe('datasetMissing');
    // 保存した結果を開く: 途中の結果があれば捨てる確かめの後に discard を付ける。取りやめれば開かない。
    await h.service.refreshWork();
    h.confirmDiscard.mockResolvedValueOnce(false);
    await h.service.load('res-1');
    expect(h.bridge.meshTiledLoad).not.toHaveBeenCalled();
    await h.service.load('res-1');
    expect(h.bridge.meshTiledLoad).toHaveBeenCalledWith(1, 'res-1', true);
    expect(h.service.work()?.resultId).toBe('res-1');
    expect(h.service.runState()).toBe('done');
    h.bridge.meshTiledLoad.mockResolvedValueOnce(err('corrupt'));
    await h.service.load('res-2');
    expect(h.service.opError()?.kind).toBe('corrupt');
    // 面の削除の何もしない分岐: done でないタイル・足す面が無い・履歴が空の元に戻す。
    const d = harness();
    d.service.undo();
    d.service.deleteFaces('A1', [1]);
    expect(d.bridge.meshTiledDeleteFaces).not.toHaveBeenCalled();
    await d.service.openWork();
    d.service.deleteFaces('C1', [1]);
    d.service.deleteFaces('A1', [2]);
    d.service.deleteFaces('A1', [2, -1, 1.5]);
    expect(d.bridge.meshTiledDeleteFaces).toHaveBeenCalledTimes(1);
    d.service.undo();
    expect(d.service.deleted().has('A1')).toBe(false);
    // 見比べの何もしない分岐と、読めない段・写真。
    const c = harness();
    await c.service.openCompare(1);
    expect(c.service.comparing()).toBeNull();
    expect(c.service.tileOfPosition([0, 0, 0])).toBeNull();
    expect(c.service.coreOf('A1')).toBeNull();
    await c.service.openWork();
    await c.service.openCompare(99);
    expect(c.service.comparing()).toBeNull();
    c.bridge.meshTiledTileGlb.mockResolvedValueOnce(err('network'));
    c.bridge.meshPanoImage.mockResolvedValueOnce(err('network'));
    await c.service.openCompare(1);
    expect(c.service.comparing()).toMatchObject({ tile: 'B1', glb: null, photo: null });
    c.service.closeCompare();
    expect(c.service.comparing()).toBeNull();
    expect(c.service.coreOf('C1')).toEqual({ min: [5, -5, 0], max: [15, 5, 3] });
    expect(c.service.coreOf('Z9')).toBeNull();
    // 表示の切り替えと層。
    c.service.setMarkVisible('far', false);
    c.service.setOutline(false);
    expect(c.service.drawState()).toMatchObject({ outline: false, markVisible: { far: false } });
    c.service.attachView(null);
    expect(c.view.clear).toHaveBeenCalled();
    const v2: TiledViewPort = { show: vi.fn(), update: vi.fn(), clear: vi.fn() };
    c.service.attachView(v2);
    expect(v2.show).toHaveBeenCalledTimes(1);
    c.service.selectTiles(['A1']);
    c.service.selectTiles(['B1'], 'add');
    expect([...c.service.selected()]).toEqual(['A1', 'B1']);
    c.service.clearSelection();
    expect(c.service.selected().size).toBe(0);
    expect(c.service.suggestedName()).toBe('タイル 2026-11-03');
    // 登録と書き出しの失敗、保存の取りやめと tooLarge。
    c.bridge.meshTiledLibraryPrepare.mockResolvedValueOnce(err('mesh', { reason: 'tooLarge' }));
    expect(await c.service.register('66666666-6666-4666-8666-666666666666')).toBe(false);
    c.bridge.meshTiledExportPly.mockResolvedValueOnce(ok({ warn: { faces: 1 } }));
    expect(await c.service.exportPly(null, async () => false)).toBe(false);
    c.bridge.meshTiledExportPly.mockResolvedValueOnce(err('diskFull'));
    expect(await c.service.exportPly(null, async () => true)).toBe(false);
    const over = harness();
    await over.service.openWork();
    over.bridge.meshTiledSave.mockResolvedValueOnce(ok({ state: 'tooLarge', tile: 'A1' }));
    expect(await over.service.save('x')).toBe(false);
    expect(over.service.opError()).toEqual({ kind: 'mesh', reason: 'tooLarge' });
    // やり直しの拒否と、削った面の無いやり直しは確かめない。
    over.service.selectTiles(['B1']);
    over.bridge.meshTiledRedo.mockResolvedValueOnce(err('mesh', { reason: 'busy' }));
    await over.service.redo();
    expect(over.confirmDiscard).not.toHaveBeenCalled();
    expect(over.service.opError()?.reason).toBe('busy');
    // 捨てるの取りやめと、開いていない途中の結果を捨てる。
    const disc = harness();
    disc.confirmDiscard.mockResolvedValueOnce(false);
    await disc.service.discard();
    expect(disc.bridge.meshTiledDiscard).not.toHaveBeenCalled();
    await disc.service.discard();
    expect(disc.bridge.meshTiledOpenWork).toHaveBeenCalledTimes(1);
    expect(disc.bridge.meshTiledDiscard).toHaveBeenCalledWith(WORK);
    // サイトの切り替え・ログインの喪失で実行を取り消して閉じる。
    const site = harness();
    await startRun(site);
    expect(site.service.setTiledConditions({ overlap: 2 })).toBe('running');
    site.service.setRangeKind('floor');
    site.service.setFloor('f1');
    expect(site.service.rangeKind()).toBe('box');
    site.service.close();
    expect(site.service.work()).not.toBeNull();
    site.service.authChanged({ state: 'loggedIn' } as never);
    expect(site.service.phase()).toBe('running');
    site.service.authChanged(null);
    expect(site.runs[0]!.cancel).toHaveBeenCalledTimes(1);
    expect(site.service.work()).toBeNull();
    expect(site.service.phase()).toBe('idle');
    await site.service.siteChanged(null);
    expect(site.service.workSummary()).toBeNull();
    // 計画の途中で取りやめる。
    const pl = harness();
    const planning = pl.service.plan();
    pl.service.cancelPlan();
    await planning;
    expect(pl.service.phase()).toBe('idle');
    // 変化の知らせで levels・stats を受ける。
    const lv = harness();
    await startRun(lv);
    lv.send(changedOf(RUN, [{ name: 'A1', state: 'done', gen: 2, stats: TILE_STATS, levels: doneFiles('A1', 2).levels! }]));
    expect(lv.service.work()?.tiles[0]).toMatchObject({ gen: 2, stats: TILE_STATS });
    lv.send(changedOf(RUN, []));
    expect(lv.service.work()?.tiles[0]?.levels).toBeDefined();
  });

  it('UT-W1343 mesh-tiled.service の分岐(開始を押せない理由・確かめの取りやめ・状態に合わない呼び出し)', async () => {
    expect(harness({ status: aiStatus(meshStatus({ reasons: ['probing'] })) }).service.startBlock()).toBe('probing');
    expect(harness({ status: aiStatus(meshStatus(), { running: 'label' }) }).service.startBlock()).toBe('busy');
    expect(harness({ status: aiStatus(meshStatus(), { running: 'meshTiled' }) }).service.startBlock()).toBeNull();
    const none = harness({ handle: () => null });
    expect(none.service.startBlock()).toBe('noSite');
    expect(await none.service.openWork()).toBe(false);
    await none.service.resume();
    await none.service.load('res-1');
    await none.service.refreshWork();
    none.confirmDiscard.mockResolvedValue(true);
    await none.service.discard();
    expect(none.bridge.meshTiledOpenWork).not.toHaveBeenCalled();
    expect(none.bridge.meshTiledWork).not.toHaveBeenCalled();
    // 状態に合わない呼び出しは何もしない。
    const h = harness();
    await h.service.start();
    await h.service.cancel();
    h.service.cancelPlan();
    await h.service.redo();
    expect(await h.service.save('x')).toBe(false);
    expect(await h.service.register('66666666-6666-4666-8666-666666666666')).toBe(false);
    expect(h.bridge.meshTiledStart).not.toHaveBeenCalled();
    expect(h.service.counts()).toEqual({ wait: 0, done: 0, failed: 0, skipped: 0 });
    // 開いていない途中の結果を捨てるとき、開けなければ何もしない。
    h.bridge.meshTiledOpenWork.mockResolvedValueOnce(err('notFound'));
    await h.service.discard();
    expect(h.bridge.meshTiledDiscard).not.toHaveBeenCalled();
    // やり直しの確かめの取りやめ。
    await h.service.openWork();
    expect(h.service.counts()).toEqual({ wait: 0, done: 2, failed: 1, skipped: 0 });
    h.service.deleteFaces('A1', [1]);
    h.service.selectTiles(['A1']);
    h.confirmDiscard.mockResolvedValueOnce(false);
    await h.service.redo();
    expect(h.bridge.meshTiledRedo).not.toHaveBeenCalled();
    // 推論の部品が使えないと再開しない。
    const unusable = harness({ status: aiStatus(meshStatus({ meshing: { usable: false, reason: 'notInstalled' }, reasons: ['notInstalled'] })) });
    await unusable.service.resume();
    expect(unusable.bridge.meshTiledResume).not.toHaveBeenCalled();
    // 要約が読めないときは null。
    const bad = harness();
    bad.bridge.meshTiledWork.mockResolvedValueOnce(err('network'));
    await bad.service.refreshWork();
    expect(bad.service.workSummary()).toBeNull();
  });
});
