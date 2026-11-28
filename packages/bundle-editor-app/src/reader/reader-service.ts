// 読み取りプロセスの本体(詳細設計 §3.10・§4.21)。口の抽象を受け、Electron に依存しない(Node の MessageChannel で試す)。
// 要求ごとにちょうど 1 回応答する(取り消した要求にも ABORTED で応答する)。
import { basename, resolve } from 'node:path';
import { Bundle, BundleEditorError, ERROR_CODES, type DatasetInfo, type NvrArchive, type PanoramaInfo } from '@bundle-editor/core';
import { markerCandidates } from '../shared/floors.ts';
import type { PanoFormat } from '../shared/pano-geometry.ts';
import {
  APP_ERROR_CODES,
  APP_WARNING_CODES,
  type FromReader,
  type MapAssets,
  type TopViewAssets,
  type MaskServiceLaunch,
  type OpTypes,
  type PanoDepthImage,
  type PanoTile,
  type RequestMessage,
  type SiteMapTile,
  type ToReader,
} from '../shared/protocol.ts';
import type { BundleSummary, ProtocolError, SummaryPanorama } from '../shared/summary.ts';
import { CloudStore } from './cloud-store.ts';
import { AppError, aborted, toProtocolError } from './errors.ts';
import { readMapAssets, readMapYaml } from './map-assets.ts';
import { MaskServiceHost, spawnMaskChild, type MaskSpawn } from './mask-service-host.ts';
import { DepthLookup, isMarkerVisible } from './occlusion.ts';
import { OverlapHost, spawnOverlapWorker, type OverlapHostOptions } from './overlap-host.ts';
import { NO_OVERLAP_JUDGE } from './overlap-marks.ts';
import { projectOpen, projectProbe, projectSave, type BundleIdentity } from './project-ops.ts';
import { readThumbsCache, writeThumbsCache } from './thumbs-cache.ts';
import { NvrCache } from './nvr-cache.ts';
import { Scheduler, SerialQueue } from './scheduler.ts';
import { readSiteModel } from './site-model.ts';
import { SiteMapStore, siteMapCacheSize, loadSiteMapEntries, readSiteMaps } from './site-map.ts';
import { buildSummary } from './summary-builder.ts';
import { TopViewHost, spawnTopViewWorker, type TopViewSpawn } from './top-view-host.ts';
import { topViewFloorZ } from './top-view.ts';
import { WorkDir } from './work-dir.ts';

/** 口の抽象(送る・受ける)。 */
export interface ReaderPort {
  send(message: FromReader): void;
  onMessage(listener: (message: ToReader) => void): void;
}

export interface ReaderServiceOptions {
  readonly workDir?: WorkDir;
  readonly scheduler?: Scheduler;
  /**
   * マスクのヘルパーの起こし方(init の maskService。null は Node が使えない)。省けばマスクの op は MASK_SERVICE_UNAVAILABLE で応え、
   * 状態も知らせない(閲覧だけの試験の口)。
   */
  readonly maskService?: MaskServiceLaunch | null;
  /** ヘルパーを起こす口(既定は child_process の spawn)。 */
  readonly spawn?: MaskSpawn;
  /** 重なりの整理の worker を起こす口(既定は worker スレッド)。 */
  readonly overlapSpawn?: OverlapHostOptions['spawn'];
  /** 上面図の worker を起こす口(既定は worker スレッド)。 */
  readonly topViewSpawn?: TopViewSpawn;
}

/** マスクの op(Scheduler の列に入れず MaskServiceHost へ回す。§3.13)。 */
const MASK_OPS = new Set(['maskOverlay', 'maskPreview', 'maskCount', 'maskCheckOutput', 'maskCloudPreview']);

interface OpenState {
  readonly bundle: Bundle;
  readonly summary: BundleSummary;
  readonly byKey: ReadonlyMap<string, { readonly dataset: DatasetInfo; readonly panorama: PanoramaInfo; readonly summary: SummaryPanorama }>;
  readonly nvrs: NvrCache;
  readonly clouds: CloudStore;
  readonly siteMaps: SiteMapStore;
}

/** 画像のエントリの MIME(先頭の印)。 */
export function tileMime(bytes: Uint8Array): PanoTile['mime'] | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (
    bytes.length >= 12 &&
    String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF' &&
    String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

const IMAGE_PER_LEVEL = { equirect: 32, cubemap: 48 } as const satisfies Record<PanoFormat, number>;
/** 画像の段の数(段 0〜3)。 */
const IMAGE_LEVELS = 4;
/** 段・区画が整数で 0 ≦ v < n か。 */
const inRange = (v: number, n: number): boolean => Number.isInteger(v) && v >= 0 && v < n;

export class ReaderService {
  readonly #port: ReaderPort;
  readonly #workDir: WorkDir;
  readonly #scheduler: Scheduler;
  readonly #maskService: MaskServiceLaunch | null | undefined;
  readonly #spawn: MaskSpawn;
  #mask: MaskServiceHost | null = null;
  readonly #overlapSpawn: OverlapHostOptions['spawn'];
  /** 重なりの整理(overlapStart で作る。§4.73)。 */
  #overlap: OverlapHost | null = null;
  readonly #topView: TopViewHost;
  /** 上面図を 1 つずつ作る列(Scheduler の map の枠を持たない。§4.75.7)。 */
  readonly #topViewQueue = new SerialQueue();
  readonly #prepareQueue = new SerialQueue();
  /** 応答を待つ要求。 */
  readonly #pending = new Set<number>();
  #openReceived = false;
  #state: OpenState | null = null;
  /** 深度を控えている地点(今の地点の分だけ)。 */
  #depth: { readonly key: string; readonly lookup: DepthLookup } | null = null;
  /** 置き換えられた prefetch の印。 */
  #prefetchGeneration = 0;

  constructor(port: ReaderPort, options: ReaderServiceOptions = {}) {
    this.#port = port;
    this.#workDir = options.workDir ?? new WorkDir();
    this.#scheduler = options.scheduler ?? new Scheduler();
    this.#maskService = options.maskService;
    this.#spawn = options.spawn ?? spawnMaskChild;
    this.#overlapSpawn = options.overlapSpawn ?? spawnOverlapWorker;
    this.#topView = new TopViewHost(options.topViewSpawn ?? spawnTopViewWorker);
    port.onMessage((message) => this.#handle(message));
  }

  /**
   * 止める前の後片付け(マスクのヘルパーと重なりの整理を止め、点群の記述子を閉じ、作業領域を消し、bundle を閉じる)。
   * ヘルパーが bundle を開いたまま Windows で残らないよう、ヘルパーを先に止める(§4.28)。
   */
  async shutdown(): Promise<void> {
    await this.#mask?.shutdown();
    await this.#overlap?.shutdown();
    await this.#topView.shutdown();
    await this.#state?.clouds.close();
    await this.#workDir.dispose();
    await this.#state?.bundle.close();
  }

  /** マスクのヘルパーの pid(試験用の口)。 */
  maskServicePid(): number | null {
    return this.#mask?.pid ?? null;
  }

  /** マスクのヘルパーを kill する(試験用の口)。 */
  killMaskService(): boolean {
    return this.#mask?.kill() ?? false;
  }

  #handle(message: ToReader): void {
    if (message.t === 'cancel') {
      if (!this.#pending.has(message.id)) return;
      this.#scheduler.cancel(message.id);
      this.#mask?.cancel(message.id);
      this.#fail(message.id, aborted());
      return;
    }
    this.#pending.add(message.id);
    this.#dispatch(message).then(
      (value) => this.#ok(message.id, value),
      (error: unknown) => this.#fail(message.id, error),
    );
  }

  #ok(id: number, value: unknown): void {
    if (!this.#pending.delete(id)) return;
    this.#port.send({ t: 'res', id, ok: true, value });
  }

  #fail(id: number, error: unknown): void {
    if (!this.#pending.delete(id)) return;
    this.#port.send({ t: 'res', id, ok: false, error: toProtocolError(error) });
  }

  #warn(code: string, params: Record<string, unknown>): void {
    this.#port.send({ t: 'warning', code, params });
  }

  #open(): OpenState {
    if (this.#state === null) throw new AppError(APP_ERROR_CODES.NOT_OPEN);
    return this.#state;
  }

  async #dispatch(m: RequestMessage): Promise<unknown> {
    if (MASK_OPS.has(m.op)) {
      this.#open();
      if (this.#mask === null) throw new AppError(APP_ERROR_CODES.MASK_SERVICE_UNAVAILABLE);
      return this.#mask.request(m.id, m.op as 'maskOverlay', m.args);
    }
    switch (m.op) {
      case 'open':
        return this.#openBundle(m.id, (m.args as OpTypes['open']['args']).path);
      case 'projectProbe':
        return projectProbe(this.#identity());
      case 'projectOpen':
        return projectOpen((m.args as OpTypes['projectOpen']['args']).path, this.#identity());
      case 'projectSave':
        return projectSave(m.args as OpTypes['projectSave']['args']);
      case 'thumbsRead':
        return readThumbsCache((m.args as OpTypes['thumbsRead']['args']).projectPath, this.#identity());
      case 'thumbsSave': {
        const args = m.args as OpTypes['thumbsSave']['args'];
        return writeThumbsCache(args.projectPath, this.#identity(), args.entries);
      }
      case 'cloudPrepare': {
        const state = this.#open();
        const args = m.args as OpTypes['cloudPrepare']['args'];
        return this.#prepareQueue.run(() => state.clouds.prepare(args.dataset));
      }
      case 'topViewMap': {
        const state = this.#open();
        const { dataset } = m.args as OpTypes['topViewMap']['args'];
        return this.#topViewQueue.run(() => this.#topViewMap(state, dataset));
      }
      case 'overlapStart':
        // 応答を待たせない(準備と数えは裏で進む)。
        void this.#overlapHost().start();
        return undefined;
      case 'overlapHidden':
        return this.#overlapHost().setHidden((m.args as OpTypes['overlapHidden']['args']).datasets);
      case 'overlapSave':
        return this.#overlapHost().save((m.args as OpTypes['overlapSave']['args']).projectPath);
      case 'prefetch':
        return this.#prefetch(m.id, (m.args as OpTypes['prefetch']['args']).panos);
      default: {
        const state = this.#open();
        return this.#scheduler.submit(m.id, m.priority, () => this.#run(state, m));
      }
    }
  }

  async #run(state: OpenState, m: RequestMessage): Promise<unknown> {
    switch (m.op) {
      case 'panoLevel': {
        const args = m.args as OpTypes['panoLevel']['args'];
        return this.#panoLevel(state, args.pano, args.level, args.regions);
      }
      case 'markers':
        return this.#markers(state, (m.args as OpTypes['markers']['args']).pano);
      case 'panoDepth':
        return this.#panoDepth(state, (m.args as OpTypes['panoDepth']['args']).pano);
      case 'cloudNode': {
        const args = m.args as OpTypes['cloudNode']['args'];
        return state.clouds.node(args.dataset, args.node, this.#overlap ?? NO_OVERLAP_JUDGE);
      }
      case 'overlapMarks': {
        const args = m.args as OpTypes['overlapMarks']['args'];
        return state.clouds.overlapMarks(args.dataset, args.node, this.#overlap ?? NO_OVERLAP_JUDGE);
      }
      case 'mapAssets': {
        const ds = state.bundle.datasets[(m.args as OpTypes['mapAssets']['args']).dataset];
        return ds === undefined ? null : readMapAssets(state.bundle, ds);
      }
      case 'siteMapTiles': {
        const args = m.args as OpTypes['siteMapTiles']['args'];
        return this.#siteMapTiles(state, args.floor, args.nodes);
      }
      default:
        throw new BundleEditorError(ERROR_CODES.INTERNAL, { message: `知らない op: ${m.op}` });
    }
  }

  #overlapHost(): OverlapHost {
    const state = this.#open();
    const summaries = state.summary.datasets;
    this.#overlap ??= new OverlapHost({
      bundlePath: state.bundle.path,
      floors: state.summary.floors.map((f) => ({ zMin: f.zMin, zMax: f.zMax, polygon: f.polygon })),
      source: { fileName: basename(state.bundle.path), size: state.bundle.reader.fileSize, serial: state.bundle.site.serial },
      datasetCount: state.bundle.datasets.length,
      clouds: state.bundle.datasets
        .filter((d) => d.cloud !== null)
        .map((d) => ({ position: d.position, rotation: summaries[d.position]!.rotation, translation: summaries[d.position]!.translation })),
      prepare: (position) => this.#prepareQueue.run(() => state.clouds.source(position)),
      send: (message) => this.#port.send(message),
      warn: (code, params) => this.#warn(code, params),
      spawn: this.#overlapSpawn,
    });
    return this.#overlap;
  }

  #identity(): BundleIdentity {
    const state = this.#open();
    return {
      path: state.bundle.path,
      fileName: basename(state.bundle.path),
      size: state.bundle.reader.fileSize,
      serial: state.bundle.site.serial,
    };
  }

  async #openBundle(id: number, path: string): Promise<BundleSummary> {
    if (this.#openReceived) throw new BundleEditorError(ERROR_CODES.INTERNAL, { message: 'open は 1 プロセスで 1 回だけ' });
    this.#openReceived = true;
    this.#port.send({ t: 'progress', id, phase: 'zip', done: 0, total: 1 });
    const bundle = await Bundle.open(path);
    try {
      this.#port.send({ t: 'progress', id, phase: 'structure', done: bundle.datasets.length, total: bundle.datasets.length });
      const warnings: ProtocolError[] = [];
      const site = await readSiteModel(bundle);
      if (site.warning !== null) warnings.push(site.warning);
      const siteMaps = await readSiteMaps(bundle, site.floors);
      warnings.push(...siteMaps.warnings);
      const floors = site.floors.map((f, i) => ({ ...f.floor, siteMap: siteMaps.maps[i]! }));
      const maps = new Map<number, boolean>();
      for (const ds of bundle.datasets) {
        const yaml = await readMapYaml(bundle, ds);
        if (yaml === 'unreadable') warnings.push({ code: APP_WARNING_CODES.MAP_UNREADABLE, params: { dataset: ds.folder } });
        maps.set(ds.position, typeof yaml === 'object');
      }
      const summary = buildSummary(bundle, { floors, maps, warnings });
      const byKey = new Map<string, { dataset: DatasetInfo; panorama: PanoramaInfo; summary: SummaryPanorama }>();
      let i = 0;
      for (const ds of bundle.datasets) {
        for (const panorama of ds.panoramas) {
          const s = summary.panoramas[i++]!;
          byKey.set(s.key, { dataset: ds, panorama, summary: s });
        }
      }
      // 呼び手(#pano・#prefetch)が鍵を byKey で確かめてから引くので、知らない鍵はここへ来ない。
      const nvrs = new NvrCache((key) => {
        const hit = byKey.get(key)!;
        return bundle.openPanoramaNvr(hit.dataset, hit.panorama);
      });
      const clouds = new CloudStore(bundle, this.#workDir, (code, params) => this.#warn(code, params));
      // サイト地図の nvr は要約が siteMap を持つ階だけに求められる(#siteMapTiles が確かめる)ので、エントリは必ずある。
      const siteMapStore = new SiteMapStore((floor) => loadSiteMapEntries(bundle, siteMaps.entries[floor]!, floors[floor]!.siteMap!.nodeCount), siteMapCacheSize(floors));
      this.#state = { bundle, summary, byKey, nvrs, clouds, siteMaps: siteMapStore };
      this.#startMaskService(bundle, byKey);
      return summary;
    } catch (error) {
      await bundle.close();
      throw error;
    }
  }

  /** open の成功の直後にマスクのヘルパーを起こす(閲覧の最初の表示と並べる。§4.28)。 */
  #startMaskService(bundle: Bundle, byKey: OpenState['byKey']): void {
    if (this.#maskService === undefined) return;
    const panos = [...byKey.values()]
      .filter((hit) => hit.panorama.nvrEntry !== null)
      .map((hit) => ({
        key: hit.summary.key,
        dataset: hit.dataset.folder,
        index: hit.panorama.index,
        format: hit.dataset.panoramaFormat,
        position: hit.summary.position,
      }));
    this.#mask = new MaskServiceHost({
      launch: this.#maskService,
      bundlePath: resolve(bundle.path),
      panos,
      send: (message) => this.#port.send(message),
      spawn: this.#spawn,
    });
    this.#mask.start();
  }

  #pano(state: OpenState, key: string) {
    const hit = state.byKey.get(key);
    if (hit === undefined) throw new BundleEditorError(ERROR_CODES.INTERNAL, { message: `知らない地点: ${key}` });
    return hit;
  }

  async #panoLevel(state: OpenState, key: string, level: number, regions: readonly number[] | null): Promise<PanoTile[]> {
    const hit = this.#pano(state, key);
    const archive = await state.nvrs.get(key);
    const perLevel = IMAGE_PER_LEVEL[archive.format];
    const list = regions ?? Array.from({ length: perLevel }, (_, m) => m);
    // 段と区画を別々に確かめる(段 0・区画 32 が段 1・区画 0 を指さないように。§3.10)。
    if (!inRange(level, IMAGE_LEVELS)) throw new BundleEditorError(ERROR_CODES.INTERNAL, { message: `段が範囲外: ${level}` });
    const outside = list.find((region) => !inRange(region, perLevel));
    if (outside !== undefined) throw new BundleEditorError(ERROR_CODES.INTERNAL, { message: `区画が範囲外: ${level} ${outside}` });
    return list.map((region) => {
      const k = level * perLevel + region;
      // nvr の画像のエントリは段 4 つ分そろう(数の違う nvr は NvrArchive が NVR_TYPE で拒む)。
      const entry = archive.entries[k]!;
      // nvr 全体の view を送らないよう写す。
      const bytes = new Uint8Array(entry.data);
      const mime = tileMime(bytes);
      if (mime === null) {
        // nvr を開けた地点なので nvrEntry は在る(無ければ openPanoramaNvr が STRUCTURE_MISSING で先に失敗する)。
        throw new BundleEditorError(ERROR_CODES.TILE_FORMAT, { entry: hit.panorama.nvrEntry!.name, index: k });
      }
      return { region, mime, bytes };
    });
  }

  async #markers(state: OpenState, key: string): Promise<string[]> {
    const current = this.#pano(state, key);
    const candidates = markerCandidates(current.summary, state.summary.panoramas);
    try {
      const lookup = await this.#depthLookup(state, key);
      const pose = current.summary;
      return candidates.filter((c) => isMarkerVisible(pose.position, pose.quaternion, c.footprint, lookup)).map((c) => c.key);
    } catch {
      // 深度が読めない地点は全候補を見えるとする(マーカーが出ないと移れなくなるため。§7)。
      return candidates.map((c) => c.key);
    }
  }

  /** 今の地点の深度の控え(無ければ作って入れ替える)。 */
  async #depthLookup(state: OpenState, key: string): Promise<DepthLookup> {
    if (this.#depth?.key === key) return this.#depth.lookup;
    const archive: NvrArchive = await state.nvrs.get(key);
    const lookup = new DepthLookup(archive.format, archive);
    this.#depth = { key, lookup };
    return lookup;
  }

  /** 地点の深度の画像(詳細設計 §4.72)。読めない地点は null(どこも裏でないとする)。 */
  async #panoDepth(state: OpenState, key: string): Promise<PanoDepthImage | null> {
    this.#pano(state, key);
    try {
      return (await this.#depthLookup(state, key)).image();
    } catch {
      return null;
    }
  }

  /** 上面図(§4.75.7・§5.58.3)。範囲外の位置と点群の無いデータセットは呼び手の誤り。 */
  async #topViewMap(state: OpenState, dataset: number): Promise<TopViewAssets | null> {
    const ds = state.bundle.datasets[dataset];
    if (ds === undefined || ds.cloud === null) throw new BundleEditorError(ERROR_CODES.INTERNAL, { message: `点群の無いデータセット: ${dataset}` });
    let source;
    try {
      source = await this.#prepareQueue.run(() => state.clouds.source(dataset));
    } catch {
      return null; // CloudStore が警告済み。
    }
    const floorZ = this.#topViewFloor(state, ds);
    if (floorZ === null) return null;
    const result = await this.#topView.build({ metadataText: source.metadataText, hierarchyBytes: source.hierarchyBytes, octreePath: source.octreePath, floorZ });
    if (result.t === 'done') return { png: result.png, colorPng: result.colorPng, resolution: result.resolution, origin: [...result.origin] };
    if (!this.#topView.stopped) this.#warn(APP_WARNING_CODES.TOP_VIEW_UNAVAILABLE, { dataset: ds.folder });
    return null;
  }

  /** 床の高さ: 地図の階に置く地点から求める。階が無いか、同じ階の地点が無ければ全地点。 */
  #topViewFloor(state: OpenState, ds: DatasetInfo): number | null {
    const mapFloor = state.summary.datasets[ds.position]!.mapFloor;
    const own = state.summary.panoramas.filter((p) => p.dataset === ds.position);
    const onFloor = mapFloor === null ? [] : own.filter((p) => p.floor === mapFloor);
    return topViewFloorZ((onFloor.length > 0 ? onFloor : own).map((p) => state.byKey.get(p.key)!.panorama));
  }

  /** サイト地図のタイル(求めた順)。サイト地図を持たない階・範囲の外のノードは呼び手の誤り(§3.10)。 */
  async #siteMapTiles(state: OpenState, floor: number, nodes: readonly number[]): Promise<SiteMapTile[]> {
    const info = state.summary.floors[floor]?.siteMap;
    if (info === undefined || info === null) throw new BundleEditorError(ERROR_CODES.INTERNAL, { message: `サイト地図の無い階: ${floor}` });
    const outside = nodes.find((n) => !inRange(n, info.nodeCount));
    if (outside !== undefined) throw new BundleEditorError(ERROR_CODES.INTERNAL, { message: `ノードが範囲外: ${floor} ${outside}` });
    const entries = await state.siteMaps.get(floor);
    // nvr 全体の view を送らないよう写す。
    return nodes.map((node) => ({ node, png: new Uint8Array(entries[node]!) }));
  }

  /** 前の prefetch の未着手分を置き換える。 */
  async #prefetch(id: number, panos: readonly string[]): Promise<undefined> {
    const state = this.#open();
    const generation = ++this.#prefetchGeneration;
    this.#scheduler.dropQueued('prefetch', undefined);
    await this.#scheduler.submit(id, 'prefetch', async () => {
      for (const key of panos) {
        if (generation !== this.#prefetchGeneration) break;
        if (!state.byKey.has(key)) continue;
        await state.nvrs.get(key).catch(() => undefined);
      }
    });
    return undefined;
  }
}
