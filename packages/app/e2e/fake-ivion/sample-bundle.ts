// 試験用の見本の bundle と NVD(詳細設計 §72.9・§75.1)。panoMapSite()(pano-map-site.ts)の部屋を、NavVis の機器が書き出す zip の形に詰める。
// 点群・.nvr・グリッドマップ・カラーの地図は、偽の IVION が配るのと同じバイト列を使う。データセットは 1 つ、階は 1F だけ。
// overlap が真なら、同じ部屋を粗く撮った点群だけのデータセット(map-room-b)を 2 つ目に足す(重なりの整理の見本。詳細設計 §74.6)。
// makeSampleNvd は同じ部屋の 1 つ目のデータセットを NVD の形(フォルダ 1 つ、階と地図なし)に詰める(詳細設計 §75.1)。
// siteBundle は偽 IVION のほかの見本のサイト(プレート・BIM の部屋・メッシュの部屋)を同じ形に詰める(データセット 1 つ。地図なし。階は渡したときだけ)。
import { type Zippable, zipSync } from 'fflate';
import type { PanoDef } from './ai-pano.ts';
import type { DatasetDef, SiteDef, SiteTransform } from './catalog.ts';
import type { Cloud, Vec3 } from './cloud.ts';
import { MAP_TILED, OVERLAP_ROOM_NAME, ROOM, overlapRoomCloud, panoMapSite } from './pano-map-site.ts';

export const SAMPLE_SERIAL = 'sv-sample-0001';
export const SAMPLE_NAME = '見本の bundle';
/** データセットのフォルダ名(dataset.json の dataset_id と同じ)。 */
export const SAMPLE_DATASET_FOLDER = 'map-room';
/** overlap のときの 2 つ目のデータセットのフォルダ名(点群だけ。パノラマ・地図なし。site_transform は 1 つ目と同じ)。 */
export const SAMPLE_OVERLAP_FOLDER = OVERLAP_ROOM_NAME;
/** site_model.json の FLOOR と info.xml の floor をつなぐ geometry_hash。 */
export const SAMPLE_GEOMETRY_HASH = 140011;
/** 見本の NVD の dataset_uuid(core はこれを serial にする。詳細設計 §75.1)。 */
export const SAMPLE_NVD_UUID = 'sv-nvd-0001';
/** 見本の NVD の dataset.json の name。 */
export const SAMPLE_NVD_NAME = '見本の NVD';
/** 見本の NVD のフォルダ名(実物と同じ <dataset_uuid>=<dataset_id>)。 */
export const SAMPLE_NVD_FOLDER = `${SAMPLE_NVD_UUID}=map-room`;

export interface SampleBundle {
  readonly bytes: Buffer;
  readonly serial: string;
  readonly name: string;
  readonly datasetFolder: string;
  /** zip に入れた名前 → 解凍後の中身。 */
  readonly files: ReadonlyMap<string, Buffer>;
}

/** panoMapSite() は .nvr の符号化に数秒かかるので、パノラマの段の形ごとにプロセスの中で 1 度だけ作る。 */
let site: Promise<SiteDef> | null = null;
let doublingSite: Promise<SiteDef> | null = null;

const json = (value: unknown): Buffer => Buffer.from(JSON.stringify(value, null, 2), 'utf8');

/** 見本の部屋(panoMapSite)と、サイト座標 → データセット座標(site_transform の逆)。 */
interface SampleRoom {
  readonly def: SiteDef;
  readonly dataset: DatasetDef;
  readonly t: SiteTransform;
  readonly toDataset: (p: readonly number[]) => Vec3;
}

/** 回しの無い(平行移動だけの)site_transform か。 */
const translationOnly = (t: SiteTransform): boolean =>
  t.r11 === 1 && t.r12 === 0 && t.r13 === 0 && t.r21 === 0 && t.r22 === 1 && t.r23 === 0 && t.r31 === 0 && t.r32 === 0 && t.r33 === 1;

async function sampleRoom(panoLevels: 'doubling' | undefined): Promise<SampleRoom> {
  const def = await (panoLevels === 'doubling' ? (doublingSite ??= panoMapSite({ levels: 'doubling' })) : (site ??= panoMapSite()));
  const dataset = def.datasets[0]!;
  const t = dataset.transform!;
  // 見本の site_transform は平行移動だけ(panoMapSite の translate)。回しがあると下の逆の当て方が合わないので断る。
  if (!translationOnly(t)) {
    throw new Error('見本の bundle は平行移動だけの site_transform を扱う');
  }
  // サイト座標 → データセット座標(site_transform の逆)。向きは回しが無いのでそのまま。
  const toDataset = (p: readonly number[]): Vec3 => [p[0]! - t.tx, p[1]! - t.ty, p[2]! - t.tz];
  return { def, dataset, t, toDataset };
}

/** パノラマ: info.list の名前は 5 桁(実物と同じ)。位置・向き・足元はデータセット座標で書く。 */
function putPanoramas(files: Map<string, Buffer>, folder: string, panoramas: readonly PanoDef[], toDataset: (p: readonly number[]) => Vec3): void {
  const nameOf = (n: number): string => String(n).padStart(5, '0');
  files.set(`${folder}/pano/info.list`, Buffer.from(panoramas.map((p) => `${nameOf(p.number)}\n`).join(''), 'utf8'));
  for (const p of panoramas) {
    const name = nameOf(p.number);
    const pose = p.pose;
    files.set(`${folder}/pano/${name}.nvr`, p.bytes);
    const footprint = pose.scs_floor_location === undefined ? {} : { footprint: { position: toDataset(pose.scs_floor_location) } };
    files.set(`${folder}/info/${name}-info.json`, json({ cam_head: { position: toDataset(pose.scs_location), quaternion: [...pose.scs_orientation] }, ...footprint }));
  }
}

/** alignment.json(site_transform)の中身。 */
const alignmentOf = (t: SiteTransform): Buffer =>
  json({ site_transform: { r11: t.r11, r12: t.r12, r13: t.r13, r21: t.r21, r22: t.r22, r23: t.r23, r31: t.r31, r32: t.r32, r33: t.r33, tx: t.tx, ty: t.ty, tz: t.tz } });

/** 階の 1 つ(site_model.json の FLOOR)。ring はサイト座標の xy の輪(閉じていなければ閉じる)。 */
export interface BundleFloor {
  readonly id: number;
  readonly name: string;
  readonly zMin: number;
  readonly zMax: number;
  readonly ring: readonly (readonly number[])[];
}

/** site_model.json(BUILDING の下に FLOOR を並べる。geometry_hash は見本と同じ)。 */
function siteModelOf(floors: readonly BundleFloor[]): Buffer {
  const closed = (ring: BundleFloor['ring']): number[][] => {
    const pts = ring.map((p) => [p[0]!, p[1]!]);
    const [first, last] = [pts[0]!, pts.at(-1)!];
    return first[0] === last[0] && first[1] === last[1] ? pts : [...pts, first];
  };
  return json([{ id: 1401, type: 'BUILDING', name: 'Building', children: floors.map((f) => ({ id: f.id, type: 'FLOOR', name: f.name, scs_z_min: f.zMin, scs_z_max: f.zMax, scs_polygon: { type: 'Polygon', coordinates: [closed(f.ring)] }, geometry_hash: SAMPLE_GEOMETRY_HASH })) }]);
}

/** siteBundle に渡す見本のサイト。 */
export interface SiteBundleInput {
  readonly serial: string;
  /** bundle_<serial>.json の name。 */
  readonly name: string;
  /** データセットのフォルダ名(dataset.json の dataset_id と同じ)。 */
  readonly folder: string;
  readonly dataset: DatasetDef;
  /** 入れるパノラマ(省けば無し。info.list は空で置く)。 */
  readonly panoramas?: readonly PanoDef[];
  /** 階(省けば site_model.json を置かない)。 */
  readonly floors?: readonly BundleFloor[];
}

const IDENTITY: SiteTransform = { r11: 1, r12: 0, r13: 0, r21: 0, r22: 1, r23: 0, r31: 0, r32: 0, r33: 1, tx: 0, ty: 0, tz: 0 };

/**
 * 偽 IVION の見本のサイトの 1 つのデータセットを bundle の zip に詰める(makeSampleBundle と同じ形。地図・グリッドマップは入れない)。
 * site_transform はデータセットの transform(無ければ恒等)で、平行移動だけを扱う(データセット座標 = サイト座標 − 平行移動)。
 */
export function siteBundle(input: SiteBundleInput): Buffer {
  const { serial, folder, dataset } = input;
  const t = dataset.transform ?? IDENTITY;
  if (!translationOnly(t)) throw new Error('siteBundle は平行移動だけの site_transform を扱う');
  const toDataset = (p: readonly number[]): Vec3 => [p[0]! - t.tx, p[1]! - t.ty, p[2]! - t.tz];
  const panoramas = input.panoramas ?? [];
  const files = new Map<string, Buffer>();
  files.set(`bundle_${serial}.json`, json({ name: input.name, serial, datasets: [folder] }));
  files.set(`${folder}/dataset.json`, json({ dataset: { dataset_id: folder, name: dataset.name }, artifacts: { panorama_format: 'equirectangular' } }));
  files.set(`${folder}/alignment.json`, alignmentOf(t));
  putPanoramas(files, folder, panoramas, toDataset);
  files.set(`${folder}/panorama_visibility.json`, json(panoramas.map((p) => ({ id: p.number, hidden: false }))));
  putCloud(files, folder, dataset.cloud());
  if (input.floors !== undefined) files.set(`bundle_${serial}/site_model.json`, siteModelOf(input.floors));
  return zipOf(files);
}

/** 点群: 偽の IVION が cloud/ の下で配る 3 つ。 */
function putCloud(files: Map<string, Buffer>, to: string, cloud: Cloud): void {
  const whole = (file: 'hierarchy.bin' | 'octree.bin'): Buffer => {
    const source = cloud.file('cloud', file)!;
    return Buffer.from(source.read(0, source.size));
  };
  files.set(`${to}/cloud/metadata.json`, Buffer.from(JSON.stringify(cloud.metadata), 'utf8'));
  files.set(`${to}/cloud/hierarchy.bin`, whole('hierarchy.bin'));
  files.set(`${to}/cloud/octree.bin`, whole('octree.bin'));
}

/** グリッドマップ(占有地図)の 2 ファイル。 */
function putGridmap(files: Map<string, Buffer>, folder: string, room: SampleRoom): void {
  files.set(`${folder}/maps/map.2cm.png`, room.dataset.gridmapImage!.png);
  files.set(`${folder}/maps/map.2cm.yaml`, Buffer.from(room.dataset.gridmapImage!.yaml, 'utf8'));
}

function zipOf(files: ReadonlyMap<string, Buffer>): Buffer {
  const input: Zippable = {};
  for (const [name, bytes] of files) input[name] = [new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength), { level: 6 }];
  return Buffer.from(zipSync(input));
}

/**
 * 見本の bundle を作る。omit は名前の一致するエントリを入れない。
 * panoLevels: 'doubling' は、パノラマの 4 つの段のタイルの大きさが 2 倍ずつ(core の書き出しが通る形。詳細設計 §73.11)。省けば今の形(手順 3 の E2E が使う)。
 * overlap が真なら、2 つ目のデータセット SAMPLE_OVERLAP_FOLDER(overlapRoomCloud の点群だけ)を足す。
 */
export async function makeSampleBundle(opts: { readonly serial?: string; readonly omit?: readonly string[]; readonly panoLevels?: 'doubling'; readonly overlap?: boolean } = {}): Promise<SampleBundle> {
  const serial = opts.serial ?? SAMPLE_SERIAL;
  const room = await sampleRoom(opts.panoLevels);
  const { def, dataset, t } = room;
  const folder = SAMPLE_DATASET_FOLDER;
  const files = new Map<string, Buffer>();

  const folders = opts.overlap === true ? [folder, SAMPLE_OVERLAP_FOLDER] : [folder];
  files.set(`bundle_${serial}.json`, json({ name: SAMPLE_NAME, serial, datasets: folders }));
  const alignment = alignmentOf(t);
  files.set(`${folder}/dataset.json`, json({ dataset: { dataset_id: folder, name: dataset.name }, artifacts: { panorama_format: 'equirectangular' } }));
  files.set(`${folder}/alignment.json`, alignment);

  putPanoramas(files, folder, def.panoramas ?? [], room.toDataset);
  const panoramas = def.panoramas ?? [];
  files.set(`${folder}/panorama_visibility.json`, json(panoramas.map((p) => ({ id: p.number, hidden: false }))));

  putCloud(files, folder, dataset.cloud());
  if (opts.overlap === true) {
    files.set(`${SAMPLE_OVERLAP_FOLDER}/dataset.json`, json({ dataset: { dataset_id: SAMPLE_OVERLAP_FOLDER, name: SAMPLE_OVERLAP_FOLDER } }));
    files.set(`${SAMPLE_OVERLAP_FOLDER}/alignment.json`, alignment);
    // パノラマは無いが、可視性のファイルが無いと core が知らせ(VISIBILITY_MISSING)を出すので空で置く。
    files.set(`${SAMPLE_OVERLAP_FOLDER}/panorama_visibility.json`, json([]));
    putCloud(files, SAMPLE_OVERLAP_FOLDER, overlapRoomCloud());
  }

  putGridmap(files, folder, room);

  // 階(1F だけ)とカラーの地図。info.xml の offset は根のタイルの中心(サイト座標の xy)、tile_size は根の一辺(m)。
  const tiled = def.tiledMaps![0]!;
  const [sx, sy, sz] = [t.tx, t.ty, t.tz];
  const ring = [[sx, sy], [sx + ROOM.x, sy], [sx + ROOM.x, sy + ROOM.y], [sx, sy + ROOM.y], [sx, sy]];
  const floorId = /maps-([^/]+)\.nvr$/.exec(MAP_TILED.file)![1]!;
  const pixelSize = tiled.sizeM / 2 ** tiled.depth / tiled.tilePx;
  const infoXml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<map_info>',
    `  <building><id>1</id><offset><x>${tiled.center[0]}</x><y>${tiled.center[1]}</y></offset><pixel_size>${pixelSize}</pixel_size></building>`,
    `  <floor><depth>${tiled.depth}</depth><quadtree>${tiled.quadtree}</quadtree><tile_size>${tiled.sizeM}</tile_size><tile_size_px>${tiled.tilePx}</tile_size_px><floor_id>${floorId}</floor_id><geometry_hash>${SAMPLE_GEOMETRY_HASH}</geometry_hash></floor>`,
    '</map_info>',
    '',
  ].join('\n');
  files.set(`bundle_${serial}/site_model.json`, siteModelOf([{ id: MAP_TILED.floorId, name: '1F', zMin: sz - 0.5, zMax: sz + 3.5, ring }]));
  files.set(`bundle_${serial}/maps/building_1/info.xml`, Buffer.from(infoXml, 'utf8'));
  files.set(`bundle_${serial}/maps/building_1/maps-${floorId}.nvr`, tiled.nvr);

  const omit = new Set(opts.omit ?? []);
  for (const name of [...files.keys()]) if (omit.has(name)) files.delete(name);
  return { bytes: zipOf(files), serial, name: SAMPLE_NAME, datasetFolder: folder, files };
}

/**
 * 見本の NVD を作る(詳細設計 §75.1)。見本の bundle の 1 つ目のデータセットの点群・.nvr・info.list・info/*-info.json を SAMPLE_NVD_FOLDER の下に置き直す。
 * 実物の NVD の形: 全部が 1 つのフォルダの下で、bundle_*・alignment.json・panorama_visibility.json を持たない。サイトの変換は恒等になるので、位置はデータセット座標のまま。
 * パノラマの段は 'doubling'(書き出しが通る形)。gridmap が真のときだけ maps/map.2cm.png・.yaml(占有地図)を入れる。
 */
export async function makeSampleNvd(opts: { readonly gridmap?: boolean } = {}): Promise<SampleBundle> {
  const room = await sampleRoom('doubling');
  const folder = SAMPLE_NVD_FOLDER;
  const files = new Map<string, Buffer>();
  files.set(`${folder}/dataset.json`, json({ dataset: { dataset_id: SAMPLE_DATASET_FOLDER, dataset_uuid: SAMPLE_NVD_UUID, name: SAMPLE_NVD_NAME }, artifacts: { panorama_format: 'equirectangular' } }));
  putPanoramas(files, folder, room.def.panoramas ?? [], room.toDataset);
  putCloud(files, folder, room.dataset.cloud());
  if (opts.gridmap === true) putGridmap(files, folder, room);
  return { bytes: zipOf(files), serial: SAMPLE_NVD_UUID, name: SAMPLE_NVD_NAME, datasetFolder: folder, files };
}
