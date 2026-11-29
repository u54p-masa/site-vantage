// 書き出しの進捗の間引き(詳細設計 §73.8。bundle-editor の progress-throttle.ts を移したもの)。100 ms に 1 回までにまとめ、間に来たものは最後の 1 つだけを持って次の区切りで送る。
// 終わりを知らせる前に flush で保留中の最後のものを必ず送る(CLI は件数を落とさず出し、間引きは読み手のここだけで行う)。

/** 送る間隔の下限(ms)。 */
export const PROGRESS_THROTTLE_MS = 100;

export class ProgressThrottle<T> {
  readonly #send: (value: T) => void;
  readonly #intervalMs: number;
  /** 最後に送った時刻(まだ送っていなければ null)。 */
  #lastSentAt: number | null = null;
  #pending: { readonly value: T } | null = null;
  #timer: ReturnType<typeof setTimeout> | null = null;

  constructor(send: (value: T) => void, intervalMs = PROGRESS_THROTTLE_MS) {
    this.#send = send;
    this.#intervalMs = intervalMs;
  }

  push(value: T): void {
    const now = Date.now();
    if (this.#timer === null && (this.#lastSentAt === null || now - this.#lastSentAt >= this.#intervalMs)) {
      this.#emit(value, now);
      return;
    }
    this.#pending = { value };
    if (this.#timer === null) {
      const wait = (this.#lastSentAt as number) + this.#intervalMs - now;
      this.#timer = setTimeout(() => {
        this.#timer = null;
        const pending = this.#pending;
        this.#pending = null;
        if (pending !== null) this.#emit(pending.value, Date.now());
      }, wait);
    }
  }

  /** 保留中のものを直ちに送り、タイマーを解く(終わりの知らせの前に呼ぶ)。 */
  flush(): void {
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = null;
    const pending = this.#pending;
    this.#pending = null;
    if (pending !== null) this.#emit(pending.value, Date.now());
  }

  #emit(value: T, at: number): void {
    this.#lastSentAt = at;
    this.#send(value);
  }
}
