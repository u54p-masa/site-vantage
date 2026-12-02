// main と bundle の読み取りプロセスの間の型(詳細設計 §72.3)。utilityProcess の postMessage だけで送る(MessagePort は使わない)。
// 読み取りプロセスは復号した値ではなくバイト列を返す(復号は IVION のサイトと同じ道を通す)。
import type { ProjectExport } from '../../shared/be-core.ts';
import type { BundleKind } from '../../shared/mask-api.ts';
import type { ReaderOverlapMessage } from '../../shared/overlap-api.ts';
import type { SiteTransformJson } from './reader/be-read.ts';

/** dataset は summary.datasets の位置、pano は datasets[dataset].panoramas の位置、map は summary.tiledMaps の位置。 */
export type BundleFileRef =
  | { readonly kind: 'cloud'; readonly dataset: number; readonly file: 'hierarchy' | 'octree' }
  | { readonly kind: 'pano'; readonly dataset: number; readonly pano: number }
  | { readonly kind: 'gridmap'; readonly dataset: number; readonly file: 'png' | 'yaml' }
  | { readonly kind: 'tiledMap'; readonly map: number };

export interface BundleSummaryPano {
  /** info.list の番号。 */
  readonly index: number;
  /** .nvr の解凍後の大きさ。.nvr が無ければ null。 */
  readonly size: number | null;
  /** サイト座標(core の sitePosition)。 */
  readonly position: readonly [number, number, number];
  /** [w, x, y, z]。サイト座標(siteQuaternion)。 */
  readonly quaternion: readonly [number, number, number, number];
  /** 不明(null)は false。 */
  readonly hidden: boolean;
  /** siteFootprint。 */
  readonly floor: readonly [number, number, number] | null;
}

export interface BundleSummaryDataset {
  /** dataset.json の name。空ならフォルダ名。 */
  readonly name: string;
  /** bundle の中のデータセットのフォルダ名(core の DatasetInfo.folder)。マスクのヘルパーが地点を引く名前で、main の中だけで使う(詳細設計 §73.12.4)。 */
  readonly folder: string;
  /** パノラマの型(core の panoramaFormat)。core が知らない型は null(§73.12.4)。 */
  readonly panoramaFormat: 'equirect' | 'cubemap' | null;
  /** r11…tz(core の型)。 */
  readonly siteTransform: SiteTransformJson;
  /** ready は解凍済み。 */
  readonly cloud: { readonly metadata: Uint8Array; readonly hierarchySize: number; readonly octreeSize: number; readonly ready: boolean } | null;
  readonly panoramas: readonly BundleSummaryPano[];
  readonly gridmap: { readonly pngSize: number; readonly yamlSize: number } | null;
  /** 上面図を作るか(占有地図が無く、点群とパノラマがある。詳細設計 §76.2.1)。真なら main は占有地図の口を上面図で答える(§76.2.5)。 */
  readonly topView: boolean;
}

/** 上面図(§76.2)。占有地図と同じ 2 つのファイルの形(yaml は topViewYaml の UTF-8)。 */
export interface TopViewFiles {
  readonly png: Uint8Array;
  readonly yaml: Uint8Array;
}

/** building は core の buildingName。 */
export interface BundleSummaryFloor {
  readonly id: string;
  readonly name: string;
  readonly building: string | null;
  readonly zMin: number;
  readonly zMax: number;
  readonly polygon: readonly (readonly [number, number])[];
}

/** floor は floors の位置。size は maps-<floor_id>.nvr の解凍後の大きさ。 */
export interface BundleSummaryMap {
  readonly floor: number;
  readonly offset: readonly [number, number];
  readonly orientation: number;
  readonly tileSize: number;
  readonly tileSizePx: number;
  readonly depth: number;
  readonly quadtree: string;
  readonly size: number;
}

export interface BundleSummary {
  /** 中身の種類(core の Bundle.kind。拡張子でなく中身で決まる。§75.1)。 */
  readonly kind: BundleKind;
  readonly serial: string;
  readonly datasets: readonly BundleSummaryDataset[];
  readonly floors: readonly BundleSummaryFloor[];
  readonly tiledMaps: readonly BundleSummaryMap[];
  /** 開いたときの警告(§72.3 の書き方の文字列。先頭の語がコード)。main は件数とコードだけを記録に出す(§72.6.4)。 */
  readonly warnings: readonly string[];
}

/** denied は書けない(EACCES・EPERM・EROFS。プロジェクトの保存。§73.2)。 */
export type ReaderErrorKind = 'notFound' | 'invalid' | 'noSpace' | 'aborted' | 'denied' | 'internal';
/** code は core の ErrorCode。needBytes・freeBytes は noSpace のときだけ。 */
export interface ReaderError {
  readonly kind: ReaderErrorKind;
  readonly code?: string;
  readonly needBytes?: number;
  readonly freeBytes?: number;
}

/** プロジェクトの区画のほかの中身(§73.12.4)。マスクのヘルパーのプレビューと数え上げに渡す。masks2d は core の Mask2d の列(検査済み)。 */
export interface ReaderProjectExtras {
  readonly masks2d: readonly unknown[];
  readonly export: ProjectExport;
}

/** bundle の隣のプロジェクトのファイルの状態(§73.2)。data は core の MaskProjectData、code は core の ErrorCode。extras は §73.12.4(none は空のプロジェクトのもの)。 */
export type ReaderProjectState =
  | { readonly kind: 'none'; readonly extras: ReaderProjectExtras }
  | { readonly kind: 'ready'; readonly data: unknown; readonly migrated: boolean; readonly extras: ReaderProjectExtras }
  | { readonly kind: 'mismatch'; readonly fields: readonly ('fileName' | 'size' | 'serial')[] }
  | { readonly kind: 'invalid'; readonly code: string };

/** 書き出しの出力先の確かめ(core の checkExportOutput。§73.2)。 */
export interface ReaderOutputCheck {
  readonly output: string;
  readonly report: string;
  readonly existing: readonly ('bundle' | 'report')[];
}

export type ToReader =
  | { readonly t: 'open'; readonly id: number; readonly path: string; readonly workRoot: string; readonly workLimitBytes: number }
  | { readonly t: 'read'; readonly id: number; readonly file: BundleFileRef; readonly offset: number; readonly length: number }
  | { readonly t: 'cancel'; readonly id: number }
  | { readonly t: 'close' }
  // プロジェクトのファイル(§73.2)。開いている bundle の隣のファイルだけを扱う(パスを受け取らない)。
  | { readonly t: 'projectLoad'; readonly id: number }
  | { readonly t: 'projectSave'; readonly id: number; readonly volumes: unknown; readonly masks2d?: readonly unknown[] }
  | { readonly t: 'projectReset'; readonly id: number }
  | { readonly t: 'checkOutput'; readonly id: number; readonly output: string }
  // 重なりの整理(§74.2)。どちらも id を持たない(返事を待たない)。何度送ってもよく、始めるのは 1 度だけ。datasets は要約の位置。
  | { readonly t: 'overlapStart' }
  | { readonly t: 'overlapHidden'; readonly datasets: readonly number[] }
  // 上面図(§76.2.2)。dataset は要約の位置。topView の印の無い位置は failed の invalid。
  | { readonly t: 'topView'; readonly id: number; readonly dataset: number };

export type FromReader =
  /** 起動の合図。入口が parentPort に聞き手を置いた後に 1 度だけ送る(§72.5.1。main は READER_START_TIMEOUT_MS の間これを待つ)。 */
  | { readonly t: 'ready' }
  | { readonly t: 'opened'; readonly id: number; readonly summary: BundleSummary }
  | { readonly t: 'bytes'; readonly id: number; readonly bytes: Uint8Array }
  | { readonly t: 'failed'; readonly id: number; readonly error: ReaderError }
  | { readonly t: 'extract'; readonly dataset: number; readonly done: number; readonly total: number; readonly state: 'running' | 'done' | 'failed'; readonly error?: ReaderError }
  | { readonly t: 'closed' }
  // プロジェクトのファイル(§73.2)。path は表示のためのパス。
  | { readonly t: 'project'; readonly id: number; readonly path: string; readonly state: ReaderProjectState }
  | { readonly t: 'saved'; readonly id: number }
  | { readonly t: 'outputChecked'; readonly id: number; readonly check: ReaderOutputCheck }
  // 上面図(§76.2.2)。作れなかったら files は null で、その前に 1 度だけ topViewFailed(頼まれない知らせ。main は記録に出す)を送る。
  | { readonly t: 'topView'; readonly id: number; readonly files: TopViewFiles | null }
  | { readonly t: 'topViewFailed'; readonly dataset: number; readonly reason: 'empty' | 'failed' | 'cloud' }
  // 重なりの整理の知らせ(§74.2。extract と同じ頼まれない知らせ)。
  | ReaderOverlapMessage;
