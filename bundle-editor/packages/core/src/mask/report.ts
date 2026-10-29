// 書き出しのレポート(詳細設計 §4.18・§3.6)。組み立ては worker の結果と計画から主スレッドで行う。
// 書き方はプロジェクトファイルと同じ(UTF-8・2 字下げ・LF・末尾に改行 1 つ)。CLI の --json はこの文字列と同じものを出す。
import type { ExportReport } from './types.ts';

const BUNDLE_SUFFIX = /\.bundle$/i;

/** レポートの書き先: 出力名が .bundle(大文字小文字を問わない)で終わればその部分を .report.json に替え、そうでなければ .report.json を足す。 */
export function reportPathFor(output: string): string {
  return BUNDLE_SUFFIX.test(output) ? output.replace(BUNDLE_SUFFIX, '.report.json') : `${output}.report.json`;
}

/** レポートの文字列(2 字下げ・LF・末尾に改行 1 つ)。 */
export function serializeReport(report: ExportReport): string {
  return `${JSON.stringify(report, null, 2)}\n`;
}

/**
 * レポートを組む(§3.6 の並びと帰属)。入力の形(計画・worker の結果の集め方)は書き出しの流れの担当が決める。
 * キーの並びは version・source・project・output・settings・startedAt・elapsedMs・panoramas・pointClouds・volumes・warnings。
 */
export function buildReport(input: never): ExportReport {
  void input;
  throw new Error('TODO(C): buildReport は未実装(詳細設計 §4.18・§3.6)');
}
