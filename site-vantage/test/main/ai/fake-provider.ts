// 偽の推論の口(詳細設計 §15.11)。InferenceProvider を満たし、能力・状態・ジョブの結果と失敗の種別を筋書きで返す。子プロセスと HTTP を起こさない。
// アプリの側(AiService など)の単体試験が使う。口の型に無いものは試験の操作(set*・complete・控えの配列)だけで、口のメンバとしては生やさない。
import {
  type Capabilities, type FaceResult, type FailureKind, type InferenceProvider, type InputClose, type InputOpenRequest, type JobEvent, type JobRequest, type JobResult, type JobState,
  type JobStatus, type ProviderState, type RestReason, type SegmentValue, type TierSetting, InputError,
} from '../../../src/main/ai/provider/inference-provider.ts';
import type { AiReason } from '../../../src/shared/ai-api.ts';

/** 1 面のマスク(1,008² / 8 バイト)。 */
export const MASK_BYTES = 127_008;

/** 使える local と同じ形の能力。over で上書きする。 */
export function fakeCapabilities(over: Partial<Capabilities> = {}): Capabilities {
  return {
    available: true,
    reasons: [],
    requestKinds: ['segment', 'translate'],
    methods: ['word', 'sentence'],
    tiers: [1, 2],
    autoTier: 2,
    tier: 2,
    tierFallback: [],
    models: [{ id: 'sam3.1', revision: '1'.repeat(40), licenseName: 'SAM License' }],
    precision: 'bf16',
    limits: { faceSizeMax: 1008, facesPerJobMax: 6, wordMax: 64, sentenceMax: 500 },
    notices: [],
    languages: { word: ['en'], sentence: ['*'], translateFrom: ['*'] },
    place: { form: 'native', gpu: { name: 'GPU A', totalMiB: 8192, freeMiB: 7000 } },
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

export const failureResult = (failure: FailureKind, reason?: AiReason, retryAfterMs?: number): JobResult => ({
  ok: false,
  failure,
  ...(reason === undefined ? {} : { reason }),
  ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
});

/**
 * ジョブの筋書き。結果を返すと投入の後(次の microtask)に running を経てその結果で終わる。
 * 'hold' はジョブを running のまま止め、試験が complete で終わらせる。
 */
export type JobScript = (request: JobRequest, index: number) => JobResult | 'hold';

interface FakeJob {
  readonly request: JobRequest;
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
    const job: FakeJob = { request, state: 'queued', done: 0, total: request.kind === 'segment' ? request.payload.faces.length : 1, result: null };
    this.jobs.set(jobId, job);
    this.emit(jobId, job);
    queueMicrotask(() => {
      if (job.result !== null) return;
      job.state = 'running';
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

  // ---- 入力を分けて送る(meshBuild。詳細設計 §17.3.3)。記録だけを持ち、結果の塊は試験が resultParts に置く ----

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
      job.done = result.kind === 'segment' ? result.value.faces.length : job.total;
    } else job.state = result.failure === 'cancelled' ? 'cancelled' : 'failed';
    this.emit(jobId, job);
  }

  private emit(jobId: string, job: FakeJob): void {
    const e: JobEvent = { jobId, state: job.state, done: job.done, total: job.total };
    for (const l of [...this.jobListeners]) l(e);
  }
}
