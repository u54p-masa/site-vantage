// パノラマの単体試験の入力の部品(詳細設計 §15.14)。小さな .nvr と JPEG・WebP のタイルを試験の中で作る。
// 符号器は @jsquash の wasm(mozjpeg・libwebp)を node_modules から読み、復号器は本体の createTileDecoder を同じ wasm で作る。
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as jpegEncoder from '@jsquash/jpeg/encode.js';
import * as webpEncoder from '@jsquash/webp/encode.js';
import { createTileDecoder, DECODER_WASM_SOURCES, readTileSize, type TileDecoder } from '../../../src/main/ai/image-decode.ts';

const wasmModule = (path: string): WebAssembly.Module => new WebAssembly.Module(readFileSync(join(process.cwd(), path)));

/** 本体の復号器(node_modules の wasm)。 */
export function realDecoder(): Promise<TileDecoder> {
  return createTileDecoder({ jpeg: wasmModule(DECODER_WASM_SOURCES.jpeg), webp: wasmModule(DECODER_WASM_SOURCES.webp) });
}

type InitWithModule = (module: WebAssembly.Module) => Promise<unknown>;
let encoders: Promise<void> | null = null;

function initEncoders(): Promise<void> {
  encoders ??= (async () => {
    await (jpegEncoder.init as unknown as InitWithModule)(wasmModule('node_modules/@jsquash/jpeg/codec/enc/mozjpeg_enc.wasm'));
    // Node は wasm の SIMD を持つので、webp の符号器は SIMD 版を選ぶ(encode.js の init が simd() で選ぶ版と合わせる)。
    await (webpEncoder.init as unknown as InitWithModule)(wasmModule('node_modules/@jsquash/webp/codec/enc/webp_enc_simd.wasm'));
  })();
  return encoders;
}

/** RGB(w × h × 3)を RGBA の ImageData の形へ。alpha は 255(alpha を渡せばその値)。 */
function imageData(rgb: Uint8Array, width: number, height: number, alpha = 255): ImageData {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = rgb[i * 3] as number;
    data[i * 4 + 1] = rgb[i * 3 + 1] as number;
    data[i * 4 + 2] = rgb[i * 3 + 2] as number;
    data[i * 4 + 3] = alpha;
  }
  return { data, width, height, colorSpace: 'srgb' } as ImageData;
}

export function solidRgb(width: number, height: number, color: readonly [number, number, number]): Uint8Array {
  const rgb = new Uint8Array(width * height * 3);
  for (let i = 0; i < width * height; i++) rgb.set(color, i * 3);
  return rgb;
}

/** JPEG に符号化する。progressive が偽なら baseline(SOF0)、真なら SOF2。 */
export async function encodeJpeg(rgb: Uint8Array, width: number, height: number, progressive = false): Promise<Uint8Array> {
  await initEncoders();
  return new Uint8Array(await jpegEncoder.default(imageData(rgb, width, height), { quality: 95, baseline: !progressive, progressive }));
}

/** WebP に符号化する。kind は VP8(非可逆)・VP8L(可逆)・VP8X(非可逆に透明を混ぜて拡張の見出しにする)。 */
export async function encodeWebp(rgb: Uint8Array, width: number, height: number, kind: 'vp8' | 'vp8l' | 'vp8x'): Promise<Uint8Array> {
  await initEncoders();
  const data = imageData(rgb, width, height, kind === 'vp8x' ? 128 : 255);
  return new Uint8Array(await webpEncoder.default(data, kind === 'vp8l' ? { lossless: 1 } : { quality: 95 }));
}

/** 中身の無い JPEG の見出し(SOI と SOF0 だけ)。見出しの読みと段の選びの試験に使う。 */
export function jpegHeader(width: number, height: number, marker = 0xc0): Uint8Array {
  return new Uint8Array([0xff, 0xd8, 0xff, marker, 0x00, 0x11, 0x08, height >> 8, height & 0xff, width >> 8, width & 0xff, 0x03, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
}

/** エントリを並べて .nvr にする(BE の core の NvrArchive.pack と同じ配置)。 */
export function makeNvr(entries: readonly Uint8Array[]): Uint8Array {
  const table = new Uint8Array(entries.length * 4);
  const tv = new DataView(table.buffer);
  const hash = createHash('sha256');
  entries.forEach((e, i) => {
    tv.setUint32(i * 4, e.byteLength);
    hash.update(e);
  });
  const footer = new Uint8Array(42);
  footer.set(hash.digest(), 0);
  new DataView(footer.buffer).setUint32(32, entries.length);
  footer.set([0, 1, 0], 36);
  footer.set([0x52, 0x56, 0x4e], 39);
  const parts = [new Uint8Array([0x4e, 0x56, 0x52, 0x01]), ...entries, table, footer];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.byteLength, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.byteLength;
  }
  return out;
}

/** 段ごとのタイルの幅で、見出しだけの JPEG のタイルを並べた .nvr のエントリ(深度は中身の無い 1 バイト)。 */
export function headerEntries(format: 'equirect' | 'cubemap', widths: readonly number[]): Uint8Array[] {
  const perLevel = format === 'equirect' ? 32 : 48;
  const entries: Uint8Array[] = [];
  for (const w of widths) for (let m = 0; m < perLevel; m++) entries.push(jpegHeader(w, format === 'equirect' ? w : w / 2));
  while (entries.length < (format === 'equirect' ? 160 : 240)) entries.push(new Uint8Array([0]));
  return entries;
}

/** 見出しの大きさの単色のタイルを返す偽の復号器(TileDecoder の口だけ)。復号したエントリを控える。 */
export function spyDecoder(color: readonly [number, number, number] = [10, 20, 30]): TileDecoder & { readonly decoded: Uint8Array[] } {
  const decoded: Uint8Array[] = [];
  return {
    decoded,
    async decode(bytes) {
      decoded.push(bytes);
      const size = readTileSize(bytes);
      return size === null ? null : { ...size, rgb: solidRgb(size.width, size.height, color) };
    },
  };
}
