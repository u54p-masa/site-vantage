// 見比べの写真の JPEG の符号化(詳細設計 §17.1.2)。復号と同じ @jsquash/jpeg(mozjpeg)の符号化の wasm mozjpeg_enc.wasm を使う。
// wasm は image-decode.ts の復号器と同じ置き場(束の隣の wasm/、試験は node_modules)から読む。品質は 90(§17.9)。
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import mozjpegEncFactory from '@jsquash/jpeg/codec/enc/mozjpeg_enc.js';

/** 写真の JPEG の品質(§17.9)。 */
export const JPEG_QUALITY = 90;
/** 束の隣に写す符号化の wasm のファイル名(scripts/build.ts が node_modules から dist/main/wasm/ へ写す)。 */
export const ENCODER_WASM_FILE = 'mozjpeg_enc.wasm';
/** node_modules の中の元の wasm(リポジトリの site-vantage/ からのパス)。 */
export const ENCODER_WASM_SOURCE = 'node_modules/@jsquash/jpeg/codec/enc/mozjpeg_enc.wasm';

export interface JpegEncoder {
  /** RGB(width × height × 3、行優先)→ JPEG。 */
  encode(rgb: Uint8Array, width: number, height: number): Uint8Array;
}

interface EncModule {
  encode(data: Uint8Array, width: number, height: number, options: Record<string, unknown>): Uint8Array;
}
type EncFactory = (options: Record<string, unknown>) => Promise<EncModule>;

/** @jsquash/jpeg の既定(meta.js の defaultOptions)の品質だけを替えたもの。 */
const OPTIONS: Readonly<Record<string, unknown>> = {
  quality: JPEG_QUALITY,
  baseline: false,
  arithmetic: false,
  progressive: true,
  optimize_coding: true,
  smoothing: 0,
  color_space: 3,
  quant_table: 3,
  trellis_multipass: false,
  trellis_opt_zero: false,
  trellis_opt_table: false,
  trellis_loops: 1,
  auto_subsample: true,
  chroma_subsample: 2,
  separate_chroma_quality: false,
  chroma_quality: JPEG_QUALITY,
};

/** wasm から符号化器を作る。標準出力・標準エラーへの書き出しは捨てる。 */
export async function createJpegEncoder(wasm: WebAssembly.Module): Promise<JpegEncoder> {
  const module = await (mozjpegEncFactory as unknown as EncFactory)({
    noInitialRun: true,
    print: () => undefined,
    printErr: () => undefined,
    instantiateWasm: (imports: WebAssembly.Imports, done: (instance: WebAssembly.Instance) => void) => {
      const instance = new WebAssembly.Instance(wasm, imports);
      done(instance);
      return instance.exports;
    },
  });
  return {
    encode(rgb, width, height) {
      const n = width * height;
      const rgba = new Uint8Array(n * 4);
      for (let i = 0; i < n; i++) {
        rgba[i * 4] = rgb[i * 3] as number;
        rgba[i * 4 + 1] = rgb[i * 3 + 1] as number;
        rgba[i * 4 + 2] = rgb[i * 3 + 2] as number;
        rgba[i * 4 + 3] = 255;
      }
      // 戻りは wasm のメモリの見方なので写して返す。
      return new Uint8Array(module.encode(rgba, width, height, { ...OPTIONS }));
    },
  };
}

/** フォルダの ENCODER_WASM_FILE を読んで符号化器を作る(read は試験が読みを記録するための差し込み)。 */
export async function loadJpegEncoder(dir: string, read: (path: string) => Promise<Uint8Array> = readFile): Promise<JpegEncoder> {
  const bytes = await read(join(dir, ENCODER_WASM_FILE));
  return createJpegEncoder(new WebAssembly.Module(bytes as Uint8Array<ArrayBuffer>));
}
