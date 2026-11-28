// 読み込んだノードの控え(詳細設計 §1.5・§4.1)。描いたノードの時刻を進め(LRU)、点の合計が上限の 2 倍か保持のバイトの予算を超えたら、
// 今選んでいないノードのうち時刻の最も古いものを子孫ごと捨てる。鍵は「データセット/ノード名」で、子の鍵は親の鍵に子の番号 0〜7 を足したもの。
import { retainedNodeBytes } from './load-budget.ts';

export interface CachedNode<T> {
  readonly key: string;
  readonly points: number;
  readonly value: T;
  lastSelected: number;
}

export class NodeCache<T> {
  readonly #nodes = new Map<string, CachedNode<T>>();
  #total = 0;

  get(key: string): CachedNode<T> | undefined {
    return this.#nodes.get(key);
  }

  has(key: string): boolean {
    return this.#nodes.has(key);
  }

  add(key: string, points: number, value: T, time: number): void {
    const old = this.#nodes.get(key);
    if (old !== undefined) this.#total -= old.points;
    this.#nodes.set(key, { key, points, value, lastSelected: time });
    this.#total += points;
  }

  /** 選ばれた(描いた)ノードの時刻を進める。 */
  touch(keys: Iterable<string>, time: number): void {
    for (const k of keys) {
      const n = this.#nodes.get(k);
      if (n !== undefined) n.lastSelected = time;
    }
  }

  get totalPoints(): number {
    return this.#total;
  }

  /** 保持のバイト(点数 × 30)。 */
  get totalBytes(): number {
    return retainedNodeBytes(this.#total);
  }

  values(): IterableIterator<CachedNode<T>> {
    return this.#nodes.values();
  }

  /**
   * 点の合計が上限の 2 倍以下で、かつ保持のバイトが byteLimit 以下になるまで、選ばれていないノードのうち時刻の最も古いもの
   * (同じ時刻は入れた順)を子孫ごと捨て、捨てたものを返す。選んでいるノードの子孫も捨てない。選んでいるノードしか残らなければそこで止める。
   */
  evict(budget: number, selected: ReadonlySet<string>, byteLimit: number = Infinity): CachedNode<T>[] {
    const limit = budget * 2;
    const removed: CachedNode<T>[] = [];
    const over = (): boolean => this.#total > limit || this.totalBytes > byteLimit;
    if (!over()) return removed;
    // 並べるのは超えたときだけ(Map の順が入れた順なので、安定な sort で同じ時刻は入れた順になる)。
    const candidates = [...this.#nodes.values()].filter((n) => !selected.has(n.key)).sort((a, b) => a.lastSelected - b.lastSelected);
    for (const n of candidates) {
      if (!over()) break;
      if (!this.#nodes.has(n.key)) continue;
      this.#removeSubtree(n, removed, selected);
    }
    return removed;
  }

  /** 鍵とその子孫を捨てる。子孫は鍵に子の番号 0〜7 を足した鍵を、控えにある間たどる(全体を走査しない。控えに無い親の下の子は、それ自身が古い順に捨てられる)。 */
  #removeSubtree(n: CachedNode<T>, removed: CachedNode<T>[], selected: ReadonlySet<string>): void {
    if (selected.has(n.key)) return;
    this.#remove(n, removed);
    for (let i = 0; i < 8; i++) {
      const child = this.#nodes.get(n.key + String(i));
      if (child !== undefined) this.#removeSubtree(child, removed, selected);
    }
  }

  #remove(n: CachedNode<T>, removed: CachedNode<T>[]): void {
    this.#nodes.delete(n.key);
    this.#total -= n.points;
    removed.push(n);
  }

  /** 1 ノードを捨てる(世代違いの破棄)。 */
  delete(key: string): void {
    const n = this.#nodes.get(key);
    if (n !== undefined) this.#remove(n, []);
  }

  clear(): CachedNode<T>[] {
    const all = [...this.#nodes.values()];
    this.#nodes.clear();
    this.#total = 0;
    return all;
  }
}
