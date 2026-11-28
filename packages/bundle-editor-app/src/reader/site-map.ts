// サイト地図の諸元と階との対応(詳細設計 §2.9・§4.21)。info.xml は依存を足さず要素ごとに中身を取り出して読み、
// SiteMapStore が階ごとの nvr を解凍して分けたエントリを控える(保持の数は §4.61)。
import { NvrArchive, type Bundle, type ZipEntry } from '@bundle-editor/core';
import { APP_ERROR_CODES, APP_WARNING_CODES } from '../shared/protocol.ts';
import { parseQuadtree, type SiteMapInfo } from '../shared/site-map.ts';
import type { ProtocolError } from '../shared/summary.ts';
import { AppError } from './errors.ts';
import type { SiteModelFloor } from './site-model.ts';

/** info.xml の階(floor)。 */
export interface InfoXmlFloor {
  readonly depth: number;
  readonly quadtree: string;
  readonly tileSize: number;
  readonly tileSizePx: number;
  readonly floorId: string;
  readonly geometryHash: number;
  /** 四分木のノードの数。 */
  readonly nodeCount: number;
}

/** info.xml の諸元。 */
export interface InfoXml {
  readonly buildingId: string;
  readonly offset: readonly [number, number];
  readonly pixelSize: number;
  /** 最上位の orientation(無ければ 0)。 */
  readonly orientation: number;
  readonly floors: readonly InfoXmlFloor[];
}

/** 要素 tag の中身(最初のもの。空の要素 <tag/> は空文字。無ければ null)。 */
function element(xml: string, tag: string): string | null {
  return elements(xml, tag)[0] ?? null;
}

/** 要素 tag の中身を全部(入れ子は考えない)。 */
function elements(xml: string, tag: string): string[] {
  const out: string[] = [];
  for (const m of xml.matchAll(new RegExp(`<${tag}(?:\\s[^>]*)?(?:/>|>([\\s\\S]*?)</${tag}\\s*>)`, 'g'))) out.push(m[1] ?? '');
  return out;
}

/** 数の要素(欠ける・数でなければ null)。 */
function numberOf(xml: string, tag: string): number | null {
  const text = element(xml, tag);
  if (text === null || text.trim() === '') return null;
  const v = Number(text.trim());
  return Number.isFinite(v) ? v : null;
}

/** info.xml の文字列 → 諸元。要る値が欠ける・数でない・quadtree が四分木として読めなければ null(詳細設計 §2.9)。 */
export function parseInfoXml(text: string): InfoXml | null {
  const building = element(text, 'building');
  if (building === null) return null;
  const id = element(building, 'id');
  const offset = element(building, 'offset');
  const x = offset === null ? null : numberOf(offset, 'x');
  const y = offset === null ? null : numberOf(offset, 'y');
  const pixelSize = numberOf(building, 'pixel_size');
  if (id === null || id.trim() === '' || x === null || y === null || pixelSize === null) return null;
  // 最上位の orientation(building と floor の中は見ない)。
  const top = text.replace(/<building[\s>][\s\S]*?<\/building\s*>/g, '').replace(/<floor[\s>][\s\S]*?<\/floor\s*>/g, '');
  let orientation = 0;
  if (element(top, 'orientation') !== null) {
    const v = numberOf(top, 'orientation');
    if (v === null) return null;
    orientation = v;
  }
  const floors: InfoXmlFloor[] = [];
  for (const block of elements(text, 'floor')) {
    const depth = numberOf(block, 'depth');
    const quadtree = element(block, 'quadtree')?.trim() ?? null;
    const tileSize = numberOf(block, 'tile_size');
    const tileSizePx = numberOf(block, 'tile_size_px');
    const floorId = element(block, 'floor_id')?.trim() ?? '';
    const geometryHash = numberOf(block, 'geometry_hash');
    if (depth === null || quadtree === null || tileSize === null || tileSizePx === null || floorId === '' || geometryHash === null) return null;
    if (!(tileSize > 0) || !(tileSizePx > 0)) return null;
    const nodes = parseQuadtree(quadtree, depth);
    if (nodes === null) return null;
    floors.push({ depth, quadtree, tileSize, tileSizePx, floorId, geometryHash, nodeCount: nodes.length });
  }
  return { buildingId: id.trim(), offset: [x, y], pixelSize, orientation, floors };
}

type FloorHashes = Pick<SiteModelFloor, 'geometryHash' | 'scsGeometryHash'>;

/**
 * info.xml の floor の hash に対応する階の位置: geometry_hash が同じ FLOOR、それが 1 つも無ければ scs_geometry_hash が同じ FLOOR を候補にし、
 * 候補がちょうど 1 つのときだけ対応させる(2 つ以上なら対応させず、scs_geometry_hash へも落ちない)。
 */
export function matchInfoFloor(floors: readonly FloorHashes[], hash: number): number | null {
  let candidates = floors.flatMap((x, i) => (x.geometryHash === hash ? [i] : []));
  if (candidates.length === 0) candidates = floors.flatMap((x, i) => (x.scsGeometryHash === hash ? [i] : []));
  return candidates.length === 1 ? candidates[0]! : null;
}

/** floor の列を順に階と対応させる。同じ階に当たった 2 つめ以降(taken にある階)は捨てて null。対応させた階を taken に足す。 */
export function matchInfoFloors(floors: readonly FloorHashes[], infoFloors: readonly Pick<InfoXmlFloor, 'geometryHash'>[], taken = new Set<number>()): (number | null)[] {
  return infoFloors.map((f) => {
    const index = matchInfoFloor(floors, f.geometryHash);
    if (index === null || taken.has(index)) return null;
    taken.add(index);
    return index;
  });
}

export interface SiteMapsResult {
  /** 階の位置ごとのサイト地図(使えなければ null)。 */
  readonly maps: readonly (SiteMapInfo | null)[];
  /** 階の位置ごとの nvr のエントリ(使えなければ null)。 */
  readonly entries: readonly (ZipEntry | null)[];
  readonly warnings: readonly ProtocolError[];
}

/** maps/ の下の info.xml(info.xml.bak は読まない)。 */
const INFO_XML = /^(building_[^/]+)\/info\.xml$/;

/**
 * bundle_<serial>/maps/building_<id>/info.xml を全部読み、階と対応させる(§2.9)。geometry_hash が同じ FLOOR、それが無ければ
 * scs_geometry_hash が同じ FLOOR を候補にし、候補がちょうど 1 つのときだけ対応させる(同じ階に 2 つ当たれば先のもの)。
 * 対応する階が無い floor・maps-<floor_id>.nvr が無い floor は捨てる(警告なし)。読めない info.xml は SITE_MAP_INFO_UNREADABLE。
 */
export async function readSiteMaps(bundle: Bundle, floors: readonly SiteModelFloor[]): Promise<SiteMapsResult> {
  const maps: (SiteMapInfo | null)[] = floors.map(() => null);
  const entries: (ZipEntry | null)[] = floors.map(() => null);
  const warnings: ProtocolError[] = [];
  const prefix = `bundle_${bundle.site.serial}/maps/`;
  const byName = new Map(bundle.reader.entries.map((e) => [e.name, e]));
  const taken = new Set<number>();
  for (const entry of bundle.reader.entries) {
    const m = entry.name.startsWith(prefix) ? INFO_XML.exec(entry.name.slice(prefix.length)) : null;
    if (m === null) continue;
    const folder = `${prefix}${m[1]}/`;
    const info = parseInfoXml((await bundle.reader.readBuffer(entry)).toString('utf8'));
    if (info === null) {
      warnings.push({ code: APP_WARNING_CODES.SITE_MAP_INFO_UNREADABLE, params: { entry: entry.name } });
      continue;
    }
    // nvr の無い floor は先に捨ててから階と対応させる。
    const withNvr = info.floors.flatMap((f) => {
      const nvr = byName.get(`${folder}maps-${f.floorId}.nvr`);
      return nvr === undefined ? [] : [{ f, nvr }];
    });
    const targets = matchInfoFloors(floors, withNvr.map((x) => x.f), taken);
    withNvr.forEach(({ f, nvr }, i) => {
      const index = targets[i]!;
      if (index === null) return;
      maps[index] = {
        offset: info.offset,
        orientation: info.orientation,
        pixelSize: info.pixelSize,
        depth: f.depth,
        quadtree: f.quadtree,
        tileSize: f.tileSize,
        tileSizePx: f.tileSizePx,
        floorId: f.floorId,
        nodeCount: f.nodeCount,
      };
      entries[index] = nvr;
    });
  }
  return { maps, entries, warnings };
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
