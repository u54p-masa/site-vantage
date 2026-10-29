// 進捗の表示(詳細設計 §3.5)。標準エラーが端末のときだけ、1 行を上書き(行頭へ戻る \r で始め改行を含まない)して
// 100 ms に 1 回まで描く。端末でなければ何も書かない。文言は辞書の progress.*。
import type { ProgressEvent } from '@bundle-editor/core';
import type { OutputSink } from './json.ts';

/** 描く間隔の下限(ms)。 */
export const PROGRESS_INTERVAL_MS = 100;

export class ProgressPrinter {
  readonly #stderr: OutputSink;
  readonly #now: () => number;

  /** now は時刻の口(既定は Date.now。vi.useFakeTimers の偽の時刻に従う)。 */
  constructor(stderr: OutputSink, now: () => number = Date.now) {
    this.#stderr = stderr;
    this.#now = now;
  }

  /** core の onProgress に渡す。 */
  readonly onProgress = (event: ProgressEvent): void => {
    throw new Error('未実装: ProgressPrinter.onProgress');
  };

  /** 終わりを知らせる(描いた行があれば消す)。 */
  finish(): void {
    throw new Error('未実装: ProgressPrinter.finish');
  }
}
