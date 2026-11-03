// inference-provider.ts の列挙と checkRequest(詳細設計 §15.17.2)。偽の推論の口 fake-provider.ts が口の約束を満たすことも確かめる。
import { describe, expect, it } from 'vitest';
import {
  FAILURE_KINDS, type InputOpenRequest, type JobEvent, type JobRequest, REQUEST_KINDS, checkInputOpen, checkRequest, laneOf,
} from '../../../../src/main/ai/provider/inference-provider.ts';
import { FakeProvider, failureResult, fakeCapabilities, segmentResult } from '../fake-provider.ts';

const face = (n: number) => ({ face: n, rgb: new Uint8Array(0) });
const seg = (over: Partial<{ method: 'word' | 'sentence'; text: string; faceSize: number; faces: number }> = {}): JobRequest => ({
  requestId: '00000000-0000-4000-8000-000000000001',
  kind: 'segment',
  tier: 2,
  payload: { method: over.method ?? 'word', text: over.text ?? 'chair', threshold: 0.5, faceSize: over.faceSize ?? 1008, faces: Array.from({ length: over.faces ?? 6 }, (_, i) => face(i)) },
});

describe('inference-provider.ts', () => {
  it('UT-1628 要求の種類と失敗の種別は列挙で持ち、checkRequest は能力に無い種類・方式と上限を超える要求を拒む', () => {
    expect([...REQUEST_KINDS]).toEqual(['segment', 'translate', 'plateDetect', 'readText', 'meshBuild', 'panoDepth', 'meshCompare', 'meshLod']);
    expect([...FAILURE_KINDS]).toEqual(['cancelled', 'unavailable', 'badResponse', 'resource', 'authRequired', 'rateLimited', 'quotaExceeded']);
    const caps = { requestKinds: ['segment'] as const, methods: ['word', 'sentence'] as const, limits: { faceSizeMax: 1008, facesPerJobMax: 6, wordMax: 64, sentenceMax: 500, readTextLongSideMax: 1600 } };
    // a. segment の語・6 面。
    expect(checkRequest(caps, seg())).toBeNull();
    // b. translate。
    expect(checkRequest(caps, { requestId: 'u', kind: 'translate', tier: 2, payload: { text: '消火器' } })).toBe('requestKind');
    // c. 面 7 枚。
    expect(checkRequest(caps, seg({ faces: 7 }))).toBe('faceCount');
    // d. faceSize 1,009。
    expect(checkRequest(caps, seg({ faceSize: 1009 }))).toBe('faceSize');
    // e. 語 65 字(64 字は通る)。
    expect(checkRequest(caps, seg({ text: 'a'.repeat(65) }))).toBe('textLength');
    expect(checkRequest(caps, seg({ text: 'a'.repeat(64) }))).toBeNull();
    // f. methods から sentence を外して文の指示。
    expect(checkRequest({ ...caps, methods: ['word'] }, seg({ method: 'sentence', text: 'a red chair' }))).toBe('method');
    // 文の指示は sentenceMax まで(文字の数で数える)。
    expect(checkRequest(caps, seg({ method: 'sentence', text: 'あ'.repeat(500) }))).toBeNull();
    expect(checkRequest(caps, seg({ method: 'sentence', text: 'あ'.repeat(501) }))).toBe('textLength');
  });

  it('偽の推論の口は口の約束を満たす(冪等な投入・知らない ID・結果の受け取りで控えが消える)', async () => {
    const p = new FakeProvider({ script: (req, i) => (i === 0 ? segmentResult(req, { statuses: { 2: 'badFormat' } }) : 'hold') });
    const events: JobEvent[] = [];
    p.onJob((e) => events.push(e));
    const r1 = await p.submit(seg());
    expect(await p.submit(seg())).toEqual(r1);
    expect(p.submitted).toHaveLength(1);
    await Promise.resolve();
    expect(events.map((e) => e.state)).toEqual(['queued', 'running', 'done']);
    const res = await p.result(r1.jobId);
    expect(res.ok && res.kind === 'segment' && res.value.faces[2]?.status).toBe('badFormat');
    expect(await p.status(r1.jobId)).toEqual({ state: 'unknown' });
    const r2 = await p.submit({ ...seg(), requestId: 'u2' });
    await Promise.resolve();
    expect(await p.status(r2.jobId)).toMatchObject({ state: 'running' });
    p.complete(r2.jobId, failureResult('unavailable', 'wslNetwork'));
    expect(await p.result(r2.jobId)).toEqual({ ok: false, failure: 'unavailable', reason: 'wslNetwork' });
    expect((await p.capabilities('auto')).limits).toEqual(fakeCapabilities().limits);
  });

  it('UT-2059 REQUEST_KINDS と laneOf と checkRequest・checkInputOpen に meshBuild・panoDepth・meshCompare を足す', () => {
    const meshBuild = { inputBytesMax: 4 * 1024 ** 3, pointsMax: 50_000_000, panoramasMax: 200, concurrentMax: 1 };
    const limits = { faceSizeMax: 1008, facesPerJobMax: 6, wordMax: 64, sentenceMax: 500, readTextLongSideMax: 1600, meshBuild };
    const caps = { requestKinds: ['segment', 'translate', 'meshBuild', 'panoDepth', 'meshCompare'] as const, methods: ['word', 'sentence'] as const, limits };
    const cmp = (faces: number, size = 1008): JobRequest => ({
      requestId: 'c',
      kind: 'meshCompare',
      tier: 2,
      payload: { faceSize: size, faces: Array.from({ length: faces }, (_, i) => ({ face: i, photo: new Uint8Array(size * size * 3), render: new Uint8Array(size * size * 3) })) },
    });
    const depth = (width: number): JobRequest => ({ requestId: 'd', kind: 'panoDepth', tier: 2, payload: { rgb: new Uint8Array(width * 1024 * 3), width, height: 1024 } });
    const open = (points: number, panoramas: number, totalBytes: number): InputOpenRequest => ({ requestId: 'm', kind: 'meshBuild', header: { points: { count: points }, panoramas: Array.from({ length: panoramas }, () => ({})) }, totalBytes });
    // a. 通り道。
    expect([...REQUEST_KINDS]).toEqual(['segment', 'translate', 'plateDetect', 'readText', 'meshBuild', 'panoDepth', 'meshCompare', 'meshLod']);
    expect(laneOf({ kind: 'meshBuild' })).toBe('cpu');
    for (const kind of ['panoDepth', 'meshCompare', 'segment', 'translate'] as const) expect(laneOf({ kind }), kind).toBe('gpu');
    // b. 見出しの点の数・パノラマの数・入力の大きさの上限ちょうどと 1 超え。
    expect(checkInputOpen(caps, open(50_000_000, 200, 4 * 1024 ** 3))).toBeNull();
    expect(checkInputOpen(caps, open(50_000_001, 200, 1))).toBe('meshInput');
    expect(checkInputOpen(caps, open(1, 201, 1))).toBe('meshInput');
    expect(checkInputOpen(caps, open(1, 1, 4 * 1024 ** 3 + 1))).toBe('meshInput');
    // c. meshCompare の面 7・大きさ 1,007。6 面の 1,008 は通る。
    expect(checkRequest(caps, cmp(6))).toBeNull();
    expect(checkRequest(caps, cmp(7))).toBe('faceCount');
    expect(checkRequest(caps, cmp(6, 1007))).toBe('faceSize');
    // d. panoDepth の width 2,047。
    expect(checkRequest(caps, depth(2048))).toBeNull();
    expect(checkRequest(caps, depth(2047))).toBe('depthSize');
    // e. meshBuild を submit で投入する形は拒む。
    expect(checkRequest(caps, { kind: 'meshBuild' })).toBe('requestKind');
    // f. limits.meshBuild が null、能力に meshBuild が無い。
    expect(checkInputOpen({ ...caps, limits: { ...limits, meshBuild: null } }, open(1, 1, 1))).toBe('requestKind');
    expect(checkInputOpen({ ...caps, requestKinds: ['segment'] }, open(1, 1, 1))).toBe('requestKind');
    expect(checkRequest({ ...caps, requestKinds: ['segment'] }, depth(2048))).toBe('requestKind');
  });
});
