// サイト地図の諸元と階との対応(詳細設計 §2.9・§4.21)。info.xml の読み方と階との対応の本体は core の site/site-map.ts(§1.37)で、
// ここは core の結果をアプリの警告(SITE_MAP_INFO_UNREADABLE)に包む。SiteMapStore が階ごとの nvr を解凍して分けたエントリを控える(保持の数は §4.61)。
import { NvrArchive, readSiteMaps as readCoreSiteMaps, type Bundle, type FloorHashes, type SiteMapInfo, type ZipEntry } from '@bundle-editor/core/read';
import { APP_ERROR_CODES, APP_WARNING_CODES } from '../shared/protocol.ts';
import type { ProtocolError } from '../shared/summary.ts';
import { AppError } from './errors.ts';

export { matchInfoFloor, matchInfoFloors, parseInfoXml } from '@bundle-editor/core/read';
export type { InfoXml, InfoXmlFloor } from '@bundle-editor/core/read';

export interface SiteMapsResult {
  /** 階の位置ごとのサイト地図(使えなければ null)。 */
  readonly maps: readonly (SiteMapInfo | null)[];
  /** 階の位置ごとの nvr のエントリ(使えなければ null)。 */
  readonly entries: readonly (ZipEntry | null)[];
  readonly warnings: readonly ProtocolError[];
}

/**
 * bundle_<serial>/maps/building_<id>/info.xml を全部読み、階と対応させる(§2.9。対応の決まりは core の readSiteMaps)。
 * 読めない info.xml は SITE_MAP_INFO_UNREADABLE。
 */
export async function readSiteMaps(bundle: Bundle, floors: readonly FloorHashes[]): Promise<SiteMapsResult> {
  const result = await readCoreSiteMaps(bundle, floors);
  return {
    maps: result.maps,
    entries: result.entries,
    warnings: result.unreadable.map((entry) => ({ code: APP_WARNING_CODES.SITE_MAP_INFO_UNREADABLE, params: { entry } })),
  };
}

/** 控える階の数(機能設計 §4.10)。 */
export const SITE_MAP_CACHE_SIZE = 2;

/** 保持の数: サイト地図を持つ階を階名でまとめた最大の数と SITE_MAP_CACHE_SIZE の多い方(同じ名の階どうしで追い出し合わないため。§4.61)。 */
export function siteMapCacheSize(floors: readonly { readonly name: string; readonly siteMap: unknown }[]): number {
  const counts = new Map<string, number>();
  for (const f of floors) if (f.siteMap !== null) counts.set(f.name, (counts.get(f.name) ?? 0) + 1);
  return Math.max(SITE_MAP_CACHE_SIZE, ...counts.values());
}

/**
 * 階の位置から、解凍して NvrArchive.parseContainer で分けたエントリの配列(最近に使った階を保持の数まで)。
 * 読み込み中の Promise を共有し、失敗は控えない(その階の後の要求も同じ失敗になる)。
 */
export class SiteMapStore {
  readonly #load: (floor: number) => Promise<readonly Buffer[]>;
  readonly #size: number;
  /** 挿入の順 = 使った順(古い順)。 */
  readonly #entries = new Map<number, Promise<readonly Buffer[]>>();

  constructor(load: (floor: number) => Promise<readonly Buffer[]>, size = SITE_MAP_CACHE_SIZE) {
    this.#load = load;
    this.#size = size;
  }

  get(floor: number): Promise<readonly Buffer[]> {
    const hit = this.#entries.get(floor);
    if (hit !== undefined) {
      this.#entries.delete(floor);
      this.#entries.set(floor, hit);
      return hit;
    }
    const promise = this.#load(floor);
    this.#entries.set(floor, promise);
    promise.catch(() => {
      if (this.#entries.get(floor) === promise) this.#entries.delete(floor);
    });
    while (this.#entries.size > this.#size) {
      const oldest = this.#entries.keys().next().value as number;
      this.#entries.delete(oldest);
    }
    return promise;
  }
}

/** 階の nvr を読んで分ける。エントリ数が四分木のノードの数と違えば SITE_MAP_MISMATCH。 */
export async function loadSiteMapEntries(bundle: Bundle, entry: ZipEntry, nodeCount: number): Promise<readonly Buffer[]> {
  const bytes = await bundle.reader.readBuffer(entry);
  const parts = NvrArchive.parseContainer(bytes, { entry: entry.name });
  if (parts.length !== nodeCount) throw new AppError(APP_ERROR_CODES.SITE_MAP_MISMATCH);
  return parts;
}
