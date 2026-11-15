// プロジェクトエクスプローラーの選んだ行を見える位置へ入れる・入れ直すかの判断(詳細設計 §63.7.2、機能設計 §63.3.3)。
// DOM を持たない。部品が DOM の出来事(見せる要求・ツリーの箱の高さ・利用者の操作・選んだ行の変化)を渡し、スクロールは受け取った関数に任せる。

export class ProjectReveal {
  readonly #scroll: (rowId: string) => void;
  /** 入れた行(null は入れ直さない)。 */
  #revealed: string | null = null;
  /** 直前に見たツリーの箱の高さ(null は未観測)。 */
  #height: number | null = null;

  /** scroll はその ID の行を最小のスクロールで見える位置へ入れる(行が描かれていなければ何もしない)。 */
  constructor(scroll: (rowId: string) => void) {
    this.#scroll = scroll;
  }

  /** 見せる要求(revealSerial が進んだ・部品を作ったときの最初の実行): 選んだ行を入れる。 */
  reveal(selected: string | null): void {
    this.#revealed = selected;
    if (selected !== null) this.#scroll(selected);
  }

  /** ツリーの箱の高さが変わった。0(か未観測)から正なら区画を出したとみなして入れ、正から正なら入れた行がまだ選んだ行のときだけ入れ直す。 */
  resized(height: number, selected: string | null): void {
    const before = this.#height;
    this.#height = height;
    if (!(height > 0)) return;
    if (before === null || !(before > 0)) {
      this.reveal(selected);
      return;
    }
    if (this.#revealed !== null && this.#revealed === selected) this.#scroll(selected);
  }

  /** 利用者がツリーを操作した(wheel・pointerdown・touchstart・keydown): 入れ直しをやめる。 */
  userActed(): void {
    this.#revealed = null;
  }

  /** 選んだ行が変わった: 入れた行と違えば入れ直しをやめる(元の行に戻っても入れ直さない)。 */
  selectionChanged(selected: string | null): void {
    if (selected !== this.#revealed) this.#revealed = null;
  }
}
