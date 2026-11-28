// potree/morton.ts の単体試験(test-unit/potree.yml の UT-70〜72・UT-W20・UT-W21)。
// 期待値は手で計算した固定値と、本体と独立の素朴な実装(synth/morton.ts)で作る。
import { describe, expect, it } from 'vitest';
import { decodeColor, decodePosition, encodeColor, encodePosition } from '../src/potree/morton.ts';
import { createRandom, MORTON_FIXTURES, naiveColorBytes, naivePositionBytes } from './synth/index.ts';

/** 上位語・下位語の u64 から位置の 16 バイトを作る。 */
function positionBytesOf(high: bigint, low: bigint): Buffer {
  const b = Buffer.alloc(16);
  b.writeBigUInt64LE(high, 0);
  b.writeBigUInt64LE(low, 8);
  return b;
}

function colorBytesOf(word: bigint): Buffer {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(word, 0);
  return b;
}

function encodePos(x: number, y: number, z: number): Buffer {
  const b = Buffer.alloc(16, 0xcc);
  encodePosition(b, 0, x, y, z);
  return b;
}

function decodePos(b: Uint8Array, offset = 0): number[] {
  const out = new Uint32Array(3);
  decodePosition(b, offset, out, 0);
  return [...out];
}

function encodeCol(r: number, g: number, bl: number): Buffer {
  const b = Buffer.alloc(8, 0xcc);
  encodeColor(b, 0, r, g, bl);
  return b;
}

function decodeCol(b: Uint8Array, offset = 0): number[] {
  const out = new Uint16Array(3);
  decodeColor(b, offset, out, 0);
  return [...out];
}

describe('morton', () => {
  it('UT-70 位置の morton を手で計算した固定値どおりに符号化・復号する', () => {
    const expected: [number[], bigint, bigint][] = [
      [[1, 0, 0], 0n, 1n],
      [[0, 1, 0], 0n, 2n],
      [[0, 0, 1], 0n, 4n],
      [[0xffff, 0, 0], 0n, 0x249249249249n],
      [[0, 0xffff, 0], 0n, 0x492492492492n],
      [[0, 0, 0xffff], 0n, 0x924924924924n],
      [[0x10000, 0, 0], 1n, 0n],
      [[0xffffffff, 0xffffffff, 0xffffffff], 0xffffffffffffn, 0xffffffffffffn],
    ];
    // 合成の固定値の表と、この試験の期待が同じであること。
    expect(MORTON_FIXTURES.position.map((f) => [[...f.xyz], f.high, f.low])).toEqual(expected);
    for (const [[x, y, z], high, low] of expected) {
      const fixed = positionBytesOf(high, low);
      expect(encodePos(x!, y!, z!)).toEqual(fixed);
      expect(naivePositionBytes(x!, y!, z!)).toEqual(fixed);
      expect(decodePos(fixed)).toEqual([x, y, z]);
    }
  });

  it('UT-71 色の morton を手で計算した固定値どおりに符号化・復号する', () => {
    const expected: [number[], bigint][] = [
      [[1, 0, 0], 1n],
      [[0, 1, 0], 2n],
      [[0, 0, 1], 4n],
      [[0xffff, 0xffff, 0xffff], 0xffffffffffffn],
      [[0x8000, 0, 0], 1n << 45n],
    ];
    expect(MORTON_FIXTURES.color.map((f) => [[...f.rgb], f.word])).toEqual(expected);
    for (const [[r, g, b], word] of expected) {
      const fixed = colorBytesOf(word);
      expect(encodeCol(r!, g!, b!)).toEqual(fixed);
      expect(naiveColorBytes(r!, g!, b!)).toEqual(fixed);
      expect(decodeCol(fixed)).toEqual([r, g, b]);
    }
  });

  it('UT-72 乱数の座標と色 10,000 組で、本体の符号化が素朴な実装と一致し、復号で元に戻る', () => {
    const rnd = createRandom(0x70);
    const u32 = (): number => Math.floor(rnd() * 0x100000000) >>> 0;
    const u16 = (): number => Math.floor(rnd() * 0x10000);
    const n = 10_000;
    const posBuf = Buffer.alloc(n * 16);
    const colBuf = Buffer.alloc(n * 8);
    const pos: number[][] = [];
    const col: number[][] = [];
    for (let i = 0; i < n; i++) {
      const p = [u32(), u32(), u32()];
      const c = [u16(), u16(), u16()];
      pos.push(p);
      col.push(c);
      encodePosition(posBuf, i * 16, p[0]!, p[1]!, p[2]!);
      encodeColor(colBuf, i * 8, c[0]!, c[1]!, c[2]!);
    }
    let posMismatch = 0;
    let colMismatch = 0;
    let posBack = 0;
    let colBack = 0;
    const outP = new Uint32Array(n * 3);
    const outC = new Uint16Array(n * 3);
    for (let i = 0; i < n; i++) {
      const p = pos[i]!;
      const c = col[i]!;
      if (!posBuf.subarray(i * 16, i * 16 + 16).equals(naivePositionBytes(p[0]!, p[1]!, p[2]!))) posMismatch++;
      if (!colBuf.subarray(i * 8, i * 8 + 8).equals(naiveColorBytes(c[0]!, c[1]!, c[2]!))) colMismatch++;
      decodePosition(posBuf, i * 16, outP, i * 3);
      decodeColor(colBuf, i * 8, outC, i * 3);
      if (outP[i * 3] !== p[0] || outP[i * 3 + 1] !== p[1] || outP[i * 3 + 2] !== p[2]) posBack++;
      if (outC[i * 3] !== c[0] || outC[i * 3 + 1] !== c[1] || outC[i * 3 + 2] !== c[2]) colBack++;
    }
    expect({ posMismatch, colMismatch, posBack, colBack }).toEqual({ posMismatch: 0, colMismatch: 0, posBack: 0, colBack: 0 });
  });

  it('UT-W20 u32 の 2 つの境目と、上位語・下位語の境目を正しく分ける', () => {
    const cases: { xyz: [number, number, number]; high: bigint; low: bigint }[] = [
      { xyz: [1 << 10, 0, 0], high: 0n, low: 1n << 30n },
      { xyz: [0, 1 << 10, 0], high: 0n, low: 1n << 31n },
      { xyz: [0, 0, 1 << 10], high: 0n, low: 1n << 32n },
      { xyz: [0, 0, 1 << 15], high: 0n, low: 1n << 47n },
      { xyz: [1 << 15, 0, 0], high: 0n, low: 1n << 45n },
      { xyz: [1 << 16, 0, 0], high: 1n, low: 0n },
      { xyz: [0, 0, 0x80000000], high: 1n << 47n, low: 0n },
    ];
    for (const c of cases) {
      const fixed = positionBytesOf(c.high, c.low);
      const enc = encodePos(...c.xyz);
      expect(enc.readBigUInt64LE(0)).toBe(c.high);
      expect(enc.readBigUInt64LE(8)).toBe(c.low);
      expect(enc).toEqual(fixed);
      expect(decodePos(fixed)).toEqual([...c.xyz]);
    }
  });

  it('UT-W21 語の上位 16 ビットに値がある入力は復号で捨てられ、再符号化で元に戻らない', () => {
    const base = encodePos(1, 2, 3);
    // a. 下位語にビット 48
    const a = Buffer.from(base);
    a.writeBigUInt64LE(a.readBigUInt64LE(8) | (1n << 48n), 8);
    // b. 上位語にビット 63
    const b = Buffer.from(base);
    b.writeBigUInt64LE(b.readBigUInt64LE(0) | (1n << 63n), 0);
    for (const input of [a, b]) {
      expect(decodePos(input)).toEqual([1, 2, 3]);
      const re = encodePos(...(decodePos(input) as [number, number, number]));
      expect(re).toEqual(base);
      expect(re.equals(input)).toBe(false);
    }
    // c. 色の語にビット 50
    const colBase = encodeCol(0x1234, 0xabcd, 0x0f0f);
    const c = Buffer.from(colBase);
    c.writeBigUInt64LE(c.readBigUInt64LE(0) | (1n << 50n), 0);
    expect(decodeCol(c)).toEqual([0x1234, 0xabcd, 0x0f0f]);
    const reC = encodeCol(...(decodeCol(c) as [number, number, number]));
    expect(reC).toEqual(colBase);
    expect(reC.equals(c)).toBe(false);
  });
});
