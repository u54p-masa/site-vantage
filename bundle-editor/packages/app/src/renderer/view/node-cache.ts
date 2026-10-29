// 読み込んだノードの控え(詳細設計 §5.14)。選ばれていないノードは隠して持ち、点の合計が上限の 2 倍を超えたら
// 最後に選ばれた時刻の古い順に捨てる。
export interface CachedNode<T> {
  readonly key: string;
  readonly points: number;
  readonly value: T;
  lastSelected: number;
}

export class NodeCache<T> {
  readonly #nodes = new Map<string, CachedNode<T>>();

  get(key: string): CachedNode<T> | undefined {
    return this.#nodes.get(key);
  }

  has(key: string): boolean {
    return this.#nodes.has(key);
  }

  add(key: string, points: number, value: T, time: number): void {
    this.#nodes.set(key, { key, points, value, lastSelected: time });
  }

  /** 選ばれたノードの時刻を進める。 */
  touch(keys: Iterable<string>, time: number): void {
    for (const k of keys) {
      const n = this.#nodes.get(k);
      if (n !== undefined) n.lastSelected = time;
    }
  }

  get totalPoints(): number {
    let sum = 0;
    for (const n of this.#nodes.values()) sum += n.points;
    return sum;
  }

  values(): IterableIterator<CachedNode<T>> {
    return this.#nodes.values();
  }

  /** 合計が上限の 2 倍を超えていれば、選ばれていないノードを古い順に捨てて、捨てたものを返す。 */
  evict(budget: number, selected: ReadonlySet<string>): CachedNode<T>[] {
    const limit = budget * 2;
    let total = this.totalPoints;
    const removed: CachedNode<T>[] = [];
    if (total <= limit) return removed;
    const candidates = [...this.#nodes.values()].filter((n) => !selected.has(n.key)).sort((a, b) => a.lastSelected - b.lastSelected);
    for (const n of candidates) {
      if (total <= limit) break;
      this.#nodes.delete(n.key);
      total -= n.points;
      removed.push(n);
    }
    return removed;
  }

  /** データセットのノードを全部捨てる。 */
  removeWhere(predicate: (node: CachedNode<T>) => boolean): CachedNode<T>[] {
    const removed = [...this.#nodes.values()].filter(predicate);
    for (const n of removed) this.#nodes.delete(n.key);
    return removed;
  }

  clear(): CachedNode<T>[] {
    const all = [...this.#nodes.values()];
    this.#nodes.clear();
    return all;
  }
}
