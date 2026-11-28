// ホバーとクリックで開くパネルの開閉(詳細設計 §58.17、機能設計 §58.15)。帯の「視点の操作」(view-ops-menu.ts)が使う。
// ボタンかパネルにポインタが乗って HOVER_OPEN_MS 経つと開き(ホバーで開いた形)、両方から離れて HOVER_CLOSE_MS 経つと閉じる。
// クリックで開いた(またはホバーで開いた後にクリックした)ときは固定し、離れても閉じない。固定の間のクリック・外の押下・Escape で閉じる。
import { signal } from '@angular/core';

/** ホバーで開くまでの時間(ms。2026-11-07 ユーザー指示)。 */
export const HOVER_OPEN_MS = 100;
/** ボタンとパネルの両方から離れてから閉じるまでの時間(ms。ボタンからパネルへ移る間に閉じないため)。 */
export const HOVER_CLOSE_MS = 200;

/** 時計の口(試験で差し替える)。 */
export interface HoverTimers {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

const WINDOW_TIMERS: HoverTimers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

export class HoverMenu {
  /** 開いているか。 */
  readonly open = signal(false);
  #pinned = false;
  #openTimer: unknown = null;
  #closeTimer: unknown = null;
  readonly #timers: HoverTimers;

  constructor(timers: HoverTimers = WINDOW_TIMERS) {
    this.#timers = timers;
  }

  /** クリックで開いた(離れても閉じない)か。 */
  get pinned(): boolean {
    return this.#pinned;
  }

  /** ポインタがボタンかパネルに乗った。閉じる待ちを止め、閉じていれば開く待ちを始める。 */
  enter(): void {
    this.#cancelClose();
    if (this.open() || this.#openTimer !== null) return;
    this.#openTimer = this.#timers.set(() => {
      this.#openTimer = null;
      this.#pinned = false;
      this.open.set(true);
    }, HOVER_OPEN_MS);
  }

  /** ポインタがボタンとパネルの両方から離れた。開く待ちを止め、ホバーで開いていれば閉じる待ちを始める。 */
  leave(): void {
    this.#cancelOpen();
    if (!this.open() || this.#pinned || this.#closeTimer !== null) return;
    this.#closeTimer = this.#timers.set(() => {
      this.#closeTimer = null;
      this.close();
    }, HOVER_CLOSE_MS);
  }

  /** ボタンを押した。固定して開いていれば閉じ、そうでなければ固定して開く(ホバーで開いていたら固定に替える)。 */
  click(): void {
    this.#cancelOpen();
    this.#cancelClose();
    if (this.open() && this.#pinned) {
      this.close();
      return;
    }
    this.#pinned = true;
    this.open.set(true);
  }

  /** 閉じる(外の押下・Escape・固定の間のクリック)。待ちも止める。 */
  close(): void {
    this.#cancelOpen();
    this.#cancelClose();
    this.#pinned = false;
    this.open.set(false);
  }

  #cancelOpen(): void {
    if (this.#openTimer === null) return;
    this.#timers.clear(this.#openTimer);
    this.#openTimer = null;
  }

  #cancelClose(): void {
    if (this.#closeTimer === null) return;
    this.#timers.clear(this.#closeTimer);
    this.#closeTimer = null;
  }
}
