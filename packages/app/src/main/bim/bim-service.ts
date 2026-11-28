// 部材の当てはめの窓口 BimService(詳細設計 §18.4.1・§18.4.3・§18.4.4、機能設計 §17.8・§17.10・§17.11)。bim:* の口を受け、実行の状態と世代・
// 実行の ID・原点・RunLease・ジョブの ID・保存に失敗した結果と、書き出しの控えを持つ。錠を取って返し、推論の口へ投入し、取り消す。
// 点の解釈・幾何・ファイルの書き込みは持たない(bim-input・bim-range・bim-merge・bim-repository・bim-export に任せる)。
// 実行の種類は fit(部材の当てはめ)・objects(残りのオブジェクト化)・join・split(つなぐ・分ける。詳細設計 §20.4.1)。オブジェクトの要求の組み立てと
// 結果の確かめは bim-objects.ts、記録への当ては bim-object-merge.ts、記録に属するファイルは bim-object-files.ts(bim-repository 経由)に任せる。
// どの戻りにもファイルのパス・鍵・ポート・推論の部品の中のパスを載せない(§18.3.1)。戻りは Result(例外を外へ出さない)。
import { randomUUID } from 'node:crypto';
import { availableParallelism } from 'node:os';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { CloudVersion } from '../../shared/ai-api.ts';
import {
  BIM_EVENTS,
  BIM_LABEL_KINDS,
  BIM_LIMITS,
  BIM_POINT_BYTES,
  BIM_POINT_BYTES_OBJECTS,
  type BimCommitted,
  type BimEditRunRecord,
  type BimLoadRequest,
  type BimMember,
  type BimObjectsRunRecord,
  type BimPreparedLabel,
  type BimRecord,
  type BimRunKind,
  type BimShape,
  type BimSplitPlane,
  type BimDeleteRequest,
  type BimExportRequest,
  type BimFitRequest,
  type BimFitted,
  type BimFittedMember,
  type BimLoaded,
  type BimPointsRequest,
  type BimPrepareRequest,
  type BimRange,
  type BimPrepared,
  type BimProgress,
  type BimProgressStage,
  type BimReason,
  type BimRunLabel,
  type BimFitRunRecord,
  type BimSettings,
  type BimStats,
  type BimUpdateRequest,
  type BimUpdated,
  type BimChanged,
  type Vec3Tuple,
  applyChange,
  fitConditions,
} from '../../shared/bim-api.ts';
import { inRotatedBox, memberBox } from '../../shared/bim-match.ts';
import { BIM_OBJECTS_CONSTANTS, type BimObject, type BimObjectBox } from '../../shared/bim-object-api.ts';
import { joinedLongestEdge, objectReadBox } from '../../shared/bim-object-geometry.ts';
import type { FloorView } from '../../shared/bridge-api.ts';
import type { CropBox } from '../../shared/crop.ts';
import { type Result, type ResultError, err, ok } from '../../shared/result.ts';
import type { CloudVersions, CloudVersionSource } from '../ai/cloud-version.ts';
import type { PanoSourcePort } from '../ai/pano-source.ts';
import { type Capabilities, EXPORT_BODY_MAX_BYTES, type InferenceProvider, type JobEvent, type JobResult, checkInputOpen, exportBodyBytes } from '../ai/provider/inference-provider.ts';
import { busyOwner, type RunLease, type RunLock } from '../ai/run-lock.ts';
import { sendMeshInput } from '../mesh/mesh-input.ts';
import { receiveMeshResult } from '../mesh/mesh-output.ts';
import type { MeshWork } from '../mesh/mesh-work.ts';
import type { PlacementScope, StorageChange } from '../model3d/storage-provider.ts';
import { defaultExportName, exportable, exportableObjects, glbPayload, ifcPayload, writeExportFile, type ExportFs } from './bim-export.ts';
import { BIM_RESULT_FILE, BIM_RESULT_MAX_BYTES, appendBimChunk, appendObjectsChunk, createBimInput, createObjectsInput, readBimResult } from './bim-input.ts';
import { mergeRun } from './bim-merge.ts';
import { applyJoin, applySplit, mergeObjects } from './bim-object-merge.ts';
import { type BimObjectsRead, objectsHeader, parseObjectsResult } from './bim-objects.ts';
import { type CheckedRange, checkRange, sameCropBox } from './bim-range.ts';
import { judgeBim } from './bim-judge.ts';
import { type BimRepository, applyChanges, loadedOf, objectsOf, removeMembers } from './bim-repository.ts';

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
/** オブジェクト化の時間の上限(閉じてから数える。run 45 分、join・split 5 分。§20.3.4)。 */
export const BIM_OBJECTS_TIMEOUT_MS = { run: 45 * 60 * 1000, edit: 5 * 60 * 1000 } as const;
/** オブジェクト化のディスクの見積もり(見積もり × 16 × 3 + 2 GiB、上限 10 GiB。§20.9)。 */
export const estimateObjectsDiskBytes = (estimate: number): number => estimate * BIM_POINT_BYTES_OBJECTS * 3 + BIM_DISK_MARGIN_BYTES;
/** 使う部材を固める範囲の広げ(各辺 0.1 m。機能設計 §19.4.2)。 */
export const BIM_MEMBER_MARGIN = BIM_OBJECTS_CONSTANTS.boxMargin;

/**
 * 部材の箱(軸にそろえた直方体)が、範囲の箱を各辺 margin 広げた回した直方体と交わるか(境で接するのも交わる)。
 * 水平は 2 つの矩形の分離軸(x・y と範囲の局所の 2 軸)、鉛直は区間の重なりで見る。
 */
export function memberTouchesBox(shape: BimShape, box: CropBox, margin: number): boolean {
  const b = memberBox(shape);
  const eps = 1e-9;
  const hz = box.size[2] / 2 + margin;
  if (b.max[2] < box.center[2] - hz - eps || b.min[2] > box.center[2] + hz + eps) return false;
  // 範囲の中心からの相対(遠い座標の丸めを避ける)。
  const ax = [b.min[0] - box.center[0], b.max[0] - box.center[0]] as const;
  const ay = [b.min[1] - box.center[1], b.max[1] - box.center[1]] as const;
  const c = Math.cos(box.yaw);
  const s = Math.sin(box.yaw);
  const hx = box.size[0] / 2 + margin;
  const hy = box.size[1] / 2 + margin;
  const rc: [number, number][] = [
    [-hx, -hy],
    [hx, -hy],
    [hx, hy],
    [-hx, hy],
  ].map(([x, y]) => [x! * c - y! * s, x! * s + y! * c]);
  const ac: [number, number][] = [
    [ax[0], ay[0]],
    [ax[1], ay[0]],
    [ax[1], ay[1]],
    [ax[0], ay[1]],
  ];
  const axes: [number, number][] = [
    [1, 0],
    [0, 1],
    [c, s],
    [-s, c],
  ];
  for (const [ux, uy] of axes) {
    const p = (q: [number, number]): number => q[0] * ux + q[1] * uy;
    const a = ac.map(p);
    const r = rc.map(p);
    if (Math.max(...a) < Math.min(...r) - eps || Math.max(...r) < Math.min(...a) - eps) return false;
  }
  return true;
}

/** fitting は「推論の部品の段の実行中」(オブジェクト化・つなぐ・分けるも同じ。§20.4.1)。 */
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
  readonly repository: Pick<BimRepository, 'read' | 'update' | 'clear' | 'writeFiles' | 'loadFiles' | 'abortOperation'>;
  readonly labels: { list(scope: PlacementScope): Promise<Result<readonly BimLabelRow[]>> };
  readonly cloudVersions: Pick<CloudVersions, 'compute'>;
  /** 開いているサイトの画像の一覧(IVION に接続していなければ失敗)。 */
  readonly listPanoramas: (handle: number) => Promise<Result<readonly BimPanoramaRow[]>>;
  /** 設定の既定の厚みとオブジェクト化の条件(prepare の時点で写す)。 */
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

/** つなぐ・分けるの対象(記録から引いたもの。GLB は記録に属するファイルから読んだもの)。 */
interface RunTarget {
  readonly id: string;
  readonly box: BimObjectBox;
  readonly glb: Uint8Array;
}

interface Run {
  readonly id: string;
  readonly kind: BimRunKind;
  readonly generation: number;
  readonly site: SiteState;
  readonly lease: RunLease;
  readonly dir: string;
  readonly range: CheckedRange;
  readonly labels: readonly BimRunLabel[];
  readonly labelKinds: readonly number[];
  readonly datasets: BimFitRunRecord['datasets'];
  readonly conditions: Readonly<Record<string, number>>;
  /** objects・join・split のラベルの番号の表。 */
  readonly table: readonly BimPreparedLabel[];
  /** objects・join・split の固めた部材。 */
  readonly members: readonly BimMember[];
  /** join・split の対象(join はチェックした順)。 */
  readonly targets: readonly RunTarget[];
  readonly plane: BimSplitPlane | null;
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
  /** objects・join・split の確かめた結果。 */
  objects: Extract<BimObjectsRead, { status: 'ok' }> | null;
  /** 記録に属するファイルの準備の操作 ID(初回の commit で発番し、保存し直しでも同じ)と、準備へ書き終えたか。 */
  op: string | null;
  filesWritten: boolean;
  meshDone: number;
  meshTotal: number;
}

/** prepare の錠を取った後の段取り。 */
interface PrepareCtx {
  readonly site: SiteState;
  readonly caps: Capabilities;
  readonly lease: RunLease;
  readonly generation: number;
  readonly refuse: (r: Result<never>) => Result<never>;
  readonly gone: () => boolean;
}

interface ExportCtl {
  readonly requestId: string;
  readonly abort: AbortController;
  lease: RunLease | null;
  jobId: string | null;
}

const TERMINAL = new Set<JobEvent['state']>(['done', 'failed', 'cancelled']);
const FIT_STAGES = new Set<string>(['segment', 'fit', 'evidence']);
const OBJECT_STAGES = new Set<string>(['remove', 'cluster', 'mesh']);
const OBJECT_RESULT_FILE = 'result-objects.svf';
const bimErr = (reason: BimReason, extra: Partial<Pick<ResultError, 'detail' | 'owner' | 'cause' | 'ids' | 'stats'>> = {}): Result<never> => err('bim', { reason, ...extra });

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

/** 範囲の箱を水平に 15 m、上下に 1 m 広げた中の非表示でないパノラマ(§18.4.1)。 */
function panoramasIn(rows: readonly BimPanoramaRow[], box: CropBox): BimPanoramaRow[] {
  const wide: CropBox = { center: box.center, size: [box.size[0] + 2 * BIM_PANO_MARGIN.horizontal, box.size[1] + 2 * BIM_PANO_MARGIN.horizontal, box.size[2] + 2 * BIM_PANO_MARGIN.vertical], yaw: box.yaw };
  return rows.filter((p) => !p.hidden && inRotatedBox(p.position, wide));
}

/** ラベルの記録のデータセットの版がすべて今の版と合うか(読めない・無いラベルは合わない)。 */
const labelMatches = (row: BimLabelRow | null, current: Readonly<Record<string, CloudVersion | null>>): boolean =>
  row !== null &&
  row.readable &&
  Object.entries(row.datasets).every(([id, v]) => {
    const now = current[id] ?? null;
    return v !== null && now !== null && sameVersion(v, now);
  });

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
  probe(): {
    readonly state: BimRunState;
    readonly kind: BimRunKind | null;
    readonly stage: BimProgressStage | null;
    readonly points: number;
    readonly chunks: number;
    readonly stats: BimStats | Readonly<Record<string, unknown>> | null;
    readonly meshDone: number;
    readonly meshTotal: number;
  } {
    const r = this.#run;
    return {
      state: this.#state,
      kind: r?.kind ?? null,
      stage: r?.stage ?? null,
      points: r?.points ?? 0,
      chunks: r?.nextSeq ?? 0,
      stats: r?.stats ?? r?.objects?.stats ?? null,
      meshDone: r?.meshDone ?? 0,
      meshTotal: r?.meshTotal ?? 0,
    };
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

  /** 記録を読み、renderer が持たない(known に無い)オブジェクトのファイルを照合して添える(§20.4.4)。 */
  async load(req: BimLoadRequest): Promise<Result<BimLoaded>> {
    const site = this.#siteFor(req.handle);
    if (site === null) return err('aborted');
    const r = await this.#deps.repository.read(site.scope);
    if (this.#site !== site) return err('aborted');
    if (!r.ok) return r;
    const doc = r.value;
    if (doc.state !== 'ok' || doc.version === null) return ok(loadedOf(doc));
    const files = await this.#deps.repository.loadFiles(site.scope, objectsOf(doc.record), new Set(req.known));
    if (this.#site !== site) return err('aborted');
    return ok(loadedOf(doc, files.files, files.unreadable));
  }

  // ---- bim:prepare ----

  async prepare(req: BimPrepareRequest): Promise<Result<BimPrepared>> {
    const site = this.#siteFor(req.handle);
    if (site === null) return err('aborted');
    if (this.#state !== 'idle' || this.#run !== null || this.#export !== null) return bimErr('busy', { owner: 'bim' });
    // 可否(錠を取る前。bim-judge.ts)。オブジェクト化・つなぐ・分けるは bimObjects も要る(§20.3.2)。
    const caps = await this.#deps.ai.capabilities().catch(() => null);
    if (this.#site !== site) return err('aborted');
    const judge = judgeBim({ caps, installed: this.#deps.ai.status().installed });
    if (!judge.usable || caps === null) return bimErr(judge.reasons[0] ?? 'probing');
    if (req.kind !== 'fit' && !judge.objects.available) return bimErr(judge.objects.reasons[0] ?? 'objectsUnsupported');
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
    const ctx: PrepareCtx = { site, caps, lease, generation, refuse, gone };
    return req.kind === 'fit' ? this.#prepareFit(req, ctx) : this.#prepareObjects(req, ctx);
  }

  async #prepareFit(req: Extract<BimPrepareRequest, { kind: 'fit' }>, ctx: PrepareCtx): Promise<Result<BimPrepared>> {
    const { site, refuse, gone } = ctx;
    // 範囲。
    const range = await this.#checkRange(req.range, ctx);
    if (!range.ok) return refuse(range);
    // 見積もり。
    if (req.estimate > BIM_LIMITS.estimateMax) return refuse(bimErr('tooManyPoints'));
    if (req.estimate < BIM_LIMITS.estimateMin) return refuse(bimErr('tooFewPoints'));
    // ディスク(userData の空きと推論の部品の作業の置き場の空きの小さいほう)。
    const disk = await this.#checkDisk(estimateBimDiskBytes(req.estimate), ctx);
    if (!disk.ok) return refuse(disk);
    // 記録。
    const doc = await this.#deps.repository.read(site.scope);
    if (gone()) return refuse(err('aborted'));
    if (!doc.ok) return refuse(doc);
    if (doc.value.state === 'unreadable' && doc.value.reason === 'newerFormat') return refuse(bimErr('recordReadOnly'));
    // ラベルの版。
    let rows: readonly BimLabelRow[] = [];
    if (req.labels.length > 0) {
      const list = await this.#deps.labels.list(site.scope);
      if (gone()) return refuse(err('aborted'));
      if (!list.ok) return refuse(list);
      rows = list.value;
    }
    const chosen = req.labels.map((l) => rows.find((r) => r.id === l.labelId) ?? null);
    const versions = await this.#versions(site, chosen.filter((r): r is BimLabelRow => r !== null));
    if (gone() || versions === null) return refuse(err('aborted'));
    const mismatched: string[] = [];
    req.labels.forEach((l, i) => {
      if (!labelMatches(chosen[i] ?? null, versions.current)) mismatched.push(l.labelId);
    });
    if (mismatched.length > 0) return refuse(bimErr('labelVersion', { ids: mismatched }));
    const labels: BimRunLabel[] = req.labels.map((l) => ({ id: l.labelId, name: rows.find((r) => r.id === l.labelId)?.name ?? '', kind: l.kind }));
    // 条件。
    const settings = this.#deps.settings();
    const conditions = fitConditions(settings);
    return this.#startRun(ctx, {
      kind: 'fit',
      range: range.value,
      labels,
      labelKinds: req.labels.map((l) => l.kind),
      datasets: versions.datasets,
      conditions: { ...conditions },
      table: [],
      members: [],
      targets: [],
      plane: null,
      need: disk.value,
    });
  }

  /** オブジェクト化・つなぐ・分けるの準備(§20.4.1)。 */
  async #prepareObjects(req: Exclude<BimPrepareRequest, { kind: 'fit' }>, ctx: PrepareCtx): Promise<Result<BimPrepared>> {
    const { site, refuse, gone } = ctx;
    // 範囲(objects は §18.4.1 と同じ。join・split は objectReadBox(対象)を範囲の箱にして後で照合する)。
    let range: CheckedRange;
    if (req.kind === 'objects') {
      const r = await this.#checkRange(req.range, ctx);
      if (!r.ok) return refuse(r);
      range = r.value;
    } else {
      const box = req.box;
      range = { box, origin: [box.center[0], box.center[1], box.center[2]], record: { kind: 'crop', box } };
    }
    // 見積もり(下限はオブジェクト化だけ。つなぐ・分けるの対象は小さい)。
    if (req.estimate > BIM_LIMITS.estimateMax) return refuse(bimErr('tooManyPoints'));
    if (req.kind === 'objects' && req.estimate < BIM_LIMITS.estimateMin) return refuse(bimErr('tooFewPoints'));
    // ディスク(見積もり × 16 × 3 + 2 GiB、上限 10 GiB)。
    const disk = await this.#checkDisk(estimateObjectsDiskBytes(req.estimate), ctx);
    if (!disk.ok) return refuse(disk);
    // 記録。
    const doc = await this.#deps.repository.read(site.scope);
    if (gone()) return refuse(err('aborted'));
    if (!doc.ok) return refuse(doc);
    if (doc.value.state === 'unreadable' && doc.value.reason === 'newerFormat') return refuse(bimErr('recordReadOnly'));
    const record: BimRecord | null = doc.value.state === 'ok' ? doc.value.record : null;
    // 対象(join・split)。
    let targets: RunTarget[] = [];
    let plane: BimSplitPlane | null = null;
    if (req.kind !== 'objects') {
      const ids = req.kind === 'join' ? req.ids : [req.id];
      const found: BimObject[] = [];
      for (const id of ids) {
        const o = record?.members.find((m) => m.id === id);
        if (o === undefined || o.kind !== 'object' || o.state === 'rejected') return refuse(bimErr('objectMissing'));
        found.push(o);
      }
      const files = await this.#deps.repository.loadFiles(site.scope, found);
      if (gone()) return refuse(err('aborted'));
      if (found.some((o) => files.unreadable[o.id] !== undefined || !files.glbs.has(o.id))) return refuse(bimErr('objectUnreadable'));
      if (joinedLongestEdge(found) > BIM_LIMITS.joinEdgeMax + 1e-9) return refuse(bimErr('joinTooLarge'));
      if (!sameCropBox(objectReadBox(found), req.box)) return refuse(bimErr('rangeMismatch'));
      targets = found.map((o) => ({ id: o.id, box: o.box, glb: files.glbs.get(o.id)! }));
      plane = req.kind === 'split' ? req.plane : null;
    }
    // 使う部材を固める(候補・承認・人が直した部材のうち、部材の箱が範囲を各辺 0.1 m 広げた箱と交わるもの。機能設計 §19.4.2)。
    const members = (record?.members ?? []).filter(
      (m): m is BimMember => m.kind !== 'object' && m.state !== 'rejected' && memberTouchesBox(m as BimShape, range.box, BIM_MEMBER_MARGIN),
    );
    if (req.kind === 'objects' && members.length === 0) return refuse(bimErr('noMembers'));
    // ラベルの番号の表(保存済みのラベルのうち版がすべて合うものを一覧の順に 255 件まで。版の合わないものは拒まずに外す)。
    const list = await this.#deps.labels.list(site.scope);
    if (gone()) return refuse(err('aborted'));
    const rows = list.ok ? list.value : [];
    const versions = await this.#versions(site, rows);
    if (gone() || versions === null) return refuse(err('aborted'));
    const table: BimPreparedLabel[] = [];
    for (const row of rows) {
      if (table.length >= BIM_LIMITS.objectLabels) break;
      if (labelMatches(row, versions.current)) table.push({ no: table.length + 1, labelId: row.id, name: row.name });
    }
    // 条件(設定の bim.objects と定数の写し)。
    const conditions = { ...this.#deps.settings().objects, ...BIM_OBJECTS_CONSTANTS };
    return this.#startRun(ctx, {
      kind: req.kind,
      range,
      labels: [],
      labelKinds: [],
      datasets: versions.datasets,
      conditions,
      table,
      members,
      targets,
      plane,
      need: disk.value,
    });
  }

  async #checkRange(req: BimRange, ctx: PrepareCtx): Promise<Result<CheckedRange>> {
    let floors: readonly FloorView[] | null = null;
    if (req.kind === 'floor') {
      const f = await ctx.site.readFloors();
      if (ctx.gone()) return err('aborted');
      floors = f.ok ? f.value : [];
    }
    return checkRange(req, { crop: ctx.site.crop(), floors });
  }

  /** 要る空き need が上限 10 GiB と、userData の空きと推論の部品の作業の置き場の空きの小さいほうに収まるか。収まれば need。 */
  async #checkDisk(need: number, ctx: PrepareCtx): Promise<Result<number>> {
    const free = await this.#deps.freeDiskBytes().catch(() => 0);
    if (ctx.gone()) return err('aborted');
    const work = ctx.caps.limits.workFreeBytes;
    if (need > BIM_DISK_MAX_BYTES || need > Math.min(free, work ?? Infinity)) return bimErr('disk', { detail: need });
    return ok(need);
  }

  /** データセットの今の版(開いているサイトの読めるデータセットと、ラベルの記録のデータセット)。サイトが変われば null。 */
  async #versions(site: SiteState, rows: readonly BimLabelRow[]): Promise<{ readonly current: Record<string, CloudVersion | null>; readonly datasets: BimFitRunRecord['datasets'] } | null> {
    let datasetIds: number[];
    try {
      datasetIds = site.source.datasetViews().filter((d) => d.streamable).map((d) => d.id);
    } catch {
      return null;
    }
    for (const row of rows) for (const k of Object.keys(row.datasets)) if (!datasetIds.includes(Number(k))) datasetIds.push(Number(k));
    let current: Record<string, CloudVersion | null>;
    try {
      current = await this.#deps.cloudVersions.compute(site.scope, site.source, datasetIds, site.abort.signal);
    } catch {
      current = {};
    }
    return { current, datasets: datasetIds.map((d) => ({ id: d, version: current[String(d)] ?? null })) };
  }

  /** 実行の ID と作業の置き場を作り、読み取りの段へ進める。 */
  async #startRun(
    ctx: PrepareCtx,
    spec: Pick<Run, 'kind' | 'range' | 'labels' | 'labelKinds' | 'datasets' | 'conditions' | 'table' | 'members' | 'targets' | 'plane'> & { readonly need: number },
  ): Promise<Result<BimPrepared>> {
    const { site, refuse, gone, lease, generation, caps } = ctx;
    const id = this.#uuid();
    let dir: string;
    try {
      dir = await this.#deps.work.create(id);
    } catch {
      return refuse(bimErr('disk', { detail: spec.need }));
    }
    if (gone()) {
      this.#deps.work.startRemove(id);
      return refuse(err('aborted'));
    }
    this.#run = {
      id,
      kind: spec.kind,
      generation,
      site,
      lease,
      dir,
      range: spec.range,
      labels: spec.labels,
      labelKinds: spec.labelKinds,
      datasets: spec.datasets,
      conditions: spec.conditions,
      table: spec.table,
      members: spec.members,
      targets: spec.targets,
      plane: spec.plane,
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
      objects: null,
      op: null,
      filesWritten: false,
      meshDone: 0,
      meshTotal: 0,
    };
    this.#state = 'reading';
    try {
      this.#deps.startInference?.();
    } catch {
      // 起動の失敗は送りで inferenceDown になる。
    }
    const origin = spec.range.origin;
    return ok(spec.kind === 'fit' ? { runId: id, origin } : { runId: id, origin, labels: spec.table });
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
      // 長さは実行の種類で決める(fit は × 13、objects・join・split は × 16。§20.3.1)。
      const objects = run.kind !== 'fit';
      if (req.seq !== run.nextSeq || req.bytes.byteLength !== req.count * (objects ? BIM_POINT_BYTES_OBJECTS : BIM_POINT_BYTES)) return bimErr('badRange');
      try {
        if (objects) await appendObjectsChunk(run.dir, req.count, req.bytes);
        else await appendBimChunk(run.dir, req.count, req.bytes);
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
    // 種類の違う実行(objects・join・split)は状態を変えずに拒む。
    if (run === null || run.kind !== 'fit') return err('aborted');
    await run.chain;
    if (!this.#live(run)) return err('aborted');
    if (run.points < BIM_LIMITS.pointsMin) return this.#fail(run, bimErr('tooFewPoints'));
    this.#state = 'fitting';
    const { origin, box } = run.range;
    // 証拠のパノラマ(範囲の箱を水平に 15 m、上下に 1 m 広げた中の非表示でないもの。読めなければ 0 件)。
    const listed = await this.#deps.listPanoramas(run.site.handle).catch(() => err('network'));
    if (!this.#live(run)) return err('aborted');
    const panoramas = panoramasIn(listed.ok ? listed.value : [], box).map((p) => ({ imageId: p.imageId, position: [p.position[0] - origin[0], p.position[1] - origin[1], p.position[2] - origin[2]] as const }));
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

  // ---- bim:objectify(§20.4.1) ----

  async objectify(req: BimFitRequest): Promise<Result<BimFitted>> {
    const run = this.#current(req.runId, ['reading']);
    // fit の実行・読み取りの段でない実行は状態を変えずに拒む。
    if (run === null || run.kind === 'fit') return err('aborted');
    await run.chain;
    if (!this.#live(run)) return err('aborted');
    const mode = run.kind === 'objects' ? 'run' : run.kind;
    // 送った点の下限(objects は 1 万、join・split は 1)。下限に満たなければ投入せずに終える。
    if (run.points < (run.kind === 'objects' ? BIM_LIMITS.pointsMin : 1)) return this.#fail(run, bimErr('tooFewPoints'));
    this.#state = 'fitting';
    const { origin, box } = run.range;
    const listed = await this.#deps.listPanoramas(run.site.handle).catch(() => err('network'));
    if (!this.#live(run)) return err('aborted');
    const panoramas = panoramasIn(listed.ok ? listed.value : [], box).map((p) => p.position);
    let header;
    try {
      header = objectsHeader({
        mode,
        origin,
        ...(mode === 'run' ? { range: box } : {}),
        ...(mode === 'run' ? {} : { targets: run.targets.map((t) => ({ id: t.id, box: t.box, glb: t.glb })) }),
        ...(run.plane === null ? {} : { plane: run.plane }),
        members: run.members,
        labels: run.table,
        conditions: run.conditions,
        panoramas,
        points: run.points,
      });
    } catch {
      return this.#fail(run, bimErr('inferenceResponse'));
    }
    let input;
    try {
      input = await createObjectsInput(run.dir, header, run.targets.map((t) => t.glb));
    } catch {
      return this.#live(run) ? this.#fail(run, bimErr('disk')) : err('aborted');
    }
    if (!this.#live(run)) return err('aborted');
    if (!input.ok) return this.#fail(run, input);
    const requestId = req.requestId;
    const check = checkInputOpen(run.caps, { requestId, kind: 'bimObjects', header: input.value.header, totalBytes: input.value.totalBytes });
    if (check !== null) return this.#fail(run, bimErr(check === 'requestKind' ? 'objectsUnsupported' : 'tooManyPoints'));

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
      if (e.stage === undefined || !OBJECT_STAGES.has(e.stage)) return;
      run.stage = e.stage as BimProgressStage;
      const ratio = Math.min(1, Math.max(0, e.ratio ?? 0));
      if (e.stage === 'mesh') {
        // mesh の段は detail が塊の総数、ratio が済んだ塊の割合(§20.3.3)。
        const total = e.detail !== undefined && Number.isSafeInteger(e.detail) && e.detail >= 0 ? e.detail : 0;
        run.meshTotal = total;
        run.meshDone = Math.round(ratio * total);
        this.#deps.send(BIM_EVENTS.progress, { runId: run.id, stage: 'mesh', ratio, done: run.meshDone, total });
      } else {
        this.#deps.send(BIM_EVENTS.progress, { runId: run.id, stage: run.stage, ratio });
      }
    });
    let timedOut = false;
    let stopTimer: () => void = () => undefined;
    try {
      const sent = asBim(
        await sendMeshInput(this.#deps.provider, requestId, input.value, run.abort.signal, this.#deps.inputPartBytes, (id) => {
          jobId = id;
          run.jobId = id;
        }, 'bimObjects'),
      );
      if (!this.#live(run)) return err('aborted');
      if (!sent.ok) return this.#fail(run, sent);
      jobId = sent.value.jobId;
      run.jobId = jobId;
      stopTimer = this.#setTimer(() => {
        timedOut = true;
        wake();
      }, mode === 'run' ? BIM_OBJECTS_TIMEOUT_MS.run : BIM_OBJECTS_TIMEOUT_MS.edit);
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
      if (result.kind !== 'bimObjects' || result.value.totalBytes > BIM_RESULT_MAX_BYTES) return this.#fail(run, bimErr('inferenceResponse'));
      const path = join(run.dir, OBJECT_RESULT_FILE);
      const received = asBim(await receiveMeshResult(this.#deps.provider, jobId, result.value, path, run.abort.signal));
      if (!this.#live(run)) return err('aborted');
      if (!received.ok) return this.#fail(run, received);
      const bytes = new Uint8Array(await readFile(path));
      if (!this.#live(run)) return err('aborted');
      let read;
      try {
        read = parseObjectsResult(bytes, { mode, origin, members: new Set(run.members.map((m) => m.id)), labels: run.table, targets: run.targets.map((t) => t.id), uuid: this.#uuid });
      } catch {
        return this.#fail(run, bimErr('inferenceResponse'));
      }
      if (!read.ok) return this.#fail(run, read);
      if (read.value.status !== 'ok') return this.#fail(run, bimErr(read.value.status));
      // 塊が 1 つもできなければ記録を変えずに統計を添えて終える(§20.3.3)。
      if (read.value.objects.length === 0) return this.#fail(run, bimErr('noClusters', { stats: read.value.stats }));
      run.jobId = null;
      run.objects = read.value;
      run.libs = read.value.libs;
      this.#deps.work.startRemove(run.id);
      this.#state = 'fitted';
      return ok({ stats: { ...read.value.stats, members: run.members.length } as BimStats });
    } catch {
      return this.#live(run) ? this.#fail(run, bimErr('disk')) : err('aborted');
    } finally {
      off();
      stopTimer();
    }
  }

  // ---- bim:commit・bim:discard・bim:cancel ----

  async commit(runId: string): Promise<Result<BimCommitted>> {
    const found = this.#current(runId, ['fitted', 'saveFailed']);
    if (found !== null && found.kind !== 'fit') return this.#commitObjects(found);
    const run = found;
    if (run === null || run.fitted === null || run.stats === null) return err('aborted');
    this.#state = 'saving';
    const record: Omit<BimFitRunRecord, 'counts'> = {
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

  /**
   * オブジェクト化・つなぐ・分けるの保存(§20.4.3・§20.4.4)。初回に操作 ID を 1 つ発番して結果の全ファイルをその準備へ書き、
   * 同じ操作 ID で記録を書く(当て直し・保存し直しも同じ操作 ID で、準備を書き直さない)。
   */
  async #commitObjects(run: Run): Promise<Result<BimCommitted>> {
    const result = run.objects;
    if (result === null) return err('aborted');
    this.#state = 'saving';
    const scope = run.site.scope;
    const saveFailed = <T>(r: Result<T>): Result<T> => {
      if (this.#run === run) this.#state = 'saveFailed';
      return r;
    };
    if (run.op === null) run.op = this.#uuid();
    const op = run.op;
    if (!run.filesWritten) {
      const w = await this.#deps.repository.writeFiles(scope, op, result.files);
      if (this.#run !== run) return err('aborted');
      if (!w.ok) return saveFailed(w);
      run.filesWritten = true;
    }
    const now = this.#now().toISOString();
    const stats = result.stats;
    let r: Result<{ readonly version: string; readonly value: BimCommitted }>;
    if (run.kind === 'objects') {
      const record: Omit<BimObjectsRunRecord, 'counts'> = {
        kind: 'objects',
        runId: run.id,
        at: run.at,
        range: run.range.record,
        labels: run.table.map((l) => ({ id: l.labelId, name: l.name })),
        datasets: run.datasets,
        members: run.members.length,
        conditions: run.conditions,
        inference: { version: this.#deps.ai.status().version, libs: run.libs },
        stats,
      };
      const u = await this.#deps.repository.update(
        scope,
        (current) => {
          const merged = mergeObjects(current, record, run.range.box, result.objects, now);
          return ok({ record: merged.record, value: merged.counts });
        },
        BIM_RETRIES.commit,
        op,
      );
      r = u.ok ? ok({ version: u.value.version, value: { version: u.value.version, ...u.value.value } }) : u;
    } else {
      const targets = run.targets.map((t) => t.id);
      const u = await this.#deps.repository.update(
        scope,
        (current) => {
          if (run.kind === 'join') {
            const rec: Extract<BimEditRunRecord, { kind: 'join' }> = { kind: 'join', runId: run.id, at: run.at, targets, stats };
            const a = applyJoin(current, targets, result.objects[0]!, rec, now);
            return a.ok ? ok({ record: a.value.record, value: a.value.changed }) : a;
          }
          const rec: Extract<BimEditRunRecord, { kind: 'split' }> = { kind: 'split', runId: run.id, at: run.at, targets, plane: run.plane!, stats };
          const keep = result.objects.find((o) => o.role === 'keep')!;
          const other = result.objects.find((o) => o.role === 'new')!;
          const a = applySplit(current, targets[0]!, keep, other, rec, now);
          return a.ok ? ok({ record: a.value.record, value: a.value.changed }) : a;
        },
        BIM_RETRIES.commit,
        op,
      );
      r = u.ok ? ok({ version: u.value.version, value: { version: u.value.version, changed: u.value.value } }) : u;
    }
    if (this.#run !== run) return err('aborted');
    if (!r.ok) return saveFailed(r);
    this.#finish(run);
    return ok(r.value.value);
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
    // 準備したファイルを取りやめる(取りやめられなければ回収に任せる)。
    const op = run.op;
    this.#finish(run);
    if (op !== null) await this.#deps.repository.abortOperation(op);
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

  async export(req: BimExportRequest): Promise<Result<{ count: number; skipped: number }>> {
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
      const all = doc.value.state === 'ok' ? doc.value.record.members : [];
      const members = exportable(all);
      // 確定したオブジェクトは bim:load と同じ照合を通るものだけを出し、通らないものを数える(§20.4.5)。
      const candidates = exportableObjects(all);
      const files = candidates.length === 0 ? null : await this.#deps.repository.loadFiles(site.scope, candidates);
      if (!live()) return end(err('aborted'));
      const objects = candidates.flatMap((o) => {
        const glb = files?.glbs.get(o.id);
        return glb === undefined || files?.unreadable[o.id] !== undefined ? [] : [{ object: o, glb }];
      });
      const skipped = candidates.length - objects.length;
      if (members.length === 0 && objects.length === 0) return end(bimErr('nothingToExport'));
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
          ? { requestId: req.requestId, kind: 'ifcExport' as const, payload: ifcPayload({ scope: site.scope, siteName: site.siteName(), floors: floors.ok ? floors.value : [], members, objects, kindNames: req.kindNames }) }
          : { requestId: req.requestId, kind: 'glbExport' as const, payload: glbPayload(members, objects, req.kindNames) };
      // 要求の本文の見積もりが 64 MiB を超えれば投入しない(§20.4.5)。
      if (exportBodyBytes(request.payload) > EXPORT_BODY_MAX_BYTES) return end(bimErr('tooLarge'));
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
        count = members.length + objects.length;
      } else if (job.kind === 'glbExport') {
        bytes = job.value.bytes;
        count = job.value.count;
      } else return end(bimErr('inferenceResponse'));
      const written = await writeExportFile(path, bytes, ctl.abort.signal, this.#deps.exportFs);
      if (!written.ok) return end(written);
      return end(ok({ count, skipped }));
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
