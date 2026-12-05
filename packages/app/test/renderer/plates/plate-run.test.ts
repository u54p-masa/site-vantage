// plate-run.ts(詳細設計 §16.12、機能設計 §15.2・§15.12)。偽の bridge・プレートの worker・点の読み取りで段取り・ここまでで終える・取り消し・失敗を見る。
import { describe, expect, it } from 'vitest';
import { err, ok } from '../../../src/shared/result.ts';
import { planOverlapGrid } from '../../../src/shared/overlap-grid.ts';
import type { WinnerTable } from '../../../src/shared/overlap-table.ts';
import type { OverlapJudge } from '../../../src/renderer/view/cloud-overlap.ts';
import type { PlateRequest } from '../../../src/renderer/plates/plate-protocol.ts';
import { PlateRun, PLATE_WORKER_GRACE_MS, bothReadersFailed, croppableShape, readFailureOf, shrinkPlateRadius } from '../../../src/renderer/plates/plate-run.ts';
import { PLANE, RUN_ID, failed, flush, plateHarness, plateTarget, reading } from './plate-run-fakes.ts';

/** 条件が立つまで待つ(macrotask を挟む)。 */
const until = async (cond: () => boolean): Promise<void> => {
  for (let i = 0; i < 200 && !cond(); i++) await new Promise((r) => setTimeout(r, 0));
};

const at = (log: readonly string[], e: string): number => {
  const i = log.indexOf(e);
  if (i < 0) throw new Error(`not found: ${e} in ${log.join(' ')}`);
  return i;
};

describe('UT-1937 PlateRun はパノラマ i の応答の後に i + 1 を出してから i の点と切り出しを行う', () => {
  it('detect 1 → detect 2 → 1 の点 → platePano 1 → crop 1 → detect 3 → 2 は点を読まず crop も無い', async () => {
    const h = plateHarness();
    h.state.sightings = (id) => (id === 12 ? 0 : 1);
    const outcome = await h.create().run();
    expect(outcome.kind).toBe('saved');
    const log = h.log;
    expect(at(log, 'prepare')).toBeLessThan(at(log, 'detect:11'));
    expect(at(log, 'detect:11')).toBeLessThan(at(log, 'detect:12'));
    expect(at(log, 'detect:12')).toBeLessThan(at(log, 'need:0'));
    expect(at(log, 'need:0')).toBeLessThan(at(log, 'read:1/r'));
    expect(at(log, 'read:1/r')).toBeLessThan(at(log, 'platePano:0'));
    expect(at(log, 'platePano:0')).toBeLessThan(at(log, 'crop:11:110'));
    expect(at(log, 'crop:11:110')).toBeLessThan(at(log, 'detect:13'));
    // 2 枚目(写り 0)は点を読まず切り出しも無い。
    expect(log).not.toContain('need:1');
    expect(log).not.toContain('platePano:1');
    expect(log.some((e) => e.startsWith('crop:12'))).toBe(false);
    expect(at(log, 'detect:13')).toBeLessThan(at(log, 'need:2'));
    expect(at(log, 'need:2')).toBeLessThan(at(log, 'cluster'));
    expect(at(log, 'cluster')).toBeLessThan(at(log, 'read:c110'));
    expect(at(log, 'decide')).toBeLessThan(at(log, 'commit'));
    // begin は plates:prepare の実行の ID と最初のパノラマの位置を丸めた原点を持つ。
    expect(h.w.posted[0]).toMatchObject({ type: 'begin', generation: 5, runId: RUN_ID, origin: [4, 4, 4] });
  });

  it('plates:crop には属させた写りだけが載り、外した写りを placeMismatch に数える', async () => {
    const h = plateHarness({ targets: [plateTarget(11)] });
    h.state.sightings = () => 3;
    h.w.mismatch.add(111);
    const run = h.create();
    const outcome = await run.run();
    expect(h.bridge.platesCrop).toHaveBeenCalledTimes(1);
    expect(vi_plates(h.bridge.platesCrop)).toEqual([110, 112]);
    expect(run.progress.placeMismatch).toBe(1);
    expect(outcome.kind === 'saved' && outcome.counts.placeMismatch).toBe(1);
    const commit = (h.bridge.platesCommit as unknown as { mock: { calls: [{ counts: unknown }][] } }).mock.calls[0]![0];
    expect(commit.counts).toEqual({ searched: 1, skipped: {}, placeMismatch: 1, readFailed: 0 });
  });
});

function vi_plates(fn: unknown): number[] {
  return (fn as { mock: { calls: [{ plates: { sightingId: number }[] }][] } }).mock.calls[0]![0].plates.map((p) => p.sightingId);
}

describe('UT-1938 読む段階はまとめを 1 つずつ写りの順に読み、尽きたまとめを readFailed に数えて保存しない', () => {
  it('A(写り 3)は 2 回、B(写り 2、両方の読み手の失敗)は 2 回読み、readFailed 1 で B を保存しない', async () => {
    const h = plateHarness({ targets: [plateTarget(11), plateTarget(12, 5)] });
    h.state.sightings = (id) => (id === 11 ? 3 : 2);
    h.w.config.clusters = [
      [110, 111, 112],
      [120, 121],
    ];
    h.state.read = (cropId) => ok(cropId.startsWith('c12') ? failed(cropId) : reading(cropId, 'high'));
    const run = h.create();
    const outcome = await run.run();
    const reads = h.log.filter((e) => e.startsWith('read:c'));
    expect(reads).toEqual(['read:c110', 'read:c111', 'read:c120', 'read:c121']);
    expect(run.progress.readFailed).toBe(1);
    expect(run.progress.clustersRead).toBe(2);
    expect(run.progress.clustersTotal).toBe(2);
    // 両方の読み手の失敗は理由ごとに数える(vlm の状態で数える)。
    expect(run.progress.skipped).toEqual({ readFormat: 2 });
    const commit = (h.bridge.platesCommit as unknown as { mock: { calls: [{ clusters: { sightingIds: number[] }[]; counts: { readFailed: number } }][] } }).mock.calls[0]![0];
    expect(commit.clusters.map((c) => c.sightingIds)).toEqual([[110, 111, 112]]);
    expect(commit.counts.readFailed).toBe(1);
    expect(outcome.kind).toBe('saved');
  });

  it('高・中が無ければ読む写りを足し、合わせて 4 つで止める', async () => {
    const h = plateHarness({ targets: [plateTarget(11)], readCount: 1 });
    h.state.sightings = () => 6;
    h.w.config.clusters = [[110, 111, 112, 113, 114, 115]];
    h.state.read = (cropId) => ok(reading(cropId, 'review'));
    await h.create().run();
    expect(h.log.filter((e) => e.startsWith('read:c'))).toEqual(['read:c110', 'read:c111', 'read:c112', 'read:c113']);
  });
});

describe('UT-1939 ここまでで終えるは探すの段階だけで受け、今のパノラマを済ませて先読みを取り消し、early で保存する', () => {
  it('a 2 枚目の点の読み込みの間に終えると、2 枚目の crop の後に 3 枚目の detect を cancel し、1・2 枚目でまとめる', async () => {
    const h = plateHarness({ targets: [11, 12, 13, 14, 15].map((id, i) => plateTarget(id, 4 + i)) });
    let release: (() => void) | null = null;
    let reads = 0;
    h.readState.read = () => {
      reads++;
      if (reads !== 2) return Promise.resolve(ok({ bytes: new Uint8Array(0), mask: null }));
      return new Promise((resolve) => (release = () => resolve(ok({ bytes: new Uint8Array(0), mask: null }))));
    };
    h.state.detect = (imageId) => (imageId === 13 ? 'hold' : ok({ sightings: [{ ...sightingOf(imageId) }], pose: { position: [4, 4, 4], quaternion: [1, 0, 0, 0] } }));
    const run = h.create();
    const done = run.run();
    await until(() => !(release === null));
    expect(release).not.toBeNull();
    expect(run.progress.stage).toBe('detect');
    expect(run.finishEarly()).toBe(true);
    release!();
    const outcome = await done;
    expect(outcome.kind).toBe('saved');
    expect(at(h.log, 'crop:12:120')).toBeLessThan(h.log.findIndex((e) => e.startsWith('cancel:')));
    expect(h.log).not.toContain('detect:14');
    const commit = (h.bridge.platesCommit as unknown as { mock: { calls: [{ ending: string; clusters: { sightingIds: number[] }[] }][] } }).mock.calls[0]![0];
    expect(commit.ending).toBe('early');
    expect(commit.clusters.map((c) => c.sightingIds)).toEqual([[110], [120]]);
    expect(outcome.kind === 'saved' && outcome.ending).toBe('early');
  });

  it('b 読むの段階では受けない', async () => {
    const h = plateHarness({ targets: [plateTarget(11)] });
    h.state.read = () => 'hold';
    const run = h.create();
    const done = run.run();
    await until(() => !(h.textReads.length === 0));
    expect(run.progress.stage).toBe('read');
    expect(run.canFinishEarly).toBe(false);
    expect(run.finishEarly()).toBe(false);
    h.textReads[0]!.done.resolve(ok(reading('c110')));
    const outcome = await done;
    expect(outcome.kind === 'saved' && outcome.ending).toBe('done');
  });
});

const sightingOf = (imageId: number) => ({
  sightingId: imageId * 10,
  imageId,
  datasetId: 1,
  panoPosition: [4, 4, 4] as const,
  extentRle: { y0: 1000, rows: [[2000, 2010]] },
  angularBox: { x0: 2000, x1: 2010, y0: 1000, y1: 1001 },
  candidates: [{ groupId: 'g1', score: 0.9 }],
  edgeCut: false,
});

describe('UT-1940 取り消しはどの段階でも推論・点・worker・作業の置き場を片付け、保存を送った後は受けない', () => {
  const expectCleaned = (h: ReturnType<typeof plateHarness>): void => {
    expect(h.log).not.toContain('commit');
    expect(h.log).toContain(`discard:${RUN_ID}`);
    expect(h.w.terminate).toHaveBeenCalled();
  };

  it('準備の間: 後から返った実行を plates:discard する', async () => {
    const h = plateHarness();
    h.state.prepare = () => 'hold';
    const run = h.create();
    const done = run.run();
    await flush();
    const cancelled = run.cancel();
    expect(cancelled).not.toBeNull();
    h.preparing.resolve(ok({ runId: RUN_ID, snapshots: [], panoramas: [] }));
    await cancelled;
    expect((await done).kind).toBe('cancelled');
    expect(h.log).toContain(`discard:${RUN_ID}`);
    expect(h.log).not.toContain('detect:11');
    expect(run.state).toBe('cancelled');
  });

  it('探す(detect の間): 未完の要求に plates:cancel', async () => {
    const h = plateHarness();
    h.state.detect = () => 'hold';
    const run = h.create();
    const done = run.run();
    await until(() => !(h.detects.length === 0));
    const id = h.detects[0]!.requestId;
    await run.cancel();
    expect((await done).kind).toBe('cancelled');
    expect(h.log).toContain(`cancel:${id}`);
    expectCleaned(h);
  });

  it('探す(点の間): 読み込みの signal を切る(cloud:cancel)', async () => {
    const h = plateHarness();
    let signal: AbortSignal | null = null;
    h.readState.read = (s) => {
      signal = s;
      return new Promise(() => undefined);
    };
    const run = h.create();
    const done = run.run();
    await until(() => !(signal === null));
    expect(signal).not.toBeNull();
    await run.cancel();
    expect((await done).kind).toBe('cancelled');
    expect(signal!.aborted).toBe(true);
    expectCleaned(h);
  });

  it('まとめる: worker の応答を待っていれば 2 秒の後にだけ terminate する', async () => {
    const h = plateHarness();
    h.w.hold.add('cluster');
    const run = h.create();
    const done = run.run();
    await until(() => !(!h.log.includes('cluster')));
    const cancelled = run.cancel()!;
    await flush();
    expect(h.w.terminate).not.toHaveBeenCalled();
    expect(h.timers.find((t) => !t.cleared)?.ms).toBe(PLATE_WORKER_GRACE_MS);
    h.fireTimers();
    await cancelled;
    expect((await done).kind).toBe('cancelled');
    expectCleaned(h);
  });

  it('読む: 未完の plates:read を plates:cancel', async () => {
    const h = plateHarness();
    h.state.read = () => 'hold';
    const run = h.create();
    const done = run.run();
    await until(() => !(h.textReads.length === 0));
    const id = h.textReads[0]!.requestId;
    await run.cancel();
    expect((await done).kind).toBe('cancelled');
    expect(h.log).toContain(`cancel:${id}`);
    expectCleaned(h);
  });

  it('決める: worker を 2 秒の猶予で終わらせ commit を送らない', async () => {
    const h = plateHarness();
    h.w.hold.add('decide');
    const run = h.create();
    const done = run.run();
    await until(() => !(!h.log.includes('decide')));
    const cancelled = run.cancel()!;
    // 待っていた応答が猶予の間に返れば、その時点で終わらせる。
    h.w.release();
    await cancelled;
    expect((await done).kind).toBe('cancelled');
    expectCleaned(h);
  });

  it('commit を送った後の取り消しは何もしない', async () => {
    const h = plateHarness({ targets: [plateTarget(11)] });
    let resolve: ((v: Awaited<ReturnType<typeof h.state.commit>>) => void) | null = null;
    h.state.commit = () => new Promise((r) => (resolve = r));
    const run = h.create();
    const done = run.run();
    await until(() => !(resolve === null));
    expect(run.state).toBe('committing');
    expect(run.cancel()).toBeNull();
    resolve!(ok({ newRecords: 1, mergedRecords: 0, excludedHits: 0, sizeWarning: false }));
    expect((await done).kind).toBe('saved');
    expect(h.log.some((e) => e.startsWith('discard:'))).toBe(false);
  });
});

describe('UT-1941 止める失敗で取り消しと同じ片付けをし、飛ばす失敗は数えて続ける', () => {
  it('a 2 枚目の detect が skipped の panoCorrupt なら数えて続ける', async () => {
    const h = plateHarness();
    h.state.detect = (imageId) => (imageId === 12 ? err('skipped', { reason: 'panoCorrupt' }) : ok({ sightings: [sightingOf(imageId)], pose: { position: [4, 4, 4], quaternion: [1, 0, 0, 0] } }));
    const run = h.create();
    const outcome = await run.run();
    expect(outcome.kind).toBe('saved');
    expect(run.progress.skipped).toEqual({ panoCorrupt: 1 });
    expect(run.progress.panosDone).toBe(3);
    expect(h.log).toContain('detect:13');
  });

  it('b 3 枚目が inference の ocrStartFailed なら plates:discard を送って止まる', async () => {
    const h = plateHarness();
    h.state.detect = (imageId) => (imageId === 13 ? err('inference', { reason: 'ocrStartFailed' }) : ok({ sightings: [sightingOf(imageId)], pose: { position: [4, 4, 4], quaternion: [1, 0, 0, 0] } }));
    const run = h.create();
    const outcome = await run.run();
    expect(outcome).toMatchObject({ kind: 'failed', failure: { reason: 'ocrStartFailed', kind: 'inference' } });
    expect(h.log).toContain(`discard:${RUN_ID}`);
    expect(h.log).not.toContain('commit');
    expect(run.state).toBe('failed');
  });

  it('c plates:read が inference の gpuMemory なら止まる', async () => {
    const h = plateHarness({ targets: [plateTarget(11)] });
    h.state.read = () => err('inference', { reason: 'gpuMemory' });
    const outcome = await h.create().run();
    expect(outcome).toMatchObject({ kind: 'failed', failure: { reason: 'gpuMemory' } });
    expect(h.log).toContain(`discard:${RUN_ID}`);
  });

  it('準備が busy なら busy で止める(実行の ID が無いので discard しない)', async () => {
    const h = plateHarness();
    h.state.prepare = () => Promise.resolve(err('busy'));
    const outcome = await h.create().run();
    expect(outcome).toMatchObject({ kind: 'failed', failure: { reason: null, kind: 'busy' } });
    expect(h.log.some((e) => e.startsWith('discard:'))).toBe(false);
  });
});

describe('UT-1942 保存の失敗は結果を残し、保存し直すで同じ commit を、捨てるで discard を送る', () => {
  it('a 保存し直すは同じ runId とまとめの列で 2 回目の commit', async () => {
    const h = plateHarness({ targets: [plateTarget(11)] });
    let n = 0;
    h.state.commit = () => Promise.resolve(n++ === 0 ? err('storage', { reason: 'dbWrite' }) : ok({ newRecords: 1, mergedRecords: 0, excludedHits: 0, sizeWarning: false }));
    const run = h.create();
    const first = await run.run();
    expect(first).toMatchObject({ kind: 'saveFailed', error: { kind: 'storage', reason: 'dbWrite' } });
    expect(run.state).toBe('saveFailed');
    const second = await run.retrySave()!;
    expect(second.kind).toBe('saved');
    const calls = (h.bridge.platesCommit as unknown as { mock: { calls: [unknown][] } }).mock.calls;
    expect(calls).toHaveLength(2);
    expect(calls[1]![0]).toEqual(calls[0]![0]);
    expect(run.retrySave()).toBeNull();
  });

  it('b 捨てるは plates:discard', async () => {
    const h = plateHarness({ targets: [plateTarget(11)] });
    h.state.commit = () => Promise.resolve(err('storage', { reason: 'dbWrite' }));
    const run = h.create();
    await run.run();
    await run.discard();
    expect(h.log).toContain(`discard:${RUN_ID}`);
    expect(run.discard()).toBeNull();
    expect(run.retrySave()).toBeNull();
  });
});

describe('UT-W1063 plate-run.ts の分岐', () => {
  it('対象 1 枚・全部のパノラマが写り 0 でも、まとめ 0 で commit して実行の記録を残す', async () => {
    const h = plateHarness({ targets: [plateTarget(11)] });
    h.state.sightings = () => 0;
    const run = h.create();
    const outcome = await run.run();
    expect(outcome.kind).toBe('saved');
    const commit = (h.bridge.platesCommit as unknown as { mock: { calls: [{ clusters: unknown[]; counts: { searched: number } }][] } }).mock.calls[0]![0];
    expect(commit.clusters).toEqual([]);
    expect(commit.counts.searched).toBe(1);
    expect(h.log).not.toContain('need:0');
    expect(run.snapshot()).toMatchObject({ sightings: 0, clusters: 0 });
  });

  it('古い世代の応答は捨て、worker の error イベントは memory で止める', async () => {
    const h = plateHarness({ targets: [plateTarget(11)] });
    h.w.hold.add('cluster');
    const run = h.create();
    const done = run.run();
    await until(() => !(!h.log.includes('cluster')));
    h.w.send({ type: 'clusters', generation: 4, clusters: [] });
    await flush();
    expect(run.progress.stage).toBe('cluster');
    h.w.crash();
    const outcome = await done;
    expect(outcome).toMatchObject({ kind: 'failed', failure: { reason: 'memory' } });
  });

  it('worker の failure は memory で止める。待ち手の無い間の失敗は次の要求で投げる', async () => {
    const h = plateHarness({ targets: [plateTarget(11)] });
    h.w.fail.add('platePano');
    expect(await h.create().run()).toMatchObject({ kind: 'failed', failure: { reason: 'memory' } });
    const h2 = plateHarness({ targets: [plateTarget(11)] });
    h2.state.read = () => 'hold';
    const run2 = h2.create();
    const done2 = run2.run();
    await until(() => !(h2.textReads.length === 0));
    h2.w.send({ type: 'failure', generation: 5, reason: 'memory' });
    await flush();
    h2.textReads[0]!.done.resolve(ok(reading('c110')));
    expect(await done2).toMatchObject({ kind: 'failed', failure: { reason: 'memory' } });
  });

  it('main の一覧に無い対象は使わず、全部無ければ cloudUnreadable で止める', async () => {
    const h = plateHarness({ targets: [plateTarget(99)] });
    expect(await h.create().run()).toMatchObject({ kind: 'failed', failure: { reason: 'cloudUnreadable' } });
  });

  it('点の読み取りの失敗は cloudUnreadable、取り消しの前の aborted の detect は取り消し', async () => {
    const h = plateHarness({ targets: [plateTarget(11)] });
    h.readState.read = () => Promise.resolve(err('network'));
    expect(await h.create().run()).toMatchObject({ kind: 'failed', failure: { reason: 'cloudUnreadable' } });
    const h2 = plateHarness({ targets: [plateTarget(11)] });
    h2.state.detect = () => err('aborted');
    expect((await h2.create().run()).kind).toBe('cancelled');
  });

  it('crop の失敗は止め、保持の上限を超えれば r を縮め、3 m でも超えれば memory', async () => {
    const h = plateHarness({ targets: [plateTarget(11)] });
    h.state.crop = () => err('invalidArgument');
    expect(await h.create().run()).toMatchObject({ kind: 'failed', failure: { kind: 'invalidArgument' } });
    const h2 = plateHarness({ targets: [plateTarget(11)] });
    (h2.deps as { limits?: unknown }).limits = { heldBytes: 10, candidates: 1, workBytes: 1e9 };
    expect(await h2.create().run()).toMatchObject({ kind: 'failed', failure: { reason: 'memory' } });
    expect(shrinkPlateRadius(8)).toBe(6.4);
    expect(shrinkPlateRadius(3.5)).toBe(3);
    expect(shrinkPlateRadius(3)).toBeNull();
  });

  it('取り消しを 2 回押すと同じ Promise、終わった後は null。snapshot は heldBytes の最大を持つ', async () => {
    const h = plateHarness({ targets: [plateTarget(11)] });
    h.state.detect = () => 'hold';
    const run = h.create();
    const done = run.run();
    await flush(10);
    const a = run.cancel();
    expect(run.cancel()).toBe(a);
    await done;
    expect(run.cancel()).toBeNull();
    const h2 = plateHarness({ targets: [plateTarget(11)] });
    h2.w.config.heldBytes = 12345;
    const run2 = h2.create();
    await run2.run();
    expect(run2.snapshot().heldBytesMax).toBe(12345);
    expect(run2.runId).toBe(RUN_ID);
    expect(run2.groupIds).toEqual(['g1']);
    expect(h2.changed).toHaveBeenCalled();
  });

  it('小さな関数: 両方の読み手の失敗・理由・切り出せる形', () => {
    expect(bothReadersFailed(failed('c1'))).toBe(true);
    expect(bothReadersFailed(reading('c1', 'mid', { vlm: 'timeout' }))).toBe(false);
    expect(readFailureOf(failed('c1', 'timeout'))).toBe('readTimeout');
    expect(readFailureOf(failed('c1', 'modelFailed'))).toBe('readModel');
    expect(readFailureOf(reading('c1', 'mid', { ocr: 'timeout' }))).toBe('readModel');
    expect(croppableShape(PLANE)).toBe(true);
    expect(croppableShape({ ...PLANE, w: 0.001 })).toBe(false);
    const cyl = { kind: 'cylinder' as const, center: [0, 0, 0] as const, n: [1, 0, 0] as const, axis: [0, 0, 1] as const, axisPoint: [0, 0, 0] as const, radius: 0.05, tRange: [0, 0.2] as const, phiRange: [-1, 1] as const, fitted: true };
    expect(croppableShape(cyl)).toBe(true);
    expect(croppableShape({ ...cyl, radius: 3 })).toBe(false);
  });
});

// ---- 重なりの整理が入のとき、負けの点は位置の推定に渡さない(詳細設計 §72.10.5。UT-9863・UT-9864) ----

/** x が 0〜1 の升にある点は、別のデータセット(99)が勝つ升の負けの点になる。 */
const LOSER_JUDGE: OverlapJudge = {
  generation: 1,
  grid: planOverlapGrid([{ min: [0, -1, -1], max: [1, 1, 1] }])!,
  table: { size: 1, get: () => 99, keeps: () => false, heightsAt: () => 0xffff_ffff } as unknown as WinnerTable,
};

/** 読んだノードの点を x = 0.2・5.0・0.8・6.0 の 4 点にして実行し、worker へ渡った node の通知を返す。 */
async function runWithFourPoints(overlapJudge: (() => OverlapJudge | null) | undefined, targets = [plateTarget(11)]): Promise<Extract<PlateRequest, { type: 'node' }>[]> {
  const h = plateHarness({ targets });
  h.state.sightings = () => 1;
  const xs = [0.2, 5.0, 0.8, 6.0];
  const reader = { ...h.deps.reader, decode: () => Promise.resolve(ok({ points: 4, positions: new Float32Array(xs.flatMap((x) => [x, 0, 0])), colors: new Uint8Array(0), indices: null })) };
  const deps = { ...h.deps, reader, ...(overlapJudge === undefined ? {} : { overlapJudge }) };
  await new PlateRun(deps, h.input).run();
  return h.w.posted.filter((m): m is Extract<PlateRequest, { type: 'node' }> => m.type === 'node');
}

describe('UT-9863 重なりの整理が入のとき、位置の推定に渡す点から負けの点が除かれ、元の番号が残る', () => {
  it('4 点のうち負け 2 点(x = 0.2・0.8)を除いた 2 点と、その元の番号 1・3 が worker へ渡る', async () => {
    const nodes = await runWithFourPoints(() => LOSER_JUDGE);
    expect(nodes.length).toBeGreaterThan(0);
    for (const m of nodes) {
      expect([...m.positions]).toEqual([5, 0, 0, 6, 0, 0]);
      expect([...m.indices!]).toEqual([1, 3]);
    }
  });
});

describe('UT-9864 重なりの整理が切(判定の口が無い・null)なら、点は全部渡る', () => {
  it.each([
    ['判定の口が無い', undefined],
    ['判定が null', () => null],
  ])('%s', async (_name, overlapJudge) => {
    const nodes = await runWithFourPoints(overlapJudge);
    expect(nodes.length).toBeGreaterThan(0);
    for (const m of nodes) {
      expect(m.positions).toHaveLength(12);
      expect(m.indices).toBeNull();
    }
  });
});

describe('UT-9932 プレートは重なりの判定を実行の初めに 1 回だけ取り、実行の間は同じ判定を使う', () => {
  it('判定の口は 1 回だけ呼ばれ、どのノードも最初の判定で負けの点が除かれる', async () => {
    let calls = 0;
    const nodes = await runWithFourPoints(() => (++calls === 1 ? LOSER_JUDGE : null), [plateTarget(11), plateTarget(12)]);
    expect(nodes.length).toBeGreaterThan(1);
    expect(calls).toBe(1);
    for (const m of nodes) expect([...m.positions]).toEqual([5, 0, 0, 6, 0, 0]);
  });
});
