// サイトの選択・セッションの世代・データセットの表示の状態(詳細設計 §4.2・§5.7)。古いサイトの応答は世代で捨てる。
// bridge.service.ts と node-decoder.service.ts を NodeLoader でつなぎ、CloudView は Angular も IPC も知らない。
import type { PhysicsKeyCloud } from '../../shared/model-physics.ts';
import { datasetColorMap } from '../../shared/cloud-display.ts';
import { computed, signal, type Signal } from '@angular/core';
import type { BundleProgress, ConnectivityChanged, DatasetOpened, InstanceView, OfflineReason, SiteCapabilities, SiteView } from '../../shared/bridge-api.ts';
import { nodeBox, type Box3 } from '../../shared/node-box.ts';
import { err, ok, type ErrorKind, type Result, type ResultError } from '../../shared/result.ts';
import type { CloudStats, NodeLoader } from '../view/cloud-view.ts';
import type { CloudCamera } from '../view/cloud-camera.ts';
import { MAX_DATASET_OPENS } from '../view/constants.ts';
import { pointBytes, type DecodedNode, type NodeDecodeInput } from '../view/node-decode.ts';
import { NodeTree } from '../view/node-tree.ts';
import type { HierarchyChunk } from '../../shared/potree-hierarchy.ts';
import { affineMatrix, siteBox, unionBoxes } from '../view/site-fit.ts';
import type { SiteViewController } from '../view/site-view-controller.ts';
import type { NodeBytes, ReadPlan, VolumeSource } from '../volume/volume-reader.ts';
import type { BridgeService } from './bridge.service.ts';
import { bundleErrorParams, isBundleEntry, settingsKey, shouldAutoOpen, siteCapabilities, type ExtractProgress } from './bundle-entry.ts';
import { APP_TARGET_PREFIX, type NoticeService } from './notice.service.ts';

export const NOTICE_SITES = 'sites';
export const NOTICE_DATASETS = 'datasets';
export const NOTICE_CLOUD = 'cloud';
/** 「オンラインに戻った」の上端の帯の知らせ(機能設計 §7.15.5)。 */
export const NOTICE_ONLINE = `${APP_TARGET_PREFIX}online`;

export type LoadState = 'idle' | 'loading' | 'ready' | 'error';
export type DatasetState = 'unavailable' | 'waiting' | 'preparing' | 'ready' | 'failed';

export interface DatasetRow {
  readonly id: number;
  readonly label: string;
  readonly state: DatasetState;
  readonly visible: boolean;
  readonly error: ErrorKind | null;
  /** 表示できない理由(unavailable のとき。辞書の datasets.reason.* を引く。null は理由の決まりが無い)。 */
  readonly reason: string | null;
  /** bundle の解凍の進み具合(解凍中だけ。無い・null は解凍していない。詳細設計 §72.7.3)。 */
  readonly extract?: ExtractProgress | null;
}

/** サービスが使うビューの口。 */
export type SiteViewPort = Pick<SiteViewController, 'setDatasets' | 'addPrepared' | 'setHidden' | 'retryFailed' | 'dropDataset'>;

/** 視点の口(プロジェクトエクスプローラーの視点のアイテム。詳細設計 §63.6)。attachView に渡された controller が持つ。 */
export interface LookPort {
  readonly navigator: { readonly camera: CloudCamera | null };
  setLook(cam: CloudCamera): void;
  /** 描く面の大きさ(CSS px)。古い視点のアイテムの見える高さを縮尺へ直すときに使う(詳細設計 §63.6)。 */
  viewSize?(): { readonly width: number; readonly height: number };
}

export interface SiteServiceDeps {
  readonly bridge: Pick<BridgeService, 'api' | 'readHierarchy' | 'readNode'>;
  readonly notices: NoticeService;
  /** onStart は worker へ渡した時点で呼ぶ。 */
  decode(input: NodeDecodeInput, signal: AbortSignal, onStart?: () => void): Promise<Result<DecodedNode>>;
  parseHierarchy(bytes: Uint8Array, rootName: string, visibility: boolean, signal: AbortSignal): Promise<Result<HierarchyChunk>>;
  /** サイトを閉じたら worker の待ち行列を空にする。 */
  clearDecoders(): void;
}

/** 開いているサイト(3D モデルの目録と下書きの鍵。詳細設計 §14.8.3)。 */
export interface OpenSiteContext {
  readonly handle: number;
  readonly siteId: number;
  readonly instanceUrl: string;
}

/** 3D モデルの聞き手(詳細設計 §14.8.3)。confirm はサイトの選択の前に待つ未保存の確認、closing は閉じる直前(全部を捨てる前)。 */
export interface SiteHooks {
  confirm(reason: 'site'): Promise<boolean>;
  opened(ctx: OpenSiteContext): void;
  closing(ctx: OpenSiteContext): void;
}

export const NO_STATS: CloudStats = { drawn: 0, loading: 0, failed: 0, failedKind: null };

/** 名前の昇順(機能設計 §2.4.3)。 */
export function sortSites(sites: readonly SiteView[]): SiteView[] {
  return [...sites].sort((a, b) => a.name.localeCompare(b.name));
}

/** 名前の部分一致(大文字と小文字を区別しない)。 */
export function filterSites(sites: readonly SiteView[], query: string): readonly SiteView[] {
  const q = query.trim().toLowerCase();
  return q === '' ? sites : sites.filter((s) => s.name.toLowerCase().includes(q));
}

/** 辞書に文言がある表示できない理由。 */
export const UNAVAILABLE_REASONS: readonly string[] = ['oldVersion', 'notPotree2', 'noReferenceSystem', 'encoding', 'noPosition', 'noRgb', 'metadata'];

/** 行に出す理由(文言の無いものは null で、一般の「表示できません」にする)。 */
export function unavailableReason(reason: string | undefined): string | null {
  return reason !== undefined && UNAVAILABLE_REASONS.includes(reason) ? reason : null;
}

/** metadata が適合しない失敗か(行を「表示できません」にして再試行を出さない)。 */
export function isIncompatible(error: ResultError): boolean {
  return error.kind === 'unsupported';
}

interface OpenDataset {
  readonly opened: DatasetOpened;
  readonly tree: NodeTree;
}

export class SiteService {
  readonly #deps: SiteServiceDeps;
  #view: SiteViewPort | null = null;
  #look: LookPort | null = null;
  #instance: InstanceView | null = null;
  /** 選択中の入口(#instance と同じ値。入口の種類を computed から読むため。詳細設計 §72.7)。 */
  readonly #entry = signal<InstanceView | null>(null);
  /** 開いているサイトの取り回し番号と世代(世代が変わると応答を捨てる)。 */
  #handle: number | null = null;
  #generation = 0;
  #sitesGeneration = 0;
  #preparing = 0;
  /** 開いたサイトの親。閉じると準備の読み込みを切る。 */
  #siteAbort = new AbortController();
  /** サイトの開閉の聞き手(POI の読み込み。詳細設計 §9.1)。開いたら handle、閉じたら null で呼ぶ。 */
  #siteListener: (handle: number | null) => void = () => undefined;
  #hooks: SiteHooks | null = null;
  #openContext: OpenSiteContext | null = null;
  readonly #prepared = signal<ReadonlyMap<number, OpenDataset>>(new Map());
  /** 開いているサイトの handle が変わったら呼ぶ(計測の読み込み。詳細設計 §13.10)。 */
  #handleListener: (handle: number | null) => void = () => undefined;

  readonly sites = signal<readonly SiteView[]>([]);
  readonly sitesState = signal<LoadState>('idle');
  readonly filter = signal('');
  readonly filteredSites = computed(() => filterSites(this.sites(), this.filter()));
  /** 開いているサイト(名前は 2026-11-06 まで「選択」と「開く」が同じだった名残。詳細設計 §57.3)。 */
  readonly selectedSite = signal<SiteView | null>(null);
  /** 一覧で選んだサイト(行のクリック)。選んでも開かない。開くと開いたサイトになる。保存しない(機能設計 §57.2)。 */
  readonly pickedSite = signal<SiteView | null>(null);
  /** 選んだサイトが開いているサイトか(サブパネルにデータセット数・点数・範囲を出すか。機能設計 §57.4)。 */
  readonly pickedIsOpen = computed(() => {
    const picked = this.pickedSite();
    return picked !== null && picked.id === this.selectedSite()?.id;
  });
  /** 開いているサイトの取り回し番号(site:open の成功から閉じるまで。キャッシュの PIN と、DollhouseService の site:model に使う。詳細設計 §12.7.1)。 */
  readonly openHandle = signal<number | null>(null);
  /** 開いているサイトの記録の鍵(site:open の recordKey。詳細設計 §72.6.1)。開く前・開いている途中・閉じた後は null。 */
  readonly recordKey = signal<string | null>(null);
  /** 選択中の入口が bundle の行か(サイトの一覧の節を出さない・ログインの節を出さない。詳細設計 §72.7.2)。 */
  readonly isBundle = computed(() => isBundleEntry(this.#entry()));
  /** 設定とプロジェクトを引く鍵(開いている(開いている途中を含む)サイトがあるときだけ。詳細設計 §72.7.4)。 */
  readonly settingsKey = computed(() => (this.selectedSite() === null ? null : settingsKey(this.recordKey(), this.#entry())));
  /** site:open の戻りの capabilities(開く前・開いている途中・閉じた後は null)。 */
  readonly #openedCapabilities = signal<SiteCapabilities | null>(null);
  /** 開いているサイトの機能の有無(詳細設計 §72.7.6)。開いていないときは IVION_CAPABILITIES、bundle を開いている途中は BUNDLE_CAPABILITIES。 */
  readonly capabilities: Signal<SiteCapabilities> = computed(() => siteCapabilities(this.#openedCapabilities(), this.#entry(), this.selectedSite() !== null));
  /** 一覧をキャッシュ(PIN)から返したときの理由。オンラインの一覧なら null(機能設計 §7.15.6)。 */
  readonly offline = signal<OfflineReason | null>(null);
  /** オフラインになって PIN していないサイトを閉じた(サイトの節に案内を出す。次に開くか選び直すまで)。 */
  readonly closedByOffline = signal(false);
  /** 選択中のインスタンスがオフラインか(戻ったときの開き直しの判定)。 */
  #connectivityOffline = false;
  #connectivityReason: OfflineReason | null = null;
  readonly datasetsState = signal<LoadState>('idle');
  readonly datasets = signal<readonly DatasetRow[]>([]);
  readonly stats = signal<CloudStats>(NO_STATS);
  /** 見出しの表示中の数(表示にしていて準備に失敗していない行。機能設計 §2.4.4)。 */
  readonly shownCount = computed(() => this.datasets().filter((d) => d.visible && d.state !== 'failed').length);
  /** 総点数(準備の済んだデータセットの metadata の点数の和)。 */
  readonly totalPoints = computed(() => {
    let sum = 0;
    for (const p of this.#prepared().values()) sum += p.opened.metadata.points;
    return sum;
  });
  /** 体積の計算を始められる(表示しているデータセットが 1 つ以上あり、すべて準備が済んでいる。機能設計 §10.4.2)。 */
  readonly volumeReady = computed(() => {
    const shown = this.datasets().filter((d) => d.visible);
    return shown.length > 0 && shown.every((d) => d.state === 'ready');
  });
  /** サイトを閉じた・開き直した時点を知らせる(体積の計測を止める。§11.6)。 */
  #volumeSiteListener: () => void = () => undefined;
  /** サイトの箱(準備の済んだ分の和)。 */
  readonly bounds = computed<Box3 | null>(() => unionBoxes([...this.#prepared().values()].map((p) => siteBox(p.opened.contentBox, affineMatrix(p.opened.matrix)))));

  /** ビューの読み手。 */
  readonly nodeLoader: NodeLoader = {
    loadNode: (dataset, name, plan, signal, onDecoding) => this.#loadNode(dataset, name, plan, signal, onDecoding),
    loadProxy: (dataset, name, plan, signal) => this.#loadProxy(dataset, name, plan, signal),
  };

  constructor(deps: SiteServiceDeps) {
    this.#deps = deps;
  }

  setSiteListener(listener: (handle: number | null) => void): void {
    this.#siteListener = listener;
  }

  /** ビューができた: 開いている分を渡し直す。 */
  attachView(view: SiteViewPort & Partial<LookPort>): void {
    this.#view = view;
    this.#look = view.navigator !== undefined && typeof view.setLook === 'function' ? (view as LookPort) : null;
    view.setDatasets(this.datasets().filter((d) => d.state !== 'unavailable').map((d) => d.id), datasetColorMap(this.datasets().map((d) => d.id)));
    this.#applyHidden();
    for (const [id, p] of this.#prepared()) this.#addToView(view, id, p);
  }

  /** handle が変わったら呼ぶ関数(サイトを開いた・閉じた)。 */
  setHandleListener(listener: (handle: number | null) => void): void {
    this.#handleListener = listener;
  }

  /** 3D モデルの聞き手を置く(UnsavedGuardService.attach)。 */
  setHooks(hooks: SiteHooks | null): void {
    this.#hooks = hooks;
  }

  /** 開いているサイト(無ければ null)。 */
  get openContext(): OpenSiteContext | null {
    return this.#openContext;
  }

  detachView(): void {
    this.#view = null;
    this.#look = null;
  }

  /** 視点の口(ビューが無ければ null。詳細設計 §63.6)。 */
  get lookPort(): LookPort | null {
    return this.#look;
  }

  /** 開いているサイトの取り回し番号(開いていなければ null)。 */
  get handle(): number | null {
    return this.#handle;
  }

  setVolumeSiteListener(listener: () => void): void {
    this.#volumeSiteListener = listener;
  }

  /** 体積の計算に使うデータセットの写し(表示していて準備の済んだもの。§11.4)。木は表示と共有する。 */
  volumeSources(): VolumeSource[] {
    const prepared = this.#prepared();
    const out: VolumeSource[] = [];
    for (const row of this.datasets()) {
      const p = prepared.get(row.id);
      if (!row.visible || p === undefined) continue;
      const m = p.opened.metadata;
      out.push({ id: row.id, name: row.label, tree: p.tree, rootBox: m.boundingBox, matrix: p.opened.matrix, attributes: m.attributes, scale: m.scale, offset: m.offset, colorDivisor: m.colorDivisor, pointBytes: pointBytes(m.attributes) });
    }
    return out;
  }

  /** 簡易物理の索引のキャッシュの鍵の補助の指紋(volumeSources と同じ順の、表示していて準備の済んだデータセット。詳細設計 §65.5.1)。 */
  physicsClouds(): PhysicsKeyCloud[] {
    const prepared = this.#prepared();
    const out: PhysicsKeyCloud[] = [];
    for (const row of this.datasets()) {
      const p = prepared.get(row.id);
      if (!row.visible || p === undefined) continue;
      const m = p.opened.metadata;
      out.push({ datasetId: row.id, points: m.points, boundingBox: { min: [...m.boundingBox.min], max: [...m.boundingBox.max] }, firstChunkSize: m.firstChunkSize, matrix: [...p.opened.matrix], visibilityFirstChunkSize: p.opened.visibility?.firstChunkSize ?? null });
    }
    return out;
  }

  setStats(stats: CloudStats): void {
    this.stats.set(stats);
    const notices = this.#deps.notices;
    notices.clear(NOTICE_CLOUD);
    if (stats.failed > 0) notices.report(NOTICE_CLOUD, stats.failedKind ?? 'invalid', stats.failed);
  }

  /** 選択中のインスタンスかログイン済みかが変わった: サイトを閉じ、ログイン済みなら一覧を読む。 */
  selectionChanged(instance: InstanceView | null): void {
    this.closeSite();
    this.#instance = instance;
    this.#entry.set(instance);
    this.#sitesGeneration++;
    this.sites.set([]);
    this.offline.set(null);
    this.closedByOffline.set(false);
    this.filter.set('');
    this.pickedSite.set(null);
    this.#connectivityOffline = instance?.connectivity === 'offline';
    this.#connectivityReason = instance?.reason ?? null;
    this.#deps.notices.setOffline(this.#connectivityOffline);
    this.#deps.notices.clear(NOTICE_SITES);
    this.#deps.notices.clear(NOTICE_ONLINE);
    this.sitesState.set('idle');
    // ログインが無くても読む(メインがオフラインで開ける PIN のサイトを返す。詳細設計 §8.10.4)。
    if (instance !== null) void this.loadSites();
  }

  /** 選択中のインスタンスの connectivity:changed(詳細設計 §8.10.2・§8.10.6)。 */
  connectivityChanged(event: ConnectivityChanged): void {
    if (this.#instance === null || event.instanceId !== this.#instance.id) return;
    const wasOffline = this.#connectivityOffline;
    // 「オンラインに戻った」は接続できない状態からの戻りだけ(ログインでの未ログインからの切り替わりでは出さない。機能設計 §7.15.5)。
    const wasUnreachable = wasOffline && this.#connectivityReason !== 'notLoggedIn';
    const offline = event.connectivity === 'offline';
    // 一覧はオンライン・オフラインと理由が変わったときだけ読み直す(online から online では読まない)。
    const changed = wasOffline !== offline || this.#connectivityReason !== event.reason;
    this.#connectivityOffline = offline;
    this.#connectivityReason = event.reason;
    this.#deps.notices.setOffline(offline);
    if (event.closedSiteId !== undefined && this.selectedSite()?.id === event.closedSiteId) {
      // メインが閉じてある。
      this.#clearSite(false);
      this.closedByOffline.set(true);
    }
    for (const id of event.reopenDatasets ?? []) this.#reprepare(id, null);
    if (offline) {
      this.#deps.notices.clear(NOTICE_ONLINE);
    } else if (wasOffline) {
      // 読み直しの間に前のオフラインの一覧の印(見出し・空の文言)を残さない(読み込み中はオンラインの文言)。
      this.offline.set(null);
      this.closedByOffline.set(false);
      if (wasUnreachable) this.#deps.notices.report(NOTICE_ONLINE, 'backOnline');
      void this.#reopenOnline();
    }
    if (changed) void this.loadSites();
  }

  /** 戻ったとき: 開いているデータセットを表示を続けたままオンラインで開き直す。版が変われば捨てて読み直し、失敗ならそのデータセットの失敗にする(機能設計 §7.15.5)。 */
  async #reopenOnline(): Promise<void> {
    const handle = this.#handle;
    const generation = this.#generation;
    if (handle === null) return;
    await Promise.all(
      [...this.#prepared().keys()].map(async (id) => {
        const opened = await this.#deps.bridge.api.datasetOpen(handle, id);
        if (generation !== this.#generation) return;
        if (opened.ok) {
          if (opened.value.versionChanged === true) this.#reprepare(id, opened.value);
          return;
        }
        if (opened.error.kind === 'aborted') return;
        this.#drop(id);
        if (isIncompatible(opened.error)) {
          this.#patchRow(id, { state: 'unavailable', visible: false, error: null, reason: unavailableReason(opened.error.reason) });
          this.#applyHidden();
        } else {
          this.#patchRow(id, { state: 'failed', error: opened.error.kind });
        }
      }),
    );
  }

  /** データセットの表示を捨てる。 */
  #drop(id: number): void {
    if (!this.#prepared().has(id)) return;
    this.#prepared.update((m) => {
      const next = new Map(m);
      next.delete(id);
      return next;
    });
    this.#view?.dropDataset(id);
  }

  /** 表示を捨てて準備し直す。opened があれば dataset:open を繰り返さずにそれを使う。 */
  #reprepare(id: number, opened: DatasetOpened | null): void {
    const row = this.datasets().find((d) => d.id === id);
    if (row === undefined || row.state === 'unavailable' || row.state === 'preparing') return;
    this.#drop(id);
    const generation = this.#generation;
    this.#preparing++;
    this.#patchRow(id, { state: 'preparing', error: null });
    void this.#prepare(id, generation, opened);
  }

  /** サイトの一覧を読む(失敗しても読めている一覧を残す)。 */
  async loadSites(): Promise<void> {
    const instance = this.#instance;
    if (instance === null) return;
    const generation = ++this.#sitesGeneration;
    this.sitesState.set('loading');
    const result = await this.#deps.bridge.api.sitesList();
    if (generation !== this.#sitesGeneration) return;
    if (result.ok) {
      this.sites.set(sortSites(result.value.sites));
      this.offline.set(result.value.offline ?? null);
      this.sitesState.set('ready');
      this.#deps.notices.clear(NOTICE_SITES);
      // bundle の入口はサイトの選択を飛ばして開く(開いていれば開き直さない。詳細設計 §72.7.2)。
      const only = this.sites()[0];
      if (only !== undefined && shouldAutoOpen(instance, this.sites()) && this.selectedSite() === null) void this.openSite(only);
    } else if (result.error.kind === 'aborted') {
      this.sitesState.set('idle');
    } else {
      this.sitesState.set('error');
      this.#deps.notices.clear(NOTICE_SITES);
      this.#deps.notices.report(NOTICE_SITES, result.error.kind);
    }
  }

  /** 一覧の行を選ぶ(開かない。点群・POI の読み込みを始めない。機能設計 §57.2)。 */
  pickSite(site: SiteView | null): void {
    this.pickedSite.set(site);
  }

  /** サイトを開く(前のサイトの取得を取り消して点を捨ててから)。site:open がメインの前のサイトも閉じる。
   * 別のサイトを選ぶときは先に未保存の確認を待ち、キャンセルなら何も変えない。 */
  async openSite(site: SiteView): Promise<void> {
    if (this.#instance === null) return;
    if (this.#hooks !== null && this.#openContext !== null && this.#openContext.siteId !== site.id) {
      if (!(await this.#hooks.confirm('site'))) return;
      if (this.#instance === null) return;
    }
    const generation = this.#clearSite(false);
    this.closedByOffline.set(false);
    this.selectedSite.set(site);
    this.pickedSite.set(site);
    this.datasetsState.set('loading');
    const opened = await this.#deps.bridge.api.siteOpen(site.id);
    if (generation !== this.#generation) return;
    if (!opened.ok) {
      this.datasetsState.set(opened.error.kind === 'aborted' ? 'idle' : 'error');
      this.#deps.notices.clear(NOTICE_DATASETS);
      // 空きの不足の数字は知らせに添える(bundle。詳細設計 §72.7.5)。数字の無い失敗は今までどおり添えない。
      const params = bundleErrorParams(opened.error);
      if (opened.error.kind !== 'aborted') this.#deps.notices.report(NOTICE_DATASETS, opened.error.kind, undefined, params ?? undefined);
      return;
    }
    this.#deps.notices.clear(NOTICE_DATASETS);
    this.#handle = opened.value.handle;
    this.openHandle.set(opened.value.handle);
    this.recordKey.set(opened.value.recordKey);
    this.#openedCapabilities.set(opened.value.capabilities);
    this.#handleListener(this.#handle);
    this.#openContext = { handle: opened.value.handle, siteId: site.id, instanceUrl: this.#instance.url };
    this.datasetsState.set('ready');
    this.datasets.set(opened.value.datasets.map((d) => ({ id: d.id, label: d.label, state: d.streamable ? 'waiting' : 'unavailable', visible: d.streamable, error: null, reason: d.streamable ? null : unavailableReason(d.reason) })));
    this.#view?.setDatasets(opened.value.datasets.filter((d) => d.streamable).map((d) => d.id), datasetColorMap(opened.value.datasets.map((d) => d.id)));
    this.#siteListener(opened.value.handle);
    this.#pumpPrepare(generation);
    this.#hooks?.opened(this.#openContext);
  }

  /** bundle の解凍の進み具合(bundle:progress。詳細設計 §72.7.3)。開いているサイトの handle と合う通知だけを行に写し、done・failed で null に戻す。 */
  bundleProgress(event: BundleProgress): void {
    if (this.#handle === null || event.handle !== this.#handle) return;
    if (!this.datasets().some((d) => d.id === event.datasetId)) return;
    this.#patchRow(event.datasetId, { extract: event.state === 'running' ? { done: event.done, total: event.total } : null });
  }

  /** データセットの一覧の再試行(選択を保って開き直す)。 */
  async retryDatasets(): Promise<void> {
    const site = this.selectedSite();
    if (site !== null) await this.openSite(site);
  }

  /** 未準備のデータセットを 4 つまで準備する。表示の切り替えによらず全部(サイトの箱に要るため。§5.4)。 */
  #pumpPrepare(generation: number): void {
    for (const row of this.datasets()) {
      if (this.#preparing >= MAX_DATASET_OPENS) return;
      if (row.state !== 'waiting') continue;
      this.#preparing++;
      this.#patchRow(row.id, { state: 'preparing', error: null });
      void this.#prepare(row.id, generation);
    }
  }

  async #prepare(id: number, generation: number, opened: DatasetOpened | null = null): Promise<void> {
    const result = await this.#openDataset(id, generation, opened);
    if (generation !== this.#generation) return;
    this.#preparing--;
    if (result.ok) {
      this.#prepared.update((m) => new Map(m).set(id, result.value));
      this.#patchRow(id, { state: 'ready', error: null });
      if (this.#view !== null) this.#addToView(this.#view, id, result.value);
    } else if (result.error.kind === 'aborted') {
      this.#patchRow(id, { state: 'waiting', error: null });
    } else if (isIncompatible(result.error)) {
      // 表示対象から外す。理由を出し、再試行は出さない。
      this.#patchRow(id, { state: 'unavailable', visible: false, error: null, reason: unavailableReason(result.error.reason) });
      this.#applyHidden();
    } else {
      this.#patchRow(id, { state: 'failed', error: result.error.kind });
    }
    this.#pumpPrepare(generation);
  }

  /** dataset:open と階層の根の読み込み(§5.4)。 */
  async #openDataset(id: number, generation: number, given: DatasetOpened | null = null): Promise<Result<OpenDataset>> {
    const handle = this.#handle as number;
    const signal = this.#siteAbort.signal;
    const opened = given === null ? await this.#deps.bridge.api.datasetOpen(handle, id) : ok(given);
    if (generation !== this.#generation) return err('aborted');
    if (!opened.ok) return opened;
    const { metadata, visibility } = opened.value;
    const root = (layer: 'cloud' | 'visibility', size: number): Promise<Result<HierarchyChunk>> => this.#readChunk(handle, id, layer, { offset: 0, size }, 'r', signal);
    const [cloud, vis] = await Promise.all([root('cloud', metadata.firstChunkSize), visibility === null ? null : root('visibility', visibility.firstChunkSize)]);
    if (generation !== this.#generation) return err('aborted');
    if (!cloud.ok) return cloud;
    if (vis !== null && !vis.ok) return vis;
    return ok({ opened: opened.value, tree: new NodeTree(cloud.value, vis === null ? null : (vis as { ok: true; value: HierarchyChunk }).value) });
  }

  async #readChunk(handle: number, datasetId: number, layer: 'cloud' | 'visibility', range: { offset: number; size: number }, rootName: string, signal: AbortSignal): Promise<Result<HierarchyChunk>> {
    const bytes = await this.#deps.bridge.readHierarchy({ handle, datasetId, layer, ...range }, signal);
    if (!bytes.ok) return bytes;
    if (signal.aborted || handle !== this.#handle) return err('aborted');
    return this.#deps.parseHierarchy(bytes.value, rootName, layer === 'visibility', signal);
  }

  #addToView(view: SiteViewPort, id: number, p: OpenDataset): void {
    view.addPrepared(id, { rootBox: p.opened.metadata.boundingBox, contentBox: p.opened.contentBox, matrix: p.opened.matrix, tree: p.tree, pointBytes: pointBytes(p.opened.metadata.attributes) });
  }

  /** データセットの準備の再試行。 */
  retryDataset(id: number): void {
    this.#patchRow(id, { state: 'waiting', error: null });
    this.#pumpPrepare(this.#generation);
  }

  /** データセットを出す・消す。 */
  setVisible(id: number, visible: boolean): void {
    // 表示できないデータセットは切り替えの対象にしない。
    if (this.datasets().find((d) => d.id === id)?.state === 'unavailable') return;
    this.#patchRow(id, { visible });
    this.#applyHidden();
  }

  /** 読めていないノードの再試行。 */
  retryNodes(): void {
    this.#view?.retryFailed();
  }

  /** サイトを閉じる。 */
  closeSite(): void {
    this.#clearSite(true);
  }

  /** 開いている分を全部捨てて世代を進める。 */
  #clearSite(tellMain: boolean): number {
    // 閉じる直前に知らせる(残った未保存を下書きへ移す時機。詳細設計 §14.8.3)。
    const closing = this.#openContext;
    this.#openContext = null;
    if (closing !== null) this.#hooks?.closing(closing);
    const open = this.#handle !== null;
    const generation = ++this.#generation;
    this.#volumeSiteListener();
    this.#handle = null;
    this.openHandle.set(null);
    this.recordKey.set(null);
    this.#openedCapabilities.set(null);
    this.#preparing = 0;
    this.#siteAbort.abort();
    this.#siteAbort = new AbortController();
    this.#deps.clearDecoders();
    if (tellMain && open) void this.#deps.bridge.api.siteClose();
    this.selectedSite.set(null);
    this.datasets.set([]);
    this.datasetsState.set('idle');
    this.#prepared.set(new Map());
    this.stats.set(NO_STATS);
    this.#deps.notices.clear(NOTICE_DATASETS);
    this.#deps.notices.clear(NOTICE_CLOUD);
    this.#view?.setDatasets([]);
    if (open) this.#handleListener(null);
    this.#siteListener(null);
    return generation;
  }

  #applyHidden(): void {
    this.#view?.setHidden(new Set(this.datasets().filter((d) => !d.visible).map((d) => d.id)));
  }

  #patchRow(id: number, patch: Partial<DatasetRow>): void {
    this.datasets.update((rows) =>
      rows.map((r) => {
        if (r.id !== id) return r;
        // 準備を抜けた行(ready・failed など)は解凍の進み具合を消す。読み取りプロセスが落ちると main は failed の知らせを送らないため(§72.7.3)。解凍を知らない行(IVION)には項目を足さない。
        const leftPreparing = patch.state !== undefined && patch.state !== 'preparing' && r.extract != null && !('extract' in patch);
        return leftPreparing ? { ...r, ...patch, extract: null } : { ...r, ...patch };
      }),
    );
  }

  /** ノードを読む(表示と同じ cloud:read-node。復号しない。§11.1)。点群とマスクの片方が失敗したら、もう片方を切る。 */
  async readNodeBytes(dataset: number, _name: string, plan: ReadPlan, signal: AbortSignal): Promise<Result<NodeBytes>> {
    const handle = this.#handle;
    const open = this.#prepared().get(dataset);
    if (handle === null || open === undefined) return err('aborted');
    const pair = new AbortController();
    const reading = AbortSignal.any([signal, pair.signal]);
    const read = async (layer: 'cloud' | 'visibility', range: { offset: number; size: number }, expectedBytes: number): Promise<Result<Uint8Array>> => {
      const result = await this.#deps.bridge.readNode({ handle, datasetId: dataset, layer, ...range, expectedBytes }, reading);
      if (!result.ok) pair.abort();
      return result;
    };
    const [cloud, mask] = await Promise.all([read('cloud', plan.cloud, plan.points * pointBytes(open.opened.metadata.attributes)), plan.mask === null ? null : read('visibility', plan.mask, plan.points)]);
    // 世代の照合: IPC の応答を受けた時点と worker へ渡す前(§5.7)。
    if (handle !== this.#handle || signal.aborted) return err('aborted');
    // 切った側の aborted でなく、先に失敗した側の種別を返す。
    if (!cloud.ok && cloud.error.kind !== 'aborted') return cloud;
    if (mask !== null && !mask.ok) return mask;
    if (!cloud.ok) return cloud;
    return ok({ bytes: cloud.value, mask: mask === null ? null : (mask as { ok: true; value: Uint8Array }).value });
  }

  async #loadNode(dataset: number, name: string, plan: Parameters<NodeLoader['loadNode']>[2], signal: AbortSignal, onDecoding?: () => void): Promise<Result<DecodedNode>> {
    const read = await this.readNodeBytes(dataset, name, plan, signal);
    if (!read.ok) return read;
    const open = this.#prepared().get(dataset);
    if (open === undefined) return err('aborted');
    const { metadata } = open.opened;
    return this.#deps.decode(
      {
        points: plan.points,
        bytes: read.value.bytes,
        mask: read.value.mask,
        attributes: metadata.attributes,
        scale: metadata.scale,
        offset: metadata.offset,
        origin: nodeBox(metadata.boundingBox, name).min,
        colorDivisor: metadata.colorDivisor,
        // 表示のノードだけ法線を読む(ドールハウス。詳細設計 §12.12.1)。
        normals: true,
      },
      signal,
      onDecoding,
    );
  }

  async #loadProxy(dataset: number, name: string, plan: Parameters<NodeLoader['loadProxy']>[2], signal: AbortSignal): Promise<Result<{ readonly cloud: HierarchyChunk; readonly visibility: HierarchyChunk | null }>> {
    const handle = this.#handle;
    if (handle === null) return err('aborted');
    // 点群と可視性の塊の片方が失敗したら、もう片方を切る(#loadNode と同じ)。
    const pair = new AbortController();
    const reading = AbortSignal.any([signal, pair.signal]);
    const read = async (layer: 'cloud' | 'visibility', range: { offset: number; size: number }): Promise<Result<HierarchyChunk>> => {
      const result = await this.#readChunk(handle, dataset, layer, range, name, reading);
      if (!result.ok) pair.abort();
      return result;
    };
    const [cloud, vis] = await Promise.all([read('cloud', plan.cloud), plan.visibility === null ? null : read('visibility', plan.visibility)]);
    if (handle !== this.#handle || signal.aborted) return err('aborted');
    // 切った側の aborted でなく、先に失敗した側の種別を返す。
    if (!cloud.ok && cloud.error.kind !== 'aborted') return cloud;
    if (vis !== null && !vis.ok) return vis;
    if (!cloud.ok) return cloud;
    return ok({ cloud: cloud.value, visibility: vis === null ? null : (vis as { ok: true; value: HierarchyChunk }).value });
  }
}
