// 書き出し設定の既定値と解決(詳細設計 §1.9・§4.12)。幾何の入口(geometry.ts)からも出すので、Node の API・zod を値で辿らない。
// 型は project/schema.ts から型だけを借りる(schema.ts は zod を値で読むため、値では辿らない)。
import type { ProjectExport } from '../project/schema.ts';
import type { ExportSettings, Rgb8 } from './types.ts';

/** 強さ(視角の度)の上限。 */
export const STRENGTH_DEG_MAX = 5;

/** 点群のぼかしの強さ(ボクセルの一辺の cm)の範囲(整数。機能設計 §3.8)。 */
export const STRENGTH_CM_MIN = 1;
export const STRENGTH_CM_MAX = 30;

/** 塗りつぶしの色の書き方(`#` と 16 進 6 桁。大文字・小文字を問わない)。 */
export const FILL_COLOR_HEX = /^#[0-9a-fA-F]{6}$/;

/** 書き出し設定の既定値(機能設計 §3.8。仮の値で、実物レビューで決め直す)。strengthDeg は方式ごと(fill は持たない)。 */
export const EXPORT_DEFAULTS = {
  panorama: { method: 'gaussian', strengthDeg: { gaussian: 1.0, mosaic: 1.0 }, fillColor: '#808080' },
  pointCloud: { strengthCm: 5 },
  occlusion: { marginPx: 2, toleranceM: 0.1 },
} as const;

/** 書き出し設定を既定値で埋める。strengthDeg を省いたら方式ごとの既定、fill では値があっても null。fillColor は小文字にそろえる。 */
export function resolveExportSettings(value: ProjectExport): ExportSettings {
  const method = value.panorama?.method ?? EXPORT_DEFAULTS.panorama.method;
  const strengthDeg = method === 'fill' ? null : (value.panorama?.strengthDeg ?? EXPORT_DEFAULTS.panorama.strengthDeg[method]);
  return {
    panorama: { method, strengthDeg, fillColor: (value.panorama?.fillColor ?? EXPORT_DEFAULTS.panorama.fillColor).toLowerCase() },
    pointCloud: { strengthCm: value.pointCloud?.strengthCm ?? EXPORT_DEFAULTS.pointCloud.strengthCm },
    occlusion: {
      marginPx: value.occlusion?.marginPx ?? EXPORT_DEFAULTS.occlusion.marginPx,
      toleranceM: value.occlusion?.toleranceM ?? EXPORT_DEFAULTS.occlusion.toleranceM,
    },
  };
}

/** 塗りつぶしの色を 8 ビットの色にする。`average` は色の値を持たないので null(求めるのは塗る側)。書き方が違えば RangeError。 */
export function fillColorRgb(fillColor: string): Rgb8 | null {
  if (fillColor === 'average') return null;
  if (!FILL_COLOR_HEX.test(fillColor)) throw new RangeError(`fillColor の書き方が違う: ${fillColor}`);
  const n = Number.parseInt(fillColor.slice(1), 16);
  return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
}
