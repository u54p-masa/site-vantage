// グリッドマップ(datasets の gridmap_filename の画像と、同じ名前の .yaml の置き方)の取り寄せと読み取り(詳細設計 §21.3.2、機能設計 §20.5.1)。
// 置き方は ROS の map_server の形(resolution: m / 画素、origin: [x, y, θ] は画像の左下の画素のデータセット座標)の 2 行だけを読む。
// 置き方を先に読み、読めたデータセットだけ画像を読む(置き方の無い画像は置けないので取り寄せない)。
import type { FloorMapImage, FloorMapList, FloorMapSkipReason } from '../../shared/viewer-api.ts';
import { IvionError } from '../ivion-client.ts';
import type { ByteSink, PinSource } from '../site-session.ts';
import type { ViewerDiskStore } from './viewer-service.ts';

/** 画像の上限。 */
export const GRIDMAP_MAX_BYTES = 32 * 1024 * 1024;
/** 置き方のファイルの上限。 */
export const GRIDMAP_YAML_MAX_BYTES = 64 * 1024;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

/** 画像と置き方の本文。 */
export interface GridmapFiles {
  readonly png: Uint8Array;
  readonly yaml: Uint8Array;
}

/** データセットごとの読み手。読めなければ外す理由を返す。 */
export interface GridmapReader {
  read(datasetId: number): Promise<GridmapFiles | FloorMapSkipReason>;
}

/** 接続中の読み手が使う口(SiteSession の PinSource の一部と gridmapPath)。 */
export type GridmapSource = Pick<PinSource, 'probe' | 'fetchTo'> & { gridmapPath(datasetId: number): string | null };

/** <名前>.png → <名前>.yaml(拡張子が .png でなければ末尾に .yaml を足す)。 */
export function gridmapYamlPath(path: string): string {
  return /\.png$/i.test(path) ? `${path.slice(0, -4)}.yaml` : `${path}.yaml`;
}

const NUMBER = String.raw`[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?`;

/** resolution と origin の行だけを読む(他の行・注釈は無視)。どちらかが無い・数でない・resolution ≤ 0 なら null。 */
export function parseGridmapYaml(text: string): { readonly resolution: number; readonly origin: readonly [number, number, number] } | null {
  let resolution: number | null = null;
  let origin: [number, number, number] | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim();
    const r = new RegExp(`^resolution\\s*:\\s*(${NUMBER})$`).exec(line);
    if (r !== null) resolution = Number(r[1]);
    const o = new RegExp(`^origin\\s*:\\s*\\[\\s*(${NUMBER})\\s*,\\s*(${NUMBER})\\s*,\\s*(${NUMBER})\\s*\\]$`).exec(line);
    if (o !== null) origin = [Number(o[1]), Number(o[2]), Number(o[3])];
  }
  if (resolution === null || origin === null || !(resolution > 0) || !Number.isFinite(resolution) || !origin.every(Number.isFinite)) return null;
  return { resolution, origin };
}

const isPng = (bytes: Uint8Array): boolean => bytes.byteLength > PNG_SIGNATURE.length && PNG_SIGNATURE.every((b, i) => bytes[i] === b);

/** データセットの並びの順に読み、置けるものだけを地図にする。 */
export async function readFloorMaps(datasetIds: readonly number[], reader: GridmapReader): Promise<FloorMapList> {
  const maps: FloorMapImage[] = [];
  const skipped: { datasetId: number; reason: FloorMapSkipReason }[] = [];
  for (const datasetId of datasetIds) {
    const files = await reader.read(datasetId);
    if (typeof files === 'string') {
      skipped.push({ datasetId, reason: files });
      continue;
    }
    const placement = parseGridmapYaml(new TextDecoder().decode(files.yaml));
    if (placement === null) {
      skipped.push({ datasetId, reason: 'noPlacement' });
      continue;
    }
    if (!isPng(files.png)) {
      skipped.push({ datasetId, reason: 'unreadable' });
      continue;
    }
    maps.push({ datasetId, png: files.png, resolution: placement.resolution, origin: placement.origin });
  }
  return { maps, skipped };
}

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

/** prefixPath のファイルの全体(大きさが上限を超える・0 なら null)。404 などの失敗は投げる。 */
async function readWhole(source: GridmapSource, datasetId: number, path: string, max: number, signal: AbortSignal, disk: GridmapDisk | null): Promise<Uint8Array | null> {
  const ref = { prefixPath: path };
  const probe = await source.probe(datasetId, ref);
  if (!Number.isSafeInteger(probe.size) || probe.size <= 0 || probe.size > max) return null;
  const part = { datasetId, path, etag: probe.etag, size: probe.size, offset: 0, length: probe.size };
  if (disk !== null) {
    const cached = await disk.store.read('map', part);
    if (cached !== null && cached.byteLength === probe.size) {
      disk.hit?.();
      return cached;
    }
  }
  const sink = arraySink(probe.size);
  const got = await source.fetchTo(datasetId, ref, 0, probe.size, sink, signal);
  if (got.length !== probe.size) return null;
  disk?.store.write('map', part, sink.bytes);
  return sink.bytes;
}

/** グリッドマップのディスクキャッシュ(詳細設計 §43.4.3)。hit は引けたとき呼ぶ。 */
export interface GridmapDisk {
  readonly store: ViewerDiskStore;
  hit?(): void;
}

/** 接続中の読み手: gridmapPath → 置き方 → 画像。置き方を読めなければ noPlacement、画像を読めなければ unreadable、パスが無ければ noGridmap。取り消しは投げる。 */
export function onlineGridmapReader(source: GridmapSource, signal: AbortSignal, disk: GridmapDisk | null = null): GridmapReader {
  const attempt = async (datasetId: number, path: string, max: number): Promise<Uint8Array | null> => {
    try {
      return await readWhole(source, datasetId, path, max, signal, disk);
    } catch (error) {
      if (signal.aborted || (error instanceof IvionError && error.kind === 'aborted')) throw new IvionError('aborted');
      return null;
    }
  };
  return {
    async read(datasetId) {
      const path = source.gridmapPath(datasetId);
      if (path === null) return 'noGridmap';
      const yaml = await attempt(datasetId, gridmapYamlPath(path), GRIDMAP_YAML_MAX_BYTES);
      if (yaml === null) return 'noPlacement';
      const png = await attempt(datasetId, path, GRIDMAP_MAX_BYTES);
      return png === null ? 'unreadable' : { png, yaml };
    },
  };
}

/** PIN の読み手(PIN に画像か置き方が無ければ notPinned)。 */
export function pinnedGridmapReader(pinned: { gridmap(datasetId: number): Promise<GridmapFiles | null> }): GridmapReader {
  return {
    async read(datasetId) {
      return (await pinned.gridmap(datasetId)) ?? 'notPinned';
    },
  };
}
