// 構造の要約(読み取りプロセス → レンダラ。詳細設計 §2.8)。構造化複製で送れる値だけにする。
// 位置はサイト座標、四元数は core と同じ [w, x, y, z]。
import type { PanoFormat, Quat, Vec3 } from './pano-geometry.ts';
import type { SiteMapInfo } from './site-map.ts';

export interface ProtocolError {
  readonly code: string;
  readonly params: Readonly<Record<string, unknown>>;
}

/** 開いた入力の種類(core の BundleKind と同じ値。詳細設計 §2.34.1)。 */
export type BundleKind = 'bundle' | 'nvd';

export interface SummaryBundleInfo {
  readonly path: string;
  readonly fileName: string;
  readonly size: number;
  readonly serial: string;
  readonly siteName: string;
  readonly kind: BundleKind;
}

export interface SummaryDataset {
  readonly position: number;
  readonly folder: string;
  /** dataset.json の表示名(空ならフォルダ名)。 */
  readonly displayName: string;
  /** パノラマの型(equirect・cubemap か、未知の型の文字列)。 */
  readonly panoramaFormat: PanoFormat | (string & {});
  /** site_transform の回転(行優先 3 × 3)と並進。 */
  readonly rotation: readonly number[];
  readonly translation: Vec3;
  /** 点群の点数(点群が無ければ null)。 */
  readonly points: number | null;
  /** 地図の素材(png と yaml)の有無。 */
  readonly hasMap: boolean;
  /** 地図を置く階(floors の位置か null)。素材があるか、点群と地点を持つ(上面図の対象になりうる)データセットだけ求める(§2.34.4)。 */
  readonly mapFloor: number | null;
}

export interface SummaryPanorama {
  /** 地点の鍵(panoKey)。 */
  readonly key: string;
  /** データセットの位置。 */
  readonly dataset: number;
  readonly index: number;
  /** 元の桁の文字列。 */
  readonly name: string;
  /** cam_head のサイト座標の位置と四元数。 */
  readonly position: Vec3;
  readonly quaternion: Quat;
  /** footprint のサイト座標(無ければ cam_head の位置)。 */
  readonly footprint: Vec3;
  readonly hidden: boolean;
  readonly hasNvr: boolean;
  /** 階(floors の位置か null)。 */
  readonly floor: number | null;
}

export interface SummaryFloor {
  readonly id: string;
  /** 階名(前後の空白を除く。空文字も 1 つの名前。詳細設計 §2.23)。 */
  readonly name: string;
  /** 建物名(建物が 2 つ以上の bundle のときだけ。ほかは null。警告の表示名にだけ使う)。 */
  readonly building: string | null;
  readonly zMin: number;
  readonly zMax: number;
  /** 多角形の外周(サイト座標の xy)。 */
  readonly polygon: readonly (readonly [number, number])[];
  /** サイト地図(使えなければ null。§2.9)。 */
  readonly siteMap: SiteMapInfo | null;
}

export interface BundleSummary {
  readonly bundle: SummaryBundleInfo;
  readonly datasets: readonly SummaryDataset[];
  /** 一覧の順(データセットの並び → 番号)。 */
  readonly panoramas: readonly SummaryPanorama[];
  /** scs_z_min の昇順。 */
  readonly floors: readonly SummaryFloor[];
  readonly warnings: readonly ProtocolError[];
}

/** 地点の鍵「データセットの位置 / 元の桁の文字列」。 */
export function panoKey(dataset: number, name: string): string {
  return `${dataset}/${name}`;
}

/** 最初に表示する地点: 一覧の順で最初の、hidden でなく nvr のある地点(無ければ null)。 */
export function firstPanorama<T extends { readonly hidden: boolean; readonly hasNvr: boolean }>(panoramas: readonly T[]): T | null {
  return panoramas.find((p) => !p.hidden && p.hasNvr) ?? null;
}
