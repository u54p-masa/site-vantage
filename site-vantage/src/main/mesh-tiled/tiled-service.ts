// タイル化メッシュの窓口 TiledService(詳細設計 §19.4.1・§19.4.4〜§19.4.7、機能設計 §18.7・§18.9)。mesh-tiled:* の口を受け、計画の控え・実行の状態と世代・
// 作業(作業 ID → 途中の結果の置き場)・錠(持ち主 meshTiled)を持ち、TileScheduler の決めたことを推論の口・MeshService のタイルの実行の控え・置き場への操作に移す。
// 幾何・目録の形・GLB の中身は持たない(tiled-plan・tile-grid・tiled-finish・tiled-repository・tiled-ply に任せる)。
// どの戻りにも置き場のパス・鍵・推論の部品の中のパスを載せない(§19.3.1)。戻りは Result(例外を外へ出さない)。
import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { availableParallelism, freemem } from 'node:os';
import { join } from 'node:path';
import type { FloorView } from '../../shared/bridge-api.ts';
import {
  MESH_BUILD_STAGES,
  MESH_LIMITS,
  MESH_MARK,
  type MeshBuildRequest,
  type MeshPanoramaRef,
  type MeshPanoUses,
  type MeshPointedRecord,
  type MeshProgressStage,
  type MeshReason,
  type MeshStage,
  type MeshStats,
} from '../../shared/mesh-api.ts';
import {
  MESH_TILED_EVENTS,
  MESH_TILED_FORMAT,
  type MeshTiledBuildRequest,
  type MeshTiledChanged,
  type MeshTiledDeleteFacesRequest,
  type MeshTiledExported,
  type MeshTiledExportPlyRequest,
  type MeshTiledLibraryPrepared,
  type MeshTiledLibraryPrepareRequest,
  type MeshTiledNext,
  type MeshTiledNextTile,
  type MeshTiledOpened,
  type MeshTiledPlanned,
  type MeshTiledPlanRequest,
  type MeshTiledPointedRequest,
  type MeshTiledRedoRequest,
  type MeshTiledSaved,
  type MeshTiledSaveRequest,
  type MeshTiledStartRequest,
  type MeshTiledTileAbortRequest,
  type MeshTiledTileChange,
  type MeshTiledTileGlb,
  type MeshTiledTileGlbRequest,
  type MeshTiledWorkSummary,
  type TiledConcurrencyInfo,
  type TiledManifest,
  type TiledPointedRecord,
  type TiledRunState,
  type TiledStats,
  type TiledStopReason,
  type TiledTile,
  type TiledTileFailReason,
  type TiledTileReason,
  countTileStates,
} from '../../shared/mesh-tiled-api.ts';
import { MODEL3D_EVENTS } from '../../shared/model3d-api.ts';
import type { Vec3 } from '../../shared/node-box.ts';
import { type Result, err, ok } from '../../shared/result.ts';
import { buildTileGrid, outputOrigin, tileToSite, type TileBox, type TileFrame } from '../../shared/tile-grid.ts';
import type { CloudVersions } from '../ai/cloud-version.ts';
import type { PanoImage } from '../ai/pano-source.ts';
import { type Capabilities, type InferenceProvider, type JobEvent, checkInputOpen } from '../ai/provider/inference-provider.ts';
import { busyOwner, type RunLock } from '../ai/run-lock.ts';
import { decodeMarks, encodeMarks } from '../mesh/mesh-repository.ts';
import { createMeshInput, sendMeshInput, type MeshInput } from '../mesh/mesh-input.ts';
import { judgeMesh } from '../mesh/mesh-judge.ts';
import { receiveMeshResult } from '../mesh/mesh-output.ts';
import { checkBuildInputs, inferenceConditions } from '../mesh/mesh-plan.ts';
import type { MeshOpenSite, MeshPanoPort, MeshService, MeshServiceDeps, TiledPanoAccess } from '../mesh/mesh-service.ts';
import { MESH_WORK_DIR } from '../mesh/mesh-work.ts';
import { PanoPool } from './pano-pool.ts';
import { finishTile, type TileResultRead } from './tiled-finish.ts';
import { type PlanDataset, type PlanDisk, type PlannedTile, type TiledPlan, planExpired, planTiled, remainingSeconds, replanTiled, selectTilePanoramas, toPlannedDto } from './tiled-plan.ts';
import { exportTiledPly, type TiledPlyFs } from './tiled-ply.ts';
import { runMeshLod, type TiledLodPort } from './tiled-rebuild.ts';
import type { TiledRepository, TiledWorkFiles } from './tiled-repository.ts';
import { type TiledSite, type TiledStore, tiledSiteKey } from './tiled-store.ts';
import { TileScheduler, type SchedulerAction, type SchedulerEvent } from './tile-scheduler.ts';

/** 1 タイルの面張りの時間の上限(§17 の meshBuild と同じ仮置き)。 */
export const TILED_BUILD_TIMEOUT_MS = 60 * 60 * 1000;

/** 開いたサイト(Backend が siteOpen の成功で渡す)。階の読みはオフラインでは PIN の記録から読む。 */
export interface TiledOpenSite extends MeshOpenSite {
  readonly readFloors: () => Promise<Result<readonly FloorView[]>>;
}

export interface TiledBackendHooks {
  siteOpened(site: TiledOpenSite): void;
  siteClosed(): void;
  sessionLost(): void;
}

export type TiledProvider = Pick<InferenceProvider, 'onJob' | 'cancel' | 'result' | 'openInput' | 'sendInputPart' | 'closeInput' | 'resultPart' | 'status'>;

export interface TiledServiceDeps {
  readonly userData: string;
  readonly provider: TiledProvider;
  readonly ai: MeshServiceDeps['ai'];
  readonly lock: RunLock;
  readonly mesh: Pick<MeshService, 'openTileRun' | 'closeTileRun' | 'tileInputs' | 'setTiledResolver'>;
  readonly store: Pick<TiledStore, 'exists' | 'readManifest' | 'writeManifest' | 'writeTileFile' | 'readTileFile' | 'removeTileFiles' | 'writeDeleted' | 'readDeleted' | 'discard' | 'totalBytes'>;
  readonly repository: Pick<TiledRepository, 'save' | 'open' | 'readTileGlb' | 'prepareLibrary' | 'reader'>;
  /** 保存先の 1 ファイルの上限(実行を始めた時点の値を使う)。 */
  readonly maxFileBytes: () => Promise<number>;
  readonly cloudVersions: Pick<CloudVersions, 'compute'>;
  readonly createPano: MeshServiceDeps['createPano'];
  readonly startInference: () => void;
  /** 途中の結果の置き場と推論の部品の一時のドライブの空き。 */
  readonly disk: (caps: Capabilities | null) => Promise<PlanDisk>;
  readonly cores?: () => number;
  readonly freeMemoryBytes?: () => number;
  readonly showSaveDialog: (defaultName: string) => Promise<string | null>;
  /** mesh-tiled:changed・model3d:progress。 */
  readonly send: (channel: string, payload: unknown) => void;
  /** meshLod の口(既定は runMeshLod)。null なら使えない。 */
  readonly lod?: TiledLodPort | null;
  readonly plyFs?: Partial<TiledPlyFs>;
  readonly uuid?: () => string;
  readonly now?: () => Date;
  readonly setTimer?: (fn: () => void, ms: number) => () => void;
  readonly inputPartBytes?: number;
}

interface SiteState extends TiledOpenSite {
  readonly abort: AbortController;
  readonly tiled: TiledSite;
}

/** 作業(作業 ID → 1 サイトの途中の結果の置き場)。 */
interface Work {
  readonly id: string;
  readonly site: SiteState;
  manifest: TiledManifest;
  /** 見比べで受けた指摘の項目(ID → タイルと項目)。 */
  readonly compared: Map<string, TiledPointedRecord>;
  /** 済んだ作業の見比べの写真の準備(色だけ)。 */
  view: MeshPanoPort | null;
}

interface TileInfo {
  readonly planned: PlannedTile;
  tileRunId: string | null;
  dir: string | null;
  input: MeshInput | null;
  request: MeshTiledBuildRequest | null;
  released: boolean;
  jobId: string | null;
  stage: MeshProgressStage | null;
  ratio: number;
  startedAt: number;
  abort: AbortController;
}

type NextOutcome = { readonly kind: 'tile'; readonly tile: string } | { readonly kind: 'end' } | { readonly kind: 'aborted' };

interface Run {
  readonly id: string;
  readonly generation: number;
  readonly work: Work;
  readonly plan: TiledPlan;
  readonly frame: TileFrame;
  readonly scheduler: TileScheduler;
  readonly pool: PanoPool;
  readonly pano: MeshPanoPort;
  readonly caps: Capabilities;
  readonly tier: number;
  readonly images: ReadonlyMap<number, PanoImage>;
  readonly maxFileBytes: number;
  readonly release: () => void;
  readonly abort: AbortController;
  readonly tiles: Map<string, TileInfo>;
  readonly byTileRun: Map<string, string>;
  readonly startedAt: number;
  readonly elapsedBase: number;
  readonly changed: Set<string>;
  /** 済んだタイルの実際の時間 ÷ 見積もり。 */
  readonly ratios: number[];
  waiter: ((o: NextOutcome) => void) | null;
  stopped: boolean;
  stopReason: TiledStopReason | null;
  /** 実行が止まった・終わったとき解ける。 */
  readonly ended: Promise<void>;
  endedResolve: () => void;
  manifestChain: Promise<unknown>;
}

const TERMINAL = new Set<JobEvent['state']>(['done', 'failed', 'cancelled']);
const meshErr = (reason: NonNullable<Parameters<typeof err>[1]>['reason'], extra: { readonly detail?: number } = {}): Result<never> => err('mesh', { reason, ...extra });
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);
const pickStat = (stats: unknown, flat: string, nested: readonly [string, string]): number => {
  if (!isRecord(stats)) return 0;
  if (typeof stats[flat] === 'number') return num(stats[flat]);
  const o = stats[nested[0]];
  return isRecord(o) ? num(o[nested[1]]) : 0;
};

/** 範囲全体の統計(タイルの項目から毎回足し直す。§19.4.6)。 */
export function tiledStats(tiles: readonly TiledTile[], elapsedMs: number): TiledStats {
  const points = { range: 0, box: 0, representatives: 0, filled: 0 };
  const faces = { initial: 0, density: 0, membrane: 0, manual: 0, filled: 0, current: 0 };
  const marks = { far: 0, filled: 0, suspect: 0, pointed: 0 };
  const skipped: Partial<Record<TiledTileReason, number>> = {};
  const failed: Partial<Record<TiledTileReason, number>> = {};
  let durationMs = 0;
  for (const t of tiles) {
    const s = t.stats;
    if (s !== undefined && t.state === 'done') {
      for (const k of Object.keys(points) as (keyof typeof points)[]) points[k] += s.points[k];
      for (const k of Object.keys(faces) as (keyof typeof faces)[]) faces[k] += s.faces[k];
      for (const k of Object.keys(marks) as (keyof typeof marks)[]) marks[k] += s.marks[k];
      durationMs += s.durationMs;
    }
    if (t.reason !== undefined && t.state === 'skipped') skipped[t.reason] = (skipped[t.reason] ?? 0) + 1;
    if (t.reason !== undefined && t.state === 'failed') failed[t.reason] = (failed[t.reason] ?? 0) + 1;
  }
  return { points, faces, marks, counts: countTileStates(tiles), reasons: { skipped, failed }, durationMs, elapsedMs: Math.max(0, Math.round(elapsedMs)) };
}

/** 置き場の書き込みの失敗の理由(空きの不足は disk、他は workWrite)。 */
const storeFailure = (e: unknown): 'disk' | 'workWrite' => ((e as { reason?: unknown } | null)?.reason === 'disk' ? 'disk' : 'workWrite');

/** 保存した結果を開いて変えていない(base があり dirty が偽の)目録か。途中の結果に数えない(機能設計 §18.9.5)。 */
const savedUnchanged = (m: TiledManifest): boolean => m.work?.base !== undefined && !m.work.dirty;

export class TiledService implements TiledBackendHooks {
  readonly #deps: TiledServiceDeps;
  readonly #uuid: () => string;
  readonly #now: () => Date;
  readonly #setTimer: (fn: () => void, ms: number) => () => void;
  #site: SiteState | null = null;
  #state: TiledRunState = 'idle';
  #generation = 0;
  #plan: { readonly plan: TiledPlan; readonly site: SiteState } | null = null;
  #run: Run | null = null;
  #work: Work | null = null;

  constructor(deps: TiledServiceDeps) {
    this.#deps = deps;
    this.#uuid = deps.uuid ?? randomUUID;
    this.#now = deps.now ?? (() => new Date());
    this.#setTimer =
      deps.setTimer ??
      ((fn, ms) => {
        const t = setTimeout(fn, ms);
        return () => clearTimeout(t);
      });
    deps.mesh.setTiledResolver((workId, tile) => this.#panoAccess(workId, tile));
  }

  /** 今の状態(試験の読み)。 */
  state(): TiledRunState {
    return this.#state;
  }

  /** 試験の読み: 今の実行の N・状態ごとの数・実行中のタイル。 */
  runInfo(): { readonly state: TiledRunState; readonly n: number | null; readonly running: readonly string[] } {
    const run = this.#run;
    return { state: this.#state, n: run?.scheduler.n ?? null, running: run === null ? [] : run.scheduler.running().map((r) => r.name) };
  }

  // ---- サイト ----

  siteOpened(site: TiledOpenSite): void {
    this.#dropAll();
    this.#site?.abort.abort();
    this.#site = { ...site, abort: new AbortController(), tiled: { key: tiledSiteKey(site.scope.instanceUrl), siteId: site.scope.siteId } };
  }

  siteClosed(): void {
    this.#dropAll();
    this.#site?.abort.abort();
    this.#site = null;
  }

  sessionLost(): void {
    this.#dropAll();
  }

  /** 終了の前(実行を取り消して paused にし、目録を書く。待たない)。 */
  shutdown(): void {
    this.#dropAll();
  }

  /** 確かめずに取り消して paused にし、表示の作業を閉じる(置き場は残す。§19.4.1 の破棄)。 */
  #dropAll(): void {
    this.#plan = null;
    if (this.#run !== null) this.#beginCancel(this.#run);
    this.#closeWork();
  }

  #closeWork(): void {
    this.#work?.view?.dispose();
    this.#work = null;
  }

  #siteFor(handle: number): SiteState | null {
    return this.#site !== null && this.#site.handle === handle ? this.#site : null;
  }

  #workFor(workId: string): Work | null {
    return this.#work !== null && this.#work.id === workId ? this.#work : null;
  }

  #files(site: SiteState): TiledWorkFiles {
    const s = this.#deps.store;
    const t = site.tiled;
    return {
      writeTileFile: (name, bytes) => s.writeTileFile(t, name, bytes),
      readTileFile: (name) => s.readTileFile(t, name),
      removeTileFiles: (names) => s.removeTileFiles(t, names),
      readDeleted: (tile, gen) => s.readDeleted(t, tile, gen),
      clearDeleted: (tile, gen) => s.writeDeleted(t, tile, gen, []),
      writeManifest: (m) => s.writeManifest(t, m),
    };
  }

  #free(): number {
    return (this.#deps.freeMemoryBytes ?? freemem)();
  }

  #cores(): number {
    return (this.#deps.cores ?? availableParallelism)();
  }

  #lod(): TiledLodPort | null {
    if (this.#deps.lod !== undefined) return this.#deps.lod;
    return (input, signal) => runMeshLod(this.#deps.provider, input, signal, this.#uuid);
  }

  async #capsAndJudge(): Promise<{ caps: Capabilities | null; judge: ReturnType<typeof judgeMesh> }> {
    const caps = await this.#deps.ai.capabilities().catch(() => null);
    const status = this.#deps.ai.status();
    return { caps, judge: judgeMesh({ caps, installed: status.installed, variant: status.mesh.variant }) };
  }

  async #planDatasets(site: SiteState, ids: readonly number[]): Promise<PlanDataset[]> {
    let views: ReturnType<SiteState['source']['datasetViews']>;
    try {
      views = site.source.datasetViews();
    } catch {
      views = [];
    }
    const versions = await this.#deps.cloudVersions.compute(site.scope, site.source, ids.filter((id) => views.some((v) => v.id === id)), site.abort.signal).catch(() => ({}) as Record<string, null>);
    return views.map((v) => ({ id: v.id, name: v.label, streamable: v.streamable, version: (versions as Record<string, PlanDataset['version']>)[String(v.id)] ?? null }));
  }

  // ---- mesh-tiled:plan ----

  async plan(req: MeshTiledPlanRequest): Promise<Result<MeshTiledPlanned>> {
    const site = this.#siteFor(req.handle);
    if (site === null) return err('aborted');
    if (this.#state === 'planning') return meshErr('busy');
    const prev = this.#state;
    this.#plan = null;
    if (prev !== 'running' && prev !== 'cancelling') this.#state = 'planning';
    const restore = (): void => {
      if (this.#state === 'planning') this.#state = prev;
    };
    try {
      const { caps, judge } = await this.#capsAndJudge();
      if (this.#site !== site) return err('aborted');
      if (judge.meshing.usable && caps === null) return meshErr('meshUnsupported');
      const datasets = await this.#planDatasets(site, req.datasets);
      const disk = await this.#deps.disk(caps);
      if (this.#site !== site) return err('aborted');
      const r = await planTiled(req, {
        judge,
        lockOwner: this.#deps.lock.owner(),
        savedCrop: site.crop(),
        readFloors: site.readFloors,
        datasets,
        readImages: async () => {
          const images = await this.#deps.ai.siteImages(site.handle);
          return images.ok ? ok(images.value.values()) : images;
        },
        cores: this.#cores(),
        freeMemory: this.#free(),
        disk,
        now: this.#now().getTime(),
        uuid: this.#uuid,
      });
      if (this.#site !== site) return err('aborted');
      if (!r.ok) return { ok: false, error: r.error };
      this.#plan = { plan: r.plan, site };
      return ok(toPlannedDto(r.plan));
    } finally {
      restore();
    }
  }

  // ---- mesh-tiled:start・resume・redo ----

  async start(req: MeshTiledStartRequest): Promise<Result<{ runId: string }>> {
    const held = this.#plan;
    const site = this.#site;
    if (held === null || site === null || held.plan.planId !== req.planId || held.site !== site) return err('aborted');
    this.#plan = null;
    if (planExpired(held.plan, this.#now().getTime())) return err('aborted');
    if (this.#run !== null) return err('mesh', { reason: 'busy', owner: 'meshTiled' });
    const { stored, pending } = await this.#stored(site);
    if (this.#site !== site) return err('aborted');
    if (pending && !req.discard) return err('conflict');
    const got = this.#deps.lock.acquire('meshTiled');
    if (got === null) return err('mesh', { reason: 'busy', ...busyOwner(this.#deps.lock) });
    const plan = held.plan;
    const manifest = this.#freshManifest(plan);
    return this.#launch(site, plan, manifest, () => got.release(), stored);
  }

  async resume(handle: number): Promise<Result<{ runId: string }>> {
    const site = this.#siteFor(handle);
    if (site === null) return err('aborted');
    if (this.#run !== null) return err('mesh', { reason: 'busy', owner: 'meshTiled' });
    const read = await this.#deps.store.readManifest(site.tiled).catch(() => ({ state: 'corrupt' }) as const);
    if (this.#site !== site) return err('aborted');
    if (read.state === 'none') return err('notFound');
    if (read.state !== 'ok') return err('corrupt');
    const m = read.manifest;
    if (m.work === undefined || m.work.state === 'running') return err('aborted');
    const planned = await this.#replan(site, m);
    if (this.#site !== site) return err('aborted');
    if (!planned.ok) return planned;
    const got = this.#deps.lock.acquire('meshTiled');
    if (got === null) return err('mesh', { reason: 'busy', ...busyOwner(this.#deps.lock) });
    const runSet = new Set(planned.value.runTiles);
    const manifest: TiledManifest = {
      ...m,
      tiles: m.tiles.map((t) => (runSet.has(t.name) && t.state === 'failed' ? stripReason({ ...t, state: 'wait' }) : t)),
      work: { ...m.work, state: 'running', dirty: true, ...(m.work.base === undefined ? {} : { base: m.work.base }) },
    };
    delete (manifest.work as { reason?: unknown }).reason;
    return this.#launch(site, planned.value, manifest, () => got.release(), false);
  }

  async redo(req: MeshTiledRedoRequest): Promise<Result<{ runId: string }>> {
    const w = this.#workFor(req.workId);
    if (w === null || this.#site !== w.site) return err('aborted');
    if (this.#run !== null) return err('mesh', { reason: 'busy', owner: 'meshTiled' });
    const m = w.manifest;
    const byName = new Map(m.tiles.map((t) => [t.name, t]));
    if (!req.tiles.every((n) => byName.has(n))) return err('invalidArgument');
    const edited = req.tiles.filter((n) => (byName.get(n)!.deleted ?? 0) > 0);
    if (edited.length > 0 && !req.discardEdits) return err('conflict');
    const site = w.site;
    const planned = await this.#replan(site, m, { tiles: req.tiles, conditions: req.conditions });
    if (this.#workFor(req.workId) !== w) return err('aborted');
    if (!planned.ok) return planned;
    const got = this.#deps.lock.acquire('meshTiled');
    if (got === null) return err('mesh', { reason: 'busy', ...busyOwner(this.#deps.lock) });
    for (const n of edited) {
      const t = byName.get(n)!;
      await this.#deps.store.writeDeleted(site.tiled, n, t.gen, []).catch(() => undefined);
    }
    const chosen = new Set(req.tiles);
    const { plan: stagePlan, mask, concurrency, threads } = m.conditions;
    const manifest: TiledManifest = {
      ...m,
      conditions: { ...req.conditions, plan: stagePlan, mask, concurrency, threads },
      tiles: m.tiles.map((t) => {
        if (!chosen.has(t.name)) return t;
        const { deleted: _d, ...rest } = t;
        return stripReason({ ...rest, state: 'wait' });
      }),
      work: { state: 'running', dirty: true, ...(m.work?.base === undefined ? {} : { base: m.work.base }) },
    };
    return this.#launch(site, planned.value, manifest, () => got.release(), false);
  }

  /** 目録から計画を組み立て直す(§19.4.2 の再開とやり直しの確かめ)。 */
  async #replan(site: SiteState, m: TiledManifest, opts: { tiles?: readonly string[]; conditions?: MeshTiledRedoRequest['conditions'] } = {}): Promise<Result<TiledPlan>> {
    const { caps, judge } = await this.#capsAndJudge();
    const usable = judge.meshing.usable && caps !== null ? judge : { ...judge, meshing: { usable: false, reason: 'meshUnsupported' as MeshReason } };
    const datasets = await this.#planDatasets(site, m.datasets.map((d) => d.id));
    const disk = await this.#deps.disk(caps);
    const r = replanTiled(m, { judge: usable, datasets, cores: this.#cores(), freeMemory: this.#free(), disk, now: this.#now().getTime(), uuid: this.#uuid }, opts);
    return r.ok ? ok(r.plan) : { ok: false, error: r.error };
  }

  #freshManifest(plan: TiledPlan): TiledManifest {
    const grid = buildTileGrid(plan.range.size, plan.grid.tileSize, plan.grid.overlap);
    const byName = new Map(plan.tiles.map((t) => [t.name, t]));
    const tiles: TiledTile[] = grid.tiles.map((g) => {
      const p = byName.get(g.name)!;
      return { name: g.name, col: g.col, row: g.row, core: g.core, state: p.state, ...(p.reason === undefined ? {} : { reason: p.reason }), gen: 1 };
    });
    const s = this.#deps.ai.status();
    return {
      format: MESH_TILED_FORMAT,
      version: 1,
      range: plan.range,
      grid: plan.grid,
      conditions: { ...plan.conditions, plan: plan.plan, mask: plan.mask, concurrency: plan.concurrency.n, threads: plan.threads },
      datasets: plan.datasets,
      panoramas: plan.panoramas.map((p) => ({ imageId: p.imageId, datasetId: p.datasetId, position: p.position, uses: {} })),
      inference: { variant: s.mesh.variant, form: s.form, version: s.version, models: s.models.map((x) => ({ name: x.id, version: x.licenseName })).slice(0, 32), libs: [] },
      ranAt: this.#now().toISOString(),
      stats: tiledStats(tiles, 0),
      pointed: [],
      tiles,
      work: { state: 'running', dirty: true },
    };
  }

  /** 錠を取った後に実行を始める。失敗は錠を返す。discardFirst なら前の途中の結果を消してから書く。 */
  async #launch(site: SiteState, plan: TiledPlan, manifest: TiledManifest, release: () => void, discardFirst: boolean): Promise<Result<{ runId: string }>> {
    const fail = (r: Result<never>): Result<never> => {
      release();
      return r;
    };
    const caps = await this.#deps.ai.capabilities().catch(() => null);
    if (this.#site !== site) return fail(err('aborted'));
    if (caps === null) return fail(meshErr('inferenceUnavailable'));
    const images = await this.#deps.ai.siteImages(site.handle);
    if (this.#site !== site) return fail(err('aborted'));
    if (!images.ok) return fail(images);
    const maxFileBytes = await this.#deps.maxFileBytes().catch(() => Number.MAX_SAFE_INTEGER);
    if (this.#site !== site) return fail(err('aborted'));
    this.#closeWork();
    try {
      if (discardFirst) await this.#deps.store.discard(site.tiled);
      await this.#deps.store.writeManifest(site.tiled, { ...manifest, stats: tiledStats(manifest.tiles, manifest.stats.elapsedMs) });
    } catch (e) {
      return fail(meshErr(storeFailure(e)));
    }
    if (this.#site !== site) return fail(err('aborted'));
    const runId = this.#uuid();
    const runTiles = new Set(plan.runTiles);
    const byName = new Map(manifest.tiles.map((t) => [t.name, t]));
    const pool = new PanoPool({ userData: this.#deps.userData, runId, uses: new Map(plan.tiles.filter((t) => runTiles.has(t.name)).map((t) => [t.name, t.panoramas])) });
    try {
      await pool.open();
    } catch {
      return fail(meshErr('workWrite'));
    }
    const tier = caps.tier ?? caps.autoTier ?? 1;
    const holesRun = plan.plan.find((p) => p.stage === 'holes')?.state === 'run';
    const pano = this.#deps.createPano({ workDir: pool.panosDir, caps, tier, plan: { mask: plan.mask.state === 'run', depthEstimate: holesRun }, source: site.source });
    const scheduler = new TileScheduler({
      tiles: plan.tiles.map((t) => ({ name: t.name, state: runTiles.has(t.name) ? 'wait' : byName.get(t.name)!.state, hasLevels: byName.get(t.name)!.levels !== undefined, memory: t.memoryBytes })),
      n: plan.concurrency.n,
      freeMemory: this.#free(),
    });
    const work: Work = { id: runId, site, manifest, compared: new Map(), view: null };
    let endedResolve: () => void = () => undefined;
    const ended = new Promise<void>((r) => (endedResolve = r));
    const run: Run = {
      id: runId,
      generation: ++this.#generation,
      work,
      plan,
      frame: { center: plan.range.center, yaw: plan.range.yaw },
      scheduler,
      pool,
      pano,
      caps,
      tier,
      images: images.value,
      maxFileBytes,
      release,
      abort: new AbortController(),
      tiles: new Map(plan.tiles.map((t) => [t.name, newInfo(t)])),
      byTileRun: new Map(),
      startedAt: this.#now().getTime(),
      elapsedBase: manifest.stats.elapsedMs,
      changed: new Set(manifest.tiles.map((t) => t.name)),
      ratios: [],
      waiter: null,
      stopped: false,
      stopReason: null,
      ended,
      endedResolve,
      manifestChain: Promise.resolve(),
    };
    this.#work = work;
    this.#run = run;
    this.#state = 'running';
    try {
      this.#deps.startInference();
    } catch {
      // 起動の失敗は面張りの送りで inferenceDown になる。
    }
    this.#emit(run);
    return ok({ runId });
  }

  // ---- mesh-tiled:next・build・tile-abort ----

  #live(run: Run): boolean {
    return this.#run === run && !run.stopped;
  }

  #handle(run: Run, event: SchedulerEvent): void {
    if (!this.#live(run)) return;
    this.#apply(run, run.scheduler.handle({ ...event, free: this.#free() }));
  }

  async next(runId: string): Promise<Result<MeshTiledNext>> {
    const run = this.#run;
    if (run === null || run.id !== runId || this.#state !== 'running' || run.stopped) return err('aborted');
    if (run.waiter !== null) return err('invalidArgument');
    let resolve: (o: NextOutcome) => void = () => undefined;
    const outcome = new Promise<NextOutcome>((r) => (resolve = r));
    run.waiter = resolve;
    const actions = run.scheduler.handle({ type: 'next', free: this.#free() });
    if (actions.length === 0) {
      run.waiter = null;
      return run.scheduler.phase === 'running' ? err('invalidArgument') : err('aborted');
    }
    this.#apply(run, actions);
    const o = await outcome;
    if (o.kind === 'end') return ok({ end: true });
    if (o.kind === 'aborted' || !this.#live(run)) return err('aborted');
    return this.#giveTile(run, o.tile);
  }

  async #giveTile(run: Run, name: string): Promise<Result<MeshTiledNext>> {
    const info = run.tiles.get(name)!;
    const tileRunId = this.#uuid();
    let dir: string;
    try {
      dir = await run.pool.openTile(tileRunId);
    } catch {
      this.#handle(run, { type: 'stop', reason: 'workWrite' });
      return err('aborted');
    }
    if (!this.#live(run) || run.scheduler.tileState(name) !== 'prepare') return err('aborted');
    info.tileRunId = tileRunId;
    info.dir = dir;
    info.startedAt = this.#now().getTime();
    run.byTileRun.set(tileRunId, name);
    const p = info.planned;
    const pool = run.pool;
    this.#deps.mesh.openTileRun({
      tileRunId,
      dir,
      panoramas: run.plan.panoramas,
      uses: p.panoramas,
      images: run.images,
      pano: run.pano,
      pointsMax: run.caps.limits.meshBuild?.pointsMax ?? Number.MAX_SAFE_INTEGER,
      signal: info.abort.signal,
      onPano: (index, prepared) => {
        if (!('skipped' in prepared)) pool.markGrid(index, prepared.depthSource === 'tile');
      },
      onDepth: (index) => pool.markDepth(index),
    });
    this.#markRunning(run, name);
    const tile: MeshTiledNextTile = {
      name,
      frame: run.frame,
      core: p.core,
      range: p.range,
      tileRunId,
      outputOrigin: outputOrigin(p.core),
      voxelSize: run.plan.conditions.voxelSize,
      plan: run.plan.plan,
      panoramas: p.panoramas.map((i) => ({ imageId: run.plan.panoramas[i]!.imageId, position: run.plan.panoramas[i]!.position, depthReady: pool.depthReady(i) })),
    };
    return ok({ tile });
  }

  /** タイルの実行 ID から今準備中のタイル。 */
  #preparing(run: Run | null, tileRunId: string): { run: Run; name: string; info: TileInfo } | null {
    if (run === null || !this.#live(run) || this.#state !== 'running') return null;
    const name = run.byTileRun.get(tileRunId);
    if (name === undefined || run.scheduler.tileState(name) !== 'prepare') return null;
    return { run, name, info: run.tiles.get(name)! };
  }

  #closeTile(run: Run, info: TileInfo): void {
    if (info.tileRunId === null) return;
    this.#deps.mesh.closeTileRun(info.tileRunId);
    run.byTileRun.delete(info.tileRunId);
  }

  async build(req: MeshTiledBuildRequest): Promise<Result<{ accepted: true }>> {
    const found = this.#preparing(this.#run, req.tileRunId);
    if (found === null) return err('aborted');
    const { run, name, info } = found;
    const inputs = await this.#deps.mesh.tileInputs(req.tileRunId);
    if (inputs === null || this.#preparing(this.#run, req.tileRunId)?.info !== info) return err('aborted');
    this.#closeTile(run, info);
    const buildReq: MeshBuildRequest = { runId: req.tileRunId, representatives: req.representatives, chunks: req.chunks, rangePoints: req.rangePoints, boxPoints: req.boxPoints };
    const check = checkBuildInputs({
      received: { chunks: inputs.chunks, points: inputs.points },
      request: buildReq,
      panoramas: inputs.panoramas.map((s) => (s.state === 'ready' ? { state: 'ready', hasDepth: s.hasDepth } : { state: s.state })),
    });
    if (!check.ok) {
      const reason = check.error.reason;
      if (reason === 'tooFewPoints') this.#handle(run, { type: 'skip', tile: name, reason: 'tooFewPoints' });
      else this.#handle(run, { type: 'fail', tile: name, reason: reason === 'noDepth' ? 'noDepth' : 'buildFailed' });
      return ok({ accepted: true });
    }
    const p = info.planned;
    const o = outputOrigin(p.core);
    const frameL = { origin: tileToSite(o, run.frame), yaw: run.frame.yaw };
    const boxL = (b: TileBox): { center: Vec3; half: Vec3 } => ({
      center: [(b.min[0] + b.max[0]) / 2 - o[0], (b.min[1] + b.max[1]) / 2 - o[1], (b.min[2] + b.max[2]) / 2 - o[2]],
      half: [(b.max[0] - b.min[0]) / 2, (b.max[1] - b.min[1]) / 2, (b.max[2] - b.min[2]) / 2],
    });
    const cond = inferenceConditions(run.plan.conditions, run.plan.threads);
    const used = inputs.panoramas.filter((s): s is Extract<typeof s, { state: 'ready' }> => s.state === 'ready' && s.hasDepth);
    const input = await createMeshInput({
      workDir: info.dir!,
      yaw: frameL.yaw,
      box: boxL(p.core),
      range: boxL(p.range),
      voxel: { size: run.plan.conditions.voxelSize, origin: [0, 0, 0] },
      conditions: { depth: cond.depth, densityPercent: cond.densityPercent, distanceThreshold: cond.distanceThreshold, holeFill: cond.holeFill, threads: cond.threads, seed: cond.seed },
      points: inputs.points,
      panoramas: used.map((s) => ({ index: s.index, position: localOf(frameL, run.plan.panoramas[s.index]!.position), depthSource: s.depthSource, gridPath: s.gridPath })),
      tile: { name, origin: o },
    });
    if (!this.#live(run) || run.scheduler.tileState(name) !== 'prepare') return err('aborted');
    if (!input.ok) {
      this.#handle(run, { type: 'fail', tile: name, reason: 'buildFailed' });
      return ok({ accepted: true });
    }
    if (checkInputOpen(run.caps, { requestId: req.tileRunId, kind: 'meshBuild', header: input.value.header, totalBytes: input.value.totalBytes }) !== null) {
      this.#handle(run, { type: 'fail', tile: name, reason: 'tooManyPoints' });
      return ok({ accepted: true });
    }
    info.input = input.value;
    info.request = req;
    this.#setPanoUses(run, name, used.map((s) => s.index), inputs.panoramas);
    this.#handle(run, { type: 'prepared', tile: name });
    return ok({ accepted: true });
  }

  async tileAbort(req: MeshTiledTileAbortRequest): Promise<Result<void>> {
    const found = this.#preparing(this.#run, req.tileRunId);
    if (found === null) return err('aborted');
    const { run, name, info } = found;
    this.#closeTile(run, info);
    if (req.state === 'skipped') this.#handle(run, { type: 'skip', tile: name, reason: req.reason });
    else this.#handle(run, { type: 'fail', tile: name, reason: (req.reason === 'tooFewPoints' || req.reason === 'noPanoramas' ? 'buildFailed' : req.reason) as TiledTileFailReason, ...(req.cause === undefined ? {} : { cause: req.cause }) });
    return ok(undefined);
  }

  /** 目録の panoramas の uses にタイルの使い道を書く。 */
  #setPanoUses(run: Run, tile: string, used: readonly number[], states: readonly { index: number; state: string; reason?: MeshReason }[]): void {
    const pointing = run.plan.plan.find((p) => p.stage === 'pointing')?.state === 'run';
    const m = run.work.manifest;
    const panoramas = m.panoramas.map((p, index) => {
      const s = states.find((x) => x.index === index);
      if (s === undefined) return p;
      const isUsed = used.includes(index);
      const membrane = isUsed ? { state: 'used' as const } : { state: 'skipped' as const, reason: (s.reason ?? 'noDepthPixels') as MeshReason };
      const uses: MeshPanoUses = { membrane, holes: { state: 'notPlanned' }, pointing: pointing && isUsed ? { state: 'used' } : { state: 'notPlanned' }, depthSource: s.state === 'ready' ? ((s as { depthSource?: 'tile' | 'cloud' }).depthSource ?? null) : null };
      return { ...p, uses: { ...p.uses, [tile]: uses } };
    });
    run.work.manifest = { ...m, panoramas };
  }

  // ---- 行いの写し ----

  #apply(run: Run, actions: readonly SchedulerAction[]): void {
    for (const a of actions) {
      switch (a.type) {
        case 'give':
          this.#resolveNext(run, { kind: 'tile', tile: a.tile });
          break;
        case 'hold':
          break;
        case 'noMore':
          this.#resolveNext(run, { kind: 'end' });
          break;
        case 'submit':
          void this.#submit(run, a.tile);
          break;
        case 'requeue':
          this.#requeue(run, a.tile);
          break;
        case 'settle':
          this.#settle(run, a);
          break;
        case 'reduce':
          this.#emit(run);
          break;
        case 'stop':
          void this.#endRun(run, 'paused', a.reason);
          break;
        case 'end':
          void this.#endRun(run, 'done', null);
          break;
      }
    }
  }

  #resolveNext(run: Run, o: NextOutcome): void {
    const w = run.waiter;
    run.waiter = null;
    w?.(o);
  }

  #markRunning(run: Run, name: string): void {
    run.changed.add(name);
    this.#emit(run);
  }

  /** 準備・待ち・面張りのタイルを待ちに戻す(取り消し・止める失敗・N の減らし)。 */
  #requeue(run: Run, name: string): void {
    const info = run.tiles.get(name)!;
    info.abort.abort();
    if (info.jobId !== null) void this.#deps.provider.cancel(info.jobId).catch(() => undefined);
    this.#closeTile(run, info);
    if (info.released) {
      for (const index of run.pool.reacquire(name)) {
        const p = run.plan.panoramas[index];
        if (p !== undefined) run.pano.forget(p.imageId);
      }
    }
    if (info.tileRunId !== null) void run.pool.removeTile(info.tileRunId);
    run.tiles.set(name, newInfo(info.planned));
    this.#updateTile(run, name, (t) => stripReason({ ...t, state: 'wait' }));
  }

  #settle(run: Run, a: Extract<SchedulerAction, { type: 'settle' }>): void {
    const info = run.tiles.get(a.tile)!;
    if (a.state !== 'done' || a.reason === 'redoFailed') {
      this.#closeTile(run, info);
      if (!info.released) {
        info.released = true;
        void run.pool.release(a.tile);
      }
      if (info.tileRunId !== null) void run.pool.removeTile(info.tileRunId);
    }
    if (a.state === 'done' && a.reason === undefined) {
      // 仕上げの commit で目録を書き終えている。進捗だけを知らせる。
      run.changed.add(a.tile);
      this.#emit(run);
      return;
    }
    this.#updateTile(run, a.tile, (t) => {
      const next: TiledTile = { ...t, state: a.state };
      return a.reason === undefined ? stripReason(next) : { ...next, reason: a.reason };
    });
  }

  #updateTile(run: Run, name: string, f: (t: TiledTile) => TiledTile): void {
    const m = run.work.manifest;
    run.work.manifest = { ...m, tiles: m.tiles.map((t) => (t.name === name ? f(t) : t)) };
    run.changed.add(name);
    void this.#writeRunManifest(run);
  }

  /** 実行の目録を書く(書き込みは順に並べる)。失敗は workWrite・disk で実行を止める。 */
  #writeRunManifest(run: Run, extra?: Partial<TiledManifest>): Promise<void> {
    const write = run.manifestChain.then(async () => {
      const m = run.work.manifest;
      const next: TiledManifest = { ...m, ...extra, stats: tiledStats(m.tiles, run.elapsedBase + (this.#now().getTime() - run.startedAt)) };
      run.work.manifest = next;
      await this.#deps.store.writeManifest(run.work.site.tiled, next);
    });
    run.manifestChain = write.catch(() => undefined);
    return write.then(
      () => this.#emit(run),
      (e) => {
        if (this.#live(run)) this.#handle(run, { type: 'stop', reason: storeFailure(e) });
      },
    );
  }

  // ---- 面張りと仕上げ ----

  async #submit(run: Run, name: string): Promise<void> {
    const info = run.tiles.get(name)!;
    const input = info.input;
    if (input === null) return;
    const signal = info.abort.signal;
    const provider = this.#deps.provider;
    let jobId: string | null = null;
    let ended = false;
    let wake: () => void = () => undefined;
    const off = provider.onJob((e) => {
      if (jobId === null || e.jobId !== jobId || signal.aborted || !this.#live(run)) return;
      if (TERMINAL.has(e.state)) {
        ended = true;
        wake();
        return;
      }
      if (e.stage !== undefined && (MESH_BUILD_STAGES as readonly string[]).includes(e.stage)) {
        info.stage = e.stage as MeshProgressStage;
        info.ratio = Math.min(1, Math.max(0, e.ratio ?? 0));
        this.#emit(run);
      }
    });
    let timedOut = false;
    const stopTimer = this.#setTimer(() => {
      timedOut = true;
      wake();
    }, TILED_BUILD_TIMEOUT_MS);
    const current = (): boolean => !signal.aborted && this.#live(run) && run.tiles.get(name) === info;
    try {
      const sent = await sendMeshInput(provider, this.#uuid(), input, signal, this.#deps.inputPartBytes, (id) => {
        jobId = id;
        info.jobId = id;
      });
      if (!current()) return;
      if (!sent.ok) {
        if (sent.error.reason === 'inferenceDown') this.#handle(run, { type: 'stop', reason: 'inferenceDown' });
        else this.#handle(run, { type: 'fail', tile: name, reason: 'buildFailed' });
        return;
      }
      jobId = sent.value.jobId;
      info.jobId = jobId;
      // 入力を送り終えた: 使うパノラマの数を減らす(0 になった格子と写真を消す)。
      info.released = true;
      for (const index of await run.pool.release(name)) {
        const p = run.plan.panoramas[index];
        if (p !== undefined) run.pano.forget(p.imageId);
      }
      if (!current()) return;
      if (!ended && !timedOut) {
        await new Promise<void>((resolve) => {
          wake = resolve;
          signal.addEventListener('abort', () => resolve(), { once: true });
        });
      }
      if (!current()) return;
      if (timedOut) {
        void provider.cancel(jobId).catch(() => undefined);
        this.#handle(run, { type: 'fail', tile: name, reason: 'timeout' });
        return;
      }
      const result = await provider.result(jobId);
      if (!current()) return;
      if (!result.ok) {
        if (result.failure === 'cancelled') return;
        if (result.failure === 'resource') this.#handle(run, { type: 'resource', tile: name, resource: result.reason === 'disk' ? 'disk' : 'memory' });
        else if (result.failure === 'unavailable' || result.failure === 'badResponse') this.#handle(run, { type: 'stop', reason: 'inferenceDown' });
        else this.#handle(run, { type: 'fail', tile: name, reason: result.reason === 'timeout' ? 'timeout' : result.reason === 'emptyMesh' ? 'emptyMesh' : 'buildFailed' });
        return;
      }
      if (result.kind !== 'meshBuild') {
        this.#handle(run, { type: 'fail', tile: name, reason: 'inferenceResponse' });
        return;
      }
      const path = join(info.dir!, 'result.svf');
      const received = await receiveMeshResult(provider, jobId, result.value, path, signal);
      if (!current()) return;
      if (!received.ok) {
        if (received.error.kind === 'aborted') return;
        this.#handle(run, { type: 'fail', tile: name, reason: 'inferenceResponse' });
        return;
      }
      info.jobId = null;
      this.#handle(run, { type: 'result', tile: name });
      if (run.scheduler.tileState(name) !== 'finish') return;
      await this.#finish(run, name, info, path);
    } catch {
      if (current()) this.#handle(run, { type: 'fail', tile: name, reason: 'buildFailed' });
    } finally {
      off();
      stopTimer();
    }
  }

  /** 仕上げ(取り消しの間も書き終えてから done にする)。 */
  async #finish(run: Run, name: string, info: TileInfo, path: string): Promise<void> {
    const m0 = run.work.manifest;
    const prev = m0.tiles.find((t) => t.name === name)!;
    const gen = prev.levels === undefined ? prev.gen : prev.gen + 1;
    const p = info.planned;
    const outcome = await finishTile(this.#files(run.work.site), {
      name,
      col: prev.col,
      row: prev.row,
      core: prev.core,
      gen,
      origin: outputOrigin(p.core),
      result: path,
      workDir: info.dir,
      maxFileBytes: run.maxFileBytes,
      stats: (read) => this.#tileStats(run, info, read),
      previous: prev.levels === undefined ? null : prev,
      commit: async (tile) => {
        const m = run.work.manifest;
        run.work.manifest = { ...m, tiles: m.tiles.map((t) => (t.name === name ? tile : t)) };
        run.changed.add(name);
        await this.#writeRunManifest(run);
      },
    });
    if (this.#run !== run) return;
    if (outcome.ok) {
      const est = p.prepSec + p.buildSec;
      if (est > 0) run.ratios.push((this.#now().getTime() - info.startedAt) / 1000 / est);
      this.#apply(run, run.scheduler.handle({ type: 'finished', tile: name, free: this.#free() }));
      return;
    }
    if (outcome.reason === 'workWrite' || outcome.reason === 'disk') {
      // 仕上げの失敗は止める途中でも受けるので、タイルを失敗にしてから止める。
      this.#apply(run, run.scheduler.handle({ type: 'fail', tile: name, reason: 'buildFailed', free: this.#free() }));
      this.#handle(run, { type: 'stop', reason: outcome.reason });
      return;
    }
    this.#apply(run, run.scheduler.handle({ type: 'fail', tile: name, reason: outcome.reason, free: this.#free() }));
  }

  #tileStats(run: Run, info: TileInfo, read: TileResultRead): MeshStats {
    const req = info.request!;
    const stats = read.stats;
    const marks = { far: 0, filled: 0, suspect: 0, pointed: 0 };
    for (const b of read.mesh.marks) {
      if (b & MESH_MARK.far) marks.far++;
      if (b & MESH_MARK.filled) marks.filled++;
      if (b & MESH_MARK.suspect) marks.suspect++;
      if (b & MESH_MARK.pointed) marks.pointed++;
    }
    const skippedStages: { stage: MeshStage; reason: MeshReason }[] = [];
    for (const s of run.plan.plan) if (s.state === 'skip') skippedStages.push({ stage: s.stage, reason: s.reason ?? 'conditionOff' });
    const ratio = (v: number): number => Math.min(1, Math.max(0, v));
    return {
      points: { range: req.rangePoints, box: req.boxPoints, representatives: req.representatives, filled: pickStat(stats, 'pointsFilled', ['points', 'filled']) },
      faces: {
        initial: pickStat(stats, 'facesInitial', ['faces', 'initial']),
        density: pickStat(stats, 'facesDensity', ['faces', 'density']),
        membrane: pickStat(stats, 'facesMembrane', ['faces', 'membrane']),
        manual: 0,
        filled: pickStat(stats, 'facesFilled', ['faces', 'filled']),
        current: read.mesh.faces.length / 3,
      },
      marks,
      membrane: { rounds: Math.floor(pickStat(stats, 'membraneRounds', ['membrane', 'rounds'])), visibleRatio: ratio(pickStat(stats, 'visibleRatio', ['membrane', 'visibleRatio'])), undecidedRatio: ratio(pickStat(stats, 'undecidedRatio', ['membrane', 'undecidedRatio'])) },
      skippedStages,
      mask: run.plan.mask.state === 'skip' ? { applied: false, reason: run.plan.mask.reason ?? 'noSam' } : run.pano.stages().mask,
      skippedPanoramas: { membrane: {}, holes: {}, pointing: {} },
      depth: read.depth,
      durationMs: Math.max(0, this.#now().getTime() - info.startedAt),
    };
  }

  // ---- 取り消しと終わり ----

  async cancel(runId: string): Promise<Result<void>> {
    const run = this.#run;
    if (run === null || run.id !== runId || run.stopped || (this.#state !== 'running' && this.#state !== 'cancelling')) return err('aborted');
    this.#beginCancel(run);
    await run.ended;
    return ok(undefined);
  }

  /** 取り消しを始める(仕上げ中のタイルは書き終えてから done。§19.4.6)。 */
  #beginCancel(run: Run): void {
    if (run.stopped || this.#state === 'cancelling') return;
    this.#state = 'cancelling';
    this.#emit(run);
    this.#apply(run, run.scheduler.handle({ type: 'cancel', free: this.#free() }));
  }

  async #endRun(run: Run, state: 'paused' | 'done', reason: TiledStopReason | null): Promise<void> {
    if (run.stopped || this.#run !== run) return;
    run.stopped = true;
    run.stopReason = reason;
    this.#resolveNext(run, state === 'done' ? { kind: 'end' } : { kind: 'aborted' });
    for (const info of run.tiles.values()) {
      info.abort.abort();
      if (info.jobId !== null && state === 'paused') void this.#deps.provider.cancel(info.jobId).catch(() => undefined);
      this.#closeTile(run, info);
    }
    run.abort.abort();
    run.pano.dispose();
    await run.manifestChain;
    const m = run.work.manifest;
    const work = { state, dirty: true, ...(m.work?.base === undefined ? {} : { base: m.work.base }), ...(reason === null ? {} : { reason }) };
    const next: TiledManifest = { ...m, work, stats: tiledStats(m.tiles, run.elapsedBase + (this.#now().getTime() - run.startedAt)) };
    run.work.manifest = next;
    await this.#deps.store.writeManifest(run.work.site.tiled, next).catch(() => undefined);
    await run.pool.dispose();
    run.release();
    if (this.#run === run) {
      this.#run = null;
      this.#state = state;
    }
    this.#emit(run, true);
    run.endedResolve();
  }

  // ---- 知らせ ----

  #emit(run: Run, all = false): void {
    const m = run.work.manifest;
    const names = all ? new Set(m.tiles.map((t) => t.name)) : run.changed;
    const tiles: MeshTiledTileChange[] = m.tiles
      .filter((t) => names.has(t.name))
      .map((t) => ({ name: t.name, state: t.state, ...(t.reason === undefined ? {} : { reason: t.reason }), gen: t.gen, ...(t.stats === undefined ? {} : { stats: t.stats }), ...(t.levels === undefined ? {} : { levels: t.levels }) }));
    run.changed.clear();
    const running = run.stopped
      ? []
      : run.scheduler.running().map((r) => {
          const info = run.tiles.get(r.name)!;
          return { name: r.name, step: r.step, stage: r.step === 'build' ? info.stage : null, ratio: r.step === 'build' ? info.ratio : 0 };
        });
    const remaining = run.plan.tiles.filter((t) => {
      const s = run.scheduler.tileState(t.name);
      return s === 'wait' || s === 'prepare' || s === 'queued' || s === 'build';
    });
    const concurrency: TiledConcurrencyInfo = run.scheduler.reduced ? { n: run.scheduler.n, reduced: 'resource' } : run.plan.concurrency;
    const payload: MeshTiledChanged = {
      workId: run.work.id,
      state: this.#run === run ? this.#state : run.stopReason === null && m.work?.state === 'done' ? 'done' : 'paused',
      ...(run.stopReason === null ? {} : { reason: run.stopReason }),
      tiles,
      stats: tiledStats(m.tiles, run.elapsedBase + (this.#now().getTime() - run.startedAt)),
      running,
      remainingSec: run.stopped ? null : Math.round(remainingSeconds(remaining, run.ratios, run.scheduler.n)),
      concurrency,
    };
    this.#deps.send(MESH_TILED_EVENTS.changed, payload);
  }

  // ---- 途中の結果 ----

  async work(handle: number): Promise<Result<MeshTiledWorkSummary | null>> {
    const site = this.#siteFor(handle);
    if (site === null) return err('aborted');
    const run = this.#run;
    if (run !== null && run.work.site === site) {
      const bytes = await this.#deps.store.totalBytes(site.tiled).catch(() => 0);
      return ok({ state: 'running', counts: countTileStates(run.work.manifest.tiles), bytes, resumable: false });
    }
    const read = await this.#deps.store.readManifest(site.tiled).catch(() => ({ state: 'corrupt' }) as const);
    if (this.#site !== site) return err('aborted');
    if (read.state === 'none') return ok(null);
    if (read.state !== 'ok') return err('corrupt');
    const m = read.manifest;
    if (savedUnchanged(m)) return ok(null);
    const bytes = await this.#deps.store.totalBytes(site.tiled).catch(() => 0);
    const state = m.work?.state ?? 'done';
    let resumable = false;
    let reason: MeshTiledWorkSummary['reason'];
    if (state !== 'running') {
      const r = await this.#replan(site, m);
      if (this.#site !== site) return err('aborted');
      resumable = r.ok;
      if (!r.ok && r.error.kind === 'mesh' && r.error.reason !== undefined) reason = r.error.reason as MeshTiledWorkSummary['reason'];
    }
    return ok({ state, counts: countTileStates(m.tiles), bytes, ...(m.work?.base === undefined ? {} : { base: m.work.base }), resumable, ...(reason === undefined ? {} : { reason }) });
  }

  /**
   * 置き場があるか(stored)と、それが途中の結果か(pending)。保存した結果を開いて変えていない置き場(base があり dirty が偽)は
   * 保存した結果そのものなので途中の結果に数えない(機能設計 §18.9.5。確かめずに捨ててよく、残っても起動のときの片付けが消す)。
   */
  async #stored(site: SiteState): Promise<{ stored: boolean; pending: boolean }> {
    const stored = await this.#deps.store.exists(site.tiled).catch(() => false);
    if (!stored) return { stored, pending: false };
    const read = await this.#deps.store.readManifest(site.tiled).catch(() => ({ state: 'corrupt' }) as const);
    return { stored, pending: !(read.state === 'ok' && savedUnchanged(read.manifest)) };
  }

  async openWork(handle: number): Promise<Result<MeshTiledOpened>> {
    const site = this.#siteFor(handle);
    if (site === null) return err('aborted');
    if (this.#run !== null) return err('mesh', { reason: 'busy', owner: 'meshTiled' });
    const read = await this.#deps.store.readManifest(site.tiled).catch(() => ({ state: 'corrupt' }) as const);
    if (this.#site !== site) return err('aborted');
    if (read.state === 'none') return err('notFound');
    if (read.state !== 'ok') return err('corrupt');
    return ok(this.#openAs(site, read.manifest));
  }

  async load(handle: number, resultId: string, discard: boolean): Promise<Result<MeshTiledOpened>> {
    const site = this.#siteFor(handle);
    if (site === null) return err('aborted');
    if (this.#run !== null) return err('mesh', { reason: 'busy', owner: 'meshTiled' });
    const { stored, pending } = await this.#stored(site);
    if (pending && !discard) return err('conflict');
    this.#closeWork();
    try {
      if (stored) await this.#deps.store.discard(site.tiled);
    } catch (e) {
      return meshErr(storeFailure(e));
    }
    const r = await this.#deps.repository.open(site.scope, resultId, this.#files(site));
    if (this.#site !== site) return err('aborted');
    if (!r.ok) return r;
    return ok(this.#openAs(site, r.value));
  }

  #openAs(site: SiteState, manifest: TiledManifest): MeshTiledOpened {
    this.#closeWork();
    const work: Work = { id: this.#uuid(), site, manifest, compared: new Map(), view: null };
    this.#work = work;
    if (this.#state === 'idle') this.#state = manifest.work?.state === 'paused' ? 'paused' : 'done';
    return { workId: work.id, manifest };
  }

  // ---- タイルの GLB・面の削除・指摘 ----

  async tileGlb(req: MeshTiledTileGlbRequest): Promise<Result<MeshTiledTileGlb>> {
    const w = this.#workFor(req.workId);
    if (w === null) return err('aborted');
    const r = await this.#deps.repository.readTileGlb(w.site.scope, w.manifest, this.#files(w.site), req.tile, req.level);
    return this.#workFor(req.workId) === w ? r : err('aborted');
  }

  async deleteFaces(req: MeshTiledDeleteFacesRequest): Promise<Result<void>> {
    const w = this.#workFor(req.workId);
    if (w === null) return err('aborted');
    if (this.#run?.work === w) return err('mesh', { reason: 'busy', owner: 'meshTiled' });
    const t = w.manifest.tiles.find((x) => x.name === req.tile);
    if (t === undefined || t.state !== 'done' || t.levels === undefined) return err('invalidArgument');
    if (req.deleted.some((f) => f >= t.levels![0].faces)) return err('invalidArgument');
    try {
      await this.#deps.store.writeDeleted(w.site.tiled, t.name, t.gen, req.deleted);
      const m = w.manifest;
      const next: TiledManifest = {
        ...m,
        tiles: m.tiles.map((x) => (x.name === t.name ? (req.deleted.length === 0 ? omitDeleted(x) : { ...x, deleted: req.deleted.length }) : x)),
        work: { ...(m.work ?? { state: 'done' }), dirty: true },
      };
      await this.#deps.store.writeManifest(w.site.tiled, next);
      w.manifest = next;
    } catch (e) {
      return meshErr(storeFailure(e));
    }
    return ok(undefined);
  }

  async pointed(req: MeshTiledPointedRequest): Promise<Result<void>> {
    const w = this.#workFor(req.workId);
    if (w === null) return err('aborted');
    const t = w.manifest.tiles.find((x) => x.name === req.tile);
    if (t === undefined || t.state !== 'done' || t.levels === undefined) return err('invalidArgument');
    const faces = t.levels[0].faces;
    if (req.items.some((i) => i.faces.some((f) => f >= faces))) return err('invalidArgument');
    const items = req.items.filter((i) => w.compared.get(i.id)?.tile === req.tile);
    if (items.length === 0) return ok(undefined);
    let marksEntry = t.marks;
    if (t.marks !== undefined && t.src !== 'base') {
      try {
        const decoded = decodeMarks(await this.#deps.store.readTileFile(w.site.tiled, t.marks.file));
        if (decoded === null || decoded.marks.length !== faces) return err('corrupt');
        const marks = decoded.marks.slice();
        for (const i of items) for (const f of i.faces) marks[f] = marks[f]! | MESH_MARK.pointed;
        const bytes = encodeMarks(marks, decoded.distances, [...decoded.pointed, ...items.map((i) => i.faces)]);
        await this.#deps.store.writeTileFile(w.site.tiled, t.marks.file, bytes);
        marksEntry = { file: t.marks.file, bytes: bytes.byteLength };
      } catch (e) {
        return meshErr(storeFailure(e));
      }
    }
    if (this.#workFor(req.workId) !== w) return err('aborted');
    const records = items.map((i) => w.compared.get(i.id)!);
    const m = w.manifest;
    const next: TiledManifest = {
      ...m,
      pointed: [...(m.pointed ?? []), ...records],
      tiles: m.tiles.map((x) => (x.name === t.name && marksEntry !== undefined ? { ...x, marks: marksEntry } : x)),
    };
    w.manifest = next;
    const run = this.#run;
    if (run !== null && run.work === w) {
      run.changed.add(t.name);
      await this.#writeRunManifest(run);
    } else {
      await this.#deps.store.writeManifest(w.site.tiled, next).catch(() => undefined);
    }
    return ok(undefined);
  }

  /** MeshService の見比べの口が作業 ID とタイルの名前で引くもの。 */
  #panoAccess(workId: string, tile: string): TiledPanoAccess | 'badTile' | null {
    const w = this.#workFor(workId);
    if (w === null) return null;
    const m = w.manifest;
    const t = m.tiles.find((x) => x.name === tile);
    if (t === undefined) return 'badTile';
    const frame: TileFrame = { center: m.range.center, yaw: m.range.yaw };
    const grid = buildTileGrid(m.range.size, m.grid.tileSize, m.grid.overlap);
    const g = grid.tiles.find((x) => x.name === tile)!;
    const panoramas: MeshPanoramaRef[] = m.panoramas.map((p) => ({ imageId: p.imageId, datasetId: p.datasetId, position: p.position }));
    const uses = selectTilePanoramas(panoramas, frame, g);
    const live = (): boolean => this.#workFor(workId) === w;
    const site = w.site;
    return {
      panoramas,
      uses,
      tier: this.#run?.work === w ? this.#run.tier : 1,
      signal: this.#run?.work === w ? this.#run.abort.signal : site.abort.signal,
      live,
      pano: async () => {
        const run = this.#run;
        if (run !== null && run.work === w && !run.stopped) return run.pano;
        if (w.view !== null) return w.view;
        const caps = await this.#deps.ai.capabilities().catch(() => null);
        const dir = join(this.#deps.userData, MESH_WORK_DIR, this.#uuid());
        try {
          await mkdir(dir, { recursive: true });
        } catch {
          return null;
        }
        if (!live()) return null;
        w.view = this.#deps.createPano({
          workDir: dir,
          caps: caps ?? { requestKinds: [], methods: [], limits: { faceSizeMax: 0, facesPerJobMax: 0, wordMax: 0, sentenceMax: 0, readTextLongSideMax: 0 } },
          tier: 1,
          plan: { mask: false, depthEstimate: false },
          source: site.source,
        });
        return w.view;
      },
      image: async (imageId) => {
        const run = this.#run;
        const fromRun = run !== null && run.work === w ? run.images.get(imageId) : undefined;
        if (fromRun !== undefined) return fromRun;
        const images = await this.#deps.ai.siteImages(site.handle);
        return images.ok ? (images.value.get(imageId) ?? null) : null;
      },
      onCompared: (name, records: readonly MeshPointedRecord[]) => {
        for (const r of records) w.compared.set(r.id, { ...r, tile: name });
      },
    };
  }

  // ---- 保存・登録・PLY・捨てる ----

  async save(req: MeshTiledSaveRequest): Promise<Result<MeshTiledSaved>> {
    const w = this.#workFor(req.workId);
    if (w === null) return err('aborted');
    if (this.#run?.work === w) return err('mesh', { reason: 'busy', owner: 'meshTiled' });
    const r = await this.#deps.repository.save({ scope: w.site.scope, manifest: w.manifest, files: this.#files(w.site), name: req.name, overwrite: req.overwrite, lod: this.#lod() });
    if (this.#workFor(req.workId) !== w) return err('aborted');
    if (!r.ok) return r;
    const v = r.value;
    if (v.state === 'saved') {
      w.manifest = { ...v.manifest, name: req.name };
      return ok({ state: 'saved', resultId: v.resultId, version: v.version, manifest: w.manifest });
    }
    return ok(v);
  }

  async libraryPrepare(req: MeshTiledLibraryPrepareRequest): Promise<Result<MeshTiledLibraryPrepared>> {
    const w = this.#workFor(req.workId);
    if (w === null) return err('aborted');
    if (this.#run?.work === w) return err('mesh', { reason: 'busy', owner: 'meshTiled' });
    const r = await this.#deps.repository.prepareLibrary({
      scope: w.site.scope,
      manifest: w.manifest,
      files: this.#files(w.site),
      name: w.manifest.name ?? 'tiles',
      opId: req.opId as Parameters<TiledRepository['prepareLibrary']>[0]['opId'],
      lod: this.#lod(),
      onProgress: (done, total) => this.#deps.send(MODEL3D_EVENTS.progress, { opId: req.opId, done, total }),
    });
    if (this.#workFor(req.workId) !== w) return err('aborted');
    if (!r.ok) return r;
    if (r.value.state === 'tooLarge') return meshErr('tooLarge');
    w.manifest = r.value.manifest;
    return ok({ fileName: r.value.fileName, files: r.value.files, bytes: r.value.bytes });
  }

  async exportPly(req: MeshTiledExportPlyRequest): Promise<Result<MeshTiledExported>> {
    const w = this.#workFor(req.workId);
    if (w === null) return err('aborted');
    const files = this.#files(w.site);
    return exportTiledPly(
      {
        showSaveDialog: this.#deps.showSaveDialog,
        read: this.#deps.repository.reader(w.site.scope, w.manifest, files),
        readDeleted: files.readDeleted,
        lodAvailable: this.#lod() !== null,
        ...(this.#deps.plyFs === undefined ? {} : { fs: this.#deps.plyFs }),
      },
      { manifest: w.manifest, tile: req.tile, warned: req.warned, name: w.manifest.name ?? 'mesh-tiled' },
    );
  }

  async discard(workId: string): Promise<Result<void>> {
    const w = this.#workFor(workId);
    if (w === null) return err('aborted');
    if (this.#run?.work === w) return err('mesh', { reason: 'busy', owner: 'meshTiled' });
    this.#closeWork();
    try {
      await this.#deps.store.discard(w.site.tiled);
    } catch (e) {
      return meshErr(storeFailure(e));
    }
    if (this.#run === null) this.#state = 'idle';
    return ok(undefined);
  }
}

function newInfo(planned: PlannedTile): TileInfo {
  return { planned, tileRunId: null, dir: null, input: null, request: null, released: false, jobId: null, stage: null, ratio: 0, startedAt: 0, abort: new AbortController() };
}

function stripReason(t: TiledTile): TiledTile {
  if (t.reason === undefined) return t;
  const { reason: _r, ...rest } = t;
  return rest;
}

function omitDeleted(t: TiledTile): TiledTile {
  const { deleted: _d, ...rest } = t;
  return rest;
}

/** サイト座標 → タイルのフレーム L(原点は o_t のサイト座標)。 */
function localOf(frame: { origin: Vec3; yaw: number }, p: Vec3): Vec3 {
  const dx = p[0] - frame.origin[0];
  const dy = p[1] - frame.origin[1];
  const c = Math.cos(frame.yaw);
  const s = Math.sin(frame.yaw);
  return [c * dx + s * dy, -s * dx + c * dy, p[2] - frame.origin[2]];
}

