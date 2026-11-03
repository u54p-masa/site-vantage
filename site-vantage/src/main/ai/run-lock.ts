// 実行の錠 RunLock(詳細設計 §16.1.4、機能設計 §15.12)。AI のラベル付けとプレートの読み取りの実行を合わせて 1 つずつにする。
// 持ち主は label・plate・なし。AiService の ai:prepare と PlateService の plates:prepare が取り、実行の終わり・取り消し・失敗で返す。
// 取った側は RunLease を持ち、返しはその RunLease でだけ行う(持ち主でない側・2 回目の返しは何もしない)。
import type { RunOwner } from '../../shared/plate-api.ts';

export type { RunOwner };

/** 取った錠。release は今の持ち主のときだけ錠を返す。 */
export interface RunLease {
  readonly owner: RunOwner;
  /** まだこの RunLease が錠を持っているか。 */
  readonly held: boolean;
  release(): void;
}

export class RunLock {
  #current: { readonly owner: RunOwner; readonly id: number } | null = null;
  #next = 1;
  readonly #listeners = new Set<(owner: RunOwner | null) => void>();

  /** 今の持ち主(無ければ null)。 */
  owner(): RunOwner | null {
    return this.#current?.owner ?? null;
  }

  /** 錠を取る。持たれていれば(持ち主が同じでも)null(受け口が busy にする)。 */
  acquire(owner: RunOwner): RunLease | null {
    if (this.#current !== null) return null;
    const entry = { owner, id: this.#next++ };
    this.#current = entry;
    this.#emit();
    const lock = this;
    return {
      owner,
      get held(): boolean {
        return lock.#current === entry;
      },
      release(): void {
        if (lock.#current !== entry) return;
        lock.#current = null;
        lock.#emit();
      },
    };
  }

  /** 持ち主が変わったとき(取った・返した)。解除の関数を返す。 */
  onChanged(listener: (owner: RunOwner | null) => void): () => void {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  }

  #emit(): void {
    const owner = this.owner();
    for (const l of [...this.#listeners]) l(owner);
  }
}
