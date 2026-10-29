// bundle の構造の読み(詳細設計 §2.2・§4.3)と inspect。Bundle.open は構造の JSON だけを解凍して読み、
// nvr・octree.bin・PLY の本体は開かない。
import type { BundleWarning, WarningListener } from '../errors.ts';
import type { NvrArchive } from '../nvr/nvr-archive.ts';
import type { NvrFormat } from '../nvr/layout.ts';
import type { PotreeCloud } from '../potree/potree-cloud.ts';
import type { ZipEntry, ZipReader } from '../zip/reader.ts';
import type { Quat, SiteTransform, Vec3 } from './transform.ts';

/** パノラマの型。equirect か cubemap に正規化し、それ以外は文字列のまま持つ(nvr を開く時に NVR_TYPE)。 */
export type PanoramaFormat = NvrFormat | (string & {});

export interface SiteInfo {
  readonly name: string;
  readonly serial: string;
  /** bundle_<serial>.json の datasets(フォルダ名の配列)。 */
  readonly datasets: readonly string[];
  /** bundle_<serial>.json のエントリ。 */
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
  /** 正規化した型(無ければ equirect)。 */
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
    throw new Error('未実装: Bundle.open');
  }

  /** パノラマの nvr を NvrArchive で開く(型はデータセットの panoramaFormat。未知の型は NVR_TYPE)。 */
  async openPanoramaNvr(dataset: DatasetInfo | number, panorama: PanoramaInfo | number): Promise<NvrArchive> {
    throw new Error('未実装: Bundle.openPanoramaNvr');
  }

  /** PLY のヘッダだけを読んで頂点数を返す(解凍の先頭 64 KiB に end_header の行末が無ければ PLY_FORMAT)。PLY が無ければ null。 */
  async readPlyVertexCount(dataset: DatasetInfo | number): Promise<number | null> {
    throw new Error('未実装: Bundle.readPlyVertexCount');
  }

  /** 点群の octree.bin を workDir の下へ解凍して PotreeCloud で開く。点群が無ければ null。 */
  async openCloud(dataset: DatasetInfo | number, workDir: string): Promise<PotreeCloud | null> {
    throw new Error('未実装: Bundle.openCloud');
  }

  /** 閉じる。 */
  async close(): Promise<void> {
    throw new Error('未実装: Bundle.close');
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
  throw new Error('未実装: inspectBundle');
}
