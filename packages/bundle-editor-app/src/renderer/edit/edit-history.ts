// 取り消しの履歴(詳細設計 §4.26・§2.11)。操作ごとの前後の { volumes, masks2d } を参照で持つ(値を書き換えないので写さない)。
import type { MaskSet } from './mask-ops.ts';

/** 履歴の上限(操作の数)。超えたら古いものから捨てる。 */
export const HISTORY_LIMIT = 200;

export interface HistoryEntry {
  readonly before: MaskSet;
  readonly after: MaskSet;
}

export class EditHistory {
  readonly #entries: HistoryEntry[] = [];
  /** 次に undo する位置 + 1(= やり直せない操作の数)。 */
  #position = 0;

  /** 操作を足す。やり直せる操作は捨てる。 */
  push(entry: HistoryEntry): void {
    this.#entries.length = this.#position;
    this.#entries.push(entry);
    if (this.#entries.length > HISTORY_LIMIT) this.#entries.shift();
    this.#position = this.#entries.length;
  }

  /** 1 つ戻す。戻した操作の前の組を返す(無ければ null)。 */
  undo(): HistoryEntry | null {
    if (this.#position === 0) return null;
    this.#position--;
    return this.#entries[this.#position] as HistoryEntry;
  }

  /** 1 つやり直す。やり直した操作の後の組を返す(無ければ null)。 */
  redo(): HistoryEntry | null {
    if (this.#position >= this.#entries.length) return null;
    const entry = this.#entries[this.#position] as HistoryEntry;
    this.#position++;
    return entry;
  }

  get canUndo(): boolean {
    return this.#position > 0;
  }

  get canRedo(): boolean {
    return this.#position < this.#entries.length;
  }

  clear(): void {
    this.#entries.length = 0;
    this.#position = 0;
  }
}
