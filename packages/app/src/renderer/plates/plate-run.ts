// 1 回のプレートの読み取りの実行の段取り(詳細設計 §16.12、機能設計 §15.2・§15.12)。Angular を知らない。
// 準備(plates:prepare)→ 対象の並び → パノラマごとに探す(先読み 1 枚)と点の読み込み(円錐の判定 → need → 読み込み → node)→ platePano → plates:crop → plateCrops
// → cluster → まとめごとに plates:read(§16.7.2 の写りの順)→ decide → plates:commit。保存の失敗は結果をメモリに残し、retrySave で同じ commit をやり直す。
// 取り消しと止める失敗は、世代を進めた扱いで古い応答を捨て、AbortController を切り(点の読み込みは cloud:cancel)、推論は plates:cancel、
// プレートの worker は応答を待っていれば 2 秒の猶予で terminate、plates:discard を送る。保存を送った後は取り消せない。
// ここまでで終えるは探すの段階の間だけ受け、今のパノラマの切り出しの済みを待ってから先読みを plates:cancel し、まとめへ進む(終え方 early)。
import type { AffineMatrix12 } from '../../shared/bridge-api.ts';
import {
  PLATE_LIMITS,
  type ClusterResult,
  type CropInfo,
  type PlateBridge,
  type PlateCommitRequest,
  type PlateCommitted,
  type PlateConditions,
  type PlateDetected,
  type PlateShape,
  type Reading,
  type ReaderStatus,
  type RunEnding,
  type Vec3Tuple,
} from '../../shared/plate-api.ts';
import { nextReadIndex } from '../../shared/plate-cluster.ts';
import type { PlateRunProbe } from '../../shared/test-probe.ts';
import type { ErrorKind, Result, ResultError } from '../../shared/result.ts';
import { withoutOverlapLosers } from '../volume/overlap-drop.ts';
import type { OverlapJudge } from '../view/cloud-overlap.ts';
import { FullResReader, failureOf, type FullResDeps, type FullResSource, type PlannedNode } from '../volume/full-res-reader.ts';
import { HELD_BYTES_PER_POINT } from '../ai/label-core.ts';
import { orderPanoramas } from '../ai/pano-order.ts';
import { coneFilter, viewCone } from './plate-nodes.ts';
import { DEFAULT_PLATE_LIMITS, type PlateDecideCluster, type PlateGroupRules, type PlateLimits, type PlateNodeRef, type PlateRequest, type PlateResponse, type PlateShapes } from './plate-protocol.ts';

/** r の縮めの倍率と下限(m。§15.7.1 と同じ縮め。下限は読む距離の範囲の下限)。 */
export const PLATE_RADIUS_SHRINK = 0.8;
export const PLATE_RADIUS_MIN_M = 3;
/** 取り消しのときプレートの worker の応答を待つ猶予(ms)。 */
export const PLATE_WORKER_GRACE_MS = 2000;

export type PlateRunBridge = Pick<PlateBridge, 'platesPrepare' | 'platesDetectPano' | 'platesCrop' | 'platesRead' | 'platesCancel' | 'platesDiscard' | 'platesCommit'>;
export type PlateWorkerPort = Pick<Worker, 'postMessage' | 'addEventListener' | 'terminate'>;
/** 点の読み取りの口(受け手と進捗は PlateRun が置く)。 */
export type PlateRunReaderDeps = Omit<FullResDeps, 'sink' | 'progress'>;

export interface PlateRunDeps {
  readonly bridge: PlateRunBridge;
  readonly reader: PlateRunReaderDeps;
  /** 実行ごとに 1 本作り、終われば terminate する。 */
  createWorker(): PlateWorkerPort;
  /** 推論の要求 ID(正の整数で重ならない)。 */
  nextRequestId(): number;
  /** 試験で差し替える(既定は setTimeout)。戻りの関数で止める。 */
  setTimer?(fn: () => void, ms: number): () => void;
  /** 重なりの整理が入のとき、位置の推定に渡す点から負けの点を除く判定(詳細設計 §72.10.5)。無ければ除かない。 */
  overlapJudge?(): OverlapJudge | null;
  /** worker の上限(試験で差し替える)。 */
  readonly limits?: PlateLimits;
  /** 状態と進捗が変わった。 */
  changed?(): void;
}

/** 対象のパノラマ(ai:panoramas の 1 行)。 */
export interface PlateRunTarget {
  readonly imageId: number;
  readonly datasetId: number;
  readonly position: Vec3Tuple;
}

export interface PlateRunInput {
  readonly handle: number;
  /** プレートの worker への通知の世代(サービスが実行ごとに進める)。 */
  readonly generation: number;
  /** 選んだグループ(選んだ順。1〜8 個)。 */
  readonly groupIds: readonly string[];
  readonly conditions: PlateConditions;
  readonly targets: readonly PlateRunTarget[];
  /** 表示していて準備の済んだデータセット(SiteService.volumeSources)。 */
  readonly sources: readonly FullResSource[];
}

export type PlateRunState = 'preparing' | 'running' | 'committing' | 'saved' | 'saveFailed' | 'failed' | 'cancelling' | 'cancelled';

/** 進捗の段階(§16.12.2)。 */
export type PlateRunStage = PlateRunProbe['progress']['stage'];

export type PlateRunProgress = PlateRunProbe['progress'];

/** 実行の数(結果の行と commit の counts)。 */
export interface PlateRunCounts {
  /** 探し終えたパノラマの数(飛ばしたものを除く)。 */
  readonly searched: number;
  readonly skipped: Readonly<Record<string, number>>;
  readonly placeMismatch: number;
  readonly readFailed: number;
}

/** 止める失敗の理由。AI・プレートの理由のコードか、それを持たない失敗の種別。 */
export interface PlateRunFailure {
  readonly reason: string | null;
  readonly kind: ErrorKind;
}

export type PlateRunOutcome =
  | { readonly kind: 'saved'; readonly committed: PlateCommitted; readonly ending: RunEnding; readonly counts: PlateRunCounts }
  | { readonly kind: 'saveFailed'; readonly error: ResultError; readonly ending: RunEnding; readonly counts: PlateRunCounts }
  | { readonly kind: 'failed'; readonly failure: PlateRunFailure; readonly counts: PlateRunCounts }
  | { readonly kind: 'cancelled' };

/** 実行を止める(内側で投げて run の外側で片付ける)。 */
class RunStop {
  readonly failure: PlateRunFailure;
  constructor(failure: PlateRunFailure) {
    this.failure = failure;
  }
}

/** 取り消した(内側で投げる)。 */
class RunCancelled {}

const ABORTED = Symbol('aborted');

const stopOf = (reason: string | null, kind: ErrorKind = 'inference'): RunStop => new RunStop({ reason, kind });

const defaultTimer = (fn: () => void, ms: number): (() => void) => {
  const t = setTimeout(fn, ms);
  return () => clearTimeout(t);
};

/** 計算の原点 O(最初のパノラマの位置を 1 m に丸めた点)。 */
const roundOrigin = (p: Vec3Tuple): Vec3Tuple => [Math.round(p[0]), Math.round(p[1]), Math.round(p[2])];

/** 次の r(0.8 倍。下限を下回れば下限。1e-6 m に丸める)。下限で収まらなければ null。 */
export function shrinkPlateRadius(r: number): number | null {
  if (r <= PLATE_RADIUS_MIN_M) return null;
  return Math.max(PLATE_RADIUS_MIN_M, Math.round(r * PLATE_RADIUS_SHRINK * 1e6) / 1e6);
}

/** 読み手の状態から読みの失敗の理由(両方の読み手が失敗した読みに数える。§16.12.3)。 */
export const READ_FAILURE_REASON: Readonly<Record<Exclude<ReaderStatus, 'ok'>, 'readFormat' | 'readTimeout' | 'readModel'>> = {
  badFormat: 'readFormat',
  timeout: 'readTimeout',
  modelFailed: 'readModel',
};

/** 両方の読み手が失敗した読みか。 */
export const bothReadersFailed = (r: Pick<Reading, 'vlm' | 'ocr'>): boolean => r.vlm.status !== 'ok' && r.ocr.status !== 'ok';

/** 両方の読み手が失敗した読みの理由(vlm の状態で数える)。 */
export const readFailureOf = (r: Pick<Reading, 'vlm' | 'ocr'>): 'readFormat' | 'readTimeout' | 'readModel' => READ_FAILURE_REASON[r.vlm.status === 'ok' ? 'modelFailed' : r.vlm.status];

/** plates:crop の形の検証に通るか(通らない形は切り出さず、まとめに入れない)。 */
export function croppableShape(shape: PlateShape): boolean {
  const inSize = (v: number): boolean => Number.isFinite(v) && v >= PLATE_LIMITS.sizeMin && v <= PLATE_LIMITS.sizeMax;
  if (shape.kind === 'plane') return inSize(shape.w) && inSize(shape.h);
  const arc = shape.radius * (shape.phiRange[1] - shape.phiRange[0]);
  return shape.radius >= PLATE_LIMITS.radiusMin && shape.radius <= PLATE_LIMITS.radiusMax && inSize(shape.tRange[1] - shape.tRange[0]) && inSize(arc);
}

export class PlateRun {
  readonly #deps: PlateRunDeps;
  readonly #input: PlateRunInput;
  readonly #abort = new AbortController();
  /** 実行の初めに 1 回取った重なりの判定(実行の間は同じ表を使う。詳細設計 §72.10.5)。 */
  #judge: OverlapJudge | null = null;
  readonly #setTimer: (fn: () => void, ms: number) => () => void;
  readonly #limits: PlateLimits;
  #state: PlateRunState = 'preparing';
  #stage: PlateRunStage = 'prepare';
  #runId: string | null = null;
  /** plates:prepare の戻りを待っている間の Promise(取り消しの後に返った実行を捨てるため)。 */
  #preparing: Promise<Result<{ runId: string }>> | null = null;
  #panosDone = 0;
  #searched = 0;
  #clustersRead = 0;
  #clustersTotal = 0;
  readonly #skipped: Record<string, number> = {};
  #placeMismatch = 0;
  #readFailed = 0;
  #sightings = 0;
  #peak = 0;
  #early = false;
  #ending: RunEnding = 'done';
  #worker: PlateWorkerPort | null = null;
  /** 応答を待っている worker の要求(無ければ null)。 */
  #waiter: { readonly match: (m: PlateResponse) => boolean; readonly resolve: (m: PlateResponse) => void; readonly reject: (e: unknown) => void } | null = null;
  /** 待ち手の無い間に worker が返した失敗。 */
  #workerFailure: RunStop | null = null;
  /** 未完了の推論の要求 ID(先読みの探すと読み)。 */
  readonly #inflight = new Set<number>();
  /** 先読みの探すの要求 ID(ここまでで終えるで取り消す)。 */
  #prefetchId: number | null = null;
  #cleaned = false;
  #cancelDone: Promise<void> | null = null;
  /** 保存し直す中身(保存の失敗の後だけ)。 */
  #pending: PlateCommitRequest | null = null;

  constructor(deps: PlateRunDeps, input: PlateRunInput) {
    this.#deps = deps;
    this.#input = input;
    this.#setTimer = deps.setTimer ?? defaultTimer;
    this.#limits = deps.limits ?? DEFAULT_PLATE_LIMITS;
  }

  get state(): PlateRunState {
    return this.#state;
  }

  /** plates:prepare の実行の ID(準備の前は null)。 */
  get runId(): string | null {
    return this.#runId;
  }

  /** 実行に使っているグループ(グループの編集を読みだけにする)。 */
  get groupIds(): readonly string[] {
    return this.#input.groupIds;
  }

  get progress(): PlateRunProgress {
    return {
      stage: this.#stage,
      panosDone: this.#panosDone,
      panosTotal: this.#input.targets.length,
      clustersRead: this.#clustersRead,
      clustersTotal: this.#clustersTotal,
      skipped: { ...this.#skipped },
      placeMismatch: this.#placeMismatch,
      readFailed: this.#readFailed,
    };
  }

  /** ここまでで終えるを受けられるか(探すの段階の間だけ)。 */
  get canFinishEarly(): boolean {
    return this.#state === 'running' && this.#stage === 'detect' && !this.#early;
  }

  /** 試験の読み取りの口 plateRun() の値(§16.13)。 */
  snapshot(): PlateRunProbe {
    return { progress: this.progress, sightings: this.#sightings, clusters: this.#clustersTotal, heldBytesMax: this.#peak };
  }

  #counts(): PlateRunCounts {
    return { searched: this.#searched, skipped: { ...this.#skipped }, placeMismatch: this.#placeMismatch, readFailed: this.#readFailed };
  }

  #set(state: PlateRunState, stage?: PlateRunStage): void {
    this.#state = state;
    if (stage !== undefined) this.#stage = stage;
    this.#deps.changed?.();
  }

  #stageTo(stage: PlateRunStage): void {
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
  async run(): Promise<PlateRunOutcome> {
    try {
      return await this.#run();
    } catch (e) {
      if (e instanceof RunCancelled || this.#signal.aborted) {
        if (this.#cancelDone === null) {
          this.#set('cancelling');
          this.#cancelDone = this.#stopAll(true);
        }
        await this.#cancelDone;
        this.#set('cancelled');
        return { kind: 'cancelled' };
      }
      const failure = e instanceof RunStop ? e.failure : { reason: null, kind: 'invalid' as ErrorKind };
      this.#stopAll(false);
      this.#set('failed');
      return { kind: 'failed', failure, counts: this.#counts() };
    }
  }

  async #run(): Promise<PlateRunOutcome> {
    this.#judge = this.#deps.overlapJudge?.() ?? null;
    const input = this.#input;
    const bridge = this.#deps.bridge;
    this.#set('preparing', 'prepare');
    const preparing = bridge.platesPrepare({ handle: input.handle, groupIds: input.groupIds, count: input.targets.length, conditions: input.conditions });
    this.#preparing = preparing;
    const prepared = await this.#await(preparing);
    this.#preparing = null;
    if (!prepared.ok) throw this.#resultStop(prepared.error);
    this.#runId = prepared.value.runId;
    const rules: PlateGroupRules[] = input.groupIds
      .map((id) => prepared.value.snapshots.find((s) => s.groupId === id))
      .filter((s) => s !== undefined)
      .map((s) => ({ groupId: s.groupId, rev: s.rev, direction: s.def.direction, place: s.def.place }));
    // 対象は main の一覧(準備できたデータセットの非表示でないもの)にあるものだけ。位置は main の一覧の値を使う。
    const listed = new Map(prepared.value.panoramas.filter((p) => !p.hidden).map((p) => [p.imageId, p]));
    const targets = input.targets.filter((t) => listed.has(t.imageId)).map((t) => ({ ...t, position: listed.get(t.imageId)!.position }));
    if (targets.length === 0 || input.sources.length === 0) throw stopOf('cloudUnreadable');

    const order = orderPanoramas(targets).map((i) => targets[i]!);
    this.#startWorker();
    const matrices: Record<string, AffineMatrix12> = {};
    for (const s of input.sources) matrices[String(s.id)] = s.matrix;
    this.#post({
      type: 'begin',
      generation: input.generation,
      runId: this.#runId,
      origin: roundOrigin(order[0]!.position),
      matrices,
      limits: this.#limits,
      panos: targets.map((t) => ({ imageId: t.imageId, position: t.position })),
    });

    // 2. 探す(先読み 1 枚)。
    this.#set('running', 'detect');
    const crops = new Map<number, CropInfo>();
    let next: { id: number; promise: Promise<Result<PlateDetected>> } | null = this.#detect(order[0]!);
    for (let i = 0; i < order.length && next !== null; i++) {
      const target = order[i]!;
      const current = next;
      const result: Result<PlateDetected> = await this.#await(current.promise);
      // 止める失敗なら次を出さない。
      if (!result.ok && result.error.kind !== 'skipped') throw this.#resultStop(result.error);
      // 先読みは 1 枚: i の応答の後に i + 1 を出してから i を行う(main は同時に 1 つしか受けない)。ここまでで終えるなら出さない。
      next = !this.#early && i + 1 < order.length ? this.#detect(order[i + 1]!) : null;
      this.#prefetchId = next?.id ?? null;
      if (!result.ok) {
        const reason = result.error.reason ?? 'responseShape';
        this.#skipped[reason] = (this.#skipped[reason] ?? 0) + 1;
      } else {
        await this.#pano(i, target, result.value, rules, crops);
        this.#searched++;
      }
      this.#panosDone++;
      this.#deps.changed?.();
      if (this.#early) {
        // 今のパノラマを済ませた。先読みを取り消してまとめへ進む。
        if (next !== null) this.#cancelRequests([next.id]);
        next = null;
        this.#ending = 'early';
      }
    }
    this.#prefetchId = null;

    // 3. まとめる。
    this.#stageTo('cluster');
    const clustered = await this.#request({ type: 'cluster', generation: input.generation, maxDistance: input.conditions.mergeDistanceCm / 100 }, (m) => m.type === 'clusters');
    const groups = clustered.type === 'clusters' ? clustered.clusters : [];
    this.#clustersTotal = groups.length;

    // 4. 読む(まとめを 1 つずつ、§16.7.2 の写りの順に)。
    this.#stageTo('read');
    const decide: PlateDecideCluster[] = [];
    for (const ids of groups) {
      const members = ids.map((id) => crops.get(id)).filter((c): c is CropInfo => c !== undefined);
      const results: (Reading | 'failed')[] = [];
      const readings: Reading[] = [];
      for (;;) {
        const index = nextReadIndex(members, results, input.conditions.readCount);
        if (index === null) break;
        const reading = await this.#read(members[index]!.cropId);
        readings.push(reading);
        if (bothReadersFailed(reading)) {
          const reason = readFailureOf(reading);
          this.#skipped[reason] = (this.#skipped[reason] ?? 0) + 1;
          results.push('failed');
        } else results.push(reading);
      }
      decide.push({ sightingIds: [...ids], readings });
      this.#clustersRead++;
      this.#deps.changed?.();
    }

    // 5. 決める。
    this.#stageTo('decide');
    const decided = await this.#request({ type: 'decide', generation: input.generation, clusters: decide }, (m) => m.type === 'decided');
    const results: readonly ClusterResult[] = decided.type === 'decided' ? decided.results : [];
    this.#readFailed = decided.type === 'decided' ? decided.readFailed : 0;

    // 6. 保存。ここから先は取り消しを受けない。まとめが 0 でも送り、実行の記録を残す。
    this.#stopWorkerOnly();
    this.#pending = { runId: this.#runId, ending: this.#ending, clusters: results, counts: this.#counts() };
    return this.#commit();
  }

  async #commit(): Promise<PlateRunOutcome> {
    const pending = this.#pending!;
    this.#set('committing', 'commit');
    const saved = await this.#deps.bridge.platesCommit(pending);
    if (!saved.ok) {
      this.#set('saveFailed');
      return { kind: 'saveFailed', error: saved.error, ending: pending.ending, counts: this.#counts() };
    }
    this.#pending = null;
    this.#set('saved');
    return { kind: 'saved', committed: saved.value, ending: pending.ending, counts: this.#counts() };
  }

  /** 保存の失敗の後に、同じ実行の ID とまとめの列で保存し直す。保存の失敗でなければ null。 */
  retrySave(): Promise<PlateRunOutcome> | null {
    if (this.#state !== 'saveFailed' || this.#pending === null) return null;
    return this.#commit();
  }

  /** 保存の失敗の結果を捨てる(plates:discard を送る)。保存の失敗でなければ null。 */
  discard(): Promise<void> | null {
    if (this.#state !== 'saveFailed' || this.#runId === null) return null;
    this.#pending = null;
    this.#set('cancelled');
    return this.#deps.bridge.platesDiscard(this.#runId).then(() => undefined, () => undefined);
  }

  /** ここまでで終える(探すの段階の間だけ受ける)。受けたら真。 */
  finishEarly(): boolean {
    if (!this.canFinishEarly) return false;
    this.#early = true;
    this.#deps.changed?.();
    return true;
  }

  /**
   * 取り消す。受けたら、plates:cancel・plates:discard の戻りと worker の終わりがそろったときに解決する Promise を返す。
   * 保存を送った後・終わった後は受けず null。
   */
  cancel(): Promise<void> | null {
    if (this.#state !== 'preparing' && this.#state !== 'running') return this.#state === 'cancelling' ? this.#cancelDone : null;
    this.#set('cancelling');
    this.#cancelDone = this.#stopAll(true);
    return this.#cancelDone;
  }

  /** 片付け(1 回だけ): 要求を切り、推論を plates:cancel、worker を終わらせ、plates:discard を送る。grace なら worker の応答を 2 秒待つ。 */
  #stopAll(grace: boolean): Promise<void> {
    if (this.#cleaned) return Promise.resolve();
    this.#cleaned = true;
    this.#abort.abort();
    const ids = [...this.#inflight];
    this.#inflight.clear();
    const cancels = ids.length === 0 ? Promise.resolve() : this.#deps.bridge.platesCancel(ids.slice(0, PLATE_LIMITS.cancelMax)).then(() => undefined, () => undefined);
    const worker = this.#stopWorker(grace);
    const bridge = this.#deps.bridge;
    let discard: Promise<void>;
    if (this.#runId !== null) discard = bridge.platesDiscard(this.#runId).then(() => undefined, () => undefined);
    else if (this.#preparing !== null) {
      // 準備の戻りを待たずに取り消した: 後から返った実行も捨てて錠を返させる。
      discard = this.#preparing.then(
        (r) => (r.ok ? bridge.platesDiscard(r.value.runId).then(() => undefined, () => undefined) : undefined),
        () => undefined,
      );
    } else discard = Promise.resolve();
    return Promise.all([cancels, worker, discard]).then(() => undefined);
  }

  /** 保存の前に worker だけを終わらせる(推論の要求は残っていない)。 */
  #stopWorkerOnly(): void {
    const worker = this.#worker;
    if (worker !== null) this.#terminate(worker);
  }

  #cancelRequests(ids: readonly number[]): void {
    for (const id of ids) this.#inflight.delete(id);
    void this.#deps.bridge.platesCancel(ids).then(() => undefined, () => undefined);
  }

  #startWorker(): PlateWorkerPort {
    const worker = this.#deps.createWorker();
    worker.addEventListener('message', (event) => {
      if (this.#worker === worker) this.#onMessage((event as MessageEvent<PlateResponse>).data);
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
    if (!grace || this.#waiter === null) {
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
      const stopTimer = this.#setTimer(finish, PLATE_WORKER_GRACE_MS);
      worker.addEventListener('message', finish);
      worker.addEventListener('error', finish);
    });
  }

  #terminate(worker: PlateWorkerPort): void {
    if (this.#worker === worker) this.#worker = null;
    worker.terminate();
    const waiter = this.#waiter;
    this.#waiter = null;
    waiter?.reject(new RunCancelled());
  }

  #post(message: PlateRequest, transfer: Transferable[] = []): void {
    this.#worker?.postMessage(message, transfer);
  }

  #onMessage(m: PlateResponse): void {
    // 古い世代の応答は捨てる。
    if (m.generation !== this.#input.generation) return;
    if (m.type === 'failure') {
      this.#fail(stopOf(m.reason));
      return;
    }
    if (m.type === 'plateShapes') this.#peak = Math.max(this.#peak, m.heldBytes);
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
  #request(message: PlateRequest, match: (m: PlateResponse) => boolean, transfer: Transferable[] = []): Promise<PlateResponse> {
    if (this.#signal.aborted) return Promise.reject(new RunCancelled());
    if (this.#workerFailure !== null) return Promise.reject(this.#workerFailure);
    const p = new Promise<PlateResponse>((resolve, reject) => {
      this.#waiter = { match, resolve, reject };
    });
    this.#post(message, transfer);
    return this.#await(p);
  }

  #detect(target: PlateRunTarget): { id: number; promise: Promise<Result<PlateDetected>> } {
    const requestId = this.#deps.nextRequestId();
    this.#inflight.add(requestId);
    const promise = this.#deps.bridge.platesDetectPano({ runId: this.#runId!, imageId: target.imageId, requestId }).finally(() => this.#inflight.delete(requestId));
    // 取り消した先読みの応答は待たない(未処理の拒否にしない)。
    promise.catch(() => undefined);
    return { id: requestId, promise };
  }

  async #read(cropId: string): Promise<Reading> {
    const requestId = this.#deps.nextRequestId();
    this.#inflight.add(requestId);
    const result = await this.#await(this.#deps.bridge.platesRead({ runId: this.#runId!, cropId, requestId }).finally(() => this.#inflight.delete(requestId)));
    if (!result.ok) throw this.#resultStop(result.error);
    return result.value;
  }

  /** 1 枚のパノラマ: 写りの点を読み、形と場所を決め、属させた写りを切り出す。写りが 0 なら点を読まない。 */
  async #pano(order: number, target: PlateRunTarget, detected: PlateDetected, rules: readonly PlateGroupRules[], crops: Map<number, CropInfo>): Promise<void> {
    const input = this.#input;
    const generation = input.generation;
    const sightings = detected.sightings;
    this.#sightings += sightings.length;
    this.#deps.changed?.();
    if (sightings.length === 0) return;
    const { position, quaternion } = detected.pose;
    let radius = input.conditions.radius;
    let reader: FullResReader;
    let planned: PlannedNode[];
    let estimate: number;
    for (;;) {
      const r = radius;
      reader = this.#reader(coneFilter(sightings.map((s) => viewCone(s.angularBox, position, quaternion, r))));
      planned = await this.#readStep(reader.plan());
      estimate = planned.reduce((sum, n) => sum + n.plan.points * n.fraction, 0);
      if (estimate * HELD_BYTES_PER_POINT <= this.#limits.heldBytes) break;
      const smaller = shrinkPlateRadius(radius);
      if (smaller === null) throw stopOf('memory');
      radius = smaller;
    }
    const sources = input.sources;
    const refs: PlateNodeRef[] = planned.map((n) => ({ dataset: sources[n.source]!.id, name: n.name }));
    const missing = await this.#request({ type: 'need', generation, order, nodes: refs }, (m) => m.type === 'missing' && m.order === order);
    const wanted = new Set((missing.type === 'missing' ? missing.nodes : []).map((r) => `${r.dataset}/${r.name}`));
    const toRead = planned.filter((n) => wanted.has(`${sources[n.source]!.id}/${n.name}`));
    await this.#readStep(reader.read(toRead, estimate));
    const shapes = (await this.#request(
      {
        type: 'platePano',
        generation,
        order,
        imageId: target.imageId,
        position,
        quaternion,
        radius,
        sightings: sightings.map((s) => ({ sightingId: s.sightingId, extentRle: s.extentRle, angularBox: s.angularBox, candidates: s.candidates })),
        groups: rules,
      },
      (m) => m.type === 'plateShapes' && m.order === order,
    )) as PlateShapes;
    const plates: { sightingId: number; shape: PlateShape }[] = [];
    for (const s of shapes.shapes) {
      if (s.groupId === null) {
        if (s.reason === 'placeMismatch') this.#placeMismatch++;
        continue;
      }
      if (croppableShape(s.shape)) plates.push({ sightingId: s.sightingId, shape: s.shape });
    }
    this.#deps.changed?.();
    // 属させた写りだけを 64 個ずつ切り出す。
    for (let k = 0; k < plates.length; k += PLATE_LIMITS.cropsPerCall) {
      const chunk = plates.slice(k, k + PLATE_LIMITS.cropsPerCall);
      const cropped = await this.#await(this.#deps.bridge.platesCrop({ runId: this.#runId!, imageId: target.imageId, plates: chunk }));
      if (!cropped.ok) throw this.#resultStop(cropped.error);
      for (const c of cropped.value) crops.set(c.sightingId, c);
      this.#post({ type: 'plateCrops', generation, crops: cropped.value });
    }
  }

  #reader(filter: ReturnType<typeof coneFilter>): FullResReader {
    const generation = this.#input.generation;
    const sources = this.#input.sources;
    return new FullResReader(
      sources,
      filter,
      {
        ...this.#deps.reader,
        sink: (read) => {
          if (this.#signal.aborted || this.#worker === null) return Promise.resolve(false);
          // 重なりの整理が入のとき、負けの点は描かれないので位置の推定にも渡さない(元の番号は保つ)。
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
    return new RunStop({ reason: error.reason ?? null, kind: error.kind });
  }
}
