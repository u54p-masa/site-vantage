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

/**
 * 標準入力の口(process.stdin か試験の差し替え)。読むのは --progress-json の中断の見張り(詳細設計 §3.5.1)と mask-service の行(§3.5.2)だけ。
 * process.stdin は触れた時点で読み取りを始めうるので、口を省いたときは要る時に初めて引く。
 */
export interface InputSource {
  on(event: 'data', listener: (chunk: Buffer | string) => void): unknown;
  on(event: 'end' | 'close', listener: () => void): unknown;
  on(event: 'error', listener: (error: Error) => void): unknown;
  off(event: 'data', listener: (chunk: Buffer | string) => void): unknown;
  off(event: 'end' | 'close', listener: () => void): unknown;
  off(event: 'error', listener: (error: Error) => void): unknown;
}

/** コマンドの関数に渡す受け手。stdin を省けば process.stdin(要る時に引く)。 */
export interface CliIO {
  readonly stdout: OutputSink;
  readonly stderr: OutputSink;
  readonly stdin?: InputSource;
}

/** 標準入力の口を引く(省いていれば process.stdin)。 */
export function stdinOf(io: CliIO): InputSource {
  return io.stdin ?? process.stdin;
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
