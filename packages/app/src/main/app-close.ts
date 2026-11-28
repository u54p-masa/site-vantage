// アプリの終了の確認の状態(詳細設計 §14.8.4)。electron を import しない純粋なモジュールで、main.ts と IPC の受け口が使う。
// ウィンドウの close を止めて app:close-requested を送り、レンダラの app:close を受けてから閉じ直す。
// 読み込みが終わる前・レンダラが落ちた・応答しないときは確認を待たずに閉じる。

/** ウィンドウの close を受けたときの扱い。allow は止めずに閉じる、request は止めて要求を送る。 */
export type CloseDecision = 'allow' | 'request';

export class AppCloseState {
  /** did-finish-load の後。 */
  #loaded = false;
  /** render-process-gone か unresponsive の後。 */
  #unhealthy = false;
  /** app:close-requested を一度でも送った。 */
  #requested = false;
  /** app:close を受けた(閉じ直しを止めない)。 */
  #allowed = false;

  markLoaded(): void {
    this.#loaded = true;
  }

  /** レンダラが落ちた・応答しない。以後の close は確認を待たない。 */
  markUnhealthy(): void {
    this.#unhealthy = true;
  }

  /** ウィンドウの close のたびに呼ぶ。request なら呼び手が preventDefault して app:close-requested を送る。 */
  onClose(): CloseDecision {
    if (this.#allowed || !this.#loaded || this.#unhealthy) return 'allow';
    // 確認を取り消した後に閉じ直されたときも、もう一度要求を送る(取り消しの口は無い)。
    this.#requested = true;
    return 'request';
  }

  /** app:close を受けた。要求を送った後だけ真を返し、以後の close を止めない。 */
  confirm(): boolean {
    if (!this.#requested) return false;
    this.#allowed = true;
    return true;
  }

  get allowed(): boolean {
    return this.#allowed;
  }
}
