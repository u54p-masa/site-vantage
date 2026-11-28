// メッシュ化の窓口 MeshService(詳細設計 §17.4.1・§17.4.5、機能設計 §16.7・§16.10)。mesh:* の口を受け、実行の状態と世代・実行 ID・
// 作業(作業 ID → 置き場・正のメッシュ・使ったパノラマ・指摘の列・記録の材料)・実行の錠を持ち、パノラマの準備・送り・結果の受け取りを段取りする。
// 点の解釈・幾何・GLB の中身は持たない(mesh-pano・mesh-input・mesh-output・mesh-arrays・mesh-glb・mesh-ply・mesh-repository に任せる)。
// どの戻りにもファイルのパス・鍵・ポート・推論の部品の中のパスを載せない(§17.3.1)。戻りは Result(例外を外へ出さない)。
import { randomUUID } from 'node:crypto';
import { appendFile } from 'node:fs/promises';
import { cpus, freemem } from 'node:os';
import { join } from 'node:path';
import type { AiStatus, CloudVersion } from '../../shared/ai-api.ts';
import type { FloorView } from '../../shared/bridge-api.ts';
import type { CropBox } from '../../shared/crop.ts';
import {
  MESH_BUILD_STAGES,
  MESH_EVENTS,
  MESH_FACE_COUNT,
  MESH_FACE_SIZE,
  MESH_LIMITS,
  MESH_MARK,
  MESH_STOP_REASONS,
  type AiMeshStatus,
  type MeshBuildRequest,
  type MeshBuilt,
  type MeshCompareRequest,
  type MeshCompared,
  type MeshConditions,
  type MeshListItem,
  type MeshLoaded,
  type MeshMaskPlan,
  type MeshPanoDepthRequest,
  type MeshPanoPrepared,
  type MeshPanoRequest,
  type MeshPanoUse,
  type MeshPanoramaRecord,
  type MeshPanoramaRef,
  type MeshPlanItem,
  type MeshPointedFaces,
  type MeshPointedItem,
  type MeshPointedRecord,
  type MeshPointsRequest,
  type MeshPrepareRequest,
  type MeshPrepared,
  type MeshProgress,
  type MeshReason,
  type MeshReasonCounts,
  type MeshRecord,
  type MeshSaveRequest,
  type MeshSaved,
  type MeshStage,
  type MeshStats,
} from '../../shared/mesh-api.ts';
import { type MeshBoxL, type MeshFrame, boxInLocal, expandBox, frameOfBox, siteToLocal } from '../../shared/mesh-box.ts';
import { type Result, err, ok } from '../../shared/result.ts';
import type { CloudVersionSource, CloudVersions } from '../ai/cloud-version.ts';
import type { PanoImage, PanoSourcePort } from '../ai/pano-source.ts';
import { type Capabilities, type InferenceProvider, type JobEvent, type JobRequest, type JobResult, type MeshCompareValue, checkInputOpen } from '../ai/provider/inference-provider.ts';
import { busyOwner, type RunLock } from '../ai/run-lock.ts';
import type { PlacementScope } from '../model3d/storage-provider.ts';
import { type MeshArrays, compactMesh, faceCount, readMeshFile, writeMeshFile } from './mesh-arrays.ts';
import { writeMeshGlb } from './mesh-glb.ts';
import { createMeshInput, sendMeshInput } from './mesh-input.ts';
import { judgeMesh } from './mesh-judge.ts';
import { readMeshResult, receiveMeshResult } from './mesh-output.ts';
import type { MeshPanoDeps, MeshPanoPreparer, MeshPanoState } from './mesh-pano.ts';
import {
  checkBuildInputs,
  checkDisk,
  checkMemory,
  estimateDiskBytes,
  estimateMemoryBytes,
  estimateRepresentatives,
  inferenceConditions,
  planStages,
  resolveDepth,
  selectPanoramas,
} from './mesh-plan.ts';
import { exportMeshPly } from './mesh-ply.ts';
import type { MeshRecordBase, MeshRepository } from './mesh-repository.ts';
import type { MeshWork } from './mesh-work.ts';
import { resolveFloorRange } from '../mesh-tiled/tiled-plan.ts';

/** mesh:build の処理の時間の上限(仮置き。機能設計 §16.3.4・§16.11 で決め直す)。 */
export const MESH_BUILD_TIMEOUT_MS = 60 * 60 * 1000;
/** 指摘の段階で mesh:compare-pano が来なくなってから実行を終える時間(renderer の失敗で錠を持ち続けないため)。 */
export const MESH_COMPARE_IDLE_MS = 10 * 60 * 1000;
/** 2 つの値が同じとみなす幅(クロップの保存の行との照合。§17.4.1)。 */
const BOX_EPS = 1e-9;

export type MeshState = 'idle' | 'preparing' | 'reading' | 'building' | 'comparing' | 'done';

/** 使うパノラマの準備の口(MeshPanoPreparer の使う部分)。 */
export type MeshPanoPort = Pick<MeshPanoPreparer, 'prepare' | 'addCloudDepth' | 'states' | 'stages' | 'readJpeg' | 'photoFaces' | 'forget' | 'cancel' | 'dispose'>;

/**
 * タイルの実行の控え(詳細設計 §19.4.1・§19.1.5)。TiledService が mesh-tiled:next でタイルを渡すときに開き、build・tile-abort・取り消しで閉じる。
 * 開いている間だけ mesh:pano・mesh:pano-depth・mesh:points がそのタイルの実行 ID を受ける。錠と MeshService の状態はこの控えでは扱わない。
 */
export interface TileRunSpec {
  readonly tileRunId: string;
  /** タイルの作業の置き場(points.f32・colors.u8 を置く)。 */
  readonly dir: string;
  /** 計画の使うパノラマ(番号は計画の番号。格子の名前 pano-<n> に使う)。 */
  readonly panoramas: readonly MeshPanoramaRef[];
  /** このタイルが使うパノラマの番号。 */
  readonly uses: readonly number[];
  readonly images: ReadonlyMap<number, PanoImage>;
  /** 実行で 1 つのパノラマの準備(格子の置き場は pano-pool の panos/)。 */
  readonly pano: MeshPanoPort;
  /** 代表の点の数の上限。 */
  readonly pointsMax: number;
  readonly signal: AbortSignal;
  /** mesh:pano で格子を作った(使い回しの答えも含む)。 */
  readonly onPano?: (index: number, prepared: MeshPanoPrepared) => void;
  /** mesh:pano-depth で点群の奥行きを書いた。 */
  readonly onDepth?: (index: number) => void;
}

/** タイルの入力の数え(build の照合に使う)。 */
export interface TileRunInputs {
  readonly chunks: number;
  readonly points: number;
  readonly panoramas: readonly MeshPanoState[];
}

/** タイル化の作業のパノラマ(mesh:compare-pano・mesh:pano-image を作業 ID とタイルの名前で指すとき。§19.1.5)。 */
export interface TiledPanoAccess {
  readonly panoramas: readonly MeshPanoramaRef[];
  /** タイルが使うパノラマの番号。 */
  readonly uses: readonly number[];
  /** 写真を持つパノラマの準備(実行中は実行のもの、済んだ作業では色だけの準備)。 */
  pano(): Promise<MeshPanoPort | null>;
  image(imageId: number): Promise<PanoImage | null>;
  readonly tier: number;
  readonly signal: AbortSignal;
  live(): boolean;
  /** 指摘の項目を受けた(mesh-tiled:pointed が面の番号を足す)。 */
  onCompared(tile: string, items: readonly MeshPointedRecord[]): void;
}

/** 作業 ID とタイルの名前を引く(今の作業でなければ null、作業にタイルが無ければ badTile)。 */
export type TiledPanoResolver = (workId: string, tile: string) => TiledPanoAccess | 'badTile' | null;

/** 開いたサイト(Backend が siteOpen の成功で渡す)。 */
export interface MeshOpenSite {
  readonly handle: number;
  readonly scope: PlacementScope;
  readonly source: PanoSourcePort & CloudVersionSource;
  /** そのサイトの保存したクロップの箱(無ければ null。§17.4.1)。 */
  readonly crop: () => CropBox | null;
  /** 階の列を読む(箱の出どころが階のときだけ。§17.4.1)。 */
  readonly readFloors: () => Promise<Result<readonly FloorView[]>>;
}

/** Backend(ipc.ts)が呼ぶ口。 */
export interface MeshBackendHooks {
  siteOpened(site: MeshOpenSite): void;
  /** site:close・インスタンスの選択の変更。 */
  siteClosed(): void;
  /** ログアウト・更新の拒否。 */
  sessionLost(): void;
}

export interface MeshServiceDeps {
  readonly provider: Pick<InferenceProvider, 'submit' | 'onJob' | 'cancel' | 'result' | 'openInput' | 'sendInputPart' | 'closeInput' | 'resultPart'>;
  /** AiService の状態・能力・画像の一覧の控え。 */
  readonly ai: { status(): AiStatus; capabilities(): Promise<Capabilities | null>; siteImages(handle: number): Promise<Result<ReadonlyMap<number, PanoImage>>> };
  readonly lock: RunLock;
  readonly work: Pick<MeshWork, 'create' | 'startRemove' | 'dirOf'>;
  readonly repository: Pick<MeshRepository, 'list' | 'load' | 'save' | 'remove'>;
  readonly cloudVersions: Pick<CloudVersions, 'compute'>;
  /** パノラマの準備を 1 つの作業ごとに作る(既定は MeshPanoPreparer。provider・source・createWorker は main.ts が閉じ込める)。 */
  readonly createPano: (spec: Pick<MeshPanoDeps, 'workDir' | 'caps' | 'tier' | 'plan' | 'source'>) => MeshPanoPort;
  /** 推論の部品が止まっていれば起動を始める(待たない)。 */
  readonly startInference: () => void;
  /** 作業の置き場のドライブの空き(バイト)。 */
  readonly freeDiskBytes: () => Promise<number>;
  readonly freeMemoryBytes?: () => number;
  readonly threads?: () => number;
  /** PLY の保存のダイアログ(選んだパスか、取りやめなら null)。 */
  readonly showSaveDialog: (defaultName: string) => Promise<string | null>;
  /** mesh:progress。 */
  readonly send: (channel: string, payload: MeshProgress) => void;
  readonly uuid?: () => string;
  readonly now?: () => Date;
  readonly setTimer?: (fn: () => void, ms: number) => () => void;
  /** 入力の塊の大きさ(試験で小さくする。既定は mesh-input.ts の 32 MiB)。 */
  readonly inputPartBytes?: number;
}

interface SiteState extends MeshOpenSite {
  readonly abort: AbortController;
}

/** 作業(実行の作業と、画面に出している作業の 2 つまで。§17.2.5)。 */
interface Work {
  readonly id: string;
  readonly dir: string;
  readonly box: CropBox;
  readonly frame: MeshFrame;
  readonly boxL: MeshBoxL;
  readonly range: MeshBoxL;
  readonly conditions: MeshConditions;
  depth: { value: number; auto: boolean };
  readonly panoramas: readonly MeshPanoramaRef[];
  readonly images: ReadonlyMap<number, PanoImage>;
  readonly datasets: readonly { readonly id: number; readonly name: string }[];
  readonly plan: readonly MeshPlanItem[];
  readonly mask: MeshMaskPlan;
  pano: MeshPanoPort | null;
  // 読み取り
  nextSeq: number;
  points: number;
  pointsChain: Promise<unknown>;
  // 結果
  mesh: MeshArrays | null;
  pointed: MeshPointedRecord[];
  pointedFaces: MeshPointedFaces[];
  panoRecords: MeshPanoramaRecord[];
  stats: MeshStats | null;
  versions: Readonly<Record<string, CloudVersion | null>>;
  ranAt: string;
  inference: MeshRecord['inference'] | null;
  /** 開き直した・保存した記録(保存の材料)。 */
  record: MeshRecord | null;
  /** 指摘の残り(使ったパノラマの画像 ID)と飛ばした理由。 */
  comparePending: Set<number>;
  pointingSkipped: MeshReason | null;
  pointingFailures: Partial<Record<MeshReason, number>>;
}

interface Run {
  readonly id: string;
  readonly generation: number;
  readonly work: Work;
  readonly abort: AbortController;
  readonly release: () => void;
  readonly caps: Capabilities;
  readonly tier: number;
  readonly startedAt: number;
  readonly handle: number;
  jobId: string | null;
  compareTimer: (() => void) | null;
}

interface TileCtl extends TileRunSpec {
  nextSeq: number;
  points: number;
  pointsChain: Promise<unknown>;
}

/** gpu のジョブの持ち手(§17 の実行か、タイル化の作業)。 */
interface JobHolder {
  readonly signal: AbortSignal;
  setJob(jobId: string | null): void;
}

const TERMINAL = new Set<JobEvent['state']>(['done', 'failed', 'cancelled']);
const STOP_REASONS = new Set<string>(MESH_STOP_REASONS);
const FACE_SKIP: Readonly<Record<string, MeshReason>> = { badFormat: 'faceFormat', timeout: 'faceTimeout', modelFailed: 'faceModel' };
const meshErr = (reason: MeshReason, extra: { readonly detail?: number } = {}): Result<never> => err('mesh', { reason, ...extra });
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);

/** 推論の部品の統計を緩く読む(平らなキーか、入れ子のキー)。無い数は 0。 */
function pick(stats: unknown, flat: string, nested: readonly [string, string]): number {
  if (!isRecord(stats)) return 0;
  const a = num(stats[flat]);
  if (a !== null) return a;
  const o = stats[nested[0]];
  return isRecord(o) ? (num(o[nested[1]]) ?? 0) : 0;
}

/** 推論の部品のパノラマの使い方の 1 つ(used・ok は used、skipped は理由付き、他は無し)。 */
function readUse(v: unknown): MeshPanoUse | null {
  const state = isRecord(v) ? v['state'] : v;
  if (state === 'used' || state === 'ok') return { state: 'used' };
  if (state === 'notPlanned') return { state: 'notPlanned' };
  if (state === 'skipped' && isRecord(v) && typeof v['reason'] === 'string') return { state: 'skipped', reason: v['reason'] as MeshReason };
  return null;
}

/** ライブラリの名前と版(配列 {name, version} か、名前 → 版の表)。 */
function readLibs(v: unknown): { name: string; version: string }[] {
  const out: { name: string; version: string }[] = [];
  const add = (name: unknown, version: unknown): void => {
    if (typeof name === 'string' && typeof version === 'string' && name.length <= 256 && version.length <= 256 && out.length < 32) out.push({ name, version });
  };
  if (Array.isArray(v)) for (const x of v) if (isRecord(x)) add(x['name'], x['version']);
  if (isRecord(v)) for (const [k, x] of Object.entries(v)) add(k, x);
  return out;
}

const bump = (counts: Partial<Record<MeshReason, number>>, reason: MeshReason | undefined): void => {
  if (reason !== undefined) counts[reason] = (counts[reason] ?? 0) + 1;
};

export class MeshService implements MeshBackendHooks {
  readonly #deps: MeshServiceDeps;
  readonly #uuid: () => string;
  readonly #now: () => Date;
  readonly #setTimer: (fn: () => void, ms: number) => () => void;
  #site: SiteState | null = null;
  #state: MeshState = 'idle';
  #generation = 0;
  #run: Run | null = null;
  /** 画面に出している作業(実行の結果か、開き直した結果)。 */
  #shown: Work | null = null;
  /** タイルの実行の控え(タイルの実行 ID → 控え。§19.4.1)。 */
  readonly #tiles = new Map<string, TileCtl>();
  #tiled: TiledPanoResolver | null = null;

  constructor(deps: MeshServiceDeps) {
    this.#deps = deps;
    this.#uuid = deps.uuid ?? randomUUID;
    this.#now = deps.now ?? (() => new Date());
    this.#setTimer =
      deps.setTimer ??
      ((fn, ms) => {
        const t = setTimeout(fn, ms);
        return () => clearTimeout(t);
      });
  }

  /** 今の状態(試験と test-hooks の読み)。 */
  state(): MeshState {
    return this.#state;
  }

  // ---- サイト(Backend の口) ----

  siteOpened(site: MeshOpenSite): void {
    this.#dropAll();
    this.#site?.abort.abort();
    this.#site = { ...site, abort: new AbortController() };
  }

  siteClosed(): void {
    this.#dropAll();
    this.#site?.abort.abort();
    this.#site = null;
  }

  sessionLost(): void {
    this.#dropAll();
  }

  /** 終了の前(実行を取り消して作業を捨てる)。 */
  shutdown(): void {
    this.#dropAll();
  }

  #siteFor(handle: number): SiteState | null {
    return this.#site !== null && this.#site.handle === handle ? this.#site : null;
  }

  /** 実行を取り消し、出している作業も捨てる。 */
  #dropAll(): void {
    if (this.#run !== null) this.#stopRun(this.#run);
    if (this.#shown !== null) this.#discardWork(this.#shown);
    this.#shown = null;
    this.#state = 'idle';
  }

  #discardWork(w: Work): void {
    w.pano?.dispose();
    w.pano = null;
    this.#deps.work.startRemove(w.id);
  }

  /** 実行を止める(取り消し・止める失敗)。世代を進め、取得・ジョブを切り、錠を返し、作業の置き場を消し始める(終わりを待たない)。 */
  #stopRun(run: Run): void {
    if (this.#run !== run) return;
    this.#run = null;
    this.#generation++;
    run.abort.abort();
    run.compareTimer?.();
    run.work.pano?.cancel();
    if (run.jobId !== null) void this.#deps.provider.cancel(run.jobId).catch(() => undefined);
    run.release();
    this.#discardWork(run.work);
    this.#state = this.#shown !== null ? 'done' : 'idle';
  }

  /** 実行を止める失敗を返す。 */
  #fail(run: Run, result: Result<never>): Result<never> {
    this.#stopRun(run);
    return result;
  }

  #current(runId: string, states: readonly MeshState[]): Run | null {
    const run = this.#run;
    return run !== null && run.id === runId && states.includes(this.#state) ? run : null;
  }

  #live(run: Run): boolean {
    return this.#run === run && run.generation === this.#generation;
  }

  #workOf(workId: string): Work | null {
    if (this.#shown?.id === workId) return this.#shown;
    if (this.#run?.work.id === workId && (this.#state === 'done' || this.#state === 'comparing')) return this.#run.work;
    return null;
  }

  // ---- mesh:prepare ----

  /** 箱の検証(§17.4.1)。出どころが無ければクロップの保存の行、階ならサイトのモデルの階の範囲を角 0 の箱にしたもの、結果なら出している作業の箱と各値 1e-9 以内で一致すること。 */
  async #checkBox(site: SiteState, req: MeshPrepareRequest): Promise<Result<void>> {
    const range = req.range;
    let expected: CropBox | null;
    if (range === undefined) expected = site.crop();
    else if (range.kind === 'result') expected = this.#shown?.id === range.workId ? this.#shown.box : null;
    else {
      const floors = await site.readFloors();
      if (!floors.ok) return floors;
      const r = resolveFloorRange(floors.value, range.floorId);
      expected = r.ok ? { center: [r.value.center[0], r.value.center[1], r.value.center[2] + r.value.size[2] / 2], size: [r.value.size[0], r.value.size[1], r.value.size[2]], yaw: 0 } : null;
    }
    return expected !== null && sameBox(expected, req.box) ? ok(undefined) : meshErr('rangeMismatch');
  }

  async prepare(req: MeshPrepareRequest): Promise<Result<MeshPrepared>> {
    const site = this.#siteFor(req.handle);
    if (site === null) return err('aborted');
    if (this.#run !== null) return err('mesh', { reason: 'busy', owner: 'mesh' });
    // 可否(錠を取る前)。
    const caps = await this.#deps.ai.capabilities().catch(() => null);
    if (this.#site !== site) return err('aborted');
    const status = this.#deps.ai.status();
    const judge: AiMeshStatus = judgeMesh({ caps, installed: status.installed, variant: status.mesh.variant });
    if (!judge.meshing.usable || caps === null) return meshErr(judge.meshing.reason ?? 'meshUnsupported');
    const got = this.#deps.lock.acquire('mesh');
    if (got === null) return err('mesh', { reason: 'busy', ...busyOwner(this.#deps.lock) });
    const generation = ++this.#generation;
    const prevState = this.#state;
    this.#state = 'preparing';
    const refuse = (r: Result<never>): Result<never> => {
      got.release();
      if (this.#generation === generation) this.#state = this.#shown !== null ? 'done' : prevState === 'preparing' ? 'idle' : prevState;
      return r;
    };
    // 箱(出どころごとに: クロップの保存の行・階の範囲・出している作業の箱と一致)。
    const boxOk = await this.#checkBox(site, req);
    if (this.#generation !== generation || this.#site !== site) return refuse(err('aborted'));
    if (!boxOk.ok) return refuse(boxOk);
    // データセット(datasetViews の streamable に限る)。
    let views: ReturnType<PanoSourcePort['datasetViews']>;
    try {
      views = site.source.datasetViews();
    } catch {
      return refuse(err('aborted'));
    }
    const byId = new Map(views.map((v) => [v.id, v]));
    if (!req.datasets.every((id) => byId.get(id)?.streamable === true)) return refuse(meshErr('datasetNotReady'));
    // 使うパノラマ。
    const frame = frameOfBox(req.box);
    const boxL = boxInLocal(req.box);
    const range = expandBox(boxL);
    const images = await this.#deps.ai.siteImages(req.handle);
    if (this.#generation !== generation || this.#site !== site) return refuse(err('aborted'));
    if (!images.ok) return refuse(images);
    const selected = selectPanoramas(images.value.values(), new Set(req.datasets), frame, range);
    if (!selected.ok) return refuse(selected);
    if (req.estimate > MESH_LIMITS.estimateMax) return refuse(meshErr('tooManyPoints'));
    // 段階の予定。
    const { plan, mask } = planStages(judge, req.conditions);
    // 一時ディスクと PC のメモリ。
    const reps = estimateRepresentatives(req.estimate, range, req.conditions.voxelSize);
    const depth = resolveDepth(req.conditions, range);
    const freeDisk = await this.#deps.freeDiskBytes().catch(() => 0);
    if (this.#generation !== generation || this.#site !== site) return refuse(err('aborted'));
    const disk = checkDisk(estimateDiskBytes(selected.value.length, reps), Math.min(freeDisk, caps.limits.workFreeBytes ?? Infinity));
    if (!disk.ok) return refuse(disk);
    const memory = checkMemory(estimateMemoryBytes(reps, depth.value), (this.#deps.freeMemoryBytes ?? freemem)());
    if (!memory.ok) return refuse(memory);
    // 出している作業を捨ててから、実行 ID(作業 ID を兼ねる)と置き場を作る。
    if (this.#shown !== null) {
      this.#discardWork(this.#shown);
      this.#shown = null;
    }
    const id = this.#uuid();
    let dir: string;
    try {
      dir = await this.#deps.work.create(id);
    } catch {
      return refuse(meshErr('disk', { detail: estimateDiskBytes(selected.value.length, reps) }));
    }
    if (this.#generation !== generation || this.#site !== site) {
      this.#deps.work.startRemove(id);
      return refuse(err('aborted'));
    }
    const holesRun = plan.find((p) => p.stage === 'holes')?.state === 'run';
    const tier = caps.tier ?? caps.autoTier ?? 1;
    const work: Work = {
      id,
      dir,
      box: req.box,
      frame,
      boxL,
      range,
      conditions: { ...req.conditions },
      depth,
      panoramas: selected.value,
      images: images.value,
      datasets: req.datasets.map((d) => ({ id: d, name: byId.get(d)?.label ?? '' })),
      plan,
      mask,
      pano: null,
      nextSeq: 0,
      points: 0,
      pointsChain: Promise.resolve(),
      mesh: null,
      pointed: [],
      pointedFaces: [],
      panoRecords: [],
      stats: null,
      versions: {},
      ranAt: this.#now().toISOString(),
      inference: null,
      record: null,
      comparePending: new Set(),
      pointingSkipped: null,
      pointingFailures: {},
    };
    work.pano = this.#deps.createPano({ workDir: dir, caps, tier, plan: { mask: mask.state === 'run', depthEstimate: holesRun }, source: site.source });
    this.#run = { id, generation, work, abort: new AbortController(), release: () => got.release(), caps, tier, startedAt: this.#now().getTime(), handle: req.handle, jobId: null, compareTimer: null };
    this.#state = 'reading';
    // 推論の部品が止まっていれば起動を始める(待たない)。
    try {
      this.#deps.startInference();
    } catch {
      // 起動の失敗は面張りの送りで inferenceDown になる。
    }
    return ok({ runId: id, panoramas: selected.value, plan, mask });
  }

  // ---- パノラマ ----

  async pano(req: MeshPanoRequest): Promise<Result<MeshPanoPrepared>> {
    const tile = this.#tiles.get(req.runId);
    if (tile !== undefined) return this.#tilePano(tile, req);
    const run = this.#current(req.runId, ['reading']);
    if (run === null) return err('aborted');
    const index = run.work.panoramas.findIndex((p) => p.imageId === req.imageId);
    const image = run.work.images.get(req.imageId);
    if (index < 0 || image === undefined || run.work.pano === null) return err('invalidArgument');
    const r = await run.work.pano.prepare(index, image, run.abort.signal);
    if (!this.#live(run)) return err('aborted');
    if (!r.ok && r.error.kind === 'mesh') return this.#fail(run, r);
    return r;
  }

  async panoDepth(req: MeshPanoDepthRequest): Promise<Result<void>> {
    const tile = this.#tiles.get(req.runId);
    if (tile !== undefined) {
      if (!tile.uses.includes(req.index)) return err('invalidArgument');
      const r = await tile.pano.addCloudDepth(req.index, req.depth, req.count);
      if (this.#tiles.get(req.runId) !== tile) return err('aborted');
      if (r.ok) tile.onDepth?.(req.index);
      return r;
    }
    const run = this.#current(req.runId, ['reading']);
    if (run === null || run.work.pano === null) return err('aborted');
    const r = await run.work.pano.addCloudDepth(req.index, req.depth, req.count);
    return this.#live(run) ? r : err('aborted');
  }

  // ---- 点 ----

  points(req: MeshPointsRequest): Promise<Result<void>> {
    const tile = this.#tiles.get(req.runId);
    if (tile !== undefined) return this.#tilePoints(tile, req);
    const run = this.#current(req.runId, ['reading']);
    if (run === null) return Promise.resolve(err('aborted'));
    const w = run.work;
    const next = w.pointsChain.then(async (): Promise<Result<void>> => {
      if (!this.#live(run) || this.#state !== 'reading') return err('aborted');
      if (req.seq === w.nextSeq - 1) return ok(undefined);
      if (req.seq !== w.nextSeq) return this.#fail(run, meshErr('badRange'));
      const max = run.caps.limits.meshBuild?.pointsMax ?? Infinity;
      if (w.points + req.count > max) return this.#fail(run, meshErr('tooManyPoints'));
      try {
        await appendFile(join(w.dir, 'points.f32'), req.positions);
        await appendFile(join(w.dir, 'colors.u8'), req.colors);
      } catch {
        return this.#live(run) ? this.#fail(run, meshErr('disk')) : err('aborted');
      }
      if (!this.#live(run)) return err('aborted');
      w.nextSeq++;
      w.points += req.count;
      return ok(undefined);
    });
    w.pointsChain = next.catch(() => undefined);
    return next;
  }

  // ---- タイルの実行の控え(§19.4.1) ----

  /** タイルの実行の控えを開く。同じ ID が開いていれば置き換える。 */
  openTileRun(spec: TileRunSpec): void {
    this.#tiles.set(spec.tileRunId, { ...spec, nextSeq: 0, points: 0, pointsChain: Promise.resolve() });
  }

  /** 控えを閉じる(以後そのタイルの実行 ID は aborted)。 */
  closeTileRun(tileRunId: string): void {
    this.#tiles.delete(tileRunId);
  }

  /** 開いている控えか。 */
  hasTileRun(tileRunId: string): boolean {
    return this.#tiles.has(tileRunId);
  }

  /** 控えの届いた塊と点の数・使うパノラマの状態(届いた点を書き終えてから)。閉じた控えは null。 */
  async tileInputs(tileRunId: string): Promise<TileRunInputs | null> {
    const tile = this.#tiles.get(tileRunId);
    if (tile === undefined) return null;
    await tile.pointsChain;
    if (this.#tiles.get(tileRunId) !== tile) return null;
    const states = tile.pano.states();
    return { chunks: tile.nextSeq, points: tile.points, panoramas: tile.uses.map((i) => states.find((s) => s.index === i) ?? { index: i, imageId: tile.panoramas[i]?.imageId ?? -1, state: 'pending' as const }) };
  }

  /** タイル化の作業の引き方を置く(TiledService が配線する)。 */
  setTiledResolver(resolver: TiledPanoResolver | null): void {
    this.#tiled = resolver;
  }

  async #tilePano(tile: TileCtl, req: MeshPanoRequest): Promise<Result<MeshPanoPrepared>> {
    const index = tile.panoramas.findIndex((p) => p.imageId === req.imageId);
    const image = tile.images.get(req.imageId);
    if (index < 0 || !tile.uses.includes(index) || image === undefined) return err('invalidArgument');
    const r = await tile.pano.prepare(index, image, tile.signal);
    if (this.#tiles.get(tile.tileRunId) !== tile) return err('aborted');
    if (r.ok) tile.onPano?.(index, r.value);
    return r;
  }

  #tilePoints(tile: TileCtl, req: MeshPointsRequest): Promise<Result<void>> {
    const next = tile.pointsChain.then(async (): Promise<Result<void>> => {
      if (this.#tiles.get(tile.tileRunId) !== tile) return err('aborted');
      if (req.seq === tile.nextSeq - 1) return ok(undefined);
      if (req.seq !== tile.nextSeq) return meshErr('badRange');
      if (tile.points + req.count > tile.pointsMax) return meshErr('tooManyPoints');
      try {
        await appendFile(join(tile.dir, 'points.f32'), req.positions);
        await appendFile(join(tile.dir, 'colors.u8'), req.colors);
      } catch {
        return this.#tiles.get(tile.tileRunId) === tile ? meshErr('disk') : err('aborted');
      }
      if (this.#tiles.get(tile.tileRunId) !== tile) return err('aborted');
      tile.nextSeq++;
      tile.points += req.count;
      return ok(undefined);
    });
    tile.pointsChain = next.catch(() => undefined);
    return next;
  }

  // ---- 面張り ----

  async build(req: MeshBuildRequest): Promise<Result<MeshBuilt>> {
    const run = this.#current(req.runId, ['reading']);
    if (run === null) return err('aborted');
    const w = run.work;
    await w.pointsChain;
    if (!this.#live(run)) return err('aborted');
    const panoStates = w.pano?.states() ?? [];
    const states = w.panoramas.map((p) => panoStates.find((s) => s.imageId === p.imageId) ?? { state: 'pending' as const });
    const check = checkBuildInputs({ received: { chunks: w.nextSeq, points: w.points }, request: req, panoramas: states.map((s) => (s.state === 'ready' ? { state: 'ready', hasDepth: s.hasDepth } : { state: s.state })) });
    if (!check.ok) return this.#fail(run, check);
    this.#state = 'building';
    const used = panoStates.filter((s): s is Extract<typeof s, { state: 'ready' }> => s.state === 'ready' && s.hasDepth);
    const cond = inferenceConditions(w.conditions, (this.#deps.threads ?? (() => cpus().length))());
    const input = await createMeshInput({
      workDir: w.dir,
      yaw: w.frame.yaw,
      box: w.boxL,
      range: w.range,
      voxel: { size: w.conditions.voxelSize, origin: [0, 0, 0] },
      conditions: { depth: cond.depth, densityPercent: cond.densityPercent, distanceThreshold: cond.distanceThreshold, holeFill: cond.holeFill, threads: cond.threads, seed: cond.seed },
      points: w.points,
      panoramas: used.map((s) => ({ index: s.index, position: siteToLocal(w.frame, w.panoramas[s.index]!.position), depthSource: s.depthSource, gridPath: s.gridPath })),
    });
    if (!this.#live(run)) return err('aborted');
    if (!input.ok) return this.#fail(run, input);
    if (checkInputOpen(run.caps, { requestId: run.id, kind: 'meshBuild', header: input.value.header, totalBytes: input.value.totalBytes }) !== null) return this.#fail(run, meshErr('tooManyPoints'));

    // 進みの知らせを受けてから送る(閉じた直後の知らせを落とさない)。
    let jobId: string | null = null;
    let ended = false;
    let wake: () => void = () => undefined;
    const off = this.#deps.provider.onJob((e) => {
      if (jobId === null || e.jobId !== jobId || !this.#live(run)) return;
      if (TERMINAL.has(e.state)) {
        ended = true;
        wake();
        return;
      }
      if (e.stage !== undefined && (MESH_BUILD_STAGES as readonly string[]).includes(e.stage)) {
        const ratio = Math.min(1, Math.max(0, e.ratio ?? 0));
        this.#deps.send(MESH_EVENTS.progress, { runId: run.id, stage: e.stage as MeshProgress['stage'], ratio, ...(e.detail === undefined ? {} : { detail: e.detail }) });
      }
    });
    let timedOut = false;
    const stopTimer = this.#setTimer(() => {
      timedOut = true;
      wake();
    }, MESH_BUILD_TIMEOUT_MS);
    try {
      const sent = await sendMeshInput(this.#deps.provider, this.#uuid(), input.value, run.abort.signal, this.#deps.inputPartBytes, (id) => {
        jobId = id;
        run.jobId = id;
      });
      if (!this.#live(run)) return err('aborted');
      if (!sent.ok) return this.#fail(run, sent);
      jobId = sent.value.jobId;
      run.jobId = jobId;
      if (!ended && !timedOut) {
        await new Promise<void>((resolve) => {
          wake = resolve;
          run.abort.signal.addEventListener('abort', () => resolve(), { once: true });
        });
      }
      if (!this.#live(run)) return err('aborted');
      if (timedOut) return this.#fail(run, meshErr('timeout'));
      const result = await this.#deps.provider.result(jobId);
      if (!this.#live(run)) return err('aborted');
      if (!result.ok) return this.#fail(run, buildFailure(result));
      if (result.kind !== 'meshBuild') return this.#fail(run, meshErr('inferenceResponse'));
      const path = join(w.dir, 'result.svf');
      const received = await receiveMeshResult(this.#deps.provider, jobId, result.value, path, run.abort.signal);
      if (!this.#live(run)) return err('aborted');
      if (!received.ok) return this.#fail(run, received);
      const read = await readMeshResult(path, w.boxL.half);
      if (!this.#live(run)) return err('aborted');
      if (!read.ok) return this.#fail(run, read);
      if (read.value.status === 'empty') return this.#fail(run, meshErr('emptyMesh'));
      const mesh = read.value.mesh;
      w.depth = read.value.depth;
      await writeMeshFile(join(w.dir, 'mesh.svf'), mesh);
      if (!this.#live(run)) return err('aborted');
      w.mesh = mesh;
      run.jobId = null;
      w.versions = await this.#versions(w).catch(() => ({}));
      if (!this.#live(run)) return err('aborted');
      w.panoRecords = this.#panoRecords(w, read.value.panoramas);
      w.inference = this.#inferenceInfo(read.value.libs);
      w.stats = this.#stats(run, req, read.value.stats, mesh);
      const glb = writeMeshGlb(mesh, w.box.size);
      const built: MeshBuilt = { glb, marks: mesh.marks.slice(), distances: mesh.distances.slice(), stats: w.stats, panoramas: w.panoRecords, depth: w.depth };
      // 指摘を行うなら comparing へ、行わなければ done(錠を返す)。
      const pointing = w.plan.find((p) => p.stage === 'pointing')?.state === 'run';
      for (const p of w.panoRecords) if (p.uses.membrane.state === 'used' && pointing) w.comparePending.add(p.imageId);
      if (w.comparePending.size > 0) {
        this.#state = 'comparing';
        this.#armCompareTimer(run);
      } else this.#finishRun(run);
      return ok(built);
    } catch {
      return this.#live(run) ? this.#fail(run, meshErr('disk')) : err('aborted');
    } finally {
      off();
      stopTimer();
    }
  }

  async #versions(w: Work): Promise<Readonly<Record<string, CloudVersion | null>>> {
    const site = this.#site;
    if (site === null) return {};
    return this.#deps.cloudVersions.compute(site.scope, site.source, w.datasets.map((d) => d.id), site.abort.signal);
  }

  /** 実行の終わり(done)。錠を返し、実行の作業を出している作業にする。 */
  #finishRun(run: Run): void {
    if (this.#run !== run) return;
    run.compareTimer?.();
    this.#run = null;
    run.release();
    this.#shown = run.work;
    this.#state = 'done';
  }

  #armCompareTimer(run: Run): void {
    run.compareTimer?.();
    run.compareTimer = this.#setTimer(() => {
      if (this.#run === run && this.#state === 'comparing') this.#finishRun(run);
    }, MESH_COMPARE_IDLE_MS);
  }

  #panoRecords(w: Work, fromResult: unknown): MeshPanoramaRecord[] {
    const states = w.pano?.states() ?? [];
    const pointing = w.plan.find((p) => p.stage === 'pointing')?.state === 'run';
    const list = Array.isArray(fromResult) ? fromResult : [];
    return w.panoramas.map((p, index) => {
      const s = states.find((x) => x.imageId === p.imageId);
      const r = list.find((x) => isRecord(x) && x['index'] === index);
      let membrane: MeshPanoUse;
      let holes: MeshPanoUse;
      let depthSource: 'tile' | 'cloud' | null = null;
      if (s === undefined || s.state === 'pending') {
        membrane = { state: 'skipped', reason: 'noDepth' };
        holes = { state: 'notPlanned' };
      } else if (s.state === 'skipped') {
        membrane = { state: 'skipped', reason: s.reason };
        holes = { state: 'skipped', reason: s.reason };
      } else {
        depthSource = s.depthSource;
        membrane = s.membrane.state === 'ok' ? { state: 'used' } : { state: 'skipped', reason: s.membrane.reason ?? 'noDepthPixels' };
        holes = s.estimate.state === 'ok' ? { state: 'used' } : s.estimate.state === 'notPlanned' ? { state: 'notPlanned' } : { state: 'skipped', reason: s.estimate.reason ?? 'noDepthEstimate' };
      }
      // 推論の部品の答え(穴の補完の尺度の不一致など)があれば上書きする。
      if (isRecord(r)) {
        membrane = readUse(r['membrane']) ?? membrane;
        holes = readUse(r['holes']) ?? holes;
      }
      const pointingUse: MeshPanoUse = pointing && membrane.state === 'used' ? { state: 'used' } : { state: 'notPlanned' };
      return { imageId: p.imageId, datasetId: p.datasetId, position: p.position, uses: { membrane, holes, pointing: pointingUse, depthSource } };
    });
  }

  #inferenceInfo(libs: unknown): MeshRecord['inference'] {
    const s = this.#deps.ai.status();
    return { variant: s.mesh.variant, form: s.form, version: s.version, models: s.models.map((m) => ({ name: m.id, version: m.licenseName })).slice(0, 32), libs: readLibs(libs) };
  }

  #stats(run: Run, req: MeshBuildRequest, stats: unknown, mesh: MeshArrays): MeshStats {
    const w = run.work;
    const stages = w.pano?.stages();
    const skippedStages: { stage: MeshStage; reason: MeshReason }[] = [];
    for (const p of w.plan) if (p.state === 'skip') skippedStages.push({ stage: p.stage, reason: p.reason ?? 'conditionOff' });
    if (stages !== undefined && stages.holes.state === 'skip' && !skippedStages.some((s) => s.stage === 'holes')) skippedStages.push({ stage: 'holes', reason: stages.holes.reason ?? 'noDepthEstimate' });
    const mask = w.mask.state === 'skip' ? { applied: false, reason: w.mask.reason ?? 'noSam' } : stages === undefined ? { applied: false } : stages.mask;
    const membraneCounts: Partial<Record<MeshReason, number>> = {};
    const holesCounts: Partial<Record<MeshReason, number>> = {};
    for (const p of w.panoRecords) {
      if (p.uses.membrane.state === 'skipped') bump(membraneCounts, p.uses.membrane.reason);
      if (p.uses.holes.state === 'skipped') bump(holesCounts, p.uses.holes.reason);
    }
    const marks = { far: 0, filled: 0, suspect: 0, pointed: 0 };
    for (const b of mesh.marks) {
      if (b & MESH_MARK.far) marks.far++;
      if (b & MESH_MARK.filled) marks.filled++;
      if (b & MESH_MARK.suspect) marks.suspect++;
      if (b & MESH_MARK.pointed) marks.pointed++;
    }
    const ratio = (v: number): number => Math.min(1, Math.max(0, v));
    return {
      points: { range: req.rangePoints, box: req.boxPoints, representatives: req.representatives, filled: pick(stats, 'pointsFilled', ['points', 'filled']) },
      faces: {
        initial: pick(stats, 'facesInitial', ['faces', 'initial']),
        density: pick(stats, 'facesDensity', ['faces', 'density']),
        membrane: pick(stats, 'facesMembrane', ['faces', 'membrane']),
        manual: 0,
        filled: pick(stats, 'facesFilled', ['faces', 'filled']),
        current: faceCount(mesh),
      },
      marks,
      membrane: { rounds: Math.floor(pick(stats, 'membraneRounds', ['membrane', 'rounds'])), visibleRatio: ratio(pick(stats, 'visibleRatio', ['membrane', 'visibleRatio'])), undecidedRatio: ratio(pick(stats, 'undecidedRatio', ['membrane', 'undecidedRatio'])) },
      skippedStages,
      mask,
      skippedPanoramas: { membrane: membraneCounts as MeshReasonCounts, holes: holesCounts as MeshReasonCounts, pointing: {} },
      depth: w.depth,
      durationMs: Math.max(0, this.#now().getTime() - run.startedAt),
    };
  }

  // ---- 指摘 ----

  async comparePano(req: MeshCompareRequest): Promise<Result<MeshCompared>> {
    if (req.tile !== undefined) return this.#tiledCompare(req, req.tile);
    const run = this.#current(req.runId, ['comparing']);
    if (run === null) return err('aborted');
    const w = run.work;
    if (!w.comparePending.has(req.imageId)) return err('invalidArgument');
    if (w.pointingSkipped !== null) return meshErr(w.pointingSkipped);
    this.#armCompareTimer(run);
    const done = (r: Result<MeshCompared>): Result<MeshCompared> => {
      w.comparePending.delete(req.imageId);
      if (w.comparePending.size === 0 && this.#run === run) this.#finishRun(run);
      return r;
    };
    const skipPano = (reason: MeshReason): Result<MeshCompared> => {
      bump(w.pointingFailures, reason);
      this.#setPointingUse(w, req.imageId, { state: 'skipped', reason });
      return done(meshErr(reason));
    };
    const photos = await w.pano?.photoFaces(req.imageId);
    if (!this.#live(run)) return err('aborted');
    if (photos === undefined || photos === null) return skipPano('panoCorrupt');
    const request: JobRequest = {
      requestId: this.#uuid(),
      kind: 'meshCompare',
      tier: run.tier,
      payload: { faceSize: MESH_FACE_SIZE, faces: photos.slice(0, MESH_FACE_COUNT).map((photo, face) => ({ face, photo, render: req.faces[face]! })) },
    };
    const r = await this.#runJob({ signal: run.abort.signal, setJob: (id) => void (run.jobId = id) }, request);
    if (!this.#live(run)) return err('aborted');
    if (!r.ok) {
      if (r.failure === 'cancelled') return err('aborted');
      if (r.failure === 'resource') {
        // GPU のメモリの不足は段階 8 を飛ばし、以後のパノラマを送らない。
        w.pointingSkipped = 'gpuMemory';
        this.#setPointingUse(w, req.imageId, { state: 'skipped', reason: 'gpuMemory' });
        for (const id of w.comparePending) if (id !== req.imageId) this.#setPointingUse(w, id, { state: 'skipped', reason: 'gpuMemory' });
        w.comparePending.clear();
        this.#finishRun(run);
        return meshErr('gpuMemory');
      }
      return skipPano(r.failure === 'badResponse' ? 'responseShape' : 'faceModel');
    }
    if (r.kind !== 'meshCompare') return skipPano('responseShape');
    const { faces, records } = this.#readCompared(r.value.faces, req.imageId);
    w.pointed.push(...records);
    return done(ok({ faces }));
  }

  /** 推論の部品の指摘の答えを、面の番号・箱・文の上限で確かめて項目にする(ID を振る)。 */
  #readCompared(raw: MeshCompareValue['faces'], imageId: number): { faces: MeshCompared['faces'][number][]; records: MeshPointedRecord[] } {
    const faces: MeshCompared['faces'][number][] = [];
    const records: MeshPointedRecord[] = [];
    for (const f of raw) {
      if (!Number.isInteger(f.face) || f.face < 0 || f.face >= MESH_FACE_COUNT) continue;
      const items: MeshPointedItem[] = [];
      if (FACE_SKIP[f.status] === undefined) {
        for (const it of f.items) {
          if (items.length >= MESH_LIMITS.pointedPerFace) break;
          const box = it.box;
          if (!Array.isArray(box) || box.length !== 4 || !box.every((n) => Number.isInteger(n) && n >= 0 && n <= MESH_LIMITS.boxCoordMax) || !(box[0]! < box[2]!) || !(box[1]! < box[3]!)) continue;
          if (typeof it.text !== 'string') continue;
          const text = [...it.text].slice(0, MESH_LIMITS.pointedTextMax).join('');
          const item: MeshPointedItem = { id: this.#uuid(), box: [box[0]!, box[1]!, box[2]!, box[3]!], text };
          items.push(item);
          records.push({ id: item.id, imageId, face: f.face, box: item.box, text });
        }
      }
      faces.push({ face: f.face, status: f.status, items });
    }
    return { faces, records };
  }

  /** タイル化の作業の写真を持つパノラマの準備を引き、写真が消えていれば作り直す(§19.1.5)。 */
  async #tiledPano(access: TiledPanoAccess, imageId: number): Promise<Result<MeshPanoPort>> {
    const index = access.panoramas.findIndex((p) => p.imageId === imageId);
    if (index < 0 || !access.uses.includes(index)) return err('invalidArgument');
    const pano = await access.pano();
    if (pano === null || !access.live()) return err('aborted');
    if ((await pano.readJpeg(imageId).catch(() => null)) !== null) return ok(pano);
    pano.forget(imageId);
    const image = await access.image(imageId);
    if (image === null || !access.live()) return err('aborted');
    const r = await pano.prepare(index, image, access.signal);
    if (!access.live()) return err('aborted');
    if (!r.ok) return r;
    if ('skipped' in r.value) return err('skipped', { reason: r.value.skipped });
    return ok(pano);
  }

  async #tiledCompare(req: MeshCompareRequest, tile: string): Promise<Result<MeshCompared>> {
    const access = this.#tiled?.(req.runId, tile) ?? null;
    if (access === null) return err('aborted');
    if (access === 'badTile') return err('invalidArgument');
    const got = await this.#tiledPano(access, req.imageId);
    if (!got.ok) return got;
    const photos = await got.value.photoFaces(req.imageId).catch(() => null);
    if (!access.live()) return err('aborted');
    if (photos === null) return meshErr('panoCorrupt');
    const request: JobRequest = {
      requestId: this.#uuid(),
      kind: 'meshCompare',
      tier: access.tier,
      payload: { faceSize: MESH_FACE_SIZE, faces: photos.slice(0, MESH_FACE_COUNT).map((photo, face) => ({ face, photo, render: req.faces[face]! })) },
    };
    const r = await this.#runJob({ signal: access.signal, setJob: () => undefined }, request);
    if (!access.live()) return err('aborted');
    if (!r.ok) {
      if (r.failure === 'cancelled') return err('aborted');
      if (r.failure === 'resource') return meshErr('gpuMemory');
      return meshErr(r.failure === 'badResponse' ? 'responseShape' : 'faceModel');
    }
    if (r.kind !== 'meshCompare') return meshErr('responseShape');
    const { faces, records } = this.#readCompared(r.value.faces, req.imageId);
    access.onCompared(tile, records);
    return ok({ faces });
  }

  #setPointingUse(w: Work, imageId: number, use: MeshPanoUse): void {
    w.panoRecords = w.panoRecords.map((p) => (p.imageId === imageId ? { ...p, uses: { ...p.uses, pointing: use } } : p));
  }

  /** gpu のジョブを 1 つ投入し、終わりを待って結果を受ける。 */
  async #runJob(holder: JobHolder, request: JobRequest): Promise<JobResult> {
    const provider = this.#deps.provider;
    let wanted: string | null = null;
    const ended = new Set<string>();
    let release: () => void = () => undefined;
    const finished = new Promise<void>((r) => (release = r));
    const off = provider.onJob((e) => {
      if (!TERMINAL.has(e.state)) return;
      ended.add(e.jobId);
      if (e.jobId === wanted) release();
    });
    const onAbort = (): void => release();
    holder.signal.addEventListener('abort', onAbort);
    try {
      const { jobId } = await provider.submit(request);
      holder.setJob(jobId);
      wanted = jobId;
      if (ended.has(jobId)) release();
      await finished;
      if (holder.signal.aborted) {
        await provider.cancel(jobId).catch(() => undefined);
        return { ok: false, failure: 'cancelled' };
      }
      holder.setJob(null);
      return await provider.result(jobId);
    } catch {
      return { ok: false, failure: 'unavailable' };
    } finally {
      off();
      holder.signal.removeEventListener('abort', onAbort);
    }
  }

  // ---- 取り消し ----

  async cancel(runId: string): Promise<Result<void>> {
    const run = this.#current(runId, ['preparing', 'reading', 'building', 'comparing']);
    if (run === null) return err('aborted');
    this.#stopRun(run);
    return ok(undefined);
  }

  // ---- 結果の作業 ----

  async panoImage(workId: string, imageId: number, tile?: string): Promise<Result<Uint8Array>> {
    if (tile !== undefined) {
      const access = this.#tiled?.(workId, tile) ?? null;
      if (access === null) return err('aborted');
      if (access === 'badTile') return err('invalidArgument');
      const got = await this.#tiledPano(access, imageId);
      if (!got.ok) return got;
      const jpeg = await got.value.readJpeg(imageId).catch(() => null);
      if (!access.live()) return err('aborted');
      return jpeg === null ? err('invalidArgument') : ok(jpeg);
    }
    const w = this.#workOf(workId) ?? (this.#run?.work.id === workId ? this.#run.work : null);
    if (w === null) return err('aborted');
    if (!w.panoramas.some((p) => p.imageId === imageId)) return err('invalidArgument');
    let jpeg = (await w.pano?.readJpeg(imageId)) ?? null;
    if (jpeg === null && w.pano === null) {
      // 開き直した作業は写真を持たないので、色だけの準備(推論を使わない)で作る。
      const site = this.#site;
      const caps = await this.#deps.ai.capabilities().catch(() => null);
      const index = w.panoramas.findIndex((p) => p.imageId === imageId);
      const images = site === null ? null : await this.#deps.ai.siteImages(site.handle);
      const image = images?.ok === true ? images.value.get(imageId) : undefined;
      if (site === null || image === undefined || this.#workOf(workId) !== w) return err('aborted');
      w.pano = this.#deps.createPano({ workDir: w.dir, caps: caps ?? { requestKinds: [], methods: [], limits: { faceSizeMax: 0, facesPerJobMax: 0, wordMax: 0, sentenceMax: 0, readTextLongSideMax: 0 } }, tier: 1, plan: { mask: false, depthEstimate: false }, source: site.source });
      const r = await w.pano.prepare(index, image, site.abort.signal);
      if (!r.ok) return r;
      if ('skipped' in r.value) return err('skipped', { reason: r.value.skipped });
      jpeg = await w.pano.readJpeg(imageId);
    }
    if (this.#workOf(workId) !== w && this.#run?.work !== w) return err('aborted');
    return jpeg === null ? err('invalidArgument') : ok(jpeg);
  }

  async list(handle: number): Promise<Result<{ items: MeshListItem[] }>> {
    const site = this.#siteFor(handle);
    if (site === null) return err('aborted');
    const r = await this.#deps.repository.list(site.scope);
    return r.ok ? ok({ items: r.value }) : r;
  }

  async load(handle: number, resultId: string): Promise<Result<MeshLoaded>> {
    const site = this.#siteFor(handle);
    if (site === null) return err('aborted');
    const r = await this.#deps.repository.load(site.scope, resultId);
    if (this.#site !== site) return err('aborted');
    if (!r.ok) return r;
    const { record, mesh, pointed, glb } = r.value;
    const id = this.#uuid();
    let dir: string;
    try {
      dir = await this.#deps.work.create(id);
      await writeMeshFile(join(dir, 'mesh.svf'), mesh);
    } catch {
      this.#deps.work.startRemove(id);
      return meshErr('disk');
    }
    if (this.#site !== site) {
      this.#deps.work.startRemove(id);
      return err('aborted');
    }
    if (this.#shown !== null) this.#discardWork(this.#shown);
    const boxL = boxInLocal(record.box);
    this.#shown = {
      id,
      dir,
      box: record.box,
      frame: frameOfBox(record.box),
      boxL,
      range: expandBox(boxL),
      conditions: record.conditions,
      depth: { value: record.conditions.depthUsed, auto: record.conditions.depthAuto },
      panoramas: record.panoramas.map((p) => ({ imageId: p.imageId, datasetId: p.datasetId, position: p.position })),
      images: new Map(),
      datasets: record.datasets.map((d) => ({ id: d.id, name: d.name })),
      plan: [],
      mask: { state: 'run' },
      pano: null,
      nextSeq: 0,
      points: 0,
      pointsChain: Promise.resolve(),
      mesh,
      pointed: [...record.pointed],
      pointedFaces: pointed,
      panoRecords: [...record.panoramas],
      stats: record.stats,
      versions: {},
      ranAt: record.ranAt,
      inference: record.inference,
      record,
      comparePending: new Set(),
      pointingSkipped: null,
      pointingFailures: {},
    };
    if (this.#run === null) this.#state = 'done';
    return ok({ workId: id, record, glb, marks: mesh.marks.slice(), distances: mesh.distances.slice(), pointed });
  }

  /** 保存の材料(記録の format・version・name・savedAt・files を除いたもの)。 */
  #base(w: Work): MeshRecordBase | null {
    if (w.record !== null) {
      const { format: _f, version: _v, name: _n, savedAt: _s, files: _files, ...rest } = w.record;
      return { ...rest, pointed: w.pointed };
    }
    if (w.stats === null || w.inference === null) return null;
    const stats: MeshStats = { ...w.stats, skippedPanoramas: { ...w.stats.skippedPanoramas, pointing: { ...w.pointingFailures } as MeshReasonCounts } };
    const skippedStages = w.pointingSkipped !== null && !stats.skippedStages.some((s) => s.stage === 'pointing') ? [...stats.skippedStages, { stage: 'pointing' as const, reason: w.pointingSkipped }] : stats.skippedStages;
    return {
      box: w.box,
      conditions: { ...w.conditions, depthUsed: w.depth.value, depthAuto: w.depth.auto },
      datasets: w.datasets.map((d) => ({ id: d.id, name: d.name, version: w.versions[String(d.id)] ?? null })),
      panoramas: w.panoRecords,
      stats: { ...stats, skippedStages },
      pointed: w.pointed,
      ranAt: w.ranAt,
      inference: w.inference,
    };
  }

  /** 削った面が面の数の内か。指摘の面も同じ。 */
  #withinFaces(mesh: MeshArrays, deleted: readonly number[], pointed: readonly MeshPointedFaces[] = []): boolean {
    const m = faceCount(mesh);
    return deleted.every((f) => f < m) && pointed.every((p) => p.faces.every((f) => f < m));
  }

  /** 指摘の面に印のビット 8 を立てた写し(前の 8 は消す)。 */
  #markPointed(mesh: MeshArrays, pointed: readonly MeshPointedFaces[]): MeshArrays {
    const marks = mesh.marks.map((b) => b & ~MESH_MARK.pointed);
    for (const p of pointed) for (const f of p.faces) marks[f] = marks[f]! | MESH_MARK.pointed;
    return { ...mesh, marks };
  }

  async save(req: MeshSaveRequest): Promise<Result<MeshSaved>> {
    const site = this.#siteFor(req.handle);
    if (site === null) return err('aborted');
    const w = this.#workOf(req.workId);
    if (w === null || w.mesh === null || this.#state === 'comparing') return err('aborted');
    if (!this.#withinFaces(w.mesh, req.deleted, req.pointed)) return err('invalidArgument');
    const base = this.#base(w);
    if (base === null) return err('aborted');
    const known = new Set(w.pointed.map((p) => p.id));
    const pointed = req.pointed.filter((p) => known.has(p.id));
    const r = await this.#deps.repository.save(site.scope, {
      name: req.name,
      overwrite: req.overwrite,
      mesh: this.#markPointed(w.mesh, pointed),
      deleted: req.deleted,
      pointed,
      base: { ...base, pointed: w.pointed.filter((p) => pointed.some((q) => q.id === p.id)) },
      writeWork: async (mesh) => {
        await writeMeshFile(join(w.dir, 'mesh.svf'), mesh);
        w.mesh = mesh;
      },
    });
    if (!r.ok) return r;
    if (r.value.state === 'nameTaken') return ok({ state: 'nameTaken' });
    const v = r.value;
    w.mesh = v.mesh;
    w.record = v.record;
    w.pointed = [...v.record.pointed];
    w.pointedFaces = v.pointed;
    return ok({ state: 'saved', resultId: v.resultId, version: v.version, record: v.record, glb: v.glb, marks: v.mesh.marks.slice(), distances: v.mesh.distances.slice(), pointed: v.pointed });
  }

  async delete(handle: number, resultId: string): Promise<Result<{ filesLeft: boolean }>> {
    const site = this.#siteFor(handle);
    if (site === null) return err('aborted');
    return this.#deps.repository.remove(site.scope, resultId);
  }

  async glb(workId: string, deleted: readonly number[]): Promise<Result<Uint8Array>> {
    const w = this.#workOf(workId);
    if (w === null || w.mesh === null) return err('aborted');
    if (!this.#withinFaces(w.mesh, deleted)) return err('invalidArgument');
    const { mesh } = compactMesh(w.mesh, deleted, []);
    return ok(writeMeshGlb(mesh, w.box.size));
  }

  async exportPly(workId: string, deleted: readonly number[], suggestedName: string): Promise<Result<{ written: boolean }>> {
    const w = this.#workOf(workId);
    if (w === null || w.mesh === null) return err('aborted');
    if (!this.#withinFaces(w.mesh, deleted)) return err('invalidArgument');
    const { mesh } = compactMesh(w.mesh, deleted, []);
    return exportMeshPly({ showSaveDialog: this.#deps.showSaveDialog }, mesh, w.frame, suggestedName);
  }

  async discard(workId: string): Promise<Result<void>> {
    if (this.#shown?.id === workId) {
      this.#discardWork(this.#shown);
      this.#shown = null;
      if (this.#run === null) this.#state = 'idle';
      return ok(undefined);
    }
    return err('aborted');
  }

  /** 試験の口: 作業の正のメッシュを読み直す(mesh.svf が変わっていないかを見る)。 */
  async readWorkMesh(workId: string): Promise<MeshArrays | null> {
    const w = this.#workOf(workId) ?? (this.#run?.work.id === workId ? this.#run.work : null);
    return w === null ? null : readMeshFile(join(w.dir, 'mesh.svf')).catch(() => null);
  }
}

/** 2 つの箱の各値の差が 1e-9 以内か。 */
function sameBox(a: CropBox, b: CropBox): boolean {
  const close = (x: number, y: number): boolean => Math.abs(x - y) <= BOX_EPS;
  return a.center.every((v, i) => close(v, b.center[i]!)) && a.size.every((v, i) => close(v, b.size[i]!)) && close(a.yaw, b.yaw);
}

/** meshBuild の失敗の写し(§17.4.1): resource の memory・disk は止める、unavailable・badResponse は inferenceDown・inferenceResponse、理由のあるものはその理由。 */
function buildFailure(r: Extract<JobResult, { ok: false }>): Result<never> {
  if (r.failure === 'cancelled') return err('aborted');
  if (r.failure === 'resource') return meshErr(r.reason === 'disk' ? 'disk' : 'memory');
  if (r.failure === 'badResponse') return meshErr('inferenceResponse');
  if (r.reason !== undefined && STOP_REASONS.has(r.reason) && r.reason !== 'inferenceResponse') return meshErr(r.reason as MeshReason);
  return meshErr('inferenceDown');
}

