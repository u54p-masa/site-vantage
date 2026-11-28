// ai-service.ts(詳細設計 §15.1.1・§15.5.4・§15.5.5・§15.6.2・§15.9.1・§15.17.3)。推論の口は偽の FakeProvider か、
// 本物の InferenceProcess に偽の spawn と偽の inference-client を渡した LocalProvider にする(子プロセスと HTTP を起こさない)。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { IDLE_REST_MS, LABEL_LEASE_MS, QUIT_WAIT_MS, WORKER_GRACE_MS } from '../../../src/main/ai/ai-service.ts';
import { RunLock, busyOwner } from '../../../src/main/ai/run-lock.ts';
import type { ClientResult, SegmentValue } from '../../../src/main/ai/inference-client.ts';
import { LocalProvider, PROBE_LIMIT_MS, runProbeCommand } from '../../../src/main/ai/provider/local-provider.ts';
import type { RecordRead } from '../../../src/main/ai/inference-record.ts';
import type { RunCommand } from '../../../src/main/ai/listen-check.ts';
import { AI_WORK_BUDGET, RUN_OWNERS, type AiStatus } from '../../../src/shared/ai-api.ts';
import { useTmp } from '../helpers.ts';
import { FakeAdmin, FakeWorker, fakeSource, flushAll, makeService, prepareReq, segmentReq } from './ai-service-harness.ts';
import { FakeProvider, failureResult, fakeCapabilities, segmentResult, translateResult } from './fake-provider.ts';
import { manifestValue, probeValue, recordValue } from './install-fixtures.ts';
import { clientFail, healthValue, makeHarness, never, ok } from './process-fakes.ts';

// 切り出しの結果のまとめ(face-merge.ts の実物)は重く、並べて流すと既定の 5 秒を超えうる。
vi.setConfig({ testTimeout: 120_000 });

const tmp = useTmp();

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const okRecord: RecordRead = { state: 'ok', record: recordValue() };

/** 本物の InferenceProcess(偽の spawn・偽の client)の上の LocalProvider。 */
function localOnHarness() {
  const h = makeHarness(tmp());
  const provider = new LocalProvider({ process: h.process, probe: async () => ({ kind: 'ok', result: probeValue() }), record: () => okRecord, manifest: () => manifestValue() });
  return { h, provider };
}

const segValue = (requestId: number, statuses: Record<number, 'ok' | 'badFormat' | 'timeout' | 'modelFailed'> = {}): ClientResult<SegmentValue> =>
  ok({ requestId, tier: 2, precision: 'bf16', faces: Array.from({ length: 6 }, (_, i) => ({ face: i, status: statuses[i] ?? 'ok', objects: [], boxesInvalid: 0, boxesOverLimit: 0 })) });

describe('UT-1684 未完の片付けはアプリの起動の後と ai:status の初回に流す', () => {
  it('起動の後に 1 回、ai:status の 1 回目で 1 回流れ、2 回目では流れない。起動は片付けの終わりを待たない', () => {
    const admin = new FakeAdmin();
    admin.cleanup.mockImplementation(() => never());
    const { service } = makeService({ admin });
    expect(service.start()).toBeUndefined();
    expect(admin.cleanup).toHaveBeenCalledTimes(1);
    expect(service.aiStatus().ok).toBe(true);
    expect(admin.cleanup).toHaveBeenCalledTimes(2);
    expect(service.aiStatus().ok).toBe(true);
    expect(admin.cleanup).toHaveBeenCalledTimes(2);
  });
});

describe('UT-1691 調べは 60 秒で打ち切り、最後の JSON の行を読み、推論の部品が止まっているときだけ流す', () => {
  const cmd = { command: 'python', args: ['-m', 'sv_inference'] };
  const line = (freeMiB: number): string => JSON.stringify({ ...probeValue(), devices: [{ ...probeValue().devices[0]!, freeMiB }] });

  it('a 2 行を書いて 59,999 ms で終わると 2 行目で判定する', async () => {
    vi.useFakeTimers();
    const run = vi.fn<RunCommand>(() => new Promise((r) => setTimeout(() => r({ code: 0, stdout: `${line(1000)}\n${line(2000)}\n` }), PROBE_LIMIT_MS - 1)));
    const outcome = runProbeCommand(cmd, {}, run);
    await vi.advanceTimersByTimeAsync(PROBE_LIMIT_MS - 1);
    const r = await outcome;
    expect(r.kind).toBe('ok');
    expect(r.kind === 'ok' && r.result.devices[0]?.freeMiB).toBe(2000);
    expect(run.mock.calls[0]![1]).toEqual(['-m', 'sv_inference', 'probe']);
  });

  it('b 60,000 ms まで終わらなければ子を終わらせる上限を渡して probeTimeout', async () => {
    vi.useFakeTimers();
    const run = vi.fn<RunCommand>(() => never());
    const outcome = runProbeCommand(cmd, {}, run);
    await vi.advanceTimersByTimeAsync(PROBE_LIMIT_MS);
    expect(await outcome).toEqual({ kind: 'timeout' });
    expect(run.mock.calls[0]![2]).toMatchObject({ timeoutMs: PROBE_LIMIT_MS });
  });

  it('c 実行中に段の設定を変えると、実行の終わりまで能力を問い直さず、終わった後に 1 回問い直す', async () => {
    const provider = new FakeProvider({ script: () => 'hold' });
    const { service, settings } = makeService({ provider });
    const segment = service.segmentPano(segmentReq());
    await vi.waitFor(() => expect(provider.heldJobs()).toHaveLength(1));
    const before = provider.capabilityCalls.length;
    settings.value = { ...settings.value, tier: 2 };
    service.settingsChanged();
    await flushAll();
    expect(provider.capabilityCalls).toHaveLength(before);
    provider.complete(provider.heldJobs()[0]!, segmentResult(provider.submitted[0]!));
    expect((await segment).ok).toBe(true);
    await flushAll();
    expect(provider.capabilityCalls.slice(before)).toEqual([2]);
    expect(provider.rested).toEqual([]);
  });

  it('d 推論の部品が idle のときに段の設定を変えると、止めて stopped になってから問い直す', async () => {
    const provider = new FakeProvider({ state: { state: 'idle' } });
    const { service, settings } = makeService({ provider });
    settings.value = { ...settings.value, tier: 1 };
    service.settingsChanged();
    await flushAll();
    expect(provider.rested).toEqual(['tierChange']);
    expect(provider.capabilityCalls).toEqual([]);
    provider.setState({ state: 'stopping' });
    await flushAll();
    expect(provider.capabilityCalls).toEqual([]);
    provider.setState({ state: 'stopped' });
    await flushAll();
    expect(provider.capabilityCalls).toEqual([1]);
    // 同じ段への変更は問い直さない。
    service.settingsChanged();
    await flushAll();
    expect(provider.rested).toEqual(['tierChange']);
  });
});

describe('UT-1692 AiStatus は変わったときだけ ai:changed で送り、ポート・pid・鍵・パスを持たない', () => {
  const KEYS = ['provider', 'installed', 'version', 'judgement', 'reasons', 'modes', 'tiers', 'autoTier', 'tier', 'tierFallback', 'process', 'form', 'precision', 'gpu', 'models', 'tokenSaved', 'job', 'notices', 'running', 'plates', 'mesh', 'bim', 'bundledVersion'];

  it('状態が変わるたびに 1 回で、同じ値の再計算では送らない', async () => {
    const provider = new FakeProvider();
    const { service, sent } = makeService({ provider });
    service.start();
    await flushAll();
    for (const s of [{ state: 'preparing', stage: 'starting' }, { state: 'preparing', stage: 'loading' }, { state: 'idle' }, { state: 'idle' }, { state: 'idle' }] as const) {
      provider.setState(s);
      await flushAll();
    }
    // 同じ値の再計算: 能力の問い合わせを 2 回通す(段の変更で問い直す)。
    service.settingsChanged();
    service.settingsChanged();
    await flushAll();
    const statuses = sent.filter((e) => e.channel === 'ai:changed').map((e) => e.payload as AiStatus);
    expect(statuses.map((s) => [s.judgement, s.process.state, s.process.stage ?? null])).toEqual([
      ['probing', 'stopped', null],
      ['usable', 'stopped', null],
      ['usable', 'preparing', 'starting'],
      ['usable', 'preparing', 'loading'],
      ['usable', 'idle', null],
    ]);
    for (const s of statuses) {
      expect(Object.keys(s).sort()).toEqual([...KEYS].sort());
      expect(s.provider).toBe('local');
    }
    const last = statuses.at(-1)!;
    expect(last).toMatchObject({ tiers: [1, 2], autoTier: 2, tier: 2, modes: ['word', 'sentence'], form: 'native', gpu: { name: 'GPU A', totalMiB: 8192, freeMiB: 7000 }, models: [{ id: 'sam3.1', licenseName: 'SAM License' }] });
    const text = JSON.stringify(statuses);
    expect(text).not.toMatch(/"(port|pid|key|path|root)"/i);
  });

  it('本物の local では鍵(3 つの形)・ポート・pid・導入先のパスが直列化に無い', async () => {
    vi.useFakeTimers();
    const key = Buffer.alloc(32, 0xab);
    const root = tmp();
    const h = makeHarness(root, { randomBytes: () => key });
    const provider = new LocalProvider({ process: h.process, probe: async () => ({ kind: 'ok', result: probeValue() }), record: () => okRecord, manifest: () => manifestValue() });
    const { service, sent } = makeService({ provider: provider as unknown as FakeProvider });
    service.start();
    h.script.segment = async (_c, req) => segValue(req.requestId);
    const done = service.segmentPano(segmentReq());
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(1_000);
    await vi.advanceTimersByTimeAsync(1_000);
    await done;
    const text = JSON.stringify(sent);
    expect(sent.filter((e) => e.channel === 'ai:changed').map((e) => (e.payload as AiStatus).process.state)).toContain('idle');
    for (const secret of [key.toString('hex'), key.toString('base64'), String(h.ready.port), String(h.ready.pid), root, '/inf/']) expect(text, secret).not.toContain(secret);
  });
});

describe('UT-1693 面ごとの失敗はそのパノラマを飛ばし、503 と 409 は実行を止める', () => {
  const run = async (respond: (requestId: number) => ClientResult<SegmentValue>) => {
    vi.useFakeTimers();
    const { h, provider } = localOnHarness();
    h.script.segment = async (_c, req) => respond(req.requestId);
    const { service } = makeService({ provider: provider as unknown as FakeProvider });
    const result = service.segmentPano(segmentReq());
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(1_000);
    await vi.advanceTimersByTimeAsync(1_000);
    return { r: await result, h };
  };

  it('a〜c は skipped(faceFormat・faceTimeout・faceModel)で推論の部品は idle のまま', async () => {
    for (const [statuses, reason] of [[{ 3: 'badFormat' }, 'faceFormat'], [{ 0: 'timeout' }, 'faceTimeout'], [{ 5: 'modelFailed' }, 'faceModel']] as const) {
      const { r, h } = await run((id) => segValue(id, statuses));
      expect(r, reason).toEqual({ ok: false, error: { kind: 'skipped', reason } });
      expect(h.process.state(), reason).toBe('idle');
    }
  });

  it('d 503 gpuMemory は inference の gpuMemory', async () => {
    const { r } = await run(() => clientFail('gpuMemory'));
    expect(r).toEqual({ ok: false, error: { kind: 'inference', reason: 'gpuMemory' } });
  });

  it('e 409 busy と f 署名の誤りは inference で推論の部品を failed にする', async () => {
    for (const kind of ['busy', 'response'] as const) {
      const { r, h } = await run(() => clientFail(kind));
      expect(r, kind).toEqual({ ok: false, error: { kind: 'inference', reason: 'inferenceResponse' } });
      expect(h.process.state(), kind).toBe('failed');
    }
  });
});

describe('UT-1694 切り出しは同時に 1 つで、ai:cancel は main の処理が止まった時点で返す', () => {
  it('要求 2 は invalidArgument で推論の部品へ送らない。.nvr の取得中の取り消しは signal を切る', async () => {
    const provider = new FakeProvider({ script: () => 'hold' });
    const { service, site } = makeService({ provider });
    site.control.holdFetch = true;
    const first = service.segmentPano(segmentReq({ requestId: 1 }));
    await vi.waitFor(() => expect(site.signals).toHaveLength(1));
    expect(await service.segmentPano(segmentReq({ requestId: 2 }))).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(await service.cancel(1)).toEqual({ ok: true, value: undefined });
    expect(site.signals[0]!.aborted).toBe(true);
    expect(await first).toEqual({ ok: false, error: { kind: 'aborted' } });
    expect(provider.submitted).toHaveLength(0);
  });

  it('ジョブの最中の取り消しは POST /v1/cancel を送った時点で解け、推論の部品の応答を待たず、後から届いた結果を捨てる', async () => {
    vi.useFakeTimers();
    const { h, provider } = localOnHarness();
    let reply!: (r: ClientResult<SegmentValue>) => void;
    h.script.segment = () => new Promise((r) => (reply = r));
    h.script.cancel = () => never();
    const { service, workers } = makeService({ provider: provider as unknown as FakeProvider });
    const first = service.segmentPano(segmentReq({ requestId: 1 }));
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(h.calls.filter((c) => c.op === 'segment')).toHaveLength(1);
    expect(await service.segmentPano(segmentReq({ requestId: 2 }))).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(h.calls.filter((c) => c.op === 'segment')).toHaveLength(1);
    let cancelled = false;
    void service.cancel(1).then(() => (cancelled = true));
    await vi.advanceTimersByTimeAsync(0);
    expect(cancelled).toBe(true);
    expect(h.calls.filter((c) => c.op === 'cancel')).toHaveLength(1);
    expect(await first).toEqual({ ok: false, error: { kind: 'aborted' } });
    // 後から届いた結果は捨てる(merge を送らない)。
    reply(segValue(1));
    await vi.advanceTimersByTimeAsync(0);
    expect(workers[0]!.posted.map((m) => m.type)).toEqual(['faces', 'cancel']);
  });
});

describe('UT-1775 ai:prepare は英字だけの語を訳さず、英字以外を含む語だけを訳す', () => {
  const translates = (p: FakeProvider) => p.submitted.filter((r) => r.kind === 'translate');

  it('a〜d', async () => {
    const provider = new FakeProvider({ script: (req) => (req.kind === 'translate' ? translateResult('fire extinguisher') : segmentResult(req)) });
    const { service } = makeService({ provider });
    expect(await service.prepare(prepareReq('fire extinguisher'))).toEqual({ ok: true, value: { samPrompt: 'fire extinguisher' } });
    expect(translates(provider)).toHaveLength(0);
    expect(await service.prepare(prepareReq('消火器'))).toEqual({ ok: true, value: { samPrompt: 'fire extinguisher' } });
    expect(translates(provider)).toHaveLength(1);
    expect(await service.prepare(prepareReq('café'))).toEqual({ ok: true, value: { samPrompt: 'fire extinguisher' } });
    expect(translates(provider).map((r) => r.payload)).toEqual([{ text: '消火器' }, { text: 'café' }]);
    expect(await service.prepare(prepareReq('赤い消火器と黄色い看板', 'sentence'))).toEqual({ ok: true, value: { samPrompt: '赤い消火器と黄色い看板' } });
    expect(translates(provider)).toHaveLength(2);
  });

  it('e 文の指示を使えない(noTier)ときは訳さずに拒む', async () => {
    const provider = new FakeProvider({ caps: fakeCapabilities({ methods: ['word'], requestKinds: ['segment'], reasons: ['noTier'] }) });
    const { service } = makeService({ provider });
    expect(await service.prepare(prepareReq('消火器'))).toEqual({ ok: false, error: { kind: 'inference', reason: 'noTier' } });
    expect(translates(provider)).toHaveLength(0);
    expect(await service.prepare(prepareReq('a chair', 'sentence'))).toEqual({ ok: false, error: { kind: 'inference', reason: 'noTier' } });
  });
});

describe('UT-1776 ai:prepare は一時ディスクの量と空きが足りなければ disk で始めない', () => {
  const max = Math.floor(AI_WORK_BUDGET.totalBytes / AI_WORK_BUDGET.fileBytes);
  const need = (n: number): number => n * AI_WORK_BUDGET.fileBytes;

  it('a は通り、b・c は disk で拒んで推論の部品を起動せず、要る空きを持つ', async () => {
    const a = makeService({ freeBytes: need(max) + AI_WORK_BUDGET.marginBytes });
    expect(await a.service.prepare(prepareReq('chair', 'word', max))).toEqual({ ok: true, value: { samPrompt: 'chair' } });
    const b = makeService();
    expect(await b.service.prepare(prepareReq('消火器', 'word', max + 1))).toEqual({ ok: false, error: { kind: 'inference', reason: 'disk', detail: need(max + 1) + AI_WORK_BUDGET.marginBytes } });
    const c = makeService({ freeBytes: need(max) + AI_WORK_BUDGET.marginBytes - 1 });
    expect(await c.service.prepare(prepareReq('消火器', 'word', max))).toEqual({ ok: false, error: { kind: 'inference', reason: 'disk', detail: need(max) + AI_WORK_BUDGET.marginBytes } });
    for (const s of [b, c]) {
      expect(s.provider.capabilityCalls).toEqual([]);
      expect(s.provider.submitted).toEqual([]);
    }
  });
});

describe('UT-1721 パノラマの worker は取り消しで 2 秒たっても返らなければ作り直す', () => {
  const setup = async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const made = makeService();
    made.workerDefaults.holdFaces = true;
    const first = made.service.segmentPano(segmentReq({ requestId: 1 }));
    await vi.waitFor(() => expect(made.workers[0]?.posted.some((m) => m.type === 'faces')).toBe(true));
    await made.service.cancel(1);
    expect(await first).toEqual({ ok: false, error: { kind: 'aborted' } });
    made.workerDefaults.holdFaces = false;
    return made;
  };

  it('a 1,999 ms で返れば terminate を呼ばず、返った通知を世代違いで捨てる', async () => {
    const { service, workers } = await setup();
    const w = workers[0]!;
    await vi.advanceTimersByTimeAsync(WORKER_GRACE_MS - 1);
    w.emit('message', { type: 'faces', requestId: 1, faces: [] });
    await vi.advanceTimersByTimeAsync(10);
    expect(w.terminated).toBe(false);
    w.holdFaces = false;
    expect((await service.segmentPano(segmentReq({ requestId: 2 }))).ok).toBe(true);
    expect(workers).toHaveLength(1);
  });

  it('b 2,000 ms まで返らなければ terminate し、次の要求で new Worker を 1 回呼ぶ', async () => {
    const { service, workers } = await setup();
    await vi.advanceTimersByTimeAsync(WORKER_GRACE_MS);
    expect(workers[0]!.terminated).toBe(true);
    expect((await service.segmentPano(segmentReq({ requestId: 2 }))).ok).toBe(true);
    expect(workers).toHaveLength(2);
    expect(workers[1]!.terminated).toBe(false);
  });
});

describe('UT-1646 アプリの終了は実行を取り消し、停止を最大 5 秒だけ待つ', () => {
  const busy = async () => {
    vi.useFakeTimers();
    const { h, provider } = localOnHarness();
    h.script.segment = () => never();
    const { service } = makeService({ provider: provider as unknown as FakeProvider });
    const segment = service.segmentPano(segmentReq());
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(h.process.state()).toBe('busy');
    return { h, service, segment };
  };

  it('a 偽の子が 2 秒で exit すると 2 秒で解ける', async () => {
    const { h, service, segment } = await busy();
    h.script.shutdown = async () => {
      setTimeout(() => h.last().exit(0), 2_000);
      return ok({});
    };
    let resolved = false;
    void service.shutdown().then(() => (resolved = true));
    await vi.advanceTimersByTimeAsync(1_999);
    expect(resolved).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(resolved).toBe(true);
    expect(h.calls.map((c) => c.op)).toEqual(expect.arrayContaining(['cancel', 'shutdown']));
    expect(await segment).toEqual({ ok: false, error: { kind: 'aborted' } });
  });

  it('b exit しなければ 5 秒で解ける', async () => {
    const { h, service } = await busy();
    let resolved = false;
    void service.shutdown().then(() => (resolved = true));
    await vi.advanceTimersByTimeAsync(QUIT_WAIT_MS - 1);
    expect(resolved).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(resolved).toBe(true);
    expect(h.calls.map((c) => c.op)).toEqual(expect.arrayContaining(['cancel', 'shutdown']));
  });
});

describe('AiService の休ませ・導入の口・サイトの口の分岐(WhiteBox)', () => {
  it('10 分の無操作で rest(idle)を呼び、その前の要求で数え直す', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { service, provider } = makeService();
    expect((await service.prepare(prepareReq('chair'))).ok).toBe(true);
    await vi.advanceTimersByTimeAsync(IDLE_REST_MS - 1);
    expect((await service.prepare(prepareReq('chair'))).ok).toBe(true);
    await vi.advanceTimersByTimeAsync(IDLE_REST_MS - 1);
    expect(provider.rested).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(provider.rested).toEqual(['idle']);
  });

  it('LocalAdmin の口へ渡し、投げた失敗を種別と理由へ写す。進みは ai:install-progress で送る', async () => {
    const { service, admin, sent } = makeService();
    const a = admin as FakeAdmin;
    expect(await service.install('install')).toEqual({ ok: true, value: undefined });
    a.install.mockRejectedValueOnce(Object.assign(new Error('x'), { kind: 'inference', reason: 'gated' }));
    expect(await service.install('update')).toEqual({ ok: false, error: { kind: 'inference', reason: 'gated' } });
    a.install.mockRejectedValueOnce(Object.assign(new Error('x'), { kind: 'aborted' }));
    expect(await service.install('install')).toEqual({ ok: false, error: { kind: 'aborted' } });
    a.install.mockRejectedValueOnce(new Error('C:\\secret\\path'));
    expect(await service.install('install')).toEqual({ ok: false, error: { kind: 'invalid', reason: 'response' } });
    expect(await service.installConsent(['sam3.1'], true)).toEqual({ ok: true, value: undefined });
    expect(a.consent).toHaveBeenCalledWith(['sam3.1'], true);
    expect((await service.installCancel()).ok).toBe(true);
    expect((await service.tokenSet('hf_abcdefgh')).ok).toBe(true);
    expect((await service.tokenClear()).ok).toBe(true);
    a.progress({ stage: 'fetch', done: 1, total: 2 });
    expect(sent.filter((e) => e.channel === 'ai:install-progress').map((e) => e.payload)).toEqual([{ stage: 'fetch', done: 1, total: 2 }]);
  });

  it('記録の書き換え(版の変更)は止めてから問い直し、token の保存だけでは問い直さない', async () => {
    const provider = new FakeProvider({ state: { state: 'idle' } });
    const { admin } = makeService({ provider });
    const a = admin as FakeAdmin;
    a.set({ tokenSaved: true });
    await flushAll();
    expect(provider.rested).toEqual([]);
    a.set({ version: '1.1.0' });
    await flushAll();
    expect(provider.rested).toEqual(['recordReload']);
    provider.setState({ state: 'stopped' });
    await flushAll();
    expect(provider.capabilityCalls).toHaveLength(1);
  });

  it('閉じた・開き直した取り回し番号はどの口も aborted、点群の版は開いたサイトのデータセットだけ', async () => {
    const made = makeService();
    const { service, labels, cloudVersions, site } = made;
    expect(await service.cloudVersion(1, [1])).toEqual({ ok: true, value: { '1': null } });
    expect(await service.cloudVersion(1, [2])).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(cloudVersions.compute).toHaveBeenCalledTimes(1);
    expect((await service.labelsList(1)).ok).toBe(true);
    expect(await service.labelsLoad(1, 'L1')).toMatchObject({ ok: true });
    expect(await service.labelsRename(1, 'L1', 'n')).toMatchObject({ ok: true });
    expect(await service.labelsDelete(1, 'L1')).toMatchObject({ ok: true });
    expect(labels.list).toHaveBeenCalledWith({ instanceUrl: 'https://x.example', siteId: 42 });
    expect(await service.panoramas(1)).toEqual({ ok: true, value: [{ imageId: 10, datasetId: 1, position: [10, 2, 3], hidden: false }, { imageId: 11, datasetId: 1, position: [11, 2, 3], hidden: false }] });
    service.siteOpened({ handle: 2, scope: { instanceUrl: 'https://x.example', siteId: 43 }, source: site.source });
    for (const r of [await service.panoramas(1), await service.labelsList(1), await service.labelsLoad(1, 'L'), await service.labelsRename(1, 'L', 'n'), await service.labelsDelete(1, 'L'), await service.cloudVersion(1, [1])]) {
      expect(r).toEqual({ ok: false, error: { kind: 'aborted' } });
    }
    service.siteClosed();
    expect(await service.panoramas(2)).toEqual({ ok: false, error: { kind: 'aborted' } });
    expect(await service.instanceRemoved('https://x.example')).toEqual({ ok: true, value: undefined });
    expect(labels.removeInstance).toHaveBeenCalledWith('https://x.example');
  });

  it('LocalAdmin が無ければ導入の口は unsupported', async () => {
    const { service } = makeService({ admin: null });
    for (const r of [await service.install('install'), await service.installConsent([], true), await service.installCancel(), await service.tokenSet('abcdefgh'), await service.tokenClear()]) {
      expect(r).toEqual({ ok: false, error: { kind: 'unsupported' } });
    }
    expect(service.status()).toMatchObject({ installed: true, version: null, tokenSaved: false, job: null });
  });

  it('worker の error で待ち手を解いて panoCorrupt にし、次の要求で作り直す', async () => {
    const { service, workers, workerDefaults } = makeService();
    workerDefaults.holdFaces = true;
    const first = service.segmentPano(segmentReq({ requestId: 1 }));
    await vi.waitFor(() => expect(workers[0]?.posted.some((m) => m.type === 'faces')).toBe(true));
    workerDefaults.holdFaces = false;
    workers[0]!.emit('error', new Error('x'));
    expect(await first).toEqual({ ok: false, error: { kind: 'skipped', reason: 'panoCorrupt' } });
    expect((await service.segmentPano(segmentReq({ requestId: 2 }))).ok).toBe(true);
    expect(workers).toHaveLength(2);
    expect(workers[1]).toBeInstanceOf(FakeWorker);
  });

  it('切り出しの失敗の種別・一覧に無い画像・形の合わない faces', async () => {
    const provider = new FakeProvider({ script: () => failureResult('unavailable', 'startFailed') });
    const { service, workers } = makeService({ provider });
    expect(await service.segmentPano(segmentReq({ imageId: 99 }))).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(await service.segmentPano(segmentReq())).toEqual({ ok: false, error: { kind: 'inference', reason: 'startFailed' } });
    workers[0]!.holdFaces = true;
    const p = service.segmentPano(segmentReq({ requestId: 3 }));
    await vi.waitFor(() => expect(workers[0]!.posted.filter((m) => m.type === 'faces')).toHaveLength(2));
    workers[0]!.emit('message', { type: 'faces', requestId: 3, faces: [new Uint8Array(3)] });
    expect(await p).toEqual({ ok: false, error: { kind: 'skipped', reason: 'panoCorrupt' } });
  });
});

describe('UT-2063 AiStatus.mesh と running、新しい実行の錠 RunLock の持ち主', () => {
  const meshCaps = () => fakeCapabilities({ requestKinds: ['segment', 'translate', 'meshBuild', 'panoDepth', 'meshCompare'] });

  it('a メッシュ化の実行中の ai:status は mesh を持ち running が mesh。d 実行の無いときは null', async () => {
    const lock = new RunLock();
    const { service } = makeService({ provider: new FakeProvider({ caps: meshCaps() }), deps: { lock } });
    service.start();
    await flushAll();
    const idle = service.aiStatus();
    expect(idle.ok && idle.value.running).toBeNull();
    const got = lock.acquire('mesh');
    expect(got).not.toBeNull();
    const s = service.aiStatus();
    if (!s.ok) throw new Error('ok のはず');
    expect(s.value.running).toBe('mesh');
    expect(Object.keys(s.value.mesh).sort()).toEqual(['holes', 'mask', 'meshing', 'notices', 'pointing', 'reasons', 'variant']);
    expect(s.value.mesh.meshing).toEqual({ usable: true });
  });

  it('b mesh が錠を持つ間は ai:prepare・ai:segment-pano と、持ち主 label・meshTiled・plate・bim での取得がどれも busy で持ち主 mesh を添える。c 返した後は取れる', async () => {
    const lock = new RunLock();
    const { service, provider } = makeService({ deps: { lock } });
    const got = lock.acquire('mesh');
    if (got === null) throw new Error('取れるはず');
    expect(await service.prepare(prepareReq('chair'))).toEqual({ ok: false, error: { kind: 'busy', owner: 'mesh' } });
    expect(await service.segmentPano(segmentReq())).toEqual({ ok: false, error: { kind: 'busy', owner: 'mesh' } });
    expect(provider.submitted).toHaveLength(0);
    for (const owner of ['label', 'mesh', 'meshTiled', 'plate', 'bim'] as const) expect(lock.acquire(owner)).toBeNull();
    expect(lock.owner()).toBe('mesh');
    got.release();
    expect(lock.owner()).toBeNull();
    expect((await service.prepare(prepareReq('chair'))).ok).toBe(true);
    expect(lock.owner()).toBe('label');
    // label が持つ間はメッシュ化が取れない。サイトを閉じると返す。
    expect(lock.acquire('mesh')).toBeNull();
    expect(lock.owner()).toBe('label');
    service.siteClosed();
    expect(lock.owner()).toBeNull();
  });

  it('c 錠は保存・サイトを閉じる・ログイン状態の喪失・LABEL_LEASE_MS の無操作で返り、古い手の返しは後の錠を外さない', async () => {
    const lock = new RunLock();
    const { service } = makeService({ deps: { lock } });
    expect((await service.prepare(prepareReq('chair'))).ok).toBe(true);
    await service.labelsSave({ handle: 1, record: {} as never, points: new Uint8Array(1), replaceId: null });
    expect(lock.owner()).toBeNull();
    expect((await service.prepare(prepareReq('chair'))).ok).toBe(true);
    service.sessionLost();
    expect(lock.owner()).toBeNull();
    expect((await service.prepare(prepareReq('chair'))).ok).toBe(true);
    service.siteClosed();
    expect(lock.owner()).toBeNull();
    vi.useFakeTimers();
    service.siteOpened({ handle: 1, scope: { instanceUrl: 'https://x.example', siteId: 42 }, source: fakeSource().source });
    const p = service.prepare(prepareReq('chair'));
    await vi.advanceTimersByTimeAsync(0);
    expect((await p).ok).toBe(true);
    expect(lock.owner()).toBe('label');
    await vi.advanceTimersByTimeAsync(LABEL_LEASE_MS);
    expect(lock.owner()).toBeNull();
    // 古い手の返し
    const first = lock.acquire('mesh');
    if (first === null) throw new Error('取れるはず');
    first.release();
    const second = lock.acquire('plate');
    expect(second).not.toBeNull();
    first.release();
    expect(lock.owner()).toBe('plate');
  });

  it('e variant の無い今までの導入の記録は gpu、variant cpu の記録は cpu', async () => {
    const admin = new FakeAdmin();
    const { service } = makeService({ admin, provider: new FakeProvider({ caps: meshCaps() }) });
    const before = service.aiStatus();
    expect(before.ok && before.value.mesh.variant).toBe('gpu');
    admin.set({ variant: 'cpu' });
    const after = service.aiStatus();
    expect(after.ok && after.value.mesh.variant).toBe('cpu');
  });

  it('持ち主の列挙が label・mesh・meshTiled・plate・bim に限る。running と錠の変わりは ai:changed で知らせる', async () => {
    expect([...RUN_OWNERS]).toEqual(['label', 'mesh', 'meshTiled', 'plate', 'bim']);
    const lock = new RunLock();
    const { service, sent } = makeService({ deps: { lock } });
    service.start();
    await flushAll();
    const n = sent.length;
    const got = lock.acquire('mesh');
    expect(sent.length).toBe(n + 1);
    expect((sent.at(-1)!.payload as AiStatus).running).toBe('mesh');
    got?.release();
    expect((sent.at(-1)!.payload as AiStatus).running).toBeNull();
  });
});

describe('UT-1928 AiStatus の plates は文の指示と OCR の部品の有無から使えるかと理由を返す', () => {
  const OCR = { version: '1.2.3', models: ['sam3.1'] };
  /** 本物の LocalProvider(推論の部品は止まっている)で、記録と調べの組から AiStatus を作る。 */
  async function statusOf(read: RecordRead, probeOcr: { ok: boolean; version: string | null } | null): Promise<AiStatus> {
    const h = makeHarness(tmp());
    const freeMiB = read.state === 'ok' && Object.keys(read.record.models).length === 1 ? 5 * 1024 : 7 * 1024;
    const provider = new LocalProvider({
      process: h.process,
      probe: async () => ({ kind: 'ok', result: probeValue({ freeMiB }), ...(probeOcr === null ? {} : { ocr: probeOcr }) }),
      record: () => read,
      manifest: () => (read.state === 'ok' ? manifestValue() : null),
    });
    const { service } = makeService({ provider: provider as unknown as FakeProvider });
    service.start();
    await flushAll();
    return service.status();
  }
  const withOcr = (models: Parameters<typeof recordValue>[0] = ['sam', 'q2', 'q4', 'q8']): RecordRead => ({ state: 'ok', record: { ...recordValue(models), ocr: OCR } as ReturnType<typeof recordValue> });

  it('a〜e', async () => {
    // a. readers [vlm, ocr]・plateDetect あり。
    const a = await statusOf(withOcr(), { ok: true, version: '3.1.0' });
    expect(a.judgement).toBe('usable');
    expect(a.plates).toEqual({ usable: true, reasons: [], ocr: { installed: true, version: '1.2.3' } });
    expect(a.running).toBeNull();
    // b. readers [vlm](OCR の部品を導入していない)。
    const b = await statusOf(okRecord, null);
    expect(b.plates).toEqual({ usable: false, reasons: ['ocrNotInstalled'], ocr: { installed: false, version: null } });
    // c. 文の指示を使えない(plateDetect なし)。
    const c = await statusOf(withOcr(['sam']), { ok: true, version: '3.1.0' });
    expect(c.judgement).toBe('usable');
    expect(c.modes).toEqual(['word']);
    expect(c.plates).toEqual({ usable: false, reasons: ['noSentence'], ocr: { installed: true, version: '1.2.3' } });
    // d. install.json の ocr が在り、調べの ocr.ok が偽(調べが ocr を返さないときも)。
    for (const probe of [{ ok: false, version: null }, null]) {
      const d = await statusOf(withOcr(), probe);
      expect(d.plates, JSON.stringify(probe)).toEqual({ usable: false, reasons: ['ocrBroken'], ocr: { installed: true, version: '1.2.3' } });
    }
    // e. 推論の部品が未導入。
    const e = await statusOf({ state: 'missing' }, null);
    expect(e.judgement).toBe('notInstalled');
    expect(e.plates).toEqual({ usable: false, reasons: ['notInstalled', 'ocrNotInstalled'], ocr: { installed: false, version: null } });
  });
});

describe('UT-2250 錠の持ち主に bim があり、AiStatus に bim の可否と理由、実行中の running に bim が入る', () => {
  const bimCaps = () => fakeCapabilities({ requestKinds: ['segment', 'translate', 'meshBuild', 'bimFit', 'ifcExport', 'glbExport'] });

  it('UT-2250 a〜c bim と他の持ち主は互いに錠を取れず、busyOwner が持ち主を返す', () => {
    const lock = new RunLock();
    const bim = lock.acquire('bim');
    expect(bim).not.toBeNull();
    expect(lock.acquire('label')).toBeNull();
    expect(busyOwner(lock)).toEqual({ owner: 'bim' });
    bim!.release();
    for (const owner of ['label', 'mesh', 'meshTiled', 'plate'] as const) {
      const held = lock.acquire(owner)!;
      expect(lock.acquire('bim'), owner).toBeNull();
      expect(busyOwner(lock)).toEqual({ owner });
      held.release();
    }
  });

  it('UT-2250 d 古い bim の lease の 2 回目の release は何もしない', () => {
    const lock = new RunLock();
    const bim = lock.acquire('bim')!;
    bim.release();
    const other = lock.acquire('plate')!;
    bim.release();
    expect(lock.owner()).toBe('plate');
    expect(bim.held).toBe(false);
    expect(other.held).toBe(true);
  });

  it('UT-2250 e 推論の部品が notInstalled と可の 2 つで AiStatus の bim を読む。f bim の実行中は running が bim', async () => {
    const admin = new FakeAdmin();
    const lock = new RunLock();
    const { service } = makeService({ admin, provider: new FakeProvider({ caps: bimCaps() }), deps: { lock } });
    service.start();
    await flushAll();
    const usable = service.aiStatus();
    if (!usable.ok) throw new Error('ok のはず');
    expect(usable.value.bim).toMatchObject({ usable: true, reasons: [] });
    admin.set({ installed: false });
    const none = service.aiStatus();
    expect(none.ok && none.value.bim).toEqual({ usable: false, reasons: ['notInstalled'], objects: { available: false, reasons: ['notInstalled'] } });
    const lease = lock.acquire('bim');
    const running = service.aiStatus();
    expect(running.ok && running.value.running).toBe('bim');
    lease?.release();
  });
});

describe('UT-2814 AiService の導入の源とガイドの口', () => {
  it('a. 源を LocalAdmin へ渡す。b. ガイドの口の値をそのまま返す。c. 口が無ければ unsupported。d. 同梱の版を AiStatus へ写す', async () => {
    const openGuide = vi.fn(async () => ({ ok: false as const, error: { kind: 'notFound' as const } }));
    const { service, admin } = makeService({ deps: { openGuide } });
    const a = admin as FakeAdmin;
    expect(await service.install('install', 'bundled')).toEqual({ ok: true, value: undefined });
    expect(a.install).toHaveBeenLastCalledWith('install', 'bundled');
    await service.install('update');
    expect(a.install).toHaveBeenLastCalledWith('update', 'file');
    expect(await service.openGuide()).toEqual({ ok: false, error: { kind: 'notFound' } });
    expect(openGuide).toHaveBeenCalledTimes(1);
    expect(await makeService().service.openGuide()).toEqual({ ok: false, error: { kind: 'unsupported' } });
    a.set({ bundledVersion: '0.2.0' });
    expect(service.status().bundledVersion).toBe('0.2.0');
    expect(makeService({ admin: null }).service.status().bundledVersion).toBeNull();
  });
});
