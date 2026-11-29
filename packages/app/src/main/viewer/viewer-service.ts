// パノラマの表示と 2D フロアマップの main の側(詳細設計 §21.3.1、機能設計 §20.4・§20.5.1)。開いたサイトのパノラマの一覧・写真・グリッドマップを返す。
// 一覧は AI のラベル付けと同じ listPanoramas で読み、キャッシュから開いたサイトでは PIN に残した images の本文を同じ関数で読む。
// 写真は .nvr の末尾の目次と段ごとの範囲を、メモリ → PIN の記録 → ディスクキャッシュ → IVION の順に引き、正距円筒の型は段のタイルの本文の列のまま返す
// (renderer がブラウザの画像の復号で並べる。詳細設計 §43.4.2)。キューブの型は今までどおり .nvr の全体を読み、専用の worker(AI のラベル付けと同じ
// pano-worker.mjs の別の 1 本)で正距円筒の JPEG にする(全体はメモリに 2 枚まで)。AI の実行の錠は取らない(閲覧だけなので)。
import type { PanoRequest, PanoResponse } from '../ai/pano-protocol.ts';
import type { PanoWorkerPort } from '../ai/ai-service.ts';
import { NVR_MAX_BYTES, fetchNvr, listPanoramas, type PanoImage, type PanoSourcePort } from '../ai/pano-source.ts';
import { readTileSize } from '../ai/image-decode.ts';
import type { FileProbe } from '../cache/dataset-version.ts';
import type { ByteSink, DataRef, FetchedRange } from '../site-session.ts';
import type { ViewerStats } from '../../shared/test-probe.ts';
import { NVR_HEAD_GUESS_BYTES, type NvrIndex, levelFor, levelRange, parseNvrIndex, sliceRange, splitLevel, tailRange } from './pano-nvr-index.ts';
import { NVR_DEPTH_FIRST, depthMmFromTiles } from '../ai/nvr-depth.ts';
import { err, ok, type Result } from '../../shared/result.ts';
import { VIEW_PANO_WIDTH, type FloorMapList, type TiledMapInfo, type TiledMapRequest, type TiledMapTiles, type ViewPano, type ViewPanoDepth, type ViewPanoDepthRequest, type ViewPanoImage, type ViewPanoImageRequest, type ViewPanoList, type ViewPanoPatch } from '../../shared/viewer-api.ts';
import { IvionError } from '../ivion-client.ts';
import { TILED_FETCH_CONCURRENCY, VIEWER_TILED_KEEP, fetchTiledEntry, readTiledIndex, readTiledMapList, splitTiledMap, tiledInfo, type TiledIndex, type TiledMapRow } from './tiled-map.ts';
import { onlineGridmapReader, pinnedGridmapReader, readFloorMaps, type GridmapFiles, type GridmapReader, type GridmapSource } from './gridmap.ts';

/** メモリに持つ .nvr の全体の数(キューブの型の今と直前)。 */
export const VIEWER_NVR_KEEP = 2;
/** メモリに持つ写真の段の本文の合計の上限(詳細設計 §43.2)。 */
export const VIEWER_PANO_PART_BYTES = 64 * 1024 * 1024;
/** メモリに持つ写真の目次の数。 */
export const VIEWER_PANO_INDEX_KEEP = 256;

/** ディスクキャッシュの範囲の記録の指し方(詳細設計 §43.4.2)。path は storage_file_path・カラーの地図の storage_file_path・グリッドマップのパス。 */
export interface ViewerDiskPart {
  readonly datasetId: number;
  readonly path: string;
  readonly etag: string | null;
  readonly size: number;
  readonly offset: number;
  readonly length: number;
}

/** 普段の表示のディスクキャッシュの口(CacheService.viewerDisk が作る)。pano はパノラマ写真の側、map は点群の側。 */
export interface ViewerDiskStore {
  read(side: 'pano' | 'map', part: ViewerDiskPart): Promise<Uint8Array | null>;
  /** 待たずに書く(書けなければ何もしない)。 */
  write(side: 'pano' | 'map', part: ViewerDiskPart, bytes: Uint8Array): void;
}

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
  /** 普段の表示のディスクキャッシュ(無ければ使わない。詳細設計 §43.4.4)。 */
  readonly disk?: ViewerDiskStore | null;
}

/** Backend(ipc.ts)が呼ぶ口。 */
export interface ViewerBackendHooks {
  siteOpened(site: ViewerOpenSite): void;
  siteClosed(): void;
  sessionLost(): void;
}

export interface ViewerServiceDeps {
  readonly createWorker: () => PanoWorkerPort;
  /**
   * マスクのパノラマのプレビュー(詳細設計 §73.14.2・§73.14.5。MaskServiceBackend.panoPatches)。値があれば、正距円筒は応えに patches として添え、
   * キューブは worker の頼みに replace として渡す(応えは JPEG のまま)。IVION のサイト・覚えていない地点は null(応えも頼みも今と同じ)。
   */
  readonly panoPatches?: (handle: number, imageId: number) => readonly ViewPanoPatch[] | null;
}

interface SiteState extends ViewerOpenSite {
  readonly abort: AbortController;
  list: Promise<Result<{ readonly images: ReadonlyMap<number, PanoImage>; readonly value: ViewPanoList }>> | null;
  maps: Promise<Result<FloorMapList>> | null;
  /** カラーの地図の一覧(地図の ID → 行)。floorMaps が読む。 */
  tiled: Promise<ReadonlyMap<number, TiledMapRow>> | null;
  /** 画像 ID → .nvr の全体(キューブの型。新しいものが後)。 */
  readonly nvr: Map<number, Uint8Array>;
  /** 写真の段の取り寄せ(詳細設計 §43.4.2)。 */
  readonly photo: PhotoState;
  /** 地図の ID → 目次(接続中の階だけ。詳細設計 §37.3.2)。 */
  readonly indexes: Map<number, Promise<Result<TiledIndex>>>;
  /** 地図の ID → 読んだタイル(新しいものが後。VIEWER_TILED_KEEP 階まで)。 */
  readonly tiles: Map<number, Promise<Result<MapTiles>>>;
}

/** 写真の目次(whole は PIN の全体、probe は HEAD の結果。PIN から引いたときは null)。 */
interface PhotoIndex {
  readonly index: NvrIndex;
  readonly whole: Uint8Array | null;
  readonly probe: FileProbe | null;
}

interface PhotoState {
  /** 画像 ID → 目次(読んでいる途中を含む。新しいものが後)。 */
  readonly indexes: Map<number, Promise<Result<PhotoIndex>>>;
  /** 画像 ID → probe(セッションで 1 回)。 */
  readonly probes: Map<number, Promise<FileProbe>>;
  /** `画像 ID|段` → 段の本文(新しく使ったものが後)。 */
  readonly parts: Map<string, Uint8Array>;
  partBytes: number;
  /** `画像 ID|段` → 読んでいる途中。 */
  readonly inflight: Map<string, Promise<Result<Uint8Array>>>;
}

const newPhotoState = (): PhotoState => ({ indexes: new Map(), probes: new Map(), parts: new Map(), partBytes: 0, inflight: new Map() });

const emptyStats = (): ViewerStats => ({ pano: { requests: 0, bytes: 0, memory: 0, pin: 0, disk: 0 }, map: { requests: 0, bytes: 0, memory: 0, pin: 0, disk: 0 } });

/** 1 階の読んだタイル。pinned は PIN のファイルを分けたもの(接続中で PIN に無ければ null)。 */
interface MapTiles {
  readonly pinned: readonly Uint8Array[] | null;
  readonly bytes: Map<number, Uint8Array>;
  readonly inflight: Map<number, Promise<Uint8Array | null>>;
}

const toView = (i: PanoImage): ViewPano => ({ imageId: i.imageId, datasetId: i.datasetId, position: i.position, quaternion: i.quaternion, hidden: i.hidden, floorZ: i.floorZ });

export class ViewerService implements ViewerBackendHooks {
  readonly #deps: ViewerServiceDeps;
  #site: SiteState | null = null;
  #worker: PanoWorkerPort | null = null;
  #requestId = 0;
  readonly #waits = new Map<number, (reply: PanoResponse | null) => void>();
  readonly #stats: ViewerStats = emptyStats();

  constructor(deps: ViewerServiceDeps) {
    this.#deps = deps;
  }

  // ---- サイト(Backend の口) ----

  siteOpened(site: ViewerOpenSite): void {
    this.siteClosed();
    this.#site = { ...site, source: this.#counted(site.source), abort: new AbortController(), list: null, maps: null, tiled: null, nvr: new Map(), photo: newPhotoState(), indexes: new Map(), tiles: new Map() };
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
    this.#site = { ...site, offline: true, abort: new AbortController(), list: null, maps: null, tiled: null, nvr: site.nvr, photo: newPhotoState(), indexes: new Map(), tiles: new Map() };
  }

  /** 通信と引き当ての数(試験の口。サイトを開いても 0 に戻さない。詳細設計 §43.4.2)。 */
  stats(): ViewerStats {
    return { pano: { ...this.#stats.pano }, map: { ...this.#stats.map } };
  }

  /** source の probe と fetchTo を包んで数える(storagePath は写真、それ以外の範囲は地図)。 */
  #counted(source: ViewerSource): ViewerSource {
    const side = (ref: DataRef): ViewerStats['pano'] => ('storagePath' in ref ? this.#stats.pano : this.#stats.map);
    return new Proxy(source, {
      get: (target, prop, receiver) => {
        if (prop === 'probe') {
          return (datasetId: number, ref: DataRef): Promise<FileProbe> => {
            side(ref).requests++;
            return target.probe(datasetId, ref);
          };
        }
        if (prop === 'fetchTo') {
          return async (datasetId: number, ref: DataRef, offset: number, size: number, sink: ByteSink, signal: AbortSignal): Promise<FetchedRange> => {
            const s = side(ref);
            s.requests++;
            const got = await target.fetchTo(datasetId, ref, offset, size, sink, signal);
            s.bytes += got.length;
            return got;
          };
        }
        const value = Reflect.get(target, prop, receiver) as unknown;
        return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value;
      },
    });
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
    const indexed = await this.#photoIndex(site, image);
    if (this.#site !== site) return err('aborted');
    if (!indexed.ok) return indexed;
    if (indexed.value.index.format === 'cubemap') return this.#cubemapImage(site, image, request);
    const level0 = await this.#photoLevel(site, image, indexed.value, 0);
    if (this.#site !== site) return err('aborted');
    if (!level0.ok) return level0;
    const size0 = readTileSize(level0.value[0] ?? new Uint8Array(0));
    if (size0 === null || size0.width !== size0.height || size0.width <= 0) return err('skipped', { reason: 'panoCorrupt' });
    const level = levelFor('equirect', size0.width, VIEW_PANO_WIDTH[request.stage]);
    let tiles = level0.value;
    if (level > 0) {
      const deeper = await this.#photoLevel(site, image, indexed.value, level);
      if (this.#site !== site) return err('aborted');
      if (!deeper.ok) return deeper;
      const size = readTileSize(deeper.value[0] ?? new Uint8Array(0));
      if (size === null || size.width !== size0.width * 2 ** level || size.height !== size.width) return err('skipped', { reason: 'panoCorrupt' });
      tiles = deeper.value;
    }
    const tile = size0.width * 2 ** level;
    const value: ViewPanoImage = { kind: 'tiles', level, columns: 8, rows: 4, tileWidth: tile, tileHeight: tile, tiles: tiles.map((t) => t.slice()) };
    // マスクのプレビュー(§73.14.2)は、どの段にも一番細かい段のタイルのまま添える(レンダラが段の大きさに縮めて描く)。
    const patches = this.#deps.panoPatches?.(request.handle, request.imageId) ?? null;
    return ok(patches === null || patches.length === 0 ? value : { ...value, patches });
  }

  /**
   * キューブの型: 今までどおり .nvr の全体を引き、worker で正距円筒の JPEG にする。
   * マスクのプレビュー(§73.14.5)を覚えている地点は、どの段でも一番細かい段の差し替えを worker へ渡す。
   */
  async #cubemapImage(site: SiteState, image: PanoImage, request: ViewPanoImageRequest): Promise<Result<ViewPanoImage>> {
    const nvr = await this.#nvrOf(site, image);
    if (this.#site !== site) return err('aborted');
    if (!nvr.ok) return nvr;
    const patches = this.#deps.panoPatches?.(request.handle, request.imageId) ?? null;
    const reply = await this.#decode(nvr.value, VIEW_PANO_WIDTH[request.stage], patches);
    if (this.#site !== site || reply === null) return err('aborted');
    if (reply.type !== 'viewPano') return err('skipped', { reason: 'panoCorrupt' });
    return ok({ kind: 'jpeg', level: null, jpeg: reply.jpeg, width: reply.width, height: reply.height });
  }

  /** 目次: メモリ → PIN の全体 → (接続中)probe → ディスクキャッシュの末尾 → IVION の末尾と先頭(同時)。失敗は持ち越さない。 */
  #photoIndex(site: SiteState, image: PanoImage): Promise<Result<PhotoIndex>> {
    const { indexes } = site.photo;
    const held = indexes.get(image.imageId);
    if (held !== undefined) {
      indexes.delete(image.imageId);
      indexes.set(image.imageId, held);
      return held;
    }
    const pending = this.#readPhotoIndex(site, image);
    indexes.set(image.imageId, pending);
    while (indexes.size > VIEWER_PANO_INDEX_KEEP) indexes.delete(indexes.keys().next().value as number);
    void pending.then((r) => {
      if (!r.ok && indexes.get(image.imageId) === pending) indexes.delete(image.imageId);
    });
    return pending;
  }

  async #readPhotoIndex(site: SiteState, image: PanoImage): Promise<Result<PhotoIndex>> {
    const whole = site.pinned === null ? null : await site.pinned.pano(image.imageId);
    if (whole !== null) {
      const index = parseNvrIndex(whole, whole.byteLength);
      return index === null ? err('skipped', { reason: 'panoCorrupt' }) : ok({ index, whole, probe: null });
    }
    if (site.offline) return err('offline');
    const signal = site.abort.signal;
    const ref = { storagePath: image.storagePath };
    try {
      const probe = await this.#photoProbe(site, image);
      if (signal.aborted) return err('aborted');
      if (!Number.isSafeInteger(probe.size) || probe.size <= 0 || probe.size > NVR_MAX_BYTES) return err('skipped', { reason: 'panoCorrupt' });
      const tail = tailRange(probe.size);
      const part = (r: { offset: number; length: number }): ViewerDiskPart => ({ datasetId: image.datasetId, path: image.storagePath, etag: probe.etag, size: probe.size, offset: r.offset, length: r.length });
      const disk = site.disk ?? null;
      const tailBytes = disk === null ? null : await disk.read('pano', part(tail));
      if (tailBytes !== null && tailBytes.byteLength === tail.length) this.#stats.pano.disk++;
      else {
        // 末尾と先頭(段 0 の当て推量)を同時に読む。
        const head = { offset: 0, length: Math.min(probe.size, NVR_HEAD_GUESS_BYTES) };
        const [t, h] = await Promise.all([readRange(site.source, image.datasetId, ref, tail, signal), readRange(site.source, image.datasetId, ref, head, signal)]);
        const index = parseNvrIndex(t, probe.size);
        if (index === null) return err('skipped', { reason: 'panoCorrupt' });
        disk?.write('pano', part(tail), t);
        // 先頭で全体を読めた(小さいファイル)ときは、キューブの型の全体の読みに回す。
        if (h.byteLength === probe.size) this.#holdNvr(site, image.imageId, h);
        const range0 = levelRange(index, 0);
        const level0 = sliceRange({ offset: 0, bytes: h }, range0);
        if (level0 !== null) {
          this.#putPart(site, image.imageId, 0, level0.slice());
          disk?.write('pano', part(range0), level0.slice());
        }
        return ok({ index, whole: null, probe });
      }
      const index = parseNvrIndex(tailBytes, probe.size);
      return index === null ? err('skipped', { reason: 'panoCorrupt' }) : ok({ index, whole: null, probe });
    } catch (error) {
      return skipOf(error, signal);
    }
  }

  /** probe(大きさと ETag)はセッションでパノラマごとに 1 回(失敗は持ち越さない)。 */
  #photoProbe(site: SiteState, image: PanoImage): Promise<FileProbe> {
    const { probes } = site.photo;
    const held = probes.get(image.imageId);
    if (held !== undefined) return held;
    const pending = site.source.probe(image.datasetId, { storagePath: image.storagePath });
    probes.set(image.imageId, pending);
    pending.catch(() => {
      if (probes.get(image.imageId) === pending) probes.delete(image.imageId);
    });
    return pending;
  }

  /** 段の本文のタイルの列: メモリ → PIN の全体の切り出し → ディスクキャッシュ → IVION の範囲の要求。読めたらメモリとディスクキャッシュへ置く。 */
  async #photoLevel(site: SiteState, image: PanoImage, indexed: PhotoIndex, level: number): Promise<Result<Uint8Array[]>> {
    const key = `${image.imageId}|${level}`;
    const { parts, inflight } = site.photo;
    const range = levelRange(indexed.index, level);
    const split = (bytes: Uint8Array): Result<Uint8Array[]> => {
      const tiles = splitLevel(indexed.index, level, bytes);
      return tiles === null ? err('skipped', { reason: 'panoCorrupt' }) : ok(tiles);
    };
    const held = parts.get(key);
    if (held !== undefined) {
      parts.delete(key);
      parts.set(key, held);
      this.#stats.pano.memory++;
      return split(held);
    }
    if (indexed.whole !== null) {
      const bytes = sliceRange({ offset: 0, bytes: indexed.whole }, range);
      if (bytes === null) return err('skipped', { reason: 'panoCorrupt' });
      this.#stats.pano.pin++;
      return split(bytes);
    }
    let running = inflight.get(key);
    if (running === undefined) {
      running = this.#fetchLevel(site, image, indexed, range, level);
      inflight.set(key, running);
      const mine = running;
      void mine.finally(() => {
        if (inflight.get(key) === mine) inflight.delete(key);
      });
    }
    const r = await running;
    return r.ok ? split(r.value) : r;
  }

  async #fetchLevel(site: SiteState, image: PanoImage, indexed: PhotoIndex, range: { offset: number; length: number }, level: number): Promise<Result<Uint8Array>> {
    const probe = indexed.probe!;
    const part: ViewerDiskPart = { datasetId: image.datasetId, path: image.storagePath, etag: probe.etag, size: probe.size, offset: range.offset, length: range.length };
    const disk = site.disk ?? null;
    const cached = disk === null ? null : await disk.read('pano', part);
    if (cached !== null && cached.byteLength === range.length) {
      this.#stats.pano.disk++;
      this.#putPart(site, image.imageId, level, cached);
      return ok(cached);
    }
    if (site.offline) return err('offline');
    const signal = site.abort.signal;
    try {
      const bytes = await readRange(site.source, image.datasetId, { storagePath: image.storagePath }, range, signal);
      this.#putPart(site, image.imageId, level, bytes);
      disk?.write('pano', part, bytes);
      return ok(bytes);
    } catch (error) {
      return skipOf(error, signal);
    }
  }

  /** 段の本文をメモリへ置く(合計 VIEWER_PANO_PART_BYTES を超えたら古いものから捨てる)。 */
  #putPart(site: SiteState, imageId: number, level: number, bytes: Uint8Array): void {
    const photo = site.photo;
    const key = `${imageId}|${level}`;
    const old = photo.parts.get(key);
    if (old !== undefined) {
      photo.parts.delete(key);
      photo.partBytes -= old.byteLength;
    }
    photo.parts.set(key, bytes);
    photo.partBytes += bytes.byteLength;
    while (photo.partBytes > VIEWER_PANO_PART_BYTES && photo.parts.size > 1) {
      const [k, v] = photo.parts.entries().next().value as [string, Uint8Array];
      photo.parts.delete(k);
      photo.partBytes -= v.byteLength;
    }
  }

  /**
   * 奥行きの画像(詳細設計 §21.4.16)。写真と同じ目次から奥行きの段(エントリ 128〜159。段 4 の範囲)だけを、写真の段と同じ順
   * (メモリ → PIN → ディスクキャッシュ → IVION の範囲の要求。詳細設計 §43.4.2)で引くので、PIN したサイトはオフラインでも読める。
   * 奥行きの段は main の中で PNG を解いて mm の並びにする(1,024 × 512 で 1 MB)。奥行きの段の無い .nvr(キューブの型を含む)は null。
   */
  async panoDepth(request: ViewPanoDepthRequest): Promise<Result<ViewPanoDepth | null>> {
    const site = this.#siteFor(request.handle);
    if (site === null) return err('aborted');
    const listed = await this.#list(site);
    if (this.#site !== site) return err('aborted');
    if (!listed.ok) return listed;
    const image = listed.value.images.get(request.imageId);
    if (image === undefined) return err('notFound');
    const indexed = await this.#photoIndex(site, image);
    if (this.#site !== site) return err('aborted');
    if (!indexed.ok) return indexed;
    if (indexed.value.index.format !== 'equirect') return ok(null);
    const tiles = await this.#photoLevel(site, image, indexed.value, NVR_DEPTH_FIRST / 32);
    if (this.#site !== site) return err('aborted');
    if (!tiles.ok) return tiles;
    return ok(depthMmFromTiles(tiles.value));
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
    this.#holdNvr(site, image.imageId, bytes);
    return ok(bytes);
  }

  /** .nvr の全体をメモリへ(VIEWER_NVR_KEEP 枚まで。古いものから捨てる)。 */
  #holdNvr(site: SiteState, imageId: number, bytes: Uint8Array): void {
    site.nvr.delete(imageId);
    site.nvr.set(imageId, bytes);
    while (site.nvr.size > VIEWER_NVR_KEEP) site.nvr.delete(site.nvr.keys().next().value as number);
  }

  /**
   * worker で復号する(.nvr は写しを渡す。持っている .nvr を手放さないため)。worker が落ちた・止めたら null。
   * patches が空でなければ、その写しを replace として渡す(覚えは後の段でも使うので手放さない。§73.14.5)。null・空なら replace の鍵を持たない。
   */
  #decode(nvr: Uint8Array, width: number, patches: readonly ViewPanoPatch[] | null = null): Promise<PanoResponse | null> {
    const worker = this.#ensureWorker();
    const requestId = ++this.#requestId;
    const copy = nvr.slice();
    const replace = patches === null || patches.length === 0 ? null : patches.map((p) => ({ region: p.region, bytes: p.bytes.slice() }));
    const message: PanoRequest = { type: 'viewPano', generation: 0, requestId, nvr: copy, width, ...(replace === null ? {} : { replace }) };
    const transfer = [copy.buffer as ArrayBuffer, ...(replace ?? []).map((p) => p.bytes.buffer as ArrayBuffer)];
    return new Promise((resolve) => {
      this.#waits.set(requestId, resolve);
      worker.postMessage(message, transfer);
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
    const online = site.offline ? null : onlineGridmapReader(site.source, site.abort.signal, this.#mapDisk(site));
    // PIN に置き方があればそれを先に使い(取り寄せを省く)、無ければ接続中だけ IVION から読む。
    const reader: GridmapReader = {
      async read(datasetId) {
        const fromPin = pinned === null ? 'notPinned' : await pinned.read(datasetId);
        if (typeof fromPin !== 'string' || online === null) return fromPin;
        return online.read(datasetId);
      },
    };
    try {
      return ok(await readFloorMaps(ids, reader));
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

  /** カラーの地図の諸元の列(機能設計 §37.3)。接続中は、返す前に全階の目次の読みを始める(待たない)。 */
  async tiledMaps(handle: number): Promise<Result<readonly TiledMapInfo[]>> {
    const site = this.#siteFor(handle);
    if (site === null) return err('aborted');
    const rows = await this.#tiledList(site);
    if (this.#site !== site) return err('aborted');
    if (!site.offline) for (const row of rows.values()) void this.#index(site, row);
    return ok([...rows.values()].map(tiledInfo));
  }

  /** 目次(接続中だけ)。通信の失敗は持ち越さない(次の要求で読み直す)。 */
  #index(site: SiteState, row: TiledMapRow): Promise<Result<TiledIndex>> {
    const held = site.indexes.get(row.id);
    if (held !== undefined) return held;
    const pending = (async (): Promise<Result<TiledIndex>> => {
      try {
        const index = await readTiledIndex(site.source, row, site.abort.signal, this.#mapDisk(site));
        return index === null ? err('skipped', { reason: 'panoCorrupt' }) : ok(index);
      } catch (error) {
        if (site.abort.signal.aborted) return err('aborted');
        return error instanceof IvionError ? { ok: false, error: error.toResultError() } : err('network');
      }
    })();
    site.indexes.set(row.id, pending);
    void pending.then((r) => {
      if (!r.ok && r.error.kind !== 'skipped' && site.indexes.get(row.id) === pending) site.indexes.delete(row.id);
    });
    return pending;
  }

  /** 階の読んだタイルの入れ物(PIN にファイルがあれば分けて持つ。オフラインで PIN に無ければ offline)。 */
  #mapTiles(site: SiteState, row: TiledMapRow): Promise<Result<MapTiles>> {
    const held = site.tiles.get(row.id);
    if (held !== undefined) {
      site.tiles.delete(row.id);
      site.tiles.set(row.id, held);
      return held;
    }
    const pending = (async (): Promise<Result<MapTiles>> => {
      const nvr = site.pinned === null ? null : await site.pinned.tiledMap(row.id);
      if (nvr !== null) {
        const entries = splitTiledMap(nvr, row.nodeCount);
        return entries === null ? err('skipped', { reason: 'panoCorrupt' }) : ok({ pinned: entries, bytes: new Map(), inflight: new Map() });
      }
      return site.offline ? err('offline') : ok({ pinned: null, bytes: new Map(), inflight: new Map() });
    })();
    site.tiles.set(row.id, pending);
    while (site.tiles.size > VIEWER_TILED_KEEP) site.tiles.delete(site.tiles.keys().next().value as number);
    void pending.then((r) => {
      if (!r.ok && site.tiles.get(row.id) === pending) site.tiles.delete(row.id);
    });
    return pending;
  }

  /** 求めたノードのタイル(詳細設計 §37.3.2)。PIN はファイルから、接続中は目次のエントリを範囲の要求で(同時 TILED_FETCH_CONCURRENCY まで)。読めたノードだけを返す。 */
  async tiledMap(request: TiledMapRequest): Promise<Result<TiledMapTiles>> {
    const site = this.#siteFor(request.handle);
    if (site === null) return err('aborted');
    const rows = await this.#tiledList(site);
    if (this.#site !== site) return err('aborted');
    const row = rows.get(request.mapId);
    if (row === undefined) return err('notFound');
    const held = await this.#mapTiles(site, row);
    if (this.#site !== site) return err('aborted');
    if (!held.ok) return held;
    const tiles = held.value;
    const nodes = request.nodes.filter((k) => k < row.nodeCount);
    if (tiles.pinned !== null) {
      const pinned = tiles.pinned;
      this.#stats.map.pin += nodes.length;
      return ok({ tiles: nodes.map((node) => ({ node, png: pinned[node]! })) });
    }
    const index = await this.#index(site, row);
    if (this.#site !== site) return err('aborted');
    if (!index.ok) return index;
    const got = new Map<number, Uint8Array>();
    let next = 0;
    const lane = async (): Promise<void> => {
      while (next < nodes.length) {
        const node = nodes[next++]!;
        const png = await this.#entry(site, row, tiles, index.value, node);
        if (png !== null) got.set(node, png);
      }
    };
    await Promise.all(Array.from({ length: Math.min(TILED_FETCH_CONCURRENCY, nodes.length) }, lane));
    if (this.#site !== site || site.abort.signal.aborted) return err('aborted');
    return ok({ tiles: nodes.filter((k) => got.has(k)).map((node) => ({ node, png: got.get(node)! })) });
  }

  /** 地図のディスクキャッシュの口(無ければ null。引けたら数える)。 */
  #mapDisk(site: SiteState): { readonly store: ViewerDiskStore; hit(): void } | null {
    const store = site.disk ?? null;
    return store === null ? null : { store, hit: () => void this.#stats.map.disk++ };
  }

  /** 1 つのエントリ(読んだもの → 読んでいる途中 → ディスクキャッシュ → IVION)。読めなければ null。 */
  #entry(site: SiteState, row: TiledMapRow, tiles: MapTiles, index: TiledIndex, node: number): Promise<Uint8Array | null> {
    const have = tiles.bytes.get(node);
    if (have !== undefined) {
      this.#stats.map.memory++;
      return Promise.resolve(have);
    }
    const running = tiles.inflight.get(node);
    if (running !== undefined) return running;
    const pending = fetchTiledEntry(site.source, row, index, node, site.abort.signal, this.#mapDisk(site)).then(
      (png) => {
        tiles.bytes.set(node, png);
        return png;
      },
      () => null,
    );
    tiles.inflight.set(node, pending);
    void pending.finally(() => tiles.inflight.delete(node));
    return pending;
  }
}

/** 範囲 [offset, offset + length) を読む(長さが合わなければ invalid)。 */
async function readRange(source: Pick<PanoSourcePort, 'fetchTo'>, datasetId: number, ref: DataRef, range: { readonly offset: number; readonly length: number }, signal: AbortSignal): Promise<Uint8Array> {
  const bytes = new Uint8Array(range.length);
  let at = 0;
  const sink: ByteSink = {
    async write(chunk) {
      if (at + chunk.byteLength > range.length) throw new IvionError('invalid', { reason: 'length' });
      bytes.set(chunk, at);
      at += chunk.byteLength;
    },
    async reset() {
      at = 0;
    },
  };
  const got = await source.fetchTo(datasetId, ref, range.offset, range.length, sink, signal);
  if (got.length !== range.length || at !== range.length) throw new IvionError('invalid', { reason: 'length' });
  return bytes;
}

/** 取得の失敗をパノラマを読めない理由へ(fetchNvr と同じ分類。取り消しは aborted)。 */
function skipOf(error: unknown, signal: AbortSignal): Result<never> {
  if (signal.aborted || (error instanceof IvionError && error.kind === 'aborted')) return err('aborted');
  if (error instanceof IvionError) {
    if (error.kind === 'notFound') return err('skipped', { reason: 'panoNotFound' });
    if (error.kind === 'invalid' || error.kind === 'unsupported') return err('skipped', { reason: 'panoCorrupt' });
  }
  return err('skipped', { reason: 'panoNetwork' });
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
