// local-provider.ts(詳細設計 §15.17.4)。ジョブと HTTP の写しは本物の InferenceProcess に偽の spawn と偽の inference-client を渡して確かめ、
// 状態の写しは InferenceProcess の口(LocalProcess)を満たす偽で確かめる。能力は ai-judge.ts の判定と同じ値になることを見る。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { judge } from '../../../../src/main/ai/ai-judge.ts';
import type { ClientResult, SegmentValue } from '../../../../src/main/ai/inference-client.ts';
import type { InferenceState } from '../../../../src/main/ai/inference-process.ts';
import type { RecordRead } from '../../../../src/main/ai/inference-record.ts';
import type { PlateDetectResponse, ReadTextResponse } from '../../../../src/main/ai/inference-client.ts';
import { type LocalProcess, LocalProvider, installedOcr, mapState, parseProbeOcr, runProbeCommand } from '../../../../src/main/ai/provider/local-provider.ts';
import { type JobEvent, type JobRequest, type JobResult, type ProviderState, checkRequest, laneOf } from '../../../../src/main/ai/provider/inference-provider.ts';
import { fakeCapabilities } from '../fake-provider.ts';
import { useTmp } from '../../helpers.ts';
import { GB, manifestValue, probeValue, recordValue } from '../install-fixtures.ts';
import { type Harness, clientFail, healthValue, makeHarness, never, ok } from '../process-fakes.ts';

const tmp = useTmp();

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_700_000_000_000);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const tick = (ms = 0): Promise<unknown> => vi.advanceTimersByTimeAsync(ms);

function deferred<T>(): { promise: Promise<T>; resolve: (v: T) => void } {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

const okRecord: RecordRead = { state: 'ok', record: recordValue() };

const segReq = (requestId: string, tier = 2, faces = 6): JobRequest => ({
  requestId,
  kind: 'segment',
  tier,
  payload: { method: 'word', text: 'chair', threshold: 0.5, faceSize: 1008, faces: Array.from({ length: faces }, (_, i) => ({ face: i, rgb: new Uint8Array(3) })) },
});

const segValue = (requestId: number, faces = 6, statuses: Record<number, 'ok' | 'badFormat'> = {}): ClientResult<SegmentValue> =>
  ok({
    requestId,
    tier: 2,
    precision: 'bf16',
    faces: Array.from({ length: faces }, (_, i) => ({ face: i, status: statuses[i] ?? 'ok', objects: [], boxesInvalid: 0, boxesOverLimit: 0 })),
  });

/** 本物の InferenceProcess(偽の spawn・偽の client)の上の LocalProvider。 */
function onHarness(): { h: Harness; p: LocalProvider; events: JobEvent[] } {
  const h = makeHarness(tmp());
  const p = new LocalProvider({ process: h.process, probe: async () => ({ kind: 'ok', result: probeValue() }), record: () => okRecord, manifest: () => manifestValue() });
  const events: JobEvent[] = [];
  p.onJob((e) => events.push(e));
  return { h, p, events };
}

const segCalls = (h: Harness) => h.calls.filter((c) => c.op === 'segment');
const httpId = (h: Harness, i: number): number => (segCalls(h)[i]?.arg as { requestId: number }).requestId;

/** InferenceProcess の口を満たす偽(状態を試験が進める)。 */
class FakeProcess implements LocalProcess {
  current: InferenceState = 'stopped';
  reason: ReturnType<LocalProcess['failure']> = null;
  private readonly listeners = new Set<(s: InferenceState) => void>();
  readonly cancels: number[] = [];
  ensureReady: LocalProcess['ensureReady'] = async () => ({ ok: true });
  ensureShared: LocalProcess['ensureShared'] = async () => ({ ok: true });
  segment: LocalProcess['segment'] = () => never();
  translate: LocalProcess['translate'] = () => never();
  plateDetect: LocalProcess['plateDetect'] = () => never();
  readText: LocalProcess['readText'] = () => never();
  cancel: LocalProcess['cancel'] = (id) => void this.cancels.push(id);
  stop: LocalProcess['stop'] = async () => this.go('stopped');
  stopWhenIdle: LocalProcess['stopWhenIdle'] = async () => this.go('stopped');
  failure: LocalProcess['failure'] = () => (this.current === 'failed' ? this.reason : null);
  state: LocalProcess['state'] = () => this.current;
  onState: LocalProcess['onState'] = (l) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };
  go(s: InferenceState, reason: ReturnType<LocalProcess['failure']> = null): void {
    this.current = s;
    this.reason = reason;
    for (const l of [...this.listeners]) l(s);
  }
}

describe('local-provider.ts', () => {
  it('UT-1658 local の投入はジョブの形で、同じ要求 ID には同じジョブを返し HTTP を 1 回だけ送る', async () => {
    const { h, p, events } = onHarness();
    const replies = new Map<number, ReturnType<typeof deferred<ClientResult<SegmentValue>>>>();
    h.script.segment = async (_c, req) => {
      const d = deferred<ClientResult<SegmentValue>>();
      replies.set(req.requestId, d);
      return d.promise;
    };
    h.script.health = async () => ok(healthValue('idle'));
    // a. u1 を投入し、応答の前にもう一度投入する。
    expect(await p.submit(segReq('u1'))).toEqual({ jobId: 'u1' });
    await tick(0);
    await tick(1_000);
    expect(await p.submit(segReq('u1'))).toEqual({ jobId: 'u1' });
    expect(h.spawns).toHaveLength(1);
    expect(segCalls(h)).toHaveLength(1);
    expect(events.filter((e) => e.jobId === 'u1').map((e) => e.state)).toEqual(['queued', 'running']);
    // b. u1 の応答を返して result を受ける。
    replies.get(httpId(h, 0))!.resolve(segValue(httpId(h, 0)));
    await tick(0);
    expect(events.filter((e) => e.jobId === 'u1').at(-1)).toEqual({ jobId: 'u1', state: 'done', done: 6, total: 6 });
    const r = await p.result('u1');
    expect(r.ok).toBe(true);
    expect(await p.status('u1')).toEqual({ state: 'unknown' });
    // c. u2 と u3 を続けて投入する。u2 の応答の前に u3 を送らない。
    await p.submit(segReq('u2'));
    await p.submit(segReq('u3'));
    await tick(0);
    expect(segCalls(h)).toHaveLength(2);
    expect(await p.status('u3')).toEqual({ state: 'queued', done: 0, total: 6 });
    // d. 待ち行列にある u3 を取り消す。
    await p.cancel('u3');
    expect(events.filter((e) => e.jobId === 'u3').map((e) => e.state)).toEqual(['queued', 'cancelled']);
    // e. 送った u2 を取り消し、cancel の応答を返さない。
    h.script.cancel = () => never();
    let cancelled = false;
    void p.cancel('u2').then(() => (cancelled = true));
    await tick(0);
    expect(cancelled).toBe(true);
    expect(h.calls.filter((c) => c.op === 'cancel').map((c) => c.arg)).toEqual([httpId(h, 1)]);
    expect(await p.status('u2')).toMatchObject({ state: 'cancelled' });
    replies.get(httpId(h, 1))!.resolve(clientFail('cancelled'));
    await tick(0);
    expect(segCalls(h)).toHaveLength(2);
    // HTTP の要求 ID は正の安全な整数の通し番号。
    expect([httpId(h, 0), httpId(h, 1)]).toEqual([1, 2]);
    // f. 段 2 で待機中に段 3 の要求を投入する。
    expect(h.process.state()).toBe('idle');
    h.script.shutdown = async () => {
      queueMicrotask(() => h.last().exit(0));
      return ok({});
    };
    await p.submit(segReq('u4', 3));
    await tick(0);
    await tick(1_000);
    expect(h.spawns.map((s) => s.args.at(-1))).toEqual(['2', '3']);
    expect(segCalls(h)).toHaveLength(3);
    const shutdownAt = h.calls.findIndex((c) => c.op === 'shutdown');
    expect(shutdownAt).toBeGreaterThanOrEqual(0);
    expect(shutdownAt).toBeLessThan(h.calls.indexOf(segCalls(h)[2]!));
  });

  it('UT-1659 local の HTTP の応答と状態は口の結果の種別と ProviderState へ写る', async () => {
    const results: JobResult[] = [];
    const run = async (respond: (n: number) => Promise<ClientResult<SegmentValue>>, before?: (h: Harness) => void): Promise<{ r: JobResult; h: Harness }> => {
      const { h, p } = onHarness();
      let n = 0;
      h.script.segment = (_c, req) => respond(n++).then((x) => (x.ok ? segValue(req.requestId, 6, { 3: 'badFormat' }) : x));
      before?.(h);
      await p.submit(segReq('j'));
      await tick(0);
      await tick(1_000);
      await tick(2_000);
      const r = await p.result('j');
      results.push(r);
      return { r, h };
    };
    // a. 200(面 3 が badFormat)。
    const a = await run(async () => segValue(1));
    expect(a.r.ok && a.r.kind === 'segment' && a.r.value.faces[3]?.status).toBe('badFormat');
    expect(a.r.ok && a.r.kind === 'segment' && a.r.value.models.map((m) => m.id)).toEqual(['sam3.1', 'qwen3-vl-4b']);
    // b. 503 loading の後に 200。
    const b = await run(async (n) => (n === 0 ? clientFail('loading') : segValue(1)));
    expect(b.r.ok).toBe(true);
    expect(segCalls(b.h)).toHaveLength(2);
    // c〜f。
    expect((await run(async () => clientFail('gpuMemory'))).r).toEqual({ ok: false, failure: 'resource', reason: 'gpuMemory' });
    expect((await run(async () => clientFail('cancelled'))).r).toEqual({ ok: false, failure: 'cancelled' });
    for (const [kind, status] of [['modelFailed', 'modelFailed'], ['timeout', 'timeout']] as const) {
      const { r } = await run(async () => clientFail(kind));
      expect(r.ok && r.kind === 'segment' && r.value.faces.map((f) => f.status)).toEqual(Array(6).fill(status));
      expect(r.ok && r.kind === 'segment' && r.value.faces.map((f) => f.face)).toEqual([0, 1, 2, 3, 4, 5]);
    }
    // g〜i. 400・409・署名の誤り。
    for (const kind of ['badRequest', 'busy', 'response'] as const) {
      const { r, h } = await run(async () => clientFail(kind));
      expect(r, kind).toEqual({ ok: false, failure: 'badResponse', reason: 'inferenceResponse' });
      expect(h.process.state(), kind).toBe('failed');
    }
    // j. 子の exit。
    {
      const { h, p } = onHarness();
      h.script.segment = () => never();
      h.script.health = async () => ok(healthValue('idle'));
      await p.submit(segReq('j'));
      await tick(0);
      await tick(1_000);
      h.script.health = () => never();
      h.last().exit(1);
      await tick(0);
      const r = await p.result('j');
      results.push(r);
      expect(r).toEqual({ ok: false, failure: 'unavailable', reason: 'inferenceDown' });
    }
    // k. 起動の失敗(準備の行が届かない)。
    {
      const { h, p } = onHarness();
      h.ready.auto = false;
      await p.submit(segReq('k'));
      await tick(30_000);
      const r = await p.result('k');
      results.push(r);
      expect(r).toEqual({ ok: false, failure: 'unavailable', reason: 'startFailed' });
    }
    // local は remote だけの種別を返さない。
    for (const r of results) if (!r.ok) expect(['authRequired', 'rateLimited', 'quotaExceeded']).not.toContain(r.failure);
    // 状態の写し。
    const fp = new FakeProcess();
    const lp = new LocalProvider({ process: fp, probe: async () => ({ kind: 'failed' }), record: () => okRecord, manifest: () => manifestValue() });
    const seen: ProviderState[] = [];
    lp.onState((s) => seen.push(s));
    expect(lp.state()).toEqual({ state: 'stopped' });
    for (const s of ['starting', 'hello', 'loading', 'idle', 'busy', 'cancelling', 'stopping', 'failed'] as const) fp.go(s, s === 'failed' ? 'inferenceDown' : null);
    expect(seen).toEqual([
      { state: 'preparing', stage: 'starting' },
      { state: 'preparing', stage: 'verifying' },
      { state: 'preparing', stage: 'loading' },
      { state: 'idle' },
      { state: 'busy' },
      { state: 'busy' },
      { state: 'stopping' },
      { state: 'failed' },
    ]);
    expect(mapState('stopped')).toEqual({ state: 'stopped' });
    // 判定が使えないときは unavailable。
    fp.go('stopped');
    const caps = await lp.capabilities('auto');
    expect(caps.available).toBe(false);
    expect(lp.state()).toEqual({ state: 'unavailable' });
    expect(seen.at(-1)).toEqual({ state: 'unavailable' });
  });

  it('UT-1697 local の能力の問い合わせは判定と調べから段・方式・上限・言語を返す', async () => {
    const manifest = manifestValue();
    const cases = {
      a: { probe: probeValue({ freeMiB: 5 * GB, totalMiB: 6 * GB }), record: recordValue(['sam', 'q2', 'q4']) },
      b: { probe: probeValue({ freeMiB: 3 * GB }), record: recordValue(['sam']) },
      c: { probe: probeValue({ freeMiB: 5 * GB }), record: recordValue(['sam']) },
    };
    for (const [name, c] of Object.entries(cases)) {
      const fp = new FakeProcess();
      const read: RecordRead = { state: 'ok', record: c.record };
      let probes = 0;
      const lp = new LocalProvider({ process: fp, probe: async () => (probes++, { kind: 'ok', result: c.probe }), record: () => read, manifest: () => manifest });
      for (const tier of ['auto', 3] as const) {
        const caps = await lp.capabilities(tier);
        const j = judge({ record: read, manifest, probe: { kind: 'ok', result: c.probe }, tier });
        expect(caps, `${name} ${tier}`).toMatchObject({ available: j.judgement === 'usable', reasons: j.reasons, tiers: j.tiers, autoTier: j.autoTier, tier: j.tier, tierFallback: j.tierFallback, notices: j.judgement === 'usable' ? j.notices : [] });
        expect(caps.limits).toEqual({ faceSizeMax: 1008, facesPerJobMax: 6, wordMax: 64, sentenceMax: 500, readTextLongSideMax: 1600 });
        expect(caps.languages).toEqual({ word: ['en'], sentence: ['*'], translateFrom: ['*'] });
        if (name === 'a') {
          expect(caps.available).toBe(true);
          expect(caps.requestKinds).toEqual(['segment', 'translate', 'plateDetect', 'readText']);
          expect(caps.methods).toEqual(['word', 'sentence']);
          expect(caps.tiers).toEqual([1, 2]);
          expect(caps.autoTier).toBe(2);
          expect(caps.tier).toBe(2);
          if (tier === 3) expect(caps.tierFallback).toContain('gpuMemory');
          expect(caps.place).toEqual({ form: 'native', gpu: { name: 'GPU A', totalMiB: 6 * GB, freeMiB: 5 * GB } });
          // 空き 5 GB は SAM の速さの段の閾値(7.5 GB)未満(詳細設計 §15.5.5)。
          expect(caps.notices).toEqual(['samSlow']);
          expect(caps.models.map((m) => m.id)).toEqual(['sam3.1', 'qwen3-vl-4b']);
        }
        if (name === 'b') {
          expect(caps.available).toBe(false);
          expect(caps.reasons).toContain('lowMemory');
          expect(caps.requestKinds).toEqual([]);
        }
        if (name === 'c') {
          expect(caps.requestKinds).toEqual(['segment']);
          expect(caps.methods).toEqual(['word']);
          expect(caps.reasons).toContain('noTier');
        }
      }
      expect(probes).toBe(2);
      // 推論の部品が動いているときは調べを流さず前の値を使う。
      fp.go('idle');
      await lp.capabilities('auto');
      expect(probes).toBe(2);
    }
    // 未導入は調べを流さない。
    const fp = new FakeProcess();
    let probes = 0;
    const lp = new LocalProvider({ process: fp, probe: async () => (probes++, { kind: 'failed' }), record: () => ({ state: 'missing' }), manifest: () => null });
    expect(await lp.capabilities('auto')).toMatchObject({ available: false, reasons: ['notInstalled'], place: { form: null, gpu: null } });
    expect(probes).toBe(0);
  });

  it('UT-W905 local-provider の写しとジョブの控えの分岐', async () => {
    const fp = new FakeProcess();
    const lp = new LocalProvider({ process: fp, probe: async () => ({ kind: 'failed' }), record: () => okRecord, manifest: () => manifestValue() });
    fp.go('idle');
    // 待ち行列が空のときの知らない ID。
    expect(await lp.status('none')).toEqual({ state: 'unknown' });
    expect(await lp.result('none')).toEqual({ ok: false, failure: 'unavailable' });
    await lp.cancel('none');
    // 1 件: 応答を返し、result を 2 回呼ぶ。
    const d = deferred<ClientResult<SegmentValue>>();
    fp.segment = () => d.promise;
    await lp.submit(segReq('w1', 2, 1));
    await tick(0);
    expect(await lp.status('w1')).toEqual({ state: 'running', done: 0, total: 1 });
    // 済んでいないジョブの result は控えを消さない。
    expect(await lp.result('w1')).toEqual({ ok: false, failure: 'unavailable' });
    d.resolve(segValue(1, 1));
    await tick(0);
    expect((await lp.result('w1')).ok).toBe(true);
    expect(await lp.result('w1')).toEqual({ ok: false, failure: 'unavailable' });
    // 取り消し済みのジョブ: 60 秒で控えが消える(result を受けなくても)。
    fp.segment = () => never();
    await lp.submit(segReq('w2', 2, 1));
    await lp.submit(segReq('w3', 2, 1));
    await tick(0);
    await lp.cancel('w2');
    await lp.cancel('w2');
    expect(fp.cancels).toEqual([1 + 1]);
    expect(await lp.status('w2')).toMatchObject({ state: 'cancelled' });
    await tick(59_999);
    expect(await lp.status('w2')).toMatchObject({ state: 'cancelled' });
    await tick(1);
    expect(await lp.status('w2')).toEqual({ state: 'unknown' });
    // 推論の部品が未完のジョブを持ったまま failed になる。
    await lp.submit(segReq('w4', 2, 1));
    const events: JobEvent[] = [];
    lp.onJob((e) => events.push(e));
    fp.go('failed', 'wslNetwork');
    await tick(0);
    for (const id of ['w3', 'w4']) expect(await lp.result(id), id).toEqual({ ok: false, failure: 'unavailable', reason: 'wslNetwork' });
    expect(events.map((e) => [e.jobId, e.state])).toEqual([['w3', 'failed'], ['w4', 'failed']]);
    // failed の理由が inferenceResponse なら、送った要求は badResponse。
    fp.go('idle');
    await lp.submit(segReq('w5', 2, 1));
    await tick(0);
    fp.go('failed', 'inferenceResponse');
    expect(await lp.result('w5')).toEqual({ ok: false, failure: 'badResponse', reason: 'inferenceResponse' });
    fp.go('idle');
    // 起動を待つ間に取り消したジョブは送らない。
    const ready = deferred<{ ok: true }>();
    fp.ensureReady = () => ready.promise;
    let sent = 0;
    fp.segment = () => (sent++, never());
    await lp.submit(segReq('w6', 2, 1));
    await tick(0);
    await lp.cancel('w6');
    ready.resolve({ ok: true });
    await tick(0);
    expect(sent).toBe(0);
    // 訳のジョブと、訳の時間切れ・ネットワークの失敗。
    fp.ensureReady = async () => ({ ok: true });
    fp.translate = async () => ok({ phrase: 'fire extinguisher' });
    await lp.submit({ requestId: 't1', kind: 'translate', tier: 2, payload: { text: '消火器' } });
    await tick(0);
    expect(await lp.result('t1')).toEqual({ ok: true, kind: 'translate', value: { phrase: 'fire extinguisher' } });
    fp.translate = async () => clientFail('timeout');
    await lp.submit({ requestId: 't2', kind: 'translate', tier: 2, payload: { text: '消火器' } });
    await tick(0);
    expect(await lp.result('t2')).toEqual({ ok: false, failure: 'unavailable', reason: 'translateFailed' });
    fp.segment = async () => clientFail('network');
    await lp.submit(segReq('w7', 2, 1));
    await tick(0);
    expect(await lp.result('w7')).toEqual({ ok: false, failure: 'unavailable', reason: 'inferenceDown' });
    // 休ませ: idle・quit は止め、tierChange・recordReload は実行の後に止める。
    const calls: string[] = [];
    fp.stop = async () => void calls.push('stop');
    fp.stopWhenIdle = async () => void calls.push('stopWhenIdle');
    for (const r of ['idle', 'quit', 'tierChange', 'recordReload'] as const) await lp.rest(r);
    expect(calls).toEqual(['stop', 'stop', 'stopWhenIdle', 'stopWhenIdle']);
  });

  it('調べの子は最後の JSON の行を読み、60 秒で打ち切る', async () => {
    const cmd = { command: 'python', args: ['-m', 'sv_inference'] };
    const seen: (readonly string[])[] = [];
    const line = JSON.stringify({ ...probeValue(), devices: probeValue().devices });
    expect(await runProbeCommand(cmd, {}, async (_c, args) => (seen.push(args), { code: 0, stdout: `log\n${line}\n` }))).toMatchObject({ kind: 'ok' });
    expect(seen[0]).toEqual(['-m', 'sv_inference', 'probe']);
    expect(await runProbeCommand(cmd, {}, async () => ({ code: 1, stdout: line }))).toEqual({ kind: 'failed' });
    expect(await runProbeCommand(cmd, {}, async () => ({ code: 0, stdout: 'no json' }))).toEqual({ kind: 'failed' });
    expect(await runProbeCommand(cmd, {}, async () => { throw new Error('spawn'); })).toEqual({ kind: 'failed' });
    const p = runProbeCommand(cmd, {}, () => never());
    await tick(59_999);
    let r: unknown;
    void p.then((x) => (r = x));
    await tick(0);
    expect(r).toBeUndefined();
    await tick(1);
    expect(r).toEqual({ kind: 'timeout' });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('UT-1936 推論の口の足しは readText の読み手と長辺とグループの数を確かめ、通り道ごとに順に送る', async () => {
    const rt = (reader: 'vlm' | 'ocr', width = 800, height = 400): JobRequest => ({
      requestId: `rt-${reader}-${width}`,
      kind: 'readText',
      tier: 2,
      payload: { reader, width, height, rgb: new Uint8Array(3), script: 'mixed', vertical: false },
    });
    const pd = (groups: number, faces = 6): JobRequest => ({
      requestId: `pd-${groups}`,
      kind: 'plateDetect',
      tier: 2,
      payload: { faceSize: 1008, faces: Array.from({ length: faces }, (_, i) => ({ face: i, rgb: new Uint8Array(3) })), groups: Array.from({ length: groups }, (_, i) => ({ id: `g${i}`, prompt: 'sign', samWord: 'sign' })), threshold: 0.5 },
    });
    // a〜c. checkRequest。
    const caps = fakeCapabilities({ readers: ['vlm'] });
    expect(checkRequest(caps, rt('ocr'))).toBe('reader');
    expect(checkRequest(caps, rt('vlm'))).toBeNull();
    expect(checkRequest({ ...caps, readers: undefined }, rt('vlm'))).toBe('reader');
    expect(checkRequest(caps, rt('vlm', 1600, 900))).toBeNull();
    expect(checkRequest(caps, rt('vlm', 900, 1601))).toBe('imageSize');
    expect(checkRequest(caps, pd(0))).toBe('groupCount');
    expect(checkRequest(caps, pd(1))).toBeNull();
    expect(checkRequest(caps, pd(8))).toBeNull();
    expect(checkRequest(caps, pd(9))).toBe('groupCount');
    expect(checkRequest(caps, pd(1, 7))).toBe('faceCount');
    expect(checkRequest(caps, { ...pd(1), payload: { ...(pd(1).payload as object), faceSize: 1009 } } as JobRequest)).toBe('faceSize');
    expect(checkRequest({ ...caps, requestKinds: ['segment'] }, pd(1))).toBe('requestKind');
    // laneOf。
    expect([laneOf(rt('vlm')), laneOf(pd(1)), laneOf(segReq('s')), laneOf({ requestId: 't', kind: 'translate', tier: 2, payload: { text: 'x' } }), laneOf(rt('ocr'))]).toEqual(['gpu', 'gpu', 'gpu', 'gpu', 'cpu']);

    // d. 本物の InferenceProcess の上で vlm 2 つと ocr 2 つを続けて投入し、偽の HTTP の相手で同時の数を数える。
    const { h, p } = onHarness();
    const order: string[] = [];
    const inflight = { gpu: 0, cpu: 0 };
    const max = { gpu: 0, cpu: 0 };
    const replies: { reader: string; id: number; resolve: (r: ClientResult<ReadTextResponse>) => void }[] = [];
    h.script.health = async () => ok(healthValue('idle'));
    h.script.readText = (_c, req) => {
      const lane = req.reader === 'vlm' ? 'gpu' : 'cpu';
      order.push(`${req.reader}:${req.requestId}`);
      inflight[lane]++;
      max[lane] = Math.max(max[lane], inflight[lane]);
      const d = deferred<ClientResult<ReadTextResponse>>();
      replies.push({ reader: req.reader, id: req.requestId, resolve: (r) => (inflight[lane]--, d.resolve(r)) });
      return d.promise;
    };
    const jobs = [{ ...rt('vlm'), requestId: 'v1' }, { ...rt('ocr'), requestId: 'o1' }, { ...rt('vlm'), requestId: 'v2' }, { ...rt('ocr'), requestId: 'o2' }] as JobRequest[];
    for (const j of jobs) await p.submit(j);
    await tick(0);
    await tick(1_000);
    // gpu と cpu の先頭が 1 つずつ同時に送られる。
    expect(order).toEqual(['vlm:1', 'ocr:2']);
    const answer = (i: number) => {
      const r = replies[i]!;
      r.resolve(ok(r.reader === 'vlm' ? { requestId: r.id, status: 'ok', model: { id: 'q', revision: 'r' }, vlm: { readable: true, lines: ['A'], items: {}, arrow: { kind: 'none' } } } : { requestId: r.id, status: 'ok', model: { id: 'o', revision: 'r' }, ocr: { lines: [] } }));
    };
    answer(1);
    await tick(0);
    expect(order).toEqual(['vlm:1', 'ocr:2', 'ocr:4']);
    answer(0);
    await tick(0);
    expect(order).toEqual(['vlm:1', 'ocr:2', 'ocr:4', 'vlm:3']);
    answer(2);
    answer(3);
    await tick(0);
    expect(max).toEqual({ gpu: 1, cpu: 1 });
    for (const id of ['v1', 'o1', 'v2', 'o2']) expect((await p.result(id)).ok, id).toBe(true);
    const v1 = await p.result('v1');
    expect(v1).toEqual({ ok: false, failure: 'unavailable' });

    // e. 文の指示と OCR の環境の有無で能力を問う。
    const ocrRecord = (models: Parameters<typeof recordValue>[0]): RecordRead => ({ state: 'ok', record: { ...recordValue(models), ocr: { version: '1.2.3', models: ['sam3.1'] } } as ReturnType<typeof recordValue> });
    const capsOf = async (read: RecordRead, ocr: { ok: boolean; version: string | null } | undefined, freeMiB = 7 * GB) => {
      const lp = new LocalProvider({ process: new FakeProcess(), probe: async () => ({ kind: 'ok', result: probeValue({ freeMiB }), ...(ocr === undefined ? {} : { ocr }) }), record: () => read, manifest: () => manifestValue() });
      return lp.capabilities('auto');
    };
    const full = await capsOf(ocrRecord(['sam', 'q2', 'q4', 'q8']), { ok: true, version: '3.1.0' });
    expect(full).toMatchObject({ requestKinds: ['segment', 'translate', 'plateDetect', 'readText'], readers: ['vlm', 'ocr'], lanes: { gpu: 1, cpu: 1 }, ocr: { installed: true, ok: true, version: '1.2.3' } });
    expect(full.limits.readTextLongSideMax).toBe(1600);
    expect(await capsOf(ocrRecord(['sam', 'q2', 'q4', 'q8']), { ok: false, version: null })).toMatchObject({ readers: ['vlm'], ocr: { installed: true, ok: false, version: '1.2.3' } });
    expect(await capsOf(okRecord, { ok: true, version: '3.1.0' })).toMatchObject({ readers: ['vlm'], ocr: { installed: false, ok: false, version: null } });
    // 文の指示を使える段が無い: plateDetect・readText・vlm を入れない(OCR は導入済みなら出す)。
    expect(await capsOf(ocrRecord(['sam']), { ok: true, version: '3.1.0' }, 5 * GB)).toMatchObject({ requestKinds: ['segment'], readers: ['ocr'] });
    // 使えない判定では読み手を出さない。
    expect(await capsOf(ocrRecord(['sam']), { ok: true, version: '3.1.0' }, 3 * GB)).toMatchObject({ available: false, requestKinds: [], readers: [] });
    // 導入の記録の ocr の読みと、調べの出力の ocr の読み。
    expect(installedOcr(recordValue())).toBeNull();
    expect(installedOcr({ ...recordValue(), ocr: null })).toBeNull();
    // 別の版の環境の OCR・記録に無いモデルは導入済みに数えない。
    expect(installedOcr({ ...recordValue(), ocr: { version: '1.0.0', models: ['sam3.1'] } })).toBeNull();
    expect(installedOcr({ ...recordValue(), ocr: { version: '1.2.3', models: ['pp-ocr'] } })).toBeNull();
    expect(installedOcr({ ...recordValue(), ocr: { version: '1.2.3', models: ['sam3.1'] } })).toEqual({ version: '1.2.3' });
    const line = JSON.stringify({ ...probeValue(), ocr: { ok: true, version: '3.1.0' } });
    expect(parseProbeOcr(`log\n${line}\n`)).toEqual({ ok: true, version: '3.1.0' });
    expect(parseProbeOcr(JSON.stringify({ ocr: { ok: false } }))).toEqual({ ok: false, version: null });
    for (const out of ['', 'no json', '{bad', JSON.stringify({ devices: [] }), JSON.stringify({ ocr: [] }), JSON.stringify({ ocr: { ok: 'yes' } }), JSON.stringify({ ocr: { ok: true, version: 3 } })]) {
      expect(parseProbeOcr(out), out).toBeNull();
    }
    const cmd = { command: 'python', args: ['-m', 'sv_inference'] };
    expect(await runProbeCommand(cmd, {}, async () => ({ code: 0, stdout: line }))).toMatchObject({ kind: 'ok', ocr: { ok: true, version: '3.1.0' } });
  });

  it('UT-1982 503 ocrStart は LocalProvider で unavailable の ocrStartFailed になる', async () => {
    const { h, p } = onHarness();
    h.script.health = async () => ok(healthValue('idle'));
    h.script.readText = async (_c, req) => (req.reader === 'ocr' ? clientFail('ocrStart') : ok({ requestId: req.requestId, status: 'timeout', model: { id: 'q', revision: 'r' } }));
    h.script.plateDetect = async (_c, req) =>
      ok<PlateDetectResponse>({
        requestId: req.requestId,
        tier: 2,
        precision: 'bf16',
        models: [{ id: 'qwen3-vl-4b', revision: 'r' }],
        faces: req.faces.map((f) => ({ face: f.face, status: f.face === 2 ? 'modelFailed' : 'ok', plates: [], boxesInvalid: 0, boxesOverLimit: 0 })),
      });
    const rgb = new Uint8Array(3);
    await p.submit({ requestId: 'ocr', kind: 'readText', tier: 2, payload: { reader: 'ocr', width: 1, height: 1, rgb, script: 'latin', vertical: false } });
    await p.submit({ requestId: 'vlm', kind: 'readText', tier: 2, payload: { reader: 'vlm', width: 1, height: 1, rgb, script: 'latin', vertical: false, items: [{ key: 'model', name: '型番' }], hint: 'h', direction: 'arrow' } });
    await p.submit({ requestId: 'pd', kind: 'plateDetect', tier: 2, payload: { faceSize: 1008, faces: [0, 1, 2].map((face) => ({ face, rgb })), groups: [{ id: 'g', prompt: 'p', samWord: 'sign' }], threshold: 0.5 } });
    await tick(0);
    await tick(1_000);
    await tick(0);
    expect(await p.result('ocr')).toEqual({ ok: false, failure: 'unavailable', reason: 'ocrStartFailed' });
    expect(await p.result('vlm')).toEqual({ ok: true, kind: 'readText', value: { status: 'timeout', model: { id: 'q', revision: 'r' } } });
    const pdr = await p.result('pd');
    expect(pdr.ok && pdr.kind === 'plateDetect' && pdr.value.faces.map((f) => f.status)).toEqual(['ok', 'ok', 'modelFailed']);
    expect(pdr.ok && pdr.kind === 'plateDetect' && pdr.value.models.map((m) => m.id)).toEqual(['sam3.1', 'qwen3-vl-4b']);
    // vlm の要求の見出しに items・hint・direction を運ぶ。
    expect(h.calls.find((c) => c.op === 'readText' && (c.arg as { reader: string }).reader === 'vlm')?.arg).toMatchObject({ items: [{ key: 'model', name: '型番' }], hint: 'h', direction: 'arrow' });
    // どれも推論の部品を failed にしない。
    expect(h.process.state()).toBe('idle');
    expect(p.state()).toEqual({ state: 'idle' });
  });

  it('プレートの読み取りの種類の HTTP の失敗の写しと、cpu の通り道の取り消し・異常', async () => {
    const fp = new FakeProcess();
    const lp = new LocalProvider({ process: fp, probe: async () => ({ kind: 'failed' }), record: () => okRecord, manifest: () => manifestValue() });
    fp.go('idle');
    const rgb = new Uint8Array(3);
    const ocrReq = (id: string): JobRequest => ({ requestId: id, kind: 'readText', tier: 2, payload: { reader: 'ocr', width: 1, height: 1, rgb, script: 'latin', vertical: false } });
    const pdReq = (id: string): JobRequest => ({ requestId: id, kind: 'plateDetect', tier: 2, payload: { faceSize: 1008, faces: [{ face: 0, rgb }, { face: 1, rgb }], groups: [{ id: 'g', prompt: 'p', samWord: 'sign' }], threshold: 0.5 } });
    // 時間切れ・モデルの失敗は読み手・面の失敗の成功。
    for (const kind of ['timeout', 'modelFailed'] as const) {
      fp.readText = async () => clientFail(kind);
      fp.plateDetect = async () => clientFail(kind);
      await lp.submit(ocrReq(`o-${kind}`));
      await lp.submit(pdReq(`p-${kind}`));
      await tick(0);
      expect(await lp.result(`o-${kind}`)).toEqual({ ok: true, kind: 'readText', value: { status: kind, model: null } });
      const r = await lp.result(`p-${kind}`);
      expect(r.ok && r.kind === 'plateDetect' && r.value.faces.map((f) => [f.face, f.status, f.plates.length])).toEqual([[0, kind, 0], [1, kind, 0]]);
    }
    fp.readText = async () => clientFail('gpuMemory');
    await lp.submit(ocrReq('o-gpu'));
    await tick(0);
    expect(await lp.result('o-gpu')).toEqual({ ok: false, failure: 'resource', reason: 'gpuMemory' });
    // 200 の readText は requestId を除いて値にする。
    fp.readText = async (b) => ok({ requestId: b.requestId, status: 'ok', model: { id: 'o', revision: 'r' }, ocr: { lines: [{ text: 'A', score: 0.9, poly: [[0, 0], [1, 0], [1, 1], [0, 1]], vertical: false }] } });
    await lp.submit(ocrReq('o-ok'));
    await tick(0);
    expect(await lp.result('o-ok')).toEqual({ ok: true, kind: 'readText', value: { status: 'ok', model: { id: 'o', revision: 'r' }, ocr: { lines: [{ text: 'A', score: 0.9, poly: [[0, 0], [1, 0], [1, 1], [0, 1]], vertical: false }] } } });
    // cpu の通り道の準備は ensureShared、gpu は ensureReady。
    const readies: string[] = [];
    fp.ensureReady = async () => (readies.push('gpu'), { ok: true });
    fp.ensureShared = async () => (readies.push('cpu'), { ok: true });
    fp.plateDetect = async (b) => ok({ requestId: b.requestId, tier: 2, precision: 'bf16', models: [], faces: [] });
    await lp.submit(ocrReq('o-r'));
    await lp.submit(pdReq('p-r'));
    await tick(0);
    expect(readies.sort()).toEqual(['cpu', 'gpu']);
    expect((await lp.status('p-r'))).toEqual({ state: 'done', done: 0, total: 2 });
    // 送った ocr の取り消しは POST /v1/cancel(HTTP の要求 ID)。
    const late = deferred<ClientResult<ReadTextResponse>>();
    fp.readText = () => late.promise;
    await lp.submit(ocrReq('o-c'));
    await tick(0);
    await lp.cancel('o-c');
    expect(fp.cancels.length).toBe(1);
    expect(await lp.status('o-c')).toMatchObject({ state: 'cancelled' });
    // 後から届いた応答で状態は変わらない(通り道はそこで空く)。
    late.resolve(clientFail('cancelled'));
    await tick(0);
    expect(await lp.status('o-c')).toMatchObject({ state: 'cancelled' });
    fp.readText = () => never();
    // 両方の通り道に送った要求を持ったまま fatal で failed になると、送った 2 つは badResponse、待ちは unavailable。
    fp.plateDetect = () => never();
    await lp.submit(pdReq('p-f'));
    await lp.submit(ocrReq('o-f'));
    await lp.submit(ocrReq('o-q'));
    await tick(0);
    fp.go('failed', 'inferenceResponse');
    expect(await lp.result('p-f')).toEqual({ ok: false, failure: 'badResponse', reason: 'inferenceResponse' });
    expect(await lp.result('o-f')).toEqual({ ok: false, failure: 'badResponse', reason: 'inferenceResponse' });
    expect(await lp.result('o-q')).toEqual({ ok: false, failure: 'unavailable', reason: 'inferenceResponse' });
  });
});
