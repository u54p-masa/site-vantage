// bundle の構造の読み(詳細設計 §2.2・§4.3)と inspect。Bundle.open は構造の JSON だけを解凍して読み、
// nvr・octree.bin・PLY の本体は開かない。
import { promises as fsp } from 'node:fs';
import { join } from 'node:path';
import {
  BundleEditorError,
  ERROR_CODES,
  WARNING_CODES,
  toBundleEditorError,
  type BundleWarning,
  type ErrorParams,
  type WarningCode,
  type WarningListener,
} from '../errors.ts';
import { NvrArchive } from '../nvr/nvr-archive.ts';
import type { NvrFormat } from '../nvr/layout.ts';
import { parsePlyHeader } from '../ply/ply-cloud.ts';
import { PotreeCloud, parsePotreeMetadata } from '../potree/potree-cloud.ts';
import { ZipReader, type ZipEntry } from '../zip/reader.ts';
import { siteTransformOf, toSitePose, type Quat, type SiteTransform, type SiteTransformJson, type Vec3 } from './transform.ts';

/** PLY のヘッダを探す解凍の先頭のバイト数(詳細設計 §4.3)。 */
export const PLY_HEADER_LIMIT = 64 * 1024;

/** site_transform の 12 個の数の名前。 */
const SITE_TRANSFORM_KEYS = ['r11', 'r12', 'r13', 'r21', 'r22', 'r23', 'r31', 'r32', 'r33', 'tx', 'ty', 'tz'] as const;

/** 最上位の bundle_<serial>.json。 */
const SITE_JSON_RE = /^bundle_[^/]+\.json$/;

/** NVD の site_transform(サイト座標 = データセット座標。詳細設計 §2.34.2)。 */
const IDENTITY_SITE_TRANSFORM: SiteTransformJson = {
  r11: 1, r12: 0, r13: 0,
  r21: 0, r22: 1, r23: 0,
  r31: 0, r32: 0, r33: 1,
  tx: 0, ty: 0, tz: 0,
};

/** パノラマの型。equirect か cubemap に正規化し、それ以外は文字列のまま持つ(nvr を開く時に NVR_TYPE)。 */
export type PanoramaFormat = NvrFormat | (string & {});

/** 入力の種類。拡張子ではなく中身で決める(機能設計 §2.34.1)。 */
export type BundleKind = 'bundle' | 'nvd';

export interface SiteInfo {
  readonly kind: BundleKind;
  readonly name: string;
  /** NVD は dataset.dataset_uuid(空でない文字列のときだけ)、無ければフォルダ名。 */
  readonly serial: string;
  /** bundle_<serial>.json の datasets(フォルダ名の配列)。NVD は最上位のフォルダ 1 件。 */
  readonly datasets: readonly string[];
  /** bundle_<serial>.json のエントリ。NVD は <フォルダ>/dataset.json のエントリ。 */
  readonly entry: ZipEntry;
}

export interface PanoramaInfo {
  /** 番号の数値(info.list の行の先頭の数字の並び)。 */
  readonly index: number;
  /** 元の桁の文字列("00000")。ファイル名に使う。 */
  readonly name: string;
  /** <フォルダ>/pano/<n>.nvr のエントリ(無ければ null。警告 PANO_NVR_MISSING)。 */
  readonly nvrEntry: ZipEntry | null;
  /** データセット座標の位置と四元数([w, x, y, z])。 */
  readonly position: Vec3;
  readonly quaternion: Quat;
  /** サイト座標の位置と四元数。 */
  readonly sitePosition: Vec3;
  readonly siteQuaternion: Quat;
  /** panorama_visibility.json の hidden(無い・番号が無ければ null)。 */
  readonly hidden: boolean | null;
  /**
   * info の JSON の footprint.position(データセット座標)。無い・数 3 個でなければ null(詳細設計 §3.8)。
   * エラーにも警告にもしない(閲覧のマーカーにしか使わないため)。
   */
  readonly footprint: Vec3 | null;
  /** footprint を §4.3 の変換で移したサイト座標(footprint が null なら null)。 */
  readonly siteFootprint: Vec3 | null;
}

export interface CloudEntries {
  readonly metadata: ZipEntry;
  readonly hierarchy: ZipEntry;
  readonly octree: ZipEntry;
  /** metadata.json の points。 */
  readonly points: number;
}

export interface DatasetInfo {
  /** bundle_<serial>.json の datasets の位置(0 始まり)。 */
  readonly position: number;
  /** フォルダ名(M6 は <dataset_id>、VLX は <uuid>=<dataset_id>)。 */
  readonly folder: string;
  /** dataset.dataset_id。 */
  readonly datasetId: string;
  /** dataset.name(表示名)。 */
  readonly name: string;
  /** device.serial(機種として表示。無ければ null)。 */
  readonly device: string | null;
  /** artifacts.panorama_format の元の値(無ければ null)。 */
  readonly panoramaFormatRaw: string | null;
  /** 正規化した型(無ければ equirect。equirectangular は equirect に読む)。 */
  readonly panoramaFormat: PanoramaFormat;
  readonly siteTransform: SiteTransform;
  readonly panoramas: readonly PanoramaInfo[];
  /** 点群(cloud/ の 3 エントリが無ければ null)。 */
  readonly cloud: CloudEntries | null;
  /** pointcloud-pcs.ply のエントリ(無ければ null)。 */
  readonly ply: ZipEntry | null;
}

export interface BundleOpenOptions {
  readonly onWarning?: WarningListener;
}

export class Bundle {
  readonly path: string;
  readonly reader: ZipReader;
  readonly site: SiteInfo;
  readonly datasets: readonly DatasetInfo[];
  /** 開いた時に出た警告(onWarning に渡したものと同じ)。 */
  readonly warnings: readonly BundleWarning[];

  protected constructor(
    path: string,
    reader: ZipReader,
    site: SiteInfo,
    datasets: readonly DatasetInfo[],
    warnings: readonly BundleWarning[],
  ) {
    this.path = path;
    this.reader = reader;
    this.site = site;
    this.datasets = datasets;
    this.warnings = warnings;
  }

  /** 開いて構造を読む。入力が無い・ファイルでなければ INPUT_NOT_FOUND、構造の欠落は STRUCTURE_MISSING。 */
  static async open(path: string, options?: BundleOpenOptions): Promise<Bundle> {
    await assertInputFile(path);
    const reader = await ZipReader.open(path);
    try {
      const warnings: BundleWarning[] = [];
      const warn = (code: WarningCode, params: ErrorParams): void => {
        const warning: BundleWarning = { code, params };
        warnings.push(warning);
        options?.onWarning?.(warning);
      };
      const structure = new StructureReader(path, reader, warn);
      const site = await structure.readSite();
      const datasets: DatasetInfo[] = [];
      for (const [position, folder] of site.datasets.entries()) {
        datasets.push(await structure.readDataset(position, folder));
      }
      return new Bundle(path, reader, site, datasets, warnings);
    } catch (error) {
      await reader.close();
      throw toBundleEditorError(error);
    }
  }

  /** パノラマの nvr を NvrArchive で開く(型はデータセットの panoramaFormat。未知の型は NVR_TYPE)。 */
  async openPanoramaNvr(dataset: DatasetInfo | number, panorama: PanoramaInfo | number): Promise<NvrArchive> {
    const ds = this.#dataset(dataset);
    const pano = typeof panorama === 'number' ? ds.panoramas[panorama] : panorama;
    if (pano === undefined) {
      throw new BundleEditorError(ERROR_CODES.INTERNAL, { message: `パノラマの位置が範囲外: ${String(panorama)}` });
    }
    if (pano.nvrEntry === null) {
      throw new BundleEditorError(ERROR_CODES.STRUCTURE_MISSING, { path: this.path, missing: nvrEntryName(ds.folder, pano.name) });
    }
    const bytes = await this.reader.readBuffer(pano.nvrEntry);
    return NvrArchive.parse(bytes, ds.panoramaFormat, { entry: pano.nvrEntry.name });
  }

  /** PLY のヘッダだけを読んで頂点数を返す(解凍の先頭 64 KiB に end_header の行末が無ければ PLY_FORMAT)。PLY が無ければ null。 */
  async readPlyVertexCount(dataset: DatasetInfo | number): Promise<number | null> {
    const ds = this.#dataset(dataset);
    if (ds.ply === null) return null;
    const stream = await this.reader.openReadStream(ds.ply);
    const chunks: Buffer[] = [];
    let total = 0;
    try {
      for await (const chunk of stream) {
        chunks.push(chunk as Buffer);
        total += (chunk as Buffer).length;
        // 64 KiB に達するか、end_header の行が揃ったら残りは読まない(ヘッダの解析は下の parsePlyHeader が決める)。
        if (total >= PLY_HEADER_LIMIT || Buffer.concat(chunks).includes('\nend_header\n')) break;
      }
    } finally {
      stream.destroy();
    }
    const head = Buffer.concat(chunks).subarray(0, PLY_HEADER_LIMIT);
    return parsePlyHeader(head, { entry: ds.ply.name }).vertex.count;
  }

  /** 点群の octree.bin を workDir の下へ解凍して PotreeCloud で開く。点群が無ければ null。 */
  async openCloud(dataset: DatasetInfo | number, workDir: string): Promise<PotreeCloud | null> {
    const ds = this.#dataset(dataset);
    if (ds.cloud === null) return null;
    const { metadata, hierarchy, octree } = ds.cloud;
    const metadataText = (await this.reader.readBuffer(metadata)).toString('utf8');
    const hierarchyBytes = await this.reader.readBuffer(hierarchy);
    // 作業領域の cloud-<データセットの番号>/(詳細設計 §2.7)。
    const dir = join(workDir, `cloud-${ds.position}`);
    await fsp.mkdir(dir, { recursive: true });
    const extracted = await this.reader.extractToFile(octree, join(dir, 'octree.bin'));
    // PotreeCloud が投げる POTREE_FORMAT・POTREE_NODE は entry が空なので、ここで埋めて投げ直す。
    // metadata.json は Bundle.open で検査済み(誤りはそこで metadata.json の名前を入れて投げる)なので、ここでの誤りは hierarchy.bin のもの。
    try {
      return await PotreeCloud.open(metadataText, hierarchyBytes, extracted.path);
    } catch (error) {
      throw withPotreeEntry(error, hierarchy.name);
    }
  }

  /** 入力の種類(site.kind の読み出し)。 */
  get kind(): BundleKind {
    return this.site.kind;
  }

  /** 閉じる。2 度呼んでもよい。 */
  async close(): Promise<void> {
    await this.reader.close();
  }

  /** 位置かデータセットからデータセットを得る。 */
  #dataset(dataset: DatasetInfo | number): DatasetInfo {
    if (typeof dataset !== 'number') return dataset;
    const found = this.datasets[dataset];
    if (found === undefined) {
      throw new BundleEditorError(ERROR_CODES.INTERNAL, { message: `データセットの位置が範囲外: ${dataset}` });
    }
    return found;
  }
}

/** inspect の結果のパノラマ(詳細設計 §3.6)。 */
export interface InspectPanorama {
  readonly index: number;
  readonly name: string;
  /** サイト座標。 */
  readonly position: Vec3;
  /** サイト座標の [w, x, y, z]。 */
  readonly orientation: Quat;
  readonly hidden: boolean | null;
}

export interface InspectDataset {
  readonly folder: string;
  readonly datasetId: string;
  readonly name: string;
  readonly device: string | null;
  /** dataset.json の値。無ければ null。 */
  readonly panoramaFormat: string | null;
  readonly panoramaCount: number;
  /** hidden が true の数。 */
  readonly hiddenCount: number;
  /** 点群が無ければ null。 */
  readonly points: number | null;
  /** PLY が無ければ null。 */
  readonly plyVertices: number | null;
  readonly panoramas: readonly InspectPanorama[];
}

/** inspect の結果(詳細設計 §3.6 の --json と同じ形)。 */
export interface InspectResult {
  readonly command: 'inspect';
  readonly file: { readonly path: string; readonly size: number; readonly entries: number };
  readonly site: { readonly name: string; readonly serial: string };
  readonly datasets: readonly InspectDataset[];
  readonly totals: { readonly datasets: number; readonly panoramas: number; readonly points: number };
  readonly warnings: readonly BundleWarning[];
}

export interface InspectOptions {
  readonly onWarning?: WarningListener;
}

/** inspect の結果を返す。 */
export async function inspectBundle(path: string, options?: InspectOptions): Promise<InspectResult> {
  const bundle = await Bundle.open(path, options?.onWarning === undefined ? {} : { onWarning: options.onWarning });
  try {
    const datasets: InspectDataset[] = [];
    for (const ds of bundle.datasets) {
      const panoramas: InspectPanorama[] = ds.panoramas.map((p) => ({
        index: p.index,
        name: p.name,
        position: p.sitePosition,
        orientation: p.siteQuaternion,
        hidden: p.hidden,
      }));
      datasets.push({
        folder: ds.folder,
        datasetId: ds.datasetId,
        name: ds.name,
        device: ds.device,
        panoramaFormat: ds.panoramaFormatRaw,
        panoramaCount: panoramas.length,
        hiddenCount: panoramas.filter((p) => p.hidden === true).length,
        points: ds.cloud === null ? null : ds.cloud.points,
        plyVertices: await bundle.readPlyVertexCount(ds),
        panoramas,
      });
    }
    return {
      command: 'inspect',
      file: { path, size: bundle.reader.fileSize, entries: bundle.reader.entries.length },
      site: { name: bundle.site.name, serial: bundle.site.serial },
      datasets,
      totals: {
        datasets: datasets.length,
        panoramas: datasets.reduce((sum, d) => sum + d.panoramaCount, 0),
        points: datasets.reduce((sum, d) => sum + (d.points ?? 0), 0),
      },
      warnings: [...bundle.warnings],
    };
  } finally {
    await bundle.close();
  }
}

/** 入力が在るファイルか確かめる(無い・ファイルでなければ INPUT_NOT_FOUND)。 */
async function assertInputFile(path: string): Promise<void> {
  let isFile = false;
  try {
    isFile = (await fsp.stat(path)).isFile();
  } catch (error) {
    throw new BundleEditorError(ERROR_CODES.INPUT_NOT_FOUND, { path }, { cause: error });
  }
  if (!isFile) throw new BundleEditorError(ERROR_CODES.INPUT_NOT_FOUND, { path });
}

/** PotreeCloud の POTREE_FORMAT・POTREE_NODE の空の entry をエントリ名で埋める。それ以外の例外はそのまま返す。 */
function withPotreeEntry(error: unknown, entry: string): unknown {
  if (
    error instanceof BundleEditorError &&
    (error.code === ERROR_CODES.POTREE_FORMAT || error.code === ERROR_CODES.POTREE_NODE) &&
    error.params['entry'] === ''
  ) {
    return new BundleEditorError(error.code, { ...error.params, entry }, { cause: error });
  }
  return error;
}

function nvrEntryName(folder: string, panorama: string): string {
  return `${folder}/pano/${panorama}.nvr`;
}

type JsonRecord = { readonly [key: string]: unknown };

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringOf(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function numbersOf(value: unknown, length: number): number[] | null {
  if (!Array.isArray(value) || value.length !== length) return null;
  return value.every((v) => typeof v === 'number' && Number.isFinite(v)) ? (value as number[]) : null;
}

/** §2.2 の構造を読む。同名のエントリは最初のものを使う(どの同名にも DUPLICATE_ENTRY_NAME を出す)。 */
class StructureReader {
  readonly #path: string;
  readonly #reader: ZipReader;
  readonly #warn: (code: WarningCode, params: ErrorParams) => void;
  /** 名前 → 最初のエントリ(中央ディレクトリの順)。 */
  readonly #byName = new Map<string, ZipEntry>();
  /** 最上位のフォルダ名(エントリ名の最初の / より前)。 */
  readonly #topFolders = new Set<string>();
  /** readSite が決めた入力の種類(§4.75.2)。 */
  #kind: BundleKind = 'bundle';

  constructor(path: string, reader: ZipReader, warn: (code: WarningCode, params: ErrorParams) => void) {
    this.#path = path;
    this.#reader = reader;
    this.#warn = warn;
    const duplicates = new Set<string>();
    for (const entry of reader.entries) {
      if (this.#byName.has(entry.name)) duplicates.add(entry.name);
      else this.#byName.set(entry.name, entry);
      const slash = entry.name.indexOf('/');
      if (slash > 0) this.#topFolders.add(entry.name.slice(0, slash));
    }
    for (const name of duplicates) warn(WARNING_CODES.DUPLICATE_ENTRY_NAME, { entry: name });
  }

  #missing(missing: string): BundleEditorError {
    return new BundleEditorError(ERROR_CODES.STRUCTURE_MISSING, { path: this.#path, missing });
  }

  #require(name: string): ZipEntry {
    const entry = this.#byName.get(name);
    if (entry === undefined) throw this.#missing(name);
    return entry;
  }

  /** 構造の JSON を解凍して読む(先頭の BOM を許す)。JSON として読めなければ STRUCTURE_MISSING。 */
  async #readJson(entry: ZipEntry): Promise<unknown> {
    let text = (await this.#reader.readBuffer(entry)).toString('utf8');
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    try {
      return JSON.parse(text);
    } catch (cause) {
      throw new BundleEditorError(ERROR_CODES.STRUCTURE_MISSING, { path: this.#path, missing: entry.name }, { cause });
    }
  }

  async readSite(): Promise<SiteInfo> {
    const candidates = [...this.#byName.values()].filter((e) => SITE_JSON_RE.test(e.name));
    const entry = candidates[0];
    if (entry === undefined) return this.#readNvdSite();
    // 複数あるときはどれを採るか決められないので、候補のエントリ名を全部示す。
    if (candidates.length !== 1) throw this.#missing(candidates.map((e) => e.name).join(', '));
    const json = await this.#readJson(entry);
    const datasets = isRecord(json) ? json['datasets'] : undefined;
    if (!isRecord(json) || !Array.isArray(datasets) || !datasets.every((d) => typeof d === 'string')) {
      throw this.#missing(entry.name);
    }
    const serial = json['serial'];
    return {
      kind: 'bundle',
      name: stringOf(json['name']) ?? '',
      // serial が無ければファイル名の bundle_<serial>.json から取る。
      serial: typeof serial === 'string' || typeof serial === 'number' ? String(serial) : entry.name.slice('bundle_'.length, -'.json'.length),
      datasets: datasets as string[],
      entry,
    };
  }

  /**
   * bundle_*.json が無いときの判定(§4.75.1)。最上位のフォルダがちょうど 1 つで直下に dataset.json があれば NVD のサイトへ写す。
   * 最上位の直下のファイルは数えない。dataset.json が読めないのは NVD と判定した後の誤りなので、bundle の欠落に言い換えない。
   */
  async #readNvdSite(): Promise<SiteInfo> {
    const [folder] = this.#topFolders;
    const entry = this.#topFolders.size === 1 ? this.#byName.get(`${folder}/dataset.json`) : undefined;
    if (folder === undefined || entry === undefined) throw this.#missing('bundle_<serial>.json');
    const json = await this.#readJson(entry);
    const dataset = isRecord(json) ? json['dataset'] : undefined;
    const uuid = isRecord(dataset) ? stringOf(dataset['dataset_uuid']) : null;
    this.#kind = 'nvd';
    return {
      kind: 'nvd',
      name: isRecord(dataset) ? (stringOf(dataset['name']) ?? '') : '',
      // serial はプロジェクトの照合の鍵なので空にしない。
      serial: uuid === null || uuid === '' ? folder : uuid,
      datasets: [folder],
      entry,
    };
  }

  async readDataset(position: number, folder: string): Promise<DatasetInfo> {
    if (!this.#topFolders.has(folder)) throw this.#missing(folder);

    const datasetJson = await this.#readJson(this.#require(`${folder}/dataset.json`));
    const dataset = isRecord(datasetJson) ? datasetJson['dataset'] : undefined;
    const device = isRecord(datasetJson) ? datasetJson['device'] : undefined;
    const artifacts = isRecord(datasetJson) ? datasetJson['artifacts'] : undefined;
    const panoramaFormatRaw = isRecord(artifacts) ? stringOf(artifacts['panorama_format']) : null;

    const siteTransform = await this.#readSiteTransform(folder);
    const panoramas = await this.#readPanoramas(folder, siteTransform);
    return {
      position,
      folder,
      datasetId: isRecord(dataset) ? (stringOf(dataset['dataset_id']) ?? '') : '',
      name: isRecord(dataset) ? (stringOf(dataset['name']) ?? '') : '',
      device: isRecord(device) ? stringOf(device['serial']) : null,
      panoramaFormatRaw,
      panoramaFormat: panoramaFormatRaw === 'equirectangular' ? 'equirect' : (panoramaFormatRaw ?? 'equirect'),
      siteTransform,
      panoramas,
      cloud: await this.#readCloud(folder),
      ply: this.#byName.get(`${folder}/pointcloud-pcs.ply`) ?? null,
    };
  }

  /** alignment.json の site_transform(null・12 個の数が揃わないときは STRUCTURE_MISSING、missing は <エントリ名>#site_transform)。NVD は読まず単位変換。 */
  async #readSiteTransform(folder: string): Promise<SiteTransform> {
    if (this.#kind === 'nvd') return siteTransformOf(IDENTITY_SITE_TRANSFORM);
    const entry = this.#require(`${folder}/alignment.json`);
    const json = await this.#readJson(entry);
    const st = isRecord(json) ? json['site_transform'] : undefined;
    const missingSiteTransform = `${entry.name}#site_transform`;
    if (!isRecord(st)) throw this.#missing(missingSiteTransform);
    for (const key of SITE_TRANSFORM_KEYS) {
      const v = st[key];
      if (typeof v !== 'number' || !Number.isFinite(v)) throw this.#missing(missingSiteTransform);
    }
    return siteTransformOf(st as unknown as SiteTransformJson);
  }

  async #readPanoramas(folder: string, transform: SiteTransform): Promise<PanoramaInfo[]> {
    const listEntry = this.#byName.get(`${folder}/pano/info.list`);
    // info.list が無いデータセットはパノラマ 0 件。
    const listed: { index: number; name: string }[] = [];
    if (listEntry !== undefined) {
      const text = (await this.#reader.readBuffer(listEntry)).toString('utf8');
      const seen = new Set<string>();
      for (const line of text.split('\n')) {
        const m = /^(\d+)/.exec(line.trim());
        if (m === null || seen.has(m[1] as string)) continue;
        const name = m[1] as string;
        seen.add(name);
        listed.push({ index: Number(name), name });
      }
    }

    const visibility = await this.#readVisibility(folder);
    const panoramas: PanoramaInfo[] = [];
    for (const { index, name } of listed) {
      const infoName = `${folder}/info/${name}-info.json`;
      const infoEntry = this.#byName.get(infoName);
      if (infoEntry === undefined) {
        this.#warn(WARNING_CODES.PANO_INFO_MISSING, { dataset: folder, panorama: name, entry: infoName });
        continue;
      }
      const info = await this.#readJson(infoEntry);
      const camHead = isRecord(info) ? info['cam_head'] : undefined;
      const position = isRecord(camHead) ? numbersOf(camHead['position'], 3) : null;
      const quaternion = isRecord(camHead) ? numbersOf(camHead['quaternion'], 4) : null;
      if (position === null || quaternion === null) throw this.#missing(infoName);

      const nvrName = nvrEntryName(folder, name);
      const nvrEntry = this.#byName.get(nvrName) ?? null;
      if (nvrEntry === null) this.#warn(WARNING_CODES.PANO_NVR_MISSING, { dataset: folder, panorama: name, entry: nvrName });

      let hidden: boolean | null = null;
      if (visibility !== null) {
        const value = visibility.hidden.get(index);
        if (value === undefined) {
          this.#warn(WARNING_CODES.VISIBILITY_MISSING, { dataset: folder, panorama: name, entry: visibility.entry });
        } else {
          hidden = value;
        }
      }

      const p = position as unknown as Vec3;
      const q = quaternion as unknown as Quat;
      const site = toSitePose(transform, p, q);
      const footprintRecord = isRecord(info) ? info['footprint'] : undefined;
      const footprint = isRecord(footprintRecord) ? (numbersOf(footprintRecord['position'], 3) as Vec3 | null) : null;
      panoramas.push({
        index,
        name,
        nvrEntry,
        position: p,
        quaternion: q,
        sitePosition: site.position,
        siteQuaternion: site.quaternion,
        hidden,
        footprint,
        siteFootprint: footprint === null ? null : toSitePose(transform, footprint, [1, 0, 0, 0]).position,
      });
    }

    // pano/ 直下の <数字>.nvr で info.list に無いもの(数字でない名前はパノラマとして扱わず警告もしない)。
    const listedNames = new Set(listed.map((l) => l.name));
    const prefix = `${folder}/pano/`;
    for (const name of this.#byName.keys()) {
      if (!name.startsWith(prefix)) continue;
      const m = /^(\d+)\.nvr$/.exec(name.slice(prefix.length));
      if (m !== null && !listedNames.has(m[1] as string)) {
        this.#warn(WARNING_CODES.NVR_NOT_LISTED, { dataset: folder, entry: name });
      }
    }
    return panoramas;
  }

  /** panorama_visibility.json の id → hidden。ファイルが無ければ VISIBILITY_MISSING を 1 件出して null(NVD では無いのが正常で、警告なしの null)。 */
  async #readVisibility(folder: string): Promise<{ readonly entry: string; readonly hidden: ReadonlyMap<number, boolean> } | null> {
    const name = `${folder}/panorama_visibility.json`;
    const entry = this.#byName.get(name);
    if (entry === undefined) {
      if (this.#kind !== 'nvd') this.#warn(WARNING_CODES.VISIBILITY_MISSING, { dataset: folder, panorama: '', entry: name });
      return null;
    }
    const json = await this.#readJson(entry);
    if (!Array.isArray(json)) throw this.#missing(name);
    const hidden = new Map<number, boolean>();
    for (const item of json as unknown[]) {
      if (!isRecord(item) || typeof item['id'] !== 'number' || typeof item['hidden'] !== 'boolean') continue;
      if (!hidden.has(item['id'])) hidden.set(item['id'], item['hidden']);
    }
    return { entry: name, hidden };
  }

  /** cloud/ の 3 エントリ(どれも無ければ null、一部だけなら STRUCTURE_MISSING)。points は metadata.json から読む。 */
  async #readCloud(folder: string): Promise<CloudEntries | null> {
    const names = [`${folder}/cloud/metadata.json`, `${folder}/cloud/hierarchy.bin`, `${folder}/cloud/octree.bin`] as const;
    const found = names.map((n) => this.#byName.get(n));
    const [metadata, hierarchy, octree] = found;
    if (metadata === undefined && hierarchy === undefined && octree === undefined) return null;
    if (metadata === undefined || hierarchy === undefined || octree === undefined) {
      throw this.#missing(names[found.indexOf(undefined)] as string);
    }
    const text = (await this.#reader.readBuffer(metadata)).toString('utf8');
    let points: number;
    try {
      points = parsePotreeMetadata(text).points;
    } catch (error) {
      throw withPotreeEntry(error, metadata.name);
    }
    return { metadata, hierarchy, octree, points };
  }
}
