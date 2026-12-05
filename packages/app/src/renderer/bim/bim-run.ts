// 1 回の部材の当てはめの段取り BimRun(詳細設計 §18.5.2、機能設計 §17.4・§17.11)。Angular を知らない。
// 見積もり(FullResReader.plan と boxFraction)→ bim:prepare → ラベルの準備(labels:load と decodeLabelPoints)→ worker の begin →
// ノードごとに node と bim:points(送り途中の塊は 2 つまで)→ finish → 残りの塊 → bim:fit → bim:commit の順に進める。
// 取り消しは世代を進め、AbortController を切り(点の読み込みは cloud:cancel)、worker を 2 秒の猶予で terminate し、bim:cancel を送る。
// 保存(bim:commit)を始めた後は取り消さない。保存の失敗は「保存し直す」(bim:commit)と「捨てる」(bim:discard)を待つ。
// 実行の種類 objects・join・split(オブジェクト化。詳細設計 §20.5.2)は、準備の引数と最後の口(bim:objectify)を分け、bim:prepare の返すラベルの
// 番号の表の順に labels:load してラベルの番号を詰め、元の色を復号して形 2 で送る。join・split の範囲は objectReadBox(対象)の箱。
import type { AiBridge } from '../../shared/ai-api.ts';
import type { BimBridge, BimCommitted, BimPrepareRequest, BimProgress, BimProgressStage, BimRange, BimSplitPlane, BimStats } from '../../shared/bim-api.ts';
import { boxFraction } from '../../shared/bim-geometry.ts';
import type { AffineMatrix12 } from '../../shared/bridge-api.ts';
import { decodeLabelPoints, type LabelZip } from '../../shared/label-codec.ts';
import type { Vec3 } from '../../shared/node-box.ts';
import type { ResultError } from '../../shared/result.ts';
import { withoutOverlapLosers } from '../volume/overlap-drop.ts';
import type { OverlapJudge } from '../view/cloud-overlap.ts';
import { FullResReader, ReadFailure, type FullResDeps, type FullResNode, type FullResOptions, type FullResSource, type NodeFilter, type PlannedNode } from '../volume/full-res-reader.ts';
import { objectProgress } from './bim-object-progress.ts';
import type { BimNodeLabel, BimWorkerReply, BimWorkerRequest } from './bim-protocol.ts';

/** 部材だけの読み込みの予算(§18.9)。 */
export const BIM_READ_BUDGET_BYTES = 256 * 1024 * 1024;
/** 送り途中の塊の上限。 */
export const BIM_POINTS_IN_FLIGHT = 2;
/** worker の取り消しの猶予(ms)。 */
export const BIM_WORKER_GRACE_MS = 2000;
/** 進みの重み(読み取り・分割・当てはめ。機能設計 §17.11)。 */
export const BIM_PROGRESS_WEIGHTS = { read: 0.3, segment: 0.4, fit: 0.3 } as const;

export type BimRunBridge = Pick<BimBridge, 'bimPrepare' | 'bimPoints' | 'bimFit' | 'bimObjectify' | 'bimCommit' | 'bimCancel' | 'bimDiscard'> & Pick<AiBridge, 'labelsLoad'>;
export type BimRunReaderDeps = Omit<FullResDeps, 'sink' | 'progress'>;
export type BimWorkerPort = Pick<Worker, 'postMessage' | 'addEventListener' | 'terminate'>;
export type BimReaderFactory = (sources: readonly FullResSource[], filter: NodeFilter, deps: FullResDeps, signal: AbortSignal, options: FullResOptions) => Pick<FullResReader, 'plan' | 'read'>;

export interface BimRunDeps {
  readonly bridge: BimRunBridge;
  readonly reader: BimRunReaderDeps;
  /** 重なりの整理が入のときの勝ち負けの判定(bundle だけ。無い・切なら null)。入のとき、負けの点は当てはめに渡さない(詳細設計 §72.10.5)。 */
  overlapJudge?(): OverlapJudge | null;
  readonly zip: LabelZip;
  /** 実行ごとに 1 本。終われば terminate。 */
  createWorker(): BimWorkerPort;
  /** bim:fit の要求 ID(小文字の UUID)。 */
  newRequestId(): string;
  setTimer?(fn: () => void, ms: number): () => void;
  changed?(): void;
  createReader?: BimReaderFactory;
}

/** 使うラベル(ラベルの一覧の上から順。上が優先)。 */
export interface BimRunLabel {
  readonly labelId: string;
  /** 種類の番号 1〜7。 */
  readonly kind: number;
}

/** 実行の種類(詳細設計 §20.4.1)。fit は部材の当てはめ、objects はオブジェクト化、join・split はつなぐ・分ける。 */
export type BimRunJob =
  | { readonly kind: 'fit' }
  | { readonly kind: 'objects' }
  /** ids はチェックした順。 */
  | { readonly kind: 'join'; readonly ids: readonly string[] }
  | { readonly kind: 'split'; readonly id: string; readonly plane: BimSplitPlane };

export interface BimRunInput {
  readonly handle: number;
  /** join・split は objectReadBox(対象)を crop の箱として渡す。 */
  readonly range: BimRange;
  /** fit だけ(他の種類は bim:prepare が返すラベルの表を使う)。 */
  readonly labels: readonly BimRunLabel[];
  /** 表示していて準備の済んだデータセット。 */
  readonly sources: readonly FullResSource[];
  /** 省けば fit。 */
  readonly job?: BimRunJob;
}

export type BimRunState = 'estimating' | 'preparing' | 'reading' | 'fitting' | 'saving' | 'saveFailed' | 'done' | 'failed' | 'cancelling' | 'cancelled';

export type BimRunOutcome =
  | { readonly kind: 'committed'; readonly committed: BimCommitted; readonly stats: BimStats }
  /** 部材が 0(記録を変えない)。 */
  | { readonly kind: 'empty'; readonly stats: BimStats }
  /** retry が真ならやり直せる(読み込みの失敗)。 */
  | { readonly kind: 'failed'; readonly error: ResultError; readonly retry: boolean }
  | { readonly kind: 'saveFailed'; readonly error: ResultError }
  | { readonly kind: 'cancelled' };

export type BimRunStage = 'read' | BimProgressStage;

export interface BimRunProgress {
  readonly stage: BimRunStage;
  /** 段の中の進み(0〜1)。 */
  readonly ratio: number;
  /** 全体の棒(0〜1。3 : 4 : 3)。 */
  readonly overall: number;
  readonly sentPoints: number;
  readonly estimate: number;
  /** 面張りの済んだ塊と塊の総数(mesh の段だけ)。 */
  readonly done?: number;
  readonly total?: number;
}

class RunCancelled {}
class RunFailed {
  readonly error: ResultError;
  readonly retry: boolean;
  constructor(error: ResultError, retry = false) {
    this.error = error;
    this.retry = retry;
  }
}

const defaultTimer = (fn: () => void, ms: number): (() => void) => {
  const t = setTimeout(fn, ms);
  return () => clearTimeout(t);
};
const defaultReader: BimReaderFactory = (sources, filter, deps, signal, options) => new FullResReader(sources, filter, deps, signal, options);

/** 見積もり: ノードの点数 × 交わりの割合の和。 */
export const estimateOf = (planned: readonly PlannedNode[]): number => Math.round(planned.reduce((s, n) => s + n.plan.points * n.fraction, 0));

/** 段と段の中の進みから全体の棒の値。 */
export function overallOf(stage: BimRunStage, ratio: number): number {
  const w = BIM_PROGRESS_WEIGHTS;
  const r = Math.min(1, Math.max(0, ratio));
  switch (stage) {
    case 'read':
      return w.read * r;
    case 'segment':
      return w.read + w.segment * r;
    case 'fit':
      return w.read + w.segment + (w.fit * r) / 2;
    case 'evidence':
      return w.read + w.segment + w.fit / 2 + (w.fit * r) / 2;
    case 'save':
    case 'export':
      return 1;
    case 'remove':
    case 'cluster':
    case 'mesh':
      return objectProgress(stage, r).overall;
  }
}

/** ラベルの点の指しを (データセット・ノード) → ラベルの一覧の順(上が優先)の番号の列にしたもの(当たらないラベルは空の列)。 */
export type BimLabelTable = ReadonlyMap<string, readonly Uint32Array[]>;
const nodeKey = (dataset: number, name: string): string => `${dataset}/${name}`;
const EMPTY = new Uint32Array(0);

export class BimRun {
  readonly #deps: BimRunDeps;
  readonly #input: BimRunInput;
  readonly #setTimer: (fn: () => void, ms: number) => () => void;
  readonly #createReader: BimReaderFactory;
  #abort = new AbortController();
  /** 実行の初めに 1 回取った重なりの判定(実行の間は同じ表を使う。詳細設計 §72.10.5)。 */
  #judge: OverlapJudge | null = null;
  #generation = 0;
  #state: BimRunState = 'estimating';
  #stage: BimRunStage = 'read';
  #ratio = 0;
  #estimate = 0;
  #sentPoints = 0;
  #runId: string | null = null;
  #worker: BimWorkerPort | null = null;
  #cancelled = false;
  #cancelDone: Promise<void> | null = null;
  #rejectCancel: ((e: unknown) => void) | null = null;
  #cancelSignal: Promise<never> = Promise.reject(new RunCancelled());
  #workerFailure: RunFailed | null = null;
  #labels: BimLabelTable = new Map();
  // worker の応答を待つもの。
  #acks: { resolve(): void; reject(e: unknown): void }[] = [];
  #doneWaiter: { resolve(v: { chunks: number }): void; reject(e: unknown): void } | null = null;
  #done: { chunks: number; points: number } | null = null;
  // 塊の送り。
  #chunks: { seq: number; count: number; bytes: Uint8Array }[] = [];
  #inFlight = 0;
  #sentChunks = 0;
  #pointsError: ResultError | null = null;
  #slotWaiters: (() => void)[] = [];
  #stats: BimStats | null = null;
  #meshDone: { done: number; total: number } | null = null;
  /** ラベルの番号の表の順のラベル(fit は入力のラベル、他は bim:prepare の表)。 */
  #runLabels: readonly BimRunLabel[] = [];

  constructor(deps: BimRunDeps, input: BimRunInput) {
    this.#deps = deps;
    this.#input = input;
    this.#setTimer = deps.setTimer ?? defaultTimer;
    this.#createReader = deps.createReader ?? defaultReader;
    this.#cancelSignal.catch(() => undefined);
  }

  state(): BimRunState {
    return this.#state;
  }

  runId(): string | null {
    return this.#runId;
  }

  /** 実行の種類。 */
  kind(): BimRunJob['kind'] {
    return this.#input.job?.kind ?? 'fit';
  }

  progress(): BimRunProgress {
    const fit = this.kind() === 'fit';
    const s = this.#stage;
    const objectStage = s === 'read' || s === 'remove' || s === 'cluster' || s === 'mesh';
    // オブジェクト化は読み取り・除去・分割・面張りを 3 : 1 : 1 : 5 で並べる(bim-object-progress.ts)。保存は 1。
    const overall = fit ? overallOf(s, this.#ratio) : objectStage ? objectProgress(s, this.#ratio, s === 'mesh' ? (this.#meshDone ?? undefined) : undefined).overall : 1;
    const mesh = this.#stage === 'mesh' && this.#meshDone !== null ? { done: this.#meshDone.done, total: this.#meshDone.total } : {};
    return { stage: this.#stage, ratio: this.#ratio, overall, sentPoints: this.#sentPoints, estimate: this.#estimate, ...mesh };
  }

  /** 試験の読み取りの口の値(main の test-hooks の bimRun() と組で使う)。 */
  probe(): { readonly state: BimRunState; readonly stage: BimRunStage; readonly sentPoints: number; readonly chunks: number; readonly estimate: number } {
    return { state: this.#state, stage: this.#stage, sentPoints: this.#sentPoints, chunks: this.#sentChunks, estimate: this.#estimate };
  }

  /** bim:progress の知らせ(runId の合うもの)。 */
  onProgress(p: BimProgress): void {
    if (this.#state !== 'fitting' || this.#runId === null || !('runId' in p) || p.runId !== this.#runId) return;
    this.#stage = p.stage;
    this.#ratio = p.ratio;
    this.#meshDone = p.stage === 'mesh' && p.done !== undefined && p.total !== undefined ? { done: p.done, total: p.total } : null;
    this.#deps.changed?.();
  }

  // ---- 実行 ----

  /** 見積もりから始める。読み込みの失敗の後にもう一度呼ぶとやり直す。 */
  async start(): Promise<BimRunOutcome> {
    this.#reset();
    this.#judge = this.#deps.overlapJudge?.() ?? null;
    const input = this.#input;
    try {
      // 1. 見積もり。
      const deps = this.#readerDeps();
      const filter: NodeFilter = (box) => {
        const f = boxFraction(box, input.range.box);
        return f > 0 ? f : null;
      };
      const fit = this.kind() === 'fit';
      const reader = this.#createReader(input.sources, filter, deps, this.#abort.signal, fit ? { budgetBytes: BIM_READ_BUDGET_BYTES } : { budgetBytes: BIM_READ_BUDGET_BYTES, colors: true });
      const planned = await this.#step(reader.plan());
      this.#estimate = estimateOf(planned);
      this.#deps.changed?.();
      // 2. 準備。
      this.#state = 'preparing';
      const prepared = await this.#step(this.#deps.bridge.bimPrepare(this.#prepareRequest()));
      if (!prepared.ok) throw this.#bridgeFailure(prepared.error);
      this.#runId = prepared.value.runId;
      const origin = prepared.value.origin;
      // 3. ラベルと worker。fit は入力のラベル(種類の番号)、他は準備の返すラベルの表の順(番号の小さいほうが先)。
      this.#runLabels = fit
        ? input.labels
        : [...(prepared.value.labels ?? [])].sort((a, b) => a.no - b.no).map((l) => ({ labelId: l.labelId, kind: l.no }));
      this.#labels = await this.#loadLabels();
      this.#state = 'reading';
      this.#startWorker(origin);
      // 4. 点の段階。
      await this.#step(reader.read(planned, this.#estimate));
      // 5. 残りの塊。
      const done = await this.#step(
        new Promise<{ chunks: number }>((resolve, reject) => {
          this.#doneWaiter = { resolve, reject };
          this.#post({ type: 'finish', generation: this.#generation });
          this.#checkDone();
        }),
      );
      void done;
      this.#terminateWorker();
      // 当てはめ(オブジェクト化・つなぐ・分けるは bim:objectify)。
      this.#state = 'fitting';
      this.#stageTo(fit ? 'segment' : 'remove', 0);
      const request = { runId: this.#runId, requestId: this.#deps.newRequestId() };
      const fitted = await this.#step(fit ? this.#deps.bridge.bimFit(request) : this.#deps.bridge.bimObjectify(request));
      if (!fitted.ok) throw this.#bridgeFailure(fitted.error);
      this.#stats = fitted.value.stats;
      if (fit && fitted.value.stats.members === 0) {
        // 部材が 0 は記録を変えない(結果を捨てて錠を返す)。
        await this.#deps.bridge.bimDiscard(this.#runId).then(() => undefined, () => undefined);
        this.#state = 'done';
        this.#deps.changed?.();
        return { kind: 'empty', stats: fitted.value.stats };
      }
      return await this.#commit();
    } catch (e) {
      return this.#finishWith(e);
    }
  }

  /** 保存し直す(保存の失敗の後だけ)。 */
  async retrySave(): Promise<BimRunOutcome> {
    if (this.#state !== 'saveFailed') return { kind: 'failed', error: { kind: 'aborted' }, retry: false };
    return this.#commit();
  }

  /** 保存に失敗した結果を捨てる。 */
  async discard(): Promise<void> {
    if (this.#state !== 'saveFailed' || this.#runId === null) return;
    this.#state = 'cancelled';
    await this.#deps.bridge.bimDiscard(this.#runId).then(() => undefined, () => undefined);
    this.#deps.changed?.();
  }

  /** 取り消す。保存を始めた後・終わった後は何もしない。bim:cancel の戻りと worker の終わりがそろったら解ける。 */
  cancel(): Promise<void> {
    if (this.#cancelDone !== null) return this.#cancelDone;
    if (this.#state === 'saving' || this.#state === 'saveFailed' || this.#state === 'done' || this.#state === 'failed' || this.#state === 'cancelled') return Promise.resolve();
    this.#cancelled = true;
    this.#generation++;
    this.#state = 'cancelling';
    this.#abort.abort();
    const waiting = this.#acks.length > 0 || (this.#doneWaiter !== null && this.#done === null);
    this.#rejectCancel?.(new RunCancelled());
    this.#rejectWaiters(new RunCancelled());
    const runId = this.#runId;
    const cancelled = runId === null ? Promise.resolve() : this.#deps.bridge.bimCancel(runId).then(() => undefined, () => undefined);
    const worker = this.#stopWorker(waiting);
    this.#deps.changed?.();
    this.#cancelDone = Promise.all([cancelled, worker]).then(() => {
      this.#state = 'cancelled';
      this.#deps.changed?.();
    });
    return this.#cancelDone;
  }

  /** 実行の種類ごとの bim:prepare の引数(§20.3.1)。 */
  #prepareRequest(): BimPrepareRequest {
    const input = this.#input;
    const job = input.job ?? { kind: 'fit' };
    const estimate = this.#estimate;
    switch (job.kind) {
      case 'fit':
        return { handle: input.handle, kind: 'fit', range: input.range, labels: input.labels.map((l) => ({ labelId: l.labelId, kind: l.kind })), estimate };
      case 'objects':
        return { handle: input.handle, kind: 'objects', range: input.range, estimate };
      case 'join':
        return { handle: input.handle, kind: 'join', ids: [...job.ids], box: input.range.box, estimate };
      case 'split':
        return { handle: input.handle, kind: 'split', id: job.id, plane: job.plane, box: input.range.box, estimate };
    }
  }

  #reset(): void {
    this.#abort = new AbortController();
    this.#generation++;
    this.#state = 'estimating';
    this.#stage = 'read';
    this.#ratio = 0;
    this.#estimate = 0;
    this.#sentPoints = 0;
    this.#runId = null;
    this.#cancelled = false;
    this.#cancelDone = null;
    this.#workerFailure = null;
    this.#acks = [];
    this.#doneWaiter = null;
    this.#done = null;
    this.#chunks = [];
    this.#inFlight = 0;
    this.#sentChunks = 0;
    this.#pointsError = null;
    this.#slotWaiters = [];
    this.#stats = null;
    this.#meshDone = null;
    this.#runLabels = [];
    this.#cancelSignal = new Promise<never>((_, reject) => (this.#rejectCancel = reject));
    this.#cancelSignal.catch(() => undefined);
  }

  async #commit(): Promise<BimRunOutcome> {
    const runId = this.#runId!;
    this.#state = 'saving';
    this.#stageTo('save', 1);
    const r = await this.#deps.bridge.bimCommit(runId);
    if (!r.ok) {
      this.#state = 'saveFailed';
      this.#deps.changed?.();
      return { kind: 'saveFailed', error: r.error };
    }
    this.#state = 'done';
    this.#deps.changed?.();
    return { kind: 'committed', committed: r.value, stats: this.#stats ?? ({ members: 0 } as BimStats) };
  }

  async #finishWith(e: unknown): Promise<BimRunOutcome> {
    if (this.#cancelled || e instanceof RunCancelled) {
      if (this.#cancelDone === null) void this.cancel();
      await this.#cancelDone;
      return { kind: 'cancelled' };
    }
    const failed = e instanceof RunFailed ? e : e instanceof ReadFailure ? this.#readFailure(e) : new RunFailed({ kind: 'invalid' });
    this.#state = 'failed';
    this.#abort.abort();
    this.#rejectWaiters(failed);
    // 止める失敗は bim:cancel を送ってから返す(main の実行と作業の置き場を捨てて錠を返す)。
    if (this.#runId !== null) await this.#deps.bridge.bimCancel(this.#runId).then(() => undefined, () => undefined);
    this.#terminateWorker();
    this.#deps.changed?.();
    return { kind: 'failed', error: failed.error, retry: failed.retry };
  }

  #readFailure(e: ReadFailure): RunFailed {
    const o = e.outcome;
    if (o.reason === 'read') return new RunFailed({ kind: 'bim', reason: 'cloudUnreadable', cause: o.error.kind }, true);
    return new RunFailed({ kind: 'invalid' }, true);
  }

  #bridgeFailure(error: ResultError): RunCancelled | RunFailed {
    return this.#cancelled ? new RunCancelled() : new RunFailed(error);
  }

  #check(): void {
    if (this.#cancelled) throw new RunCancelled();
    if (this.#workerFailure !== null) throw this.#workerFailure;
    if (this.#pointsError !== null) throw new RunFailed(this.#pointsError);
  }

  async #step<T>(p: Promise<T>): Promise<T> {
    const v = await Promise.race([p, this.#cancelSignal]);
    this.#check();
    return v;
  }

  #stageTo(stage: BimRunStage, ratio: number): void {
    this.#stage = stage;
    this.#ratio = ratio;
    this.#deps.changed?.();
  }

  // ---- ラベル(§18.5.2 の 3) ----

  async #loadLabels(): Promise<BimLabelTable> {
    const table = new Map<string, Uint32Array[]>();
    const n = this.#runLabels.length;
    for (let i = 0; i < n; i++) {
      const label = this.#runLabels[i]!;
      const loaded = await this.#step(this.#deps.bridge.labelsLoad(this.#input.handle, label.labelId));
      if (!loaded.ok) throw this.#bridgeFailure(loaded.error);
      const decoded = await this.#step(decodeLabelPoints(loaded.value, this.#deps.zip, null));
      if (!decoded.ok) throw new RunFailed({ kind: 'invalid' });
      for (const d of decoded.points) {
        for (const node of d.nodes) {
          const key = nodeKey(d.dataset, node.name);
          let row = table.get(key);
          if (row === undefined) {
            row = Array.from({ length: n }, () => EMPTY);
            table.set(key, row);
          }
          row[i] = node.indices;
        }
      }
    }
    return table;
  }

  /** ノードのラベルの番号の列(ラベルの一覧の順。当たらないラベルは空)。 */
  labelsOf(dataset: number, name: string): readonly Uint32Array[] {
    return this.#labels.get(nodeKey(dataset, name)) ?? this.#runLabels.map(() => EMPTY);
  }

  /** worker へ渡すノードのラベル(当たるものだけを、ラベルの一覧の順=優先の順に、種類の番号と番号の列の写しで)。 */
  nodeLabels(dataset: number, name: string): BimNodeLabel[] {
    const rows = this.labelsOf(dataset, name);
    const out: BimNodeLabel[] = [];
    rows.forEach((indices, i) => {
      if (indices.length > 0) out.push({ kind: this.#runLabels[i]!.kind, indices: indices.slice() });
    });
    return out;
  }

  // ---- worker ----

  #startWorker(origin: Vec3): void {
    const worker = this.#deps.createWorker();
    const generation = this.#generation;
    worker.addEventListener('message', (event) => {
      if (this.#worker === worker) this.#onMessage((event as MessageEvent<BimWorkerReply>).data);
    });
    worker.addEventListener('error', () => {
      if (this.#worker !== worker || this.#cancelled) return;
      // worker の例外は実行の失敗とする(§18.5.3)。
      this.#onWorkerFailure({ kind: 'invalid' });
      this.#terminateWorker();
    });
    this.#worker = worker;
    const matrices: Record<string, AffineMatrix12> = {};
    for (const s of this.#input.sources) matrices[String(s.id)] = s.matrix;
    const box = this.#input.range.box;
    this.#post({
      type: 'begin',
      generation,
      format: this.kind() === 'fit' ? 1 : 2,
      origin: [origin[0], origin[1], origin[2]],
      range: { center: [box.center[0] - origin[0], box.center[1] - origin[1], box.center[2] - origin[2]], size: [box.size[0], box.size[1], box.size[2]], yaw: box.yaw },
      matrices,
    });
  }

  #post(message: BimWorkerRequest, transfer: Transferable[] = []): void {
    this.#worker?.postMessage(message, transfer);
  }

  #onMessage(m: BimWorkerReply): void {
    if (this.#cancelled || this.#state === 'failed' || m.generation !== this.#generation) return;
    switch (m.type) {
      case 'ack':
        this.#acks.shift()?.resolve();
        return;
      case 'chunk':
        this.#chunks.push({ seq: m.seq, count: m.count, bytes: m.bytes });
        this.#pump();
        return;
      case 'done':
        this.#done = { chunks: m.chunks, points: m.points };
        this.#checkDone();
        return;
      case 'failure':
        this.#onWorkerFailure({ kind: 'invalid' });
        return;
    }
  }

  #onWorkerFailure(error: ResultError): void {
    if (this.#workerFailure !== null) return;
    this.#workerFailure = new RunFailed(error);
    this.#rejectWaiters(this.#workerFailure);
  }

  #rejectWaiters(e: unknown): void {
    for (const w of this.#acks.splice(0)) w.reject(e);
    const d = this.#doneWaiter;
    this.#doneWaiter = null;
    d?.reject(e);
    for (const s of this.#slotWaiters.splice(0)) s();
  }

  /** 応答を待っている間は、返るか 2 秒たつまで待ってから終わらせる。 */
  #stopWorker(grace: boolean): Promise<void> {
    const worker = this.#worker;
    if (worker === null) return Promise.resolve();
    if (!grace) {
      this.#terminateWorker();
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      let finished = false;
      const finish = (): void => {
        if (finished) return;
        finished = true;
        stopTimer();
        if (this.#worker === worker) this.#terminateWorker();
        else worker.terminate();
        resolve();
      };
      const stopTimer = this.#setTimer(finish, BIM_WORKER_GRACE_MS);
      worker.addEventListener('message', finish);
      worker.addEventListener('error', finish);
    });
  }

  #terminateWorker(): void {
    const w = this.#worker;
    this.#worker = null;
    w?.terminate();
  }

  // ---- 点の段階 ----

  #readerDeps(): FullResDeps {
    const base = this.#deps.reader;
    return {
      ...base,
      // 表示の配列を渡さず写しを使う(worker へ移すため)。
      retained: (dataset, name) => {
        const held = base.retained(dataset, name);
        return held === null ? null : { positions: held.positions.slice(), indices: held.indices === null ? null : held.indices.slice() };
      },
      sink: (node) => this.#sink(node),
      progress: () => undefined,
    };
  }

  async #sink(read: FullResNode): Promise<boolean> {
    if (this.#cancelled || this.#workerFailure !== null || this.#state === 'failed') return false;
    const source = this.#input.sources[read.dataset]!;
    const node = withoutOverlapLosers(read, source, this.#judge);
    const labels = this.nodeLabels(source.id, node.name);
    const ack = new Promise<void>((resolve, reject) => this.#acks.push({ resolve, reject }));
    const transfer: Transferable[] = [node.positions.buffer as ArrayBuffer];
    if (node.indices !== null) transfer.push(node.indices.buffer as ArrayBuffer);
    for (const l of labels) transfer.push(l.indices.buffer as ArrayBuffer);
    // 形 2 は元の色を添える(復号できなかったノードは黒)。
    let colors: Uint8Array | null = null;
    if (this.kind() !== 'fit') {
      colors = node.colors instanceof Uint8Array && node.colors.length === node.points * 3 ? node.colors : new Uint8Array(node.points * 3);
      transfer.push(colors.buffer as ArrayBuffer);
    }
    this.#post({ type: 'node', generation: this.#generation, dataset: source.id, nodeMin: node.nodeMin, points: node.points, positions: node.positions, indices: node.indices, labels, colors }, transfer);
    await this.#step(ack);
    // 送り途中の塊が 2 つあるうちは次のノードを受けない。
    while (this.#inFlight + this.#chunks.length >= BIM_POINTS_IN_FLIGHT && !this.#cancelled && this.#workerFailure === null && this.#pointsError === null) {
      await this.#step(new Promise<void>((resolve) => this.#slotWaiters.push(resolve)));
    }
    this.#check();
    return true;
  }

  #pump(): void {
    const runId = this.#runId;
    if (runId === null) return;
    while (this.#inFlight < BIM_POINTS_IN_FLIGHT && this.#chunks.length > 0 && !this.#cancelled && this.#pointsError === null) {
      const c = this.#chunks.shift()!;
      this.#inFlight++;
      this.#sentChunks++;
      void this.#deps.bridge.bimPoints({ runId, seq: c.seq, count: c.count, bytes: c.bytes }).then(
        (r) => this.#pointsAnswered(r.ok ? null : r.error, c.count),
        () => this.#pointsAnswered({ kind: 'aborted' }, c.count),
      );
    }
  }

  #pointsAnswered(error: ResultError | null, count: number): void {
    this.#inFlight--;
    if (this.#cancelled) return;
    if (error !== null) {
      if (this.#pointsError === null) {
        this.#pointsError = error;
        this.#rejectWaiters(new RunFailed(error));
      }
      return;
    }
    this.#sentPoints += count;
    if (this.#stage === 'read') this.#ratio = this.#estimate > 0 ? Math.min(1, this.#sentPoints / this.#estimate) : 1;
    this.#deps.changed?.();
    this.#pump();
    for (const s of this.#slotWaiters.splice(0)) s();
    this.#checkDone();
  }

  #checkDone(): void {
    const done = this.#done;
    if (done === null || this.#doneWaiter === null || this.#inFlight > 0 || this.#chunks.length > 0 || this.#sentChunks < done.chunks) return;
    const w = this.#doneWaiter;
    this.#doneWaiter = null;
    w.resolve({ chunks: done.chunks });
  }
}
