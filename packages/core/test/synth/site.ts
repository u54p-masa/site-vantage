// 階・地図・サイト地図の合成データ(詳細設計 §5.7・§5.18。core の site/ の読み手の試験が使う)。
// もとはアプリの test/synth/viewer.ts にあったもの。アプリを消すので、core の側を正にした。
import { encode } from 'fast-png';
import { makeBundle, type SynthBundle, type SynthDatasetSpec } from './bundle.ts';
import { makeNvr, packSynthNvr, SYNTH_NVR_VERSION, type NvrCorruption } from './nvr.ts';
import type { SynthZipEntry } from './zip.ts';

// ---- site_model.json ----

export interface SynthFloor {
  readonly id?: number;
  readonly name: string;
  readonly zMin?: number | null;
  readonly zMax?: number | null;
  /** 深い入れ子の下に置く。 */
  readonly nested?: boolean;
  readonly polygon?: readonly (readonly [number, number])[];
  /** サイト地図との対応に使う hash(書かなければ持たない)。 */
  readonly geometryHash?: number;
  readonly scsGeometryHash?: number;
}

export interface SynthBuilding {
  readonly id?: number;
  readonly name: string;
  readonly floors: readonly SynthFloor[];
}

const SQUARE: readonly (readonly [number, number])[] = [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]];

/** 階の木(JSON の文字列)。 */
export function makeSiteModel(buildings: readonly SynthBuilding[]): string {
  let nextId = 100;
  const floorNode = (f: SynthFloor): Record<string, unknown> => ({
    id: f.id ?? nextId++,
    type: 'FLOOR',
    name: f.name,
    scs_polygon: { type: 'Polygon', coordinates: [f.polygon ?? SQUARE] },
    children: [],
    scs_z_min: f.zMin ?? null,
    scs_z_max: f.zMax ?? null,
    ...(f.geometryHash !== undefined ? { geometry_hash: f.geometryHash } : {}),
    ...(f.scsGeometryHash !== undefined ? { scs_geometry_hash: f.scsGeometryHash } : {}),
  });
  return JSON.stringify(
    buildings.map((b) => ({
      id: b.id ?? nextId++,
      type: 'BUILDING',
      name: b.name,
      scs_polygon: { type: 'Polygon', coordinates: [SQUARE] },
      children: b.floors.map((f) =>
        f.nested ? { id: nextId++, type: 'ROOM_GROUP', name: 'g', children: [{ id: nextId++, type: 'GROUP', name: 'h', children: [floorNode(f)] }] } : floorNode(f),
      ),
      scs_z_min: null,
      scs_z_max: null,
    })),
  );
}

/** map.2cm.yaml の行。 */
export function makeMapYaml(options: { readonly resolution?: number; readonly origin?: readonly number[] | null } = {}): string {
  const lines = ['image: map.2cm.png', `resolution: ${options.resolution ?? 0.5}`];
  if (options.origin !== null) lines.push(`origin: [${(options.origin ?? [0, 0, 0]).join(', ')}]`);
  lines.push('occupied_thresh: 0', 'free_thresh: 0', 'negate: 0');
  return lines.join('\n');
}

/** 小さな png(4 × 4 の灰色)。 */
export function makeMapPng(): Buffer {
  return Buffer.from(encode({ width: 4, height: 4, data: new Uint8Array(16).fill(200), depth: 8, channels: 1 }));
}


export interface SynthInfoFloor {
  readonly depth?: number | null;
  readonly quadtree?: string | null;
  readonly tileSize?: number | string | null;
  readonly tileSizePx?: number | string | null;
  readonly floorId: string | number;
  readonly geometryHash: number;
  /** 子の要素の並び(既定は depth・quadtree・tile_size・tile_size_px・floor_id・geometry_hash)。 */
  readonly order?: readonly ('depth' | 'quadtree' | 'tile_size' | 'tile_size_px' | 'floor_id' | 'geometry_hash')[];
}

export interface SynthInfoXml {
  readonly buildingId?: string | number;
  readonly offset?: { readonly x?: number | string | null; readonly y?: number | string | null };
  readonly pixelSize?: number | string | null;
  /** 最上位の orientation(null・省略は書かない)。 */
  readonly orientation?: number | string | null;
  readonly floors: readonly SynthInfoFloor[];
}

/** info.xml の文字列(値が null の要素は書かない)。 */
export function makeInfoXml(x: SynthInfoXml): string {
  const el = (tag: string, v: unknown): string => (v === null || v === undefined ? '' : `<${tag}>${String(v)}</${tag}>`);
  const floor = (f: SynthInfoFloor): string => {
    const values: Record<string, unknown> = {
      depth: f.depth === undefined ? 2 : f.depth,
      quadtree: f.quadtree === undefined ? '610' : f.quadtree,
      tile_size: f.tileSize === undefined ? 8 : f.tileSize,
      tile_size_px: f.tileSizePx === undefined ? 256 : f.tileSizePx,
      floor_id: f.floorId,
      geometry_hash: f.geometryHash,
    };
    const order = f.order ?? ['depth', 'quadtree', 'tile_size', 'tile_size_px', 'floor_id', 'geometry_hash'];
    return `    <floor>\n${order.map((k) => `        ${el(k, values[k])}`).join('\n')}\n    </floor>`;
  };
  const offset = x.offset ?? {};
  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<map>',
    '    <building>',
    `        ${el('id', x.buildingId ?? 1)}`,
    '        <name>b</name>',
    `        <offset>${el('x', offset.x === undefined ? 0 : offset.x)}${el('y', offset.y === undefined ? 0 : offset.y)}</offset>`,
    `        ${el('pixel_size', x.pixelSize === undefined ? 0.01 : x.pixelSize)}`,
    '    </building>',
    ...x.floors.map(floor),
    x.orientation === null || x.orientation === undefined ? '' : `    ${el('orientation', x.orientation)}`,
    '</map>',
  ].join('\n');
}

/** サイト地図のタイル k の中身(png ではない数バイト。読み取りプロセスは中身を確かめない)。 */
export function siteTile(k: number): Buffer {
  return Buffer.from(`tile-${k}`, 'ascii');
}

/** エントリ count 件の nvr(エントリ k は siteTile(k))。corrupt は core の makeNvr の壊し方。 */
export function makeSiteMapNvr(count: number, corrupt?: NvrCorruption): Buffer {
  const entries = Array.from({ length: count }, (_, k) => siteTile(k));
  if (corrupt === undefined) return packSynthNvr(entries, SYNTH_NVR_VERSION.equirect);
  return makeNvr({ format: 'equirect', entryCount: count, entry: siteTile, corrupt }).bytes;
}

export interface SynthSiteMapBuilding {
  /** maps/ の下のフォルダ名(building_<id>)。 */
  readonly folder: string;
  /** info.xml の中身(null は置かない)。 */
  readonly infoXml: string | null;
  /** info.xml.bak の中身。 */
  readonly bak?: string;
  /** floor_id → maps-<floor_id>.nvr の中身。 */
  readonly nvrs: Readonly<Record<string, Buffer>>;
}


// ---- bundle ----

export interface SynthSiteDataset {
  readonly folder: string;
  /** 地図。null は置かない。 */
  readonly map?: { readonly png?: Buffer | null; readonly yaml?: string | null } | null;
}

export interface MakeSiteBundleOptions {
  readonly serial?: string;
  /** サイト地図。 */
  readonly siteMaps?: readonly SynthSiteMapBuilding[];
  /** 既定は地図なしのデータセット 1 つ。 */
  readonly datasets?: readonly SynthSiteDataset[];
  /** site_model.json の中身。null・省略は置かない。 */
  readonly siteModel?: string | null;
  /** metadata-backup/ の下に置く site_model.json。 */
  readonly backupSiteModel?: string;
}

/** site_model.json・metadata-backup/・maps/building_<id>/・データセットの maps/ を持つ bundle。 */
export function makeSiteBundle(options: MakeSiteBundleOptions = {}): SynthBundle {
  const serial = options.serial ?? '123';
  const datasets: SynthDatasetSpec[] = (options.datasets ?? [{ folder: 'ds-a' }]).map((d) => {
    const extra: SynthZipEntry[] = [];
    if (d.map !== null && d.map !== undefined) {
      if (d.map.png !== null) extra.push({ name: 'maps/map.2cm.png', data: d.map.png ?? makeMapPng() });
      if (d.map.yaml !== null) extra.push({ name: 'maps/map.2cm.yaml', data: d.map.yaml ?? makeMapYaml() });
    }
    return { folder: d.folder, panoramas: [{ name: '00000' }], extraEntries: extra };
  });
  const extraEntries: SynthZipEntry[] = [];
  if (options.siteModel !== null && options.siteModel !== undefined) extraEntries.push({ name: `bundle_${serial}/site_model.json`, data: options.siteModel });
  if (options.backupSiteModel !== undefined) extraEntries.push({ name: `bundle_${serial}/metadata-backup/site_model.json`, data: options.backupSiteModel });
  for (const b of options.siteMaps ?? []) {
    const dir = `bundle_${serial}/maps/${b.folder}`;
    if (b.infoXml !== null) extraEntries.push({ name: `${dir}/info.xml`, data: b.infoXml });
    if (b.bak !== undefined) extraEntries.push({ name: `${dir}/info.xml.bak`, data: b.bak });
    for (const [id, bytes] of Object.entries(b.nvrs)) extraEntries.push({ name: `${dir}/maps-${id}.nvr`, data: bytes });
  }
  return makeBundle({ serial, datasets, extraEntries });
}
