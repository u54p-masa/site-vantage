// bundle 用のサイトの読み込みの口(詳細設計 §72.5.3・§76.2.5)。読み取りプロセスへの要求を SiteSource へ当てはめる。
// 一覧の本文は bundle-rows.ts が IVION と同じ形に組み直したものを返し、解き方(読み手)と点群の解凍は IVION のサイトと同じ関数を通す。
// ディスクのキャッシュは通さない(手元のファイルを二重に持たない)。
import { createHash } from 'node:crypto';
import type { CloudReadNodeRequest, CloudReadRequest, DatasetOpened, DatasetView, PoiIcon, PoiList, SiteCapabilities, SiteModel } from '../../shared/bridge-api.ts';
import { BUNDLE_CAPABILITIES } from '../../shared/bridge-api.ts';
import type { SiteGeoRef } from '../../shared/geo-ref.ts';
import type { FileProbe } from '../cache/dataset-version.ts';
import { parseCloudMetadata } from '../dataset-compat.ts';
import { IvionError } from '../ivion-client.ts';
import { type ReadGate, decompressNode } from '../node-fetcher.ts';
import { parseSiteModel } from '../site-model.ts';
import type { SiteSource } from '../site-source.ts';
import { type ApiKind, type ByteSink, type DataRef, type FetchedRange, parseSiteTransform } from '../site-session.ts';
import { gridmapYamlPath } from '../viewer/gridmap.ts';
import { BUNDLE_SITE_ID, type BundleRows, buildBundleRows, datasetIdOf } from './bundle-rows.ts';
import { type BundleReaderClient, type ExtractEvent, readerFailure } from './reader-client.ts';
import type { BundleFileRef, BundleSummary, BundleSummaryDataset, TopViewFiles } from './reader-protocol.ts';

/** グリッドマップの画像の、データセットの下のパス(§72.5.3)。置き方は gridmapYamlPath(GRIDMAP_PATH)。 */
export const GRIDMAP_PATH = 'maps/map.2cm.png';
/** 点群の metadata.json の DataRef の prefixPath(点群の版の求め。cloud-version.ts の FILES と同じ)。 */
const CLOUD_METADATA_PATH = 'cloud/metadata.json';

export interface BundleSessionDeps {
  readonly handle: number;
  readonly summary: BundleSummary;
  readonly reader: Pick<BundleReaderClient, 'read' | 'close' | 'topView'>;
  readonly gate: ReadGate;
  readonly onDecompressed?: () => void;
  /** bundle の種(bundleVersionSeed。§72.5.3)。null・無しなら点群の版を持たない(datasetVersionOf・etag が null)。 */
  readonly versionSeed?: string | null;
}

/**
 * bundle の種(詳細設計 §72.5.3)。開いたファイル(bundle も NVD も 1 つの zip)の大きさ・更新の時刻(mtimeMs)・serial の組。
 * stat の失敗(null)は null(版を持たず、今までどおり開くたびに作り直す)。
 */
export function bundleVersionSeed(serial: string, stat: { readonly size: number; readonly mtimeMs: number } | null): string | null {
  if (stat === null) return null;
  return JSON.stringify([stat.size, stat.mtimeMs, serial]);
}

const EMPTY_LIST = new TextEncoder().encode('[]');

/** 解凍の済むのを待つ口(データセットごと)。 */
interface Extraction {
  readonly promise: Promise<void>;
  resolve(): void;
  reject(error: IvionError): void;
}

function extraction(): Extraction {
  let resolve!: () => void;
  let reject!: (error: IvionError) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  // 待つ openDataset が無いまま失敗・閉じても、処理されない拒否にしない。
  promise.catch(() => undefined);
  return { promise, resolve, reject };
}

const aborted = (): IvionError => new IvionError('aborted');

export class BundleSession implements SiteSource {
  readonly handle: number;
  readonly siteId = BUNDLE_SITE_ID;
  readonly capabilities: SiteCapabilities = BUNDLE_CAPABILITIES;
  readonly #deps: BundleSessionDeps;
  readonly #rows: BundleRows;
  readonly #abort = new AbortController();
  readonly #requests = new Map<number, AbortController>();
  /** 点群を持つデータセットの位置 → 解凍の済むのを待つ口。 */
  readonly #extractions = new Map<number, Extraction>();
  /** 上面図のデータセットの位置 → 読み取りプロセスへの 1 度だけの要求(§76.2.5)。 */
  readonly #topViews = new Map<number, Promise<TopViewFiles | null>>();
  /** データセットの位置 → 点群の版(求めた値の控え。§72.5.3)。 */
  readonly #versions = new Map<number, string | null>();

  constructor(deps: BundleSessionDeps) {
    this.handle = deps.handle;
    this.#deps = deps;
    this.#rows = buildBundleRows(deps.summary);
    deps.summary.datasets.forEach((d, i) => {
      if (d.cloud === null) return;
      const e = extraction();
      if (d.cloud.ready) e.resolve();
      this.#extractions.set(i, e);
    });
  }

  /** 読み取りプロセスの解凍の通知を受ける(Backend が渡す)。done で待ちを解き、failed はその誤りで openDataset を失敗させる。 */
  noteExtract(event: ExtractEvent): void {
    const e = this.#extractions.get(event.dataset);
    if (e === undefined) return;
    if (event.state === 'done') e.resolve();
    else if (event.state === 'failed') e.reject(event.error === undefined ? new IvionError('invalid') : readerFailure(event.error));
  }

  /** 読み取りプロセスが終わった(Backend が BundleReaderClient の onExit から渡す)。解凍の済んでいない openDataset を invalid で終える。 */
  noteReaderExit(): void {
    for (const e of this.#extractions.values()) e.reject(new IvionError('invalid'));
  }

  get #closed(): boolean {
    return this.#abort.signal.aborted;
  }

  #checkOpen(): void {
    if (this.#closed) throw aborted();
  }

  /** 閉じる: 待っている読みと openDataset を aborted で終わらせ、読み取りプロセスを止める。 */
  close(): void {
    if (this.#closed) return;
    this.#abort.abort();
    this.#requests.clear();
    for (const e of this.#extractions.values()) e.reject(aborted());
    this.#deps.reader.close();
  }

  async listDatasets(): Promise<DatasetView[]> {
    this.#checkOpen();
    return this.datasetViews();
  }

  datasetViews(): DatasetView[] {
    return [...this.#rows.datasets];
  }

  /** データセットの位置と点群(知らない ID・点群の無いデータセットは invalidArgument)。 */
  #cloudDataset(datasetId: number): { readonly position: number; readonly dataset: BundleSummaryDataset & { readonly cloud: NonNullable<BundleSummaryDataset['cloud']> } } {
    const position = datasetId - 1;
    const dataset = Number.isSafeInteger(datasetId) ? this.#deps.summary.datasets[position] : undefined;
    if (dataset === undefined || dataset.cloud === null) throw new IvionError('invalidArgument');
    return { position, dataset: dataset as BundleSummaryDataset & { readonly cloud: NonNullable<BundleSummaryDataset['cloud']> } };
  }

  async openDataset(datasetId: number): Promise<DatasetOpened> {
    this.#checkOpen();
    const { position, dataset } = this.#cloudDataset(datasetId);
    await this.#extractions.get(position)!.promise;
    this.#checkOpen();
    let json: unknown;
    try {
      json = JSON.parse(new TextDecoder().decode(dataset.cloud.metadata));
    } catch {
      throw new IvionError('invalid', { reason: 'metadata' });
    }
    const metadata = parseCloudMetadata(json);
    const matrix = parseSiteTransform({ site_transform: dataset.siteTransform });
    return { metadata, contentBox: metadata.boundingBox, visibility: null, matrix };
  }

  /** 要求ごとの取り消しの口(閉じても切る)。番号が重なれば invalidArgument。 */
  #begin(requestId: number): { readonly signal: AbortSignal; readonly end: () => void } {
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

  /** 点群の層の読みを門の中で走らせる。visibility の層・点群の無いデータセットは invalidArgument。 */
  async #readCloud(request: CloudReadRequest, file: 'hierarchy' | 'octree', reserve: number, after: (bytes: Uint8Array, signal: AbortSignal) => Promise<Uint8Array>): Promise<Uint8Array> {
    this.#checkOpen();
    if (request.layer !== 'cloud') throw new IvionError('invalidArgument');
    const { position } = this.#cloudDataset(request.datasetId);
    const { signal, end } = this.#begin(request.requestId);
    try {
      return await this.#deps.gate.run(reserve, signal, async () => {
        const bytes = await this.#deps.reader.read({ kind: 'cloud', dataset: position, file }, request.offset, request.size, signal);
        if (signal.aborted) throw aborted();
        return after(bytes, signal);
      });
    } catch (error) {
      throw classify(error, signal);
    } finally {
      end();
    }
  }

  readHierarchy(request: CloudReadRequest): Promise<Uint8Array> {
    return this.#readCloud(request, 'hierarchy', request.size, async (bytes) => bytes);
  }

  /** ノードを読んで解凍する(IVION と同じ decompressNode)。 */
  readNode(request: CloudReadNodeRequest): Promise<Uint8Array> {
    return this.#readCloud(request, 'octree', request.size + request.expectedBytes, async (bytes, signal) => {
      const out = await decompressNode(bytes, request.expectedBytes);
      this.#deps.onDecompressed?.();
      if (signal.aborted) throw aborted();
      return out;
    });
  }

  cancel(requestIds: readonly number[]): void {
    for (const id of requestIds) this.#requests.get(id)?.abort();
  }

  /**
   * 点群の版(§72.5.3)。SHA-256(種・データセットの位置・hierarchy と octree の大きさ・metadata.json の SHA-256)の 16 進。
   * 種が無い・知らない ID・点群の無いデータセットは null。
   */
  datasetVersionOf(datasetId: number): string | null {
    const seed = this.#deps.versionSeed ?? null;
    const position = datasetId - 1;
    const cloud = seed !== null && Number.isSafeInteger(datasetId) ? this.#deps.summary.datasets[position]?.cloud : undefined;
    if (cloud == null) return null;
    let version = this.#versions.get(position);
    if (version === undefined) {
      const metadata = createHash('sha256').update(cloud.metadata).digest('hex');
      version = createHash('sha256').update(JSON.stringify([seed, position, cloud.hierarchySize, cloud.octreeSize, metadata])).digest('hex');
      this.#versions.set(position, version);
    }
    return version;
  }

  /** 点群のファイル(hierarchy・octree・cloud/metadata.json)の ETag の代わり(§72.5.3)。版が無ければ null。 */
  #cloudEtag(datasetId: number): string | null {
    const version = this.datasetVersionOf(datasetId);
    return version === null ? null : `bv-${version}`;
  }

  /** グリッドマップか上面図(§76.2.5)を持つデータセットは GRIDMAP_PATH、ほかは null。 */
  gridmapPath(datasetId: number): string | null {
    const dataset = Number.isSafeInteger(datasetId) ? this.#deps.summary.datasets[datasetId - 1] : undefined;
    return dataset?.gridmap != null || dataset?.topView === true ? GRIDMAP_PATH : null;
  }

  /** 上面図のデータセットの占有地図の口か(§76.2.5)。要約は上面図と占有地図を同じデータセットに持たない。 */
  #isTopView(datasetId: number, ref: DataRef): ref is { readonly prefixPath: string } {
    return 'prefixPath' in ref && Number.isSafeInteger(datasetId) && this.#deps.summary.datasets[datasetId - 1]?.topView === true;
  }

  /**
   * 上面図の PNG か YAML(§76.2.5)。読み取りプロセスへはデータセットごとに 1 度だけ、セッションの signal で頼み(呼び手が切っても控えを壊さない)、作り終えるまで待つ。
   * 待ちは signal で切れる。知らないパス・作れなかった(null)は notFound。頼みが失敗(拒否)したら控えを捨て、次の読みで頼み直す。
   */
  async #topViewFile(datasetId: number, prefixPath: string, signal: AbortSignal): Promise<Uint8Array> {
    const which = prefixPath === GRIDMAP_PATH ? 'png' : prefixPath === gridmapYamlPath(GRIDMAP_PATH) ? 'yaml' : null;
    if (which === null) throw new IvionError('notFound');
    const position = datasetId - 1;
    let request = this.#topViews.get(position);
    if (request === undefined) {
      request = this.#deps.reader.topView(position, this.#abort.signal);
      const asked = request;
      // 失敗したら控えを捨てる(次の読みで頼み直す)。待つ読みが無いまま失敗しても、処理されない拒否にしない。
      asked.catch(() => {
        if (this.#topViews.get(position) === asked) this.#topViews.delete(position);
      });
      this.#topViews.set(position, asked);
    }
    const files = await untilAborted(request, signal);
    if (files === null) throw new IvionError('notFound');
    return files[which];
  }

  /** DataRef → 読み取りプロセスのファイルと大きさ。引けなければ notFound。 */
  #fileOf(datasetId: number, ref: DataRef): { readonly file: BundleFileRef; readonly size: number } {
    const summary = this.#deps.summary;
    const notFound = (): IvionError => new IvionError('notFound');
    if ('layer' in ref) {
      const cloud = summary.datasets[datasetId - 1]?.cloud;
      if (ref.layer !== 'cloud' || cloud == null) throw notFound();
      return { file: { kind: 'cloud', dataset: datasetId - 1, file: ref.file }, size: ref.file === 'hierarchy' ? cloud.hierarchySize : cloud.octreeSize };
    }
    if ('storagePath' in ref) {
      const at = this.#rows.panoByPath.get(ref.storagePath);
      const size = at === undefined ? null : summary.datasets[at.dataset]?.panoramas[at.pano]?.size;
      if (at === undefined || datasetIdOf(at.dataset) !== datasetId || size == null) throw notFound();
      return { file: { kind: 'pano', dataset: at.dataset, pano: at.pano }, size };
    }
    if ('prefixPath' in ref) {
      const gridmap = summary.datasets[datasetId - 1]?.gridmap;
      if (gridmap == null) throw notFound();
      if (ref.prefixPath === GRIDMAP_PATH) return { file: { kind: 'gridmap', dataset: datasetId - 1, file: 'png' }, size: gridmap.pngSize };
      if (ref.prefixPath === gridmapYamlPath(GRIDMAP_PATH)) return { file: { kind: 'gridmap', dataset: datasetId - 1, file: 'yaml' }, size: gridmap.yamlSize };
      throw notFound();
    }
    const map = this.#rows.mapByPath.get(ref.sitePath);
    const entry = map === undefined ? undefined : summary.tiledMaps[map];
    if (map === undefined || entry === undefined) throw notFound();
    return { file: { kind: 'tiledMap', map }, size: entry.size };
  }

  /** 点群の metadata.json(要約が中身を持つ。点群の版の求めが読む。詳細設計 §72.10.5)。該当しなければ null。 */
  #cloudMetadata(datasetId: number, ref: DataRef): Uint8Array | null {
    if (!('prefixPath' in ref) || ref.prefixPath !== CLOUD_METADATA_PATH || !Number.isSafeInteger(datasetId)) return null;
    return this.#deps.summary.datasets[datasetId - 1]?.cloud?.metadata ?? null;
  }

  async probe(datasetId: number, ref: DataRef): Promise<FileProbe> {
    this.#checkOpen();
    const metadata = this.#cloudMetadata(datasetId, ref);
    if (metadata !== null) return { size: metadata.byteLength, etag: this.#cloudEtag(datasetId) };
    if (this.#isTopView(datasetId, ref)) {
      try {
        return { size: (await this.#topViewFile(datasetId, ref.prefixPath, this.#abort.signal)).byteLength, etag: null };
      } catch (error) {
        throw classify(error, this.#abort.signal);
      }
    }
    const { file, size } = this.#fileOf(datasetId, ref);
    return { size, etag: file.kind === 'cloud' ? this.#cloudEtag(datasetId) : null };
  }

  async fetchTo(datasetId: number, ref: DataRef, offset: number, size: number, sink: ByteSink, signal: AbortSignal): Promise<FetchedRange> {
    this.#checkOpen();
    const joined = AbortSignal.any([this.#abort.signal, signal]);
    const metadata = this.#cloudMetadata(datasetId, ref);
    if (metadata !== null) {
      if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(size) || offset < 0 || size < 0 || offset + size > metadata.byteLength) throw new IvionError('invalid');
      await sink.reset();
      const bytes = metadata.subarray(offset, offset + size);
      await sink.write(bytes);
      return { length: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex'), etag: this.#cloudEtag(datasetId), total: metadata.byteLength };
    }
    if (this.#isTopView(datasetId, ref)) {
      try {
        const whole = await this.#topViewFile(datasetId, ref.prefixPath, joined);
        // 範囲の検査は読み取りプロセスの read と同じ(外・負・整数でないは invalid)。パスと範囲を確かめてから sink を空ける(metadata.json の枝と同じ)。
        if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(size) || offset < 0 || size < 0 || offset + size > whole.byteLength) throw new IvionError('invalid');
        await sink.reset();
        const bytes = whole.subarray(offset, offset + size);
        await sink.write(bytes);
        return { length: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex'), etag: null, total: whole.byteLength };
      } catch (error) {
        throw classify(error, joined);
      }
    }
    const { file, size: total } = this.#fileOf(datasetId, ref);
    try {
      await sink.reset();
      const bytes = await this.#deps.reader.read(file, offset, size, joined);
      if (joined.aborted) throw aborted();
      await sink.write(bytes);
      return { length: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex'), etag: file.kind === 'cloud' ? this.#cloudEtag(datasetId) : null, total };
    } catch (error) {
      throw classify(error, joined);
    }
  }

  async readApi(kind: ApiKind): Promise<Uint8Array> {
    this.#checkOpen();
    switch (kind) {
      case 'images':
        return this.#rows.imagesBody;
      case 'tiled_maps':
        return this.#rows.tiledMapsBody;
      case 'site_model':
        return this.#rows.siteModelBody;
      default:
        return EMPTY_LIST;
    }
  }

  /** 階(IVION と同じ parseSiteModel で解く)。 */
  async readSiteModel(): Promise<SiteModel> {
    this.#checkOpen();
    const floors = parseSiteModel(JSON.parse(new TextDecoder().decode(this.#rows.siteModelBody)));
    if (floors === null) throw new IvionError('invalid', { reason: 'response' });
    return { floors };
  }

  async readGeoRef(): Promise<SiteGeoRef | null> {
    this.#checkOpen();
    return null;
  }

  async listPois(): Promise<PoiList> {
    this.#checkOpen();
    return { pois: [], types: [], groups: [], typesError: null, groupsError: null };
  }

  async readPoiIcon(_iconId: number): Promise<PoiIcon> {
    this.#checkOpen();
    throw new IvionError('notFound');
  }
}

/** p の結果を返す。先に signal が切れたら aborted(p そのものは止めない)。 */
function untilAborted<T>(p: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(aborted());
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => reject(aborted());
    signal.addEventListener('abort', onAbort, { once: true });
    p.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      },
    );
  });
}

/** 読みの失敗を IvionError へ(切られていれば aborted、知らない例外は invalid)。 */
function classify(error: unknown, signal: AbortSignal): IvionError {
  if (signal.aborted) return aborted();
  return error instanceof IvionError ? error : new IvionError('invalid');
}
