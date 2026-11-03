// タイルの見出しの読みと復号(詳細設計 §15.6.3。単体試験仕様 test-unit/ai-label-pano.yml の UT-1705)。
// JPEG・WebP は試験の中で @jsquash の符号器で作り、本体の復号器は node_modules の wasm で作る。
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { DECODER_WASM_FILES, DECODER_WASM_SOURCES, loadTileDecoder, readTileSize, tileFormat, type TileDecoder } from '../../../src/main/ai/image-decode.ts';
import { encodeJpeg, encodeWebp, jpegHeader, realDecoder, solidRgb } from './pano-fixtures.ts';

const COLOR = [200, 100, 50] as const;
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 16, 0, 0, 0, 16, 8, 2, 0, 0, 0]);

/** 全画素が color から tolerance の内か。 */
function allNear(rgb: Uint8Array, color: readonly number[], tolerance: number): boolean {
  for (let i = 0; i < rgb.length; i++) if (Math.abs((rgb[i] as number) - (color[i % 3] as number)) > tolerance) return false;
  return true;
}

let decoder: TileDecoder;
beforeAll(async () => {
  decoder = await realDecoder();
});

describe('UT-1705 JPEG と WebP のタイルを RGB にし、他の形式は panoCorrupt', () => {
  const rgb = solidRgb(16, 16, COLOR);

  it('UT-1705 JPEG(±3)・WebP の VP8(±3)・VP8L(一致)を 16 × 16 × 3 にし、見出しの横が 16', async () => {
    const jpeg = await encodeJpeg(rgb, 16, 16);
    const vp8 = await encodeWebp(rgb, 16, 16, 'vp8');
    const vp8l = await encodeWebp(rgb, 16, 16, 'vp8l');
    for (const [bytes, tolerance] of [
      [jpeg, 3],
      [vp8, 3],
      [vp8l, 0],
    ] as const) {
      expect(readTileSize(bytes)).toEqual({ width: 16, height: 16 });
      const tile = await decoder.decode(bytes);
      expect(tile?.width).toBe(16);
      expect(tile?.height).toBe(16);
      expect(tile?.rgb.byteLength).toBe(16 * 16 * 3);
      expect(allNear(tile!.rgb, COLOR, tolerance)).toBe(true);
    }
    expect([tileFormat(jpeg), tileFormat(vp8), tileFormat(vp8l)]).toEqual(['jpeg', 'webp', 'webp']);
  });

  it('UT-1705 PNG と壊れた JPEG の見出しは読めず復号しない(呼び手が panoCorrupt にする)', async () => {
    expect(tileFormat(PNG)).toBeNull();
    expect(readTileSize(PNG)).toBeNull();
    expect(await decoder.decode(PNG)).toBeNull();
    // SOI の後に印でないバイト。
    const broken = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x00, 0x00, 0x12, 0x34, 0x56]);
    expect(readTileSize(broken)).toBeNull();
    expect(await decoder.decode(broken)).toBeNull();
  });

  it('UT-1705 補 見出しは読めるが中身の切れた JPEG は復号器の誤りを null にし、次の復号は通る', async () => {
    const jpeg = await encodeJpeg(rgb, 16, 16);
    expect(readTileSize(jpeg.subarray(0, 200))).toEqual({ width: 16, height: 16 });
    expect(await decoder.decode(jpeg.subarray(0, 200))).toBeNull();
    expect((await decoder.decode(jpeg))?.width).toBe(16);
    // WebP の本体の切れ(見出しは読める)。
    const webp = await encodeWebp(rgb, 16, 16, 'vp8');
    expect(readTileSize(webp.subarray(0, 32))).toEqual({ width: 16, height: 16 });
    expect(await decoder.decode(webp.subarray(0, 32))).toBeNull();
  });

  it('UT-1705 補 フォルダの wasm から復号器を作る(パノラマの worker の読み方)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sv-wasm-'));
    try {
      copyFileSync(join(process.cwd(), DECODER_WASM_SOURCES.jpeg), join(dir, DECODER_WASM_FILES.jpeg));
      copyFileSync(join(process.cwd(), DECODER_WASM_SOURCES.webp), join(dir, DECODER_WASM_FILES.webp));
      const loaded = await loadTileDecoder(dir);
      expect((await loaded.decode(await encodeWebp(rgb, 16, 16, 'vp8l')))?.width).toBe(16);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    await expect(loadTileDecoder(join(tmpdir(), 'sv-wasm-missing-dir'))).rejects.toThrow();
  });
});

describe('UT-W935 image-decode.ts の見出しの分岐', () => {
  it('UT-W935 JPEG の SOF2(プログレッシブ)と WebP の VP8X を読み、復号する', async () => {
    const rgb = solidRgb(24, 12, COLOR);
    const progressive = await encodeJpeg(rgb, 24, 12, true);
    const vp8x = await encodeWebp(rgb, 24, 12, 'vp8x');
    expect(progressive.indexOf(0xc2)).toBeGreaterThan(0);
    expect(new TextDecoder().decode(vp8x.subarray(12, 16))).toBe('VP8X');
    expect(readTileSize(progressive)).toEqual({ width: 24, height: 12 });
    expect(readTileSize(vp8x)).toEqual({ width: 24, height: 12 });
    expect(allNear((await decoder.decode(progressive))!.rgb, COLOR, 3)).toBe(true);
    expect((await decoder.decode(vp8x))?.width).toBe(24);
  });

  it('UT-W935 JPEG の見出しの印の分岐(詰めの FF・RST・DHT を飛ばす・SOS が先・長さの不正・大きさ 0・切れ)', () => {
    const head = jpegHeader(32, 16);
    // SOI の後に APP0・詰めの FF・RST0 を挟む。
    const withSkips = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xff, 0xd0, 0xff, 0xc4, 0x00, 0x02, ...head.subarray(2)]);
    expect(readTileSize(withSkips)).toEqual({ width: 32, height: 16 });
    expect(readTileSize(new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0x00, 0x08, 0, 0, 0, 0]))).toBeNull();
    expect(readTileSize(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x01, 0, 0]))).toBeNull();
    expect(readTileSize(jpegHeader(0, 16))).toBeNull();
    expect(readTileSize(head.subarray(0, 8))).toBeNull();
    expect(readTileSize(jpegHeader(32, 16, 0xc2))).toEqual({ width: 32, height: 16 });
    // 印の後の長さが SOF に足りない。
    const shortSof = head.slice(0, 12);
    shortSof[5] = 0x05;
    expect(readTileSize(shortSof)).toBeNull();
  });

  it('UT-W935 WebP の見出しの分岐(VP8 の開始の印の不正・VP8L の印の不正・知らない塊・短すぎ)', async () => {
    const rgb = solidRgb(16, 16, COLOR);
    const vp8 = (await encodeWebp(rgb, 16, 16, 'vp8')).slice();
    vp8[23] = 0;
    expect(readTileSize(vp8)).toBeNull();
    const vp8l = (await encodeWebp(rgb, 16, 16, 'vp8l')).slice();
    vp8l[20] = 0;
    expect(readTileSize(vp8l)).toBeNull();
    const other = (await encodeWebp(rgb, 16, 16, 'vp8l')).slice();
    other.set([0x41, 0x4c, 0x50, 0x48], 12);
    expect(readTileSize(other)).toBeNull();
    expect(readTileSize(other.subarray(0, 20))).toBeNull();
  });
});
