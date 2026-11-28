// 推論の口の local の実装 LocalProvider(詳細設計 §15.17.4・§16.4.1、機能設計 §14.16.4・§15.9)。
// 同じ PC の推論の部品(InferenceProcess・inference-client)をジョブの形に写し、能力は調べ(§15.5.5)と ai-judge.ts の判定から返す。
// ジョブの控え(Map<requestId, Job>)を持ち、推論の部品への HTTP は通り道(gpu・cpu)ごとの待ち行列で、通り道の中は 1 要求ずつ順に送る。
// 導入・token の管理 LocalAdmin(install-job.ts)も返す。
import { readFile, readdir, readlink } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import type { AiStopReason, TierSetting } from '../../../shared/ai-api.ts';
import type { MeshVariant } from '../../../shared/mesh-api.ts';
import { type JudgeInput, type JudgeManifest, type JudgeResult, type ProbeDevice, type ProbeOutcome, judge as defaultJudge, parseProbeOutput } from '../ai-judge.ts';
import type { BimExportClientValue, ClientResult, JobProgressValue, MeshCompareClientValue, PanoDepthClientValue, PlateDetectResponse, ReadTextResponse, SegmentValue as ClientSegmentValue } from '../inference-client.ts';
import { inferenceClient } from '../inference-client.ts';
import { type InferenceForm, type SidecarCommand, inferencePaths, sidecarCommand, versionDir } from '../inference-paths.ts';
import { InferenceProcess, type InferenceState, type LaunchPlan, type SpawnFn, childEnv, createRunCommand, defaultSpawn } from '../inference-process.ts';
import { type InstallRecord, type RecordRead, ocrInstallState } from '../inference-record.ts';
import { findBundledPackage } from '../bundled-package.ts';
import { type InstallJobDeps, createLocalAdmin } from '../install-job.ts';
import { type RunCommand, checkDirectListen, readWindowsListeners } from '../listen-check.ts';
import { INFERENCE_API_VERSION, MANIFEST_FILE, type Manifest, readManifest, samModelIds } from '../manifest.ts';
import {
  type Capabilities, type FaceResult, type InferenceProvider, type InputClose, type InputOpenRequest, type JobEvent, type JobRequest, type JobResult, type JobState, type JobStatus,
  type InputKind, type Lane, type LocalAdmin, type MeshBuildLimits, type MeshLodLimits, type ModelInfo, type OcrInfo, type PlateFaceResult, type ProviderLimits, type ProviderState,
  type ReadTextValue, type RequestKind, type RestReason,
  InputError, LANES, isInputKind, laneOf,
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
  | 'ensureReady' | 'ensureShared' | 'state' | 'onState' | 'segment' | 'translate' | 'cancel' | 'stop' | 'stopWhenIdle' | 'failure'
  // プレートの読み取り(詳細設計 §16.4.1)。
  | 'plateDetect' | 'readText'
  // メッシュ化(詳細設計 §17.3.3)。
  | 'ensureStarted' | 'hold' | 'meshOpen' | 'meshPart' | 'meshClose' | 'jobProgress' | 'meshResult' | 'cancelPlain' | 'panoDepth' | 'meshCompare'
  // 部材の当てはめの書き出し(詳細設計 §18.3.4)。
  | 'bimExport'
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
  /** 論理コアの数(meshLod を受ける版の cpu の同時の数。既定は os.availableParallelism)。 */
  readonly cpuCount?: () => number;
  /** 導入の記録の OCR の版(既定は installedOcr)。導入のジョブの記録の名前が決まったら合わせる細い口。 */
  readonly ocrRecord?: (record: InstallRecord) => { readonly version: string } | null;
}

interface Job {
  readonly jobId: string;
  readonly kind: RequestKind;
  readonly lane: Lane;
  /** submit の要求(meshBuild は null)。 */
  readonly request: JobRequest | null;
  /** openInput の要求(meshBuild だけ)。 */
  readonly input: InputOpenRequest | null;
  /** 推論の部品への HTTP の要求 ID(正の安全な整数の通し番号)。 */
  readonly httpId: number;
  readonly total: number;
  state: JobState;
  done: number;
  /** POST を送った(取り消しで POST /v1/cancel を送る)。 */
  sent: boolean;
  result: JobResult | null;
  keepTimer: ReturnType<typeof setTimeout> | undefined;
  /** meshBuild の段の進み(JobEvent に添える)。 */
  progress: { stage?: string; ratio?: number; detail?: number };
  /** meshBuild: 開いた・閉じる値・照会の時計・待機の停止を止める手・終わりを待つ手。 */
  opening: Promise<void> | null;
  close: InputClose | null;
  pollTimer: ReturnType<typeof setTimeout> | undefined;
  /** meshLod の閉じの後の時間の上限の時計。 */
  limitTimer?: ReturnType<typeof setTimeout> | undefined;
  release: (() => void) | null;
  /** closeInput の送りの済み(cpu の通り道で閉じを送った・失敗した)。 */
  closeSent?: { readonly resolve: () => void; readonly reject: (e: Error) => void };
  readonly finished: Promise<void>;
  readonly settle: () => void;
}

const FINISHED: ReadonlySet<JobState> = new Set(['done', 'failed', 'cancelled']);
/** job-progress の照会の間隔(§17.3.4)。 */
export const PROGRESS_POLL_MS = 1_000;
/** 照会の通信の失敗を続けて許す回数(超えたら推論の部品に届かない)。 */
export const PROGRESS_MISSES = 3;
/** local の meshBuild の上限(機能設計 §16.3.1)。concurrentMax は能力を作るときに PC の論理コアの数へ置き換える(詳細設計 §19.7.4)。 */
export const LOCAL_MESH_LIMITS: MeshBuildLimits = { inputBytesMax: 4 * 1024 ** 3, pointsMax: 50_000_000, panoramasMax: 200, concurrentMax: 1 };
/** local の meshLod の上限(詳細設計 §19.9)。調べの答えの値がこれより大きくても、これで抑える。 */
export const LOCAL_MESH_LOD_LIMITS: MeshLodLimits = { inputBytesMax: 4 * 1024 ** 3, facesMax: 20_000_000 };
/** meshLod の mesh-lod-close の後の時間の上限(詳細設計 §19.9)。 */
export const MESH_LOD_TIMEOUT_MS = 10 * 60_000;
/** bimFit の bim-close の後の時間の上限(詳細設計 §18.3.4)。 */
export const BIM_FIT_TIMEOUT_MS = 30 * 60_000;
/** bimFit・bimObjects の結果の大きさの上限(§18.3.4・§20.3.4)。超える答えは塊を受けずに inferenceResponse。 */
export const BIM_RESULT_MAX_BYTES = 64 * 1024 * 1024;
/** bimObjects の閉じの後の時間の上限(run 45 分、join・split 5 分。§20.3.4)。 */
export const BIM_OBJECTS_TIMEOUT_MS = { run: 45 * 60_000, edit: 5 * 60_000 } as const;
/** オブジェクト化を受ける trimesh の版(互換の表。配布物の固定した版。§20.7.11)。 */
export const BIM_OBJECTS_TRIMESH: readonly string[] = ['5.2.0'];

/** 閉じの後の時間の上限(meshLod 10 分、bimFit 30 分、bimObjects はモードで分ける)。無ければ null。 */
function closeTimeoutOf(job: { readonly kind: RequestKind; readonly input: InputOpenRequest | null }): number | null {
  if (job.kind === 'meshLod') return MESH_LOD_TIMEOUT_MS;
  if (job.kind === 'bimFit') return BIM_FIT_TIMEOUT_MS;
  if (job.kind === 'bimObjects') {
    const mode = job.input?.kind === 'bimObjects' ? job.input.header.mode : null;
    return mode === 'run' ? BIM_OBJECTS_TIMEOUT_MS.run : BIM_OBJECTS_TIMEOUT_MS.edit;
  }
  return null;
}

/** 段とモデルを使わず、submit で送る cpu の種類(書き出し。§18.3.3)。 */
const isTierless = (kind: RequestKind): kind is 'ifcExport' | 'glbExport' => kind === 'ifcExport' || kind === 'glbExport';
/** 推論の部品の中で cpu の仕事を続ける種類(無操作で休ませない)。 */
const isCpuWork = (kind: RequestKind): boolean => isInputKind(kind) || isTierless(kind);
/** 深度推定の実際の空き VRAM の閾値(決めるまでは段 1 の 3.5 GB。機能設計 §16.2.3)。 */
export const DEPTH_GPU_MIB = 3_584;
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

/** HTTP の失敗 → JobResult の失敗(入力の操作と meshBuild の照会。§17.3.4)。 */
function clientFailure(r: Extract<ClientResult<unknown>, { ok: false }>, processFailure: AiStopReason | null): Extract<JobResult, { ok: false }> {
  const kind = r.error.kind;
  // 書き出しの応答の上限超え(§18.3.4)。推論の部品は異常にしない。
  if (kind === 'tooLarge') return { ok: false, failure: 'badResponse', reason: 'tooLarge' };
  if (kind === 'memory' || kind === 'disk' || kind === 'gpuMemory') return { ok: false, failure: 'resource', reason: kind };
  if (kind === 'cancelled' || kind === 'aborted') return { ok: false, failure: 'cancelled' };
  if (kind === 'timeout') return { ok: false, failure: 'unavailable', reason: 'timeout' };
  if (kind === 'modelFailed') return { ok: false, failure: 'unavailable', reason: 'buildFailed' };
  if (r.error.fatal) return { ok: false, failure: 'badResponse', reason: 'inferenceResponse' };
  return { ok: false, failure: 'unavailable', reason: processFailure ?? 'inferenceDown' };
}

const RESOURCE_REASONS: ReadonlySet<string> = new Set(['gpuMemory', 'memory', 'disk']);

/** job-progress の failed → JobResult の失敗。resource は理由(gpuMemory・memory・disk。無い・知らなければ memory)、timeout は時間切れ、modelFailed は面張りの失敗。 */
export function progressFailure(f: NonNullable<JobProgressValue['failure']>): Extract<JobResult, { ok: false }> {
  if (f.kind === 'resource') return { ok: false, failure: 'resource', reason: f.reason !== undefined && RESOURCE_REASONS.has(f.reason) ? (f.reason as 'gpuMemory' | 'memory' | 'disk') : 'memory' };
  if (f.kind === 'timeout') return { ok: false, failure: 'unavailable', reason: 'timeout' };
  return { ok: false, failure: 'unavailable', reason: 'buildFailed' };
}

const toInputError = (r: Extract<JobResult, { ok: false }>): InputError => new InputError(r.failure, r.reason);

export class LocalProvider implements InferenceProvider {
  readonly kind = 'local' as const;
  private readonly deps: LocalProviderDeps;
  private readonly judgeFn: (input: JudgeInput) => JudgeResult;
  private readonly jobs = new Map<string, Job>();
  /** 通り道ごとの待ち行列と送っている要求(§17.3.3)。 */
  private readonly queues: Record<Lane, Job[]> = { gpu: [], cpu: [] };
  private readonly running: Record<Lane, Set<Job>> = { gpu: new Set(), cpu: new Set() };
  private laneLimits: Readonly<Record<Lane, number>> = { gpu: 1, cpu: LOCAL_MESH_LIMITS.concurrentMax };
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
    const variant: MeshVariant = record.state === 'ok' ? (record.record.current.variant ?? 'gpu') : 'gpu';
    const mesh = meshKinds({ record, manifest, probe, judge: j, variant });
    const models = record.state === 'ok' && manifest !== null ? usedModels(manifest, record, j.tier) : [];
    const precision = record.state === 'ok' && j.tier !== null ? (record.record.verification[record.record.current.version]?.tiers[String(j.tier)]?.precision ?? null) : null;
    const form: InferenceForm | null = record.state === 'ok' ? record.record.current.form : null;
    const wasUnusable = this.unusable;
    // CPU のみの形はラベル付けを使えないがメッシュ化は使える(状態を unavailable にしない)。
    this.unusable = !available && !mesh.kinds.includes('meshBuild');
    if (wasUnusable !== this.unusable) this.emitState();
    const ocr = this.ocrInfo(record, probe);
    // 文の指示を使える段があるときだけプレートの読み取りの種類と vlm を入れ、OCR は導入済みで調べが通ったときだけ(§16.4.1)。
    const sentence = available && j.methods.includes('sentence');
    const readers: Reader[] = [...(sentence ? (['vlm'] as const) : []), ...(available && ocr.installed && ocr.ok ? (['ocr'] as const) : [])];
    const label: RequestKind[] = available ? (sentence ? ['segment', 'translate', 'plateDetect', 'readText'] : ['segment']) : [];
    // cpu の通り道の同時の数は、meshBuild を持てば PC の論理コアの数(推論の部品の cpu の席も os.cpu_count()。§19.7.4)、無ければ 1(OCR。§16.4.1)。
    // meshLod の上限は §19.9 の値で抑える。
    const probed: MeshLodLimits | null = mesh.kinds.includes('meshLod') ? mesh.lodLimits : null;
    const lodLimits: MeshLodLimits | null =
      probed === null ? null : { inputBytesMax: Math.min(probed.inputBytesMax, LOCAL_MESH_LOD_LIMITS.inputBytesMax), facesMax: Math.min(probed.facesMax, LOCAL_MESH_LOD_LIMITS.facesMax) };
    const cores = Math.max(1, Math.floor((this.deps.cpuCount ?? availableParallelism)()));
    const meshLimits = mesh.kinds.includes('meshBuild') ? { ...LOCAL_MESH_LIMITS, concurrentMax: cores } : null;
    this.laneLimits = { ...LOCAL_LANES, cpu: meshLimits?.concurrentMax ?? LOCAL_LANES.cpu };
    const workFree = probe?.kind === 'ok' ? probe.result.workFreeBytes : undefined;
    return {
      available,
      reasons: j.reasons,
      requestKinds: [...label, ...mesh.kinds],
      readers,
      lanes: this.laneLimits,
      methods: available ? j.methods : [],
      tiers: j.tiers,
      autoTier: j.autoTier,
      tier: j.tier,
      tierFallback: j.tierFallback,
      models,
      precision,
      limits: { ...LOCAL_LIMITS, meshBuild: meshLimits, meshLod: lodLimits, ...(workFree === undefined ? {} : { workFreeBytes: workFree }) },
      notices: available ? j.notices : [],
      languages: LOCAL_LANGUAGES,
      place: { form, gpu: j.device === null ? null : { name: j.device.name, totalMiB: j.device.totalMiB, freeMiB: j.device.freeMiB } },
      variant,
      depthReason: mesh.depthReason,
      ocr,
      ...(probe?.kind === 'ok' ? { ramMiB: probe.result.ramMiB } : {}),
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

  /**
   * 推論の部品が failed になったら未完のジョブを全部終わらせる。送っている要求は、fatal な応答(inferenceResponse)なら badResponse。
   * 入力の途中の meshBuild も同じに終わらせる。
   */
  private failUnfinished(reason: AiStopReason): void {
    for (const job of [...this.jobs.values()]) {
      if (FINISHED.has(job.state)) continue;
      const inFlight = this.running[job.lane].has(job) || (isInputKind(job.kind) && job.sent);
      const result: JobResult = inFlight && reason === 'inferenceResponse' ? { ok: false, failure: 'badResponse', reason } : { ok: false, failure: 'unavailable', reason };
      this.finish(job, result);
    }
    // 止まった推論の部品への送りの応答は来ないことがあるので、通り道を空けて次の投入を受ける。
    for (const lane of LANES) {
      this.queues[lane].length = 0;
      this.running[lane].clear();
    }
    queueMicrotask(() => {
      for (const lane of LANES) this.pump(lane);
    });
  }

  // ---- ジョブ ----

  private newJob(kind: RequestKind, jobId: string, request: JobRequest | null, input: InputOpenRequest | null, total: number): Job {
    let settle!: () => void;
    const finished = new Promise<void>((r) => (settle = r));
    const lane = request !== null ? laneOf(request) : laneOf({ kind: kind as InputKind });
    const job: Job = {
      jobId,
      kind,
      lane,
      request,
      input,
      httpId: this.nextHttpId++,
      total,
      state: 'queued',
      done: 0,
      sent: false,
      result: null,
      keepTimer: undefined,
      progress: {},
      opening: null,
      close: null,
      pollTimer: undefined,
      release: null,
      finished,
      settle,
    };
    this.jobs.set(jobId, job);
    return job;
  }

  async submit(request: JobRequest): Promise<{ readonly jobId: string }> {
    const existing = this.jobs.get(request.requestId);
    if (existing !== undefined) return { jobId: existing.jobId };
    const job = this.newJob(request.kind, request.requestId, request, null, totalOf(request));
    this.queues[job.lane].push(job);
    this.emitJob(job);
    this.pump(job.lane);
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
    const queue = this.queues[job.lane];
    const i = queue.indexOf(job);
    if (i >= 0) queue.splice(i, 1);
    // 送った要求は POST /v1/cancel を送り、取り消しの期限(§15.3.3)に任せる。応答は待たない。
    // meshBuild は通り道を取らない取り消しで、開いた入力ごと推論の部品に捨てさせる(§17.3.4)。
    if (isCpuWork(job.kind)) {
      if (job.sent) this.deps.process.cancelPlain(job.httpId);
    } else if (job.sent) this.deps.process.cancel(job.httpId);
    this.finish(job, { ok: false, failure: 'cancelled' });
  }

  async result(jobId: string): Promise<JobResult> {
    const job = this.jobs.get(jobId);
    if (job === undefined || job.result === null) return { ok: false, failure: 'unavailable' };
    // meshBuild の済みは結果の塊を受け終えるまで控えを残す(最後の塊で消す)。
    if (!(isInputKind(job.kind) && job.result.ok)) this.forget(job);
    return job.result;
  }

  async rest(reason: RestReason): Promise<void> {
    // cpu の仕事(meshBuild)が推論の部品の中で続いている間は、無操作で休ませない(§17.3.3)。
    if (reason === 'idle' && [...this.jobs.values()].some((j) => isCpuWork(j.kind) && !FINISHED.has(j.state))) return;
    if (reason === 'idle' || reason === 'quit') await this.deps.process.stop();
    else await this.deps.process.stopWhenIdle();
  }

  private forget(job: Job): void {
    if (this.jobs.get(job.jobId) === job) this.jobs.delete(job.jobId);
    if (job.keepTimer !== undefined) clearTimeout(job.keepTimer);
  }

  private emitJob(job: Job): void {
    const p = job.progress;
    const e: JobEvent = {
      jobId: job.jobId,
      state: job.state,
      done: job.done,
      total: job.total,
      ...(p.stage === undefined ? {} : { stage: p.stage }),
      ...(p.ratio === undefined ? {} : { ratio: p.ratio }),
      ...(p.detail === undefined ? {} : { detail: p.detail }),
    };
    for (const l of [...this.jobListeners]) l(e);
  }

  private finish(job: Job, result: JobResult): void {
    if (FINISHED.has(job.state)) return;
    job.result = result;
    if (result.ok) {
      job.state = 'done';
      job.done = result.kind === 'segment' || result.kind === 'plateDetect' ? result.value.faces.length : job.total;
    } else job.state = result.failure === 'cancelled' ? 'cancelled' : 'failed';
    if (job.pollTimer !== undefined) clearTimeout(job.pollTimer);
    job.pollTimer = undefined;
    if (job.limitTimer !== undefined) clearTimeout(job.limitTimer);
    job.limitTimer = undefined;
    job.release?.();
    job.release = null;
    if (job.state === 'cancelled') {
      job.keepTimer = setTimeout(() => {
        if (this.jobs.get(job.jobId) === job) this.jobs.delete(job.jobId);
      }, CANCELLED_KEEP_MS);
    }
    // 済んだ meshBuild の段の進みは添えない(done・total は 1・1)。
    if (isInputKind(job.kind)) job.progress = {};
    this.emitJob(job);
    job.settle();
  }

  /** 通り道 lane の待ち行列から、同時の数の上限まで送る。 */
  private pump(lane: Lane): void {
    const limit = Math.max(1, this.laneLimits[lane]);
    while (this.running[lane].size < limit) {
      const job = this.queues[lane].shift();
      if (job === undefined) return;
      this.running[lane].add(job);
      const work = isInputKind(job.kind) ? this.runClose(job) : this.runJob(job);
      void work.finally(() => {
        this.running[lane].delete(job);
        this.pump(lane);
      });
    }
  }

  private async runJob(job: Job): Promise<void> {
    const req = job.request!;
    if (req.kind === 'ifcExport' || req.kind === 'glbExport') return this.runExport(job, req);
    const lane = job.lane;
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
      const r = await this.send(job, req);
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

  /**
   * 書き出し(§18.3.3・§18.3.4)。段の載せ替えをせず起動だけを待ち、仕事の間は hold で待機の停止を止める。
   * 応答を待つ間は 1 秒ごとに job-progress を照会して進みにする(照会の失敗と running 以外の答えは進みに使わない)。
   */
  private async runExport(job: Job, req: Extract<JobRequest, { kind: 'ifcExport' | 'glbExport' }>): Promise<void> {
    const ready = await this.deps.process.ensureStarted(this.startTier());
    if (FINISHED.has(job.state)) return;
    if (!ready.ok) {
      this.finish(job, { ok: false, failure: 'unavailable', reason: ready.reason });
      return;
    }
    job.release = this.deps.process.hold();
    job.sent = true;
    job.state = 'running';
    this.emitJob(job);
    this.schedulePoll(job, 0);
    const r = await this.deps.process.bimExport({ requestId: job.httpId, kind: req.kind, payload: req.payload });
    if (FINISHED.has(job.state)) return;
    this.finish(job, r.ok ? exportResult(r.value) : clientFailure(r, this.deps.process.failure()));
  }

  private send(job: Job, req: Exclude<JobRequest, { kind: 'ifcExport' | 'glbExport' }>): Promise<ClientResult<unknown>> {
    const p = this.deps.process;
    switch (req.kind) {
      case 'segment':
        return p.segment({ requestId: job.httpId, method: req.payload.method, text: req.payload.text, threshold: req.payload.threshold, faceSize: req.payload.faceSize, faces: req.payload.faces });
      case 'translate':
        return p.translate(req.payload.text);
      case 'panoDepth':
        return p.panoDepth({ requestId: job.httpId, width: req.payload.width, height: req.payload.height, rgb: req.payload.rgb });
      case 'meshCompare':
        return p.meshCompare({ requestId: job.httpId, faceSize: req.payload.faceSize, faces: req.payload.faces });
      case 'plateDetect':
        return p.plateDetect({ requestId: job.httpId, faceSize: req.payload.faceSize, faces: req.payload.faces, groups: req.payload.groups, threshold: req.payload.threshold });
      case 'readText': {
        const r = req.payload;
        return p.readText({
          requestId: job.httpId,
          reader: r.reader,
          width: r.width,
          height: r.height,
          rgb: r.rgb,
          script: r.script,
          vertical: r.vertical,
          ...(r.items === undefined ? {} : { items: r.items }),
          ...(r.hint === undefined ? {} : { hint: r.hint }),
          ...(r.direction === undefined ? {} : { direction: r.direction }),
        });
      }
    }
  }

  // ---- 入力を分けて送る meshBuild(§17.3.3・§17.3.4) ----

  /** 段は最後の判定の段(無ければ 1)。cpu の要求は段の載せ替えをしないので、止まっているときの起動にだけ使う。 */
  private startTier(): number {
    return this.lastJudge?.tier ?? 1;
  }

  async openInput(request: InputOpenRequest): Promise<{ readonly jobId: string }> {
    const existing = this.jobs.get(request.requestId);
    if (existing !== undefined) {
      if (existing.kind !== request.kind) throw new InputError('badResponse', 'inferenceResponse');
      await existing.opening;
      return { jobId: existing.jobId };
    }
    const job = this.newJob(request.kind, request.requestId, null, request, 1);
    this.emitJob(job);
    job.opening = this.openWork(job, request);
    await job.opening;
    return { jobId: job.jobId };
  }

  private async openWork(job: Job, request: InputOpenRequest): Promise<void> {
    // 推論の部品の起動だけを待つ(段の載せ替えをしない。読み込み中でも送る)。
    const ready = await this.deps.process.ensureStarted(this.startTier());
    if (FINISHED.has(job.state)) throw toInputError(job.result as Extract<JobResult, { ok: false }>);
    if (!ready.ok) {
      const f: Extract<JobResult, { ok: false }> = { ok: false, failure: 'unavailable', reason: ready.reason };
      this.finish(job, f);
      throw toInputError(f);
    }
    job.release = this.deps.process.hold();
    job.sent = true;
    const r = await this.deps.process.meshOpen({ requestId: job.httpId, kind: request.kind, header: request.header, totalBytes: request.totalBytes });
    if (FINISHED.has(job.state)) throw toInputError(job.result as Extract<JobResult, { ok: false }>);
    if (!r.ok) {
      const f = clientFailure(r, this.deps.process.failure());
      this.finish(job, f);
      throw toInputError(f);
    }
  }

  /** 開いたまま閉じていない meshBuild(他は投げる)。 */
  private openJob(jobId: string): Job {
    const job = this.jobs.get(jobId);
    if (job === undefined || !isInputKind(job.kind)) throw new InputError('cancelled');
    if (FINISHED.has(job.state)) throw toInputError((job.result as Extract<JobResult, { ok: false }> | null) ?? { ok: false, failure: 'cancelled' });
    return job;
  }

  async sendInputPart(jobId: string, seq: number, bytes: Uint8Array): Promise<void> {
    const job = this.openJob(jobId);
    await job.opening;
    if (job.close !== null) throw new InputError('badResponse', 'inferenceResponse');
    const r = await this.deps.process.meshPart(job.httpId, seq, bytes, job.kind as InputKind);
    if (FINISHED.has(job.state)) throw toInputError(job.result as Extract<JobResult, { ok: false }>);
    // 塊の失敗はジョブを終わらせない(呼び手が同じ番号で送り直す)。推論の部品の異常は failUnfinished が終わらせる。
    if (!r.ok) throw toInputError(clientFailure(r, this.deps.process.failure()));
  }

  async closeInput(jobId: string, close: InputClose): Promise<void> {
    const job = this.openJob(jobId);
    await job.opening;
    if (job.close !== null) throw new InputError('badResponse', 'inferenceResponse');
    job.close = close;
    const sent = new Promise<void>((resolve, reject) => {
      job.closeSent = { resolve, reject };
    });
    this.queues.cpu.push(job);
    this.pump('cpu');
    await sent;
  }

  /** cpu の通り道を取って閉じ、済むまで 1 秒ごとに照会する。通り道は終わるまで占める。 */
  private async runClose(job: Job): Promise<void> {
    const waiter = job.closeSent;
    if (FINISHED.has(job.state)) {
      waiter?.reject(toInputError((job.result as Extract<JobResult, { ok: false }> | null) ?? { ok: false, failure: 'cancelled' }));
      return;
    }
    const close = job.close!;
    const r = await this.deps.process.meshClose({ requestId: job.httpId, parts: close.parts, totalBytes: close.totalBytes, sha256: close.sha256 }, job.kind as InputKind);
    if (FINISHED.has(job.state)) {
      waiter?.reject(toInputError(job.result as Extract<JobResult, { ok: false }>));
      return;
    }
    if (!r.ok) {
      const f = clientFailure(r, this.deps.process.failure());
      this.finish(job, f);
      waiter?.reject(toInputError(f));
      return;
    }
    waiter?.resolve();
    // meshLod は閉じの後 10 分、bimFit は 30 分、bimObjects は run 45 分・join と split 5 分で時間切れにし、推論の部品に取り消しを送る(§19.3.3・§18.3.4・§20.3.4)。
    const limit = closeTimeoutOf(job);
    if (limit !== null) {
      job.limitTimer = setTimeout(() => {
        job.limitTimer = undefined;
        if (FINISHED.has(job.state)) return;
        this.deps.process.cancelPlain(job.httpId);
        this.finish(job, { ok: false, failure: 'unavailable', reason: 'timeout' });
      }, limit);
    }
    this.schedulePoll(job, 0);
    await job.finished;
  }

  private schedulePoll(job: Job, misses: number): void {
    if (FINISHED.has(job.state)) return;
    job.pollTimer = setTimeout(() => void this.poll(job, misses), PROGRESS_POLL_MS);
  }

  private async poll(job: Job, misses: number): Promise<void> {
    job.pollTimer = undefined;
    if (FINISHED.has(job.state)) return;
    const r = await this.deps.process.jobProgress(job.httpId);
    if (FINISHED.has(job.state)) return;
    // 書き出しの照会は進みだけに使う(結果と失敗は書き出しの応答で決まる)。
    if (isTierless(job.kind)) {
      if (r.ok && (r.value.state === undefined || r.value.state === 'running') && r.value.stage !== undefined && r.value.stage !== '') {
        job.progress = { stage: r.value.stage, ...(r.value.ratio === undefined ? {} : { ratio: r.value.ratio }) };
        this.emitJob(job);
      }
      this.schedulePoll(job, 0);
      return;
    }
    if (!r.ok) {
      if (r.error.fatal || misses + 1 >= PROGRESS_MISSES) {
        this.finish(job, clientFailure(r, this.deps.process.failure()));
        return;
      }
      this.schedulePoll(job, misses + 1);
      return;
    }
    const v = r.value;
    switch (v.state) {
      case 'done':
        // bimFit の結果の大きさの上限(§18.3.4)。超える答えは受けない。
        if ((job.kind === 'bimFit' || job.kind === 'bimObjects') && v.result!.totalBytes > BIM_RESULT_MAX_BYTES) {
          this.finish(job, { ok: false, failure: 'badResponse', reason: 'inferenceResponse' });
          return;
        }
        this.finish(job, { ok: true, kind: job.kind as InputKind, value: v.result! });
        return;
      case 'failed':
        this.finish(job, progressFailure(v.failure!));
        return;
      case 'cancelled':
        this.finish(job, { ok: false, failure: 'cancelled' });
        return;
      case 'queued':
        if (job.state !== 'queued') job.state = 'queued';
        break;
      default:
        // running と、state を持たない進みだけの答え(§17.3.4)。
        job.state = 'running';
        job.progress = { ...(v.stage === undefined ? {} : { stage: v.stage }), ...(v.ratio === undefined ? {} : { ratio: v.ratio }), ...(v.detail === undefined ? {} : { detail: v.detail }) };
        this.emitJob(job);
    }
    this.schedulePoll(job, 0);
  }

  async resultPart(jobId: string, seq: number): Promise<Uint8Array> {
    const job = this.jobs.get(jobId);
    if (job === undefined || !isInputKind(job.kind) || job.result === null || !job.result.ok || job.result.kind !== job.kind) throw new InputError('cancelled');
    const { parts } = job.result.value;
    if (!Number.isSafeInteger(seq) || seq < 0 || seq >= parts) throw new InputError('badResponse', 'inferenceResponse');
    const r = await this.deps.process.meshResult(job.httpId, seq, job.kind);
    if (!r.ok) throw toInputError(clientFailure(r, this.deps.process.failure()));
    if (seq === parts - 1) this.forget(job);
    return r.value;
  }

  /** 結果に添えるモデル(SAM と、その段の Qwen3-VL。記録の revision)。 */
  private modelsFor(tier: number): readonly ModelInfo[] {
    const record = this.deps.record();
    const manifest = record.state === 'ok' ? this.deps.manifest() : null;
    return record.state === 'ok' && manifest !== null ? usedModels(manifest, record, tier) : [];
  }

  /** HTTP と状態 → JobResult(§15.17.4 の表・§16.4.1・§16.4.2・§17.3.3)。 */
  private toResult(job: Job, r: ClientResult<unknown>): JobResult {
    const req = job.request as Exclude<JobRequest, { kind: 'ifcExport' | 'glbExport' }>;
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
        case 'panoDepth': {
          const v = r.value as PanoDepthClientValue;
          return { ok: true, kind: 'panoDepth', value: { status: v.status, depth: v.depth, model: v.model, precision: v.precision } };
        }
        case 'meshCompare': {
          const v = r.value as MeshCompareClientValue;
          return { ok: true, kind: 'meshCompare', value: { faces: v.faces, model: v.model, tier: v.tier } };
        }
        case 'segment': {
          const v = r.value as ClientSegmentValue;
          return { ok: true, kind: 'segment', value: { faces: v.faces as readonly FaceResult[], tier: v.tier, precision: v.precision, models: this.modelsFor(v.tier) } };
        }
      }
    }
    const kind = r.error.kind;
    if (kind === 'gpuMemory' || kind === 'memory' || kind === 'disk') return { ok: false, failure: 'resource', reason: kind };
    if (kind === 'cancelled' || kind === 'aborted') return { ok: false, failure: 'cancelled' };
    // OCR の子が続けて 2 回起動に失敗した(§16.4.2)。推論の部品は異常にしない。
    if (kind === 'ocrStart') return { ok: false, failure: 'unavailable', reason: 'ocrStartFailed' };
    if (kind === 'modelFailed' || kind === 'timeout') {
      // そのパノラマ(その使い道)を飛ばす(タスク §4.2 の 3)。訳は面を持たないので訳の失敗にする。読みはその読み手の失敗(§16.4.1)。
      if (req.kind === 'translate') return { ok: false, failure: 'unavailable', reason: 'translateFailed' };
      if (req.kind === 'readText') return { ok: true, kind: 'readText', value: { status: kind, model: null } };
      if (req.kind === 'plateDetect') {
        const faces: PlateFaceResult[] = req.payload.faces.map((f) => ({ face: f.face, status: kind, plates: [], boxesInvalid: 0, boxesOverLimit: 0 }));
        return { ok: true, kind: 'plateDetect', value: { faces, tier: req.tier, precision: '', models: this.modelsFor(req.tier) } };
      }
      if (req.kind === 'panoDepth') return { ok: true, kind: 'panoDepth', value: { status: kind, depth: null, model: '', precision: '' } };
      if (req.kind === 'meshCompare') return { ok: true, kind: 'meshCompare', value: { faces: req.payload.faces.map((f) => ({ face: f.face, status: kind, items: [], dropped: 0 })), model: '', tier: req.tier } };
      return { ok: true, kind: 'segment', value: { faces: allFaces(req.payload.faces, kind), tier: req.tier, precision: '', models: this.modelsFor(req.tier) } };
    }
    if (r.error.fatal) return { ok: false, failure: 'badResponse', reason: 'inferenceResponse' };
    return { ok: false, failure: 'unavailable', reason: this.deps.process.failure() ?? 'inferenceDown' };
  }
}

/** 書き出しの応答 → 結果(§18.3.3)。 */
function exportResult(v: BimExportClientValue): JobResult {
  if (v.kind === 'glbExport') return { ok: true, kind: 'glbExport', value: { bytes: v.bytes, count: v.count } };
  return { ok: true, kind: 'ifcExport', value: { status: v.status, bytes: v.bytes, invalid: v.invalid, counts: v.counts } };
}

/** meshBuild・panoDepth・meshCompare を入れるか(§17.7.12・§17.3.2)と、panoDepth を入れなかった理由。 */
export function meshKinds(input: {
  readonly record: RecordRead;
  readonly manifest: LocalManifest | null;
  readonly probe: ProbeOutcome | null;
  readonly judge: JudgeResult;
  readonly variant: MeshVariant;
}): { readonly kinds: RequestKind[]; readonly depthReason: 'noGpu' | 'noDepthModel' | 'gpuMemory' | null; readonly lodLimits: MeshLodLimits | null } {
  const { record, manifest, probe, judge: j, variant } = input;
  const open3d = probe?.kind === 'ok' ? probe.result.open3d : undefined;
  const fixed = manifest?.open3d ?? null;
  // Open3D が読み込め、その版が互換の表(配布物の固定した版)と一致するとき。
  const meshOk = record.state === 'ok' && record.record.current.apiVersion === INFERENCE_API_VERSION && typeof open3d === 'string' && fixed !== null && open3d === fixed;
  if (!meshOk) return { kinds: [], depthReason: null, lodLimits: null };
  const kinds: RequestKind[] = ['meshBuild'];
  const available = j.judgement === 'usable';
  let depthReason: 'noGpu' | 'noDepthModel' | 'gpuMemory' | null = null;
  if (variant === 'cpu' || j.device === null || j.reasons.includes('noGpu') || j.reasons.includes('oldDriver')) depthReason = 'noGpu';
  else if (probe?.kind !== 'ok' || probe.result.depthWeights !== true) depthReason = 'noDepthModel';
  else if (!available || j.device.freeMiB < DEPTH_GPU_MIB) depthReason = 'gpuMemory';
  if (depthReason === null) kinds.push('panoDepth');
  if (variant === 'gpu' && available && j.methods.includes('sentence')) kinds.push('meshCompare');
  // 粗さの段(§19.3.3)。調べが meshLod の上限を返す版だけ。
  const lod = probe?.kind === 'ok' ? (probe.result.meshLod ?? null) : null;
  if (lod !== null) kinds.push('meshLod');
  // 部材の当てはめ(§18.7.11)。Open3D に加えて IfcOpenShell と trimesh を読み込めた版だけ。GPU の有無と形を見ない。
  if (probe?.kind === 'ok' && typeof probe.result.ifcopenshell === 'string' && typeof probe.result.trimesh === 'string') {
    kinds.push('bimFit', 'ifcExport', 'glbExport');
    // オブジェクト化(§20.7.11)。trimesh の版が互換の表にあり、面張りの子が使えると調べが返す版だけ。
    if (BIM_OBJECTS_TRIMESH.includes(probe.result.trimesh) && probe.result.bimObjects === true) kinds.push('bimObjects');
  }
  return { kinds, depthReason, lodLimits: lod };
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
  /** Python の環境を作る uv(python-env/pyenv-paths.ts の uvCommand。同梱 → PATH。§66)。省くと PATH の uv。 */
  readonly uvCommand?: string;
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
    ...(ctx.uvCommand === undefined ? {} : { uvCommand: ctx.uvCommand }),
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
