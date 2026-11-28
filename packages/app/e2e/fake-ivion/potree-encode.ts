// Potree 2 の BROTLI 形式の組み立て(機能試験仕様 §2.3)。製品のコードを読み込まない。
// 位置は 1 点 16 バイト(語 2 本。前の語が上位 16 ビット、後の語が下位 16 ビットの Morton)、色は 1 点 8 バイト(語 1 本)。1 語は 3 値の 16 ビットを 48 ビットへ交互に並べた little-endian。
import { brotliCompressSync, constants } from 'node:zlib';

export const POSITION_BYTES = 16;
export const COLOR_BYTES = 8;
export const POINT_BYTES = POSITION_BYTES + COLOR_BYTES;
export const HIERARCHY_RECORD_BYTES = 22;

export const NODE_NORMAL = 0;
export const NODE_LEAF = 1;
export const NODE_PROXY = 2;

export const VISIBILITY_PARTIAL = 0;
export const VISIBILITY_FULL = 1;
export const VISIBILITY_NONE = 2;

/** 8 ビットを 3 つおきに広げる表。 */
const SPREAD = new Uint32Array(256);
for (let v = 0; v < 256; v++) {
  let out = 0;
  for (let bit = 0; bit < 8; bit++) if (v & (1 << bit)) out |= 1 << (bit * 3);
  SPREAD[v] = out;
}

/** 16 ビットの 3 値を buf の at から 1 語(8 バイト)で書く。 */
export function writeMortonWord(buf: Uint8Array, at: number, a: number, b: number, c: number): void {
  const low = SPREAD[a & 255]! | (SPREAD[b & 255]! << 1) | (SPREAD[c & 255]! << 2);
  const high = SPREAD[(a >>> 8) & 255]! | (SPREAD[(b >>> 8) & 255]! << 1) | (SPREAD[(c >>> 8) & 255]! << 2);
  buf[at] = low & 255;
  buf[at + 1] = (low >>> 8) & 255;
  buf[at + 2] = (low >>> 16) & 255;
  buf[at + 3] = high & 255;
  buf[at + 4] = (high >>> 8) & 255;
  buf[at + 5] = (high >>> 16) & 255;
  buf[at + 6] = 0;
  buf[at + 7] = 0;
}

/** 符号なし 32 ビットの位置の 3 値を 16 バイトで書く。 */
export function writePosition(buf: Uint8Array, at: number, x: number, y: number, z: number): void {
  writeMortonWord(buf, at, x >>> 16, y >>> 16, z >>> 16);
  writeMortonWord(buf, at + 8, x & 0xffff, y & 0xffff, z & 0xffff);
}

export function writeColor(buf: Uint8Array, at: number, r: number, g: number, b: number): void {
  writeMortonWord(buf, at, r, g, b);
}

export function brotli(data: Uint8Array): Buffer {
  return brotliCompressSync(data, { params: { [constants.BROTLI_PARAM_QUALITY]: 1, [constants.BROTLI_PARAM_SIZE_HINT]: data.byteLength } });
}

const MAX_STORED_BLOCK = 1 << 24;

const storedHeaderBytes = (length: number, first: boolean): number => {
  const nibbles = length - 1 < 1 << 16 ? 4 : length - 1 < 1 << 20 ? 5 : 6;
  // WBITS(最初だけ 1 ビット) + ISLAST + MNIBBLES(2) + MLEN + ISUNCOMPRESSED。
  return Math.ceil(((first ? 1 : 0) + 1 + 2 + nibbles * 4 + 1) / 8);
};

const splitBlocks = (length: number): number[] => {
  const blocks: number[] = [];
  for (let rest = length; rest > 0; rest -= Math.min(rest, MAX_STORED_BLOCK)) blocks.push(Math.min(rest, MAX_STORED_BLOCK));
  return blocks;
};

/** 無圧縮の Brotli の大きさ(大きなデータセットは圧縮せず、大きさを中身を作らずに決める)。 */
export function storedBrotliSize(length: number): number {
  return splitBlocks(length).reduce((sum, block, i) => sum + storedHeaderBytes(block, i === 0) + block, 0) + 1;
}

/** 無圧縮のメタブロックだけの Brotli。blocks を渡すとその長さに分ける。 */
export function storedBrotli(data: Uint8Array, blocks: readonly number[] = splitBlocks(data.byteLength)): Buffer {
  const out = Buffer.alloc(blocks.reduce((sum, block, i) => sum + storedHeaderBytes(block, i === 0) + block, 0) + 1);
  let at = 0;
  let source = 0;
  blocks.forEach((block, i) => {
    let bits = 0n;
    let width = 0n;
    const put = (value: bigint, n: bigint): void => {
      bits |= value << width;
      width += n;
    };
    if (i === 0) put(0n, 1n); // WBITS: 窓 16。
    put(0n, 1n); // ISLAST
    const nibbles = block - 1 < 1 << 16 ? 4 : block - 1 < 1 << 20 ? 5 : 6;
    put(BigInt(nibbles - 4), 2n);
    put(BigInt(block - 1), BigInt(nibbles * 4));
    put(1n, 1n); // ISUNCOMPRESSED
    for (let k = 0n; k < width; k += 8n) out[at++] = Number((bits >> k) & 255n);
    out.set(data.subarray(source, source + block), at);
    at += block;
    source += block;
  });
  out[at] = 0b11; // ISLAST + ISLASTEMPTY
  return out;
}

/** 大きさがちょうど size で、解凍の長さが元の長さと違う Brotli(解凍の長さの不一致の注入)。 */
export function wrongLengthBrotli(size: number): Buffer {
  for (const header of [3, 4]) {
    const rest = size - (3 + 1) - header - 1;
    if (rest <= 0) continue;
    const candidate = storedBrotli(Buffer.alloc(rest + 1), [1, rest]);
    if (candidate.byteLength === size) return candidate;
  }
  throw new Error(`wrongLengthBrotli: size ${size} is too small`);
}

export function writeHierarchyRecord(buf: Buffer, at: number, type: number, childMask: number, points: number, offset: number, size: number): void {
  buf.writeUInt8(type, at);
  buf.writeUInt8(childMask, at + 1);
  buf.writeUInt32LE(points, at + 2);
  buf.writeBigUInt64LE(BigInt(offset), at + 6);
  buf.writeBigUInt64LE(BigInt(size), at + 14);
}

/** 決まった種からの乱数(mulberry32)。 */
export function seededRandom(seedText: string): () => number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seedText.length; i++) {
    h ^= seedText.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  let state = h >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
