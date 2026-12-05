// 重なりの整理のキャッシュ `.overlap.bin`(詳細設計 §74.1.5)。読めないファイルは投げずに null を返す(呼び手は最初から数える)。
// bundle-editor の src/reader/overlap-cache.ts から移した。形は同じ版 4 で、互いのキャッシュを読める。
import { crc32, deflateSync, inflateSync } from 'node:zlib';
import { OVERLAP_HEIGHTS_ALL, sameOverlapGrid, widenOverlapGrid, type OverlapGrid } from '../../../shared/overlap-grid.ts';
import { SparseCounts, countsCapacity } from './overlap-counts.ts';

const MAGIC = Buffer.from('BEOVLAP\n', 'latin1');
export const OVERLAP_CACHE_VERSION = 4;

/** bundle の識別(プロジェクトファイルの source と同じ 3 つ)。 */
export interface OverlapSourceId {
  readonly fileName: string;
  readonly size: number;
  readonly serial: string;
}

export interface OverlapCacheValue {
  readonly source: OverlapSourceId;
  readonly grid: OverlapGrid;
  /** 数え終えた段(無ければ −1)。 */
  readonly level: number;
  readonly totalLevels: number;
  readonly datasets: readonly { readonly position: number; readonly counts: SparseCounts }[];
}

/** 読むときに合わせる値。 */
export interface OverlapCacheExpected {
  readonly source: OverlapSourceId;
  /** 計画した格子(ファイルはこれか、これを広げた格子)。 */
  readonly grid: OverlapGrid;
  readonly totalLevels: number;
  /** 候補のデータセットの位置(昇順)。 */
  readonly positions: readonly number[];
}

/** プロジェクトファイルのパス → キャッシュのパス。 */
export function overlapCachePath(projectPath: string): string {
  return projectPath.endsWith('.mask.json') ? `${projectPath.slice(0, -'.mask.json'.length)}.overlap.bin` : `${projectPath}.overlap.bin`;
}

/** キャッシュのパス → 書くときに経る一時ファイルのパス(worker が書き、打ち切ったときは読み取りプロセスが消す。§74.2.3・§74.2.5)。 */
export function overlapTempPath(cachePath: string): string {
  return `${cachePath}.tmp`;
}

function encodeCounts(counts: SparseCounts): Buffer {
  const cells = new Uint32Array(counts.size);
  let n = 0;
  counts.forEach((cell) => {
    cells[n++] = cell;
  });
  cells.sort();
  // 1 組は差分・点数・高さとも最大 5 バイト。
  const raw = Buffer.allocUnsafe(cells.length * 15);
  let at = 0;
  const put = (value: number): void => {
    let v = value;
    while (v >= 0x80) {
      raw[at++] = (v & 0x7f) | 0x80;
      v = Math.floor(v / 128);
    }
    raw[at++] = v;
  };
  let previous = 0;
  for (let i = 0; i < cells.length; i++) {
    put(cells[i]! - previous);
    put(counts.get(cells[i]!));
    put(counts.heightsOf(cells[i]!));
    previous = cells[i]!;
  }
  return deflateSync(raw.subarray(0, at));
}

function decodeCounts(compressed: Uint8Array, entries: number, totalCells: number): SparseCounts | null {
  const raw = inflateSync(compressed);
  const counts = new SparseCounts(countsCapacity(entries));
  let at = 0;
  const get = (): number => {
    let v = 0;
    let scale = 1;
    for (;;) {
      if (at >= raw.length) return -1;
      const b = raw[at++]!;
      v += (b & 0x7f) * scale;
      if (b < 0x80) return v;
      scale *= 128;
    }
  };
  let cell = -1;
  for (let i = 0; i < entries; i++) {
    const delta = get();
    const count = get();
    const heights = get();
    if (delta < 0 || count <= 0 || heights <= 0 || heights > OVERLAP_HEIGHTS_ALL || (i > 0 && delta === 0)) return null;
    cell = i === 0 ? delta : cell + delta;
    if (cell >= totalCells) return null;
    counts.add(cell, count, heights);
  }
  return at === raw.length ? counts : null;
}

export function encodeOverlapCache(value: OverlapCacheValue): Buffer {
  const bodies = value.datasets.map((d) => encodeCounts(d.counts));
  const header = Buffer.from(
    JSON.stringify({
      version: OVERLAP_CACHE_VERSION,
      source: value.source,
      grid: { origin: value.grid.origin, interval: value.grid.interval, dims: value.grid.dims },
      level: value.level,
      totalLevels: value.totalLevels,
      datasets: value.datasets.map((d, i) => ({ position: d.position, entries: d.counts.size, bytes: bodies[i]!.length, crc32: crc32(bodies[i]!) })),
    }),
    'utf8',
  );
  const length = Buffer.alloc(4);
  length.writeUInt32LE(header.length, 0);
  return Buffer.concat([MAGIC, length, header, ...bodies]);
}

interface HeaderDataset {
  readonly position: number;
  readonly entries: number;
  readonly bytes: number;
  readonly crc32: number;
}

interface Header {
  readonly version: number;
  readonly source: OverlapSourceId;
  readonly grid: OverlapGrid;
  readonly level: number;
  readonly totalLevels: number;
  readonly datasets: readonly HeaderDataset[];
}

/** 読む。印・版・識別・格子・データセットの並びが合わない、壊れているなら null。 */
export function decodeOverlapCache(bytes: Uint8Array, expected: OverlapCacheExpected): OverlapCacheValue | null {
  try {
    const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (buffer.length < MAGIC.length + 4 || !buffer.subarray(0, MAGIC.length).equals(MAGIC)) return null;
    const headerLength = buffer.readUInt32LE(MAGIC.length);
    let at = MAGIC.length + 4 + headerLength;
    const header = JSON.parse(buffer.subarray(MAGIC.length + 4, at).toString('utf8')) as Header;
    if (header.version !== OVERLAP_CACHE_VERSION) return null;
    const s = header.source;
    if (s.fileName !== expected.source.fileName || s.size !== expected.source.size || s.serial !== expected.source.serial) return null;
    // メモリが足りず広げた後の格子も、開くたびに同じ計画から辿れるなら受ける。
    let grid = expected.grid;
    while (grid.interval < header.grid.interval) grid = widenOverlapGrid(grid);
    if (!sameOverlapGrid(header.grid, grid) || header.totalLevels !== expected.totalLevels) return null;
    if (!Number.isInteger(header.level) || header.level < -1 || header.level >= header.totalLevels) return null;
    const positions = header.datasets.map((d) => d.position);
    if (positions.length !== expected.positions.length || positions.some((p, i) => p !== expected.positions[i])) return null;
    const [nx, ny, nz] = grid.dims;
    const datasets: { position: number; counts: SparseCounts }[] = [];
    for (const d of header.datasets) {
      const body = buffer.subarray(at, at + d.bytes);
      at += d.bytes;
      if (body.length !== d.bytes || crc32(body) !== d.crc32) return null;
      const counts = decodeCounts(body, d.entries, nx * ny * nz);
      if (counts === null) return null;
      datasets.push({ position: d.position, counts });
    }
    if (at !== buffer.length) return null;
    return { source: header.source, grid, level: header.level, totalLevels: header.totalLevels, datasets };
  } catch {
    return null;
  }
}
