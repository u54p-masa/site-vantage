// 推論の口の local の実装 LocalProvider(詳細設計 §15.17.4・§16.4.1、機能設計 §14.16.4・§15.9)。
// 同じ PC の推論の部品(InferenceProcess・inference-client)をジョブの形に写し、能力は調べ(§15.5.5)と ai-judge.ts の判定から返す。
// ジョブの控え(Map<requestId, Job>)を持ち、推論の部品への HTTP は通り道(gpu・cpu)ごとの待ち行列で、通り道の中は 1 要求ずつ順に送る。
// 導入・token の管理 LocalAdmin(install-job.ts)も返す。
import { readFile, readdir, readlink } from 'node:fs/promises';
import { join } from 'node:path';
import type { AiStopReason, TierSetting } from '../../../shared/ai-api.ts';
import { type JudgeInput, type JudgeManifest, type JudgeResult, type ProbeDevice, type ProbeOutcome, judge as defaultJudge, parseProbeOutput } from '../ai-judge.ts';
import type { ClientResult, PlateDetectResponse, ReadTextResponse, SegmentValue as ClientSegmentValue } from '../inference-client.ts';
import { inferenceClient } from '../inference-client.ts';
import { type InferenceForm, type SidecarCommand, inferencePaths, sidecarCommand, versionDir } from '../inference-paths.ts';
import { InferenceProcess, type InferenceState, type LaunchPlan, type SpawnFn, childEnv, createRunCommand, defaultSpawn } from '../inference-process.ts';
import { type InstallRecord, type RecordRead, ocrInstallState } from '../inference-record.ts';
import { findBundledPackage } from '../bundled-package.ts';
import { type InstallJobDeps, createLocalAdmin } from '../install-job.ts';
import { type RunCommand, checkDirectListen, readWindowsListeners } from '../listen-check.ts';
import { MANIFEST_FILE, type Manifest, readManifest, samModelIds } from '../manifest.ts';
import {
  type Capabilities, type FaceResult, type InferenceProvider, type JobEvent, type JobRequest, type JobResult, type JobState, type JobStatus, type Lane, type LocalAdmin, type ModelInfo,
  type OcrInfo, type PlateFaceResult, type ProviderLimits, type ProviderState, type ReadTextValue, type RestReason, laneOf,
} from './inference-provider.ts';
import type { Reader } from '../../../shared/plate-api.ts';

/** local の上限と言語(§15.17.4・§16.4.1)。 */
export const LOCAL_LIMITS: ProviderLimits = { faceSizeMax: 1008, facesPerJobMax: 6, wordMax: 64, sentenceMax: 500, readTextLongSideMax: 1600 };
/** 通り道ごとに同時に投入してよい数(§16.4.1)。 */
export const LOCAL_LANES: Capabilities['lanes'] = { gpu: 1, cpu: 1 };
export const LOCAL_LANGUAGES: Capabilities['languages'] = { word: ['en'], sentence: ['*'], translateFrom: ['*'] };
/** 調べの上限(§15.5.5)。 */
export const PROBE_LIMIT_MS = 60_000;
/** 取り消したジョブの控えを残す時間(§15.17.4)。 */
export const CANCELLED_KEEP_MS = 60_000;

/** LocalProvider が使う InferenceProcess の口。 */
export type LocalProcess = Pick<
  InferenceProcess,
  'ensureReady' | 'ensureShared' | 'state' | 'onState' | 'segment' | 'translate' | 'plateDetect' | 'readText' | 'cancel' | 'stop' | 'stopWhenIdle' | 'failure'
>;

/** 調べの出力の ocr(§16.4.6 の `ocr: {ok, version}`)。 */
export interface OcrProbe {
  readonly ok: boolean;
  readonly version: string | null;
}

/** local の調べの結末。ok のとき、出力が ocr を持てば添える。 */
export type LocalProbeOutcome = ProbeOutcome & { readonly ocr?: OcrProbe };

/** install.json の ocr(§16.4.6)。今の版の環境に OCR の環境があり、そのモデルが記録に在るときだけ版を返す(inference-record.ts の ocrInstallState)。 */
export function installedOcr(record: InstallRecord): { readonly version: string } | null {
  const state = ocrInstallState({ state: 'ok', record });
  return state.installed && state.version !== null ? { version: state.version } : null;
}

/** 判定に使う manifest の部分(models は能力の models の licenseName に使う)。 */
export type LocalManifest = JudgeManifest;

export interface LocalProviderDeps {
  readonly process: LocalProcess;
  /** 調べ(`python -m sv_inference probe`。§15.5.5)。 */
  readonly probe: () => Promise<ProbeOutcome>;
  /** 今の導入の記録。 */
  readonly record: () => RecordRead;
  /** 記録の今の版の manifest。読めなければ null。 */
  readonly manifest: () => LocalManifest | null;
  /** 既定は ai-judge.ts の judge。 */
  readonly judge?: (input: JudgeInput) => JudgeResult;
  /** 導入の記録の OCR の版(既定は installedOcr)。導入のジョブの記録の名前が決まったら合わせる細い口。 */
  readonly ocrRecord?: (record: InstallRecord) => { readonly version: string } | null;
}

interface Job {
  readonly jobId: string;
  readonly request: JobRequest;
  /** 推論の部品への HTTP の要求 ID(正の安全な整数の通し番号)。 */
  readonly httpId: number;
  readonly total: number;
  state: JobState;
  done: number;
  /** POST を送った(取り消しで POST /v1/cancel を送る)。 */
  sent: boolean;
  result: JobResult | null;
  keepTimer: ReturnType<typeof setTimeout> | undefined;
}

const FINISHED: ReadonlySet<JobState> = new Set(['done', 'failed', 'cancelled']);
const LANES: readonly Lane[] = ['gpu', 'cpu'];

/** 1 ジョブの数(面のある種類は面の数)。 */
const totalOf = (request: JobRequest): number => (request.kind === 'segment' || request.kind === 'plateDetect' ? request.payload.faces.length : 1);

/** InferenceState → ProviderState(§15.17.4 の表)。 */
export function mapState(s: InferenceState): ProviderState {
  switch (s) {
    case 'stopped':
      return { state: 'stopped' };
    case 'starting':
      return { state: 'preparing', stage: 'starting' };
    case 'hello':
      return { state: 'preparing', stage: 'verifying' };
    case 'loading':
      return { state: 'preparing', stage: 'loading' };
    case 'idle':
      return { state: 'idle' };
    case 'busy':
    case 'cancelling':
      return { state: 'busy' };
    case 'stopping':
      return { state: 'stopping' };
    case 'failed':
      return { state: 'failed' };
  }
}

export class LocalProvider implements InferenceProvider {
  readonly kind = 'local' as const;
  private readonly deps: LocalProviderDeps;
  private readonly judgeFn: (input: JudgeInput) => JudgeResult;
  private readonly jobs = new Map<string, Job>();
  /** 通り道ごとの待ち行列と送っているジョブ(通り道の中は 1 つずつ)。 */
  private readonly queues: Record<Lane, Job[]> = { gpu: [], cpu: [] };
  private readonly running: Record<Lane, Job | null> = { gpu: null, cpu: null };
  private nextHttpId = 1;
  private readonly stateListeners = new Set<(s: ProviderState) => void>();
  private readonly jobListeners = new Set<(e: JobEvent) => void>();
  private lastProbe: LocalProbeOutcome | null = null;
  private probing: Promise<LocalProbeOutcome> | null = null;
  private lastJudge: JudgeResult | null = null;
  /** 最後の能力の問い合わせで使えないと分かった(state() を unavailable にする)。 */
  private unusable = false;

  constructor(deps: LocalProviderDeps) {
    this.deps = deps;
    this.judgeFn = deps.judge ?? defaultJudge;
    deps.process.onState((s) => this.onProcessState(s));
  }

  /** 使う GPU(実際の空きの最も大きい機器)。起動の CUDA_VISIBLE_DEVICES に入れる。 */
  device(): ProbeDevice | null {
    return this.lastJudge?.device ?? null;
  }

  // ---- 能力 ----

  async capabilities(preferredTier: TierSetting): Promise<Capabilities> {
    const record = this.deps.record();
    const manifest = record.state === 'ok' ? this.deps.manifest() : null;
    // 調べは推論の部品が止まっているときだけ流し、動いているときは前の値を使う(空きを推論の部品の分で減らさないため)。
    let probe: LocalProbeOutcome | null = this.lastProbe;
    const ps = this.deps.process.state();
    if (record.state === 'ok' && manifest !== null && (ps === 'stopped' || ps === 'failed')) probe = await this.runProbe();
    const j = this.judgeFn({ record, manifest, probe, tier: preferredTier });
    this.lastJudge = j;
    const available = j.judgement === 'usable';
    const models = record.state === 'ok' && manifest !== null ? usedModels(manifest, record, j.tier) : [];
    const precision = record.state === 'ok' && j.tier !== null ? (record.record.verification[record.record.current.version]?.tiers[String(j.tier)]?.precision ?? null) : null;
    const form: InferenceForm | null = record.state === 'ok' ? record.record.current.form : null;
    const wasUnusable = this.unusable;
    this.unusable = !available;
    if (wasUnusable !== this.unusable) this.emitState();
    const ocr = this.ocrInfo(record, probe);
    // 文の指示を使える段があるときだけプレートの読み取りの種類と vlm を入れ、OCR は導入済みで調べが通ったときだけ(§16.4.1)。
    const sentence = available && j.methods.includes('sentence');
    const readers: Reader[] = [...(sentence ? (['vlm'] as const) : []), ...(available && ocr.installed && ocr.ok ? (['ocr'] as const) : [])];
    return {
      available,
      reasons: j.reasons,
      requestKinds: available ? (sentence ? ['segment', 'translate', 'plateDetect', 'readText'] : ['segment']) : [],
      readers,
      lanes: LOCAL_LANES,
      methods: available ? j.methods : [],
      tiers: j.tiers,
      autoTier: j.autoTier,
      tier: j.tier,
      tierFallback: j.tierFallback,
      models,
      precision,
      limits: LOCAL_LIMITS,
      notices: available ? j.notices : [],
      languages: LOCAL_LANGUAGES,
      place: { form, gpu: j.device === null ? null : { name: j.device.name, totalMiB: j.device.totalMiB, freeMiB: j.device.freeMiB } },
      ocr,
    };
  }

  /** OCR の部品の状態: 記録に ocr が在れば導入済み、調べの ocr.ok が真なら使える。版は記録のもの。 */
  private ocrInfo(record: RecordRead, probe: LocalProbeOutcome | null): OcrInfo {
    const installed = record.state === 'ok' ? (this.deps.ocrRecord ?? installedOcr)(record.record) : null;
    if (installed === null) return { installed: false, ok: false, version: null };
    return { installed: true, ok: probe?.kind === 'ok' && probe.ocr?.ok === true, version: installed.version };
  }

  private runProbe(): Promise<LocalProbeOutcome> {
    if (this.probing !== null) return this.probing;
    this.probing = this.deps
      .probe()
      .catch((): LocalProbeOutcome => ({ kind: 'failed' }))
      .then((o) => {
        this.lastProbe = o;
        this.probing = null;
        return o;
      });
    return this.probing;
  }

  // ---- 状態 ----

  state(): ProviderState {
    return this.unusable ? { state: 'unavailable' } : mapState(this.deps.process.state());
  }

  onState(listener: (state: ProviderState) => void): () => void {
    this.stateListeners.add(listener);
    return () => void this.stateListeners.delete(listener);
  }

  private emitState(): void {
    const s = this.state();
    for (const l of [...this.stateListeners]) l(s);
  }

  private onProcessState(s: InferenceState): void {
    if (s === 'failed') this.failUnfinished(this.deps.process.failure() ?? 'inferenceDown');
    this.emitState();
  }

  /** 推論の部品が failed になったら未完のジョブを全部終わらせる。送った要求の fatal な応答(inferenceResponse)は badResponse。 */
  private failUnfinished(reason: AiStopReason): void {
    const sent = new Set(LANES.map((l) => this.running[l]).filter((j): j is Job => j !== null && j.sent));
    for (const lane of LANES) {
      const running = this.running[lane];
      for (const job of [...this.queues[lane], ...(running === null ? [] : [running])]) {
        if (FINISHED.has(job.state)) continue;
        const result: JobResult = sent.has(job) && reason === 'inferenceResponse' ? { ok: false, failure: 'badResponse', reason } : { ok: false, failure: 'unavailable', reason };
        this.finish(job, result);
      }
      this.queues[lane].length = 0;
      this.running[lane] = null;
    }
    queueMicrotask(() => {
      for (const lane of LANES) this.pump(lane);
    });
  }

  // ---- ジョブ ----

  async submit(request: JobRequest): Promise<{ readonly jobId: string }> {
    const existing = this.jobs.get(request.requestId);
    if (existing !== undefined) return { jobId: existing.jobId };
    const job: Job = {
      jobId: request.requestId,
      request,
      httpId: this.nextHttpId++,
      total: totalOf(request),
      state: 'queued',
      done: 0,
      sent: false,
      result: null,
      keepTimer: undefined,
    };
    this.jobs.set(job.jobId, job);
    const lane = laneOf(request);
    this.queues[lane].push(job);
    this.emitJob(job);
    this.pump(lane);
    return { jobId: job.jobId };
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
    const job = this.jobs.get(jobId);
    if (job === undefined || FINISHED.has(job.state)) return;
    const queue = this.queues[laneOf(job.request)];
    const i = queue.indexOf(job);
    if (i >= 0) queue.splice(i, 1);
    // 送った要求は POST /v1/cancel を送り、取り消しの期限(§15.3.3)に任せる。応答は待たない。
    if (job.sent) this.deps.process.cancel(job.httpId);
    this.finish(job, { ok: false, failure: 'cancelled' });
  }

  async result(jobId: string): Promise<JobResult> {
    const job = this.jobs.get(jobId);
    if (job === undefined || job.result === null) return { ok: false, failure: 'unavailable' };
    this.jobs.delete(jobId);
    if (job.keepTimer !== undefined) clearTimeout(job.keepTimer);
    return job.result;
  }

  async rest(reason: RestReason): Promise<void> {
    if (reason === 'idle' || reason === 'quit') await this.deps.process.stop();
    else await this.deps.process.stopWhenIdle();
  }

  private emitJob(job: Job): void {
    const e: JobEvent = { jobId: job.jobId, state: job.state, done: job.done, total: job.total };
    for (const l of [...this.jobListeners]) l(e);
  }

  private finish(job: Job, result: JobResult): void {
    if (FINISHED.has(job.state)) return;
    job.result = result;
    if (result.ok) {
      job.state = 'done';
      job.done = result.kind === 'segment' || result.kind === 'plateDetect' ? result.value.faces.length : job.total;
    } else job.state = result.failure === 'cancelled' ? 'cancelled' : 'failed';
    if (job.state === 'cancelled') {
      job.keepTimer = setTimeout(() => {
        if (this.jobs.get(job.jobId) === job) this.jobs.delete(job.jobId);
      }, CANCELLED_KEEP_MS);
    }
    this.emitJob(job);
  }

  private pump(lane: Lane): void {
    if (this.running[lane] !== null) return;
    const job = this.queues[lane].shift();
    if (job === undefined) return;
    this.running[lane] = job;
    void this.runJob(job, lane).finally(() => {
      if (this.running[lane] === job) {
        this.running[lane] = null;
        this.pump(lane);
      }
    });
  }

  private async runJob(job: Job, lane: Lane): Promise<void> {
    const req = job.request;
    for (;;) {
      // cpu の通り道は gpu の要求の間も待たずに送る(相手が確かめ済みなら)。
      const ready = lane === 'cpu' ? await this.deps.process.ensureShared(req.tier) : await this.deps.process.ensureReady(req.tier);
      if (FINISHED.has(job.state)) return;
      if (!ready.ok) {
        this.finish(job, { ok: false, failure: 'unavailable', reason: ready.reason });
        return;
      }
      job.sent = true;
      if (job.state === 'queued') {
        job.state = 'running';
        this.emitJob(job);
      }
      const r = await this.send(job);
      if (FINISHED.has(job.state)) return;
      // 読み込み中は結果にせず、読み込みを待って送り直す。
      if (!r.ok && r.error.kind === 'loading') {
        job.sent = false;
        continue;
      }
      this.finish(job, this.toResult(job, r));
      return;
    }
  }

  private send(job: Job): Promise<ClientResult<unknown>> {
    const req = job.request;
    switch (req.kind) {
      case 'segment':
        return this.deps.process.segment({
          requestId: job.httpId,
          method: req.payload.method,
          text: req.payload.text,
          threshold: req.payload.threshold,
          faceSize: req.payload.faceSize,
          faces: req.payload.faces,
        });
      case 'translate':
        return this.deps.process.translate(req.payload.text);
      case 'plateDetect':
        return this.deps.process.plateDetect({ requestId: job.httpId, faceSize: req.payload.faceSize, faces: req.payload.faces, groups: req.payload.groups, threshold: req.payload.threshold });
      case 'readText': {
        const p = req.payload;
        return this.deps.process.readText({
          requestId: job.httpId,
          reader: p.reader,
          width: p.width,
          height: p.height,
          rgb: p.rgb,
          script: p.script,
          vertical: p.vertical,
          ...(p.items === undefined ? {} : { items: p.items }),
          ...(p.hint === undefined ? {} : { hint: p.hint }),
          ...(p.direction === undefined ? {} : { direction: p.direction }),
        });
      }
    }
  }

  /** 結果に添えるモデル(SAM と、その段の Qwen3-VL。記録の revision)。 */
  private modelsFor(tier: number): readonly ModelInfo[] {
    const record = this.deps.record();
    const manifest = record.state === 'ok' ? this.deps.manifest() : null;
    return record.state === 'ok' && manifest !== null ? usedModels(manifest, record, tier) : [];
  }

  /** HTTP と状態 → JobResult(§15.17.4 の表・§16.4.1・§16.4.2)。 */
  private toResult(job: Job, r: ClientResult<unknown>): JobResult {
    const req = job.request;
    if (r.ok) {
      switch (req.kind) {
        case 'translate':
          return { ok: true, kind: 'translate', value: r.value as { phrase: string } };
        case 'plateDetect': {
          const v = r.value as PlateDetectResponse;
          return { ok: true, kind: 'plateDetect', value: { faces: v.faces as readonly PlateFaceResult[], tier: v.tier, precision: v.precision, models: this.modelsFor(v.tier) } };
        }
        case 'readText': {
          const { requestId: _id, ...value } = r.value as ReadTextResponse;
          return { ok: true, kind: 'readText', value: value as ReadTextValue };
        }
        case 'segment': {
          const v = r.value as ClientSegmentValue;
          return { ok: true, kind: 'segment', value: { faces: v.faces as readonly FaceResult[], tier: v.tier, precision: v.precision, models: this.modelsFor(v.tier) } };
        }
      }
    }
    const kind = r.error.kind;
    if (kind === 'gpuMemory') return { ok: false, failure: 'resource', reason: 'gpuMemory' };
    if (kind === 'cancelled' || kind === 'aborted') return { ok: false, failure: 'cancelled' };
    // OCR の子が続けて 2 回起動に失敗した(§16.4.2)。推論の部品は異常にしない。
    if (kind === 'ocrStart') return { ok: false, failure: 'unavailable', reason: 'ocrStartFailed' };
    if (kind === 'modelFailed' || kind === 'timeout') {
      // そのパノラマを飛ばす(タスク §4.2 の 3)。訳は面を持たないので訳の失敗にする。読みはその読み手の失敗(§16.4.1)。
      if (req.kind === 'translate') return { ok: false, failure: 'unavailable', reason: 'translateFailed' };
      if (req.kind === 'readText') return { ok: true, kind: 'readText', value: { status: kind, model: null } };
      if (req.kind === 'plateDetect') {
        const faces: PlateFaceResult[] = req.payload.faces.map((f) => ({ face: f.face, status: kind, plates: [], boxesInvalid: 0, boxesOverLimit: 0 }));
        return { ok: true, kind: 'plateDetect', value: { faces, tier: req.tier, precision: '', models: this.modelsFor(req.tier) } };
      }
      return { ok: true, kind: 'segment', value: { faces: allFaces(req.payload.faces, kind), tier: req.tier, precision: '', models: this.modelsFor(req.tier) } };
    }
    if (r.error.fatal) return { ok: false, failure: 'badResponse', reason: 'inferenceResponse' };
    return { ok: false, failure: 'unavailable', reason: this.deps.process.failure() ?? 'inferenceDown' };
  }
}

function allFaces(faces: readonly { readonly face: number }[], status: 'modelFailed' | 'timeout'): FaceResult[] {
  return faces.map((f) => ({ face: f.face, status, objects: [], boxesInvalid: 0, boxesOverLimit: 0 }));
}

/** 使うモデル: SAM の重みと、使う段の Qwen3-VL。revision は記録のもの。 */
function usedModels(manifest: LocalManifest, read: Extract<RecordRead, { state: 'ok' }>, tier: number | null): ModelInfo[] {
  const ids = new Set(samModelIds(manifest));
  const qwen = tier === null ? undefined : manifest.tiers.find((t) => t.tier === tier)?.qwen;
  if (qwen !== undefined) ids.add(qwen);
  return manifest.models
    .filter((m) => ids.has(m.id) && read.record.models[m.id] !== undefined)
    .map((m) => ({ id: m.id, revision: read.record.models[m.id]!.revision, licenseName: m.licenseName }));
}

// ---- 調べ(§15.5.5) ----

/** 調べの出力の最後の JSON の行の ocr(§16.4.6)。無い・形が違えば null。 */
export function parseProbeOcr(stdout: string): OcrProbe | null {
  const lines = stdout.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!.trim();
    if (!line.startsWith('{')) continue;
    let v: unknown;
    try {
      v = JSON.parse(line);
    } catch {
      continue;
    }
    const ocr = typeof v === 'object' && v !== null ? (v as Record<string, unknown>)['ocr'] : undefined;
    if (typeof ocr !== 'object' || ocr === null || Array.isArray(ocr)) return null;
    const { ok, version } = ocr as Record<string, unknown>;
    if (typeof ok !== 'boolean' || !(version === null || version === undefined || (typeof version === 'string' && version.length <= 64))) return null;
    return { ok, version: typeof version === 'string' ? version : null };
  }
  return null;
}

/** 調べを子で流し、標準出力の最後の JSON の行を読む。60 秒で打ち切る。出力が ocr を持てば添える。 */
export async function runProbeCommand(cmd: SidecarCommand, env: NodeJS.ProcessEnv, run: RunCommand, limitMs = PROBE_LIMIT_MS): Promise<LocalProbeOutcome> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<'timeout'>((r) => (timer = setTimeout(() => r('timeout'), limitMs)));
  try {
    const r = await Promise.race([run(cmd.command, [...cmd.args, 'probe'], { env, timeoutMs: limitMs }).catch(() => null), timeout]);
    if (r === 'timeout') return { kind: 'timeout' };
    if (r === null || r.code !== 0) return { kind: 'failed' };
    const result = parseProbeOutput(r.stdout);
    if (result === null) return { kind: 'failed' };
    const ocr = parseProbeOcr(r.stdout);
    return ocr === null ? { kind: 'ok', result } : { kind: 'ok', result, ocr };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

// ---- 組み立て(provider-registry.ts の local の行) ----

/** local を作る材料。main.ts が設定・環境変数・Electron の口から作る。 */
export interface LocalContext {
  /** 導入先の置き場(inference-paths.ts の inferenceRoot)。 */
  readonly root: string;
  readonly platform: NodeJS.Platform;
  /** アプリの環境(子へは許した変数だけを写す)。 */
  readonly env: NodeJS.ProcessEnv;
  /** SITE_VANTAGE_TEST_INFERENCE_COMMAND を確かめた配列。差し込み口が無効なら null(§15.11)。 */
  readonly testCommand: readonly string[] | null;
  readonly tokens: InstallJobDeps['tokens'];
  readonly selectPackage: InstallJobDeps['selectPackage'];
  /** exe に同梱の配布物の置き場(bundled-package.ts の bundledPlace。無ければ null か省く。§15.5.6)。 */
  readonly bundledDir?: string | null;
  /** 試験で差し替える推論の部品・調べ・待ち受けの確かめの子プロセスの起動。既定は child_process.spawn。 */
  readonly spawn?: SpawnFn;
  /** 試験で差し替える導入のジョブの子プロセスの起動(install-job.ts の SpawnLike)。既定は child_process.spawn。 */
  readonly installSpawn?: InstallJobDeps['spawn'];
  readonly system32?: string;
}

export interface LocalBundle {
  readonly provider: LocalProvider;
  readonly admin: LocalAdmin;
  /** 起動の後の残ったプロセスの片付けなどに使う(推論の口の外へは出さない)。 */
  readonly process: InferenceProcess;
}

export function createLocalProvider(ctx: LocalContext): LocalBundle {
  const spawn = ctx.spawn ?? defaultSpawn;
  const system32 = ctx.system32 ?? join(ctx.env['SystemRoot'] ?? 'C:\\Windows', 'System32');
  const wslExe = join(system32, 'wsl.exe');
  // PowerShell・taskkill・wsl.exe の補助の命令。WSLENV は付けない(§15.4)。
  const { WSLENV: _wslenv, ...runEnv } = ctx.env;
  const run = createRunCommand(spawn, runEnv);
  // 調べの子にはアプリの環境を引き継がない(許した変数だけ)。
  const isolatedRun = createRunCommand(spawn, {});
  const paths = inferencePaths(ctx.root);
  let provider: LocalProvider | null = null;
  let manifestCache: { version: string; manifest: Manifest | null } | null = null;

  const process = new InferenceProcess({
    spawn,
    run,
    client: inferenceClient,
    listenDirect: (port, pid) => checkDirectListen(port, pid, { platform: ctx.platform, run, procFs: { readFile: (p) => readFile(p, 'utf8'), readdir: (p) => readdir(p), readlink: (p) => readlink(p) } }),
    listenWindows: (port) => readWindowsListeners(port, run),
    plan: () => launchPlan(),
    platform: ctx.platform,
    env: ctx.env,
  });

  const admin = createLocalAdmin({
    root: ctx.root,
    tokens: ctx.tokens,
    selectPackage: ctx.selectPackage,
    bundled: () => findBundledPackage(ctx.bundledDir ?? null),
    stopInference: () => process.stopWhenIdle(),
    ...(ctx.installSpawn === undefined ? {} : { spawn: ctx.installSpawn }),
    platform: ctx.platform,
    system32,
    env: ctx.env,
    testCommand: ctx.testCommand,
  });

  const current = (): { form: InferenceForm; version: string } | null => {
    const read = admin.record();
    return read.state === 'ok' ? read.record.current : null;
  };

  function launchPlan(): LaunchPlan | null {
    const cur = current();
    if (cur === null) return null;
    const dir = versionDir(ctx.root, cur.version);
    if (dir === null) return null;
    const sidecar = sidecarCommand({ root: ctx.root, form: cur.form, version: cur.version, platform: ctx.platform, system32, testCommand: ctx.testCommand });
    return {
      form: cur.form,
      version: cur.version,
      sidecar,
      scriptsDir: ctx.platform === 'win32' ? join(dir, '.venv', 'Scripts') : join(dir, '.venv', 'bin'),
      hfHome: paths.models,
      cudaDevice: provider?.device()?.index ?? null,
      root: ctx.root,
      wslExe,
    };
  }

  provider = new LocalProvider({
    process,
    record: () => admin.record(),
    manifest: () => {
      const cur = current();
      if (cur === null) return null;
      if (manifestCache?.version !== cur.version) {
        const dir = versionDir(ctx.root, cur.version);
        const read = dir === null ? null : readManifest(join(dir, MANIFEST_FILE));
        manifestCache = { version: cur.version, manifest: read?.ok === true ? read.manifest : null };
      }
      return manifestCache.manifest;
    },
    probe: async () => {
      const plan = launchPlan();
      if (plan === null || plan.sidecar === null) return { kind: 'failed' };
      // 調べは GPU を選ぶ前に流すので、CUDA_VISIBLE_DEVICES を付けない(全部の機器を見る)。
      return runProbeCommand(plan.sidecar, childEnv({ ...plan, cudaDevice: null }, ctx.env), isolatedRun);
    },
  });
  return { provider, admin, process };
}
