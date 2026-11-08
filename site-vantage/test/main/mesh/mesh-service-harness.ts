// MeshService の試験の組み立て(詳細設計 §17.4.1・§17.4.5・§17.2.5)。mesh-service.test.ts と mesh-ipc.test.ts が使う。推論の口は MeshServiceDeps['provider'] の型(InferenceProvider の Pick)の偽物、
// パノラマの準備は MeshPanoPort の型の偽物、錠・作業の置き場・mesh-input・mesh-output・GLB・PLY は本物(一時のフォルダ)。
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { expect, vi } from 'vitest';
import type { CloudVersions } from '../../../src/main/ai/cloud-version.ts';
import { buildFrames } from '../../../src/main/ai/frames.ts';
import type { PanoImage } from '../../../src/main/ai/pano-source.ts';
import { type Capabilities, type InputClose, type InputOpenRequest, type JobEvent, type JobRequest, type JobResult } from '../../../src/main/ai/provider/inference-provider.ts';
import { RunLock } from '../../../src/main/ai/run-lock.ts';
import { readMeshFile } from '../../../src/main/mesh/mesh-arrays.ts';
import { type MeshPanoState, writeGridFile } from '../../../src/main/mesh/mesh-pano.ts';
import type { MeshRepository } from '../../../src/main/mesh/mesh-repository.ts';
import { MESH_BUILD_TIMEOUT_MS, MeshService, type MeshOpenSite, type MeshPanoPort, type MeshServiceDeps } from '../../../src/main/mesh/mesh-service.ts';
import { MeshWork } from '../../../src/main/mesh/mesh-work.ts';
import type { AiStatus } from '../../../src/shared/ai-api.ts';
import type { FloorView } from '../../../src/shared/bridge-api.ts';
import type { CropBox } from '../../../src/shared/crop.ts';
import { DEFAULT_MESH_CONDITIONS, MESH_EVENTS, type MeshPanoPrepared, type MeshPrepareRequest, type MeshProgress, type MeshRecord } from '../../../src/shared/mesh-api.ts';
import { type Result, err, ok } from '../../../src/shared/result.ts';
import { fakeCapabilities } from '../ai/fake-provider.ts';


export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const BOX: CropBox = { center: [1000.25, 2000.5, 50], size: [4, 3, 3], yaw: 0.3 };
export const HANDLE = 7;
/** BOX の中心と辺で角 0 の階(区画 998.25〜1002.25 × 1999〜2002、床 48.5、上端 51.5)。 */
export const FLOOR: FloorView = { name: '1F', building: 'B', floor: 48.5, top: 51.5, id: 'f-1', region: { xMin: 998.25, yMin: 1999, xMax: 1002.25, yMax: 2002 } };
/** FLOOR の範囲を角 0 の箱にしたもの。 */
export const FLOOR_BOX: CropBox = { center: [1000.25, 2000.5, 50], size: [4, 3, 3], yaw: 0 };

// ---- 結果のメッシュ(面 12・頂点 8 の箱。頂点は箱の L の内) ----

export function cube(): { vertices: number[]; colors: number[]; faces: number[]; marks: number[]; distances: number[] } {
  const v: number[] = [];
  for (const z of [-1.5, 1.5]) for (const y of [-1.5, 1.5]) for (const x of [-2, 2]) v.push(x, y, z);
  const quads = [
    [0, 1, 3, 2],
    [4, 6, 7, 5],
    [0, 4, 5, 1],
    [2, 3, 7, 6],
    [0, 2, 6, 4],
    [1, 5, 7, 3],
  ];
  const f: number[] = [];
  for (const [a, b, c, d] of quads) f.push(a!, b!, c!, a!, c!, d!);
  return { vertices: v, colors: Array.from({ length: 24 }, (_, i) => i * 7), faces: f, marks: [1, 0, 2, 4, 0, 0, 0, 0, 0, 0, 1, 0], distances: Array.from({ length: 12 }, (_, i) => 0.01 * i) };
}

export function resultBody(status: 'ok' | 'empty' = 'ok'): Uint8Array {
  const c = cube();
  if (status === 'empty') return buildFrames({ status: 'empty', depth: { value: 10, auto: true }, stats: {}, panoramas: [], libs: [], counts: { vertices: 0, faces: 0 } }, [new Uint8Array(0), new Uint8Array(0), new Uint8Array(0), new Uint8Array(0), new Uint8Array(0)]);
  return buildFrames(
    { status: 'ok', depth: { value: 10, auto: true }, stats: { facesInitial: 20, facesDensity: 2, facesMembrane: 6 }, panoramas: [], libs: [{ name: 'open3d', version: '0.19.0' }], counts: { vertices: 8, faces: 12 } },
    [new Uint8Array(new Float32Array(c.vertices).buffer), new Uint8Array(c.colors), new Uint8Array(new Uint32Array(c.faces).buffer), new Uint8Array(c.marks), new Uint8Array(new Float32Array(c.distances).buffer)],
  );
}

// ---- 偽の推論の口(MeshServiceDeps['provider'] の型だけ) ----

export type BuildOutcome = { kind: 'result'; result: JobResult; parts?: readonly Uint8Array[] } | { kind: 'hold' };

export class FakeProvider implements Pick<MeshServiceDeps['provider'], keyof MeshServiceDeps['provider']> {
  readonly submitted: JobRequest[] = [];
  readonly cancelled: string[] = [];
  readonly inputs: { request: InputOpenRequest; parts: number[]; close: InputClose | null }[] = [];
  readonly #listeners = new Set<(e: JobEvent) => void>();
  readonly #results = new Map<string, JobResult>();
  readonly #parts = new Map<string, readonly Uint8Array[]>();
  build: () => BuildOutcome = () => {
    const body = resultBody();
    return { kind: 'result', result: { ok: true, kind: 'meshBuild', value: { parts: 2, totalBytes: body.byteLength, sha256: createHash('sha256').update(body).digest('hex') } }, parts: [body.subarray(0, 100), body.subarray(100)] };
  };
  compare: (r: JobRequest, i: number) => JobResult | 'hold' = () => ({ ok: true, kind: 'meshCompare', value: { faces: [], model: 'qwen', tier: 2 } });
  /** 塊の送りの前に待つ(取り消しの試験)。 */
  partGate: ((seq: number) => Promise<void>) | null = null;
  #n = 0;

  emit(e: JobEvent): void {
    for (const l of [...this.#listeners]) l(e);
  }

  submit: MeshServiceDeps['provider']['submit'] = async (request) => {
    const jobId = `job-${++this.#n}`;
    const index = this.submitted.length;
    this.submitted.push(request);
    const r = this.compare(request, index);
    if (r !== 'hold') {
      this.#results.set(jobId, r);
      queueMicrotask(() => this.emit({ jobId, state: r.ok ? 'done' : 'failed', done: 1, total: 1 }));
    }
    return { jobId };
  };
  onJob: MeshServiceDeps['provider']['onJob'] = (l) => {
    this.#listeners.add(l);
    return () => void this.#listeners.delete(l);
  };
  cancel: MeshServiceDeps['provider']['cancel'] = async (jobId) => {
    this.cancelled.push(jobId);
  };
  result: MeshServiceDeps['provider']['result'] = async (jobId) => this.#results.get(jobId) ?? { ok: false, failure: 'unavailable' };
  openInput: MeshServiceDeps['provider']['openInput'] = async (request) => {
    this.inputs.push({ request, parts: [], close: null });
    return { jobId: `build-${request.requestId}` };
  };
  sendInputPart: MeshServiceDeps['provider']['sendInputPart'] = async (jobId, seq) => {
    await this.partGate?.(seq);
    this.inputs.find((i) => `build-${i.request.requestId}` === jobId)?.parts.push(seq);
  };
  closeInput: MeshServiceDeps['provider']['closeInput'] = async (jobId, close) => {
    const input = this.inputs.find((i) => `build-${i.request.requestId}` === jobId)!;
    input.close = close;
    const o = this.build();
    if (o.kind === 'hold') return;
    this.#results.set(jobId, o.result);
    if (o.parts !== undefined) this.#parts.set(jobId, o.parts);
    queueMicrotask(() => this.emit({ jobId, state: o.result.ok ? 'done' : 'failed', done: 1, total: 1 }));
  };
  resultPart: MeshServiceDeps['provider']['resultPart'] = async (jobId, seq) => {
    const p = this.#parts.get(jobId)?.[seq];
    if (p === undefined) throw new Error('no part');
    return p;
  };
  /** 開いた入力の jobId(最後のもの)。 */
  lastBuildJob(): string | null {
    const i = this.inputs.at(-1);
    return i === undefined ? null : `build-${i.request.requestId}`;
  }
}

// ---- 偽のパノラマの準備(MeshPanoPort の型だけ) ----

export const PIX_F32 = new Float32Array(2048 * 1024);
PIX_F32[0] = 3;
export const PIX_U8 = new Uint8Array(2048 * 1024);
export const MASK = new Uint8Array((2048 * 1024) / 8);

export class FakePano implements MeshPanoPort {
  readonly entries = new Map<number, MeshPanoState>();
  readonly signals: AbortSignal[] = [];
  cancelled = false;
  disposed = false;
  hold = false;
  outcome: (imageId: number) => 'tile' | 'cloud' | 'skip' = () => 'tile';
  readonly depthAdds: number[] = [];
  readonly dir: string;
  constructor(dir: string) {
    this.dir = dir;
  }
  prepare: MeshPanoPort['prepare'] = async (index, image, signal) => {
    this.signals.push(signal);
    if (this.hold) {
      await new Promise<void>((r) => signal.addEventListener('abort', () => r(), { once: true }));
      return err('aborted');
    }
    const o = this.outcome(image.imageId);
    if (o === 'skip') {
      this.entries.set(image.imageId, { index, imageId: image.imageId, state: 'skipped', reason: 'panoNotFound' });
      return ok({ index, skipped: 'panoNotFound' } as MeshPanoPrepared);
    }
    const gridPath = join(this.dir, `pano-${index}.grid`);
    const { writeFileSync } = await import('node:fs');
    await writeGridFile(gridPath, { header: { format: 'sv-mesh-grid', version: 1, index, imageId: image.imageId, source: o === 'tile' ? 'tile' : null, depthPixels: 1, mask: true, estimate: false }, depth: PIX_F32, count: PIX_U8, mask: MASK, estimate: null, color: null });
    writeFileSync(join(this.dir, `pano-${index}.jpg`), new Uint8Array([0xff, 0xd8, index, 0xff, 0xd9]));
    this.entries.set(
      image.imageId,
      o === 'tile'
        ? { index, imageId: image.imageId, state: 'ready', depthSource: 'tile', hasDepth: true, membrane: { state: 'ok' }, mask: { state: 'ok' }, estimate: { state: 'notPlanned' }, gridPath }
        : { index, imageId: image.imageId, state: 'pending' },
    );
    return ok({ index, depthSource: o === 'tile' ? 'tile' : null, mask: { state: 'ok' }, depthEstimate: { state: 'notPlanned' } });
  };
  addCloudDepth: MeshPanoPort['addCloudDepth'] = async (index, depth) => {
    const e = [...this.entries.values()].find((x) => x.index === index);
    if (e === undefined || e.state === 'skipped') return err('aborted');
    this.depthAdds.push(index);
    const hasDepth = depth.some((d) => d > 0);
    this.entries.set(e.imageId, { index, imageId: e.imageId, state: 'ready', depthSource: 'cloud', hasDepth, membrane: hasDepth ? { state: 'ok' } : { state: 'skipped', reason: 'noDepthPixels' }, mask: { state: 'ok' }, estimate: { state: 'notPlanned' }, gridPath: join(this.dir, `pano-${index}.grid`) });
    return ok(undefined);
  };
  states: MeshPanoPort['states'] = () => [...this.entries.values()].sort((a, b) => a.index - b.index);
  stages: MeshPanoPort['stages'] = () => ({ mask: { applied: true }, holes: { state: 'notPlanned' } });
  readJpeg: MeshPanoPort['readJpeg'] = async (imageId) => {
    const e = this.entries.get(imageId);
    if (e === undefined || e.state === 'skipped') return null;
    return new Uint8Array(readFileSync(join(this.dir, `pano-${e.index}.jpg`)));
  };
  photoFaces: MeshPanoPort['photoFaces'] = async (imageId) => (this.entries.has(imageId) ? Array.from({ length: 6 }, (_, f) => new Uint8Array([f])) : null);
  cancel: MeshPanoPort['cancel'] = () => {
    this.cancelled = true;
  };
  readonly forgotten: number[] = [];
  forget: MeshPanoPort['forget'] = (imageId) => {
    this.forgotten.push(imageId);
    this.entries.delete(imageId);
  };
  dispose: MeshPanoPort['dispose'] = () => {
    this.disposed = true;
  };
}

// ---- 組み立て ----

export const image = (imageId: number, datasetId: number, position: readonly [number, number, number], hidden = false): PanoImage => ({ imageId, datasetId, storagePath: `p/${imageId}`, position, quaternion: [1, 0, 0, 0], hidden, floorZ: null });

export function aiStatus(over: Partial<AiStatus['mesh']> = {}): AiStatus {
  return {
    provider: 'local',
    installed: true,
    version: '1.0.0',
    judgement: 'usable',
    reasons: [],
    modes: ['word', 'sentence'],
    tiers: [2],
    autoTier: 2,
    tier: 2,
    tierFallback: [],
    process: { state: 'stopped' },
    form: 'native',
    precision: 'bf16',
    gpu: null,
    models: [],
    tokenSaved: false,
    job: null,
    notices: [],
    running: null,
    plates: { usable: false, reasons: [], ocr: { installed: false, version: null } },
    mesh: { variant: 'gpu', meshing: { usable: true }, holes: { usable: true }, mask: { usable: true }, pointing: { usable: true }, reasons: [], notices: [], ...over }, bim: { usable: true, reasons: [], objects: { available: true, reasons: [] } },
    bundledVersion: null,
  };
}

export const meshCaps = (over: Partial<Capabilities> = {}): Capabilities =>
  fakeCapabilities({ requestKinds: ['segment', 'translate', 'meshBuild', 'panoDepth', 'meshCompare'], limits: { faceSizeMax: 1008, facesPerJobMax: 6, wordMax: 64, sentenceMax: 500, readTextLongSideMax: 1600, meshBuild: { inputBytesMax: 4 * 2 ** 30, pointsMax: 50_000_000, panoramasMax: 200, concurrentMax: 1 } }, ...over });

export interface HarnessOptions {
  caps?: Capabilities | null;
  status?: AiStatus;
  images?: PanoImage[];
  crop?: CropBox | null;
  /** サイトのモデルの階の列(既定は BOX と同じ区画・床・上端の階 1 つ)。Result の失敗を渡すと読めない。 */
  floors?: Result<readonly FloorView[]>;
  freeDisk?: number;
  freeMemory?: number;
  views?: { id: number; label: string; streamable: boolean }[];
  lock?: RunLock;
  repository?: Partial<Pick<MeshRepository, 'list' | 'load' | 'save' | 'remove'>>;
}

export function harness(tmp: () => string, opts: HarnessOptions = {}) {
  const userData = tmp();
  const provider = new FakeProvider();
  const lock = opts.lock ?? new RunLock();
  const work = new MeshWork(userData);
  const sent: MeshProgress[] = [];
  const panos: FakePano[] = [];
  const startInference = vi.fn();
  const timers: { fn: () => void; ms: number; off: boolean }[] = [];
  const views = opts.views ?? [
    { id: 5, label: 'DS', streamable: true },
    { id: 6, label: 'DS6', streamable: false },
  ];
  const datasetViews = vi.fn(() => views);
  const listDatasets = vi.fn();
  const source = { datasetViews, listDatasets, readApi: vi.fn(), probe: vi.fn(), fetchTo: vi.fn() } as unknown as MeshOpenSite['source'];
  const images = opts.images ?? [image(1, 5, [1000.25, 2000.5, 50]), image(2, 5, [1001, 2000.5, 50]), image(3, 6, [1000.25, 2000.5, 50])];
  const siteImages = vi.fn(async (): Promise<Result<ReadonlyMap<number, PanoImage>>> => ok(new Map(images.map((i) => [i.imageId, i]))));
  let crop: CropBox | null = opts.crop === undefined ? BOX : opts.crop;
  const repo = {
    list: vi.fn(async () => ok([])),
    load: vi.fn(async () => err('notFound')),
    save: vi.fn(async () => err('storageUnavailable')),
    remove: vi.fn(async () => ok({ filesLeft: false })),
    ...opts.repository,
  } as unknown as Pick<MeshRepository, 'list' | 'load' | 'save' | 'remove'>;
  let n = 0;
  const ply: string[] = [];
  const deps: MeshServiceDeps = {
    provider,
    ai: { status: () => opts.status ?? aiStatus(), capabilities: async () => (opts.caps === undefined ? meshCaps() : opts.caps), siteImages },
    lock,
    work,
    repository: repo,
    cloudVersions: { compute: async () => ({ '5': null }) } as unknown as Pick<CloudVersions, 'compute'>,
    createPano: (spec) => {
      const p = new FakePano(spec.workDir);
      panos.push(p);
      return p;
    },
    startInference,
    freeDiskBytes: async () => opts.freeDisk ?? 1e13,
    freeMemoryBytes: () => opts.freeMemory ?? 1e13,
    threads: () => 4,
    inputPartBytes: 4 * 2 ** 20,
    showSaveDialog: async (name) => {
      ply.push(name);
      return join(userData, name);
    },
    send: (channel, payload) => {
      expect(channel).toBe(MESH_EVENTS.progress);
      sent.push(payload);
    },
    uuid: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
    setTimer: (fn, ms) => {
      const t = { fn, ms, off: false };
      timers.push(t);
      return () => void (t.off = true);
    },
  };
  const service = new MeshService(deps);
  const readFloors = vi.fn(async (): Promise<Result<readonly FloorView[]>> => opts.floors ?? ok([FLOOR]));
  service.siteOpened({ handle: HANDLE, scope: { instanceUrl: 'https://kke.example', siteId: 9 }, source, crop: () => crop, readFloors });
  return {
    service,
    provider,
    lock,
    userData,
    sent,
    panos,
    startInference,
    timers,
    siteImages,
    datasetViews,
    listDatasets,
    repo,
    ply,
    setCrop: (b: CropBox | null) => void (crop = b),
    workDir: (id: string) => join(userData, 'mesh-work', id),
  };
}

export const NO_POINTING = meshCaps({ requestKinds: ['segment', 'translate', 'meshBuild', 'panoDepth'] });

export const prepareReq = (over: Partial<MeshPrepareRequest> = {}): MeshPrepareRequest => ({ handle: HANDLE, box: BOX, datasets: [5], conditions: DEFAULT_MESH_CONDITIONS, estimate: 1_000_000, ...over });

export const pointsOf = (count: number) => ({ positions: new Uint8Array(count * 12).fill(1), colors: new Uint8Array(count * 3).fill(2) });

/** 準備 → パノラマ → 点 1 塊(10 点)まで。 */
export async function toReading(h: ReturnType<typeof harness>, over: Partial<MeshPrepareRequest> = {}) {
  const p = await h.service.prepare(prepareReq(over));
  if (!p.ok) throw new Error(JSON.stringify(p.error));
  const runId = p.value.runId;
  for (const pano of p.value.panoramas) await h.service.pano({ runId, imageId: pano.imageId, requestId: '11111111-1111-4111-8111-111111111111' });
  expect((await h.service.points({ runId, seq: 0, count: 10, ...pointsOf(10) })).ok).toBe(true);
  return { runId, prepared: p.value };
}

export const buildReq = (runId: string, over: Partial<{ representatives: number; chunks: number; rangePoints: number; boxPoints: number }> = {}) => ({ runId, representatives: 10, chunks: 1, rangePoints: 5000, boxPoints: 4000, ...over });

export async function toBuilt(h: ReturnType<typeof harness>, over: Partial<MeshPrepareRequest> = {}) {
  const r = await toReading(h, over);
  const built = await h.service.build(buildReq(r.runId));
  if (!built.ok) throw new Error(JSON.stringify(built.error));
  return { ...r, built: built.value };
}

export const reasonOf = (r: Result<unknown>): unknown => (r.ok ? null : (r.error.reason ?? r.error.kind));

