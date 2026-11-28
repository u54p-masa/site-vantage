// --progress-json の行の書き手(詳細設計 §3.5.1)。標準エラーへ 1 行 1 JSON で書き、件数を落とさない(間引きは読み手が行う)。
// 行の型はアプリの読み手(packages/bundle-editor-app/src/shared/export-lines.ts)にも 1 つ持つ。食い違いは UT-581 が書き手の出力を読み手に通して見る。
import type { BundleWarning, ErrorParams, ProgressEvent } from '@bundle-editor/core';
import type { OutputSink } from './json.ts';

export type ProgressJsonLine =
  | ({ readonly t: 'progress' } & ProgressEvent)
  | { readonly t: 'warning'; readonly code: string; readonly params: ErrorParams }
  | { readonly t: 'renamed'; readonly kind: 'bundle' | 'report'; readonly path: string }
  | { readonly t: 'error'; readonly code: string; readonly params: ErrorParams }
  | { readonly t: 'result'; readonly maxRssBytes: number; readonly elapsedMs: number };

export class ProgressJsonWriter {
  readonly #out: OutputSink;

  constructor(out: OutputSink) {
    this.#out = out;
  }

  /** 1 行を書く(JSON.stringify は改行を含まないので 1 行に収まる)。 */
  write(line: ProgressJsonLine): void {
    this.#out.write(`${JSON.stringify(line)}\n`);
  }

  /** core の onProgress に渡す(進捗イベントそのまま)。 */
  readonly progress = (event: ProgressEvent): void => {
    this.write({ t: 'progress', ...event });
  };

  /** core の onWarning に渡す。 */
  readonly warning = (warning: BundleWarning): void => {
    this.write({ t: 'warning', code: warning.code, params: warning.params });
  };

  /** core の onCommitted に渡す(改名の直後)。 */
  readonly renamed = (event: { readonly kind: 'bundle' | 'report'; readonly path: string }): void => {
    this.write({ t: 'renamed', kind: event.kind, path: event.path });
  };

  error(code: string, params: ErrorParams): void {
    this.write({ t: 'error', code, params });
  }

  result(maxRssBytes: number, elapsedMs: number): void {
    this.write({ t: 'result', maxRssBytes, elapsedMs });
  }
}
