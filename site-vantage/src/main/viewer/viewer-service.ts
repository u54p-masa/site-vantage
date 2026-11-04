// パノラマの表示と 2D フロアマップの main の側(詳細設計 §21.3.1、機能設計 §20.4・§20.5.1)。開いたサイトのパノラマの一覧・写真・グリッドマップを返す。
// 一覧は AI のラベル付けと同じ listPanoramas で読み、キャッシュから開いたサイトでは PIN に残した images の本文を同じ関数で読む。
// 写真は .nvr を PIN の記録 → IVION の順に引き、専用の worker(AI のラベル付けと同じ pano-worker.mjs の別の 1 本)で正距円筒の JPEG にする。
// .nvr はメモリに 2 枚まで(今と直前)持つ。AI の実行の錠は取らない(閲覧だけなので)。
import type { PanoRequest, PanoResponse } from '../ai/pano-protocol.ts';
import type { PanoWorkerPort } from '../ai/ai-service.ts';
import { fetchNvr, listPanoramas, type PanoImage, type PanoSourcePort } from '../ai/pano-source.ts';
import { err, ok, type Result } from '../../shared/result.ts';
import { VIEW_PANO_WIDTH, type FloorMapList, type TiledMapRequest, type TiledMapTiles, type ViewPano, type ViewPanoImage, type ViewPanoImageRequest, type ViewPanoList } from '../../shared/viewer-api.ts';
import { IvionError } from '../ivion-client.ts';
import { VIEWER_TILED_KEEP, fetchTiledMap, readTiledMapList, splitTiledMap, tiledInfo, type TiledMapRow } from './tiled-map.ts';
import { onlineGridmapReader, pinnedGridmapReader, readFloorMaps, type GridmapFiles, type GridmapReader, type GridmapSource } from './gridmap.ts';

/** メモリに持つ .nvr の数(今と直前)。 */
export const VIEWER_NVR_KEEP = 2;

/** PIN の記録の読み手(CacheService.viewerStore が作る)。 */
export interface ViewerPinStore {
  /** PIN した images の本文(残していない古い PIN は null)。 */
  images(): Promise<Uint8Array | null>;
  /** その画像の .nvr(PIN に無い・欠けていれば null)。 */
  pano(imageId: number): Promise<Uint8Array | null>;
  /** データセットのグリッドマップの PNG と置き方の本文(どちらかが無ければ null)。 */
  gridmap(datasetId: number): Promise<GridmapFiles | null>;
  /** PIN した tiled_maps の本文(残していない古い PIN は null。詳細設計 §21.3.5)。 */
  tiledMaps(): Promise<Uint8Array | null>;
  /** カラーの地図の .nvr(PIN に無い・欠けていれば null)。 */
  tiledMap(mapId: number): Promise<Uint8Array | null>;
}

/** 開いたサイトの通信の口(SiteSession)。 */
export type ViewerSource = PanoSourcePort & GridmapSource;

export interface ViewerOpenSite {
  readonly handle: number;
  /** IVION のサイト ID(カラーの地図のパスの形を確かめる)。 */
  readonly siteId: number;
  readonly source: ViewerSource;
  /** そのサイトの PIN(無ければ null)。 */
  readonly pinned: ViewerPinStore | null;
  /** キャッシュから開いた(IVION に接続していない)。 */
  readonly offline: boolean;
}

/** Backend(ipc.ts)が呼ぶ口。 */
export interface ViewerBackendHooks {
  siteOpened(site: ViewerOpenSite): void;
  siteClosed(): void;
  sessionLost(): void;
}

export interface ViewerServiceDeps {
  readonly createWorker: () => PanoWorkerPort;
}

interface SiteState extends ViewerOpenSite {
  readonly abort: AbortController;
  list: Promise<Result<{ readonly images: ReadonlyMap<number, PanoImage>; readonly value: ViewPanoList }>> | null;
  maps: Promise<Result<FloorMapList>> | null;
  /** カラーの地図の一覧(地図の ID → 行)。floorMaps が読む。 */
  tiled: Promise<ReadonlyMap<number, TiledMapRow>> | null;
  /** 画像 ID → .nvr(新しいものが後)。 */
  readonly nvr: Map<number, Uint8Array>;
  /** 地図の ID → 分けたタイル(新しいものが後)。 */
  readonly tiles: Map<number, readonly Uint8Array[]>;
}

const toView = (i: PanoImage): ViewPano => ({ imageId: i.imageId, datasetId: i.datasetId, position: i.position, quaternion: i.quaternion, hidden: i.hidden, floorZ: i.floorZ });

export class ViewerService implements ViewerBackendHooks {
  readonly #deps: ViewerServiceDeps;
  #site: SiteState | null = null;
  #worker: PanoWorkerPort | null = null;
  #requestId = 0;
  readonly #waits = new Map<number, (reply: PanoResponse | null) => void>();

  constructor(deps: ViewerServiceDeps) {
    this.#deps = deps;
  }

  // ---- サイト(Backend の口) ----

  siteOpened(site: ViewerOpenSite): void {
    this.siteClosed();
    this.#site = { ...site, abort: new AbortController(), list: null, maps: null, tiled: null, nvr: new Map(), tiles: new Map() };
  }

  siteClosed(): void {
    this.#site?.abort.abort();
    this.#site = null;
    this.#stopWorker();
  }

  /** ログアウト・更新の拒否: 進行中の取り寄せを切り、以後は PIN の記録だけを引く(PIN のサイトはキャッシュの読みへ切り替わるため)。 */
  sessionLost(): void {
    const site = this.#site;
    if (site === null) return;
    site.abort.abort();
    this.#site = { ...site, offline: true, abort: new AbortController(), list: null, maps: null, tiled: null, nvr: site.nvr, tiles: site.tiles };
  }

  #siteFor(handle: number): SiteState | null {
    return this.#site !== null && this.#site.handle === handle ? this.#site : null;
  }

  // ---- 一覧 ----

  async panoramas(handle: number): Promise<Result<ViewPanoList>> {
    const site = this.#siteFor(handle);
    if (site === null) return err('aborted');
    const r = await this.#list(site);
    if (this.#site !== site) return err('aborted');
    return r.ok ? ok(r.value.value) : r;
  }

  #list(site: SiteState): Promise<Result<{ readonly images: ReadonlyMap<number, PanoImage>; readonly value: ViewPanoList }>> {
    site.list ??= this.#readList(site);
    const pending = site.list;
    // 失敗は持ち越さない(次の要求で読み直す)。
    void pending.then((r) => {
      if (!r.ok && site.list === pending) site.list = null;
    });
    return pending;
  }

  async #readList(site: SiteState): Promise<Result<{ readonly images: ReadonlyMap<number, PanoImage>; readonly value: ViewPanoList }>> {
    let source: PanoSourcePort = site.source;
    if (site.offline) {
      const body = site.pinned === null ? null : await site.pinned.images();
      if (body === null) return ok({ images: new Map(), value: { panos: [], reason: 'notPinned' } });
      // PIN に残した本文を listPanoramas へ渡す(行の読み方とデータセットの絞り込みをオンラインと同じにする)。
      source = { ...pick(site.source), readApi: async (kind) => (kind === 'images' ? body : site.source.readApi(kind)) };
    }
    const listed = await listPanoramas(source);
    if (!listed.ok) return listed;
    const images = new Map(listed.value.images.map((i) => [i.imageId, i]));
    return ok({ images, value: { panos: listed.value.images.map(toView), reason: null } });
  }

  // ---- 写真 ----

  async panoImage(request: ViewPanoImageRequest): Promise<Result<ViewPanoImage>> {
    const site = this.#siteFor(request.handle);
    if (site === null) return err('aborted');
    const listed = await this.#list(site);
    if (this.#site !== site) return err('aborted');
    if (!listed.ok) return listed;
    const image = listed.value.images.get(request.imageId);
    if (image === undefined) return err('notFound');
    const nvr = await this.#nvrOf(site, image);
    if (this.#site !== site) return err('aborted');
    if (!nvr.ok) return nvr;
    const reply = await this.#decode(nvr.value, VIEW_PANO_WIDTH[request.stage]);
    if (this.#site !== site || reply === null) return err('aborted');
    if (reply.type !== 'viewPano') return err('skipped', { reason: 'panoCorrupt' });
    return ok({ jpeg: reply.jpeg, width: reply.width, height: reply.height });
  }

  /** メモリ → PIN の記録 → IVION(接続中だけ)の順に引く。 */
  async #nvrOf(site: SiteState, image: PanoImage): Promise<Result<Uint8Array>> {
    const held = site.nvr.get(image.imageId);
    if (held !== undefined) {
      site.nvr.delete(image.imageId);
      site.nvr.set(image.imageId, held);
      return ok(held);
    }
    let bytes = site.pinned === null ? null : await site.pinned.pano(image.imageId);
    if (bytes === null) {
      if (site.offline) return err('offline');
      const fetched = await fetchNvr(site.source, image, site.abort.signal);
      if (!fetched.ok) return fetched;
      bytes = fetched.value;
    }
    site.nvr.set(image.imageId, bytes);
    while (site.nvr.size > VIEWER_NVR_KEEP) site.nvr.delete(site.nvr.keys().next().value as number);
    return ok(bytes);
  }

  /** worker で復号する(.nvr は写しを渡す。持っている .nvr を手放さないため)。worker が落ちた・止めたら null。 */
  #decode(nvr: Uint8Array, width: number): Promise<PanoResponse | null> {
    const worker = this.#ensureWorker();
    const requestId = ++this.#requestId;
    const copy = nvr.slice();
    const message: PanoRequest = { type: 'viewPano', generation: 0, requestId, nvr: copy, width };
    return new Promise((resolve) => {
      this.#waits.set(requestId, resolve);
      worker.postMessage(message, [copy.buffer as ArrayBuffer]);
    });
  }

  #ensureWorker(): PanoWorkerPort {
    if (this.#worker !== null) return this.#worker;
    const w = this.#deps.createWorker();
    this.#worker = w;
    w.on('message', (m) => {
      if (this.#worker !== w) return;
      const reply = m as PanoResponse;
      const wait = this.#waits.get(reply.requestId);
      if (wait === undefined) return;
      this.#waits.delete(reply.requestId);
      wait(reply);
    });
    const down = (): void => {
      if (this.#worker !== w) return;
      this.#worker = null;
      this.#flushWaits();
    };
    w.on('error', down);
    w.on('exit', down);
    return w;
  }

  #flushWaits(): void {
    const waits = [...this.#waits.values()];
    this.#waits.clear();
    for (const wait of waits) wait(null);
  }

  #stopWorker(): void {
    const w = this.#worker;
    this.#worker = null;
    this.#flushWaits();
    if (w !== null) void w.terminate().catch(() => undefined);
  }

  // ---- 地図 ----

  async floorMaps(handle: number): Promise<Result<FloorMapList>> {
    const site = this.#siteFor(handle);
    if (site === null) return err('aborted');
    site.maps ??= this.#readMaps(site);
    const pending = site.maps;
    const r = await pending;
    if (!r.ok && site.maps === pending) site.maps = null;
    if (this.#site !== site) return err('aborted');
    return r;
  }

  async #readMaps(site: SiteState): Promise<Result<FloorMapList>> {
    const ids = site.source.datasetViews().filter((d) => d.streamable).map((d) => d.id);
    const pinned = site.pinned === null ? null : pinnedGridmapReader(site.pinned);
    const online = site.offline ? null : onlineGridmapReader(site.source, site.abort.signal);
    // PIN に置き方があればそれを先に使い(取り寄せを省く)、無ければ接続中だけ IVION から読む。
    const reader: GridmapReader = {
      async read(datasetId) {
        const fromPin = pinned === null ? 'notPinned' : await pinned.read(datasetId);
        if (typeof fromPin !== 'string' || online === null) return fromPin;
        return online.read(datasetId);
      },
    };
    try {
      const grid = await readFloorMaps(ids, reader);
      return ok({ ...grid, tiled: [...(await this.#tiledList(site)).values()].map(tiledInfo) });
    } catch (error) {
      return error instanceof IvionError ? { ok: false, error: error.toResultError() } : err('aborted');
    }
  }

  /** カラーの地図の一覧(サイトごとに 1 回。読めなければ空にし、グリッドマップだけで続ける。機能設計 §20.5.5)。 */
  #tiledList(site: SiteState): Promise<ReadonlyMap<number, TiledMapRow>> {
    site.tiled ??= readTiledMapList(site.source, site.pinned, site.offline, site.siteId)
      .then((rows) => new Map(rows.map((r) => [r.id, r])))
      .catch(() => new Map<number, TiledMapRow>());
    return site.tiled;
  }

  // ---- カラーの地図のタイル ----
  async tiledMap(request: TiledMapRequest): Promise<Result<TiledMapTiles>> {
    const site = this.#siteFor(request.handle);
    if (site === null) return err('aborted');
    const rows = await this.#tiledList(site);
    if (this.#site !== site) return err('aborted');
    const row = rows.get(request.mapId);
    if (row === undefined) return err('notFound');
    const held = site.tiles.get(row.id);
    if (held !== undefined) {
      site.tiles.delete(row.id);
      site.tiles.set(row.id, held);
      return ok({ tiles: held });
    }
    let nvr = site.pinned === null ? null : await site.pinned.tiledMap(row.id);
    if (this.#site !== site) return err('aborted');
    if (nvr === null) {
      if (site.offline) return err('offline');
      try {
        nvr = await fetchTiledMap(site.source, row, site.abort.signal);
      } catch (error) {
        if (this.#site !== site || site.abort.signal.aborted) return err('aborted');
        return error instanceof IvionError ? { ok: false, error: error.toResultError() } : err('network');
      }
      if (this.#site !== site) return err('aborted');
    }
    const tiles = splitTiledMap(nvr, row.nodeCount);
    if (tiles === null) return err('skipped', { reason: 'panoCorrupt' });
    site.tiles.set(row.id, tiles);
    while (site.tiles.size > VIEWER_TILED_KEEP) site.tiles.delete(site.tiles.keys().next().value as number);
    return ok({ tiles });
  }
}

/** PanoSourcePort の関数だけを this を保って写す(readApi を差し替えるため)。 */
function pick(source: PanoSourcePort): PanoSourcePort {
  return {
    readApi: (kind) => source.readApi(kind),
    probe: (datasetId, ref) => source.probe(datasetId, ref),
    fetchTo: (datasetId, ref, offset, size, sink, signal) => source.fetchTo(datasetId, ref, offset, size, sink, signal),
    datasetViews: () => source.datasetViews(),
  };
}
