// 部材の当てはめの窓口 BimService(詳細設計 §18.4.1・§18.4.3・§18.4.4、機能設計 §17.8・§17.10・§17.11)。bim:* の口を受け、実行の状態と世代・
// 実行の ID・原点・RunLease・ジョブの ID・保存に失敗した結果と、書き出しの控えを持つ。錠を取って返し、推論の口へ投入し、取り消す。
// 点の解釈・幾何・ファイルの書き込みは持たない(bim-input・bim-range・bim-merge・bim-repository・bim-export に任せる)。
// どの戻りにもファイルのパス・鍵・ポート・推論の部品の中のパスを載せない(§18.3.1)。戻りは Result(例外を外へ出さない)。
import { randomUUID } from 'node:crypto';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import type { CloudVersion } from '../../shared/ai-api.ts';
import {
  BIM_EVENTS,
  BIM_LABEL_KINDS,
  BIM_LIMITS,
  BIM_POINT_BYTES,
  type BimCommitted,
  type BimDeleteRequest,
  type BimExportRequest,
  type BimFitRequest,
  type BimFitted,
  type BimFittedMember,
  type BimLoaded,
  type BimPointsRequest,
  type BimPrepareRequest,
  type BimPrepared,
  type BimProgress,
  type BimProgressStage,
  type BimReason,
  type BimRunLabel,
  type BimRunRecord,
  type BimSettings,
  type BimStats,
  type BimUpdateRequest,
  type BimUpdated,
  type BimChanged,
  type Vec3Tuple,
  applyChange,
  fitConditions,
} from '../../shared/bim-api.ts';
import { inRotatedBox } from '../../shared/bim-match.ts';
import type { FloorView } from '../../shared/bridge-api.ts';
import type { CropBox } from '../../shared/crop.ts';
import { type Result, type ResultError, err, ok } from '../../shared/result.ts';
import type { CloudVersions, CloudVersionSource } from '../ai/cloud-version.ts';
import type { PanoSourcePort } from '../ai/pano-source.ts';
import { type Capabilities, type InferenceProvider, type JobEvent, type JobResult, checkInputOpen } from '../ai/provider/inference-provider.ts';
import { busyOwner, type RunLease, type RunLock } from '../ai/run-lock.ts';
import { sendMeshInput } from '../mesh/mesh-input.ts';
import { receiveMeshResult } from '../mesh/mesh-output.ts';
import type { MeshWork } from '../mesh/mesh-work.ts';
import type { PlacementScope, StorageChange } from '../model3d/storage-provider.ts';
import { defaultExportName, exportable, glbPayload, ifcPayload, writeExportFile, type ExportFs } from './bim-export.ts';
import { BIM_RESULT_FILE, BIM_RESULT_MAX_BYTES, appendBimChunk, createBimInput, readBimResult } from './bim-input.ts';
import { mergeRun } from './bim-merge.ts';
import { type CheckedRange, checkRange } from './bim-range.ts';
import { judgeBim } from './bim-judge.ts';
import { type BimRepository, applyChanges, loadedOf, removeMembers } from './bim-repository.ts';

/** bimFit の処理の時間の上限(閉じてから数える。§18.3.4)。 */
export const BIM_FIT_TIMEOUT_MS = 30 * 60 * 1000;
/** ディスクの見積もり(見積もり × 13 × 3 + 2 GiB、上限 10 GiB。§18.9)。 */
export const BIM_DISK_MARGIN_BYTES = 2 * 1024 ** 3;
export const BIM_DISK_MAX_BYTES = 10 * 1024 ** 3;
/** opId の覚え(§18.3.1)。 */
export const BIM_OP_MEMO = 256;
/** 当て直しの回数(§18.4.3)。 */
export const BIM_RETRIES = { update: 1, delete: 1, commit: 3 } as const;
/** 証拠のパノラマを集める広げ(水平 15 m、上下 1 m。§18.4.1)。 */
export const BIM_PANO_MARGIN = { horizontal: 15, vertical: 1 } as const;

export const estimateBimDiskBytes = (estimate: number): number => estimate * BIM_POINT_BYTES * 3 + BIM_DISK_MARGIN_BYTES;

export type BimRunState = 'idle' | 'preparing' | 'reading' | 'fitting' | 'fitted' | 'saving' | 'saveFailed' | 'exporting';

/** 開いたサイト(Backend が siteOpen の成功で渡す)。 */
export interface BimOpenSite {
  readonly handle: number;
  readonly scope: PlacementScope;
  readonly source: PanoSourcePort & CloudVersionSource;
  /** そのサイトの保存したクロップの箱(無ければ null)。 */
  readonly crop: () => CropBox | null;
  /** site model の階の列(site:model と同じ読み)。 */
  readonly readFloors: () => Promise<Result<readonly FloorView[]>>;
  /** サイトの名前(書き出しの既定の名前と IfcSite の名前)。 */
  readonly siteName: () => string;
}

/** Backend(ipc.ts)が呼ぶ口。 */
export interface BimBackendHooks {
  siteOpened(site: BimOpenSite): void;
  /** site:close・インスタンスの選択の変更。 */
  siteClosed(): void;
  /** ログアウト・更新の拒否。 */
  sessionLost(): void;
}

/** 証拠のパノラマの一覧の 1 行(AiService.siteImages の行の使う部分)。 */
export interface BimPanoramaRow {
  readonly imageId: number;
  readonly position: Vec3Tuple;
  readonly hidden: boolean;
}

/** ラベルの一覧の 1 行(LabelRepository.list の使う部分)。 */
export interface BimLabelRow {
  readonly id: string;
  readonly name: string;
  readonly readable: boolean;
  readonly datasets: Readonly<Record<string, CloudVersion | null>>;
}

export interface BimServiceDeps {
  readonly provider: Pick<InferenceProvider, 'submit' | 'onJob' | 'cancel' | 'result' | 'openInput' | 'sendInputPart' | 'closeInput' | 'resultPart'>;
  /** AiService の状態(導入と推論の部品の版)と能力の控え。 */
  readonly ai: { status(): { readonly version: string | null; readonly installed: boolean }; capabilities(): Promise<Capabilities | null> };
  readonly lock: RunLock;
  readonly work: Pick<MeshWork, 'create' | 'startRemove' | 'dirOf'>;
  readonly repository: Pick<BimRepository, 'read' | 'update' | 'clear'>;
  readonly labels: { list(scope: PlacementScope): Promise<Result<readonly BimLabelRow[]>> };
  readonly cloudVersions: Pick<CloudVersions, 'compute'>;
  /** 開いているサイトの画像の一覧(IVION に接続していなければ失敗)。 */
  readonly listPanoramas: (handle: number) => Promise<Result<readonly BimPanoramaRow[]>>;
  /** 設定の既定の厚み(prepare の時点で写す)。 */
  readonly settings: () => BimSettings;
  /** userData のドライブの空き(バイト)。 */
  readonly freeDiskBytes: () => Promise<number>;
  /** 書き出しの保存のダイアログ(選んだパスか、取りやめなら null)。 */
  readonly showSaveDialog: (defaultName: string, format: 'ifc' | 'glb') => Promise<string | null>;
  /** 保存先の範囲の変更の知らせ(bim:changed)。 */
  readonly watch?: (scope: PlacementScope, listener: (change: StorageChange) => void) => () => void;
  /** bim:progress・bim:changed。 */
  readonly send: (channel: string, payload: BimProgress | BimChanged) => void;
  /** 推論の部品が止まっていれば起動を始める(待たない)。 */
  readonly startInference?: () => void;
  readonly threads?: () => number;
  readonly uuid?: () => string;
  readonly now?: () => Date;
  readonly setTimer?: (fn: () => void, ms: number) => () => void;
  /** 入力の塊の大きさ(試験で小さくする。既定は mesh-input.ts の 32 MiB)。 */
  readonly inputPartBytes?: number;
  readonly exportFs?: ExportFs;
}

interface SiteState extends BimOpenSite {
  readonly abort: AbortController;
  readonly unwatch: () => void;
}

interface Run {
  readonly id: string;
  readonly generation: number;
  readonly site: SiteState;
  readonly lease: RunLease;
  readonly dir: string;
  readonly range: CheckedRange;
  readonly labels: readonly BimRunLabel[];
  readonly labelKinds: readonly number[];
  readonly datasets: BimRunRecord['datasets'];
  readonly conditions: Readonly<Record<string, number>>;
  readonly caps: Capabilities;
  readonly at: string;
  readonly abort: AbortController;
  nextSeq: number;
  points: number;
  chain: Promise<unknown>;
  jobId: string | null;
  stage: BimProgressStage | null;
  fitted: readonly BimFittedMember[] | null;
  stats: BimStats | null;
  libs: readonly { readonly name: string; readonly version: string }[];
}

interface ExportCtl {
  readonly requestId: string;
  readonly abort: AbortController;
  lease: RunLease | null;
  jobId: string | null;
}

const TERMINAL = new Set<JobEvent['state']>(['done', 'failed', 'cancelled']);
const FIT_STAGES = new Set<string>(['segment', 'fit', 'evidence']);
const bimErr = (reason: BimReason, extra: Partial<Pick<ResultError, 'detail' | 'owner' | 'cause' | 'ids'>> = {}): Result<never> => err('bim', { reason, ...extra });

/** 共有の部品(mesh-input・mesh-output)の種別 mesh の失敗を同じ理由の種別 bim に写す。 */
function asBim<T>(r: Result<T>): Result<T> {
  if (r.ok || r.error.kind !== 'mesh') return r;
  return bimErr((r.error.reason ?? 'inferenceDown') as BimReason);
}

/** 推論の口の失敗の写し(§18.3.3): cancelled は取り消し、resource は memory・disk、badResponse は inferenceResponse。 */
function jobFailure(r: Extract<JobResult, { ok: false }>): Result<never> {
  if (r.failure === 'cancelled') return err('aborted');
  if (r.failure === 'resource') return bimErr(r.reason === 'disk' ? 'disk' : 'memory');
  if (r.reason === 'tooLarge') return bimErr('tooLarge');
  if (r.failure === 'badResponse') return bimErr('inferenceResponse');
  if (r.reason === 'timeout') return bimErr('timeout');
  return bimErr('inferenceDown');
}

const sameVersion = (a: CloudVersion, b: CloudVersion): boolean => a.metadataSha256 === b.metadataSha256 && a.hierarchySha256 === b.hierarchySha256 && a.octreeLength === b.octreeLength;

export class BimService implements BimBackendHooks {
  readonly #deps: BimServiceDeps;
  readonly #uuid: () => string;
  readonly #now: () => Date;
  readonly #setTimer: (fn: () => void, ms: number) => () => void;
  #site: SiteState | null = null;
  #state: BimRunState = 'idle';
  #generation = 0;
  #run: Run | null = null;
  #export: ExportCtl | null = null;
  /** opId → 前の結果(開いているサイトの間、256 件まで)。 */
  readonly #ops = new Map<string, BimUpdated>();

  constructor(deps: BimServiceDeps) {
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
  state(): BimRunState {
    return this.#state;
  }

  /** test-hooks の bimRun()(実行の状態・段・送った点の数・塊の数・統計)。 */
  probe(): { readonly state: BimRunState; readonly stage: BimProgressStage | null; readonly points: number; readonly chunks: number; readonly stats: BimStats | null } {
    const r = this.#run;
    return { state: this.#state, stage: r?.stage ?? null, points: r?.points ?? 0, chunks: r?.nextSeq ?? 0, stats: r?.stats ?? null };
  }

  // ---- サイト(Backend の口) ----

  siteOpened(site: BimOpenSite): void {
    this.#dropAll();
    this.#closeSite();
    const abort = new AbortController();
    const state: SiteState = { ...site, abort, unwatch: () => undefined };
    const unwatch = this.#deps.watch?.(site.scope, (change) => this.#onChange(state, change)) ?? (() => undefined);
    this.#site = { ...state, unwatch };
  }

  siteClosed(): void {
    this.#dropAll();
    this.#closeSite();
  }

  sessionLost(): void {
    this.#dropAll();
  }

  /** 終了の前(実行と書き出しを取り消す)。 */
  shutdown(): void {
    this.#dropAll();
  }

  #closeSite(): void {
    const site = this.#site;
    this.#site = null;
    this.#ops.clear();
    if (site !== null) {
      site.abort.abort();
      site.unwatch();
    }
  }

  #siteFor(handle: number): SiteState | null {
    return this.#site !== null && this.#site.handle === handle ? this.#site : null;
  }

  /** 他の窓・他の端末の書き込み(保存先は自分の書き込みを知らせない)を bim:changed にする。 */
  #onChange(site: SiteState, change: StorageChange): void {
    if (change.area !== 'siteDoc' || change.name !== 'bim') return;
    if (change.scope.instanceUrl !== site.scope.instanceUrl || change.scope.siteId !== site.scope.siteId) return;
    void this.#deps.repository.read(site.scope).then((r) => {
      if (this.#site?.handle !== site.handle) return;
      const version = r.ok ? r.value.version : null;
      this.#deps.send(BIM_EVENTS.changed, { handle: site.handle, version });
    });
  }

  /** 実行と書き出しを取り消し、保存を待つ結果も捨てる。 */
  #dropAll(): void {
    if (this.#run !== null) this.#stopRun(this.#run);
    if (this.#export !== null) this.#stopExport(this.#export);
    this.#state = 'idle';
  }

  /** 実行を止める。世代を進め、ジョブを取り消し、錠を返し(子の止まりを待たない)、作業の置き場を消し始める。 */
  #stopRun(run: Run): void {
    if (this.#run !== run) return;
    this.#run = null;
    this.#generation++;
    run.abort.abort();
    if (run.jobId !== null) void this.#deps.provider.cancel(run.jobId).catch(() => undefined);
    run.lease.release();
    this.#deps.work.startRemove(run.id);
    if (this.#export === null) this.#state = 'idle';
  }

  #stopExport(x: ExportCtl): void {
    if (this.#export !== x) return;
    this.#export = null;
    x.abort.abort();
    if (x.jobId !== null) void this.#deps.provider.cancel(x.jobId).catch(() => undefined);
    x.lease?.release();
    if (this.#run === null) this.#state = 'idle';
  }

  #fail(run: Run, r: Result<never>): Result<never> {
    this.#stopRun(run);
    return r;
  }

  #live(run: Run): boolean {
    return this.#run === run && run.generation === this.#generation;
  }

  #current(runId: string, states: readonly BimRunState[]): Run | null {
    const run = this.#run;
    return run !== null && run.id === runId && states.includes(this.#state) ? run : null;
  }

  // ---- bim:load ----

  async load(handle: number): Promise<Result<BimLoaded>> {
    const site = this.#siteFor(handle);
    if (site === null) return err('aborted');
    const r = await this.#deps.repository.read(site.scope);
    if (this.#site !== site) return err('aborted');
    return r.ok ? ok(loadedOf(r.value)) : r;
  }

  // ---- bim:prepare ----

  async prepare(req: BimPrepareRequest): Promise<Result<BimPrepared>> {
    const site = this.#siteFor(req.handle);
    if (site === null) return err('aborted');
    if (this.#state !== 'idle' || this.#run !== null || this.#export !== null) return bimErr('busy', { owner: 'bim' });
    // 可否(錠を取る前。bim-judge.ts)。
    const caps = await this.#deps.ai.capabilities().catch(() => null);
    if (this.#site !== site) return err('aborted');
    const judge = judgeBim({ caps, installed: this.#deps.ai.status().installed });
    if (!judge.usable || caps === null) return bimErr(judge.reasons[0] ?? 'probing');
    if (this.#state !== 'idle') return bimErr('busy', { owner: 'bim' });
    const lease = this.#deps.lock.acquire('bim');
    if (lease === null) return bimErr('busy', busyOwner(this.#deps.lock));
    const generation = ++this.#generation;
    this.#state = 'preparing';
    const refuse = (r: Result<never>): Result<never> => {
      lease.release();
      if (this.#generation === generation && this.#state === 'preparing') this.#state = 'idle';
      return r;
    };
    const gone = (): boolean => this.#generation !== generation || this.#site !== site;
    // 範囲。
    let floors: readonly FloorView[] | null = null;
    if (req.range.kind === 'floor') {
      const f = await site.readFloors();
      if (gone()) return refuse(err('aborted'));
      floors = f.ok ? f.value : [];
    }
    const range = checkRange(req.range, { crop: site.crop(), floors });
    if (!range.ok) return refuse(range);
    // 見積もり。
    if (req.estimate > BIM_LIMITS.estimateMax) return refuse(bimErr('tooManyPoints'));
    if (req.estimate < BIM_LIMITS.estimateMin) return refuse(bimErr('tooFewPoints'));
    // ディスク(userData の空きと推論の部品の作業の置き場の空きの小さいほう)。
    const need = estimateBimDiskBytes(req.estimate);
    const free = await this.#deps.freeDiskBytes().catch(() => 0);
    if (gone()) return refuse(err('aborted'));
    const work = caps.limits.workFreeBytes;
    if (need > BIM_DISK_MAX_BYTES || need > Math.min(free, work ?? Infinity)) return refuse(bimErr('disk', { detail: need }));
    // 記録。
    const doc = await this.#deps.repository.read(site.scope);
    if (gone()) return refuse(err('aborted'));
    if (!doc.ok) return refuse(doc);
    if (doc.value.state === 'unreadable' && doc.value.reason === 'newerFormat') return refuse(bimErr('recordReadOnly'));
    // ラベルの版。
    let versions: Record<string, CloudVersion | null> = {};
    let datasetIds: number[];
    try {
      datasetIds = site.source.datasetViews().filter((d) => d.streamable).map((d) => d.id);
    } catch {
      return refuse(err('aborted'));
    }
    let rows: readonly BimLabelRow[] = [];
    if (req.labels.length > 0) {
      const list = await this.#deps.labels.list(site.scope);
      if (gone()) return refuse(err('aborted'));
      if (!list.ok) return refuse(list);
      rows = list.value;
      for (const l of req.labels) for (const k of Object.keys(rows.find((r) => r.id === l.labelId)?.datasets ?? {})) if (!datasetIds.includes(Number(k))) datasetIds.push(Number(k));
    }
    try {
      versions = await this.#deps.cloudVersions.compute(site.scope, site.source, datasetIds, site.abort.signal);
    } catch {
      versions = {};
    }
    if (gone()) return refuse(err('aborted'));
    const mismatched: string[] = [];
    for (const l of req.labels) {
      const row = rows.find((r) => r.id === l.labelId);
      const entries = row === undefined || !row.readable ? null : Object.entries(row.datasets);
      const okRow =
        entries !== null &&
        entries.every(([id, v]) => {
          const now = versions[id] ?? null;
          return v !== null && now !== null && sameVersion(v, now);
        });
      if (!okRow) mismatched.push(l.labelId);
    }
    if (mismatched.length > 0) return refuse(bimErr('labelVersion', { ids: mismatched }));
    const labels: BimRunLabel[] = req.labels.map((l) => ({ id: l.labelId, name: rows.find((r) => r.id === l.labelId)?.name ?? '', kind: l.kind }));
    // 条件と実行の ID・作業の置き場。
    const conditions = fitConditions(this.#deps.settings());
    const id = this.#uuid();
    let dir: string;
    try {
      dir = await this.#deps.work.create(id);
    } catch {
      return refuse(bimErr('disk', { detail: need }));
    }
    if (gone()) {
      this.#deps.work.startRemove(id);
      return refuse(err('aborted'));
    }
    this.#run = {
      id,
      generation,
      site,
      lease,
      dir,
      range: range.value,
      labels,
      labelKinds: req.labels.map((l) => l.kind),
      datasets: datasetIds.map((d) => ({ id: d, version: versions[String(d)] ?? null })),
      conditions: { ...conditions },
      caps,
      at: this.#now().toISOString(),
      abort: new AbortController(),
      nextSeq: 0,
      points: 0,
      chain: Promise.resolve(),
      jobId: null,
      stage: null,
      fitted: null,
      stats: null,
      libs: [],
    };
    this.#state = 'reading';
    try {
      this.#deps.startInference?.();
    } catch {
      // 起動の失敗は送りで inferenceDown になる。
    }
    return ok({ runId: id, origin: range.value.origin });
  }

  // ---- bim:points ----

  points(req: BimPointsRequest): Promise<Result<void>> {
    if (this.#run === null) return Promise.resolve(err('aborted'));
    const run = this.#current(req.runId, ['reading']);
    // 今の実行でない・読み取りの段でない塊は書かずに拒み、実行の状態を変えない。
    if (run === null) return Promise.resolve(bimErr('badRange'));
    const next = run.chain.then(async (): Promise<Result<void>> => {
      if (!this.#live(run) || this.#state !== 'reading') return err('aborted');
      if (req.seq === run.nextSeq - 1) return ok(undefined);
      if (req.seq !== run.nextSeq || req.bytes.byteLength !== req.count * BIM_POINT_BYTES) return bimErr('badRange');
      try {
        await appendBimChunk(run.dir, req.count, req.bytes);
      } catch {
        return this.#live(run) ? this.#fail(run, bimErr('disk')) : err('aborted');
      }
      if (!this.#live(run)) return err('aborted');
      run.nextSeq++;
      run.points += req.count;
      return ok(undefined);
    });
    run.chain = next.catch(() => undefined);
    return next;
  }

  // ---- bim:fit ----

  async fit(req: BimFitRequest): Promise<Result<BimFitted>> {
    const run = this.#current(req.runId, ['reading']);
    if (run === null) return err('aborted');
    await run.chain;
    if (!this.#live(run)) return err('aborted');
    if (run.points < BIM_LIMITS.pointsMin) return this.#fail(run, bimErr('tooFewPoints'));
    this.#state = 'fitting';
    const { origin, box } = run.range;
    // 証拠のパノラマ(範囲の箱を水平に 15 m、上下に 1 m 広げた中の非表示でないもの。読めなければ 0 件)。
    const listed = await this.#deps.listPanoramas(run.site.handle).catch(() => err('network'));
    if (!this.#live(run)) return err('aborted');
    const wide: CropBox = { center: box.center, size: [box.size[0] + 2 * BIM_PANO_MARGIN.horizontal, box.size[1] + 2 * BIM_PANO_MARGIN.horizontal, box.size[2] + 2 * BIM_PANO_MARGIN.vertical], yaw: box.yaw };
    const panoramas = (listed.ok ? listed.value : [])
      .filter((p) => !p.hidden && inRotatedBox(p.position, wide))
      .map((p) => ({ imageId: p.imageId, position: [p.position[0] - origin[0], p.position[1] - origin[1], p.position[2] - origin[2]] as const }));
    const input = await createBimInput({
      dir: run.dir,
      points: run.points,
      header: {
        origin: [origin[0], origin[1], origin[2]],
        range: { center: [box.center[0] - origin[0], box.center[1] - origin[1], box.center[2] - origin[2]], size: [box.size[0], box.size[1], box.size[2]], yaw: box.yaw },
        labelKinds: [...BIM_LABEL_KINDS],
        conditions: run.conditions,
        panoramas,
        threads: (this.#deps.threads ?? availableParallelism)(),
      },
    });
    if (!this.#live(run)) return err('aborted');
    if (!input.ok) return this.#fail(run, input);
    const requestId = req.requestId;
    const check = checkInputOpen(run.caps, { requestId, kind: 'bimFit', header: input.value.header, totalBytes: input.value.totalBytes });
    if (check !== null) return this.#fail(run, bimErr(check === 'requestKind' ? 'bimUnsupported' : 'tooManyPoints'));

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
      if (e.stage !== undefined && FIT_STAGES.has(e.stage)) {
        run.stage = e.stage as BimProgressStage;
        this.#deps.send(BIM_EVENTS.progress, { runId: run.id, stage: run.stage, ratio: Math.min(1, Math.max(0, e.ratio ?? 0)) });
      }
    });
    let timedOut = false;
    let stopTimer: () => void = () => undefined;
    try {
      const sent = asBim(
        await sendMeshInput(this.#deps.provider, requestId, input.value, run.abort.signal, this.#deps.inputPartBytes, (id) => {
          jobId = id;
          run.jobId = id;
        }, 'bimFit'),
      );
      if (!this.#live(run)) return err('aborted');
      if (!sent.ok) return this.#fail(run, sent);
      jobId = sent.value.jobId;
      run.jobId = jobId;
      stopTimer = this.#setTimer(() => {
        timedOut = true;
        wake();
      }, BIM_FIT_TIMEOUT_MS);
      if (!ended && !timedOut) {
        await new Promise<void>((resolve) => {
          wake = resolve;
          run.abort.signal.addEventListener('abort', () => resolve(), { once: true });
        });
      }
      if (!this.#live(run)) return err('aborted');
      if (timedOut) return this.#fail(run, bimErr('timeout'));
      const result = await this.#deps.provider.result(jobId);
      if (!this.#live(run)) return err('aborted');
      if (!result.ok) return this.#fail(run, jobFailure(result));
      if (result.kind !== 'bimFit' || result.value.totalBytes > BIM_RESULT_MAX_BYTES) return this.#fail(run, bimErr('inferenceResponse'));
      const path = join(run.dir, BIM_RESULT_FILE);
      const received = asBim(await receiveMeshResult(this.#deps.provider, jobId, result.value, path, run.abort.signal));
      if (!this.#live(run)) return err('aborted');
      if (!received.ok) return this.#fail(run, received);
      const read = await readBimResult(path, origin);
      if (!this.#live(run)) return err('aborted');
      if (!read.ok) return this.#fail(run, read);
      if (read.value.status === 'tooFewPoints') return this.#fail(run, bimErr('tooFewPoints'));
      run.jobId = null;
      run.fitted = read.value.members;
      run.stats = read.value.stats;
      run.libs = read.value.libs;
      // 結果を受けたので作業の置き場を消し始める。
      this.#deps.work.startRemove(run.id);
      this.#state = 'fitted';
      return ok({ stats: read.value.stats });
    } catch {
      return this.#live(run) ? this.#fail(run, bimErr('disk')) : err('aborted');
    } finally {
      off();
      stopTimer();
    }
  }

  // ---- bim:commit・bim:discard・bim:cancel ----

  async commit(runId: string): Promise<Result<BimCommitted>> {
    const run = this.#current(runId, ['fitted', 'saveFailed']);
    if (run === null || run.fitted === null || run.stats === null) return err('aborted');
    this.#state = 'saving';
    const record: Omit<BimRunRecord, 'counts'> = {
      kind: 'fit',
      runId: run.id,
      at: run.at,
      range: run.range.record,
      labels: run.labels,
      datasets: run.datasets,
      conditions: run.conditions,
      inference: { version: this.#deps.ai.status().version, libs: run.libs },
      stats: run.stats,
    };
    const fitted = run.fitted;
    const now = this.#now().toISOString();
    const r = await this.#deps.repository.update(
      run.site.scope,
      (current) => {
        const merged = mergeRun(current, record, run.range.box, fitted, this.#uuid, now);
        return ok({ record: merged.record, value: merged.counts });
      },
      BIM_RETRIES.commit,
    );
    if (this.#run !== run) return err('aborted');
    if (!r.ok) {
      this.#state = 'saveFailed';
      return r;
    }
    this.#finish(run);
    return ok({ version: r.value.version, ...r.value.value });
  }

  /** 実行の終わり(保存した・捨てた)。錠を返す。 */
  #finish(run: Run): void {
    if (this.#run !== run) return;
    this.#run = null;
    run.lease.release();
    this.#deps.work.startRemove(run.id);
    this.#state = 'idle';
  }

  async discard(runId: string): Promise<Result<void>> {
    const run = this.#current(runId, ['fitted', 'saveFailed']);
    if (run === null) return err('aborted');
    this.#finish(run);
    return ok(undefined);
  }

  /** 実行の ID か書き出しの要求 ID の取り消し。止まりを待たずに錠を返す。 */
  async cancel(id: string): Promise<Result<void>> {
    if (this.#run?.id === id) this.#stopRun(this.#run);
    else if (this.#export?.requestId === id) this.#stopExport(this.#export);
    return ok(undefined);
  }

  // ---- bim:update・bim:delete ----

  async update(req: BimUpdateRequest): Promise<Result<BimUpdated>> {
    const site = this.#siteFor(req.handle);
    if (site === null) return err('aborted');
    const memo = this.#ops.get(req.opId);
    if (memo !== undefined) return ok(memo);
    const now = this.#now().toISOString();
    const r = await this.#deps.repository.update(
      site.scope,
      (record) => applyChanges(record, req.changes, now),
      BIM_RETRIES.update,
    );
    if (this.#site !== site) return err('aborted');
    if (!r.ok) return r;
    const value: BimUpdated = { version: r.value.version, members: r.value.value };
    this.#ops.set(req.opId, value);
    while (this.#ops.size > BIM_OP_MEMO) this.#ops.delete(this.#ops.keys().next().value!);
    return ok(value);
  }

  async delete(req: BimDeleteRequest): Promise<Result<{ version: string | null }>> {
    const site = this.#siteFor(req.handle);
    if (site === null) return err('aborted');
    if ('all' in req) {
      const r = await this.#deps.repository.clear(site.scope, BIM_RETRIES.delete);
      if (this.#site !== site) return err('aborted');
      return r;
    }
    const r = await this.#deps.repository.update(site.scope, (record) => ok({ record: removeMembers(record, req.ids), value: null }), BIM_RETRIES.delete);
    if (this.#site !== site) return err('aborted');
    return r.ok ? ok({ version: r.value.version }) : r;
  }

  // ---- bim:export ----

  async export(req: BimExportRequest): Promise<Result<{ count: number }>> {
    const site = this.#siteFor(req.handle);
    if (site === null) return err('aborted');
    if (this.#run !== null || this.#export !== null) return bimErr('busy', { owner: 'bim' });
    if (this.#deps.lock.owner() !== null) return bimErr('busy', busyOwner(this.#deps.lock));
    const ctl: ExportCtl = { requestId: req.requestId, abort: new AbortController(), lease: null, jobId: null };
    this.#export = ctl;
    this.#state = 'exporting';
    const live = (): boolean => this.#export === ctl && this.#site === site && !ctl.abort.signal.aborted;
    const end = <T>(r: Result<T>): Result<T> => {
      if (this.#export === ctl) {
        this.#export = null;
        ctl.lease?.release();
        if (this.#run === null) this.#state = 'idle';
      }
      return r;
    };
    try {
      const doc = await this.#deps.repository.read(site.scope);
      if (!live()) return end(err('aborted'));
      if (!doc.ok) return end(doc);
      const members = doc.value.state === 'ok' ? exportable(doc.value.record.members) : [];
      if (members.length === 0) return end(bimErr('nothingToExport'));
      let path: string | null;
      try {
        path = await this.#deps.showSaveDialog(defaultExportName(site.siteName(), this.#now(), req.format), req.format);
      } catch {
        return end(bimErr('writeFailed'));
      }
      if (!live() || path === null) return end(err('aborted'));
      const lease = this.#deps.lock.acquire('bim');
      if (lease === null) return end(bimErr('busy', busyOwner(this.#deps.lock)));
      ctl.lease = lease;
      const floors = await site.readFloors();
      if (!live()) return end(err('aborted'));
      const request =
        req.format === 'ifc'
          ? { requestId: req.requestId, kind: 'ifcExport' as const, payload: ifcPayload({ scope: site.scope, siteName: site.siteName(), floors: floors.ok ? floors.value : [], members, kindNames: req.kindNames }) }
          : { requestId: req.requestId, kind: 'glbExport' as const, payload: glbPayload(members, req.kindNames) };
      const result = await this.#runJob(ctl, request);
      if (!live()) return end(err('aborted'));
      if (!result.ok) return end(result);
      const job = result.value;
      if (!job.ok) return end(jobFailure(job));
      let bytes: Uint8Array;
      let count: number;
      if (job.kind === 'ifcExport') {
        if (job.value.status === 'schemaInvalid' || job.value.bytes === null) return end(bimErr('schemaInvalid', { ids: [...job.value.invalid] }));
        bytes = job.value.bytes;
        count = members.length;
      } else if (job.kind === 'glbExport') {
        bytes = job.value.bytes;
        count = job.value.count;
      } else return end(bimErr('inferenceResponse'));
      const written = await writeExportFile(path, bytes, ctl.abort.signal, this.#deps.exportFs);
      if (!written.ok) return end(written);
      return end(ok({ count }));
    } catch {
      return end(bimErr('writeFailed'));
    }
  }

  /** 書き出しを投入して終わりを待つ(進みは bim:progress の export)。 */
  async #runJob(ctl: ExportCtl, request: Parameters<BimServiceDeps['provider']['submit']>[0]): Promise<Result<JobResult>> {
    let jobId: string | null = null;
    let ended = false;
    let wake: () => void = () => undefined;
    // 投入の戻りより先に届く終わりの知らせを落とさない。
    const finished = new Set<string>();
    const off = this.#deps.provider.onJob((e) => {
      if (this.#export !== ctl) return;
      if (TERMINAL.has(e.state)) {
        finished.add(e.jobId);
        if (e.jobId === jobId) {
          ended = true;
          wake();
        }
        return;
      }
      if (jobId === null || e.jobId !== jobId) return;
      if (e.state === 'running') this.#deps.send(BIM_EVENTS.progress, { requestId: ctl.requestId, stage: 'export', ratio: Math.min(1, Math.max(0, e.ratio ?? 0)) });
    });
    try {
      try {
        jobId = (await this.#deps.provider.submit(request)).jobId;
      } catch {
        return bimErr('inferenceDown');
      }
      ctl.jobId = jobId;
      ended ||= finished.has(jobId);
      if (!ended) {
        await new Promise<void>((resolve) => {
          wake = resolve;
          ctl.abort.signal.addEventListener('abort', () => resolve(), { once: true });
        });
      }
      if (ctl.abort.signal.aborted) return err('aborted');
      const r = await this.#deps.provider.result(jobId);
      ctl.jobId = null;
      return ok(r);
    } finally {
      off();
    }
  }
}
