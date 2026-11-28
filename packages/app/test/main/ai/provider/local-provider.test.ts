// local-provider.ts(詳細設計 §15.17.4)。ジョブと HTTP の写しは本物の InferenceProcess に偽の spawn と偽の inference-client を渡して確かめ、
// 状態の写しは InferenceProcess の口(LocalProcess)を満たす偽で確かめる。能力は ai-judge.ts の判定と同じ値になることを見る。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { judge } from '../../../../src/main/ai/ai-judge.ts';
import { type IncomingMessage, type Server, type ServerResponse, createServer } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { buildFrames, readFrames } from '../../../../src/main/ai/frames.ts';
import { signRequest, signResponse } from '../../../../src/main/ai/hmac.ts';
import { type BimExportClientValue, type ClientResult, type SegmentValue, bimExport, cancel, jobProgress, meshClose, meshOpen, meshPart, meshResult, readJobProgress } from '../../../../src/main/ai/inference-client.ts';
import type { InferenceState } from '../../../../src/main/ai/inference-process.ts';
import type { RecordRead } from '../../../../src/main/ai/inference-record.ts';
import type { PlateDetectResponse, ReadTextResponse } from '../../../../src/main/ai/inference-client.ts';
import { BIM_OBJECTS_TRIMESH, BIM_RESULT_MAX_BYTES, LOCAL_LIMITS, type LocalProcess, LocalProvider, MESH_LOD_TIMEOUT_MS, installedOcr, mapState, meshKinds, parseProbeOcr, runProbeCommand } from '../../../../src/main/ai/provider/local-provider.ts';
import { parseProbeOutput } from '../../../../src/main/ai/ai-judge.ts';
import {
  type BimFitHeader, type BimObjectsHeader, type ExportMember, type InputOpenRequest, type JobEvent, type JobRequest, type JobResult, type ProviderState, type RequestKind, InputError, checkInputOpen, checkRequest, laneOf,
} from '../../../../src/main/ai/provider/inference-provider.ts';
import { fakeCapabilities } from '../fake-provider.ts';

const laneOfKind = (kind: Exclude<RequestKind, 'readText'>) => laneOf({ kind });
import { useTmp } from '../../helpers.ts';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appendObjectsChunk, createObjectsInput } from '../../../../src/main/bim/bim-input.ts';
import { objectsHeader, parseObjectsResult } from '../../../../src/main/bim/bim-objects.ts';
import { makeGlb, makeMarks } from '../../bim/bim-object-bytes.ts';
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
  bimExport: LocalProcess['bimExport'] = () => never();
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
        expect(caps.limits).toEqual({ faceSizeMax: 1008, facesPerJobMax: 6, wordMax: 64, sentenceMax: 500, readTextLongSideMax: 1600, meshBuild: null, meshLod: null });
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
    // 表に無い要求 ID と待ちの行は stage が空(§17.3.4)。
    expect(readJobProgress({ stage: '', ratio: 0 })).toEqual({ stage: '', ratio: 0 });
    expect(readJobProgress({ state: 'queued', stage: '', ratio: 0 })).toEqual({ state: 'queued', stage: '', ratio: 0 });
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
      const lp = new LocalProvider({ process: new FakeProcess(), probe: async () => ({ kind: 'ok', result: c.probe }), record: () => read, manifest: () => c.manifest, cpuCount: () => 2 });
      caps[name] = await lp.capabilities('auto');
      if (name === 'd') expect(lp.state(), 'cpu の形は unavailable にしない').toEqual({ state: 'stopped' });
    }
    // 文の指示を使える段ではプレートの読み取りの種類も入る(詳細設計 §16.4.1)。
    expect(caps['a']!.requestKinds).toEqual(['segment', 'translate', 'plateDetect', 'readText', 'meshBuild', 'panoDepth', 'meshCompare']);
    expect(caps['b']!.requestKinds).toEqual(['segment', 'translate', 'plateDetect', 'readText']);
    expect(caps['c']!.requestKinds).toEqual(['segment', 'translate', 'plateDetect', 'readText']);
    expect(caps['d']!.requestKinds).toEqual(['meshBuild']);
    expect(caps['d']!.available).toBe(false);
    expect(caps['d']!.reasons).toEqual(['cpuOnly']);
    for (const n of ['a', 'd']) {
      expect(caps[n]!.limits.meshBuild, n).toEqual({ inputBytesMax: 4 * 1024 ** 3, pointsMax: 50_000_000, panoramasMax: 200, concurrentMax: 2 });
      expect(caps[n]!.limits.workFreeBytes, n).toBe(9_000_000_000);
    }
    for (const n of ['b', 'c']) expect(caps[n]!.limits.meshBuild, n).toBeNull();
    expect(caps['a']!.variant).toBe('gpu');
    expect(caps['d']!.variant).toBe('cpu');
    expect(caps['d']!.depthReason).toBe('noGpu');
    expect(caps['a']!.depthReason).toBeNull();
    expect(caps['a']!.lanes).toEqual({ gpu: 1, cpu: 2 });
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

  it('UT-2510 meshLod の本文は mesh-lod-open・mesh-lod-part・mesh-lod-close で HMAC が付き、結果は GET /v1/mesh-lod-result/<requestId>/<seq>', async () => {
    vi.useRealTimers();
    const fake = await server((s, res) => {
      if (s.url === '/v1/mesh-lod-open') send(s, res, 200, JSON.stringify({ requestId: 9 }));
      else if (s.url === '/v1/mesh-lod-part') send(s, res, 200, JSON.stringify({ received: 0 }));
      else if (s.url === '/v1/mesh-lod-close') send(s, res, 200, JSON.stringify({ started: true }));
      else send(s, res, 200, Buffer.from([1, 2]), 'application/octet-stream');
    });
    try {
      const c = { port: fake.port, key: KEY, offsetMs: 0 };
      expect(await meshOpen(c, { requestId: 9, kind: 'meshLod', header: { a: 1 }, totalBytes: 3 })).toEqual({ ok: true, value: { requestId: 9 } });
      expect(await meshPart(c, 9, 0, new Uint8Array([1, 2, 3]), {}, 'meshLod')).toEqual({ ok: true, value: { received: 0 } });
      expect(await meshClose(c, { requestId: 9, parts: 1, totalBytes: 3, sha256: SHA }, {}, 'meshLod')).toEqual({ ok: true, value: { started: true } });
      expect(await meshResult(c, 9, 0, {}, 'meshLod')).toEqual({ ok: true, value: new Uint8Array([1, 2]) });
      expect(fake.seen.map((s) => [s.method, s.url])).toEqual([['POST', '/v1/mesh-lod-open'], ['POST', '/v1/mesh-lod-part'], ['POST', '/v1/mesh-lod-close'], ['GET', '/v1/mesh-lod-result/9/0']]);
      expect(JSON.parse(fake.seen[0]!.body.toString())).toEqual({ requestId: 9, kind: 'meshLod', header: { a: 1 }, totalBytes: 3 });
      expect(JSON.parse(fake.seen[2]!.body.toString())).toEqual({ requestId: 9, parts: 1, totalBytes: 3, sha256: SHA });
      for (const s of fake.seen) {
        const expected = signRequest(KEY, { method: s.method, path: s.url, host: `127.0.0.1:${fake.port}`, time: String(s.headers['x-sv-time']), nonce: String(s.headers['x-sv-nonce']), body: s.body.byteLength === 0 ? null : s.body });
        expect(s.headers['x-sv-signature'], s.url).toBe(expected);
      }
    } finally {
      await fake.close();
    }
  });
  it('UT-2252 a bimFit の入力の操作は bim-open・bim-part(枠 {requestId, seq})・bim-close と GET /v1/bim-result/<requestId>/0 で HMAC が付く', async () => {
    vi.useRealTimers();
    const fake = await server((s, res) => {
      if (s.url === '/v1/bim-open') send(s, res, 200, JSON.stringify({ requestId: 5 }));
      else if (s.url === '/v1/bim-part') send(s, res, 200, JSON.stringify({ received: 0 }));
      else if (s.url === '/v1/bim-close') send(s, res, 200, JSON.stringify({ started: true }));
      else send(s, res, 200, Buffer.from([4, 5]), 'application/octet-stream');
    });
    try {
      const c = { port: fake.port, key: KEY, offsetMs: 0 };
      expect(await meshOpen(c, { requestId: 5, kind: 'bimFit', header: { a: 1 }, totalBytes: 3 })).toEqual({ ok: true, value: { requestId: 5 } });
      expect(await meshPart(c, 5, 0, new Uint8Array([1, 2, 3]), {}, 'bimFit')).toEqual({ ok: true, value: { received: 0 } });
      expect(await meshClose(c, { requestId: 5, parts: 1, totalBytes: 3, sha256: SHA }, {}, 'bimFit')).toEqual({ ok: true, value: { started: true } });
      expect(await meshResult(c, 5, 0, {}, 'bimFit')).toEqual({ ok: true, value: new Uint8Array([4, 5]) });
      expect(fake.seen.map((s) => [s.method, s.url])).toEqual([['POST', '/v1/bim-open'], ['POST', '/v1/bim-part'], ['POST', '/v1/bim-close'], ['GET', '/v1/bim-result/5/0']]);
      expect(JSON.parse(fake.seen[0]!.body.toString())).toEqual({ requestId: 5, kind: 'bimFit', header: { a: 1 }, totalBytes: 3 });
      const frames = readFrames(fake.seen[1]!.body);
      expect(frames.ok && frames.header).toMatchObject({ requestId: 5, seq: 0 });
      for (const s of fake.seen) {
        const expected = signRequest(KEY, { method: s.method, path: s.url, host: `127.0.0.1:${fake.port}`, time: String(s.headers['x-sv-time']), nonce: String(s.headers['x-sv-nonce']), body: s.body.byteLength === 0 ? null : s.body });
        expect(s.headers['x-sv-signature'], s.url).toBe(expected);
      }
    } finally {
      await fake.close();
    }
  });

  it('UT-2252 b bim-open は 5 秒・bim-part は 60 秒・bim-close は 30 秒・bim-result は 60 秒、c ifc-export・glb-export は 5 分で timeout', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const fake = await server(() => undefined);
    try {
      const c = { port: fake.port, key: KEY, offsetMs: 0 };
      const ops: [string, number, () => Promise<ClientResult<unknown>>][] = [
        ['bim-open', 5_000, () => meshOpen(c, { requestId: 1, kind: 'bimFit', header: {}, totalBytes: 1 })],
        ['bim-part', 60_000, () => meshPart(c, 1, 0, new Uint8Array(1), {}, 'bimFit')],
        ['bim-close', 30_000, () => meshClose(c, { requestId: 1, parts: 1, totalBytes: 1, sha256: SHA }, {}, 'bimFit')],
        ['bim-result', 60_000, () => meshResult(c, 1, 0, {}, 'bimFit')],
        ['ifc-export', 300_000, () => bimExport(c, { requestId: 1, kind: 'ifcExport', payload: {} })],
        ['glb-export', 300_000, () => bimExport(c, { requestId: 1, kind: 'glbExport', payload: {} })],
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
      expect(fake.seen.slice(4).map((s) => [s.method, s.url])).toEqual([['POST', '/v1/ifc-export'], ['POST', '/v1/glb-export']]);
    } finally {
      await fake.close();
    }
  });

  it('UT-2252 c 書き出しの枠の応答は見出しと塊からバイト列を返し、schemaInvalid は塊を持たない', async () => {
    vi.useRealTimers();
    const fake = await server((s, res) => {
      const body = JSON.parse(s.body.toString()) as { requestId: number };
      if (s.url === '/v1/glb-export') send(s, res, 200, Buffer.from(buildFrames({ requestId: body.requestId, count: 2 }, [new Uint8Array([7, 7, 7])])), 'application/x-sv-frames');
      else if (body.requestId === 3) send(s, res, 200, Buffer.from(buildFrames({ status: 'schemaInvalid', invalid: ['00000000-0000-4000-8000-000000000001'], counts: {} }, [])), 'application/x-sv-frames');
      else send(s, res, 200, Buffer.from(buildFrames({ requestId: body.requestId, status: 'ok', invalid: [], counts: { IfcWall: 1 } }, [new Uint8Array([1, 2])])), 'application/x-sv-frames');
    });
    try {
      const c = { port: fake.port, key: KEY, offsetMs: 0 };
      expect(await bimExport(c, { requestId: 2, kind: 'glbExport', payload: { members: [] } })).toEqual({ ok: true, value: { kind: 'glbExport', bytes: new Uint8Array([7, 7, 7]), count: 2 } });
      expect(await bimExport(c, { requestId: 4, kind: 'ifcExport', payload: {} })).toEqual({ ok: true, value: { kind: 'ifcExport', status: 'ok', bytes: new Uint8Array([1, 2]), invalid: [], counts: { IfcWall: 1 } } });
      expect(await bimExport(c, { requestId: 3, kind: 'ifcExport', payload: {} })).toEqual({ ok: true, value: { kind: 'ifcExport', status: 'schemaInvalid', bytes: null, invalid: ['00000000-0000-4000-8000-000000000001'], counts: {} } });
      expect(JSON.parse(fake.seen[0]!.body.toString())).toEqual({ requestId: 2, payload: { members: [] } });
    } finally {
      await fake.close();
    }
  });

  it('UT-2653 a bimObjects の入力の操作は /v1/bim-objects-open・-part・-close で、見出しは points {count: 3, format: 2}・塊の表は positions 36・colors 12・labels 4。b 結果は GET /v1/bim-objects-result/<requestId>/<seq> の枠から GLB と印の塊を取り出す', async () => {
    vi.useRealTimers();
    const glbs = [makeGlb(), makeGlb({ index: 32 })];
    const marks = [makeMarks([0]), makeMarks([1])];
    const entry = (g: number, m: number) => ({
      box: { center: [0, 0, 0], size: [1, 1, 1], yaw: 0 },
      touching: [],
      points: 600,
      meshing: { depth: 8, voxel: 0.02, simplified: false },
      evidence: { confidence: 0.5, repPoints: 500, labelRatio: null, filledRatio: 0, filled: [], membrane: null },
      nameCandidate: null,
      role: null,
      glb: g,
      marks: m,
    });
    const result = buildFrames({ status: 'ok', objects: [entry(0, 1), entry(2, 3)], stats: {}, libs: [] }, [glbs[0]!, marks[0]!, glbs[1]!, marks[1]!]);
    const fake = await server((s, res) => {
      if (s.url === '/v1/bim-objects-open') send(s, res, 200, JSON.stringify({ requestId: 7 }));
      else if (s.url === '/v1/bim-objects-part') send(s, res, 200, JSON.stringify({ received: 0 }));
      else if (s.url === '/v1/bim-objects-close') send(s, res, 200, JSON.stringify({ started: true }));
      else send(s, res, 200, Buffer.from(result), 'application/octet-stream');
    });
    const dir = mkdtempSync(join(tmpdir(), 'sv-bim-objects-'));
    try {
      await appendObjectsChunk(dir, 3, new Uint8Array(48));
      const header = objectsHeader({ mode: 'run', origin: [0, 0, 0], range: { center: [0, 0, 0], size: [2, 2, 2], yaw: 0 }, members: [], labels: [], conditions: {}, panoramas: [], points: 3 });
      const input = await createObjectsInput(dir, header, []);
      if (!input.ok) throw new Error('input');
      expect(input.value.header.points).toEqual({ count: 3, format: 2 });
      expect(input.value.header.blobs.map((b) => [b.name, b.length])).toEqual([['positions', 36], ['colors', 12], ['labels', 4]]);
      const c = { port: fake.port, key: KEY, offsetMs: 0 };
      expect((await meshOpen(c, { requestId: 7, kind: 'bimObjects', header: input.value.header, totalBytes: input.value.totalBytes }, {})).ok).toBe(true);
      expect((await meshPart(c, 7, 0, new Uint8Array(52), {}, 'bimObjects')).ok).toBe(true);
      expect((await meshClose(c, { requestId: 7, parts: 1, totalBytes: 52, sha256: SHA }, {}, 'bimObjects')).ok).toBe(true);
      const got = await meshResult(c, 7, 0, {}, 'bimObjects');
      expect(fake.seen.map((s) => [s.method, s.url])).toEqual([['POST', '/v1/bim-objects-open'], ['POST', '/v1/bim-objects-part'], ['POST', '/v1/bim-objects-close'], ['GET', '/v1/bim-objects-result/7/0']]);
      expect(JSON.parse(fake.seen[0]!.body.toString())).toMatchObject({ requestId: 7, kind: 'bimObjects', header: { points: { count: 3, format: 2 } }, totalBytes: 52 });
      if (!got.ok) throw new Error('result');
      let n = 0;
      const read = parseObjectsResult(got.value, { mode: 'run', origin: [0, 0, 0], members: new Set(), labels: [], targets: [], uuid: () => `00000000-0000-4000-8000-00000000000${++n}` });
      if (!read.ok || read.value.status !== 'ok') throw new Error('parse');
      const v = read.value;
      v.objects.forEach((o, i) => {
        expect(v.files.get(o.mesh.file)).toEqual(glbs[i]);
        expect(v.files.get(o.marks.file)).toEqual(marks[i]);
      });
    } finally {
      await fake.close();
    }
  });
});

describe('local-provider.ts のタイル化メッシュの meshLod(詳細設計 §19.3.3・§19.7.4)', () => {
  const open3d = '0.19.0';
  const LOD = { inputBytesMax: 4 * 1024 ** 3, facesMax: 20_000_000 };
  const lodHeader = { version: 1 as const, box: { center: [0, 0, 0] as const, half: [5, 5, 1.5] as const }, lod: { ratios: [0.25, 0.0625] }, threads: 2, blobs: [{ name: 'vertices', offset: 0, length: 36 }, { name: 'colors', offset: 36, length: 12 }, { name: 'faces', offset: 48, length: 12 }] };
  const lodReq = (requestId: string): InputOpenRequest => ({ requestId, kind: 'meshLod', header: lodHeader, totalBytes: 60 });

  async function capsOf(probe: ReturnType<typeof probeValue>, cpuCount = 8) {
    const read: RecordRead = { state: 'ok', record: recordValue() };
    const lp = new LocalProvider({ process: new FakeProcess(), probe: async () => ({ kind: 'ok', result: probe }), record: () => read, manifest: () => manifestValue({ open3d }), cpuCount: () => cpuCount });
    return lp.capabilities('auto');
  }

  it('UT-2509 meshLod は cpu の通り道の種類で、能力が満たすときだけ requestKinds と ProviderLimits.meshLod に入る', async () => {
    // a.
    expect(laneOfKind('meshLod')).toBe('cpu');
    // b. 判定のメッシュ化を満たし meshLod を受ける版。
    const b = await capsOf(probeValue({ open3d, depthWeights: true, meshLod: LOD }));
    expect(b.requestKinds).toContain('meshLod');
    expect(b.limits.meshLod).toEqual(LOD);
    // 受ける版は cpu の同時の数を論理コアの数にする。
    expect(b.limits.meshBuild?.concurrentMax).toBe(8);
    expect(b.lanes).toEqual({ gpu: 1, cpu: 8 });
    // c. meshLod を受けない版(調べが meshLod を返さない)。d. 答えの meshLod が null。
    for (const probe of [probeValue({ open3d, depthWeights: true }), probeValue({ open3d, depthWeights: true, meshLod: null })]) {
      const c = await capsOf(probe);
      expect(c.requestKinds).not.toContain('meshLod');
      expect(c.limits.meshLod).toBeNull();
      // cpu の同時の数は meshLod の有無に依らず論理コアの数(§19.7.4)。
      expect(c.limits.meshBuild?.concurrentMax).toBe(8);
    }
    // 調べの答えの上限が §19.9 の値より大きければ §19.9 の値で抑える。
    const big = await capsOf(probeValue({ open3d, depthWeights: true, meshLod: { inputBytesMax: 8 * 1024 ** 3, facesMax: 40_000_000 } }));
    expect(big.limits.meshLod).toEqual(LOD);
    // 判定のメッシュ化を満たさない(Open3D の版が違う)なら meshLod も入れない。
    const e = await capsOf(probeValue({ open3d: '0.18.0', meshLod: LOD }));
    expect(e.requestKinds).not.toContain('meshLod');
    expect(e.limits.meshLod).toBeNull();
    // 調べの答えの meshLod の形(正の安全な整数の上限)。
    expect(parseProbeOutput(JSON.stringify({ ...probeValue(), meshLod: { inputBytesMax: 0, facesMax: 1 } }))).toBeNull();
    expect(parseProbeOutput(JSON.stringify({ ...probeValue(), meshLod: LOD }))?.meshLod).toEqual(LOD);
  });

  it('UT-2510 meshLod は mesh-lod-open・part・close で送り、close の後 10 分で timeout', async () => {
    // a. 9 分 59 秒で結果。
    {
      const { h, p } = onHarness();
      const opened = p.openInput(lodReq('l1'));
      await boot();
      expect(await opened).toEqual({ jobId: 'l1' });
      const open = callsOf(h, 'meshOpen')[0] as { requestId: number; kind: string };
      expect(open).toEqual({ requestId: open.requestId, kind: 'meshLod', header: lodHeader, totalBytes: 60 });
      expect(Number.isSafeInteger(open.requestId) && open.requestId > 0).toBe(true);
      await p.sendInputPart('l1', 0, new Uint8Array(60));
      expect(callsOf(h, 'meshPart')).toEqual([{ requestId: open.requestId, seq: 0, bytes: new Uint8Array(60), kind: 'meshLod' }]);
      let done = false;
      h.script.jobProgress = async () => (done ? ok({ state: 'done' as const, result: { parts: 1, totalBytes: 8, sha256: SHA } }) : ok({ state: 'running' as const, stage: 'lod' }));
      await p.closeInput('l1', { parts: 1, totalBytes: 60, sha256: SHA });
      expect(callsOf(h, 'meshClose')).toEqual([{ requestId: open.requestId, parts: 1, totalBytes: 60, sha256: SHA, kind: 'meshLod' }]);
      await tick(599_000 - 1_000);
      done = true;
      await tick(1_000);
      expect(await p.result('l1')).toEqual({ ok: true, kind: 'meshLod', value: { parts: 1, totalBytes: 8, sha256: SHA } });
      expect(await p.resultPart('l1', 0)).toEqual(new Uint8Array([0]));
      expect(callsOf(h, 'meshResult')).toEqual([{ requestId: open.requestId, seq: 0, kind: 'meshLod' }]);
      expect(callsOf(h, 'cancel')).toEqual([]);
    }
    // b. 10 分経っても done が来ない。
    {
      const { h, p } = onHarness();
      const opened = p.openInput(lodReq('l2'));
      await boot();
      await opened;
      h.script.jobProgress = async () => ok({ state: 'running' as const });
      await p.closeInput('l2', { parts: 0, totalBytes: 0, sha256: SHA });
      const id = (callsOf(h, 'meshOpen')[0] as { requestId: number }).requestId;
      await tick(MESH_LOD_TIMEOUT_MS - 1);
      expect(await p.status('l2')).toMatchObject({ state: 'running' });
      await tick(1);
      expect(await p.result('l2')).toEqual({ ok: false, failure: 'unavailable', reason: 'timeout' });
      await tick(0);
      expect(callsOf(h, 'cancel')).toEqual([id]);
    }
    // c. submit で meshLod を送る(型の外から)は checkRequest で requestKind。
    expect(checkRequest({ requestKinds: ['meshLod'], methods: [], limits: { ...LOCAL_LIMITS, meshLod: LOD } }, { kind: 'meshLod' })).toBe('requestKind');
    // openInput の確かめ: 面の数・入力の大きさの上限。
    const caps = { requestKinds: ['meshLod'] as const, limits: { ...LOCAL_LIMITS, meshLod: { inputBytesMax: 60, facesMax: 1 } } };
    expect(checkInputOpen(caps, lodReq('x'))).toBeNull();
    expect(checkInputOpen({ ...caps, limits: { ...caps.limits, meshLod: { inputBytesMax: 59, facesMax: 1 } } }, lodReq('x'))).toBe('meshInput');
    expect(checkInputOpen({ ...caps, limits: { ...caps.limits, meshLod: { inputBytesMax: 60, facesMax: 0 } } }, lodReq('x'))).toBe('meshInput');
    expect(checkInputOpen({ ...caps, limits: { ...caps.limits, meshLod: null } }, lodReq('x'))).toBe('requestKind');
    expect(checkInputOpen({ ...caps, requestKinds: [] }, lodReq('x'))).toBe('requestKind');
  });

  it('UT-2511 LocalProvider の cpu の待ち行列は meshBuild と meshLod を合わせて concurrentMax まで同時に送る', async () => {
    const fp = new FakeProcess();
    fp.go('idle');
    const read: RecordRead = { state: 'ok', record: recordValue() };
    const lp = new LocalProvider({ process: fp, probe: async () => ({ kind: 'ok', result: probeValue({ open3d, depthWeights: true, meshLod: LOD }) }), record: () => read, manifest: () => manifestValue({ open3d }), cpuCount: () => 3 });
    // 止まっている間に能力を問い合わせて concurrentMax 3 にしてから動かす。
    fp.go('stopped');
    expect((await lp.capabilities('auto')).limits.meshBuild?.concurrentMax).toBe(3);
    fp.go('idle');
    const closes: { id: number; kind: string | undefined }[] = [];
    const parts: { id: number; seq: number }[] = [];
    fp.meshClose = async (b, kind) => (closes.push({ id: b.requestId, kind }), ok({ started: true as const }));
    fp.meshPart = async (id, seq) => (parts.push({ id, seq }), ok({ received: seq }));
    const ids = new Map<string, number>();
    fp.meshOpen = async (b) => ok({ requestId: b.requestId });
    let doneId = -1;
    fp.jobProgress = async (id) => (id === doneId ? ok({ state: 'done' as const, result: { parts: 1, totalBytes: 1, sha256: SHA } }) : never());
    const sent: string[] = [];
    fp.panoDepth = () => (sent.push('panoDepth'), never());
    // a. meshBuild 3 つと meshLod 1 つを続けて閉じる。
    const names = ['b1', 'b2', 'b3', 'l4'];
    const closing: Promise<void>[] = [];
    for (const n of names) {
      await lp.openInput(n.startsWith('l') ? lodReq(n) : openReq(n));
      await lp.sendInputPart(n, 0, new Uint8Array(4));
      closing.push(lp.closeInput(n, { parts: 1, totalBytes: 4, sha256: SHA }));
      await tick(0);
    }
    await tick(0);
    expect(closes).toHaveLength(3);
    expect(await lp.status('l4')).toMatchObject({ state: 'queued' });
    // 別の要求 ID の入力が混ざらない(塊はそれぞれのジョブの番号で 1 つずつ)。
    expect(new Set(parts.map((x) => x.id)).size).toBe(4);
    // b. その間の panoDepth は gpu の通り道で送る。
    await lp.submit({ requestId: 'g1', kind: 'panoDepth', tier: 2, payload: { rgb: new Uint8Array(2048 * 1024 * 3), width: 2048, height: 1024 } });
    await tick(0);
    expect(sent).toEqual(['panoDepth']);
    // c. 1 つが済むと 4 つ目を送る。
    doneId = closes[0]!.id;
    for (const [k, v] of [...lp['jobs'].entries()]) ids.set(k, v.httpId);
    await tick(1_000);
    await tick(0);
    expect(closes).toHaveLength(4);
    expect(closes[3]).toEqual({ id: ids.get('l4'), kind: 'meshLod' });
    await Promise.all(closing);
  });
});

// ---- 部材の当てはめ(詳細設計 §18.3.3・§18.3.4)----

const bimHeader: BimFitHeader = {
  version: 1,
  origin: [100, 200, 3],
  range: { center: [0, 0, 0], size: [4, 4, 3], yaw: 0 },
  labelKinds: ['wall', 'floor', 'ceiling', 'column', 'pipe', 'door', 'window'],
  conditions: { seed: 0 },
  panoramas: [],
  threads: 4,
  points: { count: 10, format: 1 },
  blobs: [{ name: 'positions', offset: 0, length: 120 }, { name: 'kinds', offset: 120, length: 12 }],
};
const bimOpen = (requestId = 'b1'): InputOpenRequest => ({ requestId, kind: 'bimFit', header: bimHeader, totalBytes: 132 });
const exportMember: ExportMember = { id: '00000000-0000-4000-8000-000000000001', kind: 'wall', params: {}, state: 'approved', confidence: 0.9, defaultThickness: false, external: { plateRecordId: null, equipmentKey: null, poiId: null } };
const ifcReq = (requestId = 'x1'): JobRequest => ({ requestId, kind: 'ifcExport', payload: { members: [exportMember], objects: [], storeys: [], siteName: 's', guids: {}, names: {} } });
const glbReq = (requestId = 'g1'): JobRequest => ({ requestId, kind: 'glbExport', payload: { members: [exportMember], objects: [], names: {}, colors: {} } });

describe('local-provider.ts の部材の当てはめ', () => {
  it('UT-2253 a・b bim-close の後に 1 秒ごとに照会し、stage が空の答えを失敗にせず、done の後は照会しない', async () => {
    const { h, p, events } = onHarness();
    const answers = [
      ok({ state: 'queued' as const, stage: '', ratio: 0 }),
      ok({ state: 'running' as const, stage: 'segment', ratio: 0.1 }),
      ok({ stage: '', ratio: 0 }),
      ok({ state: 'running' as const, stage: 'fit', ratio: 0.4 }),
      ok({ state: 'done' as const, stage: 'evidence', ratio: 1, result: { parts: 1, totalBytes: 8, sha256: SHA } }),
    ];
    h.script.jobProgress = async () => answers.shift() ?? never();
    const o = p.openInput(bimOpen());
    await boot();
    await o;
    await p.sendInputPart('b1', 0, new Uint8Array(132));
    await tick(3_000);
    expect(callsOf(h, 'jobProgress')).toHaveLength(0);
    await p.closeInput('b1', { parts: 1, totalBytes: 132, sha256: SHA });
    for (let i = 0; i < 5; i++) await tick(1_000);
    const mine = events.filter((e) => e.jobId === 'b1');
    expect(mine.filter((e) => e.state === 'running').map((e) => [e.stage, e.ratio])).toEqual([['segment', 0.1], ['', 0], ['fit', 0.4]]);
    expect(mine.at(-1)).toMatchObject({ state: 'done' });
    await tick(5_000);
    expect(callsOf(h, 'jobProgress')).toHaveLength(5);
    expect(await p.result('b1')).toEqual({ ok: true, kind: 'bimFit', value: { parts: 1, totalBytes: 8, sha256: SHA } });
    // 道は bim の口で、本文の requestId は LocalProvider の httpId。
    const id = (callsOf(h, 'meshOpen')[0] as { requestId: number; kind: string }).requestId;
    expect((callsOf(h, 'meshOpen')[0] as { kind: string }).kind).toBe('bimFit');
    expect(callsOf(h, 'meshPart')).toEqual([{ requestId: id, seq: 0, bytes: new Uint8Array(132), kind: 'bimFit' }]);
    expect(callsOf(h, 'meshClose')).toEqual([{ requestId: id, parts: 1, totalBytes: 132, sha256: SHA, kind: 'bimFit' }]);
    expect(new Set(callsOf(h, 'jobProgress'))).toEqual(new Set([id]));
    expect(await p.resultPart('b1', 0)).toEqual(new Uint8Array([0]));
    expect(callsOf(h, 'meshResult')).toEqual([{ requestId: id, seq: 0, kind: 'bimFit' }]);
  });

  it('UT-2253 c 書き出しの応答を待つ間は 1 秒ごとに照会して running・stage export にする。d 取り消しの本文の requestId は httpId', async () => {
    const { h, p, events } = onHarness();
    const reply = deferred<ClientResult<BimExportClientValue>>();
    h.script.bimExport = () => reply.promise;
    h.script.jobProgress = async () => ok({ state: 'running' as const, stage: 'export', ratio: 0.5 });
    await p.submit(glbReq());
    await boot();
    await tick(3_500);
    const id = (callsOf(h, 'bimExport')[0] as { requestId: number; kind: string }).requestId;
    expect((callsOf(h, 'bimExport')[0] as { kind: string }).kind).toBe('glbExport');
    expect(callsOf(h, 'jobProgress')).toEqual([id, id, id]);
    expect(events.filter((e) => e.jobId === 'g1' && e.state === 'running' && e.stage !== undefined).map((e) => [e.stage, e.ratio])).toEqual([['export', 0.5], ['export', 0.5], ['export', 0.5]]);
    reply.resolve(ok({ kind: 'glbExport', bytes: new Uint8Array([1, 2]), count: 1 }));
    await tick(0);
    expect(await p.result('g1')).toEqual({ ok: true, kind: 'glbExport', value: { bytes: new Uint8Array([1, 2]), count: 1 } });
    await tick(3_000);
    expect(callsOf(h, 'jobProgress')).toHaveLength(3);
    // d. 当てはめの途中の取り消し。
    h.script.jobProgress = async () => ok({ state: 'running' as const, stage: 'segment', ratio: 0.2 });
    const o = p.openInput(bimOpen('b2'));
    await tick(0);
    await o;
    await p.closeInput('b2', { parts: 0, totalBytes: 0, sha256: SHA });
    await tick(1_000);
    const fitId = (callsOf(h, 'meshOpen').at(-1) as { requestId: number }).requestId;
    await p.cancel('b2');
    await tick(0);
    expect(callsOf(h, 'cancel')).toEqual([fitId]);
    expect(callsOf(h, 'jobProgress').slice(3)).toEqual([fitId]);
  });

  it('UT-2253 e gpu の要求の応答を止めている間も bimFit は送られる', async () => {
    const fp = new FakeProcess();
    fp.go('idle');
    const sent: string[] = [];
    fp.segment = () => (sent.push('segment'), never());
    fp.meshOpen = async (b) => (sent.push('meshOpen'), ok({ requestId: b.requestId }));
    fp.meshClose = async () => (sent.push('meshClose'), ok({ started: true as const }));
    const lp = new LocalProvider({ process: fp, probe: async () => ({ kind: 'failed' }), record: () => okRecord, manifest: () => manifestValue() });
    await lp.submit(segReq('s1'));
    await tick(0);
    await lp.openInput(bimOpen('b3'));
    await lp.closeInput('b3', { parts: 0, totalBytes: 0, sha256: SHA });
    expect(sent).toEqual(['segment', 'meshOpen', 'meshClose']);
  });

  it('UT-2254 a・b 子のメモリ・空きの不足は resource の理由。c tooFewPoints は結果の見出しのまま。d schemaInvalid と invalid をそのまま返す', async () => {
    for (const reason of ['memory', 'disk'] as const) {
      const { h, p } = onHarness();
      h.script.jobProgress = async () => ok({ state: 'failed' as const, failure: { kind: 'resource' as const, reason } });
      const o = p.openInput(bimOpen('f1'));
      await boot();
      await o;
      await p.closeInput('f1', { parts: 0, totalBytes: 0, sha256: SHA });
      await tick(1_000);
      expect(await p.result('f1')).toEqual({ ok: false, failure: 'resource', reason });
    }
    {
      const { h, p } = onHarness();
      const frame = buildFrames({ status: 'tooFewPoints', members: [], stats: {}, libs: {} }, []);
      h.script.jobProgress = async () => ok({ state: 'done' as const, result: { parts: 1, totalBytes: frame.byteLength, sha256: SHA } });
      h.script.meshResult = async () => ok(frame);
      const o = p.openInput(bimOpen('c1'));
      await boot();
      await o;
      await p.closeInput('c1', { parts: 0, totalBytes: 0, sha256: SHA });
      await tick(1_000);
      const r = await p.result('c1');
      expect(r.ok).toBe(true);
      const got = readFrames(await p.resultPart('c1', 0));
      expect(got.ok && got.header['status']).toBe('tooFewPoints');
    }
    {
      // 64 MiB を超える結果は受けない。
      const { h, p } = onHarness();
      h.script.jobProgress = async () => ok({ state: 'done' as const, result: { parts: 3, totalBytes: BIM_RESULT_MAX_BYTES + 1, sha256: SHA } });
      const o = p.openInput(bimOpen('c2'));
      await boot();
      await o;
      await p.closeInput('c2', { parts: 0, totalBytes: 0, sha256: SHA });
      await tick(1_000);
      expect(await p.result('c2')).toEqual({ ok: false, failure: 'badResponse', reason: 'inferenceResponse' });
    }
    {
      const { h, p } = onHarness();
      const invalid = ['00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002'];
      h.script.bimExport = async () => ok({ kind: 'ifcExport', status: 'schemaInvalid', bytes: null, invalid, counts: { IfcWall: 2 } });
      await p.submit(ifcReq());
      await boot();
      expect(await p.result('x1')).toEqual({ ok: true, kind: 'ifcExport', value: { status: 'schemaInvalid', bytes: null, invalid, counts: { IfcWall: 2 } } });
    }
    {
      // 書き出しの応答の上限超えは tooLarge(推論の部品を異常にしない)。
      const { h, p } = onHarness();
      h.script.bimExport = async () => clientFail('tooLarge');
      await p.submit(ifcReq('x2'));
      await boot();
      expect(await p.result('x2')).toEqual({ ok: false, failure: 'badResponse', reason: 'tooLarge' });
      expect(h.process.state()).not.toBe('failed');
    }
  });

  it('UT-2255 3 つの種類は ensureReady(tier) を呼ばず ensureStarted で起動だけを待ち、仕事の間は hold で止める', async () => {
    // a・b. gpu の段を載せた状態と読み込み中。
    for (const state of ['idle', 'loading'] as const) {
      const fp = new FakeProcess();
      fp.go(state);
      const readies: number[] = [];
      const starts: number[] = [];
      fp.ensureReady = (tier) => (readies.push(tier), never());
      fp.ensureShared = (tier) => (readies.push(tier), never());
      fp.ensureStarted = async (tier) => (starts.push(tier), { ok: true });
      const exportReply = deferred<ClientResult<BimExportClientValue>>();
      fp.bimExport = () => exportReply.promise;
      fp.jobProgress = () => never();
      const lp = new LocalProvider({ process: fp, probe: async () => ({ kind: 'failed' }), record: () => okRecord, manifest: () => manifestValue() });
      await lp.openInput(bimOpen('f'));
      await lp.submit(ifcReq('i'));
      await tick(0);
      expect(readies, state).toEqual([]);
      expect(starts.length, state).toBe(2);
      expect(fp.holds[0], state).toBe(2);
      exportReply.resolve(ok({ kind: 'ifcExport', status: 'ok', bytes: new Uint8Array(1), invalid: [], counts: {} }));
      await tick(0);
      expect(fp.holds[0], state).toBe(1);
      await lp.cancel('f');
      expect(fp.holds[0], state).toBe(0);
      // glbExport も同じ。
      fp.bimExport = async () => ok({ kind: 'glbExport', bytes: new Uint8Array(1), count: 1 });
      await lp.submit(glbReq('g'));
      await tick(0);
      expect(readies, state).toEqual([]);
      expect(starts.length, state).toBe(3);
      expect(fp.holds[0], state).toBe(0);
    }
    // c. 止まっている推論の部品は ensureStarted で起動を始め、済んでから送る。
    {
      const fp = new FakeProcess();
      const started = deferred<{ ok: true }>();
      fp.ensureStarted = () => started.promise;
      const sent: string[] = [];
      fp.bimExport = async () => (sent.push('export'), ok({ kind: 'glbExport', bytes: new Uint8Array(1), count: 1 }));
      fp.jobProgress = () => never();
      const lp = new LocalProvider({ process: fp, probe: async () => ({ kind: 'failed' }), record: () => okRecord, manifest: () => manifestValue() });
      await lp.submit(glbReq('g2'));
      await tick(0);
      expect(sent).toEqual([]);
      started.resolve({ ok: true });
      await tick(0);
      expect(sent).toEqual(['export']);
      expect(fp.holds[0]).toBe(0);
    }
    // d. 比べ: 切り出しは今までどおり ensureReady(tier) を経て送る。
    {
      const fp = new FakeProcess();
      fp.go('idle');
      const readies: number[] = [];
      fp.ensureReady = async (tier) => (readies.push(tier), { ok: true });
      fp.segment = () => never();
      const lp = new LocalProvider({ process: fp, probe: async () => ({ kind: 'failed' }), record: () => okRecord, manifest: () => manifestValue() });
      await lp.submit(segReq('s', 2));
      await tick(0);
      expect(readies).toEqual([2]);
    }
  });

  it('UT-2255 能力の requestKinds は調べの IfcOpenShell・trimesh の版がそろうときだけ 3 つの種類を入れ、ramMiB を写す', async () => {
    const open3d = '0.19.0';
    const kindsOf = async (over: Parameters<typeof probeValue>[0]) => {
      const lp = new LocalProvider({ process: new FakeProcess(), probe: async () => ({ kind: 'ok', result: probeValue({ open3d, ...over }) }), record: () => okRecord, manifest: () => manifestValue({ open3d }) });
      return lp.capabilities('auto');
    };
    const both = await kindsOf({ ifcopenshell: '0.8.2', trimesh: '4.6.0' });
    expect(both.requestKinds).toEqual(expect.arrayContaining(['bimFit', 'ifcExport', 'glbExport']));
    expect(both.ramMiB).toBe(probeValue().ramMiB);
    expect((await kindsOf({ ifcopenshell: '0.8.2', trimesh: null })).requestKinds).not.toContain('bimFit');
    expect((await kindsOf({})).requestKinds).not.toContain('bimFit');
    // Open3D の版が合わなければ入れない。
    expect((await kindsOf({ open3d: '0.18.0', ifcopenshell: '0.8.2', trimesh: '4.6.0' })).requestKinds).not.toContain('bimFit');
    expect(parseProbeOutput(JSON.stringify({ ...probeValue(), ifcopenshell: '0.8.2', trimesh: '4.6.0' }))).toMatchObject({ ifcopenshell: '0.8.2', trimesh: '4.6.0' });
    expect(parseProbeOutput(JSON.stringify({ ...probeValue(), ifcopenshell: 3 }))).toBeNull();
  });
});

// ---- 部材の残りの点群のオブジェクト化(詳細設計 §20.3.3・§20.3.4・§20.7.11)----

const objectsHeaderOf = (mode: 'run' | 'join' | 'split'): BimObjectsHeader => ({
  version: 1,
  origin: [100, 200, 3],
  mode,
  ...(mode === 'run' ? { range: { center: [0, 0, 0] as const, size: [4, 4, 3] as const, yaw: 0 } } : {}),
  ...(mode === 'run'
    ? {}
    : { targets: Array.from({ length: mode === 'join' ? 2 : 1 }, (_, i) => ({ id: `00000000-0000-4000-8000-00000000000${i + 1}`, box: { center: [0, 0, 0] as const, size: [1, 1, 1] as const, yaw: 0 }, blob: `glb-${i}` })) }),
  ...(mode === 'split' ? { plane: { point: [0, 0, 0] as const, normal: [1, 0, 0] as const } } : {}),
  members: [],
  labels: [],
  conditions: {},
  panoramas: [],
  threads: 1,
  points: { count: 3, format: 2 },
  blobs: [{ name: 'positions', offset: 0, length: 36 }, { name: 'colors', offset: 36, length: 12 }, { name: 'labels', offset: 48, length: 4 }],
});
const objectsOpen = (requestId: string, mode: 'run' | 'join' | 'split' = 'run'): InputOpenRequest => ({ requestId, kind: 'bimObjects', header: objectsHeaderOf(mode), totalBytes: 52 });

describe('local-provider.ts のオブジェクト化', () => {
  it('UT-2653 c job-progress の stage mesh・ratio・detail を JobEvent に写し、e 途中の取り消しの本文の requestId は httpId', async () => {
    const { h, p, events } = onHarness();
    h.script.jobProgress = async () => ok({ state: 'running' as const, stage: 'mesh', ratio: 0.4, detail: 5 });
    const o = p.openInput(objectsOpen('o1'));
    await boot();
    await o;
    await p.closeInput('o1', { parts: 0, totalBytes: 0, sha256: SHA });
    await tick(1_000);
    const id = (callsOf(h, 'meshOpen')[0] as { requestId: number; kind: string }).requestId;
    expect((callsOf(h, 'meshOpen')[0] as { kind: string }).kind).toBe('bimObjects');
    expect(events.filter((e) => e.jobId === 'o1' && e.state === 'running').at(-1)).toMatchObject({ stage: 'mesh', ratio: 0.4, detail: 5 });
    expect(callsOf(h, 'jobProgress')).toEqual([id]);
    await p.cancel('o1');
    await tick(0);
    expect(callsOf(h, 'cancel')).toEqual([id]);
  });

  it('UT-2653 d 閉じた後の run は 45 分、join・split は 5 分で timeout にし、取り消しを送る', async () => {
    for (const [mode, limit] of [['run', 45 * 60_000], ['join', 5 * 60_000], ['split', 5 * 60_000]] as const) {
      const { h, p } = onHarness();
      h.script.jobProgress = async () => ok({ state: 'running' as const, stage: 'mesh', ratio: 0.1, detail: 3 });
      const o = p.openInput(objectsOpen(`t-${mode}`, mode));
      await boot();
      await o;
      await p.closeInput(`t-${mode}`, { parts: 0, totalBytes: 0, sha256: SHA });
      const id = (callsOf(h, 'meshOpen')[0] as { requestId: number }).requestId;
      await tick(limit - 1);
      expect(await p.status(`t-${mode}`), mode).toMatchObject({ state: 'running' });
      await tick(1);
      expect(await p.result(`t-${mode}`), mode).toEqual({ ok: false, failure: 'unavailable', reason: 'timeout' });
      await tick(0);
      expect(callsOf(h, 'cancel'), mode).toEqual([id]);
    }
  });

  it('UT-2653 結果の totalBytes が 64 MiB を超える答えは塊を受けずに inferenceResponse', async () => {
    const { h, p } = onHarness();
    h.script.jobProgress = async () => ok({ state: 'done' as const, result: { parts: 3, totalBytes: BIM_RESULT_MAX_BYTES + 1, sha256: SHA } });
    const o = p.openInput(objectsOpen('big'));
    await boot();
    await o;
    await p.closeInput('big', { parts: 0, totalBytes: 0, sha256: SHA });
    await tick(1_000);
    expect(await p.result('big')).toEqual({ ok: false, failure: 'badResponse', reason: 'inferenceResponse' });
    expect(callsOf(h, 'meshResult')).toHaveLength(0);
  });

  it('UT-2653 f gpu の要求の応答を止めている間に bimObjects を開いて送る', async () => {
    const fp = new FakeProcess();
    fp.go('idle');
    const sent: string[] = [];
    fp.segment = () => (sent.push('segment'), never());
    fp.meshOpen = async (b) => (sent.push(`meshOpen:${b.kind}`), ok({ requestId: b.requestId }));
    fp.meshClose = async () => (sent.push('meshClose'), ok({ started: true as const }));
    const lp = new LocalProvider({ process: fp, probe: async () => ({ kind: 'failed' }), record: () => okRecord, manifest: () => manifestValue() });
    await lp.submit(segReq('s1'));
    await tick(0);
    await lp.openInput(objectsOpen('f1'));
    await lp.closeInput('f1', { parts: 0, totalBytes: 0, sha256: SHA });
    expect(sent).toEqual(['segment', 'meshOpen:bimObjects', 'meshClose']);
  });

  it('UT-2654 能力は trimesh の版が互換の表にあり面張りの子が使えるときだけ bimObjects を入れ、他の種類は変わらない', async () => {
    const open3d = '0.19.0';
    const kindsOf = async (over: Parameters<typeof probeValue>[0]) => {
      const lp = new LocalProvider({ process: new FakeProcess(), probe: async () => ({ kind: 'ok', result: probeValue({ open3d, ifcopenshell: '0.9.0', ...over }) }), record: () => okRecord, manifest: () => manifestValue({ open3d }) });
      return (await lp.capabilities('auto')).requestKinds;
    };
    expect(BIM_OBJECTS_TRIMESH).toContain('5.2.0');
    const a = await kindsOf({ trimesh: '5.2.0', bimObjects: true });
    expect(a).toContain('bimObjects');
    // b. 子が使えない(調べが false か、今までの推論の部品で省く)。
    for (const over of [{ trimesh: '5.2.0', bimObjects: false }, { trimesh: '5.2.0' }]) {
      const b = await kindsOf(over);
      expect(b).not.toContain('bimObjects');
      expect(b).toEqual(expect.arrayContaining(['bimFit', 'ifcExport', 'glbExport']));
    }
    // c. trimesh の版が表に無い。
    const c = await kindsOf({ trimesh: '4.6.0', bimObjects: true });
    expect(c).not.toContain('bimObjects');
    expect(c).toEqual(expect.arrayContaining(['bimFit', 'ifcExport', 'glbExport']));
    expect(parseProbeOutput(JSON.stringify({ ...probeValue(), bimObjects: true }))).toMatchObject({ bimObjects: true });
    expect(parseProbeOutput(JSON.stringify({ ...probeValue(), bimObjects: 1 }))).toBeNull();
  });
});
