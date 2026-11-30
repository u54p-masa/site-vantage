// 試験用の見本の bundle(詳細設計 §72.9)。panoMapSite()(pano-map-site.ts)の部屋を、NavVis の機器が書き出す zip の形に詰める。
// 点群・.nvr・グリッドマップ・カラーの地図は、偽の IVION が配るのと同じバイト列を使う。データセットは 1 つ、階は 1F だけ。
// overlap が真なら、同じ部屋を粗く撮った点群だけのデータセット(map-room-b)を 2 つ目に足す(重なりの整理の見本。詳細設計 §74.6)。
import { type Zippable, zipSync } from 'fflate';
import type { SiteDef } from './catalog.ts';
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

/**
 * 見本の bundle を作る。nvd は bundle_<serial>.json と bundle_<serial>/ を入れない。omit は名前の一致するエントリを入れない。
 * panoLevels: 'doubling' は、パノラマの 4 つの段のタイルの大きさが 2 倍ずつ(core の書き出しが通る形。詳細設計 §73.11)。省けば今の形(手順 3 の E2E が使う)。
 * overlap が真なら、2 つ目のデータセット SAMPLE_OVERLAP_FOLDER(overlapRoomCloud の点群だけ)を足す。
 */
export async function makeSampleBundle(opts: { readonly serial?: string; readonly nvd?: boolean; readonly omit?: readonly string[]; readonly panoLevels?: 'doubling'; readonly overlap?: boolean } = {}): Promise<SampleBundle> {
  const serial = opts.serial ?? SAMPLE_SERIAL;
  const def = await (opts.panoLevels === 'doubling' ? (doublingSite ??= panoMapSite({ levels: 'doubling' })) : (site ??= panoMapSite()));
  const dataset = def.datasets[0]!;
  const t = dataset.transform!;
  // 見本の site_transform は平行移動だけ(panoMapSite の translate)。回しがあると下の逆の当て方が合わないので断る。
  if (t.r11 !== 1 || t.r12 !== 0 || t.r13 !== 0 || t.r21 !== 0 || t.r22 !== 1 || t.r23 !== 0 || t.r31 !== 0 || t.r32 !== 0 || t.r33 !== 1) {
    throw new Error('見本の bundle は平行移動だけの site_transform を扱う');
  }
  // サイト座標 → データセット座標(site_transform の逆)。向きは回しが無いのでそのまま。
  const toDataset = (p: readonly number[]): Vec3 => [p[0]! - t.tx, p[1]! - t.ty, p[2]! - t.tz];
  const folder = SAMPLE_DATASET_FOLDER;
  const json = (value: unknown): Buffer => Buffer.from(JSON.stringify(value, null, 2), 'utf8');
  const files = new Map<string, Buffer>();

  const folders = opts.overlap === true ? [folder, SAMPLE_OVERLAP_FOLDER] : [folder];
  files.set(`bundle_${serial}.json`, json({ name: SAMPLE_NAME, serial, datasets: folders }));
  const alignment = json({ site_transform: { r11: t.r11, r12: t.r12, r13: t.r13, r21: t.r21, r22: t.r22, r23: t.r23, r31: t.r31, r32: t.r32, r33: t.r33, tx: t.tx, ty: t.ty, tz: t.tz } });
  files.set(`${folder}/dataset.json`, json({ dataset: { dataset_id: folder, name: dataset.name }, artifacts: { panorama_format: 'equirectangular' } }));
  files.set(`${folder}/alignment.json`, alignment);

  // パノラマ: info.list の名前は 5 桁(実物と同じ)。位置・向き・足元はデータセット座標で書く。
  const panoramas = def.panoramas ?? [];
  const nameOf = (n: number): string => String(n).padStart(5, '0');
  files.set(`${folder}/pano/info.list`, Buffer.from(panoramas.map((p) => `${nameOf(p.number)}\n`).join(''), 'utf8'));
  for (const p of panoramas) {
    const name = nameOf(p.number);
    const pose = p.pose;
    files.set(`${folder}/pano/${name}.nvr`, p.bytes);
    const footprint = pose.scs_floor_location === undefined ? {} : { footprint: { position: toDataset(pose.scs_floor_location) } };
    files.set(`${folder}/info/${name}-info.json`, json({ cam_head: { position: toDataset(pose.scs_location), quaternion: [...pose.scs_orientation] }, ...footprint }));
  }
  files.set(`${folder}/panorama_visibility.json`, json(panoramas.map((p) => ({ id: p.number, hidden: false }))));

  // 点群: 偽の IVION が cloud/ の下で配る 3 つ。
  const putCloud = (to: string, cloud: Cloud): void => {
    const whole = (file: 'hierarchy.bin' | 'octree.bin'): Buffer => {
      const source = cloud.file('cloud', file)!;
      return Buffer.from(source.read(0, source.size));
    };
    files.set(`${to}/cloud/metadata.json`, Buffer.from(JSON.stringify(cloud.metadata), 'utf8'));
    files.set(`${to}/cloud/hierarchy.bin`, whole('hierarchy.bin'));
    files.set(`${to}/cloud/octree.bin`, whole('octree.bin'));
  };
  putCloud(folder, dataset.cloud());
  if (opts.overlap === true) {
    files.set(`${SAMPLE_OVERLAP_FOLDER}/dataset.json`, json({ dataset: { dataset_id: SAMPLE_OVERLAP_FOLDER, name: SAMPLE_OVERLAP_FOLDER } }));
    files.set(`${SAMPLE_OVERLAP_FOLDER}/alignment.json`, alignment);
    // パノラマは無いが、可視性のファイルが無いと core が知らせ(VISIBILITY_MISSING)を出すので空で置く。
    files.set(`${SAMPLE_OVERLAP_FOLDER}/panorama_visibility.json`, json([]));
    putCloud(SAMPLE_OVERLAP_FOLDER, overlapRoomCloud());
  }

  // グリッドマップ。
  files.set(`${folder}/maps/map.2cm.png`, dataset.gridmapImage!.png);
  files.set(`${folder}/maps/map.2cm.yaml`, Buffer.from(dataset.gridmapImage!.yaml, 'utf8'));

  // 階(1F だけ)とカラーの地図。info.xml の offset は根のタイルの中心(サイト座標の xy)、tile_size は根の一辺(m)。
  const tiled = def.tiledMaps![0]!;
  const [sx, sy, sz] = [t.tx, t.ty, t.tz];
  const ring = [[sx, sy], [sx + ROOM.x, sy], [sx + ROOM.x, sy + ROOM.y], [sx, sy + ROOM.y], [sx, sy]];
  const floorId = /maps-([^/]+)\.nvr$/.exec(MAP_TILED.file)![1]!;
  const siteModel = [{ id: 1401, type: 'BUILDING', name: 'Building', children: [{ id: MAP_TILED.floorId, type: 'FLOOR', name: '1F', scs_z_min: sz - 0.5, scs_z_max: sz + 3.5, scs_polygon: { type: 'Polygon', coordinates: [ring] }, geometry_hash: SAMPLE_GEOMETRY_HASH }] }];
  const pixelSize = tiled.sizeM / 2 ** tiled.depth / tiled.tilePx;
  const infoXml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<map_info>',
    `  <building><id>1</id><offset><x>${tiled.center[0]}</x><y>${tiled.center[1]}</y></offset><pixel_size>${pixelSize}</pixel_size></building>`,
    `  <floor><depth>${tiled.depth}</depth><quadtree>${tiled.quadtree}</quadtree><tile_size>${tiled.sizeM}</tile_size><tile_size_px>${tiled.tilePx}</tile_size_px><floor_id>${floorId}</floor_id><geometry_hash>${SAMPLE_GEOMETRY_HASH}</geometry_hash></floor>`,
    '</map_info>',
    '',
  ].join('\n');
  files.set(`bundle_${serial}/site_model.json`, json(siteModel));
  files.set(`bundle_${serial}/maps/building_1/info.xml`, Buffer.from(infoXml, 'utf8'));
  files.set(`bundle_${serial}/maps/building_1/maps-${floorId}.nvr`, tiled.nvr);

  const omit = new Set(opts.omit ?? []);
  for (const name of [...files.keys()]) {
    const nvdDrop = opts.nvd === true && (name === `bundle_${serial}.json` || name.startsWith(`bundle_${serial}/`));
    if (nvdDrop || omit.has(name)) files.delete(name);
  }
  const input: Zippable = {};
  for (const [name, bytes] of files) input[name] = [new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength), { level: 6 }];
  return { bytes: Buffer.from(zipSync(input)), serial, name: SAMPLE_NAME, datasetFolder: folder, files };
}
