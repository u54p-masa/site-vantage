// 書き出し設定とボリュームの処理の既定値と解決、重なりの規則の順位(詳細設計 §1.9・§4.12)。
// 幾何の入口(geometry.ts)からも出すので、Node の API・zod を値で辿らない。
// 型は project/schema.ts から型だけを借りる(schema.ts は zod を値で読むため、値では辿らない)。
import type { CloudProcess, PanoramaMethod, ProjectExport, VolumePanorama, VolumePanoramaMethod, VolumePointCloud } from '../project/schema.ts';
import type { CloudProcessValues, ExportSettings, PanoramaProcess, Rgb8 } from './types.ts';

/** 強さ(視角の度)の上限。 */
export const STRENGTH_DEG_MAX = 5;

/** 点群のぼかしの強さ(ボクセルの一辺の cm)の範囲(整数。機能設計 §3.8)。 */
export const STRENGTH_CM_MIN = 1;
export const STRENGTH_CM_MAX = 30;

/** べた塗りの色の書き方(`#` と 16 進 6 桁。大文字・小文字を問わない)。 */
export const FILL_COLOR_HEX = /^#[0-9a-fA-F]{6}$/;
/** パノラマのべた塗りの模様(白地に赤の㊙の格子)を表す fillColor の値。点群には使えない。 */
export const FILL_SECRET = 'secret';

/** 書き出し設定の既定値(機能設計 §3.8。仮の値で、実物レビューで決め直す)。strengthDeg は方式ごと(fill は持たない)。 */
export const EXPORT_DEFAULTS = {
  panorama: { method: 'gaussian', strengthDeg: { gaussian: 1.0, mosaic: 1.0 }, fillColor: '#808080' },
  pointCloud: { strengthCm: 5, fillColor: '#808080' },
  occlusion: { marginPx: 2, toleranceM: 0.1 },
} as const;

/**
 * 方式ごとの強さ(視角の度)の既定。gaussian・mosaic は EXPORT_DEFAULTS の値、強さを使わない fill・none は gaussian の値
 * (ボリュームは使わない強さも持ち続けるので、省いたときに埋める値が要る。機能設計 §3.7)。
 */
export function defaultStrengthDeg(method: VolumePanoramaMethod): number {
  return method === 'mosaic' ? EXPORT_DEFAULTS.panorama.strengthDeg.mosaic : EXPORT_DEFAULTS.panorama.strengthDeg.gaussian;
}

/** 書き出し設定を既定値で埋める。strengthDeg を省いたら方式ごとの既定、fill では値があっても null。色は小文字にそろえる。 */
export function resolveExportSettings(value: ProjectExport): ExportSettings {
  const method = value.panorama?.method ?? EXPORT_DEFAULTS.panorama.method;
  const strengthDeg = method === 'fill' ? null : (value.panorama?.strengthDeg ?? EXPORT_DEFAULTS.panorama.strengthDeg[method]);
  return {
    panorama: { method, strengthDeg, fillColor: (value.panorama?.fillColor ?? EXPORT_DEFAULTS.panorama.fillColor).toLowerCase() },
    pointCloud: {
      strengthCm: value.pointCloud?.strengthCm ?? EXPORT_DEFAULTS.pointCloud.strengthCm,
      fillColor: (value.pointCloud?.fillColor ?? EXPORT_DEFAULTS.pointCloud.fillColor).toLowerCase(),
    },
    occlusion: {
      marginPx: value.occlusion?.marginPx ?? EXPORT_DEFAULTS.occlusion.marginPx,
      toleranceM: value.occlusion?.toleranceM ?? EXPORT_DEFAULTS.occlusion.toleranceM,
    },
  };
}

/** ボリューム・2D マスクのパノラマへの処理を既定値で埋める(機能設計 §3.7)。strengthDeg を省いたら方式ごとの既定、fillColor は #808080。色は小文字。 */
export function resolveVolumePanorama(value: Pick<VolumePanorama, 'method' | 'strengthDeg' | 'fillColor'>): PanoramaProcess {
  return {
    method: value.method,
    strengthDeg: value.strengthDeg ?? defaultStrengthDeg(value.method),
    fillColor: (value.fillColor ?? EXPORT_DEFAULTS.panorama.fillColor).toLowerCase(),
  };
}

/** ボリュームの点群への処理を既定値で埋める(機能設計 §3.7)。strengthCm は 5、fillColor は #808080。色は小文字。 */
export function resolveVolumePointCloud(value: Pick<VolumePointCloud, 'method' | 'strengthCm' | 'fillColor'>): CloudProcessValues {
  return {
    method: value.method,
    strengthCm: value.strengthCm ?? EXPORT_DEFAULTS.pointCloud.strengthCm,
    fillColor: (value.fillColor ?? EXPORT_DEFAULTS.pointCloud.fillColor).toLowerCase(),
  };
}

/** 新しく置くマスク(3D ボリューム・2D マスク)のパノラマへの処理の既定(詳細設計 §2.21)。固定の値で、プロジェクトの export を見ない。 */
export function newMaskPanorama(): PanoramaProcess & { readonly method: PanoramaMethod } {
  const { method, fillColor } = EXPORT_DEFAULTS.panorama;
  return { method, strengthDeg: defaultStrengthDeg(method), fillColor };
}

/** 新しく置くボリュームの処理の既定(詳細設計 §2.21): パノラマは newMaskPanorama、点群は切り取りで強さ 5 cm・色は #808080(固定)。 */
export function newVolumeProcesses(): { readonly panorama: PanoramaProcess; readonly pointCloud: CloudProcessValues } {
  return {
    panorama: newMaskPanorama(),
    pointCloud: { method: 'cut', strengthCm: EXPORT_DEFAULTS.pointCloud.strengthCm, fillColor: EXPORT_DEFAULTS.pointCloud.fillColor },
  };
}

/** パノラマの方式の強さの順位(大きいほど強い。none は当てないので 0)。 */
const PANORAMA_METHOD_RANK: Readonly<Record<VolumePanoramaMethod, number>> = { none: 0, gaussian: 1, mosaic: 2, fill: 3 };
/** 点群の方式の強さの順位(大きいほど強い)。 */
const CLOUD_METHOD_RANK: Readonly<Record<CloudProcess, number>> = { blur: 1, mosaic: 2, fill: 3, cut: 4 };

/**
 * 重なりの規則(機能設計 §3.12)の比較。a が b より強ければ正、弱ければ負、方式と強さで決まらなければ 0(一覧の後ろを選ぶのは呼び手)。
 * 方式は fill > mosaic > gaussian、同じ方式なら強さの大きい方。fill は強さを見ない。
 */
export function comparePanoramaProcess(a: Pick<PanoramaProcess, 'method' | 'strengthDeg'>, b: Pick<PanoramaProcess, 'method' | 'strengthDeg'>): number {
  const byMethod = PANORAMA_METHOD_RANK[a.method] - PANORAMA_METHOD_RANK[b.method];
  if (byMethod !== 0 || a.method === 'fill') return byMethod;
  return a.strengthDeg - b.strengthDeg;
}

/**
 * 重なりの規則(機能設計 §3.13)の比較。方式は cut > fill > mosaic > blur、同じ方式なら strengthCm の大きい方。cut・fill は強さを見ない。
 */
export function compareCloudProcess(a: Pick<CloudProcessValues, 'method' | 'strengthCm'>, b: Pick<CloudProcessValues, 'method' | 'strengthCm'>): number {
  const byMethod = CLOUD_METHOD_RANK[a.method] - CLOUD_METHOD_RANK[b.method];
  if (byMethod !== 0 || a.method === 'fill' || a.method === 'cut') return byMethod;
  return a.strengthCm - b.strengthCm;
}

/**
 * 一覧の並びの処理に重なりの規則の順位(1 始まり。大きいほど優先)を振る。比較で決まらない組は並びの後ろを上にする。
 * 返す配列は入力と同じ並び。
 */
export function overlapRanks<T>(items: readonly T[], compare: (a: T, b: T) => number): number[] {
  const order = items.map((_, i) => i).sort((i, j) => compare(items[i] as T, items[j] as T) || i - j);
  const ranks = new Array<number>(items.length);
  order.forEach((index, r) => {
    ranks[index] = r + 1;
  });
  return ranks;
}

/** べた塗りの色を 8 ビットの色にする。`average` は色の値を持たないので null(求めるのは塗る側)。書き方が違えば RangeError。 */
export function fillColorRgb(fillColor: string): Rgb8 | null {
  if (fillColor === 'average') return null;
  // 模様の地の色(レポートの塗った色はこの色になる)。
  if (fillColor === FILL_SECRET) return [255, 255, 255];
  if (!FILL_COLOR_HEX.test(fillColor)) throw new RangeError(`fillColor の書き方が違う: ${fillColor}`);
  const n = Number.parseInt(fillColor.slice(1), 16);
  return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
}
