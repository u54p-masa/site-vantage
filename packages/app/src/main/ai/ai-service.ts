// AI のラベル付けの窓口 AiService(詳細設計 §15.1.1・§15.6.1〜§15.6.2・§15.17.3・§16.1.4・§16.9.1)。
// 推論は推論の口(InferenceProvider)だけを通して頼み、local の部品を import しない(§15.17.1)。能力と状態と導入の管理(LocalAdmin)から
// AiStatus を作り、変わったときだけ ai:changed を送る。切り出しは同時に 1 つで、.nvr の取得・パノラマの worker・推論のジョブを
// 要求 ID ごとの取り消しで切り、後から届いた通知は世代で捨てる。戻りは Result(例外を外へ出さない)。
// AI のラベル付けとプレートの読み取りの実行は実行の錠(run-lock.ts)で 1 つずつにし、AiStatus に錠の持ち主とプレートの読み取りの可否を載せる。
import { randomUUID } from 'node:crypto';
import {
  AI_EVENTS,
  AI_WORK_BUDGET,
  type AiGuideOpened,
  type AiInstallOp,
  type AiInstallSource,
  type AiInstallProgress,
  type AiPanorama,
  type AiPrepareRequest,
  type AiPrepared,
  type AiReason,
  type AiSegmentRequest,
  type AiSegmented,
  type AiStatus,
  type AiLabelSettings,
  type CloudVersion,
  type LabelRow,
  type LabelSaveRequest,
} from '../../shared/ai-api.ts';
import { FACE_COUNT, FACE_SIZE } from '../../shared/pano-geometry.ts';
import type { PlateAvailability } from '../../shared/plate-api.ts';
import { ERROR_KINDS, type ErrorKind, type Result, type ResultReason, err, ok } from '../../shared/result.ts';
import { judgeMesh } from '../mesh/mesh-judge.ts';
import { judgeBim } from '../bim/bim-judge.ts';
import type { CloudVersionSource, CloudVersions } from './cloud-version.ts';
import type { LabelRepository, LabelScope } from './label-repository.ts';
import type { PanoMergeFace, PanoRequest, PanoResponse } from './pano-protocol.ts';
import { fetchNvr, listPanoramas, type PanoImage, type PanoSourcePort } from './pano-source.ts';
import { busyOwner, type RunLease, RunLock } from './run-lock.ts';
import {
  type Capabilities,
  type FailureKind,
  type InferenceProvider,
  type JobEvent,
  type JobRequest,
  type JobResult,
  type LocalAdmin,
  type ProviderState,
  type RestReason,
  type SegmentObject,
  checkRequest,
} from './provider/inference-provider.ts';

/** 10 分の無操作で推論の口を休ませる(§15.17.3)。 */
export const IDLE_REST_MS = 600_000;
/** アプリの終了で停止を待つ上限(§15.3.3)。 */
export const QUIT_WAIT_MS = 5_000;
/** 取り消しの後にパノラマの worker の次の通知を待つ猶予(§15.6.2)。 */
export const WORKER_GRACE_MS = 2_000;
/** 1 面のマスクのバイト数(1 ビットの格子)。 */
export const FACE_MASK_BYTES = (FACE_SIZE * FACE_SIZE) / 8;
const FACE_RGB_BYTES = FACE_SIZE * FACE_SIZE * 3;
const OBJECTS_PER_FACE = 64;
/**
 * AI のラベル付けの錠の猶予(§16.1.4)。AI の実行の終わり(全部を飛ばした・見つからなかった・renderer の側の失敗)は main に届かないので、
 * ai:* の要求が途絶えてこの時間たったら錠を返す。保存の成功・取り消し・止める失敗・サイトを閉じるでは待たずに返す。
 */
export const LABEL_LEASE_MS = 120_000;

/** パノラマの worker thread の口(node:worker_threads の Worker のうち使うもの)。 */
export interface PanoWorkerPort {
  postMessage(message: PanoRequest, transfer: readonly ArrayBuffer[]): void;
  on(event: 'message' | 'error' | 'exit', listener: (value: unknown) => void): unknown;
  terminate(): Promise<number>;
}

/** 開いたサイト(Backend が siteOpen の成功で渡す)。source は SiteSession の PinSource の口。 */
export interface AiOpenSite {
  readonly handle: number;
  readonly scope: LabelScope;
  readonly source: PanoSourcePort & CloudVersionSource;
}

/** Backend(ipc.ts)が呼ぶ口(§15.1.4)。 */
export interface AiBackendHooks {
  siteOpened(site: AiOpenSite): void;
  /** site:close・選択の変更・インスタンスの削除。 */
  siteClosed(): void;
  /** ログアウト・更新の拒否。 */
  sessionLost(): void;
  instanceRemoved(instanceUrl: string): Promise<unknown>;
  /** settings:update が aiLabel を変えた。 */
  settingsChanged(): void;
}

export interface AiServiceDeps {
  readonly provider: InferenceProvider;
  /** local の導入と token の管理。無い実装では ai:install 系が unsupported。 */
  readonly admin: LocalAdmin | null;
  /** 今の設定の aiLabel。 */
  readonly settings: () => AiLabelSettings;
  readonly labels: Pick<LabelRepository, 'list' | 'load' | 'save' | 'rename' | 'remove' | 'removeInstance'>;
  readonly cloudVersions: Pick<CloudVersions, 'compute'>;
  /** ai:changed・ai:install-progress。 */
  readonly send: (channel: string, payload: AiStatus | AiInstallProgress) => void;
  /** 最初の要求で 1 本作る(dist/main/pano-worker.mjs)。 */
  readonly createWorker: () => PanoWorkerPort;
  /** 作業の置き場(ユーザーデータ)のディスクの空きのバイト数。 */
  readonly freeDiskBytes: () => Promise<number>;
  readonly randomUUID?: () => string;
  /** 実行の錠(PlateService・MeshService・TiledService と同じ実体を main.ts が渡す)。無ければ AiService が自分で 1 つ持つ。 */
  readonly lock?: RunLock;
  /** 導入のガイドを開く(bundled-package.ts の openGuide を main.ts が包む。§15.5.6)。無ければ ai:open-guide が unsupported。 */
  readonly openGuide?: () => Promise<Result<AiGuideOpened>>;
  /** 導入のログを OS のファイルの管理で選んで出す(main.ts が shell.showItemInFolder を渡す。§15.5.8)。無ければ ai:open-install-log が unsupported。 */
  readonly showInstallLog?: (path: string) => void;
}

interface SiteState extends AiOpenSite {
  images: Map<number, PanoImage> | null;
  /** サイトを閉じると切る(点群の版の求めなど)。 */
  readonly abort: AbortController;
}

/** 実行中の 1 要求(切り出しか訳)。 */
interface Active {
  readonly kind: 'segment' | 'prepare';
  readonly requestId: number | null;
  readonly abort: AbortController;
  jobId: string | null;
  /** 取り消しで解く。 */
  readonly cancelled: Promise<Result<never>>;
  readonly cancel: () => void;
}

const STOPPED: ReadonlySet<ProviderState['state']> = new Set(['stopped', 'failed', 'unavailable']);
const ACTIVE_STATES: ReadonlySet<ProviderState['state']> = new Set(['preparing', 'idle', 'busy', 'stopping']);
const TERMINAL = new Set<JobEvent['state']>(['done', 'failed', 'cancelled']);
const PRINTABLE_ASCII = /^[\x20-\x7e]*$/;

/** 面の状態 → そのパノラマを飛ばす理由。 */
const FACE_SKIP: Readonly<Record<string, AiReason>> = { badFormat: 'faceFormat', timeout: 'faceTimeout', modelFailed: 'faceModel' };

/** 失敗の種別 → 既定の理由のコード(§15.17.3 の表。reason があればそれを使う)。 */
const FAILURE_REASON: Readonly<Record<Exclude<FailureKind, 'cancelled'>, AiReason>> = {
  unavailable: 'inferenceDown',
  badResponse: 'inferenceResponse',
  resource: 'gpuMemory',
  authRequired: 'providerAuth',
  rateLimited: 'providerRateLimit',
  quotaExceeded: 'providerQuota',
};

/** 失敗のジョブの結果を Result へ。cancelled は aborted、他は実行を止める inference。 */
export function failureOf(r: Extract<JobResult, { ok: false }>): Result<never> {
  if (r.failure === 'cancelled') return err('aborted');
  return err('inference', { reason: r.reason ?? FAILURE_REASON[r.failure], ...(r.retryAfterMs === undefined ? {} : { retryAfterMs: r.retryAfterMs }) });
}

/** LocalAdmin が投げた導入の失敗(kind と reason を持つ)を Result へ。他は invalid。 */
function adminFailure(e: unknown): Result<never> {
  if (e instanceof Error) {
    const { kind, reason } = e as Error & { kind?: unknown; reason?: unknown };
    if ((ERROR_KINDS as readonly unknown[]).includes(kind)) return err(kind as ErrorKind, typeof reason === 'string' ? { reason: reason as AiReason } : {});
  }
  return err('invalid', { reason: 'response' });
}

/** 和を求めた能力が面の一辺に足りるか(足りなければ判定を使えないにし providerLimits を添える)。 */
const fitsFace = (caps: Capabilities): boolean => caps.limits.faceSizeMax >= FACE_SIZE && caps.limits.facesPerJobMax >= 1;

/**
 * プレートの読み取りを使えるか(§16.9.1)。AI の判定が使えないときはその理由(§15.9.2 の判定のコード)、使えるときは
 * 文の指示(plateDetect と vlm)が無ければ noSentence。OCR は記録に無ければ ocrNotInstalled、在るが調べが通らなければ ocrBroken。
 */
export function plateAvailability(caps: Capabilities | null, aiUsable: boolean, aiReasons: readonly AiReason[]): PlateAvailability {
  if (caps === null) return { usable: false, reasons: [], ocr: { installed: false, version: null } };
  const hasOcr = caps.readers.includes('ocr');
  const ocr = caps.ocr ?? { installed: hasOcr, ok: hasOcr, version: null };
  const reasons: string[] = aiUsable ? [] : [...aiReasons];
  if (aiUsable && (!caps.requestKinds.includes('plateDetect') || !caps.requestKinds.includes('readText') || !caps.readers.includes('vlm'))) reasons.push('noSentence');
  if (!ocr.installed) reasons.push('ocrNotInstalled');
  else if (!ocr.ok || (aiUsable && !hasOcr)) reasons.push('ocrBroken');
  return { usable: aiUsable && reasons.length === 0, reasons, ocr: { installed: ocr.installed, version: ocr.version } };
}

export class AiService implements AiBackendHooks {
  readonly #deps: AiServiceDeps;
  readonly #uuid: () => string;
  #caps: Capabilities | null = null;
  #refreshing: Promise<void> | null = null;
  #lastSent = '';
  #site: SiteState | null = null;
  #active: Active | null = null;
  /** 実行中の要求の数(切り出し・訳・準備)。0 のときだけ調べと休ませを流す。 */
  #inflight = 0;
  /** 実行の後に回した問い直し。 */
  #deferred: RestReason | 'plain' | null = null;
  #idleTimer: ReturnType<typeof setTimeout> | undefined;
  #statusCleaned = false;
  #lastTier: AiLabelSettings['tier'];
  #lastAdmin: string;
  #closed = false;
  // 実行の錠(§16.1.4)。#lease は AI のラベル付けが持つ錠。
  readonly #lock: RunLock;
  #lease: RunLease | null = null;
  #leaseTimer: ReturnType<typeof setTimeout> | undefined;
  // パノラマの worker。
  #worker: PanoWorkerPort | null = null;
  #workerGen = 0;
  readonly #workerWaits = new Map<number, (r: PanoResponse | null) => void>();
  #graceTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(deps: AiServiceDeps) {
    this.#deps = deps;
    this.#uuid = deps.randomUUID ?? randomUUID;
    this.#lock = deps.lock ?? new RunLock();
    this.#lock.onChanged(() => this.#publish());
    this.#lastTier = deps.settings().tier;
    this.#lastAdmin = this.#adminKey();
    let prev = deps.provider.state().state;
    deps.provider.onState((s) => {
      const before = prev;
      prev = s.state;
      this.#publish();
      // 推論の部品が止まったら能力を問い直す(実行中は流さない。§15.5.5)。
      if (STOPPED.has(s.state) && s.state !== 'unavailable' && ACTIVE_STATES.has(before)) this.#recheck(null);
    });
    deps.admin?.onChanged(() => this.#adminChanged());
    deps.admin?.onProgress((p) => deps.send(AI_EVENTS.installProgress, p));
  }

  /** アプリの起動の後に呼ぶ。片付けと調べを待たずに始める(§15.5.4)。 */
  start(): void {
    void this.#deps.admin?.cleanup().catch(() => undefined);
    this.#publish();
    void this.#refreshCaps();
  }

  // ---- 状態 ----

  #adminKey(): string {
    const info = this.#deps.admin?.info();
    return info === undefined ? '' : `${String(info.installed)}|${String(info.version)}`;
  }

  #adminChanged(): void {
    this.#publish();
    const key = this.#adminKey();
    if (key === this.#lastAdmin) return;
    this.#lastAdmin = key;
    this.#recheck('recordReload');
  }

  /** AiStatus の合成(§15.9.1・§15.17.3)。ポート・pid・鍵・パスを持たない。 */
  status(): AiStatus {
    const caps = this.#caps;
    const admin = this.#deps.admin?.info() ?? null;
    const process = this.#deps.provider.state();
    const fits = caps !== null && fitsFace(caps);
    const reasons: AiReason[] = caps === null ? [] : [...caps.reasons, ...(fits ? [] : (['providerLimits'] as const))];
    const judgement: AiStatus['judgement'] =
      caps === null ? 'probing' : caps.available && fits ? 'usable' : !caps.available && caps.reasons.includes('notInstalled') ? 'notInstalled' : 'unusable';
    const usable = judgement === 'usable';
    return {
      provider: this.#deps.provider.kind,
      installed: admin?.installed ?? true,
      version: admin?.version ?? null,
      judgement,
      reasons,
      modes: caps?.methods ?? [],
      tiers: caps?.tiers ?? [],
      autoTier: caps?.autoTier ?? null,
      tier: caps?.tier ?? null,
      tierFallback: caps?.tierFallback ?? [],
      process: process.stage === undefined ? { state: process.state } : { state: process.state, stage: process.stage },
      form: caps?.place.form ?? null,
      precision: caps?.precision ?? null,
      gpu: caps?.place.gpu ?? null,
      models: (caps?.models ?? []).map((m) => ({ id: m.id, licenseName: m.licenseName })),
      tokenSaved: admin?.tokenSaved ?? false,
      job: admin?.job ?? null,
      notices: caps?.notices ?? [],
      running: this.#lock.owner(),
      plates: plateAvailability(caps, usable, reasons),
      mesh: judgeMesh({ caps, installed: admin?.installed ?? true, variant: admin?.variant ?? caps?.variant ?? 'gpu' }),
      bim: judgeBim({ caps, installed: admin?.installed ?? true }),
      bundledVersion: admin?.bundledVersion ?? null,
    };
  }

  /** 開いたサイトの画像の一覧の控え(listPanoramas の結果)。メッシュ化の使うパノラマに使う(§17.1.6)。 */
  async siteImages(handle: number): Promise<Result<ReadonlyMap<number, PanoImage>>> {
    const site = this.#siteFor(handle);
    if (site === null) return err('aborted');
    return this.#images(site);
  }

  #publish(): void {
    if (this.#closed) return;
    const s = this.status();
    const text = JSON.stringify(s);
    if (text === this.#lastSent) return;
    this.#lastSent = text;
    this.#deps.send(AI_EVENTS.changed, s);
  }

  /** ai:status。初回だけ未完の片付けを流す(待たない)。 */
  aiStatus(): Result<AiStatus> {
    if (!this.#statusCleaned) {
      this.#statusCleaned = true;
      void this.#deps.admin?.cleanup().catch(() => undefined);
    }
    return ok(this.status());
  }

  #refreshCaps(): Promise<void> {
    this.#refreshing ??= this.#deps.provider
      .capabilities(this.#deps.settings().tier)
      .then(
        (caps) => void (this.#caps = caps),
        () => undefined,
      )
      .finally(() => {
        this.#refreshing = null;
        this.#publish();
      });
    return this.#refreshing;
  }

  /** 調べの時期(§15.5.5): 実行中は終わるまで回し、段の変更・記録の読み直しは止めてから問い直す。 */
  #recheck(reason: RestReason | null): void {
    if (this.#closed) return;
    if (this.#inflight > 0) {
      this.#deferred = reason ?? this.#deferred ?? 'plain';
      return;
    }
    void (async () => {
      if (reason !== null && !STOPPED.has(this.#deps.provider.state().state)) {
        await this.#deps.provider.rest(reason).catch(() => undefined);
        await this.#waitStopped();
      }
      await this.#refreshCaps();
    })();
  }

  #waitStopped(): Promise<void> {
    if (STOPPED.has(this.#deps.provider.state().state)) return Promise.resolve();
    return new Promise((resolve) => {
      const off = this.#deps.provider.onState((s) => {
        if (!STOPPED.has(s.state)) return;
        off();
        resolve();
      });
    });
  }

  /** 今の能力(まだ無ければ問い合わせを待つ)。PlateService・MeshService・TiledService が投入の前に使う(同じ推論の口の問い合わせを 2 か所に持たない。§16.1.4・§17.4.1)。 */
  capabilities(): Promise<Capabilities | null> {
    return this.#capsNow();
  }

  /** 実行の前の能力(まだ無ければ問い合わせを待つ)。 */
  async #capsNow(): Promise<Capabilities | null> {
    if (this.#refreshing !== null) await this.#refreshing;
    if (this.#caps === null) await this.#refreshCaps();
    return this.#caps;
  }

  // ---- 実行の数と休ませ ----

  #begin(): void {
    this.#inflight++;
    if (this.#idleTimer !== undefined) clearTimeout(this.#idleTimer);
    this.#idleTimer = undefined;
  }

  #end(): void {
    this.#inflight--;
    if (this.#inflight > 0 || this.#closed) return;
    this.#idleTimer = setTimeout(() => {
      this.#idleTimer = undefined;
      if (this.#inflight === 0) void this.#deps.provider.rest('idle').catch(() => undefined);
    }, IDLE_REST_MS);
    const deferred = this.#deferred;
    this.#deferred = null;
    if (deferred !== null) this.#recheck(deferred === 'plain' ? null : deferred);
  }

  // ---- 実行の錠(§16.1.4) ----

  /** AI のラベル付けの錠を取る(持っていれば持ち続ける)。プレートの読み取りが持っていれば偽。 */
  #takeLock(): boolean {
    if (this.#lease === null || !this.#lease.held) {
      const lease = this.#lock.acquire('label');
      if (lease === null) return false;
      this.#lease = lease;
    }
    this.#armLease();
    return true;
  }

  /** 猶予を測り直す。満ちたときに要求が実行中なら、もう一度測る。 */
  #armLease(): void {
    if (this.#leaseTimer !== undefined) clearTimeout(this.#leaseTimer);
    this.#leaseTimer = setTimeout(() => {
      this.#leaseTimer = undefined;
      if (this.#inflight > 0) this.#armLease();
      else this.#releaseLock();
    }, LABEL_LEASE_MS);
    this.#leaseTimer.unref?.();
  }

  /** AI のラベル付けの錠を返す(持っていなければ何もしない)。 */
  #releaseLock(): void {
    if (this.#leaseTimer !== undefined) clearTimeout(this.#leaseTimer);
    this.#leaseTimer = undefined;
    const lease = this.#lease;
    this.#lease = null;
    lease?.release();
  }

  /** 実行の終わりに当たる失敗(取り消し・止める失敗)なら錠を返す。 */
  #releaseOnStop<T>(r: Result<T>): Result<T> {
    if (!r.ok && (r.error.kind === 'aborted' || r.error.kind === 'inference')) this.#releaseLock();
    return r;
  }

  // ---- サイト(Backend の口) ----

  siteOpened(site: AiOpenSite): void {
    this.cancelAll();
    this.#releaseLock();
    this.#site?.abort.abort();
    this.#site = { ...site, images: null, abort: new AbortController() };
  }

  siteClosed(): void {
    this.cancelAll();
    this.#releaseLock();
    this.#site?.abort.abort();
    this.#site = null;
  }

  sessionLost(): void {
    this.cancelAll();
    this.#releaseLock();
  }

  async instanceRemoved(instanceUrl: string): Promise<Result<void>> {
    return this.#deps.labels.removeInstance(instanceUrl);
  }

  settingsChanged(): void {
    const tier = this.#deps.settings().tier;
    if (tier === this.#lastTier) return;
    this.#lastTier = tier;
    this.#recheck('tierChange');
  }

  #siteFor(handle: number): SiteState | null {
    return this.#site !== null && this.#site.handle === handle ? this.#site : null;
  }

  // ---- 取り消し ----

  #newActive(kind: Active['kind'], requestId: number | null): Active {
    const abort = new AbortController();
    let resolve!: (r: Result<never>) => void;
    const cancelled = new Promise<Result<never>>((r) => (resolve = r));
    const active: Active = {
      kind,
      requestId,
      abort,
      jobId: null,
      cancelled,
      cancel: () => {
        if (abort.signal.aborted) return;
        abort.abort();
        resolve(err('aborted'));
      },
    };
    return active;
  }

  /** ai:cancel。.nvr の取得を切り、未完のジョブに cancel を呼んだ時点で返す(推論の部品の停止を待たない)。 */
  async cancel(requestId: number): Promise<Result<void>> {
    const a = this.#active;
    if (a !== null && a.kind === 'segment' && a.requestId === requestId) {
      // 実行の取り消しなので錠を返す。
      this.#releaseLock();
      await this.#cancelActive(a);
    }
    return ok(undefined);
  }

  async #cancelActive(a: Active): Promise<void> {
    // 2 度目(サイトを閉じるのとログイン状態の喪失が重なる)は何もしない。
    if (a.abort.signal.aborted) return;
    a.cancel();
    this.#cancelWorker();
    if (a.jobId !== null) await this.#deps.provider.cancel(a.jobId).catch(() => undefined);
  }

  /** 実行中のものを全部取り消す(サイトを閉じる・ログイン状態の喪失・終了)。 */
  cancelAll(): void {
    const a = this.#active;
    if (a !== null) void this.#cancelActive(a);
  }

  /** アプリの終了(before-quit)。取り消して停止を最大 5 秒だけ待つ。 */
  async shutdown(): Promise<void> {
    const a = this.#active;
    if (a !== null) await this.#cancelActive(a);
    this.#releaseLock();
    this.#closed = true;
    if (this.#idleTimer !== undefined) clearTimeout(this.#idleTimer);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<void>((r) => (timer = setTimeout(r, QUIT_WAIT_MS)));
    await Promise.race([this.#deps.provider.rest('quit').catch(() => undefined), limit]);
    clearTimeout(timer);
    const w = this.#worker;
    this.#worker = null;
    if (w !== null) void w.terminate().catch(() => undefined);
  }

  // ---- パノラマ ----

  async panoramas(handle: number): Promise<Result<AiPanorama[]>> {
    const site = this.#siteFor(handle);
    if (site === null) return err('aborted');
    const images = await this.#images(site);
    if (!images.ok) return images;
    return ok([...images.value.values()].map((i) => ({ imageId: i.imageId, datasetId: i.datasetId, position: i.position, hidden: i.hidden })));
  }

  async #images(site: SiteState): Promise<Result<Map<number, PanoImage>>> {
    if (site.images !== null) return ok(site.images);
    const listed = await listPanoramas(site.source);
    if (!listed.ok) return listed;
    if (this.#site !== site) return err('aborted');
    site.images = new Map(listed.value.images.map((i) => [i.imageId, i]));
    return ok(site.images);
  }

  // ---- 準備 ----

  /** ai:prepare(§15.17.3・§16.1.4)。実行の錠を取り、一時ディスクを確かめ、英字の語は訳さず、英字以外を含む語だけを訳す。失敗なら錠を返す。 */
  async prepare(req: AiPrepareRequest): Promise<Result<AiPrepared>> {
    if (this.#siteFor(req.handle) === null) return err('aborted');
    if (this.#active !== null) return err('invalidArgument');
    // プレートの読み取りの実行中は始めない(機能設計 §15.12・§14.5.6)。
    if (!this.#takeLock()) return err('busy', busyOwner(this.#lock));
    const r = await this.#prepareLocked(req);
    if (!r.ok) this.#releaseLock();
    return r;
  }

  async #prepareLocked(req: AiPrepareRequest): Promise<Result<AiPrepared>> {
    const need = req.count * AI_WORK_BUDGET.fileBytes;
    const fail = (r: Result<never>): Result<never> => {
      this.#releaseLock();
      return r;
    };
    const required = need + AI_WORK_BUDGET.marginBytes;
    if (need > AI_WORK_BUDGET.totalBytes) return fail(err('inference', { reason: 'disk', detail: required }));
    const free = await this.#deps.freeDiskBytes().catch(() => 0);
    if (free < required) return fail(err('inference', { reason: 'disk', detail: required }));
    const active = this.#newActive('prepare', null);
    this.#active = active;
    this.#begin();
    try {
      const r = await Promise.race([this.#prepareWork(req, active), active.cancelled]);
      return r.ok ? r : fail(r);
    } finally {
      if (this.#active === active) this.#active = null;
      this.#end();
    }
  }

  async #prepareWork(req: AiPrepareRequest, active: Active): Promise<Result<AiPrepared>> {
    const caps = await this.#capsNow();
    if (active.abort.signal.aborted || this.#siteFor(req.handle) === null) return err('aborted');
    const unusable = this.#unusable(caps);
    if (unusable !== null) return unusable;
    const c = caps as Capabilities;
    if (!c.methods.includes(req.method)) return err('inference', { reason: 'noTier' });
    if (req.method === 'sentence' || PRINTABLE_ASCII.test(req.text)) return ok({ samPrompt: req.text });
    if (!c.requestKinds.includes('translate')) return err('inference', { reason: 'noTier' });
    const request: JobRequest = { requestId: this.#uuid(), kind: 'translate', tier: this.#tierOf(c), payload: { text: req.text } };
    if (checkRequest(c, request) !== null) return err('invalidArgument');
    const r = await this.#runJob(request, active);
    if (active.abort.signal.aborted) return err('aborted');
    if (!r.ok) return failureOf(r);
    if (r.kind !== 'translate' || typeof r.value.phrase !== 'string' || r.value.phrase.length === 0) return err('inference', { reason: 'translateFailed' });
    return ok({ samPrompt: r.value.phrase });
  }

  /** 使えない能力の拒否(使えれば null)。 */
  #unusable(caps: Capabilities | null): Result<never> | null {
    if (caps === null) return err('inference', { reason: 'inferenceDown' });
    if (!fitsFace(caps)) return err('inference', { reason: 'providerLimits' });
    if (!caps.available) return err('inference', { reason: caps.reasons[0] ?? 'inferenceDown' });
    return null;
  }

  #tierOf(caps: Capabilities): number {
    return caps.tier ?? caps.autoTier ?? 1;
  }

  /** ジョブを 1 つ投入し、done・failed・cancelled を待って結果を受ける。取り消しで切れたら cancelled。 */
  async #runJob(request: JobRequest, active: Active): Promise<JobResult> {
    const ended = new Set<string>();
    let wanted: string | null = null;
    let release!: () => void;
    const finished = new Promise<void>((r) => (release = r));
    const off = this.#deps.provider.onJob((e) => {
      if (!TERMINAL.has(e.state)) return;
      ended.add(e.jobId);
      if (e.jobId === wanted) release();
    });
    try {
      const { jobId } = await this.#deps.provider.submit(request);
      active.jobId = jobId;
      if (active.abort.signal.aborted) {
        await this.#deps.provider.cancel(jobId).catch(() => undefined);
        return { ok: false, failure: 'cancelled' };
      }
      wanted = jobId;
      if (ended.has(jobId)) release();
      await Promise.race([finished, active.cancelled]);
      if (active.abort.signal.aborted) return { ok: false, failure: 'cancelled' };
      return await this.#deps.provider.result(jobId);
    } finally {
      off();
    }
  }

  // ---- 切り出し ----

  /** ai:segment-pano(§15.6・§15.17.3)。同時に 1 つ。錠を持ち続け(猶予が切れていれば取り直す)、止める失敗と取り消しで返す。 */
  async segmentPano(req: AiSegmentRequest): Promise<Result<AiSegmented>> {
    const site = this.#siteFor(req.handle);
    if (site === null) return err('aborted');
    if (this.#active !== null) return err('invalidArgument');
    if (!this.#takeLock()) return err('busy', busyOwner(this.#lock));
    const active = this.#newActive('segment', req.requestId);
    this.#active = active;
    this.#begin();
    try {
      return this.#releaseOnStop(await Promise.race([this.#segmentWork(site, req, active), active.cancelled]));
    } finally {
      if (this.#active === active) this.#active = null;
      this.#end();
      if (this.#lease?.held === true) this.#armLease();
    }
  }

  async #segmentWork(site: SiteState, req: AiSegmentRequest, active: Active): Promise<Result<AiSegmented>> {
    const signal = active.abort.signal;
    const images = await this.#images(site);
    if (signal.aborted) return err('aborted');
    if (!images.ok) return images;
    const image = images.value.get(req.imageId);
    if (image === undefined) return err('invalidArgument');
    const caps = await this.#capsNow();
    if (signal.aborted) return err('aborted');
    const unusable = this.#unusable(caps);
    if (unusable !== null) return unusable;
    const c = caps as Capabilities;
    if (!c.methods.includes(req.method)) return err('inference', { reason: 'noTier' });

    const nvr = await fetchNvr(site.source, image, signal);
    if (signal.aborted) return err('aborted');
    if (!nvr.ok) return nvr;
    const gen = this.#workerGen;
    const facesReply = await this.#workerCall({ type: 'faces', generation: gen, requestId: req.requestId, nvr: nvr.value }, [nvr.value.buffer as ArrayBuffer]);
    if (signal.aborted) return err('aborted');
    if (facesReply === null) return err('skipped', { reason: 'panoCorrupt' });
    if (facesReply.type === 'failure') return err('skipped', { reason: workerSkip(facesReply.reason) });
    if (facesReply.type !== 'faces' || facesReply.faces.length !== FACE_COUNT || !facesReply.faces.every((f) => f.byteLength === FACE_RGB_BYTES)) return err('skipped', { reason: 'panoCorrupt' });

    const masks = await this.#segmentFaces(facesReply.faces, req, c, active);
    if (signal.aborted) return err('aborted');
    if (!masks.ok) return masks;
    const transfer = [...new Set(masks.value.flatMap((f) => f.objects.map((o) => o.mask.buffer as ArrayBuffer)))];
    const merged = await this.#workerCall({ type: 'merge', generation: gen, requestId: req.requestId, faces: masks.value }, transfer);
    if (signal.aborted) return err('aborted');
    if (merged === null) return err('skipped', { reason: 'panoCorrupt' });
    if (merged.type === 'failure') return err('skipped', { reason: workerSkip(merged.reason) });
    if (merged.type !== 'merged') return err('skipped', { reason: 'responseShape' });
    return ok({ union: merged.union, edge: merged.edge, objects: merged.objects, pose: { position: image.position, quaternion: image.quaternion } });
  }

  /** 面 6 枚を能力の 1 ジョブの面の数ごとの組に分け、組ごとに新しい要求 ID で順に投入して面の番号でまとめる。 */
  async #segmentFaces(faces: readonly Uint8Array[], req: AiSegmentRequest, caps: Capabilities, active: Active): Promise<Result<PanoMergeFace[]>> {
    const per = Math.max(1, Math.floor(caps.limits.facesPerJobMax));
    const out: PanoMergeFace[] = [];
    for (let start = 0; start < faces.length; start += per) {
      const group = faces.slice(start, start + per).map((rgb, i) => ({ face: start + i, rgb }));
      const request: JobRequest = {
        requestId: this.#uuid(),
        kind: 'segment',
        tier: this.#tierOf(caps),
        payload: { method: req.method, text: req.text, threshold: req.threshold, faceSize: FACE_SIZE, faces: group },
      };
      const check = checkRequest(caps, request);
      if (check !== null) return err('inference', { reason: check === 'method' || check === 'requestKind' ? 'noTier' : 'providerLimits' });
      const r = await this.#runJob(request, active);
      if (active.abort.signal.aborted) return err('aborted');
      if (!r.ok) return failureOf(r);
      if (r.kind !== 'segment') return err('skipped', { reason: 'responseShape' });
      const got = new Map(r.value.faces.map((f) => [f.face, f]));
      if (r.value.faces.length !== group.length || got.size !== group.length) return err('skipped', { reason: 'responseShape' });
      for (const g of group) {
        const f = got.get(g.face);
        if (f === undefined) return err('skipped', { reason: 'responseShape' });
        const skip = FACE_SKIP[f.status];
        if (skip !== undefined) return err('skipped', { reason: skip });
        if (f.status !== 'ok' || !validObjects(f.objects)) return err('skipped', { reason: 'responseShape' });
        out.push({ face: f.face, objects: f.objects.map((o) => ({ score: o.score, mask: o.mask })) });
      }
    }
    return ok(out);
  }

  // ---- パノラマの worker(§15.6.2) ----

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

  #workerCall(message: Exclude<PanoRequest, { type: 'cancel' }>, transfer: readonly ArrayBuffer[]): Promise<PanoResponse | null> {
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
    }, WORKER_GRACE_MS);
  }

  #clearGrace(): void {
    if (this.#graceTimer !== undefined) clearTimeout(this.#graceTimer);
    this.#graceTimer = undefined;
  }

  // ---- 点群の版とラベル ----

  async cloudVersion(handle: number, datasetIds: readonly number[]): Promise<Result<Record<string, CloudVersion | null>>> {
    const site = this.#siteFor(handle);
    if (site === null) return err('aborted');
    let known: Set<number>;
    try {
      known = new Set(site.source.datasetViews().map((d) => d.id));
    } catch {
      return err('aborted');
    }
    if (this.#site !== site) return err('aborted');
    if (!datasetIds.every((id) => known.has(id))) return err('invalidArgument');
    const versions = await this.#deps.cloudVersions.compute(site.scope, site.source, datasetIds, site.abort.signal);
    return this.#site === site ? ok(versions) : err('aborted');
  }

  async labelsList(handle: number): Promise<Result<LabelRow[]>> {
    const site = this.#siteFor(handle);
    return site === null ? err('aborted') : this.#deps.labels.list(site.scope);
  }

  async labelsLoad(handle: number, id: string): Promise<Result<Uint8Array>> {
    const site = this.#siteFor(handle);
    return site === null ? err('aborted') : this.#deps.labels.load(site.scope, id);
  }

  /** labels:save。保存できたら AI のラベル付けの実行の終わりとして錠を返す(保存の失敗では保存し直すまで持つ)。 */
  async labelsSave(req: LabelSaveRequest): Promise<Result<{ id: string }>> {
    const site = this.#siteFor(req.handle);
    if (site === null) return err('aborted');
    const r = await this.#deps.labels.save(site.scope, { record: req.record, points: req.points, replaceId: req.replaceId });
    if (r.ok) this.#releaseLock();
    return r;
  }

  async labelsRename(handle: number, id: string, name: string): Promise<Result<void>> {
    const site = this.#siteFor(handle);
    return site === null ? err('aborted') : this.#deps.labels.rename(site.scope, id, name);
  }

  async labelsDelete(handle: number, id: string): Promise<Result<void>> {
    const site = this.#siteFor(handle);
    return site === null ? err('aborted') : this.#deps.labels.remove(site.scope, id);
  }

  // ---- 導入と token(LocalAdmin が無ければ unsupported) ----

  async #admin(fn: (admin: LocalAdmin) => Promise<void>): Promise<Result<void>> {
    const admin = this.#deps.admin;
    if (admin === null) return err('unsupported');
    try {
      await fn(admin);
      return ok(undefined);
    } catch (e) {
      return adminFailure(e);
    }
  }

  install(op: AiInstallOp, source: AiInstallSource = 'file'): Promise<Result<void>> {
    return this.#admin((a) => a.install(op, source));
  }

  /** 導入のガイドを開く(§15.5.6)。 */
  async openGuide(): Promise<Result<AiGuideOpened>> {
    return this.#deps.openGuide === undefined ? err('unsupported') : this.#deps.openGuide();
  }

  /** 導入のログを開く(§15.5.8)。ログが無ければ notFound、口が無ければ unsupported。 */
  async openInstallLog(): Promise<Result<void>> {
    const admin = this.#deps.admin;
    const show = this.#deps.showInstallLog;
    if (admin === null || show === undefined || admin.installLogPath === undefined) return err('unsupported');
    const path = admin.installLogPath();
    if (path === null) return err('notFound');
    show(path);
    return ok(undefined);
  }

  installConsent(modelIds: readonly string[], agreed: boolean): Promise<Result<void>> {
    return this.#admin((a) => a.consent(modelIds, agreed));
  }

  installCancel(): Promise<Result<void>> {
    return this.#admin((a) => a.cancelInstall());
  }

  tokenSet(token: string): Promise<Result<void>> {
    return this.#admin((a) => a.tokenSet(token));
  }

  tokenClear(): Promise<Result<void>> {
    return this.#admin((a) => a.tokenClear());
  }
}

/** パノラマの worker の失敗の理由 → 飛ばす理由。プレートの読み取りの通知だけが返す notHeld・badRequest は形の不正に寄せる。 */
function workerSkip(reason: string): ResultReason {
  return reason === 'panoCorrupt' || reason === 'responseShape' || reason === 'workFile' ? reason : 'panoCorrupt';
}

/** 応答の物の形(1 面 64 個まで・マスクは 1 面の格子の長さ)。 */
function validObjects(objects: readonly SegmentObject[]): boolean {
  return objects.length <= OBJECTS_PER_FACE && objects.every((o) => o.mask instanceof Uint8Array && o.mask.byteLength === FACE_MASK_BYTES && Number.isFinite(o.score));
}
