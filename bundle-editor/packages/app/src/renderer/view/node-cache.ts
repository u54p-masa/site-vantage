// 読み込んだノードの控え(詳細設計 §5.14)。描いたノードの時刻を進め(LRU)、点の合計が上限の 2 倍を超えたら、
// 今選んでいないノードのうち時刻の最も古いものを子孫ごと捨てる。鍵は「データセット/ノード名」で、子の鍵は親の鍵に子の番号 0〜7 を足したもの。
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

  values(): IterableIterator<CachedNode<T>> {
    return this.#nodes.values();
  }

  /**
   * 合計が上限の 2 倍を超えていれば、選ばれていないノードのうち時刻の最も古いもの(同じ時刻は入れた順)を子孫ごと捨てることを、
   * 2 倍以下になるまで繰り返し、捨てたものを返す。
   */
  evict(budget: number, selected: ReadonlySet<string>): CachedNode<T>[] {
    const limit = budget * 2;
    const removed: CachedNode<T>[] = [];
    if (this.#total <= limit) return removed;
    // 並べるのは超えたときだけ(Map の順が入れた順なので、安定な sort で同じ時刻は入れた順になる)。
    const candidates = [...this.#nodes.values()].filter((n) => !selected.has(n.key)).sort((a, b) => a.lastSelected - b.lastSelected);
    for (const n of candidates) {
      if (this.#total <= limit) break;
      if (!this.#nodes.has(n.key)) continue;
      this.#removeSubtree(n, removed);
    }
    return removed;
  }

  /** 鍵とその子孫を捨てる。子孫は鍵に子の番号 0〜7 を足した鍵を、控えにある間たどる(全体を走査しない。控えに無い親の下の子は、それ自身が古い順に捨てられる)。 */
  #removeSubtree(n: CachedNode<T>, removed: CachedNode<T>[]): void {
    this.#remove(n, removed);
    for (let i = 0; i < 8; i++) {
      const child = this.#nodes.get(n.key + String(i));
      if (child !== undefined) this.#removeSubtree(child, removed);
    }
  }

  #remove(n: CachedNode<T>, removed: CachedNode<T>[]): void {
    this.#nodes.delete(n.key);
    this.#total -= n.points;
    removed.push(n);
  }

  /** データセットのノードを全部捨てる。 */
  removeWhere(predicate: (node: CachedNode<T>) => boolean): CachedNode<T>[] {
    const removed = [...this.#nodes.values()].filter(predicate);
    for (const n of removed) this.#remove(n, []);
    return removed;
  }

  clear(): CachedNode<T>[] {
    const all = [...this.#nodes.values()];
    this.#nodes.clear();
    this.#total = 0;
    return all;
  }
}
