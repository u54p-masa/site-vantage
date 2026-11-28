// 画像の一覧の読みと .nvr の取得(詳細設計 §15.6.1、機能設計 §14.8)。SiteSession の PinSource の口だけを使い、
// 署名付き URL への差し込みと PIN したサイトのキャッシュの記録からの読みは SiteSession の側に任せる。キャッシュへは書かない。
// 画像の一覧の位置と向きの項目の読みは parseImageRow の 1 か所に閉じる(kke の実物の形 scs_location・scs_orientation。下の IMAGE_ROW の注記)。
import type { QuatTuple, Vec3Tuple } from '../../shared/ai-api.ts';
import { err, ok, type Result } from '../../shared/result.ts';
import { isPanoPath } from '../cache/pin-job.ts';
import { IvionError } from '../ivion-client.ts';
import type { ByteSink, PinSource, SiteSession } from '../site-session.ts';

/** .nvr の上限(probe の長さで先に見る)。 */
export const NVR_MAX_BYTES = 256 * 1024 * 1024;

/** 使う PinSource の口。 */
export type PanoSourcePort = Pick<PinSource, 'readApi' | 'probe' | 'fetchTo'> & Pick<SiteSession, 'datasetViews'>;

/** 画像の一覧の 1 行。position はサイト座標(m)、quaternion は局所 → サイトの回転 [w, x, y, z](BE の core の rotateByQuat と同じ)。 */
export interface PanoImage {
  readonly imageId: number;
  readonly datasetId: number;
  readonly storagePath: string;
  readonly position: Vec3Tuple;
  readonly quaternion: QuatTuple;
  readonly hidden: boolean;
  /** 床の z(scs_floor_location の z。無い・形が違えば null。機能設計 §20.5.8)。 */
  readonly floorZ: number | null;
}

export interface PanoListing {
  readonly images: readonly PanoImage[];
  /** 型が合わない・準備できたデータセットに属さない・パスの形が合わない行の数。 */
  readonly dropped: number;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/**
 * images の 1 行の型を読む。データセットの所属は見ない(listPanoramas が見る)。
 * IMAGE_ROW: 位置と向きは kke の実物の IVION の images の行(2026-11-04 に確かめた)の `scs_location`(数値 3 つの配列。サイト座標のカメラの中心、m)と
 * `scs_orientation`(数値 4 つの配列 [w, x, y, z]。サイト座標の局所 → サイトの回転)を読む。どちらもデータセットの `site_transform` を当て済みの値なので、
 * ここでは座標変換を当てない(dataset_location・dataset_orientation は読まない)。四元数は正規化する。hidden は真偽値でなければ偽。
 * 床の高さは `scs_floor_location`(数値 3 つの配列。撮影位置の真下の床)の z を読む(パノラマの印を床に置く。機能設計 §20.5.8)。
 */
export function parseImageRow(row: unknown): PanoImage | null {
  if (!isRecord(row)) return null;
  const { id, dataset_id: datasetId, storage_file_path: storagePath, hidden, scs_location: location, scs_orientation: orientation, scs_floor_location: floor } = row;
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || typeof datasetId !== 'number' || !Number.isSafeInteger(datasetId) || typeof storagePath !== 'string') return null;
  if (!isPanoPath(storagePath)) return null;
  if (!Array.isArray(location) || location.length !== 3 || !location.every(finite)) return null;
  if (!Array.isArray(orientation) || orientation.length !== 4 || !orientation.every(finite)) return null;
  const [qw, qx, qy, qz] = orientation as [number, number, number, number];
  const n = Math.hypot(qw, qx, qy, qz);
  if (!(n > 1e-9)) return null;
  const [x, y, z] = location as [number, number, number];
  return {
    imageId: id,
    datasetId,
    storagePath,
    position: [x, y, z],
    quaternion: [qw / n, qx / n, qy / n, qz / n],
    hidden: hidden === true,
    floorZ: Array.isArray(floor) && floor.length === 3 && floor.every(finite) ? (floor[2] as number) : null,
  };
}

/** IvionError を Result の失敗へ(他の例外は network)。 */
function failure(error: unknown): Result<never> {
  if (error instanceof IvionError) {
    const e = error.toResultError();
    return err(e.kind, { ...(e.status === undefined ? {} : { status: e.status }), ...(e.reason === undefined ? {} : { reason: e.reason }) });
  }
  return err('network');
}

/** GET {instance}/api/site/{siteId}/images を読み、開いたサイトの準備できたデータセットの行だけを返す。 */
export async function listPanoramas(source: PanoSourcePort): Promise<Result<PanoListing>> {
  let body: Uint8Array;
  let ready: Set<number>;
  try {
    ready = new Set(source.datasetViews().filter((d) => d.streamable).map((d) => d.id));
    body = await source.readApi('images');
  } catch (error) {
    return failure(error);
  }
  let rows: unknown;
  try {
    rows = JSON.parse(new TextDecoder().decode(body)) as unknown;
  } catch {
    return err('invalid', { reason: 'response' });
  }
  if (!Array.isArray(rows)) return err('invalid', { reason: 'response' });
  const images: PanoImage[] = [];
  let dropped = 0;
  for (const row of rows) {
    const image = parseImageRow(row);
    if (image === null || !ready.has(image.datasetId)) dropped++;
    else images.push(image);
  }
  return ok({ images, dropped });
}

/** 取得した範囲を前もって取った配列へ書く受け手。 */
function arraySink(size: number): ByteSink & { readonly bytes: Uint8Array } {
  const bytes = new Uint8Array(size);
  let offset = 0;
  return {
    bytes,
    async write(chunk) {
      if (offset + chunk.byteLength > size) throw new IvionError('invalid', { reason: 'length' });
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    },
    async reset() {
      offset = 0;
    },
  };
}

/** 取得の失敗をそのパノラマを飛ばす理由へ(取り消しは aborted)。 */
function skipOf(error: unknown, signal: AbortSignal): Result<never> {
  if (signal.aborted || (error instanceof IvionError && error.kind === 'aborted')) return err('aborted');
  if (error instanceof IvionError) {
    if (error.kind === 'notFound') return err('skipped', { reason: 'panoNotFound' });
    if (error.kind === 'invalid' || error.kind === 'unsupported') return err('skipped', { reason: 'panoCorrupt' });
  }
  return err('skipped', { reason: 'panoNetwork' });
}

/**
 * .nvr の全体を読む。probe で長さを求め、上限を超えれば読まずに panoCorrupt。本体は fetchTo で bytes=0- の 206 を受ける(§5.5 の契約)。
 * 読めない・404・形の不正は skipped(panoNetwork・panoNotFound・panoCorrupt)、取り消しは aborted。戻りに署名付き URL を含めない。
 */
export async function fetchNvr(source: PanoSourcePort, image: Pick<PanoImage, 'datasetId' | 'storagePath'>, signal: AbortSignal): Promise<Result<Uint8Array>> {
  if (signal.aborted) return err('aborted');
  const ref = { storagePath: image.storagePath };
  try {
    const probe = await source.probe(image.datasetId, ref);
    if (signal.aborted) return err('aborted');
    if (!Number.isSafeInteger(probe.size) || probe.size <= 0 || probe.size > NVR_MAX_BYTES) return err('skipped', { reason: 'panoCorrupt' });
    const sink = arraySink(probe.size);
    const got = await source.fetchTo(image.datasetId, ref, 0, probe.size, sink, signal);
    if (signal.aborted) return err('aborted');
    if (got.length !== probe.size) return err('skipped', { reason: 'panoCorrupt' });
    return ok(sink.bytes);
  } catch (error) {
    return skipOf(error, signal);
  }
}
