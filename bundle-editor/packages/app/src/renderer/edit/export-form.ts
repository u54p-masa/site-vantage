// 書き出しのダイアログの値(詳細設計 §4.26・§5.25・機能設計 §2.26)。初期値・強さの既定の切り替え・設定の書き込み・既定の出力先・
// 進捗のエントリ名から表示名と番号を引く。既定値は core の EXPORT_DEFAULTS を幾何の入口から読む(2 か所目を持たない)。
import { EXPORT_DEFAULTS, resolveExportSettings, type CloudColorMode, type PanoramaMethod, type ProjectExport } from '@bundle-editor/core/geometry';
import type { BundleSummary } from '../../shared/summary.ts';

export interface ExportForm {
  readonly method: PanoramaMethod;
  /** 強さ(塗りつぶしでは使わないが、前の値を持つ)。 */
  readonly strengthDeg: number;
  readonly color: CloudColorMode;
}

/** 方式の既定の強さ(塗りつぶしは持たない)。 */
function defaultStrength(method: PanoramaMethod): number | null {
  return method === 'fill' ? null : EXPORT_DEFAULTS.panorama.strengthDeg[method];
}

/** 初期値: プロジェクトの書き出し設定(省いた項目は既定値)。塗りつぶしの強さは既定の方式の既定値。 */
export function initialExportForm(value: ProjectExport): ExportForm {
  const resolved = resolveExportSettings(value);
  return {
    method: resolved.panorama.method,
    strengthDeg: resolved.panorama.strengthDeg ?? value.panorama?.strengthDeg ?? EXPORT_DEFAULTS.panorama.strengthDeg[EXPORT_DEFAULTS.panorama.method],
    color: resolved.pointCloud.color,
  };
}

/** 隠れの余裕(プロジェクトの値か既定値。画面では変えない)。 */
export function occlusionOf(value: ProjectExport): { readonly marginPx: number; readonly toleranceM: number } {
  return resolveExportSettings(value).occlusion;
}

/** 方式を変える。強さが前の方式の既定値のままなら新しい方式の既定値に替える。 */
export function switchMethod(form: ExportForm, method: PanoramaMethod): ExportForm {
  const before = defaultStrength(form.method);
  const after = defaultStrength(method);
  const strengthDeg = before !== null && after !== null && form.strengthDeg === before ? after : form.strengthDeg;
  return { ...form, method, strengthDeg };
}

/** 強さを押せるか(塗りつぶしでは押せない)。 */
export function strengthEnabled(form: ExportForm): boolean {
  return form.method !== 'fill';
}

/**
 * 3 つの設定(方式・強さ・点群の色)を書き出し設定に書き込む。ほかの項目(隠れの余裕・知らない項目)は同じ参照のまま渡す。
 * 塗りつぶしは強さを書かない(持っていた値は残す)。
 */
export function writeExportForm(value: ProjectExport, form: ExportForm): ProjectExport {
  const panorama = form.method === 'fill' ? { ...value.panorama, method: form.method } : { ...value.panorama, method: form.method, strengthDeg: form.strengthDeg };
  return { ...value, panorama, pointCloud: { ...value.pointCloud, color: form.color } };
}

/** 設定を変えたか(書き込むと値が変わるか)。 */
export function formChanged(value: ProjectExport, form: ExportForm): boolean {
  const a = resolveExportSettings(value);
  const b = resolveExportSettings(writeExportForm(value, form));
  return JSON.stringify(a) !== JSON.stringify(b);
}

/** 書き出すボタンの文言のキー: 未保存の変更があるか設定を変えたら「保存して書き出す」。 */
export function submitLabelKey(dirty: boolean, changed: boolean): 'export.saveAndStart' | 'export.start' {
  return dirty || changed ? 'export.saveAndStart' : 'export.start';
}

/**
 * 既定の出力先: 元の名前の最後の拡張子を外して `_masked.bundle` を付ける(拡張子が無ければそのまま付ける)。
 * 拡張子の外し方は Node の path.parse の name と同じ(先頭の `.` だけの名前は拡張子と見ない)。
 */
export function defaultOutputPath(bundlePath: string): string {
  const cut = Math.max(bundlePath.lastIndexOf('/'), bundlePath.lastIndexOf('\\'));
  const dir = bundlePath.slice(0, cut + 1);
  const base = bundlePath.slice(cut + 1);
  const dot = base.lastIndexOf('.');
  const name = dot <= 0 ? base : base.slice(0, dot);
  return `${dir}${name}_masked.bundle`;
}

/** 進捗のエントリ名の表示: パノラマはデータセットの表示名と番号、点群はデータセットの表示名。 */
export type EntryLabel =
  | { readonly kind: 'pano'; readonly dataset: string; readonly panorama: string }
  | { readonly kind: 'cloud'; readonly dataset: string }
  | { readonly kind: 'other'; readonly entry: string };

export function entryLabel(entry: string, summary: Pick<BundleSummary, 'datasets'>): EntryLabel {
  const parts = entry.split('/');
  const folder = parts[0] ?? '';
  const ds = summary.datasets.find((d) => d.folder === folder);
  const dataset = ds?.displayName ?? folder;
  const pano = /^pano\/(.+)\.nvr$/.exec(parts.slice(1).join('/'));
  if (pano !== null) return { kind: 'pano', dataset, panorama: pano[1] as string };
  if (parts[1] === 'cloud') return { kind: 'cloud', dataset };
  return { kind: 'other', entry };
}
