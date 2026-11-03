// .nvr のタイルの見出しの読みと復号(詳細設計 §15.6.3・§15.13)。JPEG は mozjpeg(libjpeg-turbo の派生)、WebP は libwebp の
// WebAssembly 版(@jsquash/jpeg・@jsquash/webp の復号器)で RGB にする。native の部品(sharp)は束ねられないので使わない。
// wasm は呼び手が渡す(パノラマの worker は束の隣の wasm/ から、試験は node_modules から読む)。
// プレートの切り出し(詳細設計 §16.5.4)の JPEG の符号化も同じ部品(@jsquash/jpeg の mozjpeg の符号化の wasm)で行う。
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import mozjpegFactory from '@jsquash/jpeg/codec/dec/mozjpeg_dec.js';
import mozjpegEncFactory from '@jsquash/jpeg/codec/enc/mozjpeg_enc.js';
import webpFactory from '@jsquash/webp/codec/dec/webp_dec.js';

export type TileFormat = 'jpeg' | 'webp';

export interface TileSize {
  readonly width: number;
  readonly height: number;
}

export interface DecodedTile extends TileSize {
  /** RGB 8 ビットの行優先(width × height × 3 バイト)。 */
  readonly rgb: Uint8Array;
}

/** 読めない・壊れている・他の形式は null(呼び手が panoCorrupt にする)。 */
export interface TileDecoder {
  decode(bytes: Uint8Array): Promise<DecodedTile | null>;
}

export interface DecoderWasm {
  readonly jpeg: WebAssembly.Module;
  readonly webp: WebAssembly.Module;
}

/** 束の隣に写す wasm のファイル名(scripts/build.ts が node_modules から dist/main/wasm/ へ写す)。 */
export const DECODER_WASM_FILES = { jpeg: 'mozjpeg_dec.wasm', webp: 'webp_dec.wasm' } as const;

/** node_modules の中の元の wasm(リポジトリの site-vantage/ からのパス)。 */
export const DECODER_WASM_SOURCES = {
  jpeg: 'node_modules/@jsquash/jpeg/codec/dec/mozjpeg_dec.wasm',
  webp: 'node_modules/@jsquash/webp/codec/dec/webp_dec.wasm',
} as const;

const u16be = (b: Uint8Array, i: number): number => ((b[i] as number) << 8) | (b[i + 1] as number);
const u16le = (b: Uint8Array, i: number): number => (b[i] as number) | ((b[i + 1] as number) << 8);
const u24le = (b: Uint8Array, i: number): number => (b[i] as number) | ((b[i + 1] as number) << 8) | ((b[i + 2] as number) << 16);
const ascii = (b: Uint8Array, i: number, s: string): boolean => [...s].every((c, k) => b[i + k] === c.charCodeAt(0));

/** 先頭の印で形式を見分ける(JPEG は SOI、WebP は RIFF … WEBP)。 */
export function tileFormat(bytes: Uint8Array): TileFormat | null {
  if (bytes.byteLength >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg';
  if (bytes.byteLength >= 16 && ascii(bytes, 0, 'RIFF') && ascii(bytes, 8, 'WEBP')) return 'webp';
  return null;
}

/** SOF の印(C4 の DHT・C8 の JPG・CC の DAC を除く C0〜CF)。 */
const isSof = (m: number): boolean => m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc;

/** JPEG の SOF の見出しの横と縦。SOS が先に来る・切れている・0 の大きさは null。 */
function jpegSize(b: Uint8Array): TileSize | null {
  let i = 2;
  while (i + 4 <= b.byteLength) {
    if (b[i] !== 0xff) return null;
    const m = b[i + 1] as number;
    if (m === 0xff) {
      // 詰めの FF。
      i++;
      continue;
    }
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd7)) {
      i += 2;
      continue;
    }
    if (m === 0xda || m === 0xd9) return null;
    const length = u16be(b, i + 2);
    if (length < 2) return null;
    if (isSof(m)) {
      if (i + 9 > b.byteLength || length < 8) return null;
      const height = u16be(b, i + 5);
      const width = u16be(b, i + 7);
      return width > 0 && height > 0 ? { width, height } : null;
    }
    i += 2 + length;
  }
  return null;
}

/** WebP の最初の塊(VP8・VP8L・VP8X)の見出しの横と縦。 */
function webpSize(b: Uint8Array): TileSize | null {
  if (b.byteLength < 30) return null;
  const d = 20;
  if (ascii(b, 12, 'VP8 ')) {
    // 枠の見出し 3 バイトの後に開始の印 9D 01 2A、横と縦は下位 14 ビット。
    if (b[d + 3] !== 0x9d || b[d + 4] !== 0x01 || b[d + 5] !== 0x2a) return null;
    const width = u16le(b, d + 6) & 0x3fff;
    const height = u16le(b, d + 8) & 0x3fff;
    return width > 0 && height > 0 ? { width, height } : null;
  }
  if (ascii(b, 12, 'VP8L')) {
    if (b[d] !== 0x2f) return null;
    const bits = ((b[d + 1] as number) | ((b[d + 2] as number) << 8) | ((b[d + 3] as number) << 16) | ((b[d + 4] as number) << 24)) >>> 0;
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  if (ascii(b, 12, 'VP8X')) return { width: u24le(b, d + 4) + 1, height: u24le(b, d + 7) + 1 };
  return null;
}

/** 見出しだけを読んだタイルの大きさ。読めなければ null。 */
export function readTileSize(bytes: Uint8Array): TileSize | null {
  const format = tileFormat(bytes);
  if (format === 'jpeg') return jpegSize(bytes);
  if (format === 'webp') return webpSize(bytes);
  return null;
}

interface CodecModule {
  decode(data: Uint8Array, ...rest: boolean[]): { readonly data: ArrayLike<number>; readonly width: number; readonly height: number } | null;
}
type CodecFactory = (options: Record<string, unknown>) => Promise<CodecModule>;

/** 復号器の実体を作る。標準出力・標準エラーへの書き出しは捨てる(壊れた入力で libjpeg が警告を書くため)。 */
function instantiate(factory: CodecFactory, wasm: WebAssembly.Module): Promise<CodecModule> {
  return factory({
    noInitialRun: true,
    print: () => undefined,
    printErr: () => undefined,
    instantiateWasm: (imports: WebAssembly.Imports, done: (instance: WebAssembly.Instance) => void) => {
      const instance = new WebAssembly.Instance(wasm, imports);
      done(instance);
      return instance.exports;
    },
  });
}

/** RGBA → RGB。 */
function toRgb(data: ArrayLike<number>, width: number, height: number): Uint8Array {
  const n = width * height;
  const rgb = new Uint8Array(n * 3);
  for (let i = 0; i < n; i++) {
    rgb[i * 3] = data[i * 4] as number;
    rgb[i * 3 + 1] = data[i * 4 + 1] as number;
    rgb[i * 3 + 2] = data[i * 4 + 2] as number;
  }
  return rgb;
}

/** wasm から復号器を作る。 */
export async function createTileDecoder(wasm: DecoderWasm): Promise<TileDecoder> {
  const factories: Record<TileFormat, CodecFactory> = { jpeg: mozjpegFactory as unknown as CodecFactory, webp: webpFactory as unknown as CodecFactory };
  const modules: Record<TileFormat, Promise<CodecModule> | null> = { jpeg: null, webp: null };
  const get = (format: TileFormat): Promise<CodecModule> => (modules[format] ??= instantiate(factories[format], wasm[format]));
  // 先に両方を作り、wasm の不正をここで投げる。
  await Promise.all([get('jpeg'), get('webp')]);
  return {
    async decode(bytes) {
      const format = tileFormat(bytes);
      if (format === null || readTileSize(bytes) === null) return null;
      const module = await get(format);
      try {
        const image = format === 'jpeg' ? module.decode(bytes, false) : module.decode(bytes);
        if (image === null || image.width <= 0 || image.height <= 0) return null;
        return { width: image.width, height: image.height, rgb: toRgb(image.data, image.width, image.height) };
      } catch {
        // 復号器が exit した(libjpeg の致命的な誤り)。実体の状態を信じず、次の復号で作り直す。
        modules[format] = null;
        return null;
      }
    },
  };
}

/** フォルダの DECODER_WASM_FILES を読んで復号器を作る。 */
export async function loadTileDecoder(dir: string): Promise<TileDecoder> {
  const [jpeg, webp] = await Promise.all([readFile(join(dir, DECODER_WASM_FILES.jpeg)), readFile(join(dir, DECODER_WASM_FILES.webp))]);
  return createTileDecoder({ jpeg: new WebAssembly.Module(jpeg), webp: new WebAssembly.Module(webp) });
}

// ---- JPEG の符号化(§16.5.4) ----

/** 切り出しと周りの見えの JPEG の品質。 */
export const JPEG_QUALITY = 85;

/** 束の隣に写す符号化の wasm のファイル名と、node_modules の中の元(リポジトリの site-vantage/ からのパス)。 */
export const ENCODER_WASM_FILE = 'mozjpeg_enc.wasm';
export const ENCODER_WASM_SOURCE = 'node_modules/@jsquash/jpeg/codec/enc/mozjpeg_enc.wasm';

/** RGB(width × height × 3)を JPEG にする。符号化できなければ拒む(呼び手が workFile にする)。options を省けば JPEG_OPTIONS(メッシュ化の見比べの写真は jpeg-encode.ts の PHOTO_JPEG_OPTIONS。詳細設計 §17.1.2)。 */
export interface JpegEncoder {
  encode(rgb: Uint8Array, width: number, height: number, options?: Readonly<Record<string, unknown>>): Promise<Uint8Array>;
}

interface EncoderModule {
  encode(data: Uint8Array | Uint8ClampedArray, width: number, height: number, options: Record<string, unknown>): Uint8Array;
}

/** 品質 85・4:2:0(chroma_subsample 2、自動の間引きを切る)・baseline の YCbCr。 */
export const JPEG_OPTIONS: Readonly<Record<string, unknown>> = {
  quality: JPEG_QUALITY,
  baseline: true,
  arithmetic: false,
  progressive: false,
  optimize_coding: true,
  smoothing: 0,
  color_space: 3,
  quant_table: 3,
  trellis_multipass: false,
  trellis_opt_zero: false,
  trellis_opt_table: false,
  trellis_loops: 1,
  auto_subsample: false,
  chroma_subsample: 2,
  separate_chroma_quality: false,
  chroma_quality: JPEG_QUALITY,
};

/** RGB → RGBA(alpha 255)。符号化の口は RGBA を受ける。 */
function toRgba(rgb: Uint8Array, width: number, height: number): Uint8Array {
  const n = width * height;
  const rgba = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    rgba[i * 4] = rgb[i * 3] as number;
    rgba[i * 4 + 1] = rgb[i * 3 + 1] as number;
    rgba[i * 4 + 2] = rgb[i * 3 + 2] as number;
    rgba[i * 4 + 3] = 255;
  }
  return rgba;
}

/** wasm から符号化器を作る。大きさの不正・符号化の失敗は拒み、失敗の後は次の符号化で実体を作り直す。 */
export async function createJpegEncoder(wasm: WebAssembly.Module): Promise<JpegEncoder> {
  const factory = mozjpegEncFactory as unknown as CodecFactory;
  const make = (): Promise<EncoderModule> => instantiate(factory, wasm) as unknown as Promise<EncoderModule>;
  let module: Promise<EncoderModule> | null = make();
  // 先に作り、wasm の不正をここで投げる。
  await module;
  return {
    async encode(rgb, width, height, options = JPEG_OPTIONS) {
      if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0 || rgb.byteLength !== width * height * 3) throw new RangeError('符号化する画像の大きさが合わない');
      module ??= make();
      const m = await module;
      try {
        return new Uint8Array(m.encode(toRgba(rgb, width, height), width, height, { ...options }));
      } catch (error) {
        // 符号化器が exit した。実体の状態を信じず、次の符号化で作り直す。
        module = null;
        throw error;
      }
    },
  };
}

/** フォルダの ENCODER_WASM_FILE を読んで符号化器を作る(read は試験が読みを記録するための差し込み)。 */
export async function loadJpegEncoder(dir: string, read: (path: string) => Promise<Uint8Array> = readFile): Promise<JpegEncoder> {
  return createJpegEncoder(new WebAssembly.Module((await read(join(dir, ENCODER_WASM_FILE))) as Uint8Array<ArrayBuffer>));
}
