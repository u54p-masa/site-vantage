// local-provider.ts(詳細設計 §15.17.4)。ジョブと HTTP の写しは本物の InferenceProcess に偽の spawn と偽の inference-client を渡して確かめ、
// 状態の写しは InferenceProcess の口(LocalProcess)を満たす偽で確かめる。能力は ai-judge.ts の判定と同じ値になることを見る。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { judge } from '../../../../src/main/ai/ai-judge.ts';
import { type IncomingMessage, type Server, type ServerResponse, createServer } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { readFrames } from '../../../../src/main/ai/frames.ts';
import { signRequest, signResponse } from '../../../../src/main/ai/hmac.ts';
import { type ClientResult, type SegmentValue, cancel, jobProgress, meshClose, meshOpen, meshPart, meshResult, readJobProgress } from '../../../../src/main/ai/inference-client.ts';
import type { InferenceState } from '../../../../src/main/ai/inference-process.ts';
import type { RecordRead } from '../../../../src/main/ai/inference-record.ts';
import { type LocalProcess, LocalProvider, mapState, meshKinds, runProbeCommand } from '../../../../src/main/ai/provider/local-provider.ts';
import { type InputOpenRequest, type JobEvent, type JobRequest, type JobResult, type ProviderState, InputError } from '../../../../src/main/ai/provider/inference-provider.ts';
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
  segment: LocalProcess['segment'] = () => never();
  translate: LocalProcess['translate'] = () => never();
  cancel: LocalProcess['cancel'] = (id) => void this.cancels.push(id);
  stop: LocalProcess['stop'] = async () => this.go('stopped');
  stopWhenIdle: LocalProcess['stopWhenIdle'] = async () => this.go('stopped');
  failure: LocalProcess['failure'] = () => (this.current === 'failed' ? this.reason : null);
  ensureStarted: LocalProcess['ensureStarted'] = async () => ({ ok: true });
  readonly holds: number[] = [0];
  hold: LocalProcess['hold'] = () => {
    this.holds[0]!++;
    return () => void this.holds[0]!--;
  };
  meshOpen: LocalProcess['meshOpen'] = async (b) => ({ ok: true, value: { requestId: b.requestId } });
  meshPart: LocalProcess['meshPart'] = async (_id, seq) => ({ ok: true, value: { received: seq } });
  meshClose: LocalProcess['meshClose'] = async () => ({ ok: true, value: { started: true } });
  jobProgress: LocalProcess['jobProgress'] = () => never();
  meshResult: LocalProcess['meshResult'] = async () => ({ ok: true, value: new Uint8Array(1) });
  readonly plainCancels: number[] = [];
  cancelPlain: LocalProcess['cancelPlain'] = (id) => void this.plainCancels.push(id);
  panoDepth: LocalProcess['panoDepth'] = () => never();
  meshCompare: LocalProcess['meshCompare'] = () => never();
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
        expect(caps.limits).toEqual({ faceSizeMax: 1008, facesPerJobMax: 6, wordMax: 64, sentenceMax: 500, meshBuild: null });
        expect(caps.languages).toEqual({ word: ['en'], sentence: ['*'], translateFrom: ['*'] });
        if (name === 'a') {
          expect(caps.available).toBe(true);
          expect(caps.requestKinds).toEqual(['segment', 'translate']);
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
});

// ---- メッシュ化(詳細設計 §17.3.3・§17.3.4)----

const meshHeader = { version: 1, points: { count: 10 }, panoramas: [{ index: 0 }] };
const openReq = (requestId = 'm1', totalBytes = 64): InputOpenRequest => ({ requestId, kind: 'meshBuild', header: meshHeader, totalBytes });
const SHA = 'a'.repeat(64);
const callsOf = (h: Harness, op: string) => h.calls.filter((c) => c.op === op).map((c) => c.arg);

/** 推論の部品の起動を進める(準備の行・待ち受けの確かめ・hello)。 */
async function boot(): Promise<void> {
  for (let i = 0; i < 5; i++) await tick(0);
}

describe('local-provider.ts のメッシュ化', () => {
  it('UT-2060 入力の操作は mesh-open・mesh-part・mesh-close を送り、結果を mesh-result で受け、同じ requestId には同じ jobId', async () => {
    const { h, p } = onHarness();
    // a. 開く・塊 2 つ・閉じる・結果の塊 2 つ。
    const opened = p.openInput(openReq());
    // b. 開きの途中で同じ requestId をもう一度開く。
    const again = p.openInput(openReq());
    await boot();
    expect(await opened).toEqual({ jobId: 'm1' });
    expect(await again).toEqual({ jobId: 'm1' });
    expect(callsOf(h, 'meshOpen')).toHaveLength(1);
    const open = callsOf(h, 'meshOpen')[0] as { requestId: number; kind: string; header: unknown; totalBytes: number };
    expect(open).toEqual({ requestId: open.requestId, kind: 'meshBuild', header: meshHeader, totalBytes: 64 });
    expect(Number.isSafeInteger(open.requestId) && open.requestId > 0).toBe(true);
    await p.sendInputPart('m1', 0, new Uint8Array(32));
    await p.sendInputPart('m1', 1, new Uint8Array(32));
    expect(callsOf(h, 'meshPart').map((a) => { const x = a as { requestId: number; seq: number }; return [x.requestId, x.seq]; })).toEqual([[open.requestId, 0], [open.requestId, 1]]);
    h.script.jobProgress = async () => ok({ state: 'done' as const, result: { parts: 2, totalBytes: 10, sha256: SHA } });
    await p.closeInput('m1', { parts: 2, totalBytes: 64, sha256: SHA });
    expect(callsOf(h, 'meshClose')).toEqual([{ requestId: open.requestId, parts: 2, totalBytes: 64, sha256: SHA }]);
    await tick(1_000);
    expect(await p.result('m1')).toEqual({ ok: true, kind: 'meshBuild', value: { parts: 2, totalBytes: 10, sha256: SHA } });
    expect(await p.resultPart('m1', 0)).toEqual(new Uint8Array([0]));
    expect(await p.status('m1')).toMatchObject({ state: 'done' });
    expect(await p.resultPart('m1', 1)).toEqual(new Uint8Array([1]));
    expect(callsOf(h, 'meshResult')).toEqual([{ requestId: open.requestId, seq: 0 }, { requestId: open.requestId, seq: 1 }]);
    // 控えは最後の塊を受けたら消す。
    expect(await p.status('m1')).toEqual({ state: 'unknown' });
    await expect(p.resultPart('m1', 0)).rejects.toMatchObject({ failure: 'cancelled' });
  });

  it('UT-2060 503 の memory・disk は resource と理由、塊の失敗はジョブを終わらせず、取り消しは POST /v1/cancel {requestId}', async () => {
    // d. 503 の本文 disk(開く)と memory(閉じる)。
    {
      const { h, p } = onHarness();
      h.script.meshOpen = async () => clientFail('disk');
      const r = p.openInput(openReq('d1'));
      const caught = r.catch((e: unknown) => e);
      await boot();
      expect(await caught).toBeInstanceOf(InputError);
      expect(await caught).toMatchObject({ failure: 'resource', reason: 'disk' });
      expect(await p.result('d1')).toEqual({ ok: false, failure: 'resource', reason: 'disk' });
    }
    {
      const { h, p } = onHarness();
      const r = p.openInput(openReq('d2'));
      await boot();
      await r;
      // 塊の時間切れは投げるが、ジョブは開いたまま(呼び手が同じ番号で送り直す)。
      h.script.meshPart = async () => clientFail('timeout');
      await expect(p.sendInputPart('d2', 0, new Uint8Array(4))).rejects.toMatchObject({ failure: 'unavailable', reason: 'timeout' });
      expect(await p.status('d2')).toMatchObject({ state: 'queued' });
      h.script.meshPart = undefined;
      await p.sendInputPart('d2', 0, new Uint8Array(4));
      h.script.meshClose = async () => clientFail('memory');
      await expect(p.closeInput('d2', { parts: 1, totalBytes: 4, sha256: SHA })).rejects.toMatchObject({ failure: 'resource', reason: 'memory' });
      expect(await p.result('d2')).toEqual({ ok: false, failure: 'resource', reason: 'memory' });
    }
    // e. 取り消し。
    {
      const { h, p } = onHarness();
      const r = p.openInput(openReq('e1'));
      await boot();
      await r;
      await p.closeInput('e1', { parts: 0, totalBytes: 0, sha256: SHA });
      const id = (callsOf(h, 'meshOpen')[0] as { requestId: number }).requestId;
      await p.cancel('e1');
      await tick(0);
      expect(callsOf(h, 'cancel')).toEqual([id]);
      expect(await p.status('e1')).toMatchObject({ state: 'cancelled' });
      // 取り消した後は照会しない。
      const polls = callsOf(h, 'jobProgress').length;
      await tick(5_000);
      expect(callsOf(h, 'jobProgress')).toHaveLength(polls);
      await expect(p.sendInputPart('e1', 0, new Uint8Array(1))).rejects.toMatchObject({ failure: 'cancelled' });
    }
  });

  it('UT-2061 mesh-close の後 1 秒ごとに job-progress を照会し、state を JobEvent と結果と失敗に写す', async () => {
    const { h, p, events } = onHarness();
    const answers = [
      ok({ state: 'queued' as const }),
      ok({ state: 'running' as const, stage: 'normals', ratio: 0.5, detail: 1 }),
      ok({ state: 'done' as const, result: { parts: 1, totalBytes: 8, sha256: SHA } }),
    ];
    h.script.jobProgress = async () => answers.shift() ?? ok({ state: 'running' as const });
    const r = p.openInput(openReq('g1'));
    await boot();
    await r;
    await p.closeInput('g1', { parts: 0, totalBytes: 0, sha256: SHA });
    await tick(999);
    expect(callsOf(h, 'jobProgress')).toHaveLength(0);
    await tick(1);
    expect(callsOf(h, 'jobProgress')).toHaveLength(1);
    await tick(1_000);
    expect(events.filter((e) => e.jobId === 'g1').at(-1)).toEqual({ jobId: 'g1', state: 'running', done: 0, total: 1, stage: 'normals', ratio: 0.5, detail: 1 });
    await tick(1_000);
    expect(events.filter((e) => e.jobId === 'g1').at(-1)).toEqual({ jobId: 'g1', state: 'done', done: 1, total: 1 });
    // done で照会を止める。
    await tick(5_000);
    expect(callsOf(h, 'jobProgress')).toHaveLength(3);
    expect(await p.result('g1')).toEqual({ ok: true, kind: 'meshBuild', value: { parts: 1, totalBytes: 8, sha256: SHA } });
    // failed(resource・disk)と cancelled。
    for (const [answer, expected] of [
      [ok({ state: 'failed' as const, failure: { kind: 'resource' as const, reason: 'disk' } }), { ok: false, failure: 'resource', reason: 'disk' }],
      [ok({ state: 'failed' as const, failure: { kind: 'timeout' as const } }), { ok: false, failure: 'unavailable', reason: 'timeout' }],
      [ok({ state: 'failed' as const, failure: { kind: 'modelFailed' as const } }), { ok: false, failure: 'unavailable', reason: 'buildFailed' }],
      [ok({ state: 'cancelled' as const }), { ok: false, failure: 'cancelled' }],
    ] as const) {
      const { h: h2, p: p2 } = onHarness();
      h2.script.jobProgress = async () => answer;
      const o = p2.openInput(openReq('g2'));
      await boot();
      await o;
      await p2.closeInput('g2', { parts: 0, totalBytes: 0, sha256: SHA });
      await tick(1_000);
      expect(await p2.result('g2')).toEqual(expected);
    }
  });

  it('UT-W1114 job-progress の state の分岐と、state を持たない答え', async () => {
    // a〜c は答えの読みで形の不正(fatal な response)。
    expect(readJobProgress({ state: 'paused' })).toBeNull();
    expect(readJobProgress({ state: 'done' })).toBeNull();
    expect(readJobProgress({ state: 'failed' })).toBeNull();
    expect(readJobProgress({ stage: 'poisson', ratio: 0.2 })).toEqual({ stage: 'poisson', ratio: 0.2 });
    {
      const { h, p } = onHarness();
      h.script.jobProgress = async () => clientFail('response');
      const o = p.openInput(openReq('w1'));
      await boot();
      await o;
      await p.closeInput('w1', { parts: 0, totalBytes: 0, sha256: SHA });
      await tick(1_000);
      expect(await p.result('w1')).toEqual({ ok: false, failure: 'badResponse', reason: 'inferenceResponse' });
      expect(h.process.state()).toBe('failed');
    }
    // d. state を持たない答えは JobEvent にして照会を続ける。e. stage・ratio・detail の無い running。
    const { h, p, events } = onHarness();
    const answers = [ok({ stage: 'poisson', ratio: 0.2 }), ok({ state: 'running' as const })];
    h.script.jobProgress = async () => answers.shift() ?? never();
    const o = p.openInput(openReq('w2'));
    await boot();
    await o;
    await p.closeInput('w2', { parts: 0, totalBytes: 0, sha256: SHA });
    await tick(1_000);
    expect(events.filter((e) => e.jobId === 'w2').at(-1)).toEqual({ jobId: 'w2', state: 'running', done: 0, total: 1, stage: 'poisson', ratio: 0.2 });
    await tick(1_000);
    expect(events.filter((e) => e.jobId === 'w2').at(-1)).toEqual({ jobId: 'w2', state: 'running', done: 0, total: 1 });
    expect(callsOf(h, 'jobProgress')).toHaveLength(2);
  });

  it('UT-W1116 通り道ごとの待ち行列(cpu の要求は段の載せ替えをせず、推論の部品の起動だけを待つ)', async () => {
    // a. 推論の部品が起動中に meshBuild の openInput。
    {
      const fp = new FakeProcess();
      fp.go('starting');
      const started = deferred<{ ok: true }>();
      const tiers: number[] = [];
      fp.ensureStarted = (tier) => (tiers.push(tier), started.promise);
      const opens: number[] = [];
      fp.meshOpen = async (b) => (opens.push(b.requestId), ok({ requestId: b.requestId }));
      const lp = new LocalProvider({ process: fp, probe: async () => ({ kind: 'failed' }), record: () => okRecord, manifest: () => manifestValue() });
      let done = false;
      void lp.openInput(openReq('a1')).then(() => (done = true));
      await tick(0);
      expect(opens).toHaveLength(0);
      expect(done).toBe(false);
      started.resolve({ ok: true });
      await tick(0);
      expect(opens).toHaveLength(1);
      expect(done).toBe(true);
      // b. 段の載せ替えが要る状態でも ensureReady(tier) を呼ばない。
      expect(tiers).toHaveLength(1);
    }
    // b・c. 段の載せ替えが要る状態(段 2 で待機中に段 3)。meshBuild は ensureReady を呼ばず、segment は今までどおり待つ。
    {
      const fp = new FakeProcess();
      fp.go('idle');
      const readies: number[] = [];
      fp.ensureReady = (tier) => (readies.push(tier), never());
      const lp = new LocalProvider({ process: fp, probe: async () => ({ kind: 'failed' }), record: () => okRecord, manifest: () => manifestValue() });
      await lp.openInput(openReq('b1'));
      expect(readies).toEqual([]);
      await lp.submit(segReq('c1', 3));
      await tick(0);
      expect(readies).toEqual([3]);
    }
    // d. gpu の要求の実行中に meshBuild を閉じる。e. meshBuild の実行中に panoDepth。
    {
      const fp = new FakeProcess();
      fp.go('idle');
      const sent: string[] = [];
      const segReply = deferred<ClientResult<SegmentValue>>();
      fp.segment = () => (sent.push('segment'), segReply.promise);
      fp.meshClose = async () => (sent.push('meshClose'), ok({ started: true as const }));
      fp.panoDepth = () => (sent.push('panoDepth'), never());
      const lp = new LocalProvider({ process: fp, probe: async () => ({ kind: 'failed' }), record: () => okRecord, manifest: () => manifestValue() });
      await lp.submit(segReq('d1'));
      await tick(0);
      await lp.openInput(openReq('d2'));
      await lp.closeInput('d2', { parts: 0, totalBytes: 0, sha256: SHA });
      expect(sent).toEqual(['segment', 'meshClose']);
      // gpu の通り道は送った要求の応答が返るまで占める(取り消しの後も)。
      await lp.cancel('d1');
      segReply.resolve(clientFail('cancelled'));
      await tick(0);
      await lp.submit({ requestId: 'e1', kind: 'panoDepth', tier: 2, payload: { rgb: new Uint8Array(2048 * 1024 * 3), width: 2048, height: 1024 } });
      await tick(0);
      expect(sent).toEqual(['segment', 'meshClose', 'panoDepth']);
      // cpu の仕事が続く間は無操作で休ませず、待機の停止を止める手を持つ。
      const stops: string[] = [];
      fp.stop = async () => void stops.push('stop');
      await lp.rest('idle');
      expect(stops).toEqual([]);
      expect(fp.holds[0]).toBe(1);
      await lp.cancel('d2');
      expect(fp.holds[0]).toBe(0);
      await lp.rest('idle');
      expect(stops).toEqual(['stop']);
    }
  });

  it('UT-2062 能力の requestKinds は調べの Open3D の版と判定で meshBuild・panoDepth・meshCompare を入れる', async () => {
    const open3d = '0.19.0';
    const gpuManifest = manifestValue({ open3d });
    const cpuManifest = manifestValue({ variant: 'cpu', models: [], tiers: [], llama: null, open3d });
    const cpuProbe = probeValue({ devices: [], cudaAvailable: false, driverCuda: null, torch: null, llama: { tag: null, ok: false }, models: {}, open3d, depthWeights: false, workFreeBytes: 9_000_000_000 });
    const cases = {
      a: { probe: probeValue({ open3d, depthWeights: true, workFreeBytes: 9_000_000_000 }), record: recordValue(), manifest: gpuManifest },
      b: { probe: probeValue({ open3d: '0.18.0', depthWeights: true }), record: recordValue(), manifest: gpuManifest },
      c: { probe: probeValue({ open3d: null, depthWeights: true }), record: recordValue(), manifest: gpuManifest },
      d: { probe: cpuProbe, record: recordValue([], { current: { version: '1.2.3', form: 'native', apiVersion: 1, variant: 'cpu' } }), manifest: cpuManifest },
    };
    const caps: Record<string, Awaited<ReturnType<LocalProvider['capabilities']>>> = {};
    for (const [name, c] of Object.entries(cases)) {
      const read: RecordRead = { state: 'ok', record: c.record };
      const lp = new LocalProvider({ process: new FakeProcess(), probe: async () => ({ kind: 'ok', result: c.probe }), record: () => read, manifest: () => c.manifest });
      caps[name] = await lp.capabilities('auto');
      if (name === 'd') expect(lp.state(), 'cpu の形は unavailable にしない').toEqual({ state: 'stopped' });
    }
    expect(caps['a']!.requestKinds).toEqual(['segment', 'translate', 'meshBuild', 'panoDepth', 'meshCompare']);
    expect(caps['b']!.requestKinds).toEqual(['segment', 'translate']);
    expect(caps['c']!.requestKinds).toEqual(['segment', 'translate']);
    expect(caps['d']!.requestKinds).toEqual(['meshBuild']);
    expect(caps['d']!.available).toBe(false);
    expect(caps['d']!.reasons).toEqual(['cpuOnly']);
    for (const n of ['a', 'd']) {
      expect(caps[n]!.limits.meshBuild, n).toEqual({ inputBytesMax: 4 * 1024 ** 3, pointsMax: 50_000_000, panoramasMax: 200, concurrentMax: 1 });
      expect(caps[n]!.limits.workFreeBytes, n).toBe(9_000_000_000);
    }
    for (const n of ['b', 'c']) expect(caps[n]!.limits.meshBuild, n).toBeNull();
    expect(caps['a']!.variant).toBe('gpu');
    expect(caps['d']!.variant).toBe('cpu');
    expect(caps['d']!.depthReason).toBe('noGpu');
    expect(caps['a']!.depthReason).toBeNull();
    expect(caps['a']!.lanes).toEqual({ gpu: 1, cpu: 1 });
    // panoDepth を入れない理由: 重みが無い・空き VRAM が閾値より少ない。
    const kinds = (probe: ReturnType<typeof probeValue>) => {
      const read: RecordRead = { state: 'ok', record: recordValue() };
      const j = judge({ record: read, manifest: gpuManifest, probe: { kind: 'ok', result: probe }, tier: 'auto' });
      return meshKinds({ record: read, manifest: gpuManifest, probe: { kind: 'ok', result: probe }, judge: j, variant: 'gpu' });
    };
    expect(kinds(probeValue({ open3d, depthWeights: false })).depthReason).toBe('noDepthModel');
    expect(kinds(probeValue({ open3d, depthWeights: true, freeMiB: 3.4 * GB })).depthReason).toBe('gpuMemory');
    expect(kinds(probeValue({ open3d, depthWeights: true, devices: [] })).depthReason).toBe('noGpu');
  });
});

describe('local-provider.ts のメッシュ化の HTTP(inference-client.ts の口)', () => {
  const KEY = Buffer.from('SV-SECRET-KEY-MARKER-0123456789!', 'latin1');
  interface Seen { readonly method: string; readonly url: string; readonly headers: IncomingMessage['headers']; readonly body: Buffer }

  async function server(answer: (seen: Seen, res: ServerResponse) => void): Promise<{ port: number; seen: Seen[]; sockets: Set<Socket>; close: () => Promise<void> }> {
    const seen: Seen[] = [];
    const sockets = new Set<Socket>();
    const srv: Server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const s = { method: req.method ?? '', url: req.url ?? '', headers: req.headers, body: Buffer.concat(chunks) };
        seen.push(s);
        answer(s, res);
      });
    });
    srv.on('connection', (s: Socket) => {
      sockets.add(s);
      s.on('close', () => sockets.delete(s));
    });
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
    return {
      port: (srv.address() as AddressInfo).port,
      seen,
      sockets,
      close: () => new Promise<void>((r) => {
        for (const s of sockets) s.destroy();
        srv.close(() => r());
      }),
    };
  }

  const send = (s: Seen, res: ServerResponse, status: number, body: Buffer | string, type = 'application/json'): void => {
    const b = typeof body === 'string' ? Buffer.from(body) : body;
    res.writeHead(status, { 'Content-Type': type, 'Content-Length': String(b.byteLength), 'X-SV-Signature': signResponse(KEY, { nonce: String(s.headers['x-sv-nonce']), status, body: b }) });
    res.end(b);
  };

  async function until(cond: () => boolean): Promise<void> {
    for (let i = 0; i < 2000 && !cond(); i++) await new Promise((r) => setImmediate(r));
    expect(cond()).toBe(true);
  }

  it('UT-2060 本文は mesh-open {requestId, kind, header, totalBytes}・mesh-part {requestId, seq}・mesh-close {requestId, parts, totalBytes, sha256} で HMAC が付き、結果は GET /v1/mesh-result/<requestId>/<seq>', async () => {
    vi.useRealTimers();
    const fake = await server((s, res) => {
      if (s.url === '/v1/mesh-open') send(s, res, 200, JSON.stringify({ requestId: 7 }));
      else if (s.url === '/v1/mesh-part') send(s, res, 200, JSON.stringify({ received: 0 }));
      else if (s.url === '/v1/mesh-close') send(s, res, 200, JSON.stringify({ started: true }));
      else if (s.url === '/v1/cancel') send(s, res, 200, JSON.stringify({ found: true }));
      else if (s.url === '/v1/job-progress') send(s, res, 503, JSON.stringify({ error: 'disk' }));
      else send(s, res, 200, Buffer.from([9, 8, 7]), 'application/octet-stream');
    });
    try {
      const c = { port: fake.port, key: KEY, offsetMs: 0 };
      expect(await meshOpen(c, { requestId: 7, kind: 'meshBuild', header: { a: 1 }, totalBytes: 10 })).toEqual({ ok: true, value: { requestId: 7 } });
      expect(await meshPart(c, 7, 0, new Uint8Array([1, 2, 3]))).toEqual({ ok: true, value: { received: 0 } });
      expect(await meshClose(c, { requestId: 7, parts: 1, totalBytes: 3, sha256: SHA })).toEqual({ ok: true, value: { started: true } });
      expect(await meshResult(c, 7, 2)).toEqual({ ok: true, value: new Uint8Array([9, 8, 7]) });
      expect(await cancel(c, 7)).toEqual({ ok: true, value: { found: true } });
      // d. 503 の本文 disk。
      expect(await jobProgress(c, 7)).toEqual({ ok: false, error: { kind: 'disk', fatal: false } });
      const [open, part, close, result, cancelReq] = fake.seen;
      expect([open!.method, open!.url]).toEqual(['POST', '/v1/mesh-open']);
      expect(JSON.parse(open!.body.toString())).toEqual({ requestId: 7, kind: 'meshBuild', header: { a: 1 }, totalBytes: 10 });
      const frames = readFrames(part!.body);
      expect(frames.ok && frames.header).toMatchObject({ requestId: 7, seq: 0 });
      expect(frames.ok && [...frames.blobs[0]!]).toEqual([1, 2, 3]);
      expect(JSON.parse(close!.body.toString())).toEqual({ requestId: 7, parts: 1, totalBytes: 3, sha256: SHA });
      expect([result!.method, result!.url]).toEqual(['GET', '/v1/mesh-result/7/2']);
      expect(JSON.parse(cancelReq!.body.toString())).toEqual({ requestId: 7 });
      for (const s of fake.seen) {
        const expected = signRequest(KEY, { method: s.method, path: s.url, host: `127.0.0.1:${fake.port}`, time: String(s.headers['x-sv-time']), nonce: String(s.headers['x-sv-nonce']), body: s.body.byteLength === 0 ? null : s.body });
        expect(s.headers['x-sv-signature'], s.url).toBe(expected);
      }
    } finally {
      await fake.close();
    }
  });

  it('UT-2060 mesh-open は 5 秒・mesh-part は 60 秒・mesh-close は 30 秒で timeout', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const fake = await server(() => undefined);
    try {
      const c = { port: fake.port, key: KEY, offsetMs: 0 };
      const ops: [string, number, () => Promise<ClientResult<unknown>>][] = [
        ['mesh-open', 5_000, () => meshOpen(c, { requestId: 1, kind: 'meshBuild', header: {}, totalBytes: 1 })],
        ['mesh-part', 60_000, () => meshPart(c, 1, 0, new Uint8Array(1))],
        ['mesh-close', 30_000, () => meshClose(c, { requestId: 1, parts: 1, totalBytes: 1, sha256: SHA })],
      ];
      for (const [name, limit, run] of ops) {
        let result: ClientResult<unknown> | undefined;
        void run().then((r) => (result = r));
        await until(() => fake.sockets.size === 1);
        await vi.advanceTimersByTimeAsync(limit - 1);
        expect(result, name).toBeUndefined();
        await vi.advanceTimersByTimeAsync(1);
        expect(result, name).toEqual({ ok: false, error: { kind: 'timeout', fatal: false } });
        await until(() => fake.sockets.size === 0);
      }
    } finally {
      await fake.close();
    }
  });
});
