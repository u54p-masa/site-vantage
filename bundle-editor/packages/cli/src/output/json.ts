// 標準出力・標準エラーの受け手と --json の書き方(詳細設計 §3.5・§3.6)。--json のときは標準出力に JSON 1 つだけを書く。
// 結果の形は core の InspectResult・RoundtripResult と、export の書き出しのレポート ExportReport(詳細設計 §3.6)。
import type { BundleWarning, ExportReport, InspectResult, RoundtripResult } from '@bundle-editor/core';
import { t } from '../i18n/t.ts';

/** 書いた文字列を受ける口(process.stdout・process.stderr か、試験の溜める受け手)。 */
export interface OutputSink {
  write(text: string): unknown;
  /** 端末か(進捗は標準エラーが端末のときだけ描く)。 */
  readonly isTTY?: boolean;
}

/** 警告 1 件を辞書の warning.<code> の文言で 1 行書く(警告は --json のときも標準エラーへ出す)。 */
export function writeWarning(out: OutputSink, warning: BundleWarning): void {
  out.write(`${t(`warning.${warning.code}`, warning.params)}\n`);
}

/** コマンドの関数に渡す受け手。 */
export interface CliIO {
  readonly stdout: OutputSink;
  readonly stderr: OutputSink;
}

/** --json で出す値。 */
export type JsonOutput = InspectResult | RoundtripResult | ExportReport;

/** JSON 1 つと末尾の改行 1 つを書く。 */
export function writeJson(out: OutputSink, value: JsonOutput): void {
  out.write(`${JSON.stringify(value, null, 2)}\n`);
}

/** コマンドの関数の共通の文脈。 */
export interface CommandContext {
  readonly io: CliIO;
  /** SIGINT で中断される(core の signal に渡す)。 */
  readonly signal: AbortSignal;
}

/** 書き出しのコマンドの共通の任意指定(検査済みの値)。 */
export interface WriteCommandOptions {
  /** 省けば core の既定(core の defaultJobs)。 */
  readonly jobs?: number;
  readonly workDir?: string;
  readonly force: boolean;
}
