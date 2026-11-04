// inference-provider.ts の列挙と checkRequest(詳細設計 §15.17.2)。偽の推論の口 fake-provider.ts が口の約束を満たすことも確かめる。
import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  BIM_FIT_LIMITS, BIM_OBJECTS_LIMITS, type BimFitHeader, type BimObjectsHeader, type ExportMember, FAILURE_KINDS, type InputOpenRequest, type JobEvent, type JobRequest, REQUEST_KINDS, checkInputOpen, checkRequest, laneOf,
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
    expect([...REQUEST_KINDS]).toEqual(['segment', 'translate', 'plateDetect', 'readText', 'meshBuild', 'panoDepth', 'meshCompare', 'meshLod', 'bimFit', 'ifcExport', 'glbExport', 'bimObjects']);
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
    expect([...REQUEST_KINDS]).toEqual(['segment', 'translate', 'plateDetect', 'readText', 'meshBuild', 'panoDepth', 'meshCompare', 'meshLod', 'bimFit', 'ifcExport', 'glbExport', 'bimObjects']);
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

describe('UT-2251 要求の種類に bimFit・ifcExport・glbExport を足し、通り道は cpu・tier なし、bimFit の上限は checkInputOpen・書き出しの上限は checkRequest', () => {
  const limits = { faceSizeMax: 1008, facesPerJobMax: 6, wordMax: 64, sentenceMax: 500, readTextLongSideMax: 1600 };
  const caps = { requestKinds: ['bimFit', 'ifcExport', 'glbExport'] as const, methods: [] as const, limits };
  const header = (points: number, panoramas: number): BimFitHeader => ({
    version: 1,
    origin: [0, 0, 0],
    range: { center: [0, 0, 0], size: [1, 1, 1], yaw: 0 },
    labelKinds: [],
    conditions: {},
    panoramas: Array.from({ length: panoramas }, (_, i) => ({ imageId: i, position: [0, 0, 0] as const })),
    threads: 4,
    points: { count: points, format: 1 },
    blobs: [],
  });
  const open = (points: number, panoramas: number): InputOpenRequest => ({ requestId: 'b', kind: 'bimFit', header: header(points, panoramas), totalBytes: 1 });
  const member: ExportMember = { id: '00000000-0000-4000-8000-000000000001', kind: 'wall', params: {}, state: 'approved', confidence: 1, defaultThickness: false, external: { plateRecordId: null, equipmentKey: null, poiId: null } };
  const members = (n: number): ExportMember[] => Array.from({ length: n }, () => member);

  it('UT-2251 a 3 つの種類の laneOf は cpu', () => {
    for (const kind of ['bimFit', 'ifcExport', 'glbExport'] as const) expect(laneOf({ kind }), kind).toBe('cpu');
  });

  it('UT-2251 b・c 点 3,000 万・パノラマ 10,000 件ちょうどは通り、超えれば bimInput。d 能力に bimFit が無ければ requestKind', () => {
    expect(BIM_FIT_LIMITS).toMatchObject({ pointsMax: 30_000_000, panoramasMax: 10_000, exportMembersMax: 10_000 });
    expect(checkInputOpen(caps, open(30_000_000, 10_000))).toBeNull();
    expect(checkInputOpen(caps, open(30_000_001, 0))).toBe('bimInput');
    expect(checkInputOpen(caps, open(1, 10_001))).toBe('bimInput');
    expect(checkInputOpen({ ...caps, requestKinds: ['ifcExport', 'glbExport'] }, open(1, 0))).toBe('requestKind');
  });

  it('UT-2251 e 書き出しの部材 10,000 件は通り、10,001 件は bimInput', () => {
    const ifc = (n: number): JobRequest => ({ requestId: 'i', kind: 'ifcExport', payload: { members: members(n), objects: [], storeys: [], siteName: 's', guids: {}, names: {} } });
    const glb = (n: number): JobRequest => ({ requestId: 'g', kind: 'glbExport', payload: { members: members(n), objects: [], names: {}, colors: {} } });
    expect(checkRequest(caps, ifc(10_000))).toBeNull();
    expect(checkRequest(caps, ifc(10_001))).toBe('bimInput');
    expect(checkRequest(caps, glb(10_000))).toBeNull();
    expect(checkRequest(caps, glb(10_001))).toBe('bimInput');
    expect(checkRequest({ ...caps, requestKinds: ['bimFit'] }, glb(1))).toBe('requestKind');
    // bimFit は submit で送らない。
    expect(checkRequest(caps, { kind: 'bimFit' })).toBe('requestKind');
  });

  it('UT-2251 f 3 つの種類の要求の型は tier のキーを持たない', () => {
    type Ifc = Extract<JobRequest, { kind: 'ifcExport' }>;
    type Glb = Extract<JobRequest, { kind: 'glbExport' }>;
    type Fit = Extract<InputOpenRequest, { kind: 'bimFit' }>;
    expectTypeOf<'tier' extends keyof Ifc ? true : false>().toEqualTypeOf<false>();
    expectTypeOf<'tier' extends keyof Glb ? true : false>().toEqualTypeOf<false>();
    expectTypeOf<'tier' extends keyof Fit ? true : false>().toEqualTypeOf<false>();
    // 比べ: 切り出しは tier を持つ。
    expectTypeOf<'tier' extends keyof Extract<JobRequest, { kind: 'segment' }> ? true : false>().toEqualTypeOf<true>();
  });
});

describe('UT-2652 REQUEST_KINDS・InputKind に bimObjects(cpu・tier なし)を足し、checkInputOpen が形・モード・件数を確かめる', () => {
  const limits = { faceSizeMax: 1008, facesPerJobMax: 6, wordMax: 64, sentenceMax: 500, readTextLongSideMax: 1600 };
  const caps = { requestKinds: ['bimFit', 'ifcExport', 'glbExport', 'bimObjects'] as const, methods: [] as const, limits };
  const box = { center: [0, 0, 0] as const, size: [1, 1, 1] as const, yaw: 0 };
  const target = (i: number) => ({ id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, box, blob: `glb-${i}` });
  const member = { id: '00000000-0000-4000-8000-0000000000aa', kind: 'wall' as const, params: {}, defaultThickness: false };
  const header = (over: Partial<BimObjectsHeader> = {}): BimObjectsHeader => ({
    version: 1,
    origin: [0, 0, 0],
    mode: 'run',
    range: box,
    members: [member],
    labels: [],
    conditions: {},
    panoramas: [],
    threads: 1,
    points: { count: 10, format: 2 },
    blobs: [],
    ...over,
  });
  const open = (h: BimObjectsHeader): InputOpenRequest => ({ requestId: 'o', kind: 'bimObjects', header: h, totalBytes: 1 });
  const without = (h: BimObjectsHeader, key: 'range' | 'plane'): BimObjectsHeader => {
    const { [key]: _drop, ...rest } = h;
    return rest as BimObjectsHeader;
  };

  it('UT-2652 a laneOf は cpu', () => {
    expect(REQUEST_KINDS).toContain('bimObjects');
    expect(laneOf({ kind: 'bimObjects' })).toBe('cpu');
  });
  it('UT-2652 b 能力に bimObjects が無ければ requestKind', () => {
    expect(checkInputOpen({ ...caps, requestKinds: ['bimFit'] }, open(header()))).toBe('requestKind');
    expect(checkInputOpen(caps, open(header()))).toBeNull();
  });
  it('UT-2652 c points.format 1・d run に range なしは bimInput', () => {
    expect(checkInputOpen(caps, open(header({ points: { count: 10, format: 1 as unknown as 2 } })))).toBe('bimInput');
    expect(checkInputOpen(caps, open(without(header(), 'range')))).toBe('bimInput');
  });
  it('UT-2652 e join の targets 1・2・20・21 件', () => {
    const join = (n: number) => open(without(header({ mode: 'join', targets: Array.from({ length: n }, (_, i) => target(i)) }), 'range'));
    expect(BIM_OBJECTS_LIMITS).toMatchObject({ joinMin: 2, joinMax: 20 });
    expect(checkInputOpen(caps, join(1))).toBe('bimInput');
    expect(checkInputOpen(caps, join(2))).toBeNull();
    expect(checkInputOpen(caps, join(20))).toBeNull();
    expect(checkInputOpen(caps, join(21))).toBe('bimInput');
  });
  it('UT-2652 f split の targets 2 件・plane なしは bimInput', () => {
    const plane = { point: [0, 0, 0] as const, normal: [1, 0, 0] as const };
    const split = (n: number, withPlane: boolean) =>
      open(without(header({ mode: 'split', targets: Array.from({ length: n }, (_, i) => target(i)), ...(withPlane ? { plane } : {}) }), 'range'));
    expect(checkInputOpen(caps, split(1, true))).toBeNull();
    expect(checkInputOpen(caps, split(2, true))).toBe('bimInput');
    expect(checkInputOpen(caps, split(1, false))).toBe('bimInput');
  });
  it('UT-2652 g members 10,000・10,001 件、h labels 255・256 件、i 点 30,000,000・30,000,001', () => {
    const ms = (n: number) => Array.from({ length: n }, () => member);
    const ls = (n: number) => Array.from({ length: n }, (_, i) => ({ no: i + 1, name: 'x' }));
    expect(checkInputOpen(caps, open(header({ members: ms(10_000) })))).toBeNull();
    expect(checkInputOpen(caps, open(header({ members: ms(10_001) })))).toBe('bimInput');
    expect(checkInputOpen(caps, open(header({ labels: ls(255) })))).toBeNull();
    expect(checkInputOpen(caps, open(header({ labels: ls(256) })))).toBe('bimInput');
    expect(checkInputOpen(caps, open(header({ points: { count: 30_000_000, format: 2 } })))).toBeNull();
    expect(checkInputOpen(caps, open(header({ points: { count: 30_000_001, format: 2 } })))).toBe('bimInput');
  });
  it('UT-2652 j JobRequest・InputOpenRequest の bimObjects は tier のキーを持たない', () => {
    type Obj = Extract<InputOpenRequest, { kind: 'bimObjects' }>;
    expectTypeOf<'tier' extends keyof Obj ? true : false>().toEqualTypeOf<false>();
    // submit では送らない(入力を分けて送る種類)。
    expect(checkRequest(caps, { kind: 'bimObjects' })).toBe('requestKind');
  });
});
