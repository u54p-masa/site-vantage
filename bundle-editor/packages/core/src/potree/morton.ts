// morton 符号の相互変換(詳細設計 §2.4・§4.5)。BigInt を使わず、8 ビットの値を 24 ビットへ広げる表と
// その逆(mmview2 の dealign24b と同じ分け方)で、16 ビット × 3 と 48 ビットを相互に変換する。
// 1 語(u64 little-endian)は u32 の 2 つ(下位 32 ビットと上位 16 ビット)で読み書きする。語の上位 16 ビットは復号で捨てる。

/** 位置の 16 バイト(先頭 8 バイトが上位語 = x・y・z の上位 16 ビットの morton、後ろ 8 バイトが下位語)の大きさ。 */
export const POSITION_BYTES = 16;
/** 色の 8 バイト(r・g・b の 48 ビットの morton)の大きさ。 */
export const COLOR_BYTES = 8;

/** 8 ビットの値のビット i を 3i に置いた 24 ビット。 */
const SPREAD = new Uint32Array(256);
/**
 * 24 ビットの morton の 1 バイト(バイトの位置 j = 0・1・2)から、3 つの値の 8 ビットずつの寄与を引く表。
 * 値は a | b << 8 | c << 16(a は morton のビット 3i、b は 3i + 1、c は 3i + 2 から来るもの)。
 */
const GATHER = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)] as const;

for (let v = 0; v < 256; v++) {
  let s = 0;
  for (let i = 0; i < 8; i++) if ((v >>> i) & 1) s |= 1 << (3 * i);
  SPREAD[v] = s;
}
GATHER.forEach((table, j) => {
  for (let v = 0; v < 256; v++) {
    let packed = 0;
    for (let k = 0; k < 8; k++) {
      if (((v >>> k) & 1) === 0) continue;
      const bit = 8 * j + k;
      // morton のビット bit は (bit mod 3) 番目の値のビット (bit ÷ 3 の商)。
      packed |= 1 << (8 * (bit % 3) + Math.floor(bit / 3));
    }
    table[v] = packed;
  }
});

/** 3 つの 8 ビットの値を 24 ビットの morton にする。 */
function interleave8(a: number, b: number, c: number): number {
  return (SPREAD[a & 0xff]! | (SPREAD[b & 0xff]! << 1) | (SPREAD[c & 0xff]! << 2)) >>> 0;
}

/** 24 ビットの morton を 3 つの 8 ビットの値(a | b << 8 | c << 16)に戻す。 */
function deinterleave24(m: number): number {
  return GATHER[0][m & 0xff]! | GATHER[1][(m >>> 8) & 0xff]! | GATHER[2][(m >>> 16) & 0xff]!;
}

/** 3 つの 16 ビットの値の morton(48 ビット)を、1 語(u64 little-endian)として buf の offset へ書く。 */
function writeWord(buf: Uint8Array, offset: number, a: number, b: number, c: number): void {
  // 下位 24 ビットは下位バイトどうし、上位 24 ビットは上位バイトどうしの morton。
  const lo24 = interleave8(a, b, c);
  const hi24 = interleave8(a >>> 8, b >>> 8, c >>> 8);
  // u32 の 2 つ: 下位 32 ビット = lo24 | hi24 の下位 8 ビット << 24、上位 16 ビット = hi24 の上位 16 ビット。
  const low32 = (lo24 | (hi24 << 24)) >>> 0;
  const high16 = hi24 >>> 8;
  buf[offset] = low32 & 0xff;
  buf[offset + 1] = (low32 >>> 8) & 0xff;
  buf[offset + 2] = (low32 >>> 16) & 0xff;
  buf[offset + 3] = low32 >>> 24;
  buf[offset + 4] = high16 & 0xff;
  buf[offset + 5] = high16 >>> 8;
  buf[offset + 6] = 0;
  buf[offset + 7] = 0;
}

/** buf の offset の 1 語を読み、3 つの 16 ビットの値に戻して out の outOffset から書く。語の上位 16 ビットは捨てる。 */
function readWord(buf: Uint8Array, offset: number, out: Uint32Array | Uint16Array, outOffset: number): void {
  const low32 = (buf[offset]! | (buf[offset + 1]! << 8) | (buf[offset + 2]! << 16) | (buf[offset + 3]! << 24)) >>> 0;
  const high16 = buf[offset + 4]! | (buf[offset + 5]! << 8);
  const lo = deinterleave24(low32 & 0xffffff);
  const hi = deinterleave24(((low32 >>> 24) | (high16 << 8)) >>> 0);
  out[outOffset] = (lo & 0xff) | ((hi & 0xff) << 8);
  out[outOffset + 1] = ((lo >>> 8) & 0xff) | (hi & 0xff00);
  out[outOffset + 2] = ((lo >>> 16) & 0xff) | ((hi >>> 8) & 0xff00);
}

/** 復号の作業用(上位語・下位語の 16 ビットずつ)。 */
const scratch = new Uint32Array(6);

/** u32 の (x, y, z) を位置の 16 バイトとして buf の offset へ書く。 */
export function encodePosition(buf: Uint8Array, offset: number, x: number, y: number, z: number): void {
  writeWord(buf, offset, x >>> 16, y >>> 16, z >>> 16);
  writeWord(buf, offset + 8, x & 0xffff, y & 0xffff, z & 0xffff);
}

/** buf の offset の位置の 16 バイトを復号し、out の outOffset から x, y, z を書く。 */
export function decodePosition(buf: Uint8Array, offset: number, out: Uint32Array, outOffset: number): void {
  readWord(buf, offset, scratch, 0);
  readWord(buf, offset + 8, scratch, 3);
  out[outOffset] = ((scratch[0]! << 16) | scratch[3]!) >>> 0;
  out[outOffset + 1] = ((scratch[1]! << 16) | scratch[4]!) >>> 0;
  out[outOffset + 2] = ((scratch[2]! << 16) | scratch[5]!) >>> 0;
}

/** u16 の (r, g, b) を色の 8 バイトとして buf の offset へ書く。 */
export function encodeColor(buf: Uint8Array, offset: number, r: number, g: number, b: number): void {
  writeWord(buf, offset, r & 0xffff, g & 0xffff, b & 0xffff);
}

/** buf の offset の色の 8 バイトを復号し、out の outOffset から r, g, b を書く。 */
export function decodeColor(buf: Uint8Array, offset: number, out: Uint16Array, outOffset: number): void {
  readWord(buf, offset, out, outOffset);
}
