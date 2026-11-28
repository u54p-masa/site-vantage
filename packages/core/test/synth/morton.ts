// 合成データの素朴な morton(詳細設計 §5.7)。本体の morton.ts を使わず、BigInt で 1 ビットずつ組む
// (本体の符号化と復号が同じ誤りを共有しても往復の試験が通ってしまうのを避けるため)。
// 規則(詳細設計 §2.4): a のビット i を 3i、b を 3i + 1、c を 3i + 2 に置く。

/** 3 つの値の下位 bits ビットずつを 1 ビットずつ交互に並べる。 */
export function naiveMorton3(a: number, b: number, c: number, bits = 16): bigint {
  let v = 0n;
  for (let i = 0; i < bits; i++) {
    if ((a >>> i) & 1) v |= 1n << BigInt(3 * i);
    if ((b >>> i) & 1) v |= 1n << BigInt(3 * i + 1);
    if ((c >>> i) & 1) v |= 1n << BigInt(3 * i + 2);
  }
  return v;
}

/** naiveMorton3 の逆(3 × bits ビットより上は捨てる)。 */
export function naiveUnmorton3(v: bigint, bits = 16): [number, number, number] {
  let a = 0;
  let b = 0;
  let c = 0;
  for (let i = 0; i < bits; i++) {
    if ((v >> BigInt(3 * i)) & 1n) a |= 1 << i;
    if ((v >> BigInt(3 * i + 1)) & 1n) b |= 1 << i;
    if ((v >> BigInt(3 * i + 2)) & 1n) c |= 1 << i;
  }
  return [a >>> 0, b >>> 0, c >>> 0];
}

/** 位置の 2 語。high は x・y・z の上位 16 ビットの morton、low は下位 16 ビットの morton。 */
export function naivePositionWords(x: number, y: number, z: number): { high: bigint; low: bigint } {
  return {
    high: naiveMorton3(x >>> 16, y >>> 16, z >>> 16),
    low: naiveMorton3(x & 0xffff, y & 0xffff, z & 0xffff),
  };
}

/** 位置の 16 バイト(先頭 8 バイトが上位語・後ろ 8 バイトが下位語。どちらも u64 little-endian)。 */
export function naivePositionBytes(x: number, y: number, z: number): Buffer {
  const { high, low } = naivePositionWords(x, y, z);
  const buf = Buffer.alloc(16);
  buf.writeBigUInt64LE(high, 0);
  buf.writeBigUInt64LE(low, 8);
  return buf;
}

/** 位置の 16 バイトを復号する(語の上位 16 ビットは捨てる)。 */
export function naiveDecodePosition(buf: Uint8Array, offset = 0): [number, number, number] {
  const b = Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength);
  const [hx, hy, hz] = naiveUnmorton3(b.readBigUInt64LE(offset));
  const [lx, ly, lz] = naiveUnmorton3(b.readBigUInt64LE(offset + 8));
  return [((hx << 16) | lx) >>> 0, ((hy << 16) | ly) >>> 0, ((hz << 16) | lz) >>> 0];
}

/** 色の 8 バイト(r・g・b の 48 ビットの morton の u64 little-endian)。 */
export function naiveColorBytes(r: number, g: number, b: number): Buffer {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64LE(naiveMorton3(r, g, b), 0);
  return buf;
}

/** 色の 8 バイトを復号する。 */
export function naiveDecodeColor(buf: Uint8Array, offset = 0): [number, number, number] {
  const b = Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength);
  return naiveUnmorton3(b.readBigUInt64LE(offset));
}

/** 手で計算した固定値(詳細設計 §5.7。UT-70・UT-71 の期待値と同じ)。語は u64 の値。 */
export const MORTON_FIXTURES = {
  position: [
    { xyz: [1, 0, 0], high: 0n, low: 1n },
    { xyz: [0, 1, 0], high: 0n, low: 2n },
    { xyz: [0, 0, 1], high: 0n, low: 4n },
    { xyz: [0xffff, 0, 0], high: 0n, low: 0x249249249249n },
    { xyz: [0, 0xffff, 0], high: 0n, low: 0x492492492492n },
    { xyz: [0, 0, 0xffff], high: 0n, low: 0x924924924924n },
    { xyz: [0x10000, 0, 0], high: 1n, low: 0n },
    { xyz: [0xffffffff, 0xffffffff, 0xffffffff], high: 0xffffffffffffn, low: 0xffffffffffffn },
  ],
  color: [
    { rgb: [1, 0, 0], word: 1n },
    { rgb: [0, 1, 0], word: 2n },
    { rgb: [0, 0, 1], word: 4n },
    { rgb: [0xffff, 0xffff, 0xffff], word: 0xffffffffffffn },
    { rgb: [0x8000, 0, 0], word: 1n << 45n },
  ],
} as const;
