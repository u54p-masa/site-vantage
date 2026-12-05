// ai-run.ts(詳細設計 §15.10.2・§15.7.1、機能設計 §14.6・§14.9.2・§14.11)。偽の bridge・ラベルの worker・点の読み取りで段取りと取り消しを見る。
import { describe, expect, it, vi } from 'vitest';
import { err, ok } from '../../../src/shared/result.ts';
import { BridgeService } from '../../../src/renderer/services/bridge.service.ts';
import { RADIUS_MIN_M, WORKER_GRACE_MS, lowerTierOf, roundOrigin, shrinkRadius } from '../../../src/renderer/ai/ai-run.ts';
import type { SiteVantageBridge } from '../../../src/shared/bridge-api.ts';
import { AiRun } from '../../../src/renderer/ai/ai-run.ts';
import type { LabelRequest } from '../../../src/renderer/ai/label-protocol.ts';
import { planOverlapGrid } from '../../../src/shared/overlap-grid.ts';
import type { WinnerTable } from '../../../src/shared/overlap-table.ts';
import type { OverlapJudge } from '../../../src/renderer/view/cloud-overlap.ts';
import { VERSION, flush, runHarness, segmented, source, target } from './ai-run-fakes.ts';

describe('UT-1780 実行の段取りと先読み 1 枚', () => {
  it('prepare → cloudVersion → 1 枚目の segment、i が返ると i + 1 の segment を出してから i の need・node・pano、最後に finish → save', async () => {
    const h = runHarness();
    const outcome = await h.create().run();
    expect(outcome.kind).toBe('saved');
    // 段の順を確かめる。
    const at = (e: string): number => h.log.indexOf(e);
    expect(at('prepare')).toBeLessThan(at('cloudVersion'));
    expect(at('cloudVersion')).toBeLessThan(at('segment:11'));
    expect(at('segment:12')).toBeLessThan(at('need:0'));
    expect(at('need:0')).toBeLessThan(at('node'));
    expect(at('node')).toBeLessThan(at('pano:0'));
    expect(at('pano:0')).toBeLessThan(at('segment:13'));
    expect(at('segment:13')).toBeLessThan(at('need:1'));
    expect(at('pano:2')).toBeLessThan(at('finish'));
    expect(at('finish')).toBeLessThan(at('save'));
    // 切り出しの未完は常に 1 つ以下。
    expect(h.maxOpen()).toBeLessThanOrEqual(1);
    const save = h.labelsSave.mock.calls[0]![0];
    expect(save.handle).toBe(9);
    expect(save.record).toMatchObject({ name: 'fire', color: 3, method: 'word', prompt: '消火器', samPrompt: 'fire extinguisher', pointCount: 2, panoramas: [{ imageId: 11, radius: 15 }, { imageId: 12, radius: 15 }, { imageId: 13, radius: 15 }] });
    // 切り出しには SAM に渡す語(訳した語)を渡す。
    expect(h.aiSegmentPano.mock.calls.every((c) => c[0].text === 'fire extinguisher')).toBe(true);
    // worker の begin は最初のパノラマの位置を 1 m に丸めた原点を持つ。
    expect(h.w.posted[0]).toMatchObject({ type: 'begin', generation: 7, runId: 'run1', origin: [4, 4, 4] });
  });

  it('対象は最も近い未済の順に並べ、点の指しを符号化して保存する', async () => {
    const h = runHarness({ targets: [target(1, 0), target(2, 10), target(3, 1)] });
    await h.create().run();
    expect(h.aiSegmentPano.mock.calls.map((c) => c[0].imageId)).toEqual([1, 3, 2]);
    expect(h.labelsSave.mock.calls[0]![0].points[0]).toBe(0x53);
  });
});

describe('UT-1781 版の求まらないデータセットは使わず、記録に確かめられないとして残す', () => {
  it('1 → 版・2 → null なら 2 のノードを need・node に出さず、記録の datasets が 1 → 版・2 → null', async () => {
    const h = runHarness({ sources: [source(1), source(2)] });
    h.state.versions = (ids) => Promise.resolve(ok(Object.fromEntries(ids.map((id) => [String(id), id === 1 ? VERSION : null]))));
    await h.create().run();
    const needs = h.w.posted.filter((m) => m.type === 'need');
    expect(needs.every((m) => m.type === 'need' && m.nodes.every((n) => n.dataset === 1))).toBe(true);
    expect(h.w.posted.filter((m) => m.type === 'node').every((m) => m.type === 'node' && m.dataset === 1)).toBe(true);
    expect(h.reads.every((r) => r.dataset === 1)).toBe(true);
    expect(h.labelsSave.mock.calls[0]![0].record.datasets).toEqual({ '1': VERSION, '2': null });
    expect(Object.keys((h.w.posted[0] as { matrices: object }).matrices)).toEqual(['1']);
  });
});

describe('UT-1782 点数の見積もりが保持の上限を超えれば r を 0.8 倍ずつ縮め、5 m でも超えれば memory で止める', () => {
  // ノード r は 100 点(1,600 バイト)。上限 1,000 バイト。
  const limits = { heldBytes: 1000, candidates: 20_000_000, workBytes: 1e9 };

  it('a 超えなければ r 15 で縮めた枚数 0', async () => {
    const h = runHarness({ targets: [target(1)] });
    const run = h.create();
    expect((await run.run()).kind).toBe('saved');
    expect(run.snapshot().shrunk).toBe(0);
    expect(h.labelsSave.mock.calls[0]![0].record.panoramas).toEqual([{ imageId: 1, radius: 15 }]);
  });

  it('b 15 m と 12 m で超え 9.6 m で超えないなら r 9.6、縮めた枚数 1', async () => {
    const h = runHarness({ targets: [target(1)], limits });
    // ノードの箱 [0, 8]³ から 10.5 m 離れた位置(15・12 m の球は交わり、9.6 m は交わらない)。
    h.state.segment = () => ok(segmented([-10.5, 4, 4]));
    const run = h.create();
    expect((await run.run()).kind).toBe('saved');
    expect(run.snapshot().shrunk).toBe(1);
    expect(h.labelsSave.mock.calls[0]![0].record.panoramas).toEqual([{ imageId: 1, radius: 9.6 }]);
  });

  it('c 5 m でも超えれば inference の memory で止め、取り消しと同じ片付けをする', async () => {
    const h = runHarness({ limits });
    // 先読みの 2 枚目は返らないままにする。
    h.state.segment = (_r, i) => (i === 0 ? ok(segmented()) : 'hold');
    const outcome = await h.create().run();
    expect(outcome).toMatchObject({ kind: 'failed', failure: { reason: 'memory', kind: 'inference' } });
    expect(h.labelsSave).not.toHaveBeenCalled();
    expect(h.w.terminate).toHaveBeenCalledTimes(1);
    expect(h.work.workRoot).toHaveBeenCalledTimes(1);
    await flush();
    expect(h.work.removed).toEqual(['run1']);
    // 先読みの 2 枚目の切り出しを切る。
    expect(h.aiCancel).toHaveBeenCalledTimes(1);
  });

  it('縮めは 0.8 倍・1e-6 m に丸め、5 m を下回るときは 1 回だけ 5 m で試す', () => {
    expect(shrinkRadius(15)).toBe(12);
    expect(shrinkRadius(12)).toBe(9.6);
    expect(shrinkRadius(6)).toBe(RADIUS_MIN_M);
    expect(shrinkRadius(RADIUS_MIN_M)).toBeNull();
    expect(roundOrigin([1.4, -2.6, 0.5])).toEqual([1, -3, 1]);
  });
});

describe('UT-1783 取り消しは各段の要求を切り、worker を 2 秒で終わらせ、そろったら使えるへ戻す', () => {
  it('a 切り出しの最中は ai:cancel を呼び、worker を終わらせ、作業の置き場の削除を始める', async () => {
    const h = runHarness();
    h.state.segment = () => 'hold';
    let cancelReturned = false;
    let resolveCancel!: () => void;
    h.state.cancelResult = () => new Promise((r) => (resolveCancel = () => r(ok(undefined))));
    const run = h.create();
    const outcome = run.run();
    await flush();
    const done = run.cancel()!;
    void done.then(() => (cancelReturned = true));
    expect(run.state).toBe('cancelling');
    expect(h.aiCancel).toHaveBeenCalledWith(1);
    expect(h.w.terminate).toHaveBeenCalledTimes(1);
    expect(h.work.workRoot).toHaveBeenCalledTimes(1);
    await flush();
    expect(h.work.removed).toEqual(['run1']);
    await flush();
    // ai:cancel の戻りまで終わらない。
    expect(cancelReturned).toBe(false);
    resolveCancel();
    await flush();
    expect(cancelReturned).toBe(true);
    expect(await outcome).toEqual({ kind: 'cancelled' });
    expect(run.state).toBe('cancelled');
  });

  it('b 点の読み込みの最中は cloud:cancel を呼ぶ', async () => {
    const h = runHarness({ targets: [target(1)] });
    const cloudCancel = vi.fn<SiteVantageBridge['cloudCancel']>(() => Promise.resolve(ok(undefined)));
    const api = { cloudReadNode: () => new Promise(() => undefined), cloudCancel } as unknown as SiteVantageBridge;
    const bridge = new BridgeService(api);
    h.state.read = (signal) => bridge.readNode({ handle: 9, datasetId: 1, layer: 'cloud', offset: 0, size: 10, expectedBytes: 2400 }, signal).then((r) => (r.ok ? ok({ bytes: r.value, mask: null }) : r));
    const run = h.create();
    const outcome = run.run();
    await flush(40);
    expect(h.reads.length).toBe(1);
    await run.cancel();
    expect(h.reads[0]!.signal.aborted).toBe(true);
    expect(cloudCancel).toHaveBeenCalledWith([1]);
    expect(await outcome).toEqual({ kind: 'cancelled' });
    expect(h.w.terminate).toHaveBeenCalledTimes(1);
  });

  it('c ラベルの worker が返さない間は 2 秒待ってから terminate し、そろうまで終わらない', async () => {
    const h = runHarness({ targets: [target(1)] });
    h.w.hold.add('pano');
    const run = h.create();
    const outcome = run.run();
    await flush(40);
    expect(h.log).toContain('pano:0');
    let finished = false;
    void run.cancel()!.then(() => (finished = true));
    await flush();
    expect(h.w.terminate).not.toHaveBeenCalled();
    expect(finished).toBe(false);
    expect(h.timers.map((t) => t.ms)).toEqual([WORKER_GRACE_MS]);
    h.fireTimers();
    await flush();
    expect(h.w.terminate).toHaveBeenCalledTimes(1);
    expect(finished).toBe(true);
    expect(await outcome).toEqual({ kind: 'cancelled' });
  });

  it('c worker が猶予の中で返せばその時点で終わらせる', async () => {
    const h = runHarness({ targets: [target(1)] });
    h.w.hold.add('pano');
    const run = h.create();
    void run.run();
    await flush(40);
    const done = run.cancel()!;
    h.w.release();
    await done;
    expect(h.w.terminate).toHaveBeenCalledTimes(1);
    expect(h.timers[0]!.cleared).toBe(true);
  });

  it('d 保存を始めた後は取り消しを受けない', async () => {
    const h = runHarness({ targets: [target(1)] });
    let resolveSave!: () => void;
    h.state.save = () => new Promise((r) => (resolveSave = () => r(ok({ id: 'L9' }))));
    const run = h.create();
    const outcome = run.run();
    await flush(60);
    expect(run.state).toBe('saving');
    expect(run.cancel()).toBeNull();
    resolveSave();
    expect(await outcome).toMatchObject({ kind: 'saved', id: 'L9' });
    expect(run.cancel()).toBeNull();
  });
});

describe('UT-1785 飛ばしたパノラマを理由ごとに数え、全部を飛ばした・当たりが無いときはラベルを作らない', () => {
  it('a 3 枚のうち 1 枚が panoNotFound・1 枚が faceTimeout なら残り 1 枚で保存し、記録の skipped が 1・1', async () => {
    const h = runHarness();
    h.state.segment = (_r, i) => (i === 0 ? err('skipped', { reason: 'panoNotFound' }) : i === 1 ? err('skipped', { reason: 'faceTimeout' }) : ok(segmented()));
    const run = h.create();
    const outcome = await run.run();
    expect(outcome).toMatchObject({ kind: 'saved', used: 1, skipped: { panoNotFound: 1, faceTimeout: 1 } });
    expect(h.labelsSave.mock.calls[0]![0].record.skipped).toEqual({ panoNotFound: 1, faceTimeout: 1 });
    expect(h.labelsSave.mock.calls[0]![0].record.panoramas).toEqual([{ imageId: 13, radius: 15 }]);
    expect(run.snapshot()).toMatchObject({ done: 3, total: 3, skipped: { panoNotFound: 1, faceTimeout: 1 } });
  });

  it('b 3 枚とも飛ばせば labels:save を呼ばず理由ごとの枚数を返す', async () => {
    const h = runHarness();
    h.state.segment = () => err('skipped', { reason: 'panoCorrupt' });
    const outcome = await h.create().run();
    expect(outcome).toEqual({ kind: 'allSkipped', skipped: { panoCorrupt: 3 }, shrunk: 0 });
    expect(h.labelsSave).not.toHaveBeenCalled();
    expect(h.log).not.toContain('finish');
    expect(h.work.workRoot).toHaveBeenCalledTimes(1);
    await flush();
    expect(h.work.removed).toEqual(['run1']);
  });

  it('c 飛ばしが無く result の点数が 0 なら labels:save を呼ばず見つからなかったを返す', async () => {
    const h = runHarness({ pointCount: 0 });
    const outcome = await h.create().run();
    expect(outcome).toMatchObject({ kind: 'notFound', used: 3, skipped: {} });
    expect(h.labelsSave).not.toHaveBeenCalled();
  });
});

describe('UT-1786 止める失敗は片付けて理由を出し、gpuMemory は下の段を添える', () => {
  it.each([
    ['a inferenceDown', 'inferenceDown', { tier: 2, tiers: [1, 2] }, null],
    ['b gpuMemory(選べる段 1・2、使う段 2)', 'gpuMemory', { tier: 2, tiers: [1, 2] }, 1],
    ['c gpuMemory(段 1)', 'gpuMemory', { tier: 1, tiers: [1, 2] }, null],
  ] as const)('%s', async (_t, reason, tiers, lower) => {
    const h = runHarness({ status: { models: [], precision: 'fp16', form: 'native', ...tiers } });
    h.state.segment = () => err('inference', { reason });
    const outcome = await h.create().run();
    expect(outcome).toMatchObject({ kind: 'failed', failure: { reason, kind: 'inference', lowerTier: lower } });
    expect(h.w.terminate).toHaveBeenCalledTimes(1);
    expect(h.work.workRoot).toHaveBeenCalledTimes(1);
    await flush();
    expect(h.work.removed).toEqual(['run1']);
    // 止める失敗の後に次の切り出しを出さない。
    expect(h.aiSegmentPano).toHaveBeenCalledTimes(1);
  });

  it('下の段の案内は選べる段のうち使った段より下の最も上', () => {
    expect(lowerTierOf([1, 2, 3], 3)).toBe(2);
    expect(lowerTierOf([1, 2], null)).toBeNull();
  });
});

describe('UT-1787 保存の失敗は結果をメモリに残し、保存し直すで保存だけをやり直す', () => {
  it('1 回目の失敗の後の保存し直すで ai:segment-pano も worker も呼ばずに labels:save だけを同じ中身で呼ぶ', async () => {
    const h = runHarness({ targets: [target(1)] });
    let n = 0;
    h.state.save = () => Promise.resolve(n++ === 0 ? err('storage') : ok({ id: 'L2' }));
    const run = h.create();
    expect(await run.run()).toMatchObject({ kind: 'saveFailed', error: { kind: 'storage' }, pointCount: 2 });
    expect(run.state).toBe('saveFailed');
    const segments = h.aiSegmentPano.mock.calls.length;
    const posted = h.w.posted.length;
    expect(await run.retrySave()).toMatchObject({ kind: 'saved', id: 'L2' });
    expect(h.labelsSave).toHaveBeenCalledTimes(2);
    expect(h.labelsSave.mock.calls[1]![0]).toBe(h.labelsSave.mock.calls[0]![0]);
    expect(h.aiSegmentPano.mock.calls.length).toBe(segments);
    expect(h.w.posted.length).toBe(posted);
    expect(run.retrySave()).toBeNull();
  });

  it('捨てると保存し直すを受けない', async () => {
    const h = runHarness({ targets: [target(1)] });
    h.state.save = () => Promise.resolve(err('storage'));
    const run = h.create();
    await run.run();
    run.discard();
    expect(run.retrySave()).toBeNull();
  });
});

describe('UT-W966 ai-run の段の間の取り消しと失敗の分岐', () => {
  type Setup = (h: ReturnType<typeof runHarness>) => void;
  const holdAt: [string, Setup][] = [
    ['準備', (h) => (h.state.prepare = () => new Promise(() => undefined))],
    ['版', (h) => (h.state.versions = () => new Promise(() => undefined))],
    ['切り出し', (h) => (h.state.segment = () => 'hold')],
    ['node(読み込み)', (h) => (h.state.read = () => new Promise(() => undefined))],
    ['need', (h) => h.w.hold.add('need')],
    ['pano', (h) => h.w.hold.add('pano')],
    ['finish', (h) => h.w.hold.add('finish')],
    ['符号化', (h) => (h.zip.deflate = () => new Promise(() => undefined))],
  ];

  it.each(holdAt)('%s の最中の取り消しは片付けが 1 回で、worker と要求と作業の置き場が残らない', async (_name, setup) => {
    const h = runHarness({ targets: [target(1)] });
    setup(h);
    const run = h.create();
    const outcome = run.run();
    await flush(60);
    const done = run.cancel();
    expect(done).not.toBeNull();
    h.fireTimers();
    await done;
    expect(await outcome).toEqual({ kind: 'cancelled' });
    expect(h.w.terminate.mock.calls.length).toBeLessThanOrEqual(1);
    expect(h.work.workRoot).toHaveBeenCalledTimes(1);
    expect(run.cancel()).toBeNull();
    expect(h.labelsSave).not.toHaveBeenCalled();
  });

  const failAt: [string, Setup, string | null][] = [
    ['準備', (h) => (h.state.prepare = () => Promise.resolve(err('inference', { reason: 'startFailed' }))), 'startFailed'],
    ['版(全部求まらない)', (h) => (h.state.versions = () => Promise.resolve(err('network'))), 'cloudUnreadable'],
    ['node(読めない)', (h) => (h.state.read = () => Promise.resolve(err('network'))), 'cloudUnreadable'],
    ['need', (h) => h.w.fail.set('need', 'memory'), 'memory'],
    ['pano', (h) => h.w.fail.set('pano', 'tooBroad'), 'tooBroad'],
    ['finish', (h) => h.w.fail.set('finish', 'workFile'), 'workFile'],
    ['切り出し(推論でない種別)', (h) => (h.state.segment = () => err('busy')), null],
    ['符号化', (h) => (h.zip.deflate = () => Promise.reject(new Error('x'))), null],
  ];

  it.each(failAt)('%s の失敗は片付けが 1 回で止める理由を返す', async (_name, setup, reason) => {
    const h = runHarness({ targets: [target(1)] });
    setup(h);
    const run = h.create();
    const outcome = await run.run();
    expect(outcome.kind).toBe('failed');
    if (outcome.kind === 'failed') expect(outcome.failure.reason).toBe(reason);
    expect(h.work.workRoot).toHaveBeenCalledTimes(1);
    expect(h.w.terminate.mock.calls.length).toBeLessThanOrEqual(1);
    expect(run.state).toBe('failed');
    expect(run.cancel()).toBeNull();
  });

  it('main の側で取り消された(aborted)切り出しは取り消しと同じ片付けをする', async () => {
    const h = runHarness();
    h.state.segment = () => err('aborted');
    const run = h.create();
    expect(await run.run()).toEqual({ kind: 'cancelled' });
    expect(h.work.workRoot).toHaveBeenCalledTimes(1);
    await flush();
    expect(h.work.removed).toEqual(['run1']);
    expect(h.w.terminate).toHaveBeenCalledTimes(1);
  });

  it('worker の error イベントは実行の失敗で、次の実行で worker を作り直す', async () => {
    const h = runHarness({ targets: [target(1)] });
    h.w.hold.add('pano');
    const run = h.create();
    const outcome = run.run();
    await flush(40);
    h.w.crash();
    expect(await outcome).toMatchObject({ kind: 'failed', failure: { reason: 'memory' } });
    expect(h.w.terminate).toHaveBeenCalledTimes(1);
    h.w.hold.clear();
    expect((await h.create().run()).kind).toBe('saved');
    expect(h.deps.createWorker).toHaveBeenCalledTimes(2);
  });

  it('worker の失敗が待ち手の無い間に届いても、次の要求で止める', async () => {
    const h = runHarness({ targets: [target(1)] });
    h.w.fail.set('node', 'memory');
    const outcome = await h.create().run();
    expect(outcome).toMatchObject({ kind: 'failed', failure: { reason: 'memory' } });
  });

  it('古い世代の応答は捨てる', async () => {
    const h = runHarness({ targets: [target(1)] });
    h.w.hold.add('pano');
    const run = h.create();
    const outcome = run.run();
    await flush(40);
    // 別の世代の panoDone と failure は待ち手を解かない。
    h.w.send({ type: 'panoDone', generation: 99, order: 0, counts: { hit: 0, miss: 0, hidden: 0, unknown: 0 }, candidates: 0, heldBytes: 0 });
    h.w.send({ type: 'failure', generation: 99, reason: 'memory' });
    await flush();
    expect(run.state).toBe('running');
    h.w.release();
    expect((await outcome).kind).toBe('saved');
    expect(run.progress).toMatchObject({ done: 1, total: 1, finished: [1], samPrompt: 'fire extinguisher' });
  });
});

// ---- 重なりの整理が入のとき、負けの点は写しに渡さない(詳細設計 §72.10.5。UT-9877・UT-9878) ----

/** x が 0〜1 の升にある点は、別のデータセット(99)が勝つ升の負けの点になる。 */
const LOSER_JUDGE: OverlapJudge = {
  generation: 1,
  grid: planOverlapGrid([{ min: [0, -1, -1], max: [1, 1, 1] }])!,
  table: { size: 1, get: () => 99, keeps: () => false, heightsAt: () => 0xffff_ffff } as unknown as WinnerTable,
};

/** 読んだノードの点を x = 0.2・5.0・0.8・6.0 の 4 点にして実行し、ラベルの worker へ渡った node の通知を返す。 */
async function aiNodesWithFourPoints(overlapJudge: (() => OverlapJudge | null) | undefined, targets = [target(11)]): Promise<Extract<LabelRequest, { type: 'node' }>[]> {
  const h = runHarness({ targets });
  const xs = [0.2, 5.0, 0.8, 6.0];
  const reader = { ...h.deps.reader, decode: () => Promise.resolve(ok({ points: 4, positions: new Float32Array(xs.flatMap((x) => [x, 0, 0])), colors: new Uint8Array(0), indices: null })) };
  const outcome = await new AiRun({ ...h.deps, reader, ...(overlapJudge === undefined ? {} : { overlapJudge }) }, h.input).run();
  expect(outcome.kind).toBe('saved');
  return h.w.posted.filter((m): m is Extract<LabelRequest, { type: 'node' }> => m.type === 'node');
}

describe('UT-9877 重なりの整理が入のとき、写しに渡す点から負けの点が除かれ、元の番号が残る', () => {
  it('4 点のうち負け 2 点(x = 0.2・0.8)を除いた 2 点と、その元の番号 1・3 が worker へ渡る', async () => {
    const nodes = await aiNodesWithFourPoints(() => LOSER_JUDGE);
    expect(nodes.length).toBeGreaterThan(0);
    for (const m of nodes) {
      expect([...m.positions]).toEqual([5, 0, 0, 6, 0, 0]);
      expect([...m.indices!]).toEqual([1, 3]);
    }
  });
});

describe('UT-9878 重なりの整理が切(判定の口が無い・null)なら、AI のラベル付けへ点は全部渡る', () => {
  it.each([
    ['判定の口が無い', undefined],
    ['判定が null', () => null],
  ])('%s', async (_name, overlapJudge) => {
    const nodes = await aiNodesWithFourPoints(overlapJudge);
    expect(nodes.length).toBeGreaterThan(0);
    for (const m of nodes) {
      expect(m.positions).toHaveLength(12);
      expect(m.indices).toBeNull();
    }
  });
});

describe('UT-9931 AI のラベル付けは重なりの判定を実行の初めに 1 回だけ取り、実行の間は同じ判定を使う', () => {
  it('判定の口は 1 回だけ呼ばれ、どのノードも最初の判定で負けの点が除かれる', async () => {
    let calls = 0;
    const nodes = await aiNodesWithFourPoints(() => (++calls === 1 ? LOSER_JUDGE : null), [target(11), target(12, 5)]);
    expect(nodes.length).toBeGreaterThan(1);
    expect(calls).toBe(1);
    for (const m of nodes) expect([...m.positions]).toEqual([5, 0, 0, 6, 0, 0]);
  });
});
