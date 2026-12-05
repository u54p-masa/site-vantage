// 1 回の AI のラベル付けの実行の段取り(詳細設計 §15.10.2、機能設計 §14.6・§14.11)。Angular を知らない。
// 準備(ai:prepare → ai:cloud-version)→ 対象の並び → パノラマごとに切り出し(先読み 1 枚)と写し(見積もり → need → 読み込み → node → pano)
// → finish → 符号化 → labels:save。保存の失敗は結果をメモリに残し、retrySave で保存だけをやり直す。
// 取り消しと止める失敗は、世代を進め(古い応答を捨てる)、AbortController を切り(点の読み込みは cloud:cancel)、切り出しは ai:cancel、
// ラベルの worker は応答を待っていれば 2 秒の猶予で terminate、作業の置き場を消し始める。保存を始めた後は取り消せない。
import type { AiMethod, AiReason, AiSegmented, AiStatus, AiBridge, CloudVersion, LabelBounds, LabelRecord, LabelSaveRequest, Vec3Tuple } from '../../shared/ai-api.ts';
import type { AffineMatrix12 } from '../../shared/bridge-api.ts';
import { encodeLabelPoints, type LabelZip } from '../../shared/label-codec.ts';
import type { AiRunProbe } from '../../shared/test-probe.ts';
import type { ErrorKind, Result, ResultError } from '../../shared/result.ts';
import { withoutOverlapLosers } from '../volume/overlap-drop.ts';
import type { OverlapJudge } from '../view/cloud-overlap.ts';
import { FullResReader, failureOf, sphereFilter, type FullResDeps, type FullResSource, type PlannedNode } from '../volume/full-res-reader.ts';
import { HELD_BYTES_PER_POINT } from './label-core.ts';
import { DEFAULT_LABEL_LIMITS, type LabelLimits, type LabelNodeRef, type LabelRequest, type LabelResponse, type LabelResult } from './label-protocol.ts';
import { orderPanoramas } from './pano-order.ts';
import { startRemoveRun, type RemovableDirectory } from './work-files.ts';

/** r の縮めの倍率と下限(m。機能設計 §14.9.2、タスク §4.2 の 5)。 */
export const RADIUS_SHRINK = 0.8;
export const RADIUS_MIN_M = 5;
/** 取り消しのときラベルの worker の応答を待つ猶予(ms)。 */
export const WORKER_GRACE_MS = 2000;

export type AiRunBridge = Pick<AiBridge, 'aiPrepare' | 'aiCloudVersion' | 'aiSegmentPano' | 'aiCancel' | 'labelsSave'>;
export type LabelWorkerPort = Pick<Worker, 'postMessage' | 'addEventListener' | 'terminate'>;
/** 点の読み取りの口(受け手と進捗は AiRun が置く)。 */
export type AiRunReaderDeps = Omit<FullResDeps, 'sink' | 'progress'>;

export interface AiRunDeps {
  readonly bridge: AiRunBridge;
  readonly reader: AiRunReaderDeps;
  /** 重なりの整理が入のときの勝ち負けの判定(bundle だけ。無い・切なら null)。入のとき、負けの点は写しに渡さない(詳細設計 §72.10.5)。 */
  overlapJudge?(): OverlapJudge | null;
  /** 実行ごとに 1 本作り、終われば terminate する。 */
  createWorker(): LabelWorkerPort;
  /** 作業の置き場の根(OPFS)。 */
  workRoot(): Promise<RemovableDirectory>;
  readonly zip: LabelZip;
  sha256(bytes: Uint8Array): Promise<string>;
  /** 切り出しの要求 ID(正の整数で重ならない)。 */
  nextRequestId(): number;
  /** 作業の置き場の名前(英数字・_・-)。 */
  newRunId(): string;
  now(): Date;
  /** 試験で差し替える(既定は setTimeout)。戻りの関数で止める。 */
  setTimer?(fn: () => void, ms: number): () => void;
  /** worker の上限(試験で差し替える)。 */
  readonly limits?: LabelLimits;
  /** 状態と進捗が変わった。 */
  changed?(): void;
}

/** 対象のパノラマ(ai:panoramas の 1 行)。 */
export interface AiRunTarget {
  readonly imageId: number;
  readonly datasetId: number;
  readonly position: Vec3Tuple;
}

export interface AiRunInput {
  readonly handle: number;
  /** ラベルの worker への通知の世代(サービスが実行ごとに進める)。 */
  readonly generation: number;
  readonly method: AiMethod;
  readonly prompt: string;
  readonly name: string;
  readonly color: number;
  readonly conditions: { readonly radius: number; readonly ratio: number; readonly threshold: number };
  readonly targets: readonly AiRunTarget[];
  /** 表示していて準備の済んだデータセット(SiteService.volumeSources)。 */
  readonly sources: readonly FullResSource[];
  readonly replaceId: string | null;
  readonly status: Pick<AiStatus, 'models' | 'tier' | 'tiers' | 'precision' | 'form'>;
}

export type AiRunState = 'preparing' | 'running' | 'saving' | 'saved' | 'saveFailed' | 'allSkipped' | 'notFound' | 'failed' | 'cancelling' | 'cancelled';

/** 進捗の段階(機能設計 §14.11)。 */
export type AiRunStage = 'prepare' | 'segment' | 'points' | 'mapping' | 'merge' | 'save';

export interface AiRunProgress {
  readonly stage: AiRunStage;
  /** 済んだ(写した・飛ばした)枚数と全数。 */
  readonly done: number;
  readonly total: number;
  /** 今のパノラマ(無ければ null)。 */
  readonly current: number | null;
  /** 写し終えたパノラマの画像 ID(印を薄くする)。 */
  readonly finished: readonly number[];
  readonly skipped: Readonly<Record<string, number>>;
  readonly shrunk: number;
  readonly samPrompt: string | null;
}

/** 止める失敗の理由。AI の理由のコードか、それを持たない失敗の種別。 */
export interface AiRunFailure {
  readonly reason: AiReason | null;
  readonly kind: ErrorKind;
  /** gpuMemory のとき、選べる段のうち使った段より下の最も上の段(無ければ null)。 */
  readonly lowerTier: number | null;
}

export type AiRunOutcome =
  | { readonly kind: 'saved'; readonly id: string; readonly name: string; readonly pointCount: number; readonly used: number; readonly skipped: Readonly<Record<string, number>>; readonly shrunk: number }
  | { readonly kind: 'saveFailed'; readonly error: ResultError; readonly name: string; readonly pointCount: number; readonly used: number; readonly skipped: Readonly<Record<string, number>>; readonly shrunk: number }
  | { readonly kind: 'allSkipped'; readonly skipped: Readonly<Record<string, number>>; readonly shrunk: number }
  | { readonly kind: 'notFound'; readonly used: number; readonly skipped: Readonly<Record<string, number>>; readonly shrunk: number }
  | { readonly kind: 'failed'; readonly failure: AiRunFailure; readonly skipped: Readonly<Record<string, number>>; readonly shrunk: number }
  | { readonly kind: 'cancelled' };

/** 試験の読み取りの口 aiRun() の値(詳細設計 §15.11)。 */
export interface AiRunSnapshot extends AiRunProbe {
  readonly state: AiRunState;
}

/** 実行を止める(内側で投げて run の外側で片付ける)。 */
class RunStop {
  readonly failure: AiRunFailure;
  constructor(failure: AiRunFailure) {
    this.failure = failure;
  }
}

/** 取り消した(内側で投げる)。 */
class RunCancelled {}

const ABORTED = Symbol('aborted');

const stopOf = (reason: AiReason | null, kind: ErrorKind = 'inference'): RunStop => new RunStop({ reason, kind, lowerTier: null });

const defaultTimer = (fn: () => void, ms: number): (() => void) => {
  const t = setTimeout(fn, ms);
  return () => clearTimeout(t);
};

/** 計算の原点 O(最初のパノラマの位置を 1 m に丸めた点)。 */
export const roundOrigin = (p: Vec3Tuple): Vec3Tuple => [Math.round(p[0]), Math.round(p[1]), Math.round(p[2])];

/** 次の r(0.8 倍。下限を下回れば下限。1e-6 m に丸める)。下限で収まらなければ null。 */
export function shrinkRadius(r: number): number | null {
  if (r <= RADIUS_MIN_M) return null;
  return Math.max(RADIUS_MIN_M, Math.round(r * RADIUS_SHRINK * 1e6) / 1e6);
}

/** gpuMemory のときに案内する段(選べる段のうち使った段より下の最も上の段)。 */
export function lowerTierOf(tiers: readonly number[], tier: number | null): number | null {
  if (tier === null) return null;
  const lower = tiers.filter((t) => t < tier);
  return lower.length === 0 ? null : Math.max(...lower);
}

export class AiRun {
  readonly #deps: AiRunDeps;
  readonly #input: AiRunInput;
  readonly #abort = new AbortController();
  /** 実行の初めに 1 回取った重なりの判定(実行の間は同じ表を使う。詳細設計 §72.10.5)。 */
  #judge: OverlapJudge | null = null;
  readonly #setTimer: (fn: () => void, ms: number) => () => void;
  readonly #limits: LabelLimits;
  readonly #runId: string;
  #state: AiRunState = 'preparing';
  #stage: AiRunStage = 'prepare';
  #samPrompt: string | null = null;
  #done = 0;
  #current: number | null = null;
  readonly #finished: number[] = [];
  readonly #skipped: Record<string, number> = {};
  #shrunk = 0;
  #candidates = 0;
  #peak = 0;
  #pointCount: number | null = null;
  #sha256: string | null = null;
  #worker: LabelWorkerPort | null = null;
  /** 応答を待っている worker の要求(無ければ null)。 */
  #waiter: { readonly match: (m: LabelResponse) => boolean; readonly resolve: (m: LabelResponse) => void; readonly reject: (e: unknown) => void } | null = null;
  /** 待ち手の無い間に worker が返した失敗。 */
  #workerFailure: RunStop | null = null;
  /** 未完了の切り出しの要求 ID(先読みの分を含め 1 つ以下)。 */
  readonly #inflight = new Set<number>();
  #cleaned = false;
  #cancelDone: Promise<void> | null = null;
  /** 保存し直す中身(保存の失敗の後だけ)。 */
  #pending: { readonly request: LabelSaveRequest; readonly used: number } | null = null;

  constructor(deps: AiRunDeps, input: AiRunInput) {
    this.#deps = deps;
    this.#input = input;
    this.#setTimer = deps.setTimer ?? defaultTimer;
    this.#limits = deps.limits ?? DEFAULT_LABEL_LIMITS;
    this.#runId = deps.newRunId();
  }

  get state(): AiRunState {
    return this.#state;
  }

  get progress(): AiRunProgress {
    return {
      stage: this.#stage,
      done: this.#done,
      total: this.#input.targets.length,
      current: this.#current,
      finished: [...this.#finished],
      skipped: { ...this.#skipped },
      shrunk: this.#shrunk,
      samPrompt: this.#samPrompt,
    };
  }

  snapshot(): AiRunSnapshot {
    return {
      state: this.#state,
      done: this.#done,
      total: this.#input.targets.length,
      skipped: { ...this.#skipped },
      shrunk: this.#shrunk,
      candidates: this.#candidates,
      pointCount: this.#pointCount,
      pointsSha256: this.#sha256,
      workerBytesMax: this.#peak,
    };
  }

  #set(state: AiRunState, stage?: AiRunStage): void {
    this.#state = state;
    if (stage !== undefined) this.#stage = stage;
    this.#deps.changed?.();
  }

  #stageTo(stage: AiRunStage): void {
    this.#stage = stage;
    this.#deps.changed?.();
  }

  get #signal(): AbortSignal {
    return this.#abort.signal;
  }

  /** p を待つ。取り消されたら待たずに ABORTED。 */
  #race<T>(p: Promise<T>): Promise<T | typeof ABORTED> {
    const signal = this.#signal;
    if (signal.aborted) return Promise.resolve(ABORTED);
    return new Promise((resolve, reject) => {
      const onAbort = (): void => resolve(ABORTED);
      signal.addEventListener('abort', onAbort, { once: true });
      p.then(
        (v) => {
          signal.removeEventListener('abort', onAbort);
          resolve(v);
        },
        (e: unknown) => {
          signal.removeEventListener('abort', onAbort);
          reject(e);
        },
      );
    });
  }

  async #await<T>(p: Promise<T>): Promise<T> {
    const v = await this.#race(p);
    if (v === ABORTED) throw new RunCancelled();
    return v;
  }

  /** 実行する。終わり方を返す(保存の失敗の後は retrySave で続ける)。 */
  async run(): Promise<AiRunOutcome> {
    try {
      return await this.#run();
    } catch (e) {
      if (e instanceof RunCancelled || this.#signal.aborted) {
        // main の側で取り消された(サイトを閉じた)ときも、取り消しと同じ片付けをする。
        if (this.#cancelDone === null) {
          this.#set('cancelling');
          this.#cancelDone = this.#stopAll(true);
        }
        await this.#cancelDone;
        this.#set('cancelled');
        return { kind: 'cancelled' };
      }
      const failure = e instanceof RunStop ? e.failure : { reason: null, kind: 'invalid' as ErrorKind, lowerTier: null };
      const lowerTier = failure.reason === 'gpuMemory' ? lowerTierOf(this.#input.status.tiers, this.#input.status.tier) : null;
      this.#stopAll(false);
      this.#set('failed');
      return { kind: 'failed', failure: { ...failure, lowerTier }, skipped: { ...this.#skipped }, shrunk: this.#shrunk };
    }
  }

  async #run(): Promise<AiRunOutcome> {
    this.#judge = this.#deps.overlapJudge?.() ?? null;
    const input = this.#input;
    const bridge = this.#deps.bridge;
    this.#set('preparing', 'prepare');
    const prepared = await this.#await(bridge.aiPrepare({ handle: input.handle, method: input.method, text: input.prompt, count: input.targets.length }));
    if (!prepared.ok) throw this.#resultStop(prepared.error);
    this.#samPrompt = prepared.value.samPrompt;
    const ids = input.sources.map((s) => s.id);
    const versionsResult = await this.#await(bridge.aiCloudVersion(input.handle, ids));
    if (!versionsResult.ok && versionsResult.error.kind === 'aborted') throw new RunCancelled();
    const versions: Record<string, CloudVersion | null> = {};
    for (const id of ids) versions[String(id)] = versionsResult.ok ? (versionsResult.value[String(id)] ?? null) : null;
    // 版が求まったデータセットだけを使い、求まらないものは記録に「確かめられない」として残す。
    const sources = input.sources.filter((s) => versions[String(s.id)] !== null);
    if (sources.length === 0) throw stopOf('cloudUnreadable');

    const order = orderPanoramas(input.targets).map((i) => input.targets[i]!);
    this.#startWorker();
    const matrices: Record<string, AffineMatrix12> = {};
    for (const s of sources) matrices[String(s.id)] = s.matrix;
    this.#post({ type: 'begin', generation: input.generation, runId: this.#runId, origin: roundOrigin(order[0]!.position), matrices, ratio: input.conditions.ratio, limits: this.#limits });

    this.#set('running', 'segment');
    const panoramas: { imageId: number; radius: number }[] = [];
    let next: Promise<Result<AiSegmented>> | null = this.#segment(order[0]!);
    for (let i = 0; i < order.length; i++) {
      const target = order[i]!;
      this.#current = target.imageId;
      this.#stageTo('segment');
      const result: Result<AiSegmented> = await this.#await(next!);
      // 止める失敗なら次を出さない。
      if (!result.ok && result.error.kind !== 'skipped') throw this.#resultStop(result.error);
      // 先読みは 1 枚: i の応答の後に i + 1 を出してから i を写す(main は同時に 1 つしか受けない)。
      next = i + 1 < order.length ? this.#segment(order[i + 1]!) : null;
      if (!result.ok) {
        const reason = result.error.reason ?? 'responseShape';
        this.#skipped[reason] = (this.#skipped[reason] ?? 0) + 1;
        this.#done++;
        this.#deps.changed?.();
        continue;
      }
      const radius = await this.#mapPano(i, target, result.value, sources);
      panoramas.push({ imageId: target.imageId, radius });
      this.#finished.push(target.imageId);
      this.#done++;
      this.#deps.changed?.();
    }
    this.#current = null;
    if (panoramas.length === 0) {
      this.#stopAll(false);
      this.#set('allSkipped');
      return { kind: 'allSkipped', skipped: { ...this.#skipped }, shrunk: this.#shrunk };
    }

    this.#stageTo('merge');
    const result = (await this.#request({ type: 'finish', generation: input.generation }, [], (m) => m.type === 'result')) as LabelResult;
    this.#pointCount = result.pointCount;
    if (result.pointCount === 0 || result.bounds === null) {
      this.#stopAll(false);
      this.#set('notFound');
      return { kind: 'notFound', used: panoramas.length, skipped: { ...this.#skipped }, shrunk: this.#shrunk };
    }
    const points = await this.#await(encodeLabelPoints(result.points, this.#deps.zip));
    this.#sha256 = await this.#await(this.#deps.sha256(points));
    // ここから先は取り消しを受けない(保存を始めた後は取り消せない)。
    this.#stopAll(false);
    const record: LabelSaveRequest['record'] = this.#record(versions, panoramas, result.pointCount, result.bounds);
    this.#pending = { request: { handle: input.handle, record, points, replaceId: input.replaceId }, used: panoramas.length };
    return this.#save();
  }

  #record(datasets: Record<string, CloudVersion | null>, panoramas: readonly { imageId: number; radius: number }[], pointCount: number, bounds: LabelBounds): Omit<LabelRecord, 'pointsFile' | 'superseded'> {
    const input = this.#input;
    const status = input.status;
    return {
      schemaVersion: 1,
      name: input.name,
      color: input.color,
      createdAt: this.#deps.now().toISOString(),
      method: input.method,
      prompt: input.prompt,
      samPrompt: this.#samPrompt ?? input.prompt,
      // AiStatus は revision を持たないので、分かるまで unknown とする(設計へのフィードバック)。
      models: status.models.map((m) => ({ id: m.id, revision: 'unknown' })),
      tier: status.tier ?? 0,
      precision: status.precision ?? 'unknown',
      form: status.form ?? 'unknown',
      conditions: { ...input.conditions },
      panoramas: [...panoramas],
      skipped: { ...this.#skipped },
      datasets,
      pointCount,
      bounds,
    };
  }

  async #save(): Promise<AiRunOutcome> {
    const pending = this.#pending!;
    this.#set('saving', 'save');
    const saved = await this.#deps.bridge.labelsSave(pending.request);
    const base = { name: pending.request.record.name, pointCount: pending.request.record.pointCount, used: pending.used, skipped: { ...this.#skipped }, shrunk: this.#shrunk };
    if (!saved.ok) {
      this.#set('saveFailed');
      return { kind: 'saveFailed', error: saved.error, ...base };
    }
    this.#pending = null;
    this.#set('saved');
    return { kind: 'saved', id: saved.value.id, ...base };
  }

  /** 保存の失敗の後に、同じ中身で保存だけをやり直す。保存の失敗でなければ null。 */
  retrySave(): Promise<AiRunOutcome> | null {
    if (this.#state !== 'saveFailed' || this.#pending === null) return null;
    return this.#save();
  }

  /** 保存の失敗の結果を捨てる。 */
  discard(): void {
    this.#pending = null;
  }

  /**
   * 取り消す。受けたら、ai:cancel の戻りと worker の終わりがそろったときに解決する Promise を返す。
   * 保存を始めた後・終わった後は受けず null。
   */
  cancel(): Promise<void> | null {
    if (this.#state !== 'preparing' && this.#state !== 'running') return this.#state === 'cancelling' ? this.#cancelDone : null;
    this.#set('cancelling');
    this.#cancelDone = this.#stopAll(true);
    return this.#cancelDone;
  }

  /** 片付け(1 回だけ): 要求を切り、切り出しを ai:cancel、worker を終わらせ、作業の置き場を消し始める。grace なら worker の応答を 2 秒待つ。 */
  #stopAll(grace: boolean): Promise<void> {
    if (this.#cleaned) return Promise.resolve();
    this.#cleaned = true;
    this.#abort.abort();
    const cancels = [...this.#inflight].map((id) => this.#deps.bridge.aiCancel(id).then(() => undefined, () => undefined));
    this.#inflight.clear();
    const worker = this.#stopWorker(grace);
    startRemoveRun(() => this.#deps.workRoot(), this.#runId);
    return Promise.all([...cancels, worker]).then(() => undefined);
  }

  #startWorker(): LabelWorkerPort {
    const worker = this.#deps.createWorker();
    worker.addEventListener('message', (event) => {
      if (this.#worker === worker) this.#onMessage((event as MessageEvent<LabelResponse>).data);
    });
    worker.addEventListener('error', () => {
      if (this.#worker !== worker) return;
      // worker の例外は実行の失敗とする(次の実行で作り直す)。
      this.#fail(stopOf('memory'));
    });
    this.#worker = worker;
    return worker;
  }

  #stopWorker(grace: boolean): Promise<void> {
    const worker = this.#worker;
    if (worker === null) return Promise.resolve();
    const waiter = this.#waiter;
    if (!grace || waiter === null) {
      this.#terminate(worker);
      return Promise.resolve();
    }
    // 応答を待っている間は、返るか 2 秒たつまで待ってから終わらせる。
    return new Promise((resolve) => {
      let finished = false;
      const finish = (): void => {
        if (finished) return;
        finished = true;
        stopTimer();
        this.#terminate(worker);
        resolve();
      };
      const stopTimer = this.#setTimer(finish, WORKER_GRACE_MS);
      worker.addEventListener('message', finish);
      worker.addEventListener('error', finish);
    });
  }

  #terminate(worker: LabelWorkerPort): void {
    if (this.#worker === worker) this.#worker = null;
    worker.terminate();
    const waiter = this.#waiter;
    this.#waiter = null;
    waiter?.reject(new RunCancelled());
  }

  #post(message: LabelRequest, transfer: Transferable[] = []): void {
    this.#worker?.postMessage(message, transfer);
  }

  #onMessage(m: LabelResponse): void {
    if (m.generation !== this.#input.generation) return;
    if (m.type === 'failure') {
      this.#fail(stopOf(m.reason));
      return;
    }
    if (m.type === 'panoDone') {
      this.#candidates = m.candidates;
      this.#peak = Math.max(this.#peak, m.heldBytes);
    }
    const waiter = this.#waiter;
    if (waiter !== null && waiter.match(m)) {
      this.#waiter = null;
      waiter.resolve(m);
    }
  }

  #fail(stop: RunStop): void {
    const waiter = this.#waiter;
    this.#waiter = null;
    if (waiter === null) this.#workerFailure ??= stop;
    else waiter.reject(stop);
  }

  /** worker へ送り、match の応答を待つ。worker の失敗は RunStop、取り消しは RunCancelled で投げる。 */
  #request(message: LabelRequest, transfer: Transferable[], match: (m: LabelResponse) => boolean): Promise<LabelResponse> {
    if (this.#signal.aborted) return Promise.reject(new RunCancelled());
    if (this.#workerFailure !== null) return Promise.reject(this.#workerFailure);
    const p = new Promise<LabelResponse>((resolve, reject) => {
      this.#waiter = { match, resolve, reject };
    });
    this.#post(message, transfer);
    return this.#await(p);
  }

  #segment(target: AiRunTarget): Promise<Result<AiSegmented>> {
    const input = this.#input;
    const requestId = this.#deps.nextRequestId();
    this.#inflight.add(requestId);
    return this.#deps.bridge
      .aiSegmentPano({ handle: input.handle, imageId: target.imageId, method: input.method, text: this.#samPrompt ?? input.prompt, threshold: input.conditions.threshold, requestId })
      .finally(() => this.#inflight.delete(requestId));
  }

  /** 1 枚を写す。使った r を返す。 */
  async #mapPano(order: number, target: AiRunTarget, seg: AiSegmented, sources: readonly FullResSource[]): Promise<number> {
    const generation = this.#input.generation;
    const center = seg.pose.position;
    this.#stageTo('points');
    let radius = this.#input.conditions.radius;
    let reader: FullResReader;
    let planned: PlannedNode[];
    let estimate: number;
    for (;;) {
      reader = this.#reader(sources, center, radius);
      planned = await this.#readStep(reader.plan());
      estimate = planned.reduce((sum, n) => sum + n.plan.points * n.fraction, 0);
      if (estimate * HELD_BYTES_PER_POINT <= this.#limits.heldBytes) break;
      const next = shrinkRadius(radius);
      if (next === null) throw stopOf('memory');
      radius = next;
    }
    if (radius < this.#input.conditions.radius) this.#shrunk++;
    const refs: LabelNodeRef[] = planned.map((n) => ({ dataset: sources[n.source]!.id, name: n.name }));
    const missing = await this.#request({ type: 'need', generation, order, nodes: refs }, [], (m) => m.type === 'missing' && m.order === order);
    const wanted = new Set((missing.type === 'missing' ? missing.nodes : []).map((r) => `${r.dataset}/${r.name}`));
    const toRead = planned.filter((n) => wanted.has(`${sources[n.source]!.id}/${n.name}`));
    await this.#readStep(reader.read(toRead, estimate));
    this.#stageTo('mapping');
    await this.#request(
      { type: 'pano', generation, order, imageId: target.imageId, position: seg.pose.position, quaternion: seg.pose.quaternion, radius, union: seg.union, edge: seg.edge },
      [seg.union.buffer as ArrayBuffer, seg.edge.buffer as ArrayBuffer],
      (m) => m.type === 'panoDone' && m.order === order,
    );
    return radius;
  }

  #reader(sources: readonly FullResSource[], center: Vec3Tuple, radius: number): FullResReader {
    const generation = this.#input.generation;
    return new FullResReader(
      sources,
      sphereFilter(center, radius),
      {
        ...this.#deps.reader,
        sink: (read) => {
          if (this.#signal.aborted || this.#worker === null) return Promise.resolve(false);
          const node = withoutOverlapLosers(read, sources[read.dataset]!, this.#judge);
          const transfer: ArrayBuffer[] = [node.positions.buffer as ArrayBuffer];
          if (node.indices !== null && node.indices.buffer !== node.positions.buffer) transfer.push(node.indices.buffer as ArrayBuffer);
          this.#post({ type: 'node', generation, dataset: sources[node.dataset]!.id, name: node.name, nodeMin: node.nodeMin, positions: node.positions, indices: node.indices }, transfer);
          return Promise.resolve(true);
        },
        progress: () => undefined,
      },
      this.#signal,
    );
  }

  /** 読み取りの段を待つ。取り消しは RunCancelled、読めないノードは cloudUnreadable。 */
  async #readStep<T>(p: Promise<T>): Promise<T> {
    try {
      return await this.#await(p);
    } catch (e) {
      if (e instanceof RunCancelled || e instanceof RunStop) throw e;
      const outcome = failureOf(e, this.#signal);
      if (outcome.reason === 'aborted') throw new RunCancelled();
      throw stopOf('cloudUnreadable');
    }
  }

  /** 結果の失敗を止める理由へ(aborted は取り消し)。 */
  #resultStop(error: ResultError): RunStop | RunCancelled {
    if (error.kind === 'aborted') return new RunCancelled();
    const reason = error.reason !== undefined && error.kind === 'inference' ? (error.reason as AiReason) : null;
    return new RunStop({ reason, kind: error.kind, lowerTier: null });
  }
}
