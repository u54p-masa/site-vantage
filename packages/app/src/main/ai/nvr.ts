// .nvr の分解と画像の段の組み立て(詳細設計 §15.6.3・§16.5.4)。分解の検査は bundle-editor の core の nvr/nvr-archive.ts の
// NvrArchive.parse と同じ順、エントリの割り当ては nvr/layout.ts の slotOf と同じ式(どちらも形が違うので写しのまま持つ:
// こちらは例外を投げず null を返し、段の中の順 m で引く。変えるときは core の側と一緒に直す)。
// 型 NvrFormat・型ごとのエントリ数 NVR_ENTRY_COUNT・段の数 LEVEL_COUNT は core のものを be-core.ts を通して使う。
// 配置: NVR\x01(4)・本体(エントリの連結)・サイズ表(件数 × 4 big-endian)・フッタ 42(本体の SHA-256 32・件数 4 big-endian・版 3・RVN)。
// 読めない・壊れているものは例外を外へ出さず null(呼び手が panoCorrupt にする)。
import { createHash } from 'node:crypto';
import { LEVEL_COUNT, NVR_ENTRY_COUNT, type NvrFormat } from '../../shared/be-core.ts';
import { EQUIRECT_WIDTH, FACE_COUNT } from '../../shared/pano-geometry.ts';
import { readTileSize, type TileDecoder } from './image-decode.ts';

export { LEVEL_COUNT, NVR_ENTRY_COUNT };
export type { NvrFormat };

const MAGIC = [0x4e, 0x56, 0x52, 0x01];
const TRAILER = [0x52, 0x56, 0x4e];
export const NVR_FOOTER_SIZE = 42;
/** 印 4 + フッタ 42。 */
export const NVR_MIN_SIZE = 46;
/** 段ごとの画像のエントリ数(正距円筒は横 8 × 縦 4、キューブは 6 面 × 横 2 × 縦 4)。 */
export const LEVEL_ENTRIES = { equirect: 32, cubemap: 48 } as const satisfies Record<NvrFormat, number>;

export interface NvrArchive {
  readonly format: NvrFormat;
  /** エントリのバイト列(入力の部分の view)。 */
  readonly entries: readonly Uint8Array[];
}

/**
 * 入れ物として検査して分解する(エントリの数の型は見ない。カラーの地図のタイルの .nvr にも使う。詳細設計 §21.3.5)。
 * 順は 長さ → 先頭の印 → 末尾の RVN → サイズ表 → SHA-256 で、どれかが合わなければ null。
 */
export function parseNvrContainer(bytes: Uint8Array): Uint8Array[] | null {
  const length = bytes.byteLength;
  if (length < NVR_MIN_SIZE) return null;
  if (MAGIC.some((v, i) => bytes[i] !== v) || TRAILER.some((v, i) => bytes[length - 3 + i] !== v)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, length);
  const footer = length - NVR_FOOTER_SIZE;
  const count = view.getUint32(footer + 32);
  const table = footer - count * 4;
  if (table < MAGIC.length) return null;
  const sizes: number[] = [];
  let total = 0;
  for (let i = 0; i < count; i++) {
    const size = view.getUint32(table + i * 4);
    sizes.push(size);
    total += size;
  }
  if (MAGIC.length + total !== table) return null;
  const digest = createHash('sha256').update(bytes.subarray(MAGIC.length, table)).digest();
  if (!digest.equals(bytes.subarray(footer, footer + 32))) return null;
  const entries: Uint8Array[] = [];
  let offset = MAGIC.length;
  for (const size of sizes) {
    entries.push(bytes.subarray(offset, offset + size));
    offset += size;
  }
  return entries;
}

/** パノラマの .nvr として検査して分解する。parseNvrContainer に加えて、エントリの数が正距円筒(160)かキューブ(240)でなければ null。 */
export function parseNvr(bytes: Uint8Array): NvrArchive | null {
  const entries = parseNvrContainer(bytes);
  if (entries === null) return null;
  const format: NvrFormat | null = entries.length === NVR_ENTRY_COUNT.equirect ? 'equirect' : entries.length === NVR_ENTRY_COUNT.cubemap ? 'cubemap' : null;
  return format === null ? null : { format, entries };
}

/** 段 level の画像の k(段の中の m の順。正距円筒は行 = m ÷ 8・列 = m mod 8、キューブは面 = m ÷ 8・行 = (m mod 8) ÷ 2・列 = m mod 2)。 */
export function levelEntryIndex(format: NvrFormat, level: number, m: number): number {
  return level * LEVEL_ENTRIES[format] + m;
}

/** タイルの幅から正距円筒の横(正距円筒の型は 8 × タイルの幅、キューブの型は 4 × 面の一辺 = 4 × 2 × タイルの幅)。 */
export function equirectWidthOf(format: NvrFormat, tileWidth: number): number {
  return format === 'equirect' ? 8 * tileWidth : 4 * 2 * tileWidth;
}

/**
 * 正距円筒の横が minWidth(既定 4,096。細かく探すときは 8,192)以上になる最も浅い段を、段 0 から順に段の最初のタイルの見出しだけを読んで選ぶ(無ければ段 3)。
 * 見出しが読めない段に当たれば null。
 */
export function selectLevel(archive: NvrArchive, minWidth: number = EQUIRECT_WIDTH): number | null {
  for (let level = 0; level < LEVEL_COUNT; level++) {
    const size = readTileSize(archive.entries[levelEntryIndex(archive.format, level, 0)] as Uint8Array);
    if (size === null) return null;
    if (equirectWidthOf(archive.format, size.width) >= minWidth) return level;
  }
  return LEVEL_COUNT - 1;
}

/** 最も深い段(正距円筒の横の画素が最も大きい段)とそのタイルの大きさ(§16.5.4)。 */
export interface DeepestLevel {
  readonly level: number;
  readonly tileWidth: number;
  readonly tileHeight: number;
  /** その段の正距円筒の横の画素 Wf。 */
  readonly equirectWidth: number;
}

/**
 * 段 0〜3 の最初のタイルの見出しだけを読み、正距円筒の横が最も大きい段を選ぶ(並べば浅い段)。
 * 見出しが読めない段がある・縦横比が型と違えば null。
 */
export function deepestLevel(archive: NvrArchive): DeepestLevel | null {
  let best: DeepestLevel | null = null;
  for (let level = 0; level < LEVEL_COUNT; level++) {
    const size = readTileSize(archive.entries[levelEntryIndex(archive.format, level, 0)] as Uint8Array);
    if (size === null || !aspectOk(archive.format, size.width, size.height)) return null;
    const width = equirectWidthOf(archive.format, size.width);
    if (best === null || width > best.equirectWidth) best = { level, tileWidth: size.width, tileHeight: size.height, equirectWidth: width };
  }
  return best;
}

/** 組み立てた段の画像。正距円筒は width × height(= width / 2)の RGB、キューブは面ごとの一辺 width の RGB を 6 枚。 */
export type LevelImage =
  | { readonly format: 'equirect'; readonly width: number; readonly height: number; readonly rgb: Uint8Array }
  | { readonly format: 'cubemap'; readonly size: number; readonly faces: readonly Uint8Array[] };

/** タイルの縦横比が型のとおりか(正距円筒は正方形、キューブは幅 = 高さ × 2)。 */
const aspectOk = (format: NvrFormat, w: number, h: number): boolean => w > 0 && h > 0 && (format === 'equirect' ? w === h : w === h * 2);

/** 段 level のタイルだけを復号して並べる。復号できない・大きさがそろわない・縦横比が型と違えば null。replace は段の中の m → 代わりに復号するバイト列(§73.14.5)。 */
export async function decodeLevel(archive: NvrArchive, level: number, decoder: TileDecoder, replace?: ReadonlyMap<number, Uint8Array>): Promise<LevelImage | null> {
  const { format } = archive;
  let tileW = 0;
  let tileH = 0;
  let canvases: Uint8Array[] = [];
  let canvasW = 0;
  for (let m = 0; m < LEVEL_ENTRIES[format]; m++) {
    const tile = await decoder.decode(replace?.get(m) ?? (archive.entries[levelEntryIndex(format, level, m)] as Uint8Array));
    if (tile === null) return null;
    if (m === 0) {
      if (!aspectOk(format, tile.width, tile.height)) return null;
      tileW = tile.width;
      tileH = tile.height;
      canvasW = format === 'equirect' ? 8 * tileW : 2 * tileW;
      const canvasH = 4 * tileH;
      canvases = Array.from({ length: format === 'equirect' ? 1 : FACE_COUNT }, () => new Uint8Array(canvasW * canvasH * 3));
    } else if (tile.width !== tileW || tile.height !== tileH) {
      return null;
    }
    const canvas = canvases[format === 'equirect' ? 0 : Math.floor(m / 8)] as Uint8Array;
    const i = format === 'equirect' ? m : m % 8;
    const across = format === 'equirect' ? 8 : 2;
    const col = i % across;
    const row = Math.floor(i / across);
    for (let y = 0; y < tileH; y++) {
      const src = y * tileW * 3;
      canvas.set(tile.rgb.subarray(src, src + tileW * 3), ((row * tileH + y) * canvasW + col * tileW) * 3);
    }
  }
  return format === 'equirect' ? { format, width: canvasW, height: canvasW / 2, rgb: canvases[0] as Uint8Array } : { format, size: canvasW, faces: canvases };
}

/** 一番細かい段のタイル 1 枚の差し替え(マスクのパノラマのプレビュー。詳細設計 §73.14.5)。region は段の中の m。 */
export interface LevelReplacement {
  readonly region: number;
  readonly bytes: Uint8Array;
}

/**
 * 分解・段の選び・復号をまとめて行う。minWidth は selectLevel の下限(既定 4,096)。どこかで読めなければ null。
 * replace が空でなければ(§73.14.5)、minWidth によらず一番細かい段(段 LEVEL_COUNT − 1。ヘルパーのタイルはこの段のもの)を選び、
 * 名指しの m のエントリの代わりに bytes を復号する。region が整数でない・型の段の項目の数の外なら null。同じ region は後のものを使う。
 */
export async function readNvrLevel(bytes: Uint8Array, decoder: TileDecoder, minWidth: number = EQUIRECT_WIDTH, replace?: readonly LevelReplacement[]): Promise<LevelImage | null> {
  const archive = parseNvr(bytes);
  if (archive === null) return null;
  if (replace !== undefined && replace.length > 0) {
    const count = LEVEL_ENTRIES[archive.format];
    if (!replace.every((r) => Number.isInteger(r.region) && r.region >= 0 && r.region < count)) return null;
    return decodeLevel(archive, LEVEL_COUNT - 1, decoder, new Map(replace.map((r) => [r.region, r.bytes])));
  }
  const level = selectLevel(archive, minWidth);
  if (level === null) return null;
  return decodeLevel(archive, level, decoder);
}
