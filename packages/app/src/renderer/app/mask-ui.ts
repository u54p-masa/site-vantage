// 右パネル「マスク」の区画と属性の欄の純関数と表(詳細設計 §73.5・§73.6・§73.9)。Angular に依存しない。
// 並べ替え・絞り込み・チェック・埋め込みの高さは、スペースクリアの区画の関数(hide-volume-ui.ts)を使い回す。
import { STRENGTH_CM_MAX, STRENGTH_CM_MIN, STRENGTH_DEG_MAX, defaultStrengthDeg, resolveVolumePointCloud, type CloudProcess, type VolumePanoramaMethod } from '../../shared/be-core.ts';
import type { MaskOverwrite, MaskRow } from '../services/mask.service.ts';
import type { HideFillMode } from '../../shared/bridge-api.ts';
import type { MaskExportPhase } from '../../shared/mask-api.ts';
import { hideOutlineSession, type HideVolumeLayerState } from '../view/hide-volume.ts';
import type { HideSession } from '../view/hide-volume-session.ts';

/** パノラマの処理の方式の並び(属性の欄のボタンの順。§73.5.4)。 */
export const MASK_PANORAMA_METHODS: readonly VolumePanoramaMethod[] = ['gaussian', 'mosaic', 'fill', 'none'];
/** 点群の処理の方式の並び(§73.5.4)。 */
export const MASK_CLOUD_METHODS: readonly CloudProcess[] = ['cut', 'blur', 'mosaic', 'fill'];

/** 行の処理の要約の鍵の組(パノラマ, 点群)。例: ['mask.method.gaussian', 'mask.cloud.cut'] */
export function maskRowSummary(row: Pick<MaskRow, 'panorama' | 'pointCloud'>): readonly [string, string] {
  return [`mask.method.${row.panorama}`, `mask.cloud.${row.pointCloud}`];
}

/** パノラマの強さの下限と刻み(度。bundle-editor の blur-settings.ts の STRENGTH_DEG_MIN・STRENGTH_DEG_STEP)。上限は core の STRENGTH_DEG_MAX。 */
export const MASK_STRENGTH_DEG_MIN = 0.1;
export const MASK_STRENGTH_DEG_STEP = 0.1;
export { STRENGTH_CM_MAX, STRENGTH_CM_MIN, STRENGTH_DEG_MAX };

/** パノラマの強さの欄の値(0.1〜5.0、0.1 刻み)。範囲の外は寄せる。数でなければ gaussian の既定(1.0)。 */
export function clampStrengthDeg(value: number): number {
  if (!Number.isFinite(value)) return defaultStrengthDeg('gaussian');
  return Math.round(Math.min(Math.max(value, MASK_STRENGTH_DEG_MIN), STRENGTH_DEG_MAX) * 10) / 10;
}

/** 点群の強さの欄の値(1〜30 の整数)。数でなければ core の既定(5)。 */
export function clampStrengthCm(value: number): number {
  if (!Number.isFinite(value)) return resolveVolumePointCloud({ method: 'blur' }).strengthCm;
  return Math.round(Math.min(Math.max(value, STRENGTH_CM_MIN), STRENGTH_CM_MAX));
}

/** 平均の色の値(core の fillColor の 'average')。 */
export const MASK_FILL_AVERAGE = 'average';
/**
 * ㊙ の模様の値(core の FILL_SECRET と同じ値。幾何の入口 be-core.ts は FILL_SECRET を出さないので、bundle-editor の
 * blur-settings.ts の FILL_SECRET_VALUE と同じく写す)。パノラマだけに使える。
 */
export const MASK_FILL_SECRET = 'secret';

/** 色の見本(11 色)。bundle-editor の pano-blur-settings.ts の並び(FILL_SWATCHES の 10 色と、後ろに ㊙ の模様)を写す。 */
export const MASK_SWATCHES: readonly string[] = ['#808080', MASK_FILL_AVERAGE, '#000000', '#ffffff', '#404040', '#c0c0c0', '#e8e4dc', '#b8a88a', '#6b5b4b', '#1f2a44', MASK_FILL_SECRET];

/** 見本の名前の辞書キー(`mask.fill.swatch.<名前>`。bundle-editor の edit.fillSwatch の名前)。 */
export const MASK_SWATCH_NAMES: Readonly<Record<string, string>> = {
  '#808080': 'gray',
  average: 'average',
  '#000000': 'black',
  '#ffffff': 'white',
  '#404040': 'darkGray',
  '#c0c0c0': 'lightGray',
  '#e8e4dc': 'offWhite',
  '#b8a88a': 'beige',
  '#6b5b4b': 'brown',
  '#1f2a44': 'navy',
  secret: 'secret',
};

/** 処理の欄に出す見本(点群は ㊙ の模様を除く)。 */
export function maskSwatches(target: 'panorama' | 'pointCloud'): readonly string[] {
  return target === 'panorama' ? MASK_SWATCHES : MASK_SWATCHES.filter((c) => c !== MASK_FILL_SECRET);
}

/** 「任意の色」の欄の初期値(平均の色と模様は色の値を持たないので既定の灰)。 */
export function maskColorInputValue(fillColor: string): string {
  return /^#[0-9a-f]{6}$/i.test(fillColor) ? fillColor.toLowerCase() : '#808080';
}

/** 強さの欄を出す方式か(ぼかす・モザイク)。 */
export const maskHasStrength = (method: VolumePanoramaMethod | CloudProcess): boolean => method === 'gaussian' || method === 'blur' || method === 'mosaic';

/**
 * マスクの輪郭の層へ渡す状態(§73.6.1)。volumes は形の読める行だけ(一覧の順)、session は客が mask のときだけ置いた後のセッションの形。
 * outlined・hoverId は MaskService の値、fill はスペースクリアと同じ設定。
 */
export function maskOutlineState(rows: readonly MaskRow[], outlined: ReadonlySet<string>, hoverId: string | null, session: HideSession | null, guestKey: string | null, fill: HideFillMode): HideVolumeLayerState {
  const volumes = rows.flatMap((r) => (r.shape === null ? [] : [{ id: r.id, origin: r.shape.origin, orientationDeg: r.shape.orientationDeg, vertices: r.shape.vertices, bottom: r.shape.bottom, top: r.shape.top }]));
  return { volumes, outlined, hoverId, session: guestKey === 'mask' ? hideOutlineSession(session, false) : null, fill };
}

/** 3D 表示の右クリックのメニューに「マスクを追加」を出すか(§73.6.2)。スペースクリアの項目と同じ当たりがあり、追加を始められるとき。 */
export function maskMenuShown(clear: unknown, canEdit: boolean): boolean {
  return clear !== null && clear !== undefined && canEdit;
}

/**
 * 文言を用意した CLI の誤りの符号(§73.9.3)。core の ERROR_CODES のうち書き出しで出るもの(出力先・プロジェクト・読めないエントリ・
 * 区画の形と点群のボクセルの上限・想定外。空きの不足・書き込みの権限が無いことは core の符号が無く INTERNAL で届く)と、アプリの符号(子が止まった・
 * 書き出し中・道具が無い)。
 */
export const MASK_EXPORT_ERROR_CODES: readonly string[] = [
  'OUTPUT_SAME_AS_INPUT',
  'OUTPUT_SAME_AS_PROJECT',
  'OUTPUT_DIR_NOT_FOUND',
  'OUTPUT_EXISTS',
  'PROJECT_SOURCE_MISMATCH',
  'PROJECT_BUNDLE_NOT_FOUND',
  'PROJECT_NOT_FOUND',
  'PROJECT_VERSION',
  'PROJECT_INVALID',
  'ZIP_CORRUPT',
  'NVR_FORMAT',
  'NVR_HASH',
  'TILE_FORMAT',
  'POTREE_FORMAT',
  'POTREE_NODE',
  'VOLUME_SELF_INTERSECT',
  'VOXEL_LIMIT',
  'INTERNAL',
  'EXPORT_PROCESS_EXITED',
  'busy',
  'unavailable',
];

/** 文言を用意した CLI の注意の符号(§73.9.3)。core の WARNING_CODES のうち書き出しで出るもの。 */
export const MASK_EXPORT_WARNING_CODES: readonly string[] = [
  'PROJECT_SOURCE_NAME_DIFFERS',
  'PROJECT_SOURCE_SIZE_DIFFERS',
  'PROJECT_LEGACY_MIGRATED',
  'DUPLICATE_ENTRY_NAME',
  'PANO_NVR_MISSING',
  'PANO_INFO_MISSING',
  'NVR_NOT_LISTED',
  'VISIBILITY_MISSING',
  'MASK2D_NVR_MISSING',
  'MASK2D_NOT_VISIBLE',
  'VOLUME_NOT_VISIBLE',
  'VOLUME_NO_POINTS',
  'VOLUME_NO_POINTS_GRAY',
];

/** CLI の誤りの符号 → 文言の鍵(知らない符号は 'mask.export.error.other'。その文は符号を {code} で差し込む)。 */
export function maskExportErrorKey(code: string): string {
  return MASK_EXPORT_ERROR_CODES.includes(code) ? `mask.export.error.${code}` : 'mask.export.error.other';
}

/** CLI の注意の符号 → 文言の鍵(知らない符号は 'mask.export.warning.other'。その文は符号を {code} で差し込む)。 */
export function maskExportWarningKey(code: string): string {
  return MASK_EXPORT_WARNING_CODES.includes(code) ? `mask.export.warning.${code}` : 'mask.export.warning.other';
}

/** 掛かった時間の表示(例: 192000 → { minutes: 3, seconds: 12 })。秒は切り捨て。 */
export function elapsedParts(ms: number): { readonly minutes: number; readonly seconds: number } {
  const total = Number.isFinite(ms) && ms > 0 ? Math.floor(ms / 1000) : 0;
  return { minutes: Math.floor(total / 60), seconds: total % 60 };
}

/** 上書きの確認の本文の鍵(上書きするもの。§73.9.2)。レポートだけは前からの鍵。 */
export const MASK_OVERWRITE_BODY_KEYS: Readonly<Record<MaskOverwrite, string>> = {
  report: 'mask.export.overwrite.body',
  bundle: 'mask.export.overwrite.bodyBundle',
  both: 'mask.export.overwrite.bodyBoth',
};

/** 書き出しの段の文言の鍵(§73.9.3)。 */
export const MASK_EXPORT_PHASE_KEYS: Readonly<Record<MaskExportPhase, string>> = {
  open: 'mask.export.phase.open',
  aggregate: 'mask.export.phase.aggregate',
  transform: 'mask.export.phase.transform',
  write: 'mask.export.phase.write',
  verify: 'mask.export.phase.verify',
};
