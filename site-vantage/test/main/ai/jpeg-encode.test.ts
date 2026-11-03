// 見比べの写真の JPEG の符号化(詳細設計 §17.1.2。単体試験仕様 test-unit/mesh-pano.yml の UT-2051)。
// 量子化の表の期待は mozjpeg の quant_table 3(N. Robidoux の表)を libjpeg の jpeg_set_quality の式(品質 90 の倍率 200 − 2 × 90 = 20%)で
// 縮めた値を試験の中で求めたもの(本体を通さない)。
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { DECODER_WASM_FILES, ENCODER_WASM_FILE, loadJpegEncoder } from '../../../src/main/ai/image-decode.ts';
import { JPEG_QUALITY, PHOTO_JPEG_OPTIONS } from '../../../src/main/ai/jpeg-encode.ts';
import { realDecoder } from './pano-fixtures.ts';

vi.setConfig({ testTimeout: 120_000 });

/** mozjpeg の jcparam.c の std_luminance_quant_tbl[3](自然の順)。 */
const ROBIDOUX = [
  16, 16, 16, 18, 25, 37, 56, 85, 16, 17, 20, 27, 34, 40, 53, 75, 16, 20, 24, 31, 43, 62, 91, 135, 18, 27, 31, 40, 53, 74, 106, 156, 25, 34, 43, 53, 69, 94, 131, 189, 37, 40, 62, 74, 94,
  124, 169, 238, 56, 53, 91, 106, 131, 169, 226, 311, 85, 75, 135, 156, 189, 238, 311, 418,
];
/** ジグザグの順 → 自然の順。 */
const ZIGZAG = [
  0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58,
  59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63,
];
const expectedTable = (): number[] => ZIGZAG.map((n) => Math.min(255, Math.max(1, Math.floor((ROBIDOUX[n]! * 20 + 50) / 100))));

/** DQT の表(番号 → ジグザグの 64 値)。 */
function quantTables(jpeg: Uint8Array): Map<number, number[]> {
  const out = new Map<number, number[]>();
  let i = 2;
  while (i + 4 <= jpeg.length && jpeg[i] === 0xff) {
    const m = jpeg[i + 1]!;
    const len = (jpeg[i + 2]! << 8) | jpeg[i + 3]!;
    if (m === 0xdb) {
      let k = i + 4;
      while (k < i + 2 + len) {
        const id = jpeg[k]! & 0x0f;
        out.set(id, [...jpeg.subarray(k + 1, k + 65)]);
        k += 65;
      }
    }
    if (m === 0xda) break;
    i += 2 + len;
  }
  return out;
}

describe('UT-2051 jpeg-encode は 4,096 × 2,048 の RGB を mozjpeg の符号化の wasm で品質 90 の JPEG にする', () => {
  it('UT-2051 符号化の wasm を復号器と同じ置き場から読み、SOI〜EOI の 4,096 × 2,048 の JPEG で量子化の表が品質 90', async () => {
    const dir = join(process.cwd(), 'node_modules/@jsquash/jpeg/codec/enc');
    const read: string[] = [];
    const encoder = await loadJpegEncoder(dir, async (path) => {
      read.push(path);
      return new Uint8Array(await readFile(path));
    });
    expect(read).toEqual([join(dir, ENCODER_WASM_FILE)]);
    expect(ENCODER_WASM_FILE).toBe('mozjpeg_enc.wasm');
    // 本番では復号器の wasm(mozjpeg_dec.wasm)と同じフォルダ(束の隣の wasm/)を渡す。
    expect(DECODER_WASM_FILES.jpeg).toBe('mozjpeg_dec.wasm');
    expect(JPEG_QUALITY).toBe(90);

    const W = 4096;
    const H = 2048;
    const rgb = new Uint8Array(W * H * 3);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) rgb.fill(((x >> 5) & 1) === 0 ? 30 : 220, (y * W + x) * 3, (y * W + x) * 3 + 3);
    const jpeg = await encoder.encode(rgb, W, H, PHOTO_JPEG_OPTIONS);
    expect([jpeg[0], jpeg[1]]).toEqual([0xff, 0xd8]);
    expect([jpeg[jpeg.length - 2], jpeg[jpeg.length - 1]]).toEqual([0xff, 0xd9]);
    const decoded = await (await realDecoder()).decode(jpeg);
    expect(decoded?.width).toBe(W);
    expect(decoded?.height).toBe(H);
    const tables = quantTables(jpeg);
    expect(tables.size).toBeGreaterThanOrEqual(1);
    for (const t of tables.values()) expect(t).toEqual(expectedTable());
  });
});
