// 書き出し設定の既定値と解決(詳細設計 §1.9・§4.12)。幾何の入口(geometry.ts)からも出すので、Node の API・zod を値で辿らない。
// 型は project/schema.ts から型だけを借りる(schema.ts は zod を値で読むため、値では辿らない)。
import type { ProjectExport } from '../project/schema.ts';
import type { ExportSettings } from './types.ts';

/** 強さ(視角の度)の上限。 */
export const STRENGTH_DEG_MAX = 5;

/** 書き出し設定の既定値(機能設計 §3.8。仮の値で、実物レビューで決め直す)。strengthDeg は方式ごと(fill は持たない)。 */
export const EXPORT_DEFAULTS = {
  panorama: { method: 'gaussian', strengthDeg: { gaussian: 1.0, mosaic: 1.0 } },
  pointCloud: { color: 'average' },
  occlusion: { marginPx: 2, toleranceM: 0.1 },
} as const;

/** 書き出し設定を既定値で埋める。strengthDeg を省いたら方式ごとの既定、fill では値があっても null。 */
export function resolveExportSettings(value: ProjectExport): ExportSettings {
  const method = value.panorama?.method ?? EXPORT_DEFAULTS.panorama.method;
  const strengthDeg = method === 'fill' ? null : (value.panorama?.strengthDeg ?? EXPORT_DEFAULTS.panorama.strengthDeg[method]);
  return {
    panorama: { method, strengthDeg },
    pointCloud: { color: value.pointCloud?.color ?? EXPORT_DEFAULTS.pointCloud.color },
    occlusion: {
      marginPx: value.occlusion?.marginPx ?? EXPORT_DEFAULTS.occlusion.marginPx,
      toleranceM: value.occlusion?.toleranceM ?? EXPORT_DEFAULTS.occlusion.toleranceM,
    },
  };
}
