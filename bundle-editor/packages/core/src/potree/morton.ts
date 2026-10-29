// morton 符号の相互変換(詳細設計 §2.4・§4.5)。BigInt を使わず、8 ビットの値を 24 ビットへ広げる表と
// その逆(mmview2 の dealign24b と同じ分け方)で、16 ビット × 3 と 48 ビットを相互に変換する。
// 1 語(u64 little-endian)は u32 の 2 つ(下位 32 ビットと上位 16 ビット)で読み書きする。語の上位 16 ビットは復号で捨てる。

/** 位置の 16 バイト(先頭 8 バイトが上位語 = x・y・z の上位 16 ビットの morton、後ろ 8 バイトが下位語)の大きさ。 */
export const POSITION_BYTES = 16;
/** 色の 8 バイト(r・g・b の 48 ビットの morton)の大きさ。 */
export const COLOR_BYTES = 8;

/** u32 の (x, y, z) を位置の 16 バイトとして buf の offset へ書く。 */
export function encodePosition(buf: Uint8Array, offset: number, x: number, y: number, z: number): void {
  throw new Error('未実装: encodePosition');
}

/** buf の offset の位置の 16 バイトを復号し、out の outOffset から x, y, z を書く。 */
export function decodePosition(buf: Uint8Array, offset: number, out: Uint32Array, outOffset: number): void {
  throw new Error('未実装: decodePosition');
}

/** u16 の (r, g, b) を色の 8 バイトとして buf の offset へ書く。 */
export function encodeColor(buf: Uint8Array, offset: number, r: number, g: number, b: number): void {
  throw new Error('未実装: encodeColor');
}

/** buf の offset の色の 8 バイトを復号し、out の outOffset から r, g, b を書く。 */
export function decodeColor(buf: Uint8Array, offset: number, out: Uint16Array, outOffset: number): void {
  throw new Error('未実装: decodeColor');
}
