// BimService の試験の組み立て(詳細設計 §18.4.1・§18.4.3・§18.4.4)。bim-service.test.ts・bim-export.test.ts が使う。推論の口は BimServiceDeps['provider'] の型
// (InferenceProvider の Pick)の偽物、錠・作業の置き場(MeshWork の bim-work)・mesh-input・mesh-output・bim-repository・メモリの保存先は本物(一時のフォルダ)。
import { createHash } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CloudVersions } from '../../../src/main/ai/cloud-version.ts';
import { buildFrames } from '../../../src/main/ai/frames.ts';
import type { Capabilities, InputClose, InputOpenRequest, JobEvent, JobRequest, JobResult } from '../../../src/main/ai/provider/inference-provider.ts';
import { RunLock } from '../../../src/main/ai/run-lock.ts';
import { BIM_WORK_DIR } from '../../../src/main/bim/bim-input.ts';
import { BimRepository, type BimStorage } from '../../../src/main/bim/bim-repository.ts';
import { BimService, type BimLabelRow, type BimOpenSite, type BimPanoramaRow, type BimServiceDeps } from '../../../src/main/bim/bim-service.ts';
import { MeshWork } from '../../../src/main/mesh/mesh-work.ts';
import { MemoryStorageProvider } from '../../../src/main/model3d/memory-storage.ts';
import { StorageError, type PlacementScope } from '../../../src/main/model3d/storage-provider.ts';
import type { CloudVersion } from '../../../src/shared/ai-api.ts';
import { BIM_EVENTS, type BimChanged, type BimMember, type BimProgress, type BimRecord, DEFAULT_BIM_SETTINGS, type BimSettings, emptyBimRecord, encodeBimRecord } from '../../../src/shared/bim-api.ts';
import type { FloorView } from '../../../src/shared/bridge-api.ts';
import type { CropBox } from '../../../src/shared/crop.ts';
import { type Result, err, ok } from '../../../src/shared/result.ts';
import { fakeCapabilities } from '../ai/fake-provider.ts';

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const BOX: CropBox = { center: [1000.25, 2000.5, 50], size: [10, 8, 3], yaw: 0.3 };
export const HANDLE = 7;
export const SCOPE: PlacementScope = { instanceUrl: 'https://ivion.example.com', siteId: 42 };
export const V1: CloudVersion = { metadataSha256: 'a'.repeat(64), hierarchySha256: 'b'.repeat(64), octreeLength: 100 };
export const V2: CloudVersion = { metadataSha256: 'c'.repeat(64), hierarchySha256: 'd'.repeat(64), octreeLength: 100 };
/** 偽の口が返すパス・鍵・ポートの目印(戻りと知らせに出ないことを見る)。 */
export const SECRET_MARKS = ['/home/sv/', 'C:\\\\', 'secret-key', ':8765'];

export const bimCaps = (over: Partial<Capabilities> = {}): Capabilities =>
  fakeCapabilities({ requestKinds: ['segment', 'translate', 'meshBuild', 'bimFit', 'ifcExport', 'glbExport'], ...over });

export const evidence = { confidence: 0.8, points: 1200, rmsMm: 3, p95Mm: 6, coverage: 0.9, labelRatio: null, hullOutline: false, panoramas: [] };

/** 相対の座標の壁と配管(結果の見出しの members)。 */
export const relWall = { kind: 'wall', params: { start: [-1, 0], end: [1, 0], thickness: 0.2, bottom: -1, top: 1.5, openings: [] }, defaultThickness: false, evidence };
export const relPipe = { kind: 'pipe', params: { axis: [[0, -1, 1], [0, 1, 1]], diameters: [0.1] }, defaultThickness: false, evidence };

/** 結果の本文(枠の形・塊なし)。 */
export function resultBody(header: Record<string, unknown>): Uint8Array {
  return buildFrames(header, []);
}

/** count 点の 13 バイトの塊(位置は i、種類は i % 8)。 */
export function chunk(count: number, base = 0): Uint8Array {
  const out = new Uint8Array(count * 13);
  const f = new Float32Array(out.buffer, 0, count * 3);
  for (let i = 0; i < count * 3; i++) f[i] = base + i;
  for (let i = 0; i < count; i++) out[count * 12 + i] = (base + i) % 8;
  return out;
}

export type FitOutcome = { kind: 'result'; body: Uint8Array } | { kind: 'failure'; result: JobResult } | { kind: 'hold' };

/** 偽の推論の口(BimServiceDeps['provider'] の型だけ)。 */
export class FakeProvider implements Pick<BimServiceDeps['provider'], keyof BimServiceDeps['provider']> {
  readonly submitted: JobRequest[] = [];
  readonly cancelled: string[] = [];
  readonly inputs: { request: InputOpenRequest; parts: number[]; close: InputClose | null }[] = [];
  readonly #listeners = new Set<(e: JobEvent) => void>();
  readonly #results = new Map<string, JobResult>();
  readonly #parts = new Map<string, readonly Uint8Array[]>();
  fit: () => FitOutcome = () => ({ kind: 'result', body: resultBody({ status: 'ok', members: [relWall], stats: { points: 10000 }, libs: [{ name: 'open3d', version: '0.19.0' }] }) });
  /** 閉じた後(結果の前)に出す進み。 */
  events: Omit<JobEvent, 'jobId'>[] = [];
  exportResult: (r: JobRequest) => JobResult | 'hold' = (r) =>
    r.kind === 'ifcExport' ? { ok: true, kind: 'ifcExport', value: { status: 'ok', bytes: new Uint8Array([1, 2, 3]), invalid: [], counts: {} } } : { ok: true, kind: 'glbExport', value: { bytes: new Uint8Array([4, 5]), count: r.kind === 'glbExport' ? r.payload.members.length : 0 } };
  partGate: ((seq: number) => Promise<void>) | null = null;
  cancelGate: Promise<void> | null = null;
  #n = 0;

  emit(e: JobEvent): void {
    for (const l of [...this.#listeners]) l(e);
  }

  submit: BimServiceDeps['provider']['submit'] = async (request) => {
    const jobId = `job-${++this.#n}`;
    this.submitted.push(request);
    const r = this.exportResult(request);
    if (r !== 'hold') {
      this.#results.set(jobId, r);
      queueMicrotask(() => this.emit({ jobId, state: r.ok ? 'done' : 'failed', done: 1, total: 1 }));
    }
    return { jobId };
  };
  onJob: BimServiceDeps['provider']['onJob'] = (l) => {
    this.#listeners.add(l);
    return () => void this.#listeners.delete(l);
  };
  cancel: BimServiceDeps['provider']['cancel'] = async (jobId) => {
    this.cancelled.push(jobId);
    await this.cancelGate;
  };
  result: BimServiceDeps['provider']['result'] = async (jobId) => this.#results.get(jobId) ?? { ok: false, failure: 'unavailable' };
  openInput: BimServiceDeps['provider']['openInput'] = async (request) => {
    this.inputs.push({ request, parts: [], close: null });
    return { jobId: `fit-${request.requestId}` };
  };
  sendInputPart: BimServiceDeps['provider']['sendInputPart'] = async (jobId, seq) => {
    await this.partGate?.(seq);
    this.inputs.find((i) => `fit-${i.request.requestId}` === jobId)?.parts.push(seq);
  };
  closeInput: BimServiceDeps['provider']['closeInput'] = async (jobId, close) => {
    const input = this.inputs.find((i) => `fit-${i.request.requestId}` === jobId)!;
    input.close = close;
    const o = this.fit();
    if (o.kind === 'hold') return;
    const events = [...this.events];
    if (o.kind === 'failure') {
      this.#results.set(jobId, o.result);
    } else {
      const body = o.body;
      this.#results.set(jobId, { ok: true, kind: 'bimFit', value: { parts: 1, totalBytes: body.byteLength, sha256: createHash('sha256').update(body).digest('hex') } });
      this.#parts.set(jobId, [body]);
    }
    queueMicrotask(() => {
      for (const e of events) this.emit({ jobId, ...e });
      this.emit({ jobId, state: o.kind === 'failure' ? 'failed' : 'done', done: 1, total: 1 });
    });
  };
  resultPart: BimServiceDeps['provider']['resultPart'] = async (jobId, seq) => {
    const p = this.#parts.get(jobId)?.[seq];
    if (p === undefined) throw new Error('no part');
    return p;
  };
  /** 開いた入力の jobId(最後のもの)。 */
  lastJob(): string | null {
    const i = this.inputs.at(-1);
    return i === undefined ? null : `fit-${i.request.requestId}`;
  }
  /** 開いた bimFit の見出し(最後のもの)。 */
  lastHeader(): Extract<InputOpenRequest, { kind: 'bimFit' }>['header'] {
    const r = this.inputs.at(-1)!.request;
    if (r.kind !== 'bimFit') throw new Error('not bimFit');
    return r.header;
  }
}

/** 試験が差し込める保存先(メモリの保存先の前に置く。conflict などを先頭から n 回返す)。 */
export class InjectStorage implements BimStorage {
  readonly inner: MemoryStorageProvider;
  putFailures: StorageError[] = [];
  puts = 0;
  gets = 0;
  getFailure: StorageError | null = null;
  constructor(inner: MemoryStorageProvider) {
    this.inner = inner;
  }
  getSiteDoc: BimStorage['getSiteDoc'] = async (scope, name) => {
    this.gets++;
    if (this.getFailure !== null) throw this.getFailure;
    return this.inner.getSiteDoc(scope, name);
  };
  putSiteDoc: BimStorage['putSiteDoc'] = async (scope, name, bytes, condition, op) => {
    this.puts++;
    const f = this.putFailures.shift();
    if (f !== undefined) throw f;
    return this.inner.putSiteDoc(scope, name, bytes, condition, op);
  };
  removeSiteDoc: BimStorage['removeSiteDoc'] = (scope, name, expected) => this.inner.removeSiteDoc(scope, name, expected);
}

/** 試験の中で直接組む部材。 */
export function member(over: Partial<BimMember> & { readonly id: string }): BimMember {
  const params = { start: [0, 0], end: [4, 0], thickness: 0.2, bottom: 0, top: 3, openings: [] } as const;
  return {
    kind: 'wall',
    seq: 1,
    params,
    state: 'approved',
    fitted: params,
    defaultThickness: false,
    evidence,
    external: { plateRecordId: null, equipmentKey: null, poiId: null },
    runId: '00000000-0000-4000-8000-0000000000aa',
    changedAt: '2026-11-01T00:00:00.000Z',
    changedBy: 'fit',
    ...over,
  } as BimMember;
}

export interface Harness {
  readonly svc: BimService;
  readonly provider: FakeProvider;
  readonly lock: RunLock;
  readonly storage: InjectStorage;
  readonly memory: MemoryStorageProvider;
  readonly userData: string;
  readonly sent: { channel: string; payload: BimProgress | BimChanged }[];
  readonly removed: string[];
  readonly site: BimOpenSite;
  settings: BimSettings;
  caps: Capabilities | null;
  installed: boolean;
  free: number;
  panoramas: Result<readonly BimPanoramaRow[]>;
  labels: readonly BimLabelRow[];
  versions: Record<string, CloudVersion | null>;
  floors: readonly FloorView[];
  crop: CropBox | null;
  dialog: (name: string, format: 'ifc' | 'glb') => Promise<string | null>;
  dialogNames: string[];
  now: Date;
  /** 記録を保存先へ直に置く。 */
  put(record: BimRecord | Uint8Array): Promise<void>;
  /** サイトを開き直す(同じ範囲)。 */
  reopen(): void;
}

export function harness(over: Partial<BimServiceDeps> = {}): Harness {
  const userData = mkdtempSync(join(tmpdir(), 'sv-bim-'));
  const memory = new MemoryStorageProvider({ guarantee: 'A' });
  const storage = new InjectStorage(memory);
  const provider = new FakeProvider();
  const lock = new RunLock();
  const work = new MeshWork(userData, undefined, BIM_WORK_DIR);
  const removed: string[] = [];
  const sent: Harness['sent'] = [];
  let n = 0;
  const h = {
    provider,
    lock,
    storage,
    memory,
    userData,
    sent,
    removed,
    settings: { ...DEFAULT_BIM_SETTINGS },
    caps: bimCaps(),
    installed: true,
    free: 100 * 1024 ** 3,
    panoramas: ok([]) as Result<readonly BimPanoramaRow[]>,
    labels: [] as readonly BimLabelRow[],
    versions: {} as Record<string, CloudVersion | null>,
    floors: [] as readonly FloorView[],
    crop: BOX as CropBox | null,
    dialog: async (name: string): Promise<string | null> => join(userData, name),
    dialogNames: [] as string[],
    now: new Date(2026, 10, 3, 9, 5),
  } as unknown as Harness & { svc: BimService; site: BimOpenSite };
  const source = {
    readApi: async () => new Uint8Array(),
    probe: async () => ({ length: 0 }),
    fetchTo: async () => undefined,
    datasetViews: () => [{ id: 1, label: 'd1', streamable: true }],
  } as unknown as BimOpenSite['source'];
  const site: BimOpenSite = {
    handle: HANDLE,
    scope: SCOPE,
    source,
    crop: () => h.crop,
    readFloors: async () => ok(h.floors),
    siteName: () => '東棟',
  };
  const svc = new BimService({
    provider,
    ai: { status: () => ({ version: '1.2.0', installed: h.installed }), capabilities: async () => h.caps },
    lock,
    work: { create: (id) => work.create(id), dirOf: (id) => work.dirOf(id), startRemove: (id) => { removed.push(id); void work.remove(id); } },
    repository: new BimRepository(() => storage),
    labels: { list: async () => ok(h.labels) },
    cloudVersions: { compute: async () => ({ ...h.versions }) } as unknown as Pick<CloudVersions, 'compute'>,
    listPanoramas: async () => h.panoramas,
    settings: () => h.settings,
    freeDiskBytes: async () => h.free,
    showSaveDialog: async (name, format) => {
      h.dialogNames.push(name);
      return h.dialog(name, format);
    },
    watch: (scope, listener) => memory.watch(scope, listener),
    send: (channel, payload) => {
      if (channel === BIM_EVENTS.progress || channel === BIM_EVENTS.changed) sent.push({ channel, payload });
    },
    threads: () => 4,
    uuid: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
    now: () => h.now,
    inputPartBytes: 64 * 1024,
    ...over,
  });
  h.svc = svc;
  h.site = site;
  h.put = async (record) => {
    const bytes = record instanceof Uint8Array ? record : encodeBimRecord(record);
    await memory.external().writeSiteDoc(SCOPE, 'bim', bytes);
    // 外からの書き込みの知らせ(bim:changed)が届き終わってから数え直す。
    await new Promise((r) => setTimeout(r, 0));
    sent.length = 0;
  };
  h.reopen = () => svc.siteOpened(site);
  svc.siteOpened(site);
  return h;
}

export const fitRange = { kind: 'crop' as const, box: BOX };

/** 準備して count 点を 1 塊で送った実行の ID。 */
export async function readyRun(h: Harness, count = 10_000): Promise<string> {
  const p = await h.svc.prepare({ handle: HANDLE, range: fitRange, labels: [], estimate: 20_000 });
  if (!p.ok) throw new Error(`prepare failed ${JSON.stringify(p.error)}`);
  const r = await h.svc.points({ runId: p.value.runId, seq: 0, count, bytes: chunk(count) });
  if (!r.ok) throw new Error('points failed');
  return p.value.runId;
}

export { emptyBimRecord, err, ok, StorageError };
