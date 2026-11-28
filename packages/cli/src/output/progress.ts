// 進捗の表示(詳細設計 §3.5)。標準エラーが端末のときだけ、1 行を上書き(行頭へ戻る \r で始め改行を含まない)して
// 100 ms に 1 回まで描く。端末でなければ何も書かない。文言は辞書の progress.*。
import type { ProgressEvent } from '@bundle-editor/core';
import { t } from '../i18n/t.ts';
import type { OutputSink } from './json.ts';
import { displayWidth } from './table.ts';

/** 描く間隔の下限(ms)。 */
export const PROGRESS_INTERVAL_MS = 100;

export class ProgressPrinter {
  readonly #stderr: OutputSink;
  readonly #now: () => number;
  /** 最後に描いた時刻(まだ描いていなければ undefined)。 */
  #lastDrawAt: number | undefined;
  /** 今描いている行の表示幅(0 なら描いた行が無い)。 */
  #shownWidth = 0;

  /** now は時刻の口(既定は Date.now。vi.useFakeTimers の偽の時刻に従う)。 */
  constructor(stderr: OutputSink, now: () => number = Date.now) {
    this.#stderr = stderr;
    this.#now = now;
  }

  /** core の onProgress に渡す。 */
  readonly onProgress = (event: ProgressEvent): void => {
    if (this.#stderr.isTTY !== true) return;
    const now = this.#now();
    if (this.#lastDrawAt !== undefined && now - this.#lastDrawAt < PROGRESS_INTERVAL_MS) return;
    this.#lastDrawAt = now;
    const line = t('progress.line', {
      phase: t(`progress.${event.phase}`),
      done: event.done,
      total: event.total,
      entry: event.entry,
    });
    // 前の行より短いときは残りを空白で消す。
    const width = displayWidth(line);
    this.#stderr.write(`\r${line}${' '.repeat(Math.max(0, this.#shownWidth - width))}`);
    this.#shownWidth = width;
  };

  /** 終わりを知らせる(描いた行があれば消す)。 */
  finish(): void {
    if (this.#shownWidth > 0) this.#stderr.write(`\r${' '.repeat(this.#shownWidth)}\r`);
    this.#shownWidth = 0;
    this.#lastDrawAt = undefined;
  }
}
