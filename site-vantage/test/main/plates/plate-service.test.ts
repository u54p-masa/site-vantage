// plate-service.ts と plate-ipc.ts(詳細設計 §16.9・§16.12・§16.3・§16.10)。推論の口は偽の FakeProvider、パノラマの worker は偽の PanoWorkerPort、
// サイトは PinSource の使う口だけの偽(ai-service-harness.ts の fakeSource)。保存は実物の PlateStore を同じスレッドの handleDbMessage で流し、
// 作業の置き場とグループの定義は一時のフォルダの実物(PlateWork・PlateGroups)、CSV は実物の CsvFileWriter で書く。
import { EventEmitter } from 'node:events';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { open, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { IpcMainInvokeEvent, WebContents } from 'electron';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PanoWorkerPort } from '../../../src/main/ai/ai-service.ts';
import type { PanoRequest, PanoResponse } from '../../../src/main/ai/pano-protocol.ts';
import type { JobRequest, JobResult } from '../../../src/main/ai/provider/inference-provider.ts';
import { RunLock } from '../../../src/main/ai/run-lock.ts';
import { CsvFileWriter, type CsvFileSystem } from '../../../src/main/plates/plate-csv.ts';
import { createDbState, handleDbMessage, type DbRequest } from '../../../src/main/plates/plate-db-core.ts';
import { PlateGroups } from '../../../src/main/plates/plate-groups.ts';
import { registerPlateIpc } from '../../../src/main/plates/plate-ipc.ts';
import { PlateService, csvFileName, type PlateServiceDeps } from '../../../src/main/plates/plate-service.ts';
import { PlateStore, type DbWorkerPort } from '../../../src/main/plates/plate-store.ts';
import { PlateWork } from '../../../src/main/plates/plate-work.ts';
import type { AiStatus } from '../../../src/shared/ai-api.ts';
import { FACE_SIZE } from '../../../src/shared/pano-geometry.ts';
import {
  PLATE_CHANNELS as C, PLATE_LIMITS, type ClusterResult, type CropInfo, type PlateAvailability, type PlateChanged, type PlateCommitRequest, type PlaneShape, type Reading, type Sighting,
} from '../../../src/shared/plate-api.ts';
import type { Result } from '../../../src/shared/result.ts';
import { flushAll, fakeSource, imageRow } from '../ai/ai-service-harness.ts';
import { FakeProvider, failureResult, fakeCapabilities, plateDetectResult, readTextResult } from '../ai/fake-provider.ts';
import { fakeIpcMain } from '../fake-electron.ts';
import { INSTANCE_ID, INSTANCE_URL, sql, useTmp } from './plate-fixture.ts';

vi.setConfig({ testTimeout: 60_000 });
const tmp = useTmp();
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const GIB = 1024 ** 3;
const SITE_ID = 42;
const FACE_RGB = FACE_SIZE * FACE_SIZE * 3;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const COND = { radius: 8, fine: false, readCount: 2, mergeDistanceCm: 30 };

/** 同じスレッドで handleDbMessage を流す偽の worker(DbWorkerPort の形だけ)。 */
class InProcessDb extends EventEmitter implements DbWorkerPort {
  readonly state = createDbState();
  postMessage(message: DbRequest): void {
    setImmediate(() => handleDbMessage(this.state, structuredClone(message), (reply) => this.emit('message', structuredClone(reply))));
  }
  async terminate(): Promise<number> {
    return 0;
  }
}

/** 偽のパノラマの worker。plateFaces は面の画像を、plateMerge は面のプレートごとに写り 1 つを、plateCrop は決めた JPEG を返す。 */
class FakePanoWorker implements PanoWorkerPort {
  readonly posted: PanoRequest[] = [];
  /** 真なら plateFaces に答えない。 */
  holdFaces = false;
  /** plateFaces で返す面の数を替える(足りない応答)。 */
  facesOverride: number | null = null;
  unreadable: 'far' | null = null;
  readonly #listeners = new Map<string, ((v: unknown) => void)[]>();
  postMessage(message: PanoRequest): void {
    this.posted.push(message);
    const reply = (r: PanoResponse): void => void queueMicrotask(() => this.emit('message', r));
    if (message.type === 'plateFaces') {
      if (this.holdFaces) return;
      const n = this.facesOverride ?? (message.fine ? 24 : 6);
      reply({ type: 'plateFaces', requestId: message.requestId, faces: Array.from({ length: n }, () => new Uint8Array(FACE_RGB)) });
    } else if (message.type === 'plateMerge') {
      const sightings = message.faces.flatMap((f) =>
        f.plates.map((p) => ({ extentRle: { y0: 100, rows: [[f.face * 10, f.face * 10 + 5]] }, angularBox: { x0: f.face * 10, x1: f.face * 10 + 5, y0: 100, y1: 101 }, candidates: p.candidates, edgeCut: false })),
      );
      reply({ type: 'plateMerged', requestId: message.requestId, sightings });
    } else if (message.type === 'plateCrop') {
      const u = this.unreadable;
      reply({
        type: 'plateCropped',
        requestId: message.requestId,
        crops: message.items.map((i) => ({
          cropId: i.cropId, apparentPx: 80, viewAngleDeg: 10, distance: 2, unreadable: u, width: u === null ? 4 : 0, height: u === null ? 2 : 0,
          crop: u === null ? new Uint8Array([0xff, 0xd8, 1, 0xff, 0xd9]) : null, context: u === null ? new Uint8Array([0xff, 0xd8, 2, 0xff, 0xd9]) : null, outline: u === null ? [[0, 0], [4, 0], [4, 2], [0, 2]] : null,
        })),
      });
    }
  }
  on(event: 'message' | 'error' | 'exit', listener: (value: unknown) => void): this {
    this.#listeners.set(event, [...(this.#listeners.get(event) ?? []), listener]);
    return this;
  }
  emit(event: string, value: unknown): void {
    for (const l of this.#listeners.get(event) ?? []) l(value);
  }
  async terminate(): Promise<number> {
    return 0;
  }
}

const USABLE: PlateAvailability = { usable: true, reasons: [], ocr: { installed: true, version: '1.2.3' } };

function aiStatus(plates: PlateAvailability = USABLE): AiStatus {
  return {
    provider: 'local', installed: true, version: '1.2.3', judgement: 'usable', reasons: [], modes: ['word', 'sentence'], tiers: [1, 2], autoTier: 2, tier: 2, tierFallback: [],
    process: { state: 'idle' }, form: 'native', precision: 'bf16', gpu: null, models: [], tokenSaved: false, job: null, notices: [], running: null, plates, mesh: { variant: 'gpu', meshing: { usable: true }, holes: { usable: true }, mask: { usable: true }, pointing: { usable: true }, reasons: [], notices: [] }, bim: { usable: true, reasons: [], objects: { available: true, reasons: [] } }, bundledVersion: null,
  };
}

/** 既定の筋書き: plateDetect は面ごとにプレート 1 つ(face 0 だけ)、readText は読み手ごとの決めた行。 */
const defaultScript = (req: JobRequest): JobResult | 'hold' => {
  if (req.kind === 'plateDetect') return plateWithFirst(req);
  if (req.kind === 'readText') return readTextResult(req, { lines: ['AB-123'] });
  return 'hold';
};

/** 最初の面にだけプレート 1 つ。 */
function plateWithFirst(req: JobRequest): JobResult {
  const r = plateDetectResult(req, { plates: 1 });
  if (!r.ok || r.kind !== 'plateDetect') return r;
  return { ...r, value: { ...r.value, faces: r.value.faces.map((f) => (f.face === 0 ? f : { ...f, plates: [] })) } };
}

interface HarnessOptions {
  readonly plates?: PlateAvailability;
  readonly free?: number;
  readonly caps?: ReturnType<typeof fakeCapabilities>;
  readonly csvFs?: CsvFileSystem;
  readonly csvPath?: (name: string) => Promise<string | null>;
  readonly images?: readonly Record<string, unknown>[];
}

function harness(o: HarnessOptions = {}) {
  const userData = tmp();
  const provider = new FakeProvider({ caps: o.caps ?? fakeCapabilities(), script: defaultScript });
  const lock = new RunLock();
  const groups = new PlateGroups({ userData });
  const db = new InProcessDb();
  const store = new PlateStore({ userData, createWorker: () => db });
  const work = new PlateWork(userData);
  const workers: FakePanoWorker[] = [];
  const sent: PlateChanged[] = [];
  const csvNames: string[] = [];
  const site = fakeSource(o.images);
  const deps: PlateServiceDeps = {
    provider,
    lock,
    aiStatus: () => aiStatus(o.plates),
    capabilities: async () => o.caps ?? fakeCapabilities(),
    groups,
    store,
    work,
    createWorker: () => {
      const w = new FakePanoWorker();
      workers.push(w);
      return w;
    },
    decodeJpeg: async () => ({ width: 4, height: 2, rgb: new Uint8Array(24).fill(9) }),
    freeDiskBytes: async () => o.free ?? 100 * GIB,
    send: (_ch, payload) => void sent.push(payload),
    pickGroupsSavePath: async () => join(userData, 'groups-out.json'),
    pickGroupsOpenPath: async () => null,
    pickCsvPath: async (name) => {
      csvNames.push(name);
      return o.csvPath === undefined ? join(userData, name) : o.csvPath(name);
    },
    openCsv: (path, lang) => CsvFileWriter.open(path, lang, o.csvFs),
    language: () => 'ja',
    now: () => Date.UTC(2026, 10, 3, 3, 0, 0),
  };
  const service = new PlateService(deps);
  const openSite = (handle = 1) => service.siteOpened({ handle, instanceId: INSTANCE_ID, scope: { instanceUrl: INSTANCE_URL, siteId: SITE_ID }, source: site.source });
  openSite();
  const dbPath = join(userData, 'plates', 'db', INSTANCE_ID, `${SITE_ID}.sqlite`);
  const workDir = (runId: string) => join(userData, 'plates', 'work', runId);
  return { userData, provider, lock, groups, store, work, workers, sent, csvNames, site, service, deps, openSite, dbPath, workDir, db };
}

type H = ReturnType<typeof harness>;
const prepareReq = (over: Partial<{ handle: number; groupIds: string[]; count: number }> = {}) => ({ handle: 1, groupIds: ['room-sign'], count: 2, conditions: COND, ...over });
const shapeOf = (x: number): PlaneShape => ({ kind: 'plane', center: [x, 5, 1.5], n: [0, -1, 0], e1: [1, 0, 0], e2: [0, 0, 1], w: 0.3, h: 0.15, fitted: true });

/** 準備 → パノラマ 10 の探す → 切り出し、まで進める。 */
async function upToCrop(h: H, imageId = 10, requestId = 1): Promise<{ runId: string; sightings: readonly Sighting[]; crops: CropInfo[] }> {
  const prepared = await h.service.prepare(prepareReq());
  if (!prepared.ok) throw new Error(JSON.stringify(prepared));
  const runId = prepared.value.runId;
  const detected = await h.service.detectPano({ runId, imageId, requestId });
  if (!detected.ok) throw new Error(JSON.stringify(detected));
  const crops = await h.service.crop({ runId, imageId, plates: detected.value.sightings.map((s) => ({ sightingId: s.sightingId, shape: shapeOf(s.sightingId) })) });
  if (!crops.ok) throw new Error(JSON.stringify(crops));
  return { runId, sightings: detected.value.sightings, crops: crops.value };
}

/** 読み 1 つからまとめを作る(renderer の決めるの段階の代わり)。 */
function clusterOf(reading: Reading, crop: CropInfo, over: Partial<ClusterResult> = {}): ClusterResult {
  return {
    groupSnapshot: { groupId: 'room-sign', rev: 1 },
    sightingIds: [crop.sightingId],
    readings: [reading],
    representative: reading.cropId,
    confidence: reading.confidence,
    shape: crop.shape,
    place: { facing: 90, floorHeight: 1.5, ceilingDistance: null, onCylinder: false, cylinderRadius: null, onWall: true, size: 0.3, place: 'wall', unknown: ['ceilingDistance'] },
    direction: { kind: 'none', class: 'absent', vector: null, confidence: null },
    nearPanos: null,
    unknown: [],
    ...over,
  };
}

const commitReq = (runId: string, clusters: readonly ClusterResult[]): PlateCommitRequest => ({ runId, ending: 'done', clusters, counts: { searched: 1, skipped: {}, placeMismatch: 0, readFailed: 0 } });

/** 1 回の実行を保存まで通す。 */
async function fullRun(h: H, imageId = 10, requestId = 1): Promise<{ runId: string; reading: Reading; crop: CropInfo }> {
  const { runId, crops } = await upToCrop(h, imageId, requestId);
  const crop = crops[0]!;
  const read = await h.service.read({ runId, cropId: crop.cropId, requestId: requestId + 100 });
  if (!read.ok) throw new Error(JSON.stringify(read));
  const c = await h.service.commit(commitReq(runId, [clusterOf(read.value, crop)]));
  if (!c.ok) throw new Error(JSON.stringify(c));
  return { runId, reading: read.value, crop };
}

const kindOf = (r: Result<unknown>) => (r.ok ? 'ok' : r.error);

describe('UT-1929 plates:prepare は使えない・空きが足りないときに拒み、通れば実行の ID とグループの写しを返す', () => {
  it('a〜d', async () => {
    // a. 使えない(ocrNotInstalled)。
    const a = harness({ plates: { usable: false, reasons: ['ocrNotInstalled'], ocr: { installed: false, version: null } } });
    expect(await a.service.prepare(prepareReq())).toEqual({ ok: false, error: { kind: 'inference', reason: 'ocrNotInstalled' } });
    expect(a.lock.owner()).toBeNull();
    // b. 空きが 2 GiB − 1 バイト。
    const b = harness({ free: 2 * GIB - 1 });
    expect(await b.service.prepare(prepareReq())).toMatchObject({ ok: false, error: { kind: 'inference', reason: 'disk' } });
    expect(b.lock.owner()).toBeNull();
    // d. 無効のグループを含む。
    const d = harness();
    const room = d.groups.get('room-sign')!;
    expect(d.groups.save({ ...room, enabled: false }).ok).toBe(true);
    expect(await d.service.prepare(prepareReq({ groupIds: ['room-sign', 'floor-sign'] }))).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(await d.service.prepare(prepareReq({ groupIds: ['nothing'] }))).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(d.lock.owner()).toBeNull();
    // c. 2 GiB ちょうど。
    const c = harness({ free: 2 * GIB });
    const r = await c.service.prepare(prepareReq({ groupIds: ['room-sign', 'floor-sign'] }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.runId).toMatch(UUID_RE);
    expect(r.value.snapshots.map((s) => [s.groupId, s.rev, s.def.id])).toEqual([['room-sign', 1, 'room-sign'], ['floor-sign', 1, 'floor-sign']]);
    expect(r.value.snapshots[0]!.def).toEqual(c.groups.get('room-sign'));
    expect(r.value.panoramas).toEqual([10, 11].map((id) => ({ imageId: id, datasetId: 1, position: [id, 2, 3], hidden: false })));
    expect(c.lock.owner()).toBe('plate');
    // 実行の写しのグループは編集できない。
    expect(c.service.groupsSave({ ...c.groups.get('room-sign')!, color: 5 })).toEqual({ ok: false, error: { kind: 'busy' } });
    // 2 つ目の準備は busy。
    expect(await c.service.prepare(prepareReq())).toEqual({ ok: false, error: { kind: 'busy' } });
  });
});

describe('UT-1930 plates:detect-pano は面を口の上限ごとのジョブに分けて順に投入し、結果の形を確かめる', () => {
  it('a 6 面は plateDetect のジョブ 1 つ', async () => {
    const h = harness();
    const prepared = await h.service.prepare(prepareReq());
    const runId = prepared.ok ? prepared.value.runId : '';
    const r = await h.service.detectPano({ runId, imageId: 10, requestId: 1 });
    expect(r.ok).toBe(true);
    expect(h.provider.submitted.map((s) => s.kind)).toEqual(['plateDetect']);
    const req = h.provider.submitted[0]!;
    expect(req.kind === 'plateDetect' && req.payload.faces.map((f) => f.face)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(req.kind === 'plateDetect' && req.payload.groups).toEqual([{ id: 'room-sign', prompt: h.groups.get('room-sign')!.detect.prompt.replace(/\s*\n\s*/g, ' '), samWord: h.groups.get('room-sign')!.detect.samWord }]);
    if (r.ok) {
      expect(r.value.sightings).toHaveLength(1);
      expect(r.value.sightings[0]).toMatchObject({ sightingId: 0, imageId: 10, datasetId: 1, panoPosition: [10, 2, 3], candidates: [{ groupId: 'room-sign', score: 0.9 }] });
      expect(r.value.pose).toEqual({ position: [10, 2, 3], quaternion: [1, 0, 0, 0] });
    }
  });

  it('b 細かく探す 24 面は 6 面ずつ 4 つで、前が済んでから次を投入する。c 要求 1 の間の要求 2 は invalidArgument', async () => {
    const h = harness();
    h.provider.script = () => 'hold';
    const prepared = await h.service.prepare({ ...prepareReq(), conditions: { ...COND, fine: true } });
    const runId = prepared.ok ? prepared.value.runId : '';
    const p = h.service.detectPano({ runId, imageId: 10, requestId: 1 });
    for (let i = 0; i < 4; i++) {
      await vi.waitFor(() => expect(h.provider.heldJobs()).toHaveLength(1));
      expect(h.provider.submitted).toHaveLength(i + 1);
      if (i === 0) expect(await h.service.detectPano({ runId, imageId: 11, requestId: 2 })).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
      const req = h.provider.submitted[i]!;
      h.provider.complete(h.provider.heldJobs()[0]!, plateDetectResult(req, { plates: 0 }));
      await flushAll();
    }
    expect((await p).ok).toBe(true);
    expect(h.provider.submitted.map((s) => (s.kind === 'plateDetect' ? s.payload.faces.map((f) => f.face) : []))).toEqual([0, 6, 12, 18].map((b) => [b, b + 1, b + 2, b + 3, b + 4, b + 5]));
    expect((h.workers[0]!.posted[0] as { fine: boolean }).fine).toBe(true);
  });

  it('d 面の数が足りない e 面 3 が badFormat f 失敗の種別', async () => {
    const run = async (setup: (h: H) => void) => {
      const h = harness();
      setup(h);
      const prepared = await h.service.prepare(prepareReq());
      const runId = prepared.ok ? prepared.value.runId : '';
      return { h, r: await h.service.detectPano({ runId, imageId: 10, requestId: 1 }) };
    };
    const d = await run((h) => {
      h.provider.script = (req) => {
        const r = plateDetectResult(req, { plates: 0 });
        return r.ok && r.kind === 'plateDetect' ? { ...r, value: { ...r.value, faces: r.value.faces.slice(0, 5) } } : r;
      };
    });
    expect(d.r).toEqual({ ok: false, error: { kind: 'skipped', reason: 'responseShape' } });
    // 飛ばしたパノラマの .nvr は worker に捨てさせる。
    expect(d.h.workers[0]!.posted.at(-1)).toMatchObject({ type: 'release', requestId: 1 });
    expect((await run((h) => void (h.provider.script = (req) => plateDetectResult(req, { statuses: { 3: 'badFormat' } })))).r).toEqual({ ok: false, error: { kind: 'skipped', reason: 'faceFormat' } });
    for (const [failure, reason, expected] of [
      ['unavailable', 'ocrStartFailed', 'ocrStartFailed'],
      ['resource', undefined, 'gpuMemory'],
      ['badResponse', undefined, 'inferenceResponse'],
    ] as const) {
      const f = await run((h) => void (h.provider.script = () => failureResult(failure, reason)));
      expect(f.r, failure).toEqual({ ok: false, error: { kind: 'inference', reason: expected } });
    }
    // worker の面の数が合わない(.nvr の壊れ)。
    const short = harness();
    const sp = await short.service.prepare(prepareReq());
    const runId = sp.ok ? sp.value.runId : '';
    const first = short.service.detectPano({ runId, imageId: 11, requestId: 9 });
    await vi.waitFor(() => expect(short.workers).toHaveLength(1));
    await first;
    short.workers[0]!.facesOverride = 5;
    expect(await short.service.detectPano({ runId, imageId: 10, requestId: 10 })).toEqual({ ok: false, error: { kind: 'skipped', reason: 'panoCorrupt' } });
  });
});

describe('UT-1931 plates:read は vlm と ocr を別の通り道で同時に投入し、両方を待って照合する', () => {
  it('a 同時 b lanes の cpu 0 は順 c ocr の timeout', async () => {
    const h = harness();
    const { runId, crops } = await upToCrop(h);
    // 偽の口は vlm を後(3 秒の代わり)、ocr を先(1 秒の代わり)に返す。両方の投入が、どちらの結果よりも前にそろう。
    h.provider.script = () => 'hold';
    const before = h.provider.submitted.length;
    let done = false;
    const p = h.service.read({ runId, cropId: crops[0]!.cropId, requestId: 50 }).then((r) => ((done = true), r));
    await vi.waitFor(() => expect(h.provider.heldJobs()).toHaveLength(2));
    const [vlm, ocr] = h.provider.submitted.slice(before) as Extract<JobRequest, { kind: 'readText' }>[];
    expect([vlm!.payload.reader, ocr!.payload.reader]).toEqual(['vlm', 'ocr']);
    h.provider.complete(ocr!.requestId, readTextResult(ocr!));
    await flushAll();
    expect(done).toBe(false);
    h.provider.complete(vlm!.requestId, readTextResult(vlm!));
    const r = await p;
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value).toMatchObject({ cropId: crops[0]!.cropId, vlm: { status: 'ok' }, ocr: { status: 'ok' }, adopted: 'AB-123' });
    expect(h.provider.maxRunning).toEqual({ gpu: 1, cpu: 1 });
    // 読みの要求の中身: 切り出しの RGB と、vlm だけが項目・ヒント・向きを持つ。
    expect(vlm!.payload).toMatchObject({ reader: 'vlm', width: 4, height: 2, items: h.groups.get('room-sign')!.items.map((i) => ({ key: i.key, name: i.name })), direction: 'none' });
    expect(Object.keys(ocr!.payload).sort()).toEqual(['height', 'reader', 'rgb', 'script', 'vertical', 'width']);

    // b. cpu の通り道が無い能力では ocr を vlm の後に順に投入する。
    const b = harness({ caps: fakeCapabilities({ lanes: { gpu: 1, cpu: 0 } }) });
    const bc = await upToCrop(b);
    b.provider.script = () => 'hold';
    const n0 = b.provider.submitted.length;
    const bp = b.service.read({ runId: bc.runId, cropId: bc.crops[0]!.cropId, requestId: 51 });
    await vi.waitFor(() => expect(b.provider.submitted.length).toBe(n0 + 1));
    await flushAll();
    expect(b.provider.submitted.length).toBe(n0 + 1);
    b.provider.complete(b.provider.heldJobs()[0]!, readTextResult(b.provider.submitted[n0]!));
    await vi.waitFor(() => expect(b.provider.submitted.length).toBe(n0 + 2));
    const ocrReq = b.provider.submitted[n0 + 1]!;
    expect(ocrReq.kind === 'readText' && ocrReq.payload.reader).toBe('ocr');
    b.provider.complete(ocrReq.requestId, readTextResult(ocrReq));
    expect((await bp).ok).toBe(true);

    // c. ocr の status が timeout。
    const c = harness();
    const cc = await upToCrop(c);
    c.provider.script = (req) => (req.kind === 'readText' ? readTextResult(req, req.payload.reader === 'ocr' ? { status: 'timeout' } : {}) : 'hold');
    const cr = await c.service.read({ runId: cc.runId, cropId: cc.crops[0]!.cropId, requestId: 52 });
    expect(cr.ok && cr.value.ocr.status).toBe('timeout');
    expect(cr.ok && cr.value.vlm.status).toBe('ok');
  });
});

describe('UT-1932 plates:cancel は要求のジョブを全部取り消した時点で返し、後から届く結果を捨てる', () => {
  it('a 読みの間 b .nvr の取得の間', async () => {
    const h = harness();
    const { runId, crops } = await upToCrop(h);
    h.provider.script = () => 'hold';
    const cancelSpy = vi.spyOn(h.provider, 'cancel');
    const p = h.service.read({ runId, cropId: crops[0]!.cropId, requestId: 60 });
    await vi.waitFor(() => expect(h.provider.heldJobs()).toHaveLength(2));
    const jobs = h.provider.heldJobs();
    expect((await h.service.cancel([60, 999])).ok).toBe(true);
    expect(cancelSpy.mock.calls.map((c) => c[0]).sort()).toEqual([...jobs].sort());
    expect(await p).toEqual({ ok: false, error: { kind: 'aborted' } });
    // 後から届いた結果で状態は変わらない(同じ切り出しをもう一度読める)。
    h.provider.script = (req) => (req.kind === 'readText' ? readTextResult(req) : 'hold');
    expect((await h.service.read({ runId, cropId: crops[0]!.cropId, requestId: 61 })).ok).toBe(true);

    // b. .nvr の取得の間に取り消す。
    const b = harness();
    const prepared = await b.service.prepare(prepareReq());
    const runB = prepared.ok ? prepared.value.runId : '';
    b.site.control.holdFetch = true;
    const d = b.service.detectPano({ runId: runB, imageId: 10, requestId: 7 });
    await vi.waitFor(() => expect(b.site.signals).toHaveLength(1));
    expect((await b.service.cancel([7])).ok).toBe(true);
    expect(b.site.signals[0]!.aborted).toBe(true);
    expect(await d).toEqual({ ok: false, error: { kind: 'aborted' } });
    for (const resume of b.site.holds) resume();
    await flushAll();
    expect(b.provider.submitted).toHaveLength(0);
  });
});

describe('UT-1933 plates:commit は実行の ID ごとに 1 回だけ通り、失敗のときは同じ ID でやり直せる', () => {
  it('a 成功の後の 2 回目 b dbWrite の後のやり直し c 失敗の後の discard', async () => {
    const h = harness();
    const { runId, crops } = await upToCrop(h);
    const read = await h.service.read({ runId, cropId: crops[0]!.cropId, requestId: 70 });
    const req = commitReq(runId, [clusterOf((read as { ok: true; value: Reading }).value, crops[0]!)]);
    expect(existsSync(h.workDir(runId))).toBe(true);
    const r = await h.service.commit(req);
    expect(r).toEqual({ ok: true, value: { newRecords: 1, mergedRecords: 0, excludedHits: 0, sizeWarning: false } });
    expect(existsSync(h.workDir(runId))).toBe(false);
    expect(h.lock.owner()).toBeNull();
    expect(await h.service.commit(req)).toEqual({ ok: false, error: { kind: 'invalidArgument' } });

    // b. 失敗の後に同じ ID でやり直す。
    const b = harness();
    const bc = await upToCrop(b);
    const bread = await b.service.read({ runId: bc.runId, cropId: bc.crops[0]!.cropId, requestId: 71 });
    const breq = commitReq(bc.runId, [clusterOf((bread as { ok: true; value: Reading }).value, bc.crops[0]!)]);
    expect((await b.store.failNextDbWrite('dbWrite')).ok).toBe(true);
    expect(await b.service.commit(breq)).toEqual({ ok: false, error: { kind: 'storage', reason: 'dbWrite' } });
    expect(existsSync(b.workDir(bc.runId))).toBe(true);
    expect(b.lock.owner()).toBe('plate');
    expect((await b.service.commit(breq)).ok).toBe(true);
    expect(sql(b.dbPath, 'SELECT COUNT(*) AS n FROM record')[0]).toEqual({ n: 1 });

    // c. 失敗の後に plates:discard。
    const c = harness();
    const cc = await upToCrop(c);
    const cread = await c.service.read({ runId: cc.runId, cropId: cc.crops[0]!.cropId, requestId: 72 });
    expect((await c.store.failNextDbWrite('dbFull')).ok).toBe(true);
    expect(await c.service.commit(commitReq(cc.runId, [clusterOf((cread as { ok: true; value: Reading }).value, cc.crops[0]!)]))).toEqual({ ok: false, error: { kind: 'storage', reason: 'dbFull' } });
    expect((await c.service.discard(cc.runId)).ok).toBe(true);
    expect(existsSync(c.workDir(cc.runId))).toBe(false);
    expect(c.lock.owner()).toBeNull();
  });
});

describe('UT-1923 plates:commit の検証は個数・文字数・切り出しの ID・グループの写しを見る', () => {
  it('境の値の内側だけを通し、他は invalidArgument で何も書かない', async () => {
    const h = harness();
    const { ipcMain, routes } = fakeIpcMain();
    const mainFrame = { url: 'app://site-vantage/index.html' };
    const contents = { mainFrame } as unknown as WebContents;
    registerPlateIpc(ipcMain, () => contents, h.service);
    const call = (ch: string, ...a: unknown[]) => routes.get(ch)!({ sender: contents, senderFrame: mainFrame } as unknown as IpcMainInvokeEvent, ...a);
    const { runId, crops } = await upToCrop(h);
    const read = (await h.service.read({ runId, cropId: crops[0]!.cropId, requestId: 80 })) as { ok: true; value: Reading };
    const one = clusterOf(read.value, crops[0]!);
    const invalid = { ok: false, error: { kind: 'invalidArgument' } };
    const withText = (adopted: string) => clusterOf({ ...read.value, adopted }, crops[0]!);
    const line = (n: number) => 'あ'.repeat(n);
    const bad: ClusterResult[][] = [
      Array.from({ length: PLATE_LIMITS.clustersMax + 1 }, () => one),
      [clusterOf(read.value, crops[0]!, { readings: ['a', 'b', 'c', 'd', 'e'].map((cropId) => ({ ...read.value, cropId })), representative: 'a' })],
      [withText(line(501))],
      [withText([line(500), line(500), line(500), line(498)].join('\n'))],
      // 別の実行の切り出しの ID。
      [clusterOf({ ...read.value, cropId: 'c999' }, crops[0]!, { representative: 'c999' })],
      // 実行の写しに無いグループの写し。
      [clusterOf(read.value, crops[0]!, { groupSnapshot: { groupId: 'floor-sign', rev: 1 } })],
      [clusterOf(read.value, crops[0]!, { groupSnapshot: { groupId: 'room-sign', rev: 2 } })],
    ];
    for (const clusters of bad) expect(await call(C.commit, commitReq(runId, clusters)), String(clusters.length)).toEqual(invalid);
    expect(existsSync(h.dbPath) ? sql(h.dbPath, 'SELECT COUNT(*) AS n FROM record')[0] : { n: 0 }).toEqual({ n: 0 });
    // 500 字・2,000 字は通る(4 つまでの読みと 20,000 個は plate-api.test.ts の UT-W1060 で確かめる)。
    expect(await call(C.commit, commitReq(runId, [withText([line(500), line(500), line(500), line(497)].join('\n'))]))).toMatchObject({ ok: true, value: { newRecords: 1 } });
  });
});

describe('UT-1925 取り回し番号が開いたサイトのものでなければ aborted', () => {
  it('開き直した後の前の取り回し番号', async () => {
    const h = harness();
    h.openSite(2);
    const spies = (['query', 'get', 'image', 'update', 'delete', 'exportRows'] as const).map((m) => vi.spyOn(h.store, m));
    const id = '11111111-2222-4333-8444-555555555555';
    const filter = { groupId: null, includeExcluded: false, confidence: [], review: [], place: [], conflictOnly: false, word: '' };
    const results = [
      await h.service.prepare(prepareReq({ handle: 1 })),
      await h.service.query({ handle: 1, filter, sort: 'updated', offset: 0, limit: 10 }),
      await h.service.get({ handle: 1, id }),
      await h.service.image({ handle: 1, readingId: id, kind: 'crop' }),
      await h.service.update({ handle: 1, id, expectedUpdatedAt: '2026-11-03T00:00:00Z', change: { op: 'confirm' } }),
      await h.service.delete({ handle: 1, target: 'all' }),
      await h.service.exportCsv({ handle: 1, target: 'all' }),
    ];
    for (const r of results) expect(r).toEqual({ ok: false, error: { kind: 'aborted' } });
    for (const s of spies) expect(s).not.toHaveBeenCalled();
    expect(h.csvNames).toEqual([]);
  });
});

describe('UT-1926 plates の全部の戻りと plates:changed に秘密とパスが無い', () => {
  it('目印・userData のパス・ポート・pid が無い', async () => {
    const MARK = 'SV-SECRET-MARKER';
    const h = harness({ images: [imageRow(10, { storage_file_path: `${SITE_ID}/p1/pano/10.nvr`, signed: `https://x/?sig=${MARK}` }), imageRow(11)] });
    const logs: string[] = [];
    for (const m of ['log', 'info', 'warn', 'error', 'debug'] as const) vi.spyOn(console, m).mockImplementation((...a: unknown[]) => void logs.push(a.map(String).join(' ')));
    const seen: unknown[] = [];
    const keep = <T>(r: T): T => (seen.push(r instanceof Uint8Array ? r.byteLength : r), r);
    const prepared = keep(await h.service.prepare(prepareReq()));
    const runId = prepared.ok ? prepared.value.runId : '';
    const detected = keep(await h.service.detectPano({ runId, imageId: 10, requestId: 1 }));
    const sightings = detected.ok ? detected.value.sightings : [];
    const crops = keep(await h.service.crop({ runId, imageId: 10, plates: sightings.map((s) => ({ sightingId: s.sightingId, shape: shapeOf(1) })) }));
    const crop = crops.ok ? crops.value[0]! : null!;
    keep(await h.service.image({ runId, cropId: crop.cropId, kind: 'crop' }));
    const read = keep(await h.service.read({ runId, cropId: crop.cropId, requestId: 2 }));
    keep(await h.service.commit(commitReq(runId, [clusterOf((read as { ok: true; value: Reading }).value, crop)])));
    const filter = { groupId: null, includeExcluded: false, confidence: [], review: [], place: [], conflictOnly: false, word: '' };
    const q = keep(await h.service.query({ handle: 1, filter, sort: 'updated', offset: 0, limit: 10 }));
    const recId = q.ok ? q.value.rows[0]!.id : '';
    const detail = keep(await h.service.get({ handle: 1, id: recId }));
    keep(await h.service.update({ handle: 1, id: recId, expectedUpdatedAt: detail.ok ? detail.value.updatedAt : '', change: { op: 'confirm' } }));
    keep(await h.service.exportCsv({ handle: 1, target: 'all' }));
    keep(h.service.groups());
    keep(await h.service.groupsExport(null));
    keep(await h.service.delete({ handle: 1, target: 'all' }));
    const text = JSON.stringify([seen, h.sent, logs, await h.service.probe()]);
    expect(text).not.toContain(MARK);
    expect(text).not.toContain(h.userData);
    // グループの項目のキー(items[].key)と照合の鍵(Reading.key)は値の一部なので、ポート・pid・パスの名前だけを見る。
    expect(text).not.toMatch(/"(port|pid|path|storagePath|storage_file_path)"/i);
    expect(h.sent.length).toBeGreaterThanOrEqual(3);
  });
});

describe('UT-1934 サイトを閉じる・開き直す・ログインを失うと、今の実行のジョブを取り消し、作業の置き場を消して錠を返す', () => {
  for (const [name, end] of [
    ['a site:close', (h: H) => h.service.siteClosed()],
    ['b 別のサイトの site:open', (h: H) => h.openSite(9)],
    ['c auth:changed の loggedOut', (h: H) => h.service.sessionLost()],
  ] as const) {
    it(name, async () => {
      const h = harness();
      const { runId, crops } = await upToCrop(h);
      h.provider.script = () => 'hold';
      const cancelSpy = vi.spyOn(h.provider, 'cancel');
      const closeSpy = vi.spyOn(h.store, 'closeSite');
      const p = h.service.read({ runId, cropId: crops[0]!.cropId, requestId: 90 });
      await vi.waitFor(() => expect(h.provider.heldJobs()).toHaveLength(2));
      end(h);
      expect(await p).toEqual({ ok: false, error: { kind: 'aborted' } });
      await vi.waitFor(() => expect(existsSync(h.workDir(runId))).toBe(false));
      expect(cancelSpy).toHaveBeenCalledTimes(2);
      expect(h.lock.owner()).toBeNull();
      if (name.startsWith('c')) expect(closeSpy).not.toHaveBeenCalled();
      else if (name.startsWith('a')) expect(closeSpy).toHaveBeenCalled();
      expect(await h.service.commit(commitReq(runId, []))).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    });
  }
});

describe('UT-1935 plates:changed は保存と消すで all、直しで記録の ID を運ぶ', () => {
  it('commit・delete・update', async () => {
    const h = harness();
    await fullRun(h);
    const filter = { groupId: null, includeExcluded: false, confidence: [], review: [], place: [], conflictOnly: false, word: '' };
    const q = await h.service.query({ handle: 1, filter, sort: 'updated', offset: 0, limit: 10 });
    const row = q.ok ? q.value.rows[0]! : null!;
    const u = await h.service.update({ handle: 1, id: row.id, expectedUpdatedAt: row.updatedAt, change: { op: 'confirm' } });
    expect(u.ok).toBe(true);
    expect((await h.service.delete({ handle: 1, target: { groupId: 'room-sign' } })).ok).toBe(true);
    expect(h.sent).toEqual([
      { handle: 1, ids: [], all: true },
      { handle: 1, ids: [row.id], all: false },
      { handle: 1, ids: [], all: true },
    ]);
  });
});

describe('UT-1927 実行の錠(PlateService の側)は終わり方によらず返り、保存の失敗では持ち続ける', () => {
  it('commit の成功・取り消し(discard)・止める失敗・サイトを閉じる', async () => {
    const h = harness();
    await fullRun(h);
    expect(h.lock.owner()).toBeNull();
    // AI のラベル付けが持つ間は plates:prepare が busy。
    const label = h.lock.acquire('label')!;
    expect(await h.service.prepare(prepareReq())).toEqual({ ok: false, error: { kind: 'busy' } });
    label.release();
    // 取り消し(PlateRun は plates:cancel の後に plates:discard を送る)。
    const p = await h.service.prepare(prepareReq());
    expect(h.lock.owner()).toBe('plate');
    expect((await h.service.discard(p.ok ? p.value.runId : '')).ok).toBe(true);
    expect(h.lock.owner()).toBeNull();
    // 止める失敗(inference)も PlateRun が discard する。保存の失敗は捨てるか保存し直すまで持つ(UT-1933)。
    const q = await h.service.prepare(prepareReq());
    h.provider.script = () => failureResult('resource');
    expect(await h.service.detectPano({ runId: q.ok ? q.value.runId : '', imageId: 10, requestId: 3 })).toMatchObject({ ok: false, error: { kind: 'inference' } });
    expect(h.lock.owner()).toBe('plate');
    expect((await h.service.discard(q.ok ? q.value.runId : '')).ok).toBe(true);
    expect(h.lock.owner()).toBeNull();
  });
});

describe('UT-1912 CSV は一時ファイルに書いて rename し、失敗は一時ファイルを消し、取りやめは aborted', () => {
  /** 3,000 件の記録を 1 回の保存で入れる(読みの切り出しは同じものを使い回す)。 */
  async function withRecords(h: H, n: number): Promise<void> {
    const { runId, crops } = await upToCrop(h);
    const read = (await h.service.read({ runId, cropId: crops[0]!.cropId, requestId: 99 })) as { ok: true; value: Reading };
    const clusters = Array.from({ length: n }, (_, i) => clusterOf({ ...read.value, adopted: `P-${i}` }, crops[0]!, { shape: { ...crops[0]!.shape, center: [i * 2, 5, 1.5] } as PlaneShape }));
    const r = await h.service.commit(commitReq(runId, clusters));
    if (!r.ok) throw new Error(JSON.stringify(r));
  }

  it('a 3,000 件 b 2 つ目の塊で失敗 c 取りやめ', async () => {
    const events: string[] = [];
    let failAt = -1;
    let writes = 0;
    const csvFs: CsvFileSystem = {
      open: async (p) => {
        const fh = await open(p, 'wx');
        return {
          write: (async (data: string) => {
            writes++;
            events.push(`write ${existsSync(target) ? 'target' : 'none'}`);
            if (writes === failAt) throw new Error('disk');
            return fh.write(data);
          }) as never,
          close: () => fh.close(),
        };
      },
      rename: async (a, b) => {
        events.push('rename');
        await rename(a, b);
      },
      rm: (p) => rm(p, { force: true }),
    };
    let target = '';
    const h = harness({ csvFs, csvPath: async (name) => (target = join(h0, name)) });
    const h0 = h.userData;
    await withRecords(h, 3000);
    const a = await h.service.exportCsv({ handle: 1, target: 'all' });
    expect(a).toEqual({ ok: true, value: { written: 3000 } });
    // 書き終わるまで決めたパスにファイルが無い。
    expect(events.filter((e) => e.startsWith('write')).every((e) => e === 'write none')).toBe(true);
    expect(events.at(-1)).toBe('rename');
    expect(readFileSync(target, 'utf8').split('\r\n').filter((l) => l !== '')).toHaveLength(3001);
    expect(h.csvNames).toEqual([csvFileName(SITE_ID, new Date(Date.UTC(2026, 10, 3, 3)))]);
    expect(h.csvNames[0]).toMatch(/^plates-42-\d{8}\.csv$/);
    // b. 2 つ目の塊(見出し・1 つ目・2 つ目の 3 回目の書き込み)で失敗。
    await rm(target);
    writes = 0;
    failAt = 3;
    expect(await h.service.exportCsv({ handle: 1, target: 'all' })).toEqual({ ok: false, error: { kind: 'storage', reason: 'dbWrite' } });
    expect(existsSync(target)).toBe(false);
    expect(readdirSync(h0).filter((n) => n.endsWith('.tmp'))).toEqual([]);
    // c. 取りやめ。
    const c = harness({ csvPath: async () => null });
    expect(await c.service.exportCsv({ handle: 1, target: 'all' })).toEqual({ ok: false, error: { kind: 'aborted' } });
  });
});

describe('UT-1913 データベースと CSV に秘密の目印が現れない', () => {
  it('sqlite・-wal・CSV のバイト列', async () => {
    const MARKS = ['SV-TOKEN-MARK', 'SV-REFRESH-MARK', 'SV-SIGNED-MARK', 'SV-KEY-MARK'];
    const h = harness({ images: [imageRow(10, { access_token: MARKS[0], refresh: MARKS[1], url: `https://s/?X-Amz-Signature=${MARKS[2]}`, key: MARKS[3] }), imageRow(11)] });
    await fullRun(h);
    const csv = await h.service.exportCsv({ handle: 1, target: 'all' });
    expect(csv.ok).toBe(true);
    const files = [h.dbPath, `${h.dbPath}-wal`, join(h.userData, h.csvNames[0]!)].filter((f) => existsSync(f));
    expect(files.length).toBeGreaterThanOrEqual(2);
    for (const f of files) {
      const bytes = readFileSync(f).toString('latin1');
      for (const m of MARKS) expect(bytes, f).not.toContain(m);
    }
  });
});

describe('UT-W1061 plate-service.ts の分岐', () => {
  it('実行の無い呼び出し・unreadable の切り出し・知らない要求 ID・ダイアログの例外', async () => {
    const h = harness();
    const RUN = '0b0e7e5c-1d2f-4a3b-8c4d-5e6f708192a3';
    expect(await h.service.detectPano({ runId: RUN, imageId: 10, requestId: 1 })).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(await h.service.crop({ runId: RUN, imageId: 10, plates: [] })).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(await h.service.read({ runId: RUN, cropId: 'c1', requestId: 1 })).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(await h.service.commit(commitReq(RUN, []))).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(await h.service.discard(RUN)).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(await h.service.image({ runId: RUN, cropId: 'c1', kind: 'crop' })).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(await h.service.cancel([123])).toEqual({ ok: true, value: undefined });
    // 切り出しの済んでいないパノラマ・無い画像・写りの無い切り出し。
    const p = await h.service.prepare(prepareReq());
    const runId = p.ok ? p.value.runId : '';
    expect(await h.service.crop({ runId, imageId: 10, plates: [] })).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(await h.service.detectPano({ runId, imageId: 999, requestId: 1 })).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    const d = await h.service.detectPano({ runId, imageId: 10, requestId: 1 });
    expect(await h.service.detectPano({ runId, imageId: 10, requestId: 2 })).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(await h.service.crop({ runId, imageId: 10, plates: [{ sightingId: 999, shape: shapeOf(0) }] })).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(await h.service.crop({ runId, imageId: 10, plates: [] })).toEqual({ ok: true, value: [] });
    expect(h.workers[0]!.posted.at(-1)).toMatchObject({ type: 'release' });
    expect(d.ok).toBe(true);
    // unreadable の切り出しは読めない。
    const d2 = await h.service.detectPano({ runId, imageId: 11, requestId: 3 });
    h.workers[0]!.unreadable = 'far';
    const crops = await h.service.crop({ runId, imageId: 11, plates: (d2.ok ? d2.value.sightings : []).map((s) => ({ sightingId: s.sightingId, shape: shapeOf(0) })) });
    const cropId = crops.ok ? crops.value[0]!.cropId : '';
    expect(crops.ok && crops.value[0]).toMatchObject({ unreadable: 'far', quality: 0 });
    expect(await h.service.read({ runId, cropId, requestId: 4 })).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(await h.service.image({ runId, cropId, kind: 'crop' })).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    // 写りの無いパノラマは .nvr を捨てる。
    h.provider.script = (req) => plateDetectResult(req, { plates: 0 });
    expect(await h.service.detectPano({ runId, imageId: 10, requestId: 5 })).toMatchObject({ ok: true, value: { sightings: [] } });
    expect(h.workers[0]!.posted.at(-1)).toMatchObject({ type: 'release', requestId: 5 });
    // ダイアログの例外は aborted。
    const x = harness({ csvPath: async () => Promise.reject(new Error('dialog')) });
    expect(await x.service.exportCsv({ handle: 1, target: 'all' })).toEqual({ ok: false, error: { kind: 'aborted' } });
    const g = new PlateService({ ...x.deps, pickGroupsSavePath: () => Promise.reject(new Error('dialog')), pickGroupsOpenPath: () => Promise.reject(new Error('dialog')) });
    expect(await g.groupsExport(null)).toEqual({ ok: false, error: { kind: 'aborted' } });
    expect(await g.groupsImport(null)).toEqual({ ok: false, error: { kind: 'aborted' } });
    // グループの口の失敗の写し(読み込みの取りやめ・期限切れ・削除できない初めのグループ・戻し)。
    expect(await x.service.groupsImport(null)).toEqual({ ok: false, error: { kind: 'aborted' } });
    expect(await x.service.groupsImport({ token: RUN, choices: {} })).toEqual({ ok: false, error: { kind: 'invalidArgument', reason: 'importExpired' } });
    expect(x.service.groupsDelete('room-sign')).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(x.service.groupsReset('room-sign')).toEqual({ ok: true, value: undefined });
    expect(x.service.groupsSave({ bad: 1 })).toMatchObject({ ok: false, error: { kind: 'invalidArgument' } });
    expect(await x.service.groupsExport(['room-sign'])).toEqual({ ok: true, value: { written: 1 } });
    expect(x.service.groups()).toMatchObject({ ok: true, value: { loadFailed: false } });
    // 直しの items はグループの項目のキーだけ。替えた先のグループが無ければ invalidArgument。
    const y = harness();
    await fullRun(y);
    const filter = { groupId: null, includeExcluded: false, confidence: [], review: [], place: [], conflictOnly: false, word: '' };
    const q = await y.service.query({ handle: 1, filter, sort: 'updated', offset: 0, limit: 10 });
    const row = q.ok ? q.value.rows[0]! : null!;
    const edit = (change: object) => y.service.update({ handle: 1, id: row.id, expectedUpdatedAt: row.updatedAt, change: { op: 'edit', ...change } as never });
    expect(await edit({ items: { nothere: 'x' } })).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(await edit({ groupId: 'gone' })).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(await edit({ groupId: 'floor-sign', items: { nothere: 'x' } })).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    const key = y.groups.get('room-sign')!.items[0]!.key;
    expect((await edit({ items: { [key]: 'X1' } })).ok).toBe(true);
    // 保存した読みの画像はデータベースから。
    const detail = await y.service.get({ handle: 1, id: row.id });
    const readingId = detail.ok ? detail.value.readings[0]!.id : '';
    expect(kindOf(await y.service.image({ handle: 1, readingId, kind: 'context' }))).toBe('ok');
    // 試験の口の値。
    expect(await y.service.probe()).toMatchObject({ run: { state: 'none', stage: null }, submitted: { plateDetect: 1, vlm: 1, ocr: 1 }, lanesMax: { gpu: 1, cpu: 1 }, work: { files: 0, bytes: 0 }, commits: 1 });
    // インスタンスの削除はそのデータベースを消す。
    expect((await y.service.instanceRemoved(INSTANCE_ID)).ok).toBe(true);
    expect(existsSync(y.dbPath)).toBe(false);
    await y.service.shutdown();
  });
});

describe('plate-ipc.ts は 19 本を登録し、形の違う引数を PlateService へ渡さない', () => {
  it('登録と検証', async () => {
    const h = harness();
    const { ipcMain, routes } = fakeIpcMain();
    const mainFrame = { url: 'app://site-vantage/index.html' };
    const contents = { mainFrame } as unknown as WebContents;
    registerPlateIpc(ipcMain, () => contents, h.service);
    expect([...routes.keys()].sort()).toEqual(Object.values(C).sort());
    const call = (ch: string, ...a: unknown[]) => routes.get(ch)!({ sender: contents, senderFrame: mainFrame } as unknown as IpcMainInvokeEvent, ...a);
    const invalid = { ok: false, error: { kind: 'invalidArgument' } };
    for (const ch of Object.values(C)) if (ch !== C.groups && ch !== C.groupsSave && ch !== C.groupsImport) expect(await call(ch, { bad: 1 }), ch).toEqual(invalid);
    expect(await call(C.groupsImport, { bad: 1 })).toEqual(invalid);
    expect(await call(C.groups)).toMatchObject({ ok: true, value: { loadFailed: false } });
    expect(await call(C.groupsImport)).toEqual({ ok: false, error: { kind: 'aborted' } });
    expect(await call(C.groupsExport, null)).toMatchObject({ ok: true, value: { written: 5 } });
    expect(await call(C.groupsDelete, 'room-sign')).toEqual(invalid);
    expect(await call(C.groupsReset, 'room-sign')).toMatchObject({ ok: true });
    expect(await call(C.cancel, [1])).toMatchObject({ ok: true });
    expect(await call(C.prepare, prepareReq())).toMatchObject({ ok: true });
  });
});
