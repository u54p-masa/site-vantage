// タイル化メッシュの準備の段取り TiledRun(詳細設計 §19.5.2・§19.6、機能設計 §18.3)。Angular を知らない。
// 計画では範囲の広げた箱(水平 w・上下 1 m)で階層を読み、tile-estimate でタイルごとの見積もりを求めて mesh-tiled:plan を呼ぶ。
// 実行では mesh-tiled:next で受けたタイルを 1 つずつ MeshRun に渡す(buildPort を mesh-tiled:build・tile-abort へ差し替え、結果を待たずに次へ進む)。
// 指摘を行う実行では、mesh-tiled:changed で done になったタイルを指摘の待ちに積み、準備と並べて 1 つずつ段 0 の面で指摘する。
// 取り消しは世代を進め、今の MeshRun を止め、指摘の待ちを捨てて mesh-tiled:cancel を 1 回送る(遅れた応答は世代で捨てる)。
import { boxFraction } from '../../shared/mesh-box.ts';
import type { MeshBridge, MeshBuildRequest, MeshBuilt, MeshConditions, MeshPlanItem, MeshPointedFaces } from '../../shared/mesh-api.ts';
import { MESH_LIMITS } from '../../shared/mesh-api.ts';
import {
  TILED_LIMITS,
  type MeshTiledBridge,
  type MeshTiledChanged,
  type MeshTiledConditions,
  type MeshTiledNextTile,
  type MeshTiledPlanned,
  type MeshTiledRangeRequest,
  type MeshTiledTileGlb,
  type TiledTileReason,
} from '../../shared/mesh-tiled-api.ts';
import { nodeBox, type Box3, type Vec3 } from '../../shared/node-box.ts';
import { err, ok, type ErrorKind, type Result, type ResultError } from '../../shared/result.ts';
import { buildTileGrid, TILE_RANGE_VERTICAL, type TileBox, type TileFrame } from '../../shared/tile-grid.ts';
import { pointedFaces } from '../mesh/mesh-pointed.ts';
import type { MeshRun, MeshRunBridge, MeshRunOptions, MeshRunProgress } from '../mesh/mesh-run.ts';
import type { OverlapJudge } from '../view/cloud-overlap.ts';
import type { FullResSource, NodeFilter, PlannedNode } from '../volume/full-res-reader.ts';
import { ReadFailure } from '../volume/full-res-reader.ts';
import { affineMatrix, siteBox } from '../view/site-fit.ts';
import { estimateTiles, meshFrameOf, tileBoxToL, type EstimateNode } from './tile-estimate.ts';

export type TiledRunBridge = Pick<
  MeshTiledBridge,
  'meshTiledPlan' | 'meshTiledNext' | 'meshTiledBuild' | 'meshTiledTileAbort' | 'meshTiledPointed' | 'meshTiledCancel' | 'meshTiledTileGlb'
> &
  Pick<MeshBridge, 'meshPano' | 'meshPanoDepth' | 'meshPoints' | 'meshComparePano'>;

/** 1 タイルの MeshRun の口。 */
export type TiledMeshRunPort = Pick<MeshRun, 'start' | 'cancel' | 'progress'>;

export interface TiledRunDeps {
  readonly bridge: TiledRunBridge;
  /** 階層の段階(FullResReader.plan)。失敗は投げる(ReadFailure)。 */
  planNodes(sources: readonly FullResSource[], filter: NodeFilter, signal: AbortSignal): Promise<PlannedNode[]>;
  /** 1 タイルの MeshRun を作る。bridge は mesh:cancel を握り潰し mesh:build を使わない差し替え、options は buildPort を持つ。 */
  createMeshRun(bridge: MeshRunBridge, options: MeshRunOptions): TiledMeshRunPort;
  /** 重なりの整理が入のときの負けの点の判定(無ければ切)。実行の初めに 1 回だけ取り、全タイルの MeshRun へ同じ判定を渡す。 */
  overlapJudge?(): OverlapJudge | null;
  /** 指摘の描画(タイルの段 0 の面だけを描く)。無ければ指摘を行わない。 */
  renderTileFaces?(tile: string, glb: MeshTiledTileGlb, position: Vec3): Promise<{ readonly faces: readonly Uint8Array[]; readonly ids: readonly Uint32Array[] }>;
  newRequestId(): string;
  /** 球の点の見積もりの上限。 */
  depthPointsMax(): number;
  changed?(): void;
}

/** 計画の入力。範囲の幾何(フレームと W・D・H)は呼び手が箱か階の区画から決める(main は階を読み直す)。 */
export interface TiledPlanInput {
  readonly handle: number;
  readonly request: MeshTiledRangeRequest;
  readonly frame: TileFrame;
  readonly size: Vec3;
  readonly sources: readonly FullResSource[];
  readonly datasets: readonly number[];
  readonly conditions: MeshConditions;
  readonly tiled: MeshTiledConditions;
}

export type TiledRunOutcome = { readonly kind: 'ended' } | { readonly kind: 'cancelled' } | { readonly kind: 'failed'; readonly error: ResultError };

/** 計画の結果(取りやめたら cancelled)。 */
export type TiledPlanOutcome = { readonly kind: 'planned'; readonly result: Result<MeshTiledPlanned> } | { readonly kind: 'cancelled' } | { readonly kind: 'failed'; readonly error: ResultError };

/** 範囲の広げた箱(R)。水平に w、上下に 1 m。 */
export function hierarchyBox(size: Vec3, overlap: number): TileBox {
  return {
    min: [-size[0] / 2 - overlap, -size[1] / 2 - overlap, -TILE_RANGE_VERTICAL],
    max: [size[0] / 2 + overlap, size[1] / 2 + overlap, size[2] + TILE_RANGE_VERTICAL],
  };
}

/** R の箱と交わるノードの判定(割合 0 は読まない)。 */
export function tileFilter(frame: TileFrame, box: TileBox): NodeFilter {
  const f = meshFrameOf(frame);
  const l = tileBoxToL(box);
  return (b: Box3) => {
    const x = boxFraction(f, l, b);
    return x > 0 ? x : null;
  };
}

/** 選んだノードのサイト座標の外接箱と点の数。 */
export function estimateNodes(sources: readonly FullResSource[], planned: readonly PlannedNode[]): EstimateNode[] {
  return planned.flatMap((n) => {
    const s = sources[n.source];
    return s === undefined ? [] : [{ siteBox: siteBox(nodeBox(s.rootBox, n.name), affineMatrix(s.matrix)), points: n.plan.points }];
  });
}

/** 段階の予定から指摘を外したもの(指摘は済んだ後に TiledRun が行う)。 */
const withoutPointing = (plan: readonly MeshPlanItem[]): MeshPlanItem[] => plan.filter((p) => p.stage !== 'pointing');
const pointingPlanned = (plan: readonly MeshPlanItem[]): boolean => plan.find((p) => p.stage === 'pointing')?.state === 'run';

/** MeshRun の失敗のうちタイルの失敗にするもの(それ以外は実行の失敗)。 */
function tileFailure(error: ResultError): { reason: TiledTileReason; cause?: ErrorKind } | null {
  if (error.kind === 'mesh' && error.reason === 'cloudUnreadable') return { reason: 'cloudUnreadable', ...(error.cause === undefined ? {} : { cause: error.cause }) };
  if (error.kind === 'mesh' && (error.reason === 'voxelMemory' || error.reason === 'memory')) return { reason: 'voxelMemory' };
  // 点のバイト列の復号の失敗は点を読めないとする。
  if (error.kind === 'invalid') return { reason: 'cloudUnreadable', cause: 'invalid' };
  return null;
}

class Stopped {
  readonly outcome: TiledRunOutcome;
  constructor(outcome: TiledRunOutcome) {
    this.outcome = outcome;
  }
}

export class TiledRun {
  readonly #deps: TiledRunDeps;
  #generation = 0;
  #runId: string | null = null;
  #sources: readonly FullResSource[] = [];
  #judge: OverlapJudge | null = null;
  #abort = new AbortController();
  #meshRun: TiledMeshRunPort | null = null;
  #current: string | null = null;
  #cancelled = false;
  #cancelDone: Promise<void> | null = null;
  #finished = false;
  // 準備したタイル(指摘に使う)。
  readonly #tiles = new Map<string, MeshTiledNextTile>();
  // 指摘の待ち。
  #queue: string[] = [];
  readonly #queued = new Set<string>();
  #pointing = false;
  #pointingStopped = false;
  #prepDone = false;
  #terminal = false;
  #resolveDone: ((o: TiledRunOutcome) => void) | null = null;

  constructor(deps: TiledRunDeps) {
    this.#deps = deps;
  }

  /** 今準備しているタイルと MeshRun の進み(無ければ null)。 */
  current(): { readonly name: string; readonly progress: MeshRunProgress } | null {
    return this.#current === null || this.#meshRun === null ? null : { name: this.#current, progress: this.#meshRun.progress() };
  }

  /** 指摘の待ちのタイルの名前(試験と表示のため)。 */
  pointingQueue(): readonly string[] {
    return [...this.#queue];
  }

  // ---- 計画 ----

  async plan(input: TiledPlanInput): Promise<TiledPlanOutcome> {
    const generation = this.#generation;
    const signal = this.#abort.signal;
    const box = hierarchyBox(input.size, input.tiled.overlap);
    let planned: PlannedNode[];
    try {
      planned = await this.#deps.planNodes(input.sources, tileFilter(input.frame, box), signal);
    } catch (e) {
      if (signal.aborted || generation !== this.#generation) return { kind: 'cancelled' };
      return { kind: 'failed', error: readError(e) };
    }
    if (signal.aborted || generation !== this.#generation) return { kind: 'cancelled' };
    const grid = buildTileGrid(input.size, input.tiled.tileSize, input.tiled.overlap);
    // タイルの数が上限を超える計画は main が長さを見る前に tooManyTiles にする。
    const estimates = grid.tiles.length > TILED_LIMITS.tilesMax ? [] : estimateTiles(input.frame, grid, estimateNodes(input.sources, planned));
    const result = await this.#deps.bridge.meshTiledPlan({ handle: input.handle, range: input.request, datasets: [...input.datasets], conditions: input.conditions, tiled: input.tiled, estimates });
    if (generation !== this.#generation) return { kind: 'cancelled' };
    return { kind: 'planned', result };
  }

  // ---- 実行 ----

  /** 実行 ID の実行の準備を流す。準備の終わり(と指摘を行う実行では指摘の待ちが空になり、実行が終わったこと)で解ける。 */
  start(runId: string, sources: readonly FullResSource[]): Promise<TiledRunOutcome> {
    this.#runId = runId;
    this.#sources = sources;
    this.#judge = this.#deps.overlapJudge?.() ?? null;
    const done = new Promise<TiledRunOutcome>((resolve) => (this.#resolveDone = resolve));
    void this.#loop(runId, this.#generation);
    return done;
  }

  /** 取り消す。今の MeshRun を止め、指摘の待ちを捨てて mesh-tiled:cancel を 1 回送る。 */
  cancel(): Promise<void> {
    if (this.#cancelDone !== null) return this.#cancelDone;
    this.#cancelled = true;
    this.#generation++;
    this.#abort.abort();
    this.#queue = [];
    const run = this.#meshRun;
    const runId = this.#runId;
    const stopped = run === null ? Promise.resolve() : run.cancel().catch(() => undefined);
    const sent = runId === null || this.#finished ? Promise.resolve() : this.#deps.bridge.meshTiledCancel(runId).then(() => undefined, () => undefined);
    this.#cancelDone = Promise.all([stopped, sent]).then(() => {
      this.#meshRun = null;
      this.#current = null;
      this.#finish({ kind: 'cancelled' });
    });
    this.#deps.changed?.();
    return this.#cancelDone;
  }

  /** mesh-tiled:changed(作業 ID の合うもの)。done になったタイルを指摘の待ちに積む。 */
  onChanged(c: MeshTiledChanged): void {
    if (this.#cancelled || this.#finished || c.workId !== this.#runId) return;
    if (c.state === 'done' || c.state === 'paused' || c.state === 'idle') this.#terminal = true;
    if (this.#deps.renderTileFaces !== undefined && !this.#pointingStopped) {
      for (const t of c.tiles) {
        const tile = this.#tiles.get(t.name);
        if (t.state !== 'done' || t.reason !== undefined || tile === undefined || !pointingPlanned(tile.plan) || this.#queued.has(t.name)) continue;
        this.#queued.add(t.name);
        this.#queue.push(t.name);
      }
      void this.#pump(this.#generation);
    }
    this.#checkDone();
  }

  #finish(outcome: TiledRunOutcome): void {
    if (this.#finished) return;
    this.#finished = true;
    this.#meshRun = null;
    this.#current = null;
    const r = this.#resolveDone;
    this.#resolveDone = null;
    r?.(outcome);
    this.#deps.changed?.();
  }

  /** 準備が終わり、指摘の待ちも空になったら終わる。 */
  #checkDone(): void {
    if (this.#finished || this.#cancelled || !this.#prepDone || this.#pointing || this.#queue.length > 0) return;
    const awaitsPointing = this.#deps.renderTileFaces !== undefined && !this.#pointingStopped && [...this.#tiles.values()].some((t) => pointingPlanned(t.plan));
    if (awaitsPointing && !this.#terminal) return;
    this.#finish({ kind: 'ended' });
  }

  async #loop(runId: string, generation: number): Promise<void> {
    try {
      for (;;) {
        const next = await this.#deps.bridge.meshTiledNext(runId);
        if (generation !== this.#generation) return;
        if (!next.ok) throw new Stopped(next.error.kind === 'aborted' ? { kind: 'ended' } : { kind: 'failed', error: next.error });
        if ('end' in next.value) break;
        await this.#tile(next.value.tile, generation);
        if (generation !== this.#generation) return;
      }
      this.#prepDone = true;
      this.#checkDone();
    } catch (e) {
      if (generation !== this.#generation) return;
      const outcome = e instanceof Stopped ? e.outcome : ({ kind: 'failed', error: { kind: 'invalid' } } as const);
      if (outcome.kind === 'failed') await this.#deps.bridge.meshTiledCancel(runId).then(() => undefined, () => undefined);
      this.#finish(outcome);
    }
  }

  async #abortTile(tileRunId: string, state: 'skipped' | 'failed', reason: TiledTileReason, cause?: ErrorKind): Promise<void> {
    const r = await this.#deps.bridge.meshTiledTileAbort({ tileRunId, state, reason, ...(cause === undefined ? {} : { cause }) });
    if (!r.ok) throw new Stopped(r.error.kind === 'aborted' ? { kind: 'ended' } : { kind: 'failed', error: r.error });
  }

  async #tile(tile: MeshTiledNextTile, generation: number): Promise<void> {
    this.#tiles.set(tile.name, tile);
    this.#current = tile.name;
    // 手順 2: 広げた範囲と交わるノードを選び直して見積もる。
    let planned: PlannedNode[];
    try {
      planned = await this.#deps.planNodes(this.#sources, tileFilter(tile.frame, tile.range), this.#abort.signal);
    } catch (e) {
      if (generation !== this.#generation) return;
      const error = readError(e);
      await this.#abortTile(tile.tileRunId, 'failed', 'cloudUnreadable', error.cause ?? error.kind);
      return;
    }
    if (generation !== this.#generation) return;
    const estimate = Math.round(planned.reduce((sum, n) => sum + n.plan.points * n.fraction, 0));
    if (estimate > MESH_LIMITS.estimateMax) {
      await this.#abortTile(tile.tileRunId, 'failed', 'tooManyPoints');
      return;
    }
    // 手順 3〜5。
    // buildPort の中の口の失敗(MeshRun の中で投げると memory の失敗に化けるので、値で返して後で見る)。
    const port: { error: ResultError | null } = { error: null };
    const buildPort = async (request: MeshBuildRequest): Promise<Result<MeshBuilt | null>> => {
      if (request.boxPoints < MESH_LIMITS.boxPointsMin) {
        const a = await this.#deps.bridge.meshTiledTileAbort({ tileRunId: tile.tileRunId, state: 'skipped', reason: 'tooFewPoints' });
        if (!a.ok) {
          port.error = a.error;
          return a;
        }
        return ok(null);
      }
      const r = await this.#deps.bridge.meshTiledBuild({
        tileRunId: tile.tileRunId,
        representatives: request.representatives,
        chunks: request.chunks,
        rangePoints: request.rangePoints,
        boxPoints: request.boxPoints,
      });
      if (!r.ok) {
        port.error = r.error;
        return r;
      }
      return ok(null);
    };
    const bridge = this.#deps.bridge;
    const inner: MeshRunBridge = {
      meshPano: (r) => bridge.meshPano(r),
      meshPanoDepth: (r) => bridge.meshPanoDepth(r),
      meshPoints: (r) => bridge.meshPoints(r),
      meshComparePano: (r) => bridge.meshComparePano(r),
      // タイルの面張りは buildPort で送る。取り消しは mesh-tiled:cancel・tile-abort で main へ伝える。
      meshBuild: async () => err('invalidArgument'),
      meshCancel: async () => ok(undefined),
    };
    const run = this.#deps.createMeshRun(inner, { buildPort, overlapJudge: this.#judge });
    this.#meshRun = run;
    const outcome = await run.start({
      runId: tile.tileRunId,
      generation: this.#nextRunGeneration(),
      frame: meshFrameOf(tile.frame),
      box: tileBoxToL(tile.core),
      range: tileBoxToL(tile.range),
      voxel: { size: tile.voxelSize, origin: [0, 0, 0], outputOrigin: tile.outputOrigin },
      panoramas: tile.panoramas.map((p) => ({ imageId: p.imageId, position: p.position, depthReady: p.depthReady })),
      plan: withoutPointing(tile.plan),
      sources: this.#sources,
      planned,
      estimate,
      depthPointsMax: this.#deps.depthPointsMax(),
    });
    if (this.#meshRun === run) this.#meshRun = null;
    if (generation !== this.#generation || outcome.kind === 'cancelled') return;
    if (outcome.kind === 'failed') {
      const failure = port.error === null ? tileFailure(outcome.error) : null;
      if (failure === null) {
        const error: ResultError = port.error ?? outcome.error;
        throw new Stopped(error.kind === 'aborted' ? { kind: 'ended' } : { kind: 'failed', error });
      }
      await this.#abortTile(tile.tileRunId, 'failed', failure.reason, failure.cause);
    }
  }

  #runGeneration = 0;
  #nextRunGeneration(): number {
    return ++this.#runGeneration;
  }

  // ---- 指摘 ----

  async #pump(generation: number): Promise<void> {
    if (this.#pointing) return;
    this.#pointing = true;
    try {
      while (this.#queue.length > 0 && generation === this.#generation && !this.#pointingStopped) {
        const name = this.#queue.shift()!;
        await this.#point(name, generation);
      }
    } finally {
      this.#pointing = false;
    }
    if (generation === this.#generation) this.#checkDone();
  }

  async #point(name: string, generation: number): Promise<void> {
    const runId = this.#runId!;
    const tile = this.#tiles.get(name)!;
    const render = this.#deps.renderTileFaces!;
    const glb = await this.#deps.bridge.meshTiledTileGlb({ workId: runId, tile: name, level: 0 });
    if (generation !== this.#generation || !glb.ok) return;
    const items: MeshPointedFaces[] = [];
    for (const pano of tile.panoramas) {
      const drawn = await render.call(this.#deps, name, glb.value, pano.position);
      if (generation !== this.#generation) return;
      const request = { runId, imageId: pano.imageId, faces: drawn.faces, requestId: this.#deps.newRequestId(), tile: name };
      const r = await this.#deps.bridge.meshComparePano(request);
      if (generation !== this.#generation) return;
      if (!r.ok) {
        // GPU のメモリの不足は以後の指摘を行わない。他はそのパノラマを飛ばす。
        if (r.error.reason === 'gpuMemory') {
          this.#pointingStopped = true;
          this.#queue = [];
          break;
        }
        if (r.error.kind === 'aborted') return;
        continue;
      }
      for (const f of r.value.faces) {
        const ids = drawn.ids[f.face];
        if (ids === undefined || f.items.length === 0) continue;
        items.push(...pointedFaces(ids, f.items));
      }
    }
    if (generation !== this.#generation) return;
    await this.#deps.bridge.meshTiledPointed({ workId: runId, tile: name, items });
  }
}

/** 階層の読み込みの失敗の形。 */
function readError(e: unknown): ResultError {
  if (e instanceof ReadFailure && e.outcome.reason === 'read') return { kind: 'mesh', reason: 'cloudUnreadable', cause: e.outcome.error.kind };
  return { kind: 'mesh', reason: 'cloudUnreadable', cause: 'invalid' };
}
