// 作っている間の経過の秒数(詳細設計 §4.22 のプレビューの作成中の表示)。偽から真になった時刻から 1 秒ごとに数え、偽で止める。
import { signal } from '@angular/core';

export class BusyClock {
  /** 真になってからの経過の秒(切り捨て)。 */
  readonly seconds = signal(0);
  #since = 0;
  #timer: ReturnType<typeof setInterval> | null = null;

  /** 真の間は数え続ける(真が続く間に呼ばれても数え直さない)。偽で刻みを止める。 */
  set(busy: boolean): void {
    if (!busy) {
      this.dispose();
      return;
    }
    if (this.#timer !== null) return;
    this.#since = Date.now();
    this.seconds.set(0);
    this.#timer = setInterval(() => this.seconds.set(Math.floor((Date.now() - this.#since) / 1000)), 1000);
  }

  /** 刻みを止める(部品を壊す時)。 */
  dispose(): void {
    if (this.#timer !== null) clearInterval(this.#timer);
    this.#timer = null;
  }
}
