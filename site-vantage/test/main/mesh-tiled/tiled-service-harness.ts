// TiledService の試験の組み立て(詳細設計 §19.11 の「実行」)。範囲は 2 × 2(W 18・D 14 の箱、s 10、w 1)、パノラマは各タイルの芯の中心に 1 枚、N 2。
// 推論の口は TiledProvider(InferenceProvider の Pick)の型の偽物で、投入した見出しと入力の塊を記録し、タイルごとに答え方を決める。
// MeshService・錠・置き場(TiledStore)・保存先(MemoryStorageProvider)・TiledRepository は本物、パノラマの準備は mesh-service-harness.ts の FakePano。
import { createHash } from 'node:crypto';
import { vi } from 'vitest';
import type { InputClose, InputOpenRequest, JobEvent, JobResult } from '../../../src/main/ai/provider/inference-provider.ts';
import { MemoryStorageProvider } from '../../../src/main/model3d/memory-storage.ts';
import { TiledRepository } from '../../../src/main/mesh-tiled/tiled-repository.ts';
import { TiledService, type TiledProvider, type TiledServiceDeps } from '../../../src/main/mesh-tiled/tiled-service.ts';
import { TiledStore, tiledSiteKey } from '../../../src/main/mesh-tiled/tiled-store.ts';
import type { MeshOpenSite } from '../../../src/main/mesh/mesh-service.ts';
import type { CropBox } from '../../../src/shared/crop.ts';
import { DEFAULT_MESH_CONDITIONS } from '../../../src/shared/mesh-api.ts';
import { type MeshTiledChanged, type MeshTiledNextTile, type MeshTiledPlanRequest, type TiledManifest, MESH_TILED_EVENTS } from '../../../src/shared/mesh-tiled-api.ts';
import { ok } from '../../../src/shared/result.ts';
import { FakePano, HANDLE, aiStatus, harness, image, meshCaps, pointsOf } from '../mesh/mesh-service-harness.ts';
import { fanMesh, resultFrame } from './tiled-files-fixture.ts';

export const TBOX: CropBox = { center: [100, 50, 1.5], size: [18, 14, 3], yaw: 0 };
/** 各タイルの芯の中心のパノラマ(サイト座標)。R の原点は (100, 50, 0)。 */
export const PANOS = { A1: image(11, 5, [96, 48, 1.5]), B1: image(12, 5, [105, 48, 1.5]), A2: image(13, 5, [96, 55, 1.5]), B2: image(14, 5, [105, 55, 1.5]) } as const;
export const SCOPE = { instanceUrl: 'https://kke.example', siteId: 9 };

export const planReq = (over: Partial<MeshTiledPlanRequest> = {}): MeshTiledPlanRequest => ({
  handle: HANDLE,
  range: { kind: 'box', box: TBOX },
  datasets: [5],
  conditions: DEFAULT_MESH_CONDITIONS,
  tiled: { threshold: 15, tileSize: 10, overlap: 1, concurrency: 2 },
  estimates: Array.from({ length: 4 }, () => ({ range: 20_000, core: 10_000 })),
  ...over,
});

/** タイルの答え方。ok は済み、hold は答えを止める(complete で返す)、他は失敗の結果。 */
export type TileAnswer = 'ok' | 'hold' | JobResult;

interface Input {
  readonly request: InputOpenRequest;
  readonly jobId: string;
  readonly tile: string;
  readonly parts: Uint8Array[];
  close: InputClose | null;
}

/** 偽の推論の口(TiledProvider の型だけ)。 */
export class TiledFakeProvider implements TiledProvider {
  readonly inputs: Input[] = [];
  readonly cancelled: string[] = [];
  readonly #listeners = new Set<(e: JobEvent) => void>();
  readonly #results = new Map<string, JobResult>();
  readonly #parts = new Map<string, Uint8Array>();
  answer: (tile: string, attempt: number) => TileAnswer = () => 'ok';
  /** cancel に応える時間(ms)。 */
  cancelDelayMs = 0;
  openFails = false;
  #n = 0;

  emit(e: JobEvent): void {
    for (const l of [...this.#listeners]) l(e);
  }
  onJob: TiledProvider['onJob'] = (l) => {
    this.#listeners.add(l);
    return () => void this.#listeners.delete(l);
  };
  cancel: TiledProvider['cancel'] = async (jobId) => {
    this.cancelled.push(jobId);
    if (this.cancelDelayMs > 0) await new Promise((r) => setTimeout(r, this.cancelDelayMs));
  };
  result: TiledProvider['result'] = async (jobId) => this.#results.get(jobId) ?? { ok: false, failure: 'unavailable' };
  status: TiledProvider['status'] = async () => ({ state: 'unknown' });
  openInput: TiledProvider['openInput'] = async (request) => {
    if (this.openFails) throw new Error('down');
    const jobId = `job-${++this.#n}`;
    const header = request.header as unknown as { tile?: { name: string } };
    this.inputs.push({ request, jobId, tile: header.tile?.name ?? '', parts: [], close: null });
    return { jobId };
  };
  sendInputPart: TiledProvider['sendInputPart'] = async (jobId, _seq, bytes) => {
    this.inputs.find((i) => i.jobId === jobId)?.parts.push(bytes.slice());
  };
  closeInput: TiledProvider['closeInput'] = async (jobId, close) => {
    const input = this.inputs.find((i) => i.jobId === jobId)!;
    input.close = close;
    const attempt = this.inputs.filter((i) => i.tile === input.tile).length;
    const a = this.answer(input.tile, attempt);
    if (a === 'hold') return;
    queueMicrotask(() => this.complete(jobId, a));
  };
  resultPart: TiledProvider['resultPart'] = async (jobId, seq) => {
    const p = this.#parts.get(jobId);
    if (p === undefined || seq !== 0) throw new Error('no part');
    return p;
  };

  /** ジョブを済ませる(ok なら芯の中に収まる faces 面の扇形を返す。粗さの段はその半分と 4 分の 1)。 */
  complete(jobId: string, a: Exclude<TileAnswer, 'hold'> = 'ok', faces = this.faces(this.inputs.find((i) => i.jobId === jobId)?.tile ?? '')): void {
    if (a === 'ok') {
      const fan = fanMesh(faces);
      const mesh = { ...fan, marks: new Uint8Array(faces), distances: new Float32Array(faces).fill(0.01) };
      const coarse = (k: number) => ({ vertices: fan.vertices, colors: fan.colors, faces: fan.faces.slice(0, Math.max(1, Math.floor(faces / k)) * 3) });
      const body = resultFrame(mesh, coarse(2), coarse(4), { stats: { facesInitial: faces + 8 } });
      this.#parts.set(jobId, body);
      this.#results.set(jobId, { ok: true, kind: 'meshBuild', value: { parts: 1, totalBytes: body.byteLength, sha256: createHash('sha256').update(body).digest('hex') } });
    } else this.#results.set(jobId, a);
    this.emit({ jobId, state: a === 'ok' || a.ok ? 'done' : 'failed', done: 1, total: 1 });
  }

  /** タイルごとの面の数(既定 12)。 */
  faces: (tile: string) => number = () => 12;

  jobOf(tile: string): string | undefined {
    return this.inputs.filter((i) => i.tile === tile).at(-1)?.jobId;
  }
}

export interface TiledHarnessOptions {
  images?: ReturnType<typeof image>[];
  freeMemory?: number;
  maxFileBytes?: number;
  lod?: TiledServiceDeps['lod'];
  views?: { id: number; label: string; streamable: boolean }[];
  versions?: Record<string, null | { metadataSha256: string; hierarchySha256: string; octreeLength: number }>;
  meshing?: boolean;
  userData?: string;
  inputBytesMax?: number;
  plyPath?: string;
}

export function tiledHarness(tmp: () => string, opts: TiledHarnessOptions = {}) {
  const images = opts.images ?? Object.values(PANOS);
  const m = harness(tmp, { images, crop: TBOX });
  const userData = opts.userData ?? m.userData;
  const provider = new TiledFakeProvider();
  const store = new TiledStore(userData, { freeBytes: async () => 1e13 });
  const storage = new MemoryStorageProvider({ guarantee: 'A', ...(opts.maxFileBytes === undefined ? {} : { maxFileBytes: opts.maxFileBytes }) });
  const repository = new TiledRepository(storage);
  const sent: MeshTiledChanged[] = [];
  const panos: FakePano[] = [];
  let views = opts.views ?? [{ id: 5, label: 'DS', streamable: true }];
  let clock = Date.parse('2026-11-04T09:00:00.000Z');
  const timers: { fn: () => void; ms: number }[] = [];
  const ply: string[] = [];
  const source = { datasetViews: vi.fn(() => views), listDatasets: vi.fn(), readApi: vi.fn(), probe: vi.fn(), fetchTo: vi.fn() } as unknown as MeshOpenSite['source'];
  let n = 0;
  let meshing = opts.meshing ?? true;
  const caps = () => (meshing ? meshCaps({ limits: { faceSizeMax: 1008, facesPerJobMax: 6, wordMax: 64, sentenceMax: 500, readTextLongSideMax: 1600, meshBuild: { inputBytesMax: opts.inputBytesMax ?? 4 * 2 ** 30, pointsMax: 50_000_000, panoramasMax: 200, concurrentMax: 8 } } }) : null);
  let versions = opts.versions ?? { '5': null };
  const deps: TiledServiceDeps = {
    userData,
    provider,
    ai: {
      status: () => aiStatusOf(meshing),
      capabilities: async () => caps(),
      siteImages: async () => ok(new Map(images.map((i) => [i.imageId, i]))),
    },
    lock: m.lock,
    mesh: m.service,
    store,
    repository,
    maxFileBytes: async () => opts.maxFileBytes ?? 1024 ** 3,
    cloudVersions: { compute: async (_s: unknown, _src: unknown, ids: readonly number[]) => Object.fromEntries(ids.map((id) => [String(id), versions[String(id)] ?? null])) } as unknown as TiledServiceDeps['cloudVersions'],
    createPano: (spec) => {
      const p = new FakePano(spec.workDir);
      panos.push(p);
      return p;
    },
    startInference: vi.fn(),
    disk: async () => ({ work: { drive: 'a', free: 1e14 }, temp: { drive: 'b', free: 1e14 } }),
    cores: () => 8,
    freeMemoryBytes: () => opts.freeMemory ?? 1e13,
    showSaveDialog: async (name) => {
      ply.push(name);
      return opts.plyPath === undefined ? null : opts.plyPath;
    },
    send: (channel, payload) => {
      if (channel === MESH_TILED_EVENTS.changed) sent.push(payload as MeshTiledChanged);
    },
    lod: opts.lod === undefined ? null : opts.lod,
    uuid: () => `00000000-0000-4000-9000-${String(++n).padStart(12, '0')}`,
    inputPartBytes: 4 * 2 ** 20,
    now: () => new Date(clock),
    setTimer: (fn, ms) => {
      const t = { fn, ms };
      timers.push(t);
      return () => void timers.splice(timers.indexOf(t) >>> 0, timers.includes(t) ? 1 : 0);
    },
  };
  const service = new TiledService(deps);
  const site = { handle: HANDLE, scope: SCOPE, source, crop: () => TBOX, readFloors: async () => ok([]) };
  service.siteOpened(site);
  return {
    service,
    mesh: m.service,
    meshHarness: m,
    provider,
    store,
    storage,
    repository,
    sent,
    panos,
    lock: m.lock,
    userData,
    deps,
    site,
    setMeshing: (v: boolean) => void (meshing = v),
    setViews: (v: typeof views) => void (views = v),
    advance: (ms: number) => void (clock += ms),
    timers,
    ply,
    setVersions: (v: typeof versions) => void (versions = v),
    manifest: async (): Promise<TiledManifest | null> => {
      const r = await store.readManifest(siteKey());
      return r.state === 'ok' ? r.manifest : null;
    },
    siteKey,
  };
}

function aiStatusOf(meshing: boolean) {
  return aiStatus(meshing ? {} : { meshing: { usable: false, reason: 'notInstalled' } });
}

export const siteKey = () => ({ key: tiledSiteKey(SCOPE.instanceUrl), siteId: SCOPE.siteId });

export type TiledH = ReturnType<typeof tiledHarness>;

/** renderer の準備の代わり: パノラマ・点 1 塊(10 点)・build。 */
export async function prepareTile(h: TiledH, tile: MeshTiledNextTile, over: { boxPoints?: number } = {}) {
  for (const p of tile.panoramas) {
    const r = await h.mesh.pano({ runId: tile.tileRunId, imageId: p.imageId, requestId: '11111111-1111-4111-8111-111111111111' });
    if (!r.ok) throw new Error(`pano ${JSON.stringify(r.error)}`);
  }
  const pr = await h.mesh.points({ runId: tile.tileRunId, seq: 0, count: 10, ...pointsOf(10) });
  if (!pr.ok) throw new Error(`points ${JSON.stringify(pr.error)}`);
  return h.service.build({ tileRunId: tile.tileRunId, representatives: 10, chunks: 1, rangePoints: 2000, boxPoints: over.boxPoints ?? 1500 });
}

/** plan → start。 */
export async function startRun(h: TiledH, over: Partial<MeshTiledPlanRequest> = {}): Promise<string> {
  const p = await h.service.plan(planReq(over));
  if (!p.ok) throw new Error(`plan ${JSON.stringify(p.error)}`);
  const s = await h.service.start({ planId: p.value.planId, discard: true });
  if (!s.ok) throw new Error(`start ${JSON.stringify(s.error)}`);
  return s.value.runId;
}

/** next でタイルを受ける(終わりなら null)。 */
export async function nextTile(h: TiledH, runId: string): Promise<MeshTiledNextTile | null> {
  const r = await h.service.next(runId);
  if (!r.ok) throw new Error(`next ${JSON.stringify(r.error)}`);
  return 'tile' in r.value ? r.value.tile : null;
}

/** 全タイルを順に準備して終わりまで流す。 */
export async function runAll(h: TiledH, runId: string): Promise<string[]> {
  const order: string[] = [];
  for (;;) {
    const t = await nextTile(h, runId);
    if (t === null) break;
    order.push(t.name);
    const b = await prepareTile(h, t);
    if (!b.ok) throw new Error(`build ${JSON.stringify(b.error)}`);
  }
  await vi.waitFor(() => {
    if (h.service.state() === 'running' || h.service.state() === 'cancelling') throw new Error('running');
  });
  return order;
}
