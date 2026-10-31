// 書き出しのダイアログの値(詳細設計 §4.26・§5.25・機能設計 §2.26)。初期値・強さの既定の切り替え・設定の書き込み・既定の出力先・
// 進捗のエントリ名から表示名と番号を引く。既定値は core の EXPORT_DEFAULTS を幾何の入口から読む(2 か所目を持たない)。
// 書き込みの規則は blur-settings.ts の writeBlurSettings を共有する(道具の行・属性の欄と同じ。詳細設計 §2.19)。
import { EXPORT_DEFAULTS, resolveExportSettings, type PanoramaMethod, type ProjectExport } from '@bundle-editor/core/geometry';
import type { BundleSummary } from '../../shared/summary.ts';
import { strengthAfterSwitch, writeBlurSettings, type FillColorValue } from './blur-settings.ts';

/** ダイアログの 5 つの設定(2D マスクのパノラマへの処理の 3 つと、新しいボリュームの点群への処理の既定の 2 つ。機能設計 §2.26)。 */
export interface ExportForm {
  readonly method: PanoramaMethod;
  /** 強さ(べた塗りでは使わないが、前の値を持つ)。 */
  readonly strengthDeg: number;
  /** 2D マスクのべた塗りの色(小文字の `#rrggbb` か `average`)。null は省いた状態(塗るのは既定の灰色)。 */
  readonly fillColor: FillColorValue | null;
  /** 新しいボリュームの点群のぼかしの強さ(cm)の既定。 */
  readonly strengthCm: number;
  /** 新しいボリュームの点群のべた塗りの色の既定。null は省いた状態。 */
  readonly cloudFillColor: FillColorValue | null;
}

/** 初期値: プロジェクトの書き出し設定(省いた項目は既定値)。べた塗りの強さは既定の方式の既定値。色は省いた状態を区別して持つ。 */
export function initialExportForm(value: ProjectExport): ExportForm {
  const resolved = resolveExportSettings(value);
  return {
    method: resolved.panorama.method,
    strengthDeg: resolved.panorama.strengthDeg ?? value.panorama?.strengthDeg ?? EXPORT_DEFAULTS.panorama.strengthDeg[EXPORT_DEFAULTS.panorama.method],
    fillColor: value.panorama?.fillColor?.toLowerCase() ?? null,
    strengthCm: resolved.pointCloud.strengthCm,
    cloudFillColor: value.pointCloud?.fillColor?.toLowerCase() ?? null,
  };
}

/** フォームの 2D マスクのべた塗りの色の解決した値(省いた状態は既定の灰色)。 */
export function formFillColor(form: ExportForm): FillColorValue {
  return form.fillColor ?? EXPORT_DEFAULTS.panorama.fillColor;
}

/** フォームの点群のべた塗りの色の解決した値(省いた状態は既定の灰色)。 */
export function formCloudFillColor(form: ExportForm): FillColorValue {
  return form.cloudFillColor ?? EXPORT_DEFAULTS.pointCloud.fillColor;
}

/** 隠れの余裕(プロジェクトの値か既定値。画面では変えない)。 */
export function occlusionOf(value: ProjectExport): { readonly marginPx: number; readonly toleranceM: number } {
  return resolveExportSettings(value).occlusion;
}

/** 方式を変える。強さが前の方式の既定値のままなら新しい方式の既定値に替える(blur-settings.ts と同じ規則)。 */
export function switchMethod(form: ExportForm, method: PanoramaMethod): ExportForm {
  return { ...form, method, strengthDeg: strengthAfterSwitch(form.method, method, form.strengthDeg) };
}

/** 強さを押せるか(塗りつぶしでは押せない)。 */
export function strengthEnabled(form: ExportForm): boolean {
  return form.method !== 'fill';
}

/**
 * 5 つの設定(方式・強さ・2D マスクのべた塗りの色・点群のぼかしの強さ・点群のべた塗りの色)を書き出し設定に書き込む
 * (blur-settings.ts の writeBlurSettings の規則。変わらない項目は書かない。ほかの項目(隠れの余裕・知らない項目)は同じ参照のまま渡す)。
 * べた塗りは強さを書かない(持っていた値は残す)。
 */
export function writeExportForm(value: ProjectExport, form: ExportForm): ProjectExport {
  return writeBlurSettings(value, {
    method: form.method,
    ...(form.method === 'fill' ? {} : { strengthDeg: form.strengthDeg }),
    fillColor: form.fillColor,
    strengthCm: form.strengthCm,
    cloudFillColor: form.cloudFillColor,
  });
}

/** 設定を変えたか(5 つの解決した値で比べる)。 */
export function formChanged(value: ProjectExport, form: ExportForm): boolean {
  const a = resolveExportSettings(value);
  const b = resolveExportSettings(writeExportForm(value, form));
  return JSON.stringify([a.panorama, a.pointCloud]) !== JSON.stringify([b.panorama, b.pointCloud]);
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
