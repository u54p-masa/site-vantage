// 1 サイトのセッション(詳細設計 §4.2・§5.3・§5.4・§9.3)。取り回し番号・データセットごとの署名付き URL・metadata・POI のアイコンの表を持つ。URL をクラスの外へ返さない。メインは階層を読まない。
import { MAX_POI_ICON_BYTES, type AffineMatrix12, type CloudReadNodeRequest, type CloudReadRequest, type DatasetOpened, type DatasetUnavailableReason, type DatasetView, type Layer, type PoiIcon, type PoiList, type VisibilityMetadata } from '../shared/bridge-api.ts';
import type { Box3 } from '../shared/node-box.ts';
import type { ResultError } from '../shared/result.ts';
import { type ResolveHost, checkSignedUrl } from './address-policy.ts';
import { parseCloudMetadata, parseVisibilityMetadata } from './dataset-compat.ts';
import { DATA_TIMEOUT_MS, IvionError, type IvionClient, MAX_API_RESPONSE_BYTES, type SecretSink, classifyFetchError, jsonPost, readBytesLimited, readJson, readTextLimited, statusError } from './ivion-client.ts';
import { type ReadGate, decompressNode, readRangeResponse, withRetry } from './node-fetcher.ts';
import { parsePoiGroups, parsePoiTypes, parsePois, sniffImage } from './poi-source.ts';

export const SIGNED_URL_MARGIN_MS = 60_000;
const MAX_METADATA_BYTES = 16 * 1024 * 1024;
const TRANSFORM_KEYS = ['r11', 'r12', 'r13', 'tx', 'r21', 'r22', 'r23', 'ty', 'r31', 'r32', 'r33', 'tz'] as const;
const LAYER_DIR: Readonly<Record<Layer, string>> = { cloud: 'cloud', visibility: 'cloud_attributes/visibility' };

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
}

interface SignedEntry {
  readonly url: URL;
  readonly expiresAt: number;
}

export interface SiteSessionDeps {
  readonly client: Pick<IvionClient, 'baseUrl' | 'authorizedFetch' | 'authorizedFetchUrl' | 'rawFetch'>;
  readonly allowlist: { addSigned(origin: string): void; clearSigned(): void };
  readonly gate: ReadGate;
  /** dataset:open の門(実行 4 本)。 */
  readonly openGate: ReadGate;
  readonly resolveHost: ResolveHost;
  readonly siteId: number;
  readonly handle: number;
  readonly allowLoopbackHttp?: boolean;
  readonly now?: () => number;
  readonly sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  /** 試験の口だけが置く(詳細設計 §3.4)。 */
  readonly onSecret?: SecretSink;
  /** 解凍を 1 つ終えるたびに呼ぶ。 */
  readonly onDecompressed?: () => void;
}

export class SiteSession {
  readonly handle: number;
  readonly #deps: SiteSessionDeps;
  readonly #now: () => number;
  readonly #abort = new AbortController();
  readonly #requests = new Map<number, AbortController>();
  readonly #datasets = new Map<number, DatasetRecord>();
  readonly #signed = new Map<string, SignedEntry>();
  readonly #issuing = new Map<string, Promise<SignedEntry>>();
  /** アイコンの表(解決後の URL ↔ 番号)。番号は振り足すだけで、pois:list を読み直しても同じ URL は同じ番号(詳細設計 §9.2.4)。 */
  readonly #iconIds = new Map<string, number>();
  readonly #iconUrls = new Map<number, string>();
  /** 実行中のアイコンの取得(同じ番号は 1 本にまとめる)。 */
  readonly #iconLoads = new Map<number, Promise<PoiIcon>>();

  constructor(deps: SiteSessionDeps) {
    this.#deps = deps;
    this.handle = deps.handle;
    this.#now = deps.now ?? Date.now;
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
    this.#deps.allowlist.clearSigned();
  }

  get #closed(): boolean {
    return this.#abort.signal.aborted;
  }

  #checkOpen(): void {
    if (this.#closed) throw new IvionError('aborted');
  }

  /** oldVersion は版の判定(真なら全データセットを表示できないとする)。 */
  async listDatasets(oldVersion = false): Promise<DatasetView[]> {
    const response = await this.#deps.client.authorizedFetch(`/api/site/${this.#deps.siteId}/datasets`, { signal: this.#abort.signal });
    if (!response.ok) throw statusError(response.status);
    const body = await readJsonArray(response);
    this.#checkOpen();
    this.#datasets.clear();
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
      };
      this.#datasets.set(record.id, record);
      views.push({ id: record.id, label: record.label, streamable: record.streamable, ...(unavailable === undefined ? {} : { reason: unavailable }) });
    }
    return views;
  }

  #dataset(id: number): DatasetRecord {
    const dataset = this.#datasets.get(id);
    if (dataset === undefined || !dataset.streamable) throw new IvionError('invalidArgument');
    return dataset;
  }

  /** 詳細設計 §5.4 の順序。何度でもやり直せる(再試行)。 */
  async openDataset(datasetId: number): Promise<DatasetOpened> {
    this.#checkOpen();
    const dataset = this.#dataset(datasetId);
    const signal = this.#abort.signal;
    return this.#deps.openGate.run(0, signal, () => this.#open(dataset, signal));
  }

  async #open(dataset: DatasetRecord, signal: AbortSignal): Promise<DatasetOpened> {
    await this.#signedBase(dataset.prefix);
    const matrix = await this.#readTransform(dataset, signal);
    const metadata = parseCloudMetadata(await this.#readJsonFile(dataset.prefix, 'cloud/metadata.json', signal));
    let visibility: VisibilityMetadata | null = null;
    try {
      visibility = parseVisibilityMetadata(await this.#readJsonFile(dataset.prefix, 'cloud_attributes/visibility/metadata.json', signal));
    } catch (error) {
      // 404 なら全点を描く。それ以外の失敗はデータセットの失敗。
      if (!(error instanceof IvionError) || error.kind !== 'notFound') throw error;
    }
    this.#checkOpen();
    dataset.layers = new Set<Layer>(visibility === null ? ['cloud'] : ['cloud', 'visibility']);
    return { metadata, contentBox: dataset.contentBox ?? metadata.boundingBox, visibility, matrix };
  }

  async #readTransform(dataset: DatasetRecord, signal: AbortSignal): Promise<AffineMatrix12> {
    const path = `/api/site/${this.#deps.siteId}/affine_ref_sys/${encodeURIComponent(String(dataset.referenceSystem))}?include_site_transform=true`;
    const response = await this.#deps.client.authorizedFetch(path, { signal });
    if (!response.ok) throw statusError(response.status);
    return parseSiteTransform(await readJson(response));
  }

  /** 署名付き URL のベース(詳細設計 §5.3)。 */
  #signedBase(prefix: string): Promise<SignedEntry> {
    const cached = this.#signed.get(prefix);
    if (cached !== undefined && cached.expiresAt - this.#now() >= SIGNED_URL_MARGIN_MS) return Promise.resolve(cached);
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
    const url = await checkSignedUrl(body.url, this.#deps.client.baseUrl, this.#deps.resolveHost, this.#deps.allowLoopbackHttp === true);
    this.#checkOpen();
    const entry = { url, expiresAt: body.expires_at_millis };
    this.#signed.set(prefix, entry);
    this.#deps.allowlist.addSigned(url.origin);
    return entry;
  }

  /** ファイルの URL(pathname の末尾へ {site}/{prefix}/{file} を足してクエリを保つ)。 */
  #fileUrl(base: URL, prefix: string, file: string): string {
    const url = new URL(base);
    const suffix = [String(this.#deps.siteId), prefix, file].map((p) => p.replace(/^\/+|\/+$/g, '')).filter((p) => p !== '').join('/');
    url.pathname = `${url.pathname.replace(/\/$/, '')}/${suffix}`;
    return url.toString();
  }

  /** 署名付き URL の先への 1 回の要求。403 はベースを取り直して 1 回だけやり直す(再試行の回数に数えない)。 */
  async #fetchData(prefix: string, file: string, init: RequestInit): Promise<Response> {
    const first = await this.#signedBase(prefix);
    const response = await this.#deps.client.rawFetch(this.#fileUrl(first.url, prefix, file), init, DATA_TIMEOUT_MS);
    if (response.status !== 403) return response;
    await response.body?.cancel().catch(() => undefined);
    this.#signed.delete(prefix);
    const second = await this.#signedBase(prefix);
    return this.#deps.client.rawFetch(this.#fileUrl(second.url, prefix, file), init, DATA_TIMEOUT_MS);
  }

  async #readJsonFile(prefix: string, file: string, signal: AbortSignal): Promise<unknown> {
    const text = await withRetry(
      async () => {
        const response = await this.#fetchData(prefix, file, { signal });
        if (!response.ok) {
          await response.body?.cancel().catch(() => undefined);
          throw statusError(response.status);
        }
        return readTextLimited(response, MAX_METADATA_BYTES, 'metadata');
      },
      signal,
      this.#deps.sleep,
    );
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new IvionError('invalid', { reason: 'metadata' });
    }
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
    const base = this.#deps.client.baseUrl;
    return {
      pois: parsePois(rows, base).map(({ iconUrl, ...p }) => ({ ...p, iconId: this.#iconIdOf(iconUrl) })),
      types: parsePoiTypes(t.rows, base).map(({ iconUrl, ...p }) => ({ ...p, iconId: this.#iconIdOf(iconUrl) })),
      groups: parsePoiGroups(g.rows),
      typesError: t.error,
      groupsError: g.error,
    };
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

  /** pois:list で振った番号のアイコンを取る(詳細設計 §9.3.1)。表に無い番号は invalidArgument。再試行しない。 */
  readIcon(iconId: number): Promise<PoiIcon> {
    this.#checkOpen();
    const url = this.#iconUrls.get(iconId);
    if (url === undefined) return Promise.reject(new IvionError('invalidArgument'));
    const running = this.#iconLoads.get(iconId);
    if (running !== undefined) return running;
    const load = this.#fetchIcon(url).finally(() => {
      if (this.#iconLoads.get(iconId) === load) this.#iconLoads.delete(iconId);
    });
    this.#iconLoads.set(iconId, load);
    return load;
  }

  async #fetchIcon(url: string): Promise<PoiIcon> {
    const signal = this.#abort.signal;
    try {
      const response = await this.#deps.client.authorizedFetchUrl(url, { signal });
      // リダイレクトは追うが、最後の URL がインスタンスと別のオリジンなら本文を読まない。
      const finalUrl = response.url === '' ? url : response.url;
      if (new URL(finalUrl).origin !== new URL(this.#deps.client.baseUrl).origin) {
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
  #readable(request: CloudReadRequest): DatasetRecord {
    const dataset = this.#dataset(request.datasetId);
    if (!dataset.layers.has(request.layer)) throw new IvionError('invalidArgument');
    return dataset;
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

  /** 階層の塊を読む。 */
  async readHierarchy(request: CloudReadRequest): Promise<Uint8Array> {
    this.#checkOpen();
    const dataset = this.#readable(request);
    const { signal, end } = this.#begin(request.requestId);
    try {
      return await this.#deps.gate.run(request.size, signal, async () => {
        const bytes = await this.#readRange(dataset, `${LAYER_DIR[request.layer]}/hierarchy.bin`, request.offset, request.size, signal);
        if (signal.aborted) throw new IvionError('aborted');
        return bytes;
      });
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
        const compressed = await this.#readRange(dataset, `${LAYER_DIR[request.layer]}/octree.bin`, request.offset, request.size, signal);
        if (signal.aborted) throw new IvionError('aborted');
        const out = await decompressNode(compressed, request.expectedBytes);
        this.#deps.onDecompressed?.();
        if (signal.aborted) throw new IvionError('aborted');
        return out;
      });
    } catch (error) {
      throw classifyFetchError(error, signal);
    } finally {
      end();
    }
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
