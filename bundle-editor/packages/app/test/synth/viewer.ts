// アプリ用の合成データ(詳細設計 §5.18)。core の合成データ(packages/core/test/synth)を相対パスで使う。
import { MessageChannel, type MessagePort } from 'node:worker_threads';
import { encode } from 'fast-png';
import { IDENTITY_SITE_TRANSFORM, makeBundle, type SynthBundle, type SynthDatasetSpec } from '../../../core/test/synth/bundle.ts';
import { makeDepthPng, makeNvr, packSynthNvr, SYNTH_NVR_VERSION, type NvrCorruption } from '../../../core/test/synth/nvr.ts';
import { makeIndexedPng, naiveCubeDirection, naiveEquirectDirection } from '../../../core/test/synth/mask.ts';
import type { MakePotreeOptions } from '../../../core/test/synth/potree.ts';
import type { SynthZipEntry } from '../../../core/test/synth/zip.ts';
import { ReaderService, type ReaderServiceOptions } from '../../src/reader/reader-service.ts';
import type { FromReader, Op, OpTypes, Priority, ToReader } from '../../src/shared/protocol.ts';

export type V3 = readonly [number, number, number];
export type Q4 = readonly [number, number, number, number];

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

// ---- 深度の場面 ----

export type Format = 'equirect' | 'cubemap';

/** 深度タイルの大きさ(正距円筒は 8 × 8 で W = 64・H = 32、キューブは 8 × 4 で面の一辺 16)。 */
export const DEPTH_TILE = { equirect: [8, 8], cubemap: [8, 4] } as const;

export interface DepthSceneOptions {
  readonly format: Format;
  /** 局所座標の方向 → 深度(mm。0 は距離なし)。 */
  readonly depth: (d: V3) => number;
  /** インデックスカラーで書く。 */
  readonly indexed?: boolean;
  /** 画像タイルの中身(既定は jpeg の印を付けた数バイト)。 */
  readonly image?: (k: number) => Buffer;
  /** 深度タイルの中身の上書き(壊れた png など)。 */
  readonly depthEntry?: (k: number) => Buffer | undefined;
}

export const JPEG_MAGIC = Buffer.from([0xff, 0xd8, 0xff]);
export const WEBP_MAGIC = (k: number): Buffer => Buffer.concat([Buffer.from('RIFF'), Buffer.from([k & 0xff, 0, 0, 0]), Buffer.from('WEBP')]);

/** 画像のエントリ: k が偶数なら jpeg、奇数なら webp の印。 */
export function markedTile(k: number): Buffer {
  return k % 2 === 0 ? Buffer.concat([JPEG_MAGIC, Buffer.from([k & 0xff, (k >> 8) & 0xff])]) : WEBP_MAGIC(k);
}

/** 深度タイルの値(mm)。 */
export function depthTileValues(format: Format, k: number, depth: (d: V3) => number): number[] {
  const imageCount = format === 'equirect' ? 128 : 192;
  const m = k - imageCount;
  const [tw, th] = DEPTH_TILE[format];
  const values: number[] = [];
  if (format === 'equirect') {
    const col = m % 8;
    const row = Math.floor(m / 8);
    for (let j = 0; j < th; j++) {
      for (let i = 0; i < tw; i++) values.push(depth(naiveEquirectDirection(8 * tw, 4 * th, col * tw + i + 0.5, row * th + j + 0.5)));
    }
  } else {
    const face = Math.floor(m / 8);
    const s = m % 8;
    const col = s % 2;
    const row = Math.floor(s / 2);
    for (let j = 0; j < th; j++) {
      for (let i = 0; i < tw; i++) values.push(depth(naiveCubeDirection(2 * tw, face, col * tw + i + 0.5, row * th + j + 0.5)));
    }
  }
  return values;
}

/** 局所座標に置いた場面の深度タイルを持つ nvr。 */
export function makeDepthScene(options: DepthSceneOptions): Buffer {
  const { format } = options;
  const imageCount = format === 'equirect' ? 128 : 192;
  const [tw, th] = DEPTH_TILE[format];
  return makeNvr({
    format,
    entry: (k) => {
      if (k < imageCount) return (options.image ?? markedTile)(k);
      const override = options.depthEntry?.(k);
      if (override !== undefined) return override;
      const values = depthTileValues(format, k, options.depth);
      if (options.indexed) {
        const distinct = [...new Set(values)];
        const lookup = new Map(distinct.map((v, i) => [v, i]));
        return makeIndexedPng(values.map((v) => lookup.get(v) ?? 0), distinct.map((v) => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff]), { width: tw, height: th, bitDepth: 8 });
      }
      return makeDepthPng(values, { width: tw, height: th });
    },
  }).bytes;
}

// ---- bundle ----

export interface ViewerPanorama {
  readonly name: string;
  readonly camHead?: V3;
  readonly quaternion?: Q4;
  /** null は footprint を書かない。 */
  readonly footprint?: V3 | null;
  readonly hidden?: boolean;
  /** null は nvr を置かない。既定は印付きのタイルと深度 0 の nvr。 */
  readonly nvr?: Buffer | null;
}

export interface ViewerDataset {
  readonly folder: string;
  readonly name?: string;
  readonly siteTransform?: Readonly<Record<string, number>>;
  readonly format?: Format;
  readonly panoramas: readonly ViewerPanorama[];
  /** 既定は点群なし。 */
  readonly cloud?: MakePotreeOptions | null;
  /** 地図。null は置かない。 */
  readonly map?: { readonly png?: Buffer | null; readonly yaml?: string | null } | null;
  readonly visibility?: 'absent';
}

// ---- サイト地図(maps/building_<id>/info.xml と maps-<floor_id>.nvr。詳細設計 §5.18) ----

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

export interface MakeViewerBundleOptions {
  readonly serial?: string;
  /** サイト地図。 */
  readonly siteMaps?: readonly SynthSiteMapBuilding[];
  readonly datasets?: readonly ViewerDataset[];
  /** site_model.json の中身。null は置かない。 */
  readonly siteModel?: string | null;
  /** metadata-backup/ の下に置く site_model.json。 */
  readonly backupSiteModel?: string;
}

/** z 軸まわりの回転と並進。 */
export function rotZ(deg: number, t: V3 = [0, 0, 0]): Record<string, number> {
  const r = (deg * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  return { r11: c, r12: -s, r13: 0, r21: s, r22: c, r23: 0, r31: 0, r32: 0, r33: 1, tx: t[0], ty: t[1], tz: t[2] };
}

/** 既定: 回転を持つ 2 データセットが 2 つの階(1F [−1, 2)・2F [2, 5))にまたがる。 */
export function defaultViewerDatasets(): ViewerDataset[] {
  return [
    {
      folder: 'ds-a',
      name: 'A',
      siteTransform: rotZ(30, [1, 2, 0]),
      panoramas: [
        { name: '00000', camHead: [0, 0, 1.5], footprint: [0, 0, 0] },
        { name: '00001', camHead: [2, 0, 1.5], footprint: [2, 0, 0] },
      ],
      map: {},
    },
    {
      folder: 'ds-b',
      name: 'B',
      siteTransform: rotZ(90, [0, 0, 3]),
      panoramas: [
        { name: '00000', camHead: [0, 0, 1.5], footprint: [0, 0, 0] },
        { name: '00001', camHead: [1, 0, 1.5], footprint: [1, 0, 0] },
      ],
      map: {},
    },
  ];
}

export const DEFAULT_SITE_MODEL = makeSiteModel([
  { name: 'B1', floors: [{ name: '2F', zMin: 2, zMax: 5 }, { name: '1F', zMin: -1, zMax: 2 }] },
]);

const json = (v: unknown): string => JSON.stringify(v);

export function makeViewerBundle(options: MakeViewerBundleOptions = {}): SynthBundle {
  const serial = options.serial ?? '123';
  const datasets: SynthDatasetSpec[] = (options.datasets ?? defaultViewerDatasets()).map((d) => {
    const format = d.format ?? 'equirect';
    const extra: SynthZipEntry[] = [];
    for (const p of d.panoramas) {
      const info: Record<string, unknown> = { cam_head: { position: p.camHead ?? [0, 0, 1.5], quaternion: p.quaternion ?? [1, 0, 0, 0] } };
      if (p.footprint !== null) info['footprint'] = { position: p.footprint ?? [0, 0, 0] };
      extra.push({ name: `info/${p.name}-info.json`, data: json(info) });
    }
    if (d.map !== null && d.map !== undefined) {
      if (d.map.png !== null) extra.push({ name: 'maps/map.2cm.png', data: d.map.png ?? makeMapPng() });
      if (d.map.yaml !== null) extra.push({ name: 'maps/map.2cm.yaml', data: d.map.yaml ?? makeMapYaml() });
    }
    return {
      folder: d.folder,
      name: d.name ?? `name-${d.folder}`,
      panoramaFormat: format,
      siteTransform: d.siteTransform ?? IDENTITY_SITE_TRANSFORM,
      panoramas: d.panoramas.map((p) => ({
        name: p.name,
        info: false,
        hidden: p.hidden ?? false,
        nvr: p.nvr === null ? null : (p.nvr ?? makeDepthScene({ format, depth: () => 0 })),
      })),
      cloud: d.cloud ?? null,
      ply: null,
      ...(d.visibility === 'absent' ? { visibility: 'absent' as const } : {}),
      extraEntries: extra,
    };
  });
  const extraEntries: SynthZipEntry[] = [];
  if (options.siteModel !== null) extraEntries.push({ name: `bundle_${serial}/site_model.json`, data: options.siteModel ?? DEFAULT_SITE_MODEL });
  if (options.backupSiteModel !== undefined) extraEntries.push({ name: `bundle_${serial}/metadata-backup/site_model.json`, data: options.backupSiteModel });
  for (const b of options.siteMaps ?? []) {
    const dir = `bundle_${serial}/maps/${b.folder}`;
    if (b.infoXml !== null) extraEntries.push({ name: `${dir}/info.xml`, data: b.infoXml });
    if (b.bak !== undefined) extraEntries.push({ name: `${dir}/info.xml.bak`, data: b.bak });
    for (const [id, bytes] of Object.entries(b.nvrs)) extraEntries.push({ name: `${dir}/maps-${id}.nvr`, data: bytes });
  }
  return makeBundle({ serial, datasets, extraEntries });
}

// ---- 読み取りプロセスの口 ----

export interface ConnectedReader {
  readonly service: ReaderService;
  /** 届いたメッセージ(順)。 */
  readonly received: FromReader[];
  request<O extends Op>(op: O, args: OpTypes[O]['args'], priority?: Priority): { id: number; response: Promise<FromReader & { t: 'res' }> };
  cancel(id: number): void;
  send(message: ToReader): void;
  /** id の応答の数。 */
  responsesFor(id: number): number;
  close(): void;
}

/** ReaderService に Node の MessageChannel をつないだ組。 */
export function connectReader(options: ReaderServiceOptions = {}): ConnectedReader {
  const channel = new MessageChannel();
  const servicePort: MessagePort = channel.port1;
  const clientPort: MessagePort = channel.port2;
  const service = new ReaderService(
    {
      send: (m) => servicePort.postMessage(m),
      onMessage: (listener) => servicePort.on('message', (m: ToReader) => listener(m)),
    },
    options,
  );
  const received: FromReader[] = [];
  const waiters = new Map<number, (m: FromReader & { t: 'res' }) => void>();
  clientPort.on('message', (m: FromReader) => {
    received.push(m);
    if (m.t === 'res') waiters.get(m.id)?.(m);
  });
  let nextId = 1;
  return {
    service,
    received,
    request(op, args, priority = 'current') {
      const id = nextId++;
      const response = new Promise<FromReader & { t: 'res' }>((resolve) => waiters.set(id, resolve));
      clientPort.postMessage({ t: 'req', id, op, args, priority });
      return { id, response };
    },
    cancel(id) {
      clientPort.postMessage({ t: 'cancel', id });
    },
    send(message) {
      clientPort.postMessage(message);
    },
    responsesFor(id) {
      return received.filter((m) => m.t === 'res' && m.id === id).length;
    },
    close() {
      servicePort.close();
      clientPort.close();
    },
  };
}
