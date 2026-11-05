// カラーの地図(IVION の tiled_maps)の一覧の読み取りと、階ごとのタイルの .nvr の取り寄せと分解(詳細設計 §21.3.5、機能設計 §20.5.5)。
// 形は kke の実物(IVION 12.1.6 の Web のビューワのミニマップ・平面図の通信、2026-11-04)で確かめた: 一覧は GET /api/site/{id}/tiled_maps、
// タイルは storage_file_path(<サイト>/datasets_web/bundle_<UUID>/maps/building_<n>/maps-<k>.nvr)を、2〜3 番目の区間を prefix_in_site にした署名付き URL で読む。
// .nvr のエントリ k が四分木(shared/tiled-map.ts)の幅優先の順のノード k の 256 px の RGBA の PNG。
// 接続中は Web のビューワと同じく、末尾の目次(サイズ表とフッタ)を読んでから要るエントリだけを範囲の要求で読む(詳細設計 §37.3.1、機能設計 §37.3)。
import { parseQuadtree } from '../../shared/tiled-map.ts';
import type { TiledMapInfo } from '../../shared/viewer-api.ts';
import { NVR_FOOTER_SIZE, parseNvrContainer } from '../ai/nvr.ts';
import { IvionError } from '../ivion-client.ts';
import type { FileProbe } from '../cache/dataset-version.ts';
import type { ByteSink, PinSource } from '../site-session.ts';
import type { ViewerDiskStore } from './viewer-service.ts';

/** 同時に読むエントリの数(詳細設計 §37.3.1)。 */
export const TILED_FETCH_CONCURRENCY = 8;
/** メモリに持つ階の数。 */
export const VIEWER_TILED_KEEP = 2;
/** 四分木の段の上限(kke は 5。これより深い地図は形の違いとして外す)。 */
const MAX_DEPTH = 12;

/** 一覧の 1 行(main だけが持つ。storagePath は renderer へ出さない)。 */
export interface TiledMapRow extends TiledMapInfo {
  readonly storagePath: string;
  /** 四分木のノードの数(.nvr のエントリの数と比べる)。 */
  readonly nodeCount: number;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const SEGMENT = /^[A-Za-z0-9._-]+$/;

/** storage_file_path → 署名の接頭辞(2〜3 番目の区間)。先頭の区間がサイト ID でない・区間が 4 つ未満・安全でない区間・.nvr で終わらなければ null。 */
export function tiledMapPrefix(storagePath: string, siteId: number): string | null {
  const segments = storagePath.split('/');
  if (segments.length < 4 || !storagePath.endsWith('.nvr')) return null;
  if (!segments.every((s) => SEGMENT.test(s) && s !== '.' && s !== '..')) return null;
  if (segments[0] !== String(siteId)) return null;
  return `${segments[1]}/${segments[2]}`;
}

/** id・floor_id(数か空でない文字列)を文字列へ。 */
const idText = (v: unknown): string | null => (typeof v === 'number' && Number.isSafeInteger(v) ? String(v) : typeof v === 'string' && v !== '' && v.length <= 200 ? v : null);

/**
 * tiled_maps の本文 → 使える行(機能設計 §20.5.5)。type が TILED_PYRAMID・outdoor が真でない・id が安全な整数・floor_id が数か文字列・
 * storage_file_path が tiledMapPrefix で読める・map_size_m と tile_size_px が正・max_depth が 0〜12 の整数・quadtree が四分木として読める・
 * scs_location が数 3 つ・scs_orientation が数 4 つの行だけ。yaw = 2 atan2(qz, qw)。本文が JSON の配列でなければ空。
 */
export function parseTiledMaps(body: Uint8Array, siteId: number): TiledMapRow[] {
  let rows: unknown;
  try {
    rows = JSON.parse(new TextDecoder().decode(body));
  } catch {
    return [];
  }
  if (!Array.isArray(rows)) return [];
  const out: TiledMapRow[] = [];
  for (const row of rows) {
    if (!isRecord(row)) continue;
    const { id, floor_id: floor, type, outdoor, storage_file_path: path, map_size_m: size, tile_size_px: px, max_depth: depth, quadtree, scs_location: loc, scs_orientation: q } = row;
    if (type !== 'TILED_PYRAMID' || outdoor === true) continue;
    if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 0) continue;
    const floorId = idText(floor);
    if (floorId === null || typeof path !== 'string' || tiledMapPrefix(path, siteId) === null) continue;
    if (!finite(size) || size <= 0 || !finite(px) || px <= 0 || typeof depth !== 'number' || !Number.isInteger(depth) || depth < 0 || depth > MAX_DEPTH) continue;
    if (typeof quadtree !== 'string') continue;
    const nodes = parseQuadtree(quadtree, depth);
    if (nodes === null) continue;
    if (!Array.isArray(loc) || loc.length !== 3 || !loc.every(finite)) continue;
    if (!Array.isArray(q) || q.length !== 4 || !q.every(finite)) continue;
    const [qw, , , qz] = q as [number, number, number, number];
    out.push({
      id,
      floorId,
      center: [loc[0] as number, loc[1] as number, loc[2] as number],
      yaw: 2 * Math.atan2(qz, qw),
      sizeM: size,
      tilePx: px,
      depth,
      quadtree,
      storagePath: path,
      nodeCount: nodes.length,
    });
  }
  return out;
}

/** 諸元だけ(renderer へ出す形。パスとノードの数を落とす)。 */
export function tiledInfo(row: TiledMapRow): TiledMapInfo {
  const { storagePath: _path, nodeCount: _count, ...info } = row;
  return info;
}

/** .nvr を分けたエントリ(PNG の列)。入れ物として読めない・数が nodeCount と違えば null。 */
export function splitTiledMap(nvr: Uint8Array, nodeCount: number): Uint8Array[] | null {
  const entries = parseNvrContainer(nvr);
  return entries === null || entries.length !== nodeCount ? null : entries;
}

/** PIN の読み手のうち、一覧の本文の口。 */
export interface TiledPinList {
  tiledMaps(): Promise<Uint8Array | null>;
}

/** 一覧: offline なら PIN の本文(無ければ空)、接続中なら readApi('tiled_maps')(404 は空。他の失敗は投げる)。 */
export async function readTiledMapList(source: Pick<PinSource, 'readApi'>, pinned: TiledPinList | null, offline: boolean, siteId: number): Promise<TiledMapRow[]> {
  if (offline) {
    const body = pinned === null ? null : await pinned.tiledMaps();
    return body === null ? [] : parseTiledMaps(body, siteId);
  }
  try {
    return parseTiledMaps(await source.readApi('tiled_maps'), siteId);
  } catch (error) {
    if (error instanceof IvionError && error.kind === 'notFound') return [];
    throw error;
  }
}

/** ノード k のエントリの位置と長さ(詳細設計 §37.3.1)。 */
export interface TiledIndex {
  readonly offsets: readonly number[];
  readonly sizes: readonly number[];
  /** 読んだときの大きさと ETag(ディスクキャッシュのキー。詳細設計 §43.4.3)。parseTiledIndex は付けない。 */
  readonly probe?: FileProbe;
}

/** ディスクキャッシュから引く・書く(省略・null なら IVION だけ)。hit は引けたとき呼ぶ。 */
export interface TiledDisk {
  readonly store: ViewerDiskStore;
  hit?(): void;
}

/** ディスクキャッシュ → IVION の順に範囲を読み、IVION から読んだら書く(詳細設計 §43.4.3)。 */
async function readRangeCached(source: Pick<PinSource, 'fetchTo'>, sitePath: string, probe: FileProbe, offset: number, size: number, signal: AbortSignal, disk: TiledDisk | null | undefined): Promise<Uint8Array> {
  const part = { datasetId: 0, path: sitePath, etag: probe.etag, size: probe.size, offset, length: size };
  if (disk != null) {
    const cached = await disk.store.read('map', part);
    if (cached !== null && cached.byteLength === size) {
      disk.hit?.();
      return cached;
    }
  }
  const bytes = await readRange(source, sitePath, offset, size, signal);
  disk?.store.write('map', part, bytes);
  return bytes;
}

/** .nvr の先頭の印の長さ。 */
const MAGIC_SIZE = 4;
const TRAILER = [0x52, 0x56, 0x4e];

/** 目次として読む末尾の長さ = フッタ + 4 × ノードの数。 */
export function tiledIndexTail(nodeCount: number): number {
  return NVR_FOOTER_SIZE + 4 * nodeCount;
}

/**
 * 末尾 tail と全長 fileSize → 目次。tail の長さが tiledIndexTail(nodeCount) でない・末尾 3 バイトが RVN でない・件数が nodeCount でない・
 * サイズ表の合計 + 4 がサイズ表の始まり(fileSize − tail の長さ)と違えば null。
 */
export function parseTiledIndex(tail: Uint8Array, fileSize: number, nodeCount: number): TiledIndex | null {
  const length = tiledIndexTail(nodeCount);
  if (tail.byteLength !== length || !Number.isSafeInteger(fileSize) || fileSize < MAGIC_SIZE + length) return null;
  if (TRAILER.some((v, i) => tail[length - 3 + i] !== v)) return null;
  const view = new DataView(tail.buffer, tail.byteOffset, length);
  if (view.getUint32(4 * nodeCount + 32) !== nodeCount) return null;
  const offsets: number[] = [];
  const sizes: number[] = [];
  let offset = MAGIC_SIZE;
  for (let k = 0; k < nodeCount; k++) {
    const size = view.getUint32(k * 4);
    offsets.push(offset);
    sizes.push(size);
    offset += size;
  }
  return offset === fileSize - length ? { offsets, sizes } : null;
}

/** 範囲 [offset, offset + size) を大きさの決まったバイト列へ読む。長さが合わなければ invalid(length)。 */
async function readRange(source: Pick<PinSource, 'fetchTo'>, sitePath: string, offset: number, size: number, signal: AbortSignal): Promise<Uint8Array> {
  const bytes = new Uint8Array(size);
  let at = 0;
  const sink: ByteSink = {
    async write(chunk) {
      if (at + chunk.byteLength > size) throw new IvionError('invalid', { reason: 'length' });
      bytes.set(chunk, at);
      at += chunk.byteLength;
    },
    async reset() {
      at = 0;
    },
  };
  const got = await source.fetchTo(-1, { sitePath }, offset, size, sink, signal);
  if (got.length !== size || at !== size) throw new IvionError('invalid', { reason: 'length' });
  return bytes;
}

/** probe で全長を求め、末尾の目次を読む。全長が足りない・安全な整数でない・目次が合わなければ null。通信の失敗は投げる。 */
export async function readTiledIndex(source: Pick<PinSource, 'probe' | 'fetchTo'>, row: Pick<TiledMapRow, 'storagePath' | 'nodeCount'>, signal: AbortSignal, disk?: TiledDisk | null): Promise<TiledIndex | null> {
  const probe = await source.probe(-1, { sitePath: row.storagePath });
  const length = tiledIndexTail(row.nodeCount);
  if (!Number.isSafeInteger(probe.size) || probe.size < MAGIC_SIZE + length) return null;
  const tail = await readRangeCached(source, row.storagePath, probe, probe.size - length, length, signal, disk);
  const index = parseTiledIndex(tail, probe.size, row.nodeCount);
  return index === null ? null : { ...index, probe };
}

/** ノード node のエントリを読む(長さ 0 のエントリは読まずに空)。 */
export async function fetchTiledEntry(source: Pick<PinSource, 'fetchTo'>, row: Pick<TiledMapRow, 'storagePath'>, index: TiledIndex, node: number, signal: AbortSignal, disk?: TiledDisk | null): Promise<Uint8Array> {
  const size = index.sizes[node] ?? 0;
  if (size === 0) return new Uint8Array(0);
  if (index.probe === undefined) return readRange(source, row.storagePath, index.offsets[node]!, size, signal);
  return readRangeCached(source, row.storagePath, index.probe, index.offsets[node]!, size, signal, disk);
}
