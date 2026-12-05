// 1 つの箱のメッシュ化の段取り MeshRun(詳細設計 §17.5.2・§17.6、機能設計 §16.4・§16.10)。Angular を知らない。
// 準備(mesh:prepare)と階層の段階は呼び手が行い、ここは begin → 点の段階とパノラマの段階(並べて、パノラマは 1 枚ずつ)→ finish →
// 代表の点の塊ごとに mesh:points(送り途中は 2 つまで)→ mesh:build(か注入した buildPort)→ 指摘(段階 8 が予定にあれば)を行う。
// 取り消しは、世代を進め(遅れた通知と応答を捨てる)、AbortController を切り(点の読み込みは cloud:cancel)、worker を 2 秒の猶予で
// terminate し、mesh:cancel を送る。両方がそろったら「実行の前」へ戻す。読み込みの失敗と worker の voxelMemory は mesh:cancel の後に止める。
import type { AffineMatrix12 } from '../../shared/bridge-api.ts';
import type { MeshBoxL, MeshFrame } from '../../shared/mesh-box.ts';
import type {
  MeshBridge,
  MeshBuildRequest,
  MeshBuilt,
  MeshPanoramaRef,
  MeshPlanItem,
  MeshPointedFaces,
  MeshPointedItem,
  MeshProgress,
  MeshProgressStage,
  MeshReason,
} from '../../shared/mesh-api.ts';
import type { Vec3 } from '../../shared/node-box.ts';
import type { Result, ResultError } from '../../shared/result.ts';
import { OVERLAP_MARK } from '../../shared/overlap-grid.ts';
import { overlapPointMarks, type OverlapJudge } from '../view/cloud-overlap.ts';
import { FullResReader, ReadFailure, sphereFilter, type FullResDeps, type FullResNode, type FullResOptions, type FullResSource, type NodeFilter, type PlannedNode } from '../volume/full-res-reader.ts';
import type { MeshChunk, MeshDepthGrid, MeshDone, MeshRequest, MeshResponse } from './mesh-protocol.ts';
import { VOXEL_TABLE_LIMIT_BYTES } from './mesh-protocol.ts';
import { pointedFaces } from './mesh-pointed.ts';

/** メッシュ化だけの読み込みの予算(§17.9)。 */
export const MESH_READ_BUDGET_BYTES = 256 * 1024 * 1024;
/** 送り途中の代表の点の塊の上限。 */
export const MESH_POINTS_IN_FLIGHT = 2;
/** worker の取り消しの猶予(ms)。 */
export const MESH_WORKER_GRACE_MS = 2000;
/** 点群の奥行きの球の半径と縮め(機能設計 §16.5.2)。 */
export const DEPTH_SPHERE_RADIUS_M = 15;
export const DEPTH_SPHERE_SHRINK = 0.8;
/** 縮めの下限(パノラマの位置から 0.5 m 未満の点は使わないので、それより小さくしない)。 */
export const DEPTH_SPHERE_MIN_M = 0.5;

export type MeshRunBridge = Pick<MeshBridge, 'meshPano' | 'meshPanoDepth' | 'meshPoints' | 'meshBuild' | 'meshComparePano' | 'meshCancel'>;
export type MeshRunReaderDeps = Omit<FullResDeps, 'sink' | 'progress'>;
export type MeshWorkerPort = Pick<Worker, 'postMessage' | 'addEventListener' | 'terminate'>;

/** 読み取りの作り手(既定は FullResReader。試験が予算の値を見るために差し替える)。 */
export type MeshReaderFactory = (sources: readonly FullResSource[], filter: NodeFilter, deps: FullResDeps, signal: AbortSignal, options: FullResOptions) => Pick<FullResReader, 'plan' | 'read'>;

export interface MeshRunDeps {
  readonly bridge: MeshRunBridge;
  readonly reader: MeshRunReaderDeps;
  /** 表示が保持しているノードの色(reader.retained の位置と同じ並び)。無ければ null で、そのノードは読み直す。 */
  retainedColors?(dataset: number, name: string): Uint8Array | null;
  /**
   * 重なりの整理が入のときの勝ち負けの判定(bundle だけ。無い・切なら null)。入のとき、負けの点は点の段階にも深度の補いにも渡さない
   * (計測・クリックの拾いと同じく、見えている点だけが対象。統合の手順 6 の設計 §5.2)。
   */
  overlapJudge?(): OverlapJudge | null;
  /** 実行ごとに 1 本。終われば terminate。 */
  createWorker(): MeshWorkerPort;
  /** mesh:pano・mesh:compare-pano の要求 ID(小文字の UUID)。 */
  newRequestId(): string;
  /** 結果を受けた直後(指摘の前)。呼び手がメッシュの層を作る。 */
  onBuilt?(built: MeshBuilt): Promise<void>;
  /** 指摘の描画。6 面の RGB(各 1,008 × 1,008 × 3)と面の番号の画像(面の番号 + 1、0 は背景)。 */
  renderFaces?(position: Vec3): Promise<{ readonly faces: readonly Uint8Array[]; readonly ids: readonly Uint32Array[] }>;
  setTimer?(fn: () => void, ms: number): () => void;
  changed?(): void;
  createReader?: MeshReaderFactory;
}

export interface MeshRunOptions {
  /** ボクセルの表の上限(既定 2 GiB)。 */
  readonly tableLimitBytes?: number;
  /**
   * 手順 5 の口の差し替え(タイル化メッシュ。§19.5.2)。値が null なら結果を待たずに受け付けたとし、worker を閉じて submitted で終わる
   * (面張りの結果は呼び手が別の口で受ける)。
   */
  readonly buildPort?: (request: MeshBuildRequest) => Promise<Result<MeshBuilt | null>>;
}

/** 使うパノラマ(depthReady が真なら点群の奥行きを作らない。タイル化メッシュの 2 つ目以降のタイル。§19.1.5)。 */
export interface MeshRunPanorama {
  readonly imageId: number;
  readonly position: Vec3;
  readonly depthReady?: boolean;
}

export interface MeshRunTarget {
  readonly runId: string;
  readonly generation: number;
  readonly frame: MeshFrame;
  readonly box: MeshBoxL;
  readonly range: MeshBoxL;
  /** outputOrigin は代表の点から引く出力の原点(タイル化メッシュの o_t。§19.2.1)。 */
  readonly voxel: { readonly size: number; readonly origin: Vec3; readonly outputOrigin?: Vec3 };
  /** mesh:prepare の戻りの順(タイル化メッシュは mesh-tiled:next の順)。 */
  readonly panoramas: readonly MeshRunPanorama[];
  readonly plan: readonly MeshPlanItem[];
  /** 表示していて準備の済んだデータセット。 */
  readonly sources: readonly FullResSource[];
  /** 呼び手が FullResReader.plan() で選んだ広げた範囲のノード。 */
  readonly planned: readonly PlannedNode[];
  readonly estimate: number;
  /** 球の点の見積もりの上限(超えれば 0.8 倍ずつ縮める)。 */
  readonly depthPointsMax: number;
}

export type MeshPointedRunItem = MeshPointedItem & { readonly imageId: number; readonly face: number };

export type MeshRunOutcome =
  | {
      readonly kind: 'built';
      readonly built: MeshBuilt;
      readonly pointed: { readonly items: readonly MeshPointedRunItem[]; readonly faces: readonly MeshPointedFaces[] };
      readonly pointingSkipped: MeshReason | null;
      readonly readPoints: number;
    }
  /** buildPort が結果を待たずに受け付けた(タイル化メッシュ)。 */
  | { readonly kind: 'submitted'; readonly readPoints: number }
  | { readonly kind: 'failed'; readonly error: ResultError }
  | { readonly kind: 'cancelled' };

export type MeshRunState = 'reading' | 'building' | 'comparing' | 'done' | 'failed' | 'cancelling' | 'cancelled';

export interface MeshRunProgress {
  readonly stage: MeshProgressStage;
  readonly ratio: number;
  readonly detail?: number;
  readonly readPoints: number;
  readonly preparedPanoramas: number;
  readonly skippedPanoramas: number;
  readonly representatives: number;
  readonly pointed: number;
  readonly startedAt: number;
}

/** 取り消した(内側で投げる)。 */
class RunCancelled {}
/** 止める失敗(内側で投げる)。 */
class RunFailed {
  readonly error: ResultError;
  constructor(error: ResultError) {
    this.error = error;
  }
}

interface Waiter<T> {
  resolve(v: T): void;
  reject(e: unknown): void;
}

const defaultTimer = (fn: () => void, ms: number): (() => void) => {
  const t = setTimeout(fn, ms);
  return () => clearTimeout(t);
};

const defaultReader: MeshReaderFactory = (sources, filter, deps, signal, options) => new FullResReader(sources, filter, deps, signal, options);

/** 次の半径(0.8 倍、1e-6 m に丸める)。下限に達していれば null。 */
export function shrinkSphere(r: number): number | null {
  if (r <= DEPTH_SPHERE_MIN_M) return null;
  return Math.max(DEPTH_SPHERE_MIN_M, Math.round(r * DEPTH_SPHERE_SHRINK * 1e6) / 1e6);
}

const estimateOf = (planned: readonly PlannedNode[]): number => planned.reduce((sum, n) => sum + n.plan.points * n.fraction, 0);

export class MeshRun {
  readonly #deps: MeshRunDeps;
  readonly #options: MeshRunOptions;
  readonly #setTimer: (fn: () => void, ms: number) => () => void;
  readonly #createReader: MeshReaderFactory;
  readonly #abort = new AbortController();
  #target: MeshRunTarget | null = null;
  #state: MeshRunState = 'reading';
  #stage: MeshProgressStage = 'read';
  #ratio = 0;
  #detail: number | undefined;
  #readPoints = 0;
  #prepared = 0;
  #skipped = 0;
  #representatives = 0;
  #pointedCount = 0;
  #startedAt = Date.now();
  #worker: MeshWorkerPort | null = null;
  #cancelled = false;
  #cancelDone: Promise<void> | null = null;
  #rejectCancel: ((e: unknown) => void) | null = null;
  readonly #cancelSignal: Promise<never>;
  #workerFailure: RunFailed | null = null;
  // worker の応答を待つもの。
  readonly #acks: Waiter<void>[] = [];
  readonly #depths = new Map<number, Waiter<MeshDepthGrid>>();
  #pointsWaiter: Waiter<MeshDone> | null = null;
  // 代表の点の送り。
  readonly #chunks: MeshChunk[] = [];
  #inFlight = 0;
  #sentChunks = 0;
  #done: MeshDone | null = null;
  #pointsError: ResultError | null = null;
  /** 復号の色(位置の配列 → 色)。 */
  readonly #colors = new WeakMap<Float32Array, Uint8Array>();

  constructor(deps: MeshRunDeps, options: MeshRunOptions = {}) {
    this.#deps = deps;
    this.#options = options;
    this.#setTimer = deps.setTimer ?? defaultTimer;
    this.#createReader = deps.createReader ?? defaultReader;
    this.#cancelSignal = new Promise<never>((_, reject) => (this.#rejectCancel = reject));
    this.#cancelSignal.catch(() => undefined);
  }

  state(): MeshRunState {
    return this.#state;
  }

  progress(): MeshRunProgress {
    return {
      stage: this.#stage,
      ratio: this.#ratio,
      ...(this.#detail === undefined ? {} : { detail: this.#detail }),
      readPoints: this.#readPoints,
      preparedPanoramas: this.#prepared,
      skippedPanoramas: this.#skipped,
      representatives: this.#representatives,
      pointed: this.#pointedCount,
      startedAt: this.#startedAt,
    };
  }

  probe(): { state: string; stage: string | null; readPoints: number; representatives: number; plan: readonly MeshPlanItem[] } {
    return { state: this.#state, stage: this.#stage, readPoints: this.#readPoints, representatives: this.#representatives, plan: this.#target?.plan ?? [] };
  }

  /** mesh:progress の知らせ(runId の合うものを呼び手が渡す)。 */
  onBuildProgress(p: MeshProgress): void {
    if (this.#state !== 'building' || this.#target === null || p.runId !== this.#target.runId) return;
    this.#stage = p.stage;
    this.#ratio = p.ratio;
    this.#detail = p.detail;
    this.#deps.changed?.();
  }

  // ---- 実行 ----

  async start(target: MeshRunTarget): Promise<MeshRunOutcome> {
    this.#target = target;
    this.#startedAt = Date.now();
    try {
      this.#startWorker(target);
      await Promise.all([this.#pointsStage(target), this.#panoStage(target)]);
      this.#check();
      // 手順 4: finish の後、代表の点の塊ごとに mesh:points。
      this.#stageTo('thin', 0);
      const done = await this.#step(
        new Promise<MeshDone>((resolve, reject) => {
          this.#pointsWaiter = { resolve, reject };
          this.#post({ type: 'finish', generation: target.generation });
        }),
      );
      // 手順 5: 面張り。
      this.#state = 'building';
      this.#stageTo('normals', 0);
      const request: MeshBuildRequest = { runId: target.runId, representatives: done.representatives, chunks: done.chunks, rangePoints: done.rangePoints, boxPoints: done.boxPoints };
      const build = this.#options.buildPort ?? ((r: MeshBuildRequest) => this.#deps.bridge.meshBuild(r));
      const built = await this.#step<Result<MeshBuilt | null>>(build(request));
      if (!built.ok) throw this.#bridgeFailure(built.error);
      this.#terminateWorker();
      if (built.value === null) {
        this.#state = 'done';
        this.#deps.changed?.();
        return { kind: 'submitted', readPoints: this.#readPoints };
      }
      await this.#step(this.#deps.onBuilt?.(built.value) ?? Promise.resolve());
      // 手順 6: 指摘。
      const pointing = await this.#pointing(target, built.value);
      this.#state = 'done';
      this.#deps.changed?.();
      return { kind: 'built', built: built.value, pointed: pointing.pointed, pointingSkipped: pointing.skipped, readPoints: this.#readPoints };
    } catch (e) {
      return this.#finishWith(e);
    }
  }

  /** 取り消す。mesh:cancel の答えと worker の停止がそろったら解ける。終わった後は何もしない。 */
  cancel(): Promise<void> {
    if (this.#cancelDone !== null) return this.#cancelDone;
    if (this.#state === 'done' || this.#state === 'failed' || this.#state === 'cancelled') return Promise.resolve();
    this.#cancelled = true;
    this.#state = 'cancelling';
    this.#abort.abort();
    const waiting = this.#waitingWorker();
    this.#rejectCancel?.(new RunCancelled());
    this.#rejectWaiters(new RunCancelled());
    const target = this.#target;
    const cancelled = target === null ? Promise.resolve() : this.#deps.bridge.meshCancel(target.runId).then(() => undefined, () => undefined);
    const worker = this.#stopWorker(waiting);
    this.#deps.changed?.();
    this.#cancelDone = Promise.all([cancelled, worker]).then(() => {
      this.#state = 'cancelled';
      this.#deps.changed?.();
    });
    return this.#cancelDone;
  }

  async #finishWith(e: unknown): Promise<MeshRunOutcome> {
    if (this.#cancelled || e instanceof RunCancelled) {
      if (this.#cancelDone === null) void this.cancel();
      await this.#cancelDone;
      return { kind: 'cancelled' };
    }
    const error = e instanceof RunFailed ? e.error : e instanceof ReadFailure ? this.#readError(e) : ({ kind: 'mesh', reason: 'memory' } as const satisfies ResultError);
    this.#state = 'failed';
    this.#abort.abort();
    this.#rejectWaiters(new RunFailed(error));
    const target = this.#target;
    // 止める失敗は mesh:cancel を送ってから返す(main の実行と作業の置き場を捨てる)。
    if (target !== null) await this.#deps.bridge.meshCancel(target.runId).then(() => undefined, () => undefined);
    this.#terminateWorker();
    this.#deps.changed?.();
    return { kind: 'failed', error };
  }

  #readError(e: ReadFailure): ResultError {
    const o = e.outcome;
    if (o.reason === 'read') return { kind: 'mesh', reason: 'cloudUnreadable', cause: o.error.kind };
    return { kind: 'invalid' };
  }

  /** bridge の失敗。取り消しの後の aborted は取り消しとする。 */
  #bridgeFailure(error: ResultError): RunCancelled | RunFailed {
    return this.#cancelled ? new RunCancelled() : new RunFailed(error);
  }

  #check(): void {
    if (this.#cancelled) throw new RunCancelled();
    if (this.#workerFailure !== null) throw this.#workerFailure;
  }

  /** 取り消しと競わせ、戻った後に取り消し・worker の失敗を確かめる。 */
  async #step<T>(p: Promise<T>): Promise<T> {
    const v = await Promise.race([p, this.#cancelSignal]);
    this.#check();
    return v;
  }

  #stageTo(stage: MeshProgressStage, ratio: number): void {
    this.#stage = stage;
    this.#ratio = ratio;
    this.#detail = undefined;
    this.#deps.changed?.();
  }

  #readRatio(target: MeshRunTarget): void {
    if (this.#stage !== 'read') return;
    const points = target.estimate > 0 ? Math.min(1, this.#readPoints / target.estimate) : 1;
    const panos = target.panoramas.length > 0 ? (this.#prepared + this.#skipped) / target.panoramas.length : 1;
    this.#ratio = (points + panos) / 2;
    this.#deps.changed?.();
  }

  // ---- worker ----

  #startWorker(target: MeshRunTarget): void {
    const worker = this.#deps.createWorker();
    worker.addEventListener('message', (event) => {
      if (this.#worker === worker) this.#onMessage((event as MessageEvent<MeshResponse>).data);
    });
    worker.addEventListener('error', () => {
      if (this.#worker !== worker || this.#cancelled) return;
      // worker の例外は実行の失敗とする。
      this.#onWorkerFailure({ kind: 'mesh', reason: 'memory' });
    });
    this.#worker = worker;
    const matrices: Record<string, AffineMatrix12> = {};
    for (const s of target.sources) matrices[String(s.id)] = s.matrix;
    this.#post({
      type: 'begin',
      generation: target.generation,
      frame: target.frame,
      box: target.box,
      range: target.range,
      voxel: target.voxel,
      matrices,
      tableLimitBytes: this.#options.tableLimitBytes ?? VOXEL_TABLE_LIMIT_BYTES,
    });
  }

  #post(message: MeshRequest, transfer: ArrayBuffer[] = []): void {
    this.#worker?.postMessage(message, transfer);
  }

  #onMessage(m: MeshResponse): void {
    const target = this.#target;
    // 取り消し・失敗の後と世代の違う通知は捨てる。
    if (target === null || this.#cancelled || this.#state === 'failed' || m.generation !== target.generation) return;
    switch (m.type) {
      case 'ack':
        this.#acks.shift()?.resolve();
        return;
      case 'depth': {
        const w = this.#depths.get(m.index);
        this.#depths.delete(m.index);
        w?.resolve(m);
        return;
      }
      case 'chunk':
        this.#chunks.push(m);
        this.#pump();
        return;
      case 'done':
        this.#done = m;
        this.#representatives = m.representatives;
        this.#pointsDone();
        return;
      case 'failure':
        this.#onWorkerFailure(m.reason === 'voxelMemory' ? { kind: 'mesh', reason: 'voxelMemory' } : { kind: 'invalid' });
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
    for (const w of this.#depths.values()) w.reject(e);
    this.#depths.clear();
    const p = this.#pointsWaiter;
    this.#pointsWaiter = null;
    p?.reject(e);
  }

  #waitingWorker(): boolean {
    return this.#acks.length > 0 || this.#depths.size > 0 || (this.#pointsWaiter !== null && this.#done === null);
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
      const stopTimer = this.#setTimer(finish, MESH_WORKER_GRACE_MS);
      worker.addEventListener('message', finish);
      worker.addEventListener('error', finish);
    });
  }

  #terminateWorker(): void {
    const w = this.#worker;
    this.#worker = null;
    w?.terminate();
  }

  // ---- 点の段階(手順 2) ----

  async #pointsStage(target: MeshRunTarget): Promise<void> {
    const base = this.#deps.reader;
    const deps: FullResDeps = {
      ...base,
      decode: async (input, signal) => {
        const r = await base.decode({ ...input, colors: true }, signal);
        if (r.ok) this.#colors.set(r.value.positions, r.value.colors);
        return r;
      },
      retained: (dataset, name) => {
        const held = base.retained(dataset, name);
        if (held === null) return null;
        const colors = this.#deps.retainedColors?.(dataset, name) ?? null;
        if (colors === null || colors.length !== held.positions.length) return null;
        // 表示の配列を渡さず写しを使う(worker へ移すため)。
        const positions = held.positions.slice();
        this.#colors.set(positions, colors.slice());
        return { positions, indices: held.indices };
      },
      sink: (node) => this.#sink(target, node, 'voxel'),
      progress: () => this.#readRatio(target),
    };
    const reader = this.#createReader(target.sources, () => 1, deps, this.#abort.signal, { budgetBytes: MESH_READ_BUDGET_BYTES });
    await this.#step(reader.read(target.planned, target.estimate));
  }

  async #sink(target: MeshRunTarget, node: FullResNode, to: 'voxel' | 'depth'): Promise<boolean> {
    if (this.#cancelled || this.#workerFailure !== null || this.#state === 'failed') return false;
    const source = target.sources[node.dataset]!;
    const held = to === 'voxel' ? (this.#colors.get(node.positions) ?? null) : null;
    if (to === 'voxel' && held === null) throw new RunFailed({ kind: 'invalid' });
    const { positions, colors, points } = this.#withoutLosers(source, node, held);
    const ack = new Promise<void>((resolve, reject) => this.#acks.push({ resolve, reject }));
    const transfer: ArrayBuffer[] = [positions.buffer as ArrayBuffer];
    if (colors !== null) transfer.push(colors.buffer as ArrayBuffer);
    this.#post({ type: 'node', generation: target.generation, target: to, dataset: source.id, nodeMin: node.nodeMin, points, positions, colors }, transfer);
    await this.#step(ack);
    if (to === 'voxel') {
      this.#readPoints += points;
      this.#readRatio(target);
    }
    return true;
  }

  /** 重なりの整理が入のとき、負けの点を位置・色から除く(勝ち・なしの点は残す)。判定が無い・負けが無ければそのまま。 */
  #withoutLosers(source: FullResSource, node: FullResNode, colors: Uint8Array | null): { positions: Float32Array; colors: Uint8Array | null; points: number } {
    const judge = this.#deps.overlapJudge?.() ?? null;
    const marks = judge === null ? null : overlapPointMarks(judge, source.id, source.matrix, node.positions, node.nodeMin);
    if (marks === null || !marks.includes(OVERLAP_MARK.drop)) return { positions: node.positions, colors, points: node.points };
    let kept = 0;
    for (const m of marks) if (m !== OVERLAP_MARK.drop) kept++;
    const positions = new Float32Array(kept * 3);
    const keptColors = colors === null ? null : new Uint8Array(kept * 3);
    let k = 0;
    for (let i = 0; i < marks.length; i++) {
      if (marks[i] === OVERLAP_MARK.drop) continue;
      for (let a = 0; a < 3; a++) {
        positions[k * 3 + a] = node.positions[i * 3 + a]!;
        if (keptColors !== null) keptColors[k * 3 + a] = colors![i * 3 + a]!;
      }
      k++;
    }
    return { positions, colors: keptColors, points: kept };
  }

  // ---- パノラマの段階(手順 3) ----

  async #panoStage(target: MeshRunTarget): Promise<void> {
    for (const pano of target.panoramas) {
      const r = await this.#step(this.#deps.bridge.meshPano({ runId: target.runId, imageId: pano.imageId, requestId: this.#deps.newRequestId() }));
      if (!r.ok) throw this.#bridgeFailure(r.error);
      const v = r.value;
      if ('skipped' in v) {
        this.#skipped++;
      } else {
        if (v.depthSource !== 'tile' && pano.depthReady !== true) await this.#cloudDepth(target, v.index, pano.position);
        this.#prepared++;
      }
      this.#readRatio(target);
    }
  }

  async #cloudDepth(target: MeshRunTarget, index: number, position: Vec3): Promise<void> {
    const base = this.#deps.reader;
    const deps: FullResDeps = {
      ...base,
      retained: (dataset, name) => {
        const held = base.retained(dataset, name);
        return held === null ? null : { positions: held.positions.slice(), indices: held.indices };
      },
      sink: (node) => this.#sink(target, node, 'depth'),
      progress: () => undefined,
    };
    let radius = DEPTH_SPHERE_RADIUS_M;
    let reader: Pick<FullResReader, 'plan' | 'read'>;
    let planned: PlannedNode[];
    for (;;) {
      reader = this.#createReader(target.sources, sphereFilter(position, radius), deps, this.#abort.signal, { budgetBytes: MESH_READ_BUDGET_BYTES });
      planned = await this.#step(reader.plan());
      if (estimateOf(planned) <= target.depthPointsMax) break;
      const next = shrinkSphere(radius);
      if (next === null) break;
      radius = next;
    }
    this.#post({ type: 'depthBegin', generation: target.generation, index, position, radius });
    await this.#step(reader.read(planned, estimateOf(planned)));
    const grid = await this.#step(
      new Promise<MeshDepthGrid>((resolve, reject) => {
        this.#depths.set(index, { resolve, reject });
        this.#post({ type: 'depthEnd', generation: target.generation, index });
      }),
    );
    const sent = await this.#step(this.#deps.bridge.meshPanoDepth({ runId: target.runId, index, depth: grid.depth, count: grid.count }));
    if (!sent.ok) throw this.#bridgeFailure(sent.error);
  }

  // ---- 代表の点の送り(手順 4) ----

  #pump(): void {
    const target = this.#target;
    if (target === null) return;
    while (this.#inFlight < MESH_POINTS_IN_FLIGHT && this.#chunks.length > 0 && !this.#cancelled && this.#pointsError === null) {
      const c = this.#chunks.shift()!;
      this.#inFlight++;
      this.#sentChunks++;
      const positions = new Uint8Array(c.positions.buffer, c.positions.byteOffset, c.positions.byteLength);
      void this.#deps.bridge.meshPoints({ runId: target.runId, seq: c.seq, count: c.count, positions, colors: c.colors }).then(
        (r) => this.#pointsAnswered(r.ok ? null : r.error),
        () => this.#pointsAnswered({ kind: 'aborted' }),
      );
    }
  }

  #pointsAnswered(error: ResultError | null): void {
    this.#inFlight--;
    if (this.#cancelled) return;
    if (error !== null && this.#pointsError === null) {
      this.#pointsError = error;
      const w = this.#pointsWaiter;
      this.#pointsWaiter = null;
      w?.reject(new RunFailed(error));
      return;
    }
    this.#ratio = this.#done === null || this.#done.chunks === 0 ? this.#ratio : (this.#sentChunks - this.#inFlight) / this.#done.chunks;
    // 答えのたびに次の塊を 1 つ求める(renderer が持つ塊を送り途中の 2 つまでにする)。
    if (this.#target !== null) this.#post({ type: 'next', generation: this.#target.generation });
    this.#pump();
    this.#pointsDone();
  }

  #pointsDone(): void {
    const done = this.#done;
    if (done === null || this.#inFlight > 0 || this.#chunks.length > 0 || this.#sentChunks < done.chunks) return;
    const w = this.#pointsWaiter;
    this.#pointsWaiter = null;
    w?.resolve(done);
  }

  // ---- 指摘(手順 6) ----

  async #pointing(target: MeshRunTarget, built: MeshBuilt): Promise<{ pointed: { items: MeshPointedRunItem[]; faces: MeshPointedFaces[] }; skipped: MeshReason | null }> {
    const items: MeshPointedRunItem[] = [];
    const faces: MeshPointedFaces[] = [];
    const planned = target.plan.find((p) => p.stage === 'pointing')?.state === 'run';
    const render = this.#deps.renderFaces;
    if (!planned || render === undefined) return { pointed: { items, faces }, skipped: null };
    this.#state = 'comparing';
    this.#stageTo('pointing', 0);
    const used = new Set(built.panoramas.filter((p) => p.uses.membrane.state === 'used').map((p) => p.imageId));
    const panos = target.panoramas.filter((p) => used.has(p.imageId));
    let doneCount = 0;
    for (const pano of panos) {
      const drawn = await this.#step(render.call(this.#deps, pano.position));
      const r = await this.#step(this.#deps.bridge.meshComparePano({ runId: target.runId, imageId: pano.imageId, faces: drawn.faces, requestId: this.#deps.newRequestId() }));
      if (!r.ok) {
        if (r.error.kind === 'aborted') throw this.#bridgeFailure(r.error);
        // GPU のメモリの不足は段階 8 を飛ばし、以後のパノラマを送らない。他はそのパノラマを飛ばす。
        if (r.error.reason === 'gpuMemory') return { pointed: { items, faces }, skipped: 'gpuMemory' };
      } else {
        for (const f of r.value.faces) {
          const ids = drawn.ids[f.face];
          if (ids === undefined || f.items.length === 0) continue;
          for (const item of f.items) items.push({ ...item, imageId: pano.imageId, face: f.face });
          faces.push(...pointedFaces(ids, f.items));
        }
      }
      doneCount++;
      this.#pointedCount = items.length;
      this.#ratio = doneCount / panos.length;
      this.#deps.changed?.();
    }
    return { pointed: { items, faces }, skipped: null };
  }
}
