// 1 サイトのセッション(詳細設計 §4.2・§5.3・§5.4・§8.6・§9.3)。取り回し番号・データセットごとの署名付き URL・metadata・版・POI のアイコンの表を持つ。URL をクラスの外へ返さない。
// 表示の読みはキャッシュ(点群の DiskCache)を先に引き、PIN の仕事には PinSource の口を出す。メインが階層を読むのは PIN の走査だけ(hierarchy-walk.ts)。
import { tiledMapPrefix } from './viewer/tiled-map.ts';
import { createHash } from 'node:crypto';
import { IVION_CAPABILITIES, MAX_POI_ICON_BYTES, type AffineMatrix12, type CloudReadNodeRequest, type CloudReadRequest, type DatasetOpened, type DatasetUnavailableReason, type DatasetView, type Layer, type PoiIcon, type PoiList, type SiteCapabilities, type SiteModel, type VisibilityMetadata } from '../shared/bridge-api.ts';
import type { Box3 } from '../shared/node-box.ts';
import type { ResultError } from '../shared/result.ts';
import type { SiteSource } from './site-source.ts';
import { type ResolveHost, checkSignedUrl, isIvionCdnUrl } from './address-policy.ts';
import { type CacheKey, type CloudFileKind, cloudKey } from './cache/cache-key.ts';
import type { DiskCache } from './cache/disk-cache.ts';
import { type FileProbe, datasetVersion } from './cache/dataset-version.ts';
import { parseCloudMetadata, parseVisibilityMetadata } from './dataset-compat.ts';
import { DATA_TIMEOUT_MS, IvionError, type IvionClient, MAX_API_RESPONSE_BYTES, type SecretSink, classifyFetchError, jsonPost, readBytesLimited, readJson, readTextLimited, statusError } from './ivion-client.ts';
import { type ReadGate, contentRangeMatches, contentRangeTotal, decompressNode, readRangeResponse, responseEtag, withRetry } from './node-fetcher.ts';
import { parseSiteModel } from './site-model.ts';
import { GEO_REF_VERSION, type SiteGeoRef, WGS84_CODE, geoChainOf, parseAffineRefRows, parseGeoRefBytes, parseProj4Response } from '../shared/geo-ref.ts';
import { canMakePublic, mergePoiRow, newPoiRow, parseGroupTree, parsePoiGroups, parsePoiTypes, parsePois, resolveIconUrl, sniffImage } from './poi-source.ts';
import { POI_LIMITS, type PoiCreate, type PoiDeleteResult, type PoiGroupTree, type PoiUpdate, type PoiWriteResult } from '../shared/poi-api.ts';

export const SIGNED_URL_MARGIN_MS = 60_000;
const MAX_METADATA_BYTES = 16 * 1024 * 1024;
const TRANSFORM_KEYS = ['r11', 'r12', 'r13', 'tx', 'r21', 'r22', 'r23', 'ty', 'r31', 'r32', 'r33', 'tz'] as const;
const LAYER_DIR: Readonly<Record<Layer, string>> = { cloud: 'cloud', visibility: 'cloud_attributes/visibility' };
/** PIN の取得 1 本が門に予約する上限(本文は一時ファイルへ流すのでメモリに溜めない)。 */
const PIN_FETCH_RESERVE_BYTES = 8 * 1024 * 1024;
/** 書き込みの列の上限(詳細設計 §8.6.1)。 */
export const MAX_WRITE_QUEUE_BYTES = 256 * 1024 * 1024;
/** HEAD を拒む配信先の応答(Range 0-0 の GET へ切り替える)。 */
const HEAD_REFUSED = [403, 405, 501];

const layerFile = (layer: Layer, file: CloudFileKind): string => `${LAYER_DIR[layer]}/${file}.bin`;

/** SiteSession が使う DiskCache の口(試験は実物の型から Pick した偽物を渡す)。 */
export type SessionCache = Pick<DiskCache, 'enabled' | 'writable' | 'get' | 'put' | 'has' | 'discardCorrupt' | 'removeOtherVersions' | 'noteFetch'>;

/** 普段使いの書き込みの列。待たずに返し、合計 256 MiB を超える分と同じキーの重複は書かない。 */
export class CacheWriteQueue {
  readonly #cache: Pick<SessionCache, 'put' | 'has'>;
  readonly #limit: number;
  readonly #queued = new Map<string, { readonly key: CacheKey; readonly bytes: Uint8Array }>();
  #bytes = 0;
  #running = false;

  constructor(cache: Pick<SessionCache, 'put' | 'has'>, limit = MAX_WRITE_QUEUE_BYTES) {
    this.#cache = cache;
    this.#limit = limit;
  }

  get queuedBytes(): number {
    return this.#bytes;
  }

  /** 列に入れたか。 */
  push(key: CacheKey, bytes: Uint8Array): boolean {
    if (this.#queued.has(key.text) || this.#cache.has(key.text) || this.#bytes + bytes.byteLength > this.#limit) return false;
    this.#queued.set(key.text, { key, bytes });
    this.#bytes += bytes.byteLength;
    if (!this.#running) void this.#drain();
    return true;
  }

  async #drain(): Promise<void> {
    this.#running = true;
    try {
      for (let next = this.#queued.values().next(); !next.done; next = this.#queued.values().next()) {
        const { key, bytes } = next.value;
        await this.#cache.put(key, bytes).catch(() => false);
        this.#queued.delete(key.text);
        this.#bytes -= bytes.byteLength;
      }
    } finally {
      this.#running = false;
    }
  }
}

/** キャッシュ(PIN)から開くときの記録の読み手(詳細設計 §8.10.3)。CacheService が PIN ごとに作る。 */
export interface OfflineDatasetRow {
  readonly id: number;
  readonly label: string;
  readonly streamable: boolean;
  readonly reason?: DatasetUnavailableReason;
  readonly contentBox: Box3 | null;
}

export interface OfflineStore {
  readonly pinId: string;
  /** datasets の記録。読めなければ invalid。 */
  datasets(): Promise<OfflineDatasetRow[]>;
  /** 控えの版(控えに無ければ null)。 */
  versionOf(datasetId: number): string | null;
  /** 控えの版と、座標変換・metadata・可視性の metadata の記録。欠けたら invalid。 */
  dataset(datasetId: number): Promise<{ readonly version: string; readonly transform: Uint8Array; readonly metadata: Uint8Array; readonly visibility: Uint8Array | null }>;
  /** PIN の所属を持つ記録だけを読む。無い・壊れていれば null(PIN は fileMissing の中断になる)。 */
  read(key: CacheKey): Promise<Uint8Array | null>;
  /** サイトの下の API の本文。控えがその応答を持たなければ null、控えが指す記録が読めなければ invalid(PIN は fileMissing の中断になる)。 */
  api(kind: ApiKind): Promise<Uint8Array | null>;
  /** 控えのアイコンの参照(POI を含めない PIN は空)。 */
  iconRefs(): readonly string[];
  /** 控えのアイコンの記録。控えに無い・読めなければ null。 */
  icon(ref: string): Promise<Uint8Array | null>;
  /** サイトの地理基準の記録の本文(控えに無ければ null。口の無い読み手も持たないとみなす。詳細設計 §13.22.2)。 */
  geoRef?(): Promise<Uint8Array | null>;
}

/** PIN の取得の受け手(DiskCache の PendingWrite の口)。 */
export interface ByteSink {
  write(chunk: Uint8Array): Promise<void>;
  reset(): Promise<void>;
}

/** 取得した範囲の長さ・SHA-256・ETag・全長。 */
export interface FetchedRange {
  readonly length: number;
  readonly sha256: string;
  readonly etag: string | null;
  readonly total: number | null;
}

/** 点群のファイルか、パノラマ写真の storage_file_path。 */
/** 点群のファイル、パノラマ写真の storage_file_path、データセットの接頭辞の下のパス(2D マップの画像)。 */
export type DataRef = { readonly layer: Layer; readonly file: CloudFileKind } | { readonly storagePath: string } | { readonly prefixPath: string } | { readonly sitePath: string };

/** readApi の種類(サイトの下の API。詳細設計 §8.6.2。images は AI のラベル付けの画像の一覧で §15.6.1、tiled_maps はカラーの地図の一覧で §21.3.5)。 */
export type ApiKind = 'site_model' | 'pois' | 'poi_types' | 'poi_type_groups' | 'images' | 'tiled_maps';

export interface PinLayerInfo {
  readonly firstChunkSize: number;
  readonly hierarchySize: number;
  readonly octreeSize: number;
}

/** PIN の仕事が開いたデータセット。版が null ならキャッシュに書けない。 */
export interface PinDatasetInfo {
  readonly version: string | null;
  readonly layers: Partial<Record<Layer, PinLayerInfo>>;
  /** 座標変換・metadata・可視性の metadata の受けたままの本文。 */
  readonly bodies: { readonly transform: Uint8Array; readonly metadata: Uint8Array; readonly visibility: Uint8Array | null };
  /** datasets の行の gridmap_filename(データセットの接頭辞の下のパスへ直したもの。無い・形が違えば null)。 */
  readonly gridmap: string | null;
}

export interface ImageRow {
  readonly id: number;
  readonly datasetId: number;
  readonly storagePath: string;
}

/** PIN の仕事の通信の口(詳細設計 §8.6.2)。トークンと署名付き URL を見せない。 */
export interface PinSource {
  listDatasets(): Promise<DatasetView[]>;
  openForPin(datasetId: number): Promise<PinDatasetInfo>;
  readChunk(datasetId: number, layer: Layer, offset: number, size: number, signal: AbortSignal): Promise<Uint8Array>;
  probe(datasetId: number, ref: DataRef): Promise<FileProbe>;
  fetchTo(datasetId: number, ref: DataRef, offset: number, size: number, sink: ByteSink, signal: AbortSignal): Promise<FetchedRange>;
  listImages(): Promise<ImageRow[]>;
  /** 直前の listImages が受けた images の本文(JSON の配列。まだ読んでいなければ null。PIN がパノラマの表示の一覧に残す。詳細設計 §21.3.4)。 */
  imagesBody(): Uint8Array | null;
  /** オフライン用の datasets の本文。 */
  datasetsBody(): Uint8Array;
  readApi(kind: ApiKind): Promise<Uint8Array>;
  /** サイトの地理基準(持たないサイトは null。口の無い通信の口は持たないとみなす。詳細設計 §13.22.2)。 */
  readGeoRef?(): Promise<SiteGeoRef | null>;
  /** アイコンの大きさと ETag。取りに行かない参照は理由(iconTarget の data・outside・unsafe)を返す(詳細設計 §49.9)。 */
  probeIcon(ref: string): Promise<FileProbe | IconRefSkip>;
  /** そのアイコンの解いた URL と、最後に失敗した応答の状態と見出し(取得できなかったときのログ。詳細設計 §49.10)。 */
  iconTrace?(ref: string): IconTrace;
  /** インスタンスの URL(ログにホストまでを書く)。 */
  readonly instanceUrl?: string;
  readIcon(ref: string, maxBytes: number): Promise<Uint8Array>;
  close(): void;
}

/** 英数字と ._- の区間を / でつなぎ、. と .. だけの区間を拒む(storage_file_path・gridmap_filename・アイコンの参照)。 */
export function isSafePath(path: string): boolean {
  const segments = path.split('/');
  return segments.every((s) => /^[A-Za-z0-9._-]+$/.test(s) && s !== '.' && s !== '..');
}

/** アイコンの要求の跡(取得できなかったときのログ。詳細設計 §49.10)。 */
export interface IconTrace {
  readonly url: string | null;
  readonly status?: number;
  readonly headers?: { readonly contentType: string | null; readonly contentLength: string | null; readonly location: string | null };
}

/** 取りに行かないアイコンの参照(data: の URL・インスタンスの外・形の読めない参照)。 */
export type IconRefSkip = 'data' | 'outside' | 'unsafe';

/** アイコンの参照の行き先(詳細設計 §49.9)。instance はインスタンスの URL の下のパス(クエリを含む。x_authorization は除く)、cdn は IVION のフロントエンドの CDN の URL。 */
export type IconTarget = { readonly kind: 'instance'; readonly path: string } | { readonly kind: 'cdn'; readonly url: string } | { readonly kind: IconRefSkip };

/**
 * アイコンの参照を、インスタンスの URL + '/' を基準に解決して行き先を決める(スキームの無い参照の先頭の / を外すほかは poi-source.ts の resolveIconUrl と同じ解決)。
 * data: は data、解決できない・パスの区間が isSafePath に外れるものは unsafe、インスタンスの URL の下でも CDN の下でもないものは outside。
 */
export function iconTarget(ref: string, baseUrl: string): IconTarget {
  if (/^data:/i.test(ref.trimStart())) return { kind: 'data' };
  const base = new URL(`${baseUrl.replace(/\/+$/, '')}/`);
  // スキームの無い参照の先頭の / は外し、インスタンスの URL の下の相対パスとして読む(これまでの #iconPath と同じ。// で始まるものは別のホスト)。
  const relative = !/^[a-z][a-z0-9+.-]*:/i.test(ref) && !ref.startsWith('//') ? ref.replace(/^\/+/, '') : ref;
  let url: URL;
  try {
    url = new URL(relative, base);
  } catch {
    return { kind: 'unsafe' };
  }
  url.hash = '';
  for (const k of [...url.searchParams.keys()].filter((k) => k.toLowerCase() === 'x_authorization')) url.searchParams.delete(k);
  if (url.origin === base.origin && url.pathname.startsWith(base.pathname)) {
    const path = url.pathname.slice(base.pathname.length);
    return path !== '' && isSafePath(path) ? { kind: 'instance', path: `${path}${url.search}` } : { kind: 'unsafe' };
  }
  if (isIvionCdnUrl(url)) return isSafePath(url.pathname.replace(/^\//, '')) ? { kind: 'cdn', url: url.toString() } : { kind: 'unsafe' };
  return { kind: 'outside' };
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export function parseSiteTransform(json: unknown): AffineMatrix12 {
  const t = isRecord(json) ? json['site_transform'] : undefined;
  const fail = (): IvionError => new IvionError('invalid', { reason: 'transform' });
  if (!isRecord(t)) throw fail();
  const values = TRANSFORM_KEYS.map((k) => t[k]);
  if (!values.every((v) => typeof v === 'number' && Number.isFinite(v))) throw fail();
  return values as unknown as AffineMatrix12;
}

function isVec3(value: unknown): value is [number, number, number] {
  return Array.isArray(value) && value.length === 3 && value.every((v) => typeof v === 'number' && Number.isFinite(v));
}

/** datasets の箱の 2 項目を読む。形が合わない・裏返っているときは null。 */
export function parseContentBox(min: unknown, max: unknown): Box3 | null {
  if (!isVec3(min) || !isVec3(max)) return null;
  return min.every((v, i) => v <= max[i]!) ? { min, max } : null;
}

interface DatasetRecord {
  readonly id: number;
  readonly label: string;
  readonly prefix: string;
  readonly referenceSystem: number | string | null;
  readonly streamable: boolean;
  /** API の bounding_box_min / max。形が合わなければ null(metadata の箱へ退避)。 */
  readonly contentBox: Box3 | null;
  /** dataset:open が済んだ層。 */
  layers: ReadonlySet<Layer>;
  /** 版(詳細設計 §8.2.3)。求まらなければ null で、このセッションではキャッシュを使わない。 */
  version: string | null;
  firstChunkSize: Partial<Record<Layer, number>>;
  /** まだレンダラへ渡していない根の塊(1 回だけ返す)。 */
  pendingRoot: Map<Layer, Uint8Array>;
  /** probe の結果(ファイルの大きさ)。 */
  probes: Map<string, FileProbe>;
  /** datasets の行の reference_system_id(オフライン用の一覧の本文に載せる)。 */
  readonly referenceRaw: number | string | null;
  /** datasets の行の gridmap_filename(無ければ null)。 */
  readonly gridmap: string | null;
  /** 一覧の表示の理由(表示できないとき)。 */
  readonly reason: DatasetUnavailableReason | undefined;
  /** dataset:open が受けたままの本文(PIN の API の応答の記録に使う)。 */
  bodies: { transform: Uint8Array; metadata: Uint8Array; visibility: Uint8Array | null } | null;
  /** キャッシュ(PIN)から開いた。読みは PIN の記録だけを引く(詳細設計 §8.10)。 */
  fromCache: boolean;
}

interface SignedEntry {
  readonly url: URL;
  /** これ以前なら使い回す(詳細設計 §5.3)。 */
  readonly refreshAt: number;
}

/** 取り直しの時刻: 期限までの残りが 60 秒と受け取った時点の有効な長さの半分の、短いほうを切る時刻。有効な長さが 0 以下なら使い回さない。 */
export function signedRefreshAt(receivedAt: number, expiresAt: number): number {
  const lifetime = expiresAt - receivedAt;
  if (!(lifetime > 0)) return Number.NEGATIVE_INFINITY;
  return expiresAt - Math.min(SIGNED_URL_MARGIN_MS, lifetime / 2);
}

export interface SiteSessionDeps {
  readonly client: Pick<IvionClient, 'baseUrl' | 'authorizedFetch' | 'authorizedFetchUrl' | 'rawFetch'>;
  /** 持ち主はこのセッションの取り回し番号。 */
  readonly allowlist: { addSigned(owner: number, origin: string): void; clearSigned(owner: number): void };
  /** キーのインスタンス ID。 */
  readonly instanceId?: string;
  /** 点群のキャッシュ(無効なら null)。 */
  readonly cache?: SessionCache | null;
  readonly gate: ReadGate;
  /** dataset:open の門(実行 4 本)。 */
  readonly openGate: ReadGate;
  readonly resolveHost: ResolveHost;
  readonly siteId: number;
  readonly handle: number;
  readonly now?: () => number;
  readonly sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  /** キャッシュ(PIN)から開くとき(詳細設計 §8.10)。 */
  readonly offline?: OfflineStore | null;
  /** 試験の口だけが置く(詳細設計 §3.4)。 */
  readonly onSecret?: SecretSink;
  /** 解凍を 1 つ終えるたびに呼ぶ。 */
  readonly onDecompressed?: () => void;
}

export class SiteSession implements PinSource, SiteSource {
  readonly handle: number;
  readonly siteId: number;
  /** IVION のサイトは全部の機能を使える(詳細設計 §72.1)。 */
  readonly capabilities: SiteCapabilities = IVION_CAPABILITIES;
  readonly #deps: SiteSessionDeps;
  readonly #now: () => number;
  readonly #abort = new AbortController();
  readonly #requests = new Map<number, AbortController>();
  readonly #datasets = new Map<number, DatasetRecord>();
  /** 直前の listImages の本文(imagesBody)。 */
  #imagesBody: Uint8Array | null = null;
  readonly #signed = new Map<string, SignedEntry>();
  readonly #issuing = new Map<string, Promise<SignedEntry>>();
  readonly #cache: SessionCache | null;
  readonly #writes: CacheWriteQueue | null;
  /** HEAD を一度拒まれたら、このセッションでは試さない。 */
  #headRefused = false;
  /** アイコンの HEAD が拒まれた(probeIcon は GET で大きさを得る)。 */
  #iconHeadRefused = false;
  /** 参照 → 最後に失敗したアイコンの応答の状態と見出し(iconTrace)。 */
  readonly #iconFailures = new Map<string, Required<Pick<IconTrace, 'status' | 'headers'>>>();
  #offline: OfflineStore | null;
  /** アイコンの表(解決後の URL ↔ 番号)。番号は振り足すだけで、pois:list を読み直しても同じ URL は同じ番号(詳細設計 §9.2.4)。 */
  readonly #iconIds = new Map<string, number>();
  readonly #iconUrls = new Map<number, string>();
  /** 実行中のアイコンの取得(同じ番号は 1 本にまとめる)。 */
  readonly #iconLoads = new Map<number, Promise<PoiIcon>>();
  /** 直前の pois:list の取得したままの行(ID → 行。POIツールの更新の土台。詳細設計 §26.8)。 */
  #poiRows = new Map<number, Readonly<Record<string, unknown>>>();
  /** 地理基準の読み(セッションで 1 回。失敗したら次の呼び出しで読み直す)。 */
  #geoRef: Promise<SiteGeoRef | null> | null = null;

  constructor(deps: SiteSessionDeps) {
    this.#deps = deps;
    this.handle = deps.handle;
    this.siteId = deps.siteId;
    this.#now = deps.now ?? Date.now;
    this.#cache = deps.cache ?? null;
    this.#writes = this.#cache === null ? null : new CacheWriteQueue(this.#cache);
    this.#offline = deps.offline ?? null;
  }

  /** キャッシュから開いているか。 */
  get offline(): boolean {
    return this.#offline !== null;
  }

  async #offlineList(): Promise<DatasetView[]> {
    const rows = await (this.#offline as OfflineStore).datasets();
    this.#checkOpen();
    this.#datasets.clear();
    const views: DatasetView[] = [];
    for (const row of rows) {
      this.#datasets.set(row.id, {
        id: row.id,
        label: row.label,
        prefix: '',
        referenceSystem: null,
        streamable: row.streamable,
        contentBox: row.contentBox,
        layers: new Set(),
        version: null,
        firstChunkSize: {},
        pendingRoot: new Map(),
        probes: new Map(),
        referenceRaw: null,
        gridmap: null,
        reason: row.reason,
        bodies: null,
        fromCache: true,
      });
      views.push({ id: row.id, label: row.label, streamable: row.streamable, ...(row.reason === undefined ? {} : { reason: row.reason }) });
    }
    return views;
  }

  /** 全データセットをキャッシュの読みへ切り替える。戻りは控えの版と今の版が違う(開き直す)データセット(詳細設計 §8.10.2)。 */
  goOffline(store: OfflineStore): number[] {
    this.#offline = store;
    const reopen: number[] = [];
    for (const d of this.#datasets.values()) {
      if (d.layers.size === 0) {
        d.fromCache = true;
        continue;
      }
      const version = store.versionOf(d.id);
      if (version === null || version !== d.version) reopen.push(d.id);
      d.fromCache = true;
      d.version = version;
      d.pendingRoot.clear();
    }
    return reopen;
  }

  /** オンラインへ戻った: 一覧を読み直して接頭辞を得る。データセットは dataset:open で開き直すまでキャッシュの読みを続ける。 */
  async goOnline(): Promise<void> {
    this.#offline = null;
    await this.listDatasets(false, true);
  }

  async #openFromCache(dataset: DatasetRecord): Promise<DatasetOpened> {
    const store = this.#offline as OfflineStore;
    const body = await store.dataset(dataset.id);
    this.#checkOpen();
    let transform: unknown;
    try {
      transform = JSON.parse(new TextDecoder().decode(body.transform));
    } catch {
      throw new IvionError('invalid', { reason: 'transform' });
    }
    const matrix = parseSiteTransform(transform);
    const metadata = parseCloudMetadata(parseJsonBytes(body.metadata));
    const visibility = body.visibility === null ? null : parseVisibilityMetadata(parseJsonBytes(body.visibility));
    dataset.layers = new Set<Layer>(visibility === null ? ['cloud'] : ['cloud', 'visibility']);
    dataset.version = body.version;
    dataset.firstChunkSize = visibility === null ? { cloud: metadata.firstChunkSize } : { cloud: metadata.firstChunkSize, visibility: visibility.firstChunkSize };
    dataset.fromCache = true;
    return { metadata, contentBox: dataset.contentBox ?? metadata.boundingBox, visibility, matrix };
  }

  /** キャッシュ(PIN)だけを引く。無い・壊れていれば invalid(ノードの失敗)。 */
  async #fromCache(dataset: DatasetRecord, layer: Layer, file: CloudFileKind, offset: number, size: number): Promise<Uint8Array> {
    const store = this.#offline;
    if (store === null || dataset.version === null) throw new IvionError('invalid', { reason: 'response' });
    const bytes = await store.read(this.#key(dataset, layer, file, offset, size));
    if (bytes === null) throw new IvionError('invalid', { reason: 'response' });
    return bytes;
  }

  /** 閉じる: 進行中の取得を切り、署名付き URL と通信先の許可を捨てる。 */
  close(): void {
    this.#abort.abort();
    this.#requests.clear();
    this.#signed.clear();
    this.#issuing.clear();
    this.#iconIds.clear();
    this.#iconUrls.clear();
    this.#iconLoads.clear();
    this.#deps.allowlist.clearSigned(this.handle);
  }

  get #closed(): boolean {
    return this.#abort.signal.aborted;
  }

  #checkOpen(): void {
    if (this.#closed) throw new IvionError('aborted');
  }

  /** oldVersion は版の判定(真なら全データセットを表示できないとする)。 */
  async listDatasets(oldVersion = false, preserve = false): Promise<DatasetView[]> {
    if (this.#offline !== null && !preserve) return this.#offlineList();
    const response = await this.#deps.client.authorizedFetch(`/api/site/${this.#deps.siteId}/datasets`, { signal: this.#abort.signal });
    if (!response.ok) throw statusError(response.status);
    const body = await readJsonArray(response);
    this.#checkOpen();
    const next = new Map<number, DatasetRecord>();
    const views: DatasetView[] = [];
    for (const row of body) {
      if (!isRecord(row) || typeof row['id'] !== 'number' || !Number.isSafeInteger(row['id']) || typeof row['name'] !== 'string') continue;
      const title = row['title'];
      const prefix = row['storage_prefix'];
      const reference = row['reference_system_id'];
      const referenceSystem = (typeof reference === 'number' && Number.isFinite(reference)) || (typeof reference === 'string' && reference !== '') ? reference : null;
      const unavailable: DatasetUnavailableReason | undefined = oldVersion ? 'oldVersion' : row['point_cloud_type'] !== 'POTREE2' ? 'notPotree2' : referenceSystem === null ? 'noReferenceSystem' : undefined;
      const record: DatasetRecord = {
        id: row['id'],
        label: typeof title === 'string' && title !== '' ? title : row['name'],
        prefix: typeof prefix === 'string' && prefix !== '' ? prefix : `datasets_web/${row['name']}`,
        referenceSystem,
        streamable: unavailable === undefined,
        contentBox: parseContentBox(row['bounding_box_min'], row['bounding_box_max']),
        layers: new Set(),
        version: null,
        firstChunkSize: {},
        pendingRoot: new Map(),
        probes: new Map(),
        referenceRaw: referenceSystem,
        gridmap: typeof row['gridmap_filename'] === 'string' && row['gridmap_filename'] !== '' ? row['gridmap_filename'] : null,
        reason: unavailable,
        bodies: null,
        fromCache: false,
      };
      const previous = this.#datasets.get(record.id);
      if (preserve && previous !== undefined && previous.fromCache) {
        // オンラインへ戻った: 表示を続けたまま、dataset:open で開き直すまでキャッシュの読みを続ける。
        Object.assign(record, { layers: previous.layers, version: previous.version, firstChunkSize: previous.firstChunkSize, fromCache: true });
      }
      next.set(record.id, record);
      views.push({ id: record.id, label: record.label, streamable: record.streamable, ...(unavailable === undefined ? {} : { reason: unavailable }) });
    }
    this.#datasets.clear();
    for (const [id, r] of next) this.#datasets.set(id, r);
    return views;
  }

  /** 今の一覧の写し(通信せず、記録を作り直さない)。AI のラベル付けの口が開いたサイトのデータセットを引く(詳細設計 §15.6.1)。 */
  datasetViews(): DatasetView[] {
    return [...this.#datasets.values()].map((r) => ({ id: r.id, label: r.label, streamable: r.streamable, ...(r.reason === undefined ? {} : { reason: r.reason }) }));
  }

  /** site_model の階(詳細設計 §12.3.1)。404 は階の無いサイトとして空の列。サイトを閉じると取り消す。応答の本文と URL は返さない。 */
  async readSiteModel(): Promise<SiteModel> {
    this.#checkOpen();
    const signal = this.#abort.signal;
    if (this.#offline !== null) return this.#offlineSiteModel(this.#offline);
    try {
      const response = await this.#deps.client.authorizedFetch(`/api/site/${this.#deps.siteId}/site_model`, { signal });
      if (response.status === 404) {
        await response.body?.cancel().catch(() => undefined);
        return { floors: [] };
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw statusError(response.status);
      }
      const text = await readTextLimited(response, MAX_API_RESPONSE_BYTES, 'response');
      let value: unknown;
      try {
        value = JSON.parse(text);
      } catch {
        throw new IvionError('invalid', { reason: 'response' });
      }
      this.#checkOpen();
      const floors = parseSiteModel(value);
      if (floors === null) throw new IvionError('invalid', { reason: 'response' });
      return { floors };
    } catch (error) {
      throw classifyFetchError(error, signal);
    }
  }

  /** PIN の site_model の記録の階(詳細設計 §8.10.4)。控えに無ければ(PIN の時に 404)階の無いサイト。 */
  async #offlineSiteModel(store: OfflineStore): Promise<SiteModel> {
    const body = await store.api('site_model');
    this.#checkOpen();
    if (body === null) return { floors: [] };
    const floors = parseSiteModel(parseApiBytes(body));
    if (floors === null) throw new IvionError('invalid', { reason: 'response' });
    return { floors };
  }

  /** オフライン用の datasets の本文(表示に要る項目だけ。storage_prefix を除く。詳細設計 §8.10.3)。 */
  datasetsBody(): Uint8Array {
    const rows = [...this.#datasets.values()].map((d) => ({ id: d.id, label: d.label, streamable: d.streamable, ...(d.reason === undefined ? {} : { reason: d.reason }), contentBox: d.contentBox, reference_system_id: d.referenceRaw }));
    return new TextEncoder().encode(JSON.stringify(rows));
  }

  /** そのデータセットの点群の版(dataset:open で求めた値。知らない・求まっていなければ null。簡易物理の索引の照合。詳細設計 §65.5.1)。 */
  datasetVersionOf(datasetId: number): string | null {
    return this.#datasets.get(datasetId)?.version ?? null;
  }

  #dataset(id: number): DatasetRecord {
    const dataset = this.#datasets.get(id);
    if (dataset === undefined || !dataset.streamable) throw new IvionError('invalidArgument');
    return dataset;
  }

  /** 一覧にあるデータセット(表示できないものも。パノラマ写真の取得に使う)。 */
  #listed(id: number): DatasetRecord {
    const dataset = this.#datasets.get(id);
    if (dataset === undefined) throw new IvionError('invalidArgument');
    return dataset;
  }

  /** 詳細設計 §5.4 の順序。何度でもやり直せる(再試行)。 */
  async openDataset(datasetId: number): Promise<DatasetOpened> {
    this.#checkOpen();
    const dataset = this.#dataset(datasetId);
    const signal = this.#abort.signal;
    if (this.#offline !== null) return this.#deps.openGate.run(0, signal, () => this.#openFromCache(dataset));
    return this.#deps.openGate.run(0, signal, () => this.#open(dataset, signal));
  }

  async #open(dataset: DatasetRecord, signal: AbortSignal): Promise<DatasetOpened> {
    await this.#signedBase(dataset.prefix);
    const { matrix, bytes: transformBytes } = await this.#readTransform(dataset, signal);
    const cloudBytes = await this.#readFileBytes(dataset.prefix, 'cloud/metadata.json', signal);
    const metadata = parseCloudMetadata(parseJsonBytes(cloudBytes));
    let visibility: VisibilityMetadata | null = null;
    let visibilityBytes: Uint8Array | null = null;
    try {
      visibilityBytes = await this.#readFileBytes(dataset.prefix, 'cloud_attributes/visibility/metadata.json', signal);
    } catch (error) {
      // 404 なら全点を描く。それ以外の失敗はデータセットの失敗。
      if (!(error instanceof IvionError) || error.kind !== 'notFound') throw error;
    }
    if (visibilityBytes !== null) visibility = parseVisibilityMetadata(parseJsonBytes(visibilityBytes));
    // 根の塊はキャッシュの有無によらず先に読む(読めなければデータセットの失敗)。版はファイルの probe が読めたときだけ求める(詳細設計 §8.2.3)。
    const cloudRoot = await this.#readRange(dataset, layerFile('cloud', 'hierarchy'), 0, metadata.firstChunkSize, signal);
    const visibilityRoot = visibility === null ? null : await this.#readRange(dataset, layerFile('visibility', 'hierarchy'), 0, visibility.firstChunkSize, signal);
    const probes = new Map<string, FileProbe>();
    let version: string | null = null;
    try {
      const files = visibility === null ? [layerFile('cloud', 'hierarchy'), layerFile('cloud', 'octree')] : [layerFile('cloud', 'hierarchy'), layerFile('cloud', 'octree'), layerFile('visibility', 'hierarchy'), layerFile('visibility', 'octree')];
      for (const file of files) probes.set(file, await this.#probe(dataset, file, signal));
      version = await datasetVersion({
        cloudMetadata: cloudBytes,
        visibilityMetadata: visibilityBytes,
        cloudRoot,
        visibilityRoot,
        cloudHierarchy: probes.get(layerFile('cloud', 'hierarchy'))!,
        cloudOctree: probes.get(layerFile('cloud', 'octree'))!,
        visibilityHierarchy: probes.get(layerFile('visibility', 'hierarchy')) ?? null,
        visibilityOctree: probes.get(layerFile('visibility', 'octree')) ?? null,
      });
    } catch (error) {
      if (signal.aborted) throw new IvionError('aborted');
      // probe が読めなければ版は null(表示の失敗にしない)。
      probes.clear();
      version = null;
      void error;
    }
    this.#checkOpen();
    const cachedVersion = dataset.fromCache ? dataset.version : null;
    dataset.layers = new Set<Layer>(visibility === null ? ['cloud'] : ['cloud', 'visibility']);
    dataset.version = version;
    dataset.probes = probes;
    dataset.firstChunkSize = visibility === null ? { cloud: metadata.firstChunkSize } : { cloud: metadata.firstChunkSize, visibility: visibility.firstChunkSize };
    dataset.pendingRoot = new Map<Layer, Uint8Array>(visibilityRoot === null ? [['cloud', cloudRoot]] : [['cloud', cloudRoot], ['visibility', visibilityRoot]]);
    dataset.bodies = { transform: transformBytes, metadata: cloudBytes, visibility: visibilityBytes };
    const reopened = dataset.fromCache;
    dataset.fromCache = false;
    const cache = this.#usableCache(dataset);
    if (cache !== null && version !== null) {
      void cache.removeOtherVersions(this.#instanceId, this.#deps.siteId, dataset.id, version).catch(() => undefined);
      for (const [layer, bytes] of dataset.pendingRoot) this.#store(this.#key(dataset, layer, 'hierarchy', 0, bytes.byteLength), bytes);
    }
    return { metadata, contentBox: dataset.contentBox ?? metadata.boundingBox, visibility, matrix, ...(reopened ? { versionChanged: version === null || version !== cachedVersion } : {}) };
  }

  get #instanceId(): string {
    return this.#deps.instanceId ?? '';
  }

  /** キャッシュを使えるか: 有効で、このセッションで開けて版が求まったデータセット。 */
  #usableCache(dataset: DatasetRecord): SessionCache | null {
    const cache = this.#cache;
    return cache !== null && cache.enabled && dataset.version !== null && this.#deps.instanceId !== undefined ? cache : null;
  }

  #key(dataset: DatasetRecord, layer: Layer, file: CloudFileKind, offset: number, size: number): CacheKey {
    return cloudKey({ instanceId: this.#instanceId, siteId: this.#deps.siteId, datasetId: dataset.id, version: dataset.version ?? '', layer, file, offset, size });
  }

  /** 書き込みの列へ渡す(待たない)。 */
  #store(key: CacheKey, bytes: Uint8Array): void {
    if (this.#cache?.writable === true) this.#writes?.push(key, bytes);
  }

  /** ファイルの大きさと ETag。HEAD を拒まれたら Range 0-0 の GET の全長で代え、本文を読まずに切る。 */
  async #probe(dataset: Pick<DatasetRecord, 'prefix'>, file: string, signal: AbortSignal, storage = false): Promise<FileProbe> {
    return withRetry(
      async () => {
        if (!this.#headRefused) {
          const base = await this.#signedBase(dataset.prefix);
          const head = await this.#deps.client.rawFetch(this.#fileUrl(base.url, dataset.prefix, file, storage), { method: 'HEAD', signal }, DATA_TIMEOUT_MS);
          await head.body?.cancel().catch(() => undefined);
          const length = Number(head.headers.get('content-length') ?? Number.NaN);
          if (head.ok && Number.isSafeInteger(length) && length >= 0) return { size: length, etag: responseEtag(head) };
          if (!head.ok && !HEAD_REFUSED.includes(head.status)) throw statusError(head.status);
          this.#headRefused = true;
        }
        const attempt = new AbortController();
        const response = await this.#fetchData(dataset.prefix, file, { signal: AbortSignal.any([signal, attempt.signal]), headers: { Range: 'bytes=0-0' } }, storage);
        const total = response.status === 206 ? contentRangeTotal(response.headers.get('content-range')) : null;
        const etag = responseEtag(response);
        // 本文は読まずに要求ごと切る。
        attempt.abort();
        await response.body?.cancel().catch(() => undefined);
        if (response.status !== 206) throw response.ok ? new IvionError('invalid', { reason: 'range' }) : statusError(response.status);
        if (total === null) throw new IvionError('invalid', { reason: 'range' });
        return { size: total, etag };
      },
      signal,
      this.#deps.sleep,
    );
  }

  async #readTransform(dataset: DatasetRecord, signal: AbortSignal): Promise<{ matrix: AffineMatrix12; bytes: Uint8Array }> {
    const path = `/api/site/${this.#deps.siteId}/affine_ref_sys/${encodeURIComponent(String(dataset.referenceSystem))}?include_site_transform=true`;
    const response = await this.#deps.client.authorizedFetch(path, { signal });
    if (!response.ok) throw statusError(response.status);
    const bytes = await readBytesLimited(response, MAX_API_RESPONSE_BYTES, 'response');
    let json: unknown;
    try {
      json = JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      throw new IvionError('invalid', { reason: 'response' });
    }
    return { matrix: parseSiteTransform(json), bytes };
  }

  /** 署名付き URL のベース(詳細設計 §5.3)。 */
  #signedBase(prefix: string): Promise<SignedEntry> {
    const cached = this.#signed.get(prefix);
    if (cached !== undefined && this.#now() <= cached.refreshAt) return Promise.resolve(cached);
    const running = this.#issuing.get(prefix);
    if (running !== undefined) return running;
    const issuing = this.#issue(prefix).finally(() => {
      if (this.#issuing.get(prefix) === issuing) this.#issuing.delete(prefix);
    });
    this.#issuing.set(prefix, issuing);
    return issuing;
  }

  async #issue(prefix: string): Promise<SignedEntry> {
    const response = await this.#deps.client.authorizedFetch(`/api/site/${this.#deps.siteId}/storage/download/prefix/signed/url`, jsonPost({ prefix_in_site: prefix }, this.#abort.signal));
    if (!response.ok) throw statusError(response.status);
    const body = await readJson<{ url?: unknown; expires_at_millis?: unknown }>(response);
    if (typeof body.url !== 'string' || body.url === '' || typeof body.expires_at_millis !== 'number') throw new IvionError('invalid', { reason: 'signedUrl' });
    this.#deps.onSecret?.('signedUrl', body.url);
    const url = await checkSignedUrl(body.url, this.#deps.client.baseUrl, this.#deps.resolveHost);
    this.#checkOpen();
    const entry = { url, refreshAt: signedRefreshAt(this.#now(), body.expires_at_millis) };
    this.#signed.set(prefix, entry);
    this.#deps.allowlist.addSigned(this.handle, url.origin);
    return entry;
  }

  /** ファイルの URL(pathname の末尾へ {site}/{prefix}/{file} を足してクエリを保つ)。storage は storage_file_path をそのまま足す。 */
  #fileUrl(base: URL, prefix: string, file: string, storage = false): string {
    const url = new URL(base);
    const parts = storage ? [file] : [String(this.#deps.siteId), prefix, file];
    const suffix = parts.map((p) => p.replace(/^\/+|\/+$/g, '')).filter((p) => p !== '').join('/');
    url.pathname = `${url.pathname.replace(/\/$/, '')}/${suffix}`;
    return url.toString();
  }

  /** 署名付き URL の先への 1 回の要求。403 はベースを取り直して 1 回だけやり直す(再試行の回数に数えない)。 */
  async #fetchData(prefix: string, file: string, init: RequestInit, storage = false): Promise<Response> {
    const first = await this.#signedBase(prefix);
    const response = await this.#deps.client.rawFetch(this.#fileUrl(first.url, prefix, file, storage), init, DATA_TIMEOUT_MS);
    if (response.status !== 403) return response;
    await response.body?.cancel().catch(() => undefined);
    this.#signed.delete(prefix);
    const second = await this.#signedBase(prefix);
    return this.#deps.client.rawFetch(this.#fileUrl(second.url, prefix, file, storage), init, DATA_TIMEOUT_MS);
  }

  /** ファイルを受けたままのバイト列で読む(版に使う)。 */
  async #readFileBytes(prefix: string, file: string, signal: AbortSignal): Promise<Uint8Array> {
    return withRetry(
      async () => {
        const response = await this.#fetchData(prefix, file, { signal });
        if (!response.ok) {
          await response.body?.cancel().catch(() => undefined);
          throw statusError(response.status);
        }
        return readBytesLimited(response, MAX_METADATA_BYTES, 'metadata');
      },
      signal,
      this.#deps.sleep,
    );
  }

  /** 要求の取り消しの子を作る。 */
  #begin(requestId: number): { readonly signal: AbortSignal; readonly end: () => void } {
    this.#checkOpen();
    if (this.#requests.has(requestId)) throw new IvionError('invalidArgument');
    const controller = new AbortController();
    this.#requests.set(requestId, controller);
    return {
      signal: AbortSignal.any([this.#abort.signal, controller.signal]),
      end: () => {
        if (this.#requests.get(requestId) === controller) this.#requests.delete(requestId);
      },
    };
  }

  /** POI・種別・グループを並べて読む(詳細設計 §9.3)。POI の失敗は他を待たずに投げ、種別・グループの失敗は種別を添えて空で返す。 */
  async listPois(): Promise<PoiList> {
    this.#checkOpen();
    if (this.#offline !== null) return this.#offlinePois(this.#offline);
    const parent = this.#abort.signal;
    // POI が失敗したら残りの 2 本を切る。
    const rest = new AbortController();
    const signal = AbortSignal.any([parent, rest.signal]);
    const list = async (name: string, s: AbortSignal): Promise<unknown[]> => {
      try {
        const response = await this.#deps.client.authorizedFetch(`/api/site/${this.#deps.siteId}/${name}`, { signal: s });
        if (!response.ok) {
          await response.body?.cancel().catch(() => undefined);
          throw statusError(response.status);
        }
        return await readJsonArray(response);
      } catch (error) {
        throw classifyFetchError(error, s);
      }
    };
    const settle = (work: Promise<unknown[]>): Promise<{ rows: unknown[]; error: ResultError | null }> =>
      work.then(
        (rows) => ({ rows, error: null }),
        (error: unknown) => ({ rows: [], error: classifyFetchError(error, parent).toResultError() }),
      );
    const types = settle(list('poi_types', signal));
    const groups = settle(list('poi_type_groups', signal));
    let rows: unknown[];
    try {
      rows = await list('pois', parent);
    } catch (error) {
      rest.abort();
      throw error;
    }
    const [t, g] = await Promise.all([types, groups]);
    this.#checkOpen();
    return this.#poiList(rows, t, g);
  }

  #poiList(rows: readonly unknown[], t: { rows: unknown[]; error: ResultError | null }, g: { rows: unknown[]; error: ResultError | null }): PoiList {
    const base = this.#deps.client.baseUrl;
    const kept = new Map<number, Readonly<Record<string, unknown>>>();
    for (const row of rows) {
      if (typeof row === 'object' && row !== null && !Array.isArray(row)) {
        const id = (row as Record<string, unknown>)['id'];
        if (typeof id === 'number' && Number.isSafeInteger(id) && !kept.has(id)) kept.set(id, row as Record<string, unknown>);
      }
    }
    this.#poiRows = kept;
    return {
      pois: parsePois(rows, base).map(({ iconUrl, ...p }) => ({ ...p, iconId: this.#iconIdOf(iconUrl) })),
      types: parsePoiTypes(t.rows, base).map(({ iconUrl, ...p }) => ({ ...p, iconId: this.#iconIdOf(iconUrl) })),
      groups: parsePoiGroups(g.rows),
      typesError: t.error,
      groupsError: g.error,
    };
  }

  // ---- POIツールの書き込み(詳細設計 §26.8)。本物の IVION では確かめていない形(mkr2poi・mmview2 と同じ)。 ----

  /** 認証付きの JSON の要求。応答が配列ならそれを、本文が無い・配列でなければ null を返す。 */
  async #writeJson(method: 'POST' | 'PUT', body: unknown): Promise<unknown[] | null> {
    const signal = this.#abort.signal;
    let response: Response;
    try {
      response = await this.#deps.client.authorizedFetch(`/api/site/${this.#deps.siteId}/pois`, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal });
    } catch (error) {
      throw classifyFetchError(error, signal);
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw statusError(response.status);
    }
    try {
      const value: unknown = JSON.parse(await readTextLimited(response, MAX_API_RESPONSE_BYTES, 'response'));
      return Array.isArray(value) ? value : null;
    } catch {
      return null;
    }
  }

  #checkWritable(): void {
    this.#checkOpen();
    if (this.#offline !== null) throw new IvionError('offline');
  }

  async #sendBatches(method: 'POST' | 'PUT', rows: readonly Record<string, unknown>[]): Promise<PoiWriteResult> {
    let count: number | null = 0;
    for (let i = 0; i < rows.length; i += POI_LIMITS.batch) {
      const saved = await this.#writeJson(method, rows.slice(i, i + POI_LIMITS.batch));
      this.#checkOpen();
      count = saved === null || count === null ? null : count + saved.length;
    }
    return { count };
  }

  /** POI を作る(50 件ずつ POST)。 */
  createPois(creates: readonly PoiCreate[]): Promise<PoiWriteResult> {
    this.#checkWritable();
    return this.#sendBatches('POST', creates.map(newPoiRow));
  }

  /** 控えの行に変更を重ねて 50 件ずつ PUT する。控えに無い ID があれば何も送らない。 */
  updatePois(updates: readonly PoiUpdate[]): Promise<PoiWriteResult> {
    this.#checkWritable();
    const rows: Record<string, unknown>[] = [];
    for (const u of updates) {
      const row = this.#poiRows.get(u.id);
      if (row === undefined) return Promise.reject(new IvionError('invalidArgument'));
      rows.push(mergePoiRow(row, u));
    }
    return this.#sendBatches('PUT', rows);
  }

  /** 4 本まで同時に DELETE する。2xx と 404 は消せたとする。 */
  async deletePois(ids: readonly number[]): Promise<PoiDeleteResult> {
    this.#checkWritable();
    const signal = this.#abort.signal;
    const deleted: number[] = [];
    const failed: { id: number; error: string }[] = [];
    const queue = [...ids];
    const worker = async (): Promise<void> => {
      for (;;) {
        const id = queue.shift();
        if (id === undefined) return;
        try {
          const response = await this.#deps.client.authorizedFetch(`/api/site/${this.#deps.siteId}/pois/${id}`, { method: 'DELETE', signal });
          await response.body?.cancel().catch(() => undefined);
          if (response.ok || response.status === 404) deleted.push(id);
          else failed.push({ id, error: statusError(response.status).kind });
        } catch (error) {
          failed.push({ id, error: classifyFetchError(error, signal).kind });
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(POI_LIMITS.deleteConcurrency, ids.length) }, worker));
    this.#checkOpen();
    const order = new Map(ids.map((id, i) => [id, i]));
    deleted.sort((a, b) => order.get(a)! - order.get(b)!);
    failed.sort((a, b) => order.get(a.id)! - order.get(b.id)!);
    return { deleted, failed };
  }

  /** サイトの利用者グループの木と、公開できるか(GET groups と GET user)。 */
  async listPoiGroups(): Promise<PoiGroupTree> {
    this.#checkWritable();
    const signal = this.#abort.signal;
    const get = async (path: string): Promise<unknown> => {
      try {
        const response = await this.#deps.client.authorizedFetch(path, { signal });
        if (!response.ok) {
          await response.body?.cancel().catch(() => undefined);
          throw statusError(response.status);
        }
        return JSON.parse(await readTextLimited(response, MAX_API_RESPONSE_BYTES, 'response')) as unknown;
      } catch (error) {
        if (error instanceof SyntaxError) throw new IvionError('invalid', { reason: 'response' });
        throw classifyFetchError(error, signal);
      }
    };
    const [groups, user] = await Promise.all([get(`/api/site/${this.#deps.siteId}/groups`), get('/api/user')]);
    this.#checkOpen();
    return { groups: parseGroupTree(groups, this.#deps.siteId), canMakePublic: canMakePublic(user, this.#deps.siteId) };
  }

  /** PIN の POI の記録(詳細設計 §8.10.4)。POI を含めない PIN は空の成功。pois が読めなければ投げ、種別・グループは種別を添えて空にする。 */
  async #offlinePois(store: OfflineStore): Promise<PoiList> {
    const read = async (kind: 'pois' | 'poi_types' | 'poi_type_groups'): Promise<unknown[] | null> => {
      const body = await store.api(kind);
      if (body === null) return null;
      const value = parseApiBytes(body);
      if (!Array.isArray(value)) throw new IvionError('invalid', { reason: 'response' });
      return value;
    };
    const settle = (work: Promise<unknown[] | null>): Promise<{ rows: unknown[]; error: ResultError | null }> =>
      work.then(
        (rows) => ({ rows: rows ?? [], error: null }),
        (error: unknown) => ({ rows: [], error: classifyFetchError(error).toResultError() }),
      );
    const rows = await read('pois');
    this.#checkOpen();
    if (rows === null) return { pois: [], types: [], groups: [], typesError: null, groupsError: null };
    const t = await settle(read('poi_types'));
    const g = await settle(read('poi_type_groups'));
    this.#checkOpen();
    return this.#poiList(rows, t, g);
  }

  #iconIdOf(url: string | null): number | null {
    if (url === null) return null;
    let id = this.#iconIds.get(url);
    if (id === undefined) {
      id = this.#iconIds.size + 1;
      this.#iconIds.set(url, id);
      this.#iconUrls.set(id, url);
    }
    return id;
  }

  /** pois:list で振った番号のアイコンを取る(詳細設計 §9.3.1。PIN の readIcon とは別)。表に無い番号は invalidArgument。再試行しない。 */
  readPoiIcon(iconId: number): Promise<PoiIcon> {
    this.#checkOpen();
    const url = this.#iconUrls.get(iconId);
    if (url === undefined) return Promise.reject(new IvionError('invalidArgument'));
    const running = this.#iconLoads.get(iconId);
    if (running !== undefined) return running;
    const load = (this.#offline !== null ? this.#offlineIcon(this.#offline, url) : this.#fetchIcon(url)).finally(() => {
      if (this.#iconLoads.get(iconId) === load) this.#iconLoads.delete(iconId);
    });
    this.#iconLoads.set(iconId, load);
    return load;
  }

  /** PIN のアイコンの記録(詳細設計 §8.10.4)。解決後の URL が同じ控えの参照を引く。PIN に無い・読めなければ notFound。 */
  async #offlineIcon(store: OfflineStore, url: string): Promise<PoiIcon> {
    const base = this.#deps.client.baseUrl;
    const ref = store.iconRefs().find((r) => resolveIconUrl(r, base) === url);
    const bytes = ref === undefined ? null : await store.icon(ref);
    this.#checkOpen();
    if (bytes === null) throw new IvionError('notFound');
    const mime = bytes.byteLength > MAX_POI_ICON_BYTES ? null : sniffImage(bytes);
    if (mime === null) throw new IvionError('invalid', { reason: 'icon' });
    return { mime, bytes };
  }

  async #fetchIcon(url: string): Promise<PoiIcon> {
    const signal = this.#abort.signal;
    try {
      // IVION のフロントエンドの CDN(既定のアイコン)は認証なしで取る(詳細設計 §49.9)。他はインスタンスと同じオリジンの認証付き。
      const cdn = isIvionCdnUrl(new URL(url));
      const response = cdn ? await this.#deps.client.rawFetch(url, { signal }) : await this.#deps.client.authorizedFetchUrl(url, { signal });
      // リダイレクトは追うが、最後の URL が要求と同じ側(インスタンスのオリジン・CDN)でなければ本文を読まない。
      const finalUrl = new URL(response.url === '' ? url : response.url);
      if (cdn ? !isIvionCdnUrl(finalUrl) : finalUrl.origin !== new URL(this.#deps.client.baseUrl).origin) {
        await response.body?.cancel().catch(() => undefined);
        throw new IvionError('invalid', { reason: 'icon' });
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw statusError(response.status);
      }
      const bytes = await readBytesLimited(response, MAX_POI_ICON_BYTES, 'icon');
      const mime = sniffImage(bytes);
      if (mime === null) throw new IvionError('invalid', { reason: 'icon' });
      this.#checkOpen();
      return { mime, bytes };
    } catch (error) {
      throw classifyFetchError(error, signal);
    }
  }

  cancel(requestIds: readonly number[]): void {
    for (const id of requestIds) this.#requests.get(id)?.abort();
  }

  /** 読める層か(dataset:open が済んだデータセットの、在る層だけ)。 */
  #readable(request: Pick<CloudReadRequest, 'datasetId' | 'layer'>): DatasetRecord {
    const dataset = this.#dataset(request.datasetId);
    if (!dataset.layers.has(request.layer)) throw new IvionError('invalidArgument');
    return dataset;
  }

  /** 根の塊を持っていれば 1 回だけ返す。 */
  #takeRoot(dataset: DatasetRecord, layer: Layer, offset: number, size: number): Uint8Array | null {
    const root = dataset.pendingRoot.get(layer);
    if (root === undefined || offset !== 0 || size !== root.byteLength) return null;
    dataset.pendingRoot.delete(layer);
    return root;
  }

  async #readRange(dataset: DatasetRecord, file: string, offset: number, size: number, signal: AbortSignal): Promise<Uint8Array> {
    return withRetry(
      async () => {
        // 検証に落ちた応答は本文を読まずに要求ごと切る(詳細設計 §5.5)。切るのはこの 1 回の要求だけ。
        const attempt = new AbortController();
        const response = await this.#fetchData(dataset.prefix, file, { signal: AbortSignal.any([signal, attempt.signal]), headers: { Range: `bytes=${offset}-${offset + size - 1}` } });
        try {
          return await readRangeResponse(response, offset, size);
        } catch (error) {
          attempt.abort();
          throw error;
        }
      },
      signal,
      this.#deps.sleep,
    );
  }

  /** 塊を読む(根の塊・記録・取得の順。詳細設計 §8.6.1)。門の予約は呼び手が持つ。 */
  async #chunk(dataset: DatasetRecord, layer: Layer, offset: number, size: number, signal: AbortSignal): Promise<Uint8Array> {
    if (dataset.fromCache) return this.#fromCache(dataset, layer, 'hierarchy', offset, size);
    const root = this.#takeRoot(dataset, layer, offset, size);
    if (root !== null) return root;
    const cache = this.#usableCache(dataset);
    const key = cache === null ? null : this.#key(dataset, layer, 'hierarchy', offset, size);
    if (cache !== null && key !== null) {
      const hit = await cache.get(key);
      if (signal.aborted) throw new IvionError('aborted');
      if (hit !== null) return hit;
    }
    const bytes = await this.#readRange(dataset, layerFile(layer, 'hierarchy'), offset, size, signal);
    if (signal.aborted) throw new IvionError('aborted');
    if (cache !== null && key !== null) {
      cache.noteFetch();
      this.#store(key, bytes);
    }
    return bytes;
  }

  /** 階層の塊を読む。 */
  async readHierarchy(request: CloudReadRequest): Promise<Uint8Array> {
    this.#checkOpen();
    const dataset = this.#readable(request);
    const { signal, end } = this.#begin(request.requestId);
    try {
      return await this.#deps.gate.run(request.size, signal, () => this.#chunk(dataset, request.layer, request.offset, request.size, signal));
    } catch (error) {
      throw classifyFetchError(error, signal);
    } finally {
      end();
    }
  }

  /** ノードを読んで解凍する。世代は fetch の後と解凍の後で照合する(詳細設計 §5.7)。 */
  async readNode(request: CloudReadNodeRequest): Promise<Uint8Array> {
    this.#checkOpen();
    const dataset = this.#readable(request);
    const { signal, end } = this.#begin(request.requestId);
    try {
      return await this.#deps.gate.run(request.size + request.expectedBytes, signal, async () => {
        if (dataset.fromCache) {
          const stored = await this.#fromCache(dataset, request.layer, 'octree', request.offset, request.size);
          if (signal.aborted) throw new IvionError('aborted');
          const out = await decompressNode(stored, request.expectedBytes);
          this.#deps.onDecompressed?.();
          if (signal.aborted) throw new IvionError('aborted');
          return out;
        }
        const cache = this.#usableCache(dataset);
        const key = cache === null ? null : this.#key(dataset, request.layer, 'octree', request.offset, request.size);
        if (cache !== null && key !== null) {
          const hit = await cache.get(key);
          if (signal.aborted) throw new IvionError('aborted');
          if (hit !== null) {
            try {
              const out = await decompressNode(hit, request.expectedBytes);
              this.#deps.onDecompressed?.();
              if (signal.aborted) throw new IvionError('aborted');
              return out;
            } catch (error) {
              if (signal.aborted) throw new IvionError('aborted');
              // 解凍に失敗した記録は消して取得する。
              void error;
              await cache.discardCorrupt(key.text);
            }
          }
        }
        const compressed = await this.#readRange(dataset, layerFile(request.layer, 'octree'), request.offset, request.size, signal);
        if (signal.aborted) throw new IvionError('aborted');
        if (cache !== null && key !== null) cache.noteFetch();
        const out = await decompressNode(compressed, request.expectedBytes);
        this.#deps.onDecompressed?.();
        if (signal.aborted) throw new IvionError('aborted');
        if (key !== null) this.#store(key, compressed);
        return out;
      });
    } catch (error) {
      throw classifyFetchError(error, signal);
    } finally {
      end();
    }
  }

  // ---- PinSource(詳細設計 §8.6.2)----

  /** 表示できるデータセットを開き、版と各層のファイルの大きさを返す。 */
  async openForPin(datasetId: number): Promise<PinDatasetInfo> {
    await this.openDataset(datasetId);
    const dataset = this.#dataset(datasetId);
    const layers: Partial<Record<Layer, PinLayerInfo>> = {};
    for (const layer of dataset.layers) {
      const hierarchy = dataset.probes.get(layerFile(layer, 'hierarchy'));
      const octree = dataset.probes.get(layerFile(layer, 'octree'));
      const first = dataset.firstChunkSize[layer];
      if (hierarchy !== undefined && octree !== undefined && first !== undefined) layers[layer] = { firstChunkSize: first, hierarchySize: hierarchy.size, octreeSize: octree.size };
    }
    if (dataset.bodies === null) throw new IvionError('invalid', { reason: 'metadata' });
    return { version: dataset.version, layers, bodies: dataset.bodies, gridmap: this.#gridmapPath(dataset) };
  }

  /** そのデータセットの gridmap_filename を接頭辞の下のパスへ直したもの(知らないデータセット・無い・形が違えば null。詳細設計 §21.3.2)。 */
  gridmapPath(datasetId: number): string | null {
    const dataset = this.#datasets.get(datasetId);
    return dataset === undefined ? null : this.#gridmapPath(dataset);
  }

  /** gridmap_filename を接頭辞の下のパスへ直す(<site>/<prefix>/ で始まればそれを除く)。 */
  #gridmapPath(dataset: DatasetRecord): string | null {
    const raw = dataset.gridmap;
    if (raw === null) return null;
    const head = `${this.#deps.siteId}/${dataset.prefix.replace(/^\/+|\/+$/g, '')}/`;
    const path = raw.startsWith(head) ? raw.slice(head.length) : raw;
    return isSafePath(path) ? path : null;
  }

  /**
   * サイトの地理基準(詳細設計 §13.22.2)。オフラインは PIN の記録、接続中は affine_ref_sys の一覧と根の投影の proj4 の定義を読んで組む。
   * 一覧か定義が 403・404、行から連なりが組めない(SITE の行が無い・根に投影が無い)ときは null。通信の失敗は投げる。結果はセッションの間持つ。
   */
  readGeoRef(): Promise<SiteGeoRef | null> {
    this.#checkOpen();
    if (this.#offline !== null) {
      const store = this.#offline;
      return (async () => {
        const body = (await store.geoRef?.()) ?? null;
        this.#checkOpen();
        return body === null ? null : parseGeoRefBytes(body);
      })();
    }
    const work = (this.#geoRef ??= this.#fetchGeoRef());
    work.catch(() => {
      if (this.#geoRef === work) this.#geoRef = null;
    });
    return work;
  }

  async #getJson(path: string): Promise<unknown> {
    const signal = this.#abort.signal;
    try {
      const response = await this.#deps.client.authorizedFetch(path, { signal });
      if (response.status === 403 || response.status === 404) {
        await response.body?.cancel().catch(() => undefined);
        return undefined;
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw statusError(response.status);
      }
      const text = await readTextLimited(response, MAX_API_RESPONSE_BYTES, 'response');
      this.#checkOpen();
      try {
        return JSON.parse(text) as unknown;
      } catch {
        return undefined;
      }
    } catch (error) {
      throw classifyFetchError(error, signal);
    }
  }

  async #fetchGeoRef(): Promise<SiteGeoRef | null> {
    const rows = parseAffineRefRows(await this.#getJson(`/api/site/${this.#deps.siteId}/affine_ref_sys`));
    const plan = rows === null ? null : geoChainOf(rows);
    if (plan === null) return null;
    if (plan.root.kind === 'wkt') return { version: GEO_REF_VERSION, chain: plan.chain, crs: { code: null, definition: plan.root.wkt, nadgrid: null } };
    if (plan.root.code === WGS84_CODE) return { version: GEO_REF_VERSION, chain: plan.chain, crs: { code: WGS84_CODE, definition: '+proj=longlat +datum=WGS84 +no_defs', nadgrid: null } };
    const def = parseProj4Response(await this.#getJson(`/api/transform/proj4?srid=${plan.root.srid}`));
    if (def === null) return null;
    return { version: GEO_REF_VERSION, chain: plan.chain, crs: { code: plan.root.code, definition: def.proj4text, nadgrid: def.nadgrid } };
  }

  /** サイトの下の API の本文(64 MiB まで)。 */
  async readApi(kind: ApiKind): Promise<Uint8Array> {
    this.#checkOpen();
    const response = await this.#deps.client.authorizedFetch(`/api/site/${this.#deps.siteId}/${kind}`, { signal: this.#abort.signal });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw statusError(response.status);
    }
    return readBytesLimited(response, MAX_API_RESPONSE_BYTES, 'response');
  }

  /**
   * アイコンの行き先への要求。インスタンスの下は認証付き、CDN は認証なし(rawFetch。X-Authorization は通信専用セッションも外す)で、
   * CDN のリダイレクトの最後の URL が CDN の外なら本文を読まずに invalid(icon)(詳細設計 §49.9)。
   */
  async #iconFetch(target: Extract<IconTarget, { kind: 'instance' | 'cdn' }>, init: RequestInit): Promise<Response> {
    if (target.kind === 'instance') return this.#deps.client.authorizedFetch(`/${target.path}`, { ...init, signal: this.#abort.signal });
    const response = await this.#deps.client.rawFetch(target.url, { ...init, signal: this.#abort.signal });
    const finalUrl = response.url === '' ? target.url : response.url;
    if (!isIvionCdnUrl(new URL(finalUrl))) {
      await response.body?.cancel().catch(() => undefined);
      throw new IvionError('invalid', { reason: 'icon' });
    }
    return response;
  }

  /** インスタンスの URL(PinSource.instanceUrl)。 */
  get instanceUrl(): string {
    return this.#deps.client.baseUrl;
  }

  /** そのアイコンの解いた URL(data:・読めない形は null)と、最後に失敗した応答(詳細設計 §49.10)。 */
  iconTrace(ref: string): IconTrace {
    const base = this.#deps.client.baseUrl.replace(/\/+$/, '');
    const target = iconTarget(ref, base);
    let url: string | null = null;
    if (target.kind === 'instance') url = `${base}/${target.path}`;
    else if (target.kind === 'cdn') url = target.url;
    else if (target.kind === 'outside') {
      try {
        url = new URL(ref, `${base}/`).toString();
      } catch {
        url = null;
      }
    }
    return { url, ...this.#iconFailures.get(ref) };
  }

  /** 失敗した応答の状態と見出しを控える。 */
  #noteIconFailure(ref: string, response: Response): void {
    const h = response.headers;
    this.#iconFailures.set(ref, { status: response.status, headers: { contentType: h.get('content-type'), contentLength: h.get('content-length'), location: h.get('location') } });
  }

  /**
   * アイコンの大きさと ETag。`HEAD` が 403・405・501 か長さを返さなければ、`GET` の `Content-Length`(無ければ本文の長さ)と `ETag` を使う
   * (kke のアップロードしたアイコン `poi/image/…` は `HEAD` に 403、`GET` に 200 を返す。2026-11-06)。一度落ちたらそのセッションでは `HEAD` を試さない。
   * 取りに行かない参照(data:・インスタンスの外・形の読めない参照。iconTarget)は要求を出さずにその理由を返す(詳細設計 §49.9)。
   */
  async probeIcon(ref: string): Promise<FileProbe | IconRefSkip> {
    this.#checkOpen();
    const target = iconTarget(ref, this.#deps.client.baseUrl);
    if (target.kind !== 'instance' && target.kind !== 'cdn') return target.kind;
    if (!this.#iconHeadRefused) {
      const head = await this.#iconFetch(target, { method: 'HEAD' });
      await head.body?.cancel().catch(() => undefined);
      const length = Number(head.headers.get('content-length') ?? Number.NaN);
      if (head.ok && Number.isSafeInteger(length) && length >= 0) return { size: length, etag: responseEtag(head) };
      if (!head.ok && !HEAD_REFUSED.includes(head.status)) {
        this.#noteIconFailure(ref, head);
        throw statusError(head.status);
      }
      this.#iconHeadRefused = true;
    }
    const response = await this.#iconFetch(target, {});
    if (!response.ok) {
      this.#noteIconFailure(ref, response);
      await response.body?.cancel().catch(() => undefined);
      throw statusError(response.status);
    }
    const etag = responseEtag(response);
    const length = Number(response.headers.get('content-length') ?? Number.NaN);
    if (Number.isSafeInteger(length) && length >= 0 && response.headers.get('content-encoding') === null) {
      await response.body?.cancel().catch(() => undefined);
      return { size: length, etag };
    }
    const bytes = await readBytesLimited(response, MAX_API_RESPONSE_BYTES, 'length');
    return { size: bytes.byteLength, etag };
  }

  async readIcon(ref: string, maxBytes: number): Promise<Uint8Array> {
    this.#checkOpen();
    const target = iconTarget(ref, this.#deps.client.baseUrl);
    if (target.kind !== 'instance' && target.kind !== 'cdn') throw new IvionError('invalidArgument');
    const response = await this.#iconFetch(target, {});
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw statusError(response.status);
    }
    return readBytesLimited(response, maxBytes, 'length');
  }

  /** 塊の読み(readHierarchy と同じ範囲の取得。記録があればそれを使う)。 */
  async readChunk(datasetId: number, layer: Layer, offset: number, size: number, signal: AbortSignal): Promise<Uint8Array> {
    this.#checkOpen();
    const dataset = this.#readable({ datasetId, layer });
    const joined = AbortSignal.any([this.#abort.signal, signal]);
    try {
      return await this.#deps.gate.run(size, joined, () => this.#chunk(dataset, layer, offset, size, joined));
    } catch (error) {
      throw classifyFetchError(error, joined);
    }
  }

  #ref(ref: DataRef): { readonly file: string; readonly storage: boolean } {
    if ('sitePath' in ref) return { file: ref.sitePath, storage: true };
    if ('storagePath' in ref) return { file: ref.storagePath, storage: true };
    if ('prefixPath' in ref) return { file: ref.prefixPath, storage: false };
    return { file: layerFile(ref.layer, ref.file), storage: false };
  }

  /**
   * 署名の接頭辞を持つもの: サイトの下のファイル({ sitePath }。カラーの地図の .nvr)はデータセットを引かず、storage_file_path の 2〜3 番目の区間を
   * 接頭辞にする(詳細設計 §21.3.5。形の違うパスは invalidArgument)。他は一覧のデータセット。
   */
  #holder(datasetId: number, ref: DataRef): Pick<DatasetRecord, 'prefix'> {
    if (!('sitePath' in ref)) return this.#listed(datasetId);
    const prefix = tiledMapPrefix(ref.sitePath, this.#deps.siteId);
    if (prefix === null) throw new IvionError('invalidArgument');
    return { prefix };
  }

  /** ファイルの大きさと ETag。 */
  async probe(datasetId: number, ref: DataRef): Promise<FileProbe> {
    this.#checkOpen();
    const dataset = this.#holder(datasetId, ref);
    const { file, storage } = this.#ref(ref);
    return this.#probe(dataset, file, this.#abort.signal, storage);
  }

  /** 範囲を受け手へ流しながら長さと SHA-256 を求める。206 と範囲の一致だけを受ける(§5.5 の契約)。 */
  async fetchTo(datasetId: number, ref: DataRef, offset: number, size: number, sink: ByteSink, signal: AbortSignal): Promise<FetchedRange> {
    this.#checkOpen();
    const dataset = this.#holder(datasetId, ref);
    const { file, storage } = this.#ref(ref);
    const joined = AbortSignal.any([this.#abort.signal, signal]);
    try {
      return await this.#deps.gate.run(Math.min(size, PIN_FETCH_RESERVE_BYTES), joined, () =>
        withRetry(
          async () => {
            await sink.reset();
            const attempt = new AbortController();
            const response = await this.#fetchData(dataset.prefix, file, { signal: AbortSignal.any([joined, attempt.signal]), headers: { Range: `bytes=${offset}-${offset + size - 1}` } }, storage);
            const fail = async (error: IvionError): Promise<never> => {
              attempt.abort();
              await response.body?.cancel().catch(() => undefined);
              throw error;
            };
            if (response.status !== 206) return fail(response.ok ? new IvionError('invalid', { status: response.status, reason: 'range' }) : statusError(response.status));
            const range = response.headers.get('content-range');
            if (!contentRangeMatches(range, offset, size)) return fail(new IvionError('invalid', { reason: 'range' }));
            const hash = createHash('sha256');
            let length = 0;
            const reader = response.body?.getReader();
            if (reader === undefined) return fail(new IvionError('invalid', { reason: 'length' }));
            try {
              for (;;) {
                const { done, value } = await reader.read();
                if (done) break;
                if (length + value.byteLength > size) {
                  await reader.cancel().catch(() => undefined);
                  throw new IvionError('invalid', { reason: 'length' });
                }
                hash.update(value);
                length += value.byteLength;
                await sink.write(value);
              }
            } catch (error) {
              attempt.abort();
              throw error instanceof IvionError || !(error instanceof Error) || error.name !== 'CacheWriteError' ? classifyFetchError(error, joined) : error;
            }
            if (length !== size) throw new IvionError('invalid', { reason: 'length' });
            return { length, sha256: hash.digest('hex'), etag: responseEtag(response), total: contentRangeTotal(range) };
          },
          joined,
          this.#deps.sleep,
        ),
      );
    } catch (error) {
      if (error instanceof Error && error.name === 'CacheWriteError') throw error;
      throw classifyFetchError(error, joined);
    }
  }

  imagesBody(): Uint8Array | null {
    return this.#imagesBody;
  }

  /** GET /api/site/{id}/images の id・属するデータセット・storage_file_path だけ。 */
  async listImages(): Promise<ImageRow[]> {
    this.#checkOpen();
    const response = await this.#deps.client.authorizedFetch(`/api/site/${this.#deps.siteId}/images`, { signal: this.#abort.signal });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw statusError(response.status);
    }
    const rows = await readJsonArray(response);
    this.#checkOpen();
    this.#imagesBody = new TextEncoder().encode(JSON.stringify(rows));
    const out: ImageRow[] = [];
    for (const row of rows) {
      if (!isRecord(row)) continue;
      const { id, dataset_id: datasetId, storage_file_path: storagePath } = row;
      if (typeof id !== 'number' || !Number.isSafeInteger(id) || typeof datasetId !== 'number' || !Number.isSafeInteger(datasetId) || typeof storagePath !== 'string') continue;
      out.push({ id, datasetId, storagePath });
    }
    return out;
  }
}

/** metadata のバイト列を JSON として読む。読めなければ invalid。 */
function parseJsonBytes(bytes: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  } catch {
    throw new IvionError('invalid', { reason: 'metadata' });
  }
}

/** PIN の API の応答の記録を JSON として読む。読めなければ invalid(response)。 */
function parseApiBytes(bytes: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  } catch {
    throw new IvionError('invalid', { reason: 'response' });
  }
}

/** 配列の応答。読めなければ invalid。 */
export async function readJsonArray(response: Response): Promise<unknown[]> {
  let value: unknown;
  try {
    value = JSON.parse(await readTextLimited(response, MAX_API_RESPONSE_BYTES, 'response'));
  } catch {
    throw new IvionError('invalid', { reason: 'response' });
  }
  if (!Array.isArray(value)) throw new IvionError('invalid', { reason: 'response' });
  return value;
}
