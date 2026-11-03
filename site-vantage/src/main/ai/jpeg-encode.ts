// 見比べの写真の JPEG の設定(詳細設計 §17.1.2)。符号化器はプレートの切り出しと同じ image-decode.ts の JpegEncoder(@jsquash/jpeg の
// mozjpeg の符号化の wasm mozjpeg_enc.wasm。§16.5.4)を使い、ここには写真の品質 90(§17.9)の設定だけを置く。

/** 写真の JPEG の品質(§17.9)。 */
export const JPEG_QUALITY = 90;

/** @jsquash/jpeg の既定(meta.js の defaultOptions)の品質だけを替えたもの。JpegEncoder.encode の options に渡す。 */
export const PHOTO_JPEG_OPTIONS: Readonly<Record<string, unknown>> = {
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
