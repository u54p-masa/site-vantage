// run-lock.ts と ai-service.ts の錠(詳細設計 §16.1.4、機能設計 §15.12)。プレートの読み取りの側(PlateService)は同じ RunLock を直接取って模す。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LABEL_LEASE_MS, plateAvailability } from '../../../src/main/ai/ai-service.ts';
import { RunLock } from '../../../src/main/ai/run-lock.ts';
import type { AiStatus } from '../../../src/shared/ai-api.ts';
import { flushAll, makeService, prepareReq, segmentReq } from './ai-service-harness.ts';
import { FakeProvider, failureResult, fakeCapabilities } from './fake-provider.ts';

// 切り出しの結果のまとめ(face-merge.ts の実物)は重い(ai-service.test.ts と同じ)。
vi.setConfig({ testTimeout: 120_000 });

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const lastStatus = (sent: { channel: string; payload: unknown }[]): AiStatus => sent.filter((e) => e.channel === 'ai:changed').at(-1)!.payload as AiStatus;

describe('UT-1927 実行の錠は AI のラベル付けとプレートの読み取りを 1 つずつにし、終わり方によらず返る', () => {
  it('a プレートの読み取りが持つ間の ai:prepare は busy、b AI のラベル付けが持つ間はプレートの側が取れない', async () => {
    const lock = new RunLock();
    const { service, sent } = makeService({ deps: { lock } });
    // a.
    const plate = lock.acquire('plate')!;
    expect(service.status().running).toBe('plate');
    expect(lastStatus(sent).running).toBe('plate');
    expect(await service.prepare(prepareReq('chair'))).toEqual({ ok: false, error: { kind: 'busy', owner: 'plate' } });
    expect(await service.segmentPano(segmentReq())).toEqual({ ok: false, error: { kind: 'busy', owner: 'plate' } });
    expect(lock.owner()).toBe('plate');
    // c. 終わり方によらず(commit の成功・取り消し・止める失敗・discard は PlateService が同じ release を呼ぶ)返れば ai:prepare が通る。
    plate.release();
    expect(service.status().running).toBeNull();
    expect((await service.prepare(prepareReq('chair'))).ok).toBe(true);
    // b.
    expect(service.status().running).toBe('label');
    expect(lastStatus(sent).running).toBe('label');
    expect(lock.acquire('plate')).toBeNull();
  });

  it('c AI のラベル付けは保存の成功・取り消し・止める失敗・サイトを閉じる・猶予の切れで返し、d 保存の失敗では持ち続ける', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const lock = new RunLock();
    const provider = new FakeProvider();
    const { service, labels } = makeService({ provider, deps: { lock } });
    const record = {} as never;
    // 保存の成功。
    expect((await service.prepare(prepareReq('chair'))).ok).toBe(true);
    expect(lock.owner()).toBe('label');
    expect((await service.segmentPano(segmentReq())).ok).toBe(true);
    expect(lock.owner()).toBe('label');
    expect((await service.labelsSave({ handle: 1, record, points: new Uint8Array(1), replaceId: null })).ok).toBe(true);
    expect(lock.owner()).toBeNull();
    // d. 保存の失敗では保存し直すか猶予が切れるまで持つ。
    expect((await service.prepare(prepareReq('chair'))).ok).toBe(true);
    labels.save.mockResolvedValueOnce({ ok: false, error: { kind: 'diskError' } } as never);
    expect((await service.labelsSave({ handle: 1, record, points: new Uint8Array(1), replaceId: null })).ok).toBe(false);
    expect(lock.owner()).toBe('label');
    expect(lock.acquire('plate')).toBeNull();
    // 猶予の切れ(全部を飛ばした・見つからなかったは main に届かない)。
    await vi.advanceTimersByTimeAsync(LABEL_LEASE_MS - 1);
    expect(lock.owner()).toBe('label');
    await vi.advanceTimersByTimeAsync(1);
    expect(lock.owner()).toBeNull();
    // 止める失敗(inference)。
    expect((await service.prepare(prepareReq('chair'))).ok).toBe(true);
    provider.script = () => failureResult('resource', 'gpuMemory');
    expect(await service.segmentPano(segmentReq())).toEqual({ ok: false, error: { kind: 'inference', reason: 'gpuMemory' } });
    expect(lock.owner()).toBeNull();
    // 飛ばす(skipped)では持ち続ける。
    expect((await service.prepare(prepareReq('chair'))).ok).toBe(true);
    provider.script = (req) => (req.kind === 'segment' ? { ok: true, kind: 'segment', value: { faces: req.payload.faces.map((f) => ({ face: f.face, status: 'timeout', objects: [], boxesInvalid: 0, boxesOverLimit: 0 })), tier: 2, precision: 'bf16', models: [] } } : 'hold');
    expect(await service.segmentPano(segmentReq())).toEqual({ ok: false, error: { kind: 'skipped', reason: 'faceTimeout' } });
    expect(lock.owner()).toBe('label');
    // 取り消し。
    provider.script = () => 'hold';
    const seg = service.segmentPano(segmentReq({ requestId: 7 }));
    await vi.waitFor(() => expect(provider.heldJobs().length).toBeGreaterThan(0));
    expect((await service.cancel(7)).ok).toBe(true);
    expect(lock.owner()).toBeNull();
    expect(await seg).toEqual({ ok: false, error: { kind: 'aborted' } });
    // サイトを閉じる・ログイン状態の喪失。
    provider.script = () => failureResult('cancelled');
    for (const end of [() => service.siteClosed(), () => service.sessionLost()]) {
      service.siteOpened({ handle: 1, scope: { instanceUrl: 'https://x.example', siteId: 42 }, source: { datasetViews: () => [] } as never });
      expect((await service.prepare(prepareReq('chair'))).ok).toBe(true);
      expect(lock.owner()).toBe('label');
      end();
      expect(lock.owner()).toBeNull();
    }
  });

  it('使えない・空きが足りない ai:prepare は錠を返し、続けての ai:prepare は錠を取り直す', async () => {
    const lock = new RunLock();
    const owners: (string | null)[] = [];
    lock.onChanged((o) => owners.push(o));
    const { service } = makeService({ deps: { lock }, freeBytes: 0 });
    expect(await service.prepare(prepareReq('chair'))).toMatchObject({ ok: false, error: { kind: 'inference', reason: 'disk' } });
    expect(lock.owner()).toBeNull();
    const ok = makeService({ deps: { lock } }).service;
    expect((await ok.prepare(prepareReq('chair'))).ok).toBe(true);
    // 同じ AI のラベル付けの次の実行は、持ったまま通る(錠を知らせ直さない)。
    expect((await ok.prepare(prepareReq('chair'))).ok).toBe(true);
    expect(owners).toEqual(['label', null, 'label']);
    await ok.shutdown();
    expect(lock.owner()).toBeNull();
  });
});

describe('UT-W1062 run-lock.ts と ai-service.ts の足した分岐', () => {
  it('持ち主でない側の返し・2 回の返しは何もしない', () => {
    const lock = new RunLock();
    const seen: (string | null)[] = [];
    const off = lock.onChanged((o) => seen.push(o));
    expect(lock.owner()).toBeNull();
    const a = lock.acquire('label')!;
    expect(a.owner).toBe('label');
    expect(a.held).toBe(true);
    expect(lock.acquire('label')).toBeNull();
    expect(lock.acquire('plate')).toBeNull();
    a.release();
    expect(a.held).toBe(false);
    const b = lock.acquire('plate')!;
    // 前の持ち主の返し(2 回目)は今の持ち主の錠を返さない。
    a.release();
    expect(lock.owner()).toBe('plate');
    b.release();
    b.release();
    expect(lock.owner()).toBeNull();
    expect(seen).toEqual(['label', null, 'plate', null]);
    off();
    lock.acquire('label');
    expect(seen).toHaveLength(4);
  });

  it('猶予が満ちたときに要求が実行中なら測り直す', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const lock = new RunLock();
    const provider = new FakeProvider({ script: () => 'hold' });
    const { service } = makeService({ provider, deps: { lock } });
    const seg = service.segmentPano(segmentReq());
    await vi.waitFor(() => expect(provider.heldJobs()).toHaveLength(1));
    await vi.advanceTimersByTimeAsync(LABEL_LEASE_MS);
    expect(lock.owner()).toBe('label');
    provider.complete(provider.heldJobs()[0]!, failureResult('resource'));
    expect((await seg).ok).toBe(false);
    expect(lock.owner()).toBeNull();
  });

  it('AiStatus の plates の各理由の組', () => {
    const caps = fakeCapabilities();
    expect(plateAvailability(null, false, [])).toEqual({ usable: false, reasons: [], ocr: { installed: false, version: null } });
    expect(plateAvailability(caps, true, [])).toEqual({ usable: true, reasons: [], ocr: { installed: true, version: '3.1.0' } });
    // 使えない AI の判定はその理由を写す。
    expect(plateAvailability({ ...caps, available: false, readers: [] }, false, ['lowMemory']).reasons).toEqual(['lowMemory']);
    expect(plateAvailability({ ...caps, available: false, readers: [], ocr: { installed: true, ok: false, version: '3.1.0' } }, false, ['lowMemory']).reasons).toEqual(['lowMemory', 'ocrBroken']);
    // readText が無い・vlm が無い。
    expect(plateAvailability({ ...caps, requestKinds: ['segment', 'translate', 'plateDetect'] }, true, []).reasons).toEqual(['noSentence']);
    expect(plateAvailability({ ...caps, readers: ['ocr'] }, true, []).reasons).toEqual(['noSentence']);
    // ocr の状態を持たない実装は readers で決める。
    const { ocr: _ocr, ...bare } = caps;
    expect(plateAvailability(bare, true, [])).toEqual({ usable: true, reasons: [], ocr: { installed: true, version: null } });
    expect(plateAvailability({ ...bare, readers: ['vlm'] }, true, [])).toEqual({ usable: false, reasons: ['ocrNotInstalled'], ocr: { installed: false, version: null } });
    // 導入済みで調べは通ったが、読み手に出ていない。
    expect(plateAvailability({ ...caps, readers: ['vlm'] }, true, []).reasons).toEqual(['ocrBroken']);
  });
});
