// パノラマの .nvr の末尾の目次と段の範囲(詳細設計 §43.4.1、機能設計 §43.3)。ファイル全体を待たずに、末尾のサイズ表から各エントリの位置を求め、
// 段ごとの連続した範囲だけを読むための純関数。配置は nvr.ts の parseNvrContainer と同じ(NVR\x01・本体・サイズ表(件数 × 4 big-endian)・フッタ 42)。
// 範囲だけを読むので本体の SHA-256 は確かめない(タイルの見出しと復号の失敗で壊れを見分ける)。
import { LEVEL_COUNT, LEVEL_ENTRIES, NVR_ENTRY_COUNT, NVR_FOOTER_SIZE, NVR_MIN_SIZE, type NvrFormat, equirectWidthOf } from '../ai/nvr.ts';

/** 末尾の目次として読む長さ(IVION Web と同じ 2 KiB。正距円筒 160 エントリで 682 バイト、キューブ 240 で 1,002 バイトが要る)。 */
export const NVR_TAIL_BYTES = 2048;
/** 末尾と同時に読む先頭の長さ(段 0 の当て推量。kke の段 0 は 45 KB)。 */
export const NVR_HEAD_GUESS_BYTES = 64 * 1024;

const MAGIC_SIZE = 4;
const TRAILER = [0x52, 0x56, 0x4e];

export interface NvrIndex {
  readonly format: NvrFormat;
  readonly fileSize: number;
  /** エントリ i のファイルの中の位置。 */
  readonly offsets: readonly number[];
  readonly sizes: readonly number[];
}

export interface ByteRange {
  readonly offset: number;
  readonly length: number;
}

/** 末尾の目次の範囲(ファイルが NVR_TAIL_BYTES より小さければ全体)。 */
export function tailRange(fileSize: number): ByteRange {
  const length = Math.max(0, Math.min(fileSize, NVR_TAIL_BYTES));
  return { offset: fileSize - length, length };
}

/**
 * 末尾 tail(ファイルの最後の tail.length バイト)と全長 → 目次。全長が 46 未満・tail がフッタより短い・末尾が RVN でない・件数が 160 でも 240 でもない・
 * サイズ表が tail に収まらない・サイズ表の合計 + 4 がサイズ表の始まりと違えば null。
 */
export function parseNvrIndex(tail: Uint8Array, fileSize: number): NvrIndex | null {
  const n = tail.byteLength;
  if (!Number.isSafeInteger(fileSize) || fileSize < NVR_MIN_SIZE || n < NVR_FOOTER_SIZE || n > fileSize) return null;
  if (TRAILER.some((v, i) => tail[n - 3 + i] !== v)) return null;
  const view = new DataView(tail.buffer, tail.byteOffset, n);
  const footer = n - NVR_FOOTER_SIZE;
  const count = view.getUint32(footer + 32);
  const format: NvrFormat | null = count === NVR_ENTRY_COUNT.equirect ? 'equirect' : count === NVR_ENTRY_COUNT.cubemap ? 'cubemap' : null;
  if (format === null) return null;
  const table = footer - count * 4;
  if (table < 0) return null;
  const offsets: number[] = [];
  const sizes: number[] = [];
  let offset = MAGIC_SIZE;
  for (let i = 0; i < count; i++) {
    const size = view.getUint32(table + i * 4);
    offsets.push(offset);
    sizes.push(size);
    offset += size;
  }
  return offset === fileSize - NVR_FOOTER_SIZE - count * 4 ? { format, fileSize, offsets, sizes } : null;
}

/** 段 level のエントリの連続した範囲(最初の位置と大きさの和)。 */
export function levelRange(index: NvrIndex, level: number): ByteRange {
  const per = LEVEL_ENTRIES[index.format];
  const first = level * per;
  let length = 0;
  for (let i = first; i < first + per; i++) length += index.sizes[i] ?? 0;
  return { offset: index.offsets[first] ?? MAGIC_SIZE, length };
}

/** 段の範囲の本文 → エントリごとの view。長さが levelRange と違えば null。 */
export function splitLevel(index: NvrIndex, level: number, bytes: Uint8Array): Uint8Array[] | null {
  const range = levelRange(index, level);
  if (bytes.byteLength !== range.length) return null;
  const per = LEVEL_ENTRIES[index.format];
  const out: Uint8Array[] = [];
  let at = 0;
  for (let i = level * per; i < (level + 1) * per; i++) {
    const size = index.sizes[i]!;
    out.push(bytes.subarray(at, at + size));
    at += size;
  }
  return out;
}

/** have(ファイルの offset からの本文)が range を含めば range の view、含まなければ null。 */
export function sliceRange(have: { readonly offset: number; readonly bytes: Uint8Array }, range: ByteRange): Uint8Array | null {
  const start = range.offset - have.offset;
  if (start < 0 || start + range.length > have.bytes.byteLength) return null;
  return have.bytes.subarray(start, start + range.length);
}

/** 段 0 のタイルの幅から、正距円筒の横が minWidth 以上になる最も浅い段(段ごとに横が 2 倍とみなす。kke の実物のとおり)。どれも満たさなければ最も深い段。 */
export function levelFor(format: NvrFormat, level0TileWidth: number, minWidth: number): number {
  const w0 = equirectWidthOf(format, level0TileWidth);
  for (let k = 0; k < LEVEL_COUNT; k++) if (w0 * 2 ** k >= minWidth) return k;
  return LEVEL_COUNT - 1;
}
