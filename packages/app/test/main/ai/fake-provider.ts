// 偽の推論の口(詳細設計 §15.11)。InferenceProvider を満たし、能力・状態・ジョブの結果と失敗の種別を筋書きで返す。子プロセスと HTTP を起こさない。
// アプリの側(AiService など)の単体試験が使う。口の型に無いものは試験の操作(set*・complete・控えの配列)だけで、口のメンバとしては生やさない。
import {
  type Capabilities, type FaceResult, type FailureKind, type InferenceProvider, type InputClose, type InputOpenRequest, type JobEvent, type JobFailureReason, type JobRequest, type JobResult,
  type JobState, type JobStatus, type Lane, type PlateFaceResult, type ProviderState, type ReadTextValue, type RestReason, type SegmentValue, type TierSetting, InputError, laneOf,
} from '../../../src/main/ai/provider/inference-provider.ts';

/** 1 面のマスク(1,008² / 8 バイト)。 */
export const MASK_BYTES = 127_008;

/** 使える local と同じ形の能力。over で上書きする。 */
export function fakeCapabilities(over: Partial<Capabilities> = {}): Capabilities {
  return {
    available: true,
    reasons: [],
    requestKinds: ['segment', 'translate', 'plateDetect', 'readText'],
    readers: ['vlm', 'ocr'],
    lanes: { gpu: 1, cpu: 1 },
    methods: ['word', 'sentence'],
    tiers: [1, 2],
    autoTier: 2,
    tier: 2,
    tierFallback: [],
    models: [{ id: 'sam3.1', revision: '1'.repeat(40), licenseName: 'SAM License' }],
    precision: 'bf16',
    limits: { faceSizeMax: 1008, facesPerJobMax: 6, wordMax: 64, sentenceMax: 500, readTextLongSideMax: 1600 },
    notices: [],
    languages: { word: ['en'], sentence: ['*'], translateFrom: ['*'] },
    place: { form: 'native', gpu: { name: 'GPU A', totalMiB: 8192, freeMiB: 7000 } },
    ocr: { installed: true, ok: true, version: '3.1.0' },
    ...over,
  };
}

/** 切り出しの成功。faces の状態は statuses(面の番号 → 状態)で替え、物は objects 個(マスクは fill で埋める)。 */
export function segmentResult(request: JobRequest, opts: { readonly statuses?: Readonly<Record<number, FaceResult['status']>>; readonly objects?: number; readonly fill?: number } = {}): JobResult {
  if (request.kind !== 'segment') throw new Error('segment only');
  const faces: FaceResult[] = request.payload.faces.map((f) => {
    const status = opts.statuses?.[f.face] ?? 'ok';
    const n = status === 'ok' ? (opts.objects ?? 1) : 0;
    return {
      face: f.face,
      status,
      objects: Array.from({ length: n }, () => ({ score: 0.9, mask: new Uint8Array(MASK_BYTES).fill(opts.fill ?? 0xff) })),
      boxesInvalid: 0,
      boxesOverLimit: 0,
    };
  });
  const value: SegmentValue = { faces, tier: request.tier, precision: 'bf16', models: [{ id: 'sam3.1', revision: '1'.repeat(40), licenseName: 'SAM License' }] };
  return { ok: true, kind: 'segment', value };
}

export const translateResult = (phrase: string): JobResult => ({ ok: true, kind: 'translate', value: { phrase } });

/** プレートを探す成功。面ごとに plates 個のプレート(候補は要求の最初のグループ)。statuses で面の状態を替える。 */
export function plateDetectResult(request: JobRequest, opts: { readonly statuses?: Readonly<Record<number, PlateFaceResult['status']>>; readonly plates?: number } = {}): JobResult {
  if (request.kind !== 'plateDetect') throw new Error('plateDetect only');
  const groupId = request.payload.groups[0]?.id ?? 'g';
  const faces: PlateFaceResult[] = request.payload.faces.map((f) => {
    const status = opts.statuses?.[f.face] ?? 'ok';
    const n = status === 'ok' ? (opts.plates ?? 1) : 0;
    return {
      face: f.face,
      status,
      plates: Array.from({ length: n }, () => ({ box: [100, 100, 200, 200] as const, groups: [{ id: groupId, score: 0.9 }], mask: new Uint8Array(MASK_BYTES).fill(0xff) })),
      boxesInvalid: 0,
      boxesOverLimit: 0,
    };
  });
  return { ok: true, kind: 'plateDetect', value: { faces, tier: request.tier, precision: 'bf16', models: [{ id: 'sam3.1', revision: '1'.repeat(40), licenseName: 'SAM License' }] } };
}

/** 文字を読む成功。読み手の側だけを持つ(status が ok でなければ持たない)。 */
export function readTextResult(request: JobRequest, opts: { readonly status?: ReadTextValue['status']; readonly lines?: readonly string[] } = {}): JobResult {
  if (request.kind !== 'readText') throw new Error('readText only');
  const status = opts.status ?? 'ok';
  const lines = opts.lines ?? ['AB-123'];
  if (status !== 'ok') return { ok: true, kind: 'readText', value: { status, model: { id: request.payload.reader, revision: 'r' } } };
  const value: ReadTextValue =
    request.payload.reader === 'vlm'
      ? { status, model: { id: 'qwen3-vl-4b', revision: 'r' }, vlm: { readable: true, lines, items: {}, arrow: { kind: 'none' } } }
      : { status, model: { id: 'pp-ocrv5', revision: 'r' }, ocr: { lines: lines.map((text) => ({ text, score: 0.95, poly: [[0, 0], [10, 0], [10, 5], [0, 5]] as const, vertical: false })) } };
  return { ok: true, kind: 'readText', value };
}

export const failureResult = (failure: FailureKind, reason?: JobFailureReason, retryAfterMs?: number): JobResult => ({
  ok: false,
  failure,
  ...(reason === undefined ? {} : { reason }),
  ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
});

/** IFC の書き出しの結果(詳細設計 §18.3.3)。schemaInvalid は bytes が null。 */
export const ifcExportResult = (opts: { readonly status?: 'ok' | 'schemaInvalid'; readonly bytes?: Uint8Array; readonly invalid?: readonly string[]; readonly counts?: Readonly<Record<string, number>> } = {}): JobResult => {
  const status = opts.status ?? 'ok';
  return { ok: true, kind: 'ifcExport', value: { status, bytes: status === 'ok' ? (opts.bytes ?? new TextEncoder().encode('ISO-10303-21;')) : null, invalid: opts.invalid ?? [], counts: opts.counts ?? {} } };
};

/** GLB の書き出しの結果。 */
export const glbExportResult = (count: number, bytes: Uint8Array = new Uint8Array([0x67, 0x6c, 0x54, 0x46])): JobResult => ({ ok: true, kind: 'glbExport', value: { bytes, count } });

/**
 * ジョブの筋書き。結果を返すと投入の後(次の microtask)に running を経てその結果で終わる。
 * 'hold' はジョブを running のまま止め、試験が complete で終わらせる。
 */
export type JobScript = (request: JobRequest, index: number) => JobResult | 'hold';

interface FakeJob {
  /** submit の要求(入力を分けて送るジョブは null)。 */
  readonly request: JobRequest | null;
  /** 入力を分けて送るジョブの段の進み(stage で知らせる)。 */
  progress?: { readonly stage: string; readonly ratio: number };
  state: JobState;
  done: number;
  readonly total: number;
  result: JobResult | null;
}

export class FakeProvider implements InferenceProvider {
  readonly kind = 'local' as const;
  /** 投入された要求(同じ requestId の 2 回目は数えない)。 */
  readonly submitted: JobRequest[] = [];
  readonly cancelled: string[] = [];
  readonly rested: RestReason[] = [];
  readonly capabilityCalls: TierSetting[] = [];
  /** 通り道ごとの、running のジョブの同時の数の最大(§16.4.1 の並べての投入の確かめ)。 */
  readonly maxRunning: Record<Lane, number> = { gpu: 0, cpu: 0 };
  /** 能力の問い合わせの結果。関数なら設定の段ごとに作る。 */
  caps: Capabilities | ((tier: TierSetting) => Capabilities);
  script: JobScript;
  private current: ProviderState;
  private readonly jobs = new Map<string, FakeJob>();
  private readonly stateListeners = new Set<(s: ProviderState) => void>();
  private readonly jobListeners = new Set<(e: JobEvent) => void>();

  constructor(options: { readonly caps?: Capabilities | ((tier: TierSetting) => Capabilities); readonly state?: ProviderState; readonly script?: JobScript } = {}) {
    this.caps = options.caps ?? fakeCapabilities();
    this.current = options.state ?? { state: 'stopped' };
    this.script = options.script ?? ((req) => (req.kind === 'segment' ? segmentResult(req) : translateResult('fire extinguisher')));
  }

  // ---- 試験の操作 ----

  /** 状態を変えて onState へ知らせる。 */
  setState(state: ProviderState): void {
    this.current = state;
    for (const l of [...this.stateListeners]) l(state);
  }

  /** hold にしたジョブを終わらせる。 */
  complete(jobId: string, result: JobResult): void {
    const job = this.jobs.get(jobId);
    if (job === undefined || job.result !== null) return;
    this.end(jobId, job, result);
  }

  /** 段の進みを知らせる(running のまま。bimFit・meshBuild の段の名前と段の中の進み)。 */
  stage(jobId: string, stage: string, ratio: number): void {
    const job = this.jobs.get(jobId);
    if (job === undefined || job.result !== null) return;
    job.state = 'running';
    job.progress = { stage, ratio };
    this.emit(jobId, job);
  }

  /** 進みだけを知らせる(running のまま)。 */
  progress(jobId: string, done: number): void {
    const job = this.jobs.get(jobId);
    if (job === undefined || job.result !== null) return;
    job.done = done;
    this.emit(jobId, job);
  }

  /** 控えにあるジョブの ID(result で受け取ったものは消える)。 */
  heldJobs(): string[] {
    return [...this.jobs.keys()];
  }

  // ---- InferenceProvider ----

  async capabilities(preferredTier: TierSetting): Promise<Capabilities> {
    this.capabilityCalls.push(preferredTier);
    return typeof this.caps === 'function' ? this.caps(preferredTier) : this.caps;
  }

  state(): ProviderState {
    return this.current;
  }

  onState(listener: (state: ProviderState) => void): () => void {
    this.stateListeners.add(listener);
    return () => void this.stateListeners.delete(listener);
  }

  async submit(request: JobRequest): Promise<{ readonly jobId: string }> {
    const jobId = request.requestId;
    if (this.jobs.has(jobId)) return { jobId };
    const index = this.submitted.length;
    this.submitted.push(request);
    const total = request.kind === 'segment' || request.kind === 'plateDetect' ? request.payload.faces.length : 1;
    const job: FakeJob = { request, state: 'queued', done: 0, total, result: null };
    this.jobs.set(jobId, job);
    this.emit(jobId, job);
    queueMicrotask(() => {
      if (job.result !== null) return;
      job.state = 'running';
      const lane = laneOf(request);
      const running = [...this.jobs.values()].filter((j) => j.state === 'running' && (j.request === null ? 'cpu' : laneOf(j.request)) === lane).length;
      this.maxRunning[lane] = Math.max(this.maxRunning[lane], running);
      this.emit(jobId, job);
      const r = this.script(request, index);
      if (r !== 'hold') this.end(jobId, job, r);
    });
    return { jobId };
  }

  onJob(listener: (event: JobEvent) => void): () => void {
    this.jobListeners.add(listener);
    return () => void this.jobListeners.delete(listener);
  }

  async status(jobId: string): Promise<JobStatus> {
    const job = this.jobs.get(jobId);
    return job === undefined ? { state: 'unknown' } : { state: job.state, done: job.done, total: job.total };
  }

  async cancel(jobId: string): Promise<void> {
    this.cancelled.push(jobId);
    const job = this.jobs.get(jobId);
    if (job === undefined || job.result !== null) return;
    this.end(jobId, job, { ok: false, failure: 'cancelled' });
  }

  async result(jobId: string): Promise<JobResult> {
    const job = this.jobs.get(jobId);
    if (job === undefined || job.result === null) return { ok: false, failure: 'unavailable' };
    this.jobs.delete(jobId);
    return job.result;
  }

  async rest(reason: RestReason): Promise<void> {
    this.rested.push(reason);
  }

  // ---- 入力を分けて送る(meshBuild・bimFit。詳細設計 §17.3.3・§18.3.3)。記録を持ち、閉じたらジョブを queued で控える。
  // 試験が stage で進みを、complete で結果({kind: 'bimFit', value: {parts, totalBytes, sha256}})を知らせ、結果の塊は resultParts に置く ----

  /** 開いた入力(同じ requestId の 2 回目は数えない)。 */
  readonly inputs: { readonly request: InputOpenRequest; readonly parts: { readonly seq: number; readonly bytes: Uint8Array }[]; close: InputClose | null }[] = [];
  /** jobId → 結果の塊(resultPart が返す)。 */
  readonly resultParts = new Map<string, readonly Uint8Array[]>();

  async openInput(request: InputOpenRequest): Promise<{ readonly jobId: string }> {
    if (!this.inputs.some((i) => i.request.requestId === request.requestId)) this.inputs.push({ request, parts: [], close: null });
    return { jobId: request.requestId };
  }

  async sendInputPart(jobId: string, seq: number, bytes: Uint8Array): Promise<void> {
    const input = this.inputs.find((i) => i.request.requestId === jobId);
    if (input === undefined) throw new InputError('cancelled');
    input.parts.push({ seq, bytes });
  }

  async closeInput(jobId: string, close: InputClose): Promise<void> {
    const input = this.inputs.find((i) => i.request.requestId === jobId);
    if (input === undefined) throw new InputError('cancelled');
    input.close = close;
    if (this.jobs.has(jobId)) return;
    const job: FakeJob = { request: null, state: 'queued', done: 0, total: 1, result: null };
    this.jobs.set(jobId, job);
    this.emit(jobId, job);
  }

  async resultPart(jobId: string, seq: number): Promise<Uint8Array> {
    const part = this.resultParts.get(jobId)?.[seq];
    if (part === undefined) throw new InputError('cancelled');
    return part;
  }

  private end(jobId: string, job: FakeJob, result: JobResult): void {
    job.result = result;
    if (result.ok) {
      job.state = 'done';
      job.done = result.kind === 'segment' || result.kind === 'plateDetect' ? result.value.faces.length : job.total;
    } else job.state = result.failure === 'cancelled' ? 'cancelled' : 'failed';
    this.emit(jobId, job);
  }

  private emit(jobId: string, job: FakeJob): void {
    const e: JobEvent = { jobId, state: job.state, done: job.done, total: job.total, ...(job.progress === undefined || job.result !== null ? {} : { stage: job.progress.stage, ratio: job.progress.ratio }) };
    for (const l of [...this.jobListeners]) l(e);
  }
}
