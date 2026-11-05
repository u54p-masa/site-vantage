// .nvr の奥行きのタイル(詳細設計 §17.1.2・§17.13・§21.4.16。単体試験仕様 test-unit/mesh-pano.yml の UT-2050、test-unit/pano-marks.yml の UT-4333・UT-4334)。
import { describe, expect, it } from 'vitest';
import { deflateSync } from 'node:zlib';
import { NVR_DEPTH_FIRST, NVR_DEPTH_TILES, decodePngRgb, readNvrDepth, readNvrDepthMm } from '../../../src/main/ai/nvr-depth.ts';
import { makeNvr } from './pano-fixtures.ts';

describe('UT-2050 nvr-depth はどの .nvr にも「無い」を返す', () => {
  it('UT-2050 読める .nvr 2 つと壊れた .nvr 1 つのどれも null で、例外を投げない', () => {
    const a = makeNvr(Array.from({ length: 160 }, () => new Uint8Array([1, 2, 3])));
    const b = makeNvr(Array.from({ length: 240 }, () => new Uint8Array([4])));
    const broken = new Uint8Array([1, 2, 3, 4]);
    for (const nvr of [a, b, broken]) expect(readNvrDepth(nvr)).toBeNull();
  });
});

/** 8 bit の PNG(色の型 type、行ごとのフィルタ filters[y % 長さ])。フィルタは自前で掛けて復号の 5 通りを通す。 */
function png(width: number, height: number, type: 2 | 6, pixel: (x: number, y: number) => readonly number[], filters: readonly number[] = [0], extra: { depth?: number; interlace?: number } = {}): Uint8Array {
  const ch = type === 2 ? 3 : 4;
  const stride = width * ch;
  const rows: number[][] = [];
  for (let y = 0; y < height; y++) {
    const row: number[] = [];
    for (let x = 0; x < width; x++) row.push(...pixel(x, y).slice(0, ch));
    rows.push(row);
  }
  const raw: number[] = [];
  rows.forEach((row, y) => {
    const f = filters[y % filters.length]!;
    raw.push(f);
    for (let i = 0; i < stride; i++) {
      const a = i >= ch ? row[i - ch]! : 0;
      const b = y > 0 ? rows[y - 1]![i]! : 0;
      const c = i >= ch && y > 0 ? rows[y - 1]![i - ch]! : 0;
      const pa = Math.abs(b - c);
      const pb = Math.abs(a - c);
      const pc = Math.abs(a + b - 2 * c);
      const pred = f === 0 ? 0 : f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      raw.push((row[i]! - pred) & 0xff);
    }
  });
  const chunk = (tag: string, data: Uint8Array): Buffer => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    return Buffer.concat([len, Buffer.from(tag, 'ascii'), Buffer.from(data), Buffer.alloc(4)]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = extra.depth ?? 8;
  ihdr[9] = type;
  ihdr[12] = extra.interlace ?? 0;
  return new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('tEXt', new Uint8Array([65])), chunk('IDAT', deflateSync(Buffer.from(raw))), chunk('IEND', new Uint8Array())]));
}

describe('UT-4333 decodePngRgb は 8 bit の RGB・RGBA の PNG を 5 つのフィルタで解き、他の形は null', () => {
  it('a フィルタ 0〜4・b RGBA・c 16 bit・インターレース・色の型 4・壊れた本文・印の違い', () => {
    const pix = (x: number, y: number): number[] => [(x * 37 + y * 11) & 0xff, (x * 5 + y * 101) & 0xff, (x ^ y) & 0xff, 200];
    const a = decodePngRgb(png(5, 6, 2, pix, [0, 1, 2, 3, 4, 4]))!;
    expect([a.width, a.height]).toEqual([5, 6]);
    for (let y = 0; y < 6; y++) for (let x = 0; x < 5; x++) expect([...a.rgb.subarray((y * 5 + x) * 3, (y * 5 + x) * 3 + 3)]).toEqual(pix(x, y).slice(0, 3));
    const b = decodePngRgb(png(3, 2, 6, pix, [1, 2]))!;
    expect([...b.rgb.subarray(0, 3)]).toEqual(pix(0, 0).slice(0, 3));
    expect(b.rgb.length).toBe(3 * 2 * 3);
    expect(decodePngRgb(png(2, 2, 2, pix, [0], { depth: 16 }))).toBeNull();
    expect(decodePngRgb(png(2, 2, 2, pix, [0], { interlace: 1 }))).toBeNull();
    const grayAlpha = png(2, 2, 2, pix);
    grayAlpha[8 + 8 + 9] = 4;
    expect(decodePngRgb(grayAlpha)).toBeNull();
    const bad = png(2, 2, 2, pix, [7]);
    expect(decodePngRgb(bad)).toBeNull();
    const cut = png(2, 2, 2, pix);
    expect(decodePngRgb(cut.subarray(0, 40))).toBeNull();
    expect(decodePngRgb(cut.subarray(0, cut.length - 20))).toBeNull();
    expect(decodePngRgb(new Uint8Array(40))).toBeNull();
    const noData = png(2, 2, 2, pix);
    expect(decodePngRgb(Uint8Array.from([...noData.subarray(0, 33), ...noData.subarray(noData.length - 12)]))).toBeNull();
    // IDAT が deflate でない(例外を外へ出さない)。
    const junk = png(2, 2, 2, pix);
    const at = Buffer.from(junk).indexOf('IDAT') + 4;
    junk.set([0xff, 0xff, 0xff, 0xff], at);
    expect(decodePngRgb(junk)).toBeNull();
    // 本文が足りない(高さに対して行が少ない)。
    const short = png(2, 2, 2, pix);
    short.set([0, 0, 0, 9], 16);
    expect(decodePngRgb(short)).toBeNull();
  });
});

/** 行の生のバイト(フィルタ 0)から PNG を組む(色の型 0・3。palette は PLTE の本文)。 */
function rawPng(width: number, height: number, color: number, depth: number, rows: readonly number[][], palette?: readonly number[]): Uint8Array {
  const chunk = (tag: string, data: Uint8Array): Buffer => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    return Buffer.concat([len, Buffer.from(tag, 'ascii'), Buffer.from(data), Buffer.alloc(4)]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = depth;
  ihdr[9] = color;
  const body = Buffer.from(rows.flatMap((r) => [0, ...r]));
  const parts = [Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr)];
  if (palette !== undefined) parts.push(chunk('PLTE', Uint8Array.from(palette)));
  parts.push(chunk('IDAT', deflateSync(body)), chunk('IEND', new Uint8Array()));
  return new Uint8Array(Buffer.concat(parts));
}

describe('UT-4339 decodePngRgb はパレット(1・2・4・8 bit。kke の奥行きの段に混ざる色の型 3)と 8 bit の灰を RGB にし、パレットの無い・範囲の外の番号は null', () => {
  it('a 2 bit のパレット・b 8 bit のパレット・c 灰・d PLTE 無し・e 番号が範囲の外・f パレットの 16 bit', () => {
    const pal = [10, 3, 0, 20, 4, 0, 30, 5, 0, 40, 6, 0];
    // 2 bit・幅 5: 番号 0,1,2,3,1 → 0b00011011, 0b01000000。
    const a = decodePngRgb(rawPng(5, 1, 3, 2, [[0b00011011, 0b01000000]], pal))!;
    expect([...a.rgb]).toEqual([10, 3, 0, 20, 4, 0, 30, 5, 0, 40, 6, 0, 20, 4, 0]);
    const b = decodePngRgb(rawPng(2, 2, 3, 8, [[3, 0], [1, 2]], pal))!;
    expect([...b.rgb.subarray(0, 6)]).toEqual([40, 6, 0, 10, 3, 0]);
    const c = decodePngRgb(rawPng(2, 1, 0, 8, [[7, 200]]))!;
    expect([...c.rgb]).toEqual([7, 7, 7, 200, 200, 200]);
    expect(decodePngRgb(rawPng(2, 1, 3, 8, [[0, 1]]))).toBeNull();
    expect(decodePngRgb(rawPng(2, 1, 3, 8, [[0, 9]], pal))).toBeNull();
    expect(decodePngRgb(rawPng(1, 1, 3, 16, [[0, 0]], pal))).toBeNull();
  });
});

describe('UT-4334 readNvrDepthMm は正距円筒の型のエントリ 128〜159 の PNG を 8 × 4 に並べて R + 256 × G の mm にする', () => {
  it('a 並びと値・b キューブの型・c タイルが読めない・d 大きさがそろわない・e 壊れた .nvr', () => {
    const tile = (k: number) => png(2, 2, 2, (x, y) => [(k * 7 + x) & 0xff, (k + y) & 0xff, 0]);
    const entries = Array.from({ length: 160 }, (_, i) => (i >= NVR_DEPTH_FIRST ? tile(i - NVR_DEPTH_FIRST) : new Uint8Array([1])));
    const d = readNvrDepthMm(makeNvr(entries))!;
    expect([d.width, d.height]).toEqual([16, 8]);
    // タイル k = 9 は列 1・行 1、その中の (1, 1) は全体の (3, 3)。値は (9 × 7 + 1) + 256 × (9 + 1)。
    expect(d.mm[3 * 16 + 3]).toBe(9 * 7 + 1 + 256 * 10);
    expect(d.mm[0]).toBe(0);
    expect(NVR_DEPTH_TILES).toBe(32);
    expect(readNvrDepthMm(makeNvr(Array.from({ length: 240 }, () => tile(0))))).toBeNull();
    const broken = [...entries];
    broken[NVR_DEPTH_FIRST + 5] = new Uint8Array([1, 2, 3]);
    expect(readNvrDepthMm(makeNvr(broken))).toBeNull();
    const mixed = [...entries];
    mixed[NVR_DEPTH_FIRST + 31] = png(3, 2, 2, () => [0, 0, 0]);
    expect(readNvrDepthMm(makeNvr(mixed))).toBeNull();
    expect(readNvrDepthMm(new Uint8Array([1, 2, 3, 4]))).toBeNull();
  });
});
