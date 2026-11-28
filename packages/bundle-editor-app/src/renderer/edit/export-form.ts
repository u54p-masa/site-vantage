// 書き出しのダイアログの値(詳細設計 §4.26・§5.25・機能設計 §2.26)。隠れの余裕の表示・書き出すボタンの文言・既定の出力先・
// 進捗のエントリ名から表示名と番号を引く。処理の値はダイアログで扱わない(ボリューム・2D マスクごとの設定を使う)。
import { resolveExportSettings, type ProjectExport } from '@bundle-editor/core/geometry';
import type { BundleKind, BundleSummary } from '../../shared/summary.ts';

/** 隠れの余裕(プロジェクトの値か既定値。画面では変えない)。 */
export function occlusionOf(value: ProjectExport): { readonly marginPx: number; readonly toleranceM: number } {
  return resolveExportSettings(value).occlusion;
}

/** 書き出すボタンの文言のキー: 未保存の変更があれば「保存して書き出す」。 */
export function submitLabelKey(dirty: boolean): 'export.saveAndStart' | 'export.start' {
  return dirty ? 'export.saveAndStart' : 'export.start';
}

/**
 * 既定の出力先: 元の名前の最後の拡張子を外して `_masked.<入力の種類の拡張子>` を付ける(拡張子が無ければそのまま付ける。§4.75.4)。
 * 拡張子の外し方は Node の path.parse の name と同じ(先頭の `.` だけの名前は拡張子と見ない)。
 */
export function defaultOutputPath(bundlePath: string, kind: BundleKind = 'bundle'): string {
  const cut = Math.max(bundlePath.lastIndexOf('/'), bundlePath.lastIndexOf('\\'));
  const dir = bundlePath.slice(0, cut + 1);
  const base = bundlePath.slice(cut + 1);
  const dot = base.lastIndexOf('.');
  const name = dot <= 0 ? base : base.slice(0, dot);
  return `${dir}${name}_masked.${kind === 'nvd' ? 'nvd' : 'bundle'}`;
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
