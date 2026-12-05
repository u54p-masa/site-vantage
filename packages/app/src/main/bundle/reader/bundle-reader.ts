// bundle の読み取りプロセスの中身(詳細設計 §72.3・§72.4・§72.8・§73.2・§74.2・§76.2)。Electron に依らず、メッセージを受けて send で返す。
// 要求は待ち行列に並べず、来た順にそれぞれ非同期に処理する(点群のノードの読みが、パノラマの読みや解凍の後ろに並ばない)。
// handle は例外を外へ投げない(全部 failed にする)。読み取りプロセスを落とさないため。
import { randomBytes } from 'node:crypto';
import { promises as fsp } from 'node:fs';
import type { FileHandle } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type { BundleFileRef, BundleSummary, BundleSummaryDataset, BundleSummaryMap, FromReader, ReaderError, ReaderErrorKind, ToReader, TopViewFiles } from '../reader-protocol.ts';
import { Bundle, BundleEditorError, ERROR_CODES, type MapEntries, type ZipEntry, type ZipReader, mapEntries, readSiteMaps, readSiteModel } from './be-read.ts';
import { OverlapHost, readOverlapMaterial, spawnOverlapWorker, type OverlapHostOptions } from './overlap-host.ts';
import { ProjectFailure, ProjectFile, type BundleIdentity } from './project-ops.ts';
import { TopViewHost, spawnTopViewWorker, type TopViewSpawn } from './top-view-host.ts';
import { TopViewQueue } from './top-view-queue.ts';
import { topViewFloorZ } from './top-view.ts';
import { WORK_FREE_MARGIN_BYTES, WorkStore, partFileName, workFileName } from './work-store.ts';

/** メモリに持つ .nvr の本数(パノラマとカラーの地図で共通。§72.3)。 */
export const NVR_KEEP = 4;
/** 解凍の進み具合の通知の間隔(§72.3)。 */
export const EXTRACT_NOTIFY_MS = 200;

type CloudFile = 'hierarchy' | 'octree';

/**
 * 差し込み口(§72.3)。store は作業フォルダ、extract は 1 エントリの解凍(試験が解凍を途中で止めるためだけに差し替える)、overlapSpawn は重なりの整理の worker を起こす口(試験が作り物にする。§74.2)、
 * topViewSpawn は上面図の worker を起こす口(試験が同じスレッドの代役にする。§76.2)。
 */
export interface BundleReaderDeps {
  readonly store?: (root: string) => WorkStore;
  readonly extract?: (zip: ZipReader, entry: ZipEntry, destPath: string) => Promise<unknown>;
  readonly overlapSpawn?: OverlapHostOptions['spawn'];
  readonly topViewSpawn?: TopViewSpawn;
}

/** 応答にする誤り。 */
class ReaderFailure extends Error {
  readonly error: ReaderError;
  constructor(error: ReaderError) {
    super(error.kind);
    this.error = error;
  }
}

const invalid = (): ReaderFailure => new ReaderFailure({ kind: 'invalid' });
const aborted = (): ReaderFailure => new ReaderFailure({ kind: 'aborted' });

/** 例外 → 応答の誤り(§72.3)。ReaderFailure・ProjectFailure(§73.2)は持つ誤りのまま、core の INPUT_NOT_FOUND は notFound、ほかの core の誤りは invalid、知らない例外は internal。 */
export function toReaderError(error: unknown): ReaderError {
  if (error instanceof ReaderFailure || error instanceof ProjectFailure) return error.error;
  if (error instanceof BundleEditorError) {
    const kind: ReaderErrorKind = error.code === ERROR_CODES.INPUT_NOT_FOUND ? 'notFound' : 'invalid';
    return { kind, code: error.code };
  }
  return { kind: 'internal' };
}

/** 結果を外から決める Promise。 */
interface Deferred {
  readonly promise: Promise<void>;
  resolve(): void;
  reject(error: unknown): void;
}

function deferred(): Deferred {
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  // 待つ読みが無いまま失敗しても、処理されない拒否にしない。
  promise.catch(() => undefined);
  return { promise, resolve, reject };
}

/** データセットの点群(解凍の置き先と、済むのを待つ口)。 */
interface CloudState {
  readonly entries: Readonly<Record<CloudFile, ZipEntry>>;
  /** 開いたときに作業フォルダに無かった(解凍する)ファイル。 */
  readonly missing: readonly CloudFile[];
  readonly ready: Deferred;
  readonly handles: Map<CloudFile, Promise<FileHandle>>;
}

/** 開いている bundle。 */
interface OpenState {
  readonly bundle: Bundle;
  readonly dir: string;
  readonly clouds: readonly (CloudState | null)[];
  readonly maps: readonly (MapEntries | null)[];
  readonly tiledEntries: readonly ZipEntry[];
  /** エントリの番号 → 丸ごと解凍した .nvr(古い順。読み込み中の Promise を共有する)。 */
  readonly nvr: Map<number, Promise<Buffer>>;
  /** bundle の隣のプロジェクトのファイル(§73.2)。 */
  readonly project: ProjectFile;
  /** プロジェクトの同一性(§73.2)。重なりの整理のキャッシュも同じ 3 つで見分ける(§74.2)。 */
  readonly identity: BundleIdentity;
  readonly summary: BundleSummary;
  /** 重なりの整理(overlapStart・overlapHidden で作る。§74.2)。 */
  overlap: OverlapHost | null;
  /** 上面図を作る列(印のある位置が無ければ null。開いた後に start する。§76.2.1)。 */
  readonly topView: TopViewQueue | null;
  closed: boolean;
  extraction: Promise<void>;
}

export class BundleReader {
  readonly #send: (message: FromReader) => void;
  readonly #store: (root: string) => WorkStore;
  readonly #extract: (zip: ZipReader, entry: ZipEntry, destPath: string) => Promise<unknown>;
  readonly #overlapSpawn: OverlapHostOptions['spawn'];
  readonly #topViewSpawn: TopViewSpawn;
  #state: OpenState | null = null;
  /** 応答を待っている要求の番号。取り消し・閉じると外し、後から来た結果は捨てる。 */
  readonly #pending = new Set<number>();
  /** 開いている途中(同時に 2 つ開かない)。 */
  #opening = false;
  /** close のたびに 1 増やす。開いている途中に閉じられたら、開いた bundle を捨てる。 */
  #epoch = 0;
  /** この読み手の書きかけの名前に入れる値(§72.4)。同じ作業フォルダを使うほかの読み手の .part と取り合わない。 */
  readonly #partTag = `${process.pid}-${randomBytes(4).toString('hex')}`;

  constructor(send: (message: FromReader) => void, deps: BundleReaderDeps = {}) {
    this.#send = send;
    this.#store = deps.store ?? ((root) => new WorkStore(root));
    this.#extract = deps.extract ?? ((zip, entry, destPath) => zip.extractToFile(entry, destPath));
    this.#overlapSpawn = deps.overlapSpawn ?? spawnOverlapWorker;
    this.#topViewSpawn = deps.topViewSpawn ?? spawnTopViewWorker;
  }

  /** 1 つのメッセージを処理する。例外は投げない。 */
  async handle(message: ToReader): Promise<void> {
    try {
      switch (message.t) {
        case 'open': {
          let opened: OpenState | null = null;
          const sent = await this.#request(message.id, async () => {
            const result = await this.#open(message.path, message.workRoot, message.workLimitBytes);
            opened = result.state;
            return { t: 'opened', id: message.id, summary: result.summary };
          });
          const state = opened as OpenState | null;
          if (state === null || state.closed) return;
          if (!sent) {
            // 取り消された open(§72.3): 開いた bundle を閉じて状態を残さず、解凍を始めない。
            if (this.#state === state) this.#state = null;
            state.closed = true;
            await state.bundle.close().catch(() => undefined);
            return;
          }
          // opened を送った後に解凍を始め(§72.4)、上面図を作り始める(解凍を待って 1 つずつ。§76.2.1)。
          state.extraction = this.#extractAll(state);
          state.topView?.start();
          return;
        }
        case 'read':
          await this.#request(message.id, async () => ({ t: 'bytes', id: message.id, bytes: await this.#read(message.file, message.offset, message.length) }));
          return;
        case 'cancel':
          if (this.#pending.delete(message.id)) this.#post({ t: 'failed', id: message.id, error: { kind: 'aborted' } });
          return;
        case 'close':
          await this.#close();
          return;
        case 'projectLoad':
          await this.#request(message.id, async () => {
            const project = this.#project();
            return { t: 'project', id: message.id, path: project.path, state: await project.load() };
          });
          return;
        case 'projectSave':
          await this.#request(message.id, async () => {
            await this.#project().save(message.volumes, message.masks2d);
            return { t: 'saved', id: message.id };
          });
          return;
        case 'projectReset':
          await this.#request(message.id, async () => {
            await this.#project().reset();
            return { t: 'saved', id: message.id };
          });
          return;
        case 'checkOutput':
          await this.#request(message.id, async () => ({ t: 'outputChecked', id: message.id, check: await this.#project().checkOutput(message.output) }));
          return;
        // 重なりの整理(§74.2)。開いていなければ何もしない。始めるのを待たない(解凍を待つので)。
        case 'overlapStart':
          // 今は start が拒まないが、拒んでも handle の外へ出さない(handle は例外を外へ投げない。§74.2)。
          void this.#overlap()
            ?.start()
            .catch(() => undefined);
          return;
        case 'overlapHidden':
          this.#overlap()?.setHidden(message.datasets);
          return;
        case 'topView':
          await this.#request(message.id, async () => ({ t: 'topView', id: message.id, files: await this.#topView(message.dataset) }));
          return;
      }
    } catch {
      // #request と #close は自分で包むので、ここへ来るのは想定の外。プロセスを落とさない。
    }
  }

  /** 番号つきの要求を処理し、待っている番号なら結果か failed を送る。送ったら真(取り消し・閉じで送らなかったら偽)。 */
  async #request(id: number, run: () => Promise<FromReader>): Promise<boolean> {
    this.#pending.add(id);
    let reply: FromReader;
    try {
      reply = await run();
    } catch (error) {
      reply = { t: 'failed', id, error: toReaderError(error) };
    }
    if (!this.#pending.delete(id)) return false;
    this.#post(reply);
    return true;
  }

  #post(message: FromReader): void {
    try {
      this.#send(message);
    } catch {
      // 送れないのは相手が居ないとき。読み取りプロセスは落とさない。
    }
  }

  /** 開く(§72.3)。1 つの読み手が同時に開く bundle は 1 つ。 */
  async #open(path: string, workRoot: string, workLimitBytes: number): Promise<{ readonly summary: BundleSummary; readonly state: OpenState }> {
    if (this.#state !== null || this.#opening) throw invalid();
    this.#opening = true;
    try {
      return await this.#openBundle(path, workRoot, workLimitBytes, this.#epoch);
    } finally {
      this.#opening = false;
    }
  }

  async #openBundle(path: string, workRoot: string, workLimitBytes: number, epoch: number): Promise<{ readonly summary: BundleSummary; readonly state: OpenState }> {
    const bundle = await Bundle.open(path);
    let state: OpenState | null = null;
    try {
      // 記録の鍵は serial から作るので、空の serial の bundle は全部が同じ鍵になり、別の現場の記録が混ざる。開かない(§72.3.3・§72.6.1)。
      if (bundle.site.serial.trim() === '') throw new ReaderFailure({ kind: 'invalid', code: 'SERIAL' });
      const model = await readSiteModel(bundle);
      const siteMaps = await readSiteMaps(bundle, model.floors);
      const maps = bundle.datasets.map((ds) => mapEntries(bundle, ds));
      const stat = await fsp.stat(path);

      const store = this.#store(workRoot);
      await store.sweepParts();
      const dir = await store.prepare({ path, size: stat.size, mtimeMs: stat.mtimeMs });
      await store.evict(workLimitBytes, dir);

      // まだ解凍していない点群の大きさと空きを比べる(§72.4)。
      const clouds: (CloudState | null)[] = [];
      const ready: boolean[] = [];
      let needBytes = 0;
      for (const ds of bundle.datasets) {
        if (ds.cloud === null) {
          clouds.push(null);
          ready.push(false);
          continue;
        }
        const entries = { hierarchy: ds.cloud.hierarchy, octree: ds.cloud.octree };
        const missing: CloudFile[] = [];
        for (const f of ['hierarchy', 'octree'] as const) {
          if (await store.has(dir, workFileName(ds.position, f), entries[f].uncompressedSize)) continue;
          missing.push(f);
          needBytes += entries[f].uncompressedSize;
        }
        const cloud: CloudState = { entries, missing, ready: deferred(), handles: new Map() };
        if (missing.length === 0) cloud.ready.resolve();
        clouds.push(cloud);
        ready.push(missing.length === 0);
      }
      if (needBytes > 0) {
        // 足りなければ、開くフォルダ以外の作業フォルダを古い順に消して空きを作る。それでも足りなければ、作ったフォルダも残さずに断る(§72.4)。
        const required = needBytes + WORK_FREE_MARGIN_BYTES;
        const freeBytes = await store.reclaim(required, dir);
        if (required > freeBytes) {
          await store.removeIfEmpty(dir);
          throw new ReaderFailure({ kind: 'noSpace', needBytes: required, freeBytes });
        }
      }

      const tiledMaps: BundleSummaryMap[] = [];
      const tiledEntries: ZipEntry[] = [];
      siteMaps.maps.forEach((map, floor) => {
        const entry = siteMaps.entries[floor];
        if (map === null || map === undefined || entry === null || entry === undefined) return;
        tiledMaps.push({ floor, offset: map.offset, orientation: map.orientation, tileSize: map.tileSize, tileSizePx: map.tileSizePx, depth: map.depth, quadtree: map.quadtree, size: entry.uncompressedSize });
        tiledEntries.push(entry);
      });

      const datasets: BundleSummaryDataset[] = [];
      for (const [i, ds] of bundle.datasets.entries()) {
        const [r11, r12, r13, r21, r22, r23, r31, r32, r33] = ds.siteTransform.rotation;
        const [tx, ty, tz] = ds.siteTransform.translation;
        const grid = maps[i] ?? null;
        datasets.push({
          name: ds.name === '' ? ds.folder : ds.name,
          folder: ds.folder,
          // ヘルパーが読める型だけを渡し、知らない型は null(§73.12.4)。
          panoramaFormat: panoramaFormatOf(ds.panoramaFormat),
          siteTransform: { r11, r12, r13, r21, r22, r23, r31, r32, r33, tx, ty, tz },
          cloud: ds.cloud === null ? null : { metadata: new Uint8Array(await bundle.reader.readBuffer(ds.cloud.metadata)), hierarchySize: ds.cloud.hierarchy.uncompressedSize, octreeSize: ds.cloud.octree.uncompressedSize, ready: ready[i] === true },
          panoramas: ds.panoramas.map((p) => ({ index: p.index, size: p.nvrEntry === null ? null : p.nvrEntry.uncompressedSize, position: p.sitePosition, quaternion: p.siteQuaternion, hidden: p.hidden === true, floor: p.siteFootprint })),
          gridmap: grid === null ? null : { pngSize: grid.png.uncompressedSize, yamlSize: grid.yaml.uncompressedSize },
          // 作る条件は占有地図が無い・点群がある・パノラマが 1 枚以上(階・サイトの地図では決めない。§76.2.1)。
          topView: grid === null && ds.cloud !== null && ds.panoramas.length > 0,
        });
      }

      const warnings = [
        ...bundle.warnings.map((w) => `${w.code} ${JSON.stringify(w.params)}`),
        ...(model.unreadable === null ? [] : [`SITE_MODEL_UNREADABLE ${JSON.stringify({ entry: model.unreadable })}`]),
        ...siteMaps.unreadable.map((entry) => `SITE_MAP_INFO_UNREADABLE ${JSON.stringify({ entry })}`),
      ];
      const summary: BundleSummary = {
        // NVD も bundle と同じ道で開く。NVD は階・地図が空で、サイトの変換は恒等(core が決める。§75.1)。
        kind: bundle.kind,
        serial: bundle.site.serial,
        datasets,
        floors: model.floors.map((f) => ({ id: f.floor.id, name: f.floor.name, building: f.buildingName, zMin: f.floor.zMin, zMax: f.floor.zMax, polygon: f.floor.polygon })),
        tiledMaps,
        warnings,
      };
      if (epoch !== this.#epoch) throw aborted();
      // プロジェクトの同一性は、ファイル名・開いたときの大きさ・serial(§73.2)。
      const identity: BundleIdentity = { path, fileName: basename(path), size: stat.size, serial: bundle.site.serial };
      const project = new ProjectFile(identity);
      const topView = this.#topViewQueue(bundle, dir, clouds, datasets);
      state = { bundle, dir, clouds, maps, tiledEntries, nvr: new Map(), project, identity, summary, overlap: null, topView, closed: false, extraction: Promise.resolve() };
      this.#state = state;
      return { summary, state };
    } catch (error) {
      if (state === null) await bundle.close();
      throw error;
    }
  }

  /**
   * 上面図を作る列(§76.2.1)。印のある位置が無ければ null。材料は解凍を待ってから、要約の metadata.json と作業フォルダの hierarchy・octree のパス、
   * 床の高さは core のデータセットの全パノラマ(データセット座標の position・footprint。点群と同じ座標。要約の地点はサイト座標なので使わない)。
   */
  #topViewQueue(bundle: Bundle, dir: string, clouds: readonly (CloudState | null)[], datasets: readonly BundleSummaryDataset[]): TopViewQueue | null {
    const positions = datasets.flatMap((d, position) => (d.topView ? [position] : []));
    if (positions.length === 0) return null;
    return new TopViewQueue({
      positions,
      prepare: async (position) => {
        const floorZ = topViewFloorZ(bundle.datasets[position]!.panoramas);
        if (floorZ === null) return null;
        await clouds[position]!.ready.promise;
        return {
          metadataText: new TextDecoder().decode(datasets[position]!.cloud!.metadata),
          hierarchyBytes: new Uint8Array(await fsp.readFile(join(dir, workFileName(position, 'hierarchy')))),
          octreePath: join(dir, workFileName(position, 'octree')),
          floorZ,
        };
      },
      host: new TopViewHost(this.#topViewSpawn),
      failed: (dataset, reason) => this.#post({ t: 'topViewFailed', dataset, reason }),
    });
  }

  /** 上面図の要求(§76.2.2)。開いていない・印の無い位置は invalid。作り終えるまで待ち、作れなければ null。 */
  async #topView(dataset: number): Promise<TopViewFiles | null> {
    const state = this.#state;
    if (state === null || !Number.isSafeInteger(dataset) || state.summary.datasets[dataset]?.topView !== true || state.topView === null) throw invalid();
    return state.topView.get(dataset);
  }

  /** 開いている bundle のプロジェクトのファイル。開いていなければ invalid(§73.2)。 */
  #project(): ProjectFile {
    if (this.#state === null) throw invalid();
    return this.#state.project;
  }

  /** 開いている bundle の重なりの整理(初めて呼ばれたときに作る。§74.2)。開いていなければ null。 */
  #overlap(): OverlapHost | null {
    const state = this.#state;
    if (state === null) return null;
    state.overlap ??= new OverlapHost({
      bundlePath: state.identity.path,
      floors: state.summary.floors,
      source: { fileName: state.identity.fileName, size: state.identity.size, serial: state.identity.serial },
      datasetCount: state.summary.datasets.length,
      // 置き方は core の行優先の列をそのまま渡す(要約の r11〜tz から作り直さない)。
      clouds: state.summary.datasets.flatMap((d, position) => {
        if (d.cloud === null) return [];
        const { rotation, translation } = state.bundle.datasets[position]!.siteTransform;
        return [{ position, rotation, translation }];
      }),
      prepare: async (position) => {
        await state.clouds[position]!.ready.promise;
        return readOverlapMaterial(state.summary.datasets[position]!.cloud!.metadata, join(state.dir, workFileName(position, 'hierarchy')), join(state.dir, workFileName(position, 'octree')));
      },
      send: (message) => this.#post(message),
      spawn: this.#overlapSpawn,
    });
    return state.overlap;
  }

  /** 点群を持つデータセットを位置の順に 1 つずつ解凍する(§72.4)。閉じたら止める。 */
  async #extractAll(state: OpenState): Promise<void> {
    for (const [dataset, cloud] of state.clouds.entries()) {
      if (cloud === null || state.closed) continue;
      const files = cloud.missing;
      if (files.length === 0) continue;
      const total = cloud.entries.hierarchy.uncompressedSize + cloud.entries.octree.uncompressedSize;
      // 済んでいるファイルの分は、書いたものとして数える。
      let base = total - files.reduce((sum, f) => sum + cloud.entries[f].uncompressedSize, 0);
      let current: string | null = null;
      const report = async (): Promise<void> => {
        const part = current;
        const size = part === null ? 0 : await fsp.stat(part).then((s) => s.size, () => 0);
        if (!state.closed && current === part) this.#post({ t: 'extract', dataset, done: Math.min(total, base + size), total, state: 'running' });
      };
      this.#post({ t: 'extract', dataset, done: base, total, state: 'running' });
      const timer = setInterval(() => void report(), EXTRACT_NOTIFY_MS);
      try {
        for (const f of files) {
          const name = workFileName(dataset, f);
          const part = join(state.dir, partFileName(name, this.#partTag));
          current = part;
          try {
            await this.#extract(state.bundle.reader, cloud.entries[f], part);
            if (state.closed) throw aborted();
            await fsp.rename(part, join(state.dir, name));
          } finally {
            current = null;
            await fsp.rm(part, { force: true });
          }
          base += cloud.entries[f].uncompressedSize;
        }
        clearInterval(timer);
        cloud.ready.resolve();
        this.#post({ t: 'extract', dataset, done: total, total, state: 'done' });
      } catch (error) {
        clearInterval(timer);
        if (state.closed) {
          cloud.ready.reject(aborted());
          continue;
        }
        const failure = toReaderError(error);
        cloud.ready.reject(new ReaderFailure(failure));
        this.#post({ t: 'extract', dataset, done: base, total, state: 'failed', error: failure });
      }
    }
  }

  /** 範囲を読む(§72.3)。 */
  async #read(ref: BundleFileRef, offset: number, length: number): Promise<Uint8Array> {
    const state = this.#state;
    if (state === null) throw invalid();
    if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || offset < 0 || length < 0) throw invalid();
    switch (ref.kind) {
      case 'cloud': {
        // file は型の外の値(constructor など)で引かない。
        if (ref.file !== 'hierarchy' && ref.file !== 'octree') throw invalid();
        const cloud = state.clouds[ref.dataset];
        const entry = cloud?.entries[ref.file];
        if (cloud === null || cloud === undefined || entry === undefined) throw invalid();
        checkRange(entry.uncompressedSize, offset, length);
        await cloud.ready.promise;
        return readRange(await this.#handleOf(state, ref.dataset, cloud, ref.file), offset, length);
      }
      case 'pano': {
        const entry = state.bundle.datasets[ref.dataset]?.panoramas[ref.pano]?.nvrEntry;
        if (entry === null || entry === undefined) throw invalid();
        checkRange(entry.uncompressedSize, offset, length);
        return copyRange(await this.#nvr(state, entry), offset, length);
      }
      case 'tiledMap': {
        const entry = state.tiledEntries[ref.map];
        if (entry === undefined) throw invalid();
        checkRange(entry.uncompressedSize, offset, length);
        return copyRange(await this.#nvr(state, entry), offset, length);
      }
      case 'gridmap': {
        if (ref.file !== 'png' && ref.file !== 'yaml') throw invalid();
        const entry = state.maps[ref.dataset]?.[ref.file];
        if (entry === undefined) throw invalid();
        checkRange(entry.uncompressedSize, offset, length);
        return copyRange(await state.bundle.reader.readBuffer(entry), offset, length);
      }
      default:
        throw invalid();
    }
  }

  /** 解凍済みの点群のファイルを開いたままにして使い回す。 */
  #handleOf(state: OpenState, dataset: number, cloud: CloudState, file: CloudFile): Promise<FileHandle> {
    if (state.closed) return Promise.reject(aborted());
    let handle = cloud.handles.get(file);
    if (handle === undefined) {
      handle = fsp.open(join(state.dir, workFileName(dataset, file)), 'r');
      // 開けなかったものは控えない(次の読みで開き直す)。
      handle.catch(() => cloud.handles.delete(file));
      cloud.handles.set(file, handle);
    }
    return handle;
  }

  /** .nvr を丸ごと解凍して NVR_KEEP 本まで持つ。読み込み中の Promise を共有し、失敗は控えない。 */
  #nvr(state: OpenState, entry: ZipEntry): Promise<Buffer> {
    const cached = state.nvr.get(entry.index);
    if (cached !== undefined) {
      state.nvr.delete(entry.index);
      state.nvr.set(entry.index, cached);
      return cached;
    }
    const loading = state.bundle.reader.readBuffer(entry);
    state.nvr.set(entry.index, loading);
    loading.catch(() => {
      if (state.nvr.get(entry.index) === loading) state.nvr.delete(entry.index);
    });
    while (state.nvr.size > NVR_KEEP) state.nvr.delete(state.nvr.keys().next().value!);
    return loading;
  }

  /** 閉じる(§72.3・§74.2.5・§76.2.3): 重なりの整理と上面図を止め、解凍を止めて自分の .part を消し、開いたファイルと bundle を閉じ、待っている要求を aborted にして closed を送る。 */
  async #close(): Promise<void> {
    const state = this.#state;
    this.#state = null;
    this.#epoch++;
    for (const id of this.#pending) this.#post({ t: 'failed', id, error: { kind: 'aborted' } });
    this.#pending.clear();
    if (state !== null) {
      state.closed = true;
      // 重なりの整理と上面図の worker を止めてから bundle を閉じる(保存・止まるのを待つのはそれぞれ OVERLAP_CLOSE_MS・TOP_VIEW_STOP_TIMEOUT_MS まで。解凍を待つ起動は待たない。§74.2.5)。
      // 2 つは並べて待つ(1 つずつ待つと main の READER_CLOSE_TIMEOUT_MS を越える。§76.2.3)。
      await Promise.all([state.overlap?.shutdown().catch(() => undefined), state.topView?.shutdown().catch(() => undefined)]);
      // bundle を閉じると解凍のストリームが壊れ、解凍が止まる。
      await state.bundle.close().catch(() => undefined);
      await state.extraction.catch(() => undefined);
      for (const cloud of state.clouds) {
        if (cloud === null) continue;
        cloud.ready.reject(aborted());
        for (const handle of cloud.handles.values()) await handle.then((h) => h.close(), () => undefined).catch(() => undefined);
        cloud.handles.clear();
      }
      state.nvr.clear();
      // 自分の名前の .part だけを消す(同じフォルダで解凍しているほかの読み手の書きかけを消さない。§72.4)。
      for (const name of [...new Set(state.clouds.flatMap((cloud, dataset) => (cloud === null ? [] : cloud.missing.map((f) => workFileName(dataset, f)))))]) {
        await fsp.rm(join(state.dir, partFileName(name, this.#partTag)), { force: true }).catch(() => undefined);
      }
    }
    this.#post({ t: 'closed' });
  }
}

/** パノラマの型(§73.12.4)。core の正規化した型のうち、ヘルパーが読める equirect・cubemap だけを返し、ほかは null。 */
function panoramaFormatOf(format: string): 'equirect' | 'cubemap' | null {
  return format === 'equirect' || format === 'cubemap' ? format : null;
}

function checkRange(size: number, offset: number, length: number): void {
  if (offset + length > size) throw invalid();
}

/** 範囲を写して返す(元の大きな Buffer を送らない。postMessage は元の ArrayBuffer ごと写すため)。 */
function copyRange(buffer: Buffer, offset: number, length: number): Uint8Array {
  return new Uint8Array(buffer.subarray(offset, offset + length));
}

async function readRange(handle: FileHandle, offset: number, length: number): Promise<Uint8Array> {
  const out = new Uint8Array(length);
  let done = 0;
  while (done < length) {
    const { bytesRead } = await handle.read(out, done, length - done, offset + done);
    if (bytesRead === 0) throw invalid();
    done += bytesRead;
  }
  return out;
}
