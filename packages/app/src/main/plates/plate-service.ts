// プレートの読み取りの窓口 PlateService(詳細設計 §16.1.1・§16.3・§16.9・§16.12、機能設計 §15.10・§15.12)。
// plates:* の口を受け、実行の ID・世代・グループの写し・要求 ID と推論のジョブの対応・切り出しの ID の控え(面と範囲と見かけの大きさと写り)を持つ。
// 推論は推論の口(InferenceProvider)へ投入し、照合は plate-collate.ts、保存は PlateStore(データベースの worker thread)、切り出しの画像は PlateWork に頼む。
// 点群・まとめの判定・SQL は持たない。戻りは Result(例外を外へ出さない)で、パス・鍵・ポート・パノラマの画像を載せない(§16.9.1)。
// 実行は AI のラベル付けと合わせて 1 つずつ(実行の錠 RunLock を plate で取る)。
import { randomUUID as nodeRandomUUID } from 'node:crypto';
import type { AiPanorama, AiStatus, AiReason } from '../../shared/ai-api.ts';
import { FACE_COUNT, FACE_SIZE, FINE_FACE_COUNT } from '../../shared/pano-geometry.ts';
import {
  PLATE_EVENTS,
  PLATE_LIMITS,
  type CropInfo,
  type GroupSnapshot,
  type GroupsImportAnswer,
  type GroupsImported,
  type GroupsImportPreview,
  type PlateChanged,
  type PlateCommitRequest,
  type PlateCommitted,
  type PlateCropRequest,
  type PlateDeleteRequest,
  type PlateDetectRequest,
  type PlateDetected,
  type PlateExportCsvRequest,
  type PlateGetRequest,
  type PlateImageRequest,
  type PlatePrepareRequest,
  type PlatePrepared,
  type PlateQueried,
  type PlateQueryRequest,
  type PlateReadRequest,
  type PlateUpdateRequest,
  type Reading,
  type RecordDetail,
  type Sighting,
  editItemsAllowed,
} from '../../shared/plate-api.ts';
import { sightingQuality } from '../../shared/plate-cluster.ts';
import type { GroupDef } from '../../shared/plate-group.ts';
import { type Result, type ResultReason, err, ok } from '../../shared/result.ts';
import { FACE_MASK_BYTES, type PanoWorkerPort, failureOf } from '../ai/ai-service.ts';
import type { LabelScope } from '../ai/label-repository.ts';
import type { PanoPlateCropItem, PanoPlateMergeFace, PanoRequest, PanoResponse } from '../ai/pano-protocol.ts';
import { fetchNvr, listPanoramas, type PanoImage, type PanoSourcePort } from '../ai/pano-source.ts';
import type { PlateCropResult } from '../ai/plate-crop.ts';
import type { RunLease, RunLock } from '../ai/run-lock.ts';
import { type Capabilities, type InferenceProvider, type JobEvent, type JobRequest, type JobResult, type Lane, checkRequest, laneOf } from '../ai/provider/inference-provider.ts';
import { type CollateOcr, type CollateVlm, collate } from './plate-collate.ts';
import type { CsvFileWriter } from './plate-csv.ts';
import type { CommitCrop, CommitInput, DbStats } from './plate-db-core.ts';
import type { GroupsError, GroupsResult, PickOpenPath, PickSavePath, PlateGroups } from './plate-groups.ts';
import type { PlateStore } from './plate-store.ts';
import type { PlateWork, WorkStats } from './plate-work.ts';

/** パノラマの worker の取り消しの猶予(§15.6.2 と同じ)。 */
export const PLATE_WORKER_GRACE_MS = 2_000;
const FACE_RGB_BYTES = FACE_SIZE * FACE_SIZE * 3;
const TERMINAL = new Set<JobEvent['state']>(['done', 'failed', 'cancelled']);
/** 面の状態 → そのパノラマを飛ばす理由(§15.17.3 の表)。 */
const FACE_SKIP: Readonly<Record<string, AiReason>> = { badFormat: 'faceFormat', timeout: 'faceTimeout', modelFailed: 'faceModel' };

/** 開いたサイト(Backend が siteOpen の成功で渡す)。instanceId はデータベースの置き場を決める。 */
export interface PlateOpenSite {
  readonly handle: number;
  readonly instanceId: string;
  readonly scope: LabelScope;
  readonly source: PanoSourcePort;
}

/** Backend(ipc.ts)が呼ぶ口。 */
export interface PlateBackendHooks {
  siteOpened(site: PlateOpenSite): void;
  /** site:close・選択の変更・インスタンスの削除。 */
  siteClosed(): void;
  /** ログアウト・更新の拒否。 */
  sessionLost(): void;
  instanceRemoved(instanceId: string): Promise<unknown>;
}

/** 切り出しの JPEG を RGB へ(readText の本文。§16.4.2)。読めなければ null。 */
export type DecodeJpeg = (jpeg: Uint8Array) => Promise<{ readonly width: number; readonly height: number; readonly rgb: Uint8Array } | null>;

/** CSV の書き手を開く(既定は CsvFileWriter.open)。 */
export type OpenCsv = (path: string, lang: 'ja' | 'en') => Promise<Result<Pick<CsvFileWriter, 'write' | 'finish' | 'abort'>>>;

export interface PlateServiceDeps {
  readonly provider: InferenceProvider;
  readonly lock: RunLock;
  /** AiService の今の状態(plates の可否)と能力(AiService.capabilities)。 */
  readonly aiStatus: () => AiStatus;
  readonly capabilities: () => Promise<Capabilities | null>;
  readonly groups: Pick<PlateGroups, 'list' | 'get' | 'save' | 'remove' | 'reset' | 'lock' | 'unlock' | 'exportTo' | 'importBegin' | 'importFinish'>;
  readonly store: Pick<PlateStore, 'openSite' | 'closeSite' | 'query' | 'get' | 'image' | 'commit' | 'update' | 'delete' | 'exportRows' | 'stats' | 'removeInstance'>;
  readonly work: Pick<PlateWork, 'write' | 'read' | 'remove' | 'stats'>;
  /** 最初の要求で 1 本作る(dist/main/pano-worker.mjs。AiService とは別の 1 本)。 */
  readonly createWorker: () => PanoWorkerPort;
  readonly decodeJpeg: DecodeJpeg;
  /** 作業の置き場(ユーザーデータ)のディスクの空きのバイト数。 */
  readonly freeDiskBytes: () => Promise<number>;
  /** plates:changed。 */
  readonly send: (channel: string, payload: PlateChanged) => void;
  readonly pickGroupsSavePath: PickSavePath;
  readonly pickGroupsOpenPath: PickOpenPath;
  /** CSV の保存のダイアログ(既定の名前を受け、選んだパスか取りやめの null)。 */
  readonly pickCsvPath: (defaultName: string) => Promise<string | null>;
  readonly openCsv: OpenCsv;
  /** CSV の置かれた場所の名前の言語。 */
  readonly language: () => 'ja' | 'en';
  readonly now?: () => number;
  readonly randomUUID?: () => string;
}

/** 実行の状態(試験の口 plates() の run.state)。 */
export type PlateRunState = 'running' | 'committing' | 'failedCommit';

interface SiteState extends PlateOpenSite {
  images: Map<number, PanoImage> | null;
  readonly abort: AbortController;
}

/** 探し終えて切り出しを待つパノラマ(worker が .nvr を持っている)。 */
interface Detected {
  readonly requestId: number;
  readonly image: PanoImage;
  readonly sightingIds: ReadonlySet<number>;
}

/** 切り出しの ID の控え(§16.1.1)。 */
interface CropRecord {
  readonly info: CropInfo;
  readonly sighting: Sighting;
  readonly outline: readonly (readonly [number, number])[] | null;
}

/** 推論の口の要求(detect-pano・read)の取り消しの手。 */
interface Pending {
  readonly abort: AbortController;
  readonly jobIds: Set<string>;
  readonly cancelled: Promise<void>;
  readonly cancel: () => void;
}

interface Run {
  readonly runId: string;
  readonly handle: number;
  readonly lease: RunLease;
  readonly snapshots: readonly GroupSnapshot[];
  readonly request: PlatePrepareRequest;
  readonly startedAt: string;
  readonly caps: Capabilities;
  state: PlateRunState;
  nextSightingId: number;
  nextCropId: number;
  readonly sightings: Map<number, Sighting>;
  readonly detected: Map<number, Detected>;
  readonly crops: Map<string, CropRecord>;
  detecting: number | null;
  readonly pending: Map<number, Pending>;
}

/** グループの口の失敗を Result へ(index は ResultError の detail に載せる。key は文言にしないので運ばない)。 */
function groupsResult<T>(r: GroupsResult<T>): Result<T> {
  if (r.ok) return ok(r.value);
  const e: GroupsError = r.error;
  return err(e.kind, { ...(e.reason === undefined ? {} : { reason: e.reason as ResultReason }), ...(e.index === undefined ? {} : { detail: e.index }) });
}

const pad2 = (n: number): string => String(n).padStart(2, '0');

/** CSV の既定のファイル名 plates-<サイト ID>-<YYYYMMDD>.csv(§16.10。日付は PC の時刻)。 */
export function csvFileName(siteId: number, at: Date): string {
  return `plates-${siteId}-${at.getFullYear()}${pad2(at.getMonth() + 1)}${pad2(at.getDate())}.csv`;
}

export class PlateService implements PlateBackendHooks {
  readonly #deps: PlateServiceDeps;
  readonly #uuid: () => string;
  readonly #now: () => number;
  #site: SiteState | null = null;
  #run: Run | null = null;
  // パノラマの worker。
  #worker: PanoWorkerPort | null = null;
  #workerGen = 0;
  readonly #workerWaits = new Map<number, (r: PanoResponse | null) => void>();
  #graceTimer: ReturnType<typeof setTimeout> | undefined;
  // 試験の口(§16.13)の数え。
  readonly #submitted = { plateDetect: 0, vlm: 0, ocr: 0 };
  readonly #lanesNow: Record<Lane, number> = { gpu: 0, cpu: 0 };
  readonly #lanesMax: Record<Lane, number> = { gpu: 0, cpu: 0 };

  constructor(deps: PlateServiceDeps) {
    this.#deps = deps;
    this.#uuid = deps.randomUUID ?? nodeRandomUUID;
    this.#now = deps.now ?? Date.now;
  }

  // ---- サイト(Backend の口) ----

  siteOpened(site: PlateOpenSite): void {
    void this.#endRun();
    this.#site?.abort.abort();
    this.#site = { ...site, images: null, abort: new AbortController() };
    void this.#deps.store.openSite({ instanceId: site.instanceId, instanceUrl: site.scope.instanceUrl, siteId: site.scope.siteId });
  }

  siteClosed(): void {
    void this.#endRun();
    this.#site?.abort.abort();
    this.#site = null;
    void this.#deps.store.closeSite();
  }

  sessionLost(): void {
    void this.#endRun();
  }

  instanceRemoved(instanceId: string): Promise<Result<void>> {
    return this.#deps.store.removeInstance(instanceId);
  }

  #siteFor(handle: number): SiteState | null {
    return this.#site !== null && this.#site.handle === handle ? this.#site : null;
  }

  async #images(site: SiteState): Promise<Result<Map<number, PanoImage>>> {
    if (site.images !== null) return ok(site.images);
    const listed = await listPanoramas(site.source);
    if (!listed.ok) return listed;
    if (this.#site !== site) return err('aborted');
    site.images = new Map(listed.value.images.map((i) => [i.imageId, i]));
    return ok(site.images);
  }

  /** 今の実行(実行の ID が合い、保存中でないもの)。 */
  #runFor(runId: string, states: readonly PlateRunState[] = ['running']): Run | null {
    const run = this.#run;
    return run !== null && run.runId === runId && states.includes(run.state) ? run : null;
  }

  // ---- 実行の終わり ----

  /** 実行を捨てる: 推論のジョブを取り消し、worker の .nvr を捨て、作業の置き場を消し、グループの写しの印を外して錠を返す。 */
  async #endRun(): Promise<void> {
    const run = this.#run;
    if (run === null) return;
    this.#run = null;
    const cancels = [...run.pending.values()].map((p) => this.#cancelPending(p));
    if (run.detected.size > 0 || this.#workerWaits.size > 0) this.#cancelWorker();
    this.#deps.groups.unlock();
    run.lease.release();
    await Promise.all(cancels);
    await this.#deps.work.remove(run.runId);
  }

  async #cancelPending(p: Pending): Promise<void> {
    if (p.abort.signal.aborted) return;
    p.cancel();
    await Promise.all([...p.jobIds].map((id) => this.#deps.provider.cancel(id).catch(() => undefined)));
  }

  /** アプリの終了(before-quit)。今の実行を捨てる。 */
  async shutdown(): Promise<void> {
    await this.#endRun();
    const w = this.#worker;
    this.#worker = null;
    if (w !== null) void w.terminate().catch(() => undefined);
  }

  // ---- 準備(§16.9.1) ----

  /** plates:prepare。錠・グループ・空き・使えるかを確かめ、写しを作って錠を取る(拒むときは錠を取らない)。 */
  async prepare(req: PlatePrepareRequest): Promise<Result<PlatePrepared>> {
    const site = this.#siteFor(req.handle);
    if (site === null) return err('aborted');
    if (this.#run !== null || this.#deps.lock.owner() !== null) return err('busy');
    const defs: GroupDef[] = [];
    for (const id of req.groupIds) {
      const g = this.#deps.groups.get(id);
      if (g === null || !g.enabled) return err('invalidArgument');
      defs.push(g);
    }
    const plates = this.#deps.aiStatus().plates;
    if (!plates.usable) return err('inference', { reason: (plates.reasons[0] ?? 'inferenceDown') as ResultReason });
    const free = await this.#deps.freeDiskBytes().catch(() => 0);
    if (free < PLATE_LIMITS.workFreeMin) return err('inference', { reason: 'disk', detail: PLATE_LIMITS.workFreeMin });
    const caps = await this.#deps.capabilities();
    if (caps === null || !caps.available || !caps.requestKinds.includes('plateDetect') || !caps.requestKinds.includes('readText')) return err('inference', { reason: 'noSentence' });
    const images = await this.#images(site);
    if (!images.ok) return images;
    if (this.#siteFor(req.handle) !== site || this.#run !== null) return err('aborted');
    const lease = this.#deps.lock.acquire('plate');
    if (lease === null) return err('busy');
    const snapshots: GroupSnapshot[] = defs.map((def) => ({ groupId: def.id, rev: def.rev, def }));
    this.#deps.groups.lock(req.groupIds);
    const runId = this.#uuid();
    this.#run = {
      runId,
      handle: req.handle,
      lease,
      snapshots,
      request: req,
      startedAt: new Date(this.#now()).toISOString(),
      caps,
      state: 'running',
      nextSightingId: 0,
      nextCropId: 1,
      sightings: new Map(),
      detected: new Map(),
      crops: new Map(),
      detecting: null,
      pending: new Map(),
    };
    const panoramas: AiPanorama[] = [...images.value.values()].map((i) => ({ imageId: i.imageId, datasetId: i.datasetId, position: i.position, hidden: i.hidden }));
    return ok({ runId, snapshots, panoramas });
  }

  /** plates:discard。作業の置き場を消し、実行を捨てて錠を返す。 */
  async discard(runId: string): Promise<Result<void>> {
    if (this.#runFor(runId, ['running', 'failedCommit']) === null) return err('invalidArgument');
    await this.#endRun();
    return ok(undefined);
  }

  // ---- 推論のジョブ ----

  #newPending(run: Run, requestId: number): Pending {
    let resolve!: () => void;
    const cancelled = new Promise<void>((r) => (resolve = r));
    const abort = new AbortController();
    const p: Pending = {
      abort,
      jobIds: new Set(),
      cancelled,
      cancel: () => {
        if (abort.signal.aborted) return;
        abort.abort();
        resolve();
      },
    };
    run.pending.set(requestId, p);
    return p;
  }

  #countSubmit(request: JobRequest): void {
    if (request.kind === 'plateDetect') this.#submitted.plateDetect++;
    else if (request.kind === 'readText') this.#submitted[request.payload.reader]++;
    const lane = laneOf(request);
    this.#lanesNow[lane]++;
    this.#lanesMax[lane] = Math.max(this.#lanesMax[lane], this.#lanesNow[lane]);
  }

  /** ジョブを 1 つ投入し、done・failed・cancelled を待って結果を受ける。取り消しで切れたら cancelled。 */
  async #runJob(request: JobRequest, p: Pending): Promise<JobResult> {
    let wanted: string | null = null;
    const ended = new Set<string>();
    let release!: () => void;
    const finished = new Promise<void>((r) => (release = r));
    const off = this.#deps.provider.onJob((e) => {
      if (!TERMINAL.has(e.state)) return;
      ended.add(e.jobId);
      if (e.jobId === wanted) release();
    });
    const lane = laneOf(request);
    this.#countSubmit(request);
    try {
      if (p.abort.signal.aborted) return { ok: false, failure: 'cancelled' };
      const { jobId } = await this.#deps.provider.submit(request);
      p.jobIds.add(jobId);
      if (p.abort.signal.aborted) {
        await this.#deps.provider.cancel(jobId).catch(() => undefined);
        return { ok: false, failure: 'cancelled' };
      }
      wanted = jobId;
      if (ended.has(jobId)) release();
      await Promise.race([finished, p.cancelled]);
      if (p.abort.signal.aborted) return { ok: false, failure: 'cancelled' };
      return await this.#deps.provider.result(jobId);
    } finally {
      this.#lanesNow[lane]--;
      off();
    }
  }

  #tierOf(caps: Capabilities): number {
    return caps.tier ?? caps.autoTier ?? 1;
  }

  /** plates:cancel。要求 ID のジョブの取り消しを呼び、.nvr の取得を切った時点で返す。知らない ID は何もしない。 */
  async cancel(requestIds: readonly number[]): Promise<Result<void>> {
    const run = this.#run;
    if (run !== null) {
      const found = requestIds.map((id) => run.pending.get(id)).filter((p): p is Pending => p !== undefined);
      if (found.length > 0 && run.detecting !== null && requestIds.includes(run.detecting)) this.#cancelWorker();
      await Promise.all(found.map((p) => this.#cancelPending(p)));
    }
    return ok(undefined);
  }

  // ---- 探す(plates:detect-pano) ----

  /** plates:detect-pano(§16.9.1・§16.4.1)。.nvr を取り、面を口の上限ごとのジョブに分けて順に投入し、写りに番号を振って返す。同時に 1 つ。 */
  async detectPano(req: PlateDetectRequest): Promise<Result<PlateDetected>> {
    const run = this.#runFor(req.runId);
    const site = this.#site;
    if (run === null || site === null || site.handle !== run.handle) return err('invalidArgument');
    if (run.detecting !== null || run.pending.has(req.requestId) || run.detected.has(req.imageId)) return err('invalidArgument');
    const image = site.images?.get(req.imageId);
    if (image === undefined) return err('invalidArgument');
    run.detecting = req.requestId;
    const p = this.#newPending(run, req.requestId);
    try {
      const r = await Promise.race([this.#detectWork(run, site, image, req.requestId, p), p.cancelled.then(() => err('aborted') as Result<never>)]);
      if (!r.ok) this.#release(req.requestId);
      return this.#run === run ? r : err('aborted');
    } finally {
      run.pending.delete(req.requestId);
      if (run.detecting === req.requestId) run.detecting = null;
    }
  }

  async #detectWork(run: Run, site: SiteState, image: PanoImage, requestId: number, p: Pending): Promise<Result<PlateDetected>> {
    const signal = p.abort.signal;
    const nvr = await fetchNvr(site.source, image, signal);
    if (signal.aborted) return err('aborted');
    if (!nvr.ok) return nvr;
    const fine = run.request.conditions.fine;
    const gen = this.#workerGen;
    const facesReply = await this.#workerCall({ type: 'plateFaces', generation: gen, requestId, nvr: nvr.value, fine }, [nvr.value.buffer as ArrayBuffer]);
    if (signal.aborted) return err('aborted');
    if (facesReply === null) return err('skipped', { reason: 'panoCorrupt' });
    if (facesReply.type === 'failure') return err('skipped', { reason: facesReply.reason === 'panoCorrupt' ? 'panoCorrupt' : 'responseShape' });
    const count = fine ? FINE_FACE_COUNT : FACE_COUNT;
    if (facesReply.type !== 'plateFaces' || facesReply.faces.length !== count || !facesReply.faces.every((f) => f.byteLength === FACE_RGB_BYTES)) return err('skipped', { reason: 'panoCorrupt' });
    const masks = await this.#detectFaces(run, facesReply.faces, p);
    if (signal.aborted) return err('aborted');
    if (!masks.ok) return masks;
    const transfer = [...new Set(masks.value.flatMap((f) => f.plates.map((o) => o.mask.buffer as ArrayBuffer)))];
    const merged = await this.#workerCall({ type: 'plateMerge', generation: gen, requestId, faces: masks.value }, transfer);
    if (signal.aborted) return err('aborted');
    if (merged === null || merged.type === 'failure' || merged.type !== 'plateMerged') return err('skipped', { reason: merged !== null && merged.type === 'failure' && merged.reason === 'panoCorrupt' ? 'panoCorrupt' : 'responseShape' });
    const sightings: Sighting[] = merged.sightings.map((s) => ({
      sightingId: run.nextSightingId++,
      imageId: image.imageId,
      datasetId: image.datasetId,
      panoPosition: image.position,
      extentRle: s.extentRle,
      angularBox: s.angularBox,
      candidates: s.candidates,
      edgeCut: s.edgeCut,
    }));
    for (const s of sightings) run.sightings.set(s.sightingId, s);
    // 写りが無ければ切り出しは来ないので .nvr を捨てる。
    if (sightings.length === 0) this.#release(requestId);
    else run.detected.set(image.imageId, { requestId, image, sightingIds: new Set(sightings.map((s) => s.sightingId)) });
    return ok({ sightings, pose: { position: image.position, quaternion: image.quaternion } });
  }

  /** 面を能力の 1 ジョブの面の数ごとの組に分け(24 面は 6 面ずつ 4 つ)、前が済んでから次を投入する。 */
  async #detectFaces(run: Run, faces: readonly Uint8Array[], p: Pending): Promise<Result<PanoPlateMergeFace[]>> {
    const caps = run.caps;
    const per = Math.max(1, Math.floor(caps.limits.facesPerJobMax));
    const groups = run.snapshots.map((s) => ({ id: s.groupId, prompt: s.def.detect.prompt.replace(/\s*\n\s*/g, ' '), samWord: s.def.detect.samWord }));
    const ids = new Set(groups.map((g) => g.id));
    const out: PanoPlateMergeFace[] = [];
    for (let start = 0; start < faces.length; start += per) {
      const group = faces.slice(start, start + per).map((rgb, i) => ({ face: start + i, rgb }));
      const request: JobRequest = { requestId: this.#uuid(), kind: 'plateDetect', tier: this.#tierOf(caps), payload: { faceSize: FACE_SIZE, faces: group, groups, threshold: 0.5 } };
      const check = checkRequest(caps, request);
      if (check !== null) return err('inference', { reason: check === 'requestKind' ? 'noSentence' : 'providerLimits' });
      const r = await this.#runJob(request, p);
      if (p.abort.signal.aborted) return err('aborted');
      if (!r.ok) return failureOf(r);
      if (r.kind !== 'plateDetect') return err('skipped', { reason: 'responseShape' });
      const got = new Map(r.value.faces.map((f) => [f.face, f]));
      if (r.value.faces.length !== group.length || got.size !== group.length) return err('skipped', { reason: 'responseShape' });
      for (const g of group) {
        const f = got.get(g.face);
        if (f === undefined) return err('skipped', { reason: 'responseShape' });
        const skip = FACE_SKIP[f.status];
        if (skip !== undefined) return err('skipped', { reason: skip });
        if (f.plates.length > PLATE_LIMITS.cropsPerCall || !f.plates.every((b) => b.mask instanceof Uint8Array && b.mask.byteLength === FACE_MASK_BYTES)) return err('skipped', { reason: 'responseShape' });
        out.push({
          face: f.face,
          plates: f.plates.map((b) => ({ mask: b.mask, candidates: b.groups.filter((c) => ids.has(c.id) && Number.isFinite(c.score)).map((c) => ({ groupId: c.id, score: c.score })) })),
        });
      }
    }
    return ok(out);
  }

  // ---- 切り出し(plates:crop) ----

  /** plates:crop(§16.9.1・§16.5.4)。worker が切り出した JPEG を作業の置き場に書き、切り出しの ID を振って CropInfo を返す。 */
  async crop(req: PlateCropRequest): Promise<Result<CropInfo[]>> {
    const run = this.#runFor(req.runId);
    if (run === null) return err('invalidArgument');
    const detected = run.detected.get(req.imageId);
    if (detected === undefined || !req.plates.every((p) => detected.sightingIds.has(p.sightingId))) return err('invalidArgument');
    run.detected.delete(req.imageId);
    if (req.plates.length === 0) {
      this.#release(detected.requestId);
      return ok([]);
    }
    const items: (PanoPlateCropItem & { readonly sightingId: number })[] = req.plates.map((p) => ({
      cropId: `c${run.nextCropId++}`,
      sightingId: p.sightingId,
      shape: p.shape,
      panoPosition: detected.image.position,
      q: detected.image.quaternion,
    }));
    const reply = await this.#workerCall(
      { type: 'plateCrop', generation: this.#workerGen, requestId: detected.requestId, items: items.map(({ sightingId: _s, ...i }) => i) },
      [],
    );
    if (this.#run !== run) return err('aborted');
    if (reply === null) return err('skipped', { reason: 'panoCorrupt' });
    if (reply.type === 'failure') return reply.reason === 'workFile' ? err('inference', { reason: 'workFile' }) : err('skipped', { reason: reply.reason === 'panoCorrupt' ? 'panoCorrupt' : 'responseShape' });
    if (reply.type !== 'plateCropped' || reply.crops.length !== items.length) return err('skipped', { reason: 'responseShape' });
    const out: CropInfo[] = [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i]!;
      const c: PlateCropResult = reply.crops[i]!;
      if (c.cropId !== item.cropId) return err('skipped', { reason: 'responseShape' });
      if (c.unreadable === null) {
        if (c.crop === null || c.context === null) return err('skipped', { reason: 'responseShape' });
        for (const [kind, jpeg] of [['crop', c.crop], ['context', c.context]] as const) {
          const w = await this.#deps.work.write(run.runId, item.cropId, kind, jpeg);
          if (!w.ok) return err('inference', { reason: 'workFile' });
        }
      }
      const info: CropInfo = {
        cropId: item.cropId,
        sightingId: item.sightingId,
        shape: item.shape,
        apparentPx: c.apparentPx,
        viewAngleDeg: c.viewAngleDeg,
        distance: c.distance,
        quality: sightingQuality(c.viewAngleDeg, c.apparentPx, c.unreadable),
        unreadable: c.unreadable,
      };
      run.crops.set(item.cropId, { info, sighting: run.sightings.get(item.sightingId)!, outline: c.outline });
      out.push(info);
    }
    return this.#run === run ? ok(out) : err('aborted');
  }

  // ---- 読む(plates:read) ----

  /** 切り出しの写りのグループ(実行の写しのうち確からしさの最も高い候補)。 */
  #groupOf(run: Run, crop: CropRecord): GroupDef | null {
    for (const c of crop.sighting.candidates) {
      const s = run.snapshots.find((x) => x.groupId === c.groupId);
      if (s !== undefined) return s.def;
    }
    return run.snapshots[0]?.def ?? null;
  }

  /** plates:read(§16.12.1)。vlm と ocr を別の通り道で同時に投入し(cpu の通り道が無ければ順に)、両方を待って照合する。 */
  async read(req: PlateReadRequest): Promise<Result<Reading>> {
    const run = this.#runFor(req.runId);
    if (run === null) return err('invalidArgument');
    const crop = run.crops.get(req.cropId);
    if (crop === undefined || crop.info.unreadable !== null || run.pending.has(req.requestId)) return err('invalidArgument');
    const group = this.#groupOf(run, crop);
    if (group === null) return err('invalidArgument');
    const p = this.#newPending(run, req.requestId);
    try {
      const r = await Promise.race([this.#readWork(run, crop, group, p), p.cancelled.then(() => err('aborted') as Result<never>)]);
      return this.#run === run ? r : err('aborted');
    } finally {
      run.pending.delete(req.requestId);
    }
  }

  async #readWork(run: Run, crop: CropRecord, group: GroupDef, p: Pending): Promise<Result<Reading>> {
    const jpeg = await this.#deps.work.read(run.runId, crop.info.cropId, 'crop');
    if (p.abort.signal.aborted) return err('aborted');
    if (!jpeg.ok) return err('inference', { reason: 'workFile' });
    const image = await this.#deps.decodeJpeg(jpeg.value).catch(() => null);
    if (p.abort.signal.aborted) return err('aborted');
    if (image === null || image.rgb.byteLength !== image.width * image.height * 3) return err('inference', { reason: 'workFile' });
    const caps = run.caps;
    const tier = this.#tierOf(caps);
    const base = { width: image.width, height: image.height, rgb: image.rgb, script: group.hint.script, vertical: group.hint.vertical };
    const vlmReq: JobRequest = {
      requestId: this.#uuid(),
      kind: 'readText',
      tier,
      payload: { ...base, reader: 'vlm', items: group.items.map((i) => ({ key: i.key, name: i.name })), hint: group.hint.text, direction: group.direction },
    };
    const ocrReq: JobRequest = { requestId: this.#uuid(), kind: 'readText', tier, payload: { ...base, reader: 'ocr' } };
    for (const r of [vlmReq, ocrReq]) {
      const check = checkRequest(caps, r);
      if (check !== null) return err('inference', { reason: check === 'reader' ? 'ocrNotInstalled' : 'providerLimits' });
    }
    // 並べて投入できる組(gpu 1 つと ocr 1 つ)なら同時に、そうでなければ順に(§15.9)。
    let vlmRes: JobResult;
    let ocrRes: JobResult;
    if (caps.lanes.cpu >= 1 && caps.lanes.gpu >= 1) [vlmRes, ocrRes] = await Promise.all([this.#runJob(vlmReq, p), this.#runJob(ocrReq, p)]);
    else {
      vlmRes = await this.#runJob(vlmReq, p);
      ocrRes = p.abort.signal.aborted ? { ok: false, failure: 'cancelled' } : await this.#runJob(ocrReq, p);
    }
    if (p.abort.signal.aborted) return err('aborted');
    // 読み手の status の失敗はその読み手の失敗(照合が扱う)。推論の口の失敗の種別は実行を止める(§16.12.3)。
    if (!vlmRes.ok) return failureOf(vlmRes);
    if (!ocrRes.ok) return failureOf(ocrRes);
    const vlm = toCollateVlm(vlmRes);
    const ocr = toCollateOcr(ocrRes);
    if (vlm === null || ocr === null) return err('inference', { reason: 'inferenceResponse' });
    return ok(collate({ cropId: crop.info.cropId, shape: crop.info.shape, group, vlm, ocr }));
  }

  // ---- 保存(plates:commit) ----

  /**
   * plates:commit(§16.9.1)。実行の ID ごとに 1 回だけ通る。読みの切り出しの ID が今の実行のもので、グループの写しが実行の写しであることを確かめ、
   * 切り出しの画像を作業の置き場から読んで PlateStore へ渡す。成功で作業の置き場を消して錠を返し plates:changed {all}。失敗は結果を残してやり直せる。
   */
  async commit(req: PlateCommitRequest): Promise<Result<PlateCommitted>> {
    const run = this.#runFor(req.runId, ['running', 'failedCommit']);
    if (run === null) return err('invalidArgument');
    for (const c of req.clusters) {
      if (!run.snapshots.some((s) => s.groupId === c.groupSnapshot.groupId && s.rev === c.groupSnapshot.rev)) return err('invalidArgument');
      if (!c.readings.every((r) => run.crops.has(r.cropId))) return err('invalidArgument');
    }
    const before = run.state;
    run.state = 'committing';
    const crops: Record<string, CommitCrop> = {};
    for (const cropId of new Set(req.clusters.flatMap((c) => c.readings.map((r) => r.cropId)))) {
      const rec = run.crops.get(cropId)!;
      const cropJpeg = await this.#deps.work.read(run.runId, cropId, 'crop');
      const contextJpeg = await this.#deps.work.read(run.runId, cropId, 'context');
      if (!cropJpeg.ok || !contextJpeg.ok) {
        run.state = before === 'committing' ? 'running' : before;
        return err('storage', { reason: 'workFile' });
      }
      crops[cropId] = {
        imageId: rec.sighting.imageId,
        datasetId: rec.sighting.datasetId,
        panoPosition: rec.sighting.panoPosition,
        box: rec.sighting.angularBox,
        distance: rec.info.distance,
        viewAngleDeg: rec.info.viewAngleDeg,
        apparentPx: rec.info.apparentPx,
        quality: rec.info.quality,
        shape: rec.info.shape,
        outline: rec.outline,
        cropJpeg: cropJpeg.value,
        contextJpeg: contextJpeg.value,
      };
    }
    const status = this.#deps.aiStatus();
    const input: CommitInput = {
      run: {
        runId: run.runId,
        ending: req.ending,
        startedAt: run.startedAt,
        snapshots: run.snapshots,
        targetCount: run.request.count,
        models: run.caps.models.map((m) => ({ id: m.id, revision: m.revision })),
        tier: status.tier ?? run.caps.tier,
        precision: status.precision ?? run.caps.precision,
        form: status.form,
        conditions: run.request.conditions,
        counts: req.counts,
      },
      clusters: req.clusters,
      crops,
    };
    const r = await this.#deps.store.commit(input);
    if (this.#run !== run) return err('aborted');
    if (!r.ok) {
      run.state = 'failedCommit';
      return r;
    }
    await this.#endRun();
    this.#changed({ handle: run.handle, ids: [], all: true });
    return ok(r.value);
  }

  #changed(payload: PlateChanged): void {
    this.#deps.send(PLATE_EVENTS.changed, payload);
  }

  // ---- 一覧・詳細・画像・直し・消す・CSV ----

  async query(req: PlateQueryRequest): Promise<Result<PlateQueried>> {
    if (this.#siteFor(req.handle) === null) return err('aborted');
    const r = await this.#deps.store.query({ filter: req.filter, sort: req.sort, offset: req.offset, limit: req.limit });
    return this.#siteFor(req.handle) === null ? err('aborted') : r;
  }

  async get(req: PlateGetRequest): Promise<Result<RecordDetail>> {
    if (this.#siteFor(req.handle) === null) return err('aborted');
    const r = await this.#deps.store.get(req.id);
    return this.#siteFor(req.handle) === null ? err('aborted') : r;
  }

  /** plates:image。保存した読みはデータベースから、実行の切り出しは作業の置き場から(4 MiB まで)。 */
  async image(req: PlateImageRequest): Promise<Result<Uint8Array>> {
    let r: Result<Uint8Array>;
    if ('handle' in req) {
      if (this.#siteFor(req.handle) === null) return err('aborted');
      r = await this.#deps.store.image(req.readingId, req.kind);
    } else {
      const run = this.#runFor(req.runId, ['running', 'committing', 'failedCommit']);
      const crop = run?.crops.get(req.cropId);
      if (run === null || crop === undefined || crop.info.unreadable !== null) return err('invalidArgument');
      r = await this.#deps.work.read(run.runId, req.cropId, req.kind);
    }
    if (r.ok && r.value.byteLength > PLATE_LIMITS.imageBytesMax) return err('invalid', { reason: 'length' });
    return r;
  }

  /** plates:update。edit の items はその記録のグループ(替えるなら替えた先のグループ)の項目のキーだけを受ける。 */
  async update(req: PlateUpdateRequest): Promise<Result<RecordDetail>> {
    if (this.#siteFor(req.handle) === null) return err('aborted');
    const change = req.change;
    if (change.op === 'edit' && change.groupId !== undefined && this.#deps.groups.get(change.groupId) === null) return err('invalidArgument');
    if (change.op === 'edit' && change.items !== undefined) {
      let keys: readonly string[];
      if (change.groupId !== undefined) keys = this.#deps.groups.get(change.groupId)!.items.map((i) => i.key);
      else {
        const detail = await this.#deps.store.get(req.id);
        if (!detail.ok) return detail;
        keys = detail.value.snapshot.def.items.map((i) => i.key);
      }
      if (!editItemsAllowed(change, keys)) return err('invalidArgument');
    }
    const r = await this.#deps.store.update({ id: req.id, expectedUpdatedAt: req.expectedUpdatedAt, change });
    if (r.ok && this.#siteFor(req.handle) !== null) this.#changed({ handle: req.handle, ids: [req.id], all: false });
    return r;
  }

  async delete(req: PlateDeleteRequest): Promise<Result<{ deleted: number }>> {
    if (this.#siteFor(req.handle) === null) return err('aborted');
    const r = await this.#deps.store.delete(req.target);
    if (r.ok && this.#siteFor(req.handle) !== null) this.#changed({ handle: req.handle, ids: [], all: true });
    return r.ok ? ok({ deleted: r.value.deleted }) : r;
  }

  /** plates:export-csv(§16.10)。保存のダイアログで決めたパスへ、一時ファイルに塊ごとに書いて rename する。取りやめは aborted。 */
  async exportCsv(req: PlateExportCsvRequest): Promise<Result<{ written: number }>> {
    const site = this.#siteFor(req.handle);
    if (site === null) return err('aborted');
    let path: string | null;
    try {
      path = await this.#deps.pickCsvPath(csvFileName(site.scope.siteId, new Date(this.#now())));
    } catch {
      return err('aborted');
    }
    if (path === null) return err('aborted');
    const writer = await this.#deps.openCsv(path, this.#deps.language());
    if (!writer.ok) return writer;
    const args = req.target === 'all' ? { target: 'all' as const, sort: 'updated' as const } : { target: req.target.filter, sort: req.target.sort };
    const rows = await this.#deps.store.exportRows(args, (chunk) => writer.value.write(chunk));
    if (!rows.ok) {
      await writer.value.abort();
      return rows;
    }
    const done = await writer.value.finish();
    return done.ok ? ok({ written: done.value.written }) : done;
  }

  // ---- グループ(§16.3) ----

  groups(): Result<{ groups: GroupDef[]; loadFailed: boolean }> {
    const l = this.#deps.groups.list();
    return ok({ groups: [...l.groups], loadFailed: l.loadFailed });
  }

  groupsSave(def: unknown): Result<{ rev: number }> {
    const r = groupsResult(this.#deps.groups.save(def));
    return r.ok ? ok({ rev: r.value.rev }) : r;
  }

  groupsDelete(id: string): Result<void> {
    const r = groupsResult(this.#deps.groups.remove(id));
    return r.ok ? ok(undefined) : r;
  }

  groupsReset(id: string): Result<void> {
    const r = groupsResult(this.#deps.groups.reset(id));
    return r.ok ? ok(undefined) : r;
  }

  async groupsExport(ids: readonly string[] | null): Promise<Result<{ written: number }>> {
    try {
      const r = groupsResult(await this.#deps.groups.exportTo(ids, this.#deps.pickGroupsSavePath));
      return r.ok ? ok({ written: r.value.written }) : r;
    } catch {
      return err('aborted');
    }
  }

  async groupsImport(answer: GroupsImportAnswer | null): Promise<Result<GroupsImportPreview | GroupsImported>> {
    if (answer !== null) {
      const r = groupsResult(this.#deps.groups.importFinish(answer.token, answer.choices));
      return r.ok ? ok({ added: r.value.added, replaced: r.value.replaced }) : r;
    }
    try {
      const r = groupsResult(await this.#deps.groups.importBegin(this.#deps.pickGroupsOpenPath));
      return r.ok ? ok({ token: r.value.token, groups: r.value.groups, duplicates: r.value.duplicates }) : r;
    } catch {
      return err('aborted');
    }
  }

  // ---- 試験の口(§16.13) ----

  /** plates() の値。パスは返さない。 */
  async probe(): Promise<{
    readonly run: { readonly state: string; readonly stage: string | null };
    readonly submitted: { readonly plateDetect: number; readonly vlm: number; readonly ocr: number };
    readonly lanesMax: { readonly gpu: number; readonly cpu: number };
    readonly work: WorkStats;
    readonly db: Omit<DbStats, 'commits'> | null;
    readonly commits: number;
  }> {
    const run = this.#run;
    const stage = run === null ? null : run.state === 'running' ? (run.crops.size > 0 ? 'read' : 'detect') : 'commit';
    const stats = await this.#deps.store.stats();
    const db = stats.ok ? stats.value : null;
    return {
      run: { state: run === null ? 'none' : run.state, stage },
      submitted: { ...this.#submitted },
      lanesMax: { ...this.#lanesMax },
      work: await this.#deps.work.stats(),
      db: db === null ? null : { schema: db.schema, records: db.records, readings: db.readings, images: db.images, bytes: db.bytes },
      commits: db?.commits ?? 0,
    };
  }

  // ---- パノラマの worker(§16.5.5) ----

  #ensureWorker(): PanoWorkerPort {
    if (this.#worker !== null) return this.#worker;
    const w = this.#deps.createWorker();
    this.#worker = w;
    w.on('message', (m) => {
      if (this.#worker !== w) return;
      this.#clearGrace();
      const reply = m as PanoResponse;
      const wait = typeof reply === 'object' && reply !== null ? this.#workerWaits.get(reply.requestId) : undefined;
      if (wait === undefined) return;
      this.#workerWaits.delete(reply.requestId);
      wait(reply);
    });
    const dead = (): void => {
      if (this.#worker !== w) return;
      this.#worker = null;
      this.#clearGrace();
      for (const wait of this.#workerWaits.values()) wait(null);
      this.#workerWaits.clear();
    };
    w.on('error', dead);
    w.on('exit', dead);
    return w;
  }

  #workerCall(message: Exclude<PanoRequest, { type: 'cancel' | 'release' }>, transfer: readonly ArrayBuffer[]): Promise<PanoResponse | null> {
    const w = this.#ensureWorker();
    return new Promise((resolve) => {
      this.#workerWaits.set(message.requestId, resolve);
      try {
        w.postMessage(message, transfer);
      } catch {
        this.#workerWaits.delete(message.requestId);
        resolve(null);
      }
    });
  }

  /** worker が持つ .nvr を捨てさせる(返事を持たない)。 */
  #release(requestId: number): void {
    const w = this.#worker;
    if (w === null) return;
    try {
      w.postMessage({ type: 'release', generation: this.#workerGen, requestId }, []);
    } catch {
      // 世代が進めば worker が捨てる。
    }
  }

  /** 取り消し: 世代を進めて待ち手を解き、2 秒たっても次の通知が来なければ terminate して次の要求で作り直す。 */
  #cancelWorker(): void {
    this.#workerGen++;
    const w = this.#worker;
    const waiting = this.#workerWaits.size > 0;
    for (const wait of this.#workerWaits.values()) wait(null);
    this.#workerWaits.clear();
    if (w === null) return;
    try {
      w.postMessage({ type: 'cancel', generation: this.#workerGen }, []);
    } catch {
      // 送れなければ下の猶予で作り直す。
    }
    if (!waiting || this.#graceTimer !== undefined) return;
    this.#graceTimer = setTimeout(() => {
      this.#graceTimer = undefined;
      if (this.#worker !== w) return;
      this.#worker = null;
      void w.terminate().catch(() => undefined);
    }, PLATE_WORKER_GRACE_MS);
  }

  #clearGrace(): void {
    if (this.#graceTimer !== undefined) clearTimeout(this.#graceTimer);
    this.#graceTimer = undefined;
  }
}

/** readText の vlm の結果 → 照合の入力。status の失敗は他の値を使わない。 */
function toCollateVlm(r: Extract<JobResult, { ok: true }>): CollateVlm | null {
  if (r.kind !== 'readText') return null;
  const v = r.value;
  if (v.status !== 'ok') return { status: v.status, readable: false, lines: [], items: null, arrow: { kind: 'none' } };
  if (v.vlm === undefined) return null;
  return { status: 'ok', readable: v.vlm.readable, lines: v.vlm.lines, items: v.vlm.items, arrow: v.vlm.arrow };
}

function toCollateOcr(r: Extract<JobResult, { ok: true }>): CollateOcr | null {
  if (r.kind !== 'readText') return null;
  const v = r.value;
  if (v.status !== 'ok') return { status: v.status, lines: [] };
  if (v.ocr === undefined) return null;
  return { status: 'ok', lines: v.ocr.lines };
}
