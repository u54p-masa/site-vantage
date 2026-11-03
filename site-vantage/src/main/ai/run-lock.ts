// 実行の錠 RunLock(詳細設計 §17.1.6。プレートの読み取りの設計の形。site-vantage-plate ブランチで設計中)。AI のラベル付け・メッシュ化・タイル化メッシュ・
// プレートの読み取り・部材の当てはめの実行を合わせて 1 つずつにする(要件 REQ-222)。main.ts が 1 つ作って各サービスに渡す。
// 取った手だけが返せる(返し忘れた古い手が後の実行の錠を外さない)。
import type { RunOwner } from '../../shared/ai-api.ts';

export type RunLockAcquire = { readonly ok: true; readonly release: () => void } | { readonly ok: false; readonly owner: RunOwner };

export class RunLock {
  #owner: RunOwner | null = null;
  #token = 0;
  readonly #listeners = new Set<(owner: RunOwner | null) => void>();

  /** 今の持ち主(無ければ null)。 */
  owner(): RunOwner | null {
    return this.#owner;
  }

  /** 空いていれば取り、返す関数を渡す。持たれていれば持ち主を返す(同じ持ち主でも取れない)。 */
  acquire(owner: RunOwner): RunLockAcquire {
    if (this.#owner !== null) return { ok: false, owner: this.#owner };
    this.#owner = owner;
    const token = ++this.#token;
    this.#emit();
    return {
      ok: true,
      release: () => {
        if (this.#token !== token || this.#owner === null) return;
        this.#owner = null;
        this.#emit();
      },
    };
  }

  /** 持ち主が変わったとき。解除の関数を返す。 */
  onChange(listener: (owner: RunOwner | null) => void): () => void {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  }

  #emit(): void {
    for (const l of [...this.#listeners]) l(this.#owner);
  }
}
